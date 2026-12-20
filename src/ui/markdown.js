'use strict';
// Zero-dependency, XSS-safe DOM-only Markdown renderer with live streaming support.
// Never uses innerHTML or allows non-http(s) URLs.

(function (global) {
  function safeUrl(url) {
    if (typeof url !== 'string') return '';
    const trimmed = url.trim();
    return /^https?:\/\/[^\s<>"]+$/i.test(trimmed) ? trimmed : '';
  }

  function makeEl(doc, tag, cls, text) {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function parseTimestampSec(str) {
    const parts = String(str || '').split(':').map(n => Number(n));
    if (parts.some(n => !Number.isFinite(n) || n < 0)) return -1;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return -1;
  }

  function parseInline(str) {
    const tokens = [];
    const rx = /(`([^`\n]+)`|\[([^\]\n]{1,250})\]\(([^\s)]+)\)|\[(\d{1,2}:\d{2}(?::\d{2})?)\](?!\()|\*\*\*([^*\n]+)\*\*\*|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\*([^*\n]+)\*|_([^_\n]+)_)/g;
    let pos = 0;
    for (const m of String(str || '').matchAll(rx)) {
      if (m.index > pos) tokens.push({ type: 'text', value: str.slice(pos, m.index) });
      if (m[2] !== undefined) {
        tokens.push({ type: 'code', value: m[2] });
      } else if (m[3] !== undefined) {
        const href = safeUrl(m[4]);
        if (href) {
          tokens.push({ type: 'link', label: m[3], href });
        } else {
          tokens.push({ type: 'text', value: m[0] });
        }
      } else if (m[5] !== undefined) {
        const sec = parseTimestampSec(m[5]);
        if (sec >= 0) tokens.push({ type: 'timestamp', label: m[5], seconds: sec });
        else tokens.push({ type: 'text', value: m[0] });
      } else if (m[6] !== undefined) {
        tokens.push({ type: 'bolditalic', value: m[6] });
      } else if (m[7] !== undefined) {
        tokens.push({ type: 'bold', value: m[7] });
      } else if (m[8] !== undefined) {
        tokens.push({ type: 'strike', value: m[8] });
      } else if (m[9] !== undefined || m[10] !== undefined) {
        tokens.push({ type: 'italic', value: m[9] !== undefined ? m[9] : m[10] });
      }
      pos = m.index + m[0].length;
    }
    if (pos < str.length) tokens.push({ type: 'text', value: str.slice(pos) });
    return tokens;
  }

  function appendInline(doc, parent, str, inLink = false) {
    for (const tok of parseInline(str)) {
      if (tok.type === 'text') {
        parent.append(doc.createTextNode(tok.value));
      } else if (tok.type === 'code') {
        parent.append(makeEl(doc, 'code', '', tok.value));
      } else if (tok.type === 'link') {
        if (inLink) {
          parent.append(doc.createTextNode(tok.label));
        } else {
          const a = makeEl(doc, 'a');
          a.href = tok.href;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          appendInline(doc, a, tok.label, true);
          parent.append(a);
        }
      } else if (tok.type === 'timestamp') {
        const btn = makeEl(doc, 'button', 'tsChip', '▶ ' + tok.label);
        btn.type = 'button';
        btn.setAttribute('data-seek', String(tok.seconds));
        btn.title = 'Перемотать видео на ' + tok.label;
        parent.append(btn);
      } else if (tok.type === 'bolditalic') {
        const s = makeEl(doc, 'strong');
        const e = makeEl(doc, 'em');
        appendInline(doc, e, tok.value, inLink);
        s.append(e);
        parent.append(s);
      } else if (tok.type === 'bold') {
        const s = makeEl(doc, 'strong');
        appendInline(doc, s, tok.value, inLink);
        parent.append(s);
      } else if (tok.type === 'italic') {
        const e = makeEl(doc, 'em');
        appendInline(doc, e, tok.value, inLink);
        parent.append(e);
      } else if (tok.type === 'strike') {
        const d = makeEl(doc, 'del');
        appendInline(doc, d, tok.value, inLink);
        parent.append(d);
      }
    }
  }

  function splitTableRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map(cell => cell.trim());
  }

  function isTableSeparator(line) {
    const trimmed = line.trim();
    if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
    const cells = splitTableRow(trimmed);
    return cells.length >= 1 && cells.every(c => /^:?-{2,}:?$/.test(c));
  }

  function parseAlign(cell) {
    const c = cell.trim();
    if (c.startsWith(':') && c.endsWith(':')) return 'center';
    if (c.endsWith(':')) return 'right';
    return '';
  }

  function parseBlocks(rawText) {
    const lines = String(rawText || '').split(/\r?\n/);
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code block (supports unclosed fence while streaming)
      const fence = /^(`{3,}|~{3,})\s*([^\s`~]*)\s*$/.exec(line);
      if (fence) {
        const marker = fence[1];
        const lang = fence[2] || '';
        const codeLines = [];
        i++;
        let closed = false;
        while (i < lines.length) {
          if (new RegExp('^' + marker[0] + '{' + marker.length + ',}\\s*$').test(lines[i])) {
            closed = true;
            i++;
            break;
          }
          codeLines.push(lines[i]);
          i++;
        }
        blocks.push({ type: 'code', lang, code: codeLines.join('\n'), closed });
        continue;
      }

      // Blank line
      if (!line.trim()) {
        i++;
        continue;
      }

      // Heading
      const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
      if (heading) {
        blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] });
        i++;
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:---+|===+|\*\*\*+|___+)\s*$/.test(line)) {
        blocks.push({ type: 'hr' });
        i++;
        continue;
      }

      // Blockquote (group consecutive > lines)
      if (/^\s*>\s?/.test(line)) {
        const qLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          qLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        blocks.push({ type: 'blockquote', lines: qLines });
        continue;
      }

      // Table (header + separator + rows)
      if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
        const headers = splitTableRow(line);
        const aligns = splitTableRow(lines[i + 1]).map(parseAlign);
        const rows = [];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        blocks.push({ type: 'table', headers, aligns, rows });
        continue;
      }

      // List item (unordered, ordered, task checkbox, indentation depth)
      const listMatch = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line);
      if (listMatch) {
        const items = [];
        while (i < lines.length) {
          const lm = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(lines[i]);
          if (!lm) break;
          const indent = lm[1].replace(/\t/g, '  ').length;
          const depth = Math.min(2, Math.floor(indent / 2));
          const ordered = Boolean(lm[3]);
          let text = lm[4];
          let task = null;
          const tm = /^\[([ xX])\]\s+(.*)$/.exec(text);
          if (tm && !ordered) {
            task = tm[1].toLowerCase() === 'x';
            text = tm[2];
          }
          items.push({ depth, ordered, text, task });
          i++;
        }
        blocks.push({ type: 'list', items });
        continue;
      }

      // Paragraph (accumulate until blank or block starter)
      const pLines = [];
      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim()) break;
        if (/^(`{3,}|~{3,})/.test(cur)) break;
        if (/^(#{1,6})\s+/.test(cur)) break;
        if (/^\s*(?:---+|===+|\*\*\*+|___+)\s*$/.test(cur)) break;
        if (/^\s*>\s?/.test(cur)) break;
        if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(cur)) break;
        if (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) break;
        pLines.push(cur);
        i++;
      }
      blocks.push({ type: 'paragraph', lines: pLines });
    }

    return blocks;
  }

  function buildList(doc, items) {
    const rootTag = items[0] && items[0].ordered ? 'ol' : 'ul';
    const rootList = makeEl(doc, rootTag);
    const stack = [{ depth: 0, list: rootList, lastLi: null }];

    for (const item of items) {
      const targetTag = item.ordered ? 'ol' : 'ul';
      if (item.depth > stack[stack.length - 1].depth && stack[stack.length - 1].lastLi) {
        const nested = makeEl(doc, targetTag);
        stack[stack.length - 1].lastLi.append(nested);
        stack.push({ depth: item.depth, list: nested, lastLi: null });
      } else {
        while (stack.length > 1 && stack[stack.length - 1].depth > item.depth) {
          stack.pop();
        }
      }
      let current = stack[stack.length - 1];
      if (current.depth === 0 && current.list.localName !== targetTag && current.list.tagName.toLowerCase() !== targetTag) {
        // Handled by caller when splitting sibling list types; safe guard here
      }
      const li = makeEl(doc, 'li', item.task !== null ? 'task-item' : '');
      if (item.task !== null) {
        const box = makeEl(doc, 'span', item.task ? 'task-box checked' : 'task-box', item.task ? '✓' : '');
        box.setAttribute('aria-hidden', 'true');
        li.append(box);
      }
      appendInline(doc, li, item.text);
      current.list.append(li);
      current.lastLi = li;
    }
    return rootList;
  }

  function renderCodeBlock(doc, block, options) {
    const wrap = makeEl(doc, 'div', block.closed ? 'codeblock' : 'codeblock streaming');
    const bar = makeEl(doc, 'div', 'codebar');
    bar.append(makeEl(doc, 'span', 'codelang', block.lang || 'text'));

    const copyBtn = makeEl(doc, 'button', 'codecopy', 'Копировать');
    copyBtn.type = 'button';
    if (options && typeof options.makeCopyIcon === 'function') {
      copyBtn.replaceChildren(options.makeCopyIcon('copy'), doc.createTextNode('Копировать'));
    }
    copyBtn.addEventListener('click', async e => {
      if (e && e.isTrusted === false) return;
      try {
        if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
          await global.navigator.clipboard.writeText(block.code);
        }
        if (options && typeof options.makeCopyIcon === 'function') {
          copyBtn.replaceChildren(options.makeCopyIcon('tick'), doc.createTextNode('Скопировано'));
          setTimeout(() => {
            copyBtn.replaceChildren(options.makeCopyIcon('copy'), doc.createTextNode('Копировать'));
          }, 1500);
        } else {
          copyBtn.textContent = 'Скопировано';
          setTimeout(() => { copyBtn.textContent = 'Копировать'; }, 1500);
        }
      } catch {
        copyBtn.textContent = 'Ctrl+C';
      }
    });
    bar.append(copyBtn);

    const pre = makeEl(doc, 'pre');
    const code = makeEl(doc, 'code', block.lang ? 'lang-' + block.lang : '', block.code);
    pre.append(code);
    wrap.append(bar, pre);
    return wrap;
  }

  function renderMarkdown(parent, rawText, options) {
    const doc = (options && options.document) || parent.ownerDocument || global.document;
    const frag = doc.createDocumentFragment();
    const blocks = parseBlocks(rawText);

    for (const block of blocks) {
      if (block.type === 'code') {
        frag.append(renderCodeBlock(doc, block, options));
      } else if (block.type === 'heading') {
        const h = makeEl(doc, 'h' + block.level);
        appendInline(doc, h, block.text);
        frag.append(h);
      } else if (block.type === 'hr') {
        frag.append(makeEl(doc, 'hr'));
      } else if (block.type === 'blockquote') {
        const bq = makeEl(doc, 'blockquote');
        block.lines.forEach((ln, idx) => {
          if (idx > 0) bq.append(makeEl(doc, 'br'));
          appendInline(doc, bq, ln);
        });
        frag.append(bq);
      } else if (block.type === 'table') {
        const wrap = makeEl(doc, 'div', 'tablewrap');
        const table = makeEl(doc, 'table');
        const thead = makeEl(doc, 'thead');
        const hr = makeEl(doc, 'tr');
        block.headers.forEach((cell, idx) => {
          const th = makeEl(doc, 'th');
          if (block.aligns[idx]) th.style.textAlign = block.aligns[idx];
          appendInline(doc, th, cell);
          hr.append(th);
        });
        thead.append(hr);
        const tbody = makeEl(doc, 'tbody');
        block.rows.forEach(row => {
          const tr = makeEl(doc, 'tr');
          block.headers.forEach((_, idx) => {
            const td = makeEl(doc, 'td');
            if (block.aligns[idx]) td.style.textAlign = block.aligns[idx];
            appendInline(doc, td, row[idx] !== undefined ? row[idx] : '');
            tr.append(td);
          });
          tbody.append(tr);
        });
        table.append(thead, tbody);
        wrap.append(table);
        frag.append(wrap);
      } else if (block.type === 'list') {
        // Group consecutive top-level items with same ordered/unordered kind
        let chunk = [];
        for (const item of block.items) {
          if (item.depth === 0 && chunk.length > 0 && chunk[0].ordered !== item.ordered) {
            frag.append(buildList(doc, chunk));
            chunk = [];
          }
          chunk.push(item);
        }
        if (chunk.length) frag.append(buildList(doc, chunk));
      } else if (block.type === 'paragraph') {
        const p = makeEl(doc, 'p');
        block.lines.forEach((ln, idx) => {
          if (idx > 0) p.append(makeEl(doc, 'br'));
          appendInline(doc, p, ln);
        });
        frag.append(p);
      }
    }

    if (options && options.streaming && blocks.length) {
      // Visual cursor injected via CSS class on container rather than fragile DOM node inside code
      parent.classList.add('streaming');
    } else {
      parent.classList.remove('streaming');
    }

    parent.replaceChildren(frag);
  }

  global.renderMarkdown = renderMarkdown;
  global.markdownUtils = { renderMarkdown, parseInline, parseBlocks, safeUrl };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { renderMarkdown, parseInline, parseBlocks, safeUrl };
  }
})(typeof window !== 'undefined' ? window : globalThis);
