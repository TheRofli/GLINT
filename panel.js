'use strict';
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const HOST = 'local.search_gpt.panel';
const PROVIDERS = ['openai', 'anthropic', 'gigachat'];
const PROVIDER_LABELS = { openai: 'ChatGPT', anthropic: 'Claude', gigachat: 'GigaChat' };
const EFFORT_LABELS = {
  none: 'None', minimal: 'Min', low: 'Low', medium: 'Med',
  high: 'High', xhigh: 'X-High', max: 'Max', '': 'Авто',
};
const QUICK_CHIPS = [
  ['Короче', 'Суммируй ответ в 3–4 коротких пунктах.'],
  ['На примерах', 'Покажи на 2 конкретных примерах.'],
  ['Проще', 'Объясни это максимально простым языком.'],
];

const chatView = $('#chatView');
const historyView = $('#historyView');
const settingsView = $('#settingsView');
const homeHero = $('#homeHero');
const greetingEl = $('#greeting');
const suggestionsEl = $('#suggestions');
const connectHintBtn = $('#connectHintBtn');
const threadEl = $('#thread');
const statusEl = $('#status');
const statusTextEl = $('#statusText');
const problemEl = $('#problem');
const backBtn = $('#backBtn');
const viewTitleEl = $('#viewTitle');
const menuBtn = $('#menuBtn');
const topMenu = $('#topMenu');
const plusBtn = $('#plusBtn');
const plusMenu = $('#plusMenu');
const modelPill = $('#modelPill');
const modelPillLabel = $('#modelPillLabel');
const modelPopover = $('#modelPopover');
const modelEl = $('#model');
const effortPillsEl = $('#effortPills');
const attachBar = $('#attachBar');
const attachIconEl = $('#attachIcon');
const attachTitleEl = $('#attachTitle');
const inputEl = $('#promptInput');
const voiceBtn = $('#voiceBtn');
const sendBtn = $('#send');
const scrollDownBtn = $('#scrollDownBtn');

let source = null;
let wire = null;
let busy = '';
let initialized = false;
let currentView = 'chat'; // 'chat' | 'history' | 'settings'
let pending = '';
let panelMode = 'page'; // 'search' | 'page'
let searchTerm = '';
let searchEngine = 'yandex';
let pageResults = [];
let pageContext = null;
let attached = true;
let attachByDefault = true;
let autoSend = true;
let systemDark = true;
let themeMode = 'dark';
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
let recentChats = [];
let currentChatId = '';
let draft = null;
let renderTimer = 0;
let lastChips = null;
let lastRetryBtn = null;
let lastUserPrompt = '';
let tickTimer = 0;
let recognition = null;
let recording = false;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

// Hydrate minimal icons
$('#backBtn').append(searchIcon('back', 18));
$('#menuBtn').append(searchIcon('dots', 18));
$('#closeBtn').append(searchIcon('close', 17));
$('#detachBtn').append(searchIcon('close', 14));
$('#plusBtn').append(searchIcon('plus', 19));
$('#voiceBtn').append(searchIcon('mic', 17));
$('#scrollDownBtn').append(searchIcon('down', 16));
$$('.miIcon[data-icon]').forEach(node => node.append(searchIcon(node.dataset.icon, 16)));
$$('.providerCard').forEach(card => card.querySelector('.cardIcon').append(providerIcon(card.dataset.card, 16)));

function siteIconName() {
  if (panelMode === 'search') return 'search';
  const d = (pageContext?.domain || '').toLowerCase();
  if (d.includes('github.com')) return 'github';
  if (d.includes('youtube.com') || d.includes('youtu.be')) return 'play';
  return 'globe';
}

