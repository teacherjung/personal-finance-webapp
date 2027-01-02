// 正式 app 與訂閱按鈕的真 DOM；合成 fetch 不連外、不讀帳本。
// jsdom 不算版面；矩形夾具只供可見性判斷，焦點仍由 DOM 原生實作。
/* global window, document, Element */
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let app, renderSubscriptions, serial = 0, rows, txRows = [], calls, reads, putWait, putFail, putPlans, errors, deletePlans, chartDraws;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); };
const el = s => document.querySelector(s);
const flag = (id = rows[0].id) => [...document.querySelectorAll('.subs-table [data-flag]')].find(b => b.dataset.flag === id);
const puts = () => calls.filter(c => c.method === 'PUT');
const ownLiveCharts = () => chartDraws.filter(c => c.canvas?.isConnected && c.canvas.closest('.subscriptions-page') && ['catChart', 'catBarChart'].includes(c.id));
async function boot() {
  if (app) return;
  const win = new JSDOM('<!doctype html><nav id="nav"></nav><button id="snapshotBtn"></button><button id="outside">外部</button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div>', { url: 'http://localhost/#subscriptions', pretendToBeVisual: true }).window;
  for (const k of ['window','document','location','localStorage','HTMLElement','Element','Node','Event','CustomEvent','KeyboardEvent','MouseEvent','MutationObserver','requestAnimationFrame','getComputedStyle']) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
  Object.defineProperty(globalThis, 'Chart', { configurable: true, value: class { constructor(canvas, config) { this.record = { id:canvas?.id, canvas, config, destroyed:0, connectedOnDestroy:[] }; chartDraws.push(this.record); } destroy() { this.record.connectedOnDestroy.push(this.record.canvas?.isConnected); this.record.destroyed++; } } });
  win.HTMLElement.prototype.getClientRects = function () { return this.isConnected ? [{ width: 100, height: 20 }] : []; };
  win.addEventListener('error', e => { errors.push(e.error?.message || e.message); e.preventDefault(); });
  globalThis.fetch = async (url, init) => {
    const path = String(url).split('?')[0], method = init?.method || 'GET';
    const body = init?.body ? JSON.parse(init.body) : undefined;
    const call={ path, method, body };calls.push(call);
    if (method === 'DELETE' && path.startsWith('/api/subscriptions/')) {
      const id = path.split('/').at(-1);
      const remove = () => { const index = rows.findIndex(row => row.id === id); assert.ok(index >= 0); rows.splice(index, 1); };
      const plan = deletePlans.shift();
      const response = plan ? await plan(remove) : (remove(), json({ ok:true }));
      call.status = response.status; return response;
    }
    if (method === 'PUT' && path.startsWith('/api/subscriptions/')) {
      const row = rows.find(r => r.id === path.split('/').at(-1));
      const planned=putPlans.shift();
      if(planned){const response=await planned(row,body);call.status=response.status;return response;}
      if (putWait) await putWait.promise;
      if (putFail) {call.status=503;return json({ error: '合成寫入失敗' }, 503);}
      Object.assign(row, body);call.status=200;return json(row);
    }
    if (path === '/api/subscriptions') {
      const snap = structuredClone(rows), next = reads.shift();
      return next ? next(snap) : json(snap);
    }
    if (path === '/api/history') {
      const hist = []; const now = new Date();
      for (let y = 2026; y <= now.getFullYear(); y++) for (let m = 1; m <= 12; m++) hist.push({ id: `${y}-${m}`, month: `${y}-${String(m).padStart(2,'0')}`, amount: 1 });
      return json(hist);
    }
    if (path === '/api/mode') return json({ hosted: false });
    if (path === '/api/transactions') return json(structuredClone(txRows));
    if (['/api/cards','/api/accounts','/api/insurance'].includes(path)) return json([]);
    return json({});
  };
  app = await import('../public/app.js'); await app.bootSettled;
  ({ renderSubscriptions } = await import('../public/modules/subscriptions.js'));
  await settle();
}
beforeEach(async () => {
  serial++; txRows=[]; deletePlans=[];chartDraws=[]; calls=[]; reads=[]; putWait=null; putFail=false;putPlans=[]; errors=[];
  rows = ['a','b'].map((x,i)=>({ id:`${serial}-${x}`,name:'本題合成'+x,amount:100+i,cycle:'monthly',since:'2026-06',nextCharge:'2099-12-01',status:'active',active:true,considerCancel:false }));
  await boot();
  window.confirm=()=>true;
  el('#modal-root').replaceChildren();
  window.location.hash='#cards'; await settle();
  window.location.hash='#subscriptions'; await settle();
  el('#toast-root').replaceChildren(); calls=[];
});
afterEach(() => assert.deepEqual(errors, []));
async function start() { const b=flag(); assert.ok(b); b.focus(); assert.equal(document.activeElement,b); b.click(); await settle(); return b; }
function written(id) { assert.equal(rows.find(r=>r.id===id).considerCancel,true); assert.equal(puts().filter(c=>c.path==='/api/subscriptions/'+id && c.body?.considerCancel===true).length,1); }

test('標記真寫入後回同筆標記鈕，通知一次且不補發寫入', async()=>{
  const id=rows[0].id, old=flag(); await start(); written(id);
  assert.notEqual(flag(id),old); assert.equal(document.activeElement,flag(id));
  assert.equal(document.querySelectorAll('.subscriptions-notice').length,1); assert.equal(el('#toast-root').textContent,'');
});
test('等待讀取後重排列序，依穩定身分回焦',async()=>{
  const id=rows[0].id,d=defer(); reads.push(async snap=>{await d.promise;return json(snap.reverse());});
  await start(); written(id); d.resolve(); await settle(); assert.equal(document.activeElement,flag(id));
});
for(const stage of ['PUT','GET']) test(`${stage}等待中移焦，完成寫入與重畫但不搶回`,async()=>{
  const d=defer(),id=rows[0].id;
  if(stage==='PUT')putWait=d;else reads.push(async snap=>{await d.promise;return json(snap);});
  await start(); el('#outside').focus(); d.resolve(); await settle();written(id);assert.equal(document.activeElement,el('#outside'));
});
for(const event of ['keydown','pointerdown','touchstart','wheel']) test(`等待時${event}取消回焦，原操作照常完成`,async()=>{
  const d=defer(),id=rows[0].id;putWait=d;await start();document.dispatchEvent(new Event(event,{bubbles:true}));d.resolve();await settle();written(id);assert.equal(document.activeElement,document.body);
});
for(const close of [false,true]) test(`新窗${close?'開後關閉':'持續持焦'}使舊回焦失效`,async()=>{
  const d=defer(),id=rows[0].id;putWait=d;await start();
  app.openInfo('本題新窗','<input id="newField" value="本題未儲存" data-modal-initial>');await settle();
  if(close){el('#modal-root .x-close').click();await settle();}
  d.resolve();await settle();written(id);
  if(close)assert.notEqual(document.activeElement,flag(id));
  else{assert.equal(document.activeElement,el('#newField'));assert.equal(el('#newField').value,'本題未儲存');}
});
for(const failure of ['PUT','GET','empty'])test(`${failure}結果不新增回焦目的地且不重送PUT`,async()=>{
  if(failure==='PUT')putFail=true;
  if(failure==='GET')reads.push(()=>json({error:'合成讀取失敗'},503));
  if(failure==='empty')reads.push(()=>json([]));
  const id=rows[0].id,old=await start();assert.equal(puts().length,1);
  if(failure==='PUT'){assert.equal(rows[0].considerCancel,false);assert.equal(document.activeElement,old);}
  else{written(id);assert.equal(document.activeElement,document.body);assert.ok(el(failure==='GET'?'#retrySubscriptions':'#emptyAddSub'));}
});
for(const bad of [false,true])test(`較舊${bad?'失敗':'成功'}不覆蓋較新同頁呈現`,async()=>{
  const id=rows[0].id,d=defer();reads.push(async snap=>{await d.promise;return bad?json({error:'合成舊失敗'},503):json(snap);});
  await start();written(id);rows[0].name='本題較新名稱';await renderSubscriptions({showLoading:false});const newer=el('.subscriptions-page');el('#outside').focus();d.resolve();await settle();
  assert.equal(el('.subscriptions-page'),newer);assert.match(newer.textContent,/本題較新名稱/);assert.equal(document.activeElement,el('#outside'));
});
test('程式點擊未持焦標記鈕，不憑空取得回焦權',async()=>{const id=rows[0].id;el('#outside').focus();flag().click();await settle();written(id);assert.equal(document.activeElement,el('#outside'));});

test('訂閱明細的月費、年費兩格印的字：千分位、四捨五入到元、後面加「元」；沒填的、讀不成數字的、終身的寫 0 元', async () => {
  const row = (id, more) => ({ ...rows[0], id: `${serial}-${id}`, name: `合成${id}`, ...more });
  rows = [row('月繳', { amount: 1234 }), row('有小數', { amount: 77.7 }), row('季繳', { amount: 1000, cycle: 'quarterly' }), row('年繳', { amount: 14407, cycle: 'yearly' }), row('空的', { amount: null }), row('讀不成數字', { amount: '七百' }), row('終身', { amount: 7000, cycle: 'lifetime' })];
  await renderSubscriptions({ showLoading: false }); await settle();
  const shown = Object.fromEntries([...document.querySelectorAll('.subs-table tbody tr[data-id]')].map(tr => [tr.dataset.id.split('-')[1], [...tr.querySelectorAll('td.num')].map(td => td.textContent)]));
  assert.deepEqual(shown, { 月繳: ['1,234 元', '14,808 元'], 有小數: ['78 元', '932 元'], 季繳: ['333 元', '4,000 元'], 年繳: ['1,201 元', '14,407 元'],
    空的: ['0 元', '0 元'], 讀不成數字: ['0 元', '0 元'], 終身: ['0 元', '0 元'] });
});

