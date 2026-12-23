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
    const isHome = !location.pathname || location.pathname === '/' || location.pathname === '/index.html';
    const hasStrongSignal = Boolean(out.sku || out.mpn || (out.price && (out.name || !isHome)));
    if (!hasStrongSignal) return null;
    if (!out.image) {
      const og = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
      if (og) out.image = safeImg(og.getAttribute('content') || og.content || '');
    }
    if (!out.image && src && !isHome) {
      for (const img of src.querySelectorAll('img')) {
        if ((img.naturalWidth || 0) >= 180 && safeImg(img.currentSrc || img.src)) {
          out.image = safeImg(img.currentSrc || img.src);
          break;
        }
      }
    }
    return out;
  })();
  const video = (() => {
    const vid = document.querySelector?.('video') || null;
    const ytIdMatch = /(?:^|\.)youtube\.com$/i.test(location.hostname)
      ? (/^\/watch/.test(location.pathname)
          ? (new URLSearchParams(location.search).get('v') || '')
          : ((location.pathname.match(/^\/(?:shorts|live)\/([A-Za-z0-9_-]{11})(?:\/|$)/) || [])[1] || ''))
      : '';
    const isYT = Boolean(ytIdMatch);
    if (!vid && !isYT) return null;
    const duration = vid && Number.isFinite(vid.duration) && vid.duration > 0 ? Math.round(vid.duration) : 0;
    const currentTime = vid && Number.isFinite(vid.currentTime) && vid.currentTime >= 0 ? Math.round(vid.currentTime) : 0;
    const videoId = isYT ? ytIdMatch : '';
    const fmtSec = sec => {
      const s = Math.max(0, Math.round(sec));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const ss = s % 60;
      const pad = n => String(n).padStart(2, '0');
      return h ? `${h}:${pad(m)}:${pad(ss)}` : `${pad(m)}:${pad(ss)}`;
    };
    const parseTs = t => {
      const p = String(t || '').trim().split(':').map(Number);
      if (p.some(x => !Number.isFinite(x) || x < 0)) return -1;
      if (p.length === 2) return p[0] * 60 + p[1];
      if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
      return -1;
    };
    const cueLines = [];
    if (vid && vid.textTracks) {
      for (const track of vid.textTracks) {
        if (!track || !track.cues || !track.cues.length) continue;
        for (const c of track.cues) {
          const txt = String(c.text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          if (txt) cueLines.push(`[${fmtSec(c.startTime || 0)}] ${txt}`);
          if (cueLines.join('\n').length >= 8000) break;
        }
        if (cueLines.length) break;
      }
    }
    const chapters = [];
    const seenCh = new Set();
    if (isYT) {
      for (const item of document.querySelectorAll('ytd-macro-markers-list-item-renderer')) {
        if (chapters.length >= 40) break;
        const tEl = item.querySelector?.('#time');
        const hEl = item.querySelector?.('h4, #details h4');
        const time = (tEl?.textContent || '').trim();
        const title = (hEl?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90);
        const seconds = parseTs(time);
        if (seconds >= 0 && title && !seenCh.has(seconds)) {
          seenCh.add(seconds);
          chapters.push({ time, seconds, title });
        }
      }
      if (!chapters.length) {
        for (const a of document.querySelectorAll('a[href*="&t="], a[href*="?t="]')) {
          if (chapters.length >= 40) break;
          const time = (a.textContent || '').trim();
          const seconds = parseTs(time);
          if (seconds < 0 || seenCh.has(seconds)) continue;
          const parentTxt = (a.parentElement?.innerText || a.parentElement?.textContent || '').replace(/\s+/g, ' ').trim();
          const title = parentTxt.replace(time, '').replace(/^[\s—–-]+/, '').slice(0, 90);
          if (title) {
            seenCh.add(seconds);
            chapters.push({ time, seconds, title });
          }
        }
      }
    }
    let captionUrl = '';
    if (isYT) {
      const readBalancedArray = (str, startIdx) => {
        if (str[startIdx] !== '[') return '';
        let depth = 0;
        let inStr = false;
        let esc = false;
        for (let i = startIdx; i < str.length; i++) {
          const ch = str[i];
          if (inStr) {
            if (esc) esc = false;
            else if (ch === '\\') esc = true;
            else if (ch === '"') inStr = false;
            continue;
          }
          if (ch === '"') inStr = true;
          else if (ch === '[') depth++;
          else if (ch === ']') {
            depth--;
            if (depth === 0) return str.slice(startIdx, i + 1);
          }
        }
        return '';
      };
      for (const sc of document.querySelectorAll('script')) {
        const txt = sc.textContent || '';
        const idx = txt.indexOf('"captionTracks":[');
        if (idx < 0) continue;
        const arrStr = readBalancedArray(txt, idx + '"captionTracks":'.length);
        if (!arrStr) continue;
        try {
          const tracks = JSON.parse(arrStr);
          const best =
            tracks.find(t => String(t?.languageCode || '').toLowerCase().startsWith('ru') && t?.baseUrl) ||
            tracks.find(t => String(t?.languageCode || '').toLowerCase().startsWith('en') && t?.baseUrl) ||
            tracks.find(t => t?.baseUrl);
          const u = String(best?.baseUrl || '').replace(/\\u0026/g, '&').trim();
          if (u.startsWith('https://www.youtube.com/api/timedtext')) {
            captionUrl = u;
            break;
          }
        } catch {}
      }
    }
    return {
      platform: isYT ? 'youtube' : 'html5',
      videoId,
      duration,
      currentTime,
      chapters,
      captionUrl,
      cues: cueLines.join('\n').slice(0, 8000),
    };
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
      video,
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
      let tab = Number.isInteger(message.tabId)
        ? await chrome.tabs.get(message.tabId).catch(() => null)
        : await getActiveBrowserTab();
      if (
        tab?.id && (
          ((!tab.url || tab.url === 'about:blank') && /^https?:\/\//i.test(tab.pendingUrl || '')) ||
          (tab.status === 'loading' && /^https?:\/\//i.test(tab.pendingUrl || tab.url || ''))
        )
      ) {
        await waitForTabComplete(tab.id, 5000);
        tab = await chrome.tabs.get(tab.id).catch(() => tab);
        await new Promise(r => setTimeout(r, 200));
      }
      if (!tab?.id || isRestrictedUrl(tab.url)) {
        return reply({ ok: false, error: 'Открой обычный сайт (http/https), чтобы агент мог работать со страницей.' });
      }
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        func: domSnapshotFn,
        args: [String(message.goal || '')],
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
        const createdTabIds = [];
        for (let i = 0; i < validUrls.length; i++) {
          try {
            const created = await chrome.tabs.create({
              url: validUrls[i],
              windowId: tab.windowId,
              index: tab.index + 1 + i,
              active: act.background ? false : i === 0,
            });
            if (Number.isInteger(created?.id)) createdTabIds.push(created.id);
            opened++;
          } catch {}
        }
        if (createdTabIds.length > 0) {
          for (const port of standalonePorts) {
            try { port.postMessage({ type: 'agentOpenedTabs', tabIds: createdTabIds, sourceTabId: tab.id }); } catch {}
          }
          if (!act.background) {
            await waitForTabComplete(createdTabIds[0], 5500);
            await new Promise(r => setTimeout(r, 250));
          }
        }
        return reply({ ok: opened > 0, opened, urls: validUrls.slice(0, opened), tabIds: createdTabIds });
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

      const prevUrl = tab.url || '';
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        func: execPageActionFn,
        args: [act],
      });
      if (result?.ok) {
        if (kind === 'type' && act.submit) {
          await waitForPostActionSettle(tab.id, prevUrl, 4500, 1200);
        } else if (kind === 'type' && !act.submit) {
          await new Promise(r => setTimeout(r, 900));
        } else if (kind === 'click') {
          await waitForPostActionSettle(tab.id, prevUrl, 3000, 1300);
          if (result.href && /^https?:\/\//i.test(result.href) && result.href !== prevUrl) {
            const afterTab = await chrome.tabs.get(tab.id).catch(() => null);
            if (afterTab && afterTab.url === prevUrl) {
              const allTabs = await chrome.tabs.query({ windowId: tab.windowId }).catch(() => []);
              const prefix = result.href.slice(0, 40);
              const openedElsewhere = allTabs.some(t => t.id !== tab.id && t.url && t.url.startsWith(prefix));
              if (!openedElsewhere) {
                await chrome.tabs.update(tab.id, { url: result.href });
                await waitForTabComplete(tab.id, 3500);
              }
            }
          }
        }
      }
      reply(result || { ok: false, error: 'Действие не выполнилось.' });
    })().catch(err => reply({ ok: false, error: err?.message || 'Ошибка выполнения действия.' }));
    return true;
  }
  if (message?.type === 'glint-seek-video') {
    (async () => {
      const seconds = Number(message.seconds);
      if (!Number.isFinite(seconds) || seconds < 0) return reply({ ok: false });
      const tab = await getActiveBrowserTab();
      if (!tab?.id || isRestrictedUrl(tab.url)) return reply({ ok: false });
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        func: sec => {
          const v = document.querySelector('video');
          if (!v) return { ok: false };
          v.currentTime = sec;
          if (typeof v.play === 'function') v.play().catch(() => {});
          return { ok: true, currentTime: Math.round(v.currentTime || 0) };
        },
        args: [seconds],
      });
      reply(result || { ok: false });
    })().catch(() => reply({ ok: false }));
    return true;
  }
  if (message?.type === 'glint-asr-list') {
    idbListAsrPacks()
      .then(packs => reply({ ok: true, packs }))
      .catch(() => reply({ ok: false, packs: [] }));
    return true;
  }
  if (message?.type === 'glint-asr-download') {
    const file = String(message.file || '').trim();
    if (!ALLOWED_ASR_PACKS.has(file)) {
      reply({ ok: false, error: 'Неизвестный языковой пакет.' });
      return true;
    }
    (async () => {
      const url = `https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/${file}.gz`;
      const resp = await fetch(url);
      if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);
      const total = Number(resp.headers.get('content-length')) || 0;
      const reader = resp.body.getReader();
      const chunks = [];
      let received = 0;
      let lastBroadcast = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength) {
          chunks.push(value);
          received += value.byteLength;
          const now = Date.now();
          if (now - lastBroadcast >= 120 || received === total) {
            lastBroadcast = now;
            const pct = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 50;
            const payload = {
              type: 'asrDownloadProgress',
              file,
              pct,
              receivedMb: +(received / (1024 * 1024)).toFixed(1),
              totalMb: total > 0 ? +(total / (1024 * 1024)).toFixed(1) : 0,
            };
            for (const port of standalonePorts) {
              try { port.postMessage(payload); } catch {}
            }
            chrome.runtime.sendMessage(payload).catch(() => {});
          }
        }
      }
      const merged = new Uint8Array(received);
      let off = 0;
      for (const ch of chunks) { merged.set(ch, off); off += ch.byteLength; }
      if (merged.length < 2 || merged[0] !== 0x1f || merged[1] !== 0x8b) {
        throw new Error('Повреждённый архив модели.');
      }
      await idbPutAsrPack(file, merged.buffer);
      const packs = await idbListAsrPacks();
      const donePayload = { type: 'asrDownloadProgress', file, pct: 100, receivedMb: +(received / (1024 * 1024)).toFixed(1), totalMb: +(received / (1024 * 1024)).toFixed(1) };
      for (const port of standalonePorts) {
        try { port.postMessage(donePayload); } catch {}
      }
      reply({ ok: true, file, packs });
    })().catch(err => reply({ ok: false, error: err?.message || 'Ошибка загрузки модели.' }));
    return true;
  }
  if (message?.type === 'glint-asr-remove') {
    const file = String(message.file || '').trim();
    if (!ALLOWED_ASR_PACKS.has(file)) {
      reply({ ok: false, error: 'Нельзя удалить этот пакет.' });
      return true;
    }
    idbDeleteAsrPack(file)
      .then(() => idbListAsrPacks())
      .then(packs => reply({ ok: true, packs }))
      .catch(() => reply({ ok: false, error: 'Не удалось удалить пакет.' }));
    return true;
  }
});

