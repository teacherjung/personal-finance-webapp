// @ts-check
// 日常數字不誤導（全盤評估第 4 支）：總覽的提醒區、設定頁匯率格、訂閱頁拿掉「記一筆」後的舊紀錄清單。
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
  Object.defineProperty(globalThis, 'matchMedia', { configurable: true, writable: true, value: () => ({ matches: false }) });   // 走勢圖讀「減少動態效果」，jsdom 沒有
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

test('總覽：還有高優先提醒沒處理時，那一件放在最上面、寫優先處理，整區沒有「一切正常」', async () => {
  await boot();
  await go('#dashboard');
  assert.match(text('.rb-lead'), /優先處理.*「合成保單」繳費日已過 3 天/);
  assert.equal(el('.rb-lead a').getAttribute('href'), '#insurance');
  assert.doesNotMatch(text('.forest-guide-panel'), /一切正常|目前沒有要追蹤/);
});

test('總覽最上面一排是四格：淨資產、本月變動、資產、負債，各格只放自己的數字；資產負債下面一條是負債占比', async () => {
  await boot();
  Object.assign(SUMMARY, { netWorth: 2500000, assets: 5700000, liabilities: 3200000,
    snapshots: [{ month: '2026-07', date: '2026-07-31', netWorth: 2400000 }, { month: '2026-08', date: '2026-08-02', netWorth: 2500000 }] });
  try {
    await go('#dashboard');
    const cells = [...el('.forest-scene-summary').children].map((/** @type {any} */ c) => c.textContent.replace(/\s+/g, ' ').trim());
    assert.equal(cells.length, 5);
    assert.equal(cells[0], '淨資產 250 萬 1 件要注意');
    assert.match(cells[1], /^本月淨資產變動計算方式 \+10 萬（\+4\.2%）與 2026-07-31 快照相比$/);
    assert.equal(cells[2], '資產570 萬');
    assert.equal(cells[3], '負債320 萬');
    assert.equal(cells[4], '負債占資產56.1%');
    assert.equal(el('.forest-debt b').style.width, '56.1%');
    // 洞察帶回今天、本週、自上次的變動與上次開啟時間，總覽都不顯示
    assert.doesNotMatch(text('#view'), /本週|自上次|上次開啟|比較區間|不等同投資報酬|紀律需注意/);
  } finally { Object.assign(SUMMARY, { netWorth: 0, assets: 0, liabilities: 0, snapshots: [] }); }
});

test('總覽「N 件要注意」：只算高、中級提醒，點了列出是哪幾件、為什麼，從裡面去別頁會關窗；提醒文字不會變成網頁標籤', async () => {
  await boot();
  const before = SUMMARY.reminders;
  SUMMARY.reminders = [
    { key: 'card-due-k1', level: 'warn', module: '卡片', title: '甲卡 2 天後繳款', detail: '每月 4 日為繳款日' },
    { key: 'alloc-x', level: 'info', module: '資產配置', title: '股票偏離目標', detail: '可考慮再平衡' },
    { key: 'ins-pay-p1', level: 'danger', module: '保險', title: '<img id="inj" src=x>保單', detail: '漏繳請盡快處理' },
  ];
  try {
    await go('#dashboard');
    assert.equal(text('#attentionOpen'), '2 件要注意');
    el('#attentionOpen').focus();
    el('#attentionOpen').click();
    assert.equal(text('#modal-root h2'), '2 件要注意');
    assert.deepEqual([...document.querySelectorAll('#modal-root .rb-row b')].map(n => n.textContent), ['<img id="inj" src=x>保單', '甲卡 2 天後繳款'], '高的排前面，一般提示不列');
    assert.match(text('#modal-root .rb-detail'), /漏繳請盡快處理.*每月 4 日為繳款日/);
    assert.equal(document.querySelector('#inj'), null);
    el('#modal-root .x-close').click();
    await settle();
    assert.equal(text('#modal-root'), '');
    assert.equal(document.activeElement?.id, 'attentionOpen', '關窗後焦點回到按鈕');
    el('#attentionOpen').click();
    el('#modal-root a[href="#transactions"]').click();
    assert.equal(text('#modal-root'), '', '換頁不會自己關窗');
    await settle();   // 那個連結真的會換頁，等它走完才輪到下一題
  } finally { SUMMARY.reminders = before; }
});

