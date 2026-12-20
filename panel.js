'use strict';
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const HOST = 'local.search_gpt.panel';
const PROVIDERS = ['openai', 'anthropic', 'gigachat'];
const PROVIDER_META = {
  openai: { label: 'ChatGPT', usageUrl: 'https://chatgpt.com/settings/usage', usageLabel: 'лимиты ↗' },
  anthropic: { label: 'Claude', usageUrl: 'https://console.anthropic.com/settings/billing', usageLabel: 'биллинг ↗' },
  gigachat: { label: 'GigaChat', usageUrl: 'https://developers.sber.ru/studio/workspaces', usageLabel: 'кабинет ↗' },
};
const EFFORT_LABELS = {
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'X-High',
  max: 'Max',
  '': 'Авто',
};
const QUICK_CHIPS = [
  ['Короче', 'Суммируй ответ в 3–4 коротких пунктах.'],
  ['На примерах', 'Покажи на 2 конкретных практических примерах.'],
  ['Проще', 'Объясни это максимально простым языком, как новичку.'],
  ['Плюсы и минусы', 'Сравни основные плюсы, минусы и подводные камни.'],
];
const PAGE_STARTERS = [
  ['Кратко о странице', 'Кратко расскажи, о чём эта страница и что на ней главного.'],
  ['Главные тезисы', 'Выпиши 5 главных тезисов или возможностей с этой страницы.'],
  ['Перевести выделенное', 'Переведи на русский и кратко поясни выделенный фрагмент.'],
  ['Найти аналоги', 'Посоветуй 4–5 лучших альтернатив или аналогов тому, что на странице.'],
];

const modelEl = $('#model');
const effortEl = $('#effort');
const threadEl = $('#thread');
const mainEl = $('main');
const inputEl = $('textarea');
const sendBtn = $('#send');
const drawerEl = $('#providersDrawer');
const problemEl = $('#problem');
const statusEl = $('#status');
const statusTextEl = $('#statusText');
const scrollDownBtn = $('#scrollDownBtn');
const contextBtn = $('#contextBtn');
const contextCountEl = $('#contextCount');
const contextChipEl = $('#contextChip');
const contextChipTextEl = $('#contextChipText');
const backBtn = $('#backBtn');

let source = null;
let wire = null;
let busy = ''; // '', 'status', 'login', 'connect', 'models', 'logout', 'ask'
let initialized = false;
let pending = '';
let panelMode = 'search'; // 'search' | 'page'
let searchTerm = '';
let searchEngine = 'yandex';
let pageResults = [];
let pageContext = null;
let systemDark = true;
let themeMode = 'dark';
let autoSend = true;
let useContext = false;
let isWide = false;
let activeProvider = 'openai';
let modelsByProvider = {};
let effortByModel = {};
let providersState = {
  openai: { connected: false, hint: '', connection: '', models: [] },
  anthropic: { connected: false, hint: '', connection: '', models: [] },
  gigachat: { connected: false, hint: '', connection: '', models: [], scope: 'GIGACHAT_API_PERS', insecure_tls: false },
};
let history = [];
let chatArchive = []; // Stack of previous chats in this tab so Back restores them
let draft = null;
let renderTimer = 0;
let lastTools = null;
let lastChips = null;
let lastRetryBtn = null;
let lastUserPrompt = '';
let tickTimer = 0;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

// Hydrate static M3 icons
$('#backBtn').append(searchIcon('back', 16));
$('#drawerBackIcon').append(searchIcon('back', 15));
$('#brandIcon').append(searchIcon('velaMark', 17));
$('#providersIcon').append(searchIcon('plug', 16));
$('#contextIcon').append(searchIcon('context', 16));
$('#widthBtn').append(searchIcon('expand', 15));
$('#newChatBtn').append(searchIcon('clear', 16));
$('#closeBtn').append(searchIcon('collapse', 16));
$('#refreshModelsBtn').append(searchIcon('refresh', 14));
$('#scrollDownBtn').append(searchIcon('down', 18));
$$('.providerTab').forEach(tab => {
  tab.querySelector('.tabIcon').append(providerIcon(tab.dataset.provider, 13));
});
$$('.providerCard').forEach(card => {
  card.querySelector('.cardIcon').append(providerIcon(card.dataset.card, 16));
});

function formatTelemetry(usage, elapsedMs) {
  const parts = [];
  if (typeof elapsedMs === 'number' && elapsedMs >= 0) {
    parts.push((elapsedMs / 1000).toFixed(elapsedMs >= 10000 ? 0 : 1) + 's');
  }
  if (usage && (usage.input_tokens || usage.output_tokens)) {
    const out = usage.output_tokens || 0;
    const total = (usage.input_tokens || 0) + out;
    parts.push((out ? out + ' out · ' : '') + total + ' tok');
  }
  return parts.join(' · ');
}

function updateBackButton() {
  const drawerOpen = !drawerEl.hidden;
  const canGoBackChat = !drawerOpen && chatArchive.length > 0;
  backBtn.hidden = !(drawerOpen || canGoBackChat);
  backBtn.title = drawerOpen ? 'Назад к чату (Esc)' : `К предыдущему чату (${chatArchive.length})`;
  backBtn.setAttribute('aria-label', backBtn.title);
}