// 在真 renderer 的同步 DOM 提交點製造候選失效；不替換 DOM focus 行為。
function alterCommit(change, before = () => {}) {
  const host=el('#view'), native=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');
  Object.defineProperty(host,'innerHTML',{configurable:true,get(){return native.get.call(this);},set(value){
    if (String(value).includes('class="subs-table"')) before(this);
    native.set.call(this,value);
    if(this.querySelector('.subs-table')){delete host.innerHTML;change(this);}
  }});
}
for(const state of ['disabled','hidden','inert','display','throw'])test(`標記鈕${state}時退同筆編輯鈕`,async()=>{
  const id=rows[0].id;alterCommit(()=>{const b=flag(id);if(state==='disabled')b.disabled=true;else if(state==='hidden')b.hidden=true;else if(state==='inert')b.setAttribute('inert','');else if(state==='display')b.style.display='none';else b.focus=()=>{throw new Error('合成聚焦失敗');};});
  await start();written(id);assert.equal(document.activeElement,el(`.subs-table [data-edit="${id}"]`));
});
test('同筆兩鈕均失效時回指定標題，離焦才還原暫加屬性',async()=>{
  const id=rows[0].id;alterCommit(()=>{flag(id).disabled=true;el(`.subs-table [data-edit="${id}"]`).hidden=true;});
  await start();written(id);const h=el('.subscriptions-workspace h2');assert.equal(document.activeElement,h);assert.equal(h.getAttribute('tabindex'),'-1');el('#outside').focus();assert.equal(h.hasAttribute('tabindex'),false);
});
test('原列消失，其他列仍在時回指定標題且只消費一次',async()=>{
  const id=rows[0].id;reads.push(snap=>json(snap.slice(1)));await start();written(id);
  const h=el('.subscriptions-workspace h2');assert.equal(document.activeElement,h);await renderSubscriptions({showLoading:false});await settle();assert.equal(document.activeElement,document.body);assert.equal(h.hasAttribute('tabindex'),false);
});
test('暫加屬性在外部改寫後不覆寫，既有tabindex不移除',async()=>{
  const id=rows[0].id;reads.push(snap=>json(snap.slice(1)));alterCommit(host=>host.querySelector('.subscriptions-workspace h2').setAttribute('tabindex','0'));
  await start();written(id);const h=el('.subscriptions-workspace h2');assert.equal(document.activeElement,h);el('#outside').focus();assert.equal(h.getAttribute('tabindex'),'0');
});
test('暫加tabindex被外部改寫後離焦不覆寫',async()=>{
  const id=rows[0].id;reads.push(snap=>json(snap.slice(1)));await start();written(id);const h=el('.subscriptions-workspace h2');assert.equal(document.activeElement,h);h.setAttribute('tabindex','3');el('#outside').focus();assert.equal(h.getAttribute('tabindex'),'3');
});
for(const state of ['hidden','missing','throw'])test(`指定標題${state}且列消失時不發明第四落點`,async()=>{
  const id=rows[0].id;reads.push(snap=>json(snap.slice(1)));let h;
  alterCommit(host=>{h=host.querySelector('.subscriptions-workspace h2');if(state==='hidden')h.hidden=true;else if(state==='missing')h.remove();else h.focus=()=>{throw new Error('合成聚焦失敗');};});
  await start();written(id);assert.equal(document.activeElement,document.body);assert.equal(h.hasAttribute('tabindex'),false);
});
test('重複訂閱身分不猜其中一列',async()=>{const id=rows[0].id;reads.push(snap=>json([...snap,snap[0]]));await start();written(id);assert.equal(document.activeElement,document.body);});
test('候選focus事件轉焦新窗後停止，不再嘗試編輯或標題',async()=>{
  const id=rows[0].id;alterCommit(()=>flag(id).addEventListener('focus',()=>app.openInfo('接管','<input id="reentrant" data-modal-initial value="本題未存">'),{once:true}));
  await start();written(id);await settle();assert.equal(document.activeElement,el('#reentrant'));assert.equal(el('#reentrant').value,'本題未存');
});
for(const kind of ['hash','away-back','router','blur','hidden','original-blur'])test(`${kind}接管後舊工作不回焦`,async()=>{
  const id=rows[0].id,d=defer();putWait=d;await start();
  if(kind==='hash')window.location.hash='#subscriptions?other=1';
  if(kind==='away-back'){window.location.hash='#cards';await settle();window.location.hash='#subscriptions';await settle();}
  if(kind==='router')await app.router();
  if(kind==='blur')window.dispatchEvent(new Event('blur'));
  if(kind==='hidden'){Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));}
  if(kind==='original-blur')document.activeElement.blur();
  d.resolve();await settle();written(id);assert.notEqual(document.activeElement,flag(id));
  if(kind==='hidden')delete document.hidden;
});
test('第二筆標記已接管時，晚回舊操作不移動目前外部焦點',async()=>{
  const id=rows[0].id,d=defer();putWait=d;await start();putWait=null;const b=flag(rows[1].id);b.focus();b.click();await settle();assert.equal(rows[1].considerCancel,true);el('#outside').focus();d.resolve();await settle();written(id);assert.equal(document.activeElement,el('#outside'));assert.equal(puts().length,2);
});
for(const bad of [false,true])test(`較舊PUT晚回不換掉較新標記頁面，舊讀取${bad?'錯誤誘餌':'成功'}不搶焦`,async()=>{
  rows[0].considerCancel=true;
  await renderSubscriptions({showLoading:false});await settle();
  const oldId=rows[0].id,newId=rows[1].id,d=defer();putWait=d;await start();
  putWait=null;const second=flag(newId);second.focus();second.click();await settle();
  written(newId);const page=el('.subscriptions-page'),focused=flag(newId),notice=el('.subscriptions-notice');
  assert.equal(document.activeElement,focused);assert.equal(notice.textContent,'已標記為考慮停用');
  if(bad)reads.push(()=>json({error:'本題舊讀取失敗'},503));
  const readCount=calls.filter(c=>c.path==='/api/subscriptions').length;
  d.resolve();await settle();
  assert.equal(rows.find(r=>r.id===oldId).considerCancel,false);assert.equal(puts().length,2);
  assert.equal(el('.subscriptions-page'),page);assert.equal(document.activeElement,focused);
  assert.equal(el('.subscriptions-notice'),notice);assert.equal(notice.textContent,'已標記為考慮停用');
  assert.equal(flag(oldId).classList.contains('flag-on'),false);
  assert.equal(calls.filter(c=>c.path==='/api/subscriptions').length,readCount);
  assert.equal(reads.length,bad?1:0);
});
test('晚確認只原地同步標記與同一物件閉包，其他欄位沿較新呈現',async()=>{
  rows[0].considerCancel=true;await renderSubscriptions({showLoading:false});await settle();
  const a=rows[0].id,b=rows[1].id,d=defer(),offIcon=flag(b).innerHTML,offTitle=flag(b).title;
  putPlans.push(async(row,body)=>{await d.promise;Object.assign(row,body);return json({...row,name:'本題舊回音名稱',amount:987654});});
  await start();rows[0].name='本題較新名稱';const second=flag(b);second.focus();second.click();await settle();
  const page=el('.subscriptions-page'),aButton=flag(a),bButton=flag(b),notice=el('.subscriptions-notice');
  d.resolve();await settle();
  assert.equal(el('.subscriptions-page'),page);assert.equal(flag(a),aButton);assert.equal(document.activeElement,bButton);assert.equal(el('.subscriptions-notice'),notice);
  assert.match(aButton.closest('tr').textContent,/本題較新名稱/);assert.doesNotMatch(aButton.closest('tr').textContent,/本題舊回音名稱|987,654/);
  assert.equal(aButton.classList.contains('flag-on'),false);assert.equal(aButton.closest('tr').querySelector('.cancel-dot').classList.contains('on'),false);
  assert.equal(aButton.innerHTML,offIcon);assert.equal(aButton.title,offTitle);
  aButton.focus();aButton.click();await settle();
  assert.equal(puts().length,3);assert.deepEqual(puts().at(-1).body,{considerCancel:true});assert.equal(rows[0].considerCancel,true);
});
for(const bad of [false,true])test(`真的在途舊GET${bad?'失敗':'成功'}不換掉較新標記的頁面與通知`,async()=>{
  rows[0].considerCancel=true;await renderSubscriptions({showLoading:false});await settle();
  const a=rows[0].id,b=rows[1].id,d=defer(),readsBefore=calls.filter(c=>c.path==='/api/subscriptions').length;let completed=false;
  reads.push(async snap=>{await d.promise;completed=true;return bad?json({error:'本題在途舊讀取失敗'},503):json(snap);});
  await start();assert.equal(rows[0].considerCancel,false);
  const second=flag(b);second.focus();second.click();await settle();written(b);
  const page=el('.subscriptions-page'),button=flag(b),notice=el('.subscriptions-notice');assert.equal(document.activeElement,button);
  d.resolve();await settle();assert.equal(completed,true);
  assert.equal(el('.subscriptions-page'),page);assert.equal(document.activeElement,button);assert.equal(el('.subscriptions-notice'),notice);
  assert.equal(notice.textContent,'已標記為考慮停用');assert.equal(puts().length,2);assert.equal(calls.filter(c=>c.path==='/api/subscriptions').length-readsBefore,2);
  assert.equal(flag(a).classList.contains('flag-on'),false);
});
test('新GET快照早於確認時只合併flag，下一次操作讀同一新呈現資料',async()=>{
  rows[0].considerCancel=true;await renderSubscriptions({showLoading:false});await settle();
  const a=rows[0].id,put=defer(),get=defer();putWait=put;await start();putWait=null;
  reads.push(async snap=>{await get.promise;return json(snap.map((r,i)=>i?r:{...r,name:'本題權威讀取名稱',amount:321}));});
  const reading=renderSubscriptions({showLoading:false});await settle();put.resolve();await settle();assert.equal(rows[0].considerCancel,false);
  get.resolve();await reading;await settle();
  const button=flag(a);assert.equal(button.classList.contains('flag-on'),false);assert.match(button.closest('tr').textContent,/本題權威讀取名稱/);assert.match(button.closest('tr').textContent,/321/);
  button.focus();button.click();await settle();assert.deepEqual(puts().at(-1).body,{considerCancel:true});assert.equal(rows[0].considerCancel,true);
});
test('確認後才開始的GET採權威新值，不永久覆蓋其他來源的flag',async()=>{
  const a=rows[0].id;await start();written(a);rows[0].considerCancel=false;rows[0].name='本題後續權威讀取';
  await renderSubscriptions({showLoading:false});await settle();assert.equal(flag(a).classList.contains('flag-on'),false);
  flag(a).focus();flag(a).click();await settle();assert.deepEqual(puts().at(-1).body,{considerCancel:true});assert.equal(rows[0].considerCancel,true);
});
test('新GET含重複身分時不合併晚確認的flag或猜其中一列',async()=>{
  const a=rows[0].id,put=defer(),get=defer();putWait=put;await start();putWait=null;
  reads.push(async snap=>{await get.promise;return json([...snap,snap[0]]);});const reading=renderSubscriptions({showLoading:false});await settle();
  put.resolve();await settle();written(a);get.resolve();await reading;await settle();
  const duplicates=[...document.querySelectorAll('[data-flag]')].filter(b=>b.dataset.flag===a);
  assert.equal(duplicates.length,2);assert.equal(duplicates.every(b=>!b.classList.contains('flag-on')),true);
});
for(const kind of ['id','type','target'])test(`未確認的${kind}回音不原地套值或當作成功`,async()=>{
  const a=rows[0].id,original=flag(a);putPlans.push(async(row,body)=>{Object.assign(row,body);return json({...row,...(kind==='id'?{id:'本題其他身分'}:{considerCancel:kind==='type'?'true':false})});});
  await start();written(a);assert.equal(flag(a),original);assert.equal(original.classList.contains('flag-on'),false);
  assert.equal(el('.subscriptions-notice'),null);assert.equal(calls.filter(c=>c.path==='/api/subscriptions').length,0);
});
test('同筆接受時凍結可見值並局部序列，每筆只送一次且不等整頁GET',async()=>{
  const a=rows[0].id,d=defer();putWait=d;const original=await start();putWait=null;original.click();await settle();
  assert.equal(puts().length,1);assert.deepEqual(puts()[0].body,{considerCancel:true});
  d.resolve();await settle();assert.equal(puts().length,2);assert.deepEqual(puts().map(c=>c.body),[{considerCancel:true},{considerCancel:true}]);
  assert.deepEqual(puts().map(c=>c.status),[200,200]);assert.equal(rows[0].considerCancel,true);assert.equal(document.activeElement,flag(a));
  const get=defer();reads.push(async snap=>{await get.promise;return json(snap);});flag(a).click();await settle();assert.equal(puts().length,3);
  assert.deepEqual(puts().at(-1).body,{considerCancel:false});assert.equal(rows[0].considerCancel,false);
  const heldButton=flag(a);heldButton.click();await settle();assert.equal(puts().length,4);assert.deepEqual(puts().at(-1).body,{considerCancel:true});
  get.resolve();await settle();assert.equal(rows[0].considerCancel,true);assert.equal(puts().length,4);
});
test('同筆前次PUT失敗不堵住後續已接受的固定目標',async()=>{
  const a=rows[0].id,d=defer();putPlans.push(async()=>{await d.promise;return json({error:'本題前筆失敗'},503);});
  const original=await start();original.click();await settle();assert.equal(puts().length,1);
  d.resolve();await settle();assert.equal(puts().length,2);assert.deepEqual(puts().map(c=>c.body),[{considerCancel:true},{considerCancel:true}]);
  assert.deepEqual(puts().map(c=>c.status),[503,200]);assert.equal(rows[0].considerCancel,true);assert.equal(flag(a).classList.contains('flag-on'),true);
});
test('不同筆互不等待，較新作業仍在PUT時舊確認只同步原列',async()=>{
  const a=rows[0].id,b=rows[1].id,first=defer(),second=defer();putWait=first;await start();putWait=second;
  const bButton=flag(b);bButton.focus();bButton.click();await settle();assert.equal(puts().length,2);
  const page=el('.subscriptions-page');first.resolve();await settle();written(a);
  assert.equal(rows[1].considerCancel,false);assert.equal(el('.subscriptions-page'),page);assert.equal(document.activeElement,bButton);
  assert.equal(flag(a).classList.contains('flag-on'),true);assert.equal(calls.filter(c=>c.path==='/api/subscriptions').length,0);
  second.resolve();await settle();written(b);assert.equal(document.activeElement,flag(b));assert.equal(flag(a).classList.contains('flag-on'),true);
});
test('較新正常GET已失敗時舊PUT晚確認不復活列表或覆蓋錯誤頁',async()=>{
  const a=rows[0].id,b=rows[1].id,d=defer();putWait=d;await start();putWait=null;reads.push(()=>json({error:'本題較新讀取失敗'},503));
  const second=flag(b);second.focus();second.click();await settle();written(b);const page=el('.subscriptions-page');assert.ok(el('#retrySubscriptions'));
  d.resolve();await settle();written(a);assert.equal(el('.subscriptions-page'),page);assert.ok(el('#retrySubscriptions'));assert.equal(puts().length,2);
  assert.equal(calls.filter(c=>c.path==='/api/subscriptions').length,1);
});
for(const state of ['empty','missing','duplicate'])test(`外部讀取${state}後舊確認不插回或猜列`,async()=>{
  const a=rows[0].id,d=defer();putWait=d;await start();putWait=null;
  reads.push(snap=>json(state==='empty'?[]:state==='missing'?snap.slice(1):[...snap,snap[0]]));
  await renderSubscriptions({showLoading:false});await settle();const page=el('.subscriptions-page'),buttons=[...document.querySelectorAll('[data-flag]')];
  d.resolve();await settle();written(a);assert.equal(el('.subscriptions-page'),page);assert.deepEqual([...document.querySelectorAll('[data-flag]')],buttons);
  if(state==='duplicate')assert.equal(buttons.filter(b=>b.dataset.flag===a).every(b=>!b.classList.contains('flag-on')),true);
  else assert.equal(flag(a),undefined);
});
test('既有校正遞迴仍保留通知與標記回焦，校正寫入另計',async()=>{
  const id=rows[0].id;reads.push(snap=>json(snap.map((r,i)=>i? r:{...r,status:'lifetime'})));
  await start();written(id);assert.equal(rows[0].cycle,'lifetime');assert.equal(document.activeElement,flag(id));assert.equal(puts().length,2);assert.equal(document.querySelectorAll('.subscriptions-notice').length,1);
});