const ASR_DB_NAME = 'glint-asr-db';
const ASR_DB_STORE = 'packs';
const ALLOWED_ASR_PACKS = new Set([
  'zh.tzf',
  'fr-de.tzf',
  'en-es-it-pt.tzf',
  'ja.tzf',
  'ko.tzf',
  'tr-az.tzf',
  'pl-cs-sk.tzf',
  'kk-ky.tzf',
  'ar.tzf',
  'nl-sv-no-da-is-af.tzf',
  'bg-sr-hr-bs-sl-mk.tzf',
  'hi-mr-ur.tzf',
  'uz.tzf',
  'be.tzf',
]);

function openAsrDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(ASR_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ASR_DB_STORE)) db.createObjectStore(ASR_DB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('indexedDB open failed'));
  });
}

async function idbListAsrPacks() {
  const db = await openAsrDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(ASR_DB_STORE, 'readonly');
    const req = tx.objectStore(ASR_DB_STORE).getAllKeys();
    req.onsuccess = () => resolve((req.result || []).map(String));
    req.onerror = () => reject(req.error || new Error('indexedDB keys failed'));
  });
}

async function idbPutAsrPack(file, arrayBuf) {
  const db = await openAsrDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(ASR_DB_STORE, 'readwrite');
    tx.objectStore(ASR_DB_STORE).put(arrayBuf, file);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('indexedDB put failed'));
  });
}

