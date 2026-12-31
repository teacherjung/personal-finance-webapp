// 兩頁「錢的分堆」＝頁面接線的行為考題：銀行收支頁（cashflow.js）只能吃現金流帳本、信用卡費頁（transactions.js）只能吃信用卡帳本
// （判準單一真相＝categories.js isCardTx；分堆的語意見 docs/project-overview.md「收支三層架構」節）。分堆一掉，銀行收支會把刷卡明細算進支出、
// 下期繳卡費再算一次（同一筆錢計兩遍）；信用卡頁會把房租、薪資、繳卡費列進「本月消費」——這裡釘的是畫面上的數字，不是原始碼字串。
//
// 做法＝jsdom 給全域、fetch 假櫃檯餵固定資料、真的 import 整張 app.js 路由圖（開機序列跑完）→ 呼叫 render → 讀畫面。
// 釘的是結果層（兩頁畫面上的分堆結果）：等價的頁面實作也會過；判準呼叫的形狀由兩頁的字面釘題守、判準本身另有考題（categories）。
// 誠實劃界：期望值是畫面字串（wan／money 的格式），格式改版這裡要跟著改；jsdom 全域定在 globalThis、沒有清理，
// 靠 node --test 每檔一個行程隔離，本檔不可與別的考題合檔。
/* global document, window */   // boot() 提供 jsdom 全域（node --test 每檔一個行程）
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { isCardTx } from '../public/modules/categories.js';

const MONTH = '2026-08';
/** 固定資料：舊 note、帳單摘要與帳單備註三者刻意排成不同順序；哪些筆算哪本帳由下面的夾具對照題斷言。 */
const FIXTURE = [
  { id: 'c1', date: '2026-08-03', ledger: 'card', source: 'stmt', type: 'expense', category: '飲食', subcategory: '超市', amount: 1200, account: '台新卡', note: '全聯', stmtRef: 'card1|2026-08-03|1200|全聯' },
  { id: 'c2', date: '2026-08-10', ledger: 'card', source: 'stmt', type: 'expense', category: '交通', subcategory: '加油', amount: 2000, account: '台新卡', note: '加油站', stmtRef: 'card1|2026-08-10|2000|加油站' },
  { id: 'c3', date: '2026-08-15', ledger: 'card', source: 'stmt', type: 'expense', category: '購物', subcategory: '', amount: 3000, account: '台新卡', note: 'PChome', stmtRef: 'card1|2026-08-15|3000|PChome' },
  { id: 'c5', date: '2026-08-21', ledger: 'card', type: 'expense', category: '飲食', subcategory: '餐廳', amount: 500, account: '現金', note: '手動記的刷卡（明確 card、無來源、帳戶不是卡）' },
  { id: 'c4', date: '2026-08-20', source: 'stmt', type: 'expense', category: '飲食', subcategory: '餐廳', amount: 800, account: '台新卡', note: '舊卡消費', stmtRef: 'card1|2026-08-20|800|舊卡消費' },
  { id: 'b1', date: '2026-08-05', ledger: 'cashflow', source: 'bank', type: 'income', category: '工作', subcategory: '薪資', amount: 60000, account: '台新活存', note: 'Z-old-name', bankSummary: 'B-summary', bankNote: 'C-note' },
  { id: 'b2', date: '2026-08-06', ledger: 'cashflow', source: 'bank', type: 'expense', category: '居住', subcategory: '房租', amount: 15000, account: '台新活存', note: 'A-old-name', bankSummary: 'C-summary', bankNote: 'A-note' },
  { id: 'b3', date: '2026-08-12', ledger: 'cashflow', source: 'bank', type: 'expense', category: '', subcategory: '', amount: 6900, account: '台新活存', note: 'C-old-name', bankSummary: 'A-summary', bankNote: 'B-note' },   // 刻意不等於本月消費 7,500
  { id: 'b4', date: '2026-08-18', ledger: 'cashflow', source: 'bank', type: 'transfer', category: '內轉', subcategory: '內轉出', amount: 20000, account: '台新活存', note: 'D-existing-note' },
  { id: 'b5', date: '2026-08-22', ledger: 'cashflow', source: 'stmt', type: 'expense', category: '飲食', subcategory: '超市', amount: 4300, account: '台新卡', note: 'E-existing-note', bankSummary: 'E-summary', bankNote: 'E-note' },
  { id: 'm1', date: '2026-08-25', type: 'expense', category: '飲食', subcategory: '餐廳', amount: 1000, account: '現金', note: 'F-existing-note' },
  { id: 'y1', date: '2025-12-04', ledger: 'cashflow', source: 'bank', type: 'income', category: '工作', subcategory: '薪資', amount: 100, account: '台新活存', note: '去年收入', bankSummary: '去年摘要', bankNote: '去年備註' },
  { id: 'y2', date: '2025-03-09', ledger: 'cashflow', source: 'bank', type: 'expense', category: '居住', subcategory: '房租', amount: 50, account: '台新活存', note: '三月舊說明', bankSummary: '三月摘要', bankNote: '三月備註' },
];
const CARD_IDS = ['c1', 'c2', 'c3', 'c4', 'c5'];
const CASH_IDS = ['b1', 'b2', 'b3', 'b4', 'b5', 'm1', 'y1', 'y2'];
const CASH_MONTH_IDS = ['b1', 'b2', 'b3', 'b4', 'b5', 'm1'];
const CARD_SPEND = 1200 + 2000 + 3000 + 800 + 500;    // 7,500
const BANK_EXPENSE = 15000 + 6900 + 4300 + 1000;       // 27,200（房租＋繳卡費＋b5＋手動聚餐）
const BANK_INCOME = 60000;
// 金額刻意挑成：任何一筆刷卡（最小 500）混進銀行支出、或任何一筆現金流「支出」漏掉，萬元一位小數的字串都會變；
// 內轉本來就不進收支加總，它的去留由明細 id 釘。本月消費 7,500 不等於繳卡費 6,900——摘要數字單獨也有鑑別力。

const API = {
  '/api/transactions': FIXTURE,
  '/api/accounts': [], '/api/cards': [],
  '/api/categories': { 飲食: ['超市', '餐廳'], 交通: ['加油'], 購物: [], 居住: ['房租'] },
  '/api/income-categories': { 工作: ['薪資'] },
  '/api/transfer-subcategories': [],
  '/api/refund-pairs': { pairs: [], unmatchedRefunds: [], rewards: [] },
};

