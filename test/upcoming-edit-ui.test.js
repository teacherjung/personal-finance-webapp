// @ts-check
// 總覽付款時間軸：點一列直接開那一筆的編輯窗、存好留在總覽並重畫。
// 做法同 test/daily-numbers-ui.test.js：jsdom 給全域、fetch 假櫃檯、真的 import 整張 app.js。不可與別的考題合檔。
// 名稱壞掉時保險頁與記帳編輯窗照開的那幾題也放這裡：假的清單、編輯窗與送出的紀錄用的是同一套。
// 守不到：真瀏覽器的排版與捲動位置；後端怎麼合併收到的欄位（各集合自己的考題守）。
/* global document, window, location */   // boot() 把 jsdom 的 document 定到 globalThis（node --test 每檔一個行程）
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { fakeOverview } from './helpers/overview-fake.js';

const ITEMS = [
  { kind: 'card', id: 'k1', name: '甲卡', date: '2026-08-04', days: 2, amount: null },
  { kind: 'subscription', id: 's1', name: '合成影音', date: '2026-08-05', days: 3, amount: 390 },
  { kind: 'insurance', id: 'p1', name: '合成保單', date: '2026-08-09', days: 7, amount: 4200 },
];
const SUMMARY = {
  cashflow: { month: '2026-08', income: 0, expense: 0, net: 0 }, overview: fakeOverview(), cashflowHistory: [], snapshots: [], goalTrack: null, reminders: [],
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
  '/api/categories': {}, '/api/income-categories': {}, '/api/transfer-subcategories': [], '/api/transactions': [], '/api/accounts': [], '/api/settings': {}, '/api/history': [],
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
const row = (/** @type {string} */ kind) => el(`button.ov-pay[data-upc-kind="${kind}"]`);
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
  const bills = [...document.querySelectorAll('.upcoming-panel li > a')];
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

// 手改過或壞掉的備份還原得進來，名稱可能存成這種物件；用 JSON.parse 造，備份檔就是這樣讀進來的
const odd = () => JSON.parse('{"toString":null}');

test('付款時間軸｜名稱存成物件（不是文字）的信用卡，不會在訂閱的續費信用卡選單裡多出一個空白選項', async () => {
  const keep = API['/api/cards'];
  API['/api/cards'] = [...keep, { id: 'odd', name: odd(), type: 'credit' }];
  try {
    await openRow('subscription');
    assert.deepEqual([...document.querySelectorAll('#f_card option')].map(o => o.textContent), ['未指定', '甲卡']);
  } finally { API['/api/cards'] = keep; }
});

test('保險頁｜名稱存成物件（不是文字）的保單不擋整頁：別張照舊、名稱空白；刪除問句過得去，編輯窗打得開，改好的名稱存得進去', async () => {
  await boot();
  const keep = API['/api/insurance'];
  const policy = (/** @type {string} */ id) => el(`.insurance-policy [data-edit="${id}"]`)?.closest('.insurance-policy');
  /** @type {string[]} */ const asked = [];
  window.confirm = (text) => { asked.push(String(text)); return false; };
  el('#modal-root').innerHTML = '';
  await go('#insurance');
  const usual = policy('p1').outerHTML;
  API['/api/insurance'] = [...keep, { ...keep[0], id: 'odd', policyName: odd() }];
  try {
    await go('#insurance');
    assert.equal(policy('p1')?.outerHTML, usual);
    assert.equal(policy('odd')?.querySelector('h3').textContent, '');
    el('[data-del="odd"]').click();
    assert.deepEqual(asked, ['確定要刪除「」嗎？此動作無法復原。']);
    el('[data-edit="odd"]').click();
    await settle();
    assert.equal(el('#f_policyName')?.value, '');
    calls.length = 0;
    el('#f_policyName').value = '補上的保單';
    await submit();
    assert.deepEqual(puts().map(c => [c.path, c.body.policyName]), [['/api/insurance/odd', '補上的保單']]);
  } finally { API['/api/insurance'] = keep; }
});

for (const [page, ledger, listed] of /** @type {[string, string, string[]][]} */ ([
  ['#cashflow', 'cashflow', ['（不指定）', '甲戶']], ['#transactions', 'card', ['（不指定）', '甲戶', '甲卡']],
])) test(`${page} 編輯窗｜帳戶與卡片的名稱存成物件（不是文字）：視窗照開，帳戶選單只列讀得出名稱的`, async () => {
  await boot();
  const keep = { accounts: API['/api/accounts'], cards: API['/api/cards'], transactions: API['/api/transactions'] };
  API['/api/accounts'] = [{ id: 'a1', name: '甲戶', type: 'cash', currency: 'TWD', balance: 7 }, { id: 'odd-a', name: odd(), type: 'cash', currency: 'TWD', balance: 7 }];
  API['/api/cards'] = [...keep.cards, { id: 'odd-c', name: odd(), type: 'credit' }];
  API['/api/transactions'] = [{ id: 'x1', date: '2026-07-07', type: 'expense', category: '其他', amount: 7, account: '甲戶', ledger }];
  el('#modal-root').innerHTML = '';
  try {
    await go(page);
    el('tbody [data-edit="x1"]').click();
    await settle();
    assert.deepEqual([...document.querySelectorAll('#f_account option')].map(o => o.textContent), listed);
    assert.equal(el('#f_account').value, '甲戶');
  } finally { API['/api/accounts'] = keep.accounts; API['/api/cards'] = keep.cards; API['/api/transactions'] = keep.transactions; }
});

test('訂閱與續費的卡名存成數字、清單（備份裡才會有）：選單列一次、認得是同一張，不說已經失效；讀不出來的卡不擋視窗', async () => {
  await boot();
  const keep = { cards: API['/api/cards'], subs: API['/api/subscriptions'] };
  try {
    for (const [name, label] of /** @type {[any, string][]} */ ([[7, '7'], [['乙卡'], '乙卡'], ['甲卡', '甲卡']])) {
      API['/api/cards'] = [{ id: 'k1', name, type: 'credit' }, { id: 'odd', name: odd(), type: 'credit' }];
      API['/api/subscriptions'] = [{ ...keep.subs[0], card: label }];
      await openRow('subscription');
      assert.deepEqual([[...document.querySelectorAll('#f_card option')].map(o => o.textContent), el('#f_card').value], [['未指定', label], label], `${label}：總覽開的視窗`);
      el('#modal-root').innerHTML = '';
      await go('#subscriptions');
      assert.match(text('.subs-table tbody'), new RegExp(label), '前提：那一列真的畫出來');
      assert.doesNotMatch(text('.subs-table tbody'), /卡片已失效/, label);
    }
    API['/api/subscriptions'] = [{ ...keep.subs[0], card: '停用的卡' }];
    await go('#dashboard'); await go('#subscriptions');
    assert.match(text('.subs-table tbody'), /卡片已失效/, '對照：真的沒有那張卡的照樣說');
  } finally { API['/api/cards'] = keep.cards; API['/api/subscriptions'] = keep.subs; await go('#dashboard'); }
});

for (const [page, ledger, cards] of /** @type {[string, string, string[]][]} */ ([['#cashflow', 'cashflow', []], ['#transactions', 'card', ['17', '丙卡']]])) test(`${page} 編輯窗｜帳戶與卡片的名稱存成數字、清單（備份裡才會有），交易上寫的是字：選單列一次、選著它；交易上的名稱沒有帳戶叫那個，也列得出來，存檔不會換成別的`, async () => {
  await boot();
  const keep = { accounts: API['/api/accounts'], cards: API['/api/cards'], transactions: API['/api/transactions'] };
  API['/api/accounts'] = [7, ['乙戶']].map((name, i) => ({ id: `a${i}`, name, type: 'cash', currency: 'TWD', balance: 7 }));
  API['/api/cards'] = [17, ['丙卡']].map((name, i) => ({ id: `c${i}`, name, type: 'credit' }));
  const usual = ['7', '乙戶', ...cards];
  try {
    // 最後一個：帳戶改過名、明細留著舊的
    for (const account of ['7', 7, '乙戶', ['乙戶'], ...cards, '改名前的戶']) {
      const shown = String(account);
      API['/api/transactions'] = [{ id: 'x1', date: '2026-07-07', type: 'expense', category: '其他', amount: 7, account, ledger }];
      el('#modal-root').innerHTML = '';
      await go('#settings'); await go(page);
      el('tbody [data-edit="x1"]').click();
      await settle();
      assert.deepEqual([[...document.querySelectorAll('#f_account option')].map(o => o.textContent), el('#f_account').value], [['（不指定）', ...(usual.includes(shown) ? [] : [shown]), ...usual], shown], JSON.stringify(account));
      calls.length = 0;
      await submit();
      assert.deepEqual(puts().map(c => [c.path, c.body.account ?? shown]), [['/api/transactions/x1', shown]], '沒有動帳戶，不可以換成別的（銀行收支沒動過的欄位不送）');
    }
  } finally { el('#modal-root').innerHTML = ''; API['/api/accounts'] = keep.accounts; API['/api/cards'] = keep.cards; API['/api/transactions'] = keep.transactions; }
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
  for (const meanwhile of [async () => { el('[data-ov="pay"]').click(); }, async () => { await go('#settings'); }]) {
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

test('付款時間軸｜重畫的時候使用者移到總覽裡的別顆按鈕：那顆按鈕會跟著舊畫面不見，也不可以把焦點拉回那一列', async () => {
  for (const to of ['[data-ov="pay"]', 'button.ov-pay[data-upc-kind="subscription"]']) {
    await openRow('insurance');
    const drawn = hold('GET /api/summary');
    await submit();
    const button = el(to);
    button.focus();
    assert.equal(document.activeElement, button, '對照：真的移過去了');
    await drawn(summaryWith(5000));
    assert.match(row('insurance').textContent, /5,000/, '對照：真的重畫過');
    assert.equal(document.activeElement, document.body, to);
  }
});

test('付款時間軸｜關窗時找不到原本那顆按鈕，焦點會放到頁面標題：那不算使用者移走，重畫後照樣回到那一列', async () => {
  await openRow('insurance');
  const drawn = hold('GET /api/summary');
  await submit();
  const title = el('#view h1');
  title.setAttribute('tabindex', '-1');
  title.focus();
  assert.equal(document.activeElement, title, '對照：真的在標題上');
  await drawn(summaryWith(5000));
  assert.equal(document.activeElement, row('insurance'));
});

test('付款時間軸｜重畫的時候又開了別的窗：焦點留在那個窗裡', async () => {
  await openRow('insurance');
  const drawn = hold('GET /api/summary');
  await submit();
  el('[data-ov="pay"]').click();
  await settle();
  await drawn(summaryWith(5000));
  assert.match(row('insurance').textContent, /5,000/, '對照：真的重畫過');
  assert.ok(el('#modal-root').contains(document.activeElement));
  el('#modal-root .x-close').click();
});

test('付款時間軸｜編輯窗開著時整頁在背景重載：較早那次後來失敗，不可以把存好後的新總覽換成「載入失敗」', async () => {
  await openRow('insurance');
  const reload = hold('GET /api/summary'), drawn = hold('GET /api/summary');
  const reloading = app.router();
  await submit();
  await drawn(summaryWith(5000));
  assert.match(row('insurance').textContent, /5,000/);
  await reload(new Error('合成的讀取失敗'));
  await reloading;
  assert.match(text('.upcoming-panel'), /5,000/);
  assert.doesNotMatch(text('#view'), /載入失敗/);
});

test('付款時間軸｜整頁在背景重載時存好、重畫卻失敗：畫面要講載入失敗，不可以一直停在「載入中」', async () => {
  await openRow('insurance');
  const reload = hold('GET /api/summary'), drawn = hold('GET /api/summary');
  const reloading = app.router();
  await submit();
  assert.match(text('#view'), /載入中/, '對照：整頁重載把畫面清掉了');
  await drawn(new Error('合成的<b>失敗'));
  assert.equal(text('#view'), '載入失敗：合成的<b>失敗');
  await reload(SUMMARY);
  await reloading;
  await go('#dashboard');
  const kept = hold('GET /api/summary');
  row('insurance').click();
  await settle();
  await submit();
  await kept(new Error('x'));
  assert.ok(row('insurance'), '畫面還在的時候失敗，就留著原本的');
});

test('付款時間軸｜改訂閱存到一半換到訂閱頁：那一頁讀到的是舊資料，存好後要提示重新載入', async () => {
  await openRow('subscription');
  const saved = hold('PUT /api/subscriptions/s1');
  await submit();
  el('#modal-root').innerHTML = '';
  await go('#subscriptions');
  assert.equal(el('[data-form-reload]'), null, '對照：還沒存好，沒有東西要提示');
  await saved({});
  assert.match(text('[data-form-reload]'), /資料已儲存，請重新載入確認更新/);
  await go('#subscriptions');
  assert.equal(el('[data-form-reload]'), null, '再讀過一次就不提示了');
});

test('付款時間軸｜在總覽改好訂閱之後才去訂閱頁：那一頁本來就會讀新的，不多跳提示', async () => {
  await openRow('subscription');
  await submit();
  await go('#subscriptions');
  assert.ok(el('.subscriptions-page'), '對照：真的在訂閱頁');
  assert.equal(el('[data-form-reload]'), null);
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

test('付款時間軸｜編輯窗開著時離開過、又回到總覽才存：總覽要更新', async () => {
  await openRow('insurance');
  await go('#settings');
  assert.ok(el('#f_premium'), '對照：換頁不會關窗');
  await go('#dashboard');
  calls.length = 0;
  el('#f_premium').value = '5000';
  await submit();
  assert.equal(puts().length, 1);
  assert.equal(summaryReads(), 1);
});

test('付款時間軸｜網址沒有 # 也是總覽（第一次打開的網址）：存好照樣重畫、焦點回到那一列', async () => {
  await openRow('insurance');
  el('#modal-root').innerHTML = '';
  await go('');
  assert.equal(location.hash, '', '前提：網址沒有 #');
  row('insurance').click(); await settle();
  calls.length = 0;
  el('#f_premium').value = '5000';
  await submit();
  assert.equal(summaryReads(), 1);
  assert.equal(document.activeElement, row('insurance'));
});

test('總覽重畫到一半離開、沒有再回來：讀到了、讀不到、還在等伺服器記下今天，都回報沒有畫上去；沒離開的回報畫好了', async (t) => {
  await boot();
  const { renderDashboard } = await import('../public/modules/dashboard.js');
  await go('#dashboard');
  assert.equal(await renderDashboard(), true, '對照');
  const leave = async (/** @type {string} */ waitingFor, /** @type {any} */ reply, before = () => {}) => {
    await go('#dashboard');
    before();
    calls.length = 0;
    const answer = hold(waitingFor), drawing = renderDashboard();
    await settle();
    assert.ok(calls.some(c => `${c.method} ${c.path}` === waitingFor), `前提：真的在等 ${waitingFor}`);
    await go('#subscriptions');
    await answer(reply);
    return drawing;
  };
  assert.equal(await leave('GET /api/summary', SUMMARY), false);
  assert.equal(await leave('GET /api/summary', new Error('合成的讀取失敗')), false);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  assert.equal(await leave('POST /api/snapshot/auto', {}, () => t.mock.timers.enable({ apis: ['Date'], now: tomorrow.getTime() })), false, '換日之後第一次畫總覽，會先等伺服器記下今天');
  t.mock.timers.reset();
  await go('#dashboard');   // 日期換回來再畫一次，記過的那一天才不會停在明天、影響別題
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
