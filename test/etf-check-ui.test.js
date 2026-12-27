// @ts-check
// 總覽的 ETF 比重核對：剛出現的那張卡、「核對資料」視窗、先選再確認、送失敗與送成功之後的畫面。
// 做法同 test/daily-numbers-ui.test.js；洞察一個行程只抓一次，這裡要「不平靜、有一則新的」，所以自成一檔。
// 守不到：真瀏覽器的排版與顏色；卡上的數字怎麼算（在 test/etf-weights.test.js）。
/* global document, location */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { fakeOverview } from './helpers/overview-fake.js';

const check = (/** @type {string} */ symbol) => ({ key: `etf-weights-blocked:${symbol}`, level: 'info', module: '投資', title: `${symbol} 的國家比重有新資料，但沒有自動換上`, detail: '台灣 26.7% → 40.1%', etfCheck: {
  symbol, from: 'IEMG', withoutUs: false, asOf: '2026-12-15', nowAsOf: '2026-11-30', gap: { country: '台灣', now: 0.267, next: 0.401 },
  rows: [{ country: '台灣', now: 0.267, next: 0.401 }, { country: '其他', now: 0.733, next: 0.599 }], url: 'https://www.sec.gov/x?a=1&b=2' } });
const SUMMARY = {
  cashflow: { month: '2026-12', income: 0, expense: 0, net: 0 }, overview: fakeOverview(), cashflowHistory: [], snapshots: [], goalTrack: null, reminders: /** @type {any[]} */ ([]),
  ib: { totalPnl: 0, totalValue: 0, count: 0, hasLoan: false }, subscriptions: { monthly: 0, count: 0, yearly: 0 }, netWorth: 0, assets: 0, liabilities: 0, byClass: {}, defaultFx: [], missingFx: [],
};
/** @type {Record<string, any>} */
const API = {
  '/api/summary': SUMMARY, '/api/accounts': [], '/api/cards': [], '/api/transactions': [], '/api/subscriptions': [], '/api/history': [], '/api/settings': {},
  '/api/insights': { seenAt: '2026-12-19T00:00:00.000Z', prevSeenAt: '2026-12-18T00:00:00.000Z', calm: false, tierChanges: [], reminders: { new: [{ key: 'etf-weights-blocked:EIMI' }, { key: 'alloc-x' }], ongoing: [], cleared: [{ key: 'old', title: '合成的舊提醒' }] } },
};
/** 送出的決定；每一次都等 release 放行才回應。 @type {{ body: any, release: (status: number, reply: any) => void }[]} */
const sent = [];
/** 洞察等它放行才回應：畫面先出來、洞察後到。 @type {() => void} */
let insightsArrive = () => {};
const insightsHeld = new Promise(resolve => { insightsArrive = () => resolve(undefined); });
let summaryFails = false;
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
      if (path === '/api/summary' && summaryFails) return reply({ error: '合成的讀取失敗' }, 500);
      if (path === '/api/etf-weights/decide') return new Promise(resolve => sent.push({ body: JSON.parse(init.body), release: (status, body) => resolve(reply(body, status)) }));
      return reply((init?.method || 'GET') === 'GET' && Object.hasOwn(API, path) ? API[path] : {});
    } });
    app = await import('../public/app.js');
    await app.bootSettled;
  } else { location.hash = '#dashboard'; await app.router(); }
  await settle();
};
/** 總覽上只有「投資提醒 N 項」，那幾檔在它開的視窗裡。 @param {string} symbol */
const openCheck = (symbol) => { const entry = el('[data-rb-open="invest"]'); entry.focus(); entry.click(); el(`#modal-root [data-etf-check="${symbol}"]`).click(); };
const listed = () => text('[data-rb-open="invest"]');
const pick = (/** @type {string} */ use) => el(`#modal-root [name="etfUse"][value="${use}"]`).click();
const confirm = () => el('#modal-root [data-etf-confirm]');
const press = (/** @type {string} */ use) => { pick(use); confirm().click(); };