let app;
let lastWrite;
let legacyDropCashflowText = false;
let legacyDropCardNoteSync = false;
let failedGetPath = '';
async function boot() {
  if (app) return app;
  const dom = new JSDOM('<!doctype html><html><body><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div></body></html>', { url: 'http://localhost/#cashflow' });
  const win = dom.window;
  const set = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  for (const k of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) set(k, win[k]);
  set('fetch', async (url, init) => {
    const path = String(url).split('?')[0];
    if (path === failedGetPath) return new Response(JSON.stringify({ error: '測試載入失敗' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } });
    if (path.startsWith('/api/transactions/') && init?.method === 'PUT') {
      lastWrite = { path, body: JSON.parse(String(init.body)) };
      const id = path.split('/').at(-1);
      const stored = legacyDropCashflowText
        ? Object.fromEntries(Object.entries(lastWrite.body).filter(([key]) => key !== 'summary' && key !== 'remark'))
        : lastWrite.body;
      const current = API['/api/transactions'].find(t => t.id === id);
      const updated = { ...current, ...stored };
      API['/api/transactions'] = API['/api/transactions'].map(t => t.id === id ? updated : t);
      const appliedText = lastWrite.body.applySameSummary || lastWrite.body.applySameRemark
        ? { summary: Number(Boolean(lastWrite.body.applySameSummary)), remark: Number(Boolean(lastWrite.body.applySameRemark)) }
        : undefined;
      const appliedNote = lastWrite.body.applySameNote && !legacyDropCardNoteSync ? { changed: 1, learned: 1 } : undefined;
      return new Response(JSON.stringify({ ...updated, ...(appliedText ? { appliedText } : {}), ...(appliedNote ? { appliedNote } : {}) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const body = Object.hasOwn(API, path) ? API[path] : {};
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  app = await import('../public/app.js');
  await app.bootSettled;
  await new Promise(r => setTimeout(r, 0));
  return app;
}
const text = (sel) => document.querySelector(sel)?.textContent ?? null;
const rowIds = () => [...document.querySelectorAll('tbody [data-edit]')].map(el => el.dataset.edit).sort();
const rowIdsInOrder = () => [...document.querySelectorAll('tbody [data-edit]')].map(el => el.dataset.edit);
const settleRender = async () => { await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0)); };
const pick = async (/** @type {string} */ id, /** @type {string} */ value) => {
  const el = document.getElementById(id);
  el.value = value;
  el.dispatchEvent(new globalThis.Event('change', { bubbles: true }));
  await settleRender();
};
const cfRow = (/** @type {string} */ id) => document.querySelector(`tbody tr.cf-row[data-row="${id}"]`);
const summaryAmounts = () => [...document.querySelectorAll('.cf-sum :is(.ov-v, .cf-amt)')].map(el => el.textContent);
// 銀行收支頁的月份與範圍是模組層級的狀態，跨題會留著：動過的題在收尾時回到固定月份的日常收支
const backToDaily = async () => {
  const month = document.getElementById('monthPick');
  if (month && month.value !== MONTH && [...month.options].some(option => option.value === MONTH)) await pick('monthPick', MONTH);
  if (document.getElementById('cfScope') && document.getElementById('cfScope').value !== 'daily') await pick('cfScope', 'daily');
};

test('銀行收支說明：淨現金流旁的 ⓘ 開說明窗，收入、支出、內轉、一次性的口徑都在，關窗歸還焦點且不切換範圍', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  await renderCashflow();
  const expectedRows = rowIds();
  const amounts = () => [...document.querySelectorAll('.cf-sum :is(.ov-v, .cf-amt)')].map(el => el.textContent);
  const expectedAmounts = amounts();
  const opener = document.getElementById('cfNetInfo');
  assert.equal(opener?.tagName, 'BUTTON');
  assert.equal(opener.getAttribute('type'), 'button');
  assert.equal(opener.getAttribute('aria-haspopup'), 'dialog');
  assert.match(opener.getAttribute('aria-label'), /日常淨現金流/);
  try {
    opener.focus();
    opener.click();
    await settleRender();
    assert.equal(text('#modal-root [role="dialog"] h2'), '日常淨現金流');
    // 精確金額用元：大數字是淨額＝收入減支出，兩條長條照本月日常的合計（同摘要卡）
    assert.equal(text('#modal-root .fd-amount'), `+${(BANK_INCOME - BANK_EXPENSE).toLocaleString('en-US')} 元`);
    const pairs = text('#modal-root .fd-pairs');
    assert.match(pairs, new RegExp(`收入 ?${(BANK_INCOME).toLocaleString('en-US')} ?元`));
    assert.match(pairs, new RegExp(`支出 ?${(BANK_EXPENSE).toLocaleString('en-US')} ?元`));
    const note = (/** @type {string} */ name) => [...document.querySelectorAll('#modal-root .fd-defs b')].find(term => term.textContent === name)?.nextElementSibling?.textContent || '';
    assert.match(note('收入'), /薪資/); assert.match(note('收入'), /內轉，不算收入/);
    assert.match(note('支出'), /房租/); assert.match(note('支出'), /刷卡消費另列在信用卡費頁.*銀行實際扣繳卡費/);
    assert.match(note('內轉'), /不算收入也不算支出.*不影響淨現金流/);
    assert.match(note('內轉'), /只計轉出/);
    assert.match(note('內轉'), /看不出是轉出的，不計入/);
    assert.match(note('內轉'), /內轉明細則轉入、轉出都列/);
    assert.match(note('一次性'), /不算在日常收支裡/);
    document.querySelector('#modal-root .x-close').click();
    await settleRender();
    assert.equal(document.querySelector('#modal-root .modal'), null);
    assert.equal(document.activeElement, opener);
    assert.deepEqual(rowIds(), expectedRows);
    assert.deepEqual(amounts(), expectedAmounts);
    assert.equal(document.getElementById('cfScope').value, 'daily');
    assert.equal(document.querySelector('.cf-sum [aria-pressed="true"]'), null);
  } finally {
    document.querySelector('#modal-root .x-close')?.click();
    await settleRender();
  }
});

test('銀行收支頁內 renderCashflow 重繪：等待期間入口焦點保留；開窗後同一路重繪不搶焦點，關窗回原入口', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  const originalFetch = globalThis.fetch;
  for (const opened of [false, true]) {
    await renderCashflow();
    const opener = document.getElementById('cfNetInfo');
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    let reads = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).split('?')[0] === '/api/transactions') { reads++; await delayed; }
      return originalFetch(url, init);
    };
    document.getElementById('monthPick').focus();
    const pending = renderCashflow();
    try {
      assert.equal(reads, 1, '先開始讀取，再於等待期間移動焦點');
      opener.focus();
      if (opened) { opener.click(); await settleRender(); }
      const focused = document.activeElement;
      if (opened) assert.ok(document.getElementById('modal-root').contains(focused));
      const previousMonth = document.getElementById('monthPick');
      release();
      await pending;
      assert.notEqual(document.getElementById('monthPick'), previousMonth, '背景確實完成重繪');
      if (opened) assert.equal(document.activeElement, focused, '背景重繪不搶走窗內焦點');
      else assert.equal(document.activeElement, document.getElementById('cfNetInfo'));
      if (opened) {
        document.querySelector('#modal-root .x-close').click();
        await settleRender();
      }
      assert.equal(document.activeElement, document.getElementById('cfNetInfo'));
      assert.equal(document.activeElement.isConnected, true);
    } finally {
      release();
      await pending;
      globalThis.fetch = originalFetch;
      document.querySelector('#modal-root .x-close')?.click();
      await settleRender();
    }
  }
});

test('銀行收支控制項重繪：主卡按鈕順序、選取與焦點保留；焦點移出頁面時不搶回', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  const original = API['/api/transactions'];
  API['/api/transactions'] = structuredClone(FIXTURE.filter(t => t.date.startsWith(MONTH)));
  try {
    await renderCashflow();
    assert.deepEqual([...document.querySelectorAll('.cf-sum [data-flow]')].map(el => el.dataset.flow),
      ['income', 'expense', 'transfer', 'once'], '按鈕的 DOM 順序與畫面順序相同');
    const whole = summaryAmounts();
    assert.deepEqual(whole, ['+3.3萬', '6.0萬', '2.7萬', '2.0萬', '—']);
    for (const flow of ['income', 'expense', 'transfer', 'once']) {
      const button = document.querySelector(`.cf-sum [data-flow="${flow}"]`);
      button.focus();
      button.click();
      await settleRender();
      const replacement = document.querySelector(`.cf-sum [data-flow="${flow}"]`);
      assert.notEqual(replacement, button, '確實走過會替換控制項的重繪');
      assert.equal(document.activeElement, replacement);
      assert.equal(replacement.getAttribute('aria-pressed'), 'true');
      assert.equal(document.querySelectorAll('.cf-sum [aria-pressed="true"]').length, 1);
      assert.deepEqual(summaryAmounts(), whole, `只看 ${flow} 不改整月摘要金額`);
    }
    for (const id of ['monthPick', 'cfScope']) {
      const select = document.getElementById(id);
      select.focus();
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await settleRender();
      assert.notEqual(document.getElementById(id), select);
      assert.equal(document.activeElement, document.getElementById(id));
    }
    document.querySelector('.cf-sum [data-flow="income"]').focus();
    const pending = renderCashflow();
    document.getElementById('snapshotBtn').focus();
    await pending;
    assert.equal(document.activeElement, document.getElementById('snapshotBtn'));
  } finally {
    API['/api/transactions'] = original;
    await renderCashflow();
    await backToDaily();
  }
});

test('銀行收支同頁重繪：晚回的舊資料不可覆蓋新資料或搶回焦點', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  const originalFetch = globalThis.fetch;
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  let readCount = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).split('?')[0] !== '/api/transactions') return originalFetch(url, init);
    const first = ++readCount === 1;
    if (first) await delayed;
    return new Response(JSON.stringify([{ id: first ? 'old-response' : 'new-response',
      date: '2026-08-01', ledger: 'cashflow', type: 'income', amount: first ? 10000 : 20000,
      summary: '合成摘要', remark: '' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const older = renderCashflow();
  try {
    await renderCashflow();
    assert.equal(readCount, 2, '兩代請求都確實開始');
    assert.deepEqual(rowIds(), ['new-response']);
    document.getElementById('cfNetInfo').focus();
    const focused = document.activeElement;
    release();
    await older;
    assert.deepEqual(rowIds(), ['new-response']);
    assert.equal(text('.cf-bar.income .cf-amt'), '2.0萬');
    assert.equal(document.activeElement, focused);
  } finally {
    release();
    await older;
    globalThis.fetch = originalFetch;
  }
});

test('銀行收支重疊讀取失敗：最新失敗離開載入中，較舊的失敗不蓋掉成功畫面', async () => {
  const { router } = await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  const originalFetch = globalThis.fetch;
  for (const latestFails of [true, false]) {
    document.getElementById('toast-root').replaceChildren();
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    let reads = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).split('?')[0] !== '/api/transactions') return originalFetch(url, init);
      const first = ++reads === 1;
      if (first) await delayed;
      const fails = first ? !latestFails : latestFails;
      return new Response(JSON.stringify(fails ? { error: '合成失敗 <img src=x onerror=alert(1)>' }
        : [{ id: 'success-response', date: '2026-08-01', ledger: 'cashflow', type: 'income', amount: 20000, summary: '合成摘要' }]),
      { status: fails ? 500 : 200, headers: { 'Content-Type': 'application/json' } });
    };
    const older = router();
    try {
      assert.match(text('#view'), /載入中/);
      await renderCashflow();
      assert.equal(reads, 2, '重疊的兩次讀取確實開始');
      if (latestFails) {
        assert.match(text('#view [role="alert"]'), /載入失敗：合成失敗 <img/);
        assert.equal(document.querySelector('#view img'), null, '錯誤文字不可當 HTML 執行');
      } else {
        assert.deepEqual(rowIds(), ['success-response']);
      }
      const current = document.querySelector('#view').innerHTML;
      release();
      await older;
      assert.equal(document.querySelector('#view').innerHTML, current, '較舊的成功或失敗都不覆蓋最新畫面');
      assert.equal(text('#toast-root'), '', '過期失敗不可在成功畫面旁新增提示');
    } finally {
      release();
      await older;
      globalThis.fetch = originalFetch;
      document.getElementById('toast-root').replaceChildren();
      await renderCashflow();
    }
  }
});