function applyTheme() {
  const dark = themeMode === 'auto' ? systemDark : themeMode === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const iconName = themeMode === 'auto' ? 'auto' : (themeMode === 'dark' ? 'moon' : 'sun');
  const titleMap = { auto: 'Тема: Авто', dark: 'Тема: Тёмная', light: 'Тема: Светлая' };
  $('#themeBtn').replaceChildren(searchIcon(iconName, 15));
  $('#themeBtn').title = titleMap[themeMode];
}

function applyContextUi() {
  if (panelMode === 'page') {
    const hasPage = !!(pageContext && (pageContext.excerpt || pageContext.selection || pageContext.title));
    const sel = !!(pageContext && pageContext.selection);
    contextBtn.setAttribute('aria-pressed', String(useContext));
    contextBtn.title = useContext
      ? `Контекст страницы вкл (${pageContext?.domain || 'сайт'})`
      : 'Учитывать контекст страницы (выкл)';
    contextCountEl.hidden = !(useContext && sel);
    contextCountEl.textContent = sel ? '✓' : '';
    contextChipEl.hidden = !(useContext && hasPage);
    contextChipTextEl.textContent = sel
      ? `Выделение + страница: ${pageContext.domain || pageContext.title}`
      : `Страница: ${pageContext?.domain || pageContext?.title || 'активная вкладка'}`;
  } else {
    const count = pageResults.length;
    contextBtn.setAttribute('aria-pressed', String(useContext));
    contextBtn.title = useContext
      ? `Контекст выдачи вкл (${count} рез.)`
      : 'Учитывать результаты со страницы (выкл)';
    contextCountEl.hidden = !(useContext && count > 0);
    contextCountEl.textContent = String(count);
    contextChipEl.hidden = !(useContext && count > 0);
    contextChipTextEl.textContent = `Контекст ${searchEngine === 'google' ? 'Google' : 'Яндекс'}: топ-${count} результатов`;
  }
  $('#pref-context').checked = useContext;
}

function buildSystemPrompt() {
  if (!useContext) return '';
  if (panelMode === 'page' && pageContext) {
    const lines = [
      `Пользователь открыл страницу «${pageContext.title || 'без названия'}» (${pageContext.url || ''}).`,
    ];
    if (pageContext.selection) {
      lines.push('Выделенный пользователем фрагмент:', pageContext.selection);
    }
    if (pageContext.excerpt) {
      lines.push('Фрагмент содержимого страницы:', pageContext.excerpt);
    }
    lines.push('Отвечай точно и по делу на русском языке, опираясь на контекст страницы, если он релевантен.');
    return lines.join('\n\n');
  }
  if (pageResults.length) {
    const lines = [
      `Пользователь ищет в ${searchEngine === 'google' ? 'Google' : 'Яндексе'}: «${searchTerm}».`,
      'Ниже — фрагменты верхних результатов со страницы выдачи. Опирайся на них при необходимости и ссылайся на домены:',
    ];
    pageResults.forEach((r, i) => {
      const src = r.domain ? ` (${r.domain})` : '';
      lines.push(`${i + 1}. ${r.title}${src}${r.snippet ? ' — ' + r.snippet : ''}`);
    });
    return lines.join('\n');
  }
  return '';
}

function getCurrentProviderState() {
  return providersState[activeProvider] || { connected: false, models: [], connection: '', hint: '' };
}

function anyConnected() {
  return PROVIDERS.some(p => providersState[p]?.connected);
}

function updateProviderUi() {
  $('#providerDot').hidden = !anyConnected();

  $$('.providerTab').forEach(tab => {
    const p = tab.dataset.provider;
    const st = providersState[p] || {};
    tab.classList.toggle('connected', !!st.connected);
    tab.setAttribute('aria-selected', String(p === activeProvider));
    tab.title = st.connected
      ? `${PROVIDER_META[p].label} подключён${st.hint ? ' (' + st.hint + ')' : ''}`
      : `Нажми, чтобы подключить ${PROVIDER_META[p].label}`;
  });

  for (const p of PROVIDERS) {
    const st = providersState[p] || {};
    const pill = $(`#state-${p}`);
    pill.textContent = st.connected ? 'Подключён' : 'Не подключён';
    pill.classList.toggle('ok', !!st.connected);
    if (p === 'openai') {
      $('#hint-openai').textContent = st.connected
        ? (st.hint ? `Аккаунт: ${st.hint}. Используется подписка ChatGPT.` : 'Подписка ChatGPT подключена.')
        : 'Sign in with ChatGPT (OAuth PKCE). Используется твой тариф, API-ключ не нужен.';
      $('#btn-openai-login').hidden = !!st.connected;
      $('#btn-openai-logout').hidden = !st.connected;
      $('#link-openai-usage').hidden = !st.connected;
    } else if (p === 'anthropic') {
      $('#hint-anthropic').textContent = st.connected
        ? `Ключ: ${st.hint || 'активен'}. Хранится в Windows DPAPI.`
        : 'Anthropic API (Messages + adaptive effort). Ключ шифруется через Windows DPAPI.';
      $('#form-anthropic').hidden = !!st.connected;
      $('#connected-anthropic').hidden = !st.connected;
    } else if (p === 'gigachat') {
      $('#hint-gigachat').textContent = st.connected
        ? `Scope: ${st.scope || st.hint || 'GIGACHAT_API_PERS'}. Токен обновляется автоматически.`
        : 'Сбер Studio Authorization Key или client_id:client_secret. OAuth-токен обновляется автоматически.';
      $('#form-gigachat').hidden = !!st.connected;
      $('#connected-gigachat').hidden = !st.connected;
      if (st.scope) $('#input-gigachat-scope').value = st.scope;
      $('#input-gigachat-insecure').checked = !!st.insecure_tls;
    }
  }

  const meta = PROVIDER_META[activeProvider] || PROVIDER_META.openai;
  $('#usageProvider').textContent = meta.label;
  $('#usageLink').href = meta.usageUrl;
  $('#usageLink').textContent = meta.usageLabel;
}

