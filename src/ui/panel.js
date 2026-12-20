'use strict';
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const HOST = 'local.search_gpt.panel';
const PROVIDERS = ['openai', 'anthropic', 'gemini', 'gigachat'];
const DISABLED_PROVIDERS = new Set(['anthropic', 'gemini', 'gigachat']);
const PROVIDER_META = {
  openai: { label: 'ChatGPT', usageUrl: 'https://chatgpt.com/settings/usage', usageLabel: 'Лимиты ↗', connectHint: 'Вход через браузер (Sign in with ChatGPT OAuth). API-ключ не нужен.' },
  anthropic: { label: 'Claude', keyUrl: 'https://console.anthropic.com/settings/keys', usageUrl: 'https://console.anthropic.com/settings/billing', usageLabel: 'Биллинг ↗', placeholder: 'sk-ant-api03-...', connectHint: 'Открой Anthropic Console в браузере, создай ключ и вставь ниже.' },
  gemini: { label: 'Gemini', keyUrl: 'https://aistudio.google.com/apikey', usageUrl: 'https://aistudio.google.com/apikey', usageLabel: 'AI Studio ↗', placeholder: 'AIza...', connectHint: 'Открой Google AI Studio в браузере, скопируй API-ключ и вставь ниже.' },
  gigachat: { label: 'GigaChat', keyUrl: 'https://developers.sber.ru/studio/workspaces', usageUrl: 'https://developers.sber.ru/studio/workspaces', usageLabel: 'Кабинет ↗', placeholder: 'Authorization Key (Base64)', connectHint: 'Открой Сбер Studio в браузере, скопируй Authorization Key или client_id:client_secret.' },
};
const EFFORT_LABELS = { none: 'None', minimal: 'Min', low: 'Low', medium: 'Med', high: 'High', xhigh: 'X-High', max: 'Max', '': 'Авто' };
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
const modelPillLogo = $('#modelPillLogo');
const modelPillLabel = $('#modelPillLabel');
const modelPopover = $('#modelPopover');
const mpModelsPage = $('#mpModelsPage');
const mpEffortPage = $('#mpEffortPage');
const mpProvidersPage = $('#mpProvidersPage');
const mpConnectPage = $('#mpConnectPage');
const mpModelList = $('#mpModelList');
const mpProviderList = $('#mpProviderList');
const effortPillsEl = $('#effortPills');
const attachBar = $('#attachBar');
const imageStrip = $('#imageStrip');
const tabPickerPopover = $('#tabPickerPopover');
const tabPickerSearch = $('#tabPickerSearch');
const tabPickerList = $('#tabPickerList');
const mediaLightbox = $('#mediaLightbox');
const lightboxTitle = $('#lightboxTitle');
const lightboxImg = $('#lightboxImg');
const lightboxText = $('#lightboxText');
const fileInput = $('#fileInput');
const composerCard = $('#composerCard');
const inputEl = $('#promptInput');
const composerWave = $('#composerWave');
const agentToggleBtn = $('#agentToggleBtn');
const newChatTopBtn = $('#newChatTopBtn');
const restorePrevChatBtn = $('#restorePrevChatBtn');
const voiceBtn = $('#voiceBtn');
const sendBtn = $('#send');
const scrollDownBtn = $('#scrollDownBtn');
const mpHiddenInfo = $('#mpHiddenInfo');

let source = null;
let hostKind = 'overlay'; // 'sidepanel' | 'overlay' | 'window'
let displayMode = 'sidepanel';
let voiceState = { groq_connected: false, groq_hint: '', gigaam_installed: false, gigaam_model: '' };
let wire = null;
let voiceInstallWire = null;
let voiceInstalling = false;
let busy = '';
let lastOp = '';
let statusSynced = false;
let initialized = false;
let currentView = 'chat';
let settingsTab = 'general';
let hiddenModels = new Set();
let pending = '';
let panelMode = 'page';
let searchTerm = '';
let searchEngine = 'yandex';
let pageResults = [];
let pageContext = null;
let attached = true;
let attachByDefault = true;
let autoSend = true;
let voiceProvider = 'auto'; // 'auto' | 'groq' | 'gemini' | 'windows'
let nextAskShopping = false;
let agentMode = false;
let agentHighlight = true;
let agentFast = true;
let agentAuto = true;
let agentAborted = false;
let perTabChat = false;
let tabSessions = {};
let prevTabChat = null;
let agentOwnedTabs = new Set();
let lastAskedUrl = '';
let systemDark = true;
let themeMode = 'dark';
let isWide = false;
let activeProvider = 'openai';
let effortTarget = { provider: 'openai', modelId: '', label: '', levels: [] };
let connectTargetProvider = 'anthropic';
let modelsByProvider = {};
let effortByModel = {};
let providersState = {
  openai: { connected: false, hint: '', connection: '', models: [] },
  anthropic: { connected: false, hint: '', connection: '', models: [] },
  gemini: { connected: false, hint: '', connection: '', models: [] },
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
let sendIconMode = '';
let recognition = null;
let mediaRecorder = null;
let mediaStream = null;
let audioChunks = [];
let recording = false;
let voicePreparing = false;
let voiceAutoSubmit = false;
let pcmCtx = null;
let pcmSource = null;
let pcmNode = null;
let pcmGain = null;
let pcmChunks = [];
let pcmSampleRate = 48000;
let stopTailTimer = 0;
let winDictateTimer = 0;
let attachedImages = []; // max 4: { id, mime, data, dataUrl }
let attachedFiles = [];  // max 3: { id, name, mime, data, text, sizeLabel }
let cachedTabs = [];
let activeTabId = null;
let extraTabs = []; // up to 5 additional pinned tabs alongside active page
let unloading = false;
let tabSyncTimer = 0;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

// Immediately hydrate icons
$('#backBtn').append(searchIcon('back', 18));
newChatTopBtn.append(searchIcon('plus', 18));
restorePrevChatBtn.append(searchIcon('restoreChat', 17));
$('#menuBtn').append(searchIcon('dots', 18));
$('#closeBtn').append(searchIcon('close', 17));
$('#plusBtn').append(searchIcon('plus', 19));
agentToggleBtn.textContent = 'Агент';
$('#voiceBtn').append(searchIcon('mic', 17));
$('#scrollDownBtn').append(searchIcon('down', 14), document.createTextNode('Вниз'));
$('#lightboxClose').append(searchIcon('close', 16));
$('#mpEffortBack').append(searchIcon('back', 16));
$('#mpConnectBack').append(searchIcon('back', 16));
$('#refreshModelsBtn').append(searchIcon('refresh', 15));
$$('.miIcon[data-icon]').forEach(node => node.append(searchIcon(node.dataset.icon, 16)));
$$('.providerCard[data-card]').forEach(card => card.querySelector('.cardIcon')?.append(providerIcon(card.dataset.card, 17)));
$('#groqCardIcon')?.append(searchIcon('mic', 16));

function setSendIcon(mode) {
  if (sendIconMode === mode) return;
  sendIconMode = mode;
  const generating = mode === 'stop';
  sendBtn.title = generating ? 'Остановить' : 'Отправить';
  sendBtn.setAttribute('aria-label', sendBtn.title);
  sendBtn.replaceChildren(searchIcon(generating ? 'stop' : 'curvedSend', generating ? 13 : 18));
}
setSendIcon('send');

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
      ['Перескажи кратко выдачу', `Сделай краткое резюме по результатам поиска «${searchTerm}».`],
    ];
  }
  const d = (pageContext?.domain || '').toLowerCase();
  if (pageContext?.selection) {
    return [
      ['Объясни выделенное', 'Объясни выделенный фрагмент простыми словами.'],
      ['Переведи на русский', 'Переведи выделенный текст на русский язык и кратко поясни.'],
    ];
  }
  if (d.includes('github.com')) {
    return [
      ['Что делает этот репозиторий?', 'Кратко объясни назначение этого репозитория и его основные возможности.'],
      ['Как это запустить?', 'Опиши по шагам, как установить и запустить проект с этой страницы.'],
      ['Плюсы и слабые места', 'Оцени плюсы и ограничения проекта по содержимому страницы.'],
    ];
  }
  if (d.includes('fab.com')) {
    return [
      ['Что здесь можно забрать бесплатно?', 'Посмотри страницу и перечисли бесплатные или акционные позиции.'],
      ['Кратко о подборке на странице', 'Перескажи кратко, какие разделы и предложения сейчас видны на странице.'],
    ];
  }
  if (d.includes('youtube.com') || d.includes('youtu.be') || pageContext?.video) {
    return [
      ['Разбор с таймкодами', 'Сделай подробный структурированный разбор видео по главам с ключевыми моментами и кликабельными таймкодами [ММ:СС].'],
      ['Главные выводы', 'Выдели 5–7 главных выводов из видео с привязкой к таймкодам [ММ:СС].'],
    ];
  }
  return [
    ['Что тут главное?', 'Выдели 3–5 главных тезисов с этой страницы.'],
    ['Перескажи кратко страницу', 'Перескажи кратко содержимое открытой страницы.'],
  ];
}

// Expressive Google Sans Flex / Roboto Flex contrasting greeting — only rebuild DOM when key changes (fixes re-animation!)
function renderGreetingAndSuggestions() {
  const email = providersState.openai?.hint || '';
  let name = '';
  if (email && email.includes('@')) {
    const raw = email.split('@')[0].split(/[._-]/)[0];
    if (raw && raw.length >= 2 && raw.length <= 18) name = raw[0].toUpperCase() + raw.slice(1);
  }
  const greetKey = name || '_anon';
  if (greetingEl.dataset.key !== greetKey) {
    greetingEl.dataset.key = greetKey;
    const line1 = el('span', 'greetLine');
    if (name) {
      line1.append(el('span', 'greetThin', 'Привет,'), el('span', 'greetBold', name + '!'));
    } else {
      line1.append(el('span', 'greetBold', 'Привет!'));
    }
    const line2 = el('span', 'greetLine');
    line2.append(el('span', 'greetThin', 'Чем помочь'), el('span', 'greetAccent', 'сегодня?'));
    greetingEl.replaceChildren(line1, line2);
  }

  const suggs = buildPageSuggestions();
  const suggKey = suggs.map(s => s[0]).join('|');
  if (suggestionsEl.dataset.key !== suggKey) {
    suggestionsEl.dataset.key = suggKey;
    suggestionsEl.replaceChildren();
    for (const [label, prompt] of suggs) {
      const btn = el('button', 'suggestionPill m3-layer', label);
      btn.type = 'button';
      btn.addEventListener('click', e => {
        if (!e.isTrusted) return;
        if (!anyConnected()) { openModelPopover('providers'); return; }
        attached = true;
        updateAttachUi();
        inputEl.value = prompt;
        submit();
      });
      suggestionsEl.append(btn);
    }
  }
  connectHintBtn.hidden = anyConnected();
  homeHero.hidden = history.length > 0 || !!draft || !!pending;
}

function tabIconForDomain(domain, isSearch = false) {
  if (isSearch) return 'search';
  const d = String(domain || '').toLowerCase();
  if (d.includes('github.com')) return 'github';
  if (d.includes('youtube.com') || d.includes('youtu.be')) return 'play';
  return 'globe';
}

function updateAttachUi() {
  const hasSearch = panelMode === 'search' && !!searchTerm;
  const hasPage = panelMode === 'page' && !!(pageContext && (pageContext.title || pageContext.domain || pageContext.excerpt || pageContext.selection));
  const showActive = attached && (hasSearch || hasPage);

  attachBar.replaceChildren();
  const chips = [];

  if (showActive) {
    const label = hasSearch
      ? searchTerm
      : (pageContext.selection ? `Выделение · ${pageContext.domain || pageContext.title}` : (pageContext.title || pageContext.domain));
    chips.push({
      icon: hasSearch ? 'search' : tabIconForDomain(pageContext?.domain),
      title: label,
      extra: false,
      onRemove: () => { attached = false; updateAttachUi(); },
    });
  }

  for (const t of extraTabs) {
    chips.push({
      icon: tabIconForDomain(t.domain),
      title: t.title || t.domain || 'Вкладка',
      extra: true,
      onRemove: () => {
        extraTabs = extraTabs.filter(x => x.tabId !== t.tabId);
        updateAttachUi();
      },
    });
  }

  attachBar.hidden = chips.length === 0;
  if (chips.length > 0) {
    attachBar.style.setProperty('--attach-cols', String(Math.min(chips.length, 4)));
    for (const c of chips) {
      const chip = el('div', 'attachChip' + (c.extra ? ' extra' : ''));
      chip.title = c.title;
      const ic = el('span', 'attachChipIcon');
      ic.append(searchIcon(c.icon, 14));
      const ttl = el('span', 'attachChipTitle', c.title);
      const rm = el('button', 'attachChipClose m3-layer');
      rm.type = 'button';
      rm.title = 'Убрать вкладку';
      rm.setAttribute('aria-label', 'Убрать вкладку');
      rm.append(searchIcon('close', 12));
      rm.addEventListener('click', e => {
        e.stopPropagation();
        c.onRemove();
      });
      chip.append(ic, ttl, rm);
      attachBar.append(chip);
    }
  }

  $('#plusAttachLabel').textContent = showActive ? 'Обновить контекст страницы' : 'Прикрепить страницу';
}

function buildSystemPrompt() {
  const hasSearch = attached && panelMode === 'search' && pageResults.length > 0;
  const hasPage = attached && panelMode === 'page' && !!pageContext;
  if (!hasSearch && !hasPage && extraTabs.length === 0) return '';

  const formatRule = [
    'Оформление ответа (Markdown):',
    '- Отвечай по делу на русском языке, опираясь только на переданный контекст.',
    '- Используй понятную структуру: короткие заголовки, списки и жирные акценты на главном.',
    '- Если перечисляешь или сравниваешь 3+ позиции (товары, цены, скидки, параметры, рейтинги) — оформляй их компактной Markdown-таблицей.',
    '- Когда уместно, добавляй кликабельные Markdown-ссылки [название](url) строго из переданных ссылок/URL.',
  ].join('\n');

  const sections = [];
  const totalSources = (hasPage || hasSearch ? 1 : 0) + extraTabs.length;
  const perTabExcerptLimit = Math.max(1200, Math.floor(7500 / Math.max(1, totalSources)));

  if (hasPage) {
    if (history.length > 0 && lastAskedUrl && pageContext.url && pageContext.url !== lastAskedUrl) {
      sections.push(`ВАЖНО: Пользователь переключил вкладку браузера! Текущий вопрос относится к НОВОЙ открытой странице «${pageContext.title || pageContext.domain}» (${pageContext.url}), а не к предыдущему сайту из истории диалога.`);
    }
    const lines = [`Страница: «${pageContext.title || 'без названия'}» (${pageContext.url || ''}).`];
    if (pageContext.selection) lines.push('Выделенный фрагмент:\n' + pageContext.selection);
    if (pageContext.excerpt) lines.push('Текст страницы:\n' + pageContext.excerpt.slice(0, perTabExcerptLimit));
    if (Array.isArray(pageContext.links) && pageContext.links.length) {
      lines.push('Ссылки со страницы:\n' + pageContext.links.slice(0, 16).map(l => `- ${l.text}: ${l.url}`).join('\n'));
    }
    sections.push(lines.join('\n\n'));
  } else if (hasSearch) {
    const lines = [`Запрос в ${searchEngine === 'google' ? 'Google' : 'Яндексе'}: «${searchTerm}».`];
    pageResults.forEach((r, i) => lines.push(`${i + 1}. ${r.title}${r.domain ? ` (${r.domain})` : ''}${r.url ? ` — ${r.url}` : ''}${r.snippet ? ' — ' + r.snippet : ''}`));
    sections.push(lines.join('\n'));
  }

  extraTabs.forEach((t, idx) => {
    const lines = [`Дополнительная вкладка ${idx + 1}: «${t.title || t.domain || 'без названия'}» (${t.url || ''}).`];
    if (t.selection) lines.push('Выделенный фрагмент:\n' + t.selection);
    if (t.excerpt) lines.push('Текст страницы:\n' + t.excerpt.slice(0, perTabExcerptLimit));
    if (Array.isArray(t.links) && t.links.length) {
      lines.push('Ссылки:\n' + t.links.slice(0, 10).map(l => `- ${l.text}: ${l.url}`).join('\n'));
    }
    sections.push(lines.join('\n\n'));
  });

  sections.push(formatRule);
  return sections.join('\n\n');
}