test('銀行收支篩選失敗：保留已載入的控制項與明細，重試成功後才更新畫面', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  await renderCashflow();
  const originalFetch = globalThis.fetch;
  const before = document.querySelector('.cashflow-workspace');
  const beforeRows = rowIds();
  let fails = true;
  let reads = 0;
  document.getElementById('toast-root').replaceChildren();
  globalThis.fetch = async (url, init) => {
    if (String(url).split('?')[0] === '/api/transactions') {
      reads++;
      if (fails) return new Response(JSON.stringify({ error: '合成失敗 <img src=x onerror=alert(1)>' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch(url, init);
  };
  try {
    document.querySelector('.cf-sum [data-flow="income"]').click();
    await settleRender();
    assert.equal(reads, 1);
    assert.equal(document.querySelector('.cashflow-workspace'), before);
    assert.deepEqual(rowIds(), beforeRows);
    assert.match(text('#toast-root .err'), /載入失敗：合成失敗 <img/);
    assert.equal(document.querySelector('#toast-root img'), null);
    fails = false;
    document.querySelector('.cf-sum [data-flow="income"]').click();
    await settleRender();
    assert.equal(reads, 2);
    assert.notEqual(document.querySelector('.cashflow-workspace'), before);
    assert.deepEqual(rowIds(), ['b1']);
    assert.equal(document.querySelector('.cf-sum [aria-pressed="true"]').dataset.flow, 'income');
    assert.equal(document.getElementById('cfScope').value, 'income');
  } finally {
    globalThis.fetch = originalFetch;
    await renderCashflow();
    await backToDaily();
    document.getElementById('toast-root').replaceChildren();
  }
});

test('銀行收支頁內讀取失敗：月份、範圍與排序一起回復成功狀態，重選相同條件可成功', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  const originalFetch = globalThis.fetch;
  const originalRows = API['/api/transactions'];
  API['/api/transactions'] = [...structuredClone(FIXTURE), {
    id: 'july', date: '2026-07-02', ledger: 'cashflow', type: 'income', amount: 1234, summary: '合成七月收入',
  }];
  const reset = async () => {
    globalThis.fetch = originalFetch;
    await renderCashflow();
    await pick('monthPick', MONTH);
    await pick('cfScope', 'all');
    if (text('[data-sort="date"] .sort-tri.active') !== '▼') {
      document.querySelector('[data-sort="date"]').click();
      await settleRender();
    }
    document.getElementById('toast-root').replaceChildren();
  };
  const snapshot = () => ({
    month: document.getElementById('monthPick').value,
    months: [...document.getElementById('monthPick').options].map(option => option.value),
    amount: summaryAmounts(),
    rows: rowIdsInOrder(),
    scope: document.getElementById('cfScope').value,
    pressed: [...document.querySelectorAll('[data-flow][aria-pressed="true"]')].map(el => el.dataset.flow),
    sort: document.querySelector('.sort-tri.active').parentElement.dataset.sort,
    direction: text('.sort-tri.active'),
  });
  const cases = [
    { id: 'monthPick', value: '2025-12', rows: ['y1'], month: '2025-12' },
    { id: 'monthPick', value: '2026-07', rows: ['july'], month: '2026-07' },
    { selector: '#cfPrev', rows: ['july'], month: '2026-07' },
    ...[['income', ['b1']], ['expense', ['b2', 'b3', 'b5', 'm1']], ['transfer', ['b4']]]
      .map(([flow, rows]) => ({ selector: `.cf-sum [data-flow="${flow}"]`, rows })),
    { id: 'cfScope', value: 'daily', rows: ['b1', 'b2', 'b3', 'b5', 'm1'] },
    { id: 'cfScope', value: 'income', rows: ['b1'] },
    { selector: '[data-sort="amount"]', rows: [...CASH_MONTH_IDS].sort(), order: ['b1', 'b4', 'b2', 'b3', 'b5', 'm1'] },
  ];
  try {
    for (const entry of cases) {
      await reset();
      const before = snapshot();
      assert.equal(before.month, MONTH);
      assert.equal(before.scope, 'all');
      let reads = 0;
      globalThis.fetch = async (url, init) => {
        if (String(url).split('?')[0] !== '/api/transactions') return originalFetch(url, init);
        reads++;
        return new Response(JSON.stringify({ error: '合成讀取失敗' }),
          { status: 500, headers: { 'Content-Type': 'application/json' } });
      };
      const act = async () => {
        if (entry.id) await pick(entry.id, entry.value);
        else { document.querySelector(entry.selector).click(); await settleRender(); }
      };
      await act();
      assert.equal(reads, 1, '此控制項確實發起失敗的讀取');
      assert.deepEqual(snapshot(), before, '失敗後控制項與資料一起回復，不標錯月份');
      assert.match(text('#toast-root .err'), /合成讀取失敗/);
      globalThis.fetch = originalFetch;
      await renderCashflow();
      assert.deepEqual(snapshot(), before, '再次成功重繪仍是回復後的狀態，沒有藏著失敗的選擇');
      await act();
      assert.deepEqual(rowIds(), entry.rows, '重選相同條件確實成功');
      if (entry.month) assert.equal(snapshot().month, entry.month);
      if (entry.order) assert.deepEqual(rowIdsInOrder(), entry.order);
    }
  } finally {
    API['/api/transactions'] = originalRows;
    await reset();
    await backToDaily();
  }
});

test('銀行收支切頁後讀取失敗：不得覆蓋新頁面或顯示過期錯誤', async () => {
  const { router } = await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  const originalFetch = globalThis.fetch;
  const originalHash = window.location.hash;
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  let reads = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).split('?')[0] !== '/api/transactions') return originalFetch(url, init);
    reads++;
    await delayed;
    return new Response(JSON.stringify({ error: '過期的合成錯誤' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } });
  };
  document.getElementById('toast-root').replaceChildren();
  const pending = renderCashflow();
  try {
    assert.equal(reads, 1, '切頁前已開始等待銀行收支讀取');
    globalThis.fetch = originalFetch;
    window.history.replaceState(null, '', '#cards');
    await router();
    const otherPage = document.getElementById('view').innerHTML;
    assert.match(text('#view'), /信用卡/);
    assert.equal(document.querySelector('.cashflow-workspace'), null);
    release();
    await pending;
    assert.equal(document.getElementById('view').innerHTML, otherPage);
    assert.equal(text('#toast-root'), '');
  } finally {
    release();
    await pending;
    globalThis.fetch = originalFetch;
    window.history.replaceState(null, '', originalHash);
    await router();
  }
});

