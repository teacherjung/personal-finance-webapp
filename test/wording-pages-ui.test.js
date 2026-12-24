// @ts-check
// 畫面上講事實的句子有沒有接到對的資料：總覽的融資槓桿格與跳檔說明、設定頁 AI 卡片開關旁的字、
// 規則卡帳單的選卡窗與預覽標題、編輯帳單消費存檔後的提示。
// 純函式的字面由各模組自己的考題守；這裡守的是頁面真的用了它們，而且參數沒有傳錯。
// 做法同 test/ledger-split-behavior.test.js：jsdom 給全域、fetch 假櫃檯、真的 import 整張 app.js。不可與別的考題合檔。
/* global document */   // boot() 把 jsdom 的 document 定到 globalThis（node --test 每檔一個行程）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { fakeOverview } from './helpers/overview-fake.js';

const SUMMARY = {
  cashflow: { month: '2026-08', income: 0, expense: 0, net: 0 }, overview: fakeOverview(), cashflowHistory: [], snapshots: [], goalTrack: null,
  // 使用者自己取的名字也可能含「融資槓桿」，而且排在前面
  reminders: [
    { key: 'sub-charge-s1', level: 'danger', module: '訂閱', title: '「融資槓桿線上課」續費日已過 3 天（超過上限）', detail: '' },
    { key: 'ib-leverage', level: 'danger', module: '投資', title: 'IB 融資槓桿 1.89x（借款 1,000 元）', detail: '' },
  ],
  ib: { totalPnl: 0, totalValue: 0, count: 1, hasLoan: true, leverage: 1.89, mcDist: 37.4 }, subscriptions: { monthly: 0, count: 0, yearly: 0 },
  netWorth: 0, assets: 0, liabilities: 0, byClass: {}, defaultFx: [], missingFx: [],
};
// 機構名與末四碼故意帶 & 和標籤：畫面要照原樣印出來（沒跳脫會變粗體字，跳脫兩次會印出 &amp;）
const PREVIEW = { aiTicket: 't', aiIssuer: '甲&<b>乙</b>銀行', bank: '', lastFour: '12&4', bankEvidence: 'none', transactions: [], reconcile: { level: 'strong', advisories: [], stats: {} } };
/** @type {Record<string, any>} */
const API = {
  '/api/summary': SUMMARY,
  '/api/insights': { calm: false, reminders: { new: [], ongoing: [], cleared: [] }, tierChanges: [{ market: 'us', from: 0, to: 1 }, { market: 'japan', from: 0, to: 1 }] },
  '/api/accounts': [], '/api/cards': [{ id: 'k1', name: '甲卡', type: 'credit', lastFour: '1234' }],
  '/api/categories': { 飲食: ['超市'], 其他: [] }, '/api/income-categories': {}, '/api/transfer-subcategories': [],
  '/api/refund-pairs': { pairs: [], unmatchedRefunds: [], rewards: [] },
  '/api/transactions': [],
  '/api/statement/health': { items: [], dismissed: 0 }, '/api/statement/rules': { rules: null }, '/api/statement/learned/orphans': { items: [], total: 0 },
};