test('總覽：有 ETF 比重等著核對時，那張卡在「投資提醒」、不算進「持續追蹤」；右上角寫幾件待確認', async () => {
  await boot();
  const before = SUMMARY.reminders;
  SUMMARY.reminders = [{ key: 'alloc-x', level: 'info', module: '資產配置', title: '股票偏離目標', detail: '' }, { key: 'etf-weights-blocked:VWO', level: 'info', module: '投資', title: 't', detail: 'd',
    etfCheck: { symbol: 'VWO', from: '', asOf: '2026-12-15', nowAsOf: '2026-10-31', gap: { country: '台灣', now: 0.351, next: 0.5 }, rows: [], url: '' } }];
  try {
    await go('#dashboard');
    assert.equal(text('.rb-counts'), '1 件待確認');
    assert.equal(el('#attentionOpen'), null, '等他核對的不算「要注意」');
    assert.match(text('#insightBlock'), /^投資提醒沒有新提醒 VWO 台灣比重待確認 .*持續追蹤1 項查看全部 這 1 項都不急，有空再看。$/);
    el('[data-rb-all]').click();
    assert.equal(text('#modal-root h2'), '持續追蹤 1 項');
    assert.deepEqual([...document.querySelectorAll('#modal-root .rb-row b')].map(n => n.textContent), ['股票偏離目標']);
    el('#modal-root .x-close').click();
  } finally { SUMMARY.reminders = before; }
});

test('總覽「查看明細」只列超過上限的；「查看規則」開紀律檢查的說明，等設定的時候關了窗就不再跳出來', async () => {
  await boot();
  const before = SUMMARY.reminders;
  SUMMARY.reminders = /** @type {any} */ ([...before, { key: 'conc-stock-X', level: 'warn', module: '投資', title: 't', detail: 'd', limit: { scope: 'stock', name: '合成股', pct: 6, cap: 5 } }]);
  /** @type {() => void} */ let release = () => {};
  try {
    await go('#dashboard');
    el('[data-rb-limits]').click();
    assert.equal(text('#modal-root h2'), '1 項投資凍結加碼');
    assert.doesNotMatch(text('#modal-root'), /合成保單/);
    el('[data-rb-rules]').click();
    await settle();
    assert.equal(text('#modal-root h2'), '紀律檢查');
    el('#modal-root .x-close').click();
    el('[data-rb-limits]').click();
    holdGetOnce = new Promise(resolve => { release = () => resolve(undefined); });
    el('[data-rb-rules]').click();
    el('#modal-root .x-close').click();
    release();
    await settle();
    assert.equal(text('#modal-root'), '');
  } finally { SUMMARY.reminders = before; }
});

test('總覽「負債占資產」：沒有資產時除不出比例，整條不畫；負債比資產多時長條滿格、數字照實寫', async () => {
  await boot();
  try {
    Object.assign(SUMMARY, { assets: 0, liabilities: 100000 });
    await go('#dashboard');
    assert.equal(el('.forest-debt'), null);
    Object.assign(SUMMARY, { assets: 1000000, liabilities: 2500000 });
    await go('#dashboard');
    assert.equal(text('.forest-debt strong'), '250.0%');
    assert.equal(el('.forest-debt b').style.width, '100%');
  } finally { Object.assign(SUMMARY, { assets: 0, liabilities: 0 }); }
});