test('夾具對照（只餵判準、不碰頁面）：固定資料兩本帳都有、兩半判準都踩到、而「用來源／帳戶名分」這種等價分法會分錯', () => {
  assert.deepEqual(FIXTURE.filter(isCardTx).map(t => t.id).sort(), CARD_IDS);
  assert.deepEqual(FIXTURE.filter(t => !isCardTx(t)).map(t => t.id).sort(), CASH_IDS);
  assert.equal(FIXTURE.find(t => t.id === 'c4').ledger, undefined, 'c4＝缺 ledger 的舊卡匯入，靠 source:stmt 判成 card');
  assert.equal(FIXTURE.find(t => t.id === 'm1').source, undefined, 'm1＝缺 ledger 缺 source 的舊手動列，排除法歸 cashflow');
  const c5 = FIXTURE.find(t => t.id === 'c5'), b5 = FIXTURE.find(t => t.id === 'b5');
  assert.ok(c5.ledger === 'card' && c5.source === undefined && c5.account !== '台新卡', 'c5＝明確 card 但無來源、帳戶不是卡');
  assert.ok(b5.ledger === 'cashflow' && b5.source === 'stmt' && b5.account === '台新卡', 'b5＝明確 cashflow 但來源是帳單、帳戶是卡');
  // 等價分法（頁面若偷換成這些，分堆看起來也「合理」）在這份夾具下會分錯——所以它們過不了後面兩題
  assert.notDeepEqual(FIXTURE.filter(t => t.source === 'stmt').map(t => t.id).sort(), CARD_IDS, '「來源是帳單匯入」不是官方判準');
  assert.notDeepEqual(FIXTURE.filter(t => t.account === '台新卡').map(t => t.id).sort(), CARD_IDS, '「帳戶名是卡」不是官方判準');
  assert.ok(FIXTURE.filter(t => !t.id.startsWith('y')).every(t => t.date.startsWith(MONTH)));
  assert.deepEqual(FIXTURE.filter(t => t.id.startsWith('y')).map(t => t.date).sort(), ['2025-03-09', '2025-12-04'], '同年兩個月份供年／月切換行為題使用');
});

test('共用排序：不認得的欄名（含原型上的名字）一律退回日期排序，不會撈到原型上的東西', async () => {
  await boot();
  const { sortRows } = await import('../public/modules/tx-sort.js');
  const list = [{ id: 'mid', date: '2025-03-05' }, { id: 'new', date: '2025-03-09' }, { id: 'old', date: '2025-03-01' }];
  const order = (/** @type {string} */ key, dir = 'desc') => sortRows(list, { key, dir }).map(t => t.id);
  assert.deepEqual([order('date'), order('date', 'asc')], [['new', 'mid', 'old'], ['old', 'mid', 'new']], '前提：夾具本來就不是照日期排的');
  for (const key of ['沒有這一欄', '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.deepEqual([order(key), order(key, 'asc')], [order('date'), order('date', 'asc')], key);
  }
});

test('銀行收支頁：支出只算現金流帳本（房租＋繳卡費＋手動），刷卡明細一筆都不進來', async () => {
  await boot();
  const { cashflowDescriptionLines } = await import('../public/modules/cashflow-model.js');
  const { sortRows } = await import('../public/modules/tx-sort.js');
  // 先守住夾具的辨識力，避免改資料後錯用排序欄位也得到相同列序；頁面接線仍由點擊後的固定期望值驗證。
  const sortFixture = FIXTURE.filter(t => !isCardTx(t) && t.date.startsWith(MONTH));
  const orderBy = pick => sortRows(sortFixture.map(t => ({ ...t, note: pick(t) })), { key: 'note', dir: 'asc' }).map(t => t.id);
  const summaryOrder = orderBy(t => cashflowDescriptionLines(t).summary);
  const remarkOrder = orderBy(t => cashflowDescriptionLines(t).note);
  const legacyOrder = orderBy(t => t.note);
  assert.notDeepEqual(summaryOrder, remarkOrder, '排序夾具：第一行與第二行必須不同序');
  assert.notDeepEqual(summaryOrder, legacyOrder, '排序夾具：第一行與舊 note 必須不同序');
  assert.notDeepEqual(remarkOrder, legacyOrder, '排序夾具：第二行與舊 note 必須不同序');
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  await renderCashflow();
  assert.equal(document.querySelector('#monthPick').value, MONTH);
  assert.deepEqual([...document.querySelectorAll('.cf-sum [data-flow]')].map(el => el.dataset.flow), ['income', 'expense', 'transfer', 'once']);
  assert.equal(document.querySelector('.cf-sum [aria-pressed="true"]'), null, '預設看日常收支，主卡上沒有按下的');
  assert.equal(text('.cf-bar.expense .cf-amt'), '2.7萬', `支出＝wan(${BANK_EXPENSE})：房租＋繳卡費＋b5＋手動聚餐；任何一筆刷卡混進來就不是 2.7`);
  assert.equal(text('.cf-bar.income .cf-amt'), '6.0萬', `收入＝wan(${BANK_INCOME})`);
  assert.equal(text('.cf-sum [data-flow="transfer"] .cf-amt'), '2.0萬', '內轉格只計轉出金額');
  assert.equal(text('.cf-sum .ov-v'), '+3.3萬', `日常淨現金流＝+wan(${BANK_INCOME - BANK_EXPENSE})`);
  assert.equal(document.querySelector('.cf-sum [data-flow="transfer"]').getAttribute('aria-label'), '內轉 20,000 元（只計轉出），只看內轉明細');
  assert.equal(text('.cf-sum-foot > span'), '未計入日常收支');
  assert.equal(text('.cf-sum [data-flow="transfer"] small'), '只計轉出', '內轉格上看得到只計轉出，不必開說明才知道（收支記帳與匯入契約「銀行收支月摘要的內轉金額」）');
  assert.deepEqual(rowIds(), ['b1', 'b2', 'b3', 'b5', 'm1'], '日常明細＝所選月份的收入與支出；繳卡費 b3 留在這頁，內轉 b4 與去年 y1 不混進來');
  const ledgerSection = document.querySelector('.cashflow-ledger-section');
  assert.ok(document.querySelector('.cf-sum').compareDocumentPosition(ledgerSection) & 4, '主卡排在明細前面');
  assert.ok(ledgerSection.querySelector('.cf-filters').compareDocumentPosition(ledgerSection.querySelector('table')) & 4, '篩選在明細表上方');
  assert.equal(text('#cashflow-ledger-title').replace(text('.cf-count'), ''), '交易明細');
  assert.equal(text('.cf-count'), '5 筆');

  for (const [flow, ids] of [['income', ['b1']], ['expense', ['b2', 'b3', 'b5', 'm1']], ['transfer', ['b4']]]) {
    document.querySelector(`.cf-sum [data-flow="${flow}"]`).click();
    await settleRender();
    assert.deepEqual(rowIds(), ids, `點${flow}只顯示那一種明細`);
    assert.equal(document.querySelector(`.cf-sum [data-flow="${flow}"]`).getAttribute('aria-pressed'), 'true');
  }
  document.querySelector('.cf-sum [data-flow="transfer"]').click();
  await settleRender();
  assert.deepEqual(rowIds(), ['b1', 'b2', 'b3', 'b5', 'm1'], '再點一次回到日常收支');
  await pick('cfScope', 'all');
  assert.deepEqual(rowIds(), CASH_MONTH_IDS, '全部交易＝所選月份六筆現金流');

  API['/api/transactions'].push({ id: 'b6', date: '2026-08-19', ledger: 'cashflow', source: 'bank',
    type: 'transfer', dir: 'in', category: '內轉', subcategory: '內轉入', amount: 30000,
    account: '台新活存', bankSummary: '合成轉入', bankNote: '' });
  await renderCashflow();
  assert.equal(text('.cf-sum [data-flow="transfer"] .cf-amt'), '2.0萬', '同月轉入不應把內轉格加大');
  API['/api/transactions'] = API['/api/transactions'].filter(t => t.id !== 'b6');
  await renderCashflow();

  const b3 = cfRow('b3');
  assert.equal(b3?.querySelector('td')?.textContent, '8/12', '日期格真的接上月／日格式器');
  assert.equal(b3?.querySelector('.cf-note-summary')?.textContent, 'A-summary');
  assert.equal(b3?.querySelector('.cf-note-remark')?.textContent, 'B-note');
  assert.ok(b3?.querySelector('.cf-note')?.firstElementChild?.classList.contains('cf-note-summary'), '摘要必須是第一行');
  assert.ok(b3?.querySelector('.cf-note')?.lastElementChild?.classList.contains('cf-note-remark'), '備註必須是第二行');
  const { icon } = await import('../public/modules/icons.js');
  // 每一列前面的分類小圖示真的接上分類：沒分類的帳單列 b3 與內轉 b4 各落到自己的預設，對照表本身由 cashflow-ledger-view 守
  for (const [id, shape] of [['b1', 'briefcase'], ['b2', 'house'], ['b3', 'receipt-text'], ['b4', 'arrow-left-right'], ['m1', 'utensils']]) {
    const mark = cfRow(id)?.querySelector('.cf-name > .cf-mark');
    const drawn = document.createElement('template');
    drawn.innerHTML = icon(shape, 18);   // 經過一次瀏覽器解析再比，自閉合標籤的寫法才一致
    assert.equal(mark?.innerHTML, drawn.innerHTML, `${id} 前面是 ${shape}`);
    assert.equal(mark?.getAttribute('aria-hidden'), 'true', '分類名稱就在同一列的分類欄，圖示不再唸一次');
    assert.match(mark?.getAttribute('style') ?? '', /^--tone:#[0-9A-F]{6}$/i);
  }

  document.querySelector('th[data-sort="note"]')?.click();
  await settleRender();
  assert.deepEqual(rowIdsInOrder(), ['b3', 'b1', 'b2', 'b4', 'b5', 'm1'], '摘要升冪要依畫面第一行，不依第二行備註或隱藏的 note');

  await pick('monthPick', '2025-12');
  assert.equal(document.querySelector('#monthPick').value, '2025-12');
  assert.equal(document.querySelector('.cf-sum').getAttribute('aria-label'), '2025 年 12 月銀行收支摘要');
  assert.deepEqual(rowIds(), ['y1']);
  await pick('monthPick', '2025-03');
  assert.equal(document.querySelector('.cf-sum').getAttribute('aria-label'), '2025 年 3 月銀行收支摘要');
  assert.deepEqual(rowIds(), ['y2']);
  await pick('monthPick', MONTH);
});

test('銀行收支整頁：只剩一欄帳單文字時，第一行退讀舊說明、第二行顯示破折號', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  const original = API['/api/transactions'];
  const base = { date: `${MONTH}-04`, ledger: 'cashflow', source: 'bank', type: 'expense', amount: 100, account: '合成帳戶' };
  try {
    API['/api/transactions'] = [
      { ...base, id: 'half-summary', note: '只有摘要時的舊說明', bankSummary: '不完整的帳單摘要' },
      { ...base, id: 'half-note', note: '只有備註時的舊說明', bankNote: '不完整的帳單備註' },
    ];
    await renderCashflow();
    assert.deepEqual(rowIds(), ['half-note', 'half-summary'], '兩種半份資料都必須真的出現在整頁');
    for (const [id, firstLine] of [['half-summary', '只有摘要時的舊說明'], ['half-note', '只有備註時的舊說明']]) {
      const row = cfRow(id);
      assert.equal(row?.querySelector('.cf-note-summary')?.textContent, firstLine, `${id} 不可拿半份帳單文字充當完整原文`);
      assert.equal(row?.querySelector('.cf-note-remark')?.textContent, '—', `${id} 沒有可用第二行時須顯示破折號`);
    }
  } finally {
    API['/api/transactions'] = original;
    await renderCashflow();
  }
});

test('銀行收支整頁：第二行缺值或明確清空都顯示破折號', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  const original = API['/api/transactions'];
  const base = { date: `${MONTH}-04`, ledger: 'cashflow', type: 'expense', amount: 100, account: '合成帳戶' };
  try {
    API['/api/transactions'] = [
      { ...base, id: 'manual-empty', note: '舊手動第一行' },
      { ...base, id: 'bank-empty', source: 'bank', note: '銀行舊說明', bankSummary: '銀行摘要', bankNote: '' },
      { ...base, id: 'cleared-remark', source: 'bank', summary: '自訂摘要', remark: '', bankSummary: '原始摘要', bankNote: '不可蓋回的原始備註' },
    ];
    await renderCashflow();
    assert.deepEqual(rowIds(), ['bank-empty', 'cleared-remark', 'manual-empty']);
    for (const [id, firstLine] of [['manual-empty', '舊手動第一行'], ['bank-empty', '銀行摘要'], ['cleared-remark', '自訂摘要']]) {
      const row = cfRow(id);
      assert.equal(row?.querySelector('.cf-note-summary')?.textContent, firstLine);
      assert.equal(row?.querySelector('.cf-note-remark')?.textContent, '—', `${id} 的第二行不能空白，也不能蓋回原始備註`);
    }
  } finally {
    API['/api/transactions'] = original;
    await renderCashflow();
  }
});