test('那一檔畫成卡片，在「投資提醒」裡；洞察還沒到之前就在、也按得開，到了才講是新的、攤開日期', async () => {
  await open([check('EIMI'), { key: 'alloc-x', level: 'info', module: '資產配置', title: '股票偏離目標', detail: '可考慮再平衡' }]);
  assert.match(text('#insightBlock'), /投資提醒 1 項持續追蹤 1 項$/, '還不知道是不是新的，不講');
  el('[data-rb-open="invest"]').click();
  assert.equal(el('#modal-root .is-new'), null);
  assert.equal(el('#modal-root .rb-side'), null);
  el('#modal-root .x-close').click();
  await settle();
  openCheck('EIMI');
  assert.equal(text('#modal-root h2'), '核對 EIMI 國家比重尚未套用');
  el('#modal-root .x-close').click();
  await settle();
  assert.equal(document.activeElement, el('[data-rb-open="invest"]'), '關窗後焦點回到總覽上那顆按鈕');
  insightsArrive();
  await settle();
  assert.equal(document.activeElement, el('[data-rb-open="invest"]'), '洞察到了會重畫那張卡，焦點不可以掉');
  assert.match(text('#insightBlock'), /投資提醒 1 項 新 1持續追蹤 1 項 新 1已解除 1 項$/);
  el('[data-rb-open="track"]').click();
  assert.match(text('#modal-root .rb-row'), /股票偏離目標 新/);
  el('#modal-root .x-close').click();
  await settle();
  el('[data-rb-open="invest"]').click();
  assert.equal(text('#modal-root .rb-side'), '上次查看後新增 1 項');
  assert.ok(el('#modal-root .rb-side svg path'), '那句前面有鈴鐺');
  assert.equal(document.querySelectorAll('#modal-root .etfck').length, 1);
  assert.match(text('#modal-root .etfck.is-new'), /^EIMI 台灣比重待確認參考值尚未套用 目前採用26\.7%2026\/11\/30 IEMG 參考值40\.1%2026\/12\/15 差異\+13\.4 個百分點 核對資料$/);
  el('#modal-root [data-etf-check="EIMI"]').click();
  assert.equal(text('#modal-root h2'), '核對 EIMI 國家比重尚未套用', '重畫之後的按鈕也接好了');
  el('#modal-root .x-close').click();
});

test('核對資料：開那一檔的視窗；沒選之前不能確認；存的時候都不能再按，失敗講原因、視窗留著可以改選再送', async () => {
  await open([check('VWO'), check('EIMI')]);
  const button = el('[data-rb-open="invest"]');
  openCheck('EIMI');
  assert.equal(text('#modal-root h2'), '核對 EIMI 國家比重尚未套用');
  assert.equal(text('#modal-root .rb-pill'), '尚未套用');
  assert.deepEqual([...document.querySelectorAll('#modal-root .etfck-sources a')].map(a => a.getAttribute('href')), ['https://www.ishares.com/uk/individual/en/products/264659', 'https://www.sec.gov/x?a=1&b=2']);
  assert.equal(confirm().disabled, true);
  confirm().click();
  assert.equal(sent.length, 0, '沒有預設選哪一邊，沒選就不送');
  press('true'); press('true'); press('false');
  assert.deepEqual(sent.map(s => s.body), [{ symbol: 'EIMI', asOf: '2026-12-15', use: true }], '只送一次');
  sent[0].release(409, { error: '這筆資料已經更新或決定過，請重新整理再看一次' });
  await settle();
  assert.match(text('#toast-root'), /沒有存成：這筆資料已經更新或決定過/);
  assert.equal(text('#modal-root h2'), '核對 EIMI 國家比重尚未套用');
  press('false');
  assert.deepEqual(sent[1].body, { symbol: 'EIMI', asOf: '2026-12-15', use: false });
  sent[1].release(409, { error: 'x' });
  await settle();
  el('#modal-root .x-close').click();
  await settle();   // 焦點在關窗之後才還回去
  assert.equal(document.activeElement, button, '關窗後焦點回到總覽上那顆按鈕');
});

test('稍後處理：關窗、什麼都不送，那張卡還在', async () => {
  await open([check('EIMI')]);
  const before = sent.length;
  openCheck('EIMI');
  pick('true');
  el('#modal-root [data-etf-later]').click();
  await settle();
  assert.equal(text('#modal-root'), '');
  assert.equal(sent.length, before);
  assert.equal(listed(), '投資提醒 1 項');
});

