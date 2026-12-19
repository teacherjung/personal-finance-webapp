// @ts-check
// 總覽的 ETF 比重核對：剛出現的那張卡、「核對資料」視窗、兩個決定怎麼送、送失敗與送成功之後的畫面。
// 做法同 test/daily-numbers-ui.test.js；洞察一個行程只抓一次，這裡要「不平靜、有一則新的」，所以自成一檔。
// 守不到：真瀏覽器的排版與顏色；卡上的數字怎麼算（在 test/etf-weights.test.js）。
/* global document, location */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const check = (/** @type {string} */ symbol) => ({ key: `etf-weights-blocked:${symbol}`, level: 'info', module: '投資', title: `${symbol} 的國家比重有新資料，但沒有自動換上`, detail: '台灣 26.7% → 40.1%', etfCheck: {
  symbol, from: 'IEMG', asOf: '2026-12-15', nowAsOf: '2026-11-30', gap: { country: '台灣', now: 0.267, next: 0.401 },
  rows: [{ country: '台灣', now: 0.267, next: 0.401 }, { country: '其他', now: 0.733, next: 0.599 }], url: 'https://www.sec.gov/x?a=1&b=2' } });
const SUMMARY = {
  cashflow: { month: '2026-12', income: 0, expense: 0, net: 0 }, cashflowHistory: [], snapshots: [], goalTrack: null, reminders: /** @type {any[]} */ ([]),
  ib: { totalPnl: 0, totalValue: 0, count: 0, hasLoan: false }, subscriptions: { monthly: 0, count: 0, yearly: 0 }, netWorth: 0, assets: 0, liabilities: 0, byClass: {}, defaultFx: [], missingFx: [],
};
/** @type {Record<string, any>} */
const API = {
  '/api/summary': SUMMARY, '/api/accounts': [], '/api/cards': [], '/api/transactions': [], '/api/subscriptions': [], '/api/history': [], '/api/settings': {},
  '/api/insights': { seenAt: '2026-12-19T00:00:00.000Z', prevSeenAt: '2026-12-18T00:00:00.000Z', calm: false, tierChanges: [], reminders: { new: [{ key: 'etf-weights-blocked:EIMI' }, { key: 'alloc-x' }], ongoing: [], cleared: [] } },
};
/** 送出的決定；每一次都等 release 放行才回應。 @type {{ body: any, release: (status: number, reply: any) => void }[]} */
const sent = [];
/** 洞察等它放行才回應：畫面先出來、洞察後到。 @type {() => void} */
let insightsArrive = () => {};
const insightsHeld = new Promise(resolve => { insightsArrive = () => resolve(undefined); });
/** @type {any} */ let app;
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 1)); };
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const text = (/** @type {string} */ sel) => String(el(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const open = async (/** @type {any[]} */ reminders) => {
  SUMMARY.reminders = reminders;
  if (!app) {
    const win = /** @type {any} */ (new JSDOM('<!doctype html><html><body><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div></body></html>', { url: 'http://localhost/#dashboard', pretendToBeVisual: true }).window);
    for (const k of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) {
      Object.defineProperty(globalThis, k, { value: k === 'window' ? win : win[k], configurable: true, writable: true });
    }
    Object.defineProperty(globalThis, 'matchMedia', { configurable: true, writable: true, value: () => ({ matches: false }) });
    Object.defineProperty(globalThis, 'Chart', { configurable: true, writable: true, value: class { destroy() {} } });
    const reply = (/** @type {any} */ body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init) => {
      const path = String(url).split('?')[0];
      if (path === '/api/insights') await insightsHeld;
      if (path === '/api/etf-weights/decide') return new Promise(resolve => sent.push({ body: JSON.parse(init.body), release: (status, body) => resolve(reply(body, status)) }));
      return reply((init?.method || 'GET') === 'GET' && Object.hasOwn(API, path) ? API[path] : {});
    } });
    app = await import('../public/app.js');
    await app.bootSettled;
  } else { location.hash = '#dashboard'; await app.router(); }
  await settle();
};
const press = (/** @type {string} */ use) => el(`#modal-root [data-etf-use="${use}"]`).click();