function closePopovers() {
  topMenu.hidden = true;
  plusMenu.hidden = true;
  tabPickerPopover.hidden = true;
  modelPopover.hidden = true;
  menuBtn.setAttribute('aria-expanded', 'false');
  plusBtn.setAttribute('aria-expanded', 'false');
  modelPill.setAttribute('aria-expanded', 'false');
}

function setPopoverPage(page) {
  mpModelsPage.hidden = page !== 'models';
  mpEffortPage.hidden = page !== 'effort';
  mpProvidersPage.hidden = page !== 'providers';
  mpConnectPage.hidden = page !== 'connect';
  if (page === 'models') renderModelsList();
  else if (page === 'providers') renderInitialProvidersList();
}

function openModelPopover(forcePage) {
  closePopovers();
  modelPopover.hidden = false;
  modelPill.setAttribute('aria-expanded', 'true');
  const page = forcePage || (anyConnected() ? 'models' : 'providers');
  setPopoverPage(page);
}

function setSettingsTab(tab) {
  const valid = ['general', 'models', 'voice', 'providers'];
  settingsTab = valid.includes(tab) ? tab : 'general';
  $$('#settingsTabs .m3-tab').forEach(btn => {
    const active = btn.dataset.tab === settingsTab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  for (const name of valid) {
    const pane = $(`#tab-${name}`);
    if (pane) pane.hidden = name !== settingsTab;
  }
  if (settingsTab === 'models') renderModelsManager();
  else if (settingsTab === 'voice') renderVoiceOptions();
  else if (settingsTab === 'general') syncGeneralTab();
}

function setView(view, tab) {
  closePopovers();
  currentView = view;
  chatView.hidden = view !== 'chat';
  historyView.hidden = view !== 'history';
  settingsView.hidden = view !== 'settings';
  backBtn.hidden = view === 'chat';
  newChatTopBtn.hidden = view !== 'chat';
  updateRestorePrevBtn();
  viewTitleEl.hidden = view === 'chat';
  viewTitleEl.textContent = view === 'history' ? 'История' : (view === 'settings' ? 'Настройки' : '');
  $('#composerFooter').hidden = view !== 'chat';
  scrollDownBtn.hidden = view !== 'chat' || isNearBottom(180);
  if (view === 'history') renderHistoryList();
  else if (view === 'settings') setSettingsTab(tab || settingsTab);
}

function syncGeneralTab() {
  $$('#modeSegGroup .segBtn').forEach(b => b.classList.toggle('active', b.dataset.modeVal === displayMode));
  $$('#themeSegGroup .segBtn').forEach(b => b.classList.toggle('active', b.dataset.themeVal === themeMode));
  $$('#widthSegGroup .segBtn').forEach(b => b.classList.toggle('active', (b.dataset.widthVal === 'wide') === isWide));
  const hideWidth = hostKind === 'sidepanel';
  const wf = $('#widthPrefField');
  if (wf) wf.hidden = hideWidth;
  const mw = $('#menuWidth');
  if (mw) mw.hidden = hideWidth;
}

function applyTheme() {
  const dark = themeMode === 'auto' ? systemDark : themeMode === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const iconName = themeMode === 'auto' ? 'auto' : (themeMode === 'dark' ? 'moon' : 'sun');
  const labelMap = { auto: 'Тема: Авто', dark: 'Тема: Тёмная', light: 'Тема: Светлая' };
  $('#menuThemeIcon').replaceChildren(searchIcon(iconName, 16));
  $('#menuThemeLabel').textContent = labelMap[themeMode];
  syncGeneralTab();
}

function applyWidthMenu() {
  $('#menuWidthIcon').replaceChildren(searchIcon(isWide ? 'shrink' : 'expand', 16));
  $('#menuWidthLabel').textContent = isWide ? 'Ширина: Широкая' : 'Ширина: Обычная';
  syncGeneralTab();
}

function getCurrentProviderState() {
  return providersState[activeProvider] || { connected: false, models: [], connection: '', hint: '' };
}

function anyConnected() {
  return PROVIDERS.some(p => providersState[p]?.connected);
}

function getModelAndEffortFor(provider) {
  const st = providersState[provider] || {};
  const list = st.models || [];
  if (!st.connected || !list.length) return { model: null, effort: '' };
  const savedModel = modelsByProvider[provider];
  const m = list.find(x => x.id === savedModel) || list.find(x => (x.levels || []).includes('low')) || list[0];
  return { model: m, effort: getEffortFor(provider, m) };
}

function getEffortFor(provider, model) {
  if (!model) return '';
  const values = model.levels || [];
  const key = provider + ':' + model.id;
  const savedEff = effortByModel[key];
  if (savedEff !== undefined && (savedEff === '' || values.includes(savedEff))) return savedEff;
  return values.includes('low') ? 'low' : (values.includes('medium') ? 'medium' : '');
}

function shortModelLabel(provider, model) {
  if (!model) return PROVIDER_META[provider]?.label || provider;
  return (model.label || model.id)
    .replace(/^Claude\s+/i, '')
    .replace(/^Gemini\s+/i, '')
    .replace(/^GigaChat-/i, 'Giga ')
    .slice(0, 18);
}

function updateModelPill() {
  const st = getCurrentProviderState();
  if (!st.connected || !(st.models && st.models.length)) {
    modelPillLogo.hidden = true;
    modelPillLabel.textContent = anyConnected() ? 'Модель' : 'Подключить';
    return;
  }
  const { model, effort } = getModelAndEffortFor(activeProvider);
  modelPillLogo.hidden = false;
  modelPillLogo.replaceChildren(providerIcon(activeProvider, 14));
  const name = shortModelLabel(activeProvider, model);
  modelPillLabel.textContent = effort ? `${name} · ${EFFORT_LABELS[effort] || effort}` : name;
}

// Page 1 (when connected): Direct Models List across all connected providers (respecting hiddenModels filter)
function saveHiddenModels() {
  chrome.storage.local.set({ hiddenModels: [...hiddenModels] }).catch(() => {});
}

function renderModelsList() {
  mpModelList.replaceChildren();
  const activePair = getModelAndEffortFor(activeProvider);
  let hiddenCount = 0;

  for (const p of PROVIDERS) {
    const st = providersState[p];
    if (!st?.connected || !(st.models && st.models.length)) continue;

    for (const m of st.models) {
      const mKey = p + ':' + m.id;
      const isActive = p === activeProvider && activePair.model?.id === m.id;
      if (hiddenModels.has(mKey) && !isActive) {
        hiddenCount += 1;
        continue;
      }
      const row = el('div', 'mpItemRow' + (isActive ? ' active' : ''));

      const mainBtn = el('button', 'mpRowMain m3-layer');
      mainBtn.type = 'button';
      const badge = el('span', 'mpLogoBadge');
      badge.dataset.p = p;
      badge.append(providerIcon(p, 16));

      const textWrap = el('span', 'mpRowText');
      textWrap.append(el('span', 'mpRowTitle', m.label || m.id));
      textWrap.append(el('span', 'mpRowSub', PROVIDER_META[p].label));
      mainBtn.append(badge, textWrap);

      if (isActive) {
        const chk = el('span', 'mpRowCheck');
        chk.append(searchIcon('tick', 15));
        mainBtn.append(chk);
      }

      mainBtn.addEventListener('click', async e => {
        if (!e.isTrusted) return;
        activeProvider = p;
        modelsByProvider[p] = m.id;
        await chrome.storage.local.set({ activeProvider, modelsByProvider }).catch(() => {});
        updateModelPill();
        syncControls();
        closePopovers();
      });

      row.append(mainBtn);

      // Right-side Effort submenu button
      const levels = m.levels || [];
      if (levels.length) {
        const curEff = getEffortFor(p, m);
        const effBtn = el('button', 'mpEffortBtn m3-layer', EFFORT_LABELS[curEff] || 'Авто');
        effBtn.type = 'button';
        effBtn.title = 'Уровень рассуждения';
        effBtn.append(searchIcon('chevronRight', 13));
        effBtn.addEventListener('click', e => {
          e.stopPropagation();
          if (!e.isTrusted) return;
          openEffortSubmenu(p, m);
        });
        row.append(effBtn);
      }

      mpModelList.append(row);
    }
  }

  mpHiddenInfo.hidden = hiddenCount === 0;
  if (hiddenCount > 0) mpHiddenInfo.textContent = `Скрыто: ${hiddenCount}`;
}

function renderModelsManager() {
  const wrap = $('#modelsManageList');
  wrap.replaceChildren();
  const connected = PROVIDERS.filter(p => providersState[p]?.connected && providersState[p]?.models?.length);
  $('#modelsEmptyHint').hidden = connected.length > 0;
  if (!connected.length) return;

  for (const p of connected) {
    const st = providersState[p];
    const activePair = getModelAndEffortFor(p);
    const card = el('div', 'modelGroupCard');
    const head = el('div', 'modelGroupHead');
    const icon = el('span', 'cardIcon');
    icon.append(providerIcon(p, 16));
    const visibleCount = st.models.filter(m => !hiddenModels.has(p + ':' + m.id) || (p === activeProvider && activePair.model?.id === m.id)).length;
    head.append(icon, el('span', 'modelGroupTitle', PROVIDER_META[p].label), el('span', 'modelGroupCount', `${visibleCount}/${st.models.length}`));
    card.append(head);

    for (const m of st.models) {
      const mKey = p + ':' + m.id;
      const isCurrentActive = p === activeProvider && activePair.model?.id === m.id;
      const row = el('label', 'modelToggleRow' + (isCurrentActive ? ' activeModel' : ''));
      const left = el('span', 'modelToggleName', m.label || m.id);
      if (isCurrentActive) left.append(el('span', 'modelToggleMeta', '· активная'));

      const sw = el('span', 'm3-switch');
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.checked = isCurrentActive || !hiddenModels.has(mKey);
      inp.disabled = isCurrentActive;
      inp.addEventListener('change', () => {
        if (inp.checked) hiddenModels.delete(mKey);
        else hiddenModels.add(mKey);
        saveHiddenModels();
        renderModelsManager();
      });
      const track = el('span', 'm3-track');
      track.append(el('span', 'm3-handle'));
      sw.append(inp, track);

      row.append(left, sw);
      card.append(row);
    }
    wrap.append(card);
  }
}

function applyModelsPreset(preset) {
  if (preset === 'all') {
    hiddenModels.clear();
  } else {
    hiddenModels.clear();
    for (const p of PROVIDERS) {
      const st = providersState[p];
      if (!st?.connected || !st.models?.length) continue;
      const activePair = getModelAndEffortFor(p);
      st.models.forEach((m, idx) => {
        const isCurrent = p === activeProvider && activePair.model?.id === m.id;
        if (preset === 'top3' && idx >= 3 && !isCurrent) hiddenModels.add(p + ':' + m.id);
        if (preset === 'active' && !isCurrent) hiddenModels.add(p + ':' + m.id);
      });
    }
  }
  saveHiddenModels();
  renderModelsManager();
  if (!modelPopover.hidden && !mpModelsPage.hidden) renderModelsList();
}

function setGigaamFeedback(text = '', kind = '') {
  const box = $('#gigaamFeedback');
  if (!box) return;
  box.textContent = text;
  box.hidden = !text;
  box.className = 'cardFeedback' + (kind ? ' ' + kind : '');
}

function setGigaamProgress(active, pct = 0, label = '') {
  const wrap = $('#gigaamProgressWrap');
  if (!wrap) return;
  wrap.hidden = !active;
  if (!active) return;
  const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  const fill = $('#gigaamProgressFill');
  const pctEl = $('#gigaamProgressPct');
  const bar = $('#gigaamProgressBar');
  const lbl = $('#gigaamProgressLabel');
  if (fill) fill.style.width = p + '%';
  if (pctEl) pctEl.textContent = p + '%';
  if (bar) bar.setAttribute('aria-valuenow', String(p));
  if (lbl && label) lbl.textContent = label;
}

function updateGigaamUi() {
  const ok = !!voiceState.gigaam_installed;
  const pill = $('#state-gigaam');
  if (pill) { pill.textContent = ok ? 'Скачана' : (voiceInstalling ? 'Загрузка…' : 'Не скачана'); pill.classList.toggle('ok', ok); }
  const hint = $('#hint-gigaam');
  if (hint) {
    hint.textContent = ok
      ? `Офлайн-модель активна (${voiceState.gigaam_model || 'gigaam-v4-e2e-rnnt'}). Работает локально на CPU без ключей (RU/EN).`
      : 'Локальная офлайн-модель от Сбера (INT8, ~200 МБ). Точное распознавание RU + EN с пунктуацией без API-ключей.';
  }
  const inst = $('#actions-gigaam-install');
  if (inst) inst.hidden = ok;
  const ready = $('#actions-gigaam-ready');
  if (ready) ready.hidden = !ok;
  const btn = $('#btn-gigaam-install');
  if (btn && !voiceInstalling) { btn.disabled = false; btn.textContent = 'Скачать модель (~200 МБ)'; }
}

function runGigaamTask(action) {
  if (voiceInstalling) return;
  voiceInstalling = true;
  const installBtn = $('#btn-gigaam-install');
  const removeBtn = $('#btn-gigaam-remove');
  if (action === 'install_gigaam') {
    if (installBtn) { installBtn.disabled = true; installBtn.textContent = 'Скачиваю…'; }
    setGigaamFeedback('');
    setGigaamProgress(true, 2, 'Проверяю движок onnx-asr…');
    updateGigaamUi();
  } else {
    if (removeBtn) removeBtn.disabled = true;
    setGigaamFeedback('Удаляю модель…');
  }
  let finished = false;
  const done = () => {
    finished = true;
    const old = voiceInstallWire;
    voiceInstallWire = null;
    try { old?.disconnect(); } catch {}
    voiceInstalling = false;
    if (removeBtn) removeBtn.disabled = false;
    setGigaamProgress(false);
    updateGigaamUi();
  };
  try {
    const port = chrome.runtime.connectNative(HOST);
    voiceInstallWire = port;
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (voiceInstallWire === port) voiceInstallWire = null;
      if (!finished) {
        done();
        setGigaamFeedback(REASONS.voice_install, 'error');
      }
    });
    port.onMessage.addListener(msg => {
      if (voiceInstallWire !== port || !msg) return;
      if (msg.type === 'progress' || msg.type === 'stage') {
        if (action === 'install_gigaam') {
          setGigaamProgress(true, msg.pct ?? 10, msg.text || 'Загрузка…');
        }
        return;
      }
      if (msg.type === 'voice_ready') {
        done();
        applyProvidersPayload({ voice: msg.voice });
        if (msg.action === 'install_gigaam' && msg.voice?.gigaam_installed) {
          voiceProvider = 'gigaam';
          chrome.storage.local.set({ voiceProvider }).catch(() => {});
          setGigaamFeedback('GigaAM-v4 RNN-T готова и выбрана по умолчанию.', 'ok');
        } else if (msg.action === 'remove_gigaam') {
          if (voiceProvider === 'gigaam') {
            voiceProvider = 'auto';
            chrome.storage.local.set({ voiceProvider }).catch(() => {});
          }
          setGigaamFeedback('Модель удалена с диска.', '');
        }
        updateGigaamUi();
        updateGroqUi();
        if (currentView === 'settings' && settingsTab === 'voice') renderVoiceOptions();
        syncControls();
        return;
      }
      if (msg.type === 'error') {
        done();
        setGigaamFeedback(REASONS[msg.code] || REASONS.voice_install, 'error');
      }
    });
    port.postMessage({ op: 'voice_config', action });
  } catch {
    done();
    setGigaamFeedback(REASONS.voice_install, 'error');
  }
}

