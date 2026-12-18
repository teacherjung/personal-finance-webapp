// @ts-check
// 日常數字不誤導（全盤評估第 4 支）：總覽「一切正常」、設定頁匯率格、訂閱頁拿掉「記一筆」後的舊紀錄清單。
// 做法同 test/wording-pages-ui.test.js：jsdom 給全域、fetch 假櫃檯、真的 import 整張 app.js。不可與別的考題合檔。
// 守不到：真瀏覽器排版與顏色；真的網路抓匯率（這裡的報價是假櫃檯回的）。
/* global document, location */   // boot() 把 jsdom 的 document 定到 globalThis（node --test 每檔一個行程）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const SUMMARY = {
  cashflow: { month: '2026-08', income: 0, expense: 0, net: 0 }, cashflowHistory: [], snapshots: [], goalTrack: null,
  reminders: [{ key: 'ins-pay-p1', level: 'danger', module: '保險', title: '「合成保單」繳費日已過 3 天', detail: '' }],
  ib: { totalPnl: 0, totalValue: 0, count: 0, hasLoan: false }, subscriptions: { monthly: 0, count: 0, yearly: 0 },
  netWorth: 0, assets: 0, liabilities: 0, byClass: {}, defaultFx: [], missingFx: [],
};
/** @type {Record<string, any>} */
const API = {
  '/api/summary': SUMMARY,
  // 那則提醒不是新的（第二次打開起），差異引擎就判平靜
  '/api/insights': { seenAt: '2026-08-02T00:00:00.000Z', calm: true, reminders: { new: [], ongoing: [], cleared: [] }, tierChanges: [] },
  '/api/accounts': [], '/api/cards': [{ id: 'k1', name: '甲卡', type: 'credit', lastFour: '1234' }],
  '/api/categories': { 飲食: ['超市'], 其他: [] }, '/api/income-categories': {}, '/api/transfer-subcategories': [],
  '/api/transactions': [],
  '/api/statement/health': { items: [], dismissed: 0 }, '/api/statement/rules': { rules: null }, '/api/statement/learned/orphans': { items: [], total: 0 },
  '/api/quotes': { 'TWD=X': { price: 29.876, currency: 'TWD' }, 'GBPTWD=X': null, 'JPYTWD=X': { price: 0.2034, currency: 'TWD' } },
  '/api/subscriptions': [{ id: 's1', name: '合成影音', category: '娛樂', amount: 390, cycle: 'monthly', card: '甲卡', status: 'active', active: true, since: '2026-06', nextCharge: '2099-12-01' }],
  '/api/history': [],
};
const SETTINGS0 = () => ({ usdTwd: 32.5, fxTwd: { GBP: 40.1, JPY: 0.21 } });
// 設定用一份會被 PUT 改到的假存檔，合併規則同 lib/repo.js updateSettings（頂層蓋、fxTwd 逐幣別合併），回傳存後的設定。
/** @type {any} */ let settingsStore = SETTINGS0();
/** 設了就讓 PUT /api/settings 存好之後等它放行才回應（模擬晚到的回應）。 @type {Promise<void>|null} */
let holdSettingsPut = null;
/** 設了就讓報價請求等它放行才回應（讓整頁重畫比寫回先發生）。 @type {Promise<void>|null} */
let holdQuotes = null;
/** @type {{method:string, path:string, body:any}[]} */
const calls = [];

/** @type {any} */ let app;
async function boot() {
  if (app) return;
  const dom = new JSDOM('<!doctype html><html><body><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div></body></html>',
    { url: 'http://localhost/#dashboard', pretendToBeVisual: true });
  const win = /** @type {any} */ (dom.window);
  for (const k of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) {
    Object.defineProperty(globalThis, k, { value: k === 'window' ? win : win[k], configurable: true, writable: true });
  }
  Object.defineProperty(globalThis, 'Chart', { configurable: true, writable: true, value: class { destroy() {} } });
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init) => {
    const path = String(url).split('?')[0];
    const method = init?.method || 'GET';
    calls.push({ method, path: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path === '/api/quotes' && holdQuotes) await holdQuotes;
    let body = method === 'GET' && Object.hasOwn(API, path) ? API[path] : {};
    if (path === '/api/settings') {
      const patch = init?.body ? JSON.parse(String(init.body)) : {};
      if (method === 'PUT') settingsStore = { ...settingsStore, ...patch, fxTwd: { ...settingsStore.fxTwd, ...(patch.fxTwd || {}) } };
      body = structuredClone(settingsStore);
      if (method === 'PUT' && holdSettingsPut) await holdSettingsPut;
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  app = await import('../public/app.js');
  await app.bootSettled;
  await settle();
}
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 1)); };
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const text = (/** @type {string} */ sel) => String(el(sel)?.textContent ?? '').replace(/\s+/g, ' ');
const go = async (/** @type {string} */ hash) => { location.hash = hash; await app.router(); await settle(); };