test('剛出現的那一檔畫成卡片，在「上次查看後的更新」下面；別種提醒照舊；洞察還沒到之前也是卡片、按得開', async () => {
  await open([check('EIMI'), { key: 'alloc-x', level: 'info', module: '資產配置', title: '股票偏離目標', detail: '可考慮再平衡' }]);
  assert.match(text('#insightBlock .dash-h'), /^需要處理/);
  el('#insightBlock .etfck [data-etf-check="EIMI"]').click();
  assert.equal(text('#modal-root h2'), 'EIMI 的國家比重：核對資料');
  el('#modal-root .x-close').click();
  insightsArrive();
  await settle();
  assert.equal(text('#insightBlock .dash-h.ruled'), '上次查看後的更新');
  assert.ok(el('#insightBlock .dash-h.ruled svg path'), '標題前面有鈴鐺');
  assert.equal(document.querySelectorAll('#insightBlock .etfck').length, 1);
  assert.match(text('#insightBlock .etfck'), /^EIMI台灣比重待確認資料日期 2026\/12\/15 目前採用26\.7% 新資料（未套用）40\.1% 差異\+13\.4 個百分點 核對資料$/);
  assert.equal(text('#insightBlock .dins-item.new .dins-t'), '股票偏離目標');
});

test('核對資料：開那一檔的視窗；存的時候兩顆都不能再按，失敗講原因、視窗留著可以再按', async () => {
  await open([check('VWO'), check('EIMI')]);
  const button = el('[data-etf-check="EIMI"]');
  button.focus(); button.click();
  assert.equal(text('#modal-root h2'), 'EIMI 的國家比重：核對資料');
  assert.equal(el('#modal-root .etfck-source').getAttribute('href'), 'https://www.sec.gov/x?a=1&b=2');
  press('true'); press('true'); press('false');
  assert.deepEqual(sent.map(s => s.body), [{ symbol: 'EIMI', asOf: '2026-12-15', use: true }], '只送一次');
  sent[0].release(409, { error: '這筆資料已經更新過，請重新整理再看一次' });
  await settle();
  assert.match(text('#toast-root'), /沒有存成：這筆資料已經更新過/);
  assert.equal(text('#modal-root h2'), 'EIMI 的國家比重：核對資料');
  press('false');
  assert.deepEqual(sent[1].body, { symbol: 'EIMI', asOf: '2026-12-15', use: false });
  sent[1].release(409, { error: 'x' });
  await settle();
  el('#modal-root .x-close').click();
  await settle();   // 焦點在關窗之後才還回去
  assert.equal(document.activeElement, button, '關窗後焦點回到那張卡的按鈕');
});

test('決定好了：關窗、說一聲、總覽重畫；那張卡不在了，也不能因此寫「一切正常」', async () => {
  for (const [use, said] of [['true', 'EIMI 已改用 2026/12/15 的國家比重'], ['false', 'EIMI 維持原本的國家比重']]) {
    await open([check('EIMI')]);
    el('#toast-root').replaceChildren();
    el('[data-etf-check="EIMI"]').click();
    press(use);
    SUMMARY.reminders = [];
    sent.at(-1)?.release(200, { ok: true });
    await settle();
    assert.equal(text('#modal-root'), '');
    assert.equal(text('#toast-root'), said);
    assert.equal(el('.etfck'), null);
    assert.equal(text('#insightBlock .dcalm'), '沒有新的提醒');
    assert.equal(el('#insightBlock .dash-h.ruled'), null, '沒有東西可列就不留那個標題');
  }
});

test('存到一半離開總覽：回來的結果不可以把別頁蓋掉', async () => {
  await open([check('EIMI')]);
  el('[data-etf-check="EIMI"]').click();
  press('true');
  location.hash = '#subscriptions';
  await app.router(); await settle();
  const page = text('#view');
  sent.at(-1)?.release(200, { ok: true });
  await settle();
  assert.equal(el('#insightBlock'), null);
  assert.equal(text('#view'), page);
});
