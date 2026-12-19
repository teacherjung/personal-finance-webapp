// @ts-check
// 總覽付款時間軸：點一列直接開那一筆的編輯窗、存好留在總覽並重畫。
// 做法同 test/daily-numbers-ui.test.js：jsdom 給全域、fetch 假櫃檯、真的 import 整張 app.js。不可與別的考題合檔。
// 守不到：真瀏覽器的排版與捲動位置；後端怎麼合併收到的欄位（各集合自己的考題守）。
/* global document, location */   // boot() 把 jsdom 的 document 定到 globalThis（node --test 每檔一個行程）
import { afterEach, test } from 'node:test';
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
/** 依「方法 路徑」排隊：那一個請求等到被放行才回應；放行時給的值就是回應內容，給 Error 就回 500。 @type {Record<string, {reply:(body:any) => void, body:Promise<any>}[]>} */
const held = Object.create(null);
function hold(/** @type {string} */ key) {
  /** @type {(body:any) => void} */ let reply = () => {};
  const body = new Promise(r => { reply = r; });
  (held[key] ||= []).push({ reply, body });
  return async (/** @type {any} */ value) => { reply(value); await settle(); };
}
// 一題中途失敗時，它排的隊不能留給下一題：下一題的請求會一直等不到回應，整支考題停在那裡不動。
afterEach(() => { for (const key of Object.keys(held)) delete held[key]; });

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
    const waiting = held[`${method} ${path}`]?.shift();
    if (waiting) {
      const body = await waiting.body, failed = body instanceof Error;
      return new Response(JSON.stringify(failed ? { error: body.message } : body), { status: failed ? 500 : 200, headers: { 'Content-Type': 'application/json' } });
    }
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
/** 總覽資料，保單那一列換成別的金額。 @param {number} premium */
const summaryWith = (premium) => ({ ...SUMMARY, upcomingPayments: { ...SUMMARY.upcomingPayments, items: ITEMS.map(it => it.kind === 'insurance' ? { ...it, amount: premium } : it) } });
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

test('付款時間軸｜連改兩筆：先送出的那次重畫比較晚回來，不會把新數字蓋回舊的、也不搶焦點', async () => {
  await openRow('subscription');
  const first = hold('GET /api/summary'), second = hold('GET /api/summary');
  await submit();
  row('insurance').focus();
  row('insurance').click();
  await settle();
  await submit();
  assert.equal(summaryReads(), 2, '對照：兩次重畫都在路上');
  await second(summaryWith(5000));
  assert.match(row('insurance').textContent, /5,000/);
  assert.equal(document.activeElement, row('insurance'));
  await first(summaryWith(4200));
  assert.match(row('insurance').textContent, /5,000/);
  assert.equal(document.activeElement, row('insurance'));
});

test('付款時間軸｜連改兩筆：先送出的那次重畫失敗，後面那次成功就不說沒更新成功；最後一次失敗才說', async () => {
  for (const [last, says] of /** @type {const} */ ([[summaryWith(5000), false], [new Error('合成的讀取失敗'), true]])) {
    await openRow('subscription');
    el('#toast-root').innerHTML = '';
    const first = hold('GET /api/summary'), second = hold('GET /api/summary');
    await submit();
    row('insurance').click();
    await settle();
    await submit();
    await first(new Error('合成的讀取失敗'));
    assert.doesNotMatch(text('#toast-root'), /總覽沒有更新成功/);
    await second(last);
    assert.equal(/總覽沒有更新成功/.test(text('#toast-root')), says);
  }
});

test('付款時間軸｜後改的那一筆已經不在時間軸上：晚回來的舊重畫不會把焦點移到先改的那一列', async () => {
  await openRow('subscription');
  const first = hold('GET /api/summary'), second = hold('GET /api/summary');
  await submit();
  row('insurance').click();
  await settle();
  await submit();
  await second({ ...SUMMARY, upcomingPayments: { ...SUMMARY.upcomingPayments, items: ITEMS.filter(it => it.kind !== 'insurance') } });
  assert.equal(row('insurance'), null, '對照：那一列真的不在了');
  const before = document.activeElement;
  assert.notEqual(before, row('subscription'));
  await first(SUMMARY);
  assert.equal(document.activeElement, before);
});

test('付款時間軸｜重畫的時候使用者已經移到別處，焦點不搶回來', async () => {
  await openRow('insurance');
  const drawn = hold('GET /api/summary');
  await submit();
  const elsewhere = document.body.appendChild(document.createElement('button'));
  try {
    elsewhere.focus();
    await drawn(summaryWith(5000));
    assert.match(row('insurance').textContent, /5,000/, '對照：真的重畫過');
    assert.equal(document.activeElement, elsewhere);
  } finally { elsewhere.remove(); }
});

test('付款時間軸｜存檔還沒回來就換到別頁：總覽不會畫到那一頁上', async () => {
  await openRow('insurance');
  const saved = hold('PUT /api/insurance/p1');
  await submit();
  await go('#settings');
  assert.equal(el('.forest-overview'), null, '對照：已經在別頁');
  calls.length = 0;
  await saved({});
  assert.equal(el('.forest-overview'), null);
  assert.equal(summaryReads(), 0);
});

test('付款時間軸｜連點兩列：只開後點的那一列；先點的先回來、晚回來或失敗都不算數', async () => {
  const cards = API['/api/cards'], policies = API['/api/insurance'];
  for (const order of ['先回來', '晚回來', '失敗']) {
    await boot();
    el('#modal-root').innerHTML = '';
    await go('#dashboard');
    el('#toast-root').innerHTML = '';
    const card = hold('GET /api/cards'), policy = hold('GET /api/insurance');
    row('card').click();
    row('insurance').click();
    await settle();
    if (order === '晚回來') { await policy(policies); await card(cards); }
    else { await card(order === '失敗' ? new Error('合成的讀取失敗') : cards); await policy(policies); }
    assert.equal(text('#modal-root h2'), '編輯保單', order);
    assert.equal(text('#toast-root'), '', order);
  }
});
