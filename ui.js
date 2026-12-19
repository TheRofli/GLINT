// Local vector icons. No CDN or page styles.
function searchIcon(name, size = 20) {
  const paths = {
    knot: 'M12 7.8 7.9 10.2v5.1l4.6 2.7a5.6 5.6 0 0 0 7.7-7.5',
    temp: 'M7 3.4A9.2 9.2 0 0 1 11 2.5 M15 3a9 9 0 0 1 4.5 3.6 M21 10.4a9 9 0 0 1-.7 5.5 M18 19a9 9 0 0 1-5.3 2 M9 20.6 3 21l1.2-5 M3 12.5a9 9 0 0 1 1.2-5.2',
    open: 'M14 4h6v6 M20 4 10 14 M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
    close: 'M5.5 5.5 18.5 18.5 M18.5 5.5 5.5 18.5',
    send: 'M12 20V4m-7 7 7-7 7 7',
    stop: 'M6 6h12v12H6z',
    copy: 'M9 8h10q2 0 2 2v10q0 1-2 1H9q-1 0-1-2V10q0-2 1-2z M4 16q-1 0-1-2V5q0-2 2-2h10q1 0 1 1',
    tick: 'm4 12 5 5L20 6',
    retry: 'M4 10a8 8 0 1 1 1 7 M4 4v6h6'
  };
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k,v] of Object.entries({viewBox:'0 0 24 24',width:size,height:size,
    'aria-hidden':'true',fill:name==='stop'?'currentColor':'none',stroke:'currentColor',
    'stroke-width':name==='knot'?1.55:1.75,'stroke-linecap':'round','stroke-linejoin':'round'})) {
    svg.setAttribute(k, v);
  }
  for (let i=0; i<(name==='knot'?6:1); i++) {
    const p = document.createElementNS(ns,'path');
    p.setAttribute('d',paths[name]);
    if (i) p.setAttribute('transform','rotate(' + (i*60) + ' 12 12)');
    svg.append(p);
  }
  return svg;
}