test('銀行收支整頁：月份選單列出每個有紀錄的月份（新到舊），選哪個月就切到哪個月', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  const original = API['/api/transactions'];
  const base = { ledger: 'cashflow', type: 'expense', amount: 100, account: '合成帳戶', note: '月份選單合成資料' };
  try {
    API['/api/transactions'] = [
      { ...base, id: 'new-aug', date: '2026-08-04' },
      { ...base, id: 'old-aug', date: '2025-08-04' },
      { ...base, id: 'old-dec', date: '2025-12-04' },
    ];
    await renderCashflow();
    await pick('monthPick', '2026-08');
    assert.deepEqual(rowIds(), ['new-aug'], '先確定起點是 2026 年 8 月');
    assert.deepEqual([...document.querySelector('#monthPick').options].map(option => option.value), ['2026-08', '2025-12', '2025-08'],
      '跨年的月份都在同一個選單，沒有紀錄的月份不列');
    await pick('monthPick', '2025-08');
    assert.equal(document.querySelector('#monthPick').value, '2025-08');
    assert.equal(document.querySelector('.cf-sum').getAttribute('aria-label'), '2025 年 8 月銀行收支摘要');
    assert.deepEqual(rowIds(), ['old-aug'], '明細也必須真的切到去年 8 月');
  } finally {
    API['/api/transactions'] = original;
    await renderCashflow();
    await backToDaily();
  }
});

test('信用卡費頁：本月消費只算信用卡帳本（含缺 ledger 的舊卡匯入），薪資／房租／繳卡費／內轉都不進來', async () => {
  await boot();
  const { renderTransactions } = await import('../public/modules/transactions.js');
  await renderTransactions();
  assert.equal(document.querySelector('#monthSel').value, MONTH);
  assert.equal(text('[data-kind="spend"] .stat'), '7,500 元', `本月消費＝money(${CARD_SPEND})：五筆刷卡（含無來源的 c5）；不等於繳卡費 6,900`);
  assert.equal(text('[data-kind="count"] .stat'), String(CARD_IDS.length));
  assert.deepEqual(rowIds(), CARD_IDS, '明細＝五筆刷卡；繳卡費 b3 與來源是帳單的 b5 都不在這頁（否則同一筆錢兩頁各算一次）');
  const cats = [...document.querySelectorAll('.credit-mobile-only .credit-category-label')].map(el => el.textContent.replace(/\s+/g, ''));
  assert.deepEqual(cats, ['購物3,000元', '飲食2,500元', '交通2,000元']);
});

test('信用卡年月選單：只列卡帳月份，跨年保留同月或回退該年最新月，與手機選單同步', async () => {
  await boot();
  const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
  const original = API['/api/transactions'];
  const card = (id, date, amount) => ({ ...FIXTURE[0], id, date, amount });
  API['/api/transactions'] = [
    card('a', '2026-08-01', 80), card('b', '2026-03-01', 30),
    card('c', '2025-12-01', 120), card('d', '2025-03-01', 31),
    { ...FIXTURE[5], id: 'not-card', date: '2027-01-01', amount: 999999 },
  ];
  const select = async (id, value) => {
    const el = document.getElementById(id);
    el.focus();
    el.value = value;
    el.dispatchEvent(new globalThis.Event('change', { bubbles: true }));
    await settleRender();
  };
  try {
    await renderTransactions();   // 匯入帳單的時候，這一頁一定已經畫過
    setMonthFilter('2025-12');
    await renderTransactions();
    assert.equal(document.getElementById('monthSel').value, '2025-12', '匯入帳單之後，跳到帳單的那個月');
    setMonthFilter('2026-08');
    await renderTransactions();
    assert.equal(text('.credit-head .credit-desktop-only'), '列出信用卡帳單的每一筆消費並做分類統計');
    const mobileCategory = document.querySelector('.credit-category-panel.credit-mobile-only');
    const desktopCategory = document.querySelector('.credit-category-panel.credit-desktop-only');
    const ledger = document.querySelector('.credit-ledger-section');
    assert.equal(document.querySelector('.credit-overview-grid').getAttribute('aria-label'), '本月信用卡摘要');
    assert.equal(desktopCategory.getAttribute('aria-label'), '本月消費分類');
    assert.ok(mobileCategory.compareDocumentPosition(ledger) & globalThis.Node.DOCUMENT_POSITION_FOLLOWING,
      '手機分類維持在明細之前');
    assert.ok(ledger.compareDocumentPosition(desktopCategory) & globalThis.Node.DOCUMENT_POSITION_FOLLOWING,
      '桌機分類的 DOM 與視覺順序同在明細之後');
    assert.deepEqual([...document.querySelectorAll('#creditYearSel option')].map(el => el.value), ['2026', '2025']);
    await select('creditYearSel', '2025');
    assert.equal(document.getElementById('creditMonthSel').value, '12');
    assert.equal(document.getElementById('monthSel').value, '2025-12');
    assert.equal(document.activeElement.id, 'creditYearSel');
    assert.deepEqual(rowIds(), ['c']);
    assert.equal(text('[data-kind="spend"] .stat'), '120 元');
    await select('creditMonthSel', '03');
    assert.equal(document.getElementById('monthSel').value, '2025-03');
    assert.equal(document.activeElement.id, 'creditMonthSel');
    assert.deepEqual(rowIds(), ['d']);
    await select('creditYearSel', '2026');
    assert.equal(document.getElementById('monthSel').value, '2026-03', '目標年份也有三月時保留三月');
    assert.deepEqual(rowIds(), ['b']);
    await select('monthSel', '2025-12');
    assert.equal(document.getElementById('creditYearSel').value, '2025');
    assert.equal(document.getElementById('creditMonthSel').value, '12');
    assert.deepEqual(rowIds(), ['c']);
    API['/api/transactions'] = [];
    await renderTransactions();
    assert.equal(text('[data-kind="spend"] .stat'), '0 元');
    assert.equal(text('[data-kind="count"] .stat'), '0');
    assert.deepEqual([...document.querySelectorAll('#creditYearSel option')].map(el => el.value), ['2025']);
    assert.deepEqual([...document.querySelectorAll('#creditMonthSel option')].map(el => el.value), ['12']);
  } finally {
    API['/api/transactions'] = original;
    setMonthFilter(MONTH);
    await renderTransactions();
  }
});

