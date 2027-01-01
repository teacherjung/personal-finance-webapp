// @ts-check
// 分頁開過夜、或隔一小時以上再回來：真的 app.js 跑在假時鐘上，看跟著股價、匯率或日期變的頁與開著的視窗有沒有換成新的數字，他正在做的事有沒有被打斷。
// 做法：jsdom 給全域，日期與「每分鐘看一次」的計時器是假的；假櫃檯拿一份記憶體帳本，/summary 用真的 buildSummary＋buildOverview 算。不可與別的考題合檔。
// 什麼時候要更新、照什麼順序，在 test/day-refresh.test.js；焦點與打到一半的字怎麼放回去，在 test/hold-place.test.js。
// 守不到：真瀏覽器的排版、拖拉桿的手感、電腦睡醒時送哪些事件。
/* global document, window, location, MutationObserver */
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildMonthlyReview, buildSummary } from '../lib/derive.js';
import { buildOverview } from '../lib/overview.js';
import { rolledNextCharge } from '../public/modules/subscriptions-model.js';

/** 從 2026/11/30 起算第幾天的早上九點；用本地時間造，考題不綁時區。 */
const at = (/** @type {number} */ day) => new Date(2026, 11, day, 9).getTime();
const parts = (/** @type {number} */ day) => { const d = new Date(at(day)); return [d.getFullYear(), d.getMonth() + 1, d.getDate()]; };
const ymd = (/** @type {number} */ day) => parts(day).map(n => String(n).padStart(2, '0')).join('-');
const slashed = (/** @type {number} */ day) => ymd(day).replaceAll('-', '/');
const short = (/** @type {number} */ day) => parts(day).slice(1).join('/');   // 報價後面寫的 12/9
const OPENED = 1;   // 打開 App 的那一天
let today = OPENED;
mock.timers.enable({ apis: ['Date', 'setInterval'], now: at(today) });   // 要在載入 app.js 之前：打開 App 那一次也算在這一天