function buildPageSuggestions() {
  if (panelMode === 'search') {
    return [
      ['Что тут главное?', `Коротко ответь на поисковый запрос «${searchTerm}», опираясь на выдачу.`],
      ['Перескажи кратко эту выдачу', `Сделай краткое резюме по результатам поиска «${searchTerm}».`],
    ];
  }
  const d = (pageContext?.domain || '').toLowerCase();
  const sel = pageContext?.selection || '';
  if (sel) {
    return [
      ['Объясни выделенное', 'Объясни выделенный фрагмент простыми словами.'],
      ['Переведи на русский', 'Переведи выделенный текст на русский язык и кратко поясни.'],
    ];
  }
  if (d.includes('github.com')) {
    return [
      ['Что делает этот репозиторий?', 'Кратко объясни назначение этого репозитория и его основные возможности.'],
      ['Как это запустить?', 'Опиши по шагам, как установить и запустить проект с этой страницы.'],
      ['Плюсы и слабые места', 'Оцени плюсы, возможные ограничения и архитектуру по содержимому страницы.'],
    ];
  }
  if (d.includes('fab.com')) {
    return [
      ['Что здесь можно забрать бесплатно?', 'Посмотри страницу и перечисли бесплатные или акционные позиции.'],
      ['Кратко о подборке на странице', 'Перескажи кратко, какие разделы и предложения сейчас видны на странице.'],
    ];
  }
  if (d.includes('youtube.com') || d.includes('youtu.be')) {
    return [
      ['О чём это видео?', 'По заголовку и описанию со страницы кратко расскажи, о чём это видео.'],
      ['Главные выводы', 'Выдели ключевые темы и возможные выводы из информации на странице.'],
    ];
  }
  return [
    ['Что тут главное?', 'Выдели 3–5 главных тезисов с этой страницы.'],
    ['Перескажи кратко эту страницу', 'Перескажи кратко содержимое открытой страницы.'],
  ];
}

function renderGreetingAndSuggestions() {
  const email = providersState.openai?.hint || '';
  let name = '';
  if (email && email.includes('@')) {
    const raw = email.split('@')[0].split(/[._-]/)[0];
    if (raw && raw.length >= 2 && raw.length <= 18) {
      name = raw[0].toUpperCase() + raw.slice(1);
    }
  }
  greetingEl.textContent = '';
  greetingEl.append(
    document.createTextNode(name ? `Привет, ${name}!` : 'Привет!'),
    document.createElement('br'),
    document.createTextNode('Чем помочь сегодня?')
  );

  suggestionsEl.replaceChildren();
  for (const [label, prompt] of buildPageSuggestions()) {
    const btn = el('button', 'suggestionPill m3-layer', label);
    btn.type = 'button';
    btn.addEventListener('click', e => {
      if (!e.isTrusted) return;
      if (!anyConnected()) {
        setView('settings');
        return;
      }
      attached = true;
      updateAttachUi();
      inputEl.value = prompt;
      submit();
    });
    suggestionsEl.append(btn);
  }
  connectHintBtn.hidden = anyConnected();
  homeHero.hidden = history.length > 0 || !!draft || !!pending;
}

function updateAttachUi() {
  const hasSearch = panelMode === 'search' && !!searchTerm;
  const hasPage = panelMode === 'page' && !!(pageContext && (pageContext.title || pageContext.domain || pageContext.excerpt || pageContext.selection));
  const show = attached && (hasSearch || hasPage);
  attachBar.hidden = !show;
  if (show) {
    attachIconEl.replaceChildren(searchIcon(siteIconName(), 16));
    if (hasSearch) {
      attachTitleEl.textContent = searchTerm;
    } else if (pageContext.selection) {
      attachTitleEl.textContent = `Выделение · ${pageContext.domain || pageContext.title}`;
    } else {
      attachTitleEl.textContent = pageContext.title || pageContext.domain;
    }
  }
  $('#plusAttachLabel').textContent = show ? 'Обновить контекст страницы' : 'Прикрепить страницу';
}

function buildSystemPrompt() {
  if (!attached) return '';
  if (panelMode === 'page' && pageContext) {
    const lines = [`Страница: «${pageContext.title || 'без названия'}» (${pageContext.url || ''}).`];
    if (pageContext.selection) lines.push('Выделенный фрагмент:\n' + pageContext.selection);
    if (pageContext.excerpt) lines.push('Текст страницы:\n' + pageContext.excerpt);
    lines.push('Отвечай кратко и по делу на русском языке, опираясь на контекст страницы.');
    return lines.join('\n\n');
  }
  if (panelMode === 'search' && pageResults.length) {
    const lines = [`Запрос в ${searchEngine === 'google' ? 'Google' : 'Яндексе'}: «${searchTerm}».`];
    pageResults.forEach((r, i) => {
      lines.push(`${i + 1}. ${r.title}${r.domain ? ` (${r.domain})` : ''}${r.snippet ? ' — ' + r.snippet : ''}`);
    });
    return lines.join('\n');
  }
  return '';
}

function closePopovers() {
  topMenu.hidden = true;
  plusMenu.hidden = true;
  modelPopover.hidden = true;
  menuBtn.setAttribute('aria-expanded', 'false');
  plusBtn.setAttribute('aria-expanded', 'false');
  modelPill.setAttribute('aria-expanded', 'false');
}

