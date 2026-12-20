(() => {
  'use strict';
  if (window.__velaContentLoaded) return;
  window.__velaContentLoaded = true;

  const google = /(^|\.)google\./.test(location.hostname);
  const yandex = /(^|\.)(ya|yandex)\./.test(location.hostname);
  const isSearchPage = () => (google || yandex) && /^\/search(?:\/|$)/.test(location.pathname);

  const DEFAULT_WIDTH = 460;
  const MIN_WIDTH = 360;
  const MAX_WIDTH = 920;

  function query() {
    if (!isSearchPage()) return '';
    return new URL(location.href).searchParams.get(google ? 'q' : 'text')?.trim() || '';
  }

  function clampWidth(w) {
    const maxAllowed = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - 240));
    const n = Number(w);
    if (!Number.isFinite(n)) return Math.min(DEFAULT_WIDTH, maxAllowed);
    return Math.round(Math.max(MIN_WIDTH, Math.min(maxAllowed, n)));
  }

  function isDark() {
    for (const element of [document.body, document.documentElement]) {
      if (!element) continue;
      const rgb = getComputedStyle(element).backgroundColor.match(/[\d.]+/g)?.map(Number);
      if (rgb && (rgb.length === 3 || rgb[3] > 0.5)) return rgb[0] * 0.3 + rgb[1] * 0.6 + rgb[2] * 0.1 < 140;
    }
    return matchMedia('(prefers-color-scheme: dark)').matches;
  }

  // Extract concise organic search snippets (read-only) for search pages.
  function extractResults() {
    const out = [];
    const seen = new Set();
    const containers = google
      ? document.querySelectorAll('#rso .g, #rso [data-snf], #search .MjjYud')
      : document.querySelectorAll('.serp-item, li.serp-item');

    for (const node of containers) {
      if (out.length >= 6) break;
      const heading = node.querySelector('h3, h2, .OrganicTitle-LinkText');
      const link = heading?.closest('a[href]') || node.querySelector('a[href^="http"]');
      if (!heading || !link) continue;
      const url = link.href || '';
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
      const title = heading.textContent.replace(/\s+/g, ' ').trim().slice(0, 140);
      if (!title) continue;
      const snippetEl = node.querySelector('.VwiC3b, [data-sncf], .OrganicTextContentSpan, .TextContainer, .organic__text');
      const snippet = (snippetEl?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 260);
      seen.add(url);
      let domain = '';
      try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch {}
      out.push({ title, snippet, url, domain });
    }
    return out;
  }

  // Extract clean page context for non-search websites (e.g. fab.com, docs, articles).
  function extractPageContext() {
    const selection = (window.getSelection?.()?.toString() || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
    const source = document.querySelector('main, article, [role="main"]') || document.body;
    let excerpt = '';
    if (source) {
      excerpt = (source.innerText || source.textContent || '')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, 3500);
    }
    const links = [];
    const seenLinks = new Set();
    if (source) {
      for (const a of source.querySelectorAll('a[href]')) {
        if (links.length >= 25) break;
        const href = a.href || '';
        if (!/^https?:\/\//i.test(href) || seenLinks.has(href)) continue;
        const text = (a.innerText || a.textContent || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 90);
        if (text.length < 3) continue;
        seenLinks.add(href);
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
      if (!out.image && source) {
        for (const img of source.querySelectorAll('img')) {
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
      title: (document.title || '').trim().slice(0, 180),
      url: location.href,
      domain: location.hostname.replace(/^www\./, ''),
      selection,
      excerpt,
      links,
      product,
    };
  }

  // M3 Expressive Extended-FAB launcher (shown only on Google/Yandex search pages).
  const launcher = document.createElement('span');
  const shadow = launcher.attachShadow({ mode: 'closed' });
  const css = document.createElement('style');
  css.textContent = `
    :host {
      all: initial;
      display: inline-flex !important;
      align-items: center !important;
      margin: 0 8px 0 6px !important;
      flex: none !important;
      align-self: center !important;
      vertical-align: middle !important;
      line-height: 1 !important;
      pointer-events: auto !important;
    }
    :host([floating]) {
      position: fixed !important;
      right: 18px !important;
      bottom: 22px !important;
      z-index: 2147483645 !important;
      filter: drop-shadow(0 6px 18px rgba(45, 22, 92, 0.28));
    }
    button {
      all: unset;
      position: relative;
      overflow: hidden;
      display: inline-flex;
      box-sizing: border-box;
      align-items: center;
      height: 34px;
      padding: 0 13px 0 10px;
      gap: 7px;
      white-space: nowrap;
      cursor: pointer;
      font: 550 13px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
      letter-spacing: -0.01em;
      color: #21005d;
      background: #eaddff;
      border: 1px solid rgba(103, 80, 164, 0.25);
      border-radius: 999px;
      transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
    }
    button:hover { background: #d0bcff; }
    button:active { opacity: 0.88; }
    button[aria-expanded="true"] { color: #21005d; background: #d0bcff; border-color: transparent; }
    :host([dark]) button {
      color: #eaddff;
      background: #2b2930;
      border-color: rgba(208, 188, 255, 0.24);
    }
    :host([dark]) button:hover { background: #36343b; border-color: rgba(208, 188, 255, 0.44); }
    :host([dark]) button[aria-expanded="true"] { color: #381e72; background: #d0bcff; border-color: transparent; }
    svg { color: #d0bcff; flex: none; }
    button[aria-expanded="true"] svg { color: #381e72; }
    button:focus-visible { outline: 2px solid #d0bcff; outline-offset: 2px; }
    .dot {
      width: 5px;
      height: 5px;
      border-radius: 999px;
      background: #67e8f9;
      display: none;
    }
    :host([has-chat]) .dot { display: inline-block; }
  `;
  const button = document.createElement('button');
  button.type = 'button';
  button.title = 'Открыть / свернуть GLINT (Alt+G)';
  button.setAttribute('aria-expanded', 'false');
  const chatDot = document.createElement('span');
  chatDot.className = 'dot';
  button.append(searchIcon('glintMark', 16), document.createTextNode('GLINT'), chatDot);
  shadow.append(css, button);

  let current = null;
  let previousQuery = query();
  let savedWidth = DEFAULT_WIDTH;
  let displayMode = 'sidepanel';

  chrome.storage.local.get(['panelWidth', 'displayMode']).then(res => {
    if (res && res.panelWidth) savedWidth = clampWidth(res.panelWidth);
    if (res && ['sidepanel', 'overlay', 'window'].includes(res.displayMode)) displayMode = res.displayMode;
  }).catch(() => {});

  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.displayMode && ['sidepanel', 'overlay', 'window'].includes(changes.displayMode.newValue)) {
      displayMode = changes.displayMode.newValue;
    }
    if (changes.panelWidth && changes.panelWidth.newValue) {
      savedWidth = clampWidth(changes.panelWidth.newValue);
    }
  });

  function findNeighbour() {
    const ai = /^(режим ии|ai mode|алиса(?: ai| аи)?|alice ai|нейро)$/i;
    const standard = /^(все|всё|all|поиск|search|картинки|images|видео|video|videos)$/i;
    const options = document.querySelectorAll(
      'a[href], [role=tab], [role=listitem], [role=navigation] button, [aria-current=page], ' +
      '.service__name, .HeaderNav-Tab, .navigation__item, .services-navigation__item'
    );
    let best = null;
    let rank = 0;
    for (const el of options) {
      const label = (el.getAttribute('aria-label') || el.textContent).replace(/\s+/g, ' ').trim();
      const priority = ai.test(label) ? 3 : standard.test(label) ? 2 : 0;
      if (priority <= rank || el.closest('aside, [role=menu], [role=dialog], footer')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 5 || r.width > 220 || r.height < 8 || r.height > 85 || r.top + scrollY > 340 || r.left < 0) continue;
      let item = el;
      for (let depth = 0; depth < 6 && item.parentElement; depth++, item = item.parentElement) {
        const parent = item.parentElement;
        if (parent === document.body || parent.closest('button,a,[role=tab]')) continue;
        const row = parent.getBoundingClientRect();
        if (row.height > 100 || row.width < 160 || parent.children.length < 2) continue;
        if (item.getBoundingClientRect().width > 235) break;
        const adjacent = [...parent.children].some(child => {
          if (child === item || child === launcher) return false;
          const c = child.getBoundingClientRect();
          return c.width > 8 && Math.abs((c.top + c.bottom - r.top - r.bottom) / 2) < 23 && Math.abs(c.left - r.left) > 10;
        });
        if (!adjacent) continue;
        best = { item, before: priority === 2 && /^(images|картинки|видео|videos?)$/i.test(label) };
        rank = priority;
        break;
      }
      if (rank === 3) return best;
    }
    return best;
  }

  function applyLayout(widthPx, open) {
    if (!current) return;
    const w = clampWidth(widthPx);
    current.width = w;
    current.host.style.setProperty('--panel-w', w + 'px');
    current.host.classList.toggle('open', open);
    current.pageStyle.textContent = open
      ? `@media(min-width:1040px){ html:root{width:calc(100% - ${w}px)!important;margin-left:0!important;margin-right:auto!important;overflow-x:hidden!important} body{max-width:100%!important;overflow-x:hidden!important} }`
      : '';
    button.setAttribute('aria-expanded', String(open));
    launcher.toggleAttribute('has-chat', true);
    if (launcher.hasAttribute('floating')) {
      launcher.style.setProperty('visibility', open ? 'hidden' : 'visible', 'important');
    }
  }

  function place() {
    if (!document.body) return;
    if (!isSearchPage()) {
      launcher.remove();
      return;
    }
    const q = query();
    if (q !== previousQuery) {
      previousQuery = q;
      dismiss();
      launcher.remove();
    }
    if (!q) {
      launcher.remove();
      return;
    }
    launcher.toggleAttribute('dark', isDark());
    if (launcher.isConnected && !launcher.hasAttribute('floating') && launcher.offsetWidth) return;
    const anchor = findNeighbour();
    if (anchor) {
      launcher.removeAttribute('floating');
      launcher.style.removeProperty('visibility');
      anchor.item[anchor.before ? 'before' : 'after'](launcher);
    } else {
      launcher.setAttribute('floating', '');
      if (!launcher.isConnected) document.body.append(launcher);
    }
  }

  function notifyGlobalState(open) {
    try { chrome.runtime.sendMessage({ type: 'glint-panel-state', open: !!open }).catch(() => {}); } catch {}
  }

  function hidePanel(notifyGlobal = true) {
    if (!current || !current.open) {
      if (notifyGlobal) notifyGlobalState(false);
      return;
    }
    current.open = false;
    applyLayout(current.width, false);
    if (notifyGlobal) notifyGlobalState(false);
  }

  function showExisting(notifyGlobal = false) {
    if (!current) return;
    current.open = true;
    applyLayout(current.width, true);
    if (notifyGlobal) notifyGlobalState(true);
    try {
      current.port?.postMessage({
        type: 'shown',
        dark: isDark(),
        mode: current.mode,
        results: current.mode === 'search' ? extractResults() : undefined,
        pageContext: current.mode === 'page' ? extractPageContext() : undefined,
      });
    } catch {}
  }

  function dismiss() {
    if (!current) return;
    const old = current;
    current = null;
    old.port?.disconnect();
    old.host.remove();
    old.pageStyle.remove();
    button.setAttribute('aria-expanded', 'false');
    launcher.removeAttribute('has-chat');
    launcher.style.removeProperty('visibility');
  }

  function show() {
    if (current) {
      showExisting();
      return;
    }
    const term = query();
    const mode = term ? 'search' : 'page';
    const key = crypto.randomUUID();
    const width = clampWidth(savedWidth);
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    const frame = document.createElement('iframe');
    frame.title = 'GLINT — AI-панель';
    frame.allow = 'clipboard-write; microphone';
    frame.referrerPolicy = 'no-referrer';

    const handle = document.createElement('div');
    handle.className = 'resize-handle';
    handle.title = 'Потяни, чтобы изменить ширину';

    const panelStyle = document.createElement('style');
    const pageStyle = document.createElement('style');
    panelStyle.textContent = `
      :host {
        all: initial !important;
        --panel-w: ${width}px;
        display: block !important;
        position: fixed !important;
        z-index: 2147483646 !important;
        inset: 0 0 0 auto !important;
        width: min(100vw, var(--panel-w)) !important;
        background: ${isDark() ? '#141218' : '#fef7ff'} !important;
        box-shadow: -4px 0 24px rgba(0, 0, 0, 0.28) !important;
        transform: translateX(100%) !important;
        will-change: transform !important;
        transition: transform 0.22s cubic-bezier(0.2, 0, 0, 1) !important;
        pointer-events: none !important;
      }
      :host(.open) {
        transform: translateX(0) !important;
        pointer-events: auto !important;
      }
      :host(.resizing) { transition: none !important; }
      :host(.resizing) iframe { pointer-events: none !important; }
      iframe { display: block; width: 100%; height: 100%; border: 0; }
      .resize-handle {
        position: absolute;
        inset: 0 auto 0 -4px;
        width: 8px;
        cursor: ew-resize;
        z-index: 5;
        background: transparent;
      }
      .resize-handle::after {
        content: "";
        position: absolute;
        inset: 0 3px;
        width: 2px;
        background: transparent;
        transition: background 0.15s ease;
      }
      .resize-handle:hover::after,
      :host(.resizing) .resize-handle::after {
        background: rgba(208, 188, 255, 0.55);
      }
      @media (max-width: 700px) {
        :host { width: 100vw !important; }
        .resize-handle { display: none; }
      }
    `;

    handle.addEventListener('pointerdown', e => {
      if (!e.isTrusted || e.button !== 0) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      host.classList.add('resizing');
      const onMove = ev => applyLayout(clampWidth(window.innerWidth - ev.clientX), true);
      const onUp = () => {
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
        host.classList.remove('resizing');
        if (current) {
          savedWidth = current.width;
          chrome.storage.local.set({ panelWidth: savedWidth }).catch(() => {});
        }
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onUp);
    });

    root.append(panelStyle, handle);
    document.head.append(pageStyle);
    document.body.append(host);
    current = { host, key, term, mode, pageStyle, port: null, open: true, width };

    requestAnimationFrame(() => applyLayout(width, true));
    frame.src = chrome.runtime.getURL('src/ui/panel.html') + '#' + key;
    root.append(frame);
  }

  function togglePanel() {
    if (!current) { show(); notifyGlobalState(true); }
    else if (current.open) hidePanel(true);
    else showExisting(true);
  }

  function pushLiveContext() {
    if (!current?.port || !current.open) return;
    try {
      if (current.mode === 'search') {
        current.port.postMessage({ type: 'context', mode: 'search', results: extractResults() });
      } else {
        current.port.postMessage({ type: 'context', mode: 'page', pageContext: extractPageContext() });
      }
    } catch {}
  }

  // Receive persistent open/close & toggle commands from background worker.
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (sender.id !== chrome.runtime.id || !msg) return;
    if (msg.type === 'vela-toggle') {
      togglePanel();
    } else if (msg.type === 'glint-set-open') {
      if (msg.open) {
        if (!current) show();
        else if (!current.open) showExisting(false);
        else pushLiveContext();
      } else {
        hidePanel(false);
      }
    }
  });

  // Authorize only the iframe created by this session.
  chrome.runtime.onConnect.addListener(port => {
    const sender = port.sender;
    const validSearch = current?.mode !== 'search' || current.term === query();
    if (
      !current ||
      current.port ||
      port.name !== 'panel/' + current.key ||
      sender?.id !== chrome.runtime.id ||
      sender.frameId === 0 ||
      sender.url?.split('#')[0] !== chrome.runtime.getURL('src/ui/panel.html') ||
      !validSearch
    ) {
      return port.disconnect();
    }
    current.port = port;
    port.onMessage.addListener(msg => {
      if (current?.port !== port || !msg) return;
      if (msg.type === 'hide') hidePanel();
      else if (msg.type === 'close') dismiss();
      else if (msg.type === 'toggleWidth') {
        const wide = clampWidth(Math.min(720, Math.round(window.innerWidth * 0.5)));
        const next = current.width > 560 ? DEFAULT_WIDTH : wide;
        savedWidth = clampWidth(next);
        applyLayout(savedWidth, current.open);
        chrome.storage.local.set({ panelWidth: savedWidth }).catch(() => {});
        port.postMessage({ type: 'widthChanged', wide: savedWidth > 560 });
      } else if (msg.type === 'getContext') {
        if (current.mode === 'search') {
          port.postMessage({ type: 'context', mode: 'search', results: extractResults() });
        } else {
          port.postMessage({ type: 'context', mode: 'page', pageContext: extractPageContext() });
        }
      }
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (current?.port === port) dismiss();
    });
    port.postMessage({
      type: 'init',
      mode: current.mode,
      term: current.term,
      dark: isDark(),
      engine: google ? 'google' : 'yandex',
      results: current.mode === 'search' ? extractResults() : [],
      pageContext: current.mode === 'page' ? extractPageContext() : null,
      wide: current.width > 560,
    });
  });

  function openSearchOrToggle() {
    if (displayMode !== 'overlay' && isSearchPage()) {
      try {
        chrome.runtime.sendMessage({
          type: 'glint-open-search',
          term: query(),
          engine: google ? 'google' : 'yandex',
          results: extractResults(),
          dark: isDark(),
        }, res => {
          if (chrome.runtime.lastError || !res?.handled) togglePanel();
        });
        return;
      } catch {}
    }
    togglePanel();
  }

  button.addEventListener('click', event => {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopPropagation();
    openSearchOrToggle();
  });

  // Fallback hotkey in case browser command isn't bound yet.
  document.addEventListener('keydown', e => {
    if (!e.isTrusted || e.defaultPrevented) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyG') {
      e.preventDefault();
      openSearchOrToggle();
    } else if (e.key === 'Escape' && current && current.open) {
      hidePanel();
    }
  });

  // Update attached page context automatically on SPA route changes & tab visibility
  let lastSeenUrl = location.href;
  function checkSpaUrl() {
    if (location.href !== lastSeenUrl) {
      lastSeenUrl = location.href;
      setTimeout(pushLiveContext, 250);
    }
  }
  window.addEventListener('popstate', checkSpaUrl);
  window.addEventListener('hashchange', checkSpaUrl);
  window.navigation?.addEventListener('navigatesuccess', checkSpaUrl);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pushLiveContext(); });
  window.addEventListener('pagehide', dismiss);

  if (isSearchPage()) {
    let timer = 0;
    function refresh() {
      if (timer) return;
      timer = setTimeout(() => {
        timer = 0;
        place();
        if (current && current.open) applyLayout(current.width, true);
      }, 320);
    }
    new MutationObserver(refresh).observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('popstate', refresh);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('resize', refresh);
    window.navigation?.addEventListener('navigatesuccess', refresh);
    place();
  }
})();