test('決定好了：關窗、說一聲、總覽重畫；那張卡不在了', async () => {
  for (const [use, said] of [['true', 'EIMI 已改用 2026/12/15 的國家比重'], ['false', 'EIMI 保留目前的國家比重']]) {
    await open([check('EIMI')]);
    el('#toast-root').replaceChildren();
    openCheck('EIMI');
    press(use);
    SUMMARY.reminders = [];
    sent.at(-1)?.release(200, { ok: true });
    await settle();
    assert.equal(text('#modal-root'), '');
    assert.equal(text('#toast-root'), said);
    assert.equal(listed(), '');
    assert.equal(text('#insightBlock .ov-guide-foot'), '目前沒有要追蹤的已解除 1 項');
  }
});

test('存的時候整頁在背景重載過一次：存好照樣重畫，那張卡不會留在畫面上', async () => {
  await open([check('EIMI')]);
  openCheck('EIMI');
  press('true');
  await app.router(); await settle();
  assert.equal(listed(), '投資提醒 1 項', '對照：重載讀到的是還沒存好的');
  SUMMARY.reminders = [];
  sent.at(-1)?.release(200, { ok: true });
  await settle();
  assert.equal(listed(), '');
});

test('存好了但總覽讀不到新資料：要說沒有更新成功，原本的畫面留著', async () => {
  await open([check('EIMI')]);
  el('#toast-root').replaceChildren();
  openCheck('EIMI');
  press('true');
  summaryFails = true;
  try {
    sent.at(-1)?.release(200, { ok: true });
    await settle();
    assert.match(text('#toast-root'), /EIMI 已改用 .*總覽沒有更新成功，請重新整理頁面。/);
    assert.equal(listed(), '投資提醒 1 項');
  } finally { summaryFails = false; }
});

test('視窗開著時先換頁再確認：不可以把總覽畫到別頁上；離開過又回到總覽才確認的，總覽要更新', async () => {
  for (const back of [false, true]) {
    await open([check('EIMI')]);
    openCheck('EIMI');
    location.hash = '#subscriptions';
    await app.router(); await settle();
    if (back) { location.hash = '#dashboard'; await app.router(); await settle(); assert.equal(listed(), '投資提醒 1 項', '對照：回來時還沒決定'); }
    const page = text('#view');
    assert.ok(confirm(), '對照：換頁不會關窗');
    press('true');
    SUMMARY.reminders = [];
    sent.at(-1)?.release(200, { ok: true });
    await settle();
    if (back) assert.equal(listed(), '');
    else assert.equal(text('#view'), page);
    assert.equal(Boolean(el('.forest-overview')), back);
  }
});

test('存到一半離開總覽：回來的結果不可以把別頁蓋掉', async () => {
  await open([check('EIMI')]);
  openCheck('EIMI');
  press('true');
  location.hash = '#subscriptions';
  await app.router(); await settle();
  const page = text('#view');
  sent.at(-1)?.release(200, { ok: true });
  await settle();
  assert.equal(el('#insightBlock'), null);
  assert.equal(text('#view'), page);
});

test('全部解除那天：卡上只剩「已解除」可以點，視窗標題照實寫，不寫「持續追蹤 0 項」', async () => {
  await open([]);
  insightsArrive();
  await settle();
  assert.equal(document.querySelectorAll('[data-rb-open]').length, 1);
  el('[data-rb-open="cleared"]').click();
  assert.equal(text('#modal-root h2'), '已解除的提醒');
  assert.equal(text('#modal-root .rb-done'), '已解除：合成的舊提醒');
  el('#modal-root .x-close').click();
});

test('早上寫解除了、後來又冒出來的 ETF 核對：卡上和「持續追蹤」的視窗都不寫已解除', async () => {
  await open([{ ...check('VWO'), key: 'old' }, { key: 'alloc-y', level: 'info', module: '資產配置', title: '現金偏離目標', detail: '' }]);
  insightsArrive();
  await settle();
  assert.match(text('#insightBlock'), /投資提醒 1 項持續追蹤 1 項$/);
  el('[data-rb-open="track"]').click();
  assert.deepEqual([text('#modal-root h2'), text('#modal-root .rb-done')], ['持續追蹤 1 項', '']);
  el('#modal-root .x-close').click();
});