function setView(view) {
  closePopovers();
  currentView = view;
  chatView.hidden = view !== 'chat';
  historyView.hidden = view !== 'history';
  settingsView.hidden = view !== 'settings';
  backBtn.hidden = view === 'chat';
  viewTitleEl.hidden = view === 'chat';
  viewTitleEl.textContent = view === 'history' ? 'История' : (view === 'settings' ? 'Подключения' : '');
  $('#composerFooter').hidden = view !== 'chat';
  scrollDownBtn.hidden = view !== 'chat' || isNearBottom(180);
  if (view === 'history') renderHistoryList();
}

function applyTheme() {
  const dark = themeMode === 'auto' ? systemDark : themeMode === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const iconName = themeMode === 'auto' ? 'auto' : (themeMode === 'dark' ? 'moon' : 'sun');
  const labelMap = { auto: 'Тема: Авто', dark: 'Тема: Тёмная', light: 'Тема: Светлая' };
  $('#menuThemeIcon').replaceChildren(searchIcon(iconName, 16));
  $('#menuThemeLabel').textContent = labelMap[themeMode];
}

function applyWidthMenu() {
  $('#menuWidthIcon').replaceChildren(searchIcon(isWide ? 'shrink' : 'expand', 16));
  $('#menuWidthLabel').textContent = isWide ? 'Ширина: Широкая' : 'Ширина: Обычная';
}

function getCurrentProviderState() {
  return providersState[activeProvider] || { connected: false, models: [], connection: '', hint: '' };
}

function anyConnected() {
  return PROVIDERS.some(p => providersState[p]?.connected);
}

function getSelectedEffort() {
  const st = getCurrentProviderState();
  const selected = (st.models || [])[modelEl.selectedIndex];
  const key = activeProvider + ':' + (selected ? selected.id : '');
  const values = (selected && selected.levels) || [];
  const saved = effortByModel[key];
  if (saved !== undefined && (saved === '' || values.includes(saved))) return saved;
  return values.includes('low') ? 'low' : (values.includes('medium') ? 'medium' : '');
}

function updateModelPill() {
  const st = getCurrentProviderState();
  if (!st.connected || !(st.models && st.models.length)) {
    modelPillLabel.textContent = anyConnected() ? 'Выбрать' : 'Подключить';
    return;
  }
  const m = st.models[modelEl.selectedIndex] || st.models[0];
  const shortName = (m.label || m.id).replace(/^Claude\s+/i, '').replace(/^GigaChat-/i, 'Giga ').slice(0, 18);
  const eff = getSelectedEffort();
  modelPillLabel.textContent = eff ? `${shortName} · ${EFFORT_LABELS[eff] || eff}` : shortName;
}

function renderEffortPills() {
  const st = getCurrentProviderState();
  const selected = (st.models || [])[modelEl.selectedIndex];
  const values = (selected && selected.levels) || [];
  const cur = getSelectedEffort();
  effortPillsEl.replaceChildren();
  for (const val of ['', ...values]) {
    const btn = el('button', 'effortPill m3-layer' + (val === cur ? ' active' : ''), EFFORT_LABELS[val] || val);
    btn.type = 'button';
    btn.addEventListener('click', e => {
      if (!e.isTrusted) return;
      const key = activeProvider + ':' + (selected ? selected.id : '');
      effortByModel[key] = val;
      chrome.storage.local.set({ effortByModel }).catch(() => {});
      renderEffortPills();
      updateModelPill();
    });
    effortPillsEl.append(btn);
  }
}

function updateProviderUi() {
  $$('.mpTab').forEach(tab => {
    const p = tab.dataset.provider;
    const st = providersState[p] || {};
    tab.classList.toggle('connected', !!st.connected);
    tab.setAttribute('aria-selected', String(p === activeProvider));
  });

  for (const p of PROVIDERS) {
    const st = providersState[p] || {};
    const pill = $(`#state-${p}`);
    pill.textContent = st.connected ? 'Подключён' : 'Не подключён';
    pill.classList.toggle('ok', !!st.connected);
    if (p === 'openai') {
      $('#hint-openai').textContent = st.connected
        ? (st.hint ? `Аккаунт: ${st.hint}. Используется подписка.` : 'Подписка ChatGPT подключена.')
        : 'Sign in with ChatGPT (OAuth). Используется твой тариф, ключ не нужен.';
      $('#btn-openai-login').hidden = !!st.connected;
      $('#btn-openai-logout').hidden = !st.connected;
      $('#link-openai-usage').hidden = !st.connected;
    } else if (p === 'anthropic') {
      $('#hint-anthropic').textContent = st.connected
        ? `Ключ: ${st.hint || 'активен'}. Зашифрован в Windows DPAPI.`
        : 'Anthropic API. Ключ шифруется локально через Windows DPAPI.';
      $('#form-anthropic').hidden = !!st.connected;
      $('#connected-anthropic').hidden = !st.connected;
    } else if (p === 'gigachat') {
      $('#hint-gigachat').textContent = st.connected
        ? `Scope: ${st.scope || st.hint || 'GIGACHAT_API_PERS'}. Токен обновляется сам.`
        : 'Authorization Key или client_id:client_secret из Сбер Studio.';
      $('#form-gigachat').hidden = !!st.connected;
      $('#connected-gigachat').hidden = !st.connected;
      if (st.scope) $('#input-gigachat-scope').value = st.scope;
      $('#input-gigachat-insecure').checked = !!st.insecure_tls;
    }
  }
  renderGreetingAndSuggestions();
}