/** 每一題開頭都是這一本；日期照那一題的今天排。 @returns {any} */
const ledger = () => {
  /** 前 n 個月的第幾天。 */
  const past = (/** @type {number} */ n, /** @type {number} */ day) => { const [y, m] = parts(today), d = new Date(y, m - 1 - n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${day}`; };
  return {
    settings: { usdTwd: 30, fxTwd: {}, allocationDriftPct: 5, quotesLastAt: new Date(at(today - 1)).toISOString(),
      ib: { income: { periodBasis: 'ib-flex-single-statement-v1', from: '20260115', to: '20260320', dividends: 12.5, paymentInLieu: 0, count: 1, skippedNoFx: 0, skippedNoCurrency: 0, estimatedNoFx: 0 } } },
    accounts: [{ id: 'bank', name: '甲銀行', type: 'cash', class: '現金', currency: 'TWD', balance: 700_000 }, { id: 'usd', name: '乙銀行美元', type: 'cash', class: '現金', currency: 'USD', balance: 1_000 }, { id: 'loan', name: '房貸', type: 'liability', class: '貸款', currency: 'TWD', balance: -270_000 },
      { id: 'ib', name: 'IBKR 美元', type: 'cash', class: '現金', currency: 'USD', ibCashCur: 'USD', balance: -7_000 }],
    holdings: [{ id: 'h1', symbol: 'VT', name: '全球', quoteSymbol: 'VT', source: 'ib', currency: 'TWD', layer: 'stock', price: 1000, quantity: 1000, avgCost: 700 }],
    subscriptions: [{ id: 's1', name: '合成影音', category: '娛樂', amount: 377, cycle: 'monthly', status: 'active', since: past(6, 10).slice(0, 7), nextCharge: ymd(today + 7) }],
    insurance: [{ id: 'p1', policyName: '合成保單', insurer: '甲人壽', premium: 7_700, premiumCycle: 'yearly', nextPayment: ymd(today + 7) }],
    cards: [{ id: 'c1', name: '甲卡', type: 'credit', lastFour: '7777', dueDay: 27, statementDay: 7, expiry: ymd(today + 28).slice(0, 7) }],
    transactions: [3, 2, 1].flatMap((n, i) => [{ id: `in${i}`, date: past(n, 10), type: 'income', amount: 80_000, summary: '薪水' }, { id: `out${i}`, date: past(n, 10), type: 'expense', category: '餐飲', amount: 50_000, summary: '生活費' }]),
    snapshots: [{ month: past(1, 28).slice(0, 7), date: past(1, 28), netWorth: 900_000 }], dailyValues: [], assetTargets: [{ class: '股票', targetPct: 60 }, { class: '現金', targetPct: 40 }], ibTrades: [], philosophy: [],
  };
};
const DB = ledger();
/** 線上現在的股價；null＝抓不到。 @type {number|null} */ let price = 1000;
/** 線上現在的美元匯率；null＝抓不到。 @type {number|null} */ let usd = null;
/** 打到假櫃檯的每一個請求。 @type {string[]} */ let calls = [];
/** @type {{ call: string, body: any }[]} */ let writes = [];
/** 這幾個請求回失敗。 @type {Set<string>} */ const broken = new Set();
/** 這幾個請求先扣著，放行才回。 @type {Map<string, Promise<void>[]>} */ const holding = new Map();
/** 下一次問這個就先扣著；叫回傳的那一個才放行，回來時畫面也處理完了。 @param {string} call */
const hold = call => { /** @type {() => void} */ let go = () => {}; const wait = new Promise(r => { go = () => r(undefined); }); holding.set(call, [...(holding.get(call) ?? []), /** @type {Promise<void>} */ (wait)]); return async () => { go(); await settle(); }; };
/** 今天才冒出來的提醒、跟上次比已經解除的。 @type {string[]} */ let fresh = [], cleared = /** @type {string[]} */ ([]);
/** 跟上次比，換檔的估值。 @type {any[]} */ let tiers = [];
/** 每日備份的結果。 @type {any} */ let backup = {};
/** 跟 IBKR 同步的結果。 @type {any} */ let synced = { updated: 1, created: 0, cash: {} };
/** 上傳的信用卡帳單讀出來的那幾筆。 @type {any[]} */ let bill = [];
/** 畫過的圖，照先後。 @type {any[]} */ const charts = [];

/** @param {string} call @param {any} body @param {URLSearchParams} query @returns {any} */
function answer(call, body, query) {
  const [method, path] = call.split(' '), name = path.split('/')[1], id = path.split('/')[2];
  if (call === 'POST /quotes/refresh-auto') {
    if (usd !== null) DB.settings.usdTwd = usd;
    if (price === null) return usd === null ? { refreshed: false, updated: 0, reason: 'no-data' } : { refreshed: true, updated: 0, skipped: 1, reason: 'no-prices' };
    DB.holdings[0].price = price; DB.settings.quotesLastAt = new Date().toISOString();
    return { refreshed: true, updated: 1, skipped: 0 };
  }
  if (call === 'POST /snapshot/auto') {
    const subsRolled = DB.subscriptions.flatMap((/** @type {any} */ sub) => { const to = rolledNextCharge(sub, ymd(today)); if (to) sub.nextCharge = to; return to ? [{ id: sub.id }] : []; });
    return { recorded: usd === null, subsRolled };   // 真的伺服器存匯率的時候就把今天記好了，輪到這一步已經沒有要記的
  }
  if (call === 'POST /ib/sync') return synced;
  if (path === '/securities/batches') return { batches: DB.batches ?? [] };
  if (call === 'POST /securities/batch/delete') return { ok: true, batchId: body.batchId, deleted: DB.batches[0].count };
  if (call === 'POST /statement/preview') return { resolvedCard: { id: 'c1' }, transactions: bill };
  if (call === 'POST /cards/c1/statement/import') { DB.transactions.push(...bill.map((each, n) => ({ ...each, id: `bill${n}`, type: 'expense', ledger: 'card' }))); return { imported: bill.length, skipped: 0, batchId: 'b1', cardId: 'c1', cardName: '甲卡' }; }
  if (call === 'POST /statement/reassign') return { cardName: '乙卡', moved: bill.length };
  if (path === '/quotes') return { VT: { price, currency: 'TWD' }, 'TWD=X': { price: usd ?? 30 } };
  if (path === '/summary') { const s = buildSummary(DB); return { ...s, overview: buildOverview(DB, s.reminders) }; }
  if (path === '/monthly-review') return buildMonthlyReview(DB, query.get('month') ?? '');
  if (path === '/insights') return { seenAt: new Date().toISOString(), calm: true, reminders: { new: fresh.map(key => ({ key })), ongoing: [], cleared: cleared.map(key => ({ key, title: `${key} 的標題` })) }, tierChanges: tiers };
  if (path === '/backup/daily') return backup;
  if (path === '/db') return DB;
  if (path === '/settings') return method === 'PUT' ? Object.assign(DB.settings, body) : DB.settings;
  if (method === 'PUT' && id) return Object.assign(DB[name].find((/** @type {any} */ each) => each.id === id), body);
  if (method === 'DELETE' && id && Array.isArray(DB[name])) { DB[name] = DB[name].filter((/** @type {any} */ each) => each.id !== id); return { ok: true }; }
  if (path === '/statement/health' || path === '/statement/learned/orphans') return { items: [], total: 0, dismissed: 0 };
  return method === 'GET' && !id && !['cape', 'realyield', 'categories', 'income-categories', 'refund-pairs'].includes(name) ? DB[name] ?? [] : {};
}

/** @type {any} */ let app;
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 1)); };
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const all = (/** @type {string} */ sel) => /** @type {any[]} */ ([...document.querySelectorAll(sel)]);
const text = (/** @type {string} */ sel) => String(el(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const toasts = () => all('#toast-root .toast').map(each => each.textContent);
/** 載入 app.js；打開 App 那一串可能還沒跑完。 */
async function load() {
  const win = /** @type {any} */ (new JSDOM('<!doctype html><html><body><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="backup-alert" hidden></div><div id="modal-root"></div><div id="toast-root"></div></body></html>', { url: 'http://localhost/#dashboard', pretendToBeVisual: true })).window;
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  win.HTMLElement.prototype.getClientRects = function () { return this.isConnected ? [{ width: 1, height: 1 }] : []; };
  for (const k of ['document', 'window', 'location', 'history', 'localStorage', 'matchMedia', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle', 'FileReader', 'File']) {
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: k === 'window' ? win : win[k] });
  }
  Object.defineProperty(globalThis, 'Chart', { configurable: true, writable: true, value: class { constructor(/** @type {any} */ _, /** @type {any} */ config) { charts.push(config); } destroy() {} } });
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init = {}) => {
    const { pathname, searchParams } = new URL(url, 'http://localhost'), call = `${init.method ?? 'GET'} ${pathname.replace('/api', '')}`, body = init.body ? JSON.parse(init.body) : undefined;
    calls.push(call);
    if (body) writes.push({ call, body });
    const failed = broken.has(call), reply = () => JSON.stringify(failed ? { error: '合成的失敗' } : answer(call, body, searchParams));
    const read = call.startsWith('GET') ? reply() : '';   // 讀的在收到的當下就算好：扣著、晚放行的，帶的是舊的數字
    await holding.get(call)?.shift();
    return new Response(read || reply(), { status: failed ? 500 : 200, headers: { 'Content-Type': 'application/json' } });
  } });
  app = await import('../public/app.js');
  await settle();
}
const asked = (/** @type {string} */ call) => calls.filter(each => each === call).length;
const visit = async (/** @type {string} */ hash) => { location.hash = hash; await settle(); };
const shut = () => { for (let i = 0; el('#modal-root .x-close') && i < 3; i++) el('#modal-root .x-close').click(); };
/** 走到這一頁：帳本回到開頭那一本，前一題留下的收乾淨。 @param {string} hash @param {() => void} [change] 這一題要的帳本 */
async function open(hash, change) {
  if (!app) await load();
  await app.bootSettled; await settle();
  shut(); broken.clear(); holding.clear(); fresh = []; cleared = []; tiers = [];
  const { quotesLastAt } = DB.settings;
  Object.assign(DB, ledger()); Object.assign(DB.settings, { quotesLastAt }); price = 1000; usd = null;
  change?.();
  await visit(hash === '#settings' ? '#manual' : '#settings');
  await visit(hash);
  el('#toast-root').replaceChildren();
  calls = []; writes = [];
}
/** 他切回這個視窗。 */
const back = async () => { window.dispatchEvent(new Event('focus')); await settle(); };
/** 分頁開著過了一夜，線上的股價變成 next；他還沒回來。 @param {number|null} next */
const night = next => { price = next; mock.timers.setTime(at(++today)); };
/** 同一天，隔了一小時多才回來。 @param {number|null} next */
const later = async next => { price = next; mock.timers.setTime(Date.now() + 61 * 60_000); await back(); };
const input = (/** @type {string} */ sel, /** @type {string|number} */ value) => { const at = el(sel); assert.ok(at, sel); at.value = String(value); at.dispatchEvent(new Event('input', { bubbles: true })); };
/** 做這件事的時候，這麼久以內的等待馬上到；更久的照真的等。 @param {number} within 毫秒 @param {() => Promise<void>} act */
async function hurry(within, act) {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = /** @type {any} */ ((/** @type {any} */ fn, /** @type {number} */ ms, /** @type {any[]} */ ...rest) => real(fn, ms > 1000 && ms <= within ? 7 : ms, ...rest));
  try { await act(); } finally { globalThis.setTimeout = real; }
}
/** 總覽與資產配置最上面那幾張卡。 */
const top = () => text('.ov-top');
const dialog = () => el('#modal-root .modal');
const heading = () => text('#modal-root h2');
/** 按下去、放開；放開之後的 click 由考題自己送。 @param {EventTarget} at @param {string} type @param {number} [id] 哪一根手指 */
const pointer = (at, type, id = 1, isPrimary = id === 1) => at.dispatchEvent(Object.assign(new window.MouseEvent(type, { bubbles: true }), { pointerId: id, isPrimary }));
const send = (/** @type {string} */ form) => el(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

test('打開 App、股價還沒抓回來就點開視窗：抓回來之後，卡片和視窗一起換', async () => {
  const go = hold('POST /quotes/refresh-auto');
  price = 700;
  await load();
  assert.match(top(), /總資產173萬/);
  el('[data-ov="assets"]').click();
  assert.match(text('#modal-root'), /^總資產 173 萬/);
  await go(); await app.bootSettled; await settle();
  assert.match(top(), /總資產143萬/);
  assert.match(text('#modal-root'), /^總資產 143 萬/);
});

test('總覽開過一夜再回來：先抓股價、記下今天，才讀數字；日期、提醒、最下面那一塊都是今天的，展開著的還是展開，沒有提示跳出來', async () => {
  await open('#dashboard', () => { DB.subscriptions[0].nextCharge = ymd(today + 1); });
  assert.match(text('#insightBlock'), /明天要繳合成影音訂閱費/);
  el('#bootStatusBlock details').open = true;
  night(700); await back();
  assert.deepEqual(calls.slice(0, 2), ['POST /quotes/refresh-auto', 'POST /snapshot/auto']);
  assert.deepEqual([...calls].sort(), ['GET /dailyValues', 'GET /insights', 'GET /monthly-review', 'GET /settings', 'GET /summary', 'POST /backup/daily', 'POST /quotes/refresh-auto', 'POST /snapshot/auto'], '每一樣只問一次');
  assert.equal(calls.at(-1), 'GET /insights', '洞察最後才看：前面還在寫帳本');
  assert.match(top(), new RegExp(`^總資產143萬${slashed(today)}（.） `));
  assert.match(text('#insightBlock'), new RegExp(`${slashed(today)}今天要繳合成影音訂閱費`));
  assert.match(text('#bootStatusBlock'), new RegExp(`檢查（${ymd(today)}）.*✓更新報價${short(today)} 09:00 已更新.*✓帳戶對齊[^✓]*（${short(OPENED)} 打開 App 時）✓店名整理`), '帳戶只在打開 App 時對齊，要寫出那是哪一天');
  assert.deepEqual([el('#bootStatusBlock details').open, toasts()], [true, []]);
  calls = [];
  await back();
  assert.deepEqual(calls, [], '剛更新過，再切回來不用再做一遍');
  await later(1000);
  assert.match(top(), /^總資產173萬/);
  assert.match(text('#bootStatusBlock'), new RegExp(`✓更新報價${short(today)} 10:01 已更新`), '同一天再更新一次，寫的時間也是新的');
});

test('網址後面沒有 # 的那一頁就是總覽，開過一夜也會換', async () => {
  await open('');
  assert.equal(location.hash, '');
  assert.match(top(), /^總資產173萬/);
  night(700); await back();
  assert.match(top(), new RegExp(`^總資產143萬${slashed(today)}（.） `));
});

test('隔天換頁才發現換日：等新的股價來了才畫，不會先出現昨天的錢配今天的日期', async () => {
  for (const hash of ['#dashboard', '#assets']) {
    await open('#settings');
    night(700);
    const go = hold('POST /quotes/refresh-auto');
    await visit(hash);
    assert.deepEqual([text('#view'), asked('GET /summary')], ['載入中…', 0], hash);
    await go();
    assert.match(top(), new RegExp(`^總資產143萬${slashed(today)}（.） `), hash);
    assert.equal(asked('GET /summary'), 1, `${hash}：畫一次就好`);
  }
});

test('總覽或資產配置還在等新的股價，他又換到投資組合：股價到了，投資組合照樣換', async () => {
  for (const hash of ['#dashboard', '#assets']) {
    await open('#settings');
    night(700);
    const go = hold('POST /quotes/refresh-auto');
    await visit(hash);
    assert.equal(text('#view'), '載入中…', `前提：${hash} 在等`);
    await visit('#ib');
    assert.match(text('#view'), /總市值 ?100 萬/, '前提：股價還沒到');
    await go();
    assert.match(text('#view'), /總市值 ?70 萬/, hash);
    assert.deepEqual([asked('GET /db'), asked('GET /monthly-review')], [0, 0], `${hash}：人已經走了，不用再讀`);
  }
});

test('新的股價還在路上，他在畫面上存了東西：馬上看得到，不用等；股價到了再換一次', async () => {
  await open('#dashboard');
  night(700);
  let go = hold('POST /quotes/refresh-auto');
  await back();
  el('#view [data-ov="flow"]').click();
  el('#modal-root [data-go="edit"]').click();
  el('#modal-root [data-act="choice"][data-id="in2"][data-once="true"]').click();
  const page = el('#view').firstElementChild;
  el('#modal-root [data-act="save"]').click(); await settle();
  assert.ok(!page.isConnected && /^總資產173萬/.test(top()), '存好就重畫，股價還是舊的');
  await go();
  assert.match(top(), /^總資產143萬/);

  await open('#assets');
  night(700);
  go = hold('POST /quotes/refresh-auto');
  await back();
  el('[data-edit="loan"]').click();
  el('#f_balance').value = '770000';
  send('#modalForm'); await settle();
  assert.match(text('#view'), /房貸.*770,000/);
  assert.match(top(), /^總資產173萬/);
  await go();
  assert.match(top(), /^總資產143萬/);
});

test('抓不到新的股價：總覽和資產配置的日期旁邊寫是哪一天的，記錄快照時也說；抓到了就不寫', async () => {
  await open('#dashboard');
  const then = `報價 ${short(today)}`;
  night(null); await back();
  const said = new RegExp(`^總資產173萬${short(today)}・${then} `);
  assert.match(top(), said);
  await visit('#assets');
  assert.match(top(), said);
  el('#snapshotBtn').click(); await settle();
  assert.deepEqual(toasts(), ['先抓最新的股價，抓好就記錄。', `已記錄本月淨資產快照 📸（${then} 09:00）`], '再抓一次還是沒有，就說記的是哪一天的');
  DB.settings.quotesLastAt = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  el('#snapshotBtn').click(); await settle();
  assert.equal(toasts().at(-1), `已記錄本月淨資產快照 📸（報價 ${short(today)} 07:00）`, '別的分頁今天早上抓到過：說的是記進去的那一次，不是這一頁上次看到的');
  price = 700; mock.timers.setTime(Date.now() + 11 * 60_000); await back();
  assert.match(top(), new RegExp(`^總資產143萬${slashed(today)}（.） `));
  night(1000);
  const go = hold('POST /backup/daily');
  el('#snapshotBtn').click(); await settle();
  assert.equal(toasts().at(-1), '已記錄本月淨資產快照 📸', '拿到股價就不用等：備份還在寫');
  await go();
});

test('自動的沒抓到，他到投資組合按「更新報價」拿到了：總覽日期旁邊就不寫是哪一天的，最下面那一塊也說更新好了；沒等它跑完就先走回總覽，一樣會換', async () => {
  for (const early of [false, true]) {
    await open('#dashboard');
    const then = short(today);
    night(null); await back();
    assert.match(top(), new RegExp(`^總資產173萬${short(today)}・報價 ${then} `));
    assert.match(text('#bootStatusBlock'), new RegExp(`有 1 項沒有檢查成功.*沿用 ${then} \\d\\d:\\d\\d 的價格`));
    price = 700; mock.timers.setTime(Date.now() + 3 * 60_000);
    await visit('#ib');
    const go = hold('GET /quotes');
    el('#refreshQuotes').click(); await settle();
    if (early) await visit('#dashboard');
    await go();
    if (!early) await visit('#dashboard');
    assert.match(top(), new RegExp(`^總資產143萬${slashed(today)}（.） `), early ? '先走回來' : '等它跑完');
    assert.match(text('#bootStatusBlock'), new RegExp(`都正常.*✓更新報價${short(today)} 09:03 已更新`));
  }
  await open('#ib', () => { DB.holdings.push({ ...DB.holdings[0], id: 'h2', symbol: 'QQQM', quoteSymbol: 'QQQM' }); });
  night(null); await back();
  price = 700; mock.timers.setTime(Date.now() + 3 * 60_000);
  el('#refreshQuotes').click(); await settle();
  await visit('#dashboard');
  const missed = new RegExp(`有 1 項沒有檢查成功.*⚠更新報價${short(today)} 09:03 已更新，但有 1 檔持股沒有更新價格`);
  assert.match(text('#bootStatusBlock'), missed, '有一檔沒更新到，不可以說都正常');
  DB.holdings[1].quoteSymbol = 'VT';   // 報價代號打錯，改好再按一次
  mock.timers.setTime(Date.now() + 4 * 60_000); await visit('#ib');
  el('#refreshQuotes').click(); await settle();
  await visit('#dashboard');
  assert.match(text('#bootStatusBlock'), new RegExp(`都正常.*✓更新報價${short(today)} 09:07 已更新`), '照後面那一次寫');
});

test('自動的有抓到，他又到投資組合按「更新報價」：總覽最下面那一塊照他按的那一次寫，有一檔沒更新到也說', async () => {
  await open('#dashboard', () => { DB.holdings.push({ ...DB.holdings[0], id: 'h2', symbol: 'QQQM', quoteSymbol: 'QQQM' }); });
  night(700); await back();
  assert.match(text('#bootStatusBlock'), new RegExp(`都正常.*✓更新報價${short(today)} 09:00 已更新`), '前提');
  mock.timers.setTime(Date.now() + 3 * 60_000); await visit('#ib');
  el('#refreshQuotes').click(); await settle();
  await visit('#dashboard');
  assert.match(text('#bootStatusBlock'), new RegExp(`有 1 項沒有檢查成功.*⚠更新報價${short(today)} 09:03 已更新，但有 1 檔持股沒有更新價格`));
});

test('自動的有抓到，他又按「更新報價」卻一檔都沒抓到：總覽最下面那一塊寫抓不到、沿用幾點的，不可以還說都正常；斷線的、他已經先走回總覽的也一樣。過十分鐘再試，抓到了就恢復', async () => {
  for (const cut of [false, true]) {
    await open('#dashboard');
    night(700); await back();
    assert.match(text('#bootStatusBlock'), /都正常/, '前提');
    mock.timers.setTime(Date.now() + 52 * 60_000); await visit('#ib');
    if (cut) broken.add('GET /quotes'); else price = null;
    const go = hold('GET /quotes');
    el('#refreshQuotes').click(); await settle();
    if (cut) await visit('#dashboard');
    await go();
    if (!cut) await visit('#dashboard');
    assert.match(text('#bootStatusBlock'), new RegExp(`有 1 項沒有檢查成功.*⚠更新報價這次抓不到新報價（沿用 ${short(today)} 09:00 的價格）`), cut ? '斷線' : '一檔都沒有');
    assert.match(top(), new RegExp(`^總資產143萬${slashed(today)}（.） `), '今天稍早抓到過，日期旁邊不用寫');
    price = 770; mock.timers.setTime(Date.now() + 10 * 60_000); await back();
    assert.match(text('#bootStatusBlock'), new RegExp(`都正常.*✓更新報價${short(today)} 10:02 已更新`));
  }
});

test('股價抓不到、匯率換了新的：總覽和資產配置照新的匯率算；設定頁只換匯率那一行，填到一半的、停著的按鈕都不動', async () => {
  for (const hash of ['#dashboard', '#assets']) {
    await open(hash);
    night(null); await back();
    assert.match(top(), /^總資產173萬/, hash);
    usd = 70; mock.timers.setTime(Date.now() + 11 * 60_000); await back();
    assert.match(top(), new RegExp(`^總資產177萬${short(today)}・報價 `), hash);
  }
  await open('#settings');
  const page = el('#view').firstElementChild, button = el('#refreshFx');
  assert.equal(text('#usdTwdNow'), '現在用 30');
  input('#fxLow', '27.7'); button.focus();
  usd = 37;
  const go = hold('GET /settings'), read = hold('GET /settings');
  await later(700);
  await go();
  assert.equal(button.disabled, false, '他正停在上面，不可以停用');
  await read();
  assert.equal(text('#usdTwdNow'), '現在用 37');
  assert.deepEqual([el('#view').firstElementChild === page, el('#fxLow').value, document.activeElement === button], [true, '27.7', true]);
});

test('設定頁手填的匯率：存好之前又打了別的，那一格留著；背景更新沒抓到新的匯率也不收走，存好的回應沒有收到、再按一次沒存成也一樣；存檔換成他沒填過的數字才收', async () => {
  const says = () => [text('#usdTwdNow'), el('#usdTwd')?.value];
  for (const [lost, rate] of /** @type {[boolean, number][]} */ ([[false, 30.2], [true, 30.7]])) {
    await open('#settings', () => { delete DB.settings.usdTwd; });
    input('#usdTwd', String(rate));
    const saved = hold('PUT /settings');
    if (lost) broken.add('PUT /settings');
    el('#saveFxCash').click(); await settle();
    input('#usdTwd', '31.4');
    await saved(); broken.clear();
    if (lost) DB.settings.usdTwd = rate;   // 存進去了，回應沒有收到
    assert.deepEqual(says(), [lost ? '還沒抓到，暫用預設 31' : `現在用 ${rate}`, '31.4'], '前提');
    await later(700);
    assert.deepEqual([asked('POST /quotes/refresh-auto'), ...says()], [1, `現在用 ${rate}`, '31.4'], `回應沒有收到：${lost}`);
    usd = 37; await later(770);
    assert.deepEqual(says(), ['現在用 37', undefined]);
  }
  for (const [why, spoil, mend] of /** @type {[string, () => void, () => void][]} */ ([
    ['別格空著，整張卡沒有送', () => input('#fxLow', ''), () => input('#fxLow', '28')], ['沒有存進去', () => broken.add('PUT /settings'), () => broken.clear()],
  ])) {
    await open('#settings', () => { delete DB.settings.usdTwd; });
    input('#usdTwd', '30.2');
    const saved = hold('PUT /settings');
    el('#saveFxCash').click(); await settle();
    input('#usdTwd', '31.4');
    await saved();
    spoil(); el('#saveFxCash').click(); await settle(); mend();
    assert.equal(DB.settings.usdTwd, 30.2, `${why}：前提`);
    await later(700);
    assert.deepEqual(says(), ['現在用 30.2', '31.4'], why);
    input('#usdTwd', '31.5'); await later(700);
    assert.deepEqual(says(), ['現在用 30.2', '31.5'], `${why}：又改了，還沒按`);
  }
  await open('#settings', () => { delete DB.settings.usdTwd; });
  input('#usdTwd', '31.4');
  DB.settings.usdTwd = 32.7; await later(700);
  assert.deepEqual(says(), ['現在用 32.7', undefined], '還沒按過，別的分頁先存了：留著的話，存這張卡的別格會把它蓋掉');
});

test('設定頁手填的匯率存好就不再送：之後別處寫的剛好是他以前填過的數字，只改提醒金額再存，匯率與淨資產都照別處寫的；等的時候另外打的新數字照送', async () => {
  for (const [other, left, rate, worth] of /** @type {[string, string|undefined, number, number][]} */ ([['', undefined, 33.5, 929_000], ['30.20', undefined, 33.5, 929_000], ['29.7', '29.7', 29.7, 951_800]])) {   // 台幣 700,000＋持股 700,000−房貸 270,000，美元合起來是 −6,000
    await open('#settings', () => { delete DB.settings.usdTwd; });
    input('#usdTwd', '33.5');
    for (const next of ['30.2', other]) {   // 等 33.5 的結果時改打 30.2；等 30.2 的結果時不動、或又打了別的
      const saved = hold('PUT /settings');
      el('#saveFxCash').click(); await settle();
      if (next) input('#usdTwd', next);
      await saved();
    }
    assert.deepEqual([DB.settings.usdTwd, el('#usdTwd')?.value], [30.2, left], `前提：「${other}」`);
    usd = 33.5; await later(700);
    assert.equal(text('#usdTwdNow'), '現在用 33.5', '前提：別處寫了 33.5');
    writes = [];
    input('#ibIdleCashAlert', '1700'); el('#saveFxCash').click(); await settle();
    assert.deepEqual(writes.map(each => each.body), [{ ...(left ? { usdTwd: rate } : {}), ibIdleCashAlert: 1700 }], `「${other}」`);
    assert.deepEqual([DB.settings.usdTwd, buildSummary(DB).netWorth], [rate, worth]);
  }
});

test('設定頁手填的匯率超過 5 秒才存好，那一行等的時候換過了，要重讀：重讀還沒有結果，他到投資組合按「更新報價」再回來，晚到的不換回舊的；之後只改提醒金額，匯率與淨資產都照更新報價寫的', async () => {
  await open('#settings', () => { delete DB.settings.usdTwd; });
  input('#usdTwd', '33.5'); el('#saveFxCash').click(); await settle();   // 他自己填過 33.5：之後背景抓到同一個數字，手填那一格才留著
  assert.equal(DB.settings.usdTwd, 33.5, '前提：填過 33.5');
  for (const typed of ['30.2', '30.20']) {
    await open('#settings', () => { delete DB.settings.usdTwd; });
    const saved = hold('PUT /settings');
    let read = saved;
    try {
      await hurry(5_000, async () => {
        input('#usdTwd', '30.2'); el('#saveFxCash').click(); await settle();
        input('#usdTwd', typed);
        usd = 33.5; await later(700);
      });
      assert.equal(text('#usdTwdNow'), '現在用 33.5', '前提：還沒有結果，那一行照背景更新換了');
      read = hold('GET /settings');
      await saved();
      assert.deepEqual([DB.settings.usdTwd, holding.get('GET /settings')?.length, el('#usdTwd')?.value], [30.2, 0, ''], '前提：這時才寫進去；重讀送出去了，還沒有結果');
      usd = 33.7;
      await visit('#ib'); el('#refreshQuotes').click(); await settle();
      await visit('#settings');
      assert.deepEqual([DB.settings.usdTwd, text('#usdTwdNow')], [33.7, '現在用 33.7'], '前提');
    } finally { await saved(); await read(); }   // 上面紅了也放行，不然要等重讀的 30 秒才結束
    assert.deepEqual([text('#usdTwdNow'), el('#usdTwd')], ['現在用 33.7', null]);
    writes = [];
    input('#ibIdleCashAlert', '1700'); el('#saveFxCash').click(); await settle();
    assert.deepEqual([writes.map(each => each.body), DB.settings.usdTwd, buildSummary(DB).netWorth], [[{ ibIdleCashAlert: 1700 }], 33.7, 927_800], typed);
  }
});

test('設定頁的匯率：背景讀到一半，他按「立即更新」存了更新的，留下他存的；他的還在路上，就等它有結果再讀，不一直問', async () => {
  await open('#settings');
  const press = async (/** @type {number} */ rate) => { usd = rate; el('#refreshFx').click(); await settle(); };
  const reads = [hold('GET /settings'), hold('GET /settings')];   // 畫面上那一行、最下面那一塊的時間，各讀一次
  usd = 37; await later(700);
  await press(77);
  assert.equal(text('#usdTwdNow'), '現在用 77');
  for (const read of reads) await read();
  assert.equal(text('#usdTwdNow'), '現在用 77');
  const saved = hold('PUT /settings');
  await press(71);
  calls = [];
  await later(770);
  assert.equal(asked('GET /settings'), 1, '只有最下面那一塊的時間');
  await saved();
  assert.deepEqual([asked('GET /settings'), text('#usdTwdNow')], [2, '現在用 71']);
});

test('走到設定頁、還在讀的時候新的匯率到了：畫好的是新的', async () => {
  await open('#manual');
  night(1000); usd = 37;
  const go = hold('POST /quotes/refresh-auto');
  await back();
  const read = hold('GET /transactions');
  await visit('#settings');
  assert.equal(text('#view'), '載入中…');
  await go(); await read();
  assert.equal(text('#usdTwdNow'), '現在用 37');
});

/** 別的分頁在這段時間記了帳：每一個視窗的數字都會變。 */
const elsewhere = () => {
  DB.accounts[0].balance += 70_000; DB.accounts[1].balance += 7_000; DB.accounts[2].balance -= 70_000;
  DB.transactions[4].amount += 7_000; DB.subscriptions[0].amount += 77;
};
/** 開著的視窗換過之後，要跟關掉重開看到的一樣。 @param {string} sel 按哪一顆開的 @param {() => void} [more] 別的分頁還改了什麼 */
async function follows(sel, more = () => {}) {
  el(sel).click(); await settle();
  const was = text('#modal-root'), box = dialog();
  assert.ok(box, `${sel} 要打得開`);
  elsewhere(); more(); await later(price === 1000 ? 770 : 1000);
  const now = text('#modal-root');
  assert.ok(dialog() === box && box.contains(document.activeElement), `${sel}：還是同一個視窗，焦點也還在裡面`);
  assert.notEqual(now, was, sel);
  shut();
  el(sel).click(); await settle();
  assert.equal(now, text('#modal-root'), sel);
  shut();
}
test('總覽上每一個會變的視窗，開著的時候都跟著後面那一頁換', async () => {
  night(1000); await open('#dashboard');
  for (const key of ['assets', 'net', 'debt', 'change', 'alloc', 'cash', 'leverage', 'flow', 'subs', 'holdings', 'months']) await follows(`#view [data-ov="${key}"]`);
});
test('資產配置頁上的視窗也一樣，包括這一頁自己的說明；檢查、試算停在哪一邊、填到一半的金額都留著', async () => {
  night(1000); await open('#assets');
  for (const key of ['assets', 'net', 'debt', 'alloc', 'source', 'check']) await follows(`#view [data-ov="${key}"]`);
  el('#rebalBtn').click();
  await follows('#view [data-ov="plan"]');
  el('[data-way="buy"]').click();
  input('#asCash', 27);
  el('#asCash').focus();
  const was = el('#asCash'), plan = text('#asPlan');
  elsewhere(); await later(1300);
  assert.ok(!was.isConnected && document.activeElement === el('#asCash'), '這一頁重畫過，焦點回到同一格');
  assert.equal(el('#asCash').value, '27');
  assert.notEqual(text('#asPlan'), plan);
});

test('投資組合上寫著數字的視窗，開著的時候也跟著後面那一頁換', async () => {
  night(1000); await open('#ib', () => {
    DB.holdings.push({ ...DB.holdings[0], id: 'h2', symbol: 'BND', layer: 'bond', price: 70 }, { ...DB.holdings[0], id: 'h3', symbol: 'GLD', layer: 'gold', price: 70 }, { ...DB.holdings[0], id: 'h4', symbol: 'KWEB', price: 70 });
    DB.ibTrades = [{ date: '20261110', symbol: 'VT', buySell: 'BUY', quantity: 7, price: 70 }];
  });
  const more = () => {   // 別的分頁加碼、買進或賣光日本的 ETF、改了上限
    for (const held of DB.holdings) { held.quantity += 70; held.avgCost += 7; }
    if (DB.holdings.length > 4) DB.holdings.pop(); else DB.holdings.push({ ...DB.holdings[3], id: 'h5', symbol: 'EWJ' });
    DB.ibTrades.push({ ...DB.ibTrades[0], symbol: `T${DB.ibTrades.length}` });
    DB.settings.ibConcentrationPct = (DB.settings.ibConcentrationPct ?? 5) + 1;
  };
  for (const id of ['tradesFull', 'totalValueInfo', 'totalCostInfo', 'assetStockInfo', 'assetBondInfo', 'assetCashInfo', 'assetGoldInfo', 'regionInfo', 'disciplineInfo']) await follows(`#${id}`, more);
  el('#totalCostInfo').click(); await settle();
  const table = () => el('#modal-root .cost-detail-table-wrap'), was = table();
  was.scrollTop = 70;
  await later(price === 1000 ? 770 : 1000);
  assert.deepEqual([was.isConnected, table().scrollTop], [false, 70], '明細捲到哪裡照舊');
});

test('視窗裡選好的留著：還款金額、跌幅、每月支出、上限、月均或全年、點開的明細和說明', async () => {
  night(1000); await open('#dashboard');
  const show = async (/** @type {string} */ key) => { shut(); el(`#view [data-ov="${key}"]`).click(); await settle(); };
  const k = (/** @type {string} */ name) => text(`#modal-root [data-k="${name}"]`);
  await show('net');
  input('#fd-pay', 270); el('#fd-pay').focus();
  assert.equal(k('paid'), '27 萬');
  elsewhere(); await later(770);
  assert.deepEqual([k('paid'), document.activeElement === el('#fd-pay')], ['27 萬', true]);
  input('#fd-pay', el('#fd-pay').max);
  const owed = k('paid');
  elsewhere(); await later(1000);
  assert.deepEqual([el('#fd-pay').value === el('#fd-pay').max, k('paid') === owed], [true, false], '拉到底的還是在底，金額照新的');
  await show('leverage');
  input('#fd-drop', 7);
  el('#modal-root [data-act="limit"]').click();
  el('#fd-cap').value = '1.7';
  send('#fd-setlimit');
  await later(770);
  assert.deepEqual([k('drop'), text('#modal-root .fd-limit strong')], ['7%', '1.70×']);
  await show('months');
  input('#modal-root input[name="spend"]', 7);
  await later(1000);
  assert.deepEqual([el('#modal-root input[name="spend"]').value, text('#modal-root output[data-out="spend"]')], ['7', '7 萬']);
  await show('subs');
  el('#modal-root [data-year="true"]').click();
  elsewhere(); await later(770);
  assert.equal(el('#modal-root [data-year="true"]').getAttribute('aria-pressed'), 'true');
  await show('cash');
  el('#modal-root [data-open="foreign"]').click();
  await later(1000);
  assert.equal(el('#modal-root [data-open="foreign"]').getAttribute('aria-expanded'), 'true');
  await show('holdings');
  el('#modal-root [data-go="detail"]').click();
  const help = el('#modal-root .fd-pf-help details');
  help.open = true; help.querySelector('summary').focus();
  await later(770);
  assert.ok(!help.isConnected, '前提：視窗裡換過了');
  assert.deepEqual([el('#modal-root .fd-pf-help details').open, document.activeElement === el('#modal-root .fd-pf-help summary')], [true, true]);
});

test('資產配置的視窗：金額變了、排的順序也換了，點開的還是同一類，淡掉的效果照滑鼠停著的那一列', async () => {
  night(1000); await open('#dashboard');
  el('#view [data-ov="alloc"]').click(); await settle();
  const rows = () => all('#modal-root [data-act="pick"]').map(row => text(`#modal-root [data-pick="${row.dataset.pick}"] > span`));
  const row = (/** @type {string} */ name) => all('#modal-root [data-act="pick"]')[rows().indexOf(name)];
  const [first, second] = rows();
  assert.deepEqual([first, second], ['股票', '現金']);
  row('現金').click(); row('現金').focus();
  row('現金').dispatchEvent(Object.assign(new window.MouseEvent('pointermove', { bubbles: true }), { pointerType: 'mouse' }));
  const lit = () => [text('#modal-root [data-k="wheel-name"]'), ...all('#modal-root [data-act="pick"]').map(each => each.classList.contains('fd-fade'))];
  assert.deepEqual(lit(), ['現金', true, false]);
  await later(170);
  assert.deepEqual(rows(), ['現金', '股票'], '前提：順序換了');
  assert.ok(document.activeElement === row('現金'), '鍵盤還停在同一類，不是同一列');
  assert.match(text('#fd-mix-detail'), /^現金明細甲銀行/);
  assert.deepEqual([row('現金').getAttribute('aria-expanded'), row('股票').getAttribute('aria-expanded')], ['true', 'false']);
  assert.deepEqual(lit(), ['股票', true, false], '滑鼠停在第二列，第二列換成了股票');
  DB.accounts.length = 0;   // 別的分頁剛改的
  await later(1000);
  assert.deepEqual([rows(), document.activeElement === dialog()], [['股票'], true], '停著的那一類不見了：焦點留在視窗上，不跑到別類');
});

test('做到一半的不換：上限打到一半、正在調整分類；做完了才換成新的', async () => {
  night(1000); await open('#dashboard');
  const said = () => text('#modal-root .fd-body'), hero = () => text('#modal-root .fd-hero');
  for (const [how, done] of /** @type {[string, () => void][]} */ ([['取消', () => el('#modal-root [data-focus="cap-cancel"]').click()], ['套用', () => send('#fd-setlimit')],
    ['按 Esc', () => document.activeElement?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))]])) {
    el('#view [data-ov="leverage"]').click();
    el('#modal-root [data-act="limit"]').click();
    const typing = el('#fd-cap'), old = hero();
    typing.value = '1.7';
    await later(price === 1000 ? 770 : 1000);
    assert.ok(el('#fd-cap') === typing && typing.value === '1.7', '正在打字的那一格沒有被換掉');
    assert.equal(hero(), old);
    done();
    assert.ok(dialog() && el('#fd-setlimit').hidden, how);
    assert.notEqual(hero(), old, `${how}之後就是新的數字`);
    shut();
  }

  el('#view [data-ov="flow"]').click();
  const net = said();
  el('#modal-root [data-go="edit"]').click();
  el('#modal-root [data-act="choice"][data-id="in2"][data-once="true"]').click();
  const draft = said();
  elsewhere(); await later(1000);
  assert.equal(said(), draft, '清單和選到一半的分類都沒有動');
  el('#modal-root [data-focus="cancel"]').click();
  assert.notEqual(said(), net);
});

