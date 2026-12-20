'use strict';
// GLINT background worker:
// Supports 3 display modes:
//   - 'sidepanel': native chrome.sidePanel (docked beside page like Yandex Alice, zero reloads)
//   - 'overlay':   persistent cross-tab in-page iframe sidebar
//   - 'window':    standalone floating dock popup window (bottom-right)

const VALID_MODES = ['sidepanel', 'overlay', 'window'];
let displayMode = 'sidepanel';
let panelOpen = false;
let dockWindowId = null;
let pendingSearch = null;
let stateLoaded = false;
let contextTimer = 0;
const standalonePorts = new Set();
const sidePanelPorts = new Set();

function isRestrictedUrl(url) {
  if (!url) return true;
  return /^(chrome|browser|edge|opera|vivaldi|about|chrome-extension|devtools|view-source):/i.test(url);
}

function hydrateState() {
  try {
    chrome.storage.local.get(['displayMode', 'panelOpen'], s => {
      if (chrome.runtime.lastError) return;
      if (s && VALID_MODES.includes(s.displayMode)) displayMode = s.displayMode;
      panelOpen = !!s?.panelOpen;
      stateLoaded = true;
    });
  } catch {}
}

chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: false }).catch(() => {});
hydrateState();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.displayMode && VALID_MODES.includes(changes.displayMode.newValue)) {
    displayMode = changes.displayMode.newValue;
  }
  if (changes.panelOpen) panelOpen = !!changes.panelOpen.newValue;
});

async function ensureState() {
  if (stateLoaded) return;
  try {
    const s = await chrome.storage.local.get(['displayMode', 'panelOpen']);
    if (VALID_MODES.includes(s.displayMode)) displayMode = s.displayMode;
    panelOpen = !!s.panelOpen;
  } catch {}
  stateLoaded = true;
}

async function setPanelOpen(open) {
  panelOpen = !!open;
  stateLoaded = true;
  try { await chrome.storage.local.set({ panelOpen }); } catch {}
}

async function setDisplayMode(mode) {
  if (!VALID_MODES.includes(mode)) return;
  displayMode = mode;
  stateLoaded = true;
  try { await chrome.storage.local.set({ displayMode: mode }); } catch {}
  if (mode !== 'overlay') {
    panelOpen = false;
    try { await chrome.storage.local.set({ panelOpen: false }); } catch {}
    try {
      const active = await getActiveBrowserTab();
      if (active?.id && !isRestrictedUrl(active.url)) {
        chrome.tabs.sendMessage(active.id, { type: 'glint-set-open', open: false }, { frameId: 0 }).catch(() => {});
      }
    } catch {}
  }
  if (mode !== 'window' && dockWindowId !== null) {
    const wid = dockWindowId;
    dockWindowId = null;
    try { await chrome.windows.remove(wid); } catch {}
  }
}

async function ensureAndSend(tabId, url, message) {
  if (!tabId || isRestrictedUrl(url)) return;
  try {
    await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
  } catch {
    if (!message.open) return;
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['src/ui/ui.js', 'src/content/search.js'],
      });
      await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
    } catch {}
  }
}