function fillModelsAndEffort() {
  const st = getCurrentProviderState();
  const list = st.models || [];
  if (!st.connected || !list.length) {
    modelEl.replaceChildren(new Option(st.connected ? 'Нет моделей' : 'Не подключён', ''));
    effortEl.replaceChildren(new Option('Авто', ''));
    modelEl.disabled = true;
    effortEl.disabled = true;
    syncControls();
    return;
  }

  modelEl.replaceChildren(...list.map(m => new Option(m.label || m.id, m.id)));
  const savedModel = modelsByProvider[activeProvider];
  const chosen = list.find(m => m.id === savedModel) || list.find(m => (m.levels || []).includes('low')) || list[0];
  modelEl.value = chosen.id;
  modelEl.title = chosen.label || chosen.id;
  fillEffortForSelectedModel();
}

function fillEffortForSelectedModel() {
  const st = getCurrentProviderState();
  const list = st.models || [];
  const selected = list[modelEl.selectedIndex];
  const values = (selected && selected.levels) || [];
  effortEl.replaceChildren(
    ...values.map(v => new Option(EFFORT_LABELS[v] || v, v)),
    new Option('Авто', '')
  );
  const key = activeProvider + ':' + (selected ? selected.id : '');
  const saved = effortByModel[key];
  if (saved !== undefined && (saved === '' || values.includes(saved))) {
    effortEl.value = saved;
  } else {
    effortEl.value = values.includes('low') ? 'low' : (values.includes('medium') ? 'medium' : '');
  }
  effortEl.title = values.length ? 'Уровень рассуждения' : 'Модель сама выбирает уровень';
  syncControls();
}

function toggleDrawer(open) {
  drawerEl.hidden = !open;
  $('#providersBtn').setAttribute('aria-expanded', String(open));
  updateBackButton();
}

function setStatus(text = '') {
  statusEl.hidden = !text;
  statusTextEl.textContent = text;
}

function isNearBottom(threshold = 120) {
  return mainEl.scrollHeight - mainEl.scrollTop - mainEl.clientHeight < threshold;
}

function scrollBottom() {
  mainEl.scrollTop = mainEl.scrollHeight;
  scrollDownBtn.hidden = true;
}

function syncControls() {
  const st = getCurrentProviderState();
  const generating = busy === 'ask';
  const canSend = st.connected && !!(st.models && st.models.length) && !busy && !pending;

  inputEl.disabled = !canSend;
  inputEl.placeholder = panelMode === 'page'
    ? `Спроси о ${pageContext?.domain || 'странице'} или что угодно…`
    : 'Задать уточняющий вопрос…';
  sendBtn.disabled = !generating && !(canSend && inputEl.value.trim());

  const title = generating ? 'Остановить' : 'Отправить';
  if (sendBtn.title !== title) {
    sendBtn.title = title;
    sendBtn.setAttribute('aria-label', title);
    sendBtn.replaceChildren(searchIcon(generating ? 'stop' : 'send', generating ? 14 : 17));
  }

  modelEl.disabled = !!busy || !st.connected || !(st.models && st.models.length);
  effortEl.disabled = !!busy || effortEl.options.length < 2;
  $('#refreshModelsBtn').disabled = !!busy || !st.connected;
  if (lastRetryBtn) lastRetryBtn.disabled = !canSend;
  $$('.quickChip').forEach(b => { b.disabled = !canSend; });
}

function makeBtn(parent, label, cls, fn, iconName) {
  const b = el('button', cls, label);
  b.type = 'button';
  if (iconName) b.prepend(searchIcon(iconName, 14));
  b.addEventListener('click', e => { if (e.isTrusted) fn(b); });
  parent.append(b);
  return b;
}

function notice(title, text, actions = []) {
  setStatus();
  problemEl.hidden = false;
  $('#problemTitle').textContent = title;
  $('#problemText').textContent = text;
  const wrap = $('#problemActions');
  wrap.replaceChildren();
  actions.forEach(([label, fn, icon, primary]) => {
    makeBtn(wrap, label, primary ? 'primaryBtn m3-layer' : 'ghostBtn m3-layer', fn, icon);
  });
  syncControls();
  scrollBottom();
}