function updateGroqUi() {
  const ok = !!voiceState.groq_connected;
  const pill = $('#state-groq');
  if (pill) { pill.textContent = ok ? 'Подключён' : 'Не подключён'; pill.classList.toggle('ok', ok); }
  const hint = $('#hint-groq');
  if (hint) hint.textContent = ok ? `Ключ: ${voiceState.groq_hint || 'активен'} · whisper-large-v3-turbo.` : 'Бесплатный быстрый Whisper (whisper-large-v3-turbo). Ключ шифруется в Windows DPAPI.';
  const form = $('#form-groq');
  if (form) form.hidden = ok;
  const conn = $('#connected-groq');
  if (conn) conn.hidden = !ok;
}

function renderVoiceOptions() {
  const wrap = $('#voiceOptions');
  wrap.replaceChildren();
  const defs = [
    ['auto', 'Авто', 'GigaAM-v4 → Groq → Диктовка Windows', true, 'Авто'],
    ['gigaam', 'GigaAM-v4 RNN-T (офлайн)', 'Локально на ПК · точный RU/EN + пунктуация', !!voiceState.gigaam_installed, voiceState.gigaam_installed ? 'Скачана' : 'Не скачана'],
    ['groq', 'Groq Whisper', 'whisper-large-v3-turbo · автоязык RU/EN без окон Windows', !!voiceState.groq_connected, voiceState.groq_connected ? 'Подключён' : 'Нет ключа'],
    ['gemini', 'Gemini 2.5 Flash', 'Скоро появится.', !DISABLED_PROVIDERS.has('gemini') && !!providersState.gemini?.connected, DISABLED_PROVIDERS.has('gemini') ? 'Скоро' : (providersState.gemini?.connected ? 'Подключён' : 'Нет ключа')],
    ['windows', 'Диктовка Windows (Win+H)', 'Без ключей, но язык = текущая раскладка ПК; закрывается на ×', true, 'Встроен'],
  ];
  for (const [id, title, sub, enabled, badge] of defs) {
    const btn = el('button', 'voiceOptionCard m3-layer' + (voiceProvider === id ? ' active' : ''));
    btn.type = 'button';
    btn.disabled = !enabled;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(voiceProvider === id));
    const txt = el('span', 'voiceOptText');
    txt.append(el('span', 'voiceOptTitle', title), el('span', 'voiceOptSub', sub));
    const pill = el('span', 'statePill' + (enabled && (id === 'gigaam' || id === 'gemini' || id === 'groq' || id === 'windows') ? ' ok' : ''), badge);
    btn.append(txt, pill);
    btn.addEventListener('click', () => {
      if (!enabled) return;
      voiceProvider = id;
      chrome.storage.local.set({ voiceProvider }).catch(() => {});
      renderVoiceOptions();
    });
    wrap.append(btn);
  }
  updateGigaamUi();
  updateGroqUi();
}

function openEffortSubmenu(provider, model) {
  effortTarget = { provider, modelId: model.id, label: model.label || model.id, levels: model.levels || [] };
  $('#mpEffortLogo').replaceChildren(providerIcon(provider, 16));
  $('#mpEffortTitle').textContent = effortTarget.label;
  renderEffortPills();
  setPopoverPage('effort');
}

function renderEffortPills() {
  const key = effortTarget.provider + ':' + effortTarget.modelId;
  const savedEff = effortByModel[key];
  const cur = (savedEff !== undefined && (savedEff === '' || effortTarget.levels.includes(savedEff)))
    ? savedEff
    : (effortTarget.levels.includes('low') ? 'low' : (effortTarget.levels.includes('medium') ? 'medium' : ''));
  effortPillsEl.replaceChildren();
  for (const val of ['', ...effortTarget.levels]) {
    const btn = el('button', 'effortPill m3-layer' + (val === cur ? ' active' : ''), EFFORT_LABELS[val] || val);
    btn.type = 'button';
    btn.addEventListener('click', async e => {
      if (!e.isTrusted) return;
      activeProvider = effortTarget.provider;
      modelsByProvider[effortTarget.provider] = effortTarget.modelId;
      effortByModel[key] = val;
      await chrome.storage.local.set({ activeProvider, modelsByProvider, effortByModel }).catch(() => {});
      updateModelPill();
      renderEffortPills();
    });
    effortPillsEl.append(btn);
  }
}

// Page 3 (shown ONLY when 0 providers connected): First-time connect list
function renderInitialProvidersList() {
  mpProviderList.replaceChildren();
  for (const p of PROVIDERS) {
    const meta = PROVIDER_META[p];
    const isDisabled = DISABLED_PROVIDERS.has(p);
    const row = el('div', 'mpItemRow' + (isDisabled ? ' disabledRow' : ''));
    const mainBtn = el('button', 'mpRowMain m3-layer');
    mainBtn.type = 'button';
    mainBtn.disabled = isDisabled;
    const badge = el('span', 'mpLogoBadge');
    badge.dataset.p = p;
    badge.append(providerIcon(p, 18));
    const textWrap = el('span', 'mpRowText');
    textWrap.append(el('span', 'mpRowTitle', meta.label));
    textWrap.append(el('span', 'mpRowSub', isDisabled ? 'Скоро появится' : (p === 'openai' ? 'Вход через браузер' : 'API-ключ')));
    mainBtn.append(badge, textWrap);
    if (!isDisabled) mainBtn.addEventListener('click', e => { if (e.isTrusted) openConnectSheet(p); });
    row.append(mainBtn, el('span', 'mpConnectBadge', isDisabled ? 'Скоро' : 'Вход'));
    mpProviderList.append(row);
  }
}

function openConnectSheet(provider) {
  connectTargetProvider = provider;
  const meta = PROVIDER_META[provider];
  $('#mpConnectLogo').replaceChildren(providerIcon(provider, 16));
  $('#mpConnectTitle').textContent = meta.label;
  $('#mpConnectHint').textContent = meta.connectHint;
  const isOauth = provider === 'openai';
  const isGiga = provider === 'gigachat';
  $('#mpOpenaiOauthBtn').hidden = !isOauth;
  $('#mpBrowserLink').hidden = isOauth;
  $('#mpConnectFields').hidden = isOauth;
  $('#mpGigaScope').hidden = !isGiga;
  $('#mpGigaTlsRow').hidden = !isGiga;
  if (!isOauth) {
    $('#mpBrowserLink').href = meta.keyUrl;
    $('#mpBrowserLink').textContent = `Открыть ${meta.label} в браузере ↗`;
    $('#mpKeyInput').placeholder = meta.placeholder;
    $('#mpKeyInput').value = '';
  }
  setPopoverPage('connect');
}

function updateProviderUi() {
  for (const p of PROVIDERS) {
    const st = providersState[p] || {};
    const pill = $(`#state-${p}`);
    if (pill) {
      pill.textContent = st.connected ? 'Подключён' : 'Не подключён';
      pill.classList.toggle('ok', !!st.connected);
    }
    if (p === 'openai') {
      $('#hint-openai').textContent = st.connected
        ? (st.hint ? `Аккаунт: ${st.hint}. Подписка ChatGPT.` : 'Подписка ChatGPT подключена.')
        : PROVIDER_META.openai.connectHint;
      $('#btn-openai-login').hidden = !!st.connected;
      $('#btn-openai-logout').hidden = !st.connected;
      $('#link-openai-usage').hidden = !st.connected;
    } else if (DISABLED_PROVIDERS.has(p)) {
      if (pill) { pill.textContent = 'Скоро'; pill.classList.remove('ok'); }
      const hintEl = $(`#hint-${p}`);
      if (hintEl) hintEl.textContent = 'Скоро появится.';
      const formEl = $(`#form-${p}`);
      if (formEl) formEl.hidden = true;
      const connEl = $(`#connected-${p}`);
      if (connEl) connEl.hidden = true;
    } else if (p === 'anthropic') {
      $('#hint-anthropic').textContent = st.connected ? `Ключ: ${st.hint || 'активен'}.` : PROVIDER_META.anthropic.connectHint;
      $('#form-anthropic').hidden = !!st.connected;
      $('#connected-anthropic').hidden = !st.connected;
    } else if (p === 'gemini') {
      $('#hint-gemini').textContent = st.connected ? `Ключ: ${st.hint || 'активен'}.` : PROVIDER_META.gemini.connectHint;
      $('#form-gemini').hidden = !!st.connected;
      $('#connected-gemini').hidden = !st.connected;
    } else if (p === 'gigachat') {
      $('#hint-gigachat').textContent = st.connected ? `Scope: ${st.scope || st.hint || 'GIGACHAT_API_PERS'}.` : PROVIDER_META.gigachat.connectHint;
      $('#form-gigachat').hidden = !!st.connected;
      $('#connected-gigachat').hidden = !st.connected;
      if (st.scope) $('#input-gigachat-scope').value = st.scope;
      $('#input-gigachat-insecure').checked = !!st.insecure_tls;
    }
  }
  updateModelPill();
  renderGreetingAndSuggestions();
  if (currentView === 'settings' && settingsTab === 'models') renderModelsManager();
  if (currentView === 'settings' && settingsTab === 'voice') renderVoiceOptions();
}

function setStatus(active = false, text = '') {
  statusEl.hidden = !active;
  statusTextEl.textContent = text;
  statusTextEl.hidden = !text;
  if (active) {
    scrollBottom();
    requestAnimationFrame(() => scrollBottom());
  }
}

function isNearBottom(threshold = 120) {
  return chatView.scrollHeight - chatView.scrollTop - chatView.clientHeight < threshold;
}

function scrollBottom() {
  chatView.scrollTop = chatView.scrollHeight;
  scrollDownBtn.hidden = true;
}

function openLightbox(title, { imgUrl = '', text = '' } = {}) {
  lightboxTitle.textContent = title || 'Превью';
  lightboxImg.hidden = !imgUrl;
  lightboxText.hidden = !text;
  if (imgUrl) lightboxImg.src = imgUrl;
  if (text) lightboxText.textContent = text;
  mediaLightbox.hidden = false;
}

function closeLightbox() {
  mediaLightbox.hidden = true;
  lightboxImg.removeAttribute('src');
  lightboxText.textContent = '';
}

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + ' Б';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' КБ';
  return (bytes / (1024 * 1024)).toFixed(1) + ' МБ';
}

function renderImageStrip() {
  imageStrip.replaceChildren();
  imageStrip.hidden = attachedImages.length === 0 && attachedFiles.length === 0;
  for (const img of attachedImages) {
    const wrap = el('div', 'imgThumb');
    const im = document.createElement('img');
    im.src = img.dataUrl;
    im.alt = img.name || 'Скриншот';
    wrap.title = 'Открыть изображение';
    wrap.addEventListener('click', () => openLightbox(img.name || 'Скриншот', { imgUrl: img.dataUrl }));
    const rm = el('button', 'imgRemove', '×');
    rm.type = 'button';
    rm.title = 'Убрать изображение';
    rm.setAttribute('aria-label', 'Убрать изображение');
    rm.addEventListener('click', e => {
      e.stopPropagation();
      attachedImages = attachedImages.filter(x => x.id !== img.id);
      renderImageStrip();
      syncControls();
    });
    wrap.append(im, rm);
    imageStrip.append(wrap);
  }
  for (const f of attachedFiles) {
    const chip = el('div', 'fileChip');
    chip.title = 'Открыть превью файла';
    const ic = el('span', 'fileChipIcon');
    ic.append(searchIcon('page', 16));
    const txt = el('span', 'fileChipText');
    txt.append(el('span', 'fileChipName', f.name), el('span', 'fileChipSize', f.sizeLabel));
    const rm = el('button', 'imgRemove', '×');
    rm.type = 'button';
    rm.title = 'Убрать файл';
    rm.setAttribute('aria-label', 'Убрать файл');
    rm.addEventListener('click', e => {
      e.stopPropagation();
      attachedFiles = attachedFiles.filter(x => x.id !== f.id);
      renderImageStrip();
      syncControls();
    });
    chip.addEventListener('click', () => {
      const preview = f.text
        ? f.text.slice(0, 6000)
        : `Файл: ${f.name}\nРазмер: ${f.sizeLabel}\nТип: ${f.mime || 'документ'}\n\nСодержимое будет передано выбранной модели при отправке сообщения.`;
      openLightbox(f.name, { text: preview });
    });
    chip.append(ic, txt, rm);
    imageStrip.append(chip);
  }
}

async function compressImageSource(blobOrDataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxEdge = 1280;
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (!w || !h) return reject(new Error('empty'));
      const scale = Math.min(1, maxEdge / Math.max(w, h));
      w = Math.max(1, Math.round(w * scale));
      h = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const outUrl = canvas.toDataURL('image/jpeg', 0.82);
      const data = outUrl.split(',')[1] || '';
      if (!data) return reject(new Error('encode'));
      resolve({ id: crypto.randomUUID(), mime: 'image/jpeg', data, dataUrl: outUrl });
    };
    img.onerror = () => reject(new Error('decode'));
    if (typeof blobOrDataUrl === 'string') {
      img.src = blobOrDataUrl;
    } else {
      const reader = new FileReader();
      reader.onload = () => { img.src = String(reader.result || ''); };
      reader.onerror = () => reject(new Error('read'));
      reader.readAsDataURL(blobOrDataUrl);
    }
  });
}

async function addImages(items) {
  for (const item of items) {
    if (attachedImages.length >= 4) break;
    try {
      const encoded = await compressImageSource(item);
      if (item && typeof item === 'object' && item.name) encoded.name = item.name;
      attachedImages.push(encoded);
    } catch {}
  }
  renderImageStrip();
  syncControls();
}

const TEXT_EXT_RE = /\.(txt|md|csv|tsv|json|xml|html?|py|js|mjs|ts|tsx|jsx|css|scss|sql|log|ya?ml|toml|ini|cfg|sh|ps1)$/i;

async function addMixedFiles(fileList) {
  const imgs = [];
  const docs = [];
  for (const f of fileList) {
    if (f.type && f.type.startsWith('image/')) imgs.push(f);
    else docs.push(f);
  }
  if (imgs.length) await addImages(imgs);
  for (const f of docs) {
    if (attachedFiles.length >= 3) break;
    if (f.size > 1_200_000) {
      notice('Файл слишком большой', `«${f.name}» превышает 1.2 МБ. Сожми или выдели нужную часть текста.`);
      continue;
    }
    try {
      const isText = (f.type && (f.type.startsWith('text/') || f.type === 'application/json' || f.type === 'application/xml')) || TEXT_EXT_RE.test(f.name);
      if (isText) {
        const text = await f.text();
        attachedFiles.push({
          id: crypto.randomUUID(),
          name: f.name,
          mime: f.type || 'text/plain',
          data: '',
          text: text.slice(0, 24000),
          sizeLabel: formatFileSize(f.size),
        });
      } else {
        const dataUrl = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.onerror = () => reject(new Error('read'));
          r.readAsDataURL(f);
        });
        const data = dataUrl.split(',')[1] || '';
        if (!data) continue;
        attachedFiles.push({
          id: crypto.randomUUID(),
          name: f.name,
          mime: f.type || 'application/octet-stream',
          data,
          text: '',
          sizeLabel: formatFileSize(f.size),
        });
      }
    } catch {}
  }
  renderImageStrip();
  syncControls();
}

function renderTabsPicker(tabs) {
  cachedTabs = [...(tabs || [])].sort((a, b) => Number(!!b.active) - Number(!!a.active));
  filterTabsPicker();
}