test('穩定身分含引號時不用字串selector猜列',async()=>{
  rows[0].id=`${serial}-"[constructor]`;await renderSubscriptions({showLoading:false});await settle();const id=rows[0].id;await start();written(id);assert.equal(document.activeElement,flag(id));
});
test('舊父讀取過期後不把校正遞迴變成新的呈現擁有者',async()=>{
  const id=rows[0].id,d=defer();reads.push(async snap=>{await d.promise;return json(snap.map(r=>({...r,status:'lifetime'})));});
  await start();written(id);await renderSubscriptions({showLoading:false});const page=el('.subscriptions-page');el('#outside').focus();d.resolve();await settle();assert.equal(el('.subscriptions-page'),page);assert.equal(puts().length,1);assert.equal(document.activeElement,el('#outside'));
});
for(const cancel of [false,true])test(`焦點工作${cancel?'取消':'成功'}後收掉自己的document與window監聽`,async()=>{
  const active=new Map(),restore=[];
  for(const target of [document,window]){
    const add=target.addEventListener,remove=target.removeEventListener;
    target.addEventListener=function(type,fn,options){if(options===true){active.set(fn,(active.get(fn)||0)+1);}return add.call(this,type,fn,options);};
    target.removeEventListener=function(type,fn,options){if(options===true&&active.has(fn)){const count=active.get(fn)-1;if(count)active.set(fn,count);else active.delete(fn);}return remove.call(this,type,fn,options);};
    restore.push(()=>{target.addEventListener=add;target.removeEventListener=remove;});
  }
  try{const id=rows[0].id,d=defer();putWait=d;await start();assert.ok(active.size>0);if(cancel)el('#outside').focus();d.resolve();await settle();written(id);assert.equal(active.size,0);}finally{restore.forEach(r=>r());}
});

test('新窗世代開後撤銷，即使焦點未離原鈕也撤銷舊工作',async()=>{
  const id=rows[0].id,d=defer();putWait=d;await start();const own=app.claimModalRoot();own.release();d.resolve();await settle();written(id);assert.equal(document.activeElement,document.body);
});
for(const state of ['ending','ended'])test(`${state}列表同筆標記也只回本列`,async()=>{
  rows[0].status=state;rows[0].active=state!=='ended';rows[0].endsOn=state==='ending'?'2099-12-01':'2026-01-01';await renderSubscriptions({showLoading:false});await settle();const id=rows[0].id;await start();written(id);assert.equal(document.activeElement,flag(id));assert.equal(flag(id).closest('.tbl-wrap').dataset.listKey,state);
});

// Chromium 移除持焦節點會同步發出 blur，且會經 window 的 capture listener。
test('自身同步DOM替換的原鈕blur不誤當視窗失焦',async()=>{
  const id=rows[0].id;alterCommit(()=>{},()=>{const b=flag(id);assert.equal(document.activeElement,b);b.blur();});await start();written(id);assert.equal(document.activeElement,flag(id));
});