test('總覽「本月現金流」：沒有收支就寫尚未記帳、給到銀行收支的連結；有收支才寫數字', async () => {
  await boot();
  const before = SUMMARY.cashflow, history = /** @type {any} */ (SUMMARY).cashflowHistory;
  const tile = () => /** @type {any} */ (document.querySelector('.kpi-row .kpi'));
  const said = () => tile().textContent.replace(/\s+/g, ' ').trim();
  try {
    await go('#dashboard');
    assert.equal(said(), '本月現金流 尚未記帳前往銀行收支');
    assert.equal(tile().querySelector('a').getAttribute('href'), '#cashflow');
    SUMMARY.cashflow = { ...before, income: 120000, expense: 150000, net: -30000 };   // 逐月清單沒有這個月（日期不完整的紀錄只算進合計）也要寫數字
    await go('#dashboard');
    assert.equal(said(), '本月現金流 −3.0 萬收入 12 萬・支出 15 萬');
    assert.equal(tile().querySelector('a'), null);
    SUMMARY.cashflow = before;
    /** @type {any} */ (SUMMARY).cashflowHistory = [{ ...before, income: 0, expense: 0, net: 0 }];
    await go('#dashboard');
    assert.match(said(), /^本月現金流 \+0\.0 萬收入 .*・支出 /, '同月收支互抵成 0 也算記過帳');
    /** @type {any} */ (SUMMARY).cashflowHistory = [{ ...before, month: '2026-07', income: 5, net: 5 }];
    await go('#dashboard');
    assert.match(said(), /尚未記帳/, '只有上個月有紀錄，這個月還是沒記帳');
  } finally { SUMMARY.cashflow = before; /** @type {any} */ (SUMMARY).cashflowHistory = history; }
});

test('總覽「投資組合」用「萬」，單位縮小一號；未實現損益寫在下面', async () => {
  await boot();
  const before = SUMMARY.ib;
  SUMMARY.ib = { totalPnl: -123456, totalValue: 4567890, count: 3, hasLoan: false };
  try {
    await go('#dashboard');
    const tile = /** @type {any} */ ([...document.querySelectorAll('.kpi')].find(k => k.querySelector('.kpi-lab')?.textContent === '投資組合'));
    assert.equal(tile.textContent.replace(/\s+/g, ' ').trim(), '投資組合 457 萬 未實現 −12 萬・3 檔');
    assert.equal(tile.querySelector('.kpi-v small')?.textContent, '萬');
  } finally { SUMMARY.ib = before; }
});

test('總覽「每月固定訂閱」寫完整金額，不用「萬」', async () => {
  await boot();
  const before = SUMMARY.subscriptions;
  SUMMARY.subscriptions = { monthly: 1337.5, count: 4, yearly: 16050 };
  try {
    await go('#dashboard');
    const tile = [...document.querySelectorAll('.kpi-row .kpi')].at(-1);
    assert.equal(String(tile?.textContent).replace(/\s+/g, ' ').trim(), '每月固定訂閱 1,338 元 4 項・年化 16,050 元');
    assert.equal(tile?.querySelector('.kpi-v small')?.textContent, '元');
  } finally { SUMMARY.subscriptions = before; }
});

test('總覽：沒有高、中級提醒時不是按鈕，只寫目前沒有要注意的', async () => {
  await boot();
  const r = SUMMARY.reminders[0];
  r.level = 'info';
  try {
    await go('#dashboard');
    assert.equal(el('#attentionOpen'), null);
    assert.equal(text('.forest-networth em'), '目前沒有要注意的');
  } finally { r.level = 'danger'; }
});

test('總覽「本月淨資產變動」的「計算方式」點得開，說明這不是投資報酬', async () => {
  await boot();
  await go('#dashboard');
  el('#netWorthChangeInfo').click();
  assert.equal(text('#modal-root h2'), '本月淨資產變動怎麼算？');
  assert.match(text('#modal-root .info-body'), /上個月最後一次的快照.*這不是投資報酬/);
  el('#modal-root [data-close]').click();
});