function filterTabsPicker() {
  const q = (tabPickerSearch.value || '').trim().toLowerCase();
  const list = cachedTabs.filter(t => !q || (t.title || '').toLowerCase().includes(q) || (t.domain || '').toLowerCase().includes(q));
  tabPickerList.replaceChildren();
  if (!list.length) {
    tabPickerList.append(el('div', 'emptyHint', cachedTabs.length ? 'Ничего не найдено.' : 'Нет доступных вкладок.'));
    return;
  }
  for (const t of list) {
    const isExtraAttached = extraTabs.some(x => x.tabId === t.id);
    const isAttachedNow = t.active ? attached : isExtraAttached;
    const btn = el('button', 'menuItem m3-layer');
    btn.type = 'button';
    btn.setAttribute('role', 'menuitem');
    const ic = el('span', 'miIcon');
    ic.append(searchIcon(t.active ? 'page' : tabIconForDomain(t.domain), 15));
    const txt = el('span', 'mpRowText');
    txt.append(el('span', 'tabPickTitle', t.title + (t.active ? ' (текущая)' : '')));
    if (t.domain) txt.append(el('span', 'tabPickSub', t.domain));
    btn.append(ic, txt);
    if (isAttachedNow) btn.append(el('span', 'tabPickCheck', '✓'));
    btn.addEventListener('click', () => {
      closePopovers();
      if (t.active) {
        attached = true;
        updateAttachUi();
        fetchContextViaWorker(t.id);
        return;
      }
      if (isExtraAttached) {
        extraTabs = extraTabs.filter(x => x.tabId !== t.id);
        updateAttachUi();
        return;
      }
      if (extraTabs.length >= 5) {
        notice('Достигнут лимит вкладок', 'Можно прикрепить до 5 дополнительных вкладок одновременно.');
        return;
      }
      // Optimistically show split chip immediately, then hydrate page excerpt asynchronously
      extraTabs.push({
        tabId: t.id,
        title: t.title || t.domain || 'Вкладка',
        domain: t.domain || '',
        url: t.url || '',
        selection: '',
        excerpt: '',
        links: [],
        product: null,
      });
      updateAttachUi();
      chrome.runtime.sendMessage({ type: 'glint-attach-tab', tabId: t.id }, res => {
        if (chrome.runtime.lastError || !res?.pageContext) return;
        const target = extraTabs.find(x => x.tabId === t.id);
        if (!target) return;
        target.title = res.pageContext.title || target.title;
        target.domain = res.pageContext.domain || target.domain;
        target.url = res.pageContext.url || target.url;
        target.selection = res.pageContext.selection || '';
        target.excerpt = res.pageContext.excerpt || '';
        target.links = Array.isArray(res.pageContext.links) ? res.pageContext.links : [];
        target.product = res.pageContext.product || null;
        updateAttachUi();
      });
    });
    tabPickerList.append(btn);
  }
}

function syncControls() {
  const st = getCurrentProviderState();
  const generating = busy === 'ask' || busy === 'agent';
  const canSend = st.connected && !!(st.models && st.models.length) && !busy && !pending;
  const voiceReadyToSend = !!(recording && canSend);
  sendBtn.disabled = !generating && !voiceReadyToSend && !(canSend && (inputEl.value.trim() || attachedImages.length > 0 || attachedFiles.length > 0));
  sendBtn.classList.toggle('voiceSendReady', voiceReadyToSend);
  sendBtn.title = generating ? 'Остановить' : (voiceReadyToSend ? 'Остановить запись и отправить' : 'Отправить');
  setSendIcon(generating ? 'stop' : 'send');
  voiceBtn.classList.toggle('transcribing', busy === 'transcribe');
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

function updateRestorePrevBtn() {
  if (!restorePrevChatBtn) return;
  const show =
    perTabChat &&
    currentView === 'chat' &&
    Boolean(prevTabChat?.history?.length) &&
    (!history.length || prevTabChat.chatId !== currentChatId);
  restorePrevChatBtn.hidden = !show;
}

function persistTabSessions() {
  const entries = Object.entries(tabSessions).sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0)).slice(0, 30);
  tabSessions = Object.fromEntries(entries);
  chrome.storage.local.set({ tabSessions }).catch(() => {});
}

function adoptTabsForCurrentChat(tabIds) {
  if (!Array.isArray(tabIds) || !tabIds.length) return;
  for (const tid of tabIds) {
    if (!Number.isInteger(tid)) continue;
    agentOwnedTabs.add(tid);
    if (perTabChat && (history.length || pending)) {
      tabSessions[String(tid)] = { chatId: currentChatId, history: history.slice(-20), updatedAt: Date.now() };
    }
  }
  if (perTabChat) persistTabSessions();
}

function switchTabChat(nextTabId) {
  if (!perTabChat || !Number.isInteger(nextTabId) || activeTabId === null || nextTabId === activeTabId || busy) return;
  if (agentOwnedTabs.has(nextTabId)) {
    agentOwnedTabs.delete(nextTabId);
    if (history.length) {
      tabSessions[String(nextTabId)] = { chatId: currentChatId, history: history.slice(-20), updatedAt: Date.now() };
    }
    activeTabId = nextTabId;
    persistTabSessions();
    updateRestorePrevBtn();
    return;
  }
  const prevKey = String(activeTabId);
  if (history.length) {
    const snap = { chatId: currentChatId, history: history.slice(-20), updatedAt: Date.now() };
    tabSessions[prevKey] = snap;
    prevTabChat = { tabId: activeTabId, chatId: currentChatId, history: [...history] };
  } else {
    delete tabSessions[prevKey];
  }
  activeTabId = nextTabId;
  const nextSnap = tabSessions[String(nextTabId)];
  lastAskedUrl = '';
  lastChips = lastRetryBtn = null;
  pending = '';
  problemEl.hidden = true;
  if (nextSnap && Array.isArray(nextSnap.history) && nextSnap.history.length) {
    currentChatId = nextSnap.chatId || '';
    history = [...nextSnap.history];
    renderSavedHistory(history);
  } else {
    currentChatId = '';
    history = [];
    threadEl.replaceChildren();
    homeHero.hidden = false;
    renderGreetingAndSuggestions();
  }
  persistTabSessions();
  updateRestorePrevBtn();
  syncControls();
}

function saveCurrentChat() {
  if (!history.length) return;
  if (!currentChatId) currentChatId = crypto.randomUUID();
  const title = (history[0].content || 'Чат').replace(/\s+/g, ' ').trim().slice(0, 64);
  const { model } = getModelAndEffortFor(activeProvider);
  const entry = {
    id: currentChatId,
    title,
    provider: activeProvider,
    modelLabel: model?.label || PROVIDER_META[activeProvider]?.label || '',
    updatedAt: Date.now(),
    history: history.slice(-20),
  };
  recentChats = [entry, ...recentChats.filter(c => c.id !== currentChatId)].slice(0, 20);
  if (perTabChat && activeTabId !== null) {
    tabSessions[String(activeTabId)] = { chatId: currentChatId, history: entry.history, updatedAt: entry.updatedAt };
    chrome.storage.local.set({ recentChats }).catch(() => {});
    persistTabSessions();
  } else {
    chrome.storage.local.set({
      recentChats,
      activeSession: { chatId: currentChatId, history: entry.history, updatedAt: entry.updatedAt },
    }).catch(() => {});
  }
  updateRestorePrevBtn();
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
    meta.append(el('div', 'historySub', dt.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) + ' · ' + (chat.modelLabel || 'AI')));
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
      chrome.storage.local.set({
        activeSession: { chatId: currentChatId, history: history.slice(-20), updatedAt: Date.now() },
      }).catch(() => {});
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

function stopElapsedTick() { if (tickTimer) { clearInterval(tickTimer); tickTimer = 0; } }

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
      d.meta.remove(); d.thinkingBox?.remove(); d.answer.remove(); tools.remove();
      lastChips?.remove(); lastChips = lastRetryBtn = null;
      ask();
    }, 'retry');
  }
  threadEl.append(tools);
  if (complete) {
    const chips = el('div', 'quickChips');
    for (const [label, prompt] of QUICK_CHIPS) {
      makeBtn(chips, label, 'quickChip m3-layer', () => { if (!busy && !pending) { inputEl.value = prompt; submit(); } });
    }
    threadEl.append(chips);
    lastChips = chips;
  }
}

function setGroqFeedback(text = '', kind = '') {
  const box = $('#groqFeedback');
  if (!box) return;
  box.textContent = text;
  box.hidden = !text;
  box.className = 'cardFeedback' + (kind ? ' ' + kind : '');
}

function safeCardUrl(url) {
  return typeof url === 'string' && /^https?:\/\/[^\s<>"]+$/i.test(url.trim()) ? url.trim() : '';
}

function safeDataThumb(uri) {
  return typeof uri === 'string' && /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/.test(uri) ? uri : '';
}

function renderProductCards(container, payload) {
  if (!container || !payload) return;
  container.replaceChildren();
  const thumbs = payload.thumbs && typeof payload.thumbs === 'object' ? payload.thumbs : {};
  const exact = Array.isArray(payload.exact) ? payload.exact : [];
  const alts = Array.isArray(payload.alternatives) ? payload.alternatives : [];
  const markets = Array.isArray(payload.marketplaces) ? payload.marketplaces : [];
  if (!exact.length && !alts.length && !markets.length) return;

  const wrap = el('div', 'vcWrap');

  const makeCard = item => {
    const href = safeCardUrl(item.url);
    const card = document.createElement(href ? 'a' : 'div');
    card.className = 'vcCard' + (item.is_current ? ' current' : '');
    if (href) {
      card.href = href;
      card.target = '_blank';
      card.rel = 'noopener noreferrer';
    }
    const thumbUri = item.thumb_key ? safeDataThumb(thumbs[item.thumb_key]) : '';
    const thumbWrap = el('div', 'vcThumb' + (thumbUri ? '' : ' vcThumbPlaceholder'));
    if (thumbUri) {
      const im = document.createElement('img');
      im.src = thumbUri;
      im.alt = item.title || 'Товар';
      thumbWrap.append(im);
    } else {
      thumbWrap.append(searchIcon('tag', 18));
    }

    const body = el('div', 'vcBody');
    const top = el('div', 'vcTop');
    top.append(el('span', 'vcName', item.title || item.store || 'Товар'));
    if (item.price_text) top.append(el('span', 'vcPrice', item.price_text));
    body.append(top);
    if (item.specs) body.append(el('div', 'vcSpecs', item.specs));

    const foot = el('div', 'vcFoot');
    if (item.store) foot.append(el('span', 'vcStore', item.store));
    if (item.is_current) foot.append(el('span', 'vcTagCur', 'Текущий'));
    if (item.savings_text) foot.append(el('span', 'vcSave', item.savings_text));
    body.append(foot);

    card.append(thumbWrap, body);
    if (href) card.append(el('span', 'vcArrow', '↗'));
    return card;
  };

  if (exact.length) {
    const sec = el('div', 'vcSection');
    const head = el('div', 'vcHead');
    const titleRow = el('div', 'vcTitleRow');
    titleRow.append(searchIcon('tag', 14), document.createTextNode('Этот же товар в магазинах'));
    head.append(titleRow);
    const headRight = el('div', 'vcHeadRight');
    const topUrls = exact.filter(o => !o.is_current).map(o => safeCardUrl(o.url)).filter(Boolean).slice(0, 3);
    if (topUrls.length) {
      const openBtn = el('button', 'vcOpenTopBtn m3-layer', `Открыть ${topUrls.length} ↗`);
      openBtn.type = 'button';
      openBtn.title = 'Открыть лучшие предложения в новых вкладках';
      openBtn.addEventListener('click', e => {
        e.stopPropagation();
        chrome.runtime.sendMessage({ type: 'glint-agent-exec', action: { action: 'open_tabs', urls: topUrls } });
      });
      headRight.append(openBtn);
    }
    const bestSave = exact.find(o => o.savings_text)?.savings_text;
    headRight.append(el('span', 'vcBadge' + (bestSave ? ' save' : ''), bestSave || `${exact.length} предл.`));
    head.append(headRight);
    const list = el('div', 'vcList');
    exact.forEach(item => list.append(makeCard(item)));
    sec.append(head, list);
    wrap.append(sec);
  }

  if (alts.length) {
    const sec = el('div', 'vcSection');
    const head = el('div', 'vcHead');
    const titleRow = el('div', 'vcTitleRow');
    titleRow.append(searchIcon('globe', 14), document.createTextNode('Альтернативы того же класса'));
    head.append(titleRow, el('span', 'vcBadge', `${alts.length} мод.`));
    const list = el('div', 'vcList');
    alts.forEach(item => list.append(makeCard(item)));
    sec.append(head, list);
    wrap.append(sec);
  }

  if (markets.length) {
    const mRow = el('div', 'vcMarkets');
    for (const m of markets) {
      const href = safeCardUrl(m.url);
      if (!href) continue;
      const chip = el('a', 'vcMarketChip m3-layer', `${m.label} ↗`);
      chip.href = href;
      chip.target = '_blank';
      chip.rel = 'noopener noreferrer';
      mRow.append(chip);
    }
    if (mRow.childElementCount) wrap.append(mRow);
  }

  container.append(wrap);
}

function ask() {
  const st = getCurrentProviderState();
  const { model, effort } = getModelAndEffortFor(activeProvider);
  if (!pending || !st.connected || !model || busy) return;
  homeHero.hidden = true;
  if (lastRetryBtn) { lastRetryBtn.remove(); lastRetryBtn = null; }
  lastChips?.remove(); lastChips = null;

  const meta = el('div', 'meta');
  meta.append(providerIcon(activeProvider, 13), el('span', 'modelName', model.label || model.id));
  if (effort) meta.append(el('span', '', '· ' + (EFFORT_LABELS[effort] || effort)));
  const teleEl = el('span', 'telemetry', '0.0s');
  meta.append(teleEl);

  const thinkingBox = el('details', 'thinking');
  const thinkingSummary = el('summary', '', 'Рассуждает…');
  const thinkingBody = el('div', 'thinkingBody');
  thinkingBox.append(thinkingSummary, thinkingBody);
  thinkingBox.hidden = true;

  const cardsHost = el('div', 'vcHost');
  const answer = el('div', 'answer');
  threadEl.append(meta, thinkingBox, cardsHost, answer);
  scrollBottom();
  requestAnimationFrame(() => scrollBottom());

  const startedAt = performance.now();
  draft = { meta, teleEl, thinkingBox, thinkingBody, thinkingText: '', cardsHost, cards: null, answer, text: '', startedAt };
  stopElapsedTick();
  tickTimer = setInterval(() => {
    if (!draft) return stopElapsedTick();
    draft.teleEl.textContent = ((performance.now() - draft.startedAt) / 1000).toFixed(1) + 's';
  }, 150);

  const packet = { provider: activeProvider, connection: st.connection, model: model.id, effort, input: [...history, { role: 'user', content: pending }] };
  const sys = buildSystemPrompt();
  if (sys) packet.system = sys;
  if (attached && panelMode === 'page' && pageContext?.url) lastAskedUrl = pageContext.url;
  const isShopping = nextAskShopping || (attached && panelMode === 'page' && /(?:найд[иё]|поищ|дешевл|выгодн|где купить|сравни цен|cheaper|best price)/i.test(pending));
  nextAskShopping = false;
  if (attached && pageContext?.url) {
    packet.page_url = pageContext.url;
  }
  if (attached && pageContext?.video) {
    packet.page_video = pageContext.video;
  }
  if (isShopping && pageContext) {
    packet.shopping = true;
    packet.page_product = {
      title: pageContext.title || '',
      url: pageContext.url || '',
      domain: pageContext.domain || '',
      excerpt: (pageContext.excerpt || '').slice(0, 2600),
      ...(pageContext.product || {}),
    };
  }
  if (attachedImages.length) {
    packet.images = attachedImages.map(({ mime, data }) => ({ mime, data }));
    attachedImages = [];
  }
  if (attachedFiles.length) {
    packet.files = attachedFiles.map(({ name, mime, data, text }) => ({ name, mime, data, text }));
    attachedFiles = [];
  }
  renderImageStrip();
  run('ask', packet);
}

function updateAgentUi() {
  agentToggleBtn.setAttribute('aria-pressed', String(agentMode));
  inputEl.placeholder = agentMode
    ? 'Что сделать на странице? (подсветить, открыть, заполнить…)'
    : 'Спросите о чём угодно';
}

function sendRuntimeAsync(payload) {
  return new Promise(resolve => {
    try {
      chrome.runtime.sendMessage(payload, res => {
        if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message || 'error' });
        resolve(res || { ok: false });
      });
    } catch (e) {
      resolve({ ok: false, error: e?.message || 'error' });
    }
  });
}