function fillModelsAndEffort() {
  const st = getCurrentProviderState();
  const list = st.models || [];
  if (!st.connected || !list.length) {
    modelEl.replaceChildren(new Option('Не подключён', ''));
    modelEl.disabled = true;
    effortPillsEl.replaceChildren();
    updateModelPill();
    syncControls();
    return;
  }
  modelEl.replaceChildren(...list.map(m => new Option(m.label || m.id, m.id)));
  const saved = modelsByProvider[activeProvider];
  const chosen = list.find(m => m.id === saved) || list.find(m => (m.levels || []).includes('low')) || list[0];
  modelEl.value = chosen.id;
  modelEl.disabled = !!busy;
  renderEffortPills();
  updateModelPill();
  syncControls();
}

function setStatus(text = '') {
  statusEl.hidden = !text;
  statusTextEl.textContent = text;
}

function isNearBottom(threshold = 120) {
  return chatView.scrollHeight - chatView.scrollTop - chatView.clientHeight < threshold;
}

function scrollBottom() {
  chatView.scrollTop = chatView.scrollHeight;
  scrollDownBtn.hidden = true;
}

function syncControls() {
  const st = getCurrentProviderState();
  const generating = busy === 'ask';
  const canSend = st.connected && !!(st.models && st.models.length) && !busy && !pending;
  sendBtn.disabled = !generating && !(canSend && inputEl.value.trim());

  const title = generating ? 'Остановить' : 'Отправить';
  if (sendBtn.title !== title) {
    sendBtn.title = title;
    sendBtn.setAttribute('aria-label', title);
    sendBtn.replaceChildren(searchIcon(generating ? 'stop' : 'chevronRight', generating ? 13 : 19));
  }
  modelEl.disabled = !!busy || !st.connected || !(st.models && st.models.length);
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

function addUserBubble(text, turnIndex) {
  homeHero.hidden = true;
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
      lastChips = lastRetryBtn = null;
    }
    syncControls();
  }, 'edit');
  wrap.append(bubble, tools);
  threadEl.append(wrap);
  lastUserPrompt = text;
  return wrap;
}

function saveCurrentChat() {
  if (!history.length) return;
  if (!currentChatId) currentChatId = crypto.randomUUID();
  const title = (history[0].content || 'Чат').replace(/\s+/g, ' ').trim().slice(0, 64);
  const entry = {
    id: currentChatId,
    title,
    provider: activeProvider,
    modelLabel: modelEl.options[modelEl.selectedIndex]?.textContent || '',
    updatedAt: Date.now(),
    history: history.slice(-20),
  };
  recentChats = [entry, ...recentChats.filter(c => c.id !== currentChatId)].slice(0, 20);
  chrome.storage.local.set({ recentChats }).catch(() => {});
}

function renderHistoryList() {
  const listEl = $('#historyList');
  listEl.replaceChildren();
  $('#historyEmpty').hidden = recentChats.length > 0;
  $('#clearHistoryBtn').hidden = recentChats.length === 0;
  for (const chat of recentChats) {
    const item = el('div', 'historyItem m3-layer');
    const meta = el('div', 'historyMeta');
    meta.append(el('div', 'historyTitle', chat.title));
    const dt = new Date(chat.updatedAt || Date.now());
    const when = dt.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) + ' · ' + (chat.modelLabel || PROVIDER_LABELS[chat.provider] || 'AI');
    meta.append(el('div', 'historySub', when));
    const del = el('button', 'iconBtn m3-layer');
    del.type = 'button';
    del.title = 'Удалить';
    del.append(searchIcon('trash', 15));
    del.addEventListener('click', e => {
      e.stopPropagation();
      recentChats = recentChats.filter(c => c.id !== chat.id);
      chrome.storage.local.set({ recentChats }).catch(() => {});
      renderHistoryList();
    });
    item.append(meta, del);
    item.addEventListener('click', () => {
      currentChatId = chat.id;
      history = [...(chat.history || [])];
      pending = '';
      renderSavedHistory(history);
      setView('chat');
      syncControls();
    });
    listEl.append(item);
  }
}