/** 存一筆消費時，假櫃檯在回應裡多帶的欄位 @type {Record<string, any>} */
let saveReply = {};
/** @type {any} */ let app;
async function boot() {
  if (app) return;
  const dom = new JSDOM('<!doctype html><html><body><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div></body></html>',
    { url: 'http://localhost/#dashboard', pretendToBeVisual: true });
  const win = /** @type {any} */ (dom.window);
  for (const k of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle', 'FileReader', 'File']) {
    Object.defineProperty(globalThis, k, { value: k === 'window' ? win : win[k], configurable: true, writable: true });
  }
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init) => {
    const path = String(url).split('?')[0];
    const body = init?.method === 'PUT' && path.startsWith('/api/transactions/') ? { ...JSON.parse(String(init.body)), ...saveReply } : Object.hasOwn(API, path) ? API[path] : {};
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  app = await import('../public/app.js');
  await app.bootSettled;
  await settle();
}
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 1)); };
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const text = (/** @type {string} */ sel) => String(el(sel)?.textContent ?? '').replace(/\s+/g, ' ');
const submit = async () => { el('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true })); await settle(); };

const levSub = () => el('.ov-three > div:nth-child(2) .ov-sub');
test('總覽：融資槓桿格用槓桿那一則提醒與斷頭距離；跳檔說明用換過去的那一檔與那個市場', async () => {
  await boot();
  assert.match(text('.ov-three'), /1\.89×/);
  assert.equal(levSub().textContent, '斷頭距離只剩約 37%', '沒有超過上限，而且別則提醒的字不可以算進來');
  assert.ok(levSub().classList.contains('neg'), '槓桿提醒是警告等級時要變色');
  const explain = async (/** @type {number} */ i) => {
    el('[data-rb-open="invest"]').click();
    el(`#modal-root [data-tier="${i}"]`).click();
    await settle();
    const said = text('#modal-root');
    el('#modal-root [data-close]').click();
    await settle();
    return said;
  };
  assert.match(await explain(0), /加碼區——建議股債比 80 : 20/);
  assert.match(await explain(1), /加碼區——可依紀律把衛星部位往這裡傾斜/);
});

test('總覽：槓桿提醒只是一般提示時，融資槓桿格不因為別則提醒的名字變色，寫的是自己設的上限', async () => {
  await boot();
  const lev = SUMMARY.reminders[1];
  lev.level = 'info';
  try {
    await app.router();
    await settle();
    assert.equal(levSub().textContent, '自訂上限：1.30×');
    assert.equal(levSub().classList.contains('neg'), false);
  } finally { lev.level = 'danger'; }
});

test('設定頁：AI 卡片開關旁的字講清楚學版面那一次不另外問、雙讀只有銀行對帳單、信用卡帳單一發起跳', async () => {
  await boot();
  const { renderSettings } = await import('../public/modules/settings.js');
  await renderSettings();
  await settle();
  const after = (/** @type {string} */ id) => String(el(id).closest('label').nextElementSibling.textContent);
  assert.match(after('#aiAskBeforeSend'), /匯入成功時還會再送一次用來學版面，不另外問/);
  assert.match(String(el('#aiDualRead').closest('label').textContent), /銀行對帳單的新版面/);
  assert.match(after('#aiDualRead'), /只有銀行對帳單、而且內建程式和學過的規則卡都讀不動時才會發生/);
  assert.match(text('#view'), /關掉雙讀、或信用卡帳單＝一發起跳/);
});

for (const [engine, says, never] of /** @type {[string, RegExp, RegExp][]} */ ([
  ['recipe', /這份看起來是「甲&<b>乙<\/b>銀行」的帳單（末四碼 12&4）——這是用學過的版面讀的/, /AI 讀到|AI 抄的/],
  ['ai', /AI 讀到「甲&<b>乙<\/b>銀行」的帳單（末四碼 12&4）——機構名與末四碼都是 AI 抄的/, /學過的版面|看起來是/],
])) {
  test(`信用卡帳單選卡窗與預覽標題照實講是誰讀的（engine:${engine}）`, async () => {
    await boot();
    API['/api/statement/preview'] = { ...PREVIEW, engine };
    API['/api/cards/k1/statement/preview'] = { ...PREVIEW, engine };
    const { openStatementUpload } = await import('../public/modules/transactions-import.js');
    await openStatementUpload();
    await settle();
    Object.defineProperty(el('#f_file'), 'files', { value: [new globalThis.File(['x'], 'a.pdf')], configurable: true });
    el('#f_file').dispatchEvent(new globalThis.Event('change'));
    await submit();
    assert.match(text('#modal-root'), says);
    assert.doesNotMatch(text('#modal-root'), never);
    await submit();
    assert.match(text('#modal-root h2'), engine === 'recipe' ? /看起來是「甲&<b>乙<\/b>銀行」/ : /AI 讀到「甲&<b>乙<\/b>銀行」/);
    assert.doesNotMatch(text('#modal-root h2'), never);
    el('#modal-root .x-close').click();
    await settle();
  });
}

test('編輯帳單消費：後端回報學起來了，存檔後才說以後會自動歸類，而且只講這段帳單原文；整批改的提示照舊', async () => {
  await boot();
  const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
  API['/api/transactions'] = [{ id: 'shop', date: '2026-08-03', ledger: 'card', source: 'stmt', type: 'expense', category: '飲食', subcategory: '超市', amount: 77, account: '甲卡',
    note: '全聯（台北信義）', storeKey: '全聯', stmtRef: 'k1|2026-08-03|77|全聯－台北信義' }];
  for (const [reply, expected] of /** @type {[any, string][]} */ ([
    [{}, '已儲存'],
    [{ categoryLearned: 'false' }, '已儲存'],
    [{ categoryLearned: true }, '已儲存。以後帳單上同樣寫「全聯－台北信義」的消費，會自動歸到 飲食·超市'],
    [{ categoryLearned: true, applied: { changed: 7 } }, '已儲存，並把「全聯」的其他 7 筆一起改成 飲食·超市'],
    [{ categoryLearned: true, appliedNote: { changed: 7, learned: 1 } }, '已儲存消費說明，並更新其他 7 筆；未來相同帳單原文也會套用'],
  ])) {
    saveReply = reply;
    setMonthFilter('2026-08');
    await renderTransactions();
    el('#toast-root').replaceChildren();
    el('[data-edit="shop"]').click();
    await submit();
    assert.equal(text('#toast-root').trim(), expected);
  }
});