function showWelcomeCard() {
  if (threadEl.querySelector('.welcomeCard')) return;
  const card = el('div', 'welcomeCard');
  card.append(
    el('span', 'microLabel', 'WELCOME · VELA'),
    el('h3', '', 'Подключи провайдера'),
    el('p', '', 'Выбери OpenAI ChatGPT (OAuth без ключа), Anthropic Claude или Сбер GigaChat. Ключи шифруются локально через Windows DPAPI.')
  );
  const btns = el('div', 'welcomeBtns');
  makeBtn(btns, 'ChatGPT ↗', 'primaryBtn m3-layer', () => run('login', { provider: 'openai' }), 'openai');
  makeBtn(btns, 'Claude', 'ghostBtn m3-layer', () => toggleDrawer(true), 'anthropic');
  makeBtn(btns, 'GigaChat', 'ghostBtn m3-layer', () => toggleDrawer(true), 'gigachat');
  card.append(btns);
  threadEl.append(card);
}

function showPageStarterCard() {
  if (threadEl.children.length || !pageContext) return;
  const card = el('div', 'welcomeCard');
  card.append(
    el('span', 'microLabel', 'PAGE MODE · ' + (pageContext.domain || 'TAB').toUpperCase()),
    el('h3', '', pageContext.title || pageContext.domain || 'Активная страница'),
    el('p', '', pageContext.selection
      ? 'Обнаружен выделенный текст — можешь сразу спросить о нём или о всей странице.'
      : 'Включи контекст страницы в шапке или нажми быстрое действие ниже.')
  );
  const chips = el('div', 'quickChips');
  for (const [label, prompt] of PAGE_STARTERS) {
    if (label === 'Перевести выделенное' && !pageContext.selection) continue;
    makeBtn(chips, label, 'quickChip m3-layer', () => {
      if (busy || pending) return;
      if (!useContext) {
        useContext = true;
        applyContextUi();
      }
      inputEl.value = prompt;
      submit();
    });
  }
  card.append(chips);
  threadEl.append(card);
}

function removeWelcomeCard() {
  threadEl.querySelector('.welcomeCard')?.remove();
}

function addUserBubble(text, turnIndex) {
  const wrap = el('div', 'questionWrap');
  const bubble = el('div', 'question', text);
  const tools = el('div', 'qTools');
  makeBtn(tools, 'Изменить', '', () => {
    if (busy) return;
    inputEl.value = text;
    resizeInput();
    inputEl.focus();
    if (turnIndex === history.length - 2) {
      history.splice(-2);
      wrap.remove();
      while (threadEl.lastElementChild && !threadEl.lastElementChild.classList.contains('questionWrap')) {
        threadEl.lastElementChild.remove();
      }
      lastTools = lastChips = lastRetryBtn = null;
    }
    syncControls();
  }, 'edit');
  wrap.append(bubble, tools);
  threadEl.append(wrap);
  lastUserPrompt = text;
  return wrap;
}

function renderSavedHistory(items) {
  threadEl.replaceChildren();
  lastTools = lastChips = lastRetryBtn = null;
  for (let i = 0; i < items.length; i += 2) {
    const u = items[i];
    const a = items[i + 1];
    if (u) addUserBubble(u.content, i);
    if (a) {
      const ans = el('div', 'answer');
      renderMarkdown(ans, a.content, { streaming: false, makeCopyIcon: n => searchIcon(n, 12) });
      threadEl.append(ans);
    }
  }
  scrollBottom();
}

function archiveCurrentChat() {
  if (!history.length) return;
  chatArchive.push({ history: [...history], lastUserPrompt });
  if (chatArchive.length > 10) chatArchive.shift();
  updateBackButton();
}

function goBack() {
  if (!drawerEl.hidden) {
    toggleDrawer(false);
    return;
  }
  if (busy === 'ask') {
    stop();
    return;
  }
  if (chatArchive.length > 0) {
    const prev = chatArchive.pop();
    history = prev.history || [];
    pending = '';
    lastUserPrompt = prev.lastUserPrompt || '';
    problemEl.hidden = true;
    renderSavedHistory(history);
    updateBackButton();
    syncControls();
    inputEl.focus();
  }
}

function scheduleMarkdownRender() {
  if (renderTimer) return;
  renderTimer = requestAnimationFrame(() => {
    renderTimer = 0;
    if (!draft) return;
    const near = isNearBottom(130);
    renderMarkdown(draft.answer, draft.text, {
      streaming: true,
      makeCopyIcon: name => searchIcon(name, 12),
    });
    if (near) scrollBottom();
  });
}

function stopElapsedTick() {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = 0;
  }
}

function clearLastChips() {
  if (lastChips) {
    lastChips.remove();
    lastChips = null;
  }
}