test('滑鼠還按著的不換，放開才換：拉桿不會斷在那裡，按著的那一顆放開之後照樣算數；換過一次就好', async () => {
  night(1000); await open('#dashboard');
  const said = () => text('#modal-root .fd-body');
  el('#view [data-ov="net"]').click();
  for (const up of ['pointerup', 'pointercancel']) {
    const held = said(), slide = el('#fd-pay');
    pointer(slide, 'pointerdown');
    await later(price === 1000 ? 770 : 1000);
    assert.ok(el('#fd-pay') === slide && said() === held, up);
    pointer(window, up); await settle();
    assert.notEqual(said(), held, up);
    const { setTimeout: wait } = globalThis; let woke = 0;
    globalThis.setTimeout = /** @type {any} */ ((/** @type {any[]} */ ...args) => { woke++; return /** @type {any} */ (wait)(...args); });
    try { for (const again of ['pointerup', 'pointercancel']) pointer(window, again); } finally { globalThis.setTimeout = wait; }
    assert.equal(woke, 0, `${up} 之後，等放開的兩種都收掉了：留著的話，關了窗還抓著那個視窗的資料`);
  }
  // 兩根手指按著、先放開一根，或根本沒有按在窗裡的那一根放開：拉桿還拖著，不換
  for (const [first, last] of [[1, 2], [2, 1]]) {
    const held = said(), slide = el('#fd-pay');
    pointer(slide, 'pointerdown', 1); pointer(slide, 'pointerdown', 2);
    await later(price === 1000 ? 770 : 1000);
    for (const id of [3, first]) { pointer(window, 'pointerup', id); await settle(); assert.ok(el('#fd-pay') === slide && said() === held, `放開 ${id}`); }
    pointer(window, 'pointerup', last); await settle();
    assert.notEqual(said(), held, `${last} 也放開了`);
  }
  // 放開馬上又按下去：還是按著的
  const kept = el('#fd-pay'), before = said();
  pointer(kept, 'pointerdown'); await later(price === 1000 ? 770 : 1000);
  pointer(window, 'pointerup'); pointer(kept, 'pointerdown'); await settle();
  assert.ok(el('#fd-pay') === kept && said() === before);
  pointer(window, 'pointerup'); await settle();
  assert.notEqual(said(), before);
  // 放開的那一下沒有送到：下一次從第一根手指按起，放開就換，不可以一直停在舊的數字
  const stuck = said();
  pointer(el('#fd-pay'), 'pointerdown', 7, true); await later(price === 1000 ? 770 : 1000);
  pointer(el('#fd-pay'), 'pointerdown', 8, true); await settle();
  assert.equal(said(), stuck, '新的這一根還按著');
  pointer(window, 'pointerup', 8); await settle();
  assert.notEqual(said(), stuck);
  const slide = el('#fd-pay');
  pointer(slide, 'pointerdown'); pointer(window, 'pointerup'); await settle();
  assert.ok(el('#fd-pay') === slide, '沒有新的數字，不用再畫一次');
  shut();
  el('#view [data-ov="flow"]').click();
  const button = el('#modal-root [data-go="edit"]');
  pointer(button, 'pointerdown');
  await later(770);
  pointer(window, 'pointerup'); button.click();   // 瀏覽器在放開之後緊接著送 click
  await settle();
  assert.equal(heading(), '調整收支分類');
  shut();
  el('#view [data-ov="net"]').click();
  const gone = dialog(), x = el('#modal-root .x-close');
  pointer(x, 'pointerdown');
  await later(1000);
  pointer(window, 'pointerup'); x.click();
  const was = gone.innerHTML;
  await settle();
  assert.deepEqual([gone.isConnected, gone.innerHTML === was], [false, true], '按的是 ×：關掉了就不用再換');
});

test('明細視窗關了，等 Esc、等放開的監聽一起收掉，不用等下一次按鍵、也不用等放開：按 ×、按 Esc 都一樣', async () => {
  night(1000); await open('#dashboard');
  const { addEventListener: add, removeEventListener: remove } = document, waiting = new Set();
  const { addEventListener: hear, removeEventListener: unhear } = window, held = new Set(), UP = ['pointerup', 'pointercancel'];
  window.addEventListener = (/** @type {any[]} */ ...args) => { if (UP.includes(args[0])) held.add(args[0]); return hear.apply(window, args); };
  window.removeEventListener = (/** @type {any[]} */ ...args) => { if (UP.includes(args[0])) held.delete(args[0]); return unhear.apply(window, args); };
  document.addEventListener = (/** @type {any[]} */ ...args) => { if (args[0] === 'keydown' && args[2] === true) waiting.add(args[1]); return add.apply(document, args); };
  document.removeEventListener = (/** @type {any[]} */ ...args) => { if (args[0] === 'keydown' && args[2] === true) waiting.delete(args[1]); return remove.apply(document, args); };
  try {
    for (const close of [() => el('#modal-root .x-close').click(), () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))]) {
      el('#view [data-ov="net"]').click(); pointer(el('#fd-pay'), 'pointerdown');
      assert.deepEqual([Boolean(dialog()), waiting.size, held.size], [true, 1, 2], '開著、還按著的時候都在等');
      close();
      assert.deepEqual([Boolean(dialog()), waiting.size, held.size], [false, 0, 0]);
    }
  } finally { Object.assign(document, { addEventListener: add, removeEventListener: remove }); Object.assign(window, { addEventListener: hear, removeEventListener: unhear }); }
});

test('停在要存的清單上不換，送出去的才會是他看著的那一張；返回之後是新的。游標停著的那一列沒有了，鍵盤還留在視窗裡', async () => {
  night(1000); await open('#dashboard', () => {
    DB.dailyValues.push({ date: DB.snapshots[0].date, netWorth: 930_000, assets: 930_000, liabilities: 0, pfCost: 0, pfValue: 0 });   // 上個月記成 90 萬，那天其實是 93 萬
    DB.accounts.push({ id: 'coop', name: '丙銀行', type: 'cash', class: '現金', currency: 'TWD', balance: 0, accountNo: '7702' });
    DB.transactions.push({ id: 'own', date: DB.transactions[4].date, type: 'expense', amount: 70_000, source: 'bank', dir: 'out', category: '其他', subcategory: '未分類', bankSummary: '跨行轉出', bankNote: '006-90020001****7702' });
  });
  const said = () => text('#modal-root .fd-body');
  for (const [card, list, change, gone] of /** @type {[string, string, () => void, () => void][]} */ ([
    ['change', 'fixes', () => { DB.dailyValues[0].netWorth = 970_000; }, () => { DB.dailyValues.length = 0; }],
    ['flow', 'own', () => { DB.transactions.at(-1).amount = 7_000; }, () => { DB.transactions.pop(); }],
  ])) {
    el(`#view [data-ov="${card}"]`).click();
    const before = said();
    el(`#modal-root [data-go="${list}"]`).click();
    const seen = [heading(), said()];
    change(); await later(price === 1000 ? 770 : 1000);
    assert.deepEqual([heading(), said()], seen, list);
    el('#modal-root [data-focus="cancel"]').click();
    assert.notEqual(said(), before, `${list}：返回之後`);
    await settle();
    const link = el(`#modal-root [data-go="${list}"]`);
    link.focus();
    gone(); await later(price === 1000 ? 770 : 1000);
    assert.ok(!link.isConnected && !el(`#modal-root [data-go="${list}"]`), `前提：別的分頁處理掉了，${list} 那一列不見了`);
    assert.ok(document.activeElement === dialog(), list);
    shut();
  }
});

test('存好了分類、視窗自己卻沒讀到新的數字：請他重新整理，停在清單上時先到的那一份是存之前讀的，不可以拿來說已更新；後面那一頁讀到了，才不用', async () => {
  night(1000);
  for (const early of [false, true]) {
    await open('#dashboard');
    el('#view [data-ov="flow"]').click();
    el('#modal-root [data-go="edit"]').click();
    el('#modal-root [data-act="choice"][data-id="in2"][data-once="true"]').click();
    if (early) await later(870);
    hold('GET /summary')();   // 存之前核對的那一次
    el('#modal-root [data-act="save"]').click();
    broken.add('GET /summary');
    await settle();
    assert.match(text('#modal-root'), /已經存好 1 筆，但數字沒有更新，請重新整理頁面。/, early ? '先到了一份' : '');
    broken.clear();
    await later(770);
    assert.doesNotMatch(text('#modal-root'), /請重新整理/);
    assert.match(text('#modal-root'), /已更新 1 筆的分類。/);
  }
});

test('存好分類的時候，後面那一頁也剛更新過：存之前等著的那一份是舊的，不可以蓋掉視窗自己讀到的；自己沒讀到，就用後面那一頁讀到的', async () => {
  const income = () => /收入([\d,]+) 元/.exec(text('#modal-root .fd-body'))?.[1];
  const choose = async (/** @type {string} */ id) => {
    shut(); el('#view [data-ov="flow"]').click();
    el('#modal-root [data-go="edit"]').click();
    el(`#modal-root [data-act="choice"][data-id="${id}"][data-once="true"]`).click();
    await later(price === 1000 ? 770 : 1000);   // 停在清單上，新的這一份先等著
  };
  night(1000); await open('#dashboard', () => { DB.transactions.push({ ...DB.transactions[4], id: 'in7', amount: 7_000 }); });
  await choose('in2');
  hold('GET /summary')();   // 存之前核對的那一次
  const page = hold('GET /summary');
  el('#modal-root [data-act="save"]').click(); await settle();
  assert.equal(income(), '7,000', '8 萬那一筆改成一次性了');
  await page();

  await choose('in7');
  const real = globalThis.fetch;
  /** @type {() => void} */ let fail = () => {};
  let nth = 0;
  globalThis.fetch = /** @type {any} */ ((/** @type {string} */ url, /** @type {any} */ init) => String(url).endsWith('/summary') && ++nth === 3 ? new Promise((_, no) => { fail = () => no(new TypeError('Failed to fetch')); }) : real(url, init));   // 核對、後面那一頁、視窗自己
  try {
    el('#modal-root [data-act="save"]').click(); await settle();
    assert.equal(nth, 3, '前提：後面那一頁讀到了，視窗自己還沒有');
    fail(); await settle();
  } finally { globalThis.fetch = real; }
  assert.match(text('#modal-root'), /已更新 1 筆的分類。/);
  assert.equal(income(), '0');
});

test('存分類之前發現別的分頁先改過：換成剛讀到的；停在清單上時先到的那一份更舊，退回去也不可以換成它', async () => {
  night(1000); await open('#dashboard');
  el('#view [data-ov="flow"]').click();
  el('#modal-root [data-go="edit"]').click();
  el('#modal-root [data-act="choice"][data-id="in2"][data-once="true"]').click();
  await later(770);
  DB.transactions.find((/** @type {any} */ each) => each.id === 'in2').oneOff = true;
  el('#modal-root [data-act="save"]').click(); await settle();
  assert.match(text('#modal-root'), /帳本在這段時間有變動/);
  el('#modal-root [data-focus="cancel"]').click(); await settle();
  assert.match(text('#modal-root .fd-body'), /收入0 元/);
});

test('視窗還開著就按上一頁：別頁的分法不一樣，不拿別頁的數字來換', async () => {
  night(1000); await open('#dashboard');
  el('#view [data-ov="alloc"]').click();
  const was = text('#modal-root');
  elsewhere();
  await visit('#assets');
  assert.ok(el('#view [data-ov="alloc"]'), '前提：資產配置畫好了');
  assert.equal(text('#modal-root'), was);
});

test('持續追蹤開著過一夜：上面寫的今天跟下面那幾列是同一天，項數也跟著變；停在第二個連結的焦點還在第二個', async () => {
  await open('#dashboard', () => {
    DB.subscriptions[0].nextCharge = ymd(today + 2); DB.insurance[0].nextPayment = ymd(today + 3);
    DB.insurance.push({ ...DB.insurance[0], id: 'p2', policyName: '合成新保單', nextPayment: ymd(today + 31) });   // 三十天內才列出來
    DB.cards = [];
  });
  const then = today, count = () => Number(/^持續追蹤 (\d+) 項$/.exec(heading())?.[1]);
  night(1000);   // 過了半夜，總覽還沒更新：打開的視窗跟後面那張卡一樣，都還是昨天算的
  el('[data-rb-open="track"]').click(); await settle();
  const items = count();
  assert.ok(items > 0, '前提：標題讀得到幾項');
  assert.match(text('#modal-root'), new RegExp(`今天 ${slashed(then)} ?2 天後${slashed(then + 2).slice(5)}（.）合成影音續費.*3 天後${slashed(then + 3).slice(5)}（.）合成保單繳保費`));
  all('#modal-root [data-rb-go]')[1].focus();
  await back();
  assert.equal(count(), items + 1);
  assert.match(text('#modal-root'), new RegExp(`今天 ${slashed(today)} ?明天${slashed(today + 1).slice(5)}（.）合成影音續費.*2 天後${slashed(today + 2).slice(5)}（.）合成保單繳保費`));
  assert.ok(document.activeElement === all('#modal-root [data-rb-go]')[1]);
  all('#modal-root [data-rb-go]')[1].click();
  assert.equal(dialog(), null, '換過之後連結照樣接著：先關窗再換頁');
});

