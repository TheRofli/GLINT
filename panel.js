'use strict';
const $ = selector => document.querySelector(selector);
const model=$('#model'), effort=$('#effort'), thread=$('#thread'), main=$('main');
const input=$('textarea'), send=$('#send'), settings=$('#settings'), card=$('#problem');
const statusBox=$('#status');
const host='local.search_gpt.panel';
const labels={none:'None',minimal:'Minimal',low:'Low',medium:'Medium',high:'High',xhigh:'Extra High',max:'Max','':'Авто'};
let source, wire, busy='', connection='', models=[], pending='', history=[], draft=null, active=false;
let initialized=false, restore='', nextRetry=null;
const el=(tag,cls,text)=>{
  const n=document.createElement(tag);
  if(cls) n.className=cls;
  if(text!==undefined) n.textContent=text;
  return n;
};
$('.brand').prepend(searchIcon('knot',28));
$('#mode').prepend(searchIcon('temp',18));
$('#close').append(searchIcon('close'));
function button(parent,label,fn,icon) {
  const b=el('button','',label);
  if(icon) b.prepend(searchIcon(icon,18));
  b.onclick=e=>{if(e.isTrusted) fn(b)};
  parent.append(b);
  return b;
}
function inline(parent, str) {
  // Plain text plus a small Markdown subset. Never insert model HTML or auto-load remote media.
  const rx=/(\*\*([^*\n]+)\*\*|`([^`\n]+)`|\[([^\]\n]{1,250})\]\((https?:\/\/[^\s)]+)\))/g;
  let pos=0;
  for(const m of str.matchAll(rx)){
    parent.append(str.slice(pos,m.index));
    if(m[2]) parent.append(el('strong','',m[2]));
    else if(m[3]) parent.append(el('code','',m[3]));
    else {
      const a=el('a','',m[4]);
      a.href=m[5]; a.target='_blank'; a.rel='noopener noreferrer'; parent.append(a);
    }
    pos=m.index+m[0].length;
  }
  parent.append(str.slice(pos));
}
function render(parent,str) {
  const root=document.createDocumentFragment();
  let list,code,para;
  for(const line of str.split(/\r?\n/)){
    if(line.startsWith('```')){
      list=para=null;
      if(code) {code=null;continue}
      const pre=el('pre');code=el('code');pre.append(code);root.append(pre);continue;
    }
    if(code){code.append(line+'\n');continue}
    const item=/^\s*(?:([-*+])|\d+[.)])\s+(.*)/.exec(line);
    if(item) {
      para=null;
      const tag=item[1]?'ul':'ol';
      if(list?.localName!==tag){list=el(tag);root.append(list)}
      const li=el('li');inline(li,item[2]);list.append(li);continue;
    }
    list=null;
    const h=/^(#{1,6})\s+(.+)/.exec(line);
    if(!line.trim() || h || /^---+$/.test(line)) {
      para=null;
      if(h){const heading=el('h'+h[1].length);inline(heading,h[2]);root.append(heading)}
      else if(line) root.append(el('hr'));
    } else {
      if(!para){para=el('p');root.append(para)} else para.append(el('br'));
      inline(para,line);
    }
  }
  parent.replaceChildren(root);
}
function bottom(){main.scrollTop=main.scrollHeight}
function showMenu(open) {
  settings.hidden=!open;
  $('#account').setAttribute('aria-expanded',String(open));
}
function status(text='') {
  statusBox.hidden=!text;
  statusBox.textContent=text;
}
function sync() {
  const generating=busy==='ask';
  const canSend=active && !busy && !pending;
  const title=generating?'Остановить':'Отправить';
  input.disabled=!canSend;
  send.disabled=!generating && !(canSend && input.value.trim());
  if(send.title!==title){
    send.title=title;send.setAttribute('aria-label',title);
    send.replaceChildren(searchIcon(generating?'stop':'send',generating?16:21));
  }
  model.disabled=!!busy;
  effort.disabled=!!busy || effort.options.length<2;
  $('#logout').disabled=!!busy;
  if(nextRetry) nextRetry.disabled=!canSend;
}
function notice(title,text,actions=[],usage=false) {
  status(); card.hidden=false;
  $('#problem strong').textContent=title;
  $('#problem p').textContent=text;
  const actionsEl=$('#problem div');actionsEl.replaceChildren();
  actions.forEach(([label,fn,icon],i)=>{
    const b=button(actionsEl,label,fn,icon);
    if(!i) b.id='inspect';
  });
  if(usage) actionsEl.append($('#usage a').cloneNode(true));
  sync();bottom();
}
function resetAccount(){
  active=false;connection='';models=[];
  for(const id of ['#account','#usage','#options']) $(id).hidden=true;
  $('#email').textContent='';showMenu(false);sync();
}
function signIn(text) {
  resetAccount();
  notice('Подключи свой ChatGPT',text||'Войди через OpenAI и разреши использовать свой тариф. Вкладка понадобится только для входа. Вопрос пока не отправлен.',
    [['Продолжить с ChatGPT',()=>run('login'),'knot']]);
}
function fillLevels() {
  const selected=models[model.selectedIndex];
  const values=selected.levels;
  effort.replaceChildren(...values.map(e=>new Option(labels[e]||e,e)),new Option('Авто',''));
  effort.value=values.includes('low')?'low':(values.includes('medium')?'medium':'');
  effort.title=values.length?'Уровень для следующего ответа':'Модель сама выбирает уровень';
  model.title=selected.label;
  sync();
}
function confirmSend(){
  notice('Используется твой тариф ChatGPT',
    'Ответы расходуют лимит подписки. Его можно проверить в настройках ChatGPT. Выбери модель и уровень сверху.',
    [['Отправить вопрос',async()=>{
      await chrome.storage.local.set({welcomed:true});
      if(!busy && pending) ask();
    }]],true);
}
async function ready(msg,op) {
  if(connection && msg.connection!==connection && history.length) return fail('changed');
  connection=msg.connection;
  models=msg.models;
  $('#email').textContent=msg.account;
  const prefs=await chrome.storage.local.get(['model','welcomed']);
  model.replaceChildren(...models.map(m=>new Option(m.label,m.id)));
  model.value=(models.find(m=>m.id===prefs.model) || models.find(m=>m.levels.includes('low')) || models[0]).id;
  $('#account').hidden=$('#usage').hidden=$('#options').hidden=false;
  fillLevels();
  active=true;busy='';sync();
  status();card.hidden=true;
  if(!pending) return;
  if(!prefs.welcomed) return confirmSend();
  if(op==='status' && !history.length && !restore) return ask();
  notice('Всё готово','Можно отправить вопрос с выбранными настройками.',[['Отправить вопрос',ask]]);
}
function finishDraft(complete) {
  if(!draft) return;
  const d=draft;draft=null;
  if(!d.text) { d.meta.remove();d.answer.remove();return }
  d.answer.style.whiteSpace="";
  render(d.answer,d.text);
  if(complete){
    history.push({role:'user',content:pending},{role:'assistant',content:d.text});
    pending='';
  } else d.meta.append(' · прервано');
  const tools=el('div','replyTools');
  button(tools,'',async b=>{
    try {
      await navigator.clipboard.writeText(d.text);
      b.replaceChildren(searchIcon('tick',17));
      setTimeout(()=>b.replaceChildren(searchIcon('copy',17)),1600);
    } catch {b.textContent='Выдели текст и нажми Ctrl+C'}
  },'copy').title='Копировать ответ';
  if(complete){
    nextRetry=button(tools,'Ещё раз',()=>{
      if(!active || busy || pending) return;
      pending=history[history.length-2].content;
      history.splice(-2);
      d.meta.remove();d.answer.remove();tools.remove();nextRetry=null;
      ask();
    },'retry');
    nextRetry.title='Запросить новый ответ с текущими настройками';
  }
  thread.append(tools);
}
function ask() {
  if(!pending || !active || busy) return;
  if(nextRetry) {nextRetry.remove();nextRetry=null}
  const meta=el('div','meta',models[model.selectedIndex].label+' · '+labels[effort.value]);
  meta.prepend(searchIcon('knot',17));
  const answer=el('div','answer');
  thread.append(meta,answer);
  draft={meta,answer,text:''};
  run('ask',{connection,model:model.value,effort:effort.value,input:[...history,{role:'user',content:pending}]});
}
function submit() {
  if(busy==='ask') return stop();
  if(!active || busy || pending || !input.value.trim()) return;
  pending=input.value.trim();input.value='';resize();
  thread.append(el('div','question',pending));ask();
}