function finishDraft(complete, usage, elapsedMs) {
  stopElapsedTick();
  if (renderTimer) {
    cancelAnimationFrame(renderTimer);
    renderTimer = 0;
  }
  if (!draft) return;
  const d = draft;
  draft = null;

  if (d.thinkingBox) {
    d.thinkingBox.classList.remove('active');
    const sum = d.thinkingBox.querySelector('summary');
    if (sum) sum.textContent = 'Рассуждение';
    if (!d.thinkingText) d.thinkingBox.remove();
  }

  if (!d.text) {
    d.meta.remove();
    d.answer.remove();
    return;
  }

  renderMarkdown(d.answer, d.text, {
    streaming: false,
    makeCopyIcon: name => searchIcon(name, 12),
  });

  const tele = formatTelemetry(usage, elapsedMs);
  if (tele && d.teleEl) d.teleEl.textContent = tele;
  if (!complete && d.teleEl) d.teleEl.textContent = (tele ? tele + ' · ' : '') + 'прервано';

  if (complete) {
    history.push({ role: 'user', content: pending }, { role: 'assistant', content: d.text });
    pending = '';
  }

  clearLastChips();
  const tools = el('div', 'replyTools');
  makeBtn(tools, 'Копировать', 'm3-layer', async b => {
    try {
      await navigator.clipboard.writeText(d.text);
      b.replaceChildren(searchIcon('tick', 13), document.createTextNode('Скопировано'));
      setTimeout(() => b.replaceChildren(searchIcon('copy', 13), document.createTextNode('Копировать')), 1500);
    } catch {
      b.textContent = 'Ctrl+C';
    }
  }, 'copy');

  if (complete) {
    lastRetryBtn = makeBtn(tools, 'Ещё раз', 'm3-layer', () => {
      const st = getCurrentProviderState();
      if (!st.connected || busy || pending || history.length < 2) return;
      pending = history[history.length - 2].content;
      history.splice(-2);
      d.meta.remove();
      d.thinkingBox?.remove();
      d.answer.remove();
      tools.remove();
      clearLastChips();
      lastRetryBtn = null;
      ask();
    }, 'retry');
    lastRetryBtn.title = 'Повторить вопрос текущей моделью / провайдером';
  }
  threadEl.append(tools);
  lastTools = tools;

  if (complete) {
    const chips = el('div', 'quickChips');
    for (const [label, prompt] of QUICK_CHIPS) {
      makeBtn(chips, label, 'quickChip m3-layer', () => {
        if (busy || pending) return;
        inputEl.value = prompt;
        submit();
      });
    }
    threadEl.append(chips);
    lastChips = chips;
  }
}

function ask() {
  const st = getCurrentProviderState();
  if (!pending || !st.connected || !modelEl.value || busy) return;
  removeWelcomeCard();
  if (lastRetryBtn) {
    lastRetryBtn.remove();
    lastRetryBtn = null;
  }
  clearLastChips();

  const modelLabel = modelEl.options[modelEl.selectedIndex]?.textContent || modelEl.value;
  const meta = el('div', 'meta');
  meta.append(providerIcon(activeProvider, 13));
  meta.append(el('span', 'modelName', modelLabel));
  const eff = effortEl.value;
  if (eff) meta.append(el('span', 'effortTag', EFFORT_LABELS[eff] || eff));
  const teleEl = el('span', 'telemetry', '0.0s');
  meta.append(teleEl);

  const thinkingBox = el('details', 'thinking active');
  const thinkingSummary = el('summary', '', 'Рассуждает…');
  const thinkingBody = el('div', 'thinkingBody');
  thinkingBox.append(thinkingSummary, thinkingBody);
  thinkingBox.hidden = true;

  const answer = el('div', 'answer streaming');
  threadEl.append(meta, thinkingBox, answer);

  const startedAt = performance.now();
  draft = { meta, teleEl, thinkingBox, thinkingBody, thinkingText: '', answer, text: '', startedAt };
  stopElapsedTick();
  tickTimer = setInterval(() => {
    if (!draft) return stopElapsedTick();
    draft.teleEl.textContent = ((performance.now() - draft.startedAt) / 1000).toFixed(1) + 's';
  }, 150);

  const packet = {
    provider: activeProvider,
    connection: st.connection,
    model: modelEl.value,
    effort: effortEl.value,
    input: [...history, { role: 'user', content: pending }],
  };
  const sys = buildSystemPrompt();
  if (sys) packet.system = sys;
  run('ask', packet);
}

function submit() {
  if (busy === 'ask') return stop();
  const st = getCurrentProviderState();
  if (!st.connected || busy || pending || !inputEl.value.trim()) return;
  removeWelcomeCard();
  pending = inputEl.value.trim();
  inputEl.value = '';
  resizeInput();
  addUserBubble(pending, history.length);
  ask();
}

function newChat() {
  if (busy === 'ask') stop();
  archiveCurrentChat();
  history = [];
  pending = '';
  lastTools = lastChips = lastRetryBtn = null;
  threadEl.replaceChildren();
  problemEl.hidden = true;
  if (!anyConnected()) showWelcomeCard();
  else if (panelMode === 'page') showPageStarterCard();
  updateBackButton();
  syncControls();
  inputEl.focus();
}