test('持續追蹤開著過一夜：昨天標的「新」不留著；今天的洞察到了，再標上今天的、列出解除的，跟關掉重開看到的一樣', async () => {
  const marked = () => all('#modal-root .rb-new').map(tag => tag.parentElement.textContent), show = async () => { el('[data-rb-open="track"]').click(); await settle(); };
  await open('#dashboard');
  fresh = ['ib-leverage'];
  night(1000); await back();
  await show();
  assert.equal(marked().length, 1);
  assert.match(marked()[0], /IB 融資槓桿/);
  fresh = ['ins-pay-p1']; cleared = ['昨天那一項'];
  const late = hold('GET /insights');
  night(1000); await back();
  assert.deepEqual([marked(), /已解除/.test(text('#modal-root'))], [[], false], '今天的還沒到');
  await late();
  assert.equal(marked().length, 1);
  assert.match(marked()[0], /合成保單/);
  assert.match(text('#modal-root'), /已解除：昨天那一項 的標題/);
  const now = text('#modal-root');
  shut(); await show();
  assert.equal(now, text('#modal-root'));
});

test('持續追蹤開著過一夜，停著的那一列上面少了一列：焦點還在同一項，不會跑到別列；停著的那一項自己不見了，焦點留在視窗上', async () => {
  night(1000); await open('#dashboard', () => { DB.cards = []; DB.subscriptions[0].nextCharge = ymd(today); DB.insurance[0].nextPayment = ymd(today + 3); });
  el('[data-rb-open="track"]').click(); await settle();
  const link = (/** @type {string} */ hash) => el(`#modal-root [data-rb-go][href="${hash}"]`);
  assert.ok(link('#subscriptions') && link('#ib'), '前提：上面、下面都還有別列');
  link('#insurance').focus();
  night(1000); await back();
  assert.equal(link('#subscriptions'), null, '前提：續費日往後推，那一列不見了');
  assert.ok(document.activeElement === link('#insurance'));
  DB.insurance[0].nextPayment = ymd(today + 200);   // 別的分頁剛改的
  await later(1000);
  assert.equal(link('#insurance'), null);
  assert.ok(document.activeElement === dialog());

  await open('#dashboard', () => { DB.cards = []; DB.subscriptions = []; DB.accounts.pop(); DB.insurance[0].nextPayment = ymd(today + 1); });
  const button = () => el('#insightBlock [data-rb-go]');
  button().focus();
  assert.equal(document.activeElement?.getAttribute('href'), '#insurance', '前提：卡片上那一顆連到保險');
  DB.insurance[0].nextPayment = ymd(today + 200); DB.subscriptions = [{ ...ledger().subscriptions[0], nextCharge: ymd(today + 1) }];
  await later(770);
  assert.equal(button().getAttribute('href'), '#subscriptions', '前提：最急的換成別項');
  assert.ok(document.activeElement !== button(), '卡片上那一顆也一樣：按下去會到別頁');
});

test('開著的提醒視窗換了一天，不會變成一片空白：今天的洞察還沒到、讀不到，先留著他正在看的；真的一項都沒有了，就說沒有', async () => {
  const said = () => [heading(), text('#modal-root .modal-body')], none = ['持續追蹤', '目前沒有要追蹤的'];
  await open('#dashboard');
  tiers = [{ market: 'us', from: 0, to: 1 }];
  night(1000); await back();
  el('[data-rb-open="invest"]').click(); await settle();
  const was = said(), button = el('#modal-root [data-tier]');
  assert.ok(button, '前提：有估值換檔');
  button.focus();
  broken.add('GET /insights');
  night(1000); await back();
  assert.deepEqual([said(), document.activeElement === button], [was, true]);
  broken.clear(); tiers = [];
  night(1000); await back();
  assert.deepEqual(said(), ['投資提醒', '沒有新提醒']);
  assert.ok(document.activeElement === dialog());

  /** 帳本裡沒有別的提醒。 */
  const bare = () => Object.assign(DB, { subscriptions: [], insurance: [], cards: [], holdings: [], assetTargets: [{ class: '現金', targetPct: 100 }], accounts: DB.accounts.slice(0, 1) });
  await open('#dashboard', bare);
  cleared = ['昨天那一項'];
  night(1000); await back();
  el('[data-rb-open="cleared"]').click(); await settle();
  assert.deepEqual(said(), ['已解除的提醒', '已解除：昨天那一項 的標題你處理好了，或數字自己回到範圍內，才寫「已解除」；只是日期過了的，不會寫。']);
  cleared = [];
  night(1000); await back();
  assert.deepEqual(said(), none);
  await open('#dashboard', () => { bare(); DB.insurance = [{ ...ledger().insurance[0], nextPayment: ymd(today + 7) }]; });
  el('[data-rb-open="track"]').click(); await settle();
  assert.equal(heading(), '持續追蹤 1 項');
  DB.insurance[0].nextPayment = ymd(today + 200);   // 別的分頁剛改的
  await later(1000);
  assert.deepEqual(said(), none);
});

test('視窗開著的時候後面那一頁重畫過：關掉之後，焦點回到新畫好的同一顆；從視窗裡又開了一個也一樣', async () => {
  night(1000);
  for (const [hash, sel, inner] of [['#dashboard', '#view [data-ov="cash"]', ''], ['#dashboard', '[data-rb-open="track"]', ''], ['#dashboard', '[data-rb-open="track"]', '#modal-root [data-rb-rules]'], ['#assets', '#view [data-ov="source"]', '']]) {
    await open(hash);
    const button = el(sel);
    button.focus(); button.click();
    await later(770);
    assert.ok(!button.isConnected && dialog(), `前提：${sel} 重畫過，視窗還開著`);
    if (inner) { el(inner).focus(); el(inner).click(); await settle(); assert.equal(heading(), '紀律檢查'); }
    shut(); await settle();
    assert.ok(document.activeElement === el(sel), sel);
  }
});

test('背景重畫之後，焦點還在同一顆；訂閱、卡片、保險重讀的時候，舊的那一頁照樣看得到', async () => {
  for (const [hash, sel] of [['#dashboard', '#view [data-ov="cash"]'], ['#dashboard', '.ov-cycle'], ['#dashboard', '.ov-payments a[href="#transactions"]'], ['#dashboard', '#bootStatusBlock summary'], ['#assets', 'button.as-row[aria-label^="股票"]'],
    ['#ib', '[data-dividend-go]'], ['#ib', '#capeManualBtn'], ['#ib', '.cap-row'], ['#ib', '.fx-row'], ['#ib', '.tip-row[data-bar="美國"]'], ['#ib', '.tip-row[data-bar="輝達"]'],
    ['#stock?symbol=VT', '[data-stock-create]'], ['#subscriptions', '[data-edit="s1"]'], ['#cards', '[data-edit="c1"]'], ['#insurance', '[data-edit="p1"]']]) {
    await open(hash);
    const button = el(sel), go = ['#subscriptions', '#cards', '#insurance'].includes(hash) ? hold(`GET /${hash.slice(1)}`) : null;
    button.focus();
    night(770); await back();
    if (go) { assert.ok(button.isConnected, '不換成「讀取中」'); await go(); }
    assert.ok(!button.isConnected && document.activeElement === el(sel), hash);
  }
});

test('卡片的費用、訂閱的歷史紀錄和以前記的比頁面晚到：到之前先擺舊的，不然頁面會先變矮、他正在看的地方就跑掉；換成新的之後，焦點和捲到哪裡照舊', async () => {
  await open('#manual');
  const month = `${parts(today + 1)[0]}-01`, fees = (/** @type {number} */ amount) => ({ count: 1, total: amount, avoidableTotal: 0, kinds: [{ label: '年費', avoidable: false, count: 1, amount }], items: [{ date: ymd(today), card: '甲卡', name: '年費', kindLabel: '年費', avoidable: false, amount }] });
  const page = /** @type {any} */ (document.documentElement);
  for (const [hash, get, box, sel, empty] of [['#cards', 'GET /card-fees', '.card-fees', '#cardFeesInfo'], ['#subscriptions', 'GET /history', '#historySection', '#historySection [data-edit]'], ['#subscriptions', 'GET /history', '#historySection', '#historySection [data-edit]', '一筆訂閱都沒有'],
    ['#subscriptions', 'GET /transactions', '#legacyRecordSection', ''], ['#subscriptions', 'GET /transactions', '#legacyRecordSection', '', '一筆訂閱都沒有']]) {
    /** 費用、歷史紀錄、以前記的都是這個數字。 @param {number} amount */
    const set = amount => { Object.assign(DB, { history: [{ id: 'y1', month, amount }], 'card-fees': fees(amount) }); DB.transactions[0] = { id: 'old', date: ymd(today), type: 'expense', amount, note: '合成影音（訂閱月費）' }; };
    await open(hash, () => { set(377); if (empty) DB.subscriptions = []; });
    const go = [hold(get), hold(get)], button = sel ? el(sel) : null;   // 歷史紀錄問兩次：補上個月的那一次也問
    button?.focus();
    el(`${box} .tbl-wrap`).scrollLeft = 70;
    night(1000); set(577); await back();
    assert.match(text(box), /377/, `${box}${empty ?? ''}：還沒到，先擺舊的`);
    if (button) assert.ok(document.activeElement === button, `${box}：焦點還在原來那一顆`);
    let moved = 0;
    Object.defineProperty(page, 'scrollTop', { configurable: true, get: () => 77, set: () => { moved++; } });
    try { for (const each of go) await each(); } finally { delete page.scrollTop; }
    assert.equal(moved, 0, `${box}：只換一塊，不動整頁捲到哪裡`);
    assert.match(text(box), /577/);
    assert.equal(el(`${box} .tbl-wrap`).scrollLeft, 70, box);
    if (button) assert.ok(!button.isConnected && document.activeElement === el(sel), `${box}：換成新的也還在同一顆`);
  }
  delete DB.history; delete DB['card-fees'];
});

test('比頁面晚到的那幾塊，背景重畫的那一次沒有東西了、或讀不到：以前記的都刪掉了就收起來，讀不到就留著原來的；卡片的費用讀不到要說，不擺著昨天的', async () => {
  await open('#subscriptions', () => { DB.transactions[0] = { id: 'old', date: ymd(today), type: 'expense', amount: 377, note: '合成影音（訂閱月費）' }; });
  broken.add('GET /transactions'); night(1000); await back();
  assert.match(text('#legacyRecordSection'), /377/, '讀不到');
  broken.clear(); DB.transactions.shift(); night(1000); await back();
  assert.equal(text('#legacyRecordSection'), '', '別的分頁刪掉了');
  await open('#cards', () => { DB['card-fees'] = { count: 0, total: 0, avoidableTotal: 0, kinds: [], items: [] }; });
  assert.match(text('.card-fees'), /帳單費用點名/);
  assert.doesNotMatch(text('.card-fees'), /讀不到/, '前提');
  broken.add('GET /card-fees'); night(1000); await back();
  assert.match(text('.card-fees'), /暫時讀不到/);
  delete DB['card-fees'];
});

test('訂閱的歷史紀錄和以前記的，先問的比較晚回來：不蓋掉後來的。背景正在讀，他剛好修正了一個月，畫面上要是他改好的', async () => {
  const month = `${parts(today + 1)[0]}-01`, set = (/** @type {number} */ amount) => { DB.transactions[0] = { id: 'old', date: ymd(today), type: 'expense', amount, note: '合成影音（訂閱月費）' }; };
  await open('#subscriptions', () => { DB.history = [{ id: 'y1', month, amount: 377 }]; set(377); });
  const early = [hold('GET /history'), hold('GET /history'), hold('GET /transactions')];   // 歷史紀錄問兩次：補上個月的那一次也問
  night(1000); await back();
  el('#historySection [data-edit]').click();
  assert.equal(heading(), `修正 ${month} 訂閱費`, '還擺著舊的那一塊，裡面的按鈕照樣是它自己的，不可以變成新增訂閱');
  input('#f_amount', 777); send('#modalForm'); await settle();
  assert.equal(DB.history[0].amount, 777, '前提：存好了');
  assert.match(text('#historySection'), /777/);
  set(577); night(1000); await back();
  assert.match(text('#legacyRecordSection'), /577/, '前提：後來的那一次先回來了');
  const chart = /** @type {any} */ (globalThis).Chart.prototype, { destroy } = chart; let gone = 0;
  chart.destroy = () => { gone++; };
  try { for (const each of early) await each(); } finally { chart.destroy = destroy; }
  assert.equal(gone, 0, '後來畫好的長條圖也不可以拆掉');
  assert.match(text('#historySection'), /777/, '歷史紀錄');
  assert.match(text('#legacyRecordSection'), /577/, '以前記的');
  delete DB.history;
});

/** 背景會重畫的每一頁：讀的是哪一支，畫面上認得出來的兩顆。 @type {[string, string, string, string][]} */
const REDRAWN = [['#dashboard', 'GET /summary', '#view [data-ov="cash"]', '#view [data-ov="net"]'], ['#assets', 'GET /summary', '#editTargets', '#view [data-ov="source"]'], ['#ib', 'GET /summary', '#addHolding', '#printPortfolio'],
  ['#stock?symbol=VT', 'GET /summary', '[data-stock-create]', '#view a[href^="#stock"]'], ['#subscriptions', 'GET /subscriptions', '#addSub', '[data-edit="s1"]'], ['#cards', 'GET /cards', '#addCard', '[data-edit="c1"]'], ['#insurance', 'GET /insurance', '#addIns', '[data-edit="p1"]']];

test('背景正在讀的時候他照樣在用：畫好之後，焦點、捲到哪裡照他最後停的，不拉回開始讀的時候；讀到一半換了頁，後來那一頁不跟著動；他自己按「更新報價」也一樣', async () => {
  await open('#manual');
  const page = document.documentElement, shrinks = new MutationObserver(() => { page.scrollTop = 0; });   // 換掉整頁的那一刻變矮，瀏覽器會先往上捲：這裡沒有排版，由考題做
  shrinks.observe(el('#view'), { childList: true });
  try {
    for (const [hash, get, before, after] of REDRAWN) {
      await open(hash);
      const go = hold(get), table = el('#view .tbl-wrap');
      el(before).focus(); page.scrollTop = 100;
      if (table) table.scrollLeft = 100;
      night(1000); await back();
      el(after).focus(); page.scrollTop = 770;
      if (table) table.scrollLeft = 240;
      await go();
      assert.ok(!table?.isConnected && document.activeElement === el(after), hash);
      assert.deepEqual([page.scrollTop, table && el('#view .tbl-wrap').scrollLeft], [770, table && 240], hash);
    }
    for (const [hash, get] of REDRAWN) {
      await open(hash);
      const go = hold(get), table = el('#view .tbl-wrap'), next = hash === '#assets' ? '#subscriptions' : '#assets';
      if (table) table.scrollLeft = 180;
      page.scrollTop = 770;
      night(1000); await back();
      await visit(next);
      page.scrollTop = 7;
      await go();
      assert.deepEqual([page.scrollTop, el('#view .tbl-wrap').scrollLeft], [7, 0], `${hash} 捲的，不可以搬到 ${next}`);
    }
    await open('#subscriptions', () => { DB.subscriptions.push({ ...DB.subscriptions[0], id: 's2', name: '合成雜誌', expiryDate: ymd(today + 31) }); });
    const first = hold('GET /subscriptions'), again = hold('GET /subscriptions');
    night(1000); await back();
    await first();
    el('[data-edit="s1"]').focus(); page.scrollTop = 770;
    await again();
    assert.deepEqual([asked('PUT /subscriptions/s2'), page.scrollTop, document.activeElement === el('[data-edit="s1"]')], [1, 770, true], '有一筆快到期：頁面先改好它、再讀一次才換');
    await open('#ib');
    const go = hold('GET /summary');
    el('#refreshQuotes').click(); await settle();
    assert.equal(toasts().length, 1, '前提：說更新好了，畫面還在重讀');
    page.scrollTop = 770;
    await go();
    assert.equal(page.scrollTop, 770, '他按的那一次跑完');
  } finally { shrinks.disconnect(); page.scrollTop = 0; }
});

test('背景讀到一半他換了頁、後來那一頁還在載入：背景的讀不到，不可以把它換成「載入失敗」；設定頁自己還在載入的時候也一樣', async () => {
  for (const [hash, get] of [...REDRAWN, ['#settings', 'GET /settings']]) {
    await open(hash);
    const go = hold(get);
    broken.add(get);
    night(1000); await back();
    broken.clear();
    const never = hold('GET /transactions');
    await visit('#cashflow');
    assert.equal(text('#view'), '載入中…', `前提：${hash} 換到銀行收支了`);
    await go();
    assert.equal(text('#view'), '載入中…', hash);
    await never();
  }
  await open('#manual');
  night(1000);
  const go = hold('POST /quotes/refresh-auto');
  await back();
  const read = hold('GET /transactions');
  await visit('#settings');
  broken.add('GET /settings');
  await go();
  broken.clear();
  assert.equal(text('#view'), '載入中…');
  await read();
  assert.equal(text('#usdTwdNow'), '現在用 30', '它自己讀到了，照樣畫完');
});

test('設定、銀行收支、信用卡費、銀行帳戶、證券交易、說明書：背景照樣更新，但不整頁重畫，填到一半的不會被打斷', async () => {
  for (const hash of ['#settings', '#cashflow', '#transactions', '#bank', '#securities', '#manual']) {
    await open(hash);
    const page = el('#view').firstElementChild;
    assert.ok(page && !page.matches('.loading, .hint'), `前提：${hash} 畫好了`);
    night(700); await back();
    assert.equal(asked('POST /snapshot/auto'), 1, hash);
    assert.ok(el('#view').firstElementChild === page, hash);
  }
});

test('訂閱、卡片、保險：換了一天才重畫，還有幾天跟著變；同一天回來不重畫，除非續費日往後推了', async () => {
  const left = () => Number(/(\d+) 天後/.exec(text('#view'))?.[1]);
  for (const hash of ['#subscriptions', '#cards', '#insurance']) {
    await open(hash);
    const page = el('#view').firstElementChild, days = left();
    assert.ok(days > 0, `前提：${hash} 寫還有幾天`);
    await later(770);
    assert.ok(el('#view').firstElementChild === page, `${hash}：同一天`);
    night(1000); await back();
    assert.equal(left(), days - 1, hash);
  }
  await open('#subscriptions');
  DB.subscriptions.push({ ...DB.subscriptions[0], id: 's2', name: '合成雲端', nextCharge: ymd(today - 1) });   // 別的分頁剛記的，日期已經過了
  await later(770);
  assert.match(text('#view'), /合成雲端/);
});

test('投資組合：股價換成新的，寫到一半的筆記、換算到一半的單價、算出來的結果、焦點和游標都留著', async () => {
  await open('#ib');
  const note = el('#cp_VT'), answer = () => text('output[for="dividendReferencePrice"]');
  input('#cp_VT', '等除息後再看'); input('#dividendReferencePrice', '5');
  assert.equal(answer(), '約 2.5 參考單位');
  note.focus(); note.setSelectionRange(2, 4);
  night(700); await back();
  assert.ok(!note.isConnected, '前提：這一頁重畫過');
  assert.match(text('#view'), /總市值 ?70 萬/);
  assert.deepEqual([el('#cp_VT').value, el('#dividendReferencePrice').value, answer()], ['等除息後再看', '5', '約 2.5 參考單位']);
  assert.deepEqual([document.activeElement === el('#cp_VT'), el('#cp_VT').selectionStart, el('#cp_VT').selectionEnd], [true, 2, 4]);
});