// Self-contained read-only page snapshot injected into active or chosen tab
function pageExtractorFn() {
  const google = /(^|\.)google\./.test(location.hostname);
  const yandex = /(^|\.)(ya|yandex)\./.test(location.hostname);
  const isSearch = (google || yandex) && /^\/search(?:\/|$)/.test(location.pathname);
  const term = isSearch ? (new URL(location.href).searchParams.get(google ? 'q' : 'text')?.trim() || '') : '';
  const dark = (() => {
    for (const el of [document.body, document.documentElement]) {
      if (!el) continue;
      const rgb = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)?.map(Number);
      if (rgb && (rgb.length === 3 || rgb[3] > 0.5)) return rgb[0] * 0.3 + rgb[1] * 0.6 + rgb[2] * 0.1 < 140;
    }
    return matchMedia('(prefers-color-scheme: dark)').matches;
  })();

  if (isSearch && term) {
    const results = [];
    const seen = new Set();
    const containers = google
      ? document.querySelectorAll('#rso .g, #rso [data-snf], #search .MjjYud')
      : document.querySelectorAll('.serp-item, li.serp-item');
    for (const node of containers) {
      if (results.length >= 6) break;
      const heading = node.querySelector('h3, h2, .OrganicTitle-LinkText');
      const link = heading?.closest('a[href]') || node.querySelector('a[href^="http"]');
      if (!heading || !link) continue;
      const url = link.href || '';
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
      const title = heading.textContent.replace(/\s+/g, ' ').trim().slice(0, 140);
      if (!title) continue;
      const sn = node.querySelector('.VwiC3b, [data-sncf], .OrganicTextContentSpan, .TextContainer, .organic__text');
      const snippet = (sn?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 260);
      seen.add(url);
      let domain = '';
      try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch {}
      results.push({ title, snippet, url, domain });
    }
    return { mode: 'search', term, engine: google ? 'google' : 'yandex', dark, results, pageContext: null };
  }

  const selection = (window.getSelection?.()?.toString() || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  const src = document.querySelector('main, article, [role="main"]') || document.body;
  const excerpt = src
    ? (src.innerText || src.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 3500)
    : '';
  const links = [];
  const seenL = new Set();
  if (src) {
    for (const a of src.querySelectorAll('a[href]')) {
      if (links.length >= 25) break;
      const href = a.href || '';
      if (!/^https?:\/\//i.test(href) || seenL.has(href)) continue;
      const text = (a.innerText || a.textContent || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 90);
      if (text.length < 3) continue;
      seenL.add(href);
      links.push({ text, url: href });
    }
  }
  const product = (() => {
    const out = { name: '', sku: '', mpn: '', brand: '', price: '', currency: '', image: '' };
    const safeImg = u => (typeof u === 'string' && /^https?:\/\//i.test(u.trim()) ? u.trim().slice(0, 500) : '');
    const pickImg = v => {
      if (!v) return '';
      if (typeof v === 'string') return safeImg(v);
      if (Array.isArray(v)) {
        for (const x of v) { const s = pickImg(x); if (s) return s; }
      } else if (typeof v === 'object' && v.url) {
        return safeImg(v.url);
      }
      return '';
    };
    const visit = node => {
      if (!node || typeof node !== 'object') return false;
      if (Array.isArray(node)) {
        for (const item of node) { if (visit(item)) return true; }
        return false;
      }
      if (node['@graph']) { if (visit(node['@graph'])) return true; }
      const rawType = node['@type'];
      const isProd = rawType === 'Product' || (Array.isArray(rawType) && rawType.includes('Product'));
      if (!isProd) return false;
      if (typeof node.name === 'string') out.name = node.name.trim().slice(0, 200);
      if (node.sku) out.sku = String(node.sku).trim().slice(0, 80);
      if (node.mpn) out.mpn = String(node.mpn).trim().slice(0, 80);
      if (typeof node.brand === 'string') out.brand = node.brand.trim().slice(0, 80);
      else if (node.brand && typeof node.brand.name === 'string') out.brand = node.brand.name.trim().slice(0, 80);
      if (!out.image) out.image = pickImg(node.image);
      const offers = Array.isArray(node.offers) ? node.offers[0] : node.offers;
      if (offers && typeof offers === 'object') {
        const p = offers.price ?? offers.lowPrice ?? '';
        if (p !== '' && p !== null) out.price = String(p).trim().slice(0, 40);
        if (offers.priceCurrency) out.currency = String(offers.priceCurrency).trim().slice(0, 12);
      }
      return true;
    };
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try { if (visit(JSON.parse(s.textContent || ''))) break; } catch {}
    }
    if (!out.image) {
      const og = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
      if (og) out.image = safeImg(og.getAttribute('content') || og.content || '');
    }
    if (!out.image && src) {
      for (const img of src.querySelectorAll('img')) {
        if ((img.naturalWidth || 0) >= 180 && safeImg(img.currentSrc || img.src)) {
          out.image = safeImg(img.currentSrc || img.src);
          break;
        }
      }
    }
    if (!out.name && !out.sku && !out.mpn && !out.price && !out.image) return null;
    return out;
  })();
  return {
    mode: 'page',
    term: '',
    engine: 'yandex',
    dark,
    results: [],
    pageContext: {
      mode: 'page',
      title: (document.title || '').trim().slice(0, 180),
      url: location.href,
      domain: location.hostname.replace(/^www\./, ''),
      selection,
      excerpt,
      links,
      product,
    },
  };
}

async function extractTabSnapshot(tab) {
  if (!tab?.id || isRestrictedUrl(tab.url)) {
    return { mode: 'page', term: '', engine: 'yandex', dark: true, results: [], pageContext: null };
  }
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      func: pageExtractorFn,
    });
    if (result) return result;
  } catch {}
  let domain = '';
  try { domain = new URL(tab.url).hostname.replace(/^www\./, ''); } catch {}
  return {
    mode: 'page',
    term: '',
    engine: 'yandex',
    dark: true,
    results: [],
    pageContext: {
      mode: 'page',
      title: (tab.title || domain || 'Вкладка').slice(0, 180),
      url: tab.url || '',
      domain,
      selection: '',
      excerpt: '',
      links: [],
      product: null,
    },
  };
}