const REASONS = {
  bridge: 'Не удалось запустить модуль Windows. Проверь native/register.ps1 и перезагрузи расширение.',
  lost: 'Модуль Windows завершился без ответа. Перезагрузи расширение.',
  changed: 'В другой вкладке обновилось подключение. Нажми «Обновить».',
  identity: 'Не удалось подтвердить аккаунт OpenAI. Повтори вход.',
  plan: 'При входе разреши использовать свой тариф ChatGPT.',
  denied: 'Провайдер отклонил доступ. Проверь тариф, ключ или доступность региона.',
  login: 'Требуется повторный вход в ChatGPT.',
  auth_key: 'Неверный API-ключ или Authorization Key. Проверь ключ в меню подключений.',
  tls: 'Ошибка TLS-сертификата GigaChat (нужен сертификат НУЦ Минцифры или включи обход проверки в настройках GigaChat).',
  cancelled: 'Вход отменён. Вопрос не отправлен.',
  expired: 'Время ожидания входа истекло. Попробуй ещё раз.',
  busy: 'В другой панели уже идёт подключение. Подожди пару секунд.',
  storage: 'Не удалось открыть защищённое хранилище Windows DPAPI.',
  limit: 'Достигнут лимит использования/квоты провайдера.',
  unavailable: 'Использование тарифа сейчас недоступно.',
  rate: 'Слишком много запросов (429). Подожди немного и повтори.',
  network: 'Не удалось связаться с сервером провайдера. Проверь сеть.',
  server: 'Сервер провайдера временно недоступен. Попробуй позже.',
  model: 'Модель недоступна. Обнови список моделей или выбери другую.',
  empty: 'Провайдер не вернул доступных моделей.',
  effort: 'Этот уровень рассуждения не поддерживается моделью. Выбери «Авто».',
  interrupted: 'Ответ прервался до завершения.',
  noText: 'Модель не прислала текстовый ответ. Попробуй другую модель.',
  size: 'Диалог слишком длинный. Начни новый чат или сократи вопрос.',
  request: 'Провайдер отклонил запрос. Проверь модель и уровень «Авто».',
  stopped: 'Генерация остановлена.',
  internal: 'Внутренняя ошибка локального модуля.',
};

function fail(code) {
  const text = REASONS[code] || REASONS.internal;
  busy = '';
  finishDraft(false);
  const actions = [];
  const st = getCurrentProviderState();

  if (code === 'auth_key' || code === 'tls') {
    actions.push(['Открыть подключения', () => toggleDrawer(true), 'plug', true]);
  }
  if (st.connected && pending) {
    actions.push(['Повторить', ask, 'retry', !actions.length]);
    actions.push(['Изменить вопрос', () => {
      inputEl.value = pending;
      pending = '';
      problemEl.hidden = true;
      resizeInput();
      syncControls();
      inputEl.focus();
    }, 'edit', false]);
  } else if (code === 'login') {
    actions.push(['Войти в ChatGPT', () => run('login', { provider: 'openai' }), 'openai', true]);
  } else {
    actions.push(['Обновить', () => run('status', { provider: activeProvider }), 'refresh', !actions.length]);
  }
  notice(code === 'stopped' ? 'Остановлено' : 'Не удалось продолжить', text, actions);
}

function disconnect() {
  const old = wire;
  wire = null;
  old?.disconnect();
}

function stop() {
  disconnect();
  fail('stopped');
}

function applyProvidersPayload(payload) {
  if (payload && payload.providers) {
    providersState = { ...providersState, ...payload.providers };
  }
}

async function onProvidersReady(msg, op) {
  busy = '';
  setStatus();
  applyProvidersPayload(msg);

  if (msg.type === 'ready' && msg.provider) {
    activeProvider = msg.provider;
    await chrome.storage.local.set({ activeProvider }).catch(() => {});
  } else if (msg.active && !providersState[activeProvider]?.connected) {
    activeProvider = msg.active;
  } else if (!providersState[activeProvider]?.connected) {
    const first = PROVIDERS.find(p => providersState[p]?.connected);
    if (first) activeProvider = first;
  }

  updateProviderUi();
  fillModelsAndEffort();

  if (op === 'connect') {
    if (msg.provider === 'anthropic') $('#input-anthropic-key').value = '';
    if (msg.provider === 'gigachat') $('#input-gigachat-key').value = '';
    toggleDrawer(false);
  }

  if (!anyConnected()) {
    showWelcomeCard();
    syncControls();
    return;
  }

  removeWelcomeCard();
  problemEl.hidden = true;

  const st = getCurrentProviderState();
  if (st.error) {
    fail(st.error);
    return;
  }

  if (panelMode === 'page' && !pending && !history.length) {
    showPageStarterCard();
    syncControls();
    inputEl.focus();
    return;
  }

  if (op === 'status' && pending && !history.length) {
    if (autoSend) ask();
    else {
      notice('Всё готово', 'Проверь модель и нажми «Отправить» или отредактируй вопрос.', [
        ['Отправить вопрос', ask, 'send', true],
      ]);
    }
  } else if (pending && !history.length && op === 'login') {
    if (autoSend) ask();
  }
  syncControls();
}