test('投資組合：檢查點存好了、這一頁重讀到一半，背景更新或他按的「更新報價」剛好跑完：格子是空的，存過的字不會又跑回來', async () => {
  const add = async () => { input('#cp_VT', '等除息後再看'); el('[data-add-cp="VT"]').click(); await settle(); };
  /** 畫面換成 87 萬之前，檢查點存好了、那一次重讀還沒回來。 @type {[string, () => Promise<() => Promise<void>>][]} */
  const ways = [
    ['背景的', async () => { const go = hold('POST /quotes/refresh-auto'); night(870); await back(); const read = hold('GET /summary'); await add(); await go(); return read; }],
    ['他按的', async () => { const go = hold('GET /quotes'); price = 870; el('#refreshQuotes').click(); await settle(); const read = hold('GET /summary'); await add(); await go(); return read; }],
    ['存到一半，頁面就先換過一次', async () => { const save = hold('PUT /research/r1'); await add(); await later(770); const read = hold('GET /summary'); await save(); await later(870); return read; }],
  ];
  for (const [how, overlap] of ways) {
    night(1000); await open('#ib', () => { DB.research = [{ id: 'r1', symbol: 'VT', thesis: '合成', metrics: '', risks: '', checkpoints: [] }]; });
    await (await overlap())();
    assert.deepEqual([DB.research[0].checkpoints.length, /總市值 ?87 萬/.test(text('#view'))], [1, true], `前提：${how}，存好了、也畫好了新的數字`);
    assert.equal(el('#cp_VT').value, '', how);
  }
});

test('投資組合：檢查點還在存，他去了別頁、回來又打了另一句：存好之後，那一句還在，存好的那一筆也看得到；再按「記一筆」，帳本裡兩筆都在', async () => {
  await open('#ib', () => { DB.research = [{ id: 'r1', symbol: 'VT', thesis: '合成', metrics: '', risks: '', checkpoints: [] }]; });
  const go = hold('PUT /research/r1');
  input('#cp_VT', '等除息後再看'); el('[data-add-cp="VT"]').click(); await settle();
  await visit('#cards'); await visit('#ib');
  input('#cp_VT', '另外想到的');
  await go();
  const notes = () => DB.research[0].checkpoints.map((/** @type {any} */ each) => each.note);
  assert.deepEqual([notes(), toasts(), el('#cp_VT').value], [['等除息後再看'], ['已記錄檢查點'], '另外想到的']);
  assert.match(text('#view'), /檢查點 ?[\d-]+ ?等除息後再看/);
  el('[data-add-cp="VT"]').click(); await settle();
  assert.deepEqual([notes(), el('#cp_VT').value], [['等除息後再看', '另外想到的'], '']);
});

test('投資組合：記了一筆檢查點，另一檔打到一半的那一句還在；讀不到新的畫面就說', async () => {
  await open('#ib', () => {
    DB.holdings.push({ id: 'h2', symbol: 'AAPL', name: '蘋果', quoteSymbol: 'AAPL', currency: 'TWD', layer: 'stock', price: 100, quantity: 10, avgCost: 70 });
    DB.research = ['VT', 'AAPL'].map(symbol => ({ id: symbol, symbol, thesis: '合成', metrics: '', risks: '', checkpoints: [] }));
  });
  input('#cp_AAPL', '等財報'); input('#cp_VT', '等除息後再看');
  el('[data-add-cp="VT"]').click(); await settle();
  assert.match(text('#view'), /檢查點 ?[\d-]+ ?等除息後再看/);
  assert.deepEqual([el('#cp_VT').value, el('#cp_AAPL').value, toasts()], ['', '等財報', ['已記錄檢查點']]);
  broken.add('GET /summary');
  el('[data-add-cp="AAPL"]').click(); await settle();
  assert.deepEqual([toasts().slice(1), el('#cp_VT') !== null], [['已記錄檢查點', '畫面更新失敗：合成的失敗'], true]);
});

test('投資組合：注音打到一半先不換，選好字才換，字和焦點都留著；沒選字就換頁，不可以蓋掉後來那一頁', async () => {
  await open('#ib');
  /** @type {any} */ let note;
  const compose = (/** @type {string} */ type) => note.dispatchEvent(new Event(type, { bubbles: true }));
  const typing = () => { note = el('#cp_VT'); note.focus(); compose('compositionstart'); input('#cp_VT', 'ㄔㄨˊ'); };
  typing();
  night(700); await back();
  assert.ok(note.isConnected && document.activeElement === note);
  assert.match(text('#view'), /總市值 ?100 萬/);
  compose('compositionend'); input('#cp_VT', '除息'); await settle();
  assert.match(text('#view'), /總市值 ?70 萬/);
  assert.deepEqual([note.isConnected, el('#cp_VT').value, document.activeElement === el('#cp_VT')], [false, '除息', true]);
  typing();
  night(1000); await back();
  assert.ok(note.isConnected, '前提：在等他選字');
  await visit('#manual');
  const page = el('#view').firstElementChild;
  compose('compositionend'); await settle();
  assert.ok(el('#view').firstElementChild === page);
});

test('投資組合：攤開在看的投資哲學、往右捲的持股明細照舊；估值那兩塊不閃「讀取中」，走勢圖不從底下重長一次', async () => {
  const topic = (/** @type {string} */ id, /** @type {string} */ title, /** @type {string} */ date) => ({ id, title, versions: [{ date, view: '長期看好', why: '理由', how: '每月買' }] });
  night(1000); await open('#ib', () => { DB.philosophy = [topic('t1', '美國股市', '2026-11-01'), topic('t2', '黃金', '2026-10-01')]; });
  const folds = () => all('.ph-topic').map(each => each.open), table = () => el('.portfolio-holdings-table-wrap'), valued = () => [text('#signalsBody'), text('#capeBody')], grows = () => charts.at(-1).options.animation;
  assert.deepEqual([folds(), grows()], [[true, false], undefined], '前提：剛走到這一頁，攤開的是最近更新的那一則，線會從底下長出來');
  for (const each of all('.ph-topic')) each.open = !each.open;
  const kept = table(), was = valued();
  kept.scrollLeft = 70;
  assert.doesNotMatch(was.join(), /讀取中/, '前提：估值讀到了');
  const go = [hold('GET /cape'), hold('GET /cape')];   // 那兩塊各問一次
  await later(770);
  assert.ok(!kept.isConnected, '前提：這一頁重畫過');
  assert.deepEqual([folds(), table().scrollLeft, valued(), grows()], [[false, true], 70, was, false]);
  el('#capeManualBtn').click();
  assert.equal(heading(), '手動設定 Shiller PE', '先擺舊的那一塊，裡面的按鈕照樣能按');
  shut();
  for (const each of go) await each();
});

test('投資組合：他剛改好估值的設定，新的還沒到，不先擺改之前的：數字是舊的，按「手動設定」打開的也是舊的；改之前就問的那一份晚到，不可以填回去', async () => {
  await open('#ib', () => { Object.assign(DB.settings, { signals: { china: 12.7 }, capeManual: 27 }); });
  assert.match(text('#signalsBody'), /12\.7/, '前提');
  const edit = async (/** @type {string} */ button, /** @type {string} */ field, /** @type {number} */ value) => {
    const go = [hold('GET /cape'), hold('GET /cape')];   // 那兩塊各問一次
    el(button).click(); input(field, value); send('#modalForm'); await settle();
    const waiting = [text('#signalsBody'), el('#capeManualBtn')];
    for (const each of go) await each();
    return waiting;
  };
  assert.doesNotMatch((await edit('#signalsEdit', '#f_china', 37.7))[0], /12\.7/);
  assert.match(text('#signalsBody'), /37\.7/);
  assert.equal((await edit('#capeManualBtn', '#f_capeManual', 37))[1], null);
  el('#capeManualBtn').click();
  assert.equal(el('#f_capeManual').value, '37');
  // 存好的那一次還在讀，背景那一次先畫上去：是代替它畫的，一樣不可以先擺改之前的
  const go = hold('POST /quotes/refresh-auto');
  night(700); await back();
  const read = hold('GET /summary'), late = [hold('GET /cape'), hold('GET /cape')];
  input('#f_capeManual', 57); send('#modalForm'); await settle();
  await go();
  assert.deepEqual([/總市值 ?70 萬/.test(text('#view')), el('#capeManualBtn')], [true, null]);
  for (const each of [...late, read]) await each();
  /** 按「手動設定」，格子裡帶的是哪一次的。 */
  const manual = () => { el('#capeManualBtn').click(); const { value } = el('#f_capeManual'); shut(); return value; };
  assert.equal(manual(), '57');
  await visit('#manual');
  const early = [hold('GET /cape'), hold('GET /cape')];
  await visit('#ib');
  DB.settings.capeManual = 77;   // 別的分頁改的
  await later(800);
  assert.equal(manual(), '77', '前提：背景換過一次，擺著的還是原來那兩格');
  for (const each of early) await each();
  assert.equal(manual(), '77');
});

test('投資組合：他按的更新報價、IBKR 同步還在跑，頁面先被背景更新換掉——新的那一顆也不能按；跑完換成新的數字，寫到一半的筆記和焦點都留著', async () => {
  night(1000); await open('#ib');
  for (const [id, call, busy] of [['refreshQuotes', 'GET /quotes', '更新中…'], ['ibSync', 'POST /ib/sync', 'IBKR 同步中…（有時要等一分鐘左右）']]) {
    const was = el(`#${id}`), idle = text(`#${id}`), go = hold(call);
    calls = []; price = 870;
    was.click(); await settle();
    await later(770);
    assert.match(text('#view'), /總市值 ?77 萬/, id);
    assert.deepEqual([was.isConnected, el(`#${id}`).disabled, text(`#${id}`)], [false, true, busy]);
    input('#cp_VT', '等除息後再看'); el('#cp_VT').focus();
    price = 870;
    await go();
    assert.match(text('#view'), /總市值 ?87 萬/, id);
    assert.deepEqual([asked(call), el(`#${id}`).disabled, text(`#${id}`)], [1, false, idle]);
    assert.deepEqual([el('#cp_VT').value, document.activeElement === el('#cp_VT')], ['等除息後再看', true], id);
  }
});

test('證券交易按同步：上一次「同步完成」那一行馬上拿掉，兩顆都不能再按；沒成功就只剩紅字；寫著還有事要處理的那一行，留到下一次做完', async () => {
  await open('#securities');
  const waiting = '同步 IBKR 與投資組合', busy = 'IBKR 同步中…（有時要等一分鐘左右）', done = 'IBKR 同步完成，成交紀錄與投資組合已重新讀取';
  const partly = 'IBKR 同步部分完成：部分資料沿用舊值或被略過，請先處理同步提醒再確認投資組合';
  /** 完成的那一行、要處理的那一行、兩顆按鈕。 */
  const shown = () => [text('.securities-notice:not(.warning)'), text('.securities-notice.warning'), all('#secIbSync, #emptySecIbSync').map(each => [each.disabled, each.textContent.trim()])];
  const two = (/** @type {boolean} */ locked) => [1, 2].map(() => [locked, locked ? busy : waiting]);
  assert.deepEqual(shown(), ['', '', two(false)]);
  /** 按一次，回來的是成功、還是失敗；中間那一段先看過。 @param {boolean} fails @param {[string, string]} during */
  const press = async (fails, during) => {
    el('#toast-root').replaceChildren();
    if (fails) broken.add('POST /ib/sync'); else broken.clear();
    const go = hold('POST /ib/sync');
    el('#secIbSync').click(); await settle();
    assert.deepEqual([shown(), toasts()], [[...during, two(true)], []], '還沒回來');
    await go();
    return shown();
  };
  assert.deepEqual(await press(false, ['', '']), [done, '', two(false)]);
  assert.deepEqual([await press(true, ['', '']), toasts()], [['', '', two(false)], ['IBKR 同步失敗：合成的失敗']]);
  synced = { ...synced, missing: [{ id: 'h1', symbol: 'VT', name: '全球' }] };
  assert.deepEqual(await press(false, ['', '']), ['', partly, two(false)], '前提：這一次有事要他處理');
  assert.deepEqual([await press(true, ['', partly]), toasts()], [['', partly, two(false)], ['IBKR 同步失敗：合成的失敗']]);
  // 沒成功的時候畫面沒有重畫，看到的可能只是舊的那一行：換頁、按表頭排序各重畫一次，還要在
  const none = DB.securities, page = async () => { await visit('#manual'); await visit('#securities'); };
  DB.securities = { trades: [TRADE] };
  for (const redraw of [page, async () => { el('#view th.sortable').click(); await settle(); }]) {
    const line = el('.securities-notice.warning'); calls = [];
    await redraw();
    assert.deepEqual([shown().slice(0, 2), line.isConnected, asked('GET /securities')], [['', partly], false, 1]);
  }
  DB.securities = none; await page();
  synced = { updated: 1, created: 0, cash: {} };
  assert.deepEqual(await press(false, ['', partly]), [done, '', two(false)]);
});

test('證券交易按同步，還沒回來就換頁又回來：兩顆還是寫同步中，不能再按；回來了才放開，做完的那一句等下次重畫才出來', async () => {
  const done = 'IBKR 同步完成，成交紀錄與投資組合已重新讀取', partly = 'IBKR 同步部分完成：部分資料沿用舊值或被略過，請先處理同步提醒再確認投資組合';
  const away = async () => { await visit('#manual'); await visit('#securities'); };
  const buttons = () => all('#secIbSync, #emptySecIbSync').map(each => [each.disabled, each.textContent.trim()]);
  const locked = [1, 2].map(() => [true, 'IBKR 同步中…（有時要等一分鐘左右）']), free = [1, 2].map(() => [false, '同步 IBKR 與投資組合']);
  for (const [how, said] of [['做完', done], ['沒成功', ''], ['有事要處理', partly]]) {
    synced = { updated: 1, created: 0, cash: {} };
    await open('#securities');
    el('#secIbSync').click(); await settle(); await away();   // 前一輪留下的提醒，要整個做完一次才會拿掉
    calls = [];
    const go = hold('POST /ib/sync');
    if (how === '沒成功') broken.add('POST /ib/sync');
    if (how === '有事要處理') synced = { ...synced, missing: [{ id: 'h1', symbol: 'VT', name: '全球' }] };
    el('#secIbSync').click(); await settle();
    await away();
    assert.deepEqual([text('.securities-notice'), buttons()], ['', locked], `${how}：換頁又回來，還在跑`);
    for (const each of all('#secIbSync, #emptySecIbSync')) each.click();
    await settle();
    assert.equal(asked('POST /ib/sync'), 1, `${how}：按了也不會再送一次`);
    await go();
    assert.deepEqual([text('.securities-notice'), buttons()], ['', free], `${how}：回來了`);
    await away();
    assert.equal(text('.securities-notice'), said, `${how}：下次重畫`);
  }
  synced = { updated: 1, created: 0, cash: {} };
});

const TRADE = { id: 't1', source: 'taishin', sourceRef: 'ts|合成|#1', sourceAccountLabel: '合成證券', tradeDate: '2026-11-03', settlementDate: '2026-11-05', side: 'buy', symbol: '0050', name: '合成五十', quantity: 7, price: 70, grossAmount: 490, currency: 'TWD' };

test('證券交易正在重排，他按了同步：重排讀完才畫，上一次「同步完成」那一句不會再畫出來，那一顆也還鎖著；這一次沒成功，就只有紅字', async () => {
  try {
    await open('#securities', () => { DB.securities = { trades: [TRADE] }; });
    const go = hold('POST /ib/sync');
    el('#secIbSync').click(); await settle();
    await visit('#manual'); await visit('#securities');
    await go();   // 做完的那一句還沒畫出來：等下次重畫
    const drawn = hold('GET /securities'), again = hold('POST /ib/sync');
    el('#view th.sortable').click(); await settle();
    broken.add('POST /ib/sync');
    el('#toast-root').replaceChildren();
    el('#secIbSync').click(); await settle();
    await drawn();
    const shown = () => [text('.securities-notice'), el('#secIbSync').disabled, toasts()];
    assert.deepEqual(shown(), ['', true, []]);
    await again();
    assert.deepEqual(shown(), ['', false, ['IBKR 同步失敗：合成的失敗']]);
  } finally { delete DB.securities; }
});

test('證券交易的同步還沒回來就換頁又回來：同步、清單、設定不管哪一個先到，畫面寫「同步完成」的時候，清單一定有新的那一筆', async () => {
  const done = 'IBKR 同步完成，成交紀錄與投資組合已重新讀取', shown = () => [text('.securities-notice'), text('#view').includes(TRADE.name)];
  try {
    for (const order of ['同步 清單 設定', '同步 設定 清單', '清單 同步 設定', '設定 同步 清單', '清單 設定 同步', '設定 清單 同步']) {
      await open('#securities', () => { DB.securities = { trades: [] }; });
      const sync = hold('POST /ib/sync');
      el('#secIbSync').click(); await settle();
      await visit('#manual');
      calls = [];
      /** @type {Record<string, () => Promise<void>>} */
      const come = { 清單: hold('GET /securities'), 設定: hold('GET /settings'), 同步: async () => { DB.securities = { trades: [TRADE] }; await sync(); } };
      await visit('#securities');
      assert.deepEqual([asked('GET /securities'), asked('GET /settings')], [1, 1], '前提：兩個都問了，還沒回來');
      for (const each of order.split(' ')) { await come[each](); assert.notDeepEqual(shown(), [done, false], `${order}：${each}到了`); }
      // 清單和設定都先到的，那一份在同步做完以前就畫好了：做完的那一句等下次重畫
      assert.deepEqual([shown(), asked('GET /securities')], order.endsWith('同步') ? [['', false], 1] : [[done, true], 2], order);
      if (order.endsWith('同步')) { await visit('#manual'); await visit('#securities'); assert.deepEqual(shown(), [done, true], order); }
    }
  } finally { delete DB.securities; }
});

test('證券交易剛刪掉一批台新的紀錄，接著按同步：「已刪除」那一句留著，沒成功也留著；做完才換成同步的那一句', async () => {
  try {
    await open('#securities', () => { DB.securities = { trades: [TRADE] }; DB.batches = [{ batchId: 'b1', source: 'taishin', account: '合成證券', minDate: '2026-11-03', maxDate: '2026-11-03', count: 7, buyCount: 7, sellCount: 0, importedAt: '2026-11-07T01:00:00.000Z' }]; });
    window.confirm = () => true;
    el('#secBatches').click(); await settle();
    el('[data-delbatch="b1"]').click(); await settle();
    shut();
    for (const [fails, said] of /** @type {[boolean, string][]} */ ([[true, '已刪除 7 筆證券交易'], [false, 'IBKR 同步完成，成交紀錄與投資組合已重新讀取']])) {
      assert.equal(text('.securities-notice'), '已刪除 7 筆證券交易', '前提');
      if (fails) broken.add('POST /ib/sync'); else broken.clear();
      const go = hold('POST /ib/sync');
      el('#secIbSync').click(); await settle();
      assert.equal(text('.securities-notice'), '已刪除 7 筆證券交易', '還沒回來');
      await go();
      assert.equal(text('.securities-notice'), said);
    }
  } finally { delete DB.securities; delete DB.batches; }
});

