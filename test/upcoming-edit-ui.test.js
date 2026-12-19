// @ts-check
// 總覽付款時間軸：點一列直接開那一筆的編輯窗、存好留在總覽並重畫。
// 做法同 test/daily-numbers-ui.test.js：jsdom 給全域、fetch 假櫃檯、真的 import 整張 app.js。不可與別的考題合檔。
// 守不到：真瀏覽器的排版與捲動位置；後端怎麼合併收到的欄位（各集合自己的考題守）。
/* global document, location */   // boot() 把 jsdom 的 document 定到 globalThis（node --test 每檔一個行程）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const ITEMS = [
  { kind: 'card', id: 'k1', name: '甲卡', date: '2026-08-04', days: 2, amount: null },
  { kind: 'subscription', id: 's1', name: '合成影音', date: '2026-08-05', days: 3, amount: 390 },
  { kind: 'insurance', id: 'p1', name: '合成保單', date: '2026-08-09', days: 7, amount: 4200 },
];
const SUMMARY = {
  cashflow: { month: '2026-08', income: 0, expense: 0, net: 0 }, cashflowHistory: [], snapshots: [], goalTrack: null, reminders: [],
  ib: { totalPnl: 0, totalValue: 0, count: 0, hasLoan: false }, subscriptions: { monthly: 0, count: 0, yearly: 0 },
  netWorth: 0, assets: 0, liabilities: 0, byClass: {}, defaultFx: [], missingFx: [],
  upcomingPayments: { horizonDays: 30, total: 4590, unknownAmountCount: 1, items: ITEMS },
};
/** @type {Record<string, any>} */
const API = {
  '/api/summary': SUMMARY, '/api/insights': { calm: true, reminders: { new: [], ongoing: [], cleared: [] }, tierChanges: [] },
  '/api/cards': [{ id: 'k1', name: '甲卡', type: 'credit', lastFour: '1234', dueDay: 4 }, { id: 'k2', name: '乙會員卡', type: 'membership' }],
  '/api/subscriptions': [{ id: 's1', name: '合成影音', category: '學習', amount: 390, cycle: 'monthly', card: '甲卡', email: 'Gmail', status: 'active', active: true, since: '2026-06', nextCharge: '2099-12-01' }],
  '/api/insurance': [{ id: 'p1', policyName: '合成保單', insurer: '合成人壽', premium: 4200, premiumCycle: 'yearly', nextPayment: '2026-08-09' }],
  '/api/categories': {}, '/api/income-categories': {}, '/api/transfer-subcategories': [], '/api/transactions': [], '/api/accounts': [], '/api/settings': {},
};
/** @type {{method:string, path:string, body:any}[]} */ const calls = [];
/** 設了就讓 GET 三份清單等它放行才回應。 @type {Promise<void>|null} */ let holdLists = null;
let failPut = false;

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
  Object.defineProperty(globalThis, 'matchMedia', { configurable: true, writable: true, value: () => ({ matches: false }) });
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init) => {
    const path = String(url).split('?')[0], method = init?.method || 'GET';
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (method === 'PUT' && failPut) return new Response(JSON.stringify({ error: '合成的存檔失敗' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    if (method === 'GET' && holdLists && ['/api/cards', '/api/subscriptions', '/api/insurance'].includes(path)) await holdLists;
    return new Response(JSON.stringify(method === 'GET' && Object.hasOwn(API, path) ? API[path] : {}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  app = await import('../public/app.js');
  await app.bootSettled;
  await settle();
}
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 1)); };
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const text = (/** @type {string} */ sel) => String(el(sel)?.textContent ?? '').replace(/\s+/g, ' ');
const go = async (/** @type {string} */ hash) => { location.hash = hash; await app.router(); await settle(); };
const row = (/** @type {string} */ kind) => el(`button.upc-row[data-upc-kind="${kind}"]`);
/** 回總覽、清掉上一題留下的窗與紀錄，點那一列。 @param {string} kind */
async function openRow(kind) {
  await boot();
  el('#modal-root').innerHTML = '';
  await go('#dashboard');
  calls.length = 0;
  row(kind).focus();
  row(kind).click();
  await settle();
}
const submit = async () => { el('#modalForm').dispatchEvent(new /** @type {any} */ (globalThis).Event('submit', { cancelable: true })); await settle(); };
const puts = () => calls.filter(c => c.method === 'PUT');
const summaryReads = () => calls.filter(c => c.path === '/api/summary').length;

for (const c of [
  { kind: 'subscription', title: '編輯訂閱', field: 'amount', was: '390', now: '450', path: '/api/subscriptions/s1', full: ['category', '學習'], done: '訂閱資料已更新' },
  { kind: 'insurance', title: '編輯保單', field: 'premium', was: '4200', now: '5000', path: '/api/insurance/p1', full: ['insurer', '合成人壽'], done: '保單資料已更新' },
  { kind: 'card', title: '編輯卡片', field: 'dueDay', was: '4', now: '6', path: '/api/cards/k1', full: ['lastFour', '1234'], done: '卡片資料已更新' },
]) {
  test(`付款時間軸｜點${c.title.slice(2)}那一列：開它的編輯窗、帶完整資料，存好留在總覽並重畫、焦點回到那一列`, async () => {
    await openRow(c.kind);
    assert.equal(text('#modal-root h2'), c.title);
    assert.equal(el(`#f_${c.field}`).value, c.was);
    assert.equal(el(`#f_${c.full[0]}`).value, c.full[1], '時間軸沒帶的欄位也要有，不然一存就清掉');
    assert.equal(summaryReads(), 0, '還沒存就不重畫');
    el(`#f_${c.field}`).value = c.now;
    const oldRow = row(c.kind);
    await submit();
    assert.deepEqual(puts().map(x => [x.path, x.body[c.field]]), [[c.path, Number(c.now)]]);
    assert.equal(text('#modal-root'), '', '存好要關窗');
    assert.equal(location.hash, '#dashboard');
    assert.ok(el('.forest-overview'), '畫面還是總覽，沒有換成那一筆自己的頁');
    assert.equal(summaryReads(), 1);
    assert.notEqual(row(c.kind), oldRow, '對照：時間軸真的重畫過');
    assert.equal(document.activeElement, row(c.kind));
    assert.match(text('#toast-root'), new RegExp(c.done));
  });
}

test('付款時間軸｜沒有金額的卡費：「查看帳單」到信用卡費頁，不會順便打開編輯窗', async () => {
  await boot();
  el('#modal-root').innerHTML = '';
  await go('#dashboard');
  const bills = [...document.querySelectorAll('.upc-bill')];
  assert.equal(bills.length, 1, '對照：三筆只有卡費沒有金額');
  assert.equal(bills[0].closest('button'), null, '連結包在按鈕裡會兩個一起觸發');
  calls.length = 0;
  /** @type {any} */ (bills[0]).click();
  await settle();
  assert.equal(location.hash, '#transactions');
  assert.equal(text('#modal-root'), '');
  assert.ok(calls.some(c => c.path === '/api/transactions'), '對照：真的換到信用卡費頁');
});

test('付款時間軸｜訂閱的續費信用卡選單只列信用卡', async () => {
  await openRow('subscription');
  assert.deepEqual([...document.querySelectorAll('#f_card option')].map(o => /** @type {any} */ (o).value), ['', '甲卡']);
});

test('付款時間軸｜編輯卡片的窗講明卡費改不到，連結會關窗並到信用卡費', async () => {
  await openRow('card');
  assert.match(text('#modal-root .info-body'), /卡費的金額來自帳單，這裡改不到/);
  el('#cardBillLink').click();
  await settle();
  assert.equal(text('#modal-root'), '');
  assert.equal(location.hash, '#transactions');
  assert.equal(puts().length, 0);
});

test('付款時間軸｜存檔失敗時窗留著、剛改的數字還在、總覽不重畫', async () => {
  await openRow('insurance');
  el('#f_premium').value = '5000';
  failPut = true;
  try { await submit(); } finally { failPut = false; }
  assert.equal(puts().length, 1, '對照：真的送出過');
  assert.equal(el('#f_premium').value, '5000');
  assert.equal(summaryReads(), 0);
  assert.match(text('#toast-root'), /合成的存檔失敗/);
});

test('付款時間軸｜等資料時先開了別的窗或換了頁，晚到的編輯窗不開', async () => {
  for (const meanwhile of [async () => { el('#upcomingInfo').click(); }, async () => { await go('#settings'); }]) {
    /** @type {() => void} */ let release = () => {};
    holdLists = new Promise(r => { release = r; });
    try {
      await openRow('insurance');
      assert.equal(text('#modal-root'), '', '對照：資料還沒回來');
      await meanwhile();
      const before = text('#modal-root');
      release();
      await settle();
      assert.equal(text('#modal-root'), before);
      assert.equal(el('#f_premium'), null);
    } finally { release(); holdLists = null; }
  }
});

test('付款時間軸｜那一筆已經被刪掉：不開空白窗，說一聲並重新整理總覽', async () => {
  const keep = API['/api/insurance'];
  API['/api/insurance'] = [];
  try {
    await openRow('insurance');
    assert.equal(text('#modal-root'), '');
    assert.match(text('#toast-root'), /這一筆已經不在了/);
    assert.equal(summaryReads(), 1);
  } finally { API['/api/insurance'] = keep; }
});
