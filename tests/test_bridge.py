import base64
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'native'))

import bridge  # noqa: E402


def sse_lines(events):
    lines = []
    for ev in events:
        if ev == '[DONE]':
            lines.append(b'data: [DONE]')
            lines.append(b'')
        else:
            lines.append(b'data: ' + json.dumps(ev, ensure_ascii=False).encode('utf-8'))
            lines.append(b'')
    return lines


class VaultAndHelpersTests(unittest.TestCase):
    def test_legacy_vault_migration_and_idempotency(self):
        legacy = {
            'host': 'urn:uuid:1234',
            'client_id': 'cli-1',
            'sub': 'user-1',
            'email': 'u@example.com',
            'connection': 'conn-1',
            'access_token': 'tok-1',
            'refresh_token': 'ref-1',
            'expires': 9999999999,
        }
        v = bridge.normalize_vault(legacy)
        self.assertEqual(v['version'], 2)
        self.assertEqual(v['providers']['openai']['email'], 'u@example.com')
        self.assertEqual(v['providers']['anthropic'], {})
        self.assertEqual(v['providers']['gemini'], {})
        self.assertEqual(v['providers']['gigachat'], {})
        self.assertEqual(v['voice'], {})
        # Idempotent
        self.assertEqual(bridge.normalize_vault(v), v)

    def test_vault_preserves_voice_section(self):
        v = {
            'version': 2,
            'providers': {'openai': {}, 'anthropic': {}, 'gemini': {}, 'gigachat': {}},
            'voice': {'groq_api_key': 'gsk_abc123456', 'groq_hint': 'gsk_••••3456'},
        }
        round_tripped = bridge.normalize_vault(json.loads(json.dumps(bridge.normalize_vault(v))))
        self.assertEqual(round_tripped['voice'], v['voice'])

    def test_mask_secret(self):
        self.assertEqual(bridge.mask_secret('sk-ant-api03-abcdef123456'), 'sk-ant-••••3456')
        self.assertEqual(bridge.mask_secret('sk-1234567890'), 'sk-1••••7890')
        self.assertEqual(bridge.mask_secret('gsk_1234567890'), 'gsk_••••7890')
        self.assertEqual(bridge.mask_secret(''), '')
        self.assertEqual(bridge.mask_secret('abc'), '••••bc')

    def test_normalize_gigachat_key(self):
        raw = 'client123:secret456'
        encoded = bridge.normalize_gigachat_key(raw)
        self.assertEqual(base64.b64decode(encoded).decode('utf-8'), raw)
        self.assertEqual(bridge.normalize_gigachat_key('Basic ' + encoded), encoded)
        with self.assertRaises(bridge.Problem):
            bridge.normalize_gigachat_key('   ')

    def test_parse_gigachat_expiry(self):
        self.assertAlmostEqual(bridge.parse_gigachat_expiry({'expires_at': 1700000000000}), 1700000000.0)
        self.assertAlmostEqual(bridge.parse_gigachat_expiry({'expires_at': 1700000000}), 1700000000.0)
        self.assertGreater(bridge.parse_gigachat_expiry({'expires_in': 1800}), 1000.0)

    def test_error_codes(self):
        self.assertEqual(bridge.error_code({}, 401), 'login')
        self.assertEqual(bridge.error_code({}, 429), 'rate')
        self.assertEqual(bridge.error_code({'type': 'overloaded_error'}, 500), 'server')
        self.assertEqual(bridge.error_code({'type': 'rate_limit_error'}, 429), 'rate')
        self.assertEqual(bridge.error_code({'code': 'insufficient_quota'}, 400), 'limit')
        self.assertEqual(bridge.error_code({'param': 'model'}, 400), 'model')
        self.assertEqual(bridge.error_code({'message': 'invalid output_config effort'}, 400), 'effort')
        self.assertEqual(bridge.error_code({'code': 'context_length_exceeded'}, 400), 'size')

    def test_reasoning_levels_helpers(self):
        self.assertEqual(bridge.anthropic_levels('claude-opus-4-8'), ['low', 'medium', 'high', 'xhigh', 'max'])
        self.assertEqual(bridge.anthropic_levels('claude-sonnet-4-6'), ['low', 'medium', 'high'])
        self.assertEqual(bridge.anthropic_levels('claude-haiku-4-5'), [])
        self.assertEqual(bridge.gigachat_levels('GigaChat-2-Max'), ['low', 'medium', 'high'])
        self.assertEqual(bridge.gigachat_levels('GigaChat-3-Ultra'), ['low', 'medium', 'high'])
        self.assertEqual(bridge.gigachat_levels('GigaChat'), [])
        self.assertEqual(bridge.gemini_levels('gemini-2.5-pro'), ['low', 'medium', 'high'])
        self.assertEqual(bridge.gemini_levels('gemini-3.8-flash'), ['low', 'medium', 'high'])
        self.assertEqual(bridge.gemini_levels('gemini-2.0-flash-lite'), [])

    def test_verify_id_uses_clock_skew_leeway_and_relaxed_issuer(self):
        fake_jwt = mock.MagicMock()
        fake_jwt.get_unverified_header.return_value = {'alg': 'RS256', 'kid': 'k1'}
        fake_jwt.PyJWK.from_dict.return_value = mock.Mock(key='pub')
        fake_jwt.decode.return_value = {'sub': 'u1', 'iss': 'https://auth.openai.com/', 'aud': 'cli', 'exp': 9999999999, 'nonce': 'n1'}
        fake_resp = mock.MagicMock()
        fake_resp.status_code = 200
        fake_resp.json.return_value = {'keys': [{'kid': 'k1', 'kty': 'RSA'}]}
        fake_resp.__enter__.return_value = fake_resp
        with mock.patch.object(bridge, 'jwt', fake_jwt), mock.patch.object(bridge.NET, 'get', return_value=fake_resp):
            claims = bridge.verify_id('tok', 'cli', 'n1', None)
        self.assertEqual(claims['sub'], 'u1')
        self.assertEqual(fake_jwt.decode.call_args.kwargs['leeway'], 120)