test('信用卡年月選單：連續切年、切月時採用畫面上最新的年月', async () => {
  await boot();
  const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
  const original = API['/api/transactions'];
  const card = (id, date) => ({ ...FIXTURE[0], id, date });
  const change = (id, value) => {
    const el = document.getElementById(id);
    el.value = value;
    el.dispatchEvent(new globalThis.Event('change', { bubbles: true }));
  };
  try {
    API['/api/transactions'] = [
      card('new-aug', '2026-08-01'), card('new-mar', '2026-03-01'),
      card('old-dec', '2025-12-01'), card('old-mar', '2025-03-01'),
    ];
    setMonthFilter('2026-08');
    await renderTransactions();
    change('creditYearSel', '2025');
    assert.deepEqual([...document.querySelectorAll('#creditMonthSel option')].map(el => el.value), ['12', '03'], '年份一變就要換成該年的月份選項');
    change('creditMonthSel', '03');
    await settleRender();
    assert.equal(document.getElementById('monthSel').value, '2025-03');
    assert.deepEqual(rowIds(), ['old-mar']);

    setMonthFilter('2026-08');
    await renderTransactions();
    change('creditMonthSel', '03');
    change('creditYearSel', '2025');
    await settleRender();
    assert.equal(document.getElementById('monthSel').value, '2025-03');
    assert.deepEqual(rowIds(), ['old-mar']);
  } finally {
    API['/api/transactions'] = original;
    setMonthFilter(MONTH);
    await renderTransactions();
  }
});

test('信用卡年月選單：讀取失敗時退回最後成功顯示的年份與月份', async () => {
  await boot();
  const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
  const original = API['/api/transactions'];
  const card = (id, date) => ({ ...FIXTURE[0], id, date });
  try {
    API['/api/transactions'] = [card('new-aug', '2026-08-01'), card('new-mar', '2026-03-01'), card('old-aug', '2025-08-01')];
    setMonthFilter('2026-08');
    await renderTransactions();
    failedGetPath = '/api/accounts';
    const year = document.getElementById('creditYearSel');
    year.value = '2025';
    year.dispatchEvent(new globalThis.Event('change', { bubbles: true }));
    await settleRender();
    assert.equal(document.getElementById('creditYearSel').value, '2026');
    assert.equal(document.getElementById('creditMonthSel').value, '08');
    assert.equal(document.getElementById('monthSel').value, '2026-08');
    assert.deepEqual(rowIds(), ['new-aug']);
    assert.match(text('#toast-root'), /載入失敗/);
    failedGetPath = '';
    const month = document.getElementById('creditMonthSel');
    month.value = '03';
    month.dispatchEvent(new globalThis.Event('change', { bubbles: true }));
    await settleRender();
    assert.equal(document.getElementById('monthSel').value, '2026-03');
    assert.deepEqual(rowIds(), ['new-mar']);
    failedGetPath = '/api/accounts';
    document.querySelector('[data-sort="amount"]').click();
    await settleRender();
    assert.equal(text('[data-sort="date"] .sort-tri.active'), '▼', '失敗時仍顯示上次成功的排序');
    failedGetPath = '';
    document.querySelector('[data-sort="amount"]').click();
    await settleRender();
    assert.equal(text('[data-sort="amount"] .sort-tri.active'), '▼', '重試同一排序欄應是第一次點選的方向');
  } finally {
    failedGetPath = '';
    API['/api/transactions'] = original;
    setMonthFilter(MONTH);
    await renderTransactions();
  }
});

test('編輯收支：桌機欄位成對排列，摘要與備註分開寫，舊說明只讀相容', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  await renderCashflow();
  await backToDaily();

  document.querySelector('[data-edit="b2"]')?.click();
  const labels = [...document.querySelectorAll('#modalForm .form-grid > div > label')].map(el => el.textContent);
  assert.deepEqual(labels.slice(0, 7), ['金流', '日期 *', '銀行帳戶', '金額 *', '分類', '子分類', '摘要']);
  for (const id of ['f_summary', 'f_remark']) {
    assert.ok(document.querySelector('#' + id)?.parentElement?.classList.contains('cashflow-text-divider'),
      `${id} 上方要有獨立分隔線`);
  }
  assert.equal(document.querySelector('#f_applySameSummary')?.closest('.full')?.querySelector('label')?.textContent,
    '相同摘要是否一起修改（目前 0 筆）');
  assert.equal(document.querySelector('#f_applySameRemark')?.closest('.full')?.querySelector('label')?.textContent,
    '相同備註是否一起修改（目前 0 筆）');
  assert.equal(document.querySelector('#f_summary')?.value, 'C-summary');
  assert.equal(document.querySelector('#f_remark')?.value, 'A-note', '銀行備註預設帶入帳單原文');
  document.querySelector('#f_summary').value = '自己寫的摘要';
  document.querySelector('#f_remark').value = '自己補充的備註';
  document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  await settleRender();
  assert.equal(lastWrite?.path, '/api/transactions/b2');
  assert.equal(lastWrite?.body.summary, '自己寫的摘要');
  assert.equal(lastWrite?.body.remark, '自己補充的備註');
  assert.equal(Object.hasOwn(lastWrite.body, 'note'), false, '兩行都不可寫入舊說明');
  assert.equal(Object.hasOwn(lastWrite.body, 'bankSummary'), false, '帳單摘要原文不可回送寫入');
  assert.equal(Object.hasOwn(lastWrite.body, 'bankNote'), false, '帳單原文不可回送寫入');
  const saved = cfRow('b2');
  assert.equal(saved?.querySelector('.cf-note-summary')?.textContent, '自己寫的摘要');
  assert.equal(saved?.querySelector('.cf-note-remark')?.textContent, '自己補充的備註');

  document.querySelector('[data-edit="b5"]')?.click();
  assert.equal(document.querySelector('#f_summary')?.value, 'E-summary');
  assert.equal(document.querySelector('#f_remark')?.value, 'E-note');
  document.querySelector('#f_remark').value = '另存備註';
  document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  await settleRender();
  assert.equal(lastWrite?.path, '/api/transactions/b5');
  assert.equal(lastWrite?.body.remark, '另存備註');
  assert.equal(Object.hasOwn(lastWrite.body, 'note'), false);

  document.querySelector('[data-edit="m1"]')?.click();
  assert.equal(document.querySelector('#f_summary')?.value, 'F-existing-note', '舊手動記錄讀出第一行');
  assert.equal(document.querySelector('#f_remark')?.value, '', '舊手動記錄沒有第二行');
  document.querySelector('#f_summary').value = '新的手動摘要';
  document.querySelector('#f_remark').value = '新的手動備註';
  document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  await settleRender();
  assert.equal(lastWrite?.path, '/api/transactions/m1');
  assert.equal(lastWrite?.body.summary, '新的手動摘要');
  assert.equal(lastWrite?.body.remark, '新的手動備註');
  assert.equal(Object.hasOwn(lastWrite.body, 'note'), false, '舊說明不再寫入');
});