async function idbDeleteAsrPack(file) {
  const db = await openAsrDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(ASR_DB_STORE, 'readwrite');
    tx.objectStore(ASR_DB_STORE).delete(file);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('indexedDB delete failed'));
  });
}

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

function waitForPostActionSettle(tabId, prevUrl, timeoutMs = 4500, minIdleMs = 900) {
  return new Promise(resolve => {
    let done = false;
    let sawLoad = false;
    let sawUrl = false;
    let settleTimer = 0;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(hardTimer);
      clearTimeout(idleTimer);
      clearTimeout(settleTimer);
      chrome.tabs.onUpdated.removeListener(onUpd);
      resolve();
    };
    const scheduleSettle = ms => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(finish, ms);
    };
    const onUpd = (id, info) => {
      if (id !== tabId) return;
      if (info.url && info.url !== prevUrl) {
        sawUrl = true;
        clearTimeout(idleTimer);
        if (!sawLoad) scheduleSettle(1300);
      }
      if (info.status === 'loading') {
        sawLoad = true;
        clearTimeout(idleTimer);
        clearTimeout(settleTimer);
      } else if (sawLoad && info.status === 'complete') {
        scheduleSettle(650);
      }
    };
    chrome.tabs.onUpdated.addListener(onUpd);
    const idleTimer = setTimeout(() => {
      if (!sawLoad && !sawUrl) finish();
    }, minIdleMs);
    const hardTimer = setTimeout(finish, timeoutMs);
  });
}