class RequestBodyTests(unittest.TestCase):
    def test_openai_anthropic_gigachat_bodies(self):
        msg = {
            'model': 'test-model',
            'effort': 'high',
            'system': 'Context from search',
            'input': [
                {'role': 'user', 'content': 'Hi'},
                {'role': 'assistant', 'content': 'Hello'},
                {'role': 'user', 'content': 'Explain'},
            ],
        }
        oa = bridge.request_body(msg)
        self.assertEqual(oa['instructions'], 'Context from search')
        self.assertEqual(oa['reasoning'], {'effort': 'high'})
        self.assertFalse(oa['store'])

        an = bridge.anthropic_request_body(msg)
        self.assertEqual(an['system'], 'Context from search')
        self.assertEqual(an['output_config'], {'effort': 'high'})
        self.assertEqual(an['max_tokens'], 16384)

        gc = bridge.gigachat_request_body(msg)
        self.assertEqual(gc['messages'][0], {'role': 'system', 'content': 'Context from search'})
        self.assertEqual(gc['reasoning_effort'], 'high')
        self.assertEqual(len(gc['messages']), 4)

        gm25 = bridge.gemini_request_body(dict(msg, model='gemini-2.5-pro', effort='high'))
        self.assertEqual(gm25['systemInstruction'], {'parts': [{'text': 'Context from search'}]})
        self.assertEqual(gm25['contents'][1]['role'], 'model')
        self.assertEqual(gm25['generationConfig']['thinkingConfig']['thinkingBudget'], 24576)

        gm3 = bridge.gemini_request_body(dict(msg, model='gemini-3.8-flash', effort='low'))
        self.assertEqual(gm3['generationConfig']['thinkingConfig']['thinkingLevel'], 'low')

    def test_invalid_alternation_rejected(self):
        with self.assertRaises(bridge.Problem):
            bridge.request_body({'model': 'x', 'input': [{'role': 'user', 'content': 'a'}, {'role': 'user', 'content': 'b'}]})

    def test_multimodal_images_bodies(self):
        img_b64 = base64.b64encode(b'\xff\xd8\xff\xe0fakejpeg').decode()
        msg = {
            'model': 'gpt-6.2-sol',
            'input': [{'role': 'user', 'content': 'Что на скриншоте?'}],
            'images': [{'mime': 'image/jpeg', 'data': img_b64}],
        }
        oa = bridge.request_body(msg)
        self.assertIsInstance(oa['input'][0]['content'], list)
        self.assertEqual(oa['input'][0]['content'][0]['type'], 'input_text')
        self.assertEqual(oa['input'][0]['content'][1]['type'], 'input_image')
        self.assertTrue(oa['input'][0]['content'][1]['image_url'].startswith('data:image/jpeg;base64,'))

        an = bridge.anthropic_request_body(msg)
        self.assertEqual(an['messages'][0]['content'][0]['type'], 'image')
        self.assertEqual(an['messages'][0]['content'][0]['source']['media_type'], 'image/jpeg')
        self.assertEqual(an['messages'][0]['content'][1]['type'], 'text')

        gm = bridge.gemini_request_body(msg)
        self.assertEqual(gm['contents'][0]['parts'][1]['inlineData']['mimeType'], 'image/jpeg')

        bad = dict(msg, images=[{'mime': 'image/svg+xml', 'data': img_b64}])
        with self.assertRaises(bridge.Problem):
            bridge.request_body(bad)

    def test_files_pdf_xlsx_docx_and_text(self):
        import io, zipfile
        # PDF native parts
        pdf_b64 = base64.b64encode(b'%PDF-1.4\nfakepdf').decode()
        pdf_msg = {
            'model': 'gpt-6.2-sol',
            'input': [{'role': 'user', 'content': 'Разбери PDF'}],
            'files': [{'name': 'report.pdf', 'mime': 'application/pdf', 'data': pdf_b64}],
        }
        oa = bridge.request_body(pdf_msg)
        self.assertEqual(oa['input'][0]['content'][1]['type'], 'input_file')
        self.assertEqual(oa['input'][0]['content'][1]['filename'], 'report.pdf')
        an = bridge.anthropic_request_body(pdf_msg)
        self.assertEqual(an['messages'][0]['content'][0]['type'], 'document')
        gm = bridge.gemini_request_body(pdf_msg)
        self.assertEqual(gm['contents'][0]['parts'][1]['inlineData']['mimeType'], 'application/pdf')

        # In-memory .xlsx
        xbuf = io.BytesIO()
        with zipfile.ZipFile(xbuf, 'w') as zf:
            zf.writestr('xl/sharedStrings.xml', '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Товар</t></si><si><t>Цена</t></si></sst>')
            zf.writestr('xl/worksheets/sheet1.xml', '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row><row><c t="inlineStr"><is><t>Ассет</t></is></c><c><v>199</v></c></row></sheetData></worksheet>')
        xlsx_b64 = base64.b64encode(xbuf.getvalue()).decode()
        xmsg = {
            'model': 'GigaChat-2-Max',
            'input': [{'role': 'user', 'content': 'Посчитай'}],
            'files': [{'name': 'prices.xlsx', 'mime': bridge.XLSX_MIME, 'data': xlsx_b64}],
        }
        gc = bridge.gigachat_request_body(xmsg)
        self.assertIn('Товар | Цена', gc['messages'][0]['content'])
        self.assertIn('Ассет | 199', gc['messages'][0]['content'])

        # In-memory .docx
        dbuf = io.BytesIO()
        with zipfile.ZipFile(dbuf, 'w') as zf:
            zf.writestr('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Привет из Word</w:t></w:r></w:p></w:body></w:document>')
        docx_b64 = base64.b64encode(dbuf.getvalue()).decode()
        dmsg = {
            'model': 'gpt-6.2-sol',
            'input': [{'role': 'user', 'content': 'Перескажи'}],
            'files': [{'name': 'doc.docx', 'mime': bridge.DOCX_MIME, 'data': docx_b64}],
        }
        oa_d = bridge.request_body(dmsg)
        self.assertIn('Привет из Word', oa_d['input'][0]['content'])

        # Plain text
        tmsg = {
            'model': 'gpt-6.2-sol',
            'input': [{'role': 'user', 'content': 'Проверь'}],
            'files': [{'name': 'notes.csv', 'mime': 'text/csv', 'text': 'a,b\n1,2'}],
        }
        self.assertIn('a,b\n1,2', bridge.request_body(tmsg)['input'][0]['content'])

    def test_win_input_struct_size(self):
        import ctypes, sys
        if sys.platform == 'win32':
            INPUT, _KEYBDINPUT = bridge.build_win_input_struct()
            expected = 40 if ctypes.sizeof(ctypes.c_void_p) == 8 else 28
            self.assertEqual(ctypes.sizeof(INPUT), expected)


