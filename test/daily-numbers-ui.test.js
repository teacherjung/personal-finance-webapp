// @ts-check
// 日常數字不誤導（全盤評估第 4 支）：總覽上半部、設定頁匯率格、訂閱頁拿掉「記一筆」後的舊紀錄清單。
// 做法同 test/wording-pages-ui.test.js：jsdom 給全域、fetch 假櫃檯、真的 import 整張 app.js。不可與別的考題合檔。
// 守不到：真瀏覽器排版與顏色；真的網路抓匯率（這裡的報價是假櫃檯回的）。
/* global document, location */   // boot() 把 jsdom 的 document 定到 globalThis（node --test 每檔一個行程）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { buildSummary } from '../lib/derive.js';
import { fakeOverview } from './helpers/overview-fake.js';

const SUMMARY = {
  cashflow: { month: '2026-08', income: 0, expense: 0, net: 0 }, overview: fakeOverview(), cashflowHistory: [], snapshots: [], goalTrack: null,
  reminders: [{ key: 'ins-pay-p1', level: 'danger', module: '保險', title: '「合成保單」繳費日已過 3 天', detail: '' }],
  ib: { totalPnl: 0, totalValue: 0, count: 0, hasLoan: false }, subscriptions: { monthly: 0, count: 0, yearly: 0 },
  netWorth: 0, assets: 0, liabilities: 0, byClass: {}, defaultFx: [], missingFx: [],
};
/** @type {Record<string, any>} */
const API = {
  '/api/summary': SUMMARY,
  // 那則提醒不是新的（第二次打開起），差異引擎就判平靜
  '/api/insights': { seenAt: '2026-08-02T00:00:00.000Z', prevSeenAt: '2026-07-30T00:00:00.000Z', calm: true, reminders: { new: [], ongoing: [], cleared: [] }, tierChanges: [],
    windows: { today: { delta: 111, pct: 1.1 }, week: { delta: 222, pct: 2.2 } }, sinceLast: { netWorth: 333, pfValue: 444 } },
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
/** 設了就讓 PUT /api/settings 在寫入之前等它放行（手填那條路排得出「匯率後到」）。 @type {Promise<void>|null} */
let holdPutBefore = null;
/** 設了就讓下一次 GET /api/settings 先取存檔值、再等它放行才回應（只扣一次）。 @type {Promise<void>|null} */
let holdGetOnce = null;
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
      if (method === 'PUT' && holdPutBefore) await holdPutBefore;
      if (method === 'PUT') settingsStore = { ...settingsStore, ...patch, fxTwd: { ...settingsStore.fxTwd, ...(patch.fxTwd || {}) } };
      body = structuredClone(settingsStore);
      if (method === 'PUT' && holdSettingsPut) await holdSettingsPut;
      if (method === 'GET' && holdGetOnce) { const h = holdGetOnce; holdGetOnce = null; await h; }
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

test('總覽：還有高優先提醒沒處理時，小森森那張卡寫的就是那一件、標優先處理、按鈕到那一頁；沒有「一切正常」', async () => {
  await boot();
  await go('#dashboard');
  assert.match(text('.ov-guide'), /優先處理.*「合成保單」繳費日已過 3 天/);
  assert.equal(el('.ov-guide a').getAttribute('href'), '#insurance');
  assert.doesNotMatch(text('.ov-guide'), /一切正常|目前沒有要追蹤|從容/);
});

test('總覽最上面一排：總資產、淨資產、總負債、本月變動各只放自己的數字，總資產下面多一行今天的日期；淨資產跟總負債下面是占比', async () => {
  await boot();
  Object.assign(SUMMARY, { netWorth: 2500000, assets: 5700000, liabilities: 3200000,
    snapshots: [{ month: '2026-07', date: '2026-07-31', netWorth: 2400000 }, { month: '2026-08', date: '2026-08-02', netWorth: 2500000 }] });
  try {
    await go('#dashboard');
    const now = new Date(), two = (/** @type {number} */ n) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}/${two(now.getMonth() + 1)}/${two(now.getDate())}（${'日一二三四五六'[now.getDay()]}）`;
    assert.deepEqual([...document.querySelectorAll('.ov-top .ov-hit')].map(n => String(n.textContent).replace(/\s+/g, ' ').trim()), [`總資產570萬${today}`, '淨資產250萬', '總負債320萬', '本月淨資產變動+10萬+4.2%']);
    assert.equal(text('.ov-share').trim(), '44%56%');
    // 洞察帶回今天、本週、自上次的變動與上次開啟時間，總覽都不顯示
    assert.doesNotMatch(text('#view'), /本週|自上次|上次開啟|比較區間|不等同投資報酬|紀律需注意/);
  } finally { Object.assign(SUMMARY, { netWorth: 0, assets: 0, liabilities: 0, snapshots: [] }); }
});

test('總覽「持續追蹤 N 項」：點了列出是哪幾件、為什麼，從裡面去別頁會關窗；提醒文字不會變成網頁標籤', async () => {
  await boot();
  const before = SUMMARY.reminders;
  SUMMARY.reminders = [
    { key: 'card-due-k1', level: 'warn', module: '卡片', title: '甲卡 2 天後繳款', detail: '每月 4 日為繳款日' },
    { key: 'alloc-x', level: 'info', module: '資產配置', title: '股票偏離目標', detail: '可考慮再平衡' },
    { key: 'ins-pay-p1', level: 'danger', module: '保險', title: '<img id="inj" src=x>保單', detail: '漏繳請盡快處理' },
  ];
  try {
    await go('#dashboard');
    const entry = el('[data-rb-open="track"]');
    assert.equal(entry.textContent, '持續追蹤 3 項');
    assert.equal(el('[data-rb-open="invest"]'), null, '沒有要核對的就沒有那一個');
    entry.focus();
    entry.click();
    assert.equal(text('#modal-root h2'), '持續追蹤 3 項');
    assert.deepEqual([...document.querySelectorAll('#modal-root .rb-row b')].map(n => n.textContent), ['<img id="inj" src=x>保單', '甲卡 2 天後繳款', '股票偏離目標'], '高的排前面');
    assert.match(text('#modal-root .rb-detail'), /漏繳請盡快處理.*每月 4 日為繳款日/);
    assert.equal(document.querySelector('#inj'), null);
    el('#modal-root .x-close').click();
    await settle();
    assert.equal(text('#modal-root'), '');
    assert.equal(document.activeElement, entry, '關窗後焦點回到按鈕');
    entry.click();
    el('#modal-root a[href="#transactions"]').click();
    assert.equal(text('#modal-root'), '', '換頁不會自己關窗');
    await settle();   // 那個連結真的會換頁，等它走完才輪到下一題
  } finally { SUMMARY.reminders = before; }
});

test('總覽：有 ETF 比重等著核對時，那一件在「投資提醒」、不算進「持續追蹤」；沒有「高」的就不寫優先處理', async () => {
  await boot();
  const before = SUMMARY.reminders;
  SUMMARY.reminders = [{ key: 'alloc-x', level: 'info', module: '資產配置', title: '股票偏離目標', detail: '' }, { key: 'etf-weights-blocked:VWO', level: 'info', module: '投資', title: 't', detail: 'd',
    etfCheck: { symbol: 'VWO', from: '', asOf: '2026-12-15', nowAsOf: '2026-10-31', gap: { country: '台灣', now: 0.351, next: 0.5 }, rows: [], url: '' } }];
  try {
    await go('#dashboard');
    assert.match(text('#insightBlock'), /今天可以從容檢查 投資提醒 1 項持續追蹤 1 項$/);
    assert.doesNotMatch(text('#insightBlock'), /優先處理/);
    el('[data-rb-open="track"]').click();
    assert.equal(text('#modal-root h2'), '持續追蹤 1 項');
    assert.deepEqual([...document.querySelectorAll('#modal-root .rb-row b')].map(n => n.textContent), ['股票偏離目標']);
    el('#modal-root .x-close').click();
  } finally { SUMMARY.reminders = before; }
});

test('總覽的投資上限：從「持續追蹤」看得到；「查看規則」開紀律檢查的說明，等設定的時候關了窗就不再跳出來', async () => {
  await boot();
  const before = SUMMARY.reminders;
  SUMMARY.reminders = /** @type {any} */ ([...before, { key: 'conc-stock-X', level: 'warn', module: '投資', title: 't', detail: 'd', limit: { scope: 'stock', name: '合成股', pct: 6, cap: 5 } }]);
  /** @type {() => void} */ let release = () => {};
  try {
    await go('#dashboard');
    el('[data-rb-open="track"]').click();
    assert.match(text('#modal-root'), /1 項凍結加碼.*合成股/);
    el('[data-rb-rules]').click();
    await settle();
    assert.equal(text('#modal-root h2'), '紀律檢查');
    el('#modal-root .x-close').click();
    el('[data-rb-open="track"]').click();
    holdGetOnce = new Promise(resolve => { release = () => resolve(undefined); });
    el('[data-rb-rules]').click();
    el('#modal-root .x-close').click();
    release();
    await settle();
    assert.equal(text('#modal-root'), '');
  } finally { SUMMARY.reminders = before; }
});

test('總覽資產配置底下的未實現損益用「萬」、單位縮小一號；下面不再另放投資組合總值那張卡', async () => {
  await boot();
  const before = SUMMARY.ib;
  SUMMARY.ib = { ...before, totalPnl: -123456, totalValue: 4567890, count: 3, hasLoan: false, items: [] };
  SUMMARY.assets = 4567890;   // 給一個正的總資產，資產配置才畫得出圓環與清單；底下那一列不看總資產，零的情況由 overview.test.js 守
  try {
    await go('#dashboard');
    const foot = el('.ov-alloc .ov-foot');
    assert.equal(foot.textContent.replace(/\s+/g, ' ').trim(), '投資組合 3 檔未實現損益 −12萬');
    assert.equal(foot.querySelector('b.neg small').textContent, '萬');
  } finally { SUMMARY.ib = before; SUMMARY.assets = 0; }
});

test('手機寬度那排摘要：投資組合總值用「萬」、每月固定訂閱寫完整金額；桌機寬度藏起來（數字已在兩張卡的底下那一列），手機寬度付款時程照樣藏', async () => {
  await boot();
  const [ib, subs] = [SUMMARY.ib, SUMMARY.subscriptions];
  SUMMARY.ib = { ...ib, totalPnl: -123456, totalValue: 4567890, count: 3, hasLoan: false, items: [] };
  SUMMARY.subscriptions = { monthly: 1337.5, count: 4, yearly: 16050, items: [] };
  try {
    await go('#dashboard');
    const [worth, monthly] = document.querySelectorAll('.ov-more .ov-card');
    assert.equal(worth.textContent.replace(/\s+/g, ' ').trim(), '投資組合總值未實現 −12 萬・3 檔457萬');
    assert.equal(monthly.textContent.replace(/\s+/g, ' ').trim(), '每月固定訂閱4 項・年化 16,050 元1,338元');
    const css = readFileSync(new URL('../public/overview.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.match(css, /^@media \(min-width: 821px\) \{ \.ov-more \{ display: none; \} \}$/m);
    assert.doesNotMatch(css.replace(/@media \(min-width: 821px\) \{[^\n]*\}\s*\}/g, ''), /\.ov-more \{[^}]*display: none/, '手機寬度不可藏');
  } finally { SUMMARY.ib = ib; SUMMARY.subscriptions = subs; }
});

test('總覽付款時程底下的訂閱金額寫完整金額，不用「萬」', async () => {
  await boot();
  const before = SUMMARY.subscriptions;
  SUMMARY.subscriptions = { monthly: 1337.5, count: 4, yearly: 16050, items: [] };
  try {
    await go('#dashboard');
    const foot = el('.ov-payments .ov-foot');
    assert.equal(String(foot?.textContent).replace(/\s+/g, ' ').trim(), '固定訂閱 4 項每月 1,338元年化 16,050元');
    assert.deepEqual([...foot.querySelectorAll('.ov-cycle small')].map(x => x.textContent), ['元', '元']);
  } finally { SUMMARY.subscriptions = before; }
});

test('總覽：有外幣用預設匯率或幣別不支援時多一條提醒、「為什麼？」點得開；沒有時不留空的一條', async () => {
  await boot();
  await go('#dashboard');
  assert.equal(el('.forest-fx-facts'), null);
  Object.assign(SUMMARY, { defaultFx: [{ currency: 'GBP', rate: 41, count: 2 }], missingFx: [{ currency: 'XYZ', count: 1, liabilities: 1 }] });
  try {
    await go('#dashboard');
    assert.equal(el('.ov-three').nextElementSibling.className, 'forest-fx-facts');
    assert.match(text('.forest-fx-facts'), /2 筆外幣部位用預設匯率（GBP 41）.*1 筆部位的幣別（XYZ）系統不支援、未計入（其中 1 筆是負債/);
    el('#fxInfo').click();
    assert.ok(el('#modal-root .info-body'));
    el('#modal-root [data-close]').click();
  } finally { Object.assign(SUMMARY, { defaultFx: [], missingFx: [] }); }
});

test('總覽的收支走勢：有標「一次性」的就寫圖裡不含幾筆，沒有就不提', async () => {
  await boot();
  const said = () => text('[data-trend="flow"] .ov-trend-foot span');
  try {
    await go('#dashboard');
    assert.equal(said(), '銀行收支帳本');
    Object.assign(SUMMARY, { oneOffCount: 2 });
    await go('#dashboard');
    assert.equal(said(), '銀行收支帳本・不含一次性 2 筆');
  } finally { Reflect.deleteProperty(SUMMARY, 'oneOffCount'); }
});

test('總覽：付款時程接在畫面上，標題點得開說明', async () => {
  await boot();
  /** @type {any} */ (SUMMARY).upcomingPayments = { horizonDays: 30, total: 390, unknownAmountCount: 0,
    items: [{ kind: 'subscription', id: 's1', name: '合成影音', date: '2026-08-05', days: 3, amount: 390 }] };
  try {
    await go('#dashboard');
    assert.match(text('.upcoming-panel'), /付款時程共 1 筆 已知金額 390元 3 天後08\/05（三）訂閱合成影音390 元/);
    el('[data-ov="pay"]').click();
    assert.equal(text('#modal-root h2'), '付款時程');
    assert.match(text('#modal-root'), /未來 30 天/, '範圍跟後端給的天數一致');
    el('#modal-root .x-close').click();
  } finally { delete (/** @type {any} */ (SUMMARY).upcomingPayments); }
});

test('設定頁寫的提醒天數，跟提醒真的開始的那一天一樣：寫幾天，剩那幾天就有、多一天還沒有；幾天內升級為警告也一樣', async t => {
  await boot();
  await go('#settings');
  const days = (/** @type {RegExp} */ written) => { const found = text('#view').match(written); assert.ok(found, `設定頁沒有這一句：${written}`); return found.slice(1).map(Number); };
  const [subscription] = days(/續費日／停用日前 (\d+) 天內會在總覽提醒/);
  const [card, cardWarn] = days(/繳款日前 (\d+) 天內會在總覽提醒、(\d+) 天內升級為警告/);
  const [premium, premiumWarn, cover] = days(/保費繳費前 (\d+) 天內提醒（(\d+) 天內升級為警告）、保單保障到期前 (\d+) 天提醒/);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });   // 停在這一刻：算提醒的那一邊每次都重看今天，剛好跨過半夜會差一天
  const now = new Date(), on = (/** @type {number} */ ahead) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead);   // 照日曆往後加：加固定的 24 小時，換夏令時間的那幾天會差一天
  const ymd = (/** @type {number} */ ahead) => [on(ahead).getFullYear(), on(ahead).getMonth() + 1, on(ahead).getDate()].map(n => String(n).padStart(2, '0')).join('-');
  const seen = (/** @type {any} */ db) => buildSummary({ settings: { usdTwd: 32 }, accounts: [], holdings: [], transactions: [], subscriptions: [], cards: [], insurance: [], ...db }).reminders.filter((/** @type {any} */ r) => /^(sub|card|ins)-/.test(r.key)).map((/** @type {any} */ r) => [r.key, r.level, r.due.date]);
  const sub = { id: 's', name: '合成影音', amount: 70, cycle: 'monthly', status: 'active' }, policy = { id: 'p', policyName: '合成保單', premium: 700, premiumCycle: 'yearly' };
  for (const [what, key, first, warn, make] of /** @type {[string, string, number, number|null, (ahead: number) => any][]} */ ([
    ['訂閱續費', 'sub-charge-s', subscription, null, ahead => ({ subscriptions: [{ ...sub, nextCharge: ymd(ahead) }] })],
    ['訂閱停用', 'sub-ending-s', subscription, null, ahead => ({ subscriptions: [{ ...sub, status: 'ending', nextCharge: ymd(ahead), endsOn: ymd(ahead) }] })],
    ['訂閱只填了停用日', 'sub-ending-s', subscription, null, ahead => ({ subscriptions: [{ ...sub, nextCharge: ymd(ahead), endsOn: ymd(ahead) }] })],
    ['信用卡繳款', 'card-due-c', card, cardWarn, ahead => ({ cards: [{ id: 'c', name: '甲卡', type: 'credit', dueDay: on(ahead).getDate() }] })],
    ['保費', 'ins-pay-p', premium, premiumWarn, ahead => ({ insurance: [{ ...policy, nextPayment: ymd(ahead) }] })],
    ['保障到期', 'ins-ending-p', cover, cover, ahead => ({ insurance: [{ ...policy, endDate: ymd(ahead) }] })],
  ])) {
    assert.deepEqual(seen(make(first + 1)), [], `${what}：剩 ${first + 1} 天還沒有`);
    assert.deepEqual(seen(make(first)), [[key, warn === first ? 'warn' : 'info', ymd(first)]], `${what}：剩 ${first} 天開始有，講的是那一天`);
    if (warn === null || warn === first) continue;
    assert.deepEqual([...seen(make(warn + 1)), ...seen(make(warn))], [[key, 'info', ymd(warn + 1)], [key, 'warn', ymd(warn)]], `${what}：剩 ${warn} 天才是警告`);
  }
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

test('設定頁：「立即更新」送出的剛好是有效的那幾種，提示點名其餘的，那行字照存檔；三種都無效就不送', async () => {
  await boot();
  const quotes = API['/api/quotes'];
  try {
    for (const [usd, gbp, jpy, sent, said, line] of /** @type {[any, any, any, any[], string[], string][]} */ ([
      [{ price: 0 }, null, { price: 1e-9 }, [], ['toast err', '這次抓不到匯率，沿用原本的'], '32.5'],
      [{ price: 0 }, { price: 37.7 }, { price: 0.2177 }, [{ fxTwd: { GBP: 37.7, JPY: 0.2177 } }], ['toast', '部分匯率沒有抓到（美元），沿用原本的'], '32.5'],
      [{ price: 29.7 }, null, { price: 0.2177 }, [{ usdTwd: 29.7, fxTwd: { JPY: 0.2177 } }], ['toast', '部分匯率沒有抓到（英鎊），沿用原本的'], '29.7'],
      [{ price: 29.7 }, { price: 37.7 }, { price: 0.2177 }, [{ usdTwd: 29.7, fxTwd: { GBP: 37.7, JPY: 0.2177 } }], ['toast', '匯率已更新'], '29.7'],
    ])) {
      settingsStore = SETTINGS0();
      await go('#settings');
      API['/api/quotes'] = { 'TWD=X': usd, 'GBPTWD=X': gbp, 'JPYTWD=X': jpy };
      el('#toast-root').replaceChildren();
      calls.length = 0;
      el('#refreshFx').click();
      await settle();
      assert.deepEqual(calls.map(c => [c.method, c.path.split('?')[0], c.body]), [['GET', '/api/quotes', null], ...sent.map(body => ['PUT', '/api/settings', body])], said[1]);
      assert.deepEqual([...document.querySelectorAll('#toast-root .toast')].map(toast => [toast.className, toast.textContent]), [said]);
      assert.equal(text('#usdTwdNow'), `現在用 ${line}`, said[1]);
      assert.equal(el('#refreshFx').disabled, false);
    }
  } finally { API['/api/quotes'] = quotes; settingsStore = SETTINGS0(); }
});

test('設定頁：「立即更新」抓到了、卻存不進去：說更新失敗，那行字不動，按鈕可以再按', async () => {
  await boot();
  await go('#settings');
  el('#toast-root').replaceChildren();
  holdPutBefore = Promise.reject(new TypeError('Failed to fetch'));   // 送出去的時候連不上
  holdPutBefore.catch(() => {});   // 先接住：還沒送出就被當成沒人接的失敗，考題會直接紅
  calls.length = 0;
  try {
    el('#refreshFx').click();
    await settle();
    assert.equal(calls.filter(c => c.method === 'PUT').length, 1, '前提：真的送出過');
    assert.deepEqual([...document.querySelectorAll('#toast-root .toast')].map(toast => [toast.className, toast.textContent]), [['toast err', '更新失敗：連不到理財中心，請看看它是不是關掉了']]);
    assert.equal(text('#usdTwdNow'), '現在用 32.5');
    assert.deepEqual([el('#refreshFx').disabled, el('#refreshFx').textContent], [false, '立即更新']);
  } finally { holdPutBefore = null; settingsStore = SETTINGS0(); }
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

test('設定頁：立即更新還在抓報價時整頁重畫，新按鈕也鎖住；寫回之後畫面跟存檔一致', async () => {
  await boot();
  await go('#settings');
  let release = () => {};
  try {
    holdQuotes = new Promise(r => { release = r; });   // 扣報價、不扣存檔：存檔在路上時整頁重畫會先等它；存檔那一半在 test/settings-stale-redraw.test.js
    el('#refreshFx').click();
    await settle();
    const oldBtn = el('#refreshFx');
    calls.length = 0;
    const { renderSettings } = await import('../public/modules/settings.js');
    await renderSettings(); await settle();
    assert.notEqual(el('#refreshFx'), oldBtn, '前提：真的換了一組新按鈕');
    assert.equal(text('#usdTwdNow').trim(), '現在用 32.5', '前提：重畫時讀到的是寫回前的值');
    assert.equal(el('#refreshFx').disabled, true, '重畫後立即更新仍要鎖住');
    assert.equal(el('#saveFxCash').disabled, true, '重畫後儲存仍要鎖住');
    el('#refreshFx').click(); await settle();
    await el('#refreshFx').onclick(); await settle();   // 停用的鈕點不到；直接叫處理函式驗模組裡的鎖
    assert.equal(calls.filter(c => c.path.startsWith('/api/quotes')).length, 0, '鎖住時點了也不抓');
    release(); await settle();
    assert.equal(el('#refreshFx').textContent.trim(), '立即更新', '鎖住時被叫到不可留下「更新中…」');
    assert.equal(el('#refreshFx').disabled, false, '跑完要解開新畫面上的按鈕');
    assert.equal(el('#saveFxCash').disabled, false);
    assert.equal(settingsStore.usdTwd, 29.876);
    assert.equal(text('#usdTwdNow').trim(), '現在用 29.876', '畫面要跟存檔一致');
  } finally { holdQuotes = null; release(); settingsStore = SETTINGS0(); }
});

test('設定頁：手填 0 或負數不送出，直接說要填大於 0 的數字', async () => {
  await boot();
  settingsStore = { fxTwd: {} };
  try {
    await go('#settings');
    for (const bad of ['0', '-30']) {
      el('#usdTwd').value = bad;
      calls.length = 0;
      el('#toast-root').replaceChildren();
      el('#saveFxCash').click();
      await settle();
      assert.equal(calls.filter(c => c.method === 'PUT').length, 0, `${bad} 不可送出`);
      assert.match(text('#toast-root'), /大於 0/);
      assert.equal(text('#usdTwdNow').trim(), '還沒抓到，暫用預設 31');
      assert.equal(el('#saveFxCash').disabled, false);
    }
  } finally { settingsStore = SETTINGS0(); }
});

// 要排在會存手填匯率的題前面：這個分頁存過之後，程式就記得他填過數字，量不到「還沒按過」
test('設定頁匯率｜打了數字、還沒按過「儲存」，按立即更新抓到了：換成抓到的，手填欄收起來；沒有抓到美元就留著', async () => {
  await boot();
  const quotes0 = API['/api/quotes'], pounds = { price: 41.2, currency: 'TWD' };
  settingsStore = { fxTwd: {} };
  try {
    await go('#settings');
    el('#usdTwd').value = '31.4';
    API['/api/quotes'] = { 'TWD=X': null, 'GBPTWD=X': pounds, 'JPYTWD=X': null };
    el('#refreshFx').click(); await settle();
    assert.deepEqual([settingsStore.fxTwd.GBP, text('#usdTwdNow').trim(), el('#usdTwd')?.value], [41.2, '還沒抓到，暫用預設 31', '31.4'], '只抓到英鎊');
    API['/api/quotes'] = { 'TWD=X': { price: 31.7, currency: 'TWD' }, 'GBPTWD=X': null, 'JPYTWD=X': null };
    el('#refreshFx').click(); await settle();
    assert.deepEqual([settingsStore.usdTwd, text('#usdTwdNow').trim(), el('#usdTwd')], [31.7, '現在用 31.7', null], '抓到了美元');
  } finally { API['/api/quotes'] = quotes0; settingsStore = SETTINGS0(); }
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
    // 信用卡帳本的列在「銀行收支」看不到，叫人去那裡刪會找不到
    { id: 't7', date: '2026-07-09', type: 'expense', amount: 390, account: '甲卡', note: '合成影音（訂閱月費）', ledger: 'card' },
    { id: 't8', date: '2026-07-10', type: 'expense', amount: 390, account: '甲卡', note: '合成影音（訂閱月費）', source: 'stmt' },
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

test('訂閱頁：舊紀錄清單在歷史區之後；空狀態卡緊接歷史區（subscriptions.css 的相鄰間距靠這個）', async () => {
  await boot();
  const subs = API['/api/subscriptions'];
  try {
    await go('#subscriptions');
    assert.ok(el('#historySection').compareDocumentPosition(el('#legacyRecordSection')) & 4, '有訂閱時：舊紀錄在歷史區之後');
    API['/api/subscriptions'] = [];
    await go('#subscriptions');
    assert.ok(el('.subscriptions-empty-state + #historySection'), '空狀態時：空狀態卡緊接歷史區');
    assert.ok(el('#historySection').compareDocumentPosition(el('#legacyRecordSection')) & 4, '空狀態時：舊紀錄在歷史區之後');
  } finally { API['/api/subscriptions'] = subs; }
});

// 十二格＝兩種匯率操作 × 三種整頁重畫 × 兩種先後（Fable 裁示 #790 ⚖️ 7839934259 的那張表）。
// 每格的匯率數字不同，前一格留下的畫面不會被當成這一格的結果。
const deferred = () => { let release = () => {}; const promise = new Promise(r => { release = () => r(undefined); }); return { promise, release }; };
/** 發出整頁重畫；hold 有給時，重畫那次設定讀取先取存檔值、再扣住回應。不等重畫完成。 @param {string} way @param {Promise<void>|null} hold */
async function startRerender(way, hold) {
  if (way === 'away-back') {
    location.hash = '#dashboard'; await app.router(); await settle();
    holdGetOnce = hold;
    location.hash = '#settings';   // 交給 hashchange 那一次 router，只發一次設定讀取
  } else {
    holdGetOnce = hold;
    if (way === 'direct') { const { renderSettings } = await import('../public/modules/settings.js'); renderSettings(); }
    else app.router();
  }
  await settle();
}
const WAY_NAME = /** @type {Record<string,string>} */ ({ direct: '直接重畫', router: 'router 同頁重繪', 'away-back': '離頁再回來' });
let cellNo = 0;
for (const op of ['refresh', 'save']) for (const way of ['direct', 'router', 'away-back']) for (const order of ['render-first', 'fx-first']) {
  test(`設定頁匯率十二格｜${op === 'refresh' ? '立即更新' : '手填後儲存'}×${WAY_NAME[way]}×${order === 'render-first' ? '重畫先讀完' : '匯率先存好'}`, async () => {
    await boot();
    const n = ++cellNo;
    const v0 = Math.round((30 + n / 10) * 1000) / 1000, v1 = Math.round((33 + n / 100) * 1000) / 1000;
    const before = op === 'refresh' ? `現在用 ${v0}` : '還沒抓到，暫用預設 31';
    const quotes0 = API['/api/quotes'];
    const fx = deferred(), get = deferred();
    settingsStore = op === 'refresh' ? { usdTwd: v0, fxTwd: { GBP: 40.1, JPY: 0.21 } } : { fxTwd: {} };
    API['/api/quotes'] = { 'TWD=X': { price: v1, currency: 'TWD' }, 'GBPTWD=X': { price: 41.2, currency: 'TWD' }, 'JPYTWD=X': { price: 0.205, currency: 'TWD' } };
    try {
      await go('#settings');
      assert.equal(text('#usdTwdNow').trim(), before, '起始畫面');
      const firstBtn = el('#refreshFx');
      if (op === 'refresh') { holdQuotes = fx.promise; el('#refreshFx').click(); }
      else { el('#usdTwd').value = String(v1); holdPutBefore = fx.promise; el('#saveFxCash').click(); }
      await settle();
      await startRerender(way, order === 'fx-first' ? get.promise : null);
      if (order === 'render-first' && op === 'refresh') assert.equal(text('#usdTwdNow').trim(), before, '前提：還在抓報價、沒開始存，重畫照畫舊值');
      else if (order === 'render-first') assert.ok([null, firstBtn].includes(el('#refreshFx')), '存檔還在路上，重畫要等它有結果，不可以先畫出舊值');
      el('#toast-root').replaceChildren();
      fx.release(); await settle();
      assert.equal(settingsStore.usdTwd, v1, '前提：存檔已是新值');
      if (order === 'fx-first') { get.release(); await settle(); }
      assert.notEqual(el('#refreshFx'), firstBtn, '前提：真的整頁重畫過');
      assert.equal(text('#usdTwdNow').trim(), `現在用 ${v1}`, '最後那行字要等於存檔');
      assert.equal(el('#usdTwd'), null, '存檔有匯率，手填欄不在');
      assert.equal(el('#refreshFx').disabled, false, '立即更新要解開');
      assert.equal(el('#saveFxCash').disabled, false, '儲存要解開');
      if (op === 'refresh' && way !== 'away-back') assert.match(text('#toast-root'), /匯率已更新/, '還在這一頁就要跳提示');
    } finally {
      holdQuotes = null; holdPutBefore = null; holdGetOnce = null; fx.release(); get.release();
      API['/api/quotes'] = quotes0; settingsStore = SETTINGS0();
    }
  });
}

test('設定頁匯率卡：手填匯率留空照樣能存，門檻打 0 照存 0；門檻清空就整張卡不送，手填的匯率留在格子裡', async () => {
  await boot();
  settingsStore = { fxTwd: {}, ibIdleCashAlert: 1700 };
  const typeIn = (/** @type {string} */ sel, /** @type {string} */ v) => { el(sel).value = v; el(sel).dispatchEvent(new /** @type {any} */ (globalThis).Event('input', { bubbles: true })); };
  const save = async () => { calls.length = 0; el('#toast-root').replaceChildren(); el('#saveFxCash').click(); await settle(); return calls.filter(c => c.method === 'PUT').map(c => c.body); };
  try {
    await go('#settings');
    typeIn('#ibIdleCashAlert', '0');
    assert.deepEqual(await save(), [{ ibIdleCashAlert: 0 }], '匯率空白不送，也不算沒有填');
    assert.match(text('#toast-root'), /已儲存/);
    typeIn('#ibIdleCashAlert', ''); typeIn('#usdTwd', '30.2');
    assert.deepEqual(await save(), []);
    assert.match(text('#toast-root'), /「IB 閒置現金提醒門檻」沒有填數字，這次沒有存/);
    assert.deepEqual([settingsStore.usdTwd, settingsStore.ibIdleCashAlert, el('#usdTwd').value, el('#saveFxCash').disabled], [undefined, 0, '30.2', false]);
    typeIn('#ibIdleCashAlert', '1700');
    assert.deepEqual(await save(), [{ usdTwd: 30.2, ibIdleCashAlert: 1700 }], '補好再按，兩格一起存');
    assert.equal(el('#usdTwd'), null);
  } finally { settingsStore = SETTINGS0(); }
});

test('設定頁匯率｜手填 30.2 還在存，又打成 31.4，或打到一半：晚到的結果不收走那一格，再按一次照存；清空的、寫成 30.20 的就收起來', async () => {
  await boot();
  let put = deferred();
  /** 按了儲存、還沒有結果的時候，那一格改成這樣。 */
  const saving = async (/** @type {string} */ typed, half = false) => {
    settingsStore = { fxTwd: {} };
    await go('#settings');
    el('#usdTwd').value = '30.2';
    put = deferred(); holdPutBefore = put.promise;
    el('#saveFxCash').click(); await settle();
    el('#usdTwd').value = typed;
    if (half) Object.defineProperty(el('#usdTwd'), 'validity', { configurable: true, value: { badInput: true } });   // 真瀏覽器打「1e」：value 是空的，只有這裡看得出來
    put.release(); await settle();
  };
  try {
    for (const typed of ['', '30.20']) {
      await saving(typed);
      assert.deepEqual([text('#usdTwdNow').trim(), el('#usdTwd')], ['現在用 30.2', null], `「${typed}」`);
      await go('#manual');
    }
    await saving('', true);
    assert.deepEqual([text('#usdTwdNow').trim(), Boolean(el('#usdTwd'))], ['現在用 30.2', true], '打到一半');
    await go('#manual');
    await saving('31.4');
    assert.equal(settingsStore.usdTwd, 30.2, '前提：先存好的是第一次打的');
    assert.equal(text('#usdTwdNow').trim(), '現在用 30.2');
    assert.equal(el('#usdTwd')?.value, '31.4');
    el('#saveFxCash').click(); await settle();
    assert.equal(settingsStore.usdTwd, 31.4);
    assert.equal(text('#usdTwdNow').trim(), '現在用 31.4');
    assert.equal(el('#usdTwd'), null, '存進去了，手填欄收起來');
  } finally { holdPutBefore = null; put.release(); await settle(); settingsStore = SETTINGS0(); }
});

test('設定頁匯率｜手填欄打到一半，按立即更新抓到了：換成抓到的，手填欄收起來；沒有抓到美元，打的字留著', async () => {
  await boot();
  const quotes0 = API['/api/quotes'];
  settingsStore = { fxTwd: {} };
  const put = deferred(), pounds = { price: 41.2, currency: 'TWD' };
  try {
    await go('#settings');
    el('#usdTwd').value = '31.4';
    holdPutBefore = put.promise;
    el('#saveFxCash').click(); await settle();
    el('#usdTwd').value = '30.2';
    put.release(); await settle();
    holdPutBefore = null;
    API['/api/quotes'] = { 'TWD=X': null, 'GBPTWD=X': pounds, 'JPYTWD=X': null };
    el('#refreshFx').click(); await settle();
    assert.deepEqual([settingsStore.fxTwd.GBP, text('#usdTwdNow').trim(), el('#usdTwd')?.value], [41.2, '現在用 31.4', '30.2'], '只抓到英鎊');
    API['/api/quotes'] = { 'TWD=X': { price: 31.7, currency: 'TWD' }, 'GBPTWD=X': null, 'JPYTWD=X': null };
    el('#refreshFx').click(); await settle();
    assert.equal(text('#usdTwdNow').trim(), '現在用 31.7');
    assert.equal(el('#usdTwd'), null);
  } finally { API['/api/quotes'] = quotes0; holdPutBefore = null; put.release(); settingsStore = SETTINGS0(); }
});

for (const way of ['direct', 'away-back']) test(`設定頁匯率｜對照：存好之後存檔又被別處改了，之後才發出的${WAY_NAME[way]}要顯示新讀到的`, async () => {
  await boot();
  const quotes0 = API['/api/quotes'];
  const v1 = way === 'direct' ? 34.567 : 34.678, v2 = way === 'direct' ? 35.789 : 35.891;
  settingsStore = { usdTwd: 31.9, fxTwd: {} };
  API['/api/quotes'] = { 'TWD=X': { price: v1, currency: 'TWD' }, 'GBPTWD=X': null, 'JPYTWD=X': null };
  try {
    await go('#settings');
    el('#refreshFx').click(); await settle();
    assert.equal(text('#usdTwdNow').trim(), `現在用 ${v1}`, '前提：立即更新存好了');
    settingsStore.usdTwd = v2;
    await startRerender(way, null); await settle();
    assert.equal(text('#usdTwdNow').trim(), `現在用 ${v2}`, '之後發出的讀取讀到較新的，要照它畫');
  } finally { API['/api/quotes'] = quotes0; settingsStore = SETTINGS0(); }
});

test('設定頁匯率｜離頁不回來時立即更新的回應才到：別頁不動、不跳提示', async () => {
  await boot();
  const quotes0 = API['/api/quotes'];
  const fx = deferred();
  settingsStore = { usdTwd: 31.7, fxTwd: {} };
  API['/api/quotes'] = { 'TWD=X': { price: 36.912, currency: 'TWD' }, 'GBPTWD=X': null, 'JPYTWD=X': null };
  try {
    await go('#settings');
    holdQuotes = fx.promise;
    el('#refreshFx').click(); await settle();
    await go('#dashboard');
    const html = el('#view').innerHTML;
    el('#toast-root').replaceChildren();
    fx.release(); await settle();
    assert.equal(settingsStore.usdTwd, 36.912, '前提：存檔已寫入');
    assert.equal(el('#view').innerHTML, html, '別頁不動');
    assert.doesNotMatch(text('#toast-root'), /匯率/, '離頁後不跳提示');
  } finally { holdQuotes = null; fx.release(); API['/api/quotes'] = quotes0; settingsStore = SETTINGS0(); }
});