// Self-contained full-page goal-aware DOM element map extractor for GLINT Agent mode
function domSnapshotFn(goal) {
  const isGlintOverlay = n => n?.id === '__glint_spotlight_host' || n?.id === '__glint_cursor_host';
  const queryAllDeep = (root, selector, maxDepth = 5) => {
    const out = [];
    const seenQ = new Set();
    const walk = (node, depth) => {
      if (!node || depth > maxDepth || typeof node.querySelectorAll !== 'function') return;
      for (const el of node.querySelectorAll(selector)) {
        if (!seenQ.has(el)) {
          seenQ.add(el);
          out.push(el);
        }
      }
      if (depth >= maxDepth) return;
      for (const el of node.querySelectorAll('*')) {
        if (el?.shadowRoot && !isGlintOverlay(el)) walk(el.shadowRoot, depth + 1);
      }
    };
    walk(root, 0);
    return out;
  };
  for (const old of queryAllDeep(document, '[data-glint-id]')) {
    old.removeAttribute('data-glint-id');
  }
  const SENSITIVE_RE = /passw|cvv|cvc|card.?num|cc-|otp|pin|secret|token/i;
  const isSensitive = el => {
    if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return false;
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
  const STOP_WORDS = new Set(['как', 'что', 'где', 'кто', 'мне', 'это', 'для', 'или', 'при', 'без', 'под', 'над', 'про', 'покажи', 'открой', 'нажми', 'перейди', 'найди', 'сделай', 'please', 'open', 'show', 'click', 'find', 'the', 'and', 'for']);
  const tokens = [];
  for (const raw of String(goal || '').toLowerCase().split(/[^\p{L}\p{N}_-]+/u)) {
    if (raw.length < 3 || STOP_WORDS.has(raw)) continue;
    tokens.push(raw);
    if (raw.length >= 6) tokens.push(raw.slice(0, 5));
  }
  const uniqueTokens = [...new Set(tokens)];
  const matchScore = text => {
    if (!uniqueTokens.length || !text) return 0;
    const low = text.toLowerCase();
    let hits = 0;
    for (const tok of uniqueTokens) {
      if (low.includes(tok)) hits++;
    }
    return hits * 45;
  };

  const vh = window.innerHeight || 800;
  const vw = window.innerWidth || 1280;
  const sy = window.scrollY || 0;
  const selector = 'input, textarea, select, [role="searchbox"], [role="combobox"], [contenteditable="true"], a[href], nav a, button, [role="button"], [role="link"], [role="tab"], [aria-haspopup], [aria-expanded], [class*="city" i], [class*="region" i], [class*="location" i], tr[role="row"], tr.zA, [data-thread-id], [role="listitem"], [role="option"], [role="menuitem"], [data-legacy-thread-id], summary, h1, h2, h3, h4';
  const inputItems = [];
  const headingItems = [];
  const otherItems = [];
  const seen = new Set();
  const PRICE_RE = /(\d[\d\s\xa0]{1,8}\s*(?:₽|руб\.?|AUD|\$|€))/i;
  const SORT_RE = /популярн|подешевл|дешевл|сортиров|сначала деш|sort by|price.*low/i;
  const isRegionGoal = /регион|город|адрес|region|city|location/i.test(String(goal || ''));
  const modalCandidates = [];
  const modalSeen = new Set();
  const addModalCand = m => {
    if (!m || modalSeen.has(m) || isGlintOverlay(m) || typeof m.getAttribute !== 'function' || !isVisible(m)) return;
    const tag = String(m.tagName || '').toUpperCase();
    if (['HEADER', 'NAV', 'FOOTER', 'HTML', 'BODY'].includes(tag)) return;
    const mr = m.getBoundingClientRect();
    if (mr.width < 180 || mr.height < 100) return;
    const cls = String(m.className || '');
    const cs = getComputedStyle(m);
    const zi = Number(cs.zIndex) || 0;
    const isModalLike = tag === 'DIALOG' || m.getAttribute('role') === 'dialog' || m.getAttribute('aria-modal') === 'true' || /modal|popup|dialog|overlay|drawer/i.test(cls);
    const isFixedLayer = cs.position === 'fixed' && zi >= 50 && mr.width >= 220 && mr.height >= 140;
    if (isModalLike && (cs.position === 'fixed' || cs.position === 'absolute' || zi >= 50 || m.getAttribute('role') === 'dialog' || m.getAttribute('aria-modal') === 'true' || tag === 'DIALOG')) {
      modalSeen.add(m);
      modalCandidates.push(m);
    } else if (isFixedLayer) {
      modalSeen.add(m);
      modalCandidates.push(m);
    }
  };
  for (const m of queryAllDeep(document, '[role="dialog"], [aria-modal="true"], dialog[open], [class*="modal" i], [class*="popup" i], [class*="dialog" i], [class*="overlay" i], [class*="drawer" i]')) {
    addModalCand(m);
  }
  if (document.body?.children) {
    for (const ch of document.body.children) {
      addModalCand(ch);
      if (ch?.children) {
        for (const sub of ch.children) addModalCand(sub);
      }
    }
  }
  const modalRoots = modalCandidates;
  const isInsideModal = n => modalRoots.some(m => m === n || (typeof m.contains === 'function' && m.contains(n)));

  const candidateNodes = [...queryAllDeep(document, selector)];
  if (modalRoots.length > 0) {
    const modalExtraSel = 'a, li, [tabindex], [class*="item" i], [class*="city" i], [class*="suggest" i], [class*="option" i], [class*="result" i]';
    const baseSet = new Set(candidateNodes);
    for (const m of modalRoots) {
      for (const el of queryAllDeep(m, modalExtraSel, 4)) {
        if (baseSet.has(el) || !isVisible(el)) continue;
        const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!txt || txt.length > 140) continue;
        if (typeof el.querySelector === 'function' && el.querySelector('input, textarea, select, button')) continue;
        baseSet.add(el);
        candidateNodes.push(el);
      }
    }
  }

  for (const node of candidateNodes) {
    if (seen.has(node) || isSensitive(node) || !isVisible(node)) continue;
    const r = node.getBoundingClientRect();
    const rawTag = node.tagName.toLowerCase();
    const role = String(node.getAttribute('role') || '').toLowerCase();
    const isGmailRow = Boolean(node.classList?.contains?.('zA') || node.getAttribute('data-thread-id'));
    const isRow = (rawTag === 'tr' && role === 'row') || Boolean(node.getAttribute('data-legacy-thread-id')) || isGmailRow;
    const tag = isRow ? 'row' : rawTag;
    const ariaLabel = String(node.getAttribute('aria-label') || '').trim();
    const textLimit = isRow ? 115 : 100;
    let text = (node.innerText || node.textContent || ariaLabel || node.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, textLimit);
    const placeholder = String(node.getAttribute('placeholder') || '').trim().slice(0, 60);
    const href = rawTag === 'a' && /^https?:\/\//i.test(node.href || '') ? node.href.slice(0, 220) : '';
    const isInput = ['input', 'textarea', 'select'].includes(rawTag) || ['searchbox', 'combobox'].includes(role) || node.getAttribute('contenteditable') === 'true';
    if (isRow && text.length < 4) continue;
    if (!text && !placeholder && !isInput) continue;
    // Enrich product links with nearest card price when the <a> itself only holds the title
    if (rawTag === 'a' && text && !PRICE_RE.test(text)) {
      let p = node.parentElement;
      for (let k = 0; k < 3 && p; k++) {
        if (['ARTICLE', 'LI', 'DIV'].includes(p.tagName)) {
          const pr = p.getBoundingClientRect();
          if (pr.height >= 110 && pr.height <= 620) {
            const pm = PRICE_RE.exec(p.innerText || p.textContent || '');
            if (pm) {
              text = `${text} — ${pm[1].replace(/\s+/g, ' ').trim()}`.slice(0, 130);
              break;
            }
          }
        }
        p = p.parentElement;
      }
    }
    const inView = r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
    const isHeading = /^h[1-4]$/.test(rawTag);
    const inputType = rawTag === 'input' ? String(node.getAttribute('type') || 'text').toLowerCase() : '';
    const isSearchBox = isInput && (inputType === 'search' || role === 'searchbox' || /поиск|найти|search|искать/i.test(text + ' ' + placeholder + ' ' + ariaLabel));
    const isSortControl = !isInput && SORT_RE.test(text + ' ' + ariaLabel);
    const inModal = isInsideModal(node);
    const isHeaderRegionTrigger = isRegionGoal && r.top < 140 && (
      /city|region|location|город|регион/i.test(String(node.className || '') + ' ' + ariaLabel + ' ' + text) ||
      Boolean(node.getAttribute('aria-haspopup'))
    );
    const isInteractive = isInput || isRow || ['a', 'button', 'summary'].includes(rawTag) || ['button', 'link', 'tab', 'listitem', 'option', 'menuitem'].includes(role);
    const kwScore = matchScore(text + ' ' + placeholder + ' ' + ariaLabel + ' ' + href);
    const score =
      kwScore +
      (inModal ? 200 : 0) +
      (isHeaderRegionTrigger ? 90 : 0) +
      (isSearchBox ? 140 : 0) +
      (isSortControl ? 70 : 0) +
      (isRow && kwScore > 0 ? 80 : (isRow ? 20 : 0)) +
      (isHeading ? 15 : 0) +
      (inView ? 10 : 0) +
      (isInteractive ? 5 : 0) +
      (href && !href.includes('#') ? 2 : 0);
    seen.add(node);
    const entry = { node, tag, role, text, href, inputType, placeholder, inView, inModal, y: Math.round(r.top + sy), score };
    if (isInput) inputItems.push(entry);
    else if (isHeading) headingItems.push(entry);
    else otherItems.push(entry);
  }

  inputItems.sort((a, b) => b.score - a.score || a.y - b.y);
  headingItems.sort((a, b) => b.score - a.score || a.y - b.y);
  otherItems.sort((a, b) => b.score - a.score);
  const chosen = [...inputItems.slice(0, 12), ...headingItems.slice(0, 18), ...otherItems.slice(0, 50)].slice(0, 80);

  const elements = chosen.map((c, idx) => {
    const id = idx + 1;
    c.node.setAttribute('data-glint-id', String(id));
    const item = { id, tag: c.tag, text: c.text, inView: c.inView, y: c.y };
    if (c.inModal) item.inModal = true;
    if (c.role) item.role = c.role;
    if (c.href) item.href = c.href;
    if (c.inputType) item.inputType = c.inputType;
    if (c.placeholder) item.placeholder = c.placeholder;
    if ((c.tag === 'input' || c.tag === 'textarea') && typeof c.node.value === 'string' && c.node.value) {
      item.value = c.node.value.slice(0, 60);
    }
    return item;
  });

  const modalTextParts = [];
  const modalSeenTxt = new Set();
  for (const m of modalRoots) {
    const mt = (m.innerText || m.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (!mt || modalSeenTxt.has(mt)) continue;
    modalSeenTxt.add(mt);
    modalTextParts.push(mt);
  }
  const modalText = modalTextParts.join('\n---\n').slice(0, 1800);

  const src = document.querySelector('main, article, [role="main"]') || document.body;
  const baseExcerpt = src
    ? (src.innerText || src.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4500)
    : '';
  const excerpt = modalText ? (`[МОДАЛЬНОЕ ОКНО]\n${modalText}\n\n${baseExcerpt}`).slice(0, 4500) : baseExcerpt;

  const video = (() => {
    const vid = document.querySelector?.('video') || null;
    const ytId = /(?:^|\.)youtube\.com$/i.test(location.hostname)
      ? (/^\/watch/.test(location.pathname)
          ? (new URLSearchParams(location.search).get('v') || '')
          : ((location.pathname.match(/^\/(?:shorts|live)\/([A-Za-z0-9_-]{11})(?:\/|$)/) || [])[1] || ''))
      : '';
    if (!vid && !ytId) return null;
    return {
      platform: ytId ? 'youtube' : 'html5',
      videoId: ytId || '',
      duration: vid && Number.isFinite(vid.duration) && vid.duration > 0 ? Math.round(vid.duration) : 0,
      currentTime: vid && Number.isFinite(vid.currentTime) && vid.currentTime >= 0 ? Math.round(vid.currentTime) : 0,
    };
  })();

  return {
    url: location.href,
    title: (document.title || '').trim().slice(0, 180),
    domain: location.hostname.replace(/^www\./, ''),
    scrollY: Math.round(sy),
    scrollHeight: Math.round(document.documentElement.scrollHeight || 0),
    viewportHeight: Math.round(vh),
    hasModal: modalRoots.length > 0,
    modalText,
    video,
    excerpt,
    elements,
  };
}

// Self-contained animated click cursor + whole-section M3 spotlight highlighter
function execPageActionFn(act) {
  const SPOT_ID = '__glint_spotlight_host';
  const CURSOR_ID = '__glint_cursor_host';
  const SENSITIVE_RE = /passw|cvv|cvc|card.?num|cc-|otp|pin|secret|token/i;
  const isSensitive = el => {
    if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return false;
    const t = String(el.getAttribute('type') || '').toLowerCase();
    if (t === 'password' || t === 'hidden' || t === 'file') return true;
    const meta = [el.name, el.id, el.getAttribute('autocomplete'), el.getAttribute('placeholder'), el.getAttribute('aria-label')].filter(Boolean).join(' ');
    return SENSITIVE_RE.test(meta);
  };
  const removeOverlays = () => {
    document.getElementById(SPOT_ID)?.remove();
    document.getElementById(CURSOR_ID)?.remove();
  };

  const isHeadingTag = n => Boolean(n && /^H[1-6]$/.test(n.tagName));
  const headingLvl = n => (isHeadingTag(n) ? Number(n.tagName[1]) : 99);
  const isVisibleBlock = n => {
    if (!n || n.nodeType !== 1) return false;
    const r = n.getBoundingClientRect();
    if (r.width < 12 || r.height < 8) return false;
    const cs = getComputedStyle(n);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
  };
  const isNextSectionHeading = (n, lvl) => {
    if (isHeadingTag(n) && headingLvl(n) <= lvl) return true;
    const h = n.querySelector?.('h1,h2,h3,h4,h5,h6');
    if (!h || headingLvl(h) > lvl) return false;
    const nt = (n.innerText || '').trim();
    const ht = (h.innerText || '').trim();
    return nt.length <= ht.length + 40;
  };
  const unionRects = rects => {
    const left = Math.min(...rects.map(r => r.left));
    const top = Math.min(...rects.map(r => r.top));
    const right = Math.max(...rects.map(r => r.right));
    const bottom = Math.max(...rects.map(r => r.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  };

  const getSectionRect = el => {
    if (Array.isArray(el)) {
      const alive = el.filter(n => n && n.isConnected);
      if (!alive.length) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
      const all = alive.map(n => getSectionRect(n));
      return unionRects(all);
    }
    let rects = [el.getBoundingClientRect()];
    if (isHeadingTag(el)) {
      const lvl = headingLvl(el);
      const baseTextLen = (el.innerText || '').trim().length;
      let anchor = el;
      for (let i = 0; i < 2; i++) {
        const p = anchor.parentElement;
        if (!p || ['BODY', 'HTML', 'MAIN', 'ARTICLE'].includes(p.tagName)) break;
        if ((p.innerText || '').trim().length <= baseTextLen + 30) anchor = p;
        else break;
      }
      rects = [anchor.getBoundingClientRect()];
      const baseTop = rects[0].top;
      let cur = anchor.nextElementSibling;
      let steps = 0;
      while (cur && steps < 6) {
        if (!isVisibleBlock(cur)) {
          cur = cur.nextElementSibling;
          continue;
        }
        if (isNextSectionHeading(cur, lvl)) break;
        const cr = cur.getBoundingClientRect();
        if (cr.bottom - baseTop > 640) {
          if (rects.length === 1 && cr.height <= 640) {
            rects.push(cr);
            steps++;
          }
          break;
        }
        rects.push(cr);
        steps++;
        if (cur.tagName === 'TABLE' || cur.querySelector?.('table')) break;
        cur = cur.nextElementSibling;
      }
      // Card/container fallback when content is nested beside the heading wrapper
      if (rects.length === 1) {
        let p = anchor.parentElement;
        for (let i = 0; i < 2; i++) {
          if (!p || ['BODY', 'HTML', 'MAIN', 'ARTICLE'].includes(p.tagName)) break;
          const pr = p.getBoundingClientRect();
          const hCount = [...p.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(h => headingLvl(h) <= lvl).length;
          if (pr.height >= rects[0].height + 24 && pr.height <= 640 && pr.width <= (window.innerWidth || 1280) * 0.94 && hCount <= 1) {
            rects = [pr];
            break;
          }
          p = p.parentElement;
        }
      }
    }
    return unionRects(rects);
  };

  const showSectionSpotlight = (elOrList, label, autoHideMs = 9000) => {
    removeOverlays();
    const list = Array.isArray(elOrList) ? elOrList : [elOrList];
    const host = document.createElement('div');
    host.id = SPOT_ID;
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      @keyframes glintPulse {
        0%, 100% { box-shadow: 0 0 0 3px rgba(208,188,255,0.88), 0 0 22px rgba(127,207,255,0.40); }
        50% { box-shadow: 0 0 0 5px rgba(127,207,255,0.92), 0 0 34px rgba(208,188,255,0.62); }
      }
      .ring {
        position: fixed;
        border-radius: 14px;
        background: rgba(208, 188, 255, 0.08);
        border: 2px solid #eaddff;
        animation: glintPulse 1.6s ease-in-out infinite;
        transition: top 0.14s ease, left 0.14s ease, width 0.14s ease, height 0.14s ease;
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
      if (!host.isConnected || !list.some(n => n && n.isConnected)) return;
      const r = getSectionRect(list.length > 1 ? list : list[0]);
      const pad = 6;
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
    let rafId = 0;
    let rafFrames = 0;
    const rafStart = Date.now();
    const rafTrack = () => {
      if (!host.isConnected) return;
      place();
      if (++rafFrames < 48 && Date.now() - rafStart < 750 && typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(rafTrack);
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(rafTrack);
    }
    setTimeout(place, 260);
    setTimeout(place, 520);
    const onScroll = () => place();
    const cleanup = () => {
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('pointerdown', cleanup, true);
      window.removeEventListener('keydown', onKey, true);
      clearTimeout(timer);
      host.remove();
    };
    const onKey = e => { if (e.key === 'Escape') cleanup(); };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('pointerdown', cleanup, true);
    window.addEventListener('keydown', onKey, true);
    const timer = setTimeout(cleanup, autoHideMs);
  };

  const showClickCursor = (el, onClickReady) => {
    removeOverlays();
    const r = el.getBoundingClientRect();
    const cx = Math.max(12, Math.min((window.innerWidth || 1280) - 12, r.left + r.width / 2));
    const cy = Math.max(12, Math.min((window.innerHeight || 800) - 12, r.top + r.height / 2));
    const startX = Math.max(16, Math.min((window.innerWidth || 1280) - 40, cx + 64));
    const startY = Math.max(16, Math.min((window.innerHeight || 800) - 40, cy + 56));

    const host = document.createElement('div');
    host.id = CURSOR_ID;
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      .ptr {
        position: fixed;
        left: ${startX}px;
        top: ${startY}px;
        width: 24px;
        height: 24px;
        transform: translate(-3px, -2px) scale(1);
        filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.45));
        transition: left 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), top 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), transform 0.1s ease, opacity 0.22s ease;
      }
      .ptr.at { left: ${cx}px; top: ${cy}px; }
      .ptr.press { transform: translate(-3px, -2px) scale(0.82); }
      .ptr.fade { opacity: 0; }
      .ripple {
        position: fixed;
        left: ${cx}px;
        top: ${cy}px;
        width: 14px;
        height: 14px;
        margin: -7px 0 0 -7px;
        border-radius: 999px;
        border: 2.5px solid #7fcfff;
        background: rgba(208, 188, 255, 0.32);
        opacity: 0;
        transform: scale(0.5);
        pointer-events: none;
      }
      @keyframes glintRipple {
        0% { opacity: 0.95; transform: scale(0.5); }
        100% { opacity: 0; transform: scale(3.4); }
      }
      .ripple.go { animation: glintRipple 0.42s cubic-bezier(0.2, 0, 0, 1) forwards; }
    `;
    const ripple = document.createElement('div');
    ripple.className = 'ripple';
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'ptr');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M4.5 3.5 18.5 11.2 11.4 13 8.8 20.2 4.5 3.5Z');
    path.setAttribute('fill', '#eaddff');
    path.setAttribute('stroke', '#1d1b20');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    root.append(style, ripple, svg);
    document.documentElement.append(host);

    const cleanup = () => {
      window.removeEventListener('popstate', cleanup);
      window.removeEventListener('hashchange', cleanup);
      document.removeEventListener('turbo:load', cleanup);
      host.remove();
    };
    window.addEventListener('popstate', cleanup);
    window.addEventListener('hashchange', cleanup);
    document.addEventListener('turbo:load', cleanup);

    requestAnimationFrame(() => svg.classList.add('at'));
    setTimeout(() => {
      svg.classList.add('press');
      ripple.classList.add('go');
      onClickReady();
    }, 210);
    setTimeout(() => {
      svg.classList.remove('press');
      svg.classList.add('fade');
    }, 340);
    setTimeout(cleanup, 620);
  };

  const kind = String(act?.action || '');
  if (kind === 'clear_highlight') {
    removeOverlays();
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

  const findByGlintId = id => {
    const sel = `[data-glint-id="${Number(id)}"]`;
    const direct = document.querySelector(sel);
    if (direct) return direct;
    const walk = (root, depth) => {
      if (!root || depth > 5 || typeof root.querySelectorAll !== 'function') return null;
      for (const el of root.querySelectorAll('*')) {
        if (!el?.shadowRoot || el.id === SPOT_ID || el.id === CURSOR_ID) continue;
        const found = el.shadowRoot.querySelector(sel);
        if (found) return found;
        const deeper = walk(el.shadowRoot, depth + 1);
        if (deeper) return deeper;
      }
      return null;
    };
    return walk(document, 0);
  };

  const target = findByGlintId(act.id);
  if (!target) return { ok: false, error: 'Элемент не найден на странице.' };
  const allowSpot = act?.showHighlight !== false;

  if (kind === 'highlight') {
    const multiNodes = Array.isArray(act.ids) && act.ids.length > 1
      ? act.ids.map(n => findByGlintId(n)).filter(Boolean)
      : [];
    const spotTarget = multiNodes.length > 1 ? multiNodes : target;
    const secRect = getSectionRect(spotTarget);
    const vh = window.innerHeight || 800;
    const docTop = (window.scrollY || 0) + secRect.top;
    const desiredTop = secRect.height <= vh * 0.72
      ? Math.min(docTop - Math.round((vh - secRect.height) / 2), docTop - 96)
      : docTop - 104;
    if (typeof window.scrollTo === 'function') {
      window.scrollTo({ top: Math.max(0, Math.round(desiredTop)), behavior: 'smooth' });
    } else if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (allowSpot) showSectionSpotlight(spotTarget, act.label || 'Здесь', 9000);
    return { ok: true, text: (target.innerText || target.textContent || '').trim().slice(0, 80) };
  }

  target.scrollIntoView({ behavior: 'smooth', block: 'center' });

  if (kind === 'click') {
    const isRowTarget = target.tagName === 'TR' || String(target.getAttribute('role') || '').toLowerCase() === 'row';
    const clickTarget = isRowTarget
      ? (target.querySelector?.('[data-thread-id], .bog, .y6, a[href], td:nth-child(4), td:nth-child(5)') || target)
      : target;
    const fireClick = () => {
      if (clickTarget.focus) clickTarget.focus({ preventScroll: true });
      if (isRowTarget && typeof MouseEvent === 'function') {
        for (const evType of ['mousedown', 'mouseup', 'click']) {
          clickTarget.dispatchEvent(new MouseEvent(evType, { bubbles: true, cancelable: true }));
        }
      }
      if (typeof clickTarget.click === 'function') clickTarget.click();
    };
    const text = (target.innerText || target.textContent || target.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const href = clickTarget.tagName === 'A' ? (clickTarget.href || '') : (target.tagName === 'A' ? (target.href || '') : '');
    if (!allowSpot) {
      try {
        fireClick();
        return { ok: true, text, href };
      } catch (e) {
        return { ok: false, error: e?.message || 'Не удалось нажать.' };
      }
    }
    return new Promise(resolve => {
      showClickCursor(clickTarget, () => {
        try {
          fireClick();
          resolve({ ok: true, text, href });
        } catch (e) {
          resolve({ ok: false, error: e?.message || 'Не удалось нажать.' });
        }
      });
    });
  }

  if (kind === 'type') {
    if (isSensitive(target)) return { ok: false, error: 'Поля паролей и карт заблокированы для безопасности.' };
    const val = String(act.text ?? '');
    if (allowSpot) showSectionSpotlight(target, act.label || 'Заполняю поле…', 2400);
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
      const inputEv = typeof InputEvent === 'function'
        ? new InputEvent('input', { bubbles: true, inputType: 'insertText', data: val })
        : new Event('input', { bubbles: true });
      target.dispatchEvent(inputEv);
      target.dispatchEvent(new Event('change', { bubbles: true }));
      if (!act.submit && typeof KeyboardEvent === 'function') {
        target.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
      }
      if (act.submit) {
        for (const evType of ['keydown', 'keypress', 'keyup']) {
          target.dispatchEvent(new KeyboardEvent(evType, {
            key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true,
          }));
        }
        if (target.form) {
          if (typeof target.form.requestSubmit === 'function') target.form.requestSubmit();
          else if (typeof target.form.submit === 'function') target.form.submit();
        } else {
          const scope = target.closest('form, [role="search"], header, div');
          const submitBtn = scope?.querySelector?.('button[type="submit"], button[aria-label*="Найти" i], button[aria-label*="Search" i]');
          if (submitBtn) submitBtn.click();
        }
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
    if (allowSpot) showSectionSpotlight(target, act.label || opt.textContent.trim(), 2400);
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