test('總覽：還有高優先提醒沒處理時，沒有新變化也不寫「一切正常」，那一件直接攤開', async () => {
  await boot();
  await go('#dashboard');
  assert.doesNotMatch(text('#insightBlock'), /一切正常/);
  assert.match(text('#insightBlock'), /沒有新變化，還有 1 件要處理/);
  assert.ok(el('#insightBlock .dins-ongoing')?.open, '持續中的那幾件要攤開');
  assert.match(text('#insightBlock .dins-ongoing'), /合成保單/);
});

test('總覽：持續中的只有一般提示時，照舊寫一切正常、收合', async () => {
  await boot();
  const r = SUMMARY.reminders[0];
  r.level = 'info';
  try {
    await go('#dashboard');
    assert.match(text('#insightBlock'), /今天市場平靜，一切正常/);
    assert.doesNotMatch(text('#insightBlock'), /件要處理/);
    assert.equal(el('#insightBlock .dins-ongoing')?.open, false);
  } finally { r.level = 'danger'; }
});

test('設定頁：抓到過匯率時那一格只給看，儲存那張卡不送匯率（送 null 會改用預設 31）', async () => {
  await boot();
  await go('#settings');
  assert.match(text('#usdTwdNow'), /現在用 32\.5/);
  assert.doesNotMatch(text('#usdTwdNow'), /自動/, '存檔分不出手填或抓到的，不可講來源');
  assert.equal(el('#usdTwd'), null, '抓到過就不給手填欄');
  calls.length = 0;
  el('#saveFxCash').click();
  await settle();
  const put = calls.find(c => c.method === 'PUT' && c.path.endsWith('/api/settings'));
  assert.ok(put, '儲存要真的送出');
  assert.equal(Object.hasOwn(put.body, 'usdTwd'), false, `不可送匯率（實際 ${JSON.stringify(put.body)}）`);
});

test('設定頁：「立即更新」只送這次抓到的幣別，別處剛存的英鎊不被蓋回舊值', async () => {
  await boot();
  await go('#settings');
  calls.length = 0;
  settingsStore.fxTwd.GBP = 42.2;   // 開頁之後別的分頁存了新的英鎊；這次報價抓不到英鎊
  try {
    el('#refreshFx').click();
    await settle();
    const quote = calls.find(c => c.path.startsWith('/api/quotes'));
    assert.ok(quote, '要抓報價');
    assert.deepEqual(decodeURIComponent(quote.path.split('symbols=')[1]).split(','), ['TWD=X', 'GBPTWD=X', 'JPYTWD=X']);
    const put = calls.find(c => c.method === 'PUT' && c.path === '/api/settings');
    assert.ok(put && calls.indexOf(put) > calls.indexOf(quote), '抓完報價才寫回');
    assert.deepEqual(put.body, { usdTwd: 29.876, fxTwd: { JPY: 0.2034 } }, '沒抓到的英鎊不可放進寫回內容');
    assert.equal(settingsStore.fxTwd.GBP, 42.2, '別處存的英鎊要還在');
    assert.equal(settingsStore.usdTwd, 29.876, '抓到的美元要寫進去');
    assert.match(text('#usdTwdNow'), /現在用 29\.876/);
    assert.equal(el('#refreshFx').disabled, false);
  } finally { settingsStore = SETTINGS0(); }
});

test('設定頁：匯率卡的儲存還沒回來前不能按立即更新，反過來也一樣（晚到的回應會把字改回舊值）', async () => {
  await boot();
  await go('#settings');
  let release = () => {};
  try {
    holdSettingsPut = new Promise(r => { release = r; });
    el('#saveFxCash').click();
    await settle();
    assert.equal(el('#refreshFx').disabled, true, '儲存在路上時立即更新要停用');
    assert.equal(el('#saveFxCash').disabled, true);
    release(); await settle();
    assert.equal(el('#refreshFx').disabled, false);
    assert.equal(el('#saveFxCash').disabled, false);
    holdSettingsPut = new Promise(r => { release = r; });
    el('#refreshFx').click();
    await settle();
    assert.equal(el('#saveFxCash').disabled, true, '立即更新在路上時儲存要停用');
    release(); await settle();
    assert.equal(el('#saveFxCash').disabled, false);
    assert.equal(el('#refreshFx').disabled, false);
  } finally { holdSettingsPut = null; release(); settingsStore = SETTINGS0(); }
});