class StreamTests(unittest.TestCase):
    def collect(self, fn, events):
        emitted = []
        with mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            fn(sse_lines(events))
        return emitted

    def test_stream_openai_with_thinking_and_usage(self):
        out = self.collect(bridge.stream_openai, [
            {'type': 'response.reasoning_summary_part.added'},
            {'type': 'response.reasoning_summary_text.delta', 'delta': 'Think '},
            {'type': 'response.output_text.delta', 'delta': 'Answer'},
            {'type': 'response.completed', 'response': {'status': 'completed', 'usage': {'input_tokens': 12, 'output_tokens': 34}}},
        ])
        self.assertEqual(out[0][0], 'thinking')
        self.assertEqual(out[1], ('thinking', {'text': 'Think '}))
        self.assertEqual(out[2], ('delta', {'text': 'Answer'}))
        self.assertEqual(out[3][0], 'done')
        self.assertEqual(out[3][1]['usage'], {'input_tokens': 12, 'output_tokens': 34})

    def test_stream_anthropic_with_thinking_and_usage(self):
        out = self.collect(bridge.stream_anthropic, [
            {'type': 'message_start', 'message': {'usage': {'input_tokens': 25}}},
            {'type': 'content_block_start', 'content_block': {'type': 'thinking'}},
            {'type': 'content_block_delta', 'delta': {'type': 'thinking_delta', 'thinking': 'Hmm'}},
            {'type': 'content_block_delta', 'delta': {'type': 'text_delta', 'text': 'Claude '}},
            {'type': 'content_block_delta', 'delta': {'type': 'text_delta', 'text': 'reply'}},
            {'type': 'message_delta', 'usage': {'output_tokens': 18}},
            {'type': 'message_stop'},
        ])
        self.assertIn(('thinking', {'text': 'Hmm'}), out)
        self.assertIn(('delta', {'text': 'Claude '}), out)
        self.assertIn(('delta', {'text': 'reply'}), out)
        done = out[-1]
        self.assertEqual(done[0], 'done')
        self.assertEqual(done[1]['usage'], {'input_tokens': 25, 'output_tokens': 18})

    def test_stream_anthropic_interrupted(self):
        with self.assertRaises(bridge.Problem) as ctx:
            self.collect(bridge.stream_anthropic, [
                {'type': 'content_block_delta', 'delta': {'type': 'text_delta', 'text': 'Partial'}},
            ])
        self.assertEqual(str(ctx.exception), 'interrupted')

    def test_stream_gigachat_with_reasoning_and_usage(self):
        out = self.collect(bridge.stream_gigachat, [
            {'choices': [{'delta': {'role': 'assistant', 'reasoning_content': 'step 1'}}]},
            {'choices': [{'delta': {'content': 'Привет, '}}]},
            {'choices': [{'delta': {'content': 'мир!'}, 'finish_reason': 'stop'}],
             'usage': {'prompt_tokens': 10, 'completion_tokens': 5, 'total_tokens': 15}},
            '[DONE]',
        ])
        self.assertEqual(out[0], ('thinking', {'text': 'step 1'}))
        self.assertEqual(out[1], ('delta', {'text': 'Привет, '}))
        self.assertEqual(out[2], ('delta', {'text': 'мир!'}))
        self.assertEqual(out[3][0], 'done')
        self.assertEqual(out[3][1]['usage'], {'input_tokens': 10, 'output_tokens': 5})

    def test_stream_gemini_with_thinking_and_usage(self):
        out = self.collect(bridge.stream_gemini, [
            {'candidates': [{'content': {'parts': [{'thought': True, 'text': 'Checking facts'}]}}]},
            {'candidates': [{'content': {'parts': [{'text': 'Hello '}]}}]},
            {'candidates': [{'content': {'parts': [{'text': 'Gemini'}]}}],
             'usageMetadata': {'promptTokenCount': 20, 'candidatesTokenCount': 10, 'thoughtsTokenCount': 5}},
        ])
        self.assertEqual(out[0], ('thinking', {'text': 'Checking facts'}))
        self.assertEqual(out[1], ('delta', {'text': 'Hello '}))
        self.assertEqual(out[2], ('delta', {'text': 'Gemini'}))
        self.assertEqual(out[3][0], 'done')
        self.assertEqual(out[3][1]['usage'], {'input_tokens': 20, 'output_tokens': 15})

    def test_transcribe_openai_and_fallback_error(self):
        fake_vault = {
            'version': 2,
            'providers': {
                'openai': {
                    'access_token': 'tok',
                    'connection': 'c1',
                    'expires': 9999999999,
                    'models': [{'id': 'gpt-6.3-astra', 'label': 'GPT-6.3-Astra', 'levels': ['low', 'medium', 'high']}],
                },
                'anthropic': {},
                'gemini': {'api_key': 'AIza-test', 'connection': 'g1'},
                'gigachat': {},
            },
        }
        fake_ctx = mock.MagicMock()
        fake_ctx.__enter__.return_value = None
        audio_raw = base64.b64encode(b'audio').decode()

        # 1) Primary path: Responses API input_audio
        fake_resp_ok = mock.MagicMock(status_code=200)
        fake_resp_ok.json.return_value = {
            'output': [{'content': [{'type': 'output_text', 'text': 'Привет из Responses'}]}]
        }
        fake_resp_ok.__enter__.return_value = fake_resp_ok
        emitted = []
        captured = {}
        def fake_post(url, **kwargs):
            captured['url'] = url
            captured['json'] = kwargs.get('json')
            return fake_resp_ok
        with mock.patch.object(bridge, 'locked', return_value=fake_ctx), \
             mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
             mock.patch.object(bridge.NET, 'post', side_effect=fake_post), \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_transcribe({'provider': 'openai', 'audio_b64': audio_raw, 'mime': 'audio/webm', 'model': 'gpt-6.3-astra'})
        self.assertTrue(captured['url'].endswith('/responses'))
        self.assertEqual(captured['json']['reasoning'], {'effort': 'low'})
        parts = captured['json']['input'][0]['content']
        self.assertEqual(parts[0]['type'], 'input_audio')
        self.assertTrue(parts[0]['audio_url'].startswith('data:audio/webm;base64,'))
        self.assertEqual(parts[1]['type'], 'input_text')
        self.assertEqual(emitted, [('transcript', {'text': 'Привет из Responses', 'provider': 'openai'})])

        # 2) Fallback: Responses 400 -> /audio/transcriptions 200
        fake_400 = mock.MagicMock(status_code=400)
        fake_400.__enter__.return_value = fake_400
        fake_audio_ok = mock.MagicMock(status_code=200)
        fake_audio_ok.json.return_value = {'text': 'Привет мир'}
        fake_audio_ok.__enter__.return_value = fake_audio_ok
        emitted.clear()
        with mock.patch.object(bridge, 'locked', return_value=fake_ctx), \
             mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
             mock.patch.object(bridge.NET, 'post', side_effect=[fake_400, fake_audio_ok]), \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_transcribe({'provider': 'openai', 'audio_b64': audio_raw, 'mime': 'audio/webm'})
        self.assertEqual(emitted, [('transcript', {'text': 'Привет мир', 'provider': 'openai'})])

        # 3) Both fail -> voice_unavailable
        fake_403 = mock.MagicMock(status_code=403)
        fake_403.__enter__.return_value = fake_403
        with mock.patch.object(bridge, 'locked', return_value=fake_ctx), \
             mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
             mock.patch.object(bridge.NET, 'post', return_value=fake_403), \
             mock.patch.object(bridge, 'log_diag'):
            with self.assertRaises(bridge.Problem) as ctx:
                bridge.handle_transcribe({'provider': 'openai', 'audio_b64': audio_raw})
        self.assertEqual(str(ctx.exception), 'voice_unavailable')

    def test_transcribe_gemini(self):
        fake_vault = {
            'version': 2,
            'providers': {
                'openai': {}, 'anthropic': {},
                'gemini': {'api_key': 'AIza-test', 'connection': 'g1'},
                'gigachat': {},
            },
        }
        fake_ctx = mock.MagicMock()
        fake_ctx.__enter__.return_value = None
        fake_ok = mock.MagicMock(status_code=200)
        fake_ok.json.return_value = {'candidates': [{'content': {'parts': [{'text': 'Текст из Gemini'}]}}]}
        fake_ok.__enter__.return_value = fake_ok
        emitted = []
        with mock.patch.object(bridge, 'locked', return_value=fake_ctx), \
             mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
             mock.patch.object(bridge.NET, 'post', return_value=fake_ok), \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_transcribe({'provider': 'gemini', 'audio_b64': base64.b64encode(b'audio').decode(), 'mime': 'audio/webm'})
        self.assertEqual(emitted, [('transcript', {'text': 'Текст из Gemini', 'provider': 'gemini'})])

    def test_groq_voice_config_and_transcribe(self):
        import tempfile

        fake_ctx = mock.MagicMock()
        fake_ctx.__enter__.return_value = None
        emitted = []

        # 1) Invalid Groq key (401 on /models) raises auth_key and never writes vault
        fake_models_401 = mock.MagicMock(status_code=401)
        fake_models_401.__enter__.return_value = fake_models_401
        with mock.patch.object(bridge.NET, 'get', return_value=fake_models_401), \
             mock.patch.object(bridge, 'save_vault') as mock_save:
            with self.assertRaises(bridge.Problem) as ctx:
                bridge.handle_voice_config({'action': 'connect_groq', 'api_key': 'gsk_badkey12345'})
        self.assertEqual(str(ctx.exception), 'auth_key')
        mock_save.assert_not_called()

        # 2) Real save_vault -> load_vault round-trip (DPAPI mocked as identity bytes)
        fake_models_200 = mock.MagicMock(status_code=200)
        fake_models_200.__enter__.return_value = fake_models_200
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            tmp_account = tmp_dir / 'account.bin'
            with mock.patch.object(bridge, 'DIRECTORY', tmp_dir), \
                 mock.patch.object(bridge, 'ACCOUNT', tmp_account), \
                 mock.patch.object(bridge.win32crypt, 'CryptProtectData', side_effect=lambda data, *_a: data), \
                 mock.patch.object(bridge.win32crypt, 'CryptUnprotectData', side_effect=lambda data, *_a: ('desc', data)), \
                 mock.patch.object(bridge, 'locked', return_value=fake_ctx), \
                 mock.patch.object(bridge.NET, 'get', return_value=fake_models_200) as mock_get, \
                 mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
                bridge.handle_voice_config({'action': 'connect_groq', 'api_key': 'gsk_test1234567890'})
                self.assertEqual(mock_get.call_args.args[0], 'https://api.groq.com/openai/v1/models')
                reloaded = bridge.load_vault()
                self.assertEqual(reloaded['voice']['groq_api_key'], 'gsk_test1234567890')
                self.assertEqual(reloaded['voice']['groq_hint'], 'gsk_••••7890')
                self.assertEqual(emitted[0][0], 'voice_ready')
                self.assertTrue(emitted[0][1]['voice']['groq_connected'])

                fake_ok = mock.MagicMock(status_code=200)
                fake_ok.json.return_value = {'text': 'Привет из Groq'}
                fake_ok.__enter__.return_value = fake_ok
                captured = {}
                def fake_post(url, **kwargs):
                    captured['url'] = url
                    captured['data'] = kwargs.get('data')
                    return fake_ok
                emitted.clear()
                with mock.patch.object(bridge.NET, 'post', side_effect=fake_post):
                    bridge.handle_transcribe({'provider': 'groq', 'audio_b64': base64.b64encode(b'audio').decode(), 'mime': 'audio/webm'})
                self.assertEqual(captured['url'], 'https://api.groq.com/openai/v1/audio/transcriptions')
                self.assertEqual(captured['data']['model'], 'whisper-large-v3-turbo')
                self.assertNotIn('language', captured['data'])
                self.assertEqual(emitted, [('transcript', {'text': 'Привет из Groq', 'provider': 'groq'})])

                emitted.clear()
                bridge.handle_voice_config({'action': 'disconnect_groq'})
                self.assertFalse(emitted[0][1]['voice']['groq_connected'])
                self.assertEqual(bridge.load_vault()['voice'], {})

    def test_win_dictate(self):
        emitted = []
        with mock.patch.object(bridge, 'trigger_windows_dictation') as mock_trig, \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_win_dictate()
        mock_trig.assert_called_once()
        self.assertEqual(emitted, [('dictate_triggered', {})])