function renderSavedHistory(items) {
  threadEl.replaceChildren();
  lastChips = lastRetryBtn = null;
  problemEl.hidden = true;
  homeHero.hidden = items.length > 0;
  for (let i = 0; i < items.length; i += 2) {
    if (items[i]) addUserBubble(items[i].content, i);
    if (items[i + 1]) {
      const ans = el('div', 'answer');
      renderMarkdown(ans, items[i + 1].content, { streaming: false, makeCopyIcon: n => searchIcon(n, 12) });
      threadEl.append(ans);
    }
  }
  scrollBottom();
}

function scheduleMarkdownRender() {
  if (renderTimer) return;
  renderTimer = requestAnimationFrame(() => {
    renderTimer = 0;
    if (!draft) return;
    const near = isNearBottom(130);
    renderMarkdown(draft.answer, draft.text, { streaming: true, makeCopyIcon: n => searchIcon(n, 12) });
    if (near) scrollBottom();
  });
}

function stopElapsedTick() {
  if (tickTimer) { clearInterval(tickTimer); tickTimer = 0; }
}

function formatTelemetry(usage, elapsedMs) {
  const parts = [];
  if (typeof elapsedMs === 'number' && elapsedMs >= 0) parts.push((elapsedMs / 1000).toFixed(elapsedMs >= 10000 ? 0 : 1) + 's');
  if (usage && (usage.input_tokens || usage.output_tokens)) parts.push(((usage.input_tokens || 0) + (usage.output_tokens || 0)) + ' tok');
  return parts.join(' · ');
}

function finishDraft(complete, usage, elapsedMs) {
  stopElapsedTick();
  if (renderTimer) { cancelAnimationFrame(renderTimer); renderTimer = 0; }
  if (!draft) return;
  const d = draft;
  draft = null;

  if (d.thinkingBox) {
    const sum = d.thinkingBox.querySelector('summary');
    if (sum) sum.textContent = 'Рассуждение';
    if (!d.thinkingText) d.thinkingBox.remove();
  }
  if (!d.text) { d.meta.remove(); d.answer.remove(); return; }

  renderMarkdown(d.answer, d.text, { streaming: false, makeCopyIcon: n => searchIcon(n, 12) });
  const tele = formatTelemetry(usage, elapsedMs);
  if (tele && d.teleEl) d.teleEl.textContent = tele;
  if (!complete && d.teleEl) d.teleEl.textContent = (tele ? tele + ' · ' : '') + 'прервано';

  if (complete) {
    history.push({ role: 'user', content: pending }, { role: 'assistant', content: d.text });
    pending = '';
    saveCurrentChat();
  }

  lastChips?.remove();
  lastChips = null;
  const tools = el('div', 'replyTools');
  makeBtn(tools, 'Копировать', 'm3-layer', async b => {
    try {
      await navigator.clipboard.writeText(d.text);
      b.replaceChildren(searchIcon('tick', 13), document.createTextNode('Скопировано'));
      setTimeout(() => b.replaceChildren(searchIcon('copy', 13), document.createTextNode('Копировать')), 1500);
    } catch { b.textContent = 'Ctrl+C'; }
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
      lastChips?.remove();
      lastChips = lastRetryBtn = null;
      ask();
    }, 'retry');
  }
  threadEl.append(tools);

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
  homeHero.hidden = true;
  if (lastRetryBtn) { lastRetryBtn.remove(); lastRetryBtn = null; }
  lastChips?.remove();
  lastChips = null;

  const modelLabel = modelEl.options[modelEl.selectedIndex]?.textContent || modelEl.value;
  const meta = el('div', 'meta');
  meta.append(providerIcon(activeProvider, 13), el('span', 'modelName', modelLabel));
  const eff = getSelectedEffort();
  if (eff) meta.append(el('span', '', '· ' + (EFFORT_LABELS[eff] || eff)));
  const teleEl = el('span', 'telemetry', '0.0s');
  meta.append(teleEl);

  const thinkingBox = el('details', 'thinking');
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
    effort: eff,
    input: [...history, { role: 'user', content: pending }],
  };
  const sys = buildSystemPrompt();
  if (sys) packet.system = sys;
  run('ask', packet);
}