test('證券交易的「匯入紀錄」：IBKR 那一批沒有刪除鈕，說的是重新同步哪幾筆會更新，不可以說整批都能覆寫；台新那一批照舊可以刪', async () => {
  const batch = (/** @type {string} */ batchId, /** @type {string} */ source) => ({ batchId, source, account: '合成證券', minDate: '2026-11-03', maxDate: '2026-11-03', count: 7, buyCount: 7, sellCount: 0, importedAt: '2026-11-07T01:00:00.000Z' });
  try {
    await open('#securities', () => { DB.securities = { trades: [TRADE] }; DB.batches = [batch('b1', 'taishin'), batch('b2', 'ibkr')]; });
    el('#secBatches').click(); await settle();
    assert.equal(text('#modal-root p.muted'), '台新批次可整批刪除後重新上傳（後悔藥）；IBKR 同步批次不提供刪除，歷史不會消失。資料有誤時重新同步同一期間：交易編號一樣、也讀得懂的會更新，其他的照舊。');
    const last = [...el('#modal-root tbody').rows].map(row => row.cells[5]);
    assert.deepEqual(last.map(cell => [Boolean(cell.querySelector('button')), cell.querySelector('span.muted')?.title ?? '']), [[true, ''], [false, 'IBKR 同步批次不提供整批刪除（避免誤刪長期歷史）；重新同步同一期間，交易編號一樣、也讀得懂的會更新']]);
  } finally { shut(); delete DB.securities; delete DB.batches; }
});

test('個股研究：現價跟著換，跟重新走進來看到的一樣；財報那一頁沒有股價，不換', async () => {
  const page = '#stock?symbol=VT', facts = `${page}&tab=fundamentals`;
  await open(page);
  const was = text('#view');
  night(700); await back();
  const now = text('#view');
  assert.notEqual(now, was);
  await visit('#manual'); await visit(page);
  assert.equal(now, text('#view'));
  await visit(facts);
  const kept = el('#view').firstElementChild;
  assert.ok(kept && !kept.matches('.loading, .hint'), '前提：財報那一頁畫好了');
  night(1000); await back();
  assert.ok(el('#view').firstElementChild === kept);
});

test('按「記錄本月快照」：伺服器還沒答，不能再按、也不先說記好了；記好了，畫面上就是記下的那個數字；沒記成就說沒記成', async () => {
  await open('#dashboard');
  const button = el('#snapshotBtn');
  for (const [fails, said] of /** @type {[boolean, string][]} */ ([[false, '已記錄本月淨資產快照 📸'], [true, '合成的失敗']])) {
    if (fails) broken.add('POST /snapshot');
    el('#toast-root').replaceChildren();
    const go = hold('POST /snapshot');
    DB.accounts[0].balance = 770_000;   // 別的分頁剛改過
    button.click(); await settle();
    assert.deepEqual([button.disabled, toasts()], [true, []], said);
    await go();
    assert.deepEqual([button.disabled, toasts()], [false, [said]]);
    assert.match(top(), /總資產180萬/);
  }
});

test('自動的那一次剛剛沒抓到，他按「記錄本月快照」：不用等滿十分鐘，馬上再抓一次，記下的就是抓到的股價', async () => {
  await open('#dashboard');
  night(null); await back();
  price = 700; mock.timers.setTime(Date.now() + 3 * 60_000);
  el('#snapshotBtn').click(); await settle();
  assert.deepEqual(toasts(), ['先抓最新的股價，抓好就記錄。', '已記錄本月淨資產快照 📸']);
  assert.match(top(), new RegExp(`^總資產143萬${slashed(today)}（.） `));
});

test('自動的那一次沒抓到、還在備份，他按「記錄本月快照」：等它跑完再抓一次才記，記下的就是抓到的股價；等的時候打的字還在', async () => {
  await open('#ib');
  night(null);
  const go = hold('POST /backup/daily');
  await back();
  price = 700;
  const again = hold('POST /quotes/refresh-auto');
  el('#snapshotBtn').click(); await settle();
  assert.deepEqual([toasts(), asked('POST /quotes/refresh-auto')], [['先抓最新的股價，抓好就記錄。'], 1]);
  input('#cp_VT', '等除息後再看');
  await go();
  assert.deepEqual([asked('POST /quotes/refresh-auto'), asked('POST /snapshot')], [2, 0], '再抓的那一次還沒有結果，不可以先記');
  await again();
  assert.deepEqual([asked('POST /snapshot'), toasts().at(-1), el('#cp_VT').value], [1, '已記錄本月淨資產快照 📸', '等除息後再看']);
  assert.match(text('#view'), /總市值 ?70 萬/);
});

test('按「記錄本月快照」，抓股價那一次卻一直沒有回應：等到上限照樣記，按鈕可以再按', async () => {
  await open('#dashboard');
  night(700);
  holding.set('POST /quotes/refresh-auto', [new Promise(() => {})]);
  await hurry(60_000, async () => { el('#snapshotBtn').click(); await settle(); await settle(); });
  assert.deepEqual([asked('POST /snapshot'), el('#snapshotBtn').disabled], [1, false]);
});

test('等股價的時候在投資組合寫了筆記、開了表單：記好之後寫的還在，表單存好也看得到', async () => {
  await open('#ib');
  night(700);
  const go = hold('POST /quotes/refresh-auto');
  el('#snapshotBtn').click(); await settle();
  input('#cp_VT', '等除息後再看');
  el('[data-edit-h="h1"]').click();
  await go();
  assert.deepEqual([asked('POST /snapshot'), el('#cp_VT').value], [1, '等除息後再看']);
  el('#f_quantity').value = '500';
  send('#modalForm'); await settle();
  assert.match(text('#view'), /總市值 ?35 萬/);
});

test('股價一小時內抓過，按「記錄本月快照」：直接記；設定頁、投資組合、銀行收支打到一半的字都還在，開著的表單存好也看得到', async () => {
  await open('#dashboard'); await later(1000);   // 股價剛抓過，不靠前一題留下的
  for (const [hash, typed] of /** @type {[string, Record<string, string>][]} */ ([['#settings', { '#emergencyFundMonths': '7', '#fxLow': '27.7' }], ['#cashflow', { '#cfSearch': '薪' }], ['#ib', { '#cp_VT': '等除息後再看' }]])) {
    await open(hash);
    for (const [sel, value] of Object.entries(typed)) input(sel, value);
    if (hash === '#ib') el('[data-edit-h="h1"]').click();
    el('#snapshotBtn').click(); await settle();
    assert.deepEqual([asked('POST /quotes/refresh-auto'), asked('POST /snapshot'), toasts()], [0, 1, ['已記錄本月淨資產快照 📸']], hash);
    assert.deepEqual(Object.keys(typed).map(sel => el(sel)?.value), Object.values(typed), hash);
  }
  el('#f_quantity').value = '500';
  send('#modalForm'); await settle();
  assert.match(text('#view'), /總市值 ?50 萬/);
});

test('整頁停在讀不到的樣子，按「記錄本月快照」：記好了，這一頁也再讀一次', async () => {
  const bad = '#view > .hint, #view [role="alert"]';
  for (const [hash, call] of [['#cashflow', '/transactions'], ['#transactions', '/transactions'], ['#bank', '/db'], ['#securities', '/securities'], ['#subscriptions', '/subscriptions'], ['#cards', '/cards'], ['#insurance', '/insurance'], ['#settings', '/settings']]) {
    await open('#manual');
    broken.add(`GET ${call}`); await visit(hash);
    assert.ok(el(bad), `前提：${hash} 讀不到`);
    broken.clear();
    el('#snapshotBtn').click(); await settle();
    assert.deepEqual([toasts().at(-1), el(bad)], ['已記錄本月淨資產快照 📸', null], hash);
  }
});

test('隔天直接按「記錄本月快照」：先抓股價再記；記好之前不能再按', async () => {
  await open('#dashboard');
  night(700);
  const go = hold('POST /quotes/refresh-auto'), record = hold('POST /snapshot'), button = el('#snapshotBtn');
  button.click(); await settle();
  assert.deepEqual([toasts(), button.disabled, asked('POST /snapshot')], [['先抓最新的股價，抓好就記錄。'], true, 0]);
  await go();
  DB.accounts[0].balance = 770_000;   // 記的時候，別的分頁剛改過
  await record();
  assert.ok(calls.indexOf('POST /snapshot') > calls.indexOf('POST /snapshot/auto'));
  assert.deepEqual([asked('POST /snapshot'), toasts().at(-1), button.disabled], [1, '已記錄本月淨資產快照 📸', false]);
  assert.match(top(), /總資產150萬/, '畫面上就是記下的那個數字');
  button.click(); await settle();
  assert.deepEqual([asked('POST /quotes/refresh-auto'), asked('POST /snapshot')], [1, 2], '剛更新過的直接記');
});

test('總覽、資產配置、投資組合、個股研究，兩次重畫同時在路上：先問的比較晚回來，不管回的是舊的數字還是失敗，都不可以蓋掉畫好的那一頁', async () => {
  night(1000);
  for (const hash of ['#dashboard', '#assets', '#ib', '#stock?symbol=VT']) for (const fails of [false, true]) {
    await open('#settings');
    const old = hold('GET /summary');
    if (fails) broken.add('GET /summary');
    await visit(hash);
    broken.clear();
    await later(770);
    const now = text('#view');
    assert.match(now, hash === '#ib' ? /總市值 ?77 萬/ : hash.startsWith('#stock') ? /市值 ?77 萬/ : /總資產 ?150 ?萬/, hash);
    await old();
    assert.equal(text('#view'), now, `${hash}${fails ? '：晚到的是失敗' : ''}`);
  }
});

test('卡片、保險開著編輯窗過了一夜：背景那一次讀的是存之前的、又比較晚回來，不管回的是舊的資料還是失敗，都不可以蓋掉剛存好的', async () => {
  for (const [hash, id, field, value, want] of /** @type {[string, string, string, string, RegExp][]} */ ([['#cards', 'c1', '#f_name', '乙卡', /乙卡/], ['#insurance', 'p1', '#f_premium', '8800', /8,800/]])) for (const fails of [false, true]) {
    await open(hash);
    const get = `GET /${hash.slice(1)}`, go = hold('POST /quotes/refresh-auto');
    night(1000); await back();
    el(`[data-edit="${id}"]`).click();
    const old = hold(get);
    if (fails) broken.add(get);
    await go();
    broken.clear();
    el(field).value = value;
    send('#modalForm'); await settle();
    const now = text('#view');
    assert.match(now, want, `前提：${hash} 存好、看得到`);
    await old();
    assert.equal(text('#view'), now, `${hash}${fails ? '：晚到的是失敗' : ''}`);
  }
});

test('總覽、資產配置、投資組合、個股研究：他剛存好、畫面還在重讀，背景那一次先跑完、卻讀不到：他存的照樣畫出來，不用說什麼；他自己那一次也讀不到，才說一次', async () => {
  for (const [hash, edit, field, value, want, said] of /** @type {[string, string, string, string, RegExp, string?][]} */ ([
    ['#dashboard', '.upcoming-panel [data-upc-kind="insurance"]', '#f_premium', '770000', /770,000 元/, '總覽沒有更新成功，請重新整理頁面。'], ['#assets', '[data-edit="loan"]', '#f_balance', '770000', /房貸.*770,000/, '畫面更新失敗：合成的失敗'],
    ['#ib', '[data-edit-h="h1"]', '#f_quantity', '500', /總市值 ?50 萬/], ['#stock?symbol=VT', '[data-stock-edit]', '#f_thesis', '合成的新論點', /合成的新論點/],
  ])) for (const fails of said ? [false, true] : [false]) {
    night(1000); await open(hash, () => { DB.research = [{ id: 'r1', symbol: 'VT', thesis: '合成', metrics: '', risks: '', checkpoints: [] }]; });
    const go = hold('POST /quotes/refresh-auto');
    night(700); await back();
    el(edit).click(); await settle();
    el(field).value = value;
    const read = hold('GET /summary');
    if (fails) broken.add('GET /summary');
    send('#modalForm'); await settle();
    el('#toast-root').replaceChildren();   // 存好了的那一句
    broken.add('GET /summary');
    await go();
    assert.deepEqual([asked('GET /summary'), toasts(), want.test(text('#view'))], [2, [], false], `前提：${hash}，背景的讀完了，他的還沒`);
    broken.clear();
    await read();
    assert.deepEqual([want.test(text('#view')), toasts()], fails ? [false, [said]] : [true, []], `${hash}${fails ? '，他的也讀不到' : ''}`);
  }
  delete DB.research;
});

test('個股研究、投資組合：改好、記好之後讀不到新的畫面就說，原來的畫面留著；那時人已經在別頁就不說，也不會把那一頁換掉', async () => {
  for (const [hash, edit, field, value, saved, write] of [
    ['#stock?symbol=VT', '[data-stock-edit]', '#f_thesis', '合成的新論點', '已儲存', 'PUT /research/r1'], ['#stock?symbol=VT&tab=thesis', '[data-stock-add-checkpoint]', '#f_note', '等除息後再看', '已記錄檢查點', 'PUT /research/r1'],
    ['#ib', '[data-edit-h="h1"]', '#f_quantity', '500', '已儲存', 'PUT /holdings/h1'],
  ]) for (const gone of [false, true]) {
    // 還在存，人就走了：存好照樣說，別的都不動
    await open(hash, () => { DB.research = [{ id: 'r1', symbol: 'VT', thesis: '合成', metrics: '', risks: '', checkpoints: [] }]; });
    el(edit).click(); await settle();
    el(field).value = value;
    const put = hold(write);
    send('#modalForm'); await settle();
    await visit('#manual');
    const other = text('#view'), reads = asked('GET /summary');
    await put();
    assert.deepEqual([asked(write), asked('GET /summary') - reads, text('#view') === other, toasts()], [1, 0, true, [saved]], `${hash}，還在存人就走了`);

    await open(hash, () => { DB.research = [{ id: 'r1', symbol: 'VT', thesis: '合成', metrics: '', risks: '', checkpoints: [] }]; });
    el(edit).click(); await settle();
    el(field).value = value;
    const page = el('#view').firstElementChild, read = hold('GET /summary');
    broken.add('GET /summary');
    send('#modalForm'); await settle();
    assert.deepEqual([toasts(), asked('GET /summary')], [[saved], 1], `前提：${hash}，存好了，畫面正在讀`);
    broken.clear();
    if (gone) await visit('#manual');
    await read();
    assert.deepEqual(toasts(), gone ? [saved] : [saved, '畫面更新失敗：合成的失敗'], `${hash}${gone ? '，人已經在別頁' : ''}`);
    if (!gone) assert.equal(el('#view').firstElementChild, page, `${hash}：原來的畫面留著`);
  }
  delete DB.research;
});

test('投資組合：換幣別、按表頭排序時讀不到就說，原來的畫面留著；同一顆幣別再按一次就換過去', async () => {
  const drawn = () => [text('.fee-tog.on'), el('#view').firstElementChild];
  await open('#ib');
  const [, page] = drawn();
  broken.add('GET /summary');
  el('.fee-tog[data-cur="USD"]').click(); await settle();
  assert.deepEqual([drawn(), toasts()], [['NT', page], ['畫面更新失敗：合成的失敗']]);
  el('th[data-hsort="pnl"]').click(); await settle();
  assert.deepEqual([drawn(), toasts().length], [['NT', page], 2]);
  broken.clear();
  try {
    el('.fee-tog[data-cur="USD"]').click(); await settle();
    assert.deepEqual([text('.fee-tog.on'), toasts().length], ['US', 2]);
    calls = [];
    el('.fee-tog[data-cur="USD"]').click(); await settle();
    assert.deepEqual(calls, [], '已經是這個幣別：不用再讀');
    const read = hold('GET /summary');
    el('.fee-tog[data-cur="TWD"]').click(); await settle();
    el('.fee-tog[data-cur="USD"]').click(); await settle();   // 還沒換好就改按原來那顆
    await read(); await later(777);
    assert.equal(text('.fee-tog.on'), 'US', '他最後按的那顆，之後自己重畫也不可以換掉');
  } finally { el('.fee-tog[data-cur="TWD"]').click(); await settle(); }
});

test('他按了才有的那一次重畫，讀不到要說，原來的畫面留著：隔天按「記錄本月快照」記好了；在投資組合按「更新報價」，按鈕也可以再按。按了就走到別頁的，說在那一頁；那一頁也走了就不說，走了又回來也一樣；設定頁那一行等的時候已經換成更新的，也不說', async () => {
  const failed = '畫面更新失敗：合成的失敗', press = async () => { el('#refreshQuotes').click(); await settle(); };
  for (const [hash, get = 'GET /summary'] of [['#dashboard'], ['#assets'], ['#ib'], ['#stock?symbol=VT'], ['#settings', 'GET /settings']]) {
    await open(hash);
    const page = el('#view').firstElementChild;
    night(700); broken.add(get);
    el('#snapshotBtn').click(); await settle();
    assert.deepEqual([el('#view').firstElementChild === page, toasts()], [true, ['先抓最新的股價，抓好就記錄。', '已記錄本月淨資產快照 📸', failed]], hash);
  }
  await open('#ib');
  const page = el('#view').firstElementChild, idle = text('#refreshQuotes');
  broken.add('GET /summary'); await press();
  assert.deepEqual([el('#view').firstElementChild === page, el('#refreshQuotes').disabled, text('#refreshQuotes'), toasts().length, toasts().at(-1)], [true, false, idle, 2, failed]);
  await open('#ib');
  const go = hold('GET /quotes');
  await press(); await visit('#dashboard');
  broken.add('GET /summary'); await go();
  assert.equal(toasts().at(-1), failed);
  for (const [hash, get] of [['#dashboard', 'GET /summary'], ['#settings', 'GET /settings']]) for (const next of [['#manual'], ['#manual', hash]]) {
    await open('#ib');
    const prices = hold('GET /quotes');
    await press(); await visit(hash);
    const read = hold(get);
    broken.add(get); await prices(); broken.clear();
    for (const each of next) await visit(each);
    await read();
    assert.deepEqual([toasts().length, toasts().includes(failed)], [1, false], `${hash} 之後 ${next}：只說更新好了`);
  }
  await open('#ib');
  const rates = hold('GET /quotes');
  await press(); await visit('#settings');
  const late = hold('GET /settings');
  broken.add('GET /settings'); await rates(); broken.clear();
  usd = 37; el('#refreshFx').click(); await settle();
  assert.equal(text('#usdTwdNow'), '現在用 37', '前提：等的時候他又按了「立即更新」，換成更新的了');
  await late();
  assert.deepEqual([text('#usdTwdNow'), toasts().includes(failed)], ['現在用 37', false], '那一行已經是新的，不說失敗');
  await open('#ib');
  const prices = hold('GET /quotes');
  await press();
  const own = hold('GET /transactions');
  await visit('#settings');
  assert.equal(text('#view'), '載入中…', '前提：設定那一頁自己還在載入');
  broken.add('GET /settings'); await prices(); broken.clear();
  await own();
  assert.deepEqual([text('#usdTwdNow'), toasts().length, toasts().includes(failed)], ['現在用 30', 1, false], '那一頁自己讀到了，沒有失敗可以說');
});

