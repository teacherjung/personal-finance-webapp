// @ts-check
// 總覽的說明視窗接在真的頁面上：點得開、拉桿會算、開關會存；標「一次性」存好之後，視窗跟總覽的數字都換成後端重算過的。
// 做法：jsdom 載入整張 app.js，假櫃檯拿一份記憶體帳本、用真的 buildSummary＋buildOverview 算 /summary。不可與別的考題合檔。
// 守不到：真瀏覽器的排版與顏色；真的資料庫（PUT /transactions 的規則在 test/one-off.test.js）。
/* global document, location */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildSummary } from '../lib/derive.js';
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
/** 設了就讓下一次 GET /summary 先算好、再等放行。 @type {Promise<void>[]} */
const holdSummary = [];
let dailyFails = false, summaryFails = false, oldServer = false, summaryReads = 0;
/** @type {any} */ let app;
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 1)); };
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const text = (/** @type {string} */ sel) => String(el(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const flowCard = () => text('.ov-three > div:nth-child(3)');
const item = (/** @type {string} */ id) => el(`#modal-root [data-item="${id}"]`);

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

test('十個可以點的字都開得出自己的視窗，按叉關得掉；從視窗去別頁會把視窗關掉', async () => {
  await start();
  const keys = [...document.querySelectorAll('.ov [data-ov]')].map(n => /** @type {HTMLElement} */ (n).dataset.ov);
  assert.deepEqual([...new Set(keys)].sort(), ['alloc', 'assets', 'cash', 'change', 'debt', 'flow', 'leverage', 'months', 'net', 'pay']);
  for (const key of keys) {
    const entry = el(`[data-ov="${key}"]`);
    entry.focus(); entry.click();
    assert.equal(text('#modal-root h2'), key === 'months' ? '可支應生活' : entry.textContent, '標題就是點的那個字');
    assert.ok(text('#modal-root .oi-value') && text('#modal-root .oi-say'), key);
    el('#modal-root .x-close').click();
    await settle();
    assert.equal(text('#modal-root'), '');
    assert.equal(document.activeElement, entry, '焦點回到剛剛點的字');
  }
  el('[data-ov="cash"]').click();
  el('#modal-root a[href="#bank"]').click();
  assert.equal(text('#modal-root'), '');
  await settle();
});

test('拉桿、開關、點圖例：只在視窗裡試算，什麼都不存；重畫之後焦點還在同一顆', async () => {
  await start();
  el('[data-ov="net"]').click();
  const pay = el('#modal-root input[name="pay"]');
  pay.value = '20';
  pay.dispatchEvent(new globalThis.Event('input', { bubbles: true }));
  assert.match(text('#modal-root .oi-live'), /總資產50萬−負債0\.0萬＝淨資產50萬/);
  assert.equal(text('#modal-root output[data-out="pay"]'), '還 20 萬');
  el('#modal-root .x-close').click();
  el('[data-ov="assets"]').click();
  el('#modal-root [data-set="pick:現金"]').focus();
  el('#modal-root [data-set="pick:現金"]').click();
  assert.match(text('#modal-root .oi-detail'), /甲銀行60 萬/);
  assert.equal(document.activeElement, el('#modal-root [data-set="pick:現金"]'));
  el('#modal-root [data-set="pick:現金"]').click();
  assert.equal(el('#modal-root .oi-detail'), null, '再點一次收起來');
  el('#modal-root .x-close').click();

  const usd = { name: '美元', type: 'cash', class: '現金', currency: 'USD', balance: 10_000 };
  DB.accounts.push(usd);
  await start();
  el('[data-ov="months"]').click();
  const foreign = () => [text('#modal-root .oi-value'), el('#modal-root [data-toggle="foreign"]').getAttribute('aria-checked')];
  assert.deepEqual(foreign(), ['72個月', 'true']);
  el('#modal-root [data-toggle="foreign"]').click();
  assert.deepEqual(foreign(), ['48個月', 'false']);
  el('#modal-root [data-toggle="foreign"]').click();
  assert.deepEqual(foreign(), ['72個月', 'true']);
  DB.accounts.splice(DB.accounts.indexOf(usd), 1);
  assert.equal(puts.length, 0);
});

test('標「一次性」：只送那一格；存好才換數字，視窗與後面的總覽一起變；再按一次可以改回來', async () => {
  await start();
  assert.match(flowCard(), /前月現金流\+53萬/);
  el('[data-ov="flow"]').click();
  await settle();   // 開窗後焦點先落在視窗本身，等它落完
  assert.match(text('#modal-root .oi-items'), /賣車比平常大很多50 萬/);
  item('car').focus(); item('car').click(); item('car').click();
  assert.deepEqual(puts.map(p => [p.path, p.body]), [['/transactions/car', { oneOff: true }]], '還沒回來之前連點只送一次');
  assert.equal(item('car').getAttribute('aria-checked'), 'true', '還沒存好不先改畫面');
  puts[0].release();
  await settle();
  assert.equal(item('car').getAttribute('aria-checked'), 'false');
  assert.equal(document.activeElement, item('car'));
  assert.equal(text('#modal-root .oi-value'), '+3.0萬');
  assert.match(text('#modal-root .oi-aside'), /一次性 1 筆，合計 \+50 萬/);
  assert.match(flowCard(), /前月現金流\+3\.0萬.*一次性 1 筆另計/);
  item('car').click();
  assert.deepEqual(puts[1].body, { oneOff: false });
  puts[1].release();
  await settle();
  assert.equal(text('#modal-root .oi-value'), '+53萬');
  assert.match(flowCard(), /\+53萬/);
});

test('走勢圖停在使用者選的月份：標「一次性」存好、總覽在後面重畫，還是那個月，數字與不含幾筆一起換', async () => {
  await start();
  const trend = () => /** @type {any} */ (document.querySelector('[data-trend="flow"]')), menu = () => trend().querySelector('select');
  const month = (/** @type {number} */ n) => `${monthsAgo(n).slice(0, 4)} 年 ${Number(monthsAgo(n).slice(5, 7))} 月`, shown = () => [menu().selectedOptions[0].textContent, text('[data-trend="flow"] .ov-trend-stats > div:nth-child(2)'), text('[data-trend="flow"] .ov-trend-foot span')];
  assert.deepEqual(shown(), [month(1), '收入58萬', '銀行收支帳本'], '前提：一開始停在前月');
  menu().value = [...menu().options].find(o => o.textContent === month(3)).value;
  menu().dispatchEvent(new globalThis.window.Event('change'));
  assert.deepEqual(shown(), [month(3), '收入8.0萬', '銀行收支帳本']);
  const before = trend();
  el('[data-ov="flow"]').click();
  item('car').click();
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
  item('car').click();
  puts[0].release();
  await settle();
  assert.notEqual(el('[data-trend="worth"]'), before, '前提：總覽真的重畫過');
  assert.deepEqual(shown(), want);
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

test('存不進去、或伺服器是舊版不認得這一格：說沒有存成，數字不變，還可以再按', async () => {
  for (const [status, reply] of [[500, { error: '合成的失敗' }], [200, { id: 'car' }]]) {
    await start();
    el('[data-ov="flow"]').click();
    item('car').click();
    const reads = summaryReads;
    puts[0].release(Number(status), reply);
    await settle();
    assert.match(text('#toast-root'), /沒有存成/);
    assert.equal(item('car').getAttribute('aria-checked'), 'true');
    assert.equal(summaryReads, reads, '沒存成就不重讀');
    item('car').click();
    assert.equal(puts.length, 2);
    puts[1].release();
    await settle();
  }
});

test('連標兩筆：先送的那次比較晚讀回來，不會把後面那筆蓋回去', async () => {
  await start();
  el('[data-ov="flow"]').click();
  /** @type {() => void} */ let late = () => {};
  const slow = new Promise(resolve => { late = () => resolve(undefined); });
  holdSummary.push(slow, slow);   // 第一筆存好之後，總覽與視窗各讀一次
  item('car').click();
  puts[0].release();
  await settle();
  item('rent').click();
  puts[1].release();
  await settle();
  const said = () => [text('#modal-root .oi-value'), item('car').getAttribute('aria-checked'), item('rent').getAttribute('aria-checked')];
  assert.deepEqual(said(), ['+8.0萬', 'false', 'false']);
  late();
  await settle();
  assert.deepEqual(said(), ['+8.0萬', 'false', 'false']);
  assert.match(flowCard(), /\+8\.0萬.*一次性 2 筆另計/);
});

test('存的時候關了窗、換了頁、或另外開了別的窗：不會把視窗叫回來，也不會畫到別頁上', async () => {
  await start();
  el('[data-ov="flow"]').click();
  item('car').click();
  el('#modal-root .x-close').click();
  puts[0].release();
  await settle();
  assert.equal(text('#modal-root'), '');
  assert.match(flowCard(), /\+3\.0萬/, '總覽照樣更新');

  await start();
  el('[data-ov="flow"]').click();
  item('car').click();
  el('#modal-root .x-close').click();
  el('[data-ov="debt"]').click();
  puts[0].release();
  await settle();
  assert.equal(text('#modal-root h2'), '負債');
  assert.equal(text('#modal-root .oi-value'), '20萬');

  await start();
  el('[data-ov="flow"]').click();
  item('car').click();
  location.hash = '#subscriptions';
  await app.router(); await settle();
  const page = text('#view');
  puts[0].release();
  await settle();
  assert.equal(text('#view'), page);
});

test('存好了但讀不到新數字：說已經存好、要重新整理；照做就看得到新的', async () => {
  await start();
  el('[data-ov="flow"]').click();
  item('car').click();
  summaryFails = true;
  try {
    puts[0].release();
    await settle();
    const said = text('#toast-root');
    assert.match(said, /已經存好，但數字沒有更新，請重新整理頁面/);
    assert.equal(item('car').getAttribute('aria-checked'), 'true');
    summaryFails = false;
    el('#modal-root .x-close').click();
    el('[data-ov="flow"]').click();
    assert.equal(text('#modal-root .oi-value'), '+53萬', '對照：只重開視窗，看到的還是舊數字');
    assert.doesNotMatch(said, /重新打開|重開/, '所以不可以叫人重開視窗');
    el('#modal-root .x-close').click();
    await app.router(); await settle();   // 重新整理會做的事：整頁重讀
    el('[data-ov="flow"]').click();
    assert.deepEqual([text('#modal-root .oi-value'), item('car').getAttribute('aria-checked')], ['+3.0萬', 'false']);
  } finally { summaryFails = false; }
});

test('滑過資產配置的一類，其他類變淡；離開就恢復', async () => {
  await start();
  const row = el('.ov-alloc li[data-c="現金"]');
  assert.equal(document.querySelectorAll('.ov-alloc li[data-c]').length, 2, '要有別的類別，這一題才有東西可以變淡');
  row.dispatchEvent(new globalThis.Event('mouseenter'));
  assert.equal(row.classList.contains('fade'), false);
  assert.equal(document.querySelectorAll('.ov-alloc .fade').length, document.querySelectorAll('.ov-alloc [data-c]').length - 2, '那一類的圖跟字都不淡');
  row.dispatchEvent(new globalThis.Event('mouseleave'));
  assert.equal(el('.ov-alloc .fade'), null);
});

test('網頁更新了、後端還是更新前開著的那一個：講得出要重開，不是一串英文', async () => {
  await start();
  oldServer = true;
  try {
    await app.router(); await settle();
    assert.match(text('#view'), /程式剛更新過，請把理財中心關掉、再打開一次/);
  } finally { oldServer = false; }
});