test('總覽：有外幣用預設匯率或幣別不支援時，四格下面多一條提醒、「為什麼？」點得開；沒有時不留空的一條', async () => {
  await boot();
  await go('#dashboard');
  assert.equal(el('.forest-fx-facts'), null);
  Object.assign(SUMMARY, { defaultFx: [{ currency: 'GBP', rate: 41, count: 2 }], missingFx: [{ currency: 'XYZ', count: 1, liabilities: 1 }] });
  try {
    await go('#dashboard');
    assert.equal(el('.forest-scene-summary').lastElementChild.className, 'forest-fx-facts');
    assert.match(text('.forest-fx-facts'), /2 筆外幣部位用預設匯率（GBP 41）.*1 筆部位的幣別（XYZ）系統不支援、未計入（其中 1 筆是負債/);
    el('#fxInfo').click();
    assert.ok(el('#modal-root .info-body'));
    el('#modal-root [data-close]').click();
  } finally { Object.assign(SUMMARY, { defaultFx: [], missingFx: [] }); }
});

test('總覽的收支走勢：有標「一次性」的就寫圖裡不含幾筆，沒有就不提', async () => {
  await boot();
  const said = () => [...document.querySelectorAll('.forest-panel-head p')].map(p => p.textContent).at(-1);
  try {
    await go('#dashboard');
    assert.equal(said(), '銀行收支帳本');
    Object.assign(SUMMARY, { oneOffCount: 2 });
    await go('#dashboard');
    assert.equal(said(), '銀行收支帳本，不含一次性 2 筆');
  } finally { Reflect.deleteProperty(SUMMARY, 'oneOffCount'); }
});

test('總覽：付款時間軸接在畫面上，它的「計算方式」點得開', async () => {
  await boot();
  /** @type {any} */ (SUMMARY).upcomingPayments = { horizonDays: 30, total: 390, unknownAmountCount: 0,
    items: [{ kind: 'subscription', id: 's1', name: '合成影音', date: '2026-08-05', days: 3, amount: 390 }] };
  try {
    await go('#dashboard');
    assert.match(text('.upcoming-panel'), /3 天後要繳合成影音訂閱費.*合成影音/);
    el('#upcomingInfo').click();
    assert.equal(text('#modal-root h2'), '這條時間軸怎麼算？');
    el('#modal-root [data-close]').click();
  } finally { delete (/** @type {any} */ (SUMMARY).upcomingPayments); }
});

test('總覽：中級提醒不上最上面那一格，列在「持續追蹤」、寫要注意', async () => {
  await boot();
  const r = SUMMARY.reminders[0];
  r.level = 'warn';
  try {
    await go('#dashboard');
    assert.doesNotMatch(text('.rb-lead'), /優先處理/);
    assert.match(text('#insightBlock .rb-row'), /^要注意「合成保單」繳費日已過 3 天保險追蹤$/);
  } finally { r.level = 'danger'; }
});

test('總覽：只有一般提示時不佔位子，寫都不急；按「查看全部」還是看得到', async () => {
  await boot();
  const r = SUMMARY.reminders[0];
  r.level = 'info';
  try {
    await go('#dashboard');
    assert.equal(text('#insightBlock .rb-quiet'), '這 1 項都不急，有空再看。');
    assert.equal(el('#insightBlock .rb-row'), null);
    el('[data-rb-all]').click();
    assert.match(text('#modal-root .rb-row'), /「合成保單」繳費日已過 3 天/);
    el('#modal-root .x-close').click();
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
    assert.equal(el('#refreshFx').textContent.trim(), '立即更新', '鎖住時被叫到不可留下「更新中…」');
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
// 每格用自己專屬的匯率數字：模組裡記下的那一份跨格還在，數字相同會假綠。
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
  test(`設定頁匯率十二格｜${op === 'refresh' ? '立即更新' : '手填後儲存'}×${WAY_NAME[way]}×${order === 'render-first' ? '重畫先回來' : '匯率先回來'}`, async () => {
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
      if (order === 'render-first') assert.equal(text('#usdTwdNow').trim(), before, '前提：重畫先回來，畫的是舊值');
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
