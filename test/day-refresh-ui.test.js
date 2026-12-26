// @ts-check
// 分頁開過夜、或隔一小時以上再回來：真的 app.js 跑在假時鐘上，看每一頁、每一個開著的視窗有沒有換成新的數字，他正在做的事有沒有被打斷。
// 做法：jsdom 給全域，日期與「每分鐘看一次」的計時器是假的；假櫃檯拿一份記憶體帳本，/summary 用真的 buildSummary＋buildOverview 算。不可與別的考題合檔。
// 什麼時候要更新、照什麼順序，在 test/day-refresh.test.js；焦點與打到一半的字怎麼放回去，在 test/hold-place.test.js。
// 守不到：真瀏覽器的排版、拖拉桿的手感、電腦睡醒時送哪些事件。
/* global document, window, location */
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
let today = 1;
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
    snapshots: [{ month: past(1, 28).slice(0, 7), date: past(1, 28), netWorth: 900_000 }], dailyValues: [], assetTargets: [{ class: '股票', targetPct: 60 }, { class: '現金', targetPct: 40 }],
  };
};
const DB = ledger();
/** 線上現在的股價；null＝抓不到。 @type {number|null} */ let price = 1000;
/** 打到假櫃檯的每一個請求。 @type {string[]} */ let calls = [];
/** @type {{ call: string, body: any }[]} */ let writes = [];
/** 這幾個請求回失敗。 @type {Set<string>} */ const broken = new Set();
/** 這幾個請求先扣著，放行才回。 @type {Map<string, Promise<void>[]>} */ const holding = new Map();
/** 下一次問這個就先扣著；叫回傳的那一個才放行，回來時畫面也處理完了。 @param {string} call */
const hold = call => { /** @type {() => void} */ let go = () => {}; const wait = new Promise(r => { go = () => r(undefined); }); holding.set(call, [...(holding.get(call) ?? []), /** @type {Promise<void>} */ (wait)]); return async () => { go(); await settle(); }; };
/** 今天才冒出來的提醒。 @type {string[]} */ let fresh = [];
/** 每日備份的結果。 @type {any} */ let backup = {};