function submit() {
  if (busy === 'ask') return stop();
  if (!anyConnected()) { setView('settings'); return; }
  const st = getCurrentProviderState();
  if (!st.connected || busy || pending || !inputEl.value.trim()) return;
  closePopovers();
  if (currentView !== 'chat') setView('chat');
  pending = inputEl.value.trim();
  inputEl.value = '';
  resizeInput();
  addUserBubble(pending, history.length);
  ask();
}

function newChat() {
  if (busy === 'ask') stop();
  closePopovers();
  history = [];
  currentChatId = '';
  pending = '';
  lastChips = lastRetryBtn = null;
  threadEl.replaceChildren();
  problemEl.hidden = true;
  setView('chat');
  renderGreetingAndSuggestions();
  syncControls();
  inputEl.focus();
}

const REASONS = {
  bridge: 'Не удалось запустить модуль Windows. Проверь native/register.ps1 и перезагрузи расширение.',
  lost: 'Модуль Windows завершился без ответа. Перезагрузи расширение.',
  changed: 'В другой вкладке обновилось подключение. Нажми «Обновить».',
  identity: 'Не удалось подтвердить аккаунт OpenAI. Повтори вход.',
  plan: 'При входе разреши использовать свой тариф ChatGPT.',
  denied: 'Провайдер отклонил доступ. Проверь тариф, ключ или регион.',
  login: 'Требуется повторный вход в ChatGPT.',
  auth_key: 'Неверный API-ключ или Authorization Key. Проверь настройки.',
  tls: 'Ошибка TLS-сертификата GigaChat. Включи обход проверки сертификата НУЦ в настройках GigaChat.',
  cancelled: 'Вход отменён.',
  expired: 'Время ожидания входа истекло.',
  busy: 'В другой панели уже идёт подключение.',
  storage: 'Не удалось открыть защищённое хранилище Windows DPAPI.',
  limit: 'Достигнут лимит использования/квоты.',
  unavailable: 'Использование тарифа сейчас недоступно.',
  rate: 'Слишком много запросов (429). Подожди немного.',
  network: 'Не удалось связаться с сервером. Проверь сеть.',
  server: 'Сервер провайдера временно недоступен.',
  model: 'Модель недоступна. Обнови список моделей.',
  empty: 'Провайдер не вернул доступных моделей.',
  effort: 'Этот уровень рассуждения не поддерживается моделью.',
  interrupted: 'Ответ прервался до завершения.',
  noText: 'Модель не прислала текстовый ответ.',
  size: 'Диалог слишком длинный. Начни новый чат.',
  request: 'Провайдер отклонил запрос.',
  stopped: 'Остановлено.',
  internal: 'Ошибка локального модуля.',
};

function fail(code) {
  const text = REASONS[code] || REASONS.internal;
  busy = '';
  finishDraft(false);
  const actions = [];
  const st = getCurrentProviderState();
  if (code === 'auth_key' || code === 'tls') actions.push(['Настройки', () => setView('settings'), 'sliders', true]);
  if (st.connected && pending) {
    actions.push(['Повторить', ask, 'retry', !actions.length]);
    actions.push(['Изменить', () => {
      inputEl.value = pending; pending = ''; problemEl.hidden = true; resizeInput(); syncControls(); inputEl.focus();
    }, 'edit', false]);
  } else if (code === 'login') {
    actions.push(['Войти в ChatGPT', () => run('login', { provider: 'openai' }), 'openai', true]);
  } else {
    actions.push(['Обновить', () => run('status', { provider: activeProvider }), 'refresh', !actions.length]);
  }
  notice(code === 'stopped' ? 'Остановлено' : 'Не удалось продолжить', text, actions);
}

function disconnect() { const old = wire; wire = null; old?.disconnect(); }
function stop() { disconnect(); fail('stopped'); }

function applyProvidersPayload(payload) {
  if (payload?.providers) providersState = { ...providersState, ...payload.providers };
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
    setView('chat');
  }
  if (op === 'login' && currentView === 'settings') setView('chat');

  if (!anyConnected()) {
    renderGreetingAndSuggestions();
    syncControls();
    return;
  }

  problemEl.hidden = true;
  const st = getCurrentProviderState();
  if (st.error) { fail(st.error); return; }

  if (op === 'status' && panelMode === 'search' && pending && !history.length && autoSend) {
    ask();
  }
  renderGreetingAndSuggestions();
  syncControls();
  if (currentView === 'chat') inputEl.focus({ preventScroll: true });
}