const deleteButton = id => [...document.querySelectorAll('[data-del]')].find(b => b.dataset.del === id);
const deletes = () => calls.filter(c => c.method === 'DELETE');
const subscriptionReads = () => calls.filter(c => c.method === 'GET' && c.path === '/api/subscriptions');
async function startDelete(id = rows[0].id) {
  const button=deleteButton(id); assert.ok(button);button.focus();assert.equal(document.activeElement,button);button.click();await settle();return button;
}
function deleted(id) {
  assert.equal(rows.some(row => row.id === id),false);
  assert.equal(deletes().filter(call=>call.path==='/api/subscriptions/'+id&&call.status===200).length,1);
}
for(const empty of [false,true])test(`刪除回焦：成功${empty?'全空':'仍有資料'}只回指定標題`,async()=>{
  if(empty){rows.splice(1);await renderSubscriptions({showLoading:false});await settle();}
  const id=rows[0].id;await startDelete(id);deleted(id);assert.equal(deletes().length,1);
  const heading=el(empty?'.subscriptions-page-head h1':'.subscriptions-workspace h2');
  assert.equal(document.activeElement,heading);assert.equal(heading.getAttribute('tabindex'),'-1');
  assert.equal(el('.subscriptions-notice').textContent,'訂閱已刪除');
  el('#outside').focus();assert.equal(heading.hasAttribute('tabindex'),false);
  await renderSubscriptions({showLoading:false});await settle();assert.equal(document.activeElement,el('#outside'));
});
test('刪除回焦：取消確認沒有DELETE或額外讀取',async()=>{
  window.confirm=()=>false;const count=subscriptionReads().length,id=rows[0].id,button=await startDelete(id);
  assert.equal(deletes().length,0);assert.equal(subscriptionReads().length,count);assert.ok(rows.some(row=>row.id===id));assert.equal(document.activeElement,button);
});
for(const failure of ['DELETE','GET'])test(`刪除回焦：${failure}失敗不補目的地、不重送刪除`,async()=>{
  if(failure==='DELETE')deletePlans.push(()=>json({error:'本題刪除失敗'},503));else reads.push(()=>json({error:'本題讀取失敗'},503));
  const id=rows[0].id,button=await startDelete(id);assert.equal(deletes().length,1);
  if(failure==='DELETE'){assert.ok(rows.some(row=>row.id===id));assert.equal(document.activeElement,button);assert.ok(deleteButton(id));}
  else{deleted(id);assert.ok(el('#retrySubscriptions'));assert.equal(document.activeElement,document.body);el('#retrySubscriptions').click();await settle();assert.equal(deletes().length,1);assert.equal(document.activeElement,document.body);}
});
for(const stage of ['DELETE','GET'])for(const action of ['outside','keydown','pointerdown','touchstart','wheel','blur','hidden','original-blur','modal','modal-close','hash','router','render'])test(`刪除回焦：${stage}等待時${action}撤銷`,async()=>{
  const wait=defer(),id=rows[0].id;
  if(stage==='DELETE')deletePlans.push(async remove=>{remove();await wait.promise;return json({ok:true});});
  else reads.push(async snap=>{await wait.promise;return json(snap);});
  await startDelete(id);
  if(action==='outside')el('#outside').focus();
  if(['keydown','pointerdown','touchstart','wheel'].includes(action))document.dispatchEvent(new Event(action,{bubbles:true}));
  if(action==='blur')window.dispatchEvent(new Event('blur'));
  if(action==='hidden'){Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));}
  if(action==='original-blur')document.activeElement.blur();
  if(action.startsWith('modal')){app.openInfo('本題接管','<input id="deleteModal" data-modal-initial value="本題未存">');await settle();if(action==='modal-close'){el('#modal-root .x-close').click();await new Promise(r=>setTimeout(r,60));await settle();}}
  if(action==='hash'){window.location.hash='#cards';await settle();}
  if(action==='router')await app.router();
  if(action==='render')await renderSubscriptions({showLoading:false});
  wait.resolve();await settle();deleted(id);assert.equal(deletes().length,1);
  assert.notEqual(document.activeElement,el('.subscriptions-workspace h2'));
  // 關窗的回焦補償歸 app.js；刪除工作不能把它接回列表標題。
  if(action==='modal-close')assert.equal(document.activeElement,el('.subscriptions-page-head h1'));
  else assert.notEqual(document.activeElement,el('.subscriptions-page-head h1'));
  if(action==='outside')assert.equal(document.activeElement,el('#outside'));
  if(action==='modal'){assert.equal(document.activeElement,el('#deleteModal'));assert.equal(el('#deleteModal').value,'本題未存');}
  if(action==='hidden')delete document.hidden;
});
test('刪除回焦：未持焦程式點擊只做刪除',async()=>{const id=rows[0].id;el('#outside').focus();deleteButton(id).click();await settle();deleted(id);assert.equal(document.activeElement,el('#outside'));});
for(const kind of ['hidden','inert','display','duplicate','missing','throw','redirect','existing-tabindex','changed-tabindex'])test(`刪除回焦：候選${kind}不猜其他目的地且保留屬性所有權`,async()=>{
  const id=rows[0].id;let target;
  alterCommit(host=>{target=host.querySelector('.subscriptions-workspace h2');
    if(kind==='hidden')target.hidden=true;if(kind==='inert')target.setAttribute('inert','');if(kind==='display')target.style.display='none';
    if(kind==='duplicate')target.after(target.cloneNode(true));if(kind==='missing')target.remove();
    if(kind==='throw')target.focus=()=>{throw new Error('本題焦點失敗');};
    if(kind==='redirect')target.addEventListener('focus',()=>app.openInfo('本題轉焦','<input id="deleteRedirect" data-modal-initial>'),{once:true});
    if(kind==='existing-tabindex')target.setAttribute('tabindex','0');
  });
  await startDelete(id);deleted(id);
  if(kind==='redirect'){assert.equal(document.activeElement,el('#deleteRedirect'));assert.equal(target.hasAttribute('tabindex'),false);}
  else if(kind.endsWith('tabindex')){assert.equal(document.activeElement,target);if(kind==='changed-tabindex')target.setAttribute('tabindex','3');el('#outside').focus();assert.equal(target.getAttribute('tabindex'),kind==='existing-tabindex'?'0':'3');}
  else{assert.equal(document.activeElement,document.body);assert.equal(target.hasAttribute('tabindex'),false);}
});
test('刪除順序：晚ACK保存較新頁面、列、按鈕、通知與標記焦點且不另讀',async()=>{
  const a=rows[0].id,b=rows[1].id,wait=defer();deletePlans.push(async remove=>{remove();await wait.promise;return json({ok:true});});await startDelete(a);
  const button=flag(b);button.focus();button.click();await settle();written(b);
  const page=el('.subscriptions-page'),row=flag(b).closest('tr'),focus=flag(b),notice=el('.subscriptions-notice'),text=notice.textContent,readsBefore=subscriptionReads().length;
  wait.resolve();await settle();deleted(a);assert.equal(deletes().length,1);assert.equal(puts().length,1);assert.equal(subscriptionReads().length,readsBefore);
  assert.equal(el('.subscriptions-page'),page);assert.equal(flag(b).closest('tr'),row);assert.equal(flag(b),focus);assert.equal(document.activeElement,focus);assert.equal(el('.subscriptions-notice'),notice);assert.equal(notice.textContent,text);
  await renderSubscriptions({showLoading:false});await settle();assert.equal(el('.subscriptions-notice'),null);
  flag(b).click();await settle();assert.equal(rows.find(r=>r.id===b).considerCancel,false);assert.equal(puts().length,2);
});
for(const timing of ['during-read','after-present'])test(`刪除順序：${timing}確認消化B的舊快照並保留衍生與閉包`,async()=>{
  const a=rows[0].id,b=rows[1].id,del=defer(),read=defer();
  rows[0].card='本題失效卡';rows[0].category='工具';rows[1].category='健康';rows[0].nextCharge=app.todayStr();
  await renderSubscriptions({showLoading:false});await settle();
  deletePlans.push(async remove=>{await del.promise;remove();return json({ok:true});});await startDelete(a);
  reads.push(async snap=>{await read.promise;return json(snap);});const button=flag(b);button.focus();button.click();await settle();written(b);
  let page,row,focus,notice,calc,history;
  if(timing==='after-present'){
    read.resolve();await settle();page=el('.subscriptions-page');row=flag(b).closest('tr');focus=flag(b);notice=el('.subscriptions-notice');calc=el('[data-cost-detail]');history=el('#historySection');
    assert.ok(deleteButton(a));assert.match(el('.timeline-card').textContent,/本題合成a/);assert.match(el('.subscriptions-attention').textContent,/本題失效卡/);
  }
  const count=subscriptionReads().length;del.resolve();await settle();deleted(a);
  if(timing==='during-read'){read.resolve();await settle();}
  assert.equal(subscriptionReads().length,count);assert.equal(deleteButton(a),undefined);assert.equal(rows.find(r=>r.id===b).considerCancel,true);assert.ok(flag(b).classList.contains('flag-on'));
  const amounts=[...document.querySelectorAll('.subscriptions-summary-item strong')].map(n=>n.textContent);assert.deepEqual(amounts,['101 元','101 元','1,212 元','0 項']);
  assert.doesNotMatch(el('.timeline-card').textContent,/本題合成a/);assert.equal(el('.subscriptions-attention'),null);assert.doesNotMatch(el('#cardTotalsTable').textContent,/本題失效卡/);assert.match(el('#cardTotalsTable').textContent,/101/);
  assert.deepEqual(chartDraws.filter(d=>d.id==='catChart').at(-1).config.data.datasets[0].data,[101]);assert.deepEqual(chartDraws.filter(d=>d.id==='catChart').at(-1).config.data.labels,['健康']);
  if(timing==='after-present'){assert.equal(el('.subscriptions-page'),page);assert.equal(flag(b).closest('tr'),row);assert.equal(flag(b),focus);assert.equal(document.activeElement,focus);assert.equal(el('.subscriptions-notice'),notice);assert.equal(el('[data-cost-detail]'),calc);assert.equal(el('#historySection'),history);}
  el('[data-cost-detail]').click();await settle();assert.doesNotMatch(el('#modal-root').textContent,/本題合成a/);assert.match(el('#modal-root').textContent,/本題合成b/);el('#modal-root .x-close').click();await settle();
  flag(b).click();await settle();assert.equal(rows.find(r=>r.id===b).considerCancel,false);
});
for(const oldFails of [false,true])test(`刪除順序：已ACK等GET時B失敗，仍消化A且舊讀取${oldFails?'失敗':'成功'}不能接管`,async()=>{
  const a=rows[0].id,b=rows[1].id,wait=defer();reads.push(async snap=>{await wait.promise;return oldFails?json({error:'本題舊讀取失敗'},503):json(snap);});await startDelete(a);deleted(a);
  putFail=true;const button=flag(b);button.focus();button.click();await settle();assert.equal(puts().length,1);assert.equal(puts()[0].status,503);assert.equal(rows.find(r=>r.id===b).considerCancel,false);
  assert.equal(deleteButton(a),undefined);const page=el('.subscriptions-page'),kept=flag(b),notice=el('.subscriptions-notice');assert.equal(document.activeElement,kept);
  wait.resolve();await settle();assert.equal(el('.subscriptions-page'),page);assert.equal(flag(b),kept);assert.equal(document.activeElement,kept);assert.equal(el('.subscriptions-notice'),notice);assert.equal(deletes().length,1);
});
test('刪除順序：晚標記ACK合併進刪除GET但不復活刪除列',async()=>{
  const a=rows[0].id,b=rows[1].id,put=defer(),read=defer();putWait=put;
  flag(b).focus();flag(b).click();await settle();reads.push(async snap=>{await read.promise;return json(snap);});await startDelete(a);deleted(a);
  put.resolve();await settle();written(b);read.resolve();await settle();assert.equal(deleteButton(a),undefined);assert.ok(flag(b).classList.contains('flag-on'));assert.equal(document.activeElement,el('.subscriptions-workspace h2'));assert.equal(puts().length,1);
});
test('刪除順序：不同列逆序確認至全空，保留頁首歷史並且晚ACK不回焦',async()=>{
  const a=rows[0].id,b=rows[1].id,wait=defer();deletePlans.push(async remove=>{await wait.promise;remove();return json({ok:true});});await startDelete(a);await startDelete(b);deleted(b);
  const page=el('.subscriptions-page'),head=el('.subscriptions-page-head'),add=el('#addSub'),history=el('#historySection'),notice=el('.subscriptions-notice');el('#outside').focus();const count=subscriptionReads().length;
  wait.resolve();await settle();deleted(a);assert.equal(deletes().length,2);assert.equal(subscriptionReads().length,count);assert.equal(el('.subscriptions-page'),page);assert.equal(el('.subscriptions-page-head'),head);assert.equal(el('#addSub'),add);assert.equal(el('#historySection'),history);assert.equal(el('.subscriptions-notice'),notice);assert.ok(el('#emptyAddSub'));assert.equal(el('#printSubs'),null);assert.equal(document.activeElement,el('#outside'));assert.equal(el('.subscriptions-summary'),null);
});
test('刪除順序：刪到全空時，頁底「記一筆」舊紀錄清單不跟著被清掉',async()=>{
  txRows=[{id:'tx-legacy',type:'expense',date:'2026-07-03',note:'本題合成a（訂閱月費）',amount:100,account:'本題帳戶'}];
  await renderSubscriptions({showLoading:false});await settle();
  const legacy=()=>document.querySelectorAll('.legacy-record-table tbody tr').length;assert.equal(legacy(),1,'前提：舊紀錄清單有畫出來');
  const a=rows[0].id,b=rows[1].id,wait=defer();deletePlans.push(async remove=>{await wait.promise;remove();return json({ok:true});});await startDelete(a);await startDelete(b);deleted(b);
  const count=subscriptionReads().length;wait.resolve();await settle();deleted(a);
  assert.ok(el('#emptyAddSub'),'要走到全空');assert.equal(subscriptionReads().length,count,'要是局部同步、不是整頁重讀');
  assert.equal(legacy(),1,'舊紀錄清單要還在');
  assert.ok(el('.subscriptions-empty-state + #historySection'),'空狀態卡要緊接歷史區');assert.ok(el('#historySection').compareDocumentPosition(el('#legacyRecordSection'))&4,'舊紀錄清單在歷史區之後');
  assert.equal(calls.filter(c=>c.path.startsWith('/api/transactions')&&c.method!=='GET').length,0);
});
test('刪除順序：已確認後的新GET可呈現同ID，沒有永久遮罩',async()=>{
  const saved=structuredClone(rows[0]),id=saved.id;await startDelete(id);deleted(id);rows.push({...saved,name:'本題確認後新資料'});await renderSubscriptions({showLoading:false});await settle();assert.ok(deleteButton(id));assert.match(el('.subscriptions-page').textContent,/本題確認後新資料/);assert.equal(deletes().length,1);
});
for(const state of ['duplicate','sync-error'])test(`刪除順序：${state}保留明確重載處置且不自動GET`,async()=>{
  const a=rows[0].id,wait=defer();deletePlans.push(async remove=>{await wait.promise;remove();return json({ok:true});});await startDelete(a);
  await renderSubscriptions({showLoading:false});await settle();
  if(state==='duplicate'){const row=deleteButton(a).closest('tr');row.after(row.cloneNode(true));}else el('.timeline-card').remove();
  const count=subscriptionReads().length;wait.resolve();await settle();deleted(a);assert.equal(subscriptionReads().length,count);const panel=el('[data-delete-reload]');assert.ok(panel);assert.match(panel.textContent,/刪除已完成/);
  panel.querySelector('button').click();await settle();assert.equal(subscriptionReads().length,count+1);assert.equal(deleteButton(a),undefined);assert.equal(el('[data-delete-reload]'),null);assert.equal(deletes().length,1);
});
for(const change of ['focus','modal-generation','hash','render'])test(`刪除確認窗期間${change}變更，不從過期起點取得焦點`,async()=>{
  const id=rows[0].id;let newer;
  window.confirm=()=>{
    if(change==='focus')el('#outside').focus();
    if(change==='modal-generation'){const owned=app.claimModalRoot();owned.release();}
    if(change==='hash')window.location.hash='#cards';
    if(change==='render')newer=renderSubscriptions({showLoading:false});
    return true;
  };
  await startDelete(id);await newer;await settle();deleted(id);assert.equal(deletes().length,1);
  assert.notEqual(document.activeElement,el('.subscriptions-workspace h2'));
  if(change==='focus')assert.equal(document.activeElement,el('#outside'));
  if(change==='hash')assert.equal(window.location.hash,'#cards');
});
test('刪除回焦：新窗世代開後撤銷且原鈕未移焦，工作仍不可復活',async()=>{
  const id=rows[0].id,wait=defer();deletePlans.push(async remove=>{remove();await wait.promise;return json({ok:true});});const button=await startDelete(id);
  const owned=app.claimModalRoot();owned.release();assert.equal(document.activeElement,button);wait.resolve();await settle();deleted(id);assert.equal(document.activeElement,document.body);
});
for(const empty of [false,true])test(`刪除回焦：同步提交${empty?'空白':'正常'}頁造成原鈕blur可回指定標題`,async()=>{
  if(empty){rows.splice(1);await renderSubscriptions({showLoading:false});await settle();}
  const id=rows[0].id,host=el('#view'),native=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');
  Object.defineProperty(host,'innerHTML',{configurable:true,get(){return native.get.call(this);},set(value){
    delete host.innerHTML;assert.equal(document.activeElement,deleteButton(id));document.activeElement.blur();native.set.call(this,value);
  }});
  await startDelete(id);deleted(id);assert.equal(document.activeElement,el(empty?'.subscriptions-page-head h1':'.subscriptions-workspace h2'));
});
test('刪除回焦：自動校正另讀仍沿自己的有效鏈完成一次',async()=>{
  const a=rows[0].id,b=rows[1].id;rows[1].status='lifetime';await startDelete(a);deleted(a);
  assert.equal(puts().length,1);assert.equal(puts()[0].path,'/api/subscriptions/'+b);assert.equal(rows[0].cycle,'lifetime');assert.equal(subscriptionReads().length,2);assert.equal(document.activeElement,el('.subscriptions-workspace h2'));assert.equal(el('.subscriptions-notice').textContent,'訂閱已刪除');
});
test('刪除確認：B舊快照在校正掃描前排除A，不發A校正PUT',async()=>{
  const a=rows[0].id,b=rows[1].id,del=defer(),read=defer();deletePlans.push(async remove=>{await del.promise;remove();return json({ok:true});});await startDelete(a);
  rows[0].expiryDate='2000-01-01';reads.push(async snap=>{await read.promise;return json(snap);});flag(b).focus();flag(b).click();await settle();written(b);
  del.resolve();await settle();deleted(a);read.resolve();await settle();assert.equal(deleteButton(a),undefined);assert.equal(puts().length,1);assert.equal(puts()[0].path,'/api/subscriptions/'+b);assert.equal(subscriptionReads().length,1);assert.ok(flag(b).classList.contains('flag-on'));
});
test('刪除確認：校正await期間的新確認於下一GET邊界釋放，不遮確認後資料',async()=>{
  const a=rows[0].id,b=rows[1].id,del=defer(),correct=defer(),saved=structuredClone(rows[0]);
  deletePlans.push(async remove=>{await del.promise;remove();return json({ok:true});});await startDelete(a);rows[1].status='lifetime';
  putPlans.push(async(row,body)=>{await correct.promise;Object.assign(row,body);return json(row);});const rendering=renderSubscriptions({showLoading:false});await settle();assert.equal(puts().length,1);assert.equal(puts()[0].path,'/api/subscriptions/'+b);
  del.resolve();await settle();deleted(a);assert.equal(deleteButton(a),undefined);rows.push({...saved,name:'本題新GET資料'});correct.resolve();await rendering;await settle();
  assert.equal(subscriptionReads().length,2);assert.ok(deleteButton(a));assert.match(el('.subscriptions-page').textContent,/本題新GET資料/);assert.equal(deletes().length,1);assert.equal(document.activeElement,document.body);
});
test('刪除確認：舊快照重複ID不猜刪哪列，錯誤重載不重送DELETE',async()=>{
  const a=rows[0].id,b=rows[1].id,del=defer(),read=defer();deletePlans.push(async remove=>{await del.promise;remove();return json({ok:true});});await startDelete(a);
  reads.push(async snap=>{await read.promise;return json([...snap,structuredClone(snap[0])]);});flag(b).focus();flag(b).click();await settle();written(b);
  del.resolve();await settle();deleted(a);read.resolve();await settle();assert.ok(el('#retrySubscriptions'));assert.match(el('.subscriptions-error-state').textContent,/訂閱身分重複/);assert.equal(deletes().length,1);el('#retrySubscriptions').click();await settle();assert.equal(deleteButton(a),undefined);assert.equal(deletes().length,1);
});
for(const state of ['ending','ended'])test(`刪除確認：原地移除${state}末列，空列與摘要同模型更新`,async()=>{
  rows[0].status=state;rows[0].active=state!=='ended';rows[0].endsOn=state==='ending'?'2099-12-01':'2026-01-01';await renderSubscriptions({showLoading:false});await settle();
  const a=rows[0].id,b=rows[1].id,wait=defer();deletePlans.push(async remove=>{await wait.promise;remove();return json({ok:true});});await startDelete(a);flag(b).focus();flag(b).click();await settle();written(b);
  const kept=flag(b),count=subscriptionReads().length;wait.resolve();await settle();deleted(a);assert.equal(subscriptionReads().length,count);assert.equal(flag(b),kept);assert.equal(document.activeElement,kept);assert.equal(el(`[data-list-key="${state}"] tbody`).textContent,state==='ending'?'尚無即將停用的服務':'尚無已停用的服務');assert.equal(el('.subscriptions-summary-item:last-child strong').textContent,'0 項');
});
for(const cancel of [false,true])test(`刪除回焦：${cancel?'取消':'成功'}後收掉document與window監聽`,async()=>{
  const active=new Map(),restore=[];
  for(const target of [document,window]){const add=target.addEventListener,remove=target.removeEventListener;target.addEventListener=function(type,fn,options){if(options===true)active.set(fn,(active.get(fn)||0)+1);return add.call(this,type,fn,options);};target.removeEventListener=function(type,fn,options){if(options===true&&active.has(fn)){const n=active.get(fn)-1;if(n)active.set(fn,n);else active.delete(fn);}return remove.call(this,type,fn,options);};restore.push(()=>{target.addEventListener=add;target.removeEventListener=remove;});}
  try{const id=rows[0].id,wait=defer();deletePlans.push(async remove=>{remove();await wait.promise;return json({ok:true});});await startDelete(id);assert.ok(active.size>0);if(cancel)el('#outside').focus();wait.resolve();await settle();deleted(id);assert.equal(active.size,0);}finally{restore.forEach(r=>r());}
});