test('總覽、資產配置、投資組合、個股研究，背景更新完重畫失敗：舊的那一頁留著、不跳提示；那一頁自己還在載入的，照樣由它自己畫出來', async () => {
  for (const [hash, drawn] of [['#dashboard', '.forest-overview'], ['#assets', '.assets-page'], ['#ib', '#refreshQuotes'], ['#stock?symbol=VT', '#view a[href^="#stock"]']]) {
    night(1000); await open(hash);
    const page = el('#view').firstElementChild;
    broken.add('GET /summary');
    await later(770);
    assert.deepEqual([asked('GET /summary'), el('#view').firstElementChild === page, toasts()], [1, true, []], hash);
    broken.clear();
    const own = hold('GET /summary');
    await visit('#settings'); await visit(hash);
    broken.add('GET /summary');
    await later(1000);
    assert.deepEqual([asked('GET /summary'), text('#view'), toasts()], [3, '載入中…', []], hash);
    broken.clear();
    await own();
    assert.ok(el(drawn), hash);
  }
});

test('比頁面晚到的那幾塊還沒到，背景又更新了一次、卻讀不到：畫面上的還是原來那一頁，到了照樣填進去', async () => {
  night(1000); await open('#settings');
  const late = [hold('GET /cape'), hold('GET /cape')], blocks = () => text('#signalsBody') + text('#capeBody');   // 估值那兩塊各問一次
  await visit('#ib');
  assert.match(blocks(), /讀取中/, '前提：還沒到');
  broken.add('GET /summary'); await later(770);
  for (const each of late) await each();
  assert.doesNotMatch(blocks(), /讀取中/);
  await open('#dashboard');
  const seen = hold('GET /insights');
  fresh = ['ib-leverage'];
  night(1000); await back();
  assert.doesNotMatch(text('#insightBlock'), /新 1/, '前提：洞察還沒到');
  broken.add('GET /summary'); await later(770);
  await seen();
  assert.match(text('#insightBlock'), /持續追蹤 \d+ 項 新 1/);
});

test('續費日往後推之前就開著的編輯窗：只改金額，存好之後日期還是推過的那一天，沒記週期的舊資料也一樣；自己改了日期就照他的', async () => {
  const save = async () => { send('#modalForm'); await settle(); };
  /** @type {any} */ let sub;
  for (const cycle of [undefined, 'monthly']) {   // 沒記週期的，表單上就是月繳
    await open('#subscriptions', () => { Object.assign(DB.subscriptions[0], { cycle, nextCharge: ymd(today) }); });
    sub = DB.subscriptions[0];
    el('[data-edit="s1"]').click();
    assert.equal(el('#f_whenDate').value, ymd(today));
    night(1000); await back();
    const next = sub.nextCharge;
    assert.ok(next > ymd(today), '前提：背景已經往後推了');
    el('#f_amount').value = '777';
    await save();
    assert.deepEqual([sub.amount, sub.nextCharge], [777, next], cycle ?? '沒記週期');
    assert.match(text('#view'), /777 元/, '訂閱追蹤那一頁也跟著重畫');
  }
  el('[data-edit="s1"]').click();
  el('#f_whenDate').value = ymd(today + 7);
  await save();
  assert.equal(sub.nextCharge, ymd(today + 7));
  // 週期或狀態改了，同一個日期的意思就不一樣：照他看到的那一天送，不留背景推過的
  for (const [field, value, endsOn] of [['cycle', 'yearly', ''], ['status', 'ending', ymd(today + 7)]]) {
    el('[data-edit="s1"]').click();
    el(`#f_${field}`).value = value;
    await save();
    const body = writes.findLast(each => each.call === 'PUT /subscriptions/s1')?.body;
    assert.deepEqual([body[field], body.nextCharge, body.endsOn], [value, ymd(today + 7), endsOn]);
  }
});

test('訂閱的編輯窗開著過一夜，背景照停用日把它改成即將停用：他清掉停用日、或改到別天，存好就照他的', async () => {
  for (const wanted of ['', ymd(today + 300)]) {
    await open('#subscriptions', () => { Object.assign(DB.subscriptions[0], { nextCharge: ymd(today + 17), expiryDate: ymd(today + 31) }); });
    const sub = DB.subscriptions[0];
    el('[data-edit="s1"]').click();
    night(1000); await back();
    assert.deepEqual([sub.status, sub.endsOn], ['ending', ymd(today + 30)], '前提：背景改過了');
    el('#f_expiryDate').value = wanted;
    send('#modalForm'); await settle();
    assert.deepEqual([sub.status, sub.endsOn, sub.expiryDate], ['active', '', wanted]);
  }
});

test('分頁開著，今天的自動備份沒有成功：頁首照樣跳出警告；隔天成功了就收起來', async () => {
  await open('#cashflow');
  assert.equal(el('#backup-alert').hidden, true);
  backup = { failStreak: 1, error: '合成的失敗' };
  night(1000); await back();
  assert.equal(el('#backup-alert').hidden, false);
  assert.match(text('#backup-alert'), /今天的自動備份沒有成功.*錯誤訊息：合成的失敗/);
  backup = { created: true, failStreak: 0 };
  night(1000); await back();
  assert.deepEqual([el('#backup-alert').hidden, text('#backup-alert')], [true, '']);
});

test('洞察一天看一次：隔天再看，今天才冒出來的標「新」；昨天那一次比較晚回來，也不會蓋掉今天的', async () => {
  await open('#dashboard');
  const guide = () => text('#insightBlock'), row = () => /[✓⚠…]更新洞察[^✓⚠]*/.exec(text('#bootStatusBlock'))?.[0];
  assert.doesNotMatch(guide(), /新/);
  await later(770);
  assert.equal(asked('GET /insights'), 0, '同一天不再看：一看就會把「新」吃掉');
  const late = hold('GET /insights');
  broken.add('GET /insights');
  night(1000); await back();
  assert.match(String(row()), /^…更新洞察/, text('#bootStatusBlock'));
  broken.clear();
  fresh = ['ib-leverage'];
  night(770); await back();
  const now = [guide(), row()];
  assert.match(now[0], /持續追蹤 \d+ 項 新 1/);
  assert.match(String(now[1]), /^✓更新洞察/);
  await late();
  assert.deepEqual([guide(), row()], now);
  el('[data-rb-open="track"]').click();
  assert.equal(all('#modal-root .rb-row .rb-new').length, 1, '點開來，標「新」的也還在');
  shut();
  assert.equal(asked('GET /insights'), 2);
});

test('整天都沒有走到總覽、隔天才第一次來，股價又等過五秒先畫了：洞察還是只問一次，「新」標在畫面上', async () => {
  await open('#manual');
  night(1000); await back();
  night(700);
  const go = hold('POST /quotes/refresh-auto');
  fresh = ['ib-leverage']; calls = [];
  await hurry(5_000, () => visit('#dashboard'));
  assert.match(top(), /^總資產173萬/, '前提：等過五秒，先畫了');
  await go();
  assert.match(top(), /^總資產143萬/, '前提：股價到了');
  assert.deepEqual([asked('GET /insights'), /持續追蹤 \d+ 項 新 1/.test(text('#insightBlock'))], [1, true]);
});

test('今天第一次看總覽，今天的數字卻晚一點才記成：洞察看過了就不再看，標上的「新」還在；那一次沒讀到的不算看過，記成了再讀', async () => {
  const marked = () => /持續追蹤 \d+ 項 新 1/.test(text('#insightBlock'));
  for (const lost of [false, true]) {
    await open('#manual');
    night(1000); await back();
    night(700); broken.add('POST /snapshot/auto'); if (lost) broken.add('GET /insights');
    fresh = ['ib-leverage']; calls = [];
    await visit('#dashboard');
    assert.deepEqual([asked('POST /backup/daily'), asked('GET /insights'), marked()], [0, 1, !lost], '前提：今天的數字沒記成');
    broken.clear(); if (!lost) fresh = [];   // 看過了，伺服器不會再說是新的
    mock.timers.setTime(Date.now() + 10 * 60_000); await back();
    assert.deepEqual([asked('POST /backup/daily'), asked('GET /insights'), marked()], [1, lost ? 2 : 1, true], lost ? '那一次沒讀到' : '看過了');
  }
});

/** 選單選了這一個。 @param {string} sel @param {string} value */
const choose = async (sel, value) => { const at = el(sel); at.value = value; assert.equal(at.value, value, `前提：選單上有 ${value}`); at.dispatchEvent(new Event('change', { bubbles: true })); await settle(); };
/** 分頁開著，過到下一個月（或下一年）的第一天。 @param {0|1} part 0＝年、1＝月 */
const turn = (part) => { const was = parts(today)[part]; while (parts(today)[part] === was) today++; mock.timers.setTime(at(today)); };
const again = async (/** @type {string} */ page) => { await visit('#manual'); await visit(page); };

/** 選了、還沒讀回來就走開：那一次後來讀成了沒有，讀完的時候是不是已經又走回來。 */
const GONE = /** @type {[string, boolean, boolean][]} */ ([['走開以後才知道沒讀成', true, false], ['走開以後才讀成', false, false], ['走回來以後才知道沒讀成', true, true], ['走回來以後才讀成', false, true]]);

test('分頁開著過到下個月：銀行收支、信用卡費沒選過月份的，新的月份有資料就換過去，找到一半的字不留；選過的留著，選回最新的當作沒選過；沒讀成、退回原來畫面的那一次不算，還沒讀回來就走開也不算', async () => {
  for (const [page, menu, card] of /** @type {[string, string, any][]} */ ([['#cashflow', '#monthPick', {}], ['#transactions', '#monthSel', { ledger: 'card' }]])) {
    const month = () => ymd(today).slice(0, 7), shown = () => el(menu).value, search = () => el('#cfSearch')?.value ?? '';
    /** 今天記了一筆，走開再走回來。 */
    const spent = async () => { DB.transactions.push({ id: `t${today}`, date: ymd(today), type: 'expense', category: '餐飲', amount: 700, summary: '合成的店', ...card }); await again(page); };
    await open(page); await spent();
    const first = month();
    assert.equal(shown(), first, page);
    if (!card.ledger) { input('#cfSearch', '合成的店'); await settle(); }
    turn(1); await again(page);
    assert.deepEqual([shown(), search()], [first, card.ledger ? '' : '合成的店'], `${page}：新的月份還沒有資料，留在最新的`);
    await spent();
    assert.deepEqual([shown(), search()], [month(), ''], `${page}：有資料了`);
    await choose(menu, first);
    turn(1); await spent();
    assert.equal(shown(), first, `${page}：他選過的`);
    await choose(menu, month());
    turn(1); await spent();
    assert.equal(shown(), month(), `${page}：選回最新的`);
    broken.add('GET /transactions');
    await choose(menu, first);
    assert.equal(shown(), month(), `${page}：沒讀成，選單回到還在畫面上的那個月`);
    broken.clear();
    turn(1); await spent();
    assert.equal(shown(), month(), `${page}：沒讀成的那一次不算選過`);
    for (const [why, lost, back] of GONE) {
      if (lost) broken.add('GET /transactions'); const go = hold('GET /transactions');
      await choose(menu, first); broken.clear(); await visit('#manual'); if (back) await visit(page); await go();
      if (!back) await visit(page);
      assert.equal(shown(), month(), `${page}：${why}`);
    }
    turn(1); await spent();
    assert.equal(shown(), month(), `${page}：還沒讀回來就走開的，不算選過`);
    // 選了、還沒讀回來，同一頁又整個重畫一次，兩次都讀不到。銀行收支退回原來的畫面，月份跟著退；信用卡費沒有畫面可以退，沒走開再讀一次，看到的是他選的
    for (const stay of [true, false]) {
      broken.add('GET /transactions'); const both = [hold('GET /transactions'), hold('GET /transactions')];
      await choose(menu, first); app.router(); await settle(); broken.clear(); for (const each of both) await each();
      assert.match(text('#view'), /載入失敗：合成的失敗/, `${page}：前提`);
      if (stay) { app.router(); await settle(); } else { turn(1); await spent(); }
      assert.equal(shown(), stay && card.ledger ? first : month(), `${page}：整頁重畫那一次也沒讀成，${stay ? '沒走開再讀一次' : '走開再回來'}`);
      await choose(menu, month());
    }
    if (card.ledger) {   // 匯入帳單以後要跳去的那個月。沒讀成、退回原來的畫面，就不跳了；那時候已經不可以畫的，沒走開再讀一次照樣跳。走開以後都不算
      const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
      for (const [why, lost, may] of /** @type {[string, boolean, boolean][]} */ ([['沒讀成', true, true], ['不可以畫了', false, false], ['沒讀成，也不可以畫了', true, false]])) for (const stay of [true, false]) {
        if (lost) broken.add('GET /transactions');
        let can = true; setMonthFilter(first); const done = renderTransactions(() => can); can = may; await done; broken.clear();
        if (!stay) { turn(1); await spent(); }
        else for (let n = 0; n < 2; n++) { el('#view th.sortable').click(); await settle(); }   // 還在這一頁上，換一下順序（第二次換回來）
        assert.equal(shown(), stay && !may ? first : month(), `匯入完那一次${why}：${stay ? '沒走開再讀一次' : '走開再回來'}`);
        await choose(menu, month());
      }
      const late = hold('GET /transactions'); app.router(); setMonthFilter(first); await renderTransactions(() => true); await late();
      assert.equal(shown(), first, '整頁還在載入、沒有明細的時候匯入完，照樣跳');
      await choose(menu, month());
    }
    // 選了、還沒讀回來就按排序：前一次讀不到，後一次讀到了，他選的要算數
    broken.add('GET /transactions'); const go = hold('GET /transactions');
    await choose(menu, first); broken.clear();
    const later = hold('GET /transactions'); el('#view th.sortable').click(); await go(); await later();
    assert.equal(shown(), first, `${page}：後面那一次讀到了`);
    el('#view th.sortable').click(); await settle();   // 順序按回來，不留給下一題
  }
});

