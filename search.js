(() => {
  'use strict';
  const google = /(^|\.)google\./.test(location.hostname);
  const DEFAULT_WIDTH = 460;
  const MIN_WIDTH = 360;
  const MAX_WIDTH = 900;

  function query() {
    if (!/^\/search(?:\/|$)/.test(location.pathname)) return '';
    return new URL(location.href).searchParams.get(google ? 'q' : 'text')?.trim() || '';
  }

  function clampWidth(w) {
    const maxAllowed = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - 260));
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

  // Extract concise organic search snippets (read-only) for optional AI context.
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

  // Launcher button inside closed Shadow DOM (OMP x Yandex pill)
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
      filter: drop-shadow(0 6px 18px rgba(0, 0, 0, 0.25));
    }
    button {
      all: unset;
      display: inline-flex;
      box-sizing: border-box;
      align-items: center;
      height: 32px;
      padding: 0 12px 0 9px;
      gap: 6px;
      white-space: nowrap;
      cursor: pointer;
      font: 650 13px/1 "Segoe UI", system-ui, sans-serif;
      letter-spacing: -0.015em;
      color: #2c1442;
      background: linear-gradient(135deg, #f3ecff 0%, #ffe8f4 100%);
      border: 1px solid rgba(143, 92, 255, 0.45);
      border-radius: 999px;
      box-shadow: 0 1px 0 rgba(255, 255, 255, 0.6) inset;
      transition: transform 0.12s, border-color 0.14s, box-shadow 0.14s, background 0.14s;
    }
    button:hover {
      border-color: #d42d86;
      box-shadow: 0 0 0 3px rgba(212, 45, 134, 0.14);
    }
    button[aria-expanded="true"] {
      color: #fff;
      background: linear-gradient(135deg, #6b38f5 0%, #d42d86 100%);
      border-color: transparent;
      box-shadow: 0 0 0 3px rgba(212, 45, 134, 0.2);
    }
    :host([dark]) button {
      color: #f5f5fa;
      background: linear-gradient(135deg, rgba(24, 18, 40, 0.96) 0%, rgba(36, 14, 30, 0.96) 100%);
      border-color: rgba(240, 82, 165, 0.5);
      box-shadow: 0 0 12px rgba(143, 92, 255, 0.16);
    }
    :host([dark]) button:hover {
      border-color: #f052a5;
      box-shadow: 0 0 0 3px rgba(240, 82, 165, 0.2), 0 0 16px rgba(143, 92, 255, 0.24);
    }
    :host([dark]) button[aria-expanded="true"] {
      color: #fff;
      background: linear-gradient(135deg, #8f5cff 0%, #f052a5 100%);
      border-color: transparent;
    }
    button:focus-visible { outline: 2px solid #6ae0f0; outline-offset: 2px; }
    .dot {
      width: 5px;
      height: 5px;
      border-radius: 1px;
      background: #6ae0f0;
      display: none;
    }
    :host([has-chat]) .dot { display: inline-block; }
  `;
  const button = document.createElement('button');
  button.type = 'button';
  button.title = 'Открыть / свернуть Search AI (Alt+G)';
  button.setAttribute('aria-expanded', 'false');
  const chatDot = document.createElement('span');
  chatDot.className = 'dot';
  button.append(searchIcon('pixelSpark', 15), document.createTextNode('Search AI'), chatDot);
  shadow.append(css, button);

  let current = null;
  let previousQuery = query();
  let savedWidth = DEFAULT_WIDTH;

  chrome.storage.local.get(['panelWidth']).then(res => {
    if (res && res.panelWidth) savedWidth = clampWidth(res.panelWidth);
  }).catch(() => {});

  // Insert as a separate sibling next to search tabs; never nest inside a link.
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
      ? `@media(min-width:1040px){ html:root{width:calc(100% - ${w}px)!important;margin-left:0!important;margin-right:auto!important;transition:width .18s ease} }`
      : '';
    button.setAttribute('aria-expanded', String(open));
    launcher.toggleAttribute('has-chat', true);
    if (launcher.hasAttribute('floating')) {
      launcher.style.setProperty('visibility', open ? 'hidden' : 'visible', 'important');
    }
  }

  function place() {
    if (!document.body) return;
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
    try { current.port?.postMessage({ type: 'shown', dark: isDark() }); } catch {}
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
    const term = query();
    if (!term) return;
    if (current) {
      showExisting();
      return;
    }

    const key = crypto.randomUUID();
    const width = clampWidth(savedWidth);
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    const frame = document.createElement('iframe');
    frame.title = 'Search AI рядом с поиском';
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
        background: ${isDark() ? '#08080c' : '#faf9fc'} !important;
        box-shadow: -8px 0 32px rgba(0, 0, 0, 0.34) !important;
        transform: translateX(100%) !important;
        transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1) !important;
        pointer-events: none !important;
      }
      :host(.open) {
        transform: translateX(0) !important;
        pointer-events: auto !important;
      }
      :host(.resizing) {
        transition: none !important;
      }
      :host(.resizing) iframe {
        pointer-events: none !important;
      }
      iframe {
        display: block;
        width: 100%;
        height: 100%;
        border: 0;
      }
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
        transition: background 0.14s;
      }
      .resize-handle:hover::after,
      :host(.resizing) .resize-handle::after {
        background: linear-gradient(180deg, #8f5cff, #f052a5, #6ae0f0);
      }
      @media (max-width: 700px) {
        :host { width: 100vw !important; }
        .resize-handle { display: none; }
      }
    `;

    // Draggable left-edge resize
    handle.addEventListener('pointerdown', e => {
      if (!e.isTrusted || e.button !== 0) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      host.classList.add('resizing');
      const onMove = ev => {
        const nextW = clampWidth(window.innerWidth - ev.clientX);
        applyLayout(nextW, true);
      };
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
    current = { host, key, term, pageStyle, port: null, open: true, width };

    // Trigger slide-in transition on next frame
    requestAnimationFrame(() => applyLayout(width, true));
    frame.src = chrome.runtime.getURL('panel.html') + '#' + key;
    root.append(frame);
  }

  function togglePanel() {
    if (!query()) return;
    if (!current) show();
    else if (current.open) hidePanel();
    else showExisting();
  }

  // Authorize only the iframe created by this trusted click/shortcut.
  chrome.runtime.onConnect.addListener(port => {
    const sender = port.sender;
    if (
      !current ||
      current.port ||
      port.name !== 'panel/' + current.key ||
      sender?.id !== chrome.runtime.id ||
      sender.frameId === 0 ||
      sender.url?.split('#')[0] !== chrome.runtime.getURL('panel.html') ||
      current.term !== query()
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
        port.postMessage({ type: 'context', results: extractResults() });
      }
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (current?.port === port) dismiss();
    });
    port.postMessage({
      type: 'init',
      term: current.term,
      dark: isDark(),
      engine: google ? 'google' : 'yandex',
      results: extractResults(),
      wide: current.width > 560,
    });
  });

  button.addEventListener('click', event => {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopPropagation();
    togglePanel();
  });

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
})();