const formReads = () => calls.filter(c => c.method === 'GET' && c.path === '/api/subscriptions');
const formReload = () => el('[data-form-reload] button');
async function submitEditedName(id, name) {
  const opener = [...document.querySelectorAll('[data-edit]')].find(button => button.dataset.edit === id);
  assert.ok(opener); opener.focus(); opener.click(); await settle();
  el('#f_name').value = name;
  el('#modalForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
}
async function pendingForm(writeAfter = false) {
  const id = rows[0].id, wait = defer(), name = `本題晚儲存-${serial}`;
  let applied = false;
  putPlans.push(async (row, body) => {
    if (writeAfter) await wait.promise;
    Object.assign(row, body); applied = true;
    const saved = structuredClone(row);
    if (!writeAfter) await wait.promise;
    return json(saved);
  });
  await submitEditedName(id, name);
  assert.equal(puts().length, 1);
  assert.equal(applied, !writeAfter);
  assert.equal(formReads().length, 0);
  el('[data-cancel]').click(); await settle();
  return { id, name, wait, applied: () => applied };
}
async function finishLateForm(job) {
  job.wait.resolve(); await settle();
  assert.equal(job.applied(), true);
  assert.equal(puts().find(call => call.path === '/api/subscriptions/' + job.id).status, 200);
}

for (const writeAfter of [false, true]) test(`表單確認｜A${writeAfter ? '晚實際寫入' : '已寫入晚回應'}不接管B，人工重讀確認新值`, async () => {
  const job = await pendingForm(writeAfter), idB = rows[1].id;
  try {
    flag(idB).focus(); flag(idB).click(); await settle(); written(idB);
    const page = el('.subscriptions-page'), button = flag(idB), notice = el('.subscriptions-notice');
    assert.equal(document.activeElement, button);
    const before = formReads().length;
    await finishLateForm(job);
    assert.equal(el('.subscriptions-page'), page, '較新B呈現不可被舊A表單續行取代；查 public/modules/subscriptions.js 與本題，重跑 node --test test/subscriptions-row-focus.test.js');
    assert.equal(flag(idB), button); assert.equal(el('.subscriptions-notice'), notice);
    assert.equal(document.activeElement, button); assert.equal(formReads().length, before);
    assert.equal(puts().length, 2); assert.equal(rows[0].name, job.name);
    assert.match(el('[data-form-reload]').textContent, /資料已儲存，請重新載入確認更新/);
    const reload = formReload(), read = defer();
    reads.push(async snap => { await read.promise; return json(snap); });
    reload.focus(); reload.click(); await settle();
    assert.equal(reload.disabled, true); reload.click(); await settle();
    assert.equal(formReads().length, before + 1);
    read.resolve(); await settle();
    assert.equal(puts().length, 2); assert.equal(formReload(), null);
    assert.match(el('.subscriptions-page').textContent, new RegExp(job.name));
    assert.equal(document.activeElement, el('.subscriptions-page-head h1'));
  } finally { job.wait.resolve(); await settle(); }
});

for (const closeBefore of [false, true]) test(`表單確認｜新窗${closeBefore ? '已關閉' : '仍開啟'}不授權舊續行，關閉後有入口`, async () => {
  const job = await pendingForm(), page = el('.subscriptions-page');
  try {
    app.openInfo('本題新窗', '<input id="form-later-window" data-modal-initial value="本題未儲存">');
    await settle();
    const field = el('#form-later-window'); field.focus();
    if (closeBefore) { el('.x-close').click(); await settle(); }
    const focus = document.activeElement;
    await finishLateForm(job);
    assert.equal(el('.subscriptions-page'), page); assert.equal(formReads().length, 0);
    assert.equal(document.activeElement, focus);
    if (!closeBefore) {
      assert.equal(formReload(), null); assert.equal(el('#form-later-window'), field);
      assert.equal(field.value, '本題未儲存');
      el('.x-close').click(); await settle();
    }
    assert.ok(formReload()); formReload().click(); await settle();
    assert.equal(formReads().length, 1); assert.equal(puts().length, 1); assert.equal(formReload(), null);
  } finally { job.wait.resolve(); await settle(); }
});

test('表單確認｜換頁只保存成功事實，回訂閱新讀取消化', async () => {
  const job = await pendingForm();
  try {
    window.location.hash = '#cards'; await settle();
    const html = el('#view').innerHTML;
    await finishLateForm(job);
    assert.equal(el('#view').innerHTML, html); assert.equal(formReload(), null);
    assert.equal(formReads().length, 0);
    window.location.hash = '#subscriptions'; await settle();
    assert.match(el('.subscriptions-page').textContent, new RegExp(job.name));
    assert.equal(formReads().length, 1); assert.equal(formReload(), null); assert.equal(puts().length, 1);
  } finally { job.wait.resolve(); await settle(); }
});

function expiredMaintenanceSeed(row) {
  const day = new Date(); day.setDate(day.getDate() - 2);
  const expiryDate = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  return { ...row, active:true, status:'active', endsOn:'', expiryDate, cycle:'monthly' };
}

test('表單確認｜合法到期快照確實維護寫入並收斂', async () => {
  const b = rows[1].id;
  Object.assign(rows[1], expiredMaintenanceSeed(rows[1]));
  const expiry = rows[1].expiryDate;
  await renderSubscriptions({ showLoading:false }); await settle();
  const writes = puts().filter(c => c.path === '/api/subscriptions/' + b);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].body, { status:'ended', active:false, endsOn:expiry });
  assert.equal(writes[0].status, 200);
  const stored = await (await fetch('/api/subscriptions')).json();
  assert.equal(stored.find(s => s.id === b).status, 'ended');
  assert.equal(stored.find(s => s.id === b).active, false);
  await renderSubscriptions({ showLoading:false }); await settle();
  assert.equal(puts().filter(c => c.path === '/api/subscriptions/' + b).length, 1);
});

test('表單確認｜較早GET不得消化後到成功或啟動過期維護', async () => {
  const job = await pendingForm(), read = defer(), page = el('.subscriptions-page');
  const b = rows[1].id, savedB = structuredClone(rows[1]);
  const keptCharts = ownLiveCharts();
  reads.push(async snap => {
    snap[1] = expiredMaintenanceSeed(snap[1]);
    await read.promise; return json(snap);
  });
  const render = renderSubscriptions({ showLoading: false });
  try {
    await settle(); assert.equal(formReads().length, 1);
    await finishLateForm(job);
    read.resolve(); await render; await settle();
    assert.equal(puts().filter(c => c.path === '/api/subscriptions/' + b).length, 0, '已知較早快照不可再發起 autoExpire 寫入；查 public/modules/subscriptions.js 與本題，重跑 node --test test/subscriptions-row-focus.test.js');
    assert.equal(puts().filter(c => c.path === '/api/subscriptions/' + job.id && c.body.name === job.name && c.status === 200).length, 1);
    assert.deepEqual(rows[1], savedB);
    assert.ok(keptCharts.length > 0); assert.ok(keptCharts.every(c => c.destroyed === 0));
    assert.equal(el('.subscriptions-page'), page);
    assert.ok(formReload(), '較早讀取不得清掉後到的表單成功；查 public/modules/subscriptions.js 與本題，重跑 node --test test/subscriptions-row-focus.test.js');
    formReload().click(); await settle();
    assert.equal(formReads().length, 2); assert.equal(formReload(), null);
    assert.equal(puts().length, 1); assert.equal(rows[1].status, 'active');
  } finally { job.wait.resolve(); read.resolve(); await render; await settle(); }
});

test('表單確認｜首次載入遇晚成功有終態入口而非永遠載入', async () => {
  const job = await pendingForm(), read = defer();
  reads.push(async snap => { await read.promise; return json(snap); });
  const render = renderSubscriptions();
  try {
    await settle(); assert.ok(el('.subscriptions-loading-state'));
    await finishLateForm(job); read.resolve(); await render; await settle();
    assert.equal(el('.subscriptions-loading-state'), null); assert.ok(formReload());
    formReload().click(); await settle();
    assert.equal(formReload(), null); assert.match(el('.subscriptions-page').textContent, new RegExp(job.name));
    assert.equal(puts().length, 1);
  } finally { job.wait.resolve(); read.resolve(); await render; await settle(); }
});

test('表單確認｜重讀失敗保留入口與頁面，重試只讀且不搶外部焦點', async () => {
  const job = await pendingForm();
  try {
    await finishLateForm(job);
    const page = el('.subscriptions-page'), reload = formReload();
    const keptCharts = ownLiveCharts();
    assert.ok(keptCharts.length > 0);
    assert.ok(reload); reads.push(() => json({ error: '本題確認讀取失敗' }, 503));
    reload.focus(); reload.click(); await settle();
    assert.equal(el('.subscriptions-page'), page); assert.equal(formReload(), reload);
    assert.equal(reload.disabled, false); assert.equal(document.activeElement, reload);
    assert.ok(keptCharts.every(c => c.destroyed === 0), '保留頁面的失敗不得銷毀圖表；查 public/modules/subscriptions.js 與本題，重跑 node --test test/subscriptions-row-focus.test.js');
    const read = defer(); reads.push(async snap => { await read.promise; return json(snap); });
    reload.click(); await settle(); el('#outside').focus(); read.resolve(); await settle();
    assert.equal(formReload(), null); assert.equal(document.activeElement, el('#outside'));
    assert.ok(keptCharts.every(c => c.destroyed === 1), '成功替換頁面必須清理舊圖表；查 public/modules/subscriptions.js 與本題，重跑 node --test test/subscriptions-row-focus.test.js');
    assert.equal(formReads().length, 2); assert.equal(puts().length, 1);
  } finally { job.wait.resolve(); await settle(); }
});

test('表單確認｜空列表登記可呈現，晚成功不復活已刪列', async () => {
  const job = await pendingForm();
  try {
    for (const id of rows.map(row => row.id)) {
      el(`[data-del="${id}"]`).click(); await settle();
    }
    assert.equal(rows.length, 0); assert.ok(el('#emptyAddSub'));
    const page = el('.subscriptions-page'), before = formReads().length;
    await finishLateForm(job);
    assert.equal(el('.subscriptions-page'), page); assert.equal(formReads().length, before);
    assert.ok(formReload()); assert.equal(el('.subs-table'), null);
    formReload().click(); await settle();
    assert.equal(formReload(), null); assert.ok(el('#emptyAddSub')); assert.equal(rows.length, 0);
  } finally { job.wait.resolve(); await settle(); }
});