const reasons={
  bridge:'Не удалось запустить модуль Windows. Проверь установку модуля и перезагрузи расширение.',
  lost:'Модуль Windows завершился без ответа. Обнови расширение и проверь установку.',
  changed:'В другой вкладке сменился аккаунт. Закрой панель и начни новый диалог.',
  identity:'Не удалось подтвердить аккаунт. Повтори вход с тем же аккаунтом.',
  plan:'При входе разреши приложению использовать свой тариф ChatGPT.',
  denied:'OpenAI не разрешил доступ. Проверь доступность функции для аккаунта и сети.',
  login:'Подтверди вход ещё раз, чтобы продолжить.',
  cancelled:'Вход отменён. Вопрос не отправлен.',
  expired:'Время входа истекло. Попробуй ещё раз.',
  busy:'В другой панели уже идёт вход. Заверши его и обнови подключение.',
  storage:'Не удалось открыть защищённые данные входа в Windows.',
  limit:'Достигнут лимит тарифа. Проверь доступное использование в настройках ChatGPT.',
  unavailable:'Использование тарифа сейчас недоступно. Проверь настройки ChatGPT.',
  rate:'Слишком много запросов. Подожди немного перед следующей попыткой.',
  network:'Не удалось связаться с OpenAI. Проверь соединение и доступ к сети.',
  server:'OpenAI временно недоступен. Попробуй позже.',
  model:'Модель недоступна. Выбери другую модель или обнови список.',
  empty:'OpenAI не вернул доступных моделей. Проверь разрешение на использование подписки.',
  effort:'Этот уровень не поддерживается. Выбери «Авто» или другой уровень.',
  interrupted:'Ответ прервался до подтверждения завершения.',
  noText:'Модель не прислала текстовый ответ. Попробуй другую модель.',
  size:'Диалог слишком длинный. Открой новую панель или сократи вопрос.',
  request:'OpenAI отклонил запрос. Попробуй другую модель или уровень «Авто».',
  stopped:'Ответ остановлен.',
  internal:'Ошибка локального модуля. Проверь установку и подключение.'
};
function fail(code) {
  const text=reasons[code]||reasons.internal;
  busy='';restore=code;finishDraft(false);
  if(['login','cancelled','expired','identity','plan'].includes(code)) {
    if(history.length) {resetAccount();return notice('Требуется вход',text+' Скопируй нужные ответы перед закрытием панели и открой её снова.')}
    return signIn(text);
  }
  if(code==='changed'){resetAccount();return notice('Аккаунт изменился',text)}
  const actions=[];
  if(active && pending){
    actions.push(['Повторить',ask,'retry'],['Изменить вопрос',()=>{
      input.value=pending;pending='';card.hidden=true;sync();resize();input.focus();
    }]);
  } else actions.push(['Обновить',()=>run('status'),'retry']);
  if(active && code==='model') actions.push(['Обновить модели',()=>run('status')]);
  if(code==='empty' || code==='denied') actions.push(['Войти заново',()=>run('login')]);
  notice(code==='stopped'?'Остановлено':'Не удалось продолжить',text,actions,['limit','unavailable','empty'].includes(code));
}
function disconnect() {
  const old=wire;wire=null;
  old?.disconnect();
}
function stop() {
  disconnect();fail('stopped');
}
function run(op,data={}) {
  if(busy || !initialized) return;
  busy=op;card.hidden=true;showMenu(false);sync();
  status(({status:'Проверяю подключение…',login:'Заверши вход в браузере…',logout:'Выход…',ask:'Готовлю ответ…'})[op]);
  bottom();
  try {
    const packet={op,...data};
    if(new TextEncoder().encode(JSON.stringify(packet)).length>1900000) return fail('size');
    const port=chrome.runtime.connectNative(host);
    wire=port;
    port.onDisconnect.addListener(()=>{
      const error=chrome.runtime.lastError?.message||'';
      if(wire!==port) return;
      wire=null;fail(error?'bridge':'lost');
    });
    port.onMessage.addListener(msg=>{
      if(wire!==port) return;
      if(msg.type==='delta' && draft){
        status();
        const nearEnd=main.scrollHeight-main.scrollTop-main.clientHeight<110;
        draft.text+=msg.text;
        draft.answer.style.whiteSpace='pre-wrap';
        draft.answer.append(msg.text);
        if(nearEnd) bottom();
        return;
      }
      disconnect();
      if(msg.type==='ready') return ready(msg,op).catch(()=>fail('internal'));
      busy='';status();
      if(msg.type==='signedOut'){
        if(op==='logout') {
          history=[];thread.replaceChildren();input.value='';pending='';resetAccount();
          return notice('Ты вышел из аккаунта',msg.confirmed?'Диалог очищен. Открой панель снова для входа.':
            'Локальные данные входа удалены. Для отключения приложения проверь настройки ChatGPT.',[],!msg.confirmed);
        }
        return signIn();
      }
      if(msg.type==='done' && draft?.text) {
        const nearEnd=main.scrollHeight-main.scrollTop-main.clientHeight<120;
        finishDraft(true);sync();if(nearEnd) bottom();
        if(document.hasFocus()) input.focus({preventScroll:true});
        return;
      }
      fail(msg.code||'interrupted');
    });
    port.postMessage(packet);
  } catch { disconnect();fail('bridge') }
}
function resize(){
  input.style.height='auto';input.style.height=input.scrollHeight+'px';
}
function closePanel(){
  disconnect();
  try {source?.postMessage({type:'close'})} catch {}
}
function init({type,term,dark}) {
  if(initialized || type!=='init' || !term) return;
  initialized=true;
  document.documentElement.dataset.theme=dark?'dark':'light';
  pending=term;
  thread.append(el('div','question',term));
  run('status');
}
async function connect(){
  if(window.top===window || !/^#[a-f0-9-]{36}$/.test(location.hash)) return;
  const tab=await chrome.runtime.sendMessage({type:'owner'});
  if(!Number.isInteger(tab)) return;
  source=chrome.tabs.connect(tab,{name:'panel/'+location.hash.slice(1),frameId:0});
  source.onMessage.addListener(init);
  source.onDisconnect.addListener(()=>{
    void chrome.runtime.lastError;
    disconnect();initialized=false;document.body.replaceChildren();
  });
}
model.onchange=()=>{
  fillLevels();
  chrome.storage.local.set({model:model.value}).catch(()=>{});
};
$('#account').onclick=()=>showMenu(settings.hidden);
$('#logout').onclick=()=>run('logout',{connection});
document.addEventListener('click',e=>{
  if(!e.target.closest('#settings,#account')) showMenu(false);
});
$('#close').onclick=closePanel;
send.onclick=submit;
input.oninput=()=>{resize();sync()};
document.addEventListener('keydown',e=>{
  if(e.isComposing) return;
  if(e.key==='Escape'){
    if(!settings.hidden) showMenu(false);
    else closePanel();
  } else if(e.key==='Enter' && !e.shiftKey && e.target===input){
    e.preventDefault();submit();
  }
});
window.addEventListener('pagehide',disconnect);
connect().catch(()=>status('Обнови страницу поиска и открой панель заново.'));