function run(op, data = {}) {
  if (busy || !initialized) return;
  busy = op;
  problemEl.hidden = true;
  syncControls();
  const labels = {
    status: 'Проверяю подключения…',
    login: 'Заверши вход в браузере…',
    connect: 'Проверяю ключ…',
    models: 'Обновляю модели…',
    logout: 'Отключаю…',
    ask: 'Думаю…',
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
  } catch { disconnect(); fail('bridge'); }
}

function resizeInput() {
  inputEl.style.height = 'auto';
  inputEl.style.height = inputEl.scrollHeight + 'px';
}

function hidePanel() {
  if (recording) stopVoice();
  try { source?.postMessage({ type: 'hide' }); } catch {}
}

// Voice dictation (Web Speech API)
function stopVoice() {
  recording = false;
  voiceBtn.classList.remove('recording');
  voiceBtn.setAttribute('aria-pressed', 'false');
  try { recognition?.stop(); } catch {}
}

function toggleVoice() {
  if (recording) return stopVoice();
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech) {
    notice('Голосовой ввод недоступен', 'Этот браузер не поддерживает встроенное распознавание речи в панели.');
    return;
  }
  const baseText = inputEl.value ? inputEl.value.trimEnd() + ' ' : '';
  recognition = new Speech();
  recognition.lang = 'ru-RU';
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.onresult = ev => {
    let text = '';
    for (let i = 0; i < ev.results.length; i++) text += ev.results[i][0].transcript;
    inputEl.value = baseText + text;
    resizeInput();
    syncControls();
  };
  recognition.onerror = () => stopVoice();
  recognition.onend = () => stopVoice();
  recording = true;
  voiceBtn.classList.add('recording');
  voiceBtn.setAttribute('aria-pressed', 'true');
  try { recognition.start(); } catch { stopVoice(); }
}

