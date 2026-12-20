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
});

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