test('表單確認｜寫入失敗不產生待確認，原表單可重試', async () => {
  const id = rows[0].id, original = structuredClone(rows); putFail = true;
  await submitEditedName(id, '本題重試名稱');
  assert.deepEqual(rows, original); assert.equal(formReload(), null); assert.equal(formReads().length, 0);
  assert.equal(el('#modalForm button[type="submit"]').disabled, false);
  putFail = false;
  el('#modalForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(rows[0].name, '本題重試名稱'); assert.equal(puts().length, 2);
  assert.equal(formReads().length, 1); assert.equal(formReload(), null); assert.equal(el('#modalForm'), null);
});

test('表單確認｜連續晚成功不被第一輪重讀清掉，較早終態不解鎖新讀取', async () => {
  const first = await pendingForm(), secondWait = defer(), oldRead = defer(), newRead = defer();
  const b = rows[1].id, secondName = `本題第二筆晚成功-${serial}`;
  putPlans.push(async (row, body) => { Object.assign(row, body); const saved = structuredClone(row); await secondWait.promise; return json(saved); });
  await submitEditedName(b, secondName); el('[data-cancel]').click(); await settle();
  try {
    await finishLateForm(first);
    const page = el('.subscriptions-page'), reload = formReload();
    reads.push(async snap => { await oldRead.promise; return json(snap); });
    reload.focus(); reload.click(); await settle(); assert.equal(reload.disabled, true);
    secondWait.resolve(); await settle();
    assert.equal(puts().length, 2); assert(puts().every(call => call.status === 200));
    oldRead.resolve(); await settle();
    assert.equal(el('.subscriptions-page'), page);
    assert.equal(formReload(), reload); assert.equal(reload.disabled, false);
    reads.push(async snap => { await newRead.promise; return json(snap); });
    reload.click(); await settle(); assert.equal(reload.disabled, true);
    const newest = defer();
    reads.push(async snap => { await newest.promise; return json(snap); });
    const render = renderSubscriptions({ showLoading: false }); await settle();
    newRead.resolve(); await settle(); assert.equal(reload.disabled, true);
    newest.resolve(); await render; await settle();
    assert.equal(formReload(), null); assert.match(el('.subscriptions-page').textContent, new RegExp(first.name));
    assert.match(el('.subscriptions-page').textContent, new RegExp(secondName));
    assert.equal(puts().length, 2); assert.equal(formReads().length, 3);
  } finally { first.wait.resolve(); secondWait.resolve(); oldRead.resolve(); newRead.resolve(); await settle(); }
});

for (const takeover of ['new-modal', 'opened-closed', 'navigate', 'keyboard', 'window-blur']) test(`表單確認｜重新載入後 ${takeover} 撤銷舊回焦`, async () => {
  const job = await pendingForm(), read = defer();
  try {
    await finishLateForm(job);
    reads.push(async snap => { await read.promise; return json(snap); });
    const reload = formReload(); reload.focus(); reload.click(); await settle();
    if (takeover === 'new-modal' || takeover === 'opened-closed') {
      app.openInfo('本題確認新窗', '<input id="confirmation-new-field" data-modal-initial value="本題內容">');
      await settle();
      if (takeover === 'opened-closed') {
        el('.x-close').click(); await settle();
        assert.equal(document.activeElement, el('.subscriptions-page-head h1'));
        // 關窗自己的回焦是合法對照；後續明確移焦才測舊重讀不得接管。
        el('#outside').focus();
      }
    }
    if (takeover === 'navigate') { window.location.hash = '#cards'; await settle(); }
    if (takeover === 'keyboard') document.dispatchEvent(new Event('keydown', { bubbles: true }));
    if (takeover === 'window-blur') window.dispatchEvent(new Event('blur'));
    const newerModal = el('#modal-root').innerHTML, otherPage = el('#view').innerHTML;
    read.resolve(); await settle();
    assert.equal(puts().length, 1);
    if (takeover === 'opened-closed') assert.equal(document.activeElement, el('#outside'), '新窗關閉後外部焦點不得被舊重讀搶回；查 public/modules/subscriptions.js 與本題，重跑 node --test test/subscriptions-row-focus.test.js');
    else assert.notEqual(document.activeElement, el('.subscriptions-page-head h1'));
    if (takeover === 'new-modal') {
      assert.equal(el('#modal-root').innerHTML, newerModal);
      assert.equal(document.activeElement, el('#confirmation-new-field'));
    }
    if (takeover === 'navigate') assert.equal(el('#view').innerHTML, otherPage);
  } finally { job.wait.resolve(); read.resolve(); await settle(); }
});

test('表單確認｜較舊刪除同步保留新提示及已刪狀態', async () => {
  const form = await pendingForm(), deletion = defer(), idB = rows[1].id;
  deletePlans.push(async remove => { remove(); await deletion.promise; return json({ ok: true }); });
  el(`[data-del="${idB}"]`).click(); await settle();
  // 下一張表單取得呈現資格但不成功；舊刪除只能同步其已確認事實。
  putFail = true;
  await submitEditedName(form.id, '本題未成功送出');
  assert.equal(puts().at(-1).status, 503);
  putFail = false;
  el('#modal-root .x-close')?.click(); await settle();
  try {
    await finishLateForm(form); assert.ok(formReload());
    const page = el('.subscriptions-page'), hint = el('[data-form-reload]');
    deletion.resolve(); await settle();
    assert.equal(el('.subscriptions-page'), page); assert.equal(el('[data-form-reload]'), hint);
    assert.equal(el(`[data-id="${idB}"]`), null);
    assert.equal(rows.some(row => row.id === idB), false);
  } finally { form.wait.resolve(); deletion.resolve(); await settle(); }
});

for (const closeBefore of [false, true]) test(`表單確認｜正常成功讀取在途遇新窗${closeBefore ? '已關閉' : '仍開啟'}，舊回覆不換頁`, async () => {
  const read = defer(), id = rows[0].id, page = el('.subscriptions-page');
  reads.push(async snap => { await read.promise; return json(snap); });
  try {
    await submitEditedName(id, '本題正常成功但讀取晚到');
    assert.equal(puts()[0].status, 200); assert.equal(el('#modalForm'), null);
    assert.equal(formReads().length, 1);
    app.openInfo('本題接管窗', '<input id="normal-later-field" data-modal-initial value="本題未存">');
    await settle();
    const field = el('#normal-later-field');
    if (closeBefore) { el('.x-close').click(); await settle(); }
    const focus = document.activeElement;
    read.resolve(); await settle();
    assert.equal(el('.subscriptions-page'), page); assert.equal(document.activeElement, focus);
    assert.equal(formReads().length, 1); assert.equal(puts().length, 1);
    if (!closeBefore) { assert.equal(el('#normal-later-field'), field); assert.equal(formReload(), null); el('.x-close').click(); await settle(); }
    assert.ok(formReload()); formReload().click(); await settle(); assert.equal(formReload(), null);
    assert.match(el('.subscriptions-page').textContent, /本題正常成功但讀取晚到/);
  } finally { read.resolve(); await settle(); }
});


for (const showLoading of [false, true]) test(`表單確認｜圖表在 ${showLoading ? 'loading替換' : '合法提交'} 時清理`, async () => {
  const charts = ownLiveCharts(), read = defer();
  assert.ok(charts.length > 0);
  reads.push(async snap => { await read.promise; return json(snap); });
  const render = renderSubscriptions({ showLoading });
  try {
    await settle();
    assert.ok(charts.every(c => c.destroyed === (showLoading ? 1 : 0)), '圖表清理須與實際頁面替換對齊；查 subscriptions.js 的 showLoading，重跑 node --test test/subscriptions-row-focus.test.js');
    assert.ok(charts.every(c => c.canvas.isConnected === !showLoading));
    if (showLoading) assert.ok(charts.every(c => c.connectedOnDestroy[0] === true), '清理必須早於移除 canvas；查 public/modules/subscriptions.js 與本題，重跑 node --test test/subscriptions-row-focus.test.js');
    read.resolve(); await render; await settle();
    assert.ok(charts.every(c => c.destroyed === 1), '合法提交須清理舊實例；查 subscriptions.js 的 destroyCharts，重跑 node --test test/subscriptions-row-focus.test.js');
    const newer = ownLiveCharts(); assert.ok(newer.length > 0);
    assert.ok(newer.every(c => !charts.includes(c) && c.destroyed === 0));
  } finally { read.resolve(); await render; await settle(); }
});

test('表單確認｜普通錯誤替換頁面仍清理圖表', async () => {
  const charts = ownLiveCharts(); assert.ok(charts.length > 0);
  reads.push(() => json({ error:'本題一般讀取失敗' }, 503));
  await renderSubscriptions({ showLoading:false }); await settle();
  assert.ok(el('#retrySubscriptions')); assert.ok(charts.every(c => c.destroyed === 1));
});


for (const fail of [false, true]) test(`表單確認｜舊圖表工作${fail ? '失敗' : '成功'}不清理較新實例`, async () => {
  const old = ownLiveCharts(), read = defer(); assert.ok(old.length > 0);
  reads.push(async snap => { await read.promise; return fail ? json({ error:'本題舊讀取錯誤' }, 503) : json(snap); });
  const pending = renderSubscriptions({ showLoading:true });
  try {
    await settle(); assert.ok(old.every(c => c.destroyed === 1));
    await renderSubscriptions({ showLoading:false }); await settle();
    const page = el('.subscriptions-page'), newer = ownLiveCharts(); assert.ok(newer.length > 0);
    assert.ok(newer.every(c => !old.includes(c) && c.destroyed === 0));
    read.resolve(); await pending; await settle();
    assert.equal(el('.subscriptions-page'), page);
    assert.ok(newer.every(c => c.canvas.isConnected && c.destroyed === 0), '舊終態不可銷毀較新圖表；查 subscriptions.js 的 finally，重跑 node --test test/subscriptions-row-focus.test.js');
  } finally { read.resolve(); await pending; await settle(); }
});

for (const at of [0, 1]) test(`名稱存成物件（不是文字）的訂閱，排第 ${at + 1} 筆｜訂閱頁照開、別筆照舊；排序、列印、刪除問句都過得去，開窗改好存得進去`, async t => {
  const rowOf = id => [...document.querySelectorAll('.subs-table tbody tr')].find(tr => tr.dataset.id === id);
  const reopen = async () => { window.location.hash = '#cards'; await settle(); window.location.hash = '#subscriptions'; await settle(); };
  const bad = rows[at], fine = rows[1 - at], soon = new Date(), asked = [], open = window.open; let printed = '';
  soon.setDate(soon.getDate() + 5);
  for (const row of rows) Object.assign(row, { category: '工具', email: 'Gmail', amount: 100 });   // 兩筆同類別、同金額：排序比到名稱才分得出先後
  bad.nextCharge = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;   // 近期要續費的才會畫上時間線
  window.open = () => ({ document: { open() {}, write(html) { printed += html; }, close() {} } });
  window.confirm = text => { asked.push(text); return false; };
  t.after(async () => { window.open = open; el('th[data-sort="when"]')?.click(); await settle(); });   // 排回原本的，不留給別題
  await reopen();
  const usual = rowOf(fine.id).outerHTML;

  bad.name = JSON.parse('{"toString":null}');   // 用 JSON.parse 造：手改過或壞掉的備份檔就是這樣讀進來的
  await reopen();
  const looks = when => assert.deepEqual([rowOf(bad.id)?.children[1].textContent.trim(), rowOf(fine.id)?.outerHTML], ['', usual], when);
  looks('一打開');
  assert.equal(document.querySelectorAll('.timeline .tl-point').length, 1, '前提：時間線真的畫了那一筆');
  el('th[data-sort="category"]').click(); await settle();
  looks('照類別排');
  assert.ok(el('th[data-sort="category"] .sort-tri.active'), '前提：真的照類別排過');
  el('#printSubs').click();
  assert.ok(printed.lastIndexOf(fine.name) > printed.indexOf('依類別檢視'), '報表要印到最後一節');
  el(`[data-del="${bad.id}"]`).click(); await settle();
  assert.deepEqual(asked, ['確定要刪除「」嗎？此動作無法復原。']);

  el(`[data-edit="${bad.id}"]`).click(); await settle();
  assert.equal(el('#f_name')?.value, '');
  el('#f_name').value = '本題補上的名稱';
  el('#modalForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.deepEqual(puts().map(c => [c.path, c.body.name]), [['/api/subscriptions/' + bad.id, '本題補上的名稱']]);
});

// 拖曳的題放在檔案最後：拖過之後，這一頁會記住「手動排序」
const trs = (list = 'active') => [...document.querySelectorAll(`[data-list-key="${list}"] tbody tr`)], shown = list => trs(list).map(tr => tr.dataset.id);
/** 把 list 那張表的 id 拖到 target 的下面（below）或上面；target 在別張表時，onto 寫那一張。jsdom 的列高是 0：座標大於 0 就算下面。 */
const drag = async (id, target, below, list, onto = list) => {
  trs(list).find(tr => tr.dataset.id === id).dispatchEvent(new window.Event('dragstart', { bubbles: true }));
  const drop = new window.Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(drop, 'clientY', { value: below ? 1 : -1 });
  trs(onto).find(tr => tr.dataset.id === target).dispatchEvent(drop); await settle();
};
/** 排回照續費日，還沒手動排過的樣子。 */
const byDate = async () => {
  for (let i = 0; i < 2 && el('[data-list-key="active"] th[data-sort="when"] .sort-tri').textContent !== '▲'; i++) { el('[data-list-key="active"] th[data-sort="when"]').click(); await settle(); }
  assert.equal(el('[data-list-key="active"] th[data-sort="when"] .sort-tri').textContent, '▲', '前提：照續費日排');
  calls = [];
};
/** 現在照哪一欄排；手動排的時候沒有。 */
const sorted = () => el('[data-list-key="active"] th .sort-tri.active')?.closest('th').dataset.sort;
/** 送出去的每一筆：編號、第幾個、回了什麼（斷線的沒有）。 */
const sent = () => puts().map(c => [c.path.split('/').at(-1), c.body.order, c.status]);
/** 右下角的話，和是不是紅色的。 */
const told = () => [...document.querySelectorAll('#toast-root .toast')].map(x => [x.textContent, x.classList.contains('err')]);
const OFF = '連不到理財中心，請看看它是不是關掉了';
/** 存一列；沒有那一列時，回的跟後端一樣（lib/routes/crud.js）：畫面要靠它的代號分辨，不靠那句字。 */
const saveRow = async (row, body) => row ? json(Object.assign(row, body)) : json({ error: 'not found', code: 'not_found' }, 404);
const refuse = async () => json({ error: '合成寫入失敗' }, 503), cut = async () => { throw new TypeError('合成斷線'); };
const cutAfterSaving = async (row, body) => { Object.assign(row, body); return cut(); };

test('拖曳排序：有一筆沒存成要說儲存失敗、清單照舊；再拖一次，整份每一筆都重寫', async () => {
  // 照續費日排的時候試：手動排的話，重畫就照帳本裡存到一半的排
  await byDate();
  const [a, b] = rows.map(r => r.id);
  rows.forEach((r, i) => { r.order = 3 + i; });   // 以前排過：沒存成的那一筆，帳本裡有順序，只是舊的
  assert.deepEqual(shown(), [a, b]);
  putPlans = [saveRow, refuse];
  await drag(a, b, true);
  assert.deepEqual([sent(), rows.map(r => r.order)], [[[b, 0, 200], [a, 1, 503]], [3, 0]], '前提：前一筆存好了、後一筆還是舊的順序');
  assert.deepEqual(told(), [['儲存失敗：合成寫入失敗', true]]);
  assert.deepEqual(shown(), [a, b], '沒存成，畫面不可以裝成已經換好');
  await renderSubscriptions({ showLoading: false }); await settle();
  assert.deepEqual([shown(), sorted()], [[a, b], 'when'], '之後重畫也不可以換成存到一半的順序');
  rows.find(r => r.id === b).order = 7;   // 上次存好的那一筆，這中間在別處又改過：不重送的話順序就錯了
  calls = []; putPlans = [saveRow, saveRow];
  await drag(a, b, true);
  assert.deepEqual(sent(), [[b, 0, 200], [a, 1, 200]], '上次存好的那一筆也要重送');
  assert.deepEqual([shown(), [b, a].map(id => rows.find(r => r.id === id).order)], [[b, a], [0, 1]]);
});
test('拖曳排序：頁面開著時別處刪掉一筆，其他的照新順序存好、畫面跟著換過去，刪掉的不再出現', async () => {
  const [a, b] = rows.map(r => r.id), c = `${serial}-c`;
  rows.push({ ...rows[0], id: c, name: '本題合成c' });
  await renderSubscriptions({ showLoading: false }); await settle();
  assert.deepEqual(shown(), [a, b, c]);
  rows.splice(1, 1);   // 別處刪掉 b：這一頁還看得到它
  calls = []; putPlans = [saveRow, saveRow, async () => json({ error: '那句字換了也一樣', code: 'not_found' }, 404)];
  await drag(c, a, false);
  assert.deepEqual(sent(), [[c, 0, 200], [a, 1, 200], [b, 2, 404]], '前置條件：刪掉的那一筆真的送過、真的找不到');
  assert.deepEqual(shown(), [c, a]);
  assert.deepEqual(told(), [], '其他都存好了，不可以說成儲存失敗');
});
for (const [kind, odd, onto] of [['數字', 7, true], ['清單', ['7'], true], ['數字', 7, false]]) test(`拖曳排序：編號是${kind}的那一筆，後端找不到、清單裡卻還在（拖${onto ? '到它下面' : '的就是它'}）：說儲存失敗，不可以當成別處刪掉了`, async () => {
  await byDate();
  rows[1].id = odd;
  await renderSubscriptions({ showLoading: false }); await settle();
  const ids = [rows[0].id, '7'];
  assert.deepEqual(shown(), ids);
  calls = []; putPlans = [async () => json({ error: '那句字換了也一樣', code: 'not_found' }, 404), saveRow];
  await (onto ? drag(ids[0], '7', true) : drag('7', ids[0], false));
  assert.deepEqual(sent(), [['7', 0, 404], [ids[0], 1, 200]], '前置條件：那一筆真的送過、真的找不到');
  assert.deepEqual(told(), [['儲存失敗', true]], '那一筆還在，不可以照抄後端說的找不到');
  assert.deepEqual([shown(), sorted()], [ids, 'when']);
});
for (const [when, plan, order] of [['還沒寫進帳本', cut, undefined], ['寫進帳本之後', cutAfterSaving, 1]]) test(`拖曳排序：有一筆${when}就斷線：說儲存失敗、清單照舊；再拖一次，整份重寫、換過去`, async () => {
  await byDate();
  const [a, b] = rows.map(r => r.id);
  assert.deepEqual(shown(), [a, b]);
  putPlans = [saveRow, plan];
  await drag(a, b, true);
  assert.deepEqual([sent(), rows.find(r => r.id === a).order], [[[b, 0, 200], [a, 1, undefined]], order], '前提：真的斷在該斷的地方');
  assert.deepEqual([told(), shown(), sorted()], [[['儲存失敗：' + OFF, true]], [a, b], 'when']);
  el('#toast-root').replaceChildren(); calls = []; putPlans = [saveRow, saveRow];
  await drag(a, b, true);
  assert.deepEqual([sent(), told(), shown()], [[[b, 0, 200], [a, 1, 200]], [], [b, a]]);
});
test('拖曳排序：一筆先斷線、另一筆慢慢才有結果，等每一筆都有結果才說，只說一次', async () => {
  await byDate();
  const [a, b] = rows.map(r => r.id), d = gate();
  putPlans = [cut, async () => { await d.promise; return refuse(); }];
  await drag(a, b, true);
  assert.deepEqual([puts().length, told(), shown()], [2, [], [a, b]], '前提：第一筆已經斷線、第二筆還在路上');
  d.resolve(); await settle();
  assert.deepEqual([sent(), told(), shown()], [[[b, 0, undefined], [a, 1, 503]], [['儲存失敗：' + OFF, true]], [a, b]]);
});
for (const [when, meanwhile, say] of [
  ['已經換到別頁：不在別頁說', async () => { window.location.hash = '#cards'; await settle(); assert.equal(el('.subs-table'), null, '前提：真的換了頁'); }, false],
  ['拖的是另一張表：照說', async (_, [c, d]) => {
    putPlans = [saveRow, saveRow]; await drag(c, d, true, 'ended');
    assert.deepEqual([shown('ended'), told()], [[d, c], []], '前提：另一張表不用等，真的存好了');
  }, true],
  ['點了「費用（月）」：照說，拖的那一次還是沒有存好', async () => {
    el('[data-list-key="active"] th[data-sort="feeMonth"]').click(); await settle(); assert.equal(sorted(), 'feeMonth');
  }, true],
  ['同一頁在背後重畫過：照說', async () => { await app.router(); await settle(); assert.ok(el('.subs-table')); }, true],
]) test(`拖曳排序：有一筆沒存成，還在存的時候${when}`, async () => {
  const gone = ['c', 'd'].map(x => `${serial}-${x}`), ids = rows.map(r => r.id), d = gate();
  for (const id of gone) rows.push({ ...rows[0], id, name: '本題停用' + id, status: 'ended', active: false, endsOn: '2026-07-07' });
  await renderSubscriptions({ showLoading: false }); await settle(); await byDate();
  assert.deepEqual([shown(), shown('ended')], [ids, gone]);
  putPlans = [async () => { await d.promise; return refuse(); }, saveRow];
  await drag(ids[0], ids[1], true);
  assert.deepEqual([sent(), told()], [[[ids[1], 0, undefined], [ids[0], 1, 200]], []], '前提：真的送出去了、真的還在等');
  await meanwhile(ids, gone);
  d.resolve(); await settle();
  assert.deepEqual(told(), say ? [['儲存失敗：合成寫入失敗', true]] : []);
});
/** 多一筆 c，照續費日排：a、b、c。 */
const three = async () => {
  const c = `${serial}-c`, [a, b] = rows.map(r => r.id);
  rows.push({ ...rows[0], id: c, name: '本題合成c' });
  await renderSubscriptions({ showLoading: false }); await settle(); await byDate();
  assert.deepEqual(shown(), [a, b, c]);
  return [a, b, c];
};
/** 送出去的每一筆：編號、第幾個。 */
const asked = () => puts().map(x => [x.path.split('/').at(-1), x.body.order]), now = () => [shown(), sorted(), told()];
/** 卡住一筆，放行才往下做。一題結束一定放行：存檔排成一列，前一題的不放，後面的題都送不出去。 */
const held = (d, then) => async (row, body) => { await d.promise; return then(row, body); };
/** 前一次存完、換好畫面、後一次也做完，要好幾輪。 */
const through = async () => { for (let i = 0; i < 4; i++) await settle(); }, gates = [];
const gate = () => { gates.push(defer()); return gates.at(-1); };
afterEach(async () => { if (!gates.length) return; for (const d of gates.splice(0)) d.resolve(); await through(); });
test('拖曳排序：同一張表又拖了一次：前一次每一筆都存好、換好畫面才送後一次，帳本裡不會混著兩次的順序', async () => {
  const [a, b, c] = await three(), d = gate(), e = gate(), first = [[c, 0], [a, 1], [b, 2]];
  putPlans = [saveRow, held(d, saveRow), saveRow]; await drag(c, a, false);   // 要的是 c、a、b；a 那一筆卡在路上
  putPlans = Array(3).fill(saveRow); await drag(a, c, true);   // 要的是 b、c、a
  assert.deepEqual([asked(), now()], [first, [[a, b, c], 'when', []]], '前一次還有一筆沒回，後一次一筆都不送');
  reads = [async snap => { await e.promise; return json(snap); }]; d.resolve(); await through();
  assert.deepEqual([asked(), reads, now()], [first, [], [[a, b, c], 'when', []]], '前一次的畫面還沒換好，也不送');
  e.resolve(); await through();
  assert.deepEqual([asked(), rows.map(r => [r.id, r.order]), now()], [[...first, [b, 0], [c, 1], [a, 2]], [[a, 2], [b, 0], [c, 1]], [[b, c, a], undefined, []]]);
});
for (const [how, plan] of [['被退回', refuse], ['寫好才斷線', cutAfterSaving]]) for (const whole of [true, false]) test(`拖曳排序：前一次有一筆${how}、後一次已經在等：前一次的不說；後一次照樣整份重寫，${whole ? '存好了就換' : '也沒存成，只說後一次的'}`, async () => {
  const [a, b, c] = await three(), d = gate();
  putPlans = [held(d, plan), saveRow, saveRow]; await drag(c, a, false);
  putPlans.push(saveRow, saveRow, whole ? saveRow : async () => json({ error: '合成的另一句' }, 503)); await drag(a, c, true);
  assert.equal(puts().length, 3, '前提：後一次還在等');
  d.resolve(); await through();
  assert.deepEqual([asked().slice(3), rows.map(r => r.order), now()], [[[b, 0], [c, 1], [a, 2]], [whole ? 2 : 1, 0, 1], whole ? [[b, c, a], undefined, []] : [[a, b, c], 'when', [['儲存失敗：合成的另一句', true]]]]);
});
test('拖曳排序：別處刪掉一筆，前一次存好、正在換畫面的時候又拖一次、那一次沒存成：先換成前一次的，再說一次失敗，之後清單不再動', async () => {
  const [a, b, c] = await three(), e = gate(), changes = [], watch = new window.MutationObserver(list => { for (const m of list) if (m.addedNodes.length) changes.push(m.target.id === 'view' ? shown().join() : '說'); });
  rows.splice(1, 1);   // 別處刪掉 b：這一頁還看得到它
  putPlans = Array(3).fill(saveRow); reads = [async snap => { await e.promise; return json(snap); }]; await drag(c, a, false);   // 要的是 c、a、b
  assert.deepEqual([asked().length, reads, now()], [3, [], [[a, b, c], 'when', []]], '前提：前一次存好了、畫面還沒換');
  putPlans = [saveRow, refuse, saveRow]; await drag(a, b, true);   // 要的是 b、a、c；a 被退回
  for (const id of ['view', 'toast-root']) watch.observe(el('#' + id), { childList: true });
  e.resolve(); await through(); watch.disconnect();
  assert.deepEqual([sent().slice(3), rows.map(r => [r.id, r.order])], [[[b, 0, 404], [a, 1, 503], [c, 2, 200]], [[a, 1], [c, 2]]], '前提：後一次真的送了、真的被退回');
  assert.deepEqual([changes, now()], [[[c, a].join(), '說'], [[c, a], undefined, [['儲存失敗：合成寫入失敗', true]]]]);
});
test('拖曳排序：前一次寫好才斷線，後一次存好、換好畫面，這時程式關掉了：清單留著，不再去讀', async () => {
  const [a, b, c] = await three(), d = gate();
  putPlans = [saveRow, held(d, cutAfterSaving), saveRow]; await drag(c, a, false);
  putPlans.push(...Array(3).fill(saveRow)); await drag(a, c, true);
  reads = [async snap => json(snap), cut, cut]; d.resolve(); await through();
  assert.deepEqual([now(), reads.length], [[[b, c, a], undefined, []], 2], '只有後一次存好之後讀過一次');
});
for (const [twice, looks] of [[false, '那一次'], [true, '兩次']]) test(`拖曳排序：${twice ? '連拖兩次，還在存' : '還在存'}的時候點了「費用（月）」：照點的排，${looks}存好了也不切回手動`, async () => {
  const [a, b, c] = await three(), d = gate();   // c 的費用跟 a 一樣：照費用排是 a、c、b，照拖的是 c、a、b
  putPlans = [held(d, saveRow), saveRow, saveRow]; await drag(c, a, false);
  if (twice) { putPlans.push(...Array(3).fill(saveRow)); await drag(b, a, false); }
  el('[data-list-key="active"] th[data-sort="feeMonth"]').click(); await settle();
  assert.deepEqual(now(), [[a, c, b], 'feeMonth', []], '前提：真的照費用排了');
  d.resolve(); await through();
  assert.deepEqual([asked().length, now()], [twice ? 6 : 3, [[a, c, b], 'feeMonth', []]]);
});
test('拖曳排序：連拖兩次，中間點過「費用（月）」：最後拖的那一次存好，切成手動、照它排', async () => {
  const [a, b, c] = await three(), d = gate();
  putPlans = [held(d, saveRow), saveRow, saveRow]; await drag(b, a, false);
  el('[data-list-key="active"] th[data-sort="feeMonth"]').click(); await settle();
  assert.deepEqual(now(), [[a, c, b], 'feeMonth', []]);
  putPlans.push(...Array(3).fill(saveRow)); await drag(a, c, true);   // 照眼前的 a、c、b 算，要的是 c、a、b；照資料原本的先後算會是 b、c、a
  d.resolve(); await through();
  assert.deepEqual(now(), [[c, a, b], undefined, []]);
});
for (const whole of [true, false]) test(`拖曳排序：連拖兩次，第一次還沒存完就換到別頁：後一次照樣送出去，${whole ? '存好了也不在別頁重畫' : '沒存成也不在別頁說'}`, async () => {
  const [a, b, c] = await three(), d = gate();
  putPlans = [held(d, saveRow), saveRow, saveRow]; await drag(c, a, false);
  putPlans.push(saveRow, whole ? saveRow : refuse, saveRow); await drag(a, c, true);
  window.location.hash = '#cards'; await settle(); assert.equal(el('.subs-table'), null, '前提：真的換了頁');
  d.resolve(); await through();
  assert.deepEqual([asked().slice(3), rows.map(r => r.order), el('.subs-table'), told()], [[[b, 0], [c, 1], [a, 2]], [2, 0, whole ? 1 : 0], null, []]);
});
test('拖曳排序：前一次存好、畫到一半出錯，後一次照樣存、照樣換', async () => {
  const [a, b, c] = await three(), d = gate(), bad = JSON.parse('{"toString":null}');   // 金額轉不成數字：清單讀得到，算總額的時候才拋錯
  putPlans = [held(d, saveRow), saveRow, saveRow]; await drag(c, a, false);
  putPlans.push(...Array(3).fill(saveRow)); await drag(a, c, true);
  reads = [async snap => json(snap.map(s => ({ ...s, amount: bad })))]; d.resolve(); await through();
  assert.deepEqual([reads, asked().slice(3), now()], [[], [[b, 0], [c, 1], [a, 2]], [[b, c, a], undefined, []]]);
});
test('拖曳排序：兩張表各拖一次，先拖的那一張比較晚存好，另一張不用等；各換成自己的新順序', async () => {
  const [a, b] = rows.map(r => r.id), [x, y] = ['x', 'y'].map(k => `${serial}-${k}`), d = gate();
  for (const id of [x, y]) rows.push({ ...rows[0], id, name: '本題停用' + id, status: 'ended', active: false, endsOn: '2026-07-07' });
  await renderSubscriptions({ showLoading: false }); await settle(); await byDate();
  putPlans = [held(d, saveRow), saveRow]; await drag(a, b, true);
  putPlans = [saveRow, saveRow]; await drag(x, y, true, 'ended');
  assert.deepEqual([shown(), shown('ended')], [[a, b], [y, x]], '前提：後拖的那一張先換好');
  d.resolve(); await settle();
  assert.deepEqual([shown(), sorted(), shown('ended'), told()], [[b, a], undefined, [y, x], []]);
});
test('拖曳排序：兩張表各自拖，後拖的那一張沒存成，先拖的那一張存好了照樣換', async () => {
  const [a, b] = rows.map(r => r.id), [x, y] = ['x', 'y'].map(k => `${serial}-${k}`), d = gate();
  for (const id of [x, y]) rows.push({ ...rows[0], id, name: '本題停用' + id, status: 'ended', active: false, endsOn: '2026-07-07' });
  await renderSubscriptions({ showLoading: false }); await settle(); await byDate();
  putPlans = [held(d, saveRow), saveRow]; await drag(x, y, true, 'ended');
  putPlans = [saveRow, refuse]; await drag(a, b, true);
  assert.deepEqual([now(), shown('ended')], [[[a, b], 'when', [['儲存失敗：合成寫入失敗', true]]], [x, y]], '前提：上面那張說了失敗，下面那張還在等');
  d.resolve(); await settle();
  assert.deepEqual([now(), shown('ended')], [[[a, b], 'when', [['儲存失敗：合成寫入失敗', true]]], [y, x]]);
});
test('拖曳排序：這一頁上剛刪掉一筆、原地拿掉沒有重讀，再拖一次：只送還在的那幾筆', async () => {
  const [a, b, c] = await three(), wait = defer();
  deletePlans.push(async remove => { await wait.promise; remove(); return json({ ok: true }); }); await startDelete(a);
  await renderSubscriptions({ showLoading: false }); await settle(); calls = [];
  wait.resolve(); await settle();
  assert.deepEqual([shown(), subscriptionReads().length], [[b, c], 0], '前提：那一筆原地拿掉，沒有重讀');
  putPlans = [saveRow, saveRow]; await drag(c, b, false);
  assert.deepEqual([sent(), shown(), told()], [[[c, 0, 200], [b, 1, 200]], [c, b], []]);
});
test('拖曳排序：「即將停用」那一張也能拖', async () => {
  const [x, y] = ['x', 'y'].map(k => `${serial}-${k}`);
  for (const id of [x, y]) rows.push({ ...rows[0], id, name: '本題快停用' + id, status: 'ending', endsOn: '2099-12-07' });
  await renderSubscriptions({ showLoading: false }); await settle(); calls = [];
  assert.deepEqual(shown('ending'), [x, y]);
  putPlans = [saveRow, saveRow]; await drag(x, y, true, 'ending');
  assert.deepEqual([sent(), shown('ending'), told()], [[[y, 0, 200], [x, 1, 200]], [y, x], []]);
});
/** 早先的備份收得進這幾種編號：轉不成文字的；印出來跟 b 一樣、型別卻不同的。 */
const odds = [['轉不成文字', () => JSON.parse('{"toString":null}')], ['是清單、印出來跟要拖的那張表裡的一筆一樣', b => [b]]];
for (const [kind, make] of odds) for (const [how, plan, say] of [['別處刪掉一筆', saveRow, []], ['有一筆被退回', refuse, [['儲存失敗：合成寫入失敗', true]]]]) test(`拖曳排序：別張表有一筆編號${kind}的舊資料，${how}：${say.length ? '照說' : '其他的照樣換過去，不說'}`, async () => {
  const c = `${serial}-c`, [a, b] = rows.map(r => r.id);
  rows.push({ ...rows[0], id: c, name: '本題合成c' });
  rows.unshift({ ...rows[0], id: make(b), name: '本題停用', status: 'ended', active: false, endsOn: '2026-07-07' });   // 排第一筆：比對別筆以前就會碰到它
  await renderSubscriptions({ showLoading: false }); await settle(); await byDate();
  assert.deepEqual([shown(), trs('ended').length], [[a, b, c], 1]);
  if (!say.length) rows.splice(2, 1);
  putPlans = [saveRow, saveRow, plan];
  await drag(c, a, false);
  assert.deepEqual(sent(), [[c, 0, 200], [a, 1, 200], [b, 2, say.length ? 503 : 404]], '前提：b 沒有存進去');
  assert.deepEqual([shown(), told()], [say.length ? [a, b, c] : [c, a], say]);
});
test('拖曳排序：同一張表有一筆編號轉不成文字：那一筆送不出去，其他的照樣存、照樣換；拖到它那裡的排到最後', async () => {
  const [a, b] = rows.map(r => r.id);
  rows.splice(1, 0, { ...rows[0], id: JSON.parse('{"toString":null}'), name: '本題合成c' });
  await renderSubscriptions({ showLoading: false }); await settle(); await byDate();
  assert.deepEqual(shown(), [a, '', b]);
  putPlans = Array(2).fill(saveRow); await drag(b, a, false);
  assert.deepEqual([sent(), shown(), told()], [[[b, 0, 200], [a, 1, 200]], [b, a, ''], []]);
  calls = []; putPlans = Array(2).fill(saveRow); await drag(b, '', false);
  assert.deepEqual([sent(), shown(), told()], [[[a, 0, 200], [b, 1, 200]], [a, b, ''], []]);
});
test('拖曳排序：放回自己身上、放到別張表上，都不存', async () => {
  const [a, b] = rows.map(r => r.id), x = `${serial}-x`;
  rows.push({ ...rows[0], id: x, name: '本題停用', status: 'ended', active: false, endsOn: '2026-07-07' });
  await renderSubscriptions({ showLoading: false }); await settle(); await byDate();
  assert.deepEqual([shown(), shown('ended')], [[a, b], [x]]);
  await drag(a, a, true); await drag(a, x, true, 'active', 'ended');
  assert.deepEqual([calls, shown(), shown('ended'), told()], [[], [a, b], [x], []]);
});
test('拖曳排序：同一張表有兩筆印出來一樣，文字編號的那一筆在別處刪掉了、編號是清單的那一筆還在：說儲存失敗', async () => {
  const [a, b] = rows.map(r => r.id);
  rows.push({ ...rows[0], id: [b], name: '本題合成c' });
  await renderSubscriptions({ showLoading: false }); await settle(); await byDate();
  assert.deepEqual(shown(), [a, b, b]);
  rows.splice(1, 1); putPlans = Array(3).fill(saveRow); await drag(b, a, false);
  assert.deepEqual([sent(), rows.map(r => r.order)], [[[b, 0, 404], [a, 1, 200], [b, 2, 404]], [1, undefined]], '前提：兩筆都找不到，清單編號的那一筆還在');
  assert.deepEqual([shown(), sorted(), told()], [[a, b, b], 'when', [['儲存失敗', true]]]);
});