test('標成一次性：只送這一格；上面的收入、支出跳過它，另外列一行，那一列有標籤；內轉不給標', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  await renderCashflow();
  // 標成一次性的那筆離開日常收支，內轉本來就不在日常：用「全部交易」才看得到這幾列
  await pick('cfScope', 'all');
  const amount = (/** @type {string} */ flow) => text(`.cf-bar.${flow} .cf-amt`);
  const before = amount('expense');
  const mark = async (/** @type {string} */ id, /** @type {string} */ value) => {
    document.querySelector(`[data-edit="${id}"]`)?.click();
    document.querySelector('#f_oneOff').value = value;
    document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    await settleRender();
  };
  await mark('b2', 'true');
  assert.deepEqual(lastWrite, { path: '/api/transactions/b2', body: { oneOff: true } });
  assert.equal(amount('expense'), '1.2萬', '支出 27,200 扣掉一次性的 15,000');
  assert.equal(amount('income'), '6.0萬');
  assert.match(document.querySelector('.cf-sum [data-flow="once"]').getAttribute('aria-label'), /^一次性收支 1 筆，淨額 −15,000 元，/);
  assert.equal(text('.cf-sum [data-flow="once"] .cf-amt'), '−1.5萬');
  assert.equal(cfRow('b2')?.querySelector('.cf-oneoff')?.textContent, '一次性');

  document.querySelector('[data-edit="b4"]')?.click();
  const box = document.querySelector('#f_oneOff').closest('.full');
  assert.equal(box.hidden, true, '內轉本來就不算收支');
  document.querySelector('#f_flow').value = 'expense';
  document.querySelector('#f_flow').onchange();
  assert.equal(box.hidden, false);
  document.querySelector('[data-cancel]').click();

  // 標過的那一筆改成內轉：那一格跟著藏起來，留在格子裡的「是」要一起取消，不然改回支出時又冒出來
  document.querySelector('[data-edit="b2"]')?.click();
  document.querySelector('#f_flow').value = 'transfer';
  document.querySelector('#f_flow').onchange();
  assert.equal(document.querySelector('#f_oneOff').value, 'true', '對照：格子裡還是「是」');
  document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  await settleRender();
  assert.equal(lastWrite?.body.type, 'transfer');
  assert.equal(lastWrite?.body.oneOff, false);
  document.querySelector('[data-edit="b2"]')?.click();
  document.querySelector('#f_flow').value = 'expense';
  document.querySelector('#f_flow').onchange();
  document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  await settleRender();

  await mark('b2', 'true');
  await mark('b2', 'false');
  assert.equal(amount('expense'), before);
  assert.equal(document.querySelector('.cf-oneoff'), null);
  await backToDaily();
});

test('內轉身上留著標記：改回支出看得到「是」，選「否」真的送出去；沒去動就照舊不送', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  API['/api/transactions'].push({ ...FIXTURE.find(t => t.id === 'b2'), id: 'left', type: 'transfer', category: '內轉', subcategory: '內轉出', oneOff: true });
  await renderCashflow();
  await pick('cfScope', 'all');
  const back = async (/** @type {string|null} */ choose) => {
    document.querySelector('[data-edit="left"]')?.click();
    document.querySelector('#f_flow').value = 'expense';
    document.querySelector('#f_flow').onchange();
    assert.equal(document.querySelector('#f_oneOff').value, 'true');
    if (choose) document.querySelector('#f_oneOff').value = choose;
    document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    await settleRender();
    assert.equal(lastWrite?.path, '/api/transactions/left');
    return lastWrite.body;
  };
  const kept = await back(null);
  assert.deepEqual([kept.type, Object.hasOwn(kept, 'oneOff')], ['expense', false]);
  API['/api/transactions'] = API['/api/transactions'].map(t => t.id === 'left' ? { ...t, type: 'transfer', category: '內轉' } : t);
  await renderCashflow();
  assert.equal((await back('false')).oneOff, false);
  assert.equal(cfRow('left')?.querySelector('.cf-oneoff'), null);
  API['/api/transactions'] = API['/api/transactions'].filter(t => t.id !== 'left');
  await renderCashflow();
  await backToDaily();
});

test('舊版服務忽略新欄位時不可誤報儲存成功，編輯窗須保留', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  await renderCashflow();
  legacyDropCashflowText = true;
  document.querySelector('[data-edit="b3"]')?.click();
  document.querySelector('#f_summary').value = '修改後摘要';
  document.querySelector('#f_remark').value = '修改後備註';
  document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  await settleRender();
  assert.ok(document.querySelector('#modal-root #modalForm'), '未儲存的新文字必須留在表單內');
  assert.match(text('#toast-root .toast:last-child'), /摘要.*備註.*未儲存/);
  const row = cfRow('b3');
  assert.equal(row?.querySelector('.cf-note-summary')?.textContent, 'A-summary');
  assert.equal(row?.querySelector('.cf-note-remark')?.textContent, 'B-note');
  legacyDropCashflowText = false;
});

test('勾選相同摘要與備註後，編輯請求確實帶上兩個明確選項', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  const same = { ...FIXTURE.find(t => t.id === 'b2'), date: '2026-08-07' };
  API['/api/transactions'].push({ ...same, id: 'b2-sibling' }, { ...same, id: 'b2-card', ledger: 'card' });   // 刷卡明細字一樣也不算：存檔時後端不會改到它
  await renderCashflow();
  document.querySelector('[data-edit="b2"]')?.click();
  assert.equal(document.querySelector('#f_applySameSummary')?.closest('.full')?.querySelector('label')?.textContent,
    '相同摘要是否一起修改（目前 1 筆）');
  assert.equal(document.querySelector('#f_applySameRemark')?.closest('.full')?.querySelector('label')?.textContent,
    '相同備註是否一起修改（目前 1 筆）');
  document.querySelector('#f_summary').value = '同步後摘要';
  document.querySelector('#f_remark').value = '同步後備註';
  document.querySelector('#f_applySameSummary').value = 'true';
  document.querySelector('#f_applySameRemark').value = 'true';
  document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  await settleRender();
  assert.equal(lastWrite?.body.applySameSummary, true);
  assert.equal(lastWrite?.body.applySameRemark, true);
  API['/api/transactions'] = API['/api/transactions'].filter(t => !['b2-sibling', 'b2-card'].includes(t.id));
});

test('只有帶完整帳單原文的編輯提示才宣稱未來相同原文匯入會套用', async () => {
  await boot();
  const { renderCashflow } = await import('../public/modules/cashflow.js');
  await renderCashflow();
  document.querySelector('[data-edit="b2"]')?.click();
  document.querySelector('#f_summary').value = '再改摘要';
  document.querySelector('#f_applySameSummary').value = 'true';
  document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  await settleRender();
  assert.match(text('#toast-root .toast:last-child'), /未來相同帳單原文匯入也適用/);

  document.querySelector('[data-edit="m1"]')?.click();
  document.querySelector('#f_summary').value = '手動改摘要';
  document.querySelector('#f_applySameSummary').value = 'true';
  document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  await settleRender();
  const manualToast = text('#toast-root .toast:last-child');
  assert.match(manualToast, /摘要同步 1 筆/);
  assert.doesNotMatch(manualToast, /未來相同帳單原文匯入也適用/);
});


test('信用卡消費日：桌機只顯示月日，編輯仍保留完整日期', async () => {
  await boot();
  const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
  const original = API['/api/transactions'];
  try {
    API['/api/transactions'] = [{ ...FIXTURE[0], date: '2026-08-03' }];
    setMonthFilter('2026-08');
    await renderTransactions();
    const row = document.querySelector('[data-edit="c1"]').closest('tr');
    assert.equal(row.cells[0].querySelector('.credit-desktop-only').textContent, '8/3');
    assert.equal(row.cells[0].querySelector('.credit-mobile-only').textContent, '2026-08-03');
    assert.equal(row.cells[0].title, '2026-08-03');
    row.querySelector('[data-edit]').click();
    assert.equal(document.querySelector('#f_date').value, '2026-08-03');
    document.querySelector('#modal-root .x-close').click();
  } finally {
    API['/api/transactions'] = original;
    setMonthFilter(MONTH);
    await renderTransactions();
  }
});


test('信用卡說明選擇：同名跨月計數、預設不同步，分類與說明各自送出', async () => {
  await boot();
  const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
  const original = API['/api/transactions'];
  const fixture = { ...FIXTURE[0], storeKey: '星巴克', stmtRef: 'c|2026-08-03|100|星巴克', note: '下午咖啡' };
  try {
    for (const [noteSync, categorySync] of [[false, false], [true, false], [false, true], [true, true]]) {
      API['/api/transactions'] = [fixture,
        { ...fixture, id: 'old-month', date: '2026-07-03', storeKey: '另一品牌' },
        { ...fixture, id: 'other-note', note: '其他說明' },
        { ...fixture, id: 'bank-note', ledger: 'cashflow', source: 'bank' }];
      setMonthFilter(MONTH);
      await renderTransactions();
      document.querySelector('[data-edit="c1"]').click();
      const select = document.querySelector('#f_applySameNote');
      assert.equal(select.value, 'false');
      assert.equal(select.getAttribute('aria-describedby'), 'credit-note-sync-help');
      assert.match(text('#credit-note-sync-help'), /其他月份與卡片/);
      assert.match(text('#credit-note-sync-help'), /未來名稱，即使其他明細為 0 筆/);
      assert.match(text('#credit-note-sync-help'), /同步清空.*保留分類規則/);
      assert.equal(select.closest('.full').querySelector('label').textContent, '同時套用「消費說明」到其他相同的說明（共 1 筆）');
      assert.equal(document.querySelector('#f_applyAll').closest('.full').querySelector('label').textContent, '同時套用「分類」「子分類」到其他相同的店家（共 1 筆）');
      assert.equal(document.querySelector('#f_applyAll').value, 'false');
      select.value = String(noteSync);
      document.querySelector('#f_applyAll').value = String(categorySync);
      document.querySelector('#f_note').value = '聚會咖啡';
      lastWrite = null;
      document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
      await settleRender();
      assert.equal(lastWrite.path, '/api/transactions/c1');
      assert.equal(lastWrite.body.note, '聚會咖啡');
      assert.equal(lastWrite.body.applySameNote, noteSync ? true : undefined);
      assert.equal(lastWrite.body.expectedNote, noteSync ? '下午咖啡' : undefined);
      assert.equal(lastWrite.body.applyAll, categorySync ? true : undefined);
      assert.equal(document.querySelector('#modalForm'), null, '成功儲存才關閉表單');
      if (noteSync) assert.match(text('#toast-root .toast:last-child'), /未來相同帳單原文也會套用/);
    }
  } finally {
    API['/api/transactions'] = original;
    setMonthFilter(MONTH);
    await renderTransactions();
  }
});

