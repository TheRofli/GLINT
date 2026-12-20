'use strict';
// Local Material Design 3 vector icons & Vela angular Gemini-violet mark. Zero CDN.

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
  // Angular 4-point faceted Gemini diamond-star matching icon128.png
  if (name === 'velaMark' || name === 'pixelSpark') {
    const { ns, svg } = makeSvg(size, '0 0 24 24');
    const facets = [
      ['12,12 8.9,8.9 12,1.5', '#ffffff'],
      ['12,12 12,1.5 15.1,8.9', '#ede6ff'],
      ['12,12 15.1,8.9 22.5,12', '#d7b8ff'],
      ['12,12 22.5,12 15.1,15.1', '#c78cff'],
      ['12,12 15.1,15.1 12,22.5', '#f472b6'],
      ['12,12 12,22.5 8.9,15.1', '#d8b4fe'],
      ['12,12 8.9,15.1 1.5,12', '#a78bfa'],
      ['12,12 1.5,12 8.9,8.9', '#818cf8'],
    ];
    for (const [points, fill] of facets) {
      const poly = document.createElementNS(ns, 'polygon');
      poly.setAttribute('points', points);
      poly.setAttribute('fill', fill);
      svg.append(poly);
    }
    // Crisp small angular diamond satellite
    const sat = document.createElementNS(ns, 'polygon');
    sat.setAttribute('points', '19.4,2.2 20.1,3.9 21.8,4.6 20.1,5.3 19.4,7 18.7,5.3 17,4.6 18.7,3.9');
    sat.setAttribute('fill', '#f9a8d4');
    svg.append(sat);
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
    check: 'm5 12 5 5L20 7',
    temp: 'M7 3.4A9.2 9.2 0 0 1 11 2.5 M15 3a9 9 0 0 1 4.5 3.6 M21 10.4a9 9 0 0 1-.7 5.5 M18 19a9 9 0 0 1-5.3 2 M9 20.6 3 21l1.2-5 M3 12.5a9 9 0 0 1 1.2-5.2',
    open: 'M14 4h6v6 M20 4 10 14 M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
    close: 'M5.5 5.5 18.5 18.5 M18.5 5.5 5.5 18.5',
    collapse: 'M13 6l6 6-6 6 M5 6l6 6-6 6',
    send: 'M12 20V4m-7 7 7-7 7 7',
    stop: 'M6 6h12v12H6z',
    copy: 'M9 8h10q2 0 2 2v10q0 1-2 1H9q-1 0-1-2V10q0-2 1-2z M4 16q-1 0-1-2V5q0-2 2-2h10q1 0 1 1',
    tick: 'm4 12 5 5L20 6',
    retry: 'M4 10a8 8 0 1 1 1 7 M4 4v6h6',
    clear: 'M12 5v14 M5 12h14',
    plug: 'M12 22v-5 M9 8V2 M15 8V2 M18 8v5a6 6 0 0 1-12 0V8z',
    context: 'M4 6h16 M4 12h16 M4 18h10',
    sun: 'M12 3v2 M12 19v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M3 12h2 M19 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
    auto: 'M12 3a9 9 0 1 0 0 18V3z',
    expand: 'M15 3h6v6 M9 21H3v-6 M21 3l-7 7 M3 21l7-7',
    shrink: 'M4 14h6v6 M20 10h-6V4 M14 10l7-7 M3 21l7-7',
    edit: 'M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
    down: 'M12 5v14 m-6-6 6 6 6-6',
    refresh: 'M21 12a9 9 0 1 1-2.6-6.4 M21 3v6h-6',
  };

  const { ns, svg } = makeSvg(size, '0 0 24 24');
  svg.setAttribute('fill', name === 'stop' ? 'currentColor' : 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', paths[name] || paths.clear);
  svg.append(p);
  return svg;
}

function providerIcon(provider, size = 15) {
  if (provider === 'anthropic') return searchIcon('anthropic', size);
  if (provider === 'gigachat') return searchIcon('gigachat', size);
  return searchIcon('openai', size);
}