function run(op, data = {}) {
  if (busy || !initialized) return;
  busy = op;
  problemEl.hidden = true;
  syncControls();
  const labels = {
    status: 'Проверяю подключения…',
    login: 'Заверши вход в браузере…',
    connect: 'Проверяю ключ и модели…',
    models: 'Обновляю список моделей…',
    logout: 'Отключаю провайдера…',
    ask: 'Жду ответ…',
  };
  setStatus(labels[op] || 'Загрузка…');
  scrollBottom();

  try {
    const packet = { op, ...data };
    if (new TextEncoder().encode(JSON.stringify(packet)).length > 1_900_000) return fail('size');
    const port = chrome.runtime.connectNative(HOST);
    wire = port;
    port.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError?.message || '';
      if (wire !== port) return;
      wire = null;
      fail(error ? 'bridge' : 'lost');
    });
    port.onMessage.addListener(msg => {
      if (wire !== port) return;
      if (msg.type === 'thinking' && draft) {
        draft.thinkingBox.hidden = false;
        if (msg.text) {
          draft.thinkingText += msg.text;
          draft.thinkingBody.textContent = draft.thinkingText;
          draft.thinkingBody.scrollTop = draft.thinkingBody.scrollHeight;
        }
        if (isNearBottom(130)) scrollBottom();
        return;
      }
      if (msg.type === 'delta' && draft) {
        setStatus();
        draft.text += msg.text;
        scheduleMarkdownRender();
        return;
      }
      disconnect();
      if (msg.type === 'providers' || msg.type === 'ready') {
        onProvidersReady(msg, op).catch(() => fail('internal'));
        return;
      }
      busy = '';
      setStatus();
      if (msg.type === 'signedOut') {
        applyProvidersPayload(msg);
        if (!providersState[activeProvider]?.connected) {
          const next = PROVIDERS.find(p => providersState[p]?.connected);
          if (next) activeProvider = next;
        }
        updateProviderUi();
        fillModelsAndEffort();
        if (!anyConnected()) showWelcomeCard();
        syncControls();
        return;
      }
      if (msg.type === 'done' && draft?.text) {
        const near = isNearBottom(130);
        finishDraft(true, msg.usage, msg.elapsed_ms);
        syncControls();
        if (near) scrollBottom();
        if (document.hasFocus()) inputEl.focus({ preventScroll: true });
        return;
      }
      fail(msg.code || 'interrupted');
    });
    port.postMessage(packet);
  } catch {
    disconnect();
    fail('bridge');
  }
}

function resizeInput() {
  inputEl.style.height = 'auto';
  inputEl.style.height = inputEl.scrollHeight + 'px';
}

function hidePanel() {
  try { source?.postMessage({ type: 'hide' }); } catch {}
}

async function switchProvider(target) {
  if (busy) return;
  if (!providersState[target]?.connected) {
    toggleDrawer(true);
    return;
  }
  activeProvider = target;
  await chrome.storage.local.set({ activeProvider }).catch(() => {});
  updateProviderUi();
  fillModelsAndEffort();
  if (!(providersState[target].models && providersState[target].models.length)) {
    run('models', { provider: target });
  }
}

async function loadPrefs() {
  try {
    const p = await chrome.storage.local.get([
      'activeProvider', 'modelsByProvider', 'effortByModel', 'themeMode', 'autoSend', 'useContext', 'model',
    ]);
    if (p.activeProvider && PROVIDERS.includes(p.activeProvider)) activeProvider = p.activeProvider;
    if (p.modelsByProvider && typeof p.modelsByProvider === 'object') modelsByProvider = p.modelsByProvider;
    if (!modelsByProvider.openai && p.model) modelsByProvider.openai = p.model;
    if (p.effortByModel && typeof p.effortByModel === 'object') effortByModel = p.effortByModel;
    if (p.themeMode && ['auto', 'dark', 'light'].includes(p.themeMode)) themeMode = p.themeMode;
    if (typeof p.autoSend === 'boolean') autoSend = p.autoSend;
    if (typeof p.useContext === 'boolean') useContext = p.useContext;
  } catch {}
  $('#pref-autosend').checked = autoSend;
  applyTheme();
  applyContextUi();
}

async function init(msg) {
  if (initialized || msg.type !== 'init') return;
  initialized = true;
  panelMode = msg.mode || (msg.term ? 'search' : 'page');
  searchTerm = msg.term || '';
  searchEngine = msg.engine || 'yandex';
  systemDark = !!msg.dark;
  isWide = !!msg.wide;
  pageResults = Array.isArray(msg.results) ? msg.results : [];
  pageContext = msg.pageContext || null;
  $('#widthBtn').replaceChildren(searchIcon(isWide ? 'shrink' : 'expand', 15));

  await loadPrefs();
  if (panelMode === 'search' && searchTerm) {
    pending = searchTerm;
    addUserBubble(searchTerm, 0);
  }
  applyContextUi();
  updateBackButton();
  run('status', { provider: activeProvider });
}

