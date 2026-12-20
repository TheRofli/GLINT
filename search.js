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
    return {
      mode: 'page',
      title: (document.title || '').trim().slice(0, 180),
      url: location.href,
      domain: location.hostname.replace(/^www\./, ''),
      selection,
      excerpt,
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
      font: 600 13px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
      letter-spacing: -0.01em;
      color: #2b1d52;
      background: #efe8ff;
      border: 1px solid rgba(124, 92, 246, 0.34);
      border-radius: 14px;
      transition:
        border-radius 0.38s linear(0, .02, .07, .15, .25 7.8%, .65 15.5%, .81, .93, 1.015, 1.07 29.9%, 1.09, 1.092 38.3%, 1.015 55.9%, .99 66.2%, 1),
        background-color 0.16s ease,
        border-color 0.16s ease,
        box-shadow 0.2s ease,
        color 0.16s ease;
    }
    button::after {
      content: "";
      position: absolute;
      inset: 0;
      border-radius: inherit;
      background: currentColor;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.15s ease;
    }
    button:hover::after { opacity: 0.08; }
    button:active { border-radius: 8px; }
    button:active::after { opacity: 0.12; }
    button:hover {
      border-radius: 999px;
      border-color: #8b5cf6;
      box-shadow: 0 2px 10px rgba(139, 92, 246, 0.22);
    }
    button[aria-expanded="true"] {
      border-radius: 999px;
      color: #fff;
      background: linear-gradient(135deg, #5b6bff 0%, #8b5cf6 52%, #e048b8 100%);
      border-color: transparent;
      box-shadow: 0 3px 14px rgba(139, 92, 246, 0.34);
    }
    :host([dark]) button {
      color: #e9ddff;
      background: #231d36;
      border-color: rgba(183, 148, 246, 0.36);
    }
    :host([dark]) button:hover {
      border-color: #b794f6;
      box-shadow: 0 2px 14px rgba(139, 92, 246, 0.28);
    }
    :host([dark]) button[aria-expanded="true"] {
      color: #fff;
      background: linear-gradient(135deg, #5b6bff 0%, #8b5cf6 52%, #e048b8 100%);
      border-color: transparent;
    }
    button:focus-visible { outline: 2px solid #b794f6; outline-offset: 2px; }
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
  button.title = 'Открыть / свернуть Vela (Alt+G)';
  button.setAttribute('aria-expanded', 'false');
  const chatDot = document.createElement('span');
  chatDot.className = 'dot';
  button.append(searchIcon('velaMark', 16), document.createTextNode('Vela'), chatDot);
  shadow.append(css, button);

  let current = null;
  let previousQuery = query();
  let savedWidth = DEFAULT_WIDTH;

  chrome.storage.local.get(['panelWidth']).then(res => {
    if (res && res.panelWidth) savedWidth = clampWidth(res.panelWidth);
  }).catch(() => {});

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
      ? `@media(min-width:1040px){ html:root{width:calc(100% - ${w}px)!important;margin-left:0!important;margin-right:auto!important;transition:width .22s cubic-bezier(.05,.7,.1,1)} }`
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

  function hidePanel() {
    if (!current || !current.open) return;
    current.open = false;
    applyLayout(current.width, false);
  }

  function showExisting() {
    if (!current) return;
    current.open = true;
    applyLayout(current.width, true);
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
    frame.title = 'Vela — AI-панель';
    frame.allow = 'clipboard-write';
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
        background: ${isDark() ? '#0e0d14' : '#faf8ff'} !important;
        box-shadow: -8px 0 32px rgba(0, 0, 0, 0.34) !important;
        transform: translateX(100%) !important;
        transition: transform 0.28s cubic-bezier(0.05, 0.7, 0.1, 1) !important;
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
        background: linear-gradient(180deg, #5b6bff, #8b5cf6, #e048b8);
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
    frame.src = chrome.runtime.getURL('panel.html') + '#' + key;
    root.append(frame);
  }

  function togglePanel() {
    if (!current) show();
    else if (current.open) hidePanel();
    else showExisting();
  }

  // Receive toggle commands from toolbar click or global Alt+G shortcut.
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (sender.id === chrome.runtime.id && msg?.type === 'vela-toggle') {
      togglePanel();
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
      sender.url?.split('#')[0] !== chrome.runtime.getURL('panel.html') ||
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

  button.addEventListener('click', event => {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopPropagation();
    togglePanel();
  });

  // Fallback hotkey in case browser command isn't bound yet.
  document.addEventListener('keydown', e => {
    if (!e.isTrusted || e.defaultPrevented) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyG') {
      e.preventDefault();
      togglePanel();
    } else if (e.key === 'Escape' && current && current.open) {
      hidePanel();
    }
  });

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
