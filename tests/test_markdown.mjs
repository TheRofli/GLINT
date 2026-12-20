import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { renderMarkdown, parseInline, parseBlocks, safeUrl } = require('../src/ui/markdown.js');

class FakeNode {
  constructor(tag, text = '') {
    this.tagName = tag.toUpperCase();
    this.localName = tag.toLowerCase();
    this.className = '';
    this.children = [];
    this.attrs = {};
    this.style = {};
    this._text = text;
    this.listeners = {};
    this.classList = {
      add: c => {
        const set = new Set((this.className || '').split(/\s+/).filter(Boolean));
        set.add(c);
        this.className = [...set].join(' ');
      },
      remove: c => {
        this.className = (this.className || '').split(/\s+/).filter(x => x && x !== c).join(' ');
      },
      contains: c => (this.className || '').split(/\s+/).includes(c),
    };
  }
  get textContent() {
    if (this.localName === '#text') return this._text;
    if (this.children.length === 0) return this._text;
    return this.children.map(c => c.textContent).join('');
  }
  set textContent(v) {
    this._text = String(v);
    this.children = [];
  }
  append(...nodes) {
    for (const n of nodes) {
      if (n && n.localName === '#fragment') {
        this.children.push(...n.children);
      } else {
        this.children.push(typeof n === 'string' ? new FakeNode('#text', n) : n);
      }
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(type, fn) { this.listeners[type] = fn; }
}

const fakeDoc = {
  createElement: tag => new FakeNode(tag),
  createTextNode: txt => new FakeNode('#text', txt),
  createDocumentFragment: () => new FakeNode('#fragment'),
};

function findAll(node, pred, acc = []) {
  if (pred(node)) acc.push(node);
  for (const c of node.children || []) findAll(c, pred, acc);
  return acc;
}

// 1. safeUrl rejects XSS vectors
assert.equal(safeUrl('https://omp.sh/'), 'https://omp.sh/');
assert.equal(safeUrl('http://example.com/a?b=1'), 'http://example.com/a?b=1');
assert.equal(safeUrl('javascript:alert(1)'), '');
assert.equal(safeUrl('data:text/html,<script>alert(1)</script>'), '');

// 2. Inline parsing: bold, italic, strike, code, links, XSS
const inline = parseInline('**bold** *it* ~~old~~ `x=1` [ok](https://omp.sh) [bad](javascript:alert(1)) <script>alert(1)</script>');
assert.equal(inline.some(t => t.type === 'bold' && t.value === 'bold'), true);
assert.equal(inline.some(t => t.type === 'italic' && t.value === 'it'), true);
assert.equal(inline.some(t => t.type === 'strike' && t.value === 'old'), true);
assert.equal(inline.some(t => t.type === 'code' && t.value === 'x=1'), true);
assert.equal(inline.some(t => t.type === 'link' && t.href === 'https://omp.sh'), true);
assert.equal(inline.some(t => t.type === 'link' && String(t.href).includes('javascript')), false);

// 3. Full block rendering: heading, blockquote, table, list + task + nested, fenced code
const sample = [
  '# Заголовок',
  '',
  '> Цитата **с жирным**',
  '> вторая строка',
  '',
  '| Модель | Скорость |',
  '| :--- | ---: |',
  '| Claude | 120 tok/s |',
  '| GigaChat | 95 tok/s |',
  '',
  '- [x] Готово',
  '- [ ] В процессе',
  '  - Вложенный пункт',
  '',
  '```python',
  'print("hi")',
  '```',
  '',
  '<script>alert(1)</script>',
].join('\n');

const blocks = parseBlocks(sample);
assert.equal(blocks[0].type, 'heading');
assert.equal(blocks[1].type, 'blockquote');
assert.equal(blocks[2].type, 'table');
assert.equal(blocks[2].rows.length, 2);
assert.equal(blocks[3].type, 'list');
assert.equal(blocks[4].type, 'code');
assert.equal(blocks[4].lang, 'python');
assert.equal(blocks[4].closed, true);

const root = new FakeNode('div');
renderMarkdown(root, sample, { document: fakeDoc });

assert.equal(findAll(root, n => n.localName === 'h1').length, 1);
assert.equal(findAll(root, n => n.localName === 'blockquote').length, 1);
assert.equal(findAll(root, n => n.localName === 'table').length, 1);
assert.equal(findAll(root, n => n.localName === 'th').length, 2);
assert.equal(findAll(root, n => n.localName === 'td').length, 4);
assert.equal(findAll(root, n => n.className.includes('task-box checked')).length, 1);
assert.equal(findAll(root, n => n.className === 'codelang' && n.textContent === 'python').length, 1);
assert.equal(findAll(root, n => n.localName === 'script').length, 0);
assert.equal(root.textContent.includes('<script>alert(1)</script>'), true);

// 4. Streaming unclosed code fence
const streamRoot = new FakeNode('div');
renderMarkdown(streamRoot, 'Вот код:\n```js\nconst a = 1;', { document: fakeDoc, streaming: true });
assert.equal(streamRoot.classList.contains('streaming'), true);
const cb = findAll(streamRoot, n => n.className.includes('codeblock streaming'));
assert.equal(cb.length, 1);
assert.equal(findAll(cb[0], n => n.localName === 'code')[0].textContent, 'const a = 1;');

// 5. Nested formatting inside Markdown link labels (no literal asterisks)
const linkRoot = new FakeNode('div');
renderMarkdown(linkRoot, '[**GLINT** *v1.1*](https://github.com/TheRofli/GLINT)', { document: fakeDoc });
const links = findAll(linkRoot, n => n.localName === 'a');
assert.equal(links.length, 1);
assert.equal(findAll(links[0], n => n.localName === 'strong' && n.textContent === 'GLINT').length, 1);
assert.equal(findAll(links[0], n => n.localName === 'em' && n.textContent === 'v1.1').length, 1);
assert.equal(linkRoot.textContent.includes('**'), false);

// 6. Clickable video timestamp chips ([MM:SS] & [H:MM:SS]) without touching Markdown links
const tsRoot = new FakeNode('div');
renderMarkdown(tsRoot, 'Разбор: [02:15] вступление и [1:05:10] финал, ссылка [01:20](https://youtu.be/abc).', { document: fakeDoc });
const chips = findAll(tsRoot, n => n.localName === 'button' && n.className.includes('tsChip'));
assert.equal(chips.length, 2);
assert.equal(chips[0].attrs['data-seek'], '135');
assert.equal(chips[0].textContent, '▶ 02:15');
assert.equal(chips[1].attrs['data-seek'], '3910');
assert.equal(chips[1].textContent, '▶ 1:05:10');
assert.equal(findAll(tsRoot, n => n.localName === 'a' && n.textContent === '01:20').length, 1);

console.log('PASS: all markdown tests passed');