async function connectToHost() {
  if (window.top === window || !/^#[a-f0-9-]{36}$/.test(location.hash)) return;
  const tab = await chrome.runtime.sendMessage({ type: 'owner' });
  if (!Number.isInteger(tab)) return;
  source = chrome.tabs.connect(tab, { name: 'panel/' + location.hash.slice(1), frameId: 0 });
  source.onMessage.addListener(msg => {
    if (!msg) return;
    if (msg.type === 'init') init(msg);
    else if (msg.type === 'shown') {
      systemDark = !!msg.dark;
      if (Array.isArray(msg.results)) pageResults = msg.results;
      if (msg.pageContext) pageContext = msg.pageContext;
      applyTheme();
      applyContextUi();
      try { source?.postMessage({ type: 'getContext' }); } catch {}
    } else if (msg.type === 'context') {
      if (Array.isArray(msg.results)) pageResults = msg.results;
      if (msg.pageContext) pageContext = msg.pageContext;
      applyContextUi();
    } else if (msg.type === 'widthChanged') {
      isWide = !!msg.wide;
      $('#widthBtn').replaceChildren(searchIcon(isWide ? 'shrink' : 'expand', 15));
    }
  });
  source.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    disconnect();
    initialized = false;
    document.body.replaceChildren();
  });
}

// Event wiring
$$('.providerTab').forEach(tab => {
  tab.addEventListener('click', () => switchProvider(tab.dataset.provider));
});

modelEl.addEventListener('change', () => {
  modelsByProvider[activeProvider] = modelEl.value;
  chrome.storage.local.set({ modelsByProvider }).catch(() => {});
  fillEffortForSelectedModel();
});

effortEl.addEventListener('change', () => {
  const key = activeProvider + ':' + modelEl.value;
  effortByModel[key] = effortEl.value;
  chrome.storage.local.set({ effortByModel }).catch(() => {});
});

backBtn.addEventListener('click', goBack);
$('#drawerBackBtn').addEventListener('click', () => toggleDrawer(false));
$('#refreshModelsBtn').addEventListener('click', () => run('models', { provider: activeProvider }));
$('#providersBtn').addEventListener('click', () => toggleDrawer(drawerEl.hidden));

$('#btn-openai-login').addEventListener('click', () => run('login', { provider: 'openai' }));
$('#btn-openai-logout').addEventListener('click', () => {
  run('logout', { provider: 'openai', connection: providersState.openai?.connection });
});

$('#btn-anthropic-connect').addEventListener('click', () => {
  const key = $('#input-anthropic-key').value.trim();
  if (!key) return fail('auth_key');
  run('connect', { provider: 'anthropic', api_key: key });
});
$('#btn-anthropic-logout').addEventListener('click', () => {
  run('logout', { provider: 'anthropic', connection: providersState.anthropic?.connection });
});

$('#btn-gigachat-connect').addEventListener('click', () => {
  const key = $('#input-gigachat-key').value.trim();
  if (!key) return fail('auth_key');
  run('connect', {
    provider: 'gigachat',
    auth_key: key,
    scope: $('#input-gigachat-scope').value,
    insecure_tls: $('#input-gigachat-insecure').checked,
  });
});
$('#btn-gigachat-logout').addEventListener('click', () => {
  run('logout', { provider: 'gigachat', connection: providersState.gigachat?.connection });
});

$('#pref-autosend').addEventListener('change', e => {
  autoSend = !!e.target.checked;
  chrome.storage.local.set({ autoSend }).catch(() => {});
});
$('#pref-context').addEventListener('change', e => {
  useContext = !!e.target.checked;
  chrome.storage.local.set({ useContext }).catch(() => {});
  applyContextUi();
});

contextBtn.addEventListener('click', () => {
  useContext = !useContext;
  chrome.storage.local.set({ useContext }).catch(() => {});
  applyContextUi();
  if (useContext) {
    try { source?.postMessage({ type: 'getContext' }); } catch {}
  }
});

$('#themeBtn').addEventListener('click', () => {
  const order = ['dark', 'light', 'auto'];
  themeMode = order[(order.indexOf(themeMode) + 1) % order.length];
  chrome.storage.local.set({ themeMode }).catch(() => {});
  applyTheme();
});

$('#widthBtn').addEventListener('click', () => {
  try { source?.postMessage({ type: 'toggleWidth' }); } catch {}
});

$('#newChatBtn').addEventListener('click', newChat);
$('#closeBtn').addEventListener('click', hidePanel);
sendBtn.addEventListener('click', submit);
inputEl.addEventListener('input', () => { resizeInput(); syncControls(); });

mainEl.addEventListener('scroll', () => {
  scrollDownBtn.hidden = isNearBottom(180);
});
scrollDownBtn.addEventListener('click', scrollBottom);

document.addEventListener('click', e => {
  if (!drawerEl.hidden && !e.target.closest('#providersDrawer, #providersBtn, .providerTab')) {
    toggleDrawer(false);
  }
});

document.addEventListener('keydown', e => {
  if (e.isComposing) return;
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyG') {
    e.preventDefault();
    hidePanel();
    return;
  }
  if (e.key === 'Escape') {
    if (!drawerEl.hidden) toggleDrawer(false);
    else if (busy === 'ask') stop();
    else hidePanel();
  } else if (e.key === 'Enter' && !e.shiftKey && e.target === inputEl) {
    e.preventDefault();
    submit();
  } else if (e.key === 'ArrowUp' && e.target === inputEl && !inputEl.value && lastUserPrompt) {
    inputEl.value = lastUserPrompt;
    resizeInput();
    syncControls();
  }
});

window.addEventListener('pagehide', disconnect);
applyTheme();
connectToHost().catch(() => setStatus('Обнови страницу и открой панель заново.'));