function callNativeOnce(op, data) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, val) => { if (!settled) { settled = true; fn(val); } };
    try {
      const packet = { op, ...data };
      if (new TextEncoder().encode(JSON.stringify(packet)).length > 1_900_000) return finish(reject, 'size');
      const port = chrome.runtime.connectNative(HOST);
      wire = port;
      port.onDisconnect.addListener(() => {
        const err = chrome.runtime.lastError?.message || '';
        if (wire === port) wire = null;
        if (!settled) finish(reject, agentAborted ? 'stopped' : (err ? 'bridge' : 'lost'));
      });
      port.onMessage.addListener(msg => {
        if (wire !== port) return;
        if (msg.type === 'stage') {
          setStatus(true, '');
          return;
        }
        if (msg.type === 'cards' && draft?.cardsHost) {
          draft.cards = msg;
          renderProductCards(draft.cardsHost, msg);
          scrollBottom();
          return;
        }
        disconnect();
        if (msg.type === 'error') return finish(reject, msg.code || 'internal');
        finish(resolve, msg);
      });
      port.postMessage(packet);
    } catch {
      disconnect();
      finish(reject, 'bridge');
    }
  });
}

function isRiskyAgentAction(plan, snapshot, allowedUrls) {
  if (!plan || !plan.action) return false;
  if (agentAuto) return false;
  if (plan.action === 'type') {
    const elMeta = (snapshot?.elements || []).find(x => x.id === plan.id);
    const searchMeta = `${elMeta?.placeholder || ''} ${elMeta?.text || ''} ${plan.label || ''}`;
    if (!plan.risky && (elMeta?.inputType === 'search' || /поиск|найти|search/i.test(searchMeta))) {
      return false;
    }
    return true;
  }
  if (plan.action === 'select' || plan.risky) return true;
  if (plan.action === 'click') {
    const elMeta = (snapshot?.elements || []).find(x => x.id === plan.id);
    const label = `${elMeta?.text || ''} ${plan.label || ''}`;
    if (/купить|оплат|оформ|заказ|удал|подтверд|отправ|войти|выйти|buy|checkout|pay|order|delete|remove|submit|confirm|sign out|log out/i.test(label)) {
      return true;
    }
  }
  if (plan.action === 'navigate' && plan.url) {
    try {
      const targetHost = new URL(plan.url).hostname.replace(/^www\./, '').toLowerCase();
      const curHost = String(snapshot?.domain || '').toLowerCase();
      if (targetHost && curHost && targetHost !== curHost && !allowedUrls.has(plan.url)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

function agentBulletShape(actionKind, state = 'active') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 14 14');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  const kind = state === 'warn' ? 'warn' : actionKind;
  if (kind === 'warn') {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M7 1.3c1.2 0 1.9 1.6 3 2.7s2.7 1.8 2.7 3-1.6 1.9-2.7 3-1.8 2.7-3 2.7-1.9-1.6-3-2.7S1.3 8.2 1.3 7 2.9 5.1 4 4 5.8 1.3 7 1.3Z');
    p.setAttribute('fill', 'currentColor');
    svg.append(p);
  } else if (kind === 'click' || kind === 'open_tabs') {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', '7');
    c.setAttribute('cy', '7');
    c.setAttribute('r', '5.1');
    c.setAttribute('fill', 'currentColor');
    svg.append(c);
  } else if (kind === 'type' || kind === 'select') {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M7 1.1 8.8 5.2 12.9 7 8.8 8.8 7 12.9 5.2 8.8 1.1 7 5.2 5.2Z');
    p.setAttribute('fill', 'currentColor');
    svg.append(p);
  } else if (kind === 'navigate' || kind === 'scroll' || kind === 'back') {
    const r = document.createElementNS(ns, 'rect');
    r.setAttribute('x', kind === 'scroll' ? '4.1' : '2');
    r.setAttribute('y', kind === 'scroll' ? '2' : '4.1');
    r.setAttribute('width', kind === 'scroll' ? '5.8' : '10');
    r.setAttribute('height', kind === 'scroll' ? '10' : '5.8');
    r.setAttribute('rx', '2.9');
    r.setAttribute('fill', 'currentColor');
    svg.append(r);
  } else {
    // highlight: painterly M3 Expressive 4-petal clover
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M4.5 1.8a2.7 2.7 0 0 1 2.5 1.7 2.7 2.7 0 0 1 5.2 1 2.7 2.7 0 0 1-1.7 2.5 2.7 2.7 0 0 1-1 5.2 2.7 2.7 0 0 1-2.5-1.7 2.7 2.7 0 0 1-5.2-1 2.7 2.7 0 0 1 1.7-2.5 2.7 2.7 0 0 1 1-5.2Z');
    p.setAttribute('fill', 'currentColor');
    svg.append(p);
  }
  return svg;
}

function askAgentConfirm(traceEl, verb, detail) {
  return new Promise(resolve => {
    const card = el('div', 'agentConfirm');
    const head = el('div', 'agentConfirmHead');
    const bullet = el('span', 'agentBullet warn');
    bullet.append(agentBulletShape('warn', 'warn'));
    head.append(bullet, el('span', 'agentConfirmTitle', 'Подтвердить действие'));
    card.append(head);
    const body = el('div', 'agentConfirmText');
    body.append(el('span', 'agentConfirmVerb', verb));
    if (detail) body.append(el('span', 'agentConfirmDetail', detail));
    card.append(body);
    const acts = el('div', 'agentConfirmActions');
    let answered = false;
    const done = val => {
      if (answered) return;
      answered = true;
      card.remove();
      resolve(val);
    };
    const okBtn = el('button', 'agentConfirmBtn primary m3-layer', 'Разрешить');
    okBtn.type = 'button';
    okBtn.addEventListener('click', () => done(true));
    const alwaysBtn = el('button', 'agentConfirmBtn tonal m3-layer', 'Всегда разрешать');
    alwaysBtn.type = 'button';
    alwaysBtn.addEventListener('click', () => {
      agentAuto = true;
      const pref = $('#pref-agent-auto');
      if (pref) pref.checked = true;
      chrome.storage.local.set({ agentAuto: true }).catch(() => {});
      done(true);
    });
    const noBtn = el('button', 'agentConfirmBtn ghost m3-layer', 'Отмена');
    noBtn.type = 'button';
    noBtn.addEventListener('click', () => done(false));
    acts.append(okBtn, alwaysBtn, noBtn);
    card.append(acts);
    traceEl.append(card);
    scrollBottom();
  });
}

function addAgentStepRow(traceEl, verb, detail, actionKind = 'highlight', state = 'active') {
  const row = el('div', 'agentStep' + (state ? ' ' + state : ''));
  row.dataset.action = actionKind;
  const bullet = el('span', 'agentBullet ' + (state === 'warn' ? 'warn' : actionKind));
  bullet.append(agentBulletShape(actionKind, state));
  row.append(bullet, el('span', 'agentStepVerb', verb));
  if (detail) row.append(el('span', 'agentStepDetail', detail));
  traceEl.append(row);
  scrollBottom();
  return row;
}

function markAgentStepRow(row, verb, detail, state = 'done') {
  if (!row) return;
  const actionKind = row.dataset.action || 'highlight';
  row.className = 'agentStep ' + state;
  const bullet = row.querySelector('.agentBullet');
  if (bullet) {
    bullet.className = 'agentBullet ' + (state === 'warn' ? 'warn' : actionKind);
    bullet.replaceChildren(agentBulletShape(actionKind, state));
  }
  const verbEl = row.querySelector('.agentStepVerb');
  if (verbEl && verb) verbEl.textContent = verb;
  let detailEl = row.querySelector('.agentStepDetail');
  if (detail) {
    if (!detailEl) {
      detailEl = el('span', 'agentStepDetail', detail);
      row.append(detailEl);
    } else {
      detailEl.textContent = detail;
    }
  } else if (detailEl) {
    detailEl.remove();
  }
}

async function runAgentLoop() {
  const st = getCurrentProviderState();
  const { model, effort } = getModelAndEffortFor(activeProvider);
  if (!pending || !st.connected || !model || busy) return;
  const goal = pending;
  agentAborted = false;
  busy = 'agent';
  lastOp = 'agent_step';
  homeHero.hidden = true;
  problemEl.hidden = true;
  if (lastRetryBtn) { lastRetryBtn.remove(); lastRetryBtn = null; }
  lastChips?.remove(); lastChips = null;

  const meta = el('div', 'meta');
  meta.append(providerIcon(activeProvider, 13), el('span', 'modelName', (model.label || model.id) + ' · Агент'));
  const teleEl = el('span', 'telemetry', '0.0s');
  meta.append(teleEl);
  const traceEl = el('div', 'agentTrace');
  const cardsHost = el('div', 'vcHost');
  const answer = el('div', 'answer');
  threadEl.append(meta, traceEl, cardsHost, answer);

  const startedAt = performance.now();
  draft = { meta, teleEl, thinkingBox: null, thinkingBody: null, thinkingText: '', cardsHost, cards: null, answer, text: '', startedAt };
  stopElapsedTick();
  tickTimer = setInterval(() => {
    if (!draft) return stopElapsedTick();
    draft.teleEl.textContent = ((performance.now() - draft.startedAt) / 1000).toFixed(1) + 's';
  }, 150);
  syncControls();
  setStatus(true, '');

  const stepsLog = [];
  const allowedUrls = new Set();
  const isShoppingGoal = /(?:дешевл|выгодн|сравни цен|cheaper|best price)/i.test(goal);
  let lastActionSig = '';
  let lastActionUrl = '';
  let dupCount = 0;
  let escalateNext = false;
  let activeAgentTabId = null;
  const openedTabIdsInRun = [];
  let finalAnswer = '';

  try {
    for (let step = 0; step < 12; step++) {
      if (agentAborted) break;
      setStatus(true, '');
      const snapReq = { type: 'glint-agent-snapshot', goal };
      if (Number.isInteger(activeAgentTabId)) snapReq.tabId = activeAgentTabId;
      const snap = await sendRuntimeAsync(snapReq);
      if (!snap.ok) {
        finalAnswer = snap.error || 'Не удалось прочитать страницу.';
        break;
      }
      if (snap.url) lastAskedUrl = snap.url;
      for (const e of snap.elements || []) {
        if (e.href) allowedUrls.add(e.href);
      }

      const packet = {
        provider: activeProvider,
        connection: st.connection,
        model: model.id,
        effort,
        fast_agent: agentFast,
        step_idx: step,
        escalate: escalateNext,
        goal,
        page: {
          url: snap.url,
          title: snap.title,
          domain: snap.domain,
          scrollY: snap.scrollY,
          scrollHeight: snap.scrollHeight,
          viewportHeight: snap.viewportHeight,
          hasModal: !!snap.hasModal,
          modalText: snap.modalText || '',
          excerpt: snap.excerpt,
          elements: snap.elements,
        },
        steps_log: stepsLog,
        chat_history: history.slice(-6).map(m => ({ role: m.role, content: String(m.content || '').slice(0, 260) })),
      };
      if (step === 0) {
        const videoMeta = snap.video || (attached ? pageContext?.video : null);
        if (videoMeta) packet.page_video = videoMeta;
      }
      if (step === 0 && isShoppingGoal && pageContext) {
        packet.shopping = true;
        packet.page_product = {
          title: pageContext.title || snap.title || '',
          url: pageContext.url || snap.url || '',
          domain: pageContext.domain || snap.domain || '',
          excerpt: (pageContext.excerpt || snap.excerpt || '').slice(0, 2600),
          ...(pageContext.product || {}),
        };
      }

      escalateNext = false;
      const resp = await callNativeOnce('agent_step', packet);
      const plan = resp?.plan || { action: 'done', done: true, answer: 'Готово.' };

      if (draft?.cards) {
        for (const o of [...(draft.cards.exact || []), ...(draft.cards.alternatives || [])]) {
          if (o.url) allowedUrls.add(o.url);
        }
      }

      if (plan.action === 'done') {
        finalAnswer = plan.answer || 'Готово.';
        break;
      }

      const actionSig = JSON.stringify([plan.action, plan.id || 0, String(plan.text || '').trim().toLowerCase(), plan.url || '']);
      if (actionSig === lastActionSig && snap.url === lastActionUrl && ['type', 'click', 'select', 'scroll'].includes(plan.action)) {
        dupCount++;
        if (dupCount >= 2) {
          finalAnswer = plan.answer || 'Действие уже выполнено на этой странице — посмотри результаты выше.';
          break;
        }
        escalateNext = true;
        stepsLog.push('ПОВТОР ЗАБЛОКИРОВАН: это действие уже выполнено на текущей странице. Не повторяй ввод — выбери и открой нужный результат из списка элементов или заверши ответ.');
        continue;
      }
      lastActionSig = actionSig;
      lastActionUrl = snap.url || '';
      dupCount = 0;

      const [actionVerb, actionDetail] = (() => {
        if (plan.action === 'highlight') return ['Подсветка', plan.label || 'Элемент'];
        if (plan.action === 'click') return ['Клик', plan.label || '#' + plan.id];
        if (plan.action === 'type') return ['Ввод', `«${(plan.text || '').slice(0, 42)}»${plan.submit ? ' ↵' : ''}`];
        if (plan.action === 'select') return ['Выбор', plan.value || ''];
        if (plan.action === 'scroll') return ['Прокрутка', plan.direction === 'up' ? 'вверх' : (plan.direction === 'top' ? 'в начало' : (plan.direction === 'bottom' ? 'в конец' : 'вниз'))];
        if (plan.action === 'open_tabs') return ['Вкладки', `${plan.urls?.length || 0} шт.`];
        if (plan.action === 'navigate') return ['Переход', (() => { try { return new URL(plan.url).hostname.replace(/^www\./, ''); } catch { return plan.url || ''; } })()];
        if (plan.action === 'back') return ['Назад', ''];
        return [plan.label || plan.action, ''];
      })();
      const actionDesc = actionDetail ? `${actionVerb}: ${actionDetail}` : actionVerb;

      let stepRow = null;
      if (isRiskyAgentAction(plan, snap, allowedUrls)) {
        stepRow = addAgentStepRow(traceEl, 'Ожидает', actionDetail || actionVerb, plan.action, 'warn');
        setStatus(false);
        const approved = await askAgentConfirm(traceEl, actionVerb, actionDetail);
        if (agentAborted) break;
        if (!approved) {
          markAgentStepRow(stepRow, 'Отменено', actionDetail || actionVerb, 'warn');
          stepsLog.push(`Отклонено пользователем: ${actionDesc}`);
          finalAnswer = plan.answer || 'Действие отменено. Подскажи, как сделать иначе.';
          break;
        }
        markAgentStepRow(stepRow, actionVerb, actionDetail, 'active');
        setStatus(true, '');
      } else {
        stepRow = addAgentStepRow(traceEl, actionVerb, actionDetail, plan.action, 'active');
      }

      const execRes = await sendRuntimeAsync({
        type: 'glint-agent-exec',
        tabId: snap.tabId,
        action: { ...plan, showHighlight: agentHighlight },
      });
      if (execRes?.ok) {
        if (plan.action === 'open_tabs' && Array.isArray(execRes.tabIds) && execRes.tabIds.length) {
          openedTabIdsInRun.push(...execRes.tabIds);
          if (!plan.background) activeAgentTabId = execRes.tabIds[0];
          adoptTabsForCurrentChat(execRes.tabIds);
        }
        markAgentStepRow(stepRow, actionVerb, actionDetail, 'done');
        stepsLog.push(`Выполнено: ${actionDesc}` + (execRes.text ? ` («${execRes.text}»)` : ''));
      } else {
        escalateNext = true;
        markAgentStepRow(stepRow, 'Ошибка', execRes?.error || actionDetail || actionVerb, 'warn');
        stepsLog.push(`Ошибка при «${actionDesc}»: ${execRes?.error || 'unknown'}`);
      }

      if (plan.done && plan.answer) {
        finalAnswer = plan.answer;
        break;
      }

      await new Promise(r => setTimeout(r, 180));
    }

    if (!agentAborted) {
      draft.text = finalAnswer || 'Выполнено. Посмотри на страницу или уточни следующий шаг.';
      busy = '';
      setStatus();
      finishDraft(true, null, Math.round(performance.now() - startedAt));
      if (perTabChat && openedTabIdsInRun.length && history.length) {
        for (const tid of openedTabIdsInRun) {
          tabSessions[String(tid)] = { chatId: currentChatId, history: history.slice(-20), updatedAt: Date.now() };
        }
        persistTabSessions();
      }
      syncControls();
      scrollBottom();
    } else {
      busy = '';
      setStatus();
      finishDraft(false);
      syncControls();
    }
  } catch (errCode) {
    busy = '';
    setStatus();
    if (errCode === 'stopped' || agentAborted) {
      finishDraft(false);
      syncControls();
    } else {
      fail(typeof errCode === 'string' ? errCode : 'internal');
    }
  }
}

function submit() {
  if (busy === 'ask' || busy === 'agent') return stop();
  if (recording) {
    voiceAutoSubmit = true;
    stopVoice();
    return;
  }
  if (!anyConnected()) { openModelPopover('providers'); return; }
  const st = getCurrentProviderState();
  const hasContent = !!inputEl.value.trim() || attachedImages.length > 0 || attachedFiles.length > 0;
  if (!st.connected || busy || pending || !hasContent) return;
  stopWinDictateVisual();
  closePopovers();
  if (currentView !== 'chat') setView('chat');
  const noteParts = [];
  if (attachedImages.length) noteParts.push(`${attachedImages.length} фото`);
  if (attachedFiles.length) noteParts.push(attachedFiles.map(f => f.name).join(', '));
  const fallbackPrompt = attachedFiles.length ? 'Изучи прикреплённый файл и выдели главное.' : 'Посмотри на прикреплённое изображение и объясни главное.';
  pending = inputEl.value.trim() || fallbackPrompt;
  inputEl.value = '';
  resizeInput();
  addUserBubble(pending + (noteParts.length ? ` [${noteParts.join(' · ')}]` : ''), history.length);
  scrollBottom();
  requestAnimationFrame(() => scrollBottom());
  if (agentMode && !attachedImages.length && !attachedFiles.length) runAgentLoop();
  else ask();
}

function newChat() {
  if (busy === 'ask' || busy === 'agent') stop();
  closePopovers();
  if (perTabChat && activeTabId !== null) {
    if (history.length) {
      prevTabChat = { tabId: activeTabId, chatId: currentChatId, history: [...history] };
    }
    delete tabSessions[String(activeTabId)];
    persistTabSessions();
  } else {
    chrome.storage.local.set({ activeSession: { chatId: '', history: [], updatedAt: Date.now() } }).catch(() => {});
  }
  history = []; currentChatId = ''; pending = ''; lastAskedUrl = '';
  lastChips = lastRetryBtn = null;
  threadEl.replaceChildren();
  problemEl.hidden = true;
  setView('chat');
  renderGreetingAndSuggestions();
  updateRestorePrevBtn();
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
  tls: 'Ошибка TLS-сертификата GigaChat. Включи обход проверки НУЦ в настройках GigaChat.',
  voice_unavailable: 'Не удалось запустить голосовой ввод. Проверь микрофон или выбери другой источник в настройках голоса.',
  voice_install: 'Не удалось скачать или установить GigaAM-v4. Проверь интернет и попробуй снова.',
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
  size: 'Запрос слишком большой.',
  request: 'Провайдер отклонил запрос.',
  stopped: 'Остановлено.',
  internal: 'Ошибка локального модуля.',
};

function fail(code) {
  const isVoiceAuth = code === 'auth_key' && (lastOp === 'transcribe' || lastOp === 'voice_config');
  const text = isVoiceAuth
    ? 'Ключ Groq Whisper недействителен или не сохранён. Введи ключ gsk_… в Настройках → Голос.'
    : (REASONS[code] || REASONS.internal);
  if (lastOp === 'voice_config') {
    const gb = $('#btn-groq-connect');
    if (gb) { gb.disabled = false; gb.textContent = 'Подключить'; }
    const gigaBtn = $('#btn-gigaam-install');
    if (gigaBtn) { gigaBtn.disabled = false; gigaBtn.textContent = 'Скачать модель (~200 МБ)'; }
    if (code === 'voice_install') setGigaamFeedback(text, 'error');
    else setGroqFeedback(text, 'error');
  }
  busy = '';
  voiceAutoSubmit = false;
  inputEl.hidden = false;
  composerWave.hidden = true;
  stopWinDictateVisual();
  finishDraft(false);
  const actions = [];
  const st = getCurrentProviderState();
  if (isVoiceAuth) actions.push(['Голос', () => setView('settings', 'voice'), 'mic', true]);
  else if (code === 'auth_key' || code === 'tls') actions.push(['Настройки', () => setView('settings', 'providers'), 'sliders', true]);
  if (code === 'voice_unavailable') {
    actions.push(['Голос', () => setView('settings', 'voice'), 'mic', true]);
  } else if (!isVoiceAuth && st.connected && pending) {
    actions.push(['Повторить', lastOp === 'agent_step' ? runAgentLoop : ask, 'retry', !actions.length]);
    actions.push(['Изменить', () => { inputEl.value = pending; pending = ''; problemEl.hidden = true; resizeInput(); syncControls(); inputEl.focus(); }, 'edit', false]);
  } else if (!isVoiceAuth && code === 'login') {
    actions.push(['Войти в ChatGPT', () => run('login', { provider: 'openai' }), 'openai', true]);
  } else if (!isVoiceAuth) {
    actions.push(['Обновить', () => run('status', { provider: activeProvider }), 'refresh', !actions.length]);
  }
  notice(code === 'stopped' ? 'Остановлено' : 'Не удалось продолжить', text, actions);
}

function disconnect() { const old = wire; wire = null; old?.disconnect(); }
function stop() { agentAborted = true; disconnect(); fail('stopped'); }

function applyProvidersPayload(payload) {
  if (payload?.voice && typeof payload.voice === 'object') {
    voiceState = {
      groq_connected: !!payload.voice.groq_connected,
      groq_hint: payload.voice.groq_hint || '',
      gigaam_installed: !!payload.voice.gigaam_installed,
      gigaam_model: payload.voice.gigaam_model || '',
    };
  }
  if (!payload?.providers) return;
  providersState = { ...providersState, ...payload.providers };
  // Cache ONLY non-secret UI snapshot for instant zero-flicker first paint (never tokens/keys/connection nonces).
  const snapshot = {};
  for (const p of PROVIDERS) {
    const st = providersState[p] || {};
    snapshot[p] = {
      connected: !!st.connected,
      hint: st.hint || '',
      models: Array.isArray(st.models) ? st.models : [],
      scope: st.scope || '',
      insecure_tls: !!st.insecure_tls,
    };
  }
  chrome.storage.local.set({ providersCache: snapshot, voiceCache: voiceState }).catch(() => {});
}

async function onProvidersReady(msg, op) {
  busy = '';
  statusSynced = true;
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
  if (op === 'connect') {
    if (msg.provider === 'anthropic') $('#input-anthropic-key').value = '';
    if (msg.provider === 'gemini') $('#input-gemini-key').value = '';
    if (msg.provider === 'gigachat') $('#input-gigachat-key').value = '';
    $('#mpKeyInput').value = '';
    closePopovers(); setView('chat');
  }
  if (op === 'login') { closePopovers(); setView('chat'); }
  if (op === 'models' && !modelPopover.hidden && !mpModelsPage.hidden) renderModelsList();
  if (!anyConnected()) { renderGreetingAndSuggestions(); syncControls(); return; }
  problemEl.hidden = true;
  const st = getCurrentProviderState();
  if (st.error) { fail(st.error); return; }
  if (op === 'status' && panelMode === 'search' && pending && !history.length && autoSend) ask();
  renderGreetingAndSuggestions();
  syncControls();
  if (currentView === 'chat') inputEl.focus({ preventScroll: true });
}

function run(op, data = {}) {
  if (busy || !initialized) return;
  busy = op;
  lastOp = op;
  problemEl.hidden = true;
  syncControls();
  if (op !== 'status') {
    if (op === 'transcribe') {
      inputEl.hidden = true;
      composerWave.hidden = false;
      setStatus(false);
    } else if (op === 'win_dictate') {
      setStatus(false);
    } else {
      inputEl.hidden = false;
      composerWave.hidden = true;
      setStatus(true, '');
      if (op === 'ask') scrollBottom();
    }
  }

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
      if (msg.type === 'stage') {
        if (op === 'voice_config' && msg.text) setGigaamFeedback(msg.text);
        else setStatus(true, '');
        return;
      }
      if (msg.type === 'cards' && draft?.cardsHost) {
        draft.cards = msg;
        renderProductCards(draft.cardsHost, msg);
        scrollBottom();
        return;
      }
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
      inputEl.hidden = false;
      composerWave.hidden = true;
      if (msg.type === 'dictate_triggered') {
        syncControls();
        return;
      }
      if (msg.type === 'voice_ready') {
        const gb = $('#btn-groq-connect');
        if (gb) { gb.disabled = false; gb.textContent = 'Подключить'; }
        const gigaBtn = $('#btn-gigaam-install');
        if (gigaBtn) { gigaBtn.disabled = false; gigaBtn.textContent = 'Скачать модель (~200 МБ)'; }
        applyProvidersPayload({ voice: msg.voice });
        if (msg.action === 'install_gigaam' && msg.voice?.gigaam_installed) {
          voiceProvider = 'gigaam';
          chrome.storage.local.set({ voiceProvider }).catch(() => {});
          setGigaamFeedback('GigaAM-v4 RNN-T готова и выбрана по умолчанию.', 'ok');
        } else if (msg.action === 'remove_gigaam') {
          if (voiceProvider === 'gigaam') {
            voiceProvider = 'auto';
            chrome.storage.local.set({ voiceProvider }).catch(() => {});
          }
          setGigaamFeedback('Модель удалена с диска.', '');
        } else {
          if (msg.voice?.groq_connected && voiceProvider !== 'groq') {
            voiceProvider = 'groq';
            chrome.storage.local.set({ voiceProvider }).catch(() => {});
          } else if (!msg.voice?.groq_connected && voiceProvider === 'groq') {
            voiceProvider = 'auto';
            chrome.storage.local.set({ voiceProvider }).catch(() => {});
          }
          $('#input-groq-key').value = '';
          setGroqFeedback(msg.voice?.groq_connected ? 'Подключён и выбран для голосового ввода (RU/EN).' : '', msg.voice?.groq_connected ? 'ok' : '');
        }
        updateGigaamUi();
        updateGroqUi();
        if (currentView === 'settings' && settingsTab === 'voice') renderVoiceOptions();
        syncControls();
        return;
      }
      if (msg.type === 'transcript') {
        const autoSendAfterVoice = voiceAutoSubmit;
        voiceAutoSubmit = false;
        if (msg.text) {
          const prefix = inputEl.value ? inputEl.value.trimEnd() + ' ' : '';
          inputEl.value = prefix + msg.text;
          resizeInput();
        }
        syncControls();
        if (autoSendAfterVoice && inputEl.value.trim()) {
          submit();
        } else if (msg.text) {
          inputEl.focus();
        }
        return;
      }
      if (msg.type === 'signedOut') {
        applyProvidersPayload(msg);
        if (!providersState[activeProvider]?.connected) {
          const next = PROVIDERS.find(p => providersState[p]?.connected);
          if (next) activeProvider = next;
        }
        updateProviderUi();
        closePopovers();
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

function resizeInput() { inputEl.style.height = 'auto'; inputEl.style.height = inputEl.scrollHeight + 'px'; }
function hidePanel() {
  if (recording) stopVoice();
  closePopovers();
  if (hostKind !== 'overlay') {
    window.close();
    return;
  }
  try { source?.postMessage({ type: 'hide' }); } catch {}
}

// Voice Input: auto (GigaAM-v4 -> Groq -> Gemini -> Windows Win+H)
function resolveVoiceProvider() {
  if (voiceProvider === 'windows') return 'windows';
  if (voiceProvider === 'gigaam' && voiceState.gigaam_installed) return 'gigaam';
  if (voiceProvider === 'groq' && voiceState.groq_connected) return 'groq';
  if (voiceProvider === 'gemini' && providersState.gemini?.connected) return 'gemini';
  if (voiceState.gigaam_installed) return 'gigaam';
  if (voiceState.groq_connected) return 'groq';
  if (providersState.gemini?.connected) return 'gemini';
  return 'windows';
}

function encodeWav16k(float32Samples) {
  const sampleRate = 16000;
  const numSamples = float32Samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);
  let offset = 44;
  for (let i = 0; i < numSamples; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, float32Samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

async function blobToWav16kBase64(blob) {
  const arrayBuf = await blob.arrayBuffer();
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    const targetLen = Math.max(1, Math.ceil(decoded.duration * 16000));
    const offCtx = new OfflineAudioContext(1, targetLen, 16000);
    const src = offCtx.createBufferSource();
    src.buffer = decoded;
    src.connect(offCtx.destination);
    src.start(0);
    const rendered = await offCtx.startRendering();
    const wavBlob = encodeWav16k(rendered.getChannelData(0));
    return await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onloadend = () => {
        const dataUrl = String(r.result || '');
        resolve(dataUrl.includes(',') ? dataUrl.split(',')[1] : '');
      };
      r.onerror = () => reject(new Error('wav'));
      r.readAsDataURL(wavBlob);
    });
  } finally {
    ctx.close().catch(() => {});
  }
}

function stopWinDictateVisual() {
  if (winDictateTimer) { clearTimeout(winDictateTimer); winDictateTimer = 0; }
  voiceBtn.classList.remove('recording', 'preparing');
  voiceBtn.setAttribute('aria-pressed', 'false');
  voiceBtn.replaceChildren(searchIcon('mic', 17));
}

function teardownPcmCapture() {
  try { pcmSource?.disconnect(); } catch {}
  try { pcmNode?.disconnect(); } catch {}
  try { pcmGain?.disconnect(); } catch {}
  const ctx = pcmCtx;
  pcmSource = null;
  pcmNode = null;
  pcmGain = null;
  pcmCtx = null;
  if (ctx) ctx.close().catch(() => {});
}

async function resampleAndPadWav16k(chunks, srcSampleRate) {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  if (!totalLen) return '';
  const merged = new Float32Array(totalLen);
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.length; }
  const sr = Number(srcSampleRate) > 0 ? Number(srcSampleRate) : 16000;
  const targetLen = Math.max(1, Math.round((merged.length / sr) * 16000));
  const resampled = new Float32Array(targetLen);
  if (sr === 16000 || targetLen === merged.length) {
    resampled.set(merged.subarray(0, targetLen));
  } else {
    const ratio = (merged.length - 1) / Math.max(1, targetLen - 1);
    for (let i = 0; i < targetLen; i++) {
      const idx = i * ratio;
      const lo = Math.floor(idx);
      const hi = Math.min(merged.length - 1, lo + 1);
      const frac = idx - lo;
      resampled[i] = merged[lo] + (merged[hi] - merged[lo]) * frac;
    }
  }
  const pad = 2560; // 160 ms silence padding at 16 kHz so RNN-T keeps first/last words
  const padded = new Float32Array(pad + resampled.length + pad);
  padded.set(resampled, pad);
  const wavBlob = encodeWav16k(padded);
  return await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => {
      const dataUrl = String(r.result || '');
      resolve(dataUrl.includes(',') ? dataUrl.split(',')[1] : '');
    };
    r.onerror = () => reject(new Error('wav'));
    r.readAsDataURL(wavBlob);
  });
}

