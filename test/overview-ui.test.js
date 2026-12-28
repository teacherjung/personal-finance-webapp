// @ts-check
// 總覽的說明視窗接在真的頁面上：點得開、一層層往下點再退回來、拉桿會算；調整收支分類先留草稿、按儲存才寫入，存好之後視窗跟總覽的數字都換成後端重算過的。
// 做法：jsdom 載入整張 app.js，假櫃檯拿一份記憶體帳本、用真的 buildSummary＋buildOverview 算 /summary。不可與別的考題合檔。
// 守不到：真瀏覽器的排版與顏色；真的資料庫（PUT /transactions 的規則在 test/one-off.test.js）。
/* global document, location */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildMonthlyReview, buildSummary } from '../lib/derive.js';
import { fixMonths, wrongMonths } from '../lib/month-records.js';
import { ownTransfers, setOwnAnswer } from '../lib/own-transfers.js';
import { buildOverview } from '../lib/overview.js';

const now = new Date();
const monthsAgo = (/** @type {number} */ n) => { const d = new Date(now.getFullYear(), now.getMonth() - n, 10); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-10`; };
const date = monthsAgo(1);
/** @type {any} */
const DB = { settings: { usdTwd: 30 }, holdings: [], cards: [], insurance: [], subscriptions: [], snapshots: [],
  accounts: [{ name: '甲銀行', type: 'cash', class: '現金', balance: 600_000 }, { name: '自住', type: 'property', class: '房產', balance: 100_000 }, { name: '房貸', type: 'liability', class: '房貸', balance: -200_000 }],
  transactions: [...[2, 3, 4].map(n => ({ id: `old${n}`, date: monthsAgo(n), type: 'income', amount: 80_000, summary: '薪水' })), { id: 'pay', date, type: 'income', amount: 80_000, summary: '薪水' }, { id: 'car', date, type: 'income', amount: 500_000, summary: '賣車' }, { id: 'rent', date, type: 'expense', amount: 50_000, summary: '房租' }] };
/** 送出的標記；每一次都等 release 放行才回應。 @type {{ path: string, body: any, release: (status?: number, reply?: any) => void }[]} */
const puts = [];
/** 按「照清單改正」送出去的；等 release 放行才回應，帶字＝伺服器擋下來的原因；cut＝改好了，回應卻斷在路上。 @type {{ list: any, release: (error?: string) => void, cut: () => void }[]} */
const fixes = [];
/** 按「儲存答案」送出去的，放行與斷線同上。 @type {{ answers: any[], release: (error?: string) => void, cut: () => void }[]} */
const answered = [];
/** 設了就讓下一次 GET /summary 先算好、再等放行。 @type {Promise<void>[]} */
const holdSummary = [];
/** 消費回顧自己的帳本（不混進 DB，上面幾題的數字才不會跟著動）；hold 裡有東西就等它放行才回應。 */
const review = { db: /** @type {any} */ ({ transactions: [] }), fails: false, hold: /** @type {Promise<void>[]} */ ([]), asked: /** @type {string[]} */ ([]) };
let dailyFails = false, summaryFails = false, oldServer = false, autoFails = false, summaryReads = 0;
/** 請伺服器記下今天的次數；holdAuto 裡有東西就等它放行才回應。 */
let autos = 0;
/** @type {Promise<void>[]} */
const holdAuto = [];
/** @type {any} */ let app;
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 1)); };
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const text = (/** @type {string} */ sel) => String(el(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const flowCard = () => text('.ov-three > div:nth-child(3)');

async function start() {
  for (const t of DB.transactions) delete t.oneOff;
  puts.length = 0;
  if (!app) {
    const win = /** @type {any} */ (new JSDOM('<!doctype html><html><body><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div></body></html>', { url: 'http://localhost/#dashboard', pretendToBeVisual: true }).window);
    for (const k of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) {
      Object.defineProperty(globalThis, k, { value: k === 'window' ? win : win[k], configurable: true, writable: true });
    }
    Object.defineProperty(globalThis, 'matchMedia', { configurable: true, writable: true, value: () => ({ matches: false }) });
    Object.defineProperty(globalThis, 'Chart', { configurable: true, writable: true, value: class { destroy() {} } });
    const reply = (/** @type {any} */ body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {string} */ url, /** @type {any} */ init) => {
      const path = String(url).split('?')[0].replace('/api', '');
      if (path === '/summary') {
        summaryReads++;
        const s = buildSummary(DB), body = { ...s, overview: buildOverview(DB, s.reminders) }, hold = holdSummary.shift();   // 先算好：晚放行的那一份就是舊的
        if (hold) await hold;
        return summaryFails ? reply({ error: '合成的讀取失敗' }, 500) : reply(oldServer ? s : body);
      }
      if (path === '/snapshot/fix-months' && init?.method === 'POST') return new Promise((resolve, reject) => fixes.push({ list: JSON.parse(init.body).list, release: (error) => {
        const list = wrongMonths(DB, monthsAgo(0).slice(0, 7));
        if (!error) fixMonths(DB, monthsAgo(0).slice(0, 7));
        resolve(error ? reply({ error }, 409) : reply({ fixed: list.length }));
      }, cut: () => { fixMonths(DB, monthsAgo(0).slice(0, 7)); reject(new TypeError('Failed to fetch')); } }));
      if (path === '/own-transfers/answer' && init?.method === 'POST') return new Promise((resolve, reject) => {
        const { answers } = JSON.parse(init.body), write = () => {
          for (const { acct, own, rows } of answers) { setOwnAnswer(DB, acct, own); if (own) for (const row of rows) Object.assign(DB.transactions.find((/** @type {any} */ t) => t.id === row.id), { type: 'transfer', category: '內轉', subcategory: '內轉出' }); }
          return { moved: answers.filter((/** @type {any} */ a) => a.own).flatMap((/** @type {any} */ a) => a.rows).length, back: 0 };
        };
        answered.push({ answers, release: (error) => resolve(error ? reply({ error }, 409) : reply(write())), cut: () => { write(); reject(new TypeError('Failed to fetch')); } });
      });
      if (path === '/snapshot/auto') { autos++; await holdAuto.shift(); return autoFails ? reply({ error: '合成的失敗' }, 500) : reply({}); }
      if (path === '/monthly-review') {
        const month = new URL(url, 'http://localhost').searchParams.get('month') ?? '', body = buildMonthlyReview(review.db, month), fails = review.fails, hold = review.hold.shift();
        review.asked.push(month);
        if (hold) await hold;
        return fails ? reply({ error: '合成的讀取失敗' }, 500) : reply(body);
      }
      if (path === '/dailyValues') return dailyFails ? reply({ error: '合成的讀取失敗' }, 500) : reply([{ date: `${monthsAgo(0).slice(0, 8)}${String(now.getDate()).padStart(2, '0')}`, netWorth: 1_000_000 }]);
      if (init?.method === 'PUT' && path.startsWith('/transactions/')) {
        const body = JSON.parse(init.body), t = DB.transactions.find((/** @type {any} */ each) => path.endsWith(`/${each.id}`));
        return new Promise(resolve => puts.push({ path, body, release: (status = 200, other) => { if (status === 200 && !other) Object.assign(t, body); resolve(reply(other ?? { ...t }, status)); } }));
      }
      return reply(['/accounts', '/cards', '/transactions', '/subscriptions', '/history'].includes(path) ? [] : {});
    } });
    app = await import('../public/app.js');
    await app.bootSettled;
  } else {
    el('#modal-root .x-close')?.click();
    el('#toast-root').replaceChildren();
    location.hash = '#dashboard'; await app.router();
  }
  await settle();
}

/** 前月現金流→調整收支分類，把 id 那一筆點成日常或一次性（只是草稿）；那一筆在另一個頁籤就先換過去。 */
const classify = (/** @type {string} */ id, once = true) => {
  if (text('#modal-root h2') !== '調整收支分類') el('#modal-root [data-go="edit"]').click();
  const find = () => el(`#modal-root [data-act="choice"][data-id="${id}"][data-once="${once}"]`);
  if (!find()) el('#modal-root [data-act="tab"][aria-pressed="false"]').click();
  find().click();
};
/** 按儲存，等存之前核對的那一次讀完、第一筆送出去。 */
const save = async () => { el('#modal-root [data-act="save"]').click(); await settle(); };
const alert = () => text('#modal-root [role="alert"]');
/** 讓總覽在後面重畫的一種做法：把賣車換成另一種分類並存好。holdRedraw 在送出之後、放行之前才擋，擋到的就是存好後總覽重讀的那一次（存之前核對的那一次已經讀完）。 */
async function flipCar(holdRedraw = () => {}) {
  el('[data-ov="flow"]').click();
  el('#modal-root [data-go="edit"]').click();
  const flip = () => el('#modal-root [data-act="choice"][data-id="car"][aria-pressed="false"]').click(), sent = puts.length;
  flip(); await save();
  // 前一次重畫還沒回來時，總覽手上（也就是視窗拿到）的是舊的分類：存之前核對會擋下來、讀回最新的，照最新的再換一次
  if (puts.length === sent) { assert.match(alert(), /帳本在這段時間有變動/); flip(); await save(); }
  holdRedraw();
  puts.at(-1)?.release(); await settle();
  el('#modal-root .x-close').click();
}

test('每一個可以點的字都開得出自己的視窗，按叉關得掉；從視窗去別頁會把視窗關掉', async () => {
  await start();
  const keys = [...document.querySelectorAll('.ov [data-ov]')].map(n => /** @type {HTMLElement} */ (n).dataset.ov);
  assert.deepEqual([...new Set(keys)].sort(), ['alloc', 'assets', 'cash', 'change', 'debt', 'flow', 'holdings', 'leverage', 'months', 'net', 'pay', 'subs']);
  for (const key of keys) {
    const entry = el(`[data-ov="${key}"]`);
    entry.focus(); entry.click();
    assert.equal(text('#modal-root h2'), ({ months: '可支應生活', holdings: '投資組合', subs: '固定訂閱' })[key] ?? entry.textContent, '標題就是點的那個字');
    if (key === 'months') assert.ok(el('#modal-root h2 svg.ic') && text('#modal-root .oi-value'), '可支應生活：參考包沒有這一個，還是原本的說明視窗');
    else assert.ok(el('#modal-root .modal.fd .fd-symbol svg.ic') && text('#modal-root .fd-screen'), `${key}：新的說明視窗，標題前面有圖示`);
    el('#modal-root .x-close').click();
    await settle();
    assert.equal(text('#modal-root'), '');
    assert.equal(document.activeElement, entry, '焦點回到剛剛點的字');
  }
  el('[data-ov="months"]').click();
  el('#modal-root a[href^="#"]').click();
  assert.equal(text('#modal-root'), '');
  await settle();
});

