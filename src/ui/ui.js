'use strict';
// Local minimal vector icons & Relay-inspired Material Design 3 GLINT mark. Zero CDN.

function makeSvg(size, viewBox = '0 0 24 24') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  return { ns, svg };
}

function searchIcon(name, size = 18) {
  // Relay-inspired neo-geometric GLINT mark shared with the composer Send button
  if (name === 'glintMark' || name === 'curvedSend' || name === 'weaveMark' || name === 'kiteMark' || name === 'velaMark' || name === 'pixelSpark') {
    const { ns, svg } = makeSvg(size, '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    const p1 = document.createElementNS(ns, 'rect');
    p1.setAttribute('x', '4.2');
    p1.setAttribute('y', '6.2');
    p1.setAttribute('width', '4.6');
    p1.setAttribute('height', '11.6');
    p1.setAttribute('rx', '2.3');
    p1.setAttribute('transform', 'rotate(25 6.5 12)');
    const p2 = document.createElementNS(ns, 'rect');
    p2.setAttribute('x', '10.4');
    p2.setAttribute('y', '6.2');
    p2.setAttribute('width', '4.6');
    p2.setAttribute('height', '11.6');
    p2.setAttribute('rx', '2.3');
    p2.setAttribute('transform', 'rotate(25 12.7 12)');
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', '18.7');
    dot.setAttribute('cy', '11.8');
    dot.setAttribute('r', '2.65');
    svg.append(p1, p2, dot);
    return svg;
  }

  // Animated M3 audio equalizer bars (active voice recording button)
  if (name === 'waveform') {
    const { ns, svg } = makeSvg(size, '0 0 24 24');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.4');
    svg.setAttribute('stroke-linecap', 'round');
    const bars = [[6, 9, 15], [10, 5, 19], [14, 7, 17], [18, 9, 15]];
    bars.forEach(([x, y1, y2], i) => {
      const l = document.createElementNS(ns, 'line');
      l.setAttribute('class', 'eq-bar eq-b' + (i + 1));
      l.setAttribute('x1', String(x));
      l.setAttribute('y1', String(y1));
      l.setAttribute('x2', String(x));
      l.setAttribute('y2', String(y2));
      svg.append(l);
    });
    return svg;
  }

  if (name === 'dots') {
    const { ns, svg } = makeSvg(size, '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    for (const cx of [6, 12, 18]) {
      const c = document.createElementNS(ns, 'circle');
      c.setAttribute('cx', String(cx));
      c.setAttribute('cy', '12');
      c.setAttribute('r', '1.5');
      svg.append(c);
    }
    return svg;
  }

  if (name === 'github') {
    const { ns, svg } = makeSvg(size, '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M12 2.2a9.8 9.8 0 0 0-3.1 19.1c.5.1.7-.2.7-.5v-1.8c-2.7.6-3.3-1.2-3.3-1.2-.4-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.4 1.1 3 .8.1-.6.3-1.1.6-1.3-2.2-.3-4.5-1.1-4.5-4.9 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.6 0 0 .8-.3 2.7 1a9.4 9.4 0 0 1 5 0c1.9-1.3 2.7-1 2.7-1 .5 1.3.2 2.3.1 2.6.6.7 1 1.6 1 2.7 0 3.8-2.3 4.6-4.5 4.9.4.3.7.9.7 1.9v2.8c0 .3.2.6.7.5A9.8 9.8 0 0 0 12 2.2Z');
    svg.append(p);
    return svg;
  }

  if (name === 'gemini') {
    const { ns, svg } = makeSvg(size, '0 0 24 24');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M12 2C12.9 7.6 16.4 11.1 22 12C16.4 12.9 12.9 16.4 12 22C11.1 16.4 7.6 12.9 2 12C7.6 11.1 11.1 7.6 12 2Z');
    p.setAttribute('fill', 'currentColor');
    svg.append(p);
    return svg;
  }

  if (name === 'anthropic') {
    const { ns, svg } = makeSvg(size, '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'square');
    for (const d of ['M12 3v18', 'M3 12h18', 'M5.6 5.6l12.8 12.8', 'M18.4 5.6 5.6 18.4']) {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      svg.append(p);
    }
    return svg;
  }

  if (name === 'gigachat') {
    const { ns, svg } = makeSvg(size, '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.9');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const p1 = document.createElementNS(ns, 'path');
    p1.setAttribute('d', 'M12 3a9 9 0 1 0 8.5 6');
    const p2 = document.createElementNS(ns, 'path');
    p2.setAttribute('d', 'm8 12 3.2 3L20.5 6.5');
    svg.append(p1, p2);
    return svg;
  }

  if (name === 'knot' || name === 'openai') {
    const { ns, svg } = makeSvg(size, '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const seg = 'M12 7.8 7.9 10.2v5.1l4.6 2.7a5.6 5.6 0 0 0 7.7-7.5';
    for (let i = 0; i < 6; i++) {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', seg);
      if (i) p.setAttribute('transform', 'rotate(' + (i * 60) + ' 12 12)');
      svg.append(p);
    }
    return svg;
  }

  const paths = {
    back: 'M19 12H5 M12 19l-7-7 7-7',
    restoreChat: 'M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
    close: 'M6 6 18 18 M18 6 6 18',
    plus: 'M12 5v14 M5 12h14',
    chevronRight: 'm9 6 6 6-6 6',
    stop: 'M7 7h10v10H7z',
    mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z M5 11a7 7 0 0 0 14 0 M12 18v3 M9 21h6',
    copy: 'M9 8h10q2 0 2 2v10q0 1-2 1H9q-1 0-1-2V10q0-2 1-2z M4 16q-1 0-1-2V5q0-2 2-2h10q1 0 1 1',
    tick: 'm4 12 5 5L20 6',
    retry: 'M4 10a8 8 0 1 1 1 7 M4 4v6h6',
    edit: 'M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
    down: 'M12 5v14 m-6-6 6 6 6-6',
    refresh: 'M21 12a9 9 0 1 1-2.6-6.4 M21 3v6h-6',
    globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z M3.6 9h16.8 M3.6 15h16.8 M12 3a14 14 0 0 1 0 18 M12 3a14 14 0 0 0 0 18',
    search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z m5 12 4 4',
    play: 'M7 4v16l13-8Z',
    history: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5 M12 7v5l3 2',
    sliders: 'M4 6h10 M18 6h2 M4 12h4 M12 12h8 M4 18h12 M14 4v4 M8 10v4 M16 16v4',
    trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
    page: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h4',
    sun: 'M12 3v2 M12 19v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M3 12h2 M19 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
    auto: 'M12 3a9 9 0 1 0 0 18V3z',
    expand: 'M15 3h6v6 M9 21H3v-6 M21 3l-7 7 M3 21l7-7',
    shrink: 'M4 14h6v6 M20 10h-6V4 M14 10l7-7 M3 21l7-7',
    image: 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z M20 15l-4.5-4.5L6 20',
    camera: 'M4 8a2 2 0 0 1 2-2h2.2l1.4-2h4.8l1.4 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z M12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
    tabs: 'M5 7h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z M8 4h11a2 2 0 0 1 2 2v9',
    tag: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V4h9l8.6 8.6a2 2 0 0 1 0 .8Z M7.5 8.5h.01',
    cursor: 'm4 4 7 16 2.5-6.5L20 11 4 4Z',
    check: 'm4 12 5 5L20 6',
  };

  const { ns, svg } = makeSvg(size, '0 0 24 24');
  svg.setAttribute('fill', name === 'stop' ? 'currentColor' : 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', name === 'plus' || name === 'chevronRight' ? '1.9' : '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', paths[name] || paths.plus);
  svg.append(p);
  return svg;
}

function providerIcon(provider, size = 15) {
  if (provider === 'anthropic') return searchIcon('anthropic', size);
  if (provider === 'gemini') return searchIcon('gemini', size);
  if (provider === 'gigachat') return searchIcon('gigachat', size);
  return searchIcon('openai', size);
}