test('信用卡說明選擇：只有單筆仍可記住未來，伺服器未回同步結果須保留表單提示待核對', async () => {
  await boot();
  const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
  const original = API['/api/transactions'];
  try {
    API['/api/transactions'] = [{ ...FIXTURE[0], stmtRef: 'c|2026-08-03|100|測試商家', note: '單一說明' }];
    setMonthFilter(MONTH);
    await renderTransactions();
    document.querySelector('[data-edit="c1"]').click();
    assert.equal(document.querySelector('#f_applySameNote').closest('.full').querySelector('label').textContent, '同時套用「消費說明」到其他相同的說明（共 0 筆）');
    document.querySelector('#f_note').value = '新說明';
    document.querySelector('#f_applySameNote').value = 'true';
    legacyDropCardNoteSync = true;
    document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    await settleRender();
    assert.equal(lastWrite.body.applySameNote, true);
    assert.ok(document.querySelector('#modalForm'));
    assert.match(text('#toast-root .toast:last-child'), /資料可能已儲存/);
    document.querySelector('#modal-root .x-close').click();
  } finally {
    legacyDropCardNoteSync = false;
    API['/api/transactions'] = original;
    setMonthFilter(MONTH);
    await renderTransactions();
  }
});
function installRecoveryRows() {
  const card = (id, date) => ({ ...FIXTURE[0], id, date });
  API['/api/transactions'] = [card('recovery-aug', '2026-08-01'), card('recovery-mar', '2026-03-01'), card('recovery-old', '2025-08-01'), card('recovery-old-mar', '2025-03-01')];
}
function selectRecovery(id, value) {
  const el = document.getElementById(id); el.value = value;
  el.dispatchEvent(new globalThis.Event('change', { bubbles: true }));
}
function assertRecoveryPeriod(year, month, ids) {
  assert.equal(document.getElementById('creditYearSel').value, year);
  assert.equal(document.getElementById('creditMonthSel').value, month);
  assert.deepEqual(rowIds(), ids);
}

test('信用卡載入回復｜切年失敗後排序成功仍停在已顯示月份', async () => {
  await boot();
  const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
  const original = API['/api/transactions'];
  try {
    installRecoveryRows(); setMonthFilter('2026-08'); await renderTransactions();
    document.getElementById('toast-root').replaceChildren();
    failedGetPath = '/api/accounts';
    selectRecovery('creditYearSel', '2025'); await settleRender();
    assert.match(text('#toast-root'), /測試載入失敗/);
    assertRecoveryPeriod('2026', '08', ['recovery-aug']);
    failedGetPath = '';
    document.querySelector('[data-sort="amount"]').click(); await settleRender();
    assertRecoveryPeriod('2026', '08', ['recovery-aug']);
  } finally { failedGetPath = ''; API['/api/transactions'] = original; setMonthFilter(MONTH); await renderTransactions(); }
});

test('信用卡載入回復｜新成功月份之後失敗再成功保留新回復點', async () => {
  await boot();
  const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
  const original = API['/api/transactions'];
  try {
    installRecoveryRows(); setMonthFilter('2026-08'); await renderTransactions();
    selectRecovery('creditMonthSel', '03'); await settleRender();
    assertRecoveryPeriod('2026', '03', ['recovery-mar']);
    document.getElementById('toast-root').replaceChildren();
    failedGetPath = '/api/accounts';
    document.querySelector('[data-sort="amount"]').click(); await settleRender();
    assert.match(text('#toast-root'), /測試載入失敗/);
    assertRecoveryPeriod('2026', '03', ['recovery-mar']);
    failedGetPath = '';
    document.querySelector('[data-sort="amount"]').click(); await settleRender();
    assertRecoveryPeriod('2026', '03', ['recovery-mar']);
  } finally { failedGetPath = ''; API['/api/transactions'] = original; setMonthFilter(MONTH); await renderTransactions(); }
});

test('信用卡載入回復｜新請求失敗已呈現後舊失敗不再插入提示', async () => {
  await boot();
  const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
  const original = API['/api/transactions'], originalFetch = globalThis.fetch;
  const pending = [];
  try {
    installRecoveryRows(); setMonthFilter('2026-08'); await renderTransactions();
    document.getElementById('toast-root').replaceChildren();
    globalThis.fetch = (url, init) => String(url).split('?')[0] === '/api/accounts'
      ? new Promise(resolve => pending.push(resolve)) : originalFetch(url, init);
    selectRecovery('creditYearSel', '2025');
    selectRecovery('creditMonthSel', '03');
    assert.equal(pending.length, 2);
    pending[1](new Response(JSON.stringify({ error: '本題較新失敗' }), { status: 503, headers: { 'Content-Type': 'application/json' } }));
    await settleRender();
    assertRecoveryPeriod('2026', '08', ['recovery-aug']);
    assert.match(text('#toast-root'), /本題較新失敗/);
    const notices = [...document.getElementById('toast-root').children];
    const before = text('#toast-root');
    assert.equal(notices.length, 1);
    pending[0](new Response(JSON.stringify({ error: '本題較舊失敗' }), { status: 503, headers: { 'Content-Type': 'application/json' } }));
    await settleRender();
    assertRecoveryPeriod('2026', '08', ['recovery-aug']);
    assert.equal(text('#toast-root'), before);
    assert.deepEqual([...document.getElementById('toast-root').children], notices);
  } finally { globalThis.fetch = originalFetch; for (const resolve of pending) resolve(new Response('{}')); API['/api/transactions'] = original; setMonthFilter(MONTH); await renderTransactions(); }
});


test('信用卡同步回覆：斷線與壞計數保留表單，說明結果待核對且不自行重送', async () => {
  await boot();
  const { renderTransactions, setMonthFilter } = await import('../public/modules/transactions.js');
  const original = API['/api/transactions'], originalFetch = globalThis.fetch;
  try {
    for (const result of [null, {}, { changed: -1, learned: 1 }, { changed: 0, learned: '1' }]) {
      API['/api/transactions'] = [{ ...FIXTURE[0], stmtRef: 'c|2026-08-03|100|測試商家', note: '本題來源' }];
      setMonthFilter(MONTH); await renderTransactions();
      document.getElementById('toast-root').replaceChildren();
      document.querySelector('[data-edit="c1"]').click();
      assert.match(text('#credit-note-sync-help'), /即使其他明細為 0 筆/);
      document.querySelector('#f_applySameNote').value = 'true';
      document.querySelector('#f_note').value = '本題新名稱';
      let writes = 0;
      globalThis.fetch = async (url, init) => {
        if (String(url) === '/api/transactions/c1' && init?.method === 'PUT') {
          writes++;
          assert.equal(JSON.parse(init.body).expectedNote, '本題來源');
          if (result === null) throw new TypeError('本題連線中斷');
          return new Response(JSON.stringify({ appliedNote: result }), { headers: { 'Content-Type': 'application/json' } });
        }
        return originalFetch(url, init);
      };
      document.querySelector('#modalForm').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
      await settleRender();
      assert.equal(writes, 1);
      assert.ok(document.querySelector('#modalForm'));
      assert.match(text('#toast-root'), /重新載入/);
      assert.match(text('#toast-root'), /結果待核對|資料可能已儲存/);
      assert.doesNotMatch(text('#toast-root'), /已儲存消費說明|並更新其他/);
      document.querySelector('#modal-root .x-close').click();
      globalThis.fetch = originalFetch;
    }
  } finally { globalThis.fetch = originalFetch; API['/api/transactions'] = original; setMonthFilter(MONTH); await renderTransactions(); }
});
