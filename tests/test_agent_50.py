"""50-case automated test suite for GLINT Browser Agent & GigaAM-v4 RNN-T voice STT."""
import base64
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'native'))
import bridge  # noqa: E402


def sse_lines(events):
    out = []
    for ev in events:
        if ev == '[DONE]':
            out.append(b'data: [DONE]')
        else:
            out.append(b'data: ' + json.dumps(ev, ensure_ascii=False).encode('utf-8'))
        out.append(b'')
    return out


def make_vault(models=None, voice=None):
    return {
        'version': 2,
        'providers': {
            'openai': {
                'access_token': 'tok',
                'connection': 'c1',
                'expires': 9999999999,
                'models': models if models is not None else [
                    {'id': 'gpt-6.2-sol', 'label': 'GPT-6.2-Sol'},
                    {'id': 'gpt-6-luna', 'label': 'GPT-6-Luna'},
                ],
            },
            'anthropic': {'api_key': 'sk-ant', 'connection': 'a1'},
            'gemini': {'api_key': 'AIza', 'connection': 'g1'},
            'gigachat': {'access_token': 'gc', 'connection': 'gc1', 'expires': 9999999999},
        },
        'voice': voice if voice is not None else {},
    }


def fake_lock():
    ctx = mock.MagicMock()
    ctx.__enter__.return_value = None
    return ctx