function finalizeVoiceStop() {
  if (stopTailTimer) { clearTimeout(stopTailTimer); stopTailTimer = 0; }
  recording = false;
  voicePreparing = false;
  stopWinDictateVisual();
  inputEl.hidden = false;
  composerWave.hidden = true;
  if (pcmNode) {
    const chunks = pcmChunks;
    const sr = pcmSampleRate;
    pcmChunks = [];
    teardownPcmCapture();
    if (mediaStream) { mediaStream.getTracks().forEach(t => t.stop()); mediaStream = null; }
    if (chunks.length) {
      resampleAndPadWav16k(chunks, sr)
        .then(b64 => {
          if (b64) run('transcribe', { provider: 'gigaam', audio_b64: b64, mime: 'audio/wav' });
          else { voiceAutoSubmit = false; syncControls(); }
        })
        .catch(() => fail('voice_unavailable'));
    } else {
      voiceAutoSubmit = false;
      syncControls();
    }
    return;
  }
  try { recognition?.stop(); } catch {}
  const recorderActive = !!(mediaRecorder && mediaRecorder.state !== 'inactive');
  try { if (recorderActive) mediaRecorder.stop(); } catch {}
  if (mediaStream && !recorderActive) {
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
    voiceAutoSubmit = false;
  }
  syncControls();
}