class ShoppingTests(unittest.TestCase):
    def test_detect_product_info_ru_and_au(self):
        ru = bridge.detect_product_info({
            'title': 'Купить Samsung 1Tb M.2 (MZ-V9P1T0BW) (EAC) в Москве — Цифрус',
            'url': 'https://www.cifrus.ru/description/1/samsung_mz-v9p1t0bw',
            'domain': 'cifrus.ru',
            'excerpt': 'Цена: 24980 руб. Скорость чтения 7450 МБ/с',
        })
        self.assertEqual(ru['region'], 'RU')
        self.assertEqual(ru['currency'], 'RUB')
        self.assertEqual(ru['price'], 24980.0)
        self.assertEqual(ru['sku'], 'MZ-V9P1T0BW')

        au = bridge.detect_product_info({
            'title': 'Lexar NS100 SATA III 2.5" SSD - 2TB | PLE Computers',
            'url': 'https://www.ple.com.au/products/685870/lexar-ns100-2tb',
            'domain': 'ple.com.au',
            'mpn': 'LNS100-2TRB',
            'price': '439',
            'currency': 'AUD',
        })
        self.assertEqual(au['region'], 'AU')
        self.assertEqual(au['currency'], 'AUD')
        self.assertEqual(au['price'], 439.0)
        self.assertEqual(au['sku'], 'LNS100-2TRB')

    def test_parse_cena7_and_staticice_parsers(self):
        c7_search = (
            "<div class='list-img h'>"
            "<a href='/product/samsung-mz-v9p1t0bw'>"
            "<img src='https://data.n-katalog.ru/img/product/ssd/small/abc.avif' "
            "onerror=\"this.src='/img/no-photo.png';\" alt='SSD Samsung 990 PRO MZ-V9P1T0BW'>"
            "</a></div><span>17708 до 28610 руб.</span>"
        )
        cards = bridge._parse_cena7_cards(c7_search)
        self.assertEqual(len(cards), 1)
        self.assertEqual(cards[0]['image_url'], 'https://data.n-katalog.ru/img/product/ssd/small/abc.avif')
        self.assertEqual(cards[0]['price'], 17708.0)

        c7_detail = (
            '<a href="/product/samsung-mz-v9p1t0bw/offer/sly.ru">SLY Computers →</a>'
            '<a href="/product/samsung-mz-v9p1t0bw/offer/sly.ru">17708 руб.</a>'
            '<a href="/product/samsung-mz-v9p1t0bw/offer/e2e4online.ru">E2e4online →</a>'
            '<a href="/product/samsung-mz-v9p1t0bw/offer/e2e4online.ru">25998 руб.</a>'
        )
        offers = bridge._parse_cena7_detail_offers(
            c7_detail, 'https://cena7.ru/product/samsung-mz-v9p1t0bw',
            cards[0]['image_url'], cards[0]['title'], current_price=24980.0,
        )
        self.assertEqual(len(offers), 2)
        self.assertEqual(offers[0]['store'], 'SLY Computers')
        self.assertEqual(offers[0]['price'], 17708.0)
        self.assertIn('−29%', offers[0]['savings_text'])

        si_html = (
            '<tr><td><a href="/cgi-bin/redirect.cgi?name=Scorptec&amp;linkid=2&amp;'
            'newurl=https%3A%2F%2Fwww.scorptec.com.au%2Fproduct%2F123">$408.00</a></td>'
            '<td>[LNS100-2TRB] Lexar NS100 2TB SATA SSD | www.scorptec.com.au | updated: 20-12-2026</td></tr>'
            '<tr><td><a href="/cgi-bin/redirect.cgi?name=PLE&amp;linkid=2&amp;'
            'newurl=https%3A%2F%2Fwww.ple.com.au%2Fproduct%2F456">$439.00</a></td>'
            '<td>Lexar NS100 2TB SATA SSD | www.ple.com.au | updated: 20-12-2026</td></tr>'
        )
        si = bridge._parse_staticice_rows(si_html, current_domain='ple.com.au', current_price=439.0)
        self.assertEqual(len(si), 2)
        self.assertEqual(si[0]['url'], 'https://www.scorptec.com.au/product/123')
        self.assertEqual(si[0]['store'], 'Scorptec')
        self.assertIn('−$31 AUD', si[0]['savings_text'])
        self.assertTrue(si[1]['is_current'])

    def test_fetch_safe_thumbnail_magic_bytes(self):
        def fake_resp(data, status=200):
            r = mock.MagicMock(status_code=status)
            r.iter_content.return_value = [data]
            r.__enter__.return_value = r
            return r

        with mock.patch.object(bridge.NET, 'get', return_value=fake_resp(b'\xff\xd8\xff\xe0' + b'x' * 32)):
            self.assertTrue(bridge.fetch_safe_thumbnail('https://example.com/a.jpg').startswith('data:image/jpeg;base64,'))
        with mock.patch.object(bridge.NET, 'get', return_value=fake_resp(b'\x00\x00\x00\x1cftypavif' + b'0' * 24)):
            self.assertTrue(bridge.fetch_safe_thumbnail('https://example.com/a.avif').startswith('data:image/avif;base64,'))
        with mock.patch.object(bridge.NET, 'get', return_value=fake_resp(b'<html>not an image</html>')):
            self.assertEqual(bridge.fetch_safe_thumbnail('https://example.com/a.html'), '')
        with mock.patch.object(bridge.NET, 'get', return_value=fake_resp(b'\xff\xd8\xff' + b'0' * (bridge.MAX_THUMB_BYTES + 10))):
            self.assertEqual(bridge.fetch_safe_thumbnail('https://example.com/big.jpg'), '')
        self.assertEqual(bridge.fetch_safe_thumbnail('http://insecure.example/a.jpg'), '')

    def test_build_marketplace_links(self):
        ru = [m['label'] for m in bridge.build_marketplace_links('MZ-V9P1T0BW', 'RU')]
        self.assertIn('Яндекс Маркет', ru)
        self.assertIn('Ozon', ru)
        au = [m['label'] for m in bridge.build_marketplace_links('LNS100-2TRB', 'AU')]
        self.assertIn('StaticICE AU', au)
        self.assertIn('Scorptec', au)
        gl = [m['label'] for m in bridge.build_marketplace_links('Widget', 'GLOBAL')]
        self.assertIn('Google Shopping', gl)

    def test_shopping_search_emits_cards_and_injects_context(self):
        emitted = []
        fake_vault = {
            'version': 2,
            'providers': {'openai': {'access_token': 'tok', 'connection': 'c1', 'expires': 9999999999}, 'anthropic': {}, 'gemini': {}, 'gigachat': {}},
            'voice': {},
        }
        fake_plan = {
            'exact_name': 'Samsung 990 PRO 1TB',
            'sku': 'MZ-V9P1T0BW',
            'short_query': 'Samsung 990 PRO 1TB',
            'price': 24980.0,
            'currency': 'RUB',
            'region': 'RU',
            'domain': 'cifrus.ru',
            'url': 'https://www.cifrus.ru/p/1',
            'page_image_url': '',
            'key_specs': 'PCIe 4.0, 7450/6900 MB/s',
            'alt_queries': [{'name': 'WD Black SN850X 1TB', 'q': 'WD SN850X', 'specs': 'PCIe 4.0, 7300 MB/s'}],
        }
        fake_exact = [{
            'title': 'Samsung 990 PRO 1TB', 'store': 'SLY Computers', 'domain': 'sly.ru',
            'price': 17708.0, 'currency': 'RUB', 'price_text': '17 708 ₽',
            'savings_text': '−7 272 ₽ (−29%)', 'url': 'https://cena7.ru/product/samsung/offer/sly.ru',
            'image_url': 'https://data.n-katalog.ru/img/s.avif', 'specs': '', 'is_current': False,
        }]
        fake_alt = {
            'title': 'WD Black SN850X 1TB', 'store': 'cena7.ru', 'domain': 'cena7.ru',
            'price': 16500.0, 'currency': 'RUB', 'price_text': 'от 16 500 ₽',
            'savings_text': '−8 480 ₽ (−34%)', 'url': 'https://cena7.ru/product/wd-sn850x',
            'image_url': 'https://data.n-katalog.ru/img/w.avif', 'specs': 'PCIe 4.0, 7300 MB/s', 'is_current': False,
        }
        fake_ctx = mock.MagicMock()
        fake_ctx.__enter__.return_value = None
        fake_sse_resp = mock.MagicMock(status_code=200)
        fake_sse_resp.iter_lines.return_value = sse_lines([
            {'type': 'response.output_text.delta', 'delta': 'Лучшая цена — 17 708 ₽.'},
            {'type': 'response.completed', 'response': {'status': 'completed', 'usage': {'input_tokens': 10, 'output_tokens': 5}}},
        ])
        fake_sse_resp.__enter__.return_value = fake_sse_resp

        with mock.patch.object(bridge, 'locked', return_value=fake_ctx), \
             mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
             mock.patch.object(bridge, 'extract_shopping_plan_llm', return_value=fake_plan), \
             mock.patch.object(bridge, 'search_cena7_exact', return_value=(fake_exact, 'https://data.n-katalog.ru/img/s.avif', 'https://cena7.ru/product/samsung')), \
             mock.patch.object(bridge, 'search_cena7_alt', return_value=fake_alt), \
             mock.patch.object(bridge, 'fetch_safe_thumbnail', return_value='data:image/avif;base64,AAAA'), \
             mock.patch.object(bridge.NET, 'post', return_value=fake_sse_resp) as mock_post, \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_ask({
                'provider': 'openai',
                'connection': 'c1',
                'model': 'gpt-6.2-sol',
                'input': [{'role': 'user', 'content': 'Найди дешевле'}],
                'shopping': True,
                'page_product': {'title': 'Samsung 990 PRO 1TB', 'url': 'https://www.cifrus.ru/p/1', 'domain': 'cifrus.ru', 'excerpt': '24980 руб.'},
            })
        kinds = [k for k, _ in emitted]
        self.assertIn('stage', kinds)
        self.assertIn('cards', kinds)
        self.assertIn('done', kinds)
        cards_msg = next(kw for k, kw in emitted if k == 'cards')
        self.assertEqual(len(cards_msg['exact']), 1)
        self.assertEqual(len(cards_msg['alternatives']), 1)
        self.assertIn(cards_msg['exact'][0]['thumb_key'], cards_msg['thumbs'])
        sent_instructions = mock_post.call_args.kwargs['json']['instructions']
        self.assertIn('17 708 ₽', sent_instructions)
        self.assertIn('WD Black SN850X 1TB', sent_instructions)

    def test_validate_agent_plan(self):
        ok_hl = bridge.validate_agent_plan({'action': 'highlight', 'id': '7', 'label': 'Кнопка', 'done': True, 'answer': 'Вот она.'})
        self.assertEqual(ok_hl['action'], 'highlight')
        self.assertEqual(ok_hl['id'], 7)
        self.assertTrue(ok_hl['done'])

        ok_type = bridge.validate_agent_plan({'action': 'type', 'id': 3, 'text': 'hello', 'risky': False})
        self.assertTrue(ok_type['risky'])

        ok_tabs = bridge.validate_agent_plan({
            'action': 'open_tabs',
            'urls': ['https://a.com', 'javascript:alert(1)', 'https://b.com', 'https://a.com', 'https://c.com', 'https://d.com', 'https://e.com', 'https://f.com'],
        })
        self.assertEqual(ok_tabs['urls'], ['https://a.com', 'https://b.com', 'https://c.com', 'https://d.com', 'https://e.com'])

        bad_nav = bridge.validate_agent_plan({'action': 'navigate', 'url': 'javascript:void(0)'})
        self.assertEqual(bad_nav['action'], 'done')

        bad_json = bridge.validate_agent_plan(None, fallback_text='fallback')
        self.assertEqual(bad_json, {'action': 'done', 'done': True, 'answer': 'fallback'})

        multi_hl = bridge.validate_agent_plan({'action': 'highlight', 'ids': ['3', 7, 3, -1, 'bad', 9, 10, 11, 12], 'label': 'Блок', 'done': True})
        self.assertEqual(multi_hl['action'], 'highlight')
        self.assertEqual(multi_hl['id'], 3)
        self.assertEqual(multi_hl['ids'], [3, 7, 9, 10, 11, 12])

    def test_handle_agent_step_emits_action(self):
        fake_vault = {
            'version': 2,
            'providers': {'openai': {'access_token': 'tok', 'connection': 'c1', 'expires': 9999999999}, 'anthropic': {}, 'gemini': {}, 'gigachat': {}},
            'voice': {},
        }
        fake_ctx = mock.MagicMock()
        fake_ctx.__enter__.return_value = None
        emitted = []
        with mock.patch.object(bridge, 'locked', return_value=fake_ctx), \
             mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
             mock.patch.object(bridge, 'call_provider_text', return_value='{"action":"click","id":2,"label":"src"}'), \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_agent_step({
                'provider': 'openai',
                'connection': 'c1',
                'model': 'gpt-6.2-sol',
                'goal': 'Открой папку src',
                'page': {
                    'url': 'https://github.com/TheRofli/GLINT',
                    'title': 'GLINT',
                    'elements': [{'id': 2, 'tag': 'a', 'text': 'src', 'href': 'https://github.com/TheRofli/GLINT/tree/main/src', 'inView': True}],
                },
            })
        self.assertEqual(len(emitted), 1)
        self.assertEqual(emitted[0][0], 'agent_action')
        self.assertEqual(emitted[0][1]['plan']['action'], 'click')
        self.assertEqual(emitted[0][1]['plan']['id'], 2)

    def test_call_provider_text_openai_uses_stream_true(self):
        fake_resp = mock.MagicMock(status_code=200)
        fake_resp.iter_lines.return_value = sse_lines([
            {'type': 'response.output_text.delta', 'delta': '{"action":"highlight",'},
            {'type': 'response.output_text.delta', 'delta': '"id":5,"done":true,"answer":"ok"}'},
            {'type': 'response.completed', 'response': {'status': 'completed'}},
        ])
        fake_resp.__enter__.return_value = fake_resp
        with mock.patch.object(bridge.NET, 'post', return_value=fake_resp) as mock_post:
            out = bridge.call_provider_text('openai', {'access_token': 'tok'}, 'gpt-6.2-sol', 'sys', 'usr', effort='high')
        self.assertTrue(mock_post.call_args.kwargs['json']['stream'])
        self.assertEqual(mock_post.call_args.kwargs['json']['reasoning'], {'effort': 'low'})
        self.assertEqual(out, '{"action":"highlight","id":5,"done":true,"answer":"ok"}')

    def test_handle_agent_step_prefers_gpt6_luna_when_fast(self):
        fake_vault = {
            'version': 2,
            'providers': {
                'openai': {
                    'access_token': 'tok',
                    'connection': 'c1',
                    'expires': 9999999999,
                    'models': [
                        {'id': 'gpt-6.2-sol', 'label': 'GPT-6.2-Sol'},
                        {'id': 'gpt-6-luna', 'label': 'GPT-6-Luna'},
                    ],
                },
                'anthropic': {}, 'gemini': {}, 'gigachat': {},
            },
            'voice': {},
        }
        fake_ctx = mock.MagicMock()
        fake_ctx.__enter__.return_value = None
        emitted = []
        with mock.patch.object(bridge, 'locked', return_value=fake_ctx), \
             mock.patch.object(bridge, 'load_vault', return_value=fake_vault), \
             mock.patch.object(bridge, 'call_provider_text', return_value='{"action":"highlight","id":4,"label":"Горячие клавиши","done":true,"answer":"Готово"}') as mock_call, \
             mock.patch.object(bridge, 'emit', side_effect=lambda k, **kw: emitted.append((k, kw))):
            bridge.handle_agent_step({
                'provider': 'openai',
                'connection': 'c1',
                'model': 'gpt-6.2-sol',
                'effort': 'high',
                'fast_agent': True,
                'goal': 'Покажи горячие клавиши',
                'page': {'url': 'https://github.com/TheRofli/GLINT', 'title': 'GLINT', 'elements': [{'id': 4, 'tag': 'h2', 'text': 'Горячие клавиши', 'y': 2100}]},
            })
        self.assertEqual(mock_call.call_args.args[2], 'gpt-6-luna')
        self.assertEqual(mock_call.call_args.kwargs['effort'], 'low')
        self.assertTrue(mock_call.call_args.kwargs.get('json_stop'))
        self.assertEqual(emitted[0][1]['plan']['action'], 'highlight')

    def test_extract_json_obj_handles_duplicate_or_trailing_garbage(self):
        dup_twitter = (
            '{"action":"click","id":29,"label":"Открыть оригинал форка","risky":false,"done":true,'
            '"answer":"Открыл оригинальный репозиторий форка: goryachev-maxim2003/GLINT."}\n'
            '✉ETwitter{"action":"click","id":29,"label":"Открыть оригинал форка","risky":false,"done":true,'
            '"answer":"Открыл оригинальный репозиторий форка: goryachev-maxim2003/GLINT."}'
        )
        obj1 = bridge._extract_json_obj(dup_twitter)
        self.assertIsNotNone(obj1)
        self.assertEqual(obj1['action'], 'click')
        self.assertEqual(obj1['id'], 29)
        self.assertTrue(obj1['done'])

        trailing_tokens = (
            '{"action":"highlight","id":1,"label":"Горячие клавиши","done":true,'
            '"answer":"Покажу раздел «Горячие клавиши»."}‹|\n}\n"] [\n[1]\n}\n'
            '{"action":"highlight","id":1,"label":"Горячие клавиши","done":true,'
            '"answer":"Показываю раздел «Горячие клавиши»."}'
        )
        obj2 = bridge._extract_json_obj(trailing_tokens)
        self.assertIsNotNone(obj2)
        self.assertEqual(obj2['action'], 'highlight')
        self.assertEqual(obj2['id'], 1)
        self.assertEqual(obj2['answer'], 'Покажу раздел «Горячие клавиши».')

        self.assertIsNone(bridge._extract_json_obj('plain text without json'))
        self.assertIsNone(bridge._extract_json_obj('[1, 2, 3]'))

    def test_call_provider_text_json_stop_breaks_early(self):
        fake_resp = mock.MagicMock(status_code=200)
        fake_resp.iter_lines.return_value = sse_lines([
            {'type': 'response.output_text.delta', 'delta': '{"action":"click","id":29,"done":true,"answer":"ok"}'},
            {'type': 'response.output_text.delta', 'delta': '\n✉ETwitter{"action":"click","id":29}'},
            {'type': 'response.completed', 'response': {'status': 'completed'}},
        ])
        fake_resp.__enter__.return_value = fake_resp
        with mock.patch.object(bridge.NET, 'post', return_value=fake_resp):
            out = bridge.call_provider_text('openai', {'access_token': 'tok'}, 'gpt-6-luna', 'sys', 'usr', effort='low', json_stop=True)
        self.assertEqual(out, '{"action":"click","id":29,"done":true,"answer":"ok"}')


if __name__ == '__main__':
    unittest.main()