class Agent50Tests(unittest.TestCase):
    def _run_step(self, msg, model_reply, vault=None):
        emitted = []
        v = vault if vault is not None else make_vault()
        with mock.patch.object(bridge, 'locked', return_value=fake_lock()), \
             mock.patch.object(bridge, 'load_vault', return_value=v), \
             mock.patch.object(bridge, 'call_provider_text', return_value=model_reply) as mock_call, \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_agent_step(msg)
        return emitted, mock_call

    def _base_msg(self, goal='Test goal', url='https://example.com', elements=None, **extra):
        m = {
            'provider': 'openai',
            'connection': 'c1',
            'model': 'gpt-6.2-sol',
            'effort': 'medium',
            'fast_agent': True,
            'goal': goal,
            'page': {
                'url': url,
                'title': 'Page',
                'scrollY': 0,
                'scrollHeight': 2400,
                'viewportHeight': 800,
                'elements': elements or [],
            },
        }
        m.update(extra)
        return m

    # --- 1–10: JSON extraction & malformed LLM outputs ---
    def test_01_extract_clean_json(self):
        self.assertEqual(bridge._extract_json_obj('{"action":"done","answer":"ok"}'), {'action': 'done', 'answer': 'ok'})

    def test_02_extract_fenced_json(self):
        raw = '```json\n{"action":"click","id":5,"label":"Go"}\n```'
        self.assertEqual(bridge._extract_json_obj(raw)['id'], 5)

    def test_03_extract_json_with_prefix_prose(self):
        raw = 'Вот решение: {"action":"highlight","id":2,"label":"Заголовок","done":true}'
        self.assertEqual(bridge._extract_json_obj(raw)['action'], 'highlight')

    def test_04_extract_json_duplicate_with_twitter_garbage(self):
        raw = '{"action":"click","id":29,"done":true,"answer":"ok"}\n✉ETwitter{"action":"click","id":29}'
        self.assertEqual(bridge._extract_json_obj(raw)['id'], 29)

    def test_05_extract_json_trailing_special_tokens(self):
        raw = '{"action":"highlight","id":1,"done":true,"answer":"A"}‹|\n}\n"] [\n[1]\n}\n{"action":"highlight","id":1,"answer":"B"}'
        self.assertEqual(bridge._extract_json_obj(raw)['answer'], 'A')

    def test_06_extract_json_skips_broken_first_brace(self):
        raw = 'note {not json} {"action":"back","label":"Назад"}'
        self.assertEqual(bridge._extract_json_obj(raw)['action'], 'back')

    def test_07_extract_json_ignores_top_level_array(self):
        self.assertIsNone(bridge._extract_json_obj('[1, 2, 3]'))

    def test_08_extract_json_empty_and_none(self):
        self.assertIsNone(bridge._extract_json_obj(''))
        self.assertIsNone(bridge._extract_json_obj(None))

    def test_09_extract_json_nested_objects(self):
        raw = '{"action":"done","meta":{"a":1},"answer":"done"} trailing {}'
        obj = bridge._extract_json_obj(raw)
        self.assertEqual(obj['meta'], {'a': 1})

    def test_10_extract_json_unicode_quotes_preserved(self):
        raw = '{"action":"type","id":4,"text":"Samsung 990 EVO «2 ТБ»","submit":true}'
        self.assertIn('«2 ТБ»', bridge._extract_json_obj(raw)['text'])

    # --- 11–22: validate_agent_plan safety & normalization ---
    def test_11_validate_highlight_single(self):
        p = bridge.validate_agent_plan({'action': 'highlight', 'id': '7', 'label': 'Кнопка', 'done': True})
        self.assertEqual((p['action'], p['id'], p['done']), ('highlight', 7, True))

    def test_12_validate_highlight_multi_ids_dedup_and_cap(self):
        p = bridge.validate_agent_plan({'action': 'highlight', 'ids': ['3', 7, 3, -2, 'x', 9, 10, 11, 12, 13]})
        self.assertEqual(p['id'], 3)
        self.assertEqual(p['ids'], [3, 7, 9, 10, 11, 12])

    def test_13_validate_highlight_invalid_id_falls_back_done(self):
        p = bridge.validate_agent_plan({'action': 'highlight', 'id': 0, 'answer': 'nope'})
        self.assertEqual(p['action'], 'done')
        self.assertEqual(p['answer'], 'nope')

    def test_14_validate_click_preserves_risky_flag(self):
        p = bridge.validate_agent_plan({'action': 'click', 'id': 12, 'risky': True, 'label': 'Удалить'})
        self.assertTrue(p['risky'])
        self.assertEqual(p['id'], 12)

    def test_15_validate_type_forces_risky_true(self):
        p = bridge.validate_agent_plan({'action': 'type', 'id': 1, 'text': 'SSD', 'submit': True, 'risky': False})
        self.assertTrue(p['risky'])
        self.assertTrue(p['submit'])
        self.assertEqual(p['text'], 'SSD')

    def test_16_validate_select_forces_risky_true(self):
        p = bridge.validate_agent_plan({'action': 'select', 'id': 2, 'value': '2TB', 'risky': False})
        self.assertTrue(p['risky'])
        self.assertEqual(p['value'], '2TB')

    def test_17_validate_scroll_directions(self):
        for d in ('down', 'up', 'top', 'bottom'):
            self.assertEqual(bridge.validate_agent_plan({'action': 'scroll', 'direction': d})['direction'], d)
        self.assertEqual(bridge.validate_agent_plan({'action': 'scroll', 'direction': 'sideways'})['direction'], 'down')

    def test_18_validate_navigate_blocks_non_http(self):
        for bad in ('javascript:alert(1)', 'file:///C:/Windows', 'data:text/html,hi'):
            self.assertEqual(bridge.validate_agent_plan({'action': 'navigate', 'url': bad})['action'], 'done')

    def test_19_validate_navigate_allows_https(self):
        p = bridge.validate_agent_plan({'action': 'navigate', 'url': 'https://market.yandex.ru/'})
        self.assertEqual(p['action'], 'navigate')
        self.assertEqual(p['url'], 'https://market.yandex.ru/')

    def test_20_validate_open_tabs_filters_dedups_and_caps(self):
        urls = ['https://a.ru', 'javascript:x', 'https://b.ru', 'https://a.ru', 'https://c.ru', 'https://d.ru', 'https://e.ru', 'https://f.ru']
        p = bridge.validate_agent_plan({'action': 'open_tabs', 'urls': urls})
        self.assertEqual(p['urls'], ['https://a.ru', 'https://b.ru', 'https://c.ru', 'https://d.ru', 'https://e.ru'])

    def test_21_validate_unknown_action_becomes_done(self):
        p = bridge.validate_agent_plan({'action': 'exec_shell', 'answer': 'ignored'})
        self.assertEqual(p['action'], 'done')

    def test_22_validate_none_uses_fallback_text(self):
        p = bridge.validate_agent_plan(None, fallback_text='Привет')
        self.assertEqual(p, {'action': 'done', 'done': True, 'answer': 'Привет'})

    # --- 23–36: Realistic user workflows (Gmail, Yandex Market, GitHub, anti-loop, follow-ups) ---
    def test_23_gmail_search_submits_query(self):
        msg = self._base_msg(
            goal='Найди сообщение от Майка про oracle contract',
            url='https://mail.google.com/mail/u/0/#inbox',
            elements=[{'id': 1, 'tag': 'input', 'inputType': 'text', 'placeholder': 'Поиск в почте', 'inView': True}],
        )
        emitted, call = self._run_step(msg, '{"action":"type","id":1,"text":"from:mike oracle contract","submit":true,"label":"Поиск в почте"}')
        self.assertEqual(emitted[0][1]['plan']['action'], 'type')
        self.assertTrue(emitted[0][1]['plan']['submit'])
        self.assertIn('не повторяй одинаковый type', call.call_args.args[3])

    def test_24_gmail_row_visible_and_clicked(self):
        msg = self._base_msg(
            goal='Найди сообщение от Майка про oracle contract',
            url='https://mail.google.com/mail/u/0/#search/from%3Amike+oracle+contract',
            elements=[{'id': 3, 'tag': 'row', 'role': 'row', 'text': 'Mike — Oracle Contract Agreement 10 дек.', 'inView': True}],
            steps_log=['Выполнено: Ввод: «from:mike oracle contract» ↵'],
        )
        emitted, call = self._run_step(msg, '{"action":"click","id":3,"label":"Письмо от Mike","done":true,"answer":"Открыл письмо."}')
        self.assertIn('<row role=row>', call.call_args.args[4])
        self.assertIn('ВЫПОЛНЕННЫЕ ШАГИ', call.call_args.args[4])
        self.assertEqual(emitted[0][1]['plan']['action'], 'click')
        self.assertEqual(emitted[0][1]['plan']['id'], 3)

    def test_25_yandex_market_homepage_search_action(self):
        msg = self._base_msg(
            goal='Найди ссд м2 990 ево от самсунга',
            url='https://market.yandex.ru/',
            elements=[{'id': 1, 'tag': 'input', 'inputType': 'search', 'placeholder': 'Найти товары', 'inView': True}],
        )
        emitted, call = self._run_step(msg, '{"action":"type","id":1,"text":"Samsung 990 EVO M.2 SSD","submit":true}')
        self.assertIn('НИКОГДА не отвечай «на странице этого нет»', call.call_args.args[3])
        self.assertEqual(emitted[0][1]['plan']['action'], 'type')

    def test_26_yandex_market_followup_includes_chat_history(self):
        msg = self._base_msg(
            goal='найди ты мне 2 тб',
            url='https://market.yandex.ru/',
            elements=[{'id': 1, 'tag': 'input', 'inputType': 'search', 'placeholder': 'Найти товары', 'inView': True}],
            chat_history=[
                {'role': 'user', 'content': 'Найди ссд м2 990 ево от самсунга'},
                {'role': 'assistant', 'content': 'Уточните объём (1 ТБ или 2 ТБ).'},
            ],
        )
        emitted, call = self._run_step(msg, '{"action":"type","id":1,"text":"Samsung 990 EVO 2TB","submit":true}')
        user_prompt = call.call_args.args[4]
        self.assertIn('КОНТЕКСТ ДИАЛОГА', user_prompt)
        self.assertIn('990 ево', user_prompt)
        self.assertEqual(emitted[0][1]['plan']['text'], 'Samsung 990 EVO 2TB')

    def test_27_chat_history_capped_to_last_6(self):
        hist = [{'role': 'user' if i % 2 == 0 else 'assistant', 'content': f'msg-{i}'} for i in range(10)]
        msg = self._base_msg(goal='дальше', chat_history=hist)
        _emitted, call = self._run_step(msg, '{"action":"done","answer":"ok"}')
        up = call.call_args.args[4]
        self.assertNotIn('msg-0', up)
        self.assertIn('msg-9', up)

    def test_28_shopping_context_strips_reply_override_instruction(self):
        fake_cards = {'exact': [{'title': 'SSD', 'url': 'https://s.ru/1'}], 'alternatives': [], 'marketplaces': []}
        fake_ctx = 'ДАННЫЕ ЖИВОГО ПОИСКА ЦЕН (RU):\n- SLY: 17 708 ₽\n\nИНСТРУКЦИЯ ДЛЯ ОТВЕТА:\nНе переписывай ссылки!'
        msg = self._base_msg(
            goal='Найди дешевле',
            shopping=True,
            page_product={'title': 'Samsung 990 PRO', 'url': 'https://x.ru/p/1'},
        )
        emitted = []
        with mock.patch.object(bridge, 'locked', return_value=fake_lock()), \
             mock.patch.object(bridge, 'load_vault', return_value=make_vault()), \
             mock.patch.object(bridge, 'run_shopping_search', return_value=(fake_cards, fake_ctx)), \
             mock.patch.object(bridge, 'call_provider_text', return_value='{"action":"done","answer":"ok"}') as mock_call, \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_agent_step(msg)
        self.assertIn('17 708 ₽', mock_call.call_args.args[4])
        self.assertNotIn('ИНСТРУКЦИЯ ДЛЯ ОТВЕТА:', mock_call.call_args.args[4])

    def test_29_github_open_original_fork_one_step(self):
        msg = self._base_msg(
            goal='Открой оригинал форка',
            url='https://github.com/TheRofli/GLINT',
            elements=[{'id': 29, 'tag': 'a', 'text': 'goryachev-maxim2003/GLINT', 'href': 'https://github.com/goryachev-maxim2003/GLINT'}],
        )
        emitted, _ = self._run_step(msg, '{"action":"click","id":29,"label":"Оригинал форка","done":true,"answer":"Открыл."}')
        plan = emitted[0][1]['plan']
        self.assertEqual((plan['action'], plan['id'], plan['done']), ('click', 29, True))

    def test_30_github_highlight_hotkeys_section(self):
        msg = self._base_msg(
            goal='Покажи горячие клавиши',
            url='https://github.com/goryachev-maxim2003/GLINT',
            elements=[{'id': 4, 'tag': 'h2', 'text': 'Горячие клавиши', 'y': 2100}],
        )
        emitted, _ = self._run_step(msg, '{"action":"highlight","id":4,"label":"Горячие клавиши","done":true,"answer":"Вот раздел."}')
        self.assertEqual(emitted[0][1]['plan']['action'], 'highlight')

    def test_31_open_tabs_yandex_market(self):
        msg = self._base_msg(goal='Открой Яндекс Маркет в новой вкладке')
        emitted, _ = self._run_step(msg, '{"action":"open_tabs","urls":["https://market.yandex.ru/"],"done":true,"answer":"Открыл."}')
        self.assertEqual(emitted[0][1]['plan']['urls'], ['https://market.yandex.ru/'])

    def test_32_fast_agent_prefers_gpt6_luna(self):
        msg = self._base_msg(goal='Покажи меню', fast_agent=True)
        _em, call = self._run_step(msg, '{"action":"done","answer":"ok"}')
        self.assertEqual(call.call_args.args[2], 'gpt-6-luna')
        self.assertEqual(call.call_args.kwargs['effort'], 'low')
        self.assertTrue(call.call_args.kwargs['json_stop'])

    def test_33_fast_agent_false_keeps_selected_model(self):
        msg = self._base_msg(goal='Сложный анализ', fast_agent=False, effort='high')
        _em, call = self._run_step(msg, '{"action":"done","answer":"ok"}')
        self.assertEqual(call.call_args.args[2], 'gpt-6.2-sol')
        self.assertEqual(call.call_args.kwargs['effort'], 'high')

    def test_34_fast_agent_fallback_to_gpt56_luna(self):
        v = make_vault(models=[{'id': 'gpt-6.2-sol'}, {'id': 'gpt-5.6-luna'}])
        msg = self._base_msg(goal='Найди кнопку', fast_agent=True)
        _em, call = self._run_step(msg, '{"action":"done","answer":"ok"}', vault=v)
        self.assertEqual(call.call_args.args[2], 'gpt-5.6-luna')

    def test_35_empty_goal_rejected(self):
        with self.assertRaises(bridge.Problem) as ctx:
            self._run_step(self._base_msg(goal='   '), '{"action":"done"}')
        self.assertEqual(str(ctx.exception), 'request')

    def test_36_connection_mismatch_rejected(self):
        with self.assertRaises(bridge.Problem) as ctx:
            self._run_step(self._base_msg(connection='stale'), '{"action":"done"}')
        self.assertEqual(str(ctx.exception), 'changed')

    # --- 37–44: SSE early stop, system prompt rules & non-OpenAI providers ---
    def test_37_json_stop_breaks_before_duplicate_chunk(self):
        fake_resp = mock.MagicMock(status_code=200)
        fake_resp.iter_lines.return_value = sse_lines([
            {'type': 'response.output_text.delta', 'delta': '{"action":"click","id":1,"done":true,"answer":"ok"}'},
            {'type': 'response.output_text.delta', 'delta': '\nGARBAGE{"action":"click","id":1}'},
            {'type': 'response.completed', 'response': {'status': 'completed'}},
        ])
        fake_resp.__enter__.return_value = fake_resp
        with mock.patch.object(bridge.NET, 'post', return_value=fake_resp):
            out = bridge.call_provider_text('openai', {'access_token': 't'}, 'gpt-6-luna', 's', 'u', effort='low', json_stop=True)
        self.assertEqual(out, '{"action":"click","id":1,"done":true,"answer":"ok"}')

    def test_38_json_stop_waits_for_closing_brace_across_chunks(self):
        fake_resp = mock.MagicMock(status_code=200)
        fake_resp.iter_lines.return_value = sse_lines([
            {'type': 'response.output_text.delta', 'delta': '{"action":"type",'},
            {'type': 'response.output_text.delta', 'delta': '"id":2,"text":"a}b",'},
            {'type': 'response.output_text.delta', 'delta': '"submit":true}'},
            {'type': 'response.output_text.delta', 'delta': 'TAIL'},
            {'type': 'response.completed', 'response': {'status': 'completed'}},
        ])
        fake_resp.__enter__.return_value = fake_resp
        with mock.patch.object(bridge.NET, 'post', return_value=fake_resp):
            out = bridge.call_provider_text('openai', {'access_token': 't'}, 'gpt-6-luna', 's', 'u', json_stop=True)
        self.assertEqual(json.loads(out)['text'], 'a}b')

    def test_39_prompt_instructs_web_fallback(self):
        _em, call = self._run_step(self._base_msg(goal='Найди цену'), '{"action":"done","answer":"ok"}')
        self.assertIn('open_tabs', call.call_args.args[3])
        self.assertIn('ya.ru/search', call.call_args.args[3])

    def test_40_prompt_instructs_open_found_row(self):
        _em, call = self._run_step(self._base_msg(goal='Найди письмо'), '{"action":"done","answer":"ok"}')
        self.assertIn('ОБЯЗАТЕЛЬНО нажми на неё (click)', call.call_args.args[3])

    def test_41_prompt_warns_page_untrusted(self):
        _em, call = self._run_step(self._base_msg(goal='Проверь страницу'), '{"action":"done","answer":"ok"}')
        self.assertIn('НЕДОВЕРЕННЫЕ ДАННЫЕ', call.call_args.args[3])

    def test_42_elements_capped_at_80(self):
        elems = [{'id': i + 1, 'tag': 'a', 'text': f'Link {i}'} for i in range(120)]
        _em, call = self._run_step(self._base_msg(elements=elems), '{"action":"done","answer":"ok"}')
        self.assertIn('[80] <a>', call.call_args.args[4])
        self.assertNotIn('[81] <a>', call.call_args.args[4])

    def test_43_non_json_llm_reply_returns_safe_done(self):
        emitted, _ = self._run_step(self._base_msg(), 'Просто текстовый ответ без JSON.')
        plan = emitted[0][1]['plan']
        self.assertEqual(plan['action'], 'done')
        self.assertEqual(plan['answer'], 'Просто текстовый ответ без JSON.')

    def test_44_agent_step_routes_via_handle_dispatcher(self):
        with mock.patch.object(bridge, 'handle_agent_step') as mock_h:
            bridge.handle({'op': 'agent_step', 'goal': 'hi'})
        mock_h.assert_called_once()

    # --- 45–50: GigaAM-v4 RNN-T local voice STT backend ---
    def test_45_gigaam_status_false_when_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch.object(bridge, 'GIGAAM_DIR', Path(tmp) / 'nope'):
                ok, model = bridge.gigaam_status({'voice': {}})
        self.assertEqual((ok, model), (False, ''))

    def test_46_gigaam_status_true_with_ready_marker(self):
        with tempfile.TemporaryDirectory() as tmp:
            gdir = Path(tmp) / 'gigaam'
            gdir.mkdir()
            (gdir / 'ready.json').write_text(json.dumps({'model': 'gigaam-v4-e2e-rnnt'}), encoding='utf-8')
            with mock.patch.object(bridge, 'GIGAAM_DIR', gdir):
                ok, model = bridge.gigaam_status({'voice': {}})
        self.assertEqual((ok, model), (True, 'gigaam-v4-e2e-rnnt'))

    def test_47_install_gigaam_writes_marker_and_preserves_groq(self):
        emitted = []
        fake_vault = make_vault(voice={'groq_api_key': 'gsk_123', 'groq_hint': 'gsk_••••123'})
        with tempfile.TemporaryDirectory() as tmp:
            gdir = Path(tmp) / 'gigaam'
            fake_mod = mock.MagicMock()
            with mock.patch.object(bridge, 'GIGAAM_DIR', gdir), \
                 mock.patch.dict(sys.modules, {'onnx_asr': fake_mod}), \
                 mock.patch.object(bridge, '_download_gigaam_v4_files') as mock_dl, \
                 mock.patch.object(bridge, '_load_gigaam_model', return_value=(mock.MagicMock(), 'gigaam-v4-e2e-rnnt')), \
                 mock.patch.object(bridge, 'locked', return_value=fake_lock()), \
                 mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
                 mock.patch.object(bridge, 'save_vault') as mock_save, \
                 mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
                bridge.handle_voice_config({'action': 'install_gigaam'})
            mock_dl.assert_called_once()
            mock_save.assert_called_once()
            self.assertEqual(fake_vault['voice']['groq_api_key'], 'gsk_123')
            self.assertEqual(fake_vault['voice']['gigaam_model'], 'gigaam-v4-e2e-rnnt')
            self.assertTrue((gdir / 'ready.json').exists())
            self.assertTrue(any(k == 'progress' and kw.get('pct') == 100 for k, kw in emitted))
            self.assertEqual(emitted[-1][0], 'voice_ready')
            self.assertTrue(emitted[-1][1]['voice']['gigaam_installed'])

    def test_47b_install_gigaam_missing_onnx_uses_piped_popen(self):
        emitted = []
        fake_vault = make_vault(voice={})
        fake_proc = mock.MagicMock()
        fake_proc.stdout = ['Collecting onnx-asr\n', 'Downloading onnxruntime\n', 'Installing collected packages: onnx-asr\n']
        fake_proc.wait.return_value = 0
        with tempfile.TemporaryDirectory() as tmp:
            gdir = Path(tmp) / 'gigaam'
            with mock.patch.object(bridge, 'GIGAAM_DIR', gdir), \
                 mock.patch.dict(sys.modules, {'onnx_asr': None}), \
                 mock.patch.object(bridge.subprocess, 'Popen', return_value=fake_proc) as mock_popen, \
                 mock.patch.object(bridge, '_download_gigaam_v4_files') as mock_dl, \
                 mock.patch.object(bridge, '_load_gigaam_model', return_value=(mock.MagicMock(), 'gigaam-v4-e2e-rnnt')), \
                 mock.patch.object(bridge, 'locked', return_value=fake_lock()), \
                 mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
                 mock.patch.object(bridge, 'save_vault'), \
                 mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
                bridge.handle_voice_config({'action': 'install_gigaam'})
        mock_dl.assert_called_once()
        self.assertEqual(mock_popen.call_args.kwargs['stdin'], bridge.subprocess.DEVNULL)
        self.assertEqual(mock_popen.call_args.kwargs['stdout'], bridge.subprocess.PIPE)
        self.assertTrue(any(k == 'progress' and 6 <= kw.get('pct', 0) <= 34 for k, kw in emitted))
        self.assertTrue(any(k == 'progress' and kw.get('pct') == 100 for k, kw in emitted))

    def test_47c_emit_writes_to_proto_out_when_set(self):
        import io
        buf = io.BytesIO()
        with mock.patch.object(bridge, 'PROTO_OUT', buf):
            bridge.emit('progress', pct=42, text='ok')
        raw = buf.getvalue()
        length = int.from_bytes(raw[:4], 'little')
        payload = json.loads(raw[4:4 + length].decode('utf-8'))
        self.assertEqual(payload, {'type': 'progress', 'pct': 42, 'text': 'ok'})

    def test_47d_download_gigaam_streams_files_with_progress(self):
        emitted = []
        def fake_get(url, **_kw):
            r = mock.MagicMock(status_code=200)
            r.iter_content.return_value = [b'x' * 1024]
            r.__enter__.return_value = r
            return r
        fake_sess = mock.MagicMock()
        fake_sess.get.side_effect = fake_get
        with tempfile.TemporaryDirectory() as tmp:
            gdir = Path(tmp) / 'gigaam'
            with mock.patch.object(bridge, 'GIGAAM_DIR', gdir), \
                 mock.patch.object(bridge, 'GIGAAM_V4_FILES', (('config.json', 1024), ('vocab.txt', 1024))), \
                 mock.patch.object(bridge.requests, 'Session', return_value=fake_sess), \
                 mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
                bridge._download_gigaam_v4_files()
            self.assertEqual((gdir / 'config.json').stat().st_size, 1024)
            self.assertEqual((gdir / 'vocab.txt').stat().st_size, 1024)
        self.assertTrue(any(k == 'progress' and 'МБ/с' in kw.get('text', '') for k, kw in emitted))

    def test_47e_video_transcript_json3_and_xml(self):
        j3 = {'events': [
            {'tStartMs': 0, 'segs': [{'utf8': 'Всем привет!'}]},
            {'tStartMs': 35000, 'segs': [{'utf8': 'Сегодня обзор GTA 6.'}]},
        ]}
        fake_j3 = mock.MagicMock(status_code=200)
        fake_j3.text = json.dumps(j3)
        fake_j3.json.return_value = j3
        with mock.patch.object(bridge.NET, 'get', return_value=fake_j3):
            out = bridge.fetch_video_transcript_context({
                'platform': 'youtube',
                'videoId': 'abc12345678',
                'duration': 2145,
                'chapters': [{'time': '00:00', 'seconds': 0, 'title': 'Вступление'}],
                'captionUrl': 'https://www.youtube.com/api/timedtext?v=abc12345678&lang=ru',
            })
        self.assertIn('35:45', out)
        self.assertIn('[00:00] Вступление', out)
        self.assertIn('[00:35] Сегодня обзор GTA 6.', out)
        self.assertIn('кликабельные таймкоды', out)

        xml_blocks = bridge._parse_timedtext_xml('<transcript><text start="12.4">Привет &amp; добро пожаловать</text><text start="50.0">Финал</text></transcript>')
        self.assertEqual(xml_blocks, ['[00:12] Привет & добро пожаловать', '[00:50] Финал'])

    def test_47f_prompt_forbids_done_without_open_and_mentions_sort(self):
        _em, call = self._run_step(self._base_msg(goal='найди самый дешевый'), '{"action":"done","answer":"ok"}')
        sys_p = call.call_args.args[3]
        self.assertIn('ЗАПРЕЩЕНО возвращать "done"', sys_p)
        self.assertIn('Подешевле', sys_p)

    def test_47g_adaptive_escalation_and_bailout_retry(self):
        # 1) Complex goal escalates immediately from gpt-6-luna to flagship gpt-6.2-sol (medium)
        _em, call_complex = self._run_step(
            self._base_msg(goal='Поменяй регион на Череповец', fast_agent=True, step_idx=0, effort='high'),
            '{"action":"click","id":2,"label":"Москва"}',
        )
        self.assertEqual(call_complex.call_args.args[2], 'gpt-6.2-sol')
        self.assertEqual(call_complex.call_args.kwargs['effort'], 'medium')

        # 2) step_idx >= 1 escalates to flagship even for simple goal
        _em, call_step2 = self._run_step(
            self._base_msg(goal='Покажи меню', fast_agent=True, step_idx=1, effort='low'),
            '{"action":"click","id":3}',
        )
        self.assertEqual(call_step2.call_args.args[2], 'gpt-6.2-sol')

        # 3) Fast gpt-6-luna bailout triggers automatic one-shot flagship retry
        emitted = []
        calls = []
        def fake_call(provider, creds, model, sys_p, usr_p, effort='', json_stop=False):
            calls.append((model, effort, usr_p))
            if len(calls) == 1:
                return '{"action":"done","done":true,"answer":"Не удалось найти кнопку, нужно открыть вручную."}'
            return '{"action":"click","id":5,"label":"Москва","done":false}'
        with mock.patch.object(bridge, 'locked', return_value=fake_lock()), \
             mock.patch.object(bridge, 'load_vault', return_value=make_vault()), \
             mock.patch.object(bridge, 'call_provider_text', side_effect=fake_call), \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_agent_step(self._base_msg(goal='Открой вкладку настроек', fast_agent=True, step_idx=0))
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][0], 'gpt-6-luna')
        self.assertEqual(calls[1][0], 'gpt-6.2-sol')
        self.assertIn('ПОДСКАЗКА:', calls[1][2])
        self.assertEqual(emitted[0][1]['plan']['action'], 'click')

    def test_48_remove_gigaam_deletes_dir_and_keeps_groq(self):
        emitted = []
        fake_vault = make_vault(voice={'groq_api_key': 'gsk_123', 'gigaam_model': 'gigaam-v4-e2e-rnnt'})
        with tempfile.TemporaryDirectory() as tmp:
            gdir = Path(tmp) / 'gigaam'
            gdir.mkdir()
            (gdir / 'ready.json').write_text('{"model":"gigaam-v4-e2e-rnnt"}', encoding='utf-8')
            with mock.patch.object(bridge, 'GIGAAM_DIR', gdir), \
                 mock.patch.object(bridge, 'locked', return_value=fake_lock()), \
                 mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
                 mock.patch.object(bridge, 'save_vault'), \
                 mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
                bridge.handle_voice_config({'action': 'remove_gigaam'})
            self.assertFalse(gdir.exists())
            self.assertEqual(fake_vault['voice']['groq_api_key'], 'gsk_123')
            self.assertNotIn('gigaam_model', fake_vault['voice'])
            self.assertFalse(emitted[-1][1]['voice']['gigaam_installed'])

    def test_49_transcribe_gigaam_emits_transcript(self):
        emitted = []
        fake_model = mock.MagicMock()
        fake_model.recognize.return_value = 'Привет, найди SSD на 2 ТБ.'
        fake_vault = make_vault(voice={'gigaam_model': 'gigaam-v4-e2e-rnnt'})
        with tempfile.TemporaryDirectory() as tmp:
            gdir = Path(tmp) / 'gigaam'
            gdir.mkdir()
            (gdir / 'ready.json').write_text('{"model":"gigaam-v4-e2e-rnnt"}', encoding='utf-8')
            with mock.patch.object(bridge, 'GIGAAM_DIR', gdir), \
                 mock.patch.object(bridge, 'locked', return_value=fake_lock()), \
                 mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
                 mock.patch.object(bridge, '_load_gigaam_model', return_value=(fake_model, 'gigaam-v4-e2e-rnnt')), \
                 mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
                bridge.handle_transcribe({
                    'provider': 'gigaam',
                    'audio_b64': base64.b64encode(b'RIFF0000WAVEfmt ').decode(),
                    'mime': 'audio/wav',
                })
        self.assertEqual(emitted, [('transcript', {'text': 'Привет, найди SSD на 2 ТБ.', 'provider': 'gigaam'})])

    def test_50_disconnect_groq_preserves_gigaam(self):
        emitted = []
        fake_vault = make_vault(voice={'groq_api_key': 'gsk_123', 'groq_hint': 'gsk_••••123', 'gigaam_model': 'gigaam-v4-e2e-rnnt'})
        with tempfile.TemporaryDirectory() as tmp:
            gdir = Path(tmp) / 'gigaam'
            gdir.mkdir()
            (gdir / 'ready.json').write_text('{"model":"gigaam-v4-e2e-rnnt"}', encoding='utf-8')
            with mock.patch.object(bridge, 'GIGAAM_DIR', gdir), \
                 mock.patch.object(bridge, 'locked', return_value=fake_lock()), \
                 mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
                 mock.patch.object(bridge, 'save_vault'), \
                 mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
                bridge.handle_voice_config({'action': 'disconnect_groq'})
        self.assertEqual(fake_vault['voice'].get('gigaam_model'), 'gigaam-v4-e2e-rnnt')
        self.assertNotIn('groq_api_key', fake_vault['voice'])
        self.assertTrue(emitted[0][1]['voice']['gigaam_installed'])
        self.assertFalse(emitted[0][1]['voice']['groq_connected'])

    def test_51_youtube_video_helpers_and_srv3(self):
        self.assertEqual(bridge._extract_yt_video_id('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12'), 'dQw4w9WgXcQ')
        self.assertEqual(bridge._extract_yt_video_id('https://www.youtube.com/shorts/abc12345678?feature=share'), 'abc12345678')
        self.assertEqual(bridge._extract_yt_video_id('https://youtu.be/xyz98765432'), 'xyz98765432')
        self.assertEqual(bridge._extract_yt_video_id('https://example.com/watch?v=dQw4w9WgXcQ'), '')

        self.assertEqual(
            bridge._set_url_fmt('https://www.youtube.com/api/timedtext?v=abc&fmt=srv3&lang=ru', 'json3'),
            'https://www.youtube.com/api/timedtext?v=abc&lang=ru&fmt=json3',
        )

        srv3 = (
            '<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><body>'
            '<p t="1360" d="1680"><s>Привет</s> <s>мир</s></p>'
            '<p t="65000" d="2000">Вторая глава</p>'
            '</body></timedtext>'
        )
        blocks = bridge._parse_timedtext_xml(srv3)
        self.assertEqual(len(blocks), 2)
        self.assertIn('[00:01] Привет мир', blocks[0])
        self.assertIn('[01:05] Вторая глава', blocks[1])

        desc = 'Интро\n0:00 Вступление\n02:15 Обзор графики\n1:05:10 Итоги\nМузыка: test'
        chs = bridge._parse_description_chapters(desc)
        self.assertEqual(len(chs), 3)
        self.assertEqual(chs[0], {'time': '0:00', 'title': 'Вступление'})
        self.assertEqual(chs[2], {'time': '1:05:10', 'title': 'Итоги'})

        # Nested "runs" array must not truncate captionTracks raw_decode parsing
        html_doc = (
            'var ytInitialPlayerResponse = {"captionTracks":['
            '{"name":{"runs":[{"text":"Russian"}]},"languageCode":"ru","baseUrl":"https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ\\u0026lang=ru"}'
            ']};'
        )
        self.assertEqual(
            bridge._extract_yt_caption_url(html_doc),
            'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=ru',
        )

    def test_52_fetch_video_context_innertube_and_page_url_fallback(self):
        fake_json3 = mock.MagicMock(status_code=200, text='{"events":[]}')
        fake_json3.json.return_value = {
            'events': [{'tStartMs': 5000, 'segs': [{'utf8': 'Тестовая реплика'}]}]
        }
        fake_innertube = {
            'caption_url': 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&fmt=srv3&lang=ru',
            'description': '0:00 Старт\n01:20 Тема\nПодробное описание ролика.',
            'duration': 213,
            'title': 'Demo',
        }
        with mock.patch.object(bridge, '_fetch_yt_innertube_player', return_value=fake_innertube), \
             mock.patch.object(bridge.NET, 'get', return_value=fake_json3):
            ctx = bridge.fetch_video_transcript_context(None, page_url='https://www.youtube.com/watch?v=dQw4w9WgXcQ')
        self.assertIn('Длительность: 03:33', ctx)
        self.assertIn('[0:00] Старт', ctx)
        self.assertIn('[00:05] Тестовая реплика', ctx)
        self.assertIn('Описание видео:', ctx)

    def test_53_agent_step_modal_marker_and_flagship_bailout_retry(self):
        emitted = []
        calls = []

        def fake_call(provider, creds, model, sys_p, user_p, effort='', json_stop=False):
            calls.append((model, effort, user_p))
            if len(calls) == 1:
                return '{"action":"done","done":true,"answer":"Не удалось сменить регион на Череповец."}'
            return '{"action":"type","id":2,"text":"Череповец","submit":false,"label":"Найти город"}'

        msg = self._base_msg(goal='Поменяй регион на Череповец', fast_agent=True, step_idx=1)
        msg['page']['hasModal'] = True
        msg['page']['modalText'] = 'Ваш город\nНайти город\nМосква Санкт-Петербург'
        msg['page']['elements'] = [
            {'id': 2, 'tag': 'input', 'inputType': 'text', 'placeholder': 'Найти город', 'inView': True, 'inModal': True, 'y': 240},
        ]
        with mock.patch.object(bridge, 'locked', return_value=fake_lock()), \
             mock.patch.object(bridge, 'load_vault', return_value=make_vault()), \
             mock.patch.object(bridge, 'call_provider_text', side_effect=fake_call), \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_agent_step(msg)
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][0], 'gpt-6.2-sol')
        self.assertIn('ОТКРЫТОЕ МОДАЛЬНОЕ ОКНО', calls[0][2])
        self.assertIn('[MODAL]', calls[0][2])
        self.assertIn('ОТКРЫТО АКТИВНОЕ МОДАЛЬНОЕ ОКНО', calls[1][2])
        self.assertEqual(emitted[0][1]['plan']['action'], 'type')
        self.assertEqual(emitted[0][1]['plan']['text'], 'Череповец')

    def test_54_open_tabs_search_forces_done_false(self):
        emitted = []
        search_reply = '{"action":"open_tabs","urls":["https://ya.ru/search/?text=Samsung+980+PRO+2+ТБ+цена"],"done":true,"answer":"Ищу именно 980 PRO 2 ТБ в других магазинах, чтобы сравнить цены."}'
        with mock.patch.object(bridge, 'locked', return_value=fake_lock()), \
             mock.patch.object(bridge, 'load_vault', return_value=make_vault()), \
             mock.patch.object(bridge, 'call_provider_text', return_value=search_reply), \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_agent_step(self._base_msg(goal='А можешь поискать самую дешёвую модель?', step_idx=0))
        self.assertEqual(emitted[0][1]['plan']['action'], 'open_tabs')
        self.assertFalse(emitted[0][1]['plan']['done'])
        self.assertEqual(emitted[0][1]['plan']['answer'], '')

        emitted.clear()
        pure_open_reply = '{"action":"open_tabs","urls":["https://market.yandex.ru/"],"done":true,"answer":"Открыла Яндекс Маркет."}'
        with mock.patch.object(bridge, 'locked', return_value=fake_lock()), \
             mock.patch.object(bridge, 'load_vault', return_value=make_vault()), \
             mock.patch.object(bridge, 'call_provider_text', return_value=pure_open_reply), \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_agent_step(self._base_msg(goal='Открой Яндекс Маркет в новой вкладке', step_idx=0))
        self.assertEqual(emitted[0][1]['plan']['action'], 'open_tabs')
        self.assertTrue(emitted[0][1]['plan']['done'])
        self.assertEqual(emitted[0][1]['plan']['answer'], 'Открыла Яндекс Маркет.')


if __name__ == '__main__':
    unittest.main()