function stopVoice(forceStopTracks = false) {
  if (stopTailTimer) { clearTimeout(stopTailTimer); stopTailTimer = 0; }
  voicePreparing = false;
  if (forceStopTracks) {
    recording = false;
    voiceAutoSubmit = false;
    stopWinDictateVisual();
    inputEl.hidden = false;
    composerWave.hidden = true;
    pcmChunks = [];
    teardownPcmCapture();
    try { recognition?.stop(); } catch {}
    if (mediaRecorder) {
      mediaRecorder.onstop = null;
      try { if (mediaRecorder.state !== 'inactive') mediaRecorder.stop(); } catch {}
      mediaRecorder = null;
    }
    audioChunks = [];
    if (mediaStream) {
      mediaStream.getTracks().forEach(t => t.stop());
      mediaStream = null;
    }
    syncControls();
    return;
  }
  if (!recording && !pcmNode && !(mediaRecorder && mediaRecorder.state !== 'inactive')) {
    voiceAutoSubmit = false;
    stopWinDictateVisual();
    syncControls();
    return;
  }
  voiceBtn.classList.remove('recording');
  voiceBtn.classList.add('preparing');
  stopTailTimer = setTimeout(finalizeVoiceStop, 180);
}

function startWindowsDictation() {
  if (busy) return;
  if (currentView !== 'chat') setView('chat');
  inputEl.focus({ preventScroll: true });
  try {
    const end = inputEl.value.length;
    inputEl.setSelectionRange(end, end);
  } catch {}
  if (winDictateTimer) clearTimeout(winDictateTimer);
  voiceBtn.classList.add('recording');
  voiceBtn.setAttribute('aria-pressed', 'true');
  voiceBtn.replaceChildren(searchIcon('waveform', 17));
  winDictateTimer = setTimeout(stopWinDictateVisual, 900);
  setTimeout(() => run('win_dictate'), 30);
}

async function startVoiceViaProvider(provider) {
  if (voicePreparing || recording || busy) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    return startWindowsDictation();
  }
  voicePreparing = true;
  voiceAutoSubmit = false;
  voiceBtn.classList.add('preparing');
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
  } catch {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      voicePreparing = false;
      voiceBtn.classList.remove('preparing');
      notice('Нет доступа к микрофону', 'Разреши микрофон в браузере или используй диктовку Windows (Win+H).', [
        ['Win+H', startWindowsDictation, 'mic', true],
      ]);
      return;
    }
  }
  if (!voicePreparing) {
    stream.getTracks().forEach(t => t.stop());
    voiceBtn.classList.remove('preparing');
    return;
  }
  mediaStream = stream;
  voicePreparing = false;
  voiceBtn.classList.remove('preparing');

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (provider === 'gigaam' && AudioCtx) {
    try {
      pcmChunks = [];
      pcmCtx = new AudioCtx();
      pcmSampleRate = pcmCtx.sampleRate || 48000;
      pcmSource = pcmCtx.createMediaStreamSource(mediaStream);
      pcmNode = pcmCtx.createScriptProcessor(4096, 1, 1);
      pcmGain = pcmCtx.createGain();
      pcmGain.gain.value = 0;
      pcmNode.onaudioprocess = e => {
        if (!recording) return;
        const ch = e.inputBuffer.getChannelData(0);
        if (ch && ch.length) pcmChunks.push(new Float32Array(ch));
      };
      pcmSource.connect(pcmNode);
      pcmNode.connect(pcmGain);
      pcmGain.connect(pcmCtx.destination);
      if (pcmCtx.state === 'suspended') pcmCtx.resume().catch(() => {});
      recording = true;
      voiceBtn.classList.add('recording');
      voiceBtn.setAttribute('aria-pressed', 'true');
      voiceBtn.replaceChildren(searchIcon('waveform', 17));
      syncControls();
      return;
    } catch {
      teardownPcmCapture();
    }
  }

  audioChunks = [];
  const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
  mediaRecorder = new MediaRecorder(mediaStream, { mimeType: mime });
  mediaRecorder.ondataavailable = e => { if (e.data && e.data.size > 0) audioChunks.push(e.data); };
  mediaRecorder.onstop = async () => {
    const blob = new Blob(audioChunks, { type: mime });
    audioChunks = [];
    if (mediaStream) { mediaStream.getTracks().forEach(t => t.stop()); mediaStream = null; }
    if (!blob.size) return;
    if (provider === 'gigaam') {
      try {
        const b64 = await blobToWav16kBase64(blob);
        if (b64) run('transcribe', { provider: 'gigaam', audio_b64: b64, mime: 'audio/wav' });
      } catch {
        fail('voice_unavailable');
      }
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '');
      const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (!b64) return;
      run('transcribe', { provider, audio_b64: b64, mime: mime.split(';')[0] });
    };
    reader.readAsDataURL(blob);
  };
  recording = true;
  voiceBtn.classList.add('recording');
  voiceBtn.setAttribute('aria-pressed', 'true');
  voiceBtn.replaceChildren(searchIcon('waveform', 17));
  syncControls();
  mediaRecorder.start();
}

function toggleVoice() {
  if (stopTailTimer) return;
  if (voicePreparing) return stopVoice(true);
  if (recording) {
    voiceAutoSubmit = false;
    return stopVoice();
  }
  if (busy) return;
  const vp = resolveVoiceProvider();
  if (vp === 'windows') startWindowsDictation();
  else startVoiceViaProvider(vp);
}

async function loadPrefs() {
  try {
    const p = await chrome.storage.local.get([
      'activeProvider', 'modelsByProvider', 'effortByModel', 'themeMode', 'displayMode',
      'autoSend', 'attachByDefault', 'voiceProvider', 'recentChats', 'model',
      'hiddenModels', 'providersCache', 'voiceCache', 'activeSession', 'agentMode', 'agentHighlight', 'agentFast', 'agentAuto', 'perTabChat', 'tabSessions',
    ]);
    if (typeof p.agentMode === 'boolean') agentMode = p.agentMode;
    if (typeof p.agentHighlight === 'boolean') agentHighlight = p.agentHighlight;
    if (typeof p.agentFast === 'boolean') agentFast = p.agentFast;
    if (typeof p.agentAuto === 'boolean') agentAuto = p.agentAuto;
    if (typeof p.perTabChat === 'boolean') perTabChat = p.perTabChat;
    if (p.tabSessions && typeof p.tabSessions === 'object') tabSessions = { ...p.tabSessions };
    if (p.displayMode && ['sidepanel', 'overlay', 'window'].includes(p.displayMode)) displayMode = p.displayMode;
    if (p.voiceCache && typeof p.voiceCache === 'object') {
      voiceState = {
        groq_connected: !!p.voiceCache.groq_connected,
        groq_hint: p.voiceCache.groq_hint || '',
        gigaam_installed: !!p.voiceCache.gigaam_installed,
        gigaam_model: p.voiceCache.gigaam_model || '',
      };
    }
    if (p.providersCache && typeof p.providersCache === 'object') {
      for (const id of PROVIDERS) {
        if (p.providersCache[id] && typeof p.providersCache[id] === 'object') {
          providersState[id] = {
            ...providersState[id],
            connected: !!p.providersCache[id].connected,
            hint: p.providersCache[id].hint || '',
            models: Array.isArray(p.providersCache[id].models) ? p.providersCache[id].models : [],
            scope: p.providersCache[id].scope || providersState[id].scope,
            insecure_tls: !!p.providersCache[id].insecure_tls,
            connection: '', // Always hydrated live from bridge
          };
        }
      }
    }
    if (p.activeProvider && PROVIDERS.includes(p.activeProvider)) activeProvider = p.activeProvider;
    if (p.modelsByProvider && typeof p.modelsByProvider === 'object') modelsByProvider = p.modelsByProvider;
    if (!modelsByProvider.openai && p.model) modelsByProvider.openai = p.model;
    if (p.effortByModel && typeof p.effortByModel === 'object') effortByModel = p.effortByModel;
    if (p.themeMode && ['auto', 'dark', 'light'].includes(p.themeMode)) themeMode = p.themeMode;
    if (typeof p.autoSend === 'boolean') autoSend = p.autoSend;
    if (typeof p.attachByDefault === 'boolean') attachByDefault = p.attachByDefault;
    if (['auto', 'gigaam', 'windows', 'gemini', 'groq'].includes(p.voiceProvider)) voiceProvider = p.voiceProvider;
    else voiceProvider = 'auto';
    if (Array.isArray(p.recentChats)) recentChats = p.recentChats;
    if (Array.isArray(p.hiddenModels)) hiddenModels = new Set(p.hiddenModels.filter(x => typeof x === 'string'));
    if (panelMode !== 'search') {
      if (perTabChat) {
        const ts = activeTabId !== null ? tabSessions[String(activeTabId)] : null;
        if (ts && Array.isArray(ts.history) && ts.history.length) {
          currentChatId = ts.chatId || '';
          history = [...ts.history];
          renderSavedHistory(history);
        }
      } else if (p.activeSession && Array.isArray(p.activeSession.history) && p.activeSession.history.length) {
        currentChatId = p.activeSession.chatId || '';
        history = [...p.activeSession.history];
        renderSavedHistory(history);
      }
    }
  } catch {}
  attached = attachByDefault;
  $('#pref-autosend').checked = autoSend;
  $('#pref-context').checked = attachByDefault;
  $('#pref-agent-highlight').checked = agentHighlight;
  $('#pref-agent-fast').checked = agentFast;
  $('#pref-agent-auto').checked = agentAuto;
  $('#pref-per-tab-chat').checked = perTabChat;
  applyTheme();
  applyWidthMenu();
  updateProviderUi();
  updateGigaamUi();
  updateGroqUi();
  updateAgentUi();
  updateRestorePrevBtn();
}

async function init(msg) {
  if (initialized || msg.type !== 'init') return;
  initialized = true;
  if (msg.hostKind) hostKind = msg.hostKind;
  document.documentElement.dataset.host = hostKind;
  $('#closeBtn').hidden = hostKind !== 'overlay';
  panelMode = msg.mode || (msg.term ? 'search' : 'page');
  searchTerm = msg.term || '';
  searchEngine = msg.engine || 'yandex';
  systemDark = !!msg.dark;
  isWide = !!msg.wide;
  if (Number.isInteger(msg.tabId)) activeTabId = msg.tabId;
  pageResults = Array.isArray(msg.results) ? msg.results : [];
  pageContext = msg.pageContext || null;
  await loadPrefs();
  if (panelMode === 'search' && searchTerm) { pending = searchTerm; addUserBubble(searchTerm, 0); }
  updateAttachUi();
  renderGreetingAndSuggestions();
  updateModelPill();
  run('status', { provider: activeProvider });
}

function applyContextMsg(msg) {
  if (!msg) return;
  if (Number.isInteger(msg.tabId)) {
    if (perTabChat && activeTabId !== null && msg.tabId !== activeTabId) {
      switchTabChat(msg.tabId);
    } else {
      activeTabId = msg.tabId;
    }
  }
  if (typeof msg.dark === 'boolean') systemDark = msg.dark;
  if (msg.mode) panelMode = msg.mode;
  if (typeof msg.term === 'string') searchTerm = msg.term;
  if (msg.engine) searchEngine = msg.engine;
  if (Array.isArray(msg.results)) pageResults = msg.results;
  if ('pageContext' in msg) pageContext = msg.pageContext || null;
  applyTheme();
  updateAttachUi();
  renderGreetingAndSuggestions();
}

function fetchContextViaWorker(tabId = null) {
  try {
    const payload = { type: 'glint-get-context' };
    if (Number.isInteger(tabId)) payload.tabId = tabId;
    chrome.runtime.sendMessage(payload, res => {
      if (chrome.runtime.lastError || !res) return;
      applyContextMsg(res);
    });
  } catch {}
}

async function connectToHost() {
  const handleHostMsg = msg => {
    if (!msg) return;
    if (msg.type === 'init') {
      if (msg.hostKind) hostKind = msg.hostKind;
      init(msg);
      syncGeneralTab();
    } else if (msg.type === 'shown') {
      systemDark = !!msg.dark;
      if (Array.isArray(msg.results)) pageResults = msg.results;
      if (msg.pageContext) pageContext = msg.pageContext;
      applyTheme(); updateAttachUi(); renderGreetingAndSuggestions();
      try { source?.postMessage({ type: 'getContext' }); } catch {}
    } else if (msg.type === 'context') {
      applyContextMsg(msg);
    } else if (msg.type === 'agentOpenedTabs' && Array.isArray(msg.tabIds)) {
      adoptTabsForCurrentChat(msg.tabIds);
      const firstTid = msg.tabIds.find(x => Number.isInteger(x));
      if (Number.isInteger(firstTid)) activeTabId = firstTid;
      updateRestorePrevBtn();
    } else if (msg.type === 'runSearch' && msg.term) {
      setView('chat');
      attached = true;
      panelMode = 'search';
      searchTerm = msg.term;
      searchEngine = msg.engine || 'google';
      pageResults = Array.isArray(msg.results) ? msg.results : [];
      if (typeof msg.dark === 'boolean') systemDark = msg.dark;
      applyTheme();
      updateAttachUi();
      renderGreetingAndSuggestions();
      if (autoSend && anyConnected() && !busy && !pending) {
        pending = msg.term;
        addUserBubble(msg.term, history.length);
        ask();
      } else {
        inputEl.value = msg.term;
        resizeInput();
        syncControls();
        inputEl.focus({ preventScroll: true });
      }
    } else if (msg.type === 'closeSelf') {
      window.close();
    } else if (msg.type === 'tabsList') {
      renderTabsPicker(msg.tabs);
    } else if (msg.type === 'screenshotCaptured' && msg.dataUrl) {
      addImages([msg.dataUrl]);
    } else if (msg.type === 'screenshotError' && msg.reason) {
      notice('Скриншот недоступен', msg.reason);
    } else if (msg.type === 'widthChanged') { isWide = !!msg.wide; applyWidthMenu(); }
  };

  if (window.top !== window && /^#[a-f0-9-]{36}$/.test(location.hash)) {
    hostKind = 'overlay';
    document.documentElement.dataset.host = hostKind;
    $('#closeBtn').hidden = false;
    const tab = await chrome.runtime.sendMessage({ type: 'owner' });
    if (!Number.isInteger(tab)) return;
    source = chrome.tabs.connect(tab, { name: 'panel/' + location.hash.slice(1), frameId: 0 });
    source.onMessage.addListener(handleHostMsg);
    source.onDisconnect.addListener(() => { void chrome.runtime.lastError; disconnect(); initialized = false; document.body.replaceChildren(); });
    return;
  }

  // Standalone mode: native chrome.sidePanel or floating dock popup window
  hostKind = location.hash === '#window' ? 'window' : 'sidepanel';
  document.documentElement.dataset.host = hostKind;
  $('#closeBtn').hidden = true;

  function connectStandalonePort() {
    if (unloading) return;
    try {
      const p = chrome.runtime.connect({ name: 'standalone-panel:' + hostKind });
      source = p;
      p.onMessage.addListener(handleHostMsg);
      p.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        if (source === p) source = null;
        if (!unloading) setTimeout(connectStandalonePort, 1000);
      });
    } catch {
      if (!unloading) setTimeout(connectStandalonePort, 1500);
    }
  }
  connectStandalonePort();

  // Direct tab tracking inside extension page — works even after MV3 Service Worker sleeps!
  chrome.runtime.onMessage.addListener(msg => {
    if (msg?.type === 'glint-close-sidepanel' && hostKind === 'sidepanel') window.close();
  });
  chrome.tabs?.onActivated?.addListener(({ tabId }) => {
    fetchContextViaWorker(tabId);
  });
  chrome.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
    if (!tab?.active) return;
    if (changeInfo.status === 'complete' || changeInfo.url || changeInfo.title) {
      if (tabSyncTimer) clearTimeout(tabSyncTimer);
      tabSyncTimer = setTimeout(() => { tabSyncTimer = 0; fetchContextViaWorker(tabId); }, 220);
    }
  });

  // Resilience: if service worker takes >500ms to reply with init, boot locally and fetch active tab context.
  setTimeout(() => {
    if (!initialized) {
      init({
        type: 'init',
        mode: 'page',
        dark: matchMedia('(prefers-color-scheme: dark)').matches,
        hostKind,
      });
      fetchContextViaWorker();
    }
  }, 500);
}