async function getActiveBrowserTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab && tab.windowId) {
      const w = await chrome.windows.get(tab.windowId).catch(() => null);
      if (w?.type === 'normal') return tab;
    }
  } catch {}
  try {
    const wins = await chrome.windows.getAll({ windowTypes: ['normal'], populate: true });
    const focused = wins.find(w => w.focused) || wins[0];
    return focused?.tabs?.find(t => t.active) || null;
  } catch {
    return null;
  }
}

async function broadcastContextToStandalone(tab) {
  if (!standalonePorts.size) return;
  const target = tab || (await getActiveBrowserTab());
  const snap = await extractTabSnapshot(target);
  for (const port of standalonePorts) {
    try { port.postMessage({ type: 'context', ...snap, tabId: target?.id || null }); } catch {}
  }
}

function scheduleBroadcastContext(tab) {
  if (!standalonePorts.size) return;
  if (contextTimer) clearTimeout(contextTimer);
  const tabId = tab?.id;
  contextTimer = setTimeout(async () => {
    contextTimer = 0;
    try {
      const fresh = tabId ? await chrome.tabs.get(tabId).catch(() => null) : await getActiveBrowserTab();
      if (fresh && fresh.active) await broadcastContextToStandalone(fresh);
    } catch {}
  }, 220);
}

async function toggleDockWindow(sourceTab) {
  if (dockWindowId !== null) {
    try {
      await chrome.windows.remove(dockWindowId);
      dockWindowId = null;
      return;
    } catch {
      dockWindowId = null;
    }
  }
  let width = 430;
  let height = 740;
  let left;
  let top;
  try {
    const s = await chrome.storage.local.get('panelWidth');
    if (Number.isFinite(Number(s.panelWidth))) width = Math.max(360, Math.min(720, Math.round(Number(s.panelWidth))));
    const win = sourceTab?.windowId ? await chrome.windows.get(sourceTab.windowId) : null;
    if (win && Number.isFinite(win.width) && Number.isFinite(win.height)) {
      height = Math.max(540, Math.min(win.height - 40, 820));
      left = Math.max(0, (win.left || 0) + win.width - width - 18);
      top = Math.max(0, (win.top || 0) + win.height - height - 24);
    }
  } catch {}
  const opts = {
    url: chrome.runtime.getURL('src/ui/panel.html#window'),
    type: 'popup',
    width,
    height,
    focused: true,
  };
  if (left !== undefined) opts.left = Math.round(left);
  if (top !== undefined) opts.top = Math.round(top);
  try {
    const created = await chrome.windows.create(opts);
    dockWindowId = created?.id ?? null;
  } catch {}
}

chrome.windows.onRemoved.addListener(wid => {
  if (wid === dockWindowId) dockWindowId = null;
});

async function handlePanelUtilityMessage(port, msg) {
  if (msg.type === 'getContext') {
    const tab = msg.tabId ? await chrome.tabs.get(msg.tabId).catch(() => null) : await getActiveBrowserTab();
    const snap = await extractTabSnapshot(tab);
    try { port.postMessage({ type: 'context', ...snap, tabId: tab?.id || null }); } catch {}
    return true;
  }
  if (msg.type === 'listTabs') {
    try {
      const active = await getActiveBrowserTab();
      const winId = active?.windowId;
      const tabs = winId
        ? await chrome.tabs.query({ windowId: winId })
        : await chrome.tabs.query({ currentWindow: true });
      const clean = tabs
        .filter(t => t.id && !isRestrictedUrl(t.url))
        .map(t => {
          let domain = '';
          try { domain = new URL(t.url).hostname.replace(/^www\./, ''); } catch {}
          return {
            id: t.id,
            title: (t.title || domain || 'Вкладка').slice(0, 90),
            domain,
            url: t.url || '',
            active: !!t.active,
          };
        });
      port.postMessage({ type: 'tabsList', tabs: clean });
    } catch {
      try { port.postMessage({ type: 'tabsList', tabs: [] }); } catch {}
    }
    return true;
  }
  if (msg.type === 'attachTab' && Number.isInteger(msg.tabId)) {
    const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
    const snap = await extractTabSnapshot(tab);
    try { port.postMessage({ type: 'context', ...snap, pinnedTabId: tab?.id || null, tabId: tab?.id || null }); } catch {}
    return true;
  }
  if (msg.type === 'captureScreenshot') {
    try {
      const tab = await getActiveBrowserTab();
      const winId = tab?.windowId;
      if (!winId || isRestrictedUrl(tab?.url)) {
        port.postMessage({ type: 'screenshotError', reason: 'Открой обычный сайт, чтобы сделать скриншот.' });
        return true;
      }
      let dataUrl = '';
      for (const [wid, opt] of [[winId, { format: 'jpeg', quality: 82 }], [null, { format: 'jpeg', quality: 82 }], [winId, { format: 'png' }]]) {
        try {
          dataUrl = await chrome.tabs.captureVisibleTab(wid, opt);
          if (dataUrl) break;
        } catch {}
      }
      if (dataUrl) port.postMessage({ type: 'screenshotCaptured', dataUrl });
      else port.postMessage({ type: 'screenshotError', reason: 'Не удалось снять скриншот текущей вкладки.' });
    } catch {
      try { port.postMessage({ type: 'screenshotError', reason: 'Не удалось снять скриншот текущей вкладки.' }); } catch {}
    }
    return true;
  }
  return false;
}

