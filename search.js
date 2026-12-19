(() => {
  'use strict';
  const google = /(^|\.)google\./.test(location.hostname);
  function query() {
    if (!/^\/search(?:\/|$)/.test(location.pathname)) return '';
    return new URL(location.href).searchParams.get(google ? 'q' : 'text')?.trim() || '';
  }
  const launcher = document.createElement('span');
  const shadow = launcher.attachShadow({mode:'closed'});
  const css = document.createElement('style');
  css.textContent = `
    :host {all:initial;display:inline-flex!important;align-items:center!important;
      margin:0 10px 0 6px!important; flex:none!important;align-self:center!important;
      vertical-align:middle!important;line-height:1!important; pointer-events:auto!important}
    :host([floating]){position:fixed!important;right:18px!important;bottom:22px!important;
      z-index:2147483645!important;filter:drop-shadow(0 3px 8px #0002)}
    button {all:unset;display:inline-flex;box-sizing:border-box;align-items:center;
      height:33px;padding:0 13px;gap:7px;white-space:nowrap;cursor:pointer;
      font:600 14px/1.1 Arial,sans-serif;letter-spacing:-.2px;
      color:#123e3c;background:#e6f8f6;border:1px solid #61bcb1;border-radius:22px;
      transition:background .15s,box-shadow .15s}
    button:hover{background:#d4f4ef}
    :host([dark]) button{color:#f3fffd;background:#103638;border-color:#339b93}
    :host([dark]) button:hover,:host([dark]) button[aria-expanded=true]{background:#175052;border-color:#57d3c4}
    button:focus-visible {outline:3px solid #479fc9;outline-offset:2px}
    svg{color:#0a8275}
    :host([dark]) svg{color:#a7f4e3}
  `;
  const button = document.createElement('button');
  button.type = 'button';
  button.title = 'Спросить ChatGPT в боковой панели';
  button.setAttribute('aria-expanded','false');
  button.append(searchIcon('knot',18),'ChatGPT');
  shadow.append(css,button);
  let current = null;
  let previousQuery = query();

  function isDark() {
    for (const element of [document.body, document.documentElement]) {
      const rgb = getComputedStyle(element).backgroundColor.match(/[\d.]+/g)?.map(Number);
      if (rgb && (rgb.length===3 || rgb[3]>.5)) return rgb[0]*.3+rgb[1]*.6+rgb[2]*.1<140;
    }
    return matchMedia('(prefers-color-scheme: dark)').matches;
  }

  // Insert a separate sibling, never nest a button inside a search link.
  function findNeighbour() {
    const ai = /^(режим ии|ai mode|алиса(?: ai| аи)?|alice ai|нейро)$/i;
    const standard = /^(все|всё|all|поиск|search|картинки|images|видео|video|videos)$/i;
    const options = document.querySelectorAll(
      'a[href], [role=tab], [role=listitem], [role=navigation] button, [aria-current=page], '+
      '.service__name, .HeaderNav-Tab, .navigation__item, .services-navigation__item'
    );
    let best = null, rank = 0;
    for (const el of options) {
      const label = (el.getAttribute('aria-label') || el.textContent).replace(/\s+/g,' ').trim();
      const priority = ai.test(label) ? 3 : standard.test(label) ? 2 : 0;
      if (priority<=rank || el.closest('aside, [role=menu], [role=dialog], footer')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 5 || r.width > 220 || r.height < 8 || r.height>85 ||
          r.top+scrollY > 340 || r.left < 0) continue;
      let item=el;
      for(let depth=0;depth<6 && item.parentElement;depth++,item=item.parentElement) {
        const parent=item.parentElement;
        if(parent === document.body || parent.closest('button,a,[role=tab]')) continue;
        const row = parent.getBoundingClientRect();
        if(row.height>100 || row.width<160 || parent.children.length<2) continue;
        if (item.getBoundingClientRect().width>235) break;
        const adjacent = [...parent.children].some(child=>{
          if(child===item || child===launcher) return false;
          const c=child.getBoundingClientRect();
          return c.width>8 && Math.abs((c.top+c.bottom-r.top-r.bottom)/2)<23 && Math.abs(c.left-r.left)>10;
        });
        if(!adjacent) continue;
        best = {item, before:priority===2 && /^(images|картинки|видео|videos?)$/i.test(label)};
        rank = priority;
        break;
      }
      if(rank===3) return best;
    }
    return best;
  }

  function place() {
    if(!document.body) return;
    const q=query();
    if (q!==previousQuery) {
      previousQuery=q;
      dismiss();
      launcher.remove();
    }
    if (!q) { launcher.remove(); return; }
    launcher.toggleAttribute('dark',isDark());
    if(launcher.isConnected && !launcher.hasAttribute('floating') && launcher.offsetWidth) return;
    const anchor=findNeighbour();
    if(anchor) {
      launcher.removeAttribute('floating');
      anchor.item[anchor.before?'before':'after'](launcher);
    } else {
      launcher.setAttribute('floating','');
      if(!launcher.isConnected) document.body.append(launcher);
    }
  }

  function dismiss() {
    if (!current) return;
    const old=current;
    current=null;
    old.port?.disconnect();
    old.host.remove();
    old.pageStyle.remove();
    button.setAttribute('aria-expanded','false');
    launcher.style.removeProperty('visibility');
  }

  function show() {
    const term = query();
    if (!term) return;
    const key=crypto.randomUUID();
    const host=document.createElement('div');
    const root=host.attachShadow({mode:'closed'});
    const frame=document.createElement('iframe');
    frame.title='ChatGPT рядом с поиском';
    frame.allow='clipboard-write';
    frame.referrerPolicy='no-referrer';
    const panelStyle = document.createElement('style');
    const pageStyle = document.createElement('style');
    const width='clamp(410px, 35vw, 660px)';
    panelStyle.textContent=`
      :host{all:initial!important;display:block!important;position:fixed!important;
        z-index:2147483646!important;inset:0 0 0 auto!important;width:min(100vw,${width})!important;
        background:${isDark()?'#202124':'#fff'}!important;box-shadow:-4px 0 20px #0001!important}
      iframe{display:block;width:100%;height:100%;border:0}
      @media(max-width:700px){:host{width:100vw!important}}
    `;
    pageStyle.textContent=`@media(min-width:1120px){
      html:root{width:calc(100% - ${width})!important;margin-left:0!important;margin-right:auto!important}
    }`;
    root.append(panelStyle);
    document.head.append(pageStyle);
    document.body.append(host);
    current={host,key,term,pageStyle,port:null};
    button.setAttribute('aria-expanded','true');
    if(launcher.hasAttribute('floating')) launcher.style.setProperty('visibility','hidden','important');
    frame.src=chrome.runtime.getURL('panel.html')+'#'+key;
    root.append(frame);
  }

  // Authorize only the iframe created by this trusted click. Keep the two
  // documents directly connected even when the MV3 worker goes idle.
  chrome.runtime.onConnect.addListener(port=>{
    const sender=port.sender;
    if(!current || current.port || port.name!=='panel/'+current.key ||
       sender?.id!==chrome.runtime.id || sender.frameId===0 ||
       sender.url?.split('#')[0]!==chrome.runtime.getURL('panel.html') ||
       current.term!==query()) return port.disconnect();
    current.port=port;
    port.onMessage.addListener(msg=>{
      if(current?.port===port && msg.type==='close') dismiss();
    });
    port.onDisconnect.addListener(()=>{
      void chrome.runtime.lastError;
      if(current?.port===port) dismiss();
    });
    port.postMessage({type:'init',term:current.term,dark:isDark()});
  });

  button.addEventListener('click',event=>{
    if(!event.isTrusted) return;
    event.preventDefault();
    event.stopPropagation();
    if(current) dismiss(); else show();
  });
  document.addEventListener('keydown',e=>{
    if(e.isTrusted && e.key==='Escape' && current && !e.defaultPrevented) dismiss();
  });
  window.addEventListener('pagehide',dismiss);
  let timer=0;
  function refresh() {
    if(timer) return;
    timer=setTimeout(()=>{timer=0;place();},350);
  }
  new MutationObserver(refresh).observe(document.documentElement,{childList:true,subtree:true});
  window.addEventListener('popstate',refresh);
  window.addEventListener('pageshow',refresh);
  window.addEventListener('resize',refresh);
  window.navigation?.addEventListener('navigatesuccess',refresh);
  place();
})();