// Event wiring
backBtn.addEventListener('click', () => setView('chat'));
newChatTopBtn.addEventListener('click', newChat);
restorePrevChatBtn.addEventListener('click', () => {
  if (!prevTabChat?.history?.length || busy) return;
  currentChatId = prevTabChat.chatId || '';
  history = [...prevTabChat.history];
  pending = '';
  if (activeTabId !== null) {
    tabSessions[String(activeTabId)] = { chatId: currentChatId, history: history.slice(-20), updatedAt: Date.now() };
    persistTabSessions();
  }
  renderSavedHistory(history);
  updateRestorePrevBtn();
  syncControls();
});
$('#closeBtn').addEventListener('click', hidePanel);
menuBtn.addEventListener('click', e => {
  e.stopPropagation();
  const open = topMenu.hidden; closePopovers(); topMenu.hidden = !open; menuBtn.setAttribute('aria-expanded', String(open));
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
  if (hostKind === 'window') { try { source?.postMessage({ type: 'resizeWindow', wide: !isWide }); } catch {} }
  else { try { source?.postMessage({ type: 'toggleWidth' }); } catch {} }
});
$('#clearHistoryBtn').addEventListener('click', () => { recentChats = []; chrome.storage.local.set({ recentChats: [] }).catch(() => {}); renderHistoryList(); });
connectHintBtn.addEventListener('click', e => { e.stopPropagation(); openModelPopover('providers'); });

plusBtn.addEventListener('click', e => {
  e.stopPropagation();
  const open = plusMenu.hidden; closePopovers(); plusMenu.hidden = !open; plusBtn.setAttribute('aria-expanded', String(open));
});
agentToggleBtn.addEventListener('click', () => {
  agentMode = !agentMode;
  chrome.storage.local.set({ agentMode }).catch(() => {});
  updateAgentUi();
  inputEl.focus({ preventScroll: true });
});
$('#plusPhoto').addEventListener('click', () => { closePopovers(); fileInput.click(); });
fileInput.addEventListener('change', () => {
  if (fileInput.files?.length) addMixedFiles([...fileInput.files]);
  fileInput.value = '';
});
$('#plusScreenshot').addEventListener('click', async () => {
  closePopovers();
  // In standalone sidePanel/window mode, capture directly from the extension page first
  if (hostKind !== 'overlay' && chrome.tabs?.captureVisibleTab) {
    let activeWinId = null;
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tab?.windowId) activeWinId = tab.windowId;
    } catch {}
    for (const [wid, opt] of [[activeWinId, { format: 'jpeg', quality: 82 }], [null, { format: 'jpeg', quality: 82 }], [activeWinId, { format: 'png' }]]) {
      if (wid === null && opt.format === 'png') continue;
      try {
        const dataUrl = await chrome.tabs.captureVisibleTab(wid, opt);
        if (dataUrl) {
          addImages([dataUrl]);
          return;
        }
      } catch {}
    }
  }
  chrome.runtime.sendMessage({ type: 'glint-capture-screenshot' }, res => {
    const err = chrome.runtime.lastError;
    if (!err && res?.dataUrl) addImages([res.dataUrl]);
    else notice('Скриншот недоступен', res?.error || 'Не удалось снять скриншот текущей вкладки.');
  });
});
$('#plusPickTab').addEventListener('click', e => {
  e.stopPropagation();
  closePopovers();
  tabPickerPopover.hidden = false;
  tabPickerSearch.value = '';
  tabPickerList.replaceChildren(el('div', 'emptyHint', 'Загружаю вкладки…'));
  chrome.runtime.sendMessage({ type: 'glint-list-tabs' }, res => {
    if (!chrome.runtime.lastError && Array.isArray(res?.tabs)) {
      renderTabsPicker(res.tabs);
      return;
    }
    // Direct fallback via chrome.tabs API in standalone mode
    if (chrome.tabs?.query) {
      chrome.tabs.query({ lastFocusedWindow: true }).then(tabs => {
        const clean = tabs
          .filter(t => t.id && /^https?:\/\//i.test(t.url || ''))
          .map(t => {
            let domain = '';
            try { domain = new URL(t.url).hostname.replace(/^www\./, ''); } catch {}
            return { id: t.id, title: (t.title || domain || 'Вкладка').slice(0, 90), domain, url: t.url || '', active: !!t.active };
          });
        renderTabsPicker(clean);
      }).catch(() => renderTabsPicker([]));
    } else {
      renderTabsPicker([]);
    }
  });
  setTimeout(() => tabPickerSearch.focus(), 40);
});
tabPickerSearch.addEventListener('input', filterTabsPicker);
$('#lightboxClose').addEventListener('click', closeLightbox);
mediaLightbox.addEventListener('click', e => { if (e.target === mediaLightbox) closeLightbox(); });
$('#plusCheaper').addEventListener('click', () => {
  closePopovers();
  if (!anyConnected()) { openModelPopover('providers'); return; }
  attached = true;
  updateAttachUi();
  nextAskShopping = true;
  inputEl.value = 'Найди этот товар дешевле, а ниже предложи равноценные альтернативы не хуже по характеристикам.';
  submit();
});
$('#plusAttach').addEventListener('click', () => {
  closePopovers();
  attached = true;
  if (hostKind === 'overlay') { try { source?.postMessage({ type: 'getContext' }); } catch {} }
  else fetchContextViaWorker();
  updateAttachUi();
});
$('#plusSettings').addEventListener('click', () => setView('settings'));

inputEl.addEventListener('paste', e => {
  const items = [...(e.clipboardData?.items || [])];
  const imgFiles = items.filter(it => it.type.startsWith('image/')).map(it => it.getAsFile()).filter(Boolean);
  if (imgFiles.length) {
    e.preventDefault();
    addImages(imgFiles);
  }
});
composerCard.addEventListener('dragover', e => {
  if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); composerCard.classList.add('dragOver'); }
});
composerCard.addEventListener('dragleave', () => composerCard.classList.remove('dragOver'));
composerCard.addEventListener('drop', e => {
  composerCard.classList.remove('dragOver');
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length) { e.preventDefault(); addMixedFiles(files); }
});

modelPill.addEventListener('click', e => {
  e.stopPropagation();
  if (!modelPopover.hidden) return closePopovers();
  openModelPopover();
});
$('#mpEffortBack').addEventListener('click', () => setPopoverPage('models'));
$('#mpConnectBack').addEventListener('click', () => setPopoverPage(anyConnected() ? 'models' : 'providers'));
$('#mpOpenSettings').addEventListener('click', () => setView('settings', 'providers'));
mpHiddenInfo.addEventListener('click', () => setView('settings', 'models'));
$$('#settingsTabs .m3-tab').forEach(btn => btn.addEventListener('click', () => setSettingsTab(btn.dataset.tab)));
$('#modelsPresetTop3').addEventListener('click', () => applyModelsPreset('top3'));
$('#modelsPresetAll').addEventListener('click', () => applyModelsPreset('all'));
$('#modelsPresetActive').addEventListener('click', () => applyModelsPreset('active'));
$$('#modeSegGroup .segBtn').forEach(btn => btn.addEventListener('click', () => {
  displayMode = btn.dataset.modeVal;
  chrome.storage.local.set({ displayMode }).catch(() => {});
  try { chrome.runtime.sendMessage({ type: 'glint-switch-mode', mode: displayMode }).catch(() => {}); } catch {}
  syncGeneralTab();
}));
$$('#themeSegGroup .segBtn').forEach(btn => btn.addEventListener('click', () => {
  themeMode = btn.dataset.themeVal;
  chrome.storage.local.set({ themeMode }).catch(() => {});
  applyTheme();
}));
$$('#widthSegGroup .segBtn').forEach(btn => btn.addEventListener('click', () => {
  const wantWide = btn.dataset.widthVal === 'wide';
  if (wantWide !== isWide) {
    if (hostKind === 'window') { try { source?.postMessage({ type: 'resizeWindow', wide: wantWide }); } catch {} }
    else { try { source?.postMessage({ type: 'toggleWidth' }); } catch {} }
  }
}));
$('#refreshModelsBtn').addEventListener('click', () => run('models', { provider: activeProvider }));
$('#mpOpenaiOauthBtn').addEventListener('click', () => run('login', { provider: 'openai' }));
$('#mpConnectSubmit').addEventListener('click', () => {
  const key = $('#mpKeyInput').value.trim();
  if (!key) return fail('auth_key');
  if (connectTargetProvider === 'gigachat') {
    run('connect', { provider: 'gigachat', auth_key: key, scope: $('#mpGigaScope').value, insecure_tls: $('#mpGigaInsecure').checked });
  } else {
    run('connect', { provider: connectTargetProvider, api_key: key });
  }
});

// Settings forms
$('#btn-openai-login').addEventListener('click', () => run('login', { provider: 'openai' }));
$('#btn-openai-logout').addEventListener('click', () => run('logout', { provider: 'openai', connection: providersState.openai?.connection }));
$('#btn-anthropic-connect').addEventListener('click', () => { const k = $('#input-anthropic-key').value.trim(); if (!k) return fail('auth_key'); run('connect', { provider: 'anthropic', api_key: k }); });
$('#btn-anthropic-logout').addEventListener('click', () => run('logout', { provider: 'anthropic', connection: providersState.anthropic?.connection }));
$('#btn-gemini-connect').addEventListener('click', () => { const k = $('#input-gemini-key').value.trim(); if (!k) return fail('auth_key'); run('connect', { provider: 'gemini', api_key: k }); });
$('#btn-gemini-logout').addEventListener('click', () => run('logout', { provider: 'gemini', connection: providersState.gemini?.connection }));
$('#btn-gigachat-connect').addEventListener('click', () => {
  const k = $('#input-gigachat-key').value.trim();
  if (!k) return fail('auth_key');
  run('connect', { provider: 'gigachat', auth_key: k, scope: $('#input-gigachat-scope').value, insecure_tls: $('#input-gigachat-insecure').checked });
});
$('#btn-gigachat-logout').addEventListener('click', () => run('logout', { provider: 'gigachat', connection: providersState.gigachat?.connection }));

$('#btn-gigaam-install').addEventListener('click', () => runGigaamTask('install_gigaam'));
$('#btn-gigaam-remove').addEventListener('click', () => runGigaamTask('remove_gigaam'));
$('#btn-groq-connect').addEventListener('click', () => {
  const k = $('#input-groq-key').value.trim();
  if (!k) { setGroqFeedback('Вставь ключ Groq (gsk_…).', 'error'); return; }
  const btn = $('#btn-groq-connect');
  btn.disabled = true;
  btn.textContent = 'Проверяю…';
  setGroqFeedback('Проверяю ключ на api.groq.com…');
  run('voice_config', { action: 'connect_groq', api_key: k });
});
$('#btn-groq-disconnect').addEventListener('click', () => run('voice_config', { action: 'disconnect_groq' }));

$('#pref-autosend').addEventListener('change', e => { autoSend = !!e.target.checked; chrome.storage.local.set({ autoSend }).catch(() => {}); });
$('#pref-context').addEventListener('change', e => { attachByDefault = !!e.target.checked; attached = attachByDefault; chrome.storage.local.set({ attachByDefault }).catch(() => {}); updateAttachUi(); });
$('#pref-agent-highlight').addEventListener('change', e => { agentHighlight = !!e.target.checked; chrome.storage.local.set({ agentHighlight }).catch(() => {}); });
$('#pref-agent-fast').addEventListener('change', e => { agentFast = !!e.target.checked; chrome.storage.local.set({ agentFast }).catch(() => {}); });
$('#pref-agent-auto').addEventListener('change', e => { agentAuto = !!e.target.checked; chrome.storage.local.set({ agentAuto }).catch(() => {}); });
$('#pref-per-tab-chat').addEventListener('change', e => {
  perTabChat = !!e.target.checked;
  chrome.storage.local.set({ perTabChat }).catch(() => {});
  if (perTabChat && activeTabId !== null && history.length) {
    tabSessions[String(activeTabId)] = { chatId: currentChatId, history: history.slice(-20), updatedAt: Date.now() };
    persistTabSessions();
  }
  updateRestorePrevBtn();
});

voiceBtn.addEventListener('mousedown', e => e.preventDefault());
voiceBtn.addEventListener('click', toggleVoice);
sendBtn.addEventListener('click', submit);
inputEl.addEventListener('input', () => { resizeInput(); syncControls(); });
chatView.addEventListener('scroll', () => { scrollDownBtn.hidden = currentView !== 'chat' || isNearBottom(180); });
scrollDownBtn.addEventListener('click', scrollBottom);
threadEl.addEventListener('click', e => {
  const btn = e.target.closest?.('.tsChip[data-seek]');
  if (!btn) return;
  const sec = Number(btn.dataset.seek);
  if (!Number.isFinite(sec) || sec < 0) return;
  btn.classList.add('seeked');
  setTimeout(() => btn.classList.remove('seeked'), 320);
  chrome.runtime.sendMessage({ type: 'glint-seek-video', seconds: sec }, () => { void chrome.runtime.lastError; });
});

document.addEventListener('click', e => {
  if (!e.target.closest('.popover, #menuBtn, #plusBtn, #modelPill, #connectHintBtn')) closePopovers();
});
document.addEventListener('keydown', e => {
  if (e.isComposing) return;
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyG') { e.preventDefault(); hidePanel(); return; }
  if (e.key === 'Escape') {
    if (!mediaLightbox.hidden) closeLightbox();
    else if (!modelPopover.hidden) {
      if (!mpEffortPage.hidden) setPopoverPage('models');
      else if (!mpConnectPage.hidden) setPopoverPage(anyConnected() ? 'models' : 'providers');
      else closePopovers();
    } else if (!topMenu.hidden || !plusMenu.hidden) closePopovers();
    else if (currentView !== 'chat') setView('chat');
    else if (busy === 'ask' || busy === 'agent') stop();
    else hidePanel();
  } else if (e.key === 'Enter' && !e.shiftKey && (e.target === inputEl || recording)) { e.preventDefault(); submit(); }
  else if (e.key === 'ArrowUp' && e.target === inputEl && !inputEl.value && lastUserPrompt) { inputEl.value = lastUserPrompt; resizeInput(); syncControls(); }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.activeSession && !perTabChat && !busy && panelMode !== 'search') {
    const next = changes.activeSession.newValue;
    if (next && Array.isArray(next.history)) {
      const sameLen = next.history.length === history.length && next.chatId === currentChatId;
      if (!sameLen) {
        currentChatId = next.chatId || '';
        history = [...next.history];
        if (history.length) renderSavedHistory(history);
        else { threadEl.replaceChildren(); homeHero.hidden = false; }
        syncControls();
      }
    }
  }
  if (changes.recentChats && Array.isArray(changes.recentChats.newValue)) {
    recentChats = changes.recentChats.newValue;
    if (currentView === 'history') renderHistoryList();
  }
  if (changes.themeMode && changes.themeMode.newValue) {
    themeMode = changes.themeMode.newValue;
    applyTheme();
  }
});

window.addEventListener('pagehide', () => { unloading = true; stopVoice(true); disconnect(); try { voiceInstallWire?.disconnect(); } catch {} });
applyTheme();
applyWidthMenu();
connectToHost().catch(() => setStatus(true, 'Обнови страницу и открой панель заново.'));