chrome.runtime.onConnect.addListener(port => {
  if (port.sender?.id !== chrome.runtime.id) return;
  if (port.name !== 'standalone-panel:sidepanel' && port.name !== 'standalone-panel:window') return;
  const isSide = port.name === 'standalone-panel:sidepanel';
  standalonePorts.add(port);
  if (isSide) sidePanelPorts.add(port);
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    standalonePorts.delete(port);
    sidePanelPorts.delete(port);
  });
  port.onMessage.addListener(async msg => {
    if (!msg) return;
    if (await handlePanelUtilityMessage(port, msg)) return;
    if (msg.type === 'switchMode' && VALID_MODES.includes(msg.mode)) {
      await setDisplayMode(msg.mode);
    } else if (msg.type === 'resizeWindow' && dockWindowId !== null) {
      const w = msg.wide ? 680 : 430;
      try {
        await chrome.windows.update(dockWindowId, { width: w });
        await chrome.storage.local.set({ panelWidth: w });
        port.postMessage({ type: 'widthChanged', wide: !!msg.wide });
      } catch {}
    }
  });
  (async () => {
    const tab = await getActiveBrowserTab();
    const snap = await extractTabSnapshot(tab);
    const s = await chrome.storage.local.get('panelWidth').catch(() => ({}));
    try {
      port.postMessage({
        type: 'init',
        ...snap,
        tabId: tab?.id || null,
        wide: Number(s.panelWidth) > 560,
        hostKind: isSide ? 'sidepanel' : 'window',
      });
      if (pendingSearch) {
        port.postMessage(pendingSearch);
        pendingSearch = null;
      }
    } catch {}
  })();
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (
    message?.type === 'owner' &&
    sender.frameId > 0 &&
    sender.tab &&
    sender.url?.split('#')[0] === chrome.runtime.getURL('src/ui/panel.html')
  ) {
    reply(sender.tab.id);
    return;
  }
  if (message?.type === 'glint-panel-state' && sender.tab) {
    setPanelOpen(!!message.open);
    return;
  }
  if (message?.type === 'glint-switch-mode' && VALID_MODES.includes(message.mode)) {
    setDisplayMode(message.mode);
    return;
  }
  if (message?.type === 'glint-open-search') {
    const payload = {
      type: 'runSearch',
      term: String(message.term || '').trim(),
      engine: message.engine === 'google' ? 'google' : 'yandex',
      results: Array.isArray(message.results) ? message.results : [],
      dark: !!message.dark,
    };
    if (displayMode === 'sidepanel' && chrome.sidePanel?.open) {
      if (sidePanelPorts.size > 0) {
        for (const port of sidePanelPorts) {
          try { port.postMessage(payload); } catch {}
        }
        reply({ handled: true });
        return;
      }
      pendingSearch = payload;
      try {
        chrome.sidePanel.open({ windowId: sender.tab?.windowId }).catch(() => {
          pendingSearch = null;
        });
        reply({ handled: true });
      } catch {
        pendingSearch = null;
        reply({ handled: false });
      }
      return;
    }
    if (displayMode === 'window') {
      if (standalonePorts.size > 0) {
        for (const port of standalonePorts) {
          try { port.postMessage(payload); } catch {}
        }
      } else {
        pendingSearch = payload;
        toggleDockWindow(sender.tab);
      }
      reply({ handled: true });
      return;
    }
    reply({ handled: false });
    return;
  }
  if (message?.type === 'glint-get-context') {
    (async () => {
      const tab = Number.isInteger(message.tabId)
        ? await chrome.tabs.get(message.tabId).catch(() => null)
        : await getActiveBrowserTab();
      const snap = await extractTabSnapshot(tab);
      reply({ ...snap, tabId: tab?.id || null });
    })().catch(() => reply(null));
    return true;
  }
  if (message?.type === 'glint-list-tabs') {
    (async () => {
      const active = await getActiveBrowserTab();
      const tabs = active?.windowId ? await chrome.tabs.query({ windowId: active.windowId }) : [];
      const clean = tabs
        .filter(t => t.id && !isRestrictedUrl(t.url))
        .map(t => {
          let domain = '';
          try { domain = new URL(t.url).hostname.replace(/^www\./, ''); } catch {}
          return { id: t.id, title: (t.title || domain || 'Вкладка').slice(0, 90), domain, url: t.url || '', active: !!t.active };
        });
      reply({ tabs: clean });
    })().catch(() => reply({ tabs: [] }));
    return true;
  }
  if (message?.type === 'glint-attach-tab' && Number.isInteger(message.tabId)) {
    (async () => {
      const tab = await chrome.tabs.get(message.tabId).catch(() => null);
      const snap = await extractTabSnapshot(tab);
      reply({ ...snap, tabId: tab?.id || message.tabId, pinnedTabId: tab?.id || message.tabId });
    })().catch(() => reply(null));
    return true;
  }
  if (message?.type === 'glint-capture-screenshot') {
    (async () => {
      const tab = await getActiveBrowserTab();
      if (!tab?.windowId || isRestrictedUrl(tab?.url)) return reply({ error: 'Открой обычный сайт, чтобы сделать скриншот.' });
      let dataUrl = '';
      let lastErr = '';
      for (const [wid, opt] of [[tab.windowId, { format: 'jpeg', quality: 82 }], [null, { format: 'jpeg', quality: 82 }], [tab.windowId, { format: 'png' }]]) {
        try {
          dataUrl = await chrome.tabs.captureVisibleTab(wid, opt);
          if (dataUrl) break;
        } catch (err) {
          lastErr = err?.message || '';
        }
      }
      if (dataUrl) reply({ dataUrl });
      else reply({ error: lastErr || 'Не удалось снять скриншот текущей вкладки.' });
    })().catch(err => reply({ error: err?.message || 'Не удалось снять скриншот текущей вкладки.' }));
    return true;
  }
  if (message?.type === 'glint-agent-snapshot') {
    (async () => {
      const tab = Number.isInteger(message.tabId)
        ? await chrome.tabs.get(message.tabId).catch(() => null)
        : await getActiveBrowserTab();
      if (!tab?.id || isRestrictedUrl(tab.url)) {
        return reply({ ok: false, error: 'Открой обычный сайт (http/https), чтобы агент мог работать со страницей.' });
      }
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        func: domSnapshotFn,
      });
      if (!result) return reply({ ok: false, error: 'Не удалось прочитать элементы страницы.' });
      reply({ ok: true, tabId: tab.id, ...result });
    })().catch(err => reply({ ok: false, error: err?.message || 'Нет доступа к странице.' }));
    return true;
  }
  if (message?.type === 'glint-agent-exec') {
    (async () => {
      const act = message.action || {};
      const kind = String(act.action || '').trim();
      const tab = Number.isInteger(message.tabId)
        ? await chrome.tabs.get(message.tabId).catch(() => null)
        : await getActiveBrowserTab();
      if (!tab?.id) return reply({ ok: false, error: 'Не найдена активная вкладка.' });

      if (kind === 'open_tabs') {
        const rawUrls = Array.isArray(act.urls) ? act.urls : (act.url ? [act.url] : []);
        const validUrls = rawUrls.map(u => String(u || '').trim()).filter(u => /^https?:\/\/[^\s<>"]+$/i.test(u)).slice(0, 5);
        if (!validUrls.length) return reply({ ok: false, error: 'Нет валидных ссылок для открытия.' });
        let opened = 0;
        for (let i = 0; i < validUrls.length; i++) {
          try {
            await chrome.tabs.create({ url: validUrls[i], windowId: tab.windowId, index: tab.index + 1 + i, active: false });
            opened++;
          } catch {}
        }
        return reply({ ok: opened > 0, opened, urls: validUrls.slice(0, opened) });
      }

      if (kind === 'navigate') {
        const target = String(act.url || '').trim();
        if (!/^https?:\/\/[^\s<>"]+$/i.test(target)) return reply({ ok: false, error: 'Недопустимый URL для перехода.' });
        await chrome.tabs.update(tab.id, { url: target });
        await waitForTabComplete(tab.id, 4500);
        return reply({ ok: true, url: target, navigated: true });
      }

      if (kind === 'back') {
        if (chrome.tabs.goBack) {
          await chrome.tabs.goBack(tab.id).catch(() => {});
          await waitForTabComplete(tab.id, 2000);
        }
        return reply({ ok: true, navigated: true });
      }

      if (isRestrictedUrl(tab.url)) {
        return reply({ ok: false, error: 'Нельзя выполнять действия на служебной странице браузера.' });
      }

      if (!['highlight', 'click', 'type', 'select', 'scroll', 'clear_highlight'].includes(kind)) {
        return reply({ ok: false, error: 'Неизвестное действие.' });
      }

      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        func: execPageActionFn,
        args: [act],
      });
      if (kind === 'click' && result?.ok) {
        await new Promise(r => setTimeout(r, 700));
      }
      reply(result || { ok: false, error: 'Действие не выполнилось.' });
    })().catch(err => reply({ ok: false, error: err?.message || 'Ошибка выполнения действия.' }));
    return true;
  }
});