test('匯入帳單、按了「改到其他卡片」，原來那一次才知道讀不到：取消或改好以後，照樣跳到匯入的那個月', async () => {
  for (const save of [false, true]) {
    const [year, month] = parts(today), months = [0, 1].map(n => { const d = new Date(year, month - 1 - n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
    bill = [{ date: `${months[1]}-07`, store: '合成的店', desc: '合成的店', category: '餐飲', amount: 700 }];
    await open('#transactions', () => { DB.cards.push({ ...DB.cards[0], id: 'c2', name: '乙卡' }); DB.transactions = [{ ...bill[0], id: 'now', date: `${months[0]}-01`, type: 'expense', ledger: 'card' }]; });
    assert.equal(el('#monthSel').value, months[0], '前提');
    el('#uploadStmt').click(); await settle();
    const file = el('#f_file'); Object.defineProperty(file, 'files', { value: [new window.File(['合成'], '合成.pdf')] }); file.onchange();
    send('#modalForm'); await settle();
    broken.add('GET /transactions'); const go = hold('GET /transactions');
    el('#doImport').click(); await settle();
    assert.equal(heading(), '匯入完成', '前提');
    el('#modal-root [data-reassign]').click(); await settle(); broken.clear();
    assert.equal(heading(), '整批改到其他卡片', '前提');
    await go();
    assert.deepEqual([el('#monthSel').value, toasts()], [months[0], []], '改卡的窗還開著，底下不動');
    if (save) send('#modalForm'); else el('#modal-root [data-cancel]').click();
    await settle();
    assert.deepEqual([el('#monthSel').value, dialog(), toasts()], [months[1], null, save ? ['已改到「乙卡」，1 筆'] : []], save ? '改好以後' : '取消以後');
    await again('#transactions');
    assert.equal(el('#monthSel').value, months[1], '跳去的那個月當作選過：走開再回來還在');
  }
});

test('信用卡費改選了月份、還在讀的時候匯入帳單：不管哪一次先讀完、後來有沒有跳過去，選單和底下的數字都是同一個月', async () => {
  if (parts(today)[1] === 1) turn(1);   // 桌機的月份選單只列同一年的：上個月要跟這個月同一年
  const page = '#transactions', [year, month] = parts(today), back = (/** @type {number} */ n) => { const d = new Date(year, month - 1 - n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const [now, before, billed, lastYear] = [0, 1, 3, 14].map(back), amount = /** @type {Record<string, number>} */ ({ [now]: 777, [before]: 707, [billed]: 770, [lastYear]: 717 });
  /** 手機的年月、桌機的年月、本月消費。 */
  const shown = () => [el('#monthSel').value, `${el('#creditYearSel').value}-${el('#creditMonthSel').value}`, text('[data-kind="spend"] .stat')], at = (/** @type {string} */ mk) => [mk, mk, `${amount[mk]} 元`];
  // 底下是去年的那幾種：桌機的月份選單只列那一年有的，去年的那個月今年沒有
  for (const [from, menu, value, picked] of [[now, '#monthSel', before, before], [now, '#creditYearSel', lastYear.slice(0, 4), lastYear], [now, '#creditMonthSel', before.slice(5), before], [lastYear, '#monthSel', before, before], [lastYear, '#creditYearSel', now.slice(0, 4), now]]) for (const end of ['照常', '換成別的窗', '又選了一次', '走開']) for (const order of ['改選的先讀完', '匯入的先讀完']) {
    const why = `原本是 ${from}：${menu} ${end}，${order}`;
    bill = [{ date: `${billed}-07`, store: '合成的店', desc: '合成的店', category: '餐飲', amount: amount[billed] }];
    await open(page, () => { DB.transactions = [now, before, lastYear].map(mk => ({ ...bill[0], id: mk, date: `${mk}-01`, amount: amount[mk], type: 'expense', ledger: 'card' })); });
    await choose('#monthSel', from);   // 前一次選過別的
    assert.deepEqual(shown(), at(from), `${why}：前提`);
    const go = [hold('GET /transactions'), hold('GET /transactions')];
    await choose(menu, value);
    assert.equal(el(menu).value, value, `${why}：還在讀的時候，選單停在他選的`);
    el('#uploadStmt').click(); await settle();
    const file = el('#f_file'); Object.defineProperty(file, 'files', { value: [new window.File(['合成'], '合成.pdf')] }); file.onchange();
    send('#modalForm'); await settle();
    el('#doImport').click(); await settle();
    assert.deepEqual([heading(), shown()], ['匯入完成', at(from)], `${why}：改選的那一次不算了，選單回到底下的那個月`);
    el('#modal-root [data-done]').click();
    if (end === '換成別的窗') { el('#lensInfoDesktop').click(); await settle(); assert.equal(heading(), '退款算在哪個月？', why); shut(); }
    if (end === '又選了一次') await choose(menu, value);
    if (end === '走開') await visit('#manual');
    for (const each of order === '改選的先讀完' ? go : go.reverse()) await each();
    if (end === '走開') await visit(page);
    assert.deepEqual(shown(), at(end === '照常' ? billed : end === '又選了一次' ? picked : from), why);
    if (end !== '換成別的窗') continue;
    for (let n = 0; n < 2; n++) { el('#view th.sortable').click(); await settle(); assert.deepEqual(shown(), at(billed), `${why}：要跳去的那個月還記著，再讀一次就跳`); }   // 第二次把順序按回來
  }
  await choose('#monthSel', now);
});

test('銀行收支選了月份、還在讀的時候換範圍、選帳戶、打字找：原本沒選帳戶、沒打字的，讀回來都還在', async () => {
  const [year, month] = parts(today), months = [0, 1].map(n => { const d = new Date(year, month - 1 - n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
  await open('#cashflow', () => { DB.transactions = months.map(each => ({ id: each, date: `${each}-01`, type: 'expense', category: '餐飲', amount: 700, summary: '合成的店', account: '甲銀行' })); });
  await choose('#monthPick', months[0]);   // 前一題選過別的
  const go = [hold('GET /transactions'), hold('GET /transactions')], account = el('#cfAccount').options[1].value;
  await choose('#monthPick', months[1]);
  await choose('#cfScope', 'expense'); await choose('#cfAccount', account); input('#cfSearch', '合成的店'); await settle();
  for (const each of go) await each();
  assert.deepEqual([el('#monthPick').value, el('#cfScope').value, el('#cfAccount').value, el('#cfSearch').value], [months[1], 'expense', account, '合成的店']);
});

test('分頁開著過到下個月，銀行收支自己換過去：前一個月選的範圍、帳戶、翻到第幾頁、打開看的那一筆、找到一半的字，都不留', async () => {
  const page = '#cashflow', month = () => ymd(today).slice(0, 7), first = month();
  const rows = (/** @type {string} */ mark) => Array.from({ length: 12 }, (_, n) => ({ id: `${mark}${n}`, date: `${month()}-01`, type: 'expense', category: '餐飲', amount: 700 + n, summary: '合成的店', account: '甲銀行' }));
  const now = () => [el('#monthPick').value, el('#cfScope').value, el('#cfAccount').value, el('#cfSearch').value, text('.cf-pager [aria-current="page"]'), all('.cf-more[aria-expanded="true"]').map(each => each.dataset.more)];
  await open(page, () => { DB.transactions = rows('a'); });
  await choose('#cfScope', 'expense'); await choose('#cfAccount', el('#cfAccount').options[1].value);
  input('#cfSearch', '合成的店'); await settle();
  el('.cf-pager [aria-label="第 2 頁"]').click(); await settle();
  const seen = all('.cf-more')[0].dataset.more; el('.cf-more').click(); await settle();
  assert.deepEqual(now(), [first, 'expense', el('#cfAccount').options[1].value, '合成的店', '2', [seen]], '前提');
  turn(1);
  DB.transactions.push(...rows('b')); DB.transactions.find((/** @type {any} */ each) => each.id === seen).date = `${month()}-02`;   // 打開看的那一筆，別的分頁把它改到新的月份：排在第一頁
  await again(page);
  assert.ok(el(`.cf-more[data-more="${seen}"]`), '前提：那一筆就在畫面上');
  assert.deepEqual(now(), [month(), 'daily', '', '', '1', []]);
});

/** 按刪除，問他確不確定的時候說好。 @param {string} sel @param {() => Promise<void>} [first] 先把那一筆讀進畫面 */
const remove = async (sel, first = async () => {}) => {
  await first();
  const { confirm } = window;
  window.confirm = () => true;
  try { el(sel).click(); await settle(); } finally { window.confirm = confirm; }
};

test('過了月還停在銀行收支、信用卡費：按篩選、排序、刪除一筆都留在正在看的那個月，換到別頁再回來才換；記了未來日期的帳，不會帶去還沒到的月份', async () => {
  for (const [page, menu, card, press] of /** @type {[string, string, any, () => Promise<void>][]} */ ([
    ['#cashflow', '#monthPick', {}, () => choose('#cfScope', 'expense')],
    ['#transactions', '#monthSel', { ledger: 'card' }, async () => { el('.credit-workspace th.sortable').click(); await settle(); }],
  ])) {
    const month = () => ymd(today).slice(0, 7), shown = () => el(menu).value;
    const row = (/** @type {string} */ date) => ({ id: `t${date}`, date, type: 'expense', category: '餐飲', amount: 700, summary: '合成的店', ...card });
    await open(page, () => { DB.transactions = [row(ymd(today))]; });
    const first = month();
    turn(1); DB.transactions.push(row(ymd(today)));   // 新的月份有資料了：別的分頁匯入的，或他剛記的
    if (!card.ledger) { input('#cfSearch', '合成的店'); await settle(); }
    await press();
    assert.deepEqual([shown(), card.ledger ? '' : el('#cfSearch').value], [first, card.ledger ? '' : '合成的店'], `${page}：還在這一頁上`);
    if (!card.ledger) assert.equal(el('#cfScope').value, 'expense', '他按的那一下要算數');
    DB.transactions.push({ ...row(`${first}-07`), id: 'gone' }); await remove('[data-del="gone"]', () => press());
    assert.deepEqual([asked('DELETE /transactions/gone'), el('[data-del="gone"]'), shown()], [1, null, first], `${page}：刪掉一筆，還在這一頁上`);
    await again(page);
    assert.equal(shown(), month(), `${page}：走開再回來`);
    const now = month();
    DB.transactions = [row(`${parts(today)[0] + 2}-02-07`), row(`${first}-07`)]; await again(page);
    assert.equal(shown(), first, `${page}：這個月沒有資料，留在已經到了的最新那個月`);
    DB.transactions = [row(`${parts(today)[0] + 2}-02-07`)]; await again(page);
    assert.equal(shown(), `${parts(today)[0] + 2}-02`, `${page}：只有未來的，才看未來的`);
    DB.transactions = []; await again(page);
    assert.equal(shown(), now, `${page}：一筆都沒有`);
    // 選的剛好是最新的那個月，或選了別的月份、沒讀成退了回來：過了月在這一頁上又按過，還是不算選過
    for (const lost of [false, true]) {
      DB.transactions = [row(ymd(today)), row(`${first}-07`)]; await again(page);
      if (lost) broken.add('GET /transactions');
      await choose(menu, lost ? first : month()); broken.clear();
      turn(1); DB.transactions.push(row(ymd(today))); await press(); await again(page);
      assert.equal(shown(), month(), `${page}：${lost ? '沒讀成的' : '選回最新的'}`);
    }
  }
});

test('總覽寫某個月支出比收入多，按「銀行收支」：開的就是那個月，收入、支出相差的是同一個數字；之前選的月份、範圍、帳戶、找到一半的字、翻到第幾頁都不留。之後跟他自己選的一樣，改看別的月份、去別頁再回來，停在離開時的樣子。讀不到的，再讀一次還是那個月', async () => {
  const [year, month] = parts(today), [now, last, old] = [0, 1, 2].map(n => { const d = new Date(year, month - 1 - n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
  const row = (/** @type {string} */ mk, /** @type {string} */ type, /** @type {number} */ amount, n = 0) => ({ id: `${type}${mk}${n}`, date: `${mk}-01`, type, category: '其他', amount, summary: '合成的店', account: '甲銀行' });
  const rows = (/** @type {string} */ mk, /** @type {number} */ income, /** @type {number} */ expense) => [row(mk, 'income', income), ...Array.from({ length: 14 }, (_, n) => row(mk, 'expense', expense / 14, n))];   // 一頁十筆
  await open('#cashflow', () => { DB.transactions = [...rows(now, 7_000, 700), ...rows(last, 70_000, 77_000), ...rows(old, 77_000, 70_000)]; });
  const account = el('#cfAccount').options[1].value, sums = () => ['income', 'expense'].map(flow => el(`.cf-sum [data-flow="${flow}"]`).getAttribute('aria-label').split('，')[0]);
  /** 月份、範圍、帳戶、找的字、第幾頁、展開著的有幾列。 */
  const shown = () => [...['#monthPick', '#cfScope', '#cfAccount', '#cfSearch'].map(each => el(each).value), text('.cf-pager [aria-current="page"]'), all('.cf-more[aria-expanded="true"]').length];
  const narrow = async (/** @type {string} */ mk, page = '2') => {
    if (mk) await choose('#monthPick', mk);
    await choose('#cfScope', 'expense'); await choose('#cfAccount', account); input('#cfSearch', '合成的店'); await settle(); el(`.cf-pager [aria-label="第 ${page} 頁"]`).click(); el('.cf-more').click(); await settle();
    assert.deepEqual(shown(), [mk || last, 'expense', account, '合成的店', page, 1], '前提');
  };
  /** 回總覽，打開「持續追蹤」，按那一則的按鈕。 */
  const follow = async () => {
    await visit('#dashboard'); el('[data-rb-open="track"]').click(); await settle();
    const item = all('#modal-root .rb-row').find(each => each.textContent.includes(`${Number(last.slice(5))} 月支出比收入多 7,000 元`));
    item.querySelector('[data-rb-go]').click(); assert.equal(dialog(), null); await settle();
  };
  for (const [mk, page] of [[old, '2'], [last, '2'], [last, '1']]) {   // 選過別的月份；選的剛好就是那個月，翻到後面、展開的在第一頁
    await narrow(mk, page); await follow();
    assert.deepEqual([shown(), sums()], [[last, 'daily', '', '', '1', 0], ['收入 70,000 元', '支出 77,000 元']], `${mk} 第 ${page} 頁`);
  }
  for (const pick of ['', old, now]) {   // 沒有再選月份、選了別的月份、選回這個月
    await narrow(pick); const left = shown();
    for (const [how, come] of /** @type {[string, () => unknown][]} */ ([['按上一頁', () => window.history.back()], ['從選單走進來', () => visit('#cashflow')]])) {
      await visit('#transactions'); await come(); await settle(); assert.deepEqual(shown(), left, how);
    }
  }
  await choose('#monthPick', old); broken.add('GET /transactions'); await follow(); assert.match(text('#view'), /載入失敗：合成的失敗/, '前提');
  await visit('#manual'); broken.clear(); await visit('#cashflow'); assert.equal(el('#monthPick').value, old, '沒讀到就走開的，不算');
  broken.add('GET /transactions'); await follow(); broken.clear(); app.router(); await settle(); assert.equal(el('#monthPick').value, last, '再讀一次');
  DB.transactions = rows(now, 7_000, 700); await visit('#manual'); await visit(`#cashflow?month=${last}`); assert.deepEqual([el('#monthPick').value, sums()], [now, ['收入 7,000 元', '支出 700 元']], '那個月的刪光了');
});

test('分頁開著過了年：訂閱歷史圖沒選過年份的，走回來就是今年；選過的留著，選回今年的當作沒選過', async () => {
  const page = '#subscriptions', menu = '#histYearSel', year = () => String(parts(today)[0]), shown = () => el(menu).value;
  await open(page, () => { DB.history = [{ id: 'old', month: `${year()}-01`, amount: 700 }]; });
  const first = year();
  assert.equal(shown(), first);
  turn(0); await again(page);
  assert.equal(shown(), year());
  await choose(menu, first); await again(page);
  assert.equal(shown(), first, '他選過的');
  DB.history.push({ id: 'this', month: `${year()}-01`, amount: 700 }); await again(page);   // 有紀錄，過了年還選得到這一年
  await choose(menu, year());
  turn(0); await again(page);
  assert.equal(shown(), year(), '選回今年的');
  await choose(menu, first);
  const last = year();
  turn(0);   // 又過了年，畫面還是去年畫的
  await choose(menu, last);
  assert.equal(shown(), last, '剛過完的那一年也選得到');
  DB.history = []; await again(page);
  assert.deepEqual([shown(), all(`${menu} option`).map(each => each.value)], [last, [last, year()]], '紀錄都沒有了，他選的照樣留著');
});

test('訂閱歷史圖選了年份、還在讀的時候按表頭排序，清單卻讀不到：那一塊已經不在畫面上，後來讀到沒讀到都不算選過，也不退他選的那一年', async () => {
  const page = '#subscriptions', menu = '#histYearSel', year = () => String(parts(today)[0]), before = (/** @type {number} */ n) => String(Number(year()) - n), amount = (/** @type {string} */ y) => 700 + Number(y) % 100;
  /** 選單、標題、合計。 */
  const shown = () => [el(menu)?.value, text('#historySection .card h3'), text('#historySection .stat')], at = (/** @type {string} */ y) => [y, `${y} 年訂閱費合計`, `${amount(y)} 元`];
  for (const lost of [false, true]) for (const seen of [false, true]) for (const end of ['清單還在', '按重新載入', '走開再回來', '過了年再回來']) {
    const why = `歷史紀錄${lost ? '沒讀到' : '讀到了'}，${seen ? '之前選過、看過別的一年' : '沒有選過'}，${end}`;
    await open(page, () => { DB.history = [-1, 0, 1, 2].map(n => ({ id: `y${n}`, month: `${before(n)}-01`, amount: amount(before(n)) })); });
    await choose(menu, year());   // 前一次選過別的
    const old = seen ? before(2) : '', picked = before(1);
    if (seen) await choose(menu, old);
    if (lost) broken.add('GET /history'); const go = hold('GET /history');
    await choose(menu, picked); broken.clear();
    if (end === '清單還在') {
      await go();
      assert.deepEqual(shown(), at(lost ? old || year() : picked), why);
      await again(page);
      assert.deepEqual(shown(), at(lost ? old || year() : picked), `${why}：走開再回來`);
      continue;
    }
    broken.add('GET /subscriptions'); el('.subscriptions-page th.sortable').click(); await settle(); broken.clear();
    assert.deepEqual([Boolean(el('#retrySubscriptions')), el(menu)], [true, null], `${why}：前提`);
    await go();
    if (end === '按重新載入') { el('#retrySubscriptions').click(); await settle(); }
    else { if (end === '過了年再回來') turn(0); await again(page); }
    assert.deepEqual(shown(), at(end === '按重新載入' ? picked : old || year()), why);
  }
  await choose(menu, year()); delete DB.history;
});

test('訂閱歷史圖選了年份卻沒讀成：選單回到底下數字的那一年，不算選過，還沒讀回來就走開也一樣；選過的未來那一年到了，之後照樣跟著走', async () => {
  const page = '#subscriptions', menu = '#histYearSel', year = () => String(parts(today)[0]), shown = () => [el(menu).value, text('#historySection .card h3')], both = (/** @type {string} */ y) => [y, `${y} 年訂閱費合計`];
  await open(page, () => { DB.history = [-1, 0, 1].map(n => ({ id: `y${n}`, month: `${Number(year()) + n}-01`, amount: 700 })); });
  await choose(menu, year());   // 前一題選過別的
  const first = year(), before = String(Number(first) - 1), next = String(Number(first) + 1);
  broken.add('GET /history');
  await choose(menu, before);
  assert.deepEqual(shown(), both(first), '沒讀成');
  broken.clear(); app.router(); await settle();
  assert.deepEqual(shown(), both(first), '沒讀成，沒走開再讀一次');
  for (const [why, lost, back] of GONE) {
    if (lost) broken.add('GET /history'); else broken.clear();
    const go = hold('GET /history');
    await choose(menu, before); broken.clear(); await visit('#manual'); if (back) await visit(page); await go();
    if (!back) await visit(page);
    assert.deepEqual(shown(), both(first), why);
  }
  // 選了、還沒讀回來，同一頁又整個重畫，那一次連訂閱都讀不到：走開了就不算；留在這一頁按重新載入，看到的是他選的那一年
  for (const stay of [false, true]) {
    const go = hold('GET /history');
    await choose(menu, before); broken.add('GET /subscriptions'); app.router(); await settle(); broken.clear(); await go();
    assert.ok(el('#retrySubscriptions'), '前提：這一頁說讀不到');
    if (stay) { el('#retrySubscriptions').click(); await settle(); } else await again(page);
    assert.deepEqual(shown(), both(stay ? before : first), stay ? '按重新載入' : '走開再回來');
  }
  await choose(menu, first);
  // 選了、還沒讀回來，背景又重畫一次：前一次讀不到，後一次讀到了，他選的要算數
  broken.add('GET /history'); const early = hold('GET /history');
  await choose(menu, before); broken.clear();
  const late = hold('GET /history'); el('#historySection [data-edit]').click(); send('#modalForm'); await settle(); await early(); await late();
  assert.deepEqual(shown(), both(before), '後面那一次讀到了');
  // 換成整頁又重畫，還在讀訂閱清單的時候，前一次才知道讀不到：他選的一樣算數
  await choose(menu, first);
  { broken.add('GET /history'); const old = hold('GET /history');
    await choose(menu, before); broken.clear();
    const list = hold('GET /subscriptions'); app.router(); await settle(); await old(); await list();
    assert.deepEqual(shown(), both(before), '整頁又重畫'); }
  await choose(menu, next);
  assert.deepEqual(shown(), both(next), '選了還沒到的那一年');
  turn(0); await again(page);
  assert.deepEqual([year(), ...shown()], [next, ...both(next)], '那一年到了');
  turn(0); await again(page);
  assert.deepEqual(shown(), both(year()), '再過一年，照樣跟著走');
});

test('過了年還停在訂閱追蹤：在歷史圖上修正、刪除一筆，留在正在看的那一年', async () => {
  const page = '#subscriptions', menu = '#histYearSel', year = () => String(parts(today)[0]);
  await open(page, () => { DB.history = [{ id: 'this', month: `${year()}-01`, amount: 700 }]; });
  await choose(menu, year());   // 前一題選過別的
  await again(page);
  const first = year();
  assert.equal(el(menu).value, first);
  turn(0);
  el('#historySection [data-edit]').click(); el('#f_amount').value = '777';
  el('#modalForm').requestSubmit(); await settle();
  assert.deepEqual([el(menu).value, DB.history[0].amount], [first, 777]);
  // 刪掉的是那一年最後一筆：清單裡已經沒有那一年，還是留著
  await remove('#historySection [data-del]');
  assert.deepEqual([asked('DELETE /history/this'), DB.history, el(menu).value, all('#historySection [data-del]').length], [1, [], first, 0]);
  await again(page);
  assert.equal(el(menu).value, year(), '走開再回來');
  // 選的剛好是今年，或選了去年、沒讀成退了回來：過了年在這一頁上又重讀過，還是不算選過
  for (const lost of [false, true]) {
    DB.history = [{ id: 'old', month: `${first}-01`, amount: 700 }]; await again(page);
    if (lost) broken.add('GET /history');
    await choose(menu, lost ? first : year()); broken.clear();
    turn(0); app.router(); await settle(); await again(page);
    assert.equal(el(menu).value, year(), lost ? '沒讀成的' : '選回今年的');
  }
});