test('一層一層往下點、按 Esc 一層一層退回來，焦點回到按的那一顆；最上層再按才關窗', async () => {
  await start();
  const card = el('[data-ov="assets"]');
  card.focus(); card.click();
  for (const [go, title] of [['alloc', '資產配置']]) { el(`#modal-root [data-go="${go}"]`).click(); assert.equal(text('#modal-root h2'), title); }
  assert.equal(document.activeElement, el('#modal-root [data-act="back"]'), '換畫面後焦點在返回');
  const esc = () => document.activeElement?.dispatchEvent(new globalThis.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  esc();
  assert.deepEqual([text('#modal-root h2'), document.activeElement === el('#modal-root [data-go="alloc"]')], ['總資產', true]);
  esc();
  await settle();
  assert.deepEqual([text('#modal-root'), document.activeElement === card], ['', true]);
});

test('拉桿、點圖例、外幣開關：只在視窗裡試算，什麼都不存；重畫之後焦點還在同一顆', async () => {
  await start();
  el('[data-ov="net"]').click();
  const pay = el('#fd-pay');
  pay.value = pay.max;
  pay.dispatchEvent(new globalThis.Event('input', { bubbles: true }));
  assert.equal(text('#modal-root [data-k="paid"]'), '20 萬', '最多還到沒有負債');
  assert.deepEqual([...document.querySelectorAll('#modal-root .fd-matrix td[data-k]')].map(td => String(td.textContent).replace(/\s+/g, ' ').trim()), ['50 萬', '0 元', '50 萬'], '還清後：資產、負債一起少 20 萬，淨資產不變');
  assert.deepEqual([text('#modal-root [data-k="net-share"]'), text('#modal-root [data-k="debt-share"]'), el('#modal-root [data-k="debt-bar"]').hidden], ['100%', '0%', true]);
  el('#modal-root .x-close').click();
  el('[data-ov="alloc"]').click();
  const cash = () => el('#modal-root [data-act="pick"][data-pick="0"]');
  assert.match(text('#modal-root .fd-legend, #modal-root [data-pick="0"]'), /現金/, '前提：金額最多的排第一');
  cash().focus(); cash().click();
  assert.match(text('#modal-root .fd-screen'), /甲銀行60 萬/);
  assert.equal(document.activeElement, cash());
  cash().click();
  assert.doesNotMatch(text('#modal-root .fd-screen'), /甲銀行/, '再點一次收起來');
  el('#modal-root .x-close').click();

  const usd = { name: '美元', type: 'cash', class: '現金', currency: 'USD', balance: 10_000 };
  DB.accounts.push(usd);
  await start();
  el('[data-ov="months"]').click();
  const foreign = () => [text('#modal-root .oi-value'), el('#modal-root [data-toggle="foreign"]').getAttribute('aria-checked')];
  assert.deepEqual(foreign(), ['6年', 'true']);
  el('#modal-root [data-toggle="foreign"]').click();
  assert.deepEqual(foreign(), ['4年', 'false']);
  el('#modal-root [data-toggle="foreign"]').click();
  assert.deepEqual(foreign(), ['6年', 'true']);
  DB.accounts.splice(DB.accounts.indexOf(usd), 1);
  assert.equal(puts.length, 0);
});

test('視窗裡其他會動的按鈕：訂閱換月年、展開現金、改試算上限、點圓環那一段、分類清單翻頁；都只在視窗裡變、焦點留在按的那一顆，什麼都不存', async () => {
  const added = /** @type {Record<string, any[]>} */ ({
    subscriptions: [{ id: 'sub-m', name: '影音', amount: 300, cycle: 'monthly', since: '2026-01' }, { id: 'sub-y', name: '雲端', amount: 1200, cycle: 'yearly', since: '2026-01' }],
    accounts: [{ name: 'IBKR', type: 'cash', ibCashCur: 'USD', currency: 'USD', balance: -10_000 }],
    holdings: [{ symbol: 'VT', name: '全球', currency: 'USD', price: 100, quantity: 1000, avgCost: 90, source: 'ib' }],
    transactions: Array.from({ length: 4 }, (_, i) => ({ id: `extra${i}`, date, type: 'expense', amount: 1000 + i, summary: `雜支${i}` })),
  });
  for (const [key, list] of Object.entries(added)) DB[key].push(...list);
  try {
    await start();
    const screenText = () => text('#modal-root .fd-screen');
    const focusOn = (/** @type {string} */ key) => document.activeElement === el(`#modal-root [data-focus="${key}"]`);
    const closeLabel = () => el('#modal-root .x-close').getAttribute('aria-label');

    el('[data-ov="subs"]').click();
    assert.match(screenText(), /400 元／月/, '前提：先看每月平均');
    el('#modal-root [data-act="year"][data-year="true"]').click();
    assert.match(screenText(), /4,800 元／年.*全年費用/);
    assert.deepEqual([el('#modal-root [data-act="year"][data-year="true"]').getAttribute('aria-pressed'), focusOn('year-true')], ['true', true], '換成全年，焦點還在全年那一顆');
    el('#modal-root .x-close').click();

    el('[data-ov="cash"]').click();
    const local = () => el('#modal-root [data-act="open"][data-open="local"]');
    assert.deepEqual([local().getAttribute('aria-expanded'), el('#fd-local-detail').hidden], ['false', true]);
    local().click();
    assert.deepEqual([local().getAttribute('aria-expanded'), el('#fd-local-detail').hidden, focusOn('open-local')], ['true', false, true], '點了展開台幣帳戶');
    assert.match(text('#fd-local-detail'), /甲銀行/);
    el('#modal-root .x-close').click();

    el('[data-ov="leverage"]').click();
    const cap = () => text('#modal-root .fd-limit strong'), submit = () => el('#fd-setlimit').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(cap(), '1.30×', '前提：沒設過就是預設上限');
    el('#modal-root [data-act="limit"]').click();
    assert.deepEqual([el('#fd-setlimit').hidden, document.activeElement === el('#fd-cap'), closeLabel()], [false, true, '返回上一層'], '打開試算上限：焦點在欄位，× 是返回');
    el('#fd-cap').value = '0.5';
    submit();
    assert.deepEqual([el('#fd-setlimit').hidden, cap()], [false, '1.30×'], '不合理的上限不收');
    el('#fd-cap').value = '2';
    submit();
    assert.deepEqual([el('#fd-setlimit').hidden, cap(), focusOn('limit'), closeLabel()], [true, '2.00×', true, '關閉跳窗'], '套用之後照新上限算，焦點回到自訂上限');
    el('#modal-root .x-close').click();

    el('[data-ov="alloc"]').click();
    const wheel = el('#modal-root .fd-wheel'), at = (/** @type {number} */ x, /** @type {number} */ y) => wheel.dispatchEvent(new globalThis.window.MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
    const stocks = () => el('#modal-root [data-act="pick"][data-pick="0"]');
    assert.match(stocks().textContent, /股票/, '前提：金額最多的是股票');
    wheel.getBoundingClientRect = () => /** @type {DOMRect} */ ({ left: 0, top: 0, width: 100, height: 100 });
    const closed = screenText();
    at(50, 50);
    assert.equal(screenText(), closed, '點中間的洞什麼都不開');
    at(55, 5);   // 正上方偏右一點：圓環上第一段
    assert.notEqual(screenText(), closed, '點圓環那一段＝點那一類，展開明細');
    assert.match(screenText(), /全球|VT/);
    el('#modal-root .x-close').click();

    el('[data-ov="flow"]').click();
    el('#modal-root [data-act="go"][data-go="edit"]').click();
    assert.equal(closeLabel(), '返回上一層', '編輯分類時按 × 是退一層');
    const expense = () => el('#modal-root [data-act="tab"][data-side="false"]');
    if (expense().getAttribute('aria-pressed') !== 'true') expense().click();
    const paging = () => text('#modal-root .fd-paging span');
    assert.equal(paging(), '1 / 2 頁', '前提：支出 5 筆，一頁 4 筆');
    el('#modal-root [data-act="page"][data-dir="1"]').click();
    assert.equal(paging(), '2 / 2 頁');
    assert.match(text('#modal-root .fd-items'), /雜支0/, '翻到第二頁看到最小的那一筆');
    const box = el('#modal-root .modal');
    assert.equal(document.activeElement, box, '「下一頁」翻到底不能按了：焦點留在視窗上，不掉到頁面後面');
    const escape = () => document.activeElement?.dispatchEvent(new globalThis.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    escape();
    assert.equal(text('#modal-root h2'), '前月現金流', '這時按 Esc 退一層，不是整窗關掉');
    el('#modal-root .x-close').click();

    // 點了窗裡的字，焦點掉回頁面（body）：Esc 還是退一層，退到最上層再按才關
    el('[data-ov="subs"]').click();
    el('#modal-root [data-act="go"][data-go="tracking"]').click();
    assert.equal(text('#modal-root h2'), '訂閱追蹤');
    /** @type {any} */ (document.activeElement).blur();
    assert.equal(document.activeElement, document.body, '前提：焦點在 body');
    escape();
    assert.equal(text('#modal-root h2'), '固定訂閱', '子畫面退回上一層');
    /** @type {any} */ (document.activeElement).blur();
    escape();
    assert.equal(text('#modal-root'), '', '最上層再按 Esc 才關');
  } finally {
    for (const [key, list] of Object.entries(added)) for (const each of list) DB[key].splice(DB[key].indexOf(each), 1);
  }
  assert.equal(puts.length, 0, '什麼都沒存');
});

test('調整收支分類：點了只是草稿，按儲存才送；連點只送一次；存好才換數字，回到前月現金流、後面的總覽一起變；再改回來也一樣', async () => {
  await start();
  assert.match(flowCard(), /前月現金流\+53萬/);
  el('[data-ov="flow"]').click();
  await settle();   // 開窗後焦點先落在視窗本身，等它落完
  el('#modal-root [data-go="edit"]').click();
  assert.match(text('#modal-root .fd-items'), /賣車 比平常大很多\+500,000 元/);
  classify('car');
  assert.equal(puts.length, 0, '點了只是草稿');
  assert.match(text('#modal-root .fd-draft'), /\+30,000 元調整 1 筆 · 淨額 −500,000 元/);
  el('#modal-root [data-act="save"]').click();
  el('#modal-root [data-act="save"]').click();
  await settle();
  assert.deepEqual(puts.map(p => [p.path, p.body]), [['/transactions/car', { oneOff: true }]], '還沒回來之前連點只送一次');
  assert.deepEqual([text('#modal-root h2'), text('#modal-root [data-act="save"]')], ['調整收支分類', '儲存中…'], '還沒存好不離開');
  assert.match(flowCard(), /\+53萬/, '還沒存好不先改數字');
  puts[0].release();
  await settle();
  assert.equal(text('#modal-root h2'), '前月現金流');
  assert.match(text('#modal-root .fd-amount'), /^\+30,000 元$/);
  assert.match(text('#modal-root .fd-excluded'), /未計入的一次性收支 · 1 筆\+500,000 元/);
  assert.match(text('#modal-root .fd-screen'), /已更新 1 筆的分類。/);
  assert.equal(document.activeElement, el('#modal-root [data-go="edit"]'), '焦點回到調整收支分類');
  assert.match(flowCard(), /前月現金流\+3\.0萬/);
  classify('car', false);
  await save();
  puts[1].release();
  await settle();
  assert.deepEqual(puts[1].body, { oneOff: false });
  assert.match(text('#modal-root .fd-amount'), /^\+530,000 元$/);
  assert.match(flowCard(), /\+53萬/);
});

test('走勢圖停在使用者選的月份：調整分類存好、總覽在後面重畫，還是那個月，數字與不含幾筆一起換', async () => {
  await start();
  const trend = () => /** @type {any} */ (document.querySelector('[data-trend="flow"]')), menu = () => trend().querySelector('select');
  const month = (/** @type {number} */ n) => `${monthsAgo(n).slice(0, 4)} 年 ${Number(monthsAgo(n).slice(5, 7))} 月`, shown = () => [text('[data-trend="flow"] .ov-trend-when'), text('[data-trend="flow"] .ov-trend-stats > div:nth-child(2)'), text('[data-trend="flow"] .ov-trend-foot span')];
  assert.deepEqual(shown(), [month(1), '收入58萬', '銀行收支帳本'], '前提：一開始停在前月');
  menu().value = [...menu().options].find(o => o.textContent === month(3)).value;
  menu().dispatchEvent(new globalThis.window.Event('change'));
  assert.deepEqual(shown(), [month(3), '收入8.0萬', '銀行收支帳本']);
  const before = trend();
  el('[data-ov="flow"]').click();
  classify('car');
  await save();
  puts[0].release();
  await settle();
  assert.notEqual(trend(), before, '前提：總覽真的重畫過');
  assert.deepEqual(shown(), [month(3), '收入8.0萬', '銀行收支帳本・不含一次性 1 筆']);
});

test('淨資產走勢的時間區間：總覽在後面重畫還是同一段；每天的紀錄讀不到時，總覽照樣打得開、可以再試一次', async () => {
  await start();
  const shown = () => [el('[data-trend="worth"] [aria-pressed="true"]')?.dataset.range, text('[data-trend="worth"] .ov-trend-stats > div')];
  el('[data-range="1w"]').click();
  const before = el('[data-trend="worth"]'), want = ['1w', `${now.getMonth() + 1}/${now.getDate()} 淨資產50萬`];   // 假櫃檯的每日紀錄停在 100 萬：開機那一步還沒改寫今天的，畫面要跟上面的淨資產一樣
  assert.deepEqual(shown(), want);
  el('[data-ov="flow"]').click();
  classify('car');
  await save();
  puts[0].release();
  await settle();
  assert.notEqual(el('[data-trend="worth"]'), before, '前提：總覽真的重畫過');
  assert.deepEqual(shown(), want);
  el('#modal-root .x-close').click();
  dailyFails = true;
  try {
    await app.router(); await settle();   // 開機更新完也是這樣整頁重畫
    assert.deepEqual([shown()[0], text('[data-trend="worth"] .ov-trend-plot')], ['1w', '暫時讀不到每天的紀錄。再試一次']);
    assert.ok(el('[data-trend="flow"] .ov-trend-plot'));
    dailyFails = false;
    el('[data-trend="worth"] .ov-trend-plot button').click();
    el('[data-ov="net"]').click();
    await Promise.resolve();   // 視窗開好的下一拍才把焦點放進去
    const close = el('#modal-root .x-close');
    close.focus();
    assert.equal(text('[data-trend="worth"] .ov-trend-plot button'), '讀取中…', '前提：視窗開好時還在等');
    await settle();
    assert.deepEqual([shown(), document.activeElement === close], [want, true], '等的時候開了視窗：圖照樣補上，焦點留在視窗裡');
  } finally { dailyFails = false; }
});

test('這個月記下來的是稍早的數字：本月淨資產變動、點開的視窗、走勢圖三個地方都用現在的淨資產', async () => {
  const [this_, last] = [monthsAgo(0), monthsAgo(1)].map(each => each.slice(0, 7));
  DB.snapshots.push({ month: last, date: `${last}-07`, netWorth: 400_000 }, { month: this_, date: `${this_}-01`, netWorth: 477_000 });
  try {
    await start();
    assert.equal(text('.ov-top > section:last-child'), '本月淨資產變動+10萬+25.0%');
    el('[data-ov="change"]').click();
    assert.match(text('#modal-root .fd-dates'), new RegExp(`${Number(last.slice(5))}/7 · 上月最後一次紀錄 ?40 萬.*${now.getMonth() + 1}/${now.getDate()} · 現在 ?50 萬`));
    el('#modal-root .x-close').click();
    el('[data-range="1y"]').click();
    assert.equal(text('[data-trend="worth"] .ov-trend-stats'), `${now.getMonth() + 1} 月淨資產50萬較上月+10萬月增率+25.0%`);
  } finally { DB.snapshots.length = 0; }
});

/** 上個月 7 號早上記的 40 萬，那天後來是 43 萬。 @param {() => Promise<void>} body */
async function withWrongMonth(body) {
  const last = monthsAgo(1).slice(0, 7);
  DB.snapshots.push({ month: last, date: `${last}-07`, netWorth: 400_000, assets: 400_000, liabilities: 0 });
  DB.dailyValues = [{ date: `${last}-07`, netWorth: 430_000, assets: 430_000, liabilities: 0, pfCost: 0, pfValue: 0 }];
  fixes.length = 0;
  try {
    await start();
    assert.equal(text('.ov-top > section:last-child'), '本月淨資產變動+10萬+25.0%');
    el('[data-ov="change"]').click();
    el('#modal-root [data-go="fixes"]').click();
    assert.equal(text('#modal-root h2'), '以前記錯的月份');
    await body();
  } finally { DB.snapshots.length = 0; delete DB.dailyValues; }
}

test('照清單改正：送出去的就是他看到的那一張，連點只送一次、送的時候關不掉；改好回到本月淨資產變動，視窗跟總覽都是新的數字', async () => {
  await withWrongMonth(async () => {
    const seen = wrongMonths(DB, monthsAgo(0).slice(0, 7)), button = () => el('#modal-root [data-act="fix-months"]');
    await settle(); button().focus();   // 真的按下去時，焦點就在這一顆上
    button().click(); button().click();
    assert.deepEqual(fixes.map(each => each.list), [seen]);
    el('#modal-root .x-close').click();
    document.activeElement?.dispatchEvent(new globalThis.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(text('#modal-root h2'), '以前記錯的月份', '還沒改好就留在這裡');
    fixes[0].release(); await settle();
    assert.equal(text('#modal-root h2'), '本月淨資產變動');
    assert.match(text('#modal-root .fd-body'), /^\+7\.0 萬.*43 萬.*50 萬/);
    assert.equal(el('#modal-root [data-go="fixes"]'), null, '改過就沒有那一行');
    assert.ok(el('#modal-root .modal').contains(document.activeElement), '焦點還在視窗裡');
    assert.equal(text('.ov-top > section:last-child'), '本月淨資產變動+7.0萬+16.3%');
    assert.match(text('#toast-root'), /已改正 1 個月。/);
  });
});

test('還沒看過清單就不改：連按兩下「看清單」，第二下落在「照清單改正」上不算；按「先不改」就回去，什麼都沒送', async () => {
  await withWrongMonth(async () => {
    el('#modal-root [data-act="fix-months"]').dispatchEvent(new globalThis.window.MouseEvent('click', { bubbles: true, detail: 2 }));
    assert.equal(text('#modal-root h2'), '以前記錯的月份');
    [...document.querySelectorAll('#modal-root button')].find(each => each.textContent === '先不改')?.click();
    assert.equal(text('#modal-root h2'), '本月淨資產變動');
    assert.deepEqual(fixes, []);
  });
});

test('照清單改正被擋下來：在視窗裡說原因、數字不變，還可以再按；改好了但讀不到新數字，視窗就不留著舊的', async () => {
  await withWrongMonth(async () => {
    const button = () => el('#modal-root [data-act="fix-months"]');
    button().click(); fixes[0].release('清單變了'); await settle();
    assert.equal(alert(), '沒有改成：清單變了');
    assert.equal(text('.ov-top > section:last-child'), '本月淨資產變動+10萬+25.0%');
    button().click();
    assert.equal(alert(), '', '再按一次就不留著上一次的');
    summaryFails = true;
    try { fixes[1].release(); await settle(); } finally { summaryFails = false; }
    assert.equal(el('#modal-root .modal'), null);
    assert.match(text('#toast-root'), /已改正 1 個月。/);
    assert.match(text('#toast-root'), /總覽沒有更新成功/);
  });
});

test('照清單改正時連線斷掉：可能已經改好了，不可以說沒有改成，請他重新整理再看', async () => {
  await withWrongMonth(async () => {
    const button = () => el('#modal-root [data-act="fix-months"]');
    button().click(); fixes[0].cut(); await settle();
    assert.equal(alert(), '沒有收到回應，不確定改了沒有。請重新整理頁面，再看一次清單。');
    assert.deepEqual([text('#modal-root h2'), button().disabled], ['以前記錯的月份', false]);
  });
});

const COOP = '006-90020001****7702', ESUN = '808-90040001****7707';
/** 前月轉 70,000 到合庫、7,000 到玉山，匯入之後才登記那兩個帳戶；從前月現金流點進「這是你登記的帳戶嗎？」。 @param {(pick: (acct: string, own: boolean) => void) => Promise<void>} body */
async function withOwnTransfers(body) {
  const kept = [DB.accounts, DB.transactions], bank = (/** @type {string} */ id, /** @type {number} */ amount, /** @type {string} */ note) => ({ id, date, type: 'expense', amount, source: 'bank', dir: 'out', category: '其他', subcategory: '未分類', bankSummary: '跨行轉出', bankNote: note });
  DB.accounts = [...DB.accounts, { id: 'a7', name: '合庫', type: 'cash', balance: 0, accountNo: '7702' }, { id: 'a8', name: '玉山', type: 'cash', balance: 0, accountNo: '7707' }];
  DB.transactions = [...DB.transactions, bank('own1', 70_000, COOP), bank('own2', 7_000, ESUN)];
  answered.length = 0;
  try {
    await start();
    el('[data-ov="flow"]').click();
    assert.match(text('#modal-root .fd-body'), /有 2 筆可能是在你登記的帳戶之間轉的/);
    el('#modal-root [data-go="own"]').click();
    assert.equal(text('#modal-root h2'), '這是你登記的帳戶嗎？');
    await body((acct, own) => el(`#modal-root input[data-acct="${acct}"][value="${own}"]`).click());
  } finally { [DB.accounts, DB.transactions] = kept; delete DB.learnedBank; }
}
const saveOwn = () => el('#modal-root [data-act="own-save"]');

test('這是你登記的帳戶嗎：選了才能存；送出去的是他看到的那一題加上他選的，沒選的不送；連點只送一次、送的時候關不掉；存好回到前月現金流，視窗跟總覽都是新的數字', async () => {
  await withOwnTransfers(async (pick) => {
    const seen = ownTransfers(DB), before = flowCard();
    saveOwn().click();
    assert.deepEqual([saveOwn().disabled, answered.length], [true, 0]);
    pick(COOP, false); pick(COOP, true);
    await settle(); saveOwn().focus(); saveOwn().click(); saveOwn().click();
    assert.deepEqual(answered.map(each => each.answers), [[{ ...seen[0], own: true }]], '改選過的照最後選的；玉山那一題沒選');
    el('#modal-root .x-close').click();
    document.activeElement?.dispatchEvent(new globalThis.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(text('#modal-root h2'), '這是你登記的帳戶嗎？', '還沒存好就留在這裡');
    assert.equal(el(`#modal-root input[data-acct="${COOP}"][value="true"]`).checked, true, '重畫之後，選過的還在');
    answered[0].release(); await settle();
    assert.equal(text('#modal-root h2'), '前月現金流');
    assert.match(text('#modal-root .fd-body'), /有 1 筆可能是在你登記的帳戶之間轉的/);
    assert.ok(el('#modal-root .modal').contains(document.activeElement), '焦點還在視窗裡');
    assert.notEqual(flowCard(), before, '後面的總覽也換成新的數字');
    assert.match(text('#toast-root'), /已把 1 筆改成內轉。/);
    el('#modal-root [data-go="own"]').click();
    pick(ESUN, false); saveOwn().click(); answered[1].release(); await settle();
    assert.doesNotMatch(text('#modal-root .fd-body'), /看清單/, '都答完就沒有那一行');
    assert.match(text('#toast-root'), /記住了，不再問。/);
  });
});

test('這是你登記的帳戶嗎：之後再說就回去、什麼都沒送；連按兩下的第二下不算選；沒改成的說原因、選過的還在，後面的總覽也重讀；連線斷掉不可以說沒有改成', async () => {
  await withOwnTransfers(async (pick) => {
    pick(COOP, true);
    [...document.querySelectorAll('#modal-root button')].find(each => each.textContent === '之後再說')?.click();
    assert.deepEqual([text('#modal-root h2'), answered], ['前月現金流', []]);
    el('#modal-root [data-go="own"]').click();
    const chosen = () => document.querySelectorAll('#modal-root input:checked').length, press = (/** @type {number} */ detail) => el('#modal-root .bk-pick').dispatchEvent(new globalThis.window.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
    assert.deepEqual([saveOwn().disabled, chosen()], [true, 0], '重新打開就從頭選');
    press(2);
    assert.deepEqual([saveOwn().disabled, chosen()], [true, 0], '連按兩下「看清單」，第二下落在選項上');
    press(1);
    assert.deepEqual([saveOwn().disabled, chosen()], [false, 1], '對照：按一下就選');
    pick(COOP, true); pick(ESUN, false);
    assert.equal(chosen(), 2, '兩題各選各的');
    saveOwn().click();
    assert.deepEqual([answered[0].answers.map(each => each.own), [...document.querySelectorAll('#modal-root input:checked')].map(each => /** @type {any} */ (each).value)], [[true, false], ['true', 'false']]);
    const reads = summaryReads;
    answered[0].release('清單變了'); await settle();
    assert.deepEqual([alert(), saveOwn().disabled, el(`#modal-root input[data-acct="${COOP}"][value="true"]`).checked, summaryReads], ['沒有改成：清單變了', false, true, reads + 1]);
    assert.ok(document.activeElement === saveOwn(), '焦點回到「儲存答案」，再按一次就好');
    saveOwn().click();
    assert.equal(alert(), '', '再按一次就不留著上一次的');
    answered[1].cut(); await settle();
    assert.equal(alert(), '沒有收到回應，不確定改了沒有。請重新整理頁面，到「銀行收支」再看一次。');
  });
});

test('一筆紀錄都沒有：走勢圖照樣畫得出這個月，本月淨資產變動照實說沒有上個月可以比', async () => {
  await start();
  el('[data-range="1y"]').click();
  assert.equal(text('[data-trend="worth"] .ov-trend-stats'), `${now.getMonth() + 1} 月淨資產50萬較上月—月增率—`);
  assert.equal(text('.ov-top > section:last-child'), '本月淨資產變動尚無上月基準');
});

test('分頁開過夜：換日之後第一次畫總覽，先等今天記好、再讀數字，最多等五秒；一天一次，沒記成的下次畫再試', async (t) => {
  await start();
  const at = (/** @type {number} */ days) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9).getTime();
  /** 畫總覽，回傳這一次請伺服器記了幾次。 */
  const draw = async (draws = 1) => {
    const asked = autos, reads = summaryReads;
    await Promise.all(Array.from({ length: draws }, () => app.router())); await settle();
    assert.ok(el('.ov-three') && summaryReads > reads, '總覽照樣畫得出來');
    return autos - asked;
  };
  assert.deepEqual([autos, await draw()], [1, 0], '打開 App 那天：開機那幾步記過一次，總覽不再記');
  t.mock.timers.enable({ apis: ['Date'], now: at(1) });
  try {
    autoFails = true;
    assert.equal(await draw(), 1);
    autoFails = false;
    assert.deepEqual([await draw(), await draw()], [1, 0], '前一次沒記成：再試；記成了就不再記');
    t.mock.timers.setTime(at(2));
    let done = () => {};
    holdAuto.push(new Promise(r => { done = r; }));
    const reads = summaryReads, drawing = draw(2);
    await settle();
    assert.equal(summaryReads, reads, '還沒記好就先不讀');
    done();
    assert.equal(await drawing, 1, '同時重畫兩次也只記一次');
    assert.equal(summaryReads, reads + 1, '等的時候被後面那次取代的，就不再讀');
    t.mock.timers.setTime(at(3));
    holdAuto.push(new Promise(() => {}));   // 一直沒有回應
    /** @type {number[]} */
    const waits = [], later = globalThis.setTimeout, hurry = t.mock.method(globalThis, 'setTimeout', (/** @type {any} */ fn, /** @type {number} */ ms) => { waits.push(ms); return later(fn, Math.min(ms, 7)); });   // 不必真的等到上限
    const before = summaryReads;
    void app.router(); await settle();
    hurry.mock.restore();
    assert.ok(el('.ov-three') && summaryReads > before, '一直沒有回應，也不可以停在載入中');
    assert.ok(waits.includes(5_000), `最多等五秒，實際等了：${waits}`);
    assert.deepEqual([await draw(), await draw()], [1, 0], '那一次不算記成：再試');
  } finally { autoFails = false; }
});

// 排在「分頁開過夜」後面：那一題要數從開機到現在一共記了幾次，這裡換了日子，會多記。
test('月底開著清單，過了半夜、換了月份才按：改正之後，視窗比的是新的月份，跟後面的總覽說的一樣', async (t) => {
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1, 9), ended = monthsAgo(0).slice(0, 7);
  await withWrongMonth(async () => {
    DB.snapshots.push({ month: ended, date: `${ended}-07`, netWorth: 470_000 });   // 剛過去的這個月，最後記下來的
    t.mock.timers.enable({ apis: ['Date'], now: next.getTime() });
    el('#modal-root [data-act="fix-months"]').click();
    fixes[0].release(); await settle();
    assert.equal(text('.ov-top > section:last-child'), '本月淨資產變動+3.0萬+6.4%');
    assert.match(text('#modal-root .fd-body'), /^\+3\.0 萬/);
    assert.match(text('#modal-root .fd-dates'), new RegExp(`${now.getMonth() + 1}/7 · 上月最後一次紀錄 ?47 萬.*${next.getMonth() + 1}/1 · 現在 ?50 萬`));
  });
});

test('存不進去、或伺服器是舊版不認得這一格：在視窗裡說沒有存成，草稿留著、數字不變，還可以再按', async () => {
  for (const [status, reply, why] of [[500, { error: '合成的失敗' }, '合成的失敗'], [200, { id: 'car' }, '伺服器沒有存進去']]) {
    await start();
    el('[data-ov="flow"]').click();
    classify('car');
    await save();
    const reads = summaryReads;
    puts[0].release(Number(status), reply);
    await settle();
    assert.equal(text('#modal-root h2'), '調整收支分類', '留在調整的畫面');
    assert.equal(alert(), `有 1 筆沒有存成（${why}）。已保留草稿，可以再按一次儲存。`);
    assert.equal(el('#modal-root [data-act="choice"][data-id="car"][data-once="true"]').getAttribute('aria-pressed'), 'true', '草稿還在');
    assert.equal(summaryReads, reads, '一筆都沒存成就不重讀');
    assert.match(flowCard(), /\+53萬/);
    await save();
    assert.equal(puts.length, 2);
    puts[1].release();
    await settle();
    assert.deepEqual([text('#modal-root h2'), alert()], ['前月現金流', '']);
  }
});

test('兩筆存到一半失敗：存好的那筆照帳本、總覽跟著變；沒存成的留在草稿，再按一次只送那一筆', async () => {
  await start();
  el('[data-ov="flow"]').click();
  classify('car'); classify('rent');
  await save();
  puts[0].release();
  await settle();
  puts[1].release(500, { error: '合成的失敗' });
  await settle();
  assert.equal(alert(), '有 1 筆沒有存成（合成的失敗）。已保留草稿，可以再按一次儲存。');
  assert.match(flowCard(), /前月現金流\+3\.0萬/, '存好的那筆已經算進去');
  assert.match(text('#modal-root .fd-draft'), /調整 1 筆/, '草稿裡只剩沒存成的那筆');
  await save();
  assert.deepEqual(puts.slice(2).map(p => [p.path, p.body]), [['/transactions/rent', { oneOff: true }]]);
  puts[2].release();
  await settle();
  assert.match(flowCard(), /\+8\.0萬/);
});

test('存之前帳本被別處改過：一筆都不送，讀回最新的分類，請他再看一次', async () => {
  await start();
  el('[data-ov="flow"]').click();
  classify('car'); classify('rent');
  DB.transactions.find((/** @type {any} */ t) => t.id === 'car').oneOff = true;   // 別的分頁先把賣車標掉了
  await save();
  assert.equal(puts.length, 0);
  assert.equal(alert(), '帳本在這段時間有變動，已重新讀取最新的分類。請再看一次，確認後再按儲存。');
  assert.match(text('#modal-root .fd-draft'), /調整 1 筆/, '已經一樣的那筆不算要改的');
  await save();
  assert.deepEqual(puts.map(p => [p.path, p.body]), [['/transactions/rent', { oneOff: true }]], '看過再按，只送還要改的那筆');
  puts[0].release();
  await settle();
  assert.equal(text('#modal-root h2'), '前月現金流');
});

test('連存兩次：第一次存好後總覽重讀得比較晚，不會把第二次的數字蓋回去', async () => {
  await start();
  el('[data-ov="flow"]').click();
  /** @type {() => void} */ let late = () => {};
  const slow = new Promise(resolve => { late = () => resolve(undefined); });
  holdSummary.push(Promise.resolve(), slow);   // 第一次：存之前核對的那一次照常；存好後總覽重讀的那一次晚回來
  classify('car');
  await save();
  puts[0].release();
  await settle();
  assert.deepEqual([text('#modal-root h2'), flowCard().includes('+53萬')], ['前月現金流', true], '前提：視窗讀好了，總覽那一次還在等');
  classify('rent');
  await save();
  puts[1].release();
  await settle();
  assert.match(text('#modal-root .fd-amount'), /^\+80,000 元$/);
  assert.match(flowCard(), /前月現金流\+8\.0萬/);
  late();
  await settle();
  assert.match(flowCard(), /前月現金流\+8\.0萬/);
});

test('存的時候關不掉：叉、Esc、點外面都先停住，存完才能走；換了頁也不會畫到別頁上', async () => {
  await start();
  el('[data-ov="flow"]').click();
  classify('car');
  await save();
  assert.equal(el('#modal-root .x-close').disabled, true);
  el('#modal-root .x-close').click();
  el('#modal-root .modal').dispatchEvent(new globalThis.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  el('#modal-root .modal-bg').dispatchEvent(new globalThis.window.MouseEvent('mousedown', { bubbles: true }));
  el('#modal-root .modal-bg').dispatchEvent(new globalThis.window.MouseEvent('click', { bubbles: true }));
  assert.equal(text('#modal-root h2'), '調整收支分類', '存的時候關不掉');
  puts[0].release();
  await settle();
  assert.deepEqual([text('#modal-root h2'), el('#modal-root .x-close').disabled], ['前月現金流', false]);

  await start();
  el('[data-ov="flow"]').click();
  classify('car');
  await save();
  location.hash = '#subscriptions';
  await app.router(); await settle();
  const page = text('#view');
  puts[0].release();
  await settle();
  assert.equal(text('#view'), page);
});

test('存好了但讀不到新數字：回到前月現金流說已經存好、要整頁重新整理，不說已更新；照做就看得到新的', async () => {
  await start();
  el('[data-ov="flow"]').click();
  classify('car');
  await save();
  summaryFails = true;
  try {
    puts[0].release();
    await settle();
    const said = text('#modal-root .fd-screen');
    assert.equal(text('#modal-root h2'), '前月現金流');
    assert.match(said, /已經存好 1 筆，但數字沒有更新，請重新整理頁面。/);
    assert.doesNotMatch(said, /已更新/);
    summaryFails = false;
    el('#modal-root .x-close').click();
    el('[data-ov="flow"]').click();
    assert.match(text('#modal-root .fd-amount'), /^\+530,000 元$/, '對照：只重開視窗，看到的還是舊數字');
    assert.doesNotMatch(said, /重新打開|重開/, '所以不可以叫人重開視窗');
    el('#modal-root .x-close').click();
    await app.router(); await settle();   // 重新整理會做的事：整頁重讀
    el('[data-ov="flow"]').click();
    assert.match(text('#modal-root .fd-amount'), /^\+30,000 元$/);
  } finally { summaryFails = false; }
});

test('滑過資產配置的一類，其他類變淡；離開就恢復', async () => {
  await start();
  const row = el('.ov-alloc li[data-c="現金"]');
  assert.equal(document.querySelectorAll('.ov-alloc li[data-c]').length, 2, '要有別的類別，這一題才有東西可以變淡');
  row.dispatchEvent(new globalThis.Event('mouseenter'));
  assert.equal(row.classList.contains('fade'), false);
  assert.equal(document.querySelectorAll('.ov-alloc .fade').length, document.querySelectorAll('.ov-alloc [data-c]').length - 2, '那一類的圖跟字都不淡');
  assert.equal(text('.ov-alloc .ov-ring > div'), '現金60萬元', '圓環中間換成那一類');
  row.dispatchEvent(new globalThis.Event('mouseleave'));
  assert.equal(el('.ov-alloc .fade'), null);
  assert.equal(text('.ov-alloc .ov-ring > div'), '總資產70萬元', '離開就換回總資產');
  el('.ov-alloc circle[data-c="房產"]').dispatchEvent(new globalThis.Event('mouseenter'));
  assert.equal(text('.ov-alloc .ov-ring > div'), '房產10萬元', '滑到圓環上那一段也一樣');
});

test('跳窗的資產配置也一樣：滑到或用鍵盤移到一類，其他類跟圓環那幾段變淡、中間換成那一類；點開明細不會掉，離開才恢復', async () => {
  await start();
  el('[data-ov="alloc"]').click();
  const box = el('#modal-root .modal');
  const move = (/** @type {Element} */ at, pointerType = 'mouse', x = 0, y = 0) => at.dispatchEvent(Object.assign(new globalThis.window.MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }), { pointerType }));
  const center = () => text('#modal-root .fd-wheel > div');
  const faded = () => [...document.querySelectorAll('#modal-root [data-act="pick"]')].map(b => b.classList.contains('fd-fade'));
  const ring = () => el('#modal-root .fd-wheel').style.background;
  const cash = () => el('#modal-root [data-act="pick"][data-pick="0"]');
  assert.deepEqual([center(), faded()], ['總資產70萬', [false, false]], '前提：兩類都沒淡、中間是總資產');
  assert.doesNotMatch(ring(), /color-mix/, '前提：圓環每一段都是原本的顏色');

  move(cash());
  assert.deepEqual([center(), faded()], ['現金60萬', [false, true]], '滑到現金：中間換成現金，別的類淡掉');
  const bands = ring().split(/,(?![^(]*\))/);
  assert.doesNotMatch(bands[0], /color-mix/, '現金那一段不淡');
  assert.ok(bands.slice(1).some(band => /color-mix/.test(band)), '別的那一段淡掉');

  cash().click();
  assert.match(text('#modal-root .fd-screen'), /甲銀行/, '前提：點了有展開明細（整個畫面重畫過）');
  assert.deepEqual([center(), faded()], ['現金60萬', [false, true]], '重畫之後滑鼠還在那一列，效果照樣在');

  box.dispatchEvent(new globalThis.Event('pointerleave'));
  assert.deepEqual([center(), faded()], ['總資產70萬', [false, false]], '離開就恢復');
  assert.doesNotMatch(ring(), /color-mix/);

  move(cash(), 'touch');
  assert.deepEqual([center(), faded()], ['總資產70萬', [false, false]], '手指點的不算：點一下是展開明細，淡掉的效果會黏著');

  const wheel = el('#modal-root .fd-wheel');
  wheel.getBoundingClientRect = () => /** @type {DOMRect} */ ({ left: 0, top: 0, width: 100, height: 100 });
  move(wheel, 'mouse', 55, 5);   // 正上方偏右一點：圓環上第一段（金額最多的）
  assert.equal(center(), '現金60萬', '滑到圓環上那一段也一樣');
  move(wheel, 'mouse', 50, 50);   // 中間的洞
  assert.equal(center(), '總資產70萬', '滑到中間的洞就恢復');

  const home = () => el('#modal-root [data-act="pick"][data-pick="1"]');
  // 先按 Tab 再移焦點：只呼叫 focus() 的話，前面滑鼠動過，jsdom 跟瀏覽器一樣不算鍵盤移過去的（:focus-visible 不成立）
  document.activeElement?.dispatchEvent(new globalThis.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  home().focus();
  assert.deepEqual([center(), faded()], ['房產10萬', [true, false]], '用鍵盤移到那一列也一樣');
  home().click();
  assert.deepEqual([center(), faded(), document.activeElement === home()], ['房產10萬', [true, false], true], '按 Enter 展開明細，焦點跟效果都還在');
  el('#modal-root .x-close').focus();
  assert.deepEqual([center(), faded()], ['總資產70萬', [false, false]], '焦點移走就恢復');
});

test('付款時程底下的每月／年化：點一下換、再點換回來；總覽重畫之後照上次選的', async () => {
  DB.subscriptions.push({ id: 'sub-cycle', name: '影音', amount: 300, cycle: 'monthly', since: '2026-01' });
  try {
    await start();
    const cycle = () => el('.ov-cycle').getAttribute('aria-pressed');
    assert.equal(cycle(), 'false');
    assert.match(text('.ov-payments .ov-foot'), /固定訂閱 1 項/);
    el('.ov-cycle').click();
    assert.equal(cycle(), 'true');
    await start();
    assert.equal(cycle(), 'true', '重畫之後還是年化');
    el('.ov-cycle').click();
    assert.equal(cycle(), 'false');
  } finally { DB.subscriptions.length = 0; }
});

test('網頁更新了、後端還是更新前開著的那一個：講得出要重開，不是一串英文', async () => {
  await start();
  oldServer = true;
  try {
    await app.router(); await settle();
    assert.match(text('#view'), /程式剛更新過，請把理財中心關掉、再打開一次/);
  } finally { oldServer = false; }
});

const monthText = (/** @type {number} */ n) => `${Number(monthsAgo(n).slice(5, 7))} 月`;
/** 六個月的消費由舊到新 6、5、4、3、5、4 萬；上個月有七類。報表月份是上個月。 */
async function startReview() {
  const card = (/** @type {number} */ n, /** @type {string} */ category, /** @type {number} */ amount, more = {}) => ({ id: `${n}${category}${amount}`, date: monthsAgo(n), type: 'expense', ledger: 'card', source: 'stmt', account: '合成卡', category, subcategory: `${category}細項`, amount, note: category, storeKey: category, stmtRef: `c|${monthsAgo(n)}|${amount}|${category}`, ...more });
  review.db = { transactions: [...[60000, 50000, 40000, 30000, 50000].map((amount, i) => card(6 - i, '生活', amount)), ...[['生活', 15000], ['養育', 10000], ['娛樂', 6000], ['居住', 4000], ['交通', 3000], ['健康', 1500], ['學習', 500]].map(([name, amount]) => card(1, String(name), Number(amount))),
    card(3, '其他', -77, { storeKey: '合成店', note: '合成店退款', stmtRef: 'c|x|-77|合成店退款' }), ...[41000, 7000].map((amount, i) => ({ id: `bank${i}`, date: monthsAgo(i + 1), type: 'expense', category: '', amount, note: '繳卡費' }))] };
  Object.assign(review, { fails: false, hold: [], asked: [] });
  review.db.transactions.push(card(2, '其他', -365, { storeKey: '合成回饋', note: '合成回饋折抵', stmtRef: 'c|x|-365|回饋點數折抵' }));
  await start();
  const menu = el('[data-rv="month"]');
  if (menu.value !== monthsAgo(1).slice(0, 7)) { pickMonth(1); await settle(); }
  for (const key of ['gap', 'omit', 'about', 'all']) if (el(`[data-rv="${key}"]`).getAttribute('aria-expanded') === 'true') el(`[data-rv="${key}"]`).click();
  el('.ov-rv-core').click();
  el('[data-bar="5"]').click();
}
const choose = (/** @type {string} */ sel, /** @type {string} */ value) => { const menu = el(sel); menu.focus(); menu.value = value; menu.dispatchEvent(new globalThis.Event('change', { bubbles: true })); };
const pickMonth = (/** @type {number} */ n) => choose('[data-rv="month"]', monthsAgo(n).slice(0, 7));
const hover = (/** @type {string} */ sel, type = 'pointerenter', pointerType = 'mouse') => el(sel).dispatchEvent(Object.assign(new globalThis.Event(type), { pointerType }));
const compared = () => [el('[data-rv="compare"]').selectedOptions[0].textContent, text('.ov-rv-diff .ov-sub'), [...document.querySelectorAll('[data-bar].base')].map(bar => /** @type {HTMLElement} */ (bar).dataset.bar).join(), [...document.querySelectorAll('[data-bar][aria-pressed="true"]')].map(bar => /** @type {HTMLElement} */ (bar).dataset.bar).join()];
const opened = () => ['about', 'gap', 'omit', 'all'].filter(key => el(`[data-rv="${key}"]`).getAttribute('aria-expanded') === 'true' && !el(`#${el(`[data-rv="${key}"]`).getAttribute('aria-controls')}`).hidden);

test('消費回顧比較：滑過長條先看、移開還原；點了或用選單選了固定；點報表月份回到原本的；總消費、分類、現金流都不動', async () => {
  await startReview();
  const usual = [`比 ${monthText(2)}少花`, `${monthText(2)}消費 50,000 元`, '4', '4'], third = [`比 ${monthText(4)}一樣`.replace('比', '跟'), `${monthText(4)}消費 40,000 元`, '2', '2'];
  const rest = () => [text('.ov-rv-top > div:first-child'), text('.ov-rv-top > div:last-child'), text('.ov-rv-mid > div:last-child')], before = rest();
  assert.deepEqual(compared(), usual);
  hover('[data-bar="2"]');
  assert.deepEqual(compared(), [...third.slice(0, 3), '4'], '只是先看，固定的還是原本那個月');
  hover('.ov-rv-bars', 'pointerleave');
  assert.deepEqual(compared(), usual);
  hover('[data-bar="2"]', 'pointerenter', 'touch');
  assert.deepEqual(compared(), usual, '手指滑過去不算');
  el('[data-bar="2"]').click();
  hover('.ov-rv-bars', 'pointerleave');
  assert.deepEqual(compared(), third);
  assert.match(text('.ov-rv .ov-trend-said'), /一樣/);
  choose('[data-rv="compare"]', '0');
  assert.deepEqual(compared(), [`比 ${monthText(6)}少花`, `${monthText(6)}消費 60,000 元`, '0', '0']);
  assert.deepEqual(rest(), before);
  el('[data-bar="5"]').click();
  assert.deepEqual(compared(), usual);
});

test('選來比的那個月，後來發現帳單沒到齊：重畫之後改跟別的月份比，選單不會空著', async () => {
  await startReview();
  el('[data-bar="2"]').click();
  assert.equal(compared()[1], `${monthText(4)}消費 40,000 元`);
  review.db.transactions.push(...[1, 2, 3, 5, 6].map(n => ({ id: `rent${n}`, date: monthsAgo(n), type: 'expense', ledger: 'cashflow', source: 'bank', category: '居住', amount: 700 })));   // 別的月份都匯了銀行，只有那個月沒有
  await app.router(); await settle();
  assert.deepEqual(compared(), [`比 ${monthText(2)}少花`, `${monthText(2)}消費 50,700 元`, '4', '4']);
  assert.deepEqual([...el('[data-rv="compare"]').options].map(each => each.value), ['4', '3', '1', '0']);
  assert.match(el('[data-rv="compare"]').closest('.ov-rv').querySelectorAll('.ov-rv-bar')[2].className, /part/);
});

test('消費回顧分類：圓環與右邊那一排對得起來；再點一次或點中間回到原樣；全部分類看得到每一類，點進去有細項', async () => {
  await startReview();
  const state = () => [text('.ov-rv-core'), [...document.querySelectorAll('.ov-rv-rows .on')].map(row => /** @type {HTMLElement} */ (row).dataset.g).join(), document.querySelectorAll('.ov-rv circle.fade').length];
  assert.deepEqual(state(), ['前三類78%', '', 0]);
  hover('.ov-rv [data-c="1"]');
  assert.deepEqual(state(), ['養育25%', '1', 5]);
  hover('.ov-rv [data-c="1"]', 'pointerleave');
  assert.deepEqual(state(), ['前三類78%', '', 0]);
  el('[data-g="5"]').click();
  assert.deepEqual(state(), ['其餘 2 類5%', '5', 5]);
  hover('[data-g="0"]'); hover('[data-g="0"]', 'pointerleave');
  assert.deepEqual(state(), ['其餘 2 類5%', '5', 5], '滑過別的再離開，固定的還在');
  el('[data-g="5"]').click();
  assert.deepEqual(state(), ['前三類78%', '', 0]);
  el('.ov-rv [data-c="0"]').dispatchEvent(new globalThis.Event('click', { bubbles: true }));
  assert.deepEqual(state(), ['生活38%', '0', 5]);
  el('.ov-rv-core').click();
  assert.deepEqual(state(), ['前三類78%', '', 0]);
  el('[data-rv="all"]').click();
  assert.deepEqual([el('.ov-rv-split').hidden, text('[data-rv="all"]'), document.querySelectorAll('[data-cat]').length], [true, '回到圖表', 7]);
  el('[data-cat="6"]').click();
  assert.match(text('#modal-root'), /^學習：\d+ 月的細項.*共 500 元.*學習細項500 元100%/);
  el('#modal-root .x-close').click();
  el('[data-rv="all"]').click();
  assert.deepEqual([el('.ov-rv-split').hidden, text('[data-rv="all"]')], [false, '全部 7 類']);
});

test('消費回顧說明：底下兩塊一次只開一塊；退款可以逐筆看；按 Esc 全部收起來，焦點不會掉', async () => {
  await startReview();
  el('[data-rv="gap"]').click();
  assert.deepEqual(opened(), ['gap']);
  assert.match(text('[data-rv="gap"]'), /支出比消費多 1,000 元/);
  el('[data-rv="omit"]').click();
  assert.deepEqual(opened(), ['omit']);
  el('[data-info="refund"]').click();
  assert.match(text('#modal-root'), /退款是怎麼算的？.*77 元/);
  assert.doesNotMatch(text('#modal-root'), /365/);
  el('#modal-root .x-close').click();
  el('[data-info="cashback"]').click();
  assert.match(text('#modal-root'), new RegExp(`${monthsAgo(2)}.*合成回饋.*365 元`));
  assert.doesNotMatch(text('#modal-root'), /77 元/, '回饋的視窗列的是回饋，不是退款');
  el('#modal-root .x-close').click();
  el('[data-rv="about"]').click(); el('[data-rv="all"]').click(); el('[data-g="0"]').click();
  assert.deepEqual(opened(), ['about', 'omit', 'all']);
  el('[data-cat="2"]').focus();
  el('[data-cat="2"]').dispatchEvent(Object.assign(new globalThis.Event('keydown', { bubbles: true }), { key: 'Escape' }));
  assert.deepEqual(opened(), []);
  assert.equal(document.activeElement, el('[data-rv="all"]'));
  assert.equal(text('.ov-rv-core'), '前三類78%');
  await app.router(); await settle();
  assert.deepEqual(opened(), [], '收起來的，重畫之後還是收著');
});

/** 存一筆分類讓總覽在後面重畫：它的回顧先讀完、卡在 /summary，回傳放行用的函式。beforeRedraw 在總覽重讀之前、存之前核對之後才跑。 */
async function redrawBehind(beforeRedraw = () => {}) {
  let release = () => {};
  await flipCar(() => { beforeRedraw(); holdSummary.push(new Promise(resolve => { release = () => resolve(); })); });
  return release;
}

/** 報表月份、正在比哪個月、圓環停在哪。 */
const standing = () => [el('[data-rv="month"]').value, compared()[1], text('.ov-rv-core')];
/** 拿掉這幾個月的帳，總覽重畫。 */
async function without(/** @type {number[]} */ ...gone) {
  review.db.transactions = review.db.transactions.filter((/** @type {any} */ each) => !gone.some(n => each.date === monthsAgo(n)));
  await app.router(); await settle();
}

test('他沒選過月份，預設的那個月帳不見了：畫面換成別的月份，比較與分類從頭選；只是暫時讀不到的不算換月份', async () => {
  await startReview();
  assert.equal(review.asked.at(-1), '', '要排在會換月份的考題前面：這一題守的是問「預設的月份」');
  el('[data-bar="0"]').click(); el('[data-g="0"]').click();
  const picked = standing();
  review.fails = true; await app.router(); await settle();
  review.fails = false; await app.router(); await settle();
  assert.deepEqual(standing(), picked);
  assert.deepEqual([picked[0], picked[1]], [monthsAgo(1).slice(0, 7), `${monthText(6)}消費 60,000 元`]);
  await without(1);
  assert.deepEqual(standing(), [monthsAgo(2).slice(0, 7), `${monthText(3)}消費 30,000 元`, '全部100%']);
});

test('總覽在後面重畫、已經讀到新數字，這時換月份失敗：新數字照樣換上去，不會被畫面上舊的那一份蓋掉', async () => {
  await startReview();
  review.db.transactions.push({ ...review.db.transactions[5], id: 'new', amount: 1234, stmtRef: 'c|new' });
  const release = await redrawBehind();
  assert.equal(review.asked.at(-1), '', '要排在會換月份的考題前面：選過月份之後，走不到這一題要守的情況');
  review.fails = true;
  pickMonth(4); await settle();
  assert.match(text('#toast-root'), /消費回顧切換失敗/);
  assert.match(text('.ov-rv-top > div:first-child'), new RegExp(`^${monthText(1)}總消費40,000元`));
  release(); await settle();
  assert.match(text('.ov-rv-top > div:first-child'), new RegExp(`^${monthText(1)}總消費41,234元`));
});

test('消費回顧換月份：比較與分類回到一開始的樣子，焦點留在選單；連換兩次以最後一次為準；換不過去就退回原本的月份', async () => {
  await startReview();
  el('[data-bar="0"]').click(); el('[data-g="0"]').click();
  pickMonth(3);
  assert.equal(el('#monthlyReviewBlock').getAttribute('aria-busy'), 'true');
  await settle();
  assert.equal(el('#monthlyReviewBlock').hasAttribute('aria-busy'), false);
  assert.match(text('.ov-rv-top > div:first-child'), new RegExp(`^${monthText(3)}總消費30,000元`));
  assert.deepEqual(compared().slice(0, 2), [`比 ${monthText(4)}少花`, `${monthText(4)}消費 40,000 元`]);
  assert.equal(text('.ov-rv-core'), '全部100%');
  assert.equal(document.activeElement, el('[data-rv="month"]'));

  let release = () => {};
  review.hold.push(new Promise(resolve => { release = () => resolve(); }));
  pickMonth(5); pickMonth(4); await settle();
  release(); await settle();
  assert.match(text('.ov-rv-top > div:first-child'), new RegExp(`^${monthText(4)}`), '先問的那個月晚回來，不能蓋過去');

  el('[data-bar="0"]').click();
  const kept = compared();
  review.fails = true;
  pickMonth(1); await settle();
  assert.equal(el('[data-rv="month"]').value, monthsAgo(4).slice(0, 7));
  assert.deepEqual(compared(), kept, '本來選好的比較還在');
  assert.equal(el('#monthlyReviewBlock').hasAttribute('aria-busy'), false);
  assert.match(text('#toast-root'), /消費回顧切換失敗/);

  pickMonth(5); pickMonth(1); await settle();
  review.fails = false;
  await app.router(); await settle();
  assert.equal(el('[data-rv="month"]').value, monthsAgo(4).slice(0, 7), '連換兩次都失敗，退回的是畫面上的月份，不是中間那個沒出現過的');
});

test('他選的月份後來不在清單裡了：畫面退到最近的月份，比較與分類從頭選', async () => {
  await startReview();
  pickMonth(5); await settle();
  el('[data-bar="3"]').click(); el('[data-g="0"]').click();
  assert.deepEqual(standing(), [monthsAgo(5).slice(0, 7), `${monthText(3)}消費 30,000 元`, '生活100%']);
  await without(6, 5);
  assert.deepEqual(standing(), [monthsAgo(1).slice(0, 7), `${monthText(2)}消費 50,000 元`, '前三類78%']);
});

test('換月份的時候總覽在後面重畫，兩邊都讀不到：講得出切換失敗，卡上照樣寫讀不到；之後讀得到就回到原本的月份', async () => {
  await startReview();
  pickMonth(2); await settle();
  let month = () => {};
  review.fails = true;
  const summary = await redrawBehind();
  review.hold.push(new Promise(resolve => { month = () => resolve(); }));
  pickMonth(4); await settle();
  summary(); await settle();
  assert.match(text('#monthlyReviewBlock'), /消費回顧暫時無法載入/);
  assert.equal(text('#toast-root'), '');
  month(); await settle();
  assert.match(text('#toast-root'), /消費回顧切換失敗/);
  assert.match(text('#monthlyReviewBlock'), /消費回顧暫時無法載入/);
  review.fails = false;
  await app.router(); await settle();
  assert.equal(el('[data-rv="month"]').value, monthsAgo(2).slice(0, 7));
});

test('換月份跟總覽重畫搶先後：不管誰先回來、哪個失敗，畫面不會鎖住，下一次重畫也不會跳到別的月份', async () => {
  for (const first of [false, true]) for (const second of ['沒換', '成功', '失敗']) for (const read of [true, false]) for (const summaryFirst of second === '沒換' ? [true] : [true, false]) {
    const name = `${first ? '先換到 2 個月前、還沒回來；' : ''}重畫時回顧${read ? '讀得到' : '讀不到'}；等的時候再換一次：${second}；${summaryFirst ? '重畫' : '換月'}先完成`;
    await startReview();
    const free = [() => {}, () => {}], hold = (/** @type {number} */ i) => review.hold.push(new Promise(resolve => { free[i] = () => resolve(); }));
    if (first) { hold(0); pickMonth(2); await settle(); }
    review.fails = !read;
    const summary = await redrawBehind();
    review.fails = second === '失敗';
    if (second !== '沒換') { hold(1); pickMonth(3); await settle(); }
    for (const step of summaryFirst ? [summary, free[1]] : [free[1], summary]) {
      step(); await settle();
      if (step === summary && summaryFirst && second !== '沒換') assert.equal(el('#monthlyReviewBlock').getAttribute('aria-busy'), 'true', `${name}：還在等的時候要看得出來`);
    }
    free[0](); await settle();   // 最早問的最晚回來
    assert.equal(el('#monthlyReviewBlock').hasAttribute('aria-busy'), false, name);
    assert.equal(/消費回顧切換失敗/.test(text('#toast-root')), second === '失敗', name);
    const month = el('[data-rv="month"]')?.value;
    if (second === '成功') assert.equal(month, monthsAgo(3).slice(0, 7), name);
    else if (read) assert.equal(month, monthsAgo(first ? 2 : 1).slice(0, 7), name);
    review.fails = false;
    await app.router(); await settle();
    if (month) assert.deepEqual([el('[data-rv="month"]').value, review.asked.at(-1) || month], [month, month], name);
  }
});

test('換月份問到的是舊數字、又比重畫晚回來：留著重畫讀到的新數字', async () => {
  await startReview();
  let month = () => {};
  review.hold.push(new Promise(resolve => { month = () => resolve(); }));
  pickMonth(2); await settle();
  review.db.transactions.push({ ...review.db.transactions[4], id: 'late', amount: 1234, stmtRef: 'c|late' });
  (await redrawBehind())(); await settle();
  const fresh = new RegExp(`^${monthText(2)}總消費51,234元`);
  assert.match(text('.ov-rv-top > div:first-child'), fresh);
  month(); await settle();
  assert.match(text('.ov-rv-top > div:first-child'), fresh);
});

test('重畫先問、最晚回來，中間他換走又換回同一個月、讀到比較新的：留著新的數字', async () => {
  await startReview();
  pickMonth(2); await settle();
  const release = await redrawBehind();
  review.db.transactions.push({ ...review.db.transactions[4], id: 'late', amount: 1234, stmtRef: 'c|late' });
  pickMonth(3); await settle();
  pickMonth(2); await settle();
  const fresh = new RegExp(`^${monthText(2)}總消費51,234元`);
  assert.match(text('.ov-rv-top > div:first-child'), fresh);
  release(); await settle();
  assert.match(text('.ov-rv-top > div:first-child'), fresh);
});

test('重畫先問，他換走又換回同一個月、還在等；重畫先回來：不取消他在等的那一次，最後是後問到的新數字', async () => {
  await startReview();
  pickMonth(2); await settle();
  const release = await redrawBehind();
  review.db.transactions.push({ ...review.db.transactions[4], id: 'late', amount: 1234, stmtRef: 'c|late' });
  const free = [() => {}, () => {}], hold = (/** @type {number} */ i) => review.hold.push(new Promise(resolve => { free[i] = () => resolve(); }));
  hold(0); pickMonth(3); await settle();
  hold(1); pickMonth(2); await settle();
  release(); await settle();
  assert.equal(el('#monthlyReviewBlock').getAttribute('aria-busy'), 'true');
  free[1](); await settle();
  free[0](); await settle();
  assert.match(text('.ov-rv-top > div:first-child'), new RegExp(`^${monthText(2)}總消費51,234元`));
  assert.equal(el('#monthlyReviewBlock').hasAttribute('aria-busy'), false);
});

test('換月份、總覽重畫亂序發生也亂序回來，每一步之間都有新的帳：同一個月的數字只會往新的走，最後停在他選的月份、最新的數字', async () => {
  let seed = 20261221;
  const roll = (/** @type {number} */ n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let run = 0; run < 12; run++) {
    await startReview();
    /** @type {(() => void)[]} */ const held = [];
    /** @type {Map<string, number>} */ const seen = new Map();
    const hold = (/** @type {Promise<void>[]} */ queue) => queue.push(new Promise(resolve => held.push(() => resolve())));
    /** @type {string[]} */ const steps = [];
    let wanted = monthsAgo(1).slice(0, 7);
    const look = async () => {
      await settle();
      const month = text('.ov-rv-top .ov-lab'), amount = Number(text('.ov-rv-top .ov-v').replace(/\D/g, ''));
      assert.ok(amount >= (seen.get(month) ?? 0), `第 ${run} 輪 ${steps.join('→')}：${month} 從 ${seen.get(month)} 退回 ${amount}`);
      seen.set(month, amount);
    };
    /** 晚問的常常先回來，才碰得到搶先後。 */
    const release = async () => { const at = roll(3) ? held.length - 1 : roll(held.length); steps.push('放行'); held.splice(at, 1)[0](); await look(); };
    for (let i = 0; i < 6; i++) {
      for (const n of [1, 2]) review.db.transactions.push({ ...review.db.transactions[4], id: `r${i}-${n}`, date: monthsAgo(n), amount: 1000, stmtRef: `c|r${i}-${n}` });
      if (roll(3)) {
        const n = 1 + roll(2);
        steps.push(`選${n}`); hold(review.hold); pickMonth(n); wanted = monthsAgo(n).slice(0, 7);
        if (roll(4)) await release();
      } else {
        steps.push('重畫');
        await flipCar(() => hold(holdSummary));
      }
      await look();
    }
    while (held.length) await release();
    assert.deepEqual([el('[data-rv="month"]').value, el('#monthlyReviewBlock').hasAttribute('aria-busy')], [wanted, false], steps.join('→'));
    const stopped = text('#monthlyReviewBlock');
    await app.router(); await settle();
    assert.equal(text('#monthlyReviewBlock'), stopped, `${steps.join('→')}：停下來的畫面要跟重新讀一次的一樣`);
  }
});

test('真的分類剛好也叫「其餘 2 類」：選了最後合起來的那一組，重畫後還是那一組', async () => {
  await startReview();
  for (const each of review.db.transactions) if (each.category === '生活') each.category = '其餘 2 類';
  await app.router(); await settle();
  assert.deepEqual([text('[data-g="0"]').slice(0, 6), text('[data-g="5"]').slice(0, 6)], ['其餘 2 類', '其餘 2 類']);
  for (const [at, want] of [['5', '其餘 2 類5%'], ['0', '其餘 2 類38%']]) {
    el(`[data-g="${at}"]`).click();
    await app.router(); await settle();
    assert.deepEqual([text('.ov-rv-core'), [...document.querySelectorAll('[data-g][aria-pressed="true"]')].map(row => /** @type {HTMLElement} */ (row).dataset.g)], [want, [at]]);
  }
});

test('連換兩次，先選的那次先回來、又讀不到：不說切換失敗，也還看得出在等；換到別頁才回來的，不會出錯，回來就是他選的月份', async () => {
  await startReview();
  const free = [() => {}, () => {}], hold = (/** @type {number} */ i) => review.hold.push(new Promise(resolve => { free[i] = () => resolve(); }));
  review.fails = true;
  hold(0); pickMonth(3); await settle();
  review.fails = false;
  hold(1); pickMonth(2); await settle();
  free[0](); await settle();
  assert.deepEqual([el('#monthlyReviewBlock').getAttribute('aria-busy'), text('#toast-root')], ['true', '']);
  location.hash = '#assets'; await app.router(); await settle();
  free[1](); await settle();   // 這一頁沒有消費回顧：還去畫的話，這裡就會丟出錯誤
  assert.equal(text('#toast-root'), '');
  location.hash = '#dashboard'; await app.router(); await settle();
  assert.equal(el('[data-rv="month"]').value, monthsAgo(2).slice(0, 7));
  assert.equal(el('#monthlyReviewBlock').hasAttribute('aria-busy'), false);
});

test('換月份還沒回來就離開這一頁，回來時又讀不到：寫讀不到，不會鎖住；再讀一次就是他選的月份', async () => {
  await startReview();
  let month = () => {};
  review.hold.push(new Promise(resolve => { month = () => resolve(); }));
  pickMonth(2); await settle();
  location.hash = '#assets'; await app.router(); await settle();
  review.fails = true;
  location.hash = '#dashboard'; await app.router(); await settle();
  month(); await settle();
  assert.match(text('#monthlyReviewBlock'), /消費回顧暫時無法載入/);
  assert.equal(el('#monthlyReviewBlock').hasAttribute('aria-busy'), false);
  review.fails = false;
  await app.router(); await settle();
  assert.equal(el('[data-rv="month"]').value, monthsAgo(2).slice(0, 7));
});

test('等換月份的時候總覽重畫整個失敗：換月份照樣完成，卡片不會一直鎖住', async () => {
  await startReview();
  let month = () => {};
  review.hold.push(new Promise(resolve => { month = () => resolve(); }));
  pickMonth(2); await settle();
  try { const release = await redrawBehind(() => { summaryFails = true; }); release(); await settle(); } finally { summaryFails = false; }   // 存好之後才讀不到：存之前核對的那一次要讀得到
  assert.equal(el('#monthlyReviewBlock').getAttribute('aria-busy'), 'true');
  month(); await settle();
  assert.equal(el('#monthlyReviewBlock').hasAttribute('aria-busy'), false);
  assert.equal(el('[data-rv="month"]').value, monthsAgo(2).slice(0, 7));
});

test('沒有可以分類的消費時，說明照樣按 Esc 收得起來，焦點回到開關', async () => {
  const bank = (/** @type {number} */ amount, more = {}) => ({ id: `b${amount}`, date: monthsAgo(1), type: 'income', ledger: 'cashflow', category: '工作', amount, note: '合成', ...more });
  for (const [name, transactions, keys] of /** @type {[string, any[], string[]][]} */ ([
    ['只有收入', [bank(80000)], ['about', 'gap']], ['只有一次性', [bank(9000, { oneOff: true })], ['about', 'omit']], ['沒有資料', [], ['about']],
  ])) {
    Object.assign(review, { db: { transactions }, fails: false, hold: [] });
    await start();
    assert.deepEqual([...document.querySelectorAll('#monthlyReviewBlock [aria-expanded]')].map(each => /** @type {HTMLElement} */ (each).dataset.rv).sort(), keys, name);
    for (const key of keys) {
      const button = el(`[data-rv="${key}"]`);
      if (button.getAttribute('aria-expanded') !== 'true') button.click();
      button.focus();
      button.dispatchEvent(Object.assign(new globalThis.Event('keydown', { bubbles: true }), { key: 'Escape' }));
      assert.deepEqual([button.getAttribute('aria-expanded'), document.activeElement === button], ['false', true], `${name}：${key}`);
    }
  }
});

test('消費回顧在總覽重畫之後留在原處；重畫讀到一半他換了月份，不會被蓋回去；讀不到時別的照樣看得到', async () => {
  await startReview();
  pickMonth(2); await settle();
  el('[data-bar="1"]').click(); el('[data-rv="gap"]').click(); el('[data-rv="all"]').click(); el('[data-rv="about"]').click();
  assert.deepEqual(opened(), ['about', 'gap', 'all']);
  const before = [compared(), opened(), el('[data-rv="month"]').value];
  await app.router(); await settle();
  assert.deepEqual([compared(), opened(), el('[data-rv="month"]').value], before);

  let release = () => {};
  await flipCar(() => holdSummary.push(new Promise(resolve => { release = () => resolve(); })));   // 存好一筆，總覽在後面重畫，正在等資料
  pickMonth(3); await settle();
  release(); await settle();
  assert.equal(el('[data-rv="month"]').value, monthsAgo(3).slice(0, 7));
  assert.match(text('.ov-rv-top > div:first-child'), new RegExp(`^${monthText(3)}`));

  review.fails = true;
  await app.router(); await settle();
  assert.match(text('#monthlyReviewBlock'), /消費回顧暫時無法載入/);
  assert.ok(text('.ov-top') || text('.ov-board'));
  review.fails = false;
});

test('可以點的字，用鍵盤移過去都看得到停在哪：圈整格的那幾個才拿掉自己的外框', async () => {
  await startReview();
  el('[data-rv="all"]').click();
  // 一個選擇器拆成一條：jsdom 拿整串裡最高的優先順序算每一個，會把 #nav 的算到別人頭上
  const style = document.createElement('style'), files = ['styles.css', 'overview.css'].map(name => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''));
  style.textContent = files.flatMap(css => [...css.matchAll(/([^{}]*:focus-visible[^{}]*)(\{[^{}]*\})/g)].flatMap(m => m[1].split(/,(?![^(]*\))/).map(one => one + m[2]))).filter(rule => !/::|:has\(/.test(rule)).join('\n').replaceAll(':focus-visible', '.seen').replaceAll('var(--frame)', 'black');
  document.head.append(style);
  const terms = [...document.querySelectorAll('#view .ov-term')], whole = terms.filter(each => each.closest('.ov-hit :is(.ov-lab, .ov-h)'));
  for (const each of terms) each.classList.add('seen');
  const bare = terms.filter(each => /none|^$/.test(globalThis.getComputedStyle(each).outline));
  style.remove();
  assert.ok(whole.length > 5 && terms.some(each => each.closest('.ov-rv-all')));
  assert.deepEqual(bare.map(each => each.textContent), whole.map(each => each.textContent));
  assert.match(files[1], /\.ov-hit \.ov-term:focus-visible::after[^{]*\{ outline: 2px solid var\(--frame\)/);
});