function waitForTabComplete(tabId, timeoutMs = 4000) {
  return new Promise(resolve => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpd);
      resolve();
    };
    const onUpd = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    chrome.tabs.onUpdated.addListener(onUpd);
    const timer = setTimeout(finish, timeoutMs);
  });
}

// Self-contained DOM element map extractor for GLINT Agent mode (skips sensitive inputs)
function domSnapshotFn() {
  for (const old of document.querySelectorAll('[data-glint-id]')) {
    old.removeAttribute('data-glint-id');
  }
  const SENSITIVE_RE = /passw|cvv|cvc|card.?num|cc-|otp|pin|secret|token/i;
  const isSensitive = el => {
    if (!el || el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return false;
    const t = String(el.getAttribute('type') || '').toLowerCase();
    if (t === 'password' || t === 'hidden' || t === 'file') return true;
    const meta = [el.name, el.id, el.getAttribute('autocomplete'), el.getAttribute('placeholder'), el.getAttribute('aria-label')].filter(Boolean).join(' ');
    return SENSITIVE_RE.test(meta);
  };
  const isVisible = el => {
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
  };
  const vh = window.innerHeight || 800;
  const vw = window.innerWidth || 1280;
  const selector = 'a[href], button, [role="button"], [role="link"], [role="tab"], input, textarea, select, summary, h1, h2, h3';
  const candidates = [];
  const seen = new Set();

  for (const node of document.querySelectorAll(selector)) {
    if (seen.has(node) || isSensitive(node) || !isVisible(node)) continue;
    const r = node.getBoundingClientRect();
    const tag = node.tagName.toLowerCase();
    const text = (node.innerText || node.textContent || node.getAttribute('aria-label') || node.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const placeholder = String(node.getAttribute('placeholder') || '').trim().slice(0, 60);
    const href = tag === 'a' && /^https?:\/\//i.test(node.href || '') ? node.href.slice(0, 220) : '';
    if (!text && !placeholder && tag !== 'input' && tag !== 'textarea' && tag !== 'select') continue;
    const inView = r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
    const isInteractive = ['a', 'button', 'input', 'textarea', 'select', 'summary'].includes(tag) || ['button', 'link', 'tab'].includes(node.getAttribute('role') || '');
    const score = (inView ? 10 : 0) + (isInteractive ? 5 : 0) + (href && !href.includes('#') ? 2 : 0);
    seen.add(node);
    candidates.push({ node, tag, role: String(node.getAttribute('role') || ''), text, href, inputType: tag === 'input' ? String(node.getAttribute('type') || 'text').toLowerCase() : '', placeholder, inView, score });
  }

  candidates.sort((a, b) => b.score - a.score);
  const chosen = candidates.slice(0, 65);
  const elements = chosen.map((c, idx) => {
    const id = idx + 1;
    c.node.setAttribute('data-glint-id', String(id));
    const item = { id, tag: c.tag, text: c.text, inView: c.inView };
    if (c.role) item.role = c.role;
    if (c.href) item.href = c.href;
    if (c.inputType) item.inputType = c.inputType;
    if (c.placeholder) item.placeholder = c.placeholder;
    if ((c.tag === 'input' || c.tag === 'textarea') && typeof c.node.value === 'string' && c.node.value) {
      item.value = c.node.value.slice(0, 60);
    }
    return item;
  });

  const src = document.querySelector('main, article, [role="main"]') || document.body;
  const excerpt = src
    ? (src.innerText || src.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 3200)
    : '';

  return {
    url: location.href,
    title: (document.title || '').trim().slice(0, 180),
    domain: location.hostname.replace(/^www\./, ''),
    scrollY: Math.round(window.scrollY || 0),
    scrollHeight: Math.round(document.documentElement.scrollHeight || 0),
    viewportHeight: Math.round(vh),
    excerpt,
    elements,
  };
}

// Self-contained on-page M3 spotlight highlighter & safe DOM executor
function execPageActionFn(act) {
  const HOST_ID = '__glint_spotlight_host';
  const SENSITIVE_RE = /passw|cvv|cvc|card.?num|cc-|otp|pin|secret|token/i;
  const isSensitive = el => {
    if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return false;
    const t = String(el.getAttribute('type') || '').toLowerCase();
    if (t === 'password' || t === 'hidden' || t === 'file') return true;
    const meta = [el.name, el.id, el.getAttribute('autocomplete'), el.getAttribute('placeholder'), el.getAttribute('aria-label')].filter(Boolean).join(' ');
    return SENSITIVE_RE.test(meta);
  };
  const removeSpot = () => {
    const old = document.getElementById(HOST_ID);
    if (old) old.remove();
  };
  const showSpot = (el, label, autoHideMs = 7000) => {
    removeSpot();
    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      @keyframes glintPulse {
        0%, 100% { box-shadow: 0 0 0 3px rgba(208,188,255,0.9), 0 0 22px rgba(127,207,255,0.45); }
        50% { box-shadow: 0 0 0 5px rgba(127,207,255,0.95), 0 0 34px rgba(208,188,255,0.65); }
      }
      .ring {
        position: fixed;
        border-radius: 12px;
        background: rgba(208, 188, 255, 0.10);
        border: 2px solid #eaddff;
        animation: glintPulse 1.5s ease-in-out infinite;
        transition: all 0.2s cubic-bezier(0.2, 0, 0, 1);
      }
      .badge {
        position: fixed;
        max-width: 280px;
        padding: 6px 12px;
        border-radius: 999px;
        background: #211f26;
        color: #f4eff7;
        border: 1px solid rgba(208, 188, 255, 0.55);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.38);
        font: 600 12px/1.3 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    `;
    const ring = document.createElement('div');
    ring.className = 'ring';
    const badge = document.createElement('div');
    badge.className = 'badge';
    badge.textContent = String(label || 'Здесь').slice(0, 90);
    root.append(style, ring, badge);
    document.documentElement.append(host);

    const place = () => {
      if (!host.isConnected || !el.isConnected) return;
      const r = el.getBoundingClientRect();
      const pad = 4;
      ring.style.left = Math.max(0, r.left - pad) + 'px';
      ring.style.top = Math.max(0, r.top - pad) + 'px';
      ring.style.width = Math.max(24, r.width + pad * 2) + 'px';
      ring.style.height = Math.max(20, r.height + pad * 2) + 'px';
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const bLeft = Math.max(8, Math.min(vw - 290, r.left));
      const bTop = r.top > 44 ? r.top - 36 : Math.min(vh - 38, r.bottom + 8);
      badge.style.left = bLeft + 'px';
      badge.style.top = bTop + 'px';
    };
    place();
    const onScroll = () => place();
    const cleanup = () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('pointerdown', onDismiss, true);
      window.removeEventListener('keydown', onKey, true);
      clearTimeout(timer);
      removeSpot();
    };
    const onDismiss = () => cleanup();
    const onKey = e => { if (e.key === 'Escape') cleanup(); };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('pointerdown', onDismiss, true);
    window.addEventListener('keydown', onKey, true);
    const timer = setTimeout(cleanup, autoHideMs);
  };

  const kind = String(act?.action || '');
  if (kind === 'clear_highlight') {
    removeSpot();
    return { ok: true };
  }
  if (kind === 'scroll') {
    const dir = String(act.direction || 'down');
    const step = Math.round((window.innerHeight || 800) * 0.78);
    if (dir === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
    else if (dir === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight || 0, behavior: 'smooth' });
    else if (dir === 'up') window.scrollBy({ top: -step, behavior: 'smooth' });
    else window.scrollBy({ top: step, behavior: 'smooth' });
    return { ok: true, scrollY: Math.round(window.scrollY || 0) };
  }

  const target = document.querySelector(`[data-glint-id="${Number(act.id)}"]`);
  if (!target) return { ok: false, error: 'Элемент не найден на странице.' };
  const allowSpot = act?.showHighlight !== false;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });

  if (kind === 'highlight') {
    if (allowSpot) showSpot(target, act.label || 'Здесь', 9000);
    return { ok: true, text: (target.innerText || target.textContent || '').trim().slice(0, 80) };
  }

  if (kind === 'click') {
    const text = (target.innerText || target.textContent || target.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const href = target.tagName === 'A' ? (target.href || '') : '';
    if (allowSpot) showSpot(target, act.label || text || 'Нажимаю…', 2600);
    return new Promise(resolve => {
      setTimeout(() => {
        try {
          if (target.focus) target.focus({ preventScroll: true });
          target.click();
          resolve({ ok: true, text, href });
        } catch (e) {
          resolve({ ok: false, error: e?.message || 'Не удалось нажать.' });
        }
      }, allowSpot ? 240 : 60);
    });
  }

  if (kind === 'type') {
    if (isSensitive(target)) return { ok: false, error: 'Поля паролей и карт заблокированы для безопасности.' };
    const val = String(act.text ?? '');
    if (allowSpot) showSpot(target, act.label || 'Заполняю поле…', 2600);
    try {
      target.focus({ preventScroll: true });
      if (target.isContentEditable) {
        target.textContent = val;
      } else {
        const proto = target.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(target, val);
        else target.value = val;
      }
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      if (act.submit && target.form) {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
        if (typeof target.form.requestSubmit === 'function') target.form.requestSubmit();
      }
      return { ok: true, value: val.slice(0, 80) };
    } catch (e) {
      return { ok: false, error: e?.message || 'Не удалось ввести текст.' };
    }
  }

  if (kind === 'select') {
    if (target.tagName !== 'SELECT') return { ok: false, error: 'Элемент не является списком.' };
    const wanted = String(act.value ?? '').trim().toLowerCase();
    const opt = [...target.options].find(o => o.value.toLowerCase() === wanted || o.textContent.trim().toLowerCase().includes(wanted));
    if (!opt) return { ok: false, error: 'Нужный вариант в списке не найден.' };
    if (allowSpot) showSpot(target, act.label || opt.textContent.trim(), 2600);
    target.value = opt.value;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, value: opt.textContent.trim().slice(0, 80) };
  }

  return { ok: false, error: 'Неподдерживаемое действие.' };
}

// Keep action.onClicked synchronous when opening chrome.sidePanel (preserves user gesture!)
// If sidePanel is already open, close it cleanly on the 2nd click!
chrome.action.onClicked.addListener(tab => {
  if (!tab?.id) return;
  if (displayMode === 'sidepanel' && chrome.sidePanel?.open) {
    if (sidePanelPorts.size > 0) {
      for (const port of sidePanelPorts) {
        try { port.postMessage({ type: 'closeSelf' }); } catch {}
      }
      chrome.runtime.sendMessage({ type: 'glint-close-sidepanel' }).catch(() => {});
      return;
    }
    try {
      chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {
        if (!isRestrictedUrl(tab.url)) {
          setPanelOpen(true);
          ensureAndSend(tab.id, tab.url, { type: 'glint-set-open', open: true });
        }
      });
      return;
    } catch {
      // Fallback below
    }
  }
  if (displayMode === 'window') {
    toggleDockWindow(tab);
    return;
  }
  if (isRestrictedUrl(tab.url)) return;
  (async () => {
    await ensureState();
    const nextOpen = !panelOpen;
    await setPanelOpen(nextOpen);
    await ensureAndSend(tab.id, tab.url, { type: 'glint-set-open', open: nextOpen });
  })();
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  await ensureState();
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab) return;
    if (standalonePorts.size > 0 && !isRestrictedUrl(tab.url)) {
      await broadcastContextToStandalone(tab);
    }
    if (displayMode === 'overlay' && !isRestrictedUrl(tab.url)) {
      await ensureAndSend(tab.id, tab.url, { type: 'glint-set-open', open: panelOpen });
    }
  } catch {}
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!tab?.active || isRestrictedUrl(tab.url)) return;
  await ensureState();
  // React to SPA navigations (url/title changes) as well as full page loads!
  if (standalonePorts.size > 0 && (changeInfo.status === 'complete' || changeInfo.url || changeInfo.title)) {
    scheduleBroadcastContext(tab);
  }
  if (displayMode === 'overlay' && panelOpen && changeInfo.status === 'complete') {
    await ensureAndSend(tabId, tab.url, { type: 'glint-set-open', open: true });
  }
});