async function switchProvider(target) {
  if (busy) return;
  if (!providersState[target]?.connected) {
    setView('settings');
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
      'activeProvider', 'modelsByProvider', 'effortByModel', 'themeMode',
      'autoSend', 'attachByDefault', 'recentChats', 'model',
    ]);
    if (p.activeProvider && PROVIDERS.includes(p.activeProvider)) activeProvider = p.activeProvider;
    if (p.modelsByProvider && typeof p.modelsByProvider === 'object') modelsByProvider = p.modelsByProvider;
    if (!modelsByProvider.openai && p.model) modelsByProvider.openai = p.model;
    if (p.effortByModel && typeof p.effortByModel === 'object') effortByModel = p.effortByModel;
    if (p.themeMode && ['auto', 'dark', 'light'].includes(p.themeMode)) themeMode = p.themeMode;
    if (typeof p.autoSend === 'boolean') autoSend = p.autoSend;
    if (typeof p.attachByDefault === 'boolean') attachByDefault = p.attachByDefault;
    if (Array.isArray(p.recentChats)) recentChats = p.recentChats;
  } catch {}
  attached = attachByDefault;
  $('#pref-autosend').checked = autoSend;
  $('#pref-context').checked = attachByDefault;
  applyTheme();
  applyWidthMenu();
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

  await loadPrefs();
  if (panelMode === 'search' && searchTerm) {
    pending = searchTerm;
    addUserBubble(searchTerm, 0);
  }
  updateAttachUi();
  renderGreetingAndSuggestions();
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
      updateAttachUi();
      renderGreetingAndSuggestions();
      try { source?.postMessage({ type: 'getContext' }); } catch {}
    } else if (msg.type === 'context') {
      if (Array.isArray(msg.results)) pageResults = msg.results;
      if (msg.pageContext) pageContext = msg.pageContext;
      updateAttachUi();
      renderGreetingAndSuggestions();
    } else if (msg.type === 'widthChanged') {
      isWide = !!msg.wide;
      applyWidthMenu();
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
backBtn.addEventListener('click', () => setView('chat'));
$('#closeBtn').addEventListener('click', hidePanel);

menuBtn.addEventListener('click', e => {
  e.stopPropagation();
  const open = topMenu.hidden;
  closePopovers();
  topMenu.hidden = !open;
  menuBtn.setAttribute('aria-expanded', String(open));
});

$('#menuNewChat').addEventListener('click', newChat);
$('#menuHistory').addEventListener('click', () => setView('history'));
$('#menuSettings').addEventListener('click', () => setView('settings'));
$('#menuTheme').addEventListener('click', () => {
  const order = ['dark', 'light', 'auto'];
  themeMode = order[(order.indexOf(themeMode) + 1) % order.length];
  chrome.storage.local.set({ themeMode }).catch(() => {});
  applyTheme();
});
$('#menuWidth').addEventListener('click', () => {
  closePopovers();
  try { source?.postMessage({ type: 'toggleWidth' }); } catch {}
});

$('#clearHistoryBtn').addEventListener('click', () => {
  recentChats = [];
  chrome.storage.local.set({ recentChats: [] }).catch(() => {});
  renderHistoryList();
});

connectHintBtn.addEventListener('click', () => setView('settings'));

plusBtn.addEventListener('click', e => {
  e.stopPropagation();
  const open = plusMenu.hidden;
  closePopovers();
  plusMenu.hidden = !open;
  plusBtn.setAttribute('aria-expanded', String(open));
});
$('#plusAttach').addEventListener('click', () => {
  closePopovers();
  attached = true;
  try { source?.postMessage({ type: 'getContext' }); } catch {}
  updateAttachUi();
});
$('#plusNewChat').addEventListener('click', newChat);
$('#plusSettings').addEventListener('click', () => setView('settings'));

$('#detachBtn').addEventListener('click', () => {
  attached = false;
  updateAttachUi();
});

modelPill.addEventListener('click', e => {
  e.stopPropagation();
  if (!anyConnected()) { setView('settings'); return; }
  const open = modelPopover.hidden;
  closePopovers();
  modelPopover.hidden = !open;
  modelPill.setAttribute('aria-expanded', String(open));
});

$$('.mpTab').forEach(tab => tab.addEventListener('click', () => switchProvider(tab.dataset.provider)));
modelEl.addEventListener('change', () => {
  modelsByProvider[activeProvider] = modelEl.value;
  chrome.storage.local.set({ modelsByProvider }).catch(() => {});
  renderEffortPills();
  updateModelPill();
});
$('#refreshModelsBtn').addEventListener('click', () => run('models', { provider: activeProvider }));
$('#mpOpenSettings').addEventListener('click', () => setView('settings'));

$('#btn-openai-login').addEventListener('click', () => run('login', { provider: 'openai' }));
$('#btn-openai-logout').addEventListener('click', () => run('logout', { provider: 'openai', connection: providersState.openai?.connection }));
$('#btn-anthropic-connect').addEventListener('click', () => {
  const key = $('#input-anthropic-key').value.trim();
  if (!key) return fail('auth_key');
  run('connect', { provider: 'anthropic', api_key: key });
});
$('#btn-anthropic-logout').addEventListener('click', () => run('logout', { provider: 'anthropic', connection: providersState.anthropic?.connection }));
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
$('#btn-gigachat-logout').addEventListener('click', () => run('logout', { provider: 'gigachat', connection: providersState.gigachat?.connection }));

$('#pref-autosend').addEventListener('change', e => {
  autoSend = !!e.target.checked;
  chrome.storage.local.set({ autoSend }).catch(() => {});
});
$('#pref-context').addEventListener('change', e => {
  attachByDefault = !!e.target.checked;
  attached = attachByDefault;
  chrome.storage.local.set({ attachByDefault }).catch(() => {});
  updateAttachUi();
});

voiceBtn.addEventListener('click', toggleVoice);
sendBtn.addEventListener('click', submit);
inputEl.addEventListener('input', () => { resizeInput(); syncControls(); });
chatView.addEventListener('scroll', () => { scrollDownBtn.hidden = currentView !== 'chat' || isNearBottom(180); });
scrollDownBtn.addEventListener('click', scrollBottom);

document.addEventListener('click', e => {
  if (!e.target.closest('.popover, #menuBtn, #plusBtn, #modelPill')) closePopovers();
});

document.addEventListener('keydown', e => {
  if (e.isComposing) return;
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyG') { e.preventDefault(); hidePanel(); return; }
  if (e.key === 'Escape') {
    if (!topMenu.hidden || !plusMenu.hidden || !modelPopover.hidden) closePopovers();
    else if (currentView !== 'chat') setView('chat');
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

window.addEventListener('pagehide', () => { stopVoice(); disconnect(); });
applyTheme();
applyWidthMenu();
connectToHost().catch(() => setStatus('Обнови страницу и открой панель заново.'));