/** @param {string} call @param {any} body @param {URLSearchParams} query @returns {any} */
function answer(call, body, query) {
  const [method, path] = call.split(' '), name = path.split('/')[1], id = path.split('/')[2];
  if (call === 'POST /quotes/refresh-auto') {
    if (price === null) return { refreshed: false, updated: 0, reason: 'no-data' };
    DB.holdings[0].price = price; DB.settings.quotesLastAt = new Date().toISOString();
    return { refreshed: true, updated: 1, skipped: 0 };
  }
  if (call === 'POST /snapshot/auto') {
    const subsRolled = DB.subscriptions.flatMap((/** @type {any} */ sub) => { const to = rolledNextCharge(sub, ymd(today)); if (to) sub.nextCharge = to; return to ? [{ id: sub.id }] : []; });
    return { recorded: true, subsRolled };
  }
  if (path === '/summary') { const s = buildSummary(DB); return { ...s, overview: buildOverview(DB, s.reminders) }; }
  if (path === '/monthly-review') return buildMonthlyReview(DB, query.get('month') ?? '');
  if (path === '/insights') return { seenAt: new Date().toISOString(), calm: true, reminders: { new: fresh.map(key => ({ key })), ongoing: [], cleared: [] }, tierChanges: [] };
  if (path === '/backup/daily') return backup;
  if (path === '/db') return DB;
  if (path === '/settings') return method === 'PUT' ? Object.assign(DB.settings, body) : DB.settings;
  if (method === 'PUT' && id) return Object.assign(DB[name].find((/** @type {any} */ each) => each.id === id), body);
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
  Object.defineProperty(globalThis, 'Chart', { configurable: true, writable: true, value: class { destroy() {} } });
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
  shut(); broken.clear(); holding.clear(); fresh = [];
  const { quotesLastAt } = DB.settings;
  Object.assign(DB, ledger()); Object.assign(DB.settings, { quotesLastAt }); price = 1000;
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
/** 總覽與資產配置最上面那幾張卡。 */
const top = () => text('.ov-top');
const dialog = () => el('#modal-root .modal');
const heading = () => text('#modal-root h2');
/** 按下去、放開；放開之後的 click 由考題自己送。 @param {EventTarget} at @param {string} type */
const pointer = (at, type) => at.dispatchEvent(new window.MouseEvent(type, { bubbles: true }));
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
  assert.match(text('#bootStatusBlock'), new RegExp(`檢查（${ymd(today)}）.*✓更新報價${short(today)} 09:00 已更新`));
  assert.deepEqual([el('#bootStatusBlock details').open, toasts()], [true, []]);
  calls = [];
  await back();
  assert.deepEqual(calls, [], '剛更新過，再切回來不用再做一遍');
  await later(1000);
  assert.match(top(), /^總資產173萬/);
  assert.match(text('#bootStatusBlock'), new RegExp(`✓更新報價${short(today)} 10:01 已更新`), '同一天再更新一次，寫的時間也是新的');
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

test('抓不到新的股價：總覽和資產配置的日期旁邊寫是哪一天的，記錄快照時也說；抓到了就不寫', async () => {
  await open('#dashboard');
  const then = `報價 ${short(today)}`;
  night(null); await back();
  const said = new RegExp(`^總資產173萬${short(today)}・${then} `);
  assert.match(top(), said);
  await visit('#assets');
  assert.match(top(), said);
  el('#snapshotBtn').click(); await settle();
  assert.deepEqual(toasts(), [`已記錄本月淨資產快照 📸（${then}）`]);
  price = 700; mock.timers.setTime(Date.now() + 11 * 60_000); await back();
  assert.match(top(), new RegExp(`^總資產143萬${slashed(today)}（.） `));
});

/** 別的分頁在這段時間記了帳：每一個視窗的數字都會變。 */
const elsewhere = () => {
  DB.accounts[0].balance += 70_000; DB.accounts[1].balance += 7_000; DB.accounts[2].balance -= 70_000;
  DB.transactions[4].amount += 7_000; DB.subscriptions[0].amount += 77;
};
/** 開著的視窗換過之後，要跟關掉重開看到的一樣。 @param {string} sel 按哪一顆開的 */
async function follows(sel) {
  el(sel).click(); await settle();
  const was = text('#modal-root'), box = dialog();
  assert.ok(box, `${sel} 要打得開`);
  elsewhere(); await later(price === 1000 ? 770 : 1000);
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

test('視窗裡選好的留著：還款金額、跌幅、每月支出、上限、月均或全年、點開的明細', async () => {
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
});

test('資產配置的視窗：金額變了、排的順序也換了，點開的還是同一類，淡掉的效果照滑鼠停著的那一列', async () => {
  night(1000); await open('#dashboard');
  el('#view [data-ov="alloc"]').click();
  const rows = () => all('#modal-root [data-act="pick"]').map(row => text(`#modal-root [data-pick="${row.dataset.pick}"] > span`));
  const row = (/** @type {string} */ name) => all('#modal-root [data-act="pick"]')[rows().indexOf(name)];
  const [first, second] = rows();
  assert.deepEqual([first, second], ['股票', '現金']);
  row('現金').click();
  row('現金').dispatchEvent(Object.assign(new window.MouseEvent('pointermove', { bubbles: true }), { pointerType: 'mouse' }));
  const lit = () => [text('#modal-root [data-k="wheel-name"]'), ...all('#modal-root [data-act="pick"]').map(each => each.classList.contains('fd-fade'))];
  assert.deepEqual(lit(), ['現金', true, false]);
  await later(170);
  assert.deepEqual(rows(), ['現金', '股票'], '前提：順序換了');
  assert.match(text('#fd-mix-detail'), /^現金明細甲銀行/);
  assert.deepEqual([row('現金').getAttribute('aria-expanded'), row('股票').getAttribute('aria-expanded')], ['true', 'false']);
  assert.deepEqual(lit(), ['股票', true, false], '滑鼠停在第二列，第二列換成了股票');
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
  }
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

test('存好了分類、視窗自己卻沒讀到新的數字：後面那一頁讀到之後，不再請他重新整理', async () => {
  night(1000); await open('#dashboard');
  el('#view [data-ov="flow"]').click();
  el('#modal-root [data-go="edit"]').click();
  el('#modal-root [data-act="choice"][data-id="in2"][data-once="true"]').click();
  hold('GET /summary')();   // 存之前核對的那一次
  el('#modal-root [data-act="save"]').click();
  broken.add('GET /summary');
  await settle();
  assert.match(text('#modal-root'), /已經存好 1 筆，但數字沒有更新，請重新整理頁面。/);
  broken.clear();
  await later(770);
  assert.doesNotMatch(text('#modal-root'), /請重新整理/);
  assert.match(text('#modal-root'), /已更新 1 筆的分類。/);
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

test('視窗開著的時候後面那一頁重畫過：關掉之後，焦點回到新畫好的同一顆', async () => {
  night(1000);
  for (const [hash, sel] of [['#dashboard', '#view [data-ov="cash"]'], ['#dashboard', '[data-rb-open="track"]'], ['#assets', '#view [data-ov="source"]']]) {
    await open(hash);
    const button = el(sel);
    button.focus(); button.click();
    await later(770);
    assert.ok(!button.isConnected && dialog(), `前提：${sel} 重畫過，視窗還開著`);
    shut(); await settle();
    assert.ok(document.activeElement === el(sel), sel);
  }
});

test('背景重畫之後，焦點還在同一顆；訂閱追蹤重讀的時候，舊的那一頁照樣看得到', async () => {
  for (const [hash, sel] of [['#dashboard', '#view [data-ov="cash"]'], ['#subscriptions', '[data-edit="s1"]'], ['#cards', '[data-edit="c1"]'], ['#insurance', '[data-edit="p1"]']]) {
    await open(hash);
    const button = el(sel), go = hash === '#subscriptions' ? hold('GET /subscriptions') : null;
    button.focus();
    night(770); await back();
    if (go) { assert.ok(button.isConnected, '不換成「讀取中」'); await go(); }
    assert.ok(!button.isConnected && document.activeElement === el(sel), hash);
  }
});

test('別頁的數字不跟著股價或日期變：背景照樣更新，那一頁不重畫，填到一半的不會被打斷', async () => {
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

test('隔天直接按「記錄本月快照」：先抓股價再記；記好之前不能再按', async () => {
  await open('#dashboard');
  night(700);
  const go = hold('POST /quotes/refresh-auto'), button = el('#snapshotBtn');
  button.click(); await settle();
  assert.deepEqual([toasts(), button.disabled, asked('POST /snapshot')], [['先抓最新的股價，抓好就記錄。'], true, 0]);
  await go();
  assert.ok(calls.indexOf('POST /snapshot') > calls.indexOf('POST /snapshot/auto'));
  assert.deepEqual([asked('POST /snapshot'), toasts().at(-1), button.disabled], [1, '已記錄本月淨資產快照 📸', false]);
  assert.match(top(), /總資產143萬/);
  button.click(); await settle();
  assert.deepEqual([asked('POST /quotes/refresh-auto'), asked('POST /snapshot')], [1, 2], '剛更新過的直接記');
});

test('兩次重畫同時在路上：先問的比較晚回來，不管回的是舊的數字還是失敗，都不可以蓋掉畫好的那一頁', async () => {
  night(1000);
  for (const hash of ['#dashboard', '#assets', '#ib']) for (const fails of [false, true]) {
    await open('#settings');
    const old = hold('GET /summary');
    if (fails) broken.add('GET /summary');
    await visit(hash);
    broken.clear();
    await later(770);
    const now = text('#view');
    assert.match(now, hash === '#ib' ? /總市值 ?77 萬/ : /總資產 ?150 ?萬/, hash);
    await old();
    assert.equal(text('#view'), now, `${hash}${fails ? '：晚到的是失敗' : ''}`);
  }
});

test('背景更新完重畫失敗：舊的那一頁留著、不跳提示；還停在載入中的就說載入失敗', async () => {
  night(1000);
  for (const hash of ['#dashboard', '#assets', '#ib']) {
    await open(hash);
    const page = el('#view').firstElementChild;
    broken.add('GET /summary');
    await later(770);
    assert.deepEqual([asked('GET /summary'), el('#view').firstElementChild === page, toasts()], [1, true, []], hash);
    const never = hold('GET /summary');
    await visit('#settings'); await visit(hash);
    assert.equal(text('#view'), '載入中…');
    await later(1000);
    assert.match(text('#view'), /^載入失敗：合成的失敗/, hash);
    await never();
  }
});

test('續費日往後推之前就開著的編輯窗：只改金額，存好之後日期還是推過的那一天；自己改了日期就照他的', async () => {
  await open('#subscriptions', () => { DB.subscriptions[0].nextCharge = ymd(today); });
  const sub = DB.subscriptions[0], save = async () => { send('#modalForm'); await settle(); };
  el('[data-edit="s1"]').click();
  assert.equal(el('#f_whenDate').value, ymd(today));
  night(1000); await back();
  const next = sub.nextCharge;
  assert.ok(next > ymd(today), '前提：背景已經往後推了');
  el('#f_amount').value = '777';
  await save();
  assert.deepEqual([sub.amount, sub.nextCharge], [777, next]);
  assert.match(text('#view'), /777 元/, '訂閱追蹤那一頁也跟著重畫');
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
  assert.equal(asked('GET /insights'), 2);
});