test('設定頁：匯率儲存還在路上時整頁重畫，新按鈕也鎖住；舊回應回來後畫面跟存檔一致', async () => {
  await boot();
  await go('#settings');
  let release = () => {};
  try {
    holdSettingsPut = new Promise(r => { release = r; });
    el('#saveFxCash').click();
    await settle();
    const oldBtn = el('#refreshFx');
    calls.length = 0;
    const { renderSettings } = await import('../public/modules/settings.js');
    await renderSettings(); await settle();
    assert.notEqual(el('#refreshFx'), oldBtn, '前提：真的換了一組新按鈕');
    assert.equal(el('#refreshFx').disabled, true, '重畫後立即更新仍要鎖住');
    assert.equal(el('#saveFxCash').disabled, true, '重畫後儲存仍要鎖住');
    el('#refreshFx').click(); await settle();
    await el('#refreshFx').onclick(); await settle();   // 停用的鈕點不到；直接叫處理函式驗模組裡的鎖
    assert.equal(calls.filter(c => c.path.startsWith('/api/quotes')).length, 0, '鎖住時點了也不抓');
    release(); await settle();
    assert.equal(el('#refreshFx').disabled, false, '跑完要解開新畫面上的按鈕');
    assert.equal(el('#saveFxCash').disabled, false);
    holdQuotes = new Promise(r => { release = r; });
    el('#refreshFx').click(); await settle();
    await renderSettings(); await settle();   // 重畫時還沒寫回，畫面讀到的是舊的 32.5
    assert.equal(text('#usdTwdNow').trim(), '現在用 32.5', '前提：重畫時讀到的是寫回前的值');
    release(); await settle();
    assert.equal(settingsStore.usdTwd, 29.876);
    assert.equal(text('#usdTwdNow').trim(), '現在用 29.876', '畫面要跟存檔一致');
  } finally { holdSettingsPut = null; holdQuotes = null; release(); settingsStore = SETTINGS0(); }
});

test('設定頁：從沒抓到過匯率才給手填欄；空白儲存不送 null', async () => {
  await boot();
  settingsStore = { fxTwd: {} };
  try {
    await go('#settings');
    assert.match(text('#usdTwdNow'), /還沒抓到，暫用預設 31/);
    assert.ok(el('#usdTwd'), '從沒抓到過要有手填欄');
    calls.length = 0;
    el('#saveFxCash').click();
    await settle();
    let put = calls.find(c => c.method === 'PUT' && c.path === '/api/settings');
    assert.equal(Object.hasOwn(put.body, 'usdTwd'), false, '空白不可送 null');
    el('#usdTwd').value = '30.2';
    calls.length = 0;
    el('#saveFxCash').click();
    await settle();
    put = calls.find(c => c.method === 'PUT' && c.path === '/api/settings');
    assert.equal(put.body.usdTwd, 30.2);
    assert.equal(text('#usdTwdNow').trim(), '現在用 30.2', '存好後那一行字要照存進去的數字換，不可還寫暫用預設');
    assert.equal(el('#usdTwd'), null, '存進匯率後手填欄收起來');
    await go('#settings');
    assert.equal(text('#usdTwdNow').trim(), '現在用 30.2', '重新打開也不可說成自動抓的');
  } finally { settingsStore = SETTINGS0(); }
});

test('訂閱頁：沒有「記一筆」；以前用它記的列出來、不動資料，匯入的與別的手記不列', async () => {
  await boot();
  API['/api/transactions'] = [
    { id: 't1', date: '2026-07-03', type: 'expense', amount: 390, account: '甲卡', note: '合成影音（訂閱月費）' },
    { id: 't2', date: '2026-09-01', type: 'expense', amount: 1200, account: '乙帳戶', note: '合成雲端<b>（訂閱年費）' },
    { id: 't3', date: '2026-07-05', type: 'expense', amount: 390, account: '甲卡', note: '合成影音（訂閱月費）', stmtRef: 'k1|2026-07-05|390|x' },
    { id: 't4', date: '2026-07-06', type: 'expense', amount: 390, account: '丙帳戶', note: '合成影音（訂閱月費）', bankRef: 'b1' },
    { id: 't5', date: '2026-07-07', type: 'expense', amount: 50, account: '甲卡', note: '午餐' },
    { id: 't6', date: '2026-07-08', type: 'income', amount: 390, account: '甲卡', note: '退款（訂閱月費）' },
  ];
  try {
    calls.length = 0;
    await go('#subscriptions');
    assert.equal(document.querySelectorAll('[data-record]').length, 0, '「記一筆」按鈕不可回來');
    assert.doesNotMatch(text('#view'), /記帳與停用標記/);
    const rows = [...document.querySelectorAll('#legacyRecordSection tbody tr')].map(tr => String(tr.textContent).replace(/\s+/g, ' ').trim());
    assert.equal(rows.length, 2, rows.join(' / '));
    assert.match(rows[0], /2026-09-01.*合成雲端<b>（訂閱年費）.*1,200 元.*乙帳戶/, '新的在上面，備註要跳脫');
    assert.match(rows[1], /2026-07-03.*合成影音（訂閱月費）.*390 元.*甲卡/);
    assert.match(text('#legacyRecordSection'), /記進銀行收支的 2 筆/);
    assert.match(text('#legacyRecordSection'), /不會自動刪/);
    assert.equal(calls.filter(c => c.path.startsWith('/api/transactions') && c.method !== 'GET').length, 0, '只讀不寫');
  } finally { API['/api/transactions'] = []; }
});

test('訂閱頁：沒有舊紀錄時那一塊是空的', async () => {
  await boot();
  await go('#subscriptions');
  assert.equal(el('#legacyRecordSection')?.innerHTML.trim(), '');
});
