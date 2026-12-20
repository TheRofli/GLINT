import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const workerPath = path.resolve(process.cwd(), 'src/background/worker.js');
const src = fs.readFileSync(workerPath, 'utf8');

function extractFn(name) {
  const marker = `function ${name}(`;
  const start = src.indexOf(marker);
  assert.ok(start >= 0, `Could not find ${marker} in worker.js`);
  let depth = 0;
  let inBrace = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') { depth++; inBrace = true; }
    else if (ch === '}') {
      depth--;
      if (inBrace && depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

const domSnapshotSrc = extractFn('domSnapshotFn');
const execPageActionSrc = extractFn('execPageActionFn');
const pageExtractorSrc = extractFn('pageExtractorFn');

function makeEl(tag, opts = {}) {
  const attrs = { ...(opts.attrs || {}) };
  const rect = opts.rect || { left: 10, top: 10, width: 200, height: 36, right: 210, bottom: 46 };
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    name: attrs.name || '',
    id: attrs.id || '',
    href: opts.href || attrs.href || '',
    src: opts.src || '',
    currentSrc: opts.currentSrc || opts.src || '',
    naturalWidth: opts.naturalWidth ?? 0,
    value: opts.value || '',
    innerText: opts.text || '',
    textContent: opts.text || '',
    parentElement: opts.parentElement || null,
    nextElementSibling: opts.nextElementSibling || null,
    classList: { contains: c => (opts.classes || []).includes(c) },
    isConnected: true,
    children: opts.children || [],
    clicked: 0,
    events: [],
    getAttribute: k => (k in attrs ? attrs[k] : null),
    setAttribute: (k, v) => { attrs[k] = String(v); },
    removeAttribute: k => { delete attrs[k]; },
    getBoundingClientRect: () => ({ ...rect, right: rect.right ?? rect.left + rect.width, bottom: rect.bottom ?? rect.top + rect.height }),
    querySelector: opts.querySelector || (() => null),
    querySelectorAll: opts.querySelectorAll || (() => []),
    scrollIntoView: () => {},
    focus: () => {},
    click: function () { this.clicked++; },
    dispatchEvent: function (ev) { this.events.push(ev?.type || ev); },
    closest: opts.closest || (() => null),
    form: opts.form || null,
  };
  return node;
}

function makeSandbox({ url = 'https://example.com/', nodes = [], byAttr = {}, scripts = [], meta = null, imgs = [] }) {
  const parsedUrl = new URL(url);
  const pathname = parsedUrl.pathname;
  const doc = {
    title: 'Test Page',
    body: {
      innerText: nodes.map(n => n.innerText).filter(Boolean).join('\n'),
      textContent: '',
      querySelectorAll: sel => (sel === 'a[href]' ? nodes.filter(n => n.tagName === 'A') : (sel === 'img' ? imgs : [])),
    },
    documentElement: {
      scrollHeight: 2400,
      append: () => {},
    },
    getElementById: () => null,
    createElement: () => ({
      id: '',
      isConnected: true,
      style: {},
      className: '',
      textContent: '',
      attachShadow: () => ({ append: () => {} }),
      append: () => {},
      remove: () => {},
    }),
    querySelector: sel => {
      if (sel.startsWith('[data-glint-id="')) {
        const id = sel.match(/="(\d+)"/)?.[1];
        return byAttr[id] || nodes.find(n => n.getAttribute('data-glint-id') === id) || null;
      }
      if (sel.includes('og:image')) return meta;
      if (sel === 'main, article, [role="main"]') return doc.body;
      return null;
    },
    querySelectorAll: sel => {
      if (sel === '[data-glint-id]') return nodes.filter(n => n.getAttribute('data-glint-id'));
      if (sel.includes('ld+json')) return scripts;
      return nodes;
    },
  };
  const win = {
    innerHeight: 800,
    innerWidth: 1280,
    scrollY: 0,
    scrollTo: () => {},
    scrollBy: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return vm.createContext({
    document: doc,
    window: win,
    location: { href: url, hostname: parsedUrl.hostname, pathname, search: parsedUrl.search },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', backgroundColor: 'rgb(20, 20, 25)' }),
    Event: class { constructor(type) { this.type = type; } },
    KeyboardEvent: class { constructor(type, opts) { this.type = type; Object.assign(this, opts); } },
    MouseEvent: class { constructor(type, opts) { this.type = type; Object.assign(this, opts); } },
    requestAnimationFrame: cb => cb(),
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    HTMLInputElement: class {},
    HTMLTextAreaElement: class {},
  });
}

// 1) Gmail DOM: search input + clickable tr[role="row"]
{
  const search = makeEl('input', { attrs: { type: 'text', placeholder: 'Поиск в почте' } });
  const cell = makeEl('span', { classes: ['bog'], text: 'Oracle Contract Agreement' });
  const row = makeEl('tr', {
    attrs: { role: 'row', 'data-legacy-thread-id': 'abc123' },
    text: 'Mike, я 2 — Oracle Contract Agreement — 10 дек.',
    querySelector: sel => (sel.includes('.bog') ? cell : null),
  });
  const ctx = makeSandbox({ url: 'https://mail.google.com/mail/u/0/#search/mike', nodes: [row, search] });
  vm.runInContext(`${domSnapshotSrc}\n${execPageActionSrc}`, ctx);
  const snap = ctx.domSnapshotFn('Найди сообщение от Майка про oracle contract');
  assert.ok(snap.elements.some(e => e.tag === 'input' && e.placeholder === 'Поиск в почте'), 'Gmail search input must be included');
  const rowEl = snap.elements.find(e => e.tag === 'row');
  assert.ok(rowEl, 'Gmail tr[role="row"] must be indexed as <row>');
  const res = ctx.execPageActionFn({ action: 'click', id: rowEl.id, showHighlight: false });
  assert.equal(res.ok, true);
  assert.equal(cell.clicked, 1, 'Clicking row must target inner Gmail subject cell');
  assert.ok(cell.events.includes('mousedown') && cell.events.includes('mouseup'), 'Must dispatch mouse events');
}

// 2) Yandex Market homepage DOM: 100 product links + search box + product:null
{
  const links = Array.from({ length: 100 }, (_, i) =>
    makeEl('a', { href: `https://market.yandex.ru/product/${i}`, text: `Товар номер ${i} со скидкой` })
  );
  const search = makeEl('input', { attrs: { type: 'search', placeholder: 'Найти товары' } });
  const bannerImg = makeEl('img', { src: 'https://avatars.mds.yandex.net/banner.jpg', naturalWidth: 640 });
  const ctx = makeSandbox({
    url: 'https://market.yandex.ru/',
    nodes: [...links, search],
    imgs: [bannerImg],
  });
  vm.runInContext(`${domSnapshotSrc}\n${pageExtractorSrc}`, ctx);
  const snap = ctx.domSnapshotFn('Найди ссд м2 990 ево');
  assert.ok(snap.elements.some(e => e.tag === 'input' && e.placeholder === 'Найти товары'), 'Search box must not be evicted by 100 links');
  const extracted = ctx.pageExtractorFn();
  assert.equal(extracted.pageContext.product, null, 'Homepage must NOT be detected as a product card');
}

// 3) GitHub README: .markdown-heading + <markdown-accessiblity-table> union rect
{
  const tableEl = makeEl('markdown-accessiblity-table', {
    rect: { left: 100, top: 250, width: 620, height: 260 },
    text: 'Alt+G | Открыть панель',
  });
  const headingWrap = makeEl('div', {
    classes: ['markdown-heading'],
    rect: { left: 100, top: 200, width: 620, height: 42 },
    text: 'Горячие клавиши',
    nextElementSibling: tableEl,
  });
  const h2 = makeEl('h2', {
    text: 'Горячие клавиши',
    rect: { left: 100, top: 200, width: 240, height: 34 },
    parentElement: headingWrap,
    attrs: { 'data-glint-id': '4' },
  });
  const captured = [];
  const ctx = makeSandbox({ url: 'https://github.com/goryachev-maxim2003/GLINT', nodes: [h2], byAttr: { 4: h2 } });
  ctx.document.createElement = () => {
    const el = {
      id: '',
      isConnected: true,
      style: {},
      className: '',
      textContent: '',
      attachShadow: () => ({ append: (...els) => captured.push(...els) }),
      append: () => {},
      remove: () => {},
    };
    return el;
  };
  vm.runInContext(execPageActionSrc, ctx);
  const res = ctx.execPageActionFn({ action: 'highlight', id: 4, label: 'Горячие клавиши', showHighlight: true });
  assert.equal(res.ok, true);
  const ring = captured.find(e => e.className === 'ring');
  assert.ok(ring, 'Spotlight ring must be created');
  const h = parseFloat(ring.style.height);
  assert.ok(h >= 300, `Expected union height covering heading + table (>=300px), got ${h}px`);
}

// 4) Non-GitHub <section><h3>...</h3><div>...</div></section> fallback union
{
  const h3 = makeEl('h3', {
    text: 'Контакты',
    rect: { left: 40, top: 100, width: 150, height: 30 },
    attrs: { 'data-glint-id': '9' },
  });
  const section = makeEl('section', {
    text: 'Контакты\nТелефон: +7 999 000-00-00',
    rect: { left: 40, top: 96, width: 420, height: 180 },
    querySelectorAll: () => [h3],
  });
  h3.parentElement = section;
  const captured = [];
  const ctx = makeSandbox({ url: 'https://company.example/about', nodes: [h3], byAttr: { 9: h3 } });
  ctx.document.createElement = () => ({
    id: '', isConnected: true, style: {}, className: '', textContent: '',
    attachShadow: () => ({ append: (...els) => captured.push(...els) }),
    append: () => {}, remove: () => {},
  });
  vm.runInContext(execPageActionSrc, ctx);
  ctx.execPageActionFn({ action: 'highlight', id: 9, label: 'Контакты', showHighlight: true });
  const ring = captured.find(e => e.className === 'ring');
  assert.ok(parseFloat(ring.style.height) >= 180, 'Card/section container fallback must highlight full section');
}

// 5) Sensitive input filtering (password / CVV / OTP)
{
  const pwd = makeEl('input', { attrs: { type: 'password', name: 'password', placeholder: 'Пароль' } });
  const cvv = makeEl('input', { attrs: { type: 'text', name: 'card_cvv', placeholder: 'CVV' } });
  const okInput = makeEl('input', { attrs: { type: 'search', placeholder: 'Поиск' } });
  const ctx = makeSandbox({ url: 'https://shop.example/checkout', nodes: [pwd, cvv, okInput], byAttr: { 99: pwd } });
  vm.runInContext(`${domSnapshotSrc}\n${execPageActionSrc}`, ctx);
  const snap = ctx.domSnapshotFn('Заполни форму');
  assert.equal(snap.elements.length, 1, 'Sensitive password/CVV inputs must be excluded');
  assert.equal(snap.elements[0].placeholder, 'Поиск');
  const blocked = ctx.execPageActionFn({ action: 'type', id: 99, text: 'secret', showHighlight: false });
  assert.equal(blocked.ok, false, 'execPageActionFn must hard-block typing into password inputs');
}

// 6) Product card price enrichment + sort button priority
{
  const sortBtn = makeEl('button', { text: 'Популярные', rect: { left: 20, top: 80, width: 120, height: 34 } });
  const link = makeEl('a', { href: 'https://market.yandex.ru/product/990', text: 'Samsung 990 EVO 2TB' });
  const card = makeEl('article', { text: 'Samsung 990 EVO 2TB 31 372 ₽', rect: { left: 10, top: 140, width: 220, height: 320 } });
  link.parentElement = card;
  const ctx = makeSandbox({ url: 'https://market.yandex.ru/search?text=ssd', nodes: [sortBtn, link] });
  vm.runInContext(domSnapshotSrc, ctx);
  const snap = ctx.domSnapshotFn('найди самый дешевый SSD Samsung');
  assert.ok(snap.elements.some(e => e.tag === 'button' && e.text === 'Популярные'), 'Sort button must be prioritized');
  const enriched = snap.elements.find(e => e.tag === 'a');
  assert.ok(enriched && enriched.text.includes('31 372 ₽'), `Expected price attached to product link, got: ${enriched?.text}`);
}

// 7) YouTube video chapters & captionUrl extraction
{
  const chTime = { textContent: '02:15' };
  const chTitle = { textContent: 'Обзор физики' };
  const chItem = { querySelector: sel => (sel === '#time' ? chTime : chTitle) };
  const vid = { duration: 2145, currentTime: 10, textTracks: [] };
  const ytScript = {
    textContent: 'var x = {"captionTracks":[{"languageCode":"ru","baseUrl":"https://www.youtube.com/api/timedtext?v=abc12345678\\u0026lang=ru"}]};',
  };
  const ctx = makeSandbox({ url: 'https://www.youtube.com/watch?v=abc12345678', nodes: [] });
  const origQS = ctx.document.querySelector;
  const origQSA = ctx.document.querySelectorAll;
  ctx.document.querySelector = sel => (sel === 'video' ? vid : origQS(sel));
  ctx.document.querySelectorAll = sel => {
    if (sel === 'ytd-macro-markers-list-item-renderer') return [chItem];
    if (sel === 'script') return [ytScript];
    return origQSA(sel);
  };
  vm.runInContext(pageExtractorSrc, ctx);
  const out = ctx.pageExtractorFn();
  assert.ok(out.pageContext.video, 'Video metadata must be extracted on YouTube');
  assert.equal(out.pageContext.video.platform, 'youtube');
  assert.equal(out.pageContext.video.duration, 2145);
  assert.equal(out.pageContext.video.videoId, 'abc12345678');
  assert.equal(out.pageContext.video.chapters[0].seconds, 135);
  assert.equal(out.pageContext.video.captionUrl, 'https://www.youtube.com/api/timedtext?v=abc12345678&lang=ru');
}

// 8) Modal dialog (+200) and header city/region trigger (+90) priority
{
  const bgLinks = Array.from({ length: 60 }, (_, i) =>
    makeEl('a', { href: `https://dns-shop.ru/item/${i}`, text: `Товар ${i}`, rect: { left: 20, top: 300 + i * 10, width: 120, height: 24 } })
  );
  const cityBtn = makeEl('button', {
    text: 'Москва',
    attrs: { class: 'city-select__text', 'aria-haspopup': 'true' },
    rect: { left: 40, top: 12, width: 90, height: 28 },
  });
  cityBtn.className = 'city-select__text';
  const modalInput = makeEl('input', {
    attrs: { type: 'text', placeholder: 'Найти город' },
    rect: { left: 300, top: 240, width: 280, height: 36 },
  });
  const modalDialog = makeEl('div', {
    attrs: { role: 'dialog', 'aria-modal': 'true' },
    rect: { left: 260, top: 160, width: 520, height: 380 },
    text: 'Ваш город',
  });
  modalDialog.className = 'modal-dialog';
  modalDialog.contains = n => n === modalInput;
  const ctx = makeSandbox({ url: 'https://www.dns-shop.ru/shops/moscow/', nodes: [...bgLinks, cityBtn, modalInput] });
  const origQSA = ctx.document.querySelectorAll;
  ctx.document.querySelectorAll = sel => {
    if (sel.includes('[role="dialog"]')) return [modalDialog];
    return origQSA(sel);
  };
  ctx.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1', position: 'fixed', zIndex: '1000', backgroundColor: 'rgb(255,255,255)' });
  vm.runInContext(domSnapshotSrc, ctx);
  const snap = ctx.domSnapshotFn('Поменяй регион на Череповец');
  assert.ok(snap.elements.some(e => e.placeholder === 'Найти город'), 'Modal city input must be included');
  assert.ok(snap.elements.some(e => e.tag === 'button' && e.text === 'Москва'), 'Header city trigger must be prioritized for region goals');
}

// 9) Active modal ("Ваш город") exposes hasModal, modalText, inModal tag, and Vue <a> city pills without href
{
  const bgBtn = makeEl('button', {
    text: 'Фильтр',
    rect: { left: 20, top: 300, width: 100, height: 32 },
  });
  const modalInput = makeEl('input', {
    attrs: { type: 'text', placeholder: 'Найти город' },
    rect: { left: 300, top: 240, width: 280, height: 36 },
  });
  const cityPill = makeEl('a', {
    text: 'Череповец',
    attrs: { class: 'city-bubble' },
    rect: { left: 320, top: 300, width: 110, height: 30 },
  });
  cityPill.className = 'city-bubble';
  const modalDialog = makeEl('div', {
    attrs: { role: 'dialog', 'aria-modal': 'true' },
    rect: { left: 260, top: 160, width: 520, height: 380 },
    text: 'Ваш город\nНайти город\nМосква Череповец',
  });
  modalDialog.className = 'modal-dialog';
  modalDialog.contains = n => n === modalInput || n === cityPill;
  modalDialog.querySelectorAll = sel => (sel.includes('city') ? [cityPill] : []);

  const ctx = makeSandbox({ url: 'https://www.dns-shop.ru/shops/moscow/', nodes: [bgBtn, modalInput] });
  const origQSA = ctx.document.querySelectorAll;
  ctx.document.querySelectorAll = sel => {
    if (sel.includes('[role="dialog"]')) return [modalDialog];
    return origQSA(sel);
  };
  ctx.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1', position: 'fixed', zIndex: '1000', backgroundColor: 'rgb(255,255,255)' });
  vm.runInContext(domSnapshotSrc, ctx);
  const snap = ctx.domSnapshotFn('Поменяй регион на Череповец');
  assert.equal(snap.hasModal, true, 'hasModal must be true when dialog is visible');
  assert.ok(snap.modalText.includes('Ваш город'), `Expected modalText to include dialog title, got: ${snap.modalText}`);
  const inp = snap.elements.find(e => e.placeholder === 'Найти город');
  const pill = snap.elements.find(e => e.text === 'Череповец');
  assert.ok(inp && inp.inModal === true, 'Modal input must have inModal: true');
  assert.ok(pill && pill.inModal === true, 'Vue <a> city pill without href inside modal must be captured with inModal: true');
  const pillIdx = snap.elements.indexOf(pill);
  const bgIdx = snap.elements.findIndex(e => e.text === 'Фильтр');
  assert.ok(bgIdx === -1 || pillIdx < bgIdx, 'Modal city pill must rank ahead of background page controls');
}

// 10) Highlight scrolls tall sections to top margin (~docTop - 104) and centers short sections
{
  const makeScrollSandbox = (sectionTop, listHeight) => {
    const h2 = makeEl('h2', { text: 'Что умеет', rect: { left: 40, top: sectionTop, width: 320, height: 32 } });
    const list = makeEl('ul', { text: 'Пункт 1', rect: { left: 40, top: sectionTop + 40, width: 520, height: listHeight } });
    h2.nextElementSibling = list;
    const ctx = makeSandbox({ url: 'https://github.com/TheRofli/GLINT', nodes: [] });
    ctx.window.innerHeight = 800;
    ctx.window.scrollY = 200;
    const scrolls = [];
    ctx.window.scrollTo = opts => scrolls.push(opts);
    const origQS = ctx.document.querySelector;
    ctx.document.querySelector = sel => (sel === '[data-glint-id="7"]' ? h2 : origQS(sel));
    let usedScrollIntoView = false;
    h2.scrollIntoView = () => { usedScrollIntoView = true; };
    vm.runInContext(execPageActionSrc, ctx);
    const res = ctx.execPageActionFn({ action: 'highlight', id: 7, label: 'Что умеет', showHighlight: false });
    return { res, scrolls, usedScrollIntoView };
  };

  // Tall section: height = 40 + 580 = 620 > 800 * 0.72 (576) -> align top near docTop - 104 = (200 + 900) - 104 = 996
  const tall = makeScrollSandbox(900, 580);
  assert.equal(tall.res.ok, true);
  assert.equal(tall.usedScrollIntoView, false, 'Highlight should use section-aware window.scrollTo instead of scrollIntoView');
  assert.equal(tall.scrolls.length, 1);
  assert.equal(tall.scrolls[0].top, 996, `Expected tall section scroll top 996, got ${tall.scrolls[0].top}`);

  // Short section: height = 40 + 160 = 200 <= 576 -> center vertically: docTop=1100, (800-200)/2=300 -> 800
  const short = makeScrollSandbox(900, 160);
  assert.equal(short.res.ok, true);
  assert.equal(short.scrolls[0].top, 800, `Expected short section centered scroll top 800, got ${short.scrolls[0].top}`);
}

console.log('PASS: all 10 DOM agent tests passed');
