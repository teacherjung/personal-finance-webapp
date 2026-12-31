// 真 DOM＋合成 fetch：驗證儲存、重讀與切頁的結果；不讀本機資料、不連外。
// 每題重種資料並明確選月份、明細範圍與排序；共享 import 僅為載入 app 的循環模組圖。
// node --test 的檔案行程隔離承擔全域 DOM 清理；本檔不驗瀏覽器的版面尺寸。
/* global document, window, HTMLElement, Element */
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let app, renderCashflow;
let rows = [];
let calls = [];
let readQueue = [];
let endpointQueue = new Map();
let previewSimilar = 1;
let applyFlags = [];
let previewAsks = [];   // 預覽要先問的帳戶
/** @type {any} */ let previewMore = {};   // 預覽結果另外要帶的欄位（誰讀的、餘額表的每一列）
let applyAnswers = [];
let applyCode = '';   // 匯入失敗時，伺服器一併回的代碼
let ownAsks = [];   // 要問他「這是你登記的帳戶嗎」的那幾題
let ownAnswers = [];
let ownDone = { moved: 1, back: 0 };   // 答完之後，伺服器說改了幾筆
/** @type {any} */ let putMore = {};   // 編輯存好之後，伺服器另外回的欄位
let sent = [];   // 記一筆、編輯時送出去的內容
/** @type {any} */ let previewTx = {};   // 預覽的那一筆交易另外要帶的欄位
let failReads = false;
let failWrites = false;
let legacyText = false;
let holdWrite = null;
let holdBeforeWrite = null;
let deleteQueue = new Map();
let deleteResponse = { ok: true };
let batchReadQueue = [];
let batchDeleteQueue = new Map();
let failBatchReads = false;
let batchReplyOverride = false;
let batchReply = null;
let batchBodies = [];
let serial = 0;
let windowErrors = [];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const readError = () => json({ error: '合成錯誤 <img src=x onerror=alert(1)>' }, 503);
const settle = async () => { for (let n = 0; n < 4; n++) await new Promise(r => setTimeout(r, 0)); };
const el = selector => document.querySelector(selector);
const text = selector => el(selector)?.textContent ?? '';
// 編輯、刪除鈕在點開才看得到的第二列；金額與摘要在看得到的那一列。
const rowText = id => el(`tbody tr.cf-row[data-row="${id}"]`)?.textContent ?? '';
const reads = () => calls.filter(x => x.method === 'GET' && x.path === '/api/transactions').length;
const writes = () => calls.filter(x => x.method !== 'GET');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function removeBankBatchRows(id) {
  const before = rows.length;
  rows = rows.filter(row => !(row.source === 'bank' && row.importBatch === id) && !(row.source === 'stmt' && row.bankBatch === id));
  return before - rows.length;
}
function bankBatchFixtureList() {
  const groups = new Map();
  for (const row of rows.filter(item => item.source === 'bank' && item.importBatch)) {
    if (!groups.has(row.importBatch)) groups.set(row.importBatch, { batchId: row.importBatch, count: 0, income: 0, expense: 0, transfer: 0, minDate: row.date, maxDate: row.date });
    const group = groups.get(row.importBatch);
    group.count++;
    group[row.type] += row.amount;
  }
  for (const group of groups.values()) group.cardCount = rows.filter(row => row.source === 'stmt' && row.bankBatch === group.batchId).length;
  return [...groups.values()];
}
async function select(id, value) {
  document.getElementById(id).value = value;
  document.getElementById(id).dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}
async function click(selector) { assert.ok(el(selector), selector); el(selector).click(); await settle(); }
async function navigate(hash) { window.location.hash = hash; await settle(); }
function fixture() {
  return [
    ['a', '2025-03-04', 'expense', 21000], ['b', '2025-03-11', 'expense', 1000],
    ['c', '2025-03-16', 'income', 70000], ['d', '2025-12-01', 'income', 3000],
    ['e', '2026-08-02', 'expense', 4000],
  ].map(([id, date, type, amount]) => ({ id: `${serial}-${id}`, date, type, amount, ledger: 'cashflow', account: '合成帳戶', category: type === 'income' ? '工作' : '居住', subcategory: type === 'income' ? '薪資' : '房租', summary: '本題合成 ' + id, remark: '' }));
}
async function boot() {
  if (app) return;
  const win = new JSDOM('<!doctype html><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div>', { url: 'http://localhost/#cashflow' }).window;
  for (const key of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle', 'FileReader', 'File']) Object.defineProperty(globalThis, key, { value: win[key], configurable: true, writable: true });
  win.addEventListener('error', event => { windowErrors.push(event.error?.message || event.message); event.preventDefault(); });
  globalThis.fetch = async (url, init) => {
    const path = String(url).split('?')[0], method = init?.method || 'GET';
    calls.push({ path, method });
    const intercepted = method === 'GET' && endpointQueue.get(path)?.shift();
    if (intercepted) return intercepted();
    if (path === '/api/mode') return json({ hosted: false });
    if (path === '/api/bank-statement/batches' && method === 'GET') {
      const snapshot = bankBatchFixtureList(), action = batchReadQueue.shift();
      if (action) return action(snapshot);
      return failBatchReads ? readError() : json(snapshot);
    }
    if (path === '/api/bank-statement/batch/delete' && method === 'POST') {
      const body = JSON.parse(init.body), action = batchDeleteQueue.get(body.batchId)?.shift();
      batchBodies.push(body);
      if (action) return action();
      const removed = removeBankBatchRows(body.batchId);
      return json(batchReplyOverride ? batchReply : { ok: true, removed });
    }
    if (path === '/api/bank-statement/preview') {
      const body = JSON.parse(init.body);
      assert.equal(body.data, 'c3ludGhldGljLXBkZg==');
      return new Response(JSON.stringify({ t: 'done', r: { rows: [], ...previewMore, questions: previewAsks, transactions: { rows: [{ ...fixture()[0], similar: !!previewSimilar, accountAt: 0, ...previewTx }], counts: { expense: 1, similar: previewSimilar } } } }) + '\n', { headers: { 'Content-Type': 'application/x-ndjson' } });
    }
    if (path === '/api/bank-statement/apply') {
      const body = JSON.parse(init.body);
      assert.equal(body.data, 'c3ludGhldGljLXBkZg==');
      applyFlags.push({ hasSkip: Object.hasOwn(body, 'skipSimilar'), skip: body.skipSimilar }); applyAnswers.push(body.accountAnswers);
      if (holdBeforeWrite) await holdBeforeWrite.promise;
      if (failWrites) return json({ error: '本題匯入失敗', ...(applyCode && { code: applyCode }) }, 503);
      rows.push({ ...fixture()[0], id: `${serial}-import`, amount: 42000, source: 'bank', batchId: `${serial}-batch` });
      if (holdWrite) await holdWrite.promise;
      return json({ updated: 0, created: 0, transactions: { imported: 1 } });
    }
    if (path === '/api/own-transfers') return json(ownAsks);
    if (path === '/api/own-transfers/answer') {
      if (failWrites) return json({ error: '清單跟剛才看到的不一樣了' }, 409);
      ownAnswers.push(JSON.parse(init.body).answers); ownAsks = [];
      if (!ownDone) throw new TypeError('Failed to fetch');   // 改好了，回應沒有收到
      return json(ownDone);
    }
    if (path.startsWith('/api/transactions/') && method === 'DELETE') {
      const id = path.split('/').at(-1), action = deleteQueue.get(id)?.shift();
      if (action) return action();
      if (holdBeforeWrite) await holdBeforeWrite.promise;
      if (failWrites) return json({ error: '本題刪除請求失敗' }, 503);
      rows = rows.filter(x => x.id !== id);
      if (holdWrite) await holdWrite.promise;
      return json(deleteResponse);
    }
    if (path.startsWith('/api/transactions') && method !== 'GET') {
      const body = JSON.parse(init.body); sent.push(structuredClone(body));
      if (holdBeforeWrite) await holdBeforeWrite.promise;
      if (failWrites) return json({ error: '本題寫入失敗' }, 503);
      if (legacyText) { delete body.summary; delete body.remark; delete body.oneOff; }
      let stored;
      if (method === 'PUT') { stored = { ...rows.find(x => x.id === path.split('/').at(-1)), ...body }; rows = rows.map(x => x.id === stored.id ? stored : x); }
      else { stored = { id: `${serial}-new`, ledger: 'cashflow', ...body }; rows.push(stored); }
      if (holdWrite) await holdWrite.promise;
      return json({ ...stored, ...putMore });
    }
    if (path === '/api/transactions') {
      const snapshot = structuredClone(rows), action = readQueue.shift();
      if (action) return action(snapshot);
      return failReads ? readError() : json(snapshot);
    }
    const data = { '/api/cards': [], '/api/accounts': [], '/api/categories': { 居住: ['房租'] }, '/api/income-categories': { 工作: ['薪資'] }, '/api/transfer-subcategories': [] };
    return json(data[path] ?? {});
  };
  app = await import('../public/app.js');
  await app.bootSettled;
  ({ renderCashflow } = await import('../public/modules/cashflow.js'));
  await settle();
}
beforeEach(async () => {
  windowErrors = [];
  serial++; rows = fixture(); calls = []; readQueue = []; endpointQueue = new Map(); previewSimilar = 1; applyFlags = []; previewAsks = []; previewMore = {}; applyAnswers = []; applyCode = ''; ownAsks = []; ownAnswers = []; ownDone = { moved: 1, back: 0 }; putMore = {}; sent = []; previewTx = {}; failReads = false; failWrites = false; legacyText = false; holdWrite = null; holdBeforeWrite = null;
  await boot();
  window.confirm = () => true; deleteQueue = new Map(); deleteResponse = { ok: true };
  batchReadQueue = []; batchDeleteQueue = new Map(); failBatchReads = false; batchReplyOverride = false; batchReply = null; batchBodies = [];
  document.getElementById('modal-root').replaceChildren();
  await navigate('#cards'); await navigate('#cashflow');
  await select('monthPick', '2025-03');
  await click('.cf-sum [data-flow="expense"]');
  if (el('.sort-tri.active').parentElement.dataset.sort !== 'amount') await click('[data-sort="amount"]');
  if (text('.sort-tri.active') !== '▲') await click('[data-sort="amount"]');
  document.getElementById('toast-root').replaceChildren(); calls = [];
});
afterEach(() => assert.deepEqual(windowErrors, [], '頁面事件處理不得留下未捕捉錯誤'));
function snapshot() {
  return { period: [document.getElementById('monthPick').value], amounts: [...document.querySelectorAll('.cf-sum :is(.ov-v, .cf-amt)')].map(x => x.textContent), ids: [...document.querySelectorAll('tbody [data-edit]')].map(x => x.dataset.edit), pressed: [...document.querySelectorAll('[data-flow][aria-pressed="true"]')].map(x => x.dataset.flow), sort: el('.sort-tri.active').parentElement.dataset.sort, direction: text('.sort-tri.active') };
}
async function submit(method) {
  if (method === 'PUT') await click(`tbody [data-edit="${serial}-a"]`);
  else { await click('#addCf'); document.getElementById('f_date').value = '2025-03-18'; document.getElementById('f_summary').value = '本題新增'; }
  document.getElementById('f_amount').value = '35000';
  el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
}
for (const method of ['PUT', 'POST']) test(`儲存 ${method} 後讀取失敗：持續提示，重試不重送寫入，成功才清除`, async () => {
  const before = snapshot(); failReads = true;
  await submit(method);
  assert.equal(writes().length, 1); assert.equal(writes()[0].method, method);
  const stored = rows.find(x => x.id === `${serial}-${method === 'PUT' ? 'a' : 'new'}`);
  assert.equal(stored.amount, 35000, '先證明本題確實寫入新值');
  assert.equal(el('#modal-root form'), null);
  assert.equal(reads(), 1); assert.deepEqual(snapshot(), before);
  document.getElementById('toast-root').replaceChildren();
  assert.match(text('#cashflowReadError'), /資料已儲存，畫面尚未更新/);
  assert.match(text('#cashflowReadError'), /合成錯誤 <img/);
  assert.equal(el('#cashflowReadError img'), null);
  const readStart = calls.length;
  await click('#retryCashflowRead');
  assert.equal(reads(), 2); assert.equal(writes().length, 1);
  assert.match(text('#cashflowReadError'), /資料已儲存，畫面尚未更新/);
  assert.equal(el('#retryCashflowRead').disabled, false);
  failReads = false;
  await click('#retryCashflowRead');
  assert.equal(reads(), 3); assert.equal(writes().length, 1);
  assert.ok(calls.slice(readStart).every(x => x.method === 'GET'));
  assert.equal(el('#cashflowReadError'), null);
  if (method === 'POST') { await click('.cf-sum [data-flow="income"]'); assert.ok(snapshot().ids.includes(`${serial}-new`)); }
  assert.match(rowText(stored.id), /35,000/);
  failReads = true; await renderCashflow();
  assert.doesNotMatch(text('#cashflowReadError'), /資料已儲存/, '成功重讀後的一般失敗不再沿用舊寫入警示');
});

test('新增時標了一次性、服務卻沒存進去：不說已儲存，也不留住視窗讓人再送一次變成兩筆', async () => {
  const add = async (/** @type {string} */ oneOff) => {
    document.getElementById('toast-root').replaceChildren(); rows = rows.filter(x => x.id !== `${serial}-new`);
    await click('#addCf'); document.getElementById('f_oneOff').value = oneOff; document.getElementById('f_summary').value = '本題新增';
    document.getElementById('f_date').value = '2025-03-18'; document.getElementById('f_amount').value = '35000';
    el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    assert.equal(el('#modal-root form'), null); assert.equal(rows.filter(x => x.id === `${serial}-new`).length, 1);
    return text('#toast-root');
  };
  legacyText = true;
  const lost = await add('true');
  assert.match(lost, /已新增，但「一次性」沒有存進去/); assert.doesNotMatch(lost, /已儲存/);
  assert.equal(await add('false'), '已儲存', '沒標的那一筆跟這件事無關');
  legacyText = false;
  assert.equal(await add('true'), '已儲存');
  assert.equal(rows.find(x => x.id === `${serial}-new`).oneOff, true);
});

for (const beforeConfirmation of [false, true]) test(`舊快照表單在寫入確認${beforeConfirmation ? '前' : '後'}開啟：重讀後仍須重新開啟才能送出`, async () => {
  failReads = true;
  const pending = beforeConfirmation ? deferred() : null;
  holdWrite = pending;
  await submit('PUT');
  if (pending) await click('#modal-root [data-cancel]');
  await click(`tbody [data-edit="${serial}-a"]`);
  assert.equal(document.getElementById('f_amount').value, '21000');
  document.getElementById('f_summary').value = '本題只改摘要';
  if (pending) { pending.resolve(); await settle(); }
  holdWrite = null;
  assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
  assert.equal(writes().length, 1);
  assert.match(text('#cashflowReadError'), /資料已儲存/);
  const staleForm = el('#modal-root form');
  staleForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  assert.equal(writes().length, 1, '舊值不能再次送出到櫃檯');
  assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
  assert.equal(el('#modal-root form'), staleForm);
  assert.match(text('#toast-root'), /資料已更新.*重新讀取後再編輯/);
  failReads = false;
  await renderCashflow();
  assert.equal(el('#cashflowReadError'), null);
  staleForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  assert.equal(writes().length, 1, '列表重讀不能把舊表單變成新資料');
  assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
  await click('#modal-root [data-cancel]');
  await click(`tbody [data-edit="${serial}-a"]`);
  assert.equal(document.getElementById('f_amount').value, '35000');
  document.getElementById('f_summary').value = '本題重開後的摘要';
  el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  assert.equal(writes().length, 2);
  assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
  assert.equal(rows.find(x => x.id === `${serial}-a`).summary, '本題重開後的摘要');
});

test('舊快照在新增確認後仍不得再送出編輯', async () => {
  failReads = true;
  await submit('POST');
  assert.equal(rows.find(x => x.id === `${serial}-new`).amount, 35000);
  assert.equal(writes().length, 1);
  await click(`tbody [data-edit="${serial}-a"]`);
  document.getElementById('f_summary').value = '本題新增之後的舊表單';
  el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  assert.equal(writes().length, 1);
  assert.equal(rows.find(x => x.id === `${serial}-new`).amount, 35000);
  assert.notEqual(rows.find(x => x.id === `${serial}-a`).summary, '本題新增之後的舊表單');
});

test('非預設月份、明細範圍、排序：每個失敗操作均回復成功畫面與內部狀態', async () => {
  assert.deepEqual(snapshot().period, ['2025-03']);
  assert.deepEqual(snapshot().ids, [`${serial}-b`, `${serial}-a`]);
  assert.equal(snapshot().sort, 'amount'); assert.equal(snapshot().direction, '▲');
  for (const act of [() => select('monthPick', '2026-08'), () => click('#cfNext'), () => click('.cf-sum [data-flow="income"]'), () => select('cfScope', 'all'), () => click('[data-sort="date"]'), () => click('[data-sort="amount"]')]) {
    const before = snapshot(), count = reads(); failReads = true;
    await act(); assert.equal(reads(), count + 1); assert.deepEqual(snapshot(), before);
    document.getElementById('toast-root').replaceChildren(); assert.match(text('#cashflowReadError'), /載入失敗/);
    assert.doesNotMatch(text('#cashflowReadError'), /資料已儲存/);
    failReads = false; await click('#retryCashflowRead');
    assert.deepEqual(snapshot(), before, '重讀成功仍採用回復後的條件'); assert.equal(el('#cashflowReadError'), null);
  }
  assert.equal(writes().length, 0);
});

// 範圍或排序的讀取還在途時，搜尋、帳戶、翻頁會先用手上的資料重畫明細；讀取失敗回復選單後，
// 畫面上的明細必須就是「回復後的條件」成功讀取時會畫出來的樣子，所以拿重試成功的畫面當答案比。
function ledgerView() {
  const active = el('.sort-tri.active');
  return {
    scope: document.getElementById('cfScope').value, account: document.getElementById('cfAccount').value, query: document.getElementById('cfSearch').value,
    accountOn: document.getElementById('cfAccount').classList.contains('on'),
    ids: [...document.querySelectorAll('tbody tr.cf-row')].map(x => x.dataset.row), count: text('.cf-count'), subtotal: text('.cf-scope'),
    pager: text('.cf-pager > span'), sort: active?.parentElement.dataset.sort, direction: active?.textContent,
  };
}
for (const pending of ['範圍', '排序']) for (const local of ['搜尋', '帳戶', '翻頁']) test(`${pending}讀取在途時${local}，讀取失敗後明細、筆數、合計與排序跟回復的選單一致`, async () => {
  // 本題專屬的資料：a 換一個帳戶、多種十筆同月支出，帳戶與翻頁才會改變明細
  rows.find(x => x.id === `${serial}-a`).account = '本題另一帳戶';
  const b = rows.find(x => x.id === `${serial}-b`);
  for (let i = 0; i < 10; i++) rows.push({ ...b, id: `${serial}-x${i}`, amount: 100 + i });
  await renderCashflow();
  assert.equal(document.getElementById('cfScope').value, 'expense'); assert.equal(text('.sort-tri.active'), '▲');
  const start = ledgerView(), count = reads();
  const wait = deferred();
  readQueue.push(async () => { await wait.promise; return readError(); });
  try {
    if (pending === '範圍') await select('cfScope', 'income');
    else await click('[data-sort="amount"]');
    assert.equal(reads(), count + 1, '換範圍或排序確實發出了讀取，而且還在途');
    if (local === '搜尋') {
      const box = document.getElementById('cfSearch');
      box.value = '2025-03-04'; box.dispatchEvent(new Event('input', { bubbles: true })); await settle();
    } else if (local === '帳戶') {
      const option = [...document.querySelectorAll('#cfAccount option')].find(x => x.textContent.includes('本題另一帳戶'));
      assert.ok(option, '帳戶選單有本題的帳戶');
      await select('cfAccount', option.value);
    } else await click('.cf-pager [data-page="1"]');
    assert.equal(reads(), count + 1, '搜尋、帳戶、翻頁不重新讀取');
    assert.notDeepEqual(ledgerView().ids, start.ids, `${local}確實重畫了明細`);
  } finally { wait.resolve(); await settle(); }
  assert.match(text('#cashflowReadError'), /載入失敗/);
  assert.equal(document.getElementById('cfScope').value, 'expense', '範圍選單回到上次成功的那一個');
  const shown = ledgerView();
  failReads = false; await click('#retryCashflowRead');
  assert.equal(el('#cashflowReadError'), null);
  assert.deepEqual(shown, ledgerView(), '失敗後看到的明細，就是回復後的條件成功讀取時的樣子');
  assert.equal(shown.direction, '▲');
});

// 換月、主卡捷徑、回到日常收支會在讀取前先清掉帳戶、搜尋與頁碼；這時舊畫面上的帳戶與搜尋仍有值，
// 本機重畫若讀到被清掉的條件，明細會丟掉選單上還看得到的篩選，失敗回復也會拿錯的條件。
for (const pending of ['換月', '主卡捷徑', '回到日常']) for (const local of ['搜尋', '帳戶', '翻頁']) for (const fails of [true, false]) test(`${pending}讀取在途時${local}，讀取${fails ? '失敗：明細跟回復的選單一致' : '成功：新畫面照樣清掉帳戶與搜尋'}`, async () => {
  rows.find(x => x.id === `${serial}-a`).account = '本題另一帳戶';
  const b = rows.find(x => x.id === `${serial}-b`);
  for (let i = 0; i < 10; i++) rows.push({ ...b, id: `${serial}-x${i}`, amount: 100 + i });
  await renderCashflow();
  const mine = [...document.querySelectorAll('#cfAccount option')].find(x => x.textContent.includes('合成帳戶'));
  const other = [...document.querySelectorAll('#cfAccount option')].find(x => x.textContent.includes('本題另一帳戶'));
  assert.ok(mine && other, '帳戶選單有本題的兩個帳戶');
  await select('cfAccount', mine.value);
  const box = document.getElementById('cfSearch');
  box.value = '2025-03-11'; box.dispatchEvent(new Event('input', { bubbles: true })); await settle();
  assert.equal(text('.cf-count'), '11 筆', '起點：帳戶與搜尋都有值，而且有第 2 頁');
  const start = ledgerView(), count = reads();
  const wait = deferred();
  readQueue.push(async data => { await wait.promise; return fails ? readError() : json(data); });
  try {
    if (pending === '換月') await select('monthPick', '2025-12');
    else if (pending === '主卡捷徑') await click('.cf-sum [data-flow="income"]');
    else await click('#cfBack');
    assert.equal(reads(), count + 1, '讀取確實發出了，而且還在途');
    if (local === '搜尋') { box.value = '2025-03-04'; box.dispatchEvent(new Event('input', { bubbles: true })); await settle(); }
    else if (local === '帳戶') await select('cfAccount', other.value);
    else await click('.cf-pager [data-page="1"]');
    assert.equal(reads(), count + 1, '搜尋、帳戶、翻頁不重新讀取');
    assert.notDeepEqual(ledgerView().ids, start.ids, `${local}確實重畫了明細`);
  } finally { wait.resolve(); await settle(); }
  if (!fails) {
    // 舊畫面上的操作只屬於舊畫面：讀取前已清掉的帳戶與搜尋，不因為在途時動了舊畫面又回來
    assert.equal(el('#cashflowReadError'), null);
    const now = ledgerView();
    assert.deepEqual([now.account, now.query, now.accountOn], ['', '', false]);
    return;
  }
  assert.match(text('#cashflowReadError'), /載入失敗/);
  const shown = ledgerView();
  failReads = false; await click('#retryCashflowRead');
  assert.equal(el('#cashflowReadError'), null);
  assert.deepEqual(shown, ledgerView(), '失敗後看到的明細，就是回復後的條件成功讀取時的樣子');
});

test('展開的列在讀取在途或失敗後：點一次就收合，一次只開一列', async () => {
  const openRows = () => [...document.querySelectorAll('tr.cf-row.open')].map(x => x.dataset.row);
  const [first, second] = [...document.querySelectorAll('tr.cf-row')].map(x => x.dataset.row);
  await click(`.cf-more[data-more="${first}"]`);
  assert.deepEqual(openRows(), [first]);
  const wait = deferred();
  readQueue.push(async () => { await wait.promise; return readError(); });
  try {
    await select('cfScope', 'income');
    assert.deepEqual(openRows(), [first], '讀取在途時舊畫面仍開著這一列');
    await click(`.cf-more[data-more="${first}"]`);
    assert.deepEqual(openRows(), [], '在途時點一次就收合');
    await click(`.cf-more[data-more="${first}"]`);
    assert.deepEqual(openRows(), [first]);
  } finally { wait.resolve(); await settle(); }
  assert.match(text('#cashflowReadError'), /載入失敗/);
  failReads = true; await select('cfScope', 'all');
  assert.deepEqual(openRows(), [first], '再一次讀取失敗後，回復的畫面仍開著這一列');
  await click(`.cf-more[data-more="${second}"]`);
  assert.deepEqual(openRows(), [second], '換開別列，原本那列要收起來');
  await click(`.cf-more[data-more="${second}"]`);
  assert.deepEqual(openRows(), [], '點一次就收合');
});

for (const oldFails of [false, true]) test(`舊${oldFails ? '失敗' : '成功'}晚回：不能覆蓋較新的${oldFails ? '成功' : '失敗'}與提示`, async () => {
  const wait = deferred();
  readQueue.push(async data => { await wait.promise; return oldFails ? readError() : json(data); });
  const older = renderCashflow();
  assert.equal(reads(), 1);
  rows.find(x => x.id === `${serial}-a`).amount = 47000;
  failReads = !oldFails;
  await renderCashflow();
  const current = document.getElementById('view').innerHTML;
  const expectedToast = text('#toast-root');
  try { wait.resolve(); await older; assert.equal(document.getElementById('view').innerHTML, current); assert.equal(text('#toast-root'), expectedToast); }
  finally { wait.resolve(); await older; }
  assert.equal(reads(), 2);
  if (oldFails) assert.equal(el('#cashflowReadError'), null);
  else assert.match(text('#cashflowReadError'), /載入失敗/);
});

function workspaceWithoutNotice() {
  const copy = document.getElementById('view').cloneNode(true);
  copy.querySelector('#cashflowReadError')?.remove();
  return copy.innerHTML;
}

for (const method of ['PUT', 'POST']) for (const comeBack of [false, true]) test(`${method} 等待期間切頁${comeBack ? '再返回：保留列表並提供唯讀重試' : '：不得操作其他頁'}`, async () => {
  const wait = deferred(); holdBeforeWrite = wait;
  await submit(method); assert.equal(writes().length, 1);
  assert.equal(rows.find(x => x.id === `${serial}-${method === 'PUT' ? 'a' : 'new'}`)?.amount, method === 'PUT' ? 21000 : undefined);
  await navigate('#cards'); if (comeBack) await navigate('#cashflow');
  document.getElementById('toast-root').replaceChildren();
  const before = workspaceWithoutNotice(), count = reads(), modal = el('#modal-root form');
  try {
    wait.resolve(); await settle();
    assert.equal(rows.find(x => x.id === `${serial}-${method === 'PUT' ? 'a' : 'new'}`).amount, 35000);
    assert.equal(workspaceWithoutNotice(), before); assert.equal(reads(), count); assert.equal(writes().length, 1); assert.equal(text('#toast-root'), '');
    assert.equal(el('#modal-root form'), modal);
    if (comeBack) {
      assert.match(text('#cashflowReadError'), /資料已儲存，畫面尚未更新/);
      assert.equal(el('#retryCashflowRead').disabled, false);
      await click('#modal-root [data-cancel]');
      await click('#retryCashflowRead');
      assert.equal(reads(), count + 1); assert.equal(writes().length, 1); assert.equal(el('#cashflowReadError'), null);
    } else assert.equal(el('#cashflowReadError'), null);
  }
  finally { wait.resolve(); holdBeforeWrite = null; await settle(); }
});

for (const method of ['PUT', 'POST']) test(`${method} 表單開著離頁返回：失效提示保留輸入，不能送出，關閉重讀重開可用`, async () => {
  if (method === 'PUT') await click(`tbody [data-edit="${serial}-a"]`);
  else { await click('#addCf'); document.getElementById('f_date').value = '2025-03-18'; }
  document.getElementById('f_amount').value = '35000';
  document.getElementById('f_summary').value = '本題未送出的輸入';
  const form = el('#modal-root form');
  await navigate('#cards');
  assert.match(text('#cashflowFormInvalid'), /換頁.*失效/);
  assert.match(text('#cashflowFormInvalid'), /關閉.*重新讀取.*重新開啟/);
  assert.equal(el('#modal-root [data-cancel]').disabled, false);
  await navigate('#cashflow');
  const before = workspaceWithoutNotice(), count = reads();
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(writes().length, 0); assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 21000);
  assert.equal(workspaceWithoutNotice(), before); assert.equal(reads(), count);
  assert.equal(el('#modal-root form'), form);
  assert.equal(document.getElementById('f_summary').value, '本題未送出的輸入');
  assert.equal(document.getElementById('f_amount').value, '35000');
  assert.equal(el('#modal-root button[type="submit"]').disabled, true);
  await click('#modal-root [data-cancel]');
  await renderCashflow();
  await submit(method);
  const id = `${serial}-${method === 'PUT' ? 'a' : 'new'}`;
  assert.equal(writes().length, 1); assert.equal(rows.find(x => x.id === id).amount, 35000);
  assert.equal(el('#modal-root form'), null);
});

test('返回頁在寫入確認前開始的讀取晚回：持續提示直到新重讀，舊表單仍須重開', async () => {
  const writeWait = deferred(), readWait = deferred(); holdBeforeWrite = writeWait;
  let returning;
  try {
    await submit('PUT'); await click('#modal-root [data-cancel]'); await navigate('#cards');
    readQueue.push(async data => { await readWait.promise; return json(data); });
    window.history.replaceState(null, '', '#cashflow'); returning = app.router(); await settle();
    assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 21000);
    writeWait.resolve(); await settle(); holdBeforeWrite = null;
    assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
    const count = reads();
    readWait.resolve(); await returning; await settle();
    assert.equal(reads(), count); assert.equal(writes().length, 1);
    assert.match(rowText(`${serial}-a`), /21,000/);
    assert.match(text('#cashflowReadError'), /資料已儲存，畫面尚未更新/);
    await click(`tbody [data-edit="${serial}-a"]`);
    const oldForm = el('#modal-root form');
    document.getElementById('f_summary').value = '本題舊快照摘要';
    oldForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    assert.equal(writes().length, 1); assert.match(text('#toast-root'), /資料已更新/);
    await click('#retryCashflowRead');
    assert.equal(reads(), count + 1); assert.equal(el('#cashflowReadError'), null);
    oldForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    assert.equal(writes().length, 1); assert.equal(el('#cashflowReadError'), null);
    await click('#modal-root [data-cancel]'); await click(`tbody [data-edit="${serial}-a"]`);
    assert.equal(document.getElementById('f_amount').value, '35000');
    document.getElementById('f_summary').value = '本題新版摘要';
    el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    assert.equal(writes().length, 2); assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
    assert.equal(rows.find(x => x.id === `${serial}-a`).summary, '本題新版摘要');
  } finally { writeWait.resolve(); readWait.resolve(); holdBeforeWrite = null; await returning; await settle(); }
});

test('離頁返回後的寫入確認：補待更新提示但保留目前讀取錯誤及新彈窗', async () => {
  const wait = deferred(); holdBeforeWrite = wait;
  try {
    await submit('PUT'); await click('#modal-root [data-cancel]');
    await navigate('#cards'); await navigate('#cashflow');
    failReads = true; await renderCashflow();
    await click(`tbody [data-edit="${serial}-b"]`);
    document.getElementById('f_summary').value = '另一張表單未送出';
    const before = workspaceWithoutNotice(), form = el('#modal-root form'), count = reads();
    wait.resolve(); await settle();
    assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
    assert.equal(writes().length, 1); assert.equal(reads(), count); assert.equal(workspaceWithoutNotice(), before);
    assert.match(text('#cashflowReadError'), /資料已儲存，畫面尚未更新.*載入失敗.*合成錯誤 <img/);
    assert.equal(el('#cashflowReadError img'), null); assert.equal(el('#retryCashflowRead').disabled, false);
    assert.equal(el('#modal-root form'), form); assert.equal(document.getElementById('f_summary').value, '另一張表單未送出');
  } finally { wait.resolve(); holdBeforeWrite = null; await settle(); }
});

test('重試等待期間離開再返回：舊按鈕與舊讀取不得清除新頁錯誤', async () => {
  failReads = true; await renderCashflow();
  const oldButton = el('#retryCashflowRead');
  const wait = deferred(); readQueue.push(async data => { await wait.promise; return json(data); });
  oldButton.click(); await settle(); assert.equal(reads(), 2);
  await navigate('#cards'); failReads = false; await navigate('#cashflow');
  failReads = true; await renderCashflow();
  const before = document.getElementById('view').innerHTML, count = reads();
  try { wait.resolve(); await settle(); oldButton.click(); await settle(); assert.equal(document.getElementById('view').innerHTML, before); assert.equal(reads(), count); assert.match(text('#cashflowReadError'), /載入失敗/); }
  finally { wait.resolve(); await settle(); }
});


test('離開頁面時仍可點的舊重試按鈕：不能在新頁發起重讀', async () => {
  failReads = true; await renderCashflow();
  const oldButton = el('#retryCashflowRead'); assert.equal(oldButton.disabled, false);
  await navigate('#cards');
  const before = document.getElementById('view').innerHTML, count = reads();
  oldButton.click(); await settle();
  assert.equal(reads(), count); assert.equal(document.getElementById('view').innerHTML, before);
});


test('讀取成功前已切到別頁：較晚完成的讀取不得改動新頁', async () => {
  const wait = deferred(); readQueue.push(async data => { await wait.promise; return json(data); });
  const pending = renderCashflow(); assert.equal(reads(), 1);
  await navigate('#cards');
  const before = document.getElementById('view').innerHTML;
  try { wait.resolve(); await pending; assert.equal(document.getElementById('view').innerHTML, before); }
  finally { wait.resolve(); await pending; }
});


test('寫入等待時換頁後失敗：換頁即提示失效，保留輸入與取消，不等舊 catch 解鎖', async () => {
  const wait = deferred(); holdBeforeWrite = wait; failWrites = true;
  try {
    await submit('PUT'); assert.equal(writes().length, 1);
    const form = el('#modal-root form');
    await navigate('#cards'); await navigate('#cashflow');
    assert.match(text('#cashflowFormInvalid'), /換頁.*失效/);
    assert.equal(document.getElementById('f_amount').value, '35000');
    wait.resolve(); await settle();
    assert.equal(writes().length, 1); assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 21000);
    assert.equal(el('#modal-root form'), form); assert.match(text('#cashflowFormInvalid'), /重讀結果/);
    assert.doesNotMatch(text('#toast-root'), /已儲存/);
    assert.equal(el('#modal-root [data-cancel]').disabled, false);
    await click('#modal-root [data-cancel]'); assert.equal(el('#modal-root form'), null);
  } finally { wait.resolve(); holdBeforeWrite = null; await settle(); }
});

test('換頁失效的舊表單事件不能停用後開的新表單', async () => {
  await click(`tbody [data-edit="${serial}-a"]`);
  const oldForm = el('#modal-root form');
  await navigate('#cards'); await navigate('#cashflow');
  await click('#modal-root [data-cancel]');
  await click(`tbody [data-edit="${serial}-b"]`);
  document.getElementById('f_summary').value = '本題新窗保留值';
  const fresh = el('#modal-root form');
  oldForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(el('#modal-root form'), fresh);
  assert.equal(document.getElementById('f_summary').value, '本題新窗保留值');
  assert.equal(el('#modal-root button[type="submit"]').disabled, false);
  assert.equal(el('#cashflowFormInvalid'), null); assert.equal(writes().length, 0);
  fresh.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(writes().length, 1); assert.equal(rows.find(x => x.id === `${serial}-b`).summary, '本題新窗保留值');
});

test('同頁 router 重畫不使手動表單失效，寫入失敗仍可修正再送', async () => {
  await click(`tbody [data-edit="${serial}-a"]`);
  document.getElementById('f_summary').value = '本題背景重畫輸入';
  const form = el('#modal-root form');
  await app.router(); await settle();
  assert.equal(el('#cashflowFormInvalid'), null); failWrites = true;
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(writes().length, 1); assert.match(text('#toast-root'), /本題寫入失敗/);
  assert.equal(el('#modal-root button[type="submit"]').disabled, false);
  failWrites = false;
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(writes().length, 2); assert.equal(rows.find(x => x.id === `${serial}-a`).summary, '本題背景重畫輸入');
});

for (const [part, lost, kept] of [['summary', '本題未確認文字', '本題新版確認文字'], ['remark', '本題未確認文字', '本題新版確認文字'], ['oneOff', 'true', 'true']]) test(`回音缺少 ${part}：寫入金額已改，舊快照失效但不報全部儲存，唯讀重讀後重開`, async () => {
  legacyText = true;
  await click(`tbody [data-edit="${serial}-a"]`);
  document.getElementById('f_amount').value = '35000';
  document.getElementById('f_' + part).value = lost;
  const first = el('#modal-root form'), before = snapshot();
  first.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(writes().length, 1); assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
  assert.notEqual(String(rows.find(x => x.id === `${serial}-a`)[part]), lost);
  assert.deepEqual(snapshot(), before); assert.equal(reads(), 0);
  assert.equal(el('#modal-root form'), first); assert.equal(document.getElementById('f_' + part).value, lost);
  assert.match(text('#toast-root'), /摘要、備註或一次性未儲存/); assert.doesNotMatch(text('#toast-root'), /已儲存/);
  assert.match(text('#cashflowReadError'), /尚未確認.*重新讀取/); assert.doesNotMatch(text('#cashflowReadError'), /資料已儲存/);
  first.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(writes().length, 1);
  await click('#modal-root [data-cancel]'); await click(`tbody [data-edit="${serial}-a"]`);
  assert.equal(document.getElementById('f_amount').value, '21000');
  document.getElementById('f_summary').value = '本題第二張舊窗';
  const stale = el('#modal-root form');
  stale.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(writes().length, 1); assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
  failReads = true; await click('#retryCashflowRead');
  assert.match(text('#cashflowReadError'), /尚未確認.*載入失敗/); assert.doesNotMatch(text('#cashflowReadError'), /資料已儲存/);
  failReads = false; await click('#retryCashflowRead'); assert.equal(el('#cashflowReadError'), null);
  stale.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(writes().length, 1); assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
  await click('#modal-root [data-cancel]'); legacyText = false;
  await click(`tbody [data-edit="${serial}-a"]`);
  assert.equal(document.getElementById('f_amount').value, '35000');
  document.getElementById('f_' + part).value = kept;
  el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(writes().length, 2); assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
  assert.equal(String(rows.find(x => x.id === `${serial}-a`)[part]), kept);
  assert.equal(el('#modal-root form'), null); assert.match(text('#toast-root'), /已儲存/);
});

for (const legacy of [false, true]) test(`回傳列已新但讀取開始早於${legacy ? '不完整' : '完整'}寫入確認：仍須新讀取才清提示`, async () => {
  const wait = deferred(); holdWrite = wait; legacyText = legacy;
  try {
    await click(`tbody [data-edit="${serial}-a"]`);
    document.getElementById('f_amount').value = '35000'; document.getElementById('f_summary').value = '本題新文字';
    el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
    await click('#modal-root [data-cancel]'); await navigate('#cards'); await navigate('#cashflow');
    assert.match(rowText(`${serial}-a`), /35,000/);
    const before = workspaceWithoutNotice(), count = reads();
    wait.resolve(); await settle();
    assert.equal(writes().length, 1); assert.equal(reads(), count); assert.equal(workspaceWithoutNotice(), before);
    assert.match(text('#cashflowReadError'), legacy ? /尚未確認/ : /資料已儲存/);
    if (legacy) assert.doesNotMatch(text('#cashflowReadError'), /資料已儲存/);
    await click('#retryCashflowRead'); assert.equal(el('#cashflowReadError'), null);
    assert.equal(writes().length, 1); assert.equal(reads(), count + 1);
  } finally { wait.resolve(); holdWrite = null; await settle(); }
});

for (const fails of [false, true]) test(`跨頁後新窗接管：舊請求${fails ? '失敗' : '成功'}不得修改新窗輸入或停用按鈕`, async () => {
  const wait = deferred(); holdBeforeWrite = wait; failWrites = fails;
  try {
    await submit('PUT'); await navigate('#cards'); await navigate('#cashflow');
    await click('#modal-root [data-cancel]'); await click(`tbody [data-edit="${serial}-b"]`);
    document.getElementById('f_summary').value = '本題新窗專屬輸入';
    const form = el('#modal-root form');
    wait.resolve(); await settle();
    assert.equal(writes().length, 1);
    assert.equal(rows.find(x => x.id === `${serial}-a`).amount, fails ? 21000 : 35000);
    assert.equal(el('#modal-root form'), form);
    assert.equal(document.getElementById('f_summary').value, '本題新窗專屬輸入');
    assert.equal(el('#modal-root button[type="submit"]').disabled, false);
    assert.equal(el('#cashflowFormInvalid'), null);
  } finally { wait.resolve(); holdBeforeWrite = null; await settle(); }
});

test('未換頁但已關閉的舊表單事件不能借新表單的欄位寫入', async () => {
  await click(`tbody [data-edit="${serial}-a"]`);
  const old = el('#modal-root form');
  await click('#modal-root [data-cancel]'); await click(`tbody [data-edit="${serial}-b"]`);
  const fresh = el('#modal-root form'); document.getElementById('f_summary').value = '本題原位新窗';
  old.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(writes().length, 0); assert.equal(el('#modal-root form'), fresh);
  assert.equal(document.getElementById('f_summary').value, '本題原位新窗');
  assert.equal(el('#modal-root button[type="submit"]').disabled, false);
});

test('未確認回音後另筆新增成功：仍須保留不完整提示，不能用完整成功覆蓋', async () => {
  legacyText = true;
  await click(`tbody [data-edit="${serial}-a"]`);
  document.getElementById('f_summary').value = '本題尚未確認文字';
  document.getElementById('f_amount').value = '35000';
  el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(writes().length, 1); assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
  await click('#modal-root [data-cancel]'); legacyText = false; failReads = true;
  await submit('POST');
  assert.equal(writes().length, 2); assert.equal(rows.find(x => x.id === `${serial}-new`).amount, 35000);
  assert.match(text('#cashflowReadError'), /尚未確認.*載入失敗/);
  assert.doesNotMatch(text('#cashflowReadError'), /資料已儲存/);
  failReads = false; await click('#retryCashflowRead');
  assert.equal(writes().length, 2); assert.equal(el('#cashflowReadError'), null);
});

async function bankPreview() {
  await click('#uploadBank');
  const input = el('#f_file');
  Object.defineProperty(input, 'files', { value: [new File(['synthetic-pdf'], 'synthetic.pdf', { type: 'application/pdf' })], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  for (let n = 0; n < 10 && !el('#bankApply')?.onclick; n++) await settle();
  assert.equal(text('#modal-root h2'), '銀行對帳單預覽');
  assert.equal(typeof el('#bankApply').onclick, 'function');
}

test('第二階段｜真正 router 先清空工作區，失敗後恢復同次成功節點與唯讀重試', async () => {
  const before = snapshot(), node = el('.cashflow-workspace');
  const wait = deferred(); readQueue.push(async () => { await wait.promise; return readError(); });
  const pending = app.router();
  assert.equal(node.isConnected, false, '受測 router 確實先移除原工作區');
  try { wait.resolve(); await pending; await settle(); }
  finally { wait.resolve(); await pending; }
  assert.equal(el('.cashflow-workspace'), node);
  assert.deepEqual(snapshot(), before);
  assert.match(text('#cashflowReadError'), /畫面暫時無法更新，以下是上次成功載入的內容/);
  assert.equal(el('#cashflowReadError img'), null);
  assert.equal(text('#toast-root'), '', 'router 脫離後恢復只用持續提示');
  noticeWithoutDesktopLimit();
  await click('#retryCashflowRead');
  assert.equal(reads(), 2); assert.equal(writes().length, 0);
  assert.equal(el('#cashflowReadError'), null);
});

test('第二階段｜正式匯入確認後 GET 失敗保留舊列表，重讀不重新匯入', async () => {
  await bankPreview();
  const before = snapshot(); calls = []; failReads = true;
  await click('#bankApply');
  assert.equal(writes().length, 1); assert.equal(writes()[0].path, '/api/bank-statement/apply');
  assert.equal(rows.find(row => row.id === `${serial}-import`).batchId, `${serial}-batch`);
  assert.equal(el('#bankApply'), null);
  assert.deepEqual(snapshot(), before);
  assert.match(text('#cashflowReadError'), /資料已儲存，畫面尚未更新/);
  await click('#retryCashflowRead');
  assert.equal(writes().length, 1); assert.equal(reads(), 2);
  failReads = false; await click('#retryCashflowRead');
  assert.equal(writes().length, 1); assert.equal(reads(), 3);
  assert.equal(el('#cashflowReadError'), null);
  assert.ok(snapshot().ids.includes(`${serial}-import`));
  assert.match(rowText(`${serial}-import`), /42,000/);
});

test('第二階段｜原工作區仍在頁內的讀取失敗保留原通知', async () => {
  const node = el('.cashflow-workspace'), before = snapshot();
  failReads = true;
  await renderCashflow(); await settle();
  assert.equal(el('.cashflow-workspace'), node);
  assert.deepEqual(snapshot(), before);
  assert.equal(reads(), 1); assert.equal(writes().length, 0);
  assert.match(text('#cashflowReadError'), /載入失敗：合成錯誤 <img/);
  assert.match(text('#toast-root'), /載入失敗：合成錯誤 <img/);
  assert.equal(el('#toast-root img'), null);
});

for (const path of ['/api/transactions', '/api/accounts', '/api/categories', '/api/income-categories', '/api/transfer-subcategories']) test(`第二階段｜${path} 失敗不提交局部結果，唯讀重試連點只讀一次`, async () => {
  const saved = el('.cashflow-workspace'), before = snapshot();
  rows.find(row => row.id === `${serial}-a`).amount = 57000;
  endpointQueue.set(path, [async () => readError()]);
  await app.router(); await settle();
  assert.equal(el('.cashflow-workspace'), saved); assert.deepEqual(snapshot(), before);
  assert.match(text('#cashflowReadError'), /上次成功載入/);
  const wait = deferred(); readQueue.push(async data => { await wait.promise; return json(data); });
  const button = el('#retryCashflowRead'), oldCallback = button.onclick, count = reads();
  button.click(); button.click(); oldCallback(); await settle();
  assert.equal(reads(), count + 1); assert.equal(button.disabled, true);
  try { wait.resolve(); await settle(); }
  finally { wait.resolve(); await settle(); }
  assert.equal(el('#cashflowReadError'), null);
  assert.match(rowText(`${serial}-a`), /57,000/);
  const newer = el('.cashflow-workspace');
  oldCallback(); await settle(); assert.equal(reads(), count + 1);
  failReads = true; await app.router(); await settle();
  assert.equal(el('.cashflow-workspace'), newer, '更新成功之後只能恢復新版節點');
  assert.notEqual(newer, saved); assert.equal(writes().length, 0);
});

for (const importPending of [false, true]) test(`第二階段｜離頁返回沒有本次快照：${importPending ? '舊匯入確認' : '一般失敗'}不冒充零筆，重讀可恢復`, async () => {
  const wait = deferred();
  try {
    if (importPending) {
      await bankPreview(); holdBeforeWrite = wait;
      await click('#bankApply'); assert.equal(writes().filter(x => x.path.endsWith('/apply')).length, 1);
    }
    await navigate('#cards'); failReads = true; await navigate('#cashflow');
    assert.equal(el('.cashflow-ledger'), null);
    assert.doesNotMatch(text('#view'), /尚無銀行收支|0\.0 萬/);
    assert.match(text('#cashflowReadError'), /暫時無法載入銀行收支/);
    noticeWithoutDesktopLimit();
    const count = reads();
    if (importPending) {
      wait.resolve(); await settle();
      assert.equal(rows.find(row => row.id === `${serial}-import`).amount, 42000);
      assert.equal(reads(), count, '離頁後的確認只補事實，不自動重讀');
      assert.match(text('#cashflowReadError'), /資料已匯入，暫時無法載入列表/);
    }
    const beforeWrites = writes().length;
    await click('#retryCashflowRead'); assert.equal(reads(), count + 1); assert.equal(writes().length, beforeWrites);
    assert.match(text('#cashflowReadError'), importPending ? /資料已匯入，暫時無法載入列表/ : /暫時無法載入銀行收支/);
    failReads = false; await click('#retryCashflowRead');
    assert.equal(el('#cashflowReadError'), null); assert.ok(el('.cashflow-ledger'));
    if (importPending) {
      await click('.cf-sum [data-flow="expense"]');
      assert.ok(snapshot().ids.includes(`${serial}-import`));
    }
    assert.equal(writes().length, beforeWrites);
  } finally { wait.resolve(); holdBeforeWrite = null; await settle(); }
});

for (const lateFails of [false, true]) test(`第二階段｜同頁 router 舊${lateFails ? '失敗' : '成功'}晚回不能碰新版與錯誤`, async () => {
  const wait = deferred(); readQueue.push(async data => { await wait.promise; return lateFails ? readError() : json(data); });
  const oldNode = el('.cashflow-workspace'), pending = app.router();
  assert.equal(oldNode.isConnected, false);
  rows.find(row => row.id === `${serial}-a`).amount = 59000;
  await app.router();
  const newest = el('.cashflow-workspace'); assert.notEqual(newest, oldNode);
  failReads = true; await app.router();
  const before = document.getElementById('view').innerHTML;
  try { wait.resolve(); await pending; await settle(); assert.equal(document.getElementById('view').innerHTML, before); assert.equal(el('.cashflow-workspace'), newest); }
  finally { wait.resolve(); await pending; }
  assert.match(rowText(`${serial}-a`), /59,000/);
});

for (const hostChange of [false, true]) test(`第二階段｜${hostChange ? 'host 換成同名新容器' : '成功節點被移到別處'}不借舊快照或舊重試`, async () => {
  failReads = true; await renderCashflow();
  const saved = el('.cashflow-workspace'), retry = el('#retryCashflowRead').onclick;
  const host = el('#view'); let replacement, other;
  if (hostChange) { replacement = document.createElement('main'); replacement.id = 'view'; host.replaceWith(replacement); }
  else { other = document.createElement('aside'); document.body.append(other); other.append(saved); }
  const count = reads(); retry(); await settle(); assert.equal(reads(), count);
  try {
    await app.router(); await settle();
    assert.notEqual(el('#view .cashflow-workspace'), saved);
    assert.equal(saved.parentNode, hostChange ? host : other);
    assert.match(text('#view #cashflowReadError'), /暫時無法載入銀行收支/);
  } finally { if (hostChange) replacement.replaceWith(host); else other.remove(); }
});

for (const failure of [false, true]) test(`第二階段｜hash 已變但 router 未執行，舊${failure ? '失敗' : '成功'}不能動頁面`, async () => {
  const wait = deferred(); readQueue.push(async data => { await wait.promise; return failure ? readError() : json(data); });
  const pending = renderCashflow(), before = el('#view').innerHTML;
  try {
    window.history.replaceState(null, '', '#cards');
    wait.resolve(); await pending;
    assert.equal(el('#view').innerHTML, before);
  } finally { wait.resolve(); await pending; window.history.replaceState(null, '', '#cashflow'); }
});

test('第二階段｜hash 快速離開返回，舊 DOM 與按鈕仍不得復活', async () => {
  failReads = true; await renderCashflow();
  const node = el('.cashflow-workspace'), retry = el('#retryCashflowRead').onclick;
  window.location.hash = '#cards'; window.location.hash = '#cashflow';
  await settle();
  assert.notEqual(el('.cashflow-workspace'), node);
  assert.equal(el('.cashflow-ledger'), null);
  const count = reads(); retry(); await settle(); assert.equal(reads(), count);
  assert.match(text('#cashflowReadError'), /暫時無法載入銀行收支/);
});

for (const beforeStore of [false, true]) test(`第二階段｜匯入在${beforeStore ? '寫入前' : '已寫入未確認'}暫停，較早讀取不得清確認與舊表單限制`, async () => {
  await bankPreview(); const wait = deferred();
  if (beforeStore) holdBeforeWrite = wait; else holdWrite = wait;
  try {
    await click('#bankApply'); assert.equal(writes().filter(x => x.path.endsWith('/apply')).length, 1);
    assert.equal(!!rows.find(row => row.id === `${serial}-import`), !beforeStore, '暫停點兩邊真的位於不同儲存階段');
    await click('#modal-root [data-close]');
    await navigate('#cards');
    const readWait = deferred(); readQueue.push(async data => { await readWait.promise; return json(data); });
    window.history.replaceState(null, '', '#cashflow');
    const reading = app.router();
    try {
      wait.resolve(); await settle();
      assert.equal(rows.find(row => row.id === `${serial}-import`).amount, 42000);
      readWait.resolve(); await reading; await settle();
      assert.match(text('#cashflowReadError'), /資料已儲存，畫面尚未更新/);
      await click(`tbody [data-edit="${serial}-a"]`);
      const stale = el('#modal-root form'); el('#f_summary').value = '匯入確認前快照的改動';
      const count = writes().length;
      stale.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
      assert.equal(writes().length, count); assert.match(text('#toast-root'), /資料已更新/);
      await click('#retryCashflowRead'); assert.equal(el('#cashflowReadError'), null);
      stale.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
      assert.equal(writes().length, count);
    } finally { readWait.resolve(); await reading; }
  } finally { wait.resolve(); holdBeforeWrite = null; holdWrite = null; await settle(); }
});

for (const fails of [false, true]) for (const closeNew of [false, true]) test(`第二階段｜原預覽${fails ? '失敗' : '成功'}續行不碰${closeNew ? '開過又關閉新窗後的焦點' : '新窗輸入與按鈕'}`, async () => {
  await bankPreview(); const wait = deferred(); holdBeforeWrite = wait; failWrites = fails;
  try {
    const original = el('#bankApply'), oldAction = original.onclick;
    await click('#bankApply');
    await click('#modal-root [data-close]'); await click('#addCf');
    el('#f_summary').value = '本題新窗保留'; const fresh = el('#modal-root form'), input = el('#f_summary'); input.focus();
    if (closeNew) { await click('#modal-root [data-cancel]'); el('#snapshotBtn').focus(); }
    const active = document.activeElement, count = reads(); el('#toast-root').replaceChildren();
    wait.resolve(); await settle();
    assert.equal(!!rows.find(row => row.id === `${serial}-import`), !fails);
    assert.equal(writes().filter(x => x.path.endsWith('/apply')).length, 1);
    assert.equal(el('#modal-root form'), closeNew ? null : fresh);
    if (!closeNew) { assert.equal(input.value, '本題新窗保留'); assert.equal(el('#modal-root button[type="submit"]').disabled, false); }
    assert.equal(document.activeElement, active); assert.equal(text('#toast-root'), '');
    assert.equal(reads(), fails ? count : count + 1, '有效同頁確認仍可背景重讀，沒有重開原預覽');
    oldAction(); await settle(); assert.equal(writes().filter(x => x.path.endsWith('/apply')).length, 1);
  } finally { wait.resolve(); holdBeforeWrite = null; await settle(); }
});

test('第二階段｜部分欄位未確認優先於後續匯入成功提示', async () => {
  legacyText = true; await click(`tbody [data-edit="${serial}-a"]`); el('#f_summary').value = '未確認摘要'; el('#f_amount').value = '35000';
  el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(rows.find(row => row.id === `${serial}-a`).amount, 35000);
  await click('#modal-root [data-cancel]'); await bankPreview(); failReads = true;
  await click('#bankApply');
  assert.equal(rows.find(row => row.id === `${serial}-import`).amount, 42000);
  assert.match(text('#cashflowReadError'), /部分欄位尚未確認儲存/); assert.doesNotMatch(text('#cashflowReadError'), /資料已儲存|資料已匯入/);
});

for (const path of ['/api/transactions', '/api/accounts', '/api/categories', '/api/income-categories', '/api/transfer-subcategories']) test(`第二階段｜${path} 慢回：五端點完成前不提交，成功快照才可恢復`, async () => {
  const wait = deferred(), beforeNode = el('.cashflow-workspace');
  const value = { '/api/transactions': structuredClone(rows), '/api/accounts': [], '/api/categories': { 居住: ['房租'] }, '/api/income-categories': { 工作: ['薪資'] }, '/api/transfer-subcategories': [] };
  endpointQueue.set(path, [async () => { await wait.promise; return json(value[path]); }]);
  const pending = app.router(); await settle();
  assert.equal(beforeNode.isConnected, false); assert.ok(el('#view .loading')); assert.equal(el('#view .cashflow-ledger'), null);
  try { wait.resolve(); await pending; await settle(); }
  finally { wait.resolve(); await pending; }
  const committed = el('.cashflow-workspace'); assert.notEqual(committed, beforeNode); assert.ok(el('.cashflow-ledger'));
  failReads = true; await app.router(); await settle();
  assert.equal(el('.cashflow-workspace'), committed); assert.equal(writes().length, 0);
});

test('第二階段｜過期提示與重試移到別處或被同名節點取代，舊 callback 不讀取', async () => {
  failReads = true; await renderCashflow();
  const notice = el('#cashflowReadError'), callback = el('#retryCashflowRead').onclick, workspace = el('.cashflow-workspace');
  const aside = document.createElement('aside'); document.body.append(aside); aside.append(notice);
  const replacement = notice.cloneNode(true); workspace.append(replacement);
  const count = reads();
  try { callback(); await settle(); assert.equal(reads(), count); assert.equal(el('#view #cashflowReadError'), replacement); }
  finally { aside.remove(); replacement.remove(); }
});

test('第二階段｜同頁換新預覽，舊成功不能清同名新鈕或挪用其勾選值', async () => {
  await bankPreview(); const original = el('#bankApply'), oldApply = original.onclick, oldSkip = el('#skipSimilarChk'), oldChange = oldSkip.onchange;
  const wait = deferred(); holdBeforeWrite = wait;
  try {
    oldSkip.checked = true;
    await click('#bankApply'); await click('#modal-root [data-close]'); await bankPreview();
    const fresh = el('#bankApply'), freshDialog = el('#modal-root .modal'), newSkip = el('#skipSimilarChk');
    assert.notEqual(fresh, original); newSkip.checked = false; newSkip.dispatchEvent(new Event('change', { bubbles: true }));
    assert.deepEqual(applyFlags, [{ hasSkip: true, skip: true }], '已送出的 body 保留按下原窗時的值');
    const footnote = text('#bankPreviewFootnote'); oldSkip.checked = true; oldChange();
    assert.equal(text('#bankPreviewFootnote'), footnote); assert.equal(newSkip.checked, false);
    const active = document.activeElement; wait.resolve(); await settle();
    assert.equal(rows.find(row => row.id === `${serial}-import`).amount, 42000);
    assert.equal(el('#modal-root .modal'), freshDialog); assert.equal(el('#bankApply'), fresh); assert.equal(fresh.disabled, false);
    assert.equal(text('#bankPreviewFootnote'), footnote); assert.equal(document.activeElement, active);
    oldApply(); await settle(); assert.equal(writes().filter(x => x.path.endsWith('/apply')).length, 1);
    assert.deepEqual(applyFlags, [{ hasSkip: true, skip: true }]);
  } finally { wait.resolve(); holdBeforeWrite = null; await settle(); }
});

test('第二階段｜延後綁定遇同名新預覽，不得把舊 callback 綁上新鈕', async () => {
  const originalTimer = globalThis.setTimeout; let binding;
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (!binding && delay === 0 && text('#modal-root h2') === '銀行對帳單預覽' && el('#bankApply')?.onclick === null) {
      binding = fn; return 0;
    }
    return originalTimer(fn, delay, ...args);
  };
  try {
    await click('#uploadBank');
    const input = el('#f_file'); Object.defineProperty(input, 'files', { value: [new File(['synthetic-pdf'], 'synthetic.pdf')], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let n = 0; n < 10 && !binding; n++) await settle();
    assert.equal(typeof binding, 'function'); assert.equal(el('#bankApply').onclick, null);
  } finally { globalThis.setTimeout = originalTimer; }
  await click('#modal-root [data-close]'); await bankPreview();
  const fresh = el('#bankApply'), handler = fresh.onclick, skip = el('#skipSimilarChk'), changed = skip.onchange;
  binding();
  assert.equal(fresh.onclick, handler); assert.equal(skip.onchange, changed);
  assert.equal(writes().filter(x => x.path.endsWith('/apply')).length, 0);
});

test('第二階段｜原窗仍有效的匯入失敗可重試，但未知結果不宣稱成功', async () => {
  await bankPreview(); failWrites = true; const button = el('#bankApply');
  await click('#bankApply'); assert.equal(button.disabled, false); assert.equal(el('#bankApply'), button);
  assert.equal(rows.find(row => row.id === `${serial}-import`), undefined);
  assert.match(text('#toast-root'), /本題匯入失敗/); assert.doesNotMatch(text('#cashflowReadError'), /已儲存|已匯入/);
  assert.equal(reads(), 0);
  failWrites = false; await click('#bankApply'); assert.equal(rows.find(row => row.id === `${serial}-import`).amount, 42000);
  assert.equal(writes().filter(x => x.path.endsWith('/apply')).length, 2);
});

test('先確認帳戶｜沒選不能匯入；選好送出去的有回答，交易寫著選的那個帳戶；送出中鎖住選項和「先不匯入」，失敗才放開', async () => {
  const ask = { at: [0], label: '合成活存', suffix: '7702', period: '', currency: 'TWD', time: false, total: 7000, choices: [{ id: 'mine', name: '本題登記的帳戶', balance: 17000, keep: false, matched: null }], apart: { count: 0, total: 0 } };
  previewAsks = [ask];
  await bankPreview();
  const button = el('#bankApply'), group = el('[data-ask]'), leave = el('[data-close]'), applied = () => writes().filter(x => x.path.endsWith('/apply')).length;
  const locked = () => [button.disabled, group.disabled, leave.disabled];
  const accounts = () => [...document.querySelectorAll('#modal-root .cashflow-account-cell')].map(cell => cell.textContent), was = accounts();
  assert.deepEqual([leave.textContent, leave.className], ['先不匯入', 'btn-ghost'], '要說出按了會怎樣；確認鈕還鎖著，它不可以是最醒目的一顆');
  assert.equal(button.disabled, true); button.onclick(); await settle(); assert.equal(applied(), 0, '沒選就不送');
  await click('[data-ask] input[value="mine"]'); assert.equal(button.disabled, false);
  assert.deepEqual([was.length, accounts()], [1, ['本題登記的帳戶']], '這一筆交易會掛在選的那個帳戶底下');
  const wait = deferred(); holdBeforeWrite = wait; failWrites = true;
  try {
    await click('#bankApply'); assert.deepEqual(locked(), [true, true, true], '送出中改答案會把確認鈕解開；「先不匯入」這時按了，還是會匯進去');
    wait.resolve(); await settle(); assert.deepEqual(locked(), [false, false, false]);
  } finally { wait.resolve(); holdBeforeWrite = null; failWrites = false; }
  await click('[data-ask] input[value=""]'); assert.deepEqual(accounts(), was, '改選不是，就變回原本要新建的名字');
  await click('#bankApply');
  assert.deepEqual(applyAnswers, [[{ q: ask, id: 'mine' }], [{ q: ask, id: null }]]);
});

test('先確認帳戶｜正式的預覽視窗：動作、目前餘額、數量、還有幾題沒選、鈕上的字，都跟著選的改口；外幣的金額不寫成「元」', async () => {
  previewAsks = [{ at: [0], label: '合成外幣', suffix: '7702', period: '', currency: 'USD', time: false, total: 2700, choices: [{ id: 'mine', name: '本題登記的帳戶', balance: 1700, keep: true, matched: null }], apart: { count: 0, total: 0 } }];
  previewMore = { rows: [{ at: 0, suffix: '7702', currency: 'USD', balance: 2700, label: '合成外幣', matchedName: null, oldBalance: null, action: 'create' }] };
  await bankPreview();
  const seen = () => ['action="0"', 'old="0"', 'count', 'left', 'label'].map(mark => text(`#modal-root [data-bk-${mark}]`));
  assert.deepEqual(seen(), ['等你選', '—', '上面選好以後，這裡會寫要更新、新建幾個帳戶。', '上面還有 1 題沒選', '確認：更新餘額＋匯入交易']);
  assert.deepEqual([...document.querySelectorAll('#modal-root [data-bk-note]')].map(note => note.textContent), ['餘額不動，還是 1,700 USD。對帳單的沒有比較新', '另外新建一個帳戶，總資產會多 2,700 USD']);
  await click('[data-ask] input[value="mine"]');
  assert.deepEqual(seen(), ['餘額不動', '1,700 USD', '將更新 0 個、新建 0 個帳戶（在「銀行帳戶」頁看得到）。', '', '確認：只匯入交易（這次不更新餘額）']);
});

test('先確認帳戶｜這份預覽已經失效：確認鈕和選項都不放開，只剩「先不匯入」按得下去', async () => {
  previewAsks = [{ at: [0], label: '合成活存', suffix: '7702', period: '', currency: 'TWD', time: false, total: 7000, choices: [{ id: 'mine', name: '本題登記的帳戶', balance: 17000, keep: false, matched: null }], apart: { count: 0, total: 0 } }];
  failWrites = true; applyCode = 'ai_ticket_invalid';
  await bankPreview(); await click('[data-ask] input[value="mine"]'); await click('#bankApply');
  assert.deepEqual([el('#bankApply').disabled, el('[data-ask]').disabled, el('[data-close]').disabled], [true, true, false], '選項放開了，改選一個就會把確認鈕也解開');
});

test('先確認帳戶｜AI 讀的憑證不見了，什麼都沒有送出去：「先不匯入」還按得下去', async () => {
  previewMore = { engine: 'ai' };
  await bankPreview(); await click('#bankApply');
  assert.deepEqual([writes().filter(x => x.path.endsWith('/apply')).length, el('#bankApply').disabled, el('[data-close]').disabled], [0, true, false]);
  await click('[data-close]'); assert.equal(el('#bankApply'), null);
});

test('第二階段｜在途讀取期間才確認部分欄位，當前重試仍鎖定不多讀', async () => {
  const writeWait = deferred(), readWait = deferred(); holdWrite = writeWait; legacyText = true;
  let reading;
  try {
    await click(`tbody [data-edit="${serial}-a"]`);
    el('#f_amount').value = '35000'; el('#f_summary').value = '本題等待確認的新摘要';
    el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    assert.equal(rows.find(row => row.id === `${serial}-a`).amount, 35000);
    readQueue.push(async data => { await readWait.promise; return json(data); });
    reading = renderCashflow(); await settle();
    writeWait.resolve(); await settle();
    assert.match(text('#cashflowReadError'), /尚未確認/);
    const button = el('#retryCashflowRead'), count = reads(); assert.equal(button.disabled, true);
    button.onclick(); await settle(); assert.equal(reads(), count);
    readWait.resolve(); await reading; await settle();
    assert.match(text('#cashflowReadError'), /尚未確認/);
    await click('#retryCashflowRead'); assert.equal(el('#cashflowReadError'), null);
    assert.equal(writes().length, 1);
  } finally { writeWait.resolve(); readWait.resolve(); holdWrite = null; await reading; await settle(); }
});

test('第二階段｜匯入確認前開啟的新編輯窗，背景成功讀取也不能升級其送出資格', async () => {
  await bankPreview(); const wait = deferred(); holdWrite = wait;
  try {
    await click('#bankApply'); assert.equal(rows.find(row => row.id === `${serial}-import`).amount, 42000);
    await click('#modal-root [data-close]'); await click(`tbody [data-edit="${serial}-a"]`);
    el('#f_summary').value = '匯入確認前開啟的表單'; const form = el('#modal-root form');
    wait.resolve(); await settle(); assert.equal(el('#cashflowReadError'), null);
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    assert.equal(writes().filter(x => x.method === 'PUT').length, 0);
    assert.equal(el('#modal-root form'), form); assert.match(text('#toast-root'), /資料已更新/);
    assert.equal(el('#f_summary').value, '匯入確認前開啟的表單');
  } finally { wait.resolve(); holdWrite = null; await settle(); }
});

test('第二階段｜history 路由離開返回不復活前次節點，即使沒有 hashchange 事件', async () => {
  const original = el('.cashflow-workspace');
  window.history.replaceState(null, '', '#cards'); await app.router();
  failReads = true; window.history.replaceState(null, '', '#cashflow'); await app.router(); await settle();
  assert.notEqual(el('.cashflow-workspace'), original); assert.equal(original.isConnected, false);
  assert.equal(el('.cashflow-ledger'), null); assert.match(text('#cashflowReadError'), /暫時無法載入銀行收支/);
});

for (const checked of [true, false, null]) test(`第二階段｜原預覽勾選${checked === null ? '入口不存在' : checked ? '開' : '關'}：真 apply 僅嚴格 true 才帶跳過旗標`, async () => {
  previewSimilar = checked === null ? 0 : 1;
  await bankPreview();
  const checkbox = el('#skipSimilarChk');
  if (checked === null) assert.equal(checkbox, null);
  else { checkbox.checked = checked; checkbox.dispatchEvent(new Event('change', { bubbles: true })); }
  await click('#bankApply');
  assert.equal(rows.find(row => row.id === `${serial}-import`).batchId, `${serial}-batch`);
  assert.deepEqual(applyFlags, [{ hasSkip: checked === true, skip: checked === true ? true : undefined }]);
  assert.equal(writes().filter(x => x.path.endsWith('/apply')).length, 1);
});

for (const checked of [true, false]) test(`第二階段｜原預覽外同名控制項與原勾選${checked ? '開' : '關'}相反，apply 仍讀原窗`, async () => {
  await bankPreview();
  const own = el('#modal-root #skipSimilarChk'); own.checked = checked;
  // 合成身分邊界：原窗仍有效，外部同名 ID 只用來揭露全域取值的錯誤來源。
  const outside = document.createElement('input'); outside.type = 'checkbox'; outside.id = own.id; outside.checked = !checked;
  document.body.prepend(outside);
  try {
    assert.equal(document.getElementById(own.id), outside);
    await click('#bankApply');
    assert.equal(rows.find(row => row.id === `${serial}-import`).batchId, `${serial}-batch`);
    assert.deepEqual(applyFlags, [{ hasSkip: checked, skip: checked ? true : undefined }]);
    assert.equal(writes().filter(x => x.path.endsWith('/apply')).length, 1);
  } finally { outside.remove(); }
});

// 這裡驗裝置限定與流程；實際 CSS 可見性另由真瀏覽器斷點兩側的操作驗證。
function noticeWithoutDesktopLimit() {
  const notice = el('#cashflowReadError'); assert.ok(notice);
  assert.equal(notice.getAttribute('role'), 'alert');
  assert.equal(notice.classList.contains('cashflow-desktop-only'), false);
  assert.ok(el('#retryCashflowRead'));
  return notice;
}

test('可見性｜無成功快照連續失敗保留必要提示，新成功工作區不繼承提升', async () => {
  await navigate('#cards'); failReads = true; await navigate('#cashflow');
  const first = noticeWithoutDesktopLimit(), oldRetry = el('#retryCashflowRead').onclick;
  assert.match(first.textContent, /暫時無法載入銀行收支/);
  assert.equal(el('.cashflow-ledger'), null);
  await click('#retryCashflowRead');
  const second = noticeWithoutDesktopLimit(); assert.notEqual(second, first);
  const count = reads(); oldRetry(); await settle(); assert.equal(reads(), count);
  failReads = false; await click('#retryCashflowRead');
  assert.equal(el('#cashflowReadError'), null); assert.ok(el('.cashflow-ledger'));
  failReads = true; await renderCashflow(); await settle();
  assert.equal(el('#cashflowReadError').classList.contains('cashflow-desktop-only'), true);
  assert.match(text('#toast-root'), /載入失敗/); assert.equal(writes().length, 0);
});

test('可見性｜router提升後再次頁內失敗不降級，成功後普通頁內通知沿原預設', async () => {
  const node = el('.cashflow-workspace'); failReads = true;
  const wait = deferred(); readQueue.push(async () => { await wait.promise; return readError(); });
  const reading = app.router(); assert.equal(node.isConnected, false);
  try { wait.resolve(); await reading; await settle(); }
  finally { wait.resolve(); await reading; }
  assert.equal(el('.cashflow-workspace'), node);
  const notice = noticeWithoutDesktopLimit(); assert.equal(text('#toast-root'), '');
  await click('#retryCashflowRead');
  assert.equal(noticeWithoutDesktopLimit(), notice);
  assert.equal(reads(), 2); assert.equal(writes().length, 0);
  failReads = false; await click('#retryCashflowRead');
  assert.equal(el('#cashflowReadError'), null); assert.notEqual(el('.cashflow-workspace'), node);
  el('#toast-root').replaceChildren(); failReads = true; await renderCashflow(); await settle();
  assert.equal(el('#cashflowReadError').classList.contains('cashflow-desktop-only'), true);
  assert.match(text('#toast-root'), /載入失敗/);
});

for (const kind of ['import', 'partial']) test(`可見性｜提升後重試在途才確認${kind === 'import' ? '匯入' : '部分欄位'}，提示保持且入口停用`, async () => {
  const writeWait = deferred(), readWait = deferred(); holdWrite = writeWait;
  try {
    if (kind === 'import') {
      await bankPreview(); calls = []; await click('#bankApply');
      assert.equal(rows.find(row => row.id === `${serial}-import`).amount, 42000);
      await click('#modal-root [data-close]');
    } else {
      legacyText = true; await click(`tbody [data-edit="${serial}-a"]`);
      el('#f_summary').value = '本題未確認的新摘要'; el('#f_amount').value = '35000';
      el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
      assert.equal(rows.find(row => row.id === `${serial}-a`).amount, 35000);
      await click('#modal-root [data-cancel]');
    }
    await navigate('#cards'); await navigate('#cashflow');
    failReads = true; await app.router(); await settle(); noticeWithoutDesktopLimit();
    readQueue.push(async () => { await readWait.promise; return readError(); });
    await click('#retryCashflowRead'); const count = reads(), previousButton = el('#retryCashflowRead');
    assert.equal(previousButton.disabled, true);
    writeWait.resolve(); await settle();
    noticeWithoutDesktopLimit();
    assert.match(text('#cashflowReadError'), kind === 'import' ? /資料已儲存，畫面尚未更新/ : /部分欄位尚未確認儲存/);
    assert.equal(el('#retryCashflowRead').disabled, true);
    previousButton.onclick(); el('#retryCashflowRead').onclick(); await settle();
    assert.equal(reads(), count); assert.equal(writes().length, 1);
    readWait.resolve(); await settle(); noticeWithoutDesktopLimit();
    assert.equal(el('#retryCashflowRead').disabled, false);
    assert.equal(el('#cashflowReadError img'), null);
    failReads = false; await click('#retryCashflowRead');
    assert.equal(el('#cashflowReadError'), null); assert.equal(writes().length, 1);
  } finally { writeWait.resolve(); readWait.resolve(); holdWrite = null; await settle(); }
});

// jsdom 沒有排版引擎；可見性以樣式及候選自己的矩形覆寫分開驗，原生停用失焦另有瀏覽器證據。
function retryFocusEnvironment(t) {
  const ownHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  t.after(() => { if (ownHidden) Object.defineProperty(document, 'hidden', ownHidden); else delete document.hidden; });
  t.mock.method(HTMLElement.prototype, 'getClientRects', function () { return this.isConnected ? [{ width: 10, height: 10 }] : []; });
}
async function retryFocusFailure(t, withoutSnapshot = false) {
  retryFocusEnvironment(t);
  if (withoutSnapshot) { await navigate('#cards'); failReads = true; await navigate('#cashflow'); }
  else { failReads = true; await renderCashflow(); }
  const button = el('#retryCashflowRead'); button.focus(); assert.equal(document.activeElement, button);
  return button;
}
function disableBlurs(button) {
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLButtonElement.prototype, 'disabled');
  assert.equal(typeof descriptor?.set, 'function');
  Object.defineProperty(button, 'disabled', { configurable: true, get() { return descriptor.get.call(this); },
    // jsdom 停用後的 blur() 被它略過；在同一 setter scope 先發真 blur，原生順序由瀏覽器另核。
    set(value) { if (value && document.activeElement === this) this.blur(); descriptor.set.call(this, value); } });
}
for (const withoutSnapshot of [false, true]) for (const outcome of ['success', 'failure', 'empty']) {
  test(`重試回焦｜${withoutSnapshot ? '無舊列表' : '有舊列表'}／${outcome}：實際讀取後回核定候選`, async t => {
    const button = await retryFocusFailure(t, withoutSnapshot), before = reads(), callStart = calls.length; disableBlurs(button);
    if (outcome === 'empty') rows = [];
    failReads = outcome === 'failure'; button.click(); await settle();
    assert.equal(reads(), before + 1); assert.equal(writes().length, 0);
    assert.equal(button.isConnected, false);
    assert.deepEqual(calls.slice(callStart).map(call => `${call.method} ${call.path}`).sort(), ['/api/transactions', '/api/accounts', '/api/categories', '/api/income-categories', '/api/transfer-subcategories', '/api/own-transfers'].map(path => `GET ${path}`).sort());
    const target = outcome === 'failure' ? el('#retryCashflowRead') : el('.cashflow-head h1');
    assert.equal(document.activeElement, target);
    if (outcome === 'failure') assert.equal(target.disabled, false);
    else {
      assert.equal(el('#cashflowReadError'), null); assert.equal(target.getAttribute('tabindex'), '-1');
      target.blur(); assert.equal(target.hasAttribute('tabindex'), false);
    }
  });
}
for (const failure of [false, true]) test(`重試回焦｜原鈕未持焦不建立工作／${failure}`, async t => {
  await retryFocusFailure(t); el('#fixture-outside')?.remove();
  const outside = document.createElement('button'); outside.id = 'fixture-outside'; document.body.append(outside);
  try { outside.focus(); const before = reads(); failReads = failure; el('#retryCashflowRead').click(); await settle();
    assert.equal(reads(), before + 1); assert.equal(writes().length, 0); assert.equal(document.activeElement, outside);
  } finally { outside.remove(); }
});
for (const kind of ['pointerdown', 'keydown', 'touchstart', 'wheel', 'blur', 'window-blur', 'hidden', 'modal', 'modal-closed', 'focus-returned']) {
  test(`重試回焦｜等待期間${kind}撤銷，不取消讀取或搶回`, async t => {
    const button = await retryFocusFailure(t), wait = deferred(), before = reads(); disableBlurs(button);
    readQueue.push(async data => { await wait.promise; return json(data); }); button.click(); await settle();
    const outside = document.createElement('button'); document.body.append(outside);
    try {
      assert.equal(reads(), before + 1); assert.equal(button.disabled, true);
      if (kind === 'blur') button.dispatchEvent(new Event('blur'));
      else if (kind === 'window-blur') window.dispatchEvent(new Event('blur'));
      else if (kind === 'hidden') { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'hidden', { configurable: true, value: false }); }
      else if (kind.startsWith('modal')) { app.openInfo('本題新窗', '<input id="retry-new-input" value="本題未儲存內容">'); await settle(); if (kind === 'modal-closed') { await click('#modal-root [data-close]'); outside.focus(); outside.blur(); } else el('#retry-new-input').focus(); }
      else if (kind === 'focus-returned') { outside.focus(); outside.blur(); }
      else document.dispatchEvent(new Event(kind, { bubbles: true }));
      const current = document.activeElement; wait.resolve(); await settle();
      assert.equal(reads(), before + 1); assert.equal(writes().length, 0); assert.equal(el('#cashflowReadError'), null);
      assert.equal(document.activeElement, current.isConnected ? current : document.body); assert.notEqual(document.activeElement, el('.cashflow-head h1'));
      if (kind === 'modal') assert.equal(el('#retry-new-input').value, '本題未儲存內容');
    } finally { wait.resolve(); outside.remove(); el('#modal-root').replaceChildren(); await settle(); }
  });
}
for (const oldFails of [false, true]) test(`重試回焦｜舊${oldFails ? '失敗' : '成功'}晚回不接管較新讀取`, async t => {
  const button = await retryFocusFailure(t), wait = deferred(); disableBlurs(button);
  readQueue.push(async data => { await wait.promise; return oldFails ? readError() : json(data); }); button.click(); await settle();
  failReads = false; rows.find(row => row.id === `${serial}-a`).summary = '本題較新列表'; await renderCashflow();
  const page = el('.cashflow-workspace'); const input = document.createElement('input'); page.append(input); input.value = '較新輸入'; input.focus();
  try { wait.resolve(); await settle(); assert.equal(el('.cashflow-workspace'), page); assert.equal(document.activeElement, input); assert.equal(input.value, '較新輸入'); assert.match(page.textContent, /本題較新列表/); assert.equal(writes().length, 0); }
  finally { wait.resolve(); await settle(); }
});
for (const historyOnly of [false, true]) test(`重試回焦｜離開返回${historyOnly ? '無hashchange' : '正常導航'}不復活工作`, async t => {
  const button = await retryFocusFailure(t), wait = deferred(); disableBlurs(button);
  readQueue.push(async data => { await wait.promise; return json(data); }); button.click(); await settle();
  if (historyOnly) { window.history.replaceState(null, '', '#cards'); await app.router(); window.history.replaceState(null, '', '#cashflow'); failReads = false; await app.router(); }
  else { await navigate('#cards'); failReads = false; await navigate('#cashflow'); }
  const page = el('.cashflow-workspace'), current = document.activeElement;
  wait.resolve(); await settle(); assert.equal(el('.cashflow-workspace'), page); assert.equal(document.activeElement, current); assert.equal(writes().length, 0);
});
for (const moved of ['button', 'notice', 'workspace']) test(`重試回焦｜等待期間${moved}移除再放回不得復活`, async t => {
  const button = await retryFocusFailure(t), wait = deferred(), before = reads(); disableBlurs(button);
  readQueue.push(async data => { await wait.promise; return json(data); }); button.click(); await settle();
  const node = moved === 'button' ? button : moved === 'notice' ? el('#cashflowReadError') : el('.cashflow-workspace');
  const parent = node.parentNode, next = node.nextSibling; node.remove(); parent.insertBefore(node, next);
  wait.resolve(); await settle(); assert.equal(reads(), before + 1); assert.equal(writes().length, 0); assert.equal(document.activeElement, document.body);
});

function onRetryWorkspaceReplacement(t, adjust) {
  const host = el('#view'), original = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  assert.equal(typeof original?.set, 'function');
  Object.defineProperty(host, 'innerHTML', { configurable: true, get() { return original.get.call(this); },
    set(value) { original.set.call(this, value); const node = this.querySelector('.cashflow-workspace'); if (node) adjust(node); } });
  t.after(() => { delete host.innerHTML; });
}
for (const invalid of ['hidden', 'inert', 'display', 'ancestor', 'zero', 'duplicate', 'throw', 'refuse']) {
  test(`重試回焦｜成功標題${invalid}不可用就停止，不猜導航`, async t => {
    const button = await retryFocusFailure(t), before = reads(); disableBlurs(button);
    onRetryWorkspaceReplacement(t, node => {
      const target = node.querySelector('.cashflow-head h1');
      if (invalid === 'hidden') target.hidden = true;
      else if (invalid === 'inert') target.setAttribute('inert', '');
      else if (invalid === 'display') target.style.display = 'none';
      else if (invalid === 'ancestor') target.parentElement.style.visibility = 'hidden';
      else if (invalid === 'zero') target.getClientRects = () => [];
      else if (invalid === 'duplicate') target.after(target.cloneNode(true));
      else if (invalid === 'throw') target.focus = () => { throw Error('合成拒焦'); };
      else target.focus = () => {};
    });
    failReads = false; button.click(); await settle(); assert.equal(reads(), before + 1); assert.equal(writes().length, 0);
    assert.equal(document.activeElement, document.body); assert.equal(el('.cashflow-head h1').hasAttribute('tabindex'), false);
  });
}
for (const reentry of ['modal', 'external', 'render']) test(`重試回焦｜候選focus期間${reentry}接管不追焦`, async t => {
  const button = await retryFocusFailure(t), before = reads(); disableBlurs(button);
  const outside = document.createElement('input'); outside.value = '本題外部未送出'; document.body.append(outside);
  let fired = 0;
  onRetryWorkspaceReplacement(t, node => node.querySelector('.cashflow-head h1').addEventListener('focus', () => {
    fired++;
    if (reentry === 'modal') app.openInfo('本題接管新窗', '<input id="retry-reentry-input" value="新窗未送出">');
    else if (reentry === 'external') outside.focus();
    else renderCashflow();
  }, { once: true }));
  try {
    failReads = false; button.click(); await settle(); assert.equal(fired, 1);
    assert.equal(reads(), before + (reentry === 'render' ? 2 : 1)); assert.equal(writes().length, 0);
    assert.equal(el('.cashflow-head h1').hasAttribute('tabindex'), false);
    if (reentry === 'modal') { assert.equal(el('#retry-reentry-input').value, '新窗未送出'); assert.ok(el('#modal-root').contains(document.activeElement)); }
    else if (reentry === 'external') { assert.equal(document.activeElement, outside); assert.equal(outside.value, '本題外部未送出'); }
  } finally { outside.remove(); el('#modal-root').replaceChildren(); await settle(); }
});
for (const existing of [null, '0', '-1', '3']) test(`重試回焦｜標題tabindex原值${existing}在離焦與外改後保留`, async t => {
  const button = await retryFocusFailure(t); disableBlurs(button);
  onRetryWorkspaceReplacement(t, node => { if (existing !== null) node.querySelector('h1').setAttribute('tabindex', existing); });
  failReads = false; button.click(); await settle(); const heading = el('.cashflow-head h1');
  assert.equal(document.activeElement, heading); assert.equal(heading.getAttribute('tabindex'), existing ?? '-1');
  if (existing === null) heading.setAttribute('tabindex', '4');
  heading.blur(); assert.equal(heading.getAttribute('tabindex'), existing ?? '4'); assert.equal(writes().length, 0);
});

for (const kind of ['complete', 'partial', 'import']) test(`重試回焦｜等待中${kind}確認更新提示即取消，讀取仍完成`, async t => {
  retryFocusEnvironment(t); const writeWait = deferred(), readWait = deferred(); holdWrite = writeWait;
  try {
    if (kind === 'import') { await bankPreview(); await click('#bankApply'); assert.equal(rows.find(row => row.id === `${serial}-import`).amount, 42000); await click('#modal-root [data-close]'); }
    else { legacyText = kind === 'partial'; await click(`tbody [data-edit="${serial}-a"]`); el('#f_amount').value = '35000'; el('#f_summary').value = '本題待確認的新摘要'; el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle(); assert.equal(rows.find(row => row.id === `${serial}-a`).amount, 35000); await click('#modal-root [data-cancel]'); }
    // 讓原寫入的舊頁續行停止；確認本身仍須更新目前頁的必要提示。
    await navigate('#cards'); await navigate('#cashflow');
    failReads = true; await renderCashflow(); const old = el('#retryCashflowRead'); old.focus(); disableBlurs(old);
    const count = reads(), written = writes().length;
    readQueue.push(async data => { await readWait.promise; return json(data); }); old.click(); await settle();
    writeWait.resolve(); await settle(); const replacement = el('#retryCashflowRead'); assert.notEqual(replacement, old);
    assert.equal(replacement.disabled, true); replacement.click(); old.onclick(); await settle(); assert.equal(reads(), count + 1);
    assert.match(text('#cashflowReadError'), kind === 'partial' ? /部分欄位尚未確認/ : /畫面尚未更新/);
    failReads = false; readWait.resolve(); await settle();
    assert.equal(reads(), count + 1); assert.equal(writes().length, written); assert.ok(el('#cashflowReadError'));
    assert.equal(el('#retryCashflowRead').disabled, false); assert.equal(document.activeElement, document.body);
    await click('#retryCashflowRead'); assert.equal(el('#cashflowReadError'), null); assert.equal(writes().length, written);
  } finally { writeWait.resolve(); readWait.resolve(); holdWrite = null; await settle(); }
});
for (const invalid of ['disabled', 'hidden', 'inert', 'duplicate', 'duplicate-notice']) test(`重試回焦｜失敗重試候選${invalid}時不改選標題`, async t => {
  const button = await retryFocusFailure(t), notice = el('#cashflowReadError'), before = reads(); disableBlurs(button);
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  Object.defineProperty(notice, 'innerHTML', { configurable: true, get() { return descriptor.get.call(this); }, set(value) {
    descriptor.set.call(this, value); const replacement = this.querySelector('#retryCashflowRead');
    if (invalid === 'disabled') Object.defineProperty(replacement, 'disabled', { configurable: true, get: () => true, set() {} });
    else if (invalid === 'hidden') replacement.hidden = true;
    else if (invalid === 'inert') replacement.setAttribute('inert', '');
    else if (invalid === 'duplicate') replacement.after(replacement.cloneNode(true));
    else this.after(this.cloneNode(true));
  } });
  t.after(() => { delete notice.innerHTML; });
  button.click(); await settle(); assert.equal(reads(), before + 1); assert.equal(writes().length, 0);
  assert.equal(document.activeElement, document.body); assert.equal(el('.cashflow-head h1').hasAttribute('tabindex'), false);
});
for (const cancel of [false, true]) test(`重試回焦｜${cancel ? '取消' : '完成'}後移除自己的全域與原鈕監聽`, async t => {
  const button = await retryFocusFailure(t), added = [], removed = [], proto = window.EventTarget.prototype;
  const add = proto.addEventListener, remove = proto.removeEventListener;
  t.mock.method(proto, 'addEventListener', function (type, handler, options) { if ([window, document, button].includes(this)) added.push([this, type, handler, options]); return add.call(this, type, handler, options); });
  t.mock.method(proto, 'removeEventListener', function (type, handler, options) { if ([window, document, button].includes(this)) removed.push([this, type, handler, options]); return remove.call(this, type, handler, options); });
  disableBlurs(button); const wait = deferred(), before = reads(); readQueue.push(async data => { await wait.promise; return json(data); });
  button.click(); await settle(); if (cancel) document.dispatchEvent(new Event('keydown')); wait.resolve(); await settle();
  assert.equal(reads(), before + 1); assert.equal(writes().length, 0); assert.ok(added.some(item => item[1] === 'wheel'));
  for (const [target, type, handler, options] of added) assert.ok(removed.some(item => item[0] === target && item[1] === type && item[2] === handler && item[3] === options), `cashflow重試工作須收掉${type}監聽；修正該模組後重跑本題`);
  if (!cancel) assert.equal(document.activeElement, el('.cashflow-head h1'));
});

test('重試回焦｜新窗世代即使未移焦且已撤銷仍不得復活', async t => {
  const button = await retryFocusFailure(t), wait = deferred(), before = reads(); disableBlurs(button);
  readQueue.push(async data => { await wait.promise; return json(data); }); button.click(); await settle();
  assert.equal(document.activeElement, document.body);
  const owns = app.claimModalRoot(); owns.release();
  wait.resolve(); await settle(); assert.equal(reads(), before + 1); assert.equal(writes().length, 0);
  assert.equal(document.activeElement, document.body); assert.equal(el('#modal-root').childNodes.length, 0);
});

test('重試回焦｜在途連點及舊callback不能增加讀取或重新取得資格', async t => {
  const button = await retryFocusFailure(t), wait = deferred(), before = reads(), old = button.onclick; disableBlurs(button);
  readQueue.push(async data => { await wait.promise; return json(data); }); button.click(); await settle();
  button.click(); old(); await settle(); assert.equal(reads(), before + 1);
  document.dispatchEvent(new Event('keydown')); wait.resolve(); await settle();
  assert.equal(document.activeElement, document.body); old(); await settle();
  assert.equal(reads(), before + 1); assert.equal(writes().length, 0);
});

// 受控延後事件只在 setter 進入時仍持焦才排送；原生事件時序另由隔離瀏覽器核實。
for (const failure of [false, true]) test(`重試回焦｜停用仍持焦才排延後blur／${failure}：明確釋焦後回本次候選`, async t => {
  const button = await retryFocusFailure(t), wait = deferred(), before = reads();
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLButtonElement.prototype, 'disabled');
  let queued = 0;
  Object.defineProperty(button, 'disabled', { configurable: true, get() { return descriptor.get.call(this); }, set(value) {
    const held = value && document.activeElement === this; descriptor.set.call(this, value);
    if (held) { queued++; queueMicrotask(() => this.dispatchEvent(new Event('blur'))); }
  } });
  readQueue.push(async data => { await wait.promise; return failure ? readError() : json(data); });
  button.click(); await settle();
  try {
    assert.equal(reads(), before + 1); assert.equal(button.disabled, true);
    wait.resolve(); await settle();
    assert.equal(document.activeElement, failure ? el('#retryCashflowRead') : el('.cashflow-head h1'));
    assert.equal(queued, 0); assert.equal(writes().length, 0);
  } finally { wait.resolve(); await settle(); }
});
for (const takeover of ['render', 'replace', 'hash', 'modal', 'external']) test(`重試回焦｜明確blur期間${takeover}接管：重核讀取資格且不搶焦`, async t => {
  const button = await retryFocusFailure(t), before = reads(), outside = document.createElement('input');
  outside.value = '本題未送出的外部輸入'; document.body.append(outside);
  let fired = 0;
  button.addEventListener('blur', () => {
    fired++; if (fired !== 1) return;
    if (takeover === 'render') renderCashflow();
    else if (takeover === 'replace') button.replaceWith(button.cloneNode(true));
    else if (takeover === 'hash') window.history.replaceState(null, '', '#cards');
    else if (takeover === 'modal') app.openInfo('本題釋焦新窗', '<input id="retry-preblur-modal" value="本題新窗內容">');
    else outside.focus();
  });
  try {
    failReads = false; button.click(); await settle(); assert.equal(fired, 1);
    assert.equal(reads(), before + (['replace', 'hash'].includes(takeover) ? 0 : 1)); assert.equal(writes().length, 0);
    if (takeover === 'external') { assert.equal(document.activeElement, outside); assert.equal(outside.value, '本題未送出的外部輸入'); }
    else if (takeover === 'modal') { assert.ok(el('#modal-root').contains(document.activeElement)); assert.equal(el('#retry-preblur-modal').value, '本題新窗內容'); }
    else assert.notEqual(document.activeElement, el('.cashflow-head h1'));
  } finally { outside.remove(); el('#modal-root').replaceChildren(); await settle(); }
});
for (const badBlur of ['throw', 'refuse', 'refocus']) test(`重試回焦｜明確blur${badBlur}不假造釋焦資格，合法GET仍完成`, async t => {
  const button = await retryFocusFailure(t), before = reads(), original = button.blur.bind(button); let attempted = 0;
  button.blur = () => { attempted++; if (badBlur === 'throw') throw Error('本題拒絕釋焦'); if (badBlur === 'refocus') { original(); button.focus(); } };
  failReads = false; button.click(); await settle();
  assert.equal(attempted, 1); assert.equal(reads(), before + 1); assert.equal(writes().length, 0);
  assert.equal(document.activeElement, document.body); assert.equal(el('.cashflow-head h1').hasAttribute('tabindex'), false);
});

const deleteCount = () => writes().filter(call => call.method === 'DELETE').length;
const deleteButton = (suffix = 'a') => el(`tbody [data-del="${serial}-${suffix}"]`);
const deleteRow = async (suffix = 'a') => { assert.ok(deleteButton(suffix)); deleteButton(suffix).click(); await settle(); };
function holdDeletion(suffix = 'a', beforeCommit = false) {
  const wait = deferred(), id = `${serial}-${suffix}`;
  deleteQueue.set(id, [async () => {
    if (beforeCommit) await wait.promise;
    rows = rows.filter(row => row.id !== id);
    if (!beforeCommit) await wait.promise;
    return json({ ok: true });
  }]);
  return wait;
}

test('單筆刪除｜原確認取消零請求，後續接受仍正常', async () => {
  let asked = ''; window.confirm = message => { asked = message; return false; };
  const before = snapshot(); await deleteRow();
  assert.equal(asked, '確定要刪除「支出 21,000 元」嗎？此動作無法復原。');
  assert.equal(writes().length, 0); assert.equal(reads(), 0); assert.deepEqual(snapshot(), before);
  window.confirm = () => true; await deleteRow();
  assert.equal(deleteCount(), 1); assert.equal(rows.some(row => row.id === `${serial}-a`), false);
  assert.equal(deleteButton(), null); assert.equal(el('#cashflowReadError'), null);
});

test('單筆刪除｜成功後讀取失敗保留快照，重試只讀，成功才清提示', async () => {
  const before = snapshot(), oldButton = deleteButton(), oldCallback = oldButton.onclick;
  failReads = true; await deleteRow();
  assert.equal(deleteCount(), 1); assert.equal(rows.some(row => row.id === `${serial}-a`), false);
  assert.equal(reads(), 1); assert.deepEqual(snapshot(), before);
  assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
  assert.equal(el('#cashflowReadError img'), null);
  document.getElementById('toast-root').replaceChildren();
  oldCallback(); await settle(); assert.equal(deleteCount(), 1);
  const start = calls.length; await click('#retryCashflowRead');
  assert.equal(reads(), 2); assert.equal(deleteCount(), 1); assert.deepEqual(snapshot(), before);
  assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
  failReads = false; await click('#retryCashflowRead');
  assert.equal(reads(), 3); assert.equal(deleteCount(), 1); assert.equal(deleteButton(), null);
  assert.equal(el('#cashflowReadError'), null); assert.ok(calls.slice(start).every(call => call.method === 'GET'));
  oldCallback(); await settle(); assert.equal(deleteCount(), 1, '覆蓋讀取後清理確認紀錄，斷開舊入口仍無資格');
  failReads = true; await renderCashflow();
  assert.doesNotMatch(text('#cashflowReadError'), /資料已刪除/);
});

for (const failure of ['http', 'network', 'null', 'missing', 'string']) test(`單筆刪除｜${failure}未取得嚴格確認，不報成功或自動重讀`, async () => {
  const id = `${serial}-a`, before = snapshot();
  deleteQueue.set(id, [async () => {
    if (failure === 'network') throw new Error('本題合成連線失敗');
    if (failure === 'http') return json({ error: '本題合成拒絕' }, 400);
    rows = rows.filter(row => row.id !== id);
    return json(failure === 'null' ? null : failure === 'missing' ? {} : { ok: 'true' });
  }]);
  await deleteRow();
  assert.equal(deleteCount(), 1); assert.equal(reads(), 0); assert.deepEqual(snapshot(), before);
  assert.doesNotMatch(text('#cashflowReadError'), /資料已刪除/); assert.doesNotMatch(text('#toast-root'), /已刪除/);
  assert.equal(rows.some(row => row.id === id), ['http', 'network'].includes(failure), '未知回音不等於資料必定未變');
  if (['http', 'network'].includes(failure)) { await deleteRow(); assert.equal(deleteCount(), 2); assert.equal(deleteButton(), null); }
});

test('單筆刪除｜確認同步重入、在途及已確認舊列都只送一次', async () => {
  const wait = holdDeletion(); const button = deleteButton(), callback = button.onclick;
  let confirms = 0; window.confirm = () => { confirms++; callback(); return true; };
  failReads = true; button.click(); await settle();
  button.click(); callback(); await settle();
  const inflight = deleteCount(); wait.resolve(); await settle();
  button.click(); callback(); await settle();
  assert.equal(rows.some(row => row.id === `${serial}-a`), false);
  assert.equal(inflight, 1); assert.equal(deleteCount(), 1); assert.equal(confirms, 1);
  assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
});

for (const takeover of ['detach', 'replace', 'navigate', 'render', 'modal']) test(`單筆刪除｜原生確認返回前${takeover}使原入口失效，不發DELETE`, async () => {
  const button = deleteButton(), before = rows.length;
  let render;
  window.confirm = () => {
    if (takeover === 'detach') button.remove();
    if (takeover === 'replace') button.replaceWith(button.cloneNode(true));
    if (takeover === 'navigate') window.location.hash = '#cards';
    if (takeover === 'render') render = renderCashflow();
    if (takeover === 'modal') app.openInfo('本題新窗', '<p>合成內容</p>');
    return true;
  };
  button.click(); await settle(); if (render) await render;
  assert.equal(deleteCount(), 0); assert.equal(rows.length, before); assert.doesNotMatch(text('#toast-root'), /已刪除/);
});

for (const olderFirst of [true, false]) test(`單筆刪除｜不同id獨立接受，確認順序${olderFirst}只准最新作業續行`, async () => {
  const a = holdDeletion('a'), b = holdDeletion('b');
  await deleteRow('a'); await deleteRow('b');
  assert.equal(deleteCount(), 2); assert.ok(!rows.some(row => [serial + '-a', serial + '-b'].includes(row.id)));
  if (olderFirst) { a.resolve(); await settle(); assert.equal(reads(), 0); b.resolve(); await settle(); }
  else {
    b.resolve(); await settle();
    const node = el('.cashflow-workspace'), count = reads(); document.getElementById('toast-root').replaceChildren();
    a.resolve(); await settle();
    assert.equal(el('.cashflow-workspace'), node); assert.equal(reads(), count); assert.doesNotMatch(text('#toast-root'), /已刪除/);
    assert.match(text('#cashflowReadError'), /資料已刪除/);
    await click('#retryCashflowRead');
  }
  assert.equal(deleteCount(), 2); assert.equal(el('#cashflowReadError'), null);
});

for (const lateFails of [false, true]) test(`單筆刪除｜確認前GET晚${lateFails ? '失敗' : '成功'}不能覆蓋確認，亦不多起GET`, async () => {
  const read = deferred();
  readQueue.push(async () => { await read.promise; return lateFails ? readError() : json(structuredClone(rows)); });
  const reading = renderCashflow(); await settle();
  await deleteRow();
  assert.equal(rows.some(row => row.id === `${serial}-a`), false); assert.equal(deleteCount(), 1); assert.equal(reads(), 1);
  assert.equal(el('#retryCashflowRead').disabled, true);
  read.resolve(); await reading; await settle();
  assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
  assert.equal(reads(), 1); assert.equal(el('#retryCashflowRead').disabled, false);
  await click('#retryCashflowRead'); assert.equal(deleteCount(), 1); assert.equal(el('#cashflowReadError'), null);
});

for (const path of ['/api/transactions', '/api/accounts', '/api/categories', '/api/income-categories', '/api/transfer-subcategories']) test(`單筆刪除｜${path}失敗不可清刪除確認`, async () => {
  endpointQueue.set(path, [() => readError()]); const before = snapshot();
  await deleteRow(); assert.equal(rows.some(row => row.id === `${serial}-a`), false);
  assert.deepEqual(snapshot(), before); assert.match(text('#cashflowReadError'), /資料已刪除/);
  await click('#retryCashflowRead'); assert.equal(deleteCount(), 1); assert.equal(el('#cashflowReadError'), null);
});

for (const takeover of ['other-page', 'return', 'new-modal', 'closed-modal', 'new-render']) test(`單筆刪除｜晚確認遇${takeover}只記事實不接管呈現`, async () => {
  const wait = holdDeletion(); await deleteRow();
  if (takeover === 'other-page' || takeover === 'return') await navigate('#cards');
  if (takeover === 'return') { failReads = true; await navigate('#cashflow'); }
  if (takeover === 'new-render') await renderCashflow();
  if (takeover === 'new-modal' || takeover === 'closed-modal') {
    await click('#addCf'); el('#f_summary').value = '本題新輸入';
    if (takeover === 'closed-modal') await click('#modal-root [data-cancel]');
  }
  const node = el('.cashflow-workspace'), seq = app.currentRouteSeq(), count = reads(), input = el('#f_summary');
  document.getElementById('toast-root').replaceChildren(); wait.resolve(); await settle();
  assert.equal(rows.some(row => row.id === `${serial}-a`), false); assert.equal(deleteCount(), 1);
  assert.equal(app.currentRouteSeq(), seq); assert.equal(reads(), count); assert.equal(el('.cashflow-workspace'), node);
  assert.doesNotMatch(text('#toast-root'), /已刪除/);
  if (input) { assert.equal(el('#f_summary'), input); assert.equal(input.value, '本題新輸入'); }
  if (takeover === 'return') {
    assert.match(text('#cashflowReadError'), /資料已刪除，暫時無法載入列表/);
    assert.equal(el('#cashflowReadError').classList.contains('cashflow-desktop-only'), false);
    failReads = false; await click('#retryCashflowRead'); assert.equal(el('#cashflowReadError'), null);
  }
});

for (const suffix of ['a', 'b']) test(`單筆刪除｜確認前已開${suffix}編輯窗不升級舊快照`, async () => {
  const wait = holdDeletion(); await deleteRow(); await click(`tbody [data-edit="${serial}-${suffix}"]`);
  el('#f_summary').value = '本題保留輸入'; wait.resolve(); await settle();
  const submitForm = async () => { el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle(); };
  await submitForm(); assert.equal(writes().filter(call => call.method === 'PUT').length, 0);
  assert.equal(el('#f_summary').value, '本題保留輸入'); assert.match(text('#toast-root'), /資料已更新；請關閉編輯視窗，重新讀取後再編輯。/);
  await renderCashflow(); await submitForm(); assert.equal(writes().filter(call => call.method === 'PUT').length, 0);
  await click('#modal-root [data-cancel]'); await click(`tbody [data-edit="${serial}-b"]`);
  el('#f_summary').value = '本題新快照'; await submitForm();
  assert.equal(writes().filter(call => call.method === 'PUT').length, 1);
  assert.equal(rows.find(row => row.id === `${serial}-b`).summary, '本題新快照');
});

test('單筆刪除｜後續普通儲存不能洗掉未涵蓋的刪除確認', async () => {
  failReads = true; await deleteRow();
  await click('#addCf'); el('#f_date').value = '2025-03-18'; el('#f_summary').value = '本題新增'; el('#f_amount').value = '987';
  el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(rows.find(row => row.id === `${serial}-new`).amount, 987);
  assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
  failReads = false; await click('#retryCashflowRead'); assert.equal(el('#cashflowReadError'), null);
});

test('單筆刪除｜未確認欄位優先，刪除不冒充完整儲存', async () => {
  failReads = true; legacyText = true; await click(`tbody [data-edit="${serial}-a"]`);
  el('#f_summary').value = '本題未確認的新摘要'; el('#f_amount').value = '35000';
  el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(rows.find(row => row.id === `${serial}-a`).amount, 35000);
  await click('#modal-root [data-cancel]');
  await deleteRow('b'); assert.equal(rows.some(row => row.id === `${serial}-b`), false);
  assert.match(text('#cashflowReadError'), /部分欄位尚未確認儲存/); assert.doesNotMatch(text('#cashflowReadError'), /資料已刪除/);
  failReads = false; await click('#retryCashflowRead'); assert.equal(el('#cashflowReadError'), null);
});

test('單筆刪除｜最後可見列刪除後讀取成功可呈現空列表', async () => {
  rows = rows.filter(row => row.id === `${serial}-a`); await renderCashflow();
  await deleteRow(); assert.equal(rows.length, 0); assert.equal(deleteCount(), 1);
  assert.equal(el('#cashflowReadError'), null); assert.equal(document.querySelectorAll('tbody [data-del]').length, 0);
});


test('單筆刪除｜較新失敗讀取仍保留原工作區時，舊確認不自動再讀', async () => {
  const wait = holdDeletion(); const node = el('.cashflow-workspace'); await deleteRow();
  failReads = true; await renderCashflow(); assert.equal(el('.cashflow-workspace'), node);
  const count = reads(); wait.resolve(); await settle();
  assert.equal(rows.some(row => row.id === `${serial}-a`), false); assert.equal(reads(), count);
  assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
});

test('單筆刪除｜另一筆確認取消不奪走已接受刪除的呈現資格', async () => {
  const wait = holdDeletion(); await deleteRow(); window.confirm = () => false;
  await deleteRow('b'); wait.resolve(); await settle();
  assert.equal(deleteCount(), 1); assert.equal(reads(), 1); assert.equal(deleteButton(), null);
  assert.ok(deleteButton('b')); assert.equal(el('#cashflowReadError'), null);
});

test('單筆刪除｜在途換頁返回的新列仍不能重送同id', async () => {
  const wait = holdDeletion('a', true); await deleteRow(); await navigate('#cards'); await navigate('#cashflow');
  await select('monthPick', '2025-03');
  await deleteRow(); const count = deleteCount(); wait.resolve(); await settle();
  assert.equal(rows.some(row => row.id === `${serial}-a`), false); assert.equal(count, 1); assert.equal(deleteCount(), 1);
  assert.match(text('#cashflowReadError'), /資料已刪除/);
});

test('單筆刪除｜確認前GET晚生同id舊列，新的控制項也不能再刪', async () => {
  const wait = deferred(), read = deferred(); holdWrite = wait;
  const oldRows = structuredClone(rows); readQueue.push(async () => { await read.promise; return json(oldRows); });
  const reading = renderCashflow(); await settle(); await deleteRow();
  wait.resolve(); await settle(); read.resolve(); await reading; await settle(); holdWrite = null;
  assert.equal(rows.some(row => row.id === `${serial}-a`), false); assert.ok(deleteButton());
  await deleteRow(); assert.equal(deleteCount(), 1); assert.match(text('#cashflowReadError'), /資料已刪除/);
  await click('#retryCashflowRead'); assert.equal(deleteButton(), null);
});

test('單筆刪除｜後續匯入不能洗掉未涵蓋刪除', async () => {
  failReads = true; await deleteRow(); await bankPreview(); await click('#bankApply');
  assert.equal(rows.find(row => row.id === `${serial}-import`).amount, 42000);
  assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
  failReads = false; await click('#retryCashflowRead'); assert.equal(el('#cashflowReadError'), null);
});

test('單筆刪除｜重試在途確認刪除取消回焦，仍完成原GET', async t => {
  retryFocusEnvironment(t);
  const write = holdDeletion(), read = deferred(); await deleteRow();
  await navigate('#cards'); await navigate('#cashflow'); failReads = true; await renderCashflow();
  const button = el('#retryCashflowRead'); button.focus(); disableBlurs(button);
  readQueue.push(async data => { await read.promise; return json(data); });
  const count = reads(); button.click(); await settle();
  write.resolve(); await settle(); assert.equal(el('#retryCashflowRead').disabled, true);
  assert.equal(reads(), count + 1); read.resolve(); await settle();
  assert.match(text('#cashflowReadError'), /資料已刪除/); assert.equal(document.activeElement, document.body);
  assert.equal(deleteCount(), 1); failReads = false; await click('#retryCashflowRead'); assert.equal(el('#cashflowReadError'), null);
});


test('單筆刪除｜其他月份同id資料不唯一時不猜要刪哪筆', async () => {
  rows.push({ ...rows.find(row => row.id === `${serial}-a`), date: '2025-12-10' });
  await renderCashflow(); const before = rows.length;
  assert.equal(document.querySelectorAll(`tbody [data-del="${serial}-a"]`).length, 1);
  await deleteRow(); assert.equal(deleteCount(), 0); assert.equal(rows.length, before);
});

test('單筆刪除｜建立pending提示同步開新窗後不啟動舊作業GET', async t => {
  const node = el('.cashflow-workspace'), insert = node.insertBefore.bind(node);
  let fired = false;
  t.mock.method(node, 'insertBefore', function (child, anchor) {
    const result = insert(child, anchor);
    if (!fired && child.id === 'cashflowReadError') { fired = true; app.openInfo('本題接管', '<input id="delete-reentry-input" value="本題未存輸入">'); }
    return result;
  });
  await deleteRow(); assert.equal(rows.some(row => row.id === `${serial}-a`), false);
  assert.equal(fired, true); assert.equal(deleteCount(), 1); assert.equal(reads(), 0);
  assert.equal(el('#delete-reentry-input').value, '本題未存輸入');
  assert.match(text('#cashflowReadError'), /資料已刪除/);
});

const batchReads = () => calls.filter(call => call.method === 'GET' && call.path === '/api/bank-statement/batches').length;
async function seedBankBatchManager({ second = true, linked = false } = {}) {
  const id = `${serial}-batch-a`;
  Object.assign(rows[0], { source: 'bank', importBatch: id });
  if (second) Object.assign(rows[1], { source: 'bank', importBatch: `${serial}-batch-b` });
  if (linked) rows.push({ ...rows[0], id: `${serial}-linked`, source: 'stmt', ledger: 'card', bankBatch: id });
  await renderCashflow();
  await click('#bankBatches');
  return id;
}
function batchButton(id) { return [...document.querySelectorAll('#modal-root [data-delbatch]')].find(button => button.dataset.delbatch === id); }
async function clickBatch(id) { assert.ok(batchButton(id)); batchButton(id).click(); await settle(); }

// 說的是不是真的，題在別處：那一頁做得到＝test/assets-page-ui.test.js；刪除重傳改不回來＝test/bank-account-questions.test.js
test('匯入紀錄｜說明寫了選錯帳戶怎麼改回來：不是刪除重傳，是去銀行帳戶清掉帳號', async () => {
  await seedBankBatchManager();
  assert.match(text('#modal-root .batch-help'), /匯入時選錯了帳戶、餘額被換掉的，刪除重傳改不回來：到「銀行帳戶」編輯那個帳戶，把「清除已存的帳號」選「是」、餘額改回原本的。/);
});

for (const mainFails of [false, true]) for (const batchFails of [false, true]) {
  test(`批次刪除｜兩域分開處理 main=${mainFails} batches=${batchFails}`, async () => {
    const id = await seedBankBatchManager(), dialog = el('#modal-root .modal'), before = snapshot();
    failReads = mainFails; failBatchReads = batchFails;
    await clickBatch(id);
    assert.equal(rows.some(row => row.importBatch === id), false, '受測POST確實移除本題資料');
    assert.deepEqual(batchBodies, [{ batchId: id }]);
    if (mainFails) { assert.deepEqual(snapshot(), before); assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/); }
    else { assert.equal(el('#cashflowReadError'), null); assert.equal(el(`[data-del="${serial}-a"]`), null); }
    assert.equal(el('#modal-root .modal'), dialog, '批次更新不能重開shell');
    if (batchFails) { assert.match(text('[data-bank-batch-notice]'), /資料已刪除，匯入紀錄尚未更新/); assert.ok(batchButton(id)); }
    else { assert.equal(batchButton(id), undefined); assert.equal(el('[data-bank-batch-notice]').hidden, true); }
  });
}

test('批次刪除｜兩個重試只讀自己的領域，不互代清提示或重送POST', async () => {
  const id = await seedBankBatchManager({ second: false });
  failReads = true; failBatchReads = true; await clickBatch(id);
  const before = reads(); failBatchReads = false; await click('[data-retry-bank-batches]');
  assert.equal(reads(), before); assert.equal(el('#modal-root .modal'), null);
  assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
  const batchBefore = batchReads(); failReads = false; await click('#retryCashflowRead');
  assert.equal(batchReads(), batchBefore); assert.equal(el('#cashflowReadError'), null);
  assert.equal(el(`[data-del="${serial}-a"]`), null); assert.equal(batchBodies.length, 1);
});

test('批次刪除｜主列表成功不清批次窗pending，同批舊鈕不能重送或走單筆DELETE', async () => {
  const id = await seedBankBatchManager();
  failReads = true; failBatchReads = true; await clickBatch(id);
  await clickBatch(id); await deleteRow();
  assert.equal(batchBodies.length, 1); assert.equal(deleteCount(), 0);
  failReads = false; await click('#retryCashflowRead');
  assert.match(text('[data-bank-batch-notice]'), /資料已刪除，匯入紀錄尚未更新/);
  await clickBatch(id); assert.equal(batchBodies.length, 1);
  failBatchReads = false; await click('[data-retry-bank-batches]');
  assert.equal(el('[data-bank-batch-notice]').hidden, true);
});

test('批次刪除｜原生確認逐字，取消不發POST且保留資料', async () => {
  const id = await seedBankBatchManager({ linked: true });
  const before = structuredClone(rows), messages = [];
  window.confirm = message => { messages.push(message); return false; };
  await clickBatch(id);
  assert.deepEqual(messages, ['確定要刪除「整批 1 筆收支交易＋連帶記到卡片的 1 筆刷卡消費明細（2025-03-04~2025-03-04）——兩本帳一起刪」嗎？此動作無法復原。']);
  assert.equal(batchBodies.length, 0); assert.deepEqual(rows, before);
});

test('批次刪除｜連帶卡片列與銀行列真正移除，手動撞號及其他批次保持', async () => {
  const id = await seedBankBatchManager({ linked: true });
  rows.push({ ...fixture()[0], id: `${serial}-manual-collision`, source: 'manual', importBatch: id });
  await clickBatch(id);
  assert.equal(rows.some(row => row.id === `${serial}-a` || row.id === `${serial}-linked`), false);
  assert.ok(rows.some(row => row.id === `${serial}-manual-collision`));
  assert.ok(rows.some(row => row.importBatch === `${serial}-batch-b`));
  assert.match(text('#toast-root'), /已刪除 2 筆，可重新上傳/);
});

test('批次刪除｜同批同步連點只送一個POST', async () => {
  const id = await seedBankBatchManager(), button = batchButton(id);
  button.click(); button.click(); await settle();
  assert.equal(rows.some(row => row.importBatch === id), false); assert.equal(batchBodies.length, 1);
});

for (const [label, response] of [['false', { ok: false }], ['string', { ok: 'true' }], ['missing', {}], ['null', null]]) {
  test(`批次刪除｜${label}回音記未知，不自動重送或假稱成功`, async () => {
    const id = await seedBankBatchManager(), mainBefore = reads(), batchBefore = batchReads();
    batchReplyOverride = true; batchReply = response; await clickBatch(id);
    assert.equal(rows.some(row => row.importBatch === id), false, '未知回音不保證未寫入');
    assert.match(text('#cashflowReadError'), /刪除結果尚未確認，請重新讀取後確認資料/);
    assert.match(text('[data-bank-batch-notice]'), /刪除結果尚未確認，請重新讀取後確認資料/);
    assert.doesNotMatch(text('#toast-root'), /已刪除/);
    assert.equal(reads(), mainBefore); assert.equal(batchReads(), batchBefore);
    await clickBatch(id); assert.equal(batchBodies.length, 1);
    await click('#retryCashflowRead'); assert.match(text('[data-bank-batch-notice]'), /刪除結果尚未確認/);
    await click('[data-retry-bank-batches]'); assert.equal(el('[data-bank-batch-notice]').hidden, true);
    assert.equal(batchBodies.length, 1);
  });
}

for (const [label, removed] of [['missing', undefined], ['negative', -1], ['fraction', 1.5], ['string', '1'], ['null', null]]) {
  test(`批次刪除｜確認成功而${label}筆數不撤銷事實或捏造數字`, async () => {
    const id = await seedBankBatchManager(); failReads = true; failBatchReads = true;
    batchReplyOverride = true; batchReply = { ok: true, removed }; await clickBatch(id);
    assert.equal(rows.some(row => row.importBatch === id), false);
    assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
    assert.match(text('[data-bank-batch-notice]'), /資料已刪除，匯入紀錄尚未更新/);
    assert.match(text('#toast-root'), /資料已刪除，請重新讀取確認資料/);
    assert.doesNotMatch(text('#toast-root'), /undefined|NaN|已刪除 -1 筆|已刪除 1\.5 筆/);
  });
}

test('批次刪除｜ok真且removed零仍是確認，不當成失敗', async () => {
  const id = await seedBankBatchManager(); assert.equal(removeBankBatchRows(id), 1);
  failReads = true; failBatchReads = true; await clickBatch(id);
  assert.equal(batchBodies.length, 1); assert.match(text('#toast-root'), /已刪除 0 筆，可重新上傳/);
  assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
});

test('批次刪除｜初開慢GET不接管等待期間的新視窗', async () => {
  const id = `${serial}-initial-batch`; Object.assign(rows[0], { source: 'bank', importBatch: id }); await renderCashflow();
  const gate = deferred(); batchReadQueue.push(() => gate.promise); await click('#bankBatches');
  app.openInfo('本題較新視窗', '<input id="batch-new-input" value="未存輸入">'); const dialog = el('#modal-root .modal');
  gate.resolve(json([{ batchId: id, count: 1 }])); await settle();
  assert.equal(el('#modal-root .modal'), dialog); assert.equal(el('#batch-new-input').value, '未存輸入');
  assert.equal(batchBodies.length, 0);
});

test('批次刪除｜確認後批次GET晚回不替換或清除新窗', async () => {
  const id = await seedBankBatchManager(), gate = deferred(); batchReadQueue.push(() => gate.promise);
  await clickBatch(id); assert.equal(rows.some(row => row.importBatch === id), false);
  app.openInfo('本題較新視窗', '<input id="batch-late-input" value="保留此值">'); const dialog = el('#modal-root .modal');
  gate.resolve(json([])); await settle();
  assert.equal(el('#modal-root .modal'), dialog); assert.equal(el('#batch-late-input').value, '保留此值');
});

test('批次刪除｜關窗後重新開啟的同批控制項仍受在途鎖保護', async () => {
  const id = await seedBankBatchManager(), gate = deferred();
  batchDeleteQueue.set(id, [async () => { await gate.promise; return json({ ok: true, removed: removeBankBatchRows(id) }); }]);
  await clickBatch(id); await click('#modal-root [data-close]'); await click('#bankBatches');
  const dialog = el('#modal-root .modal'); await clickBatch(id); assert.equal(batchBodies.length, 1);
  gate.resolve(); await settle();
  assert.equal(rows.some(row => row.importBatch === id), false); assert.equal(el('#modal-root .modal'), dialog);
  assert.match(text('[data-bank-batch-notice]'), /資料已刪除，匯入紀錄尚未更新/);
});

for (const label of ['http', 'network']) test(`批次刪除｜${label}失敗可能已寫入，記未知且不自動重試`, async () => {
  const id = await seedBankBatchManager(), mainBefore = reads(), batchBefore = batchReads();
  batchDeleteQueue.set(id, [() => {
    assert.equal(removeBankBatchRows(id), 1);
    if (label === 'network') throw new Error('本題網路中斷');
    return json({ error: '本題HTTP失敗' }, 503);
  }]);
  await clickBatch(id);
  assert.equal(batchBodies.length, 1); assert.equal(rows.some(row => row.importBatch === id), false);
  assert.match(text('#cashflowReadError'), /刪除結果尚未確認/);
  assert.match(text('[data-bank-batch-notice]'), /刪除結果尚未確認/);
  assert.doesNotMatch(text('#toast-root'), /已刪除/);
  assert.equal(reads(), mainBefore); assert.equal(batchReads(), batchBefore);
});

test('批次刪除｜不同批次獨立送出，舊ACK只記確認不接管新呈現', async () => {
  const id = await seedBankBatchManager(), other = `${serial}-batch-b`, first = deferred(), second = deferred();
  batchDeleteQueue.set(id, [async () => { await first.promise; return json({ ok: true, removed: removeBankBatchRows(id) }); }]);
  batchDeleteQueue.set(other, [async () => { await second.promise; return json({ ok: true, removed: removeBankBatchRows(other) }); }]);
  await clickBatch(id); await clickBatch(other); assert.equal(batchBodies.length, 2);
  second.resolve(); await settle();
  const mainBefore = reads(), batchBefore = batchReads(), dialog = el('#modal-root .modal');
  assert.ok(batchButton(id)); first.resolve(); await settle();
  assert.equal(rows.some(row => row.importBatch === id || row.importBatch === other), false);
  assert.equal(reads(), mainBefore); assert.equal(batchReads(), batchBefore);
  assert.equal(el('#modal-root .modal'), dialog);
  assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
  assert.match(text('[data-bank-batch-notice]'), /資料已刪除，匯入紀錄尚未更新/);
});

test('批次刪除｜確認前啟動的主列表GET不能清批次事實或解除舊單筆保護', async () => {
  const id = await seedBankBatchManager(), gate = deferred(); let started;
  readQueue.push(snapshot => { started = snapshot; return gate.promise; });
  const flight = renderCashflow(); await settle(); await clickBatch(id);
  assert.equal(rows.some(row => row.importBatch === id), false);
  assert.equal(batchButton(id), undefined, '批次域可獨立完成讀取');
  gate.resolve(json(started)); await flight; await settle();
  assert.ok(el(`[data-del="${serial}-a"]`)); assert.match(text('#cashflowReadError'), /資料已刪除，畫面尚未更新/);
  await click('#modal-root [data-close]'); await deleteRow(); assert.equal(deleteCount(), 0);
  await click('#retryCashflowRead'); assert.equal(el(`[data-del="${serial}-a"]`), null);
});

test('批次刪除｜舊批次重讀晚回不復活已由較新讀取關閉的窗', async () => {
  const id = await seedBankBatchManager(), gate = deferred(); failBatchReads = true; await clickBatch(id);
  batchReadQueue.push(snapshot => gate.promise.then(() => json(snapshot)));
  await click('[data-retry-bank-batches]'); failBatchReads = false;
  await clickBatch(`${serial}-batch-b`); assert.equal(batchBodies.length, 2); assert.equal(el('#modal-root .modal'), null);
  gate.resolve(); await settle(); assert.equal(el('#modal-root .modal'), null);
});

test('批次刪除｜成功新批次清單可接受同id的新確認，不永久封鎖', async () => {
  const id = await seedBankBatchManager(); failReads = true; failBatchReads = true; await clickBatch(id);
  assert.equal(rows.some(row => row.importBatch === id), false);
  rows.push({ ...fixture()[0], id: `${serial}-new-same-batch`, source: 'bank', importBatch: id });
  failBatchReads = false; await click('[data-retry-bank-batches]');
  await clickBatch(id); assert.equal(batchBodies.length, 2);
  assert.equal(rows.some(row => row.id === `${serial}-new-same-batch`), false);
});

for (const label of ['away', 'return', 'modal-closed']) test(`批次刪除｜${label}接管後晚ACK不報舊通知或多發GET`, async () => {
  const id = await seedBankBatchManager(), gate = deferred();
  batchDeleteQueue.set(id, [async () => { await gate.promise; return json({ ok: true, removed: removeBankBatchRows(id) }); }]);
  await clickBatch(id);
  if (label === 'modal-closed') { app.openInfo('新窗', '<p>新窗已開過</p>'); await click('#modal-root [data-close]'); }
  else { await navigate('#cards'); if (label === 'return') await navigate('#cashflow'); }
  const mainBefore = reads(), batchBefore = batchReads(), rootBefore = el('#modal-root').innerHTML;
  gate.resolve(); await settle();
  assert.equal(rows.some(row => row.importBatch === id), false); assert.equal(reads(), mainBefore); assert.equal(batchReads(), batchBefore);
  assert.equal(el('#modal-root').innerHTML, rootBefore); assert.doesNotMatch(text('#toast-root'), /已刪除/);
  if (label === 'return') assert.match(text('#cashflowReadError'), /資料已刪除/);
});

test('批次刪除｜確認返回期間換窗，零POST且不覆蓋新輸入', async () => {
  const id = await seedBankBatchManager(), before = structuredClone(rows);
  window.confirm = () => { app.openInfo('確認期間接管', '<input id="batch-confirm-input" value="未存">'); return true; };
  await clickBatch(id); assert.equal(batchBodies.length, 0); assert.deepEqual(rows, before);
  assert.equal(el('#batch-confirm-input').value, '未存');
});

test('批次刪除｜重複批次控制項不猜要刪哪列', async () => {
  const id = await seedBankBatchManager(), button = batchButton(id), row = button.closest('tr');
  row.parentElement.append(row.cloneNode(true)); button.click(); await settle();
  assert.equal(batchBodies.length, 0); assert.ok(rows.some(item => item.importBatch === id));
});

for (const [label, response] of [['object', {}], ['null', null], ['null-row', [null]], ['number-id', [{ batchId: 2 }]]]) {
  test(`批次刪除｜初讀${label}不完整回應不造空批次窗`, async () => {
    Object.assign(rows[0], { source: 'bank', importBatch: `${serial}-malformed` }); await renderCashflow();
    batchReadQueue.push(() => json(response)); await click('#bankBatches');
    assert.equal(el('#modal-root .modal'), null); assert.match(text('#toast-root'), /匯入紀錄回應不完整/);
    assert.equal(batchBodies.length, 0);
  });
}

test('批次刪除｜後續批次讀取不完整保留舊表，不冒稱已清空', async () => {
  const id = await seedBankBatchManager(), dialog = el('#modal-root .modal'); batchReadQueue.push(() => json([null]));
  await clickBatch(id); assert.equal(el('#modal-root .modal'), dialog); assert.ok(batchButton(id));
  assert.match(text('[data-bank-batch-notice]'), /資料已刪除，匯入紀錄尚未更新.*匯入紀錄回應不完整/);
});

test('批次刪除｜批次錯誤文字跳脫，不注入圖片', async () => {
  const id = await seedBankBatchManager(); failBatchReads = true; await clickBatch(id);
  assert.match(text('[data-bank-batch-notice]'), /<img src=x onerror=alert\(1\)>/);
  assert.equal(el('[data-bank-batch-notice] img'), null);
});

for (const confirmed of [false, true]) test(`批次刪除｜${confirmed ? '確認' : '未知'}結果使等待期間開的編輯快照失效`, async () => {
  const id = await seedBankBatchManager(), gate = deferred();
  batchDeleteQueue.set(id, [async () => { await gate.promise; const removed = removeBankBatchRows(id); return json(confirmed ? { ok: true, removed } : { ok: 'true' }); }]);
  await clickBatch(id); await click(`tbody [data-edit="${serial}-b"]`); el('#f_summary').value = '本題保留輸入';
  gate.resolve(); await settle();
  const submitForm = async () => { el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle(); };
  await submitForm(); assert.equal(writes().filter(call => call.method === 'PUT').length, 0);
  assert.equal(el('#f_summary').value, '本題保留輸入'); assert.match(text('#toast-root'), /資料已更新；請關閉編輯視窗，重新讀取後再編輯。/);
  await renderCashflow(); await submitForm(); assert.equal(writes().filter(call => call.method === 'PUT').length, 0);
  await click('#modal-root [data-cancel]'); await click(`tbody [data-edit="${serial}-b"]`); el('#f_summary').value = '本題新快照';
  await submitForm(); assert.equal(writes().filter(call => call.method === 'PUT').length, 1);
  assert.equal(rows.find(row => row.id === `${serial}-b`).summary, '本題新快照');
});

test('批次刪除｜重試在途確認取消回焦，但原GET仍完成且不重送', async t => {
  retryFocusEnvironment(t);
  const id = await seedBankBatchManager(), write = deferred(), read = deferred();
  batchDeleteQueue.set(id, [async () => { await write.promise; return json({ ok: true, removed: removeBankBatchRows(id) }); }]);
  await clickBatch(id); await click('#modal-root [data-close]'); failReads = true; await renderCashflow();
  const button = el('#retryCashflowRead'); button.focus(); disableBlurs(button);
  readQueue.push(snapshot => read.promise.then(() => json(snapshot)));
  const before = reads(); button.click(); await settle(); write.resolve(); await settle();
  assert.equal(el('#retryCashflowRead').disabled, true); assert.equal(reads(), before + 1);
  read.resolve(); await settle();
  assert.match(text('#cashflowReadError'), /資料已刪除/); assert.equal(document.activeElement, document.body);
  assert.equal(batchBodies.length, 1); failReads = false; await click('#retryCashflowRead');
  assert.equal(el('#cashflowReadError'), null);
});

test('批次刪除｜另一批確認取消不淘汰已接受作業的讀取', async () => {
  const id = await seedBankBatchManager(), gate = deferred();
  batchDeleteQueue.set(id, [async () => { await gate.promise; return json({ ok: true, removed: removeBankBatchRows(id) }); }]);
  await clickBatch(id); window.confirm = () => false; await clickBatch(`${serial}-batch-b`);
  const mainBefore = reads(), batchBefore = batchReads(); gate.resolve(); await settle();
  assert.equal(batchBodies.length, 1); assert.equal(reads(), mainBefore + 1); assert.equal(batchReads(), batchBefore + 1);
  assert.equal(batchButton(id), undefined);
});

test('批次刪除｜舊callback在兩域有效重讀及確認紀錄清理後不能復活', async () => {
  const id = await seedBankBatchManager(), button = batchButton(id), callback = button.onclick;
  failReads = true; failBatchReads = true; await clickBatch(id);
  failReads = false; await click('#retryCashflowRead'); failBatchReads = false; await click('[data-retry-bank-batches]');
  callback(); await settle(); assert.equal(batchBodies.length, 1); assert.equal(button.isConnected, false);
  assert.equal(batchButton(id), undefined);
});

test('批次刪除｜失敗窗的重試鈕斷開後，保存callback不多發GET', async () => {
  const id = await seedBankBatchManager(); failBatchReads = true; await clickBatch(id);
  const button = el('[data-retry-bank-batches]'), callback = button.onclick, before = batchReads();
  button.replaceWith(button.cloneNode(true)); callback(); await settle();
  assert.equal(batchReads(), before); assert.equal(batchBodies.length, 1);
});

test('批次刪除｜pending通知同步開新窗，不啟動原作業的額外GET', async t => {
  const id = await seedBankBatchManager(), node = el('.cashflow-workspace'), insert = node.insertBefore.bind(node);
  let fired = false;
  t.mock.method(node, 'insertBefore', function (child, anchor) {
    const result = insert(child, anchor);
    if (!fired && child.id === 'cashflowReadError') { fired = true; app.openInfo('本題接管', '<input id="batch-reentry-input" value="未存">'); }
    return result;
  });
  const mainBefore = reads(), batchBefore = batchReads(); await clickBatch(id);
  assert.equal(rows.some(row => row.importBatch === id), false); assert.equal(fired, true);
  assert.equal(reads(), mainBefore); assert.equal(batchReads(), batchBefore); assert.equal(el('#batch-reentry-input').value, '未存');
});

test('批次刪除｜較新批次讀取失敗時，舊ACK仍不能多起讀取或通知', async () => {
  const id = await seedBankBatchManager(), other = `${serial}-batch-b`, first = deferred(), second = deferred();
  batchDeleteQueue.set(id, [async () => { await first.promise; return json({ ok: true, removed: removeBankBatchRows(id) }); }]);
  batchDeleteQueue.set(other, [async () => { await second.promise; return json({ ok: true, removed: removeBankBatchRows(other) }); }]);
  await clickBatch(id); await clickBatch(other); failReads = true; failBatchReads = true;
  second.resolve(); await settle();
  const mainBefore = reads(), batchBefore = batchReads(), toastBefore = text('#toast-root');
  assert.ok(batchButton(id)); first.resolve(); await settle();
  assert.equal(rows.some(row => row.importBatch === id || row.importBatch === other), false);
  assert.equal(reads(), mainBefore); assert.equal(batchReads(), batchBefore); assert.equal(text('#toast-root'), toastBefore);
});

test('批次刪除｜較新批次GET失敗後，舊成功不得替換保留的表格', async () => {
  const id = await seedBankBatchManager(), gate = deferred(); failBatchReads = true; await clickBatch(id);
  batchReadQueue.push(snapshot => gate.promise.then(() => json(snapshot)));
  await click('[data-retry-bank-batches]'); await clickBatch(`${serial}-batch-b`);
  const table = el('[data-bank-batch-content]').innerHTML;
  assert.equal(rows.some(row => row.importBatch === `${serial}-batch-b`), false);
  gate.resolve(); await settle();
  assert.equal(el('[data-bank-batch-content]').innerHTML, table);
  assert.match(text('[data-bank-batch-notice]'), /資料已刪除，匯入紀錄尚未更新/);
});

test('批次刪除｜原生確認同步重入也只確認與送出一次', async () => {
  const id = await seedBankBatchManager(), callback = batchButton(id).onclick; let confirms = 0;
  window.confirm = () => { confirms++; if (confirms === 1) callback(); return true; };
  await clickBatch(id);
  assert.equal(confirms, 1); assert.equal(batchBodies.length, 1);
  assert.equal(rows.some(row => row.importBatch === id), false);
});

test('批次刪除｜較新初開GET失敗，也不讓更舊回覆重新開窗', async () => {
  const id = `${serial}-initial-overlap`; Object.assign(rows[0], { source: 'bank', importBatch: id }); await renderCashflow();
  const gate = deferred(); batchReadQueue.push(snapshot => gate.promise.then(() => json(snapshot)), () => readError());
  await click('#bankBatches'); await click('#bankBatches'); assert.equal(el('#modal-root .modal'), null);
  gate.resolve(); await settle(); assert.equal(el('#modal-root .modal'), null); assert.equal(batchBodies.length, 0);
});

test('批次刪除｜另一批完成只解自己的鎖，不能重送仍在途的批次', async () => {
  const id = await seedBankBatchManager(), other = `${serial}-batch-b`, first = deferred(), second = deferred();
  batchDeleteQueue.set(id, [async () => { await first.promise; return json({ ok: true, removed: removeBankBatchRows(id) }); }]);
  batchDeleteQueue.set(other, [async () => { await second.promise; return json({ ok: true, removed: removeBankBatchRows(other) }); }]);
  try {
    await clickBatch(id); await clickBatch(other); second.resolve(); await settle();
    assert.ok(batchButton(id)); await clickBatch(id); assert.equal(batchBodies.length, 2);
  } finally { first.resolve(); second.resolve(); await settle(); }
});

test('批次刪除｜批次GET開始修訂不足時，主列表先完成也不能代清或解除舊批次保護', async () => {
  const id = await seedBankBatchManager(), other = `${serial}-batch-b`, first = deferred(), second = deferred(), batchRead = deferred();
  let snapshot;
  batchDeleteQueue.set(id, [async () => { await first.promise; return json({ ok: true, removed: removeBankBatchRows(id) }); }]);
  batchDeleteQueue.set(other, [async () => { await second.promise; return json({ ok: true, removed: removeBankBatchRows(other) }); }]);
  batchReadQueue.push(data => { snapshot = data; return batchRead.promise; });
  try {
    await clickBatch(id); await clickBatch(other); second.resolve(); await settle(); first.resolve(); await settle();
    assert.equal(rows.some(row => row.importBatch === id || row.importBatch === other), false);
    await renderCashflow(); assert.equal(el('#cashflowReadError'), null);
    batchRead.resolve(json(snapshot)); await settle();
    assert.ok(batchButton(id)); assert.match(text('[data-bank-batch-notice]'), /資料已刪除，匯入紀錄尚未更新/);
    await clickBatch(id); assert.equal(batchBodies.length, 2);
  } finally { first.resolve(); second.resolve(); batchRead.resolve(json([])); await settle(); }
});

for (const how of ['選單', '下一個月']) test(`月份｜用${how}換月，舊回覆不蓋新期間`, async () => {
  const targetId = `${serial}-period-target`;
  rows.push({ ...rows[0], id: targetId, date: '2025-12-04', amount: 444, summary: '本題新期間內容' });
  await renderCashflow();
  await select('monthPick', '2025-03');
  assert.equal(el('#cfNext').dataset.month, '2025-12', '下一個月只走有紀錄的月份');
  calls = [];
  const pending = deferred(), completed = [];
  readQueue.push(async result => {
    await pending.promise;
    completed.push('舊');
    return json(result.map(row => row.id === targetId ? { ...row, summary: '本題舊回覆', amount: 999 } : row));
  }, result => { completed.push('新'); return json(result); });
  try {
    renderCashflow();
    if (how === '選單') await select('monthPick', '2025-12'); else await click('#cfNext');
    assert.equal(reads(), 2);
    assert.deepEqual(completed, ['新']);
    assert.deepEqual(snapshot().period, ['2025-12']);
    assert.equal(el('#cfScope').value, 'daily', '換月回到日常收支');
    assert.equal(el('.cashflow-summary').getAttribute('aria-label'), '2025 年 12 月銀行收支摘要');
    assert.match(rowText(targetId), /本題新期間內容/);
    assert.match(rowText(targetId), /444/);
    const accepted = snapshot();
    pending.resolve(); await settle();
    assert.deepEqual(completed, ['新', '舊']);
    assert.deepEqual(snapshot(), accepted);
    assert.match(rowText(targetId), /本題新期間內容/);
    assert.doesNotMatch(text('#view'), /本題舊回覆/);
    assert.equal(reads(), 2); assert.equal(writes().length, 0);
  } finally { pending.resolve(); await settle(); }
});

test('月份｜前後月只在有紀錄的月份之間走，到頭停用', async () => {
  assert.deepEqual([...el('#monthPick').options].map(option => option.value), ['2026-08', '2025-12', '2025-03']);
  assert.deepEqual(snapshot().period, ['2025-03']);
  assert.equal(el('#cfPrev').disabled, true); assert.equal(el('#cfPrev').dataset.month, undefined);
  await click('#cfNext');
  assert.deepEqual(snapshot().period, ['2025-12']);
  assert.deepEqual(snapshot().ids, [`${serial}-d`]);
  await click('#cfNext');
  assert.deepEqual(snapshot().period, ['2026-08']);
  assert.equal(el('#cfNext').disabled, true);
  await click('#cfPrev');
  assert.deepEqual(snapshot().period, ['2025-12']);
  assert.equal(el('.cashflow-summary').getAttribute('aria-label'), '2025 年 12 月銀行收支摘要');
  assert.equal(reads(), 3); assert.equal(writes().length, 0);
});

test('月份｜空資料只提供目前期間，前後月停用，既有選擇仍唯讀', async () => {
  const before = snapshot().period;
  rows = []; await renderCashflow(); calls = [];
  assert.deepEqual(snapshot().period, before);
  const control = document.getElementById('monthPick');
  assert.equal(control.options.length, 1);
  assert.equal(control.options[0].value, control.value);
  assert.equal(el('#cfPrev').disabled, true); assert.equal(el('#cfNext').disabled, true);
  await select('monthPick', before[0]);
  assert.equal(reads(), 1); assert.equal(writes().length, 0);
  assert.deepEqual(snapshot().period, before); assert.deepEqual(snapshot().ids, []);
  assert.match(text('.cashflow-empty-state'), /尚無銀行收支/);
  assert.equal(el('#cashflowReadError'), null);
});

const pendingReadPaths = ['/api/transactions', '/api/accounts', '/api/categories', '/api/income-categories', '/api/transfer-subcategories', '/api/own-transfers'];
function queuePendingReads(fails = false) {
  const wait = deferred();
  const values = { '/api/accounts': [], '/api/categories': { 居住: ['房租'] }, '/api/income-categories': { 工作: ['薪資'] }, '/api/transfer-subcategories': [], '/api/own-transfers': [] };
  for (const path of pendingReadPaths) {
    if (!endpointQueue.has(path)) endpointQueue.set(path, []);
    endpointQueue.get(path).push(async () => {
      const captured = path === '/api/transactions' ? structuredClone(rows) : values[path];
      await wait.promise;
      return fails && path === '/api/transactions' ? readError() : json(captured);
    });
  }
  return wait;
}
const pendingCheck = '請查 public/modules/cashflow.js 的 readCashflowPage；重跑 node --test test/cashflow-reload.test.js';

for (const method of ['PUT', 'POST']) for (const fails of [false, true]) test(`讀取在途｜儲存${method}後${fails ? '失敗' : '成功'}：等待期間停用原重試鈕`, async () => {
  const wait = queuePendingReads(fails);
  try {
    await submit(method);
    assert.equal(writes().length, 1);
    assert.equal(writes()[0].method, method);
    assert.equal(rows.find(x => x.id === `${serial}-${method === 'PUT' ? 'a' : 'new'}`).amount, 35000);
    assert.equal(el('#modal-root form'), null);
    assert.deepEqual(calls.filter(x => x.method === 'GET').map(x => x.path).sort(), [...pendingReadPaths].sort());
    const notice = el('#cashflowReadError'), button = el('#retryCashflowRead');
    assert.ok(button);
    assert.match(notice.textContent, /資料已儲存，畫面尚未更新/);
    assert.equal(button.disabled, true, pendingCheck);
    button.click(); button.onclick(); await settle();
    assert.equal(el('#cashflowReadError'), notice);
    assert.equal(el('#retryCashflowRead'), button);
    assert.equal(writes().length, 1);
    assert.equal(calls.filter(x => x.method === 'GET').length, pendingReadPaths.length);
    wait.resolve(); await settle();
    if (fails) {
      assert.match(text('#cashflowReadError'), /資料已儲存，畫面尚未更新/);
      assert.equal(el('#retryCashflowRead').disabled, false, pendingCheck);
      const before = calls.length;
      await click('#retryCashflowRead');
      assert.equal(el('#cashflowReadError'), null);
      assert.deepEqual(calls.slice(before).map(x => x.path).sort(), [...pendingReadPaths].sort());
      assert.ok(calls.slice(before).every(x => x.method === 'GET'));
    } else assert.equal(el('#cashflowReadError'), null);
    assert.equal(writes().length, 1);
  } finally { wait.resolve(); await settle(); }
});

for (const oldFails of [false, true]) test(`讀取在途｜舊讀取${oldFails ? '失敗' : '成功'}晚回不解鎖新讀取`, async () => {
  const old = queuePendingReads(oldFails), fresh = queuePendingReads();
  let latest;
  try {
    await submit('PUT');
    assert.equal(writes().length, 1);
    assert.equal(calls.filter(c => c.method === 'GET').length, pendingReadPaths.length);
    const notice = el('#cashflowReadError'), button = el('#retryCashflowRead');
    assert.ok(notice);
    assert.equal(button.disabled, true, pendingCheck);
    latest = renderCashflow(); await settle();
    assert.equal(calls.filter(c => c.method === 'GET').length, 2 * pendingReadPaths.length);
    old.resolve(); await settle();
    assert.equal(el('#cashflowReadError'), notice);
    assert.equal(el('#retryCashflowRead'), button);
    assert.equal(button.disabled, true, pendingCheck);
    assert.doesNotMatch(notice.textContent, /載入失敗/);
    button.click(); button.onclick(); await settle();
    assert.equal(calls.filter(c => c.method === 'GET').length, 2 * pendingReadPaths.length);
    assert.equal(writes().length, 1);
    fresh.resolve(); await latest;
    assert.equal(el('#cashflowReadError'), null);
    assert.equal(writes().length, 1);
  } finally { old.resolve(); fresh.resolve(); await latest; await settle(); }
});

for (const kind of ['external', 'duplicate-notice', 'duplicate-button', 'detached-workspace', 'nested-notice', 'wrong-element', 'wrong-type', 'outside-same-id']) test(`讀取在途｜${kind}只操作工作區內合格候選`, async () => {
  failReads = true; await renderCashflow(); failReads = false;
  const workspace = el('.cashflow-workspace'), notice = el('#cashflowReadError'), button = el('#retryCashflowRead');
  assert.ok(notice);
  assert.equal(button.disabled, false);
  let other = null;
  if (kind === 'external') document.body.append(notice);
  if (kind === 'duplicate-notice') workspace.append(notice.cloneNode(true));
  if (kind === 'duplicate-button') notice.append(button.cloneNode(true));
  if (kind === 'detached-workspace') workspace.remove();
  if (kind === 'nested-notice') { const wrapper = document.createElement('div'); workspace.append(wrapper); wrapper.append(notice); }
  if (kind === 'wrong-element') { other = document.createElement('span'); other.id = button.id; other.disabled = false; other.type = 'button'; button.replaceWith(other); }
  if (kind === 'wrong-type') button.type = 'submit';
  if (kind === 'outside-same-id') { other = notice.cloneNode(true); document.body.append(other); }
  const before = calls.filter(c => c.method === 'GET').length, wait = queuePendingReads();
  let pending;
  try {
    pending = renderCashflow(); await settle();
    assert.equal(calls.filter(c => c.method === 'GET').length, before + pendingReadPaths.length);
    assert.equal(writes().length, 0);
    assert.equal(button.disabled, kind === 'outside-same-id', pendingCheck);
    if (kind === 'wrong-element') assert.equal(other.disabled, false, pendingCheck);
    if (kind === 'outside-same-id') assert.equal(other.querySelector('button').disabled, false, pendingCheck);
    if (kind === 'duplicate-notice' || kind === 'duplicate-button') assert.ok([...workspace.querySelectorAll('#retryCashflowRead')].every(b => !b.disabled), pendingCheck);
    wait.resolve(); await pending;
    assert.equal(writes().length, 0);
  } finally { wait.resolve(); await pending; if (notice.parentNode === document.body) notice.remove(); other?.remove(); await settle(); }
});

// ---- 明細：範圍、帳戶、搜尋、分頁、展開列。每題自己種資料，不靠前一題留下的狀態。
async function seedLedger(count = 12) {
  for (let n = 1; n <= count; n++) {
    rows.push({ ...fixture()[0], id: `${serial}-L${n}`, date: `2025-03-${String(n + 10).padStart(2, '0')}`, amount: 100 + n,
      account: n % 2 ? '甲帳戶' : '乙帳戶', summary: `本題第${n}筆`, remark: n === 3 ? '本題備註關鍵字' : '' });
  }
  await renderCashflow();
  calls = [];
}
const ledgerIds = () => [...document.querySelectorAll('tbody tr.cf-row')].map(row => row.dataset.row);
const typeInto = (/** @type {string} */ value) => {
  const box = el('#cfSearch'); box.focus(); box.value = value; box.setSelectionRange(value.length, value.length);
  box.dispatchEvent(new Event('input', { bubbles: true }));
};

test('明細｜搜尋、選帳戶、翻頁只重畫明細、不重讀；搜尋框是同一個、焦點留著', async () => {
  await seedLedger();
  assert.equal(el('#cfScope').value, 'expense');
  assert.equal(text('.cf-count'), '14 筆');
  assert.equal(ledgerIds().length, 10); assert.match(text('.cf-pager span'), /^1–10 筆，共 14 筆$/);
  await click('.cf-pager [aria-label="第 2 頁"]');
  assert.equal(ledgerIds().length, 4); assert.match(text('.cf-pager span'), /^11–14 筆，共 14 筆$/);
  assert.equal(document.activeElement, el('.cf-pager [aria-current="page"]'), '翻頁後焦點留在新的頁碼上');
  const box = el('#cfSearch'), summaryCard = el('.cf-sum');
  typeInto('本題第1'); await settle();
  assert.equal(el('#cfSearch'), box); assert.equal(document.activeElement, box);
  assert.equal(el('.cf-sum'), summaryCard, '主卡沒有被重畫');
  assert.deepEqual(ledgerIds().sort(), [`${serial}-L1`, `${serial}-L10`, `${serial}-L11`, `${serial}-L12`].sort());
  assert.equal(text('.cf-count'), '4 筆'); assert.equal(el('.cf-pager nav'), null, '搜尋從第 1 頁開始，只剩一頁');
  assert.match(text('.cf-scope'), /支出合計−434 元/);
  typeInto('本題備註關鍵字'); await settle();
  assert.deepEqual(ledgerIds(), [`${serial}-L3`], '備註也搜得到');
  typeInto(''); await select('cfAccount', 'a:乙帳戶');
  assert.equal(ledgerIds().length, 6); assert.ok(ledgerIds().every(id => /-L(2|4|6|8|10|12)$/.test(id)));
  assert.match(text('.cf-scope'), /支出合計−642 元/);
  assert.equal(reads(), 0, '搜尋、帳戶、翻頁都不重新讀資料'); assert.equal(writes().length, 0);
  typeInto('不存在的字'); await settle();
  assert.match(text('.cashflow-empty-state'), /找不到符合條件的交易/);
});

test('明細｜「清除篩選」只清掉帳戶與搜尋、不重讀，讀取失敗時也清得掉；換回日常收支的那一顆照舊重讀', async () => {
  await seedLedger();
  await select('cfScope', 'daily');
  const plain = ledgerIds(), summaryCard = el('.cf-sum');
  for (const fails of [false, true]) {
    await select('cfAccount', 'a:乙帳戶'); typeInto('本題第1'); await settle();
    assert.equal(text('#cfBack'), '清除篩選'); assert.notDeepEqual(ledgerIds(), plain, '前提：帳戶與搜尋真的篩掉了東西');
    failReads = fails;
    if (fails) { await renderCashflow(); assert.match(text('#cashflowReadError'), /載入失敗/, '前提：現在讀不到資料'); }
    calls = []; await click('#cfBack');
    assert.equal(calls.length, 0, '範圍沒有換，手上的資料就夠畫');
    assert.deepEqual([el('#cfAccount').value, el('#cfAccount').classList.contains('on'), el('#cfSearch').value], ['', false, '']);
    assert.deepEqual(ledgerIds(), plain); assert.equal(el('.cf-scope'), null, '沒有篩選了，合計那一列收起來');
    assert.equal(el('.cf-sum'), summaryCard, '主卡沒有被重畫');
  }
  typeInto('本題第'); await click('.cf-pager [aria-label="第 2 頁"]'); await click('#cfBack');
  assert.deepEqual(ledgerIds(), plain, '清掉之後從第 1 頁看起');
  failReads = false; await renderCashflow();
  assert.deepEqual([el('#cfScope').value, el('#cfAccount').value, el('#cfSearch').value], ['daily', '', ''], '清掉的條件不會在下一次讀取時又回來');
  await select('cfScope', 'expense'); calls = [];
  assert.equal(text('#cfBack'), '回到日常收支'); await click('#cfBack');
  assert.equal(reads(), 1, '換了範圍，照舊重新讀'); assert.equal(el('#cfScope').value, 'daily');
});

for (const fails of [false, true]) test(`明細｜剛換範圍、還在讀的時候按「清除篩選」，讀取${fails ? '失敗：回到原本的範圍，篩選照樣是清掉的' : '成功：新選的範圍照樣換過去，清掉的篩選不會又回來'}`, async () => {
  await seedLedger();
  await select('cfScope', 'daily'); await select('cfAccount', 'a:乙帳戶'); typeInto('本題第1'); await settle();
  const narrowed = ledgerIds(), wait = deferred();
  readQueue.push(async data => { await wait.promise; return fails ? readError() : json(data); });
  try {
    await select('cfScope', 'income'); assert.equal(text('#cfBack'), '清除篩選', '前提：還在讀，畫面仍是原本那一份');
    calls = []; await click('#cfBack');
    assert.equal(calls.length, 0); assert.notDeepEqual(ledgerIds(), narrowed, '按下去當場就清掉了');
  } finally { wait.resolve(); await settle(); }
  assert.deepEqual([el('#cfScope').value, el('#cfAccount').value, el('#cfSearch').value], [fails ? 'daily' : 'income', '', '']);
  assert.equal(!!el('#cashflowReadError'), fails);
});

test('明細｜摘要上的收入、內轉、一次性：只看那一種並清掉帳戶與搜尋，再點一次回到日常；用選單換範圍則保留', async () => {
  await seedLedger(2);
  rows.push({ ...fixture()[0], id: `${serial}-once`, date: '2025-03-20', type: 'income', amount: 5000, oneOff: true, summary: '本題一次性' },
    { ...fixture()[0], id: `${serial}-move`, date: '2025-03-21', type: 'transfer', subcategory: '內轉出', amount: 800, summary: '本題內轉' });
  await renderCashflow(); calls = [];
  await select('cfAccount', 'a:甲帳戶'); typeInto('本題'); await settle();
  await select('cfScope', 'all');
  assert.equal(el('#cfAccount').value, 'a:甲帳戶'); assert.equal(el('#cfSearch').value, '本題', '用選單換範圍保留帳戶與搜尋');
  for (const [flow, scope, only] of [['income', 'income', `${serial}-c`], ['once', 'once', `${serial}-once`], ['transfer', 'transfer', `${serial}-move`]]) {
    await select('cfAccount', 'a:甲帳戶'); typeInto('本題'); await settle();
    await click(`.cf-sum [data-flow="${flow}"]`);
    assert.equal(el('#cfScope').value, scope); assert.equal(el('#cfAccount').value, ''); assert.equal(el('#cfSearch').value, '');
    assert.equal(el(`.cf-sum [data-flow="${flow}"]`).getAttribute('aria-pressed'), 'true');
    assert.ok(ledgerIds().includes(only)); assert.ok(ledgerIds().every(id => rows.find(row => row.id === id)?.type === (flow === 'transfer' ? 'transfer' : flow === 'once' ? 'income' : 'income')));
    assert.match(text('#cfBack'), /回到日常收支/);
    if (flow === 'once') assert.equal(document.querySelector('tbody .cf-oneoff'), null, '只看一次性時每一列都是，不再逐列標');
  }
  assert.match(text('.cf-scope'), /內轉合計（只計轉出）800 元/);
  await click('.cf-sum [data-flow="transfer"]');
  assert.equal(el('#cfScope').value, 'daily', '再點同一格回到日常');
  assert.equal(el('.cf-scope'), null, '日常又沒有篩選時不顯示合計列');
  assert.ok(!ledgerIds().includes(`${serial}-once`) && !ledgerIds().includes(`${serial}-move`), '日常不含一次性與內轉');
});

test('明細｜換月回到日常、全部帳戶、第 1 頁，搜尋清空', async () => {
  await seedLedger();
  await click('.cf-pager [aria-label="第 2 頁"]'); await select('cfAccount', 'a:甲帳戶'); typeInto('本題'); await settle();
  await select('monthPick', '2025-12');
  assert.equal(el('#cfScope').value, 'daily'); assert.equal(el('#cfAccount').value, ''); assert.equal(el('#cfSearch').value, '');
  assert.deepEqual(ledgerIds(), [`${serial}-d`]);
  await select('monthPick', '2025-03');
  assert.equal(el('.cf-pager [aria-current="page"]')?.textContent ?? '1', '1');
});

test('明細｜點在「⋯」的圖示上（不是按鈕的空白處）也打得開、收得起來', async () => {
  const icon = () => el(`tbody tr.cf-row[data-row="${serial}-a"] .cf-more svg`);
  const shown = () => !el(`tbody tr.cf-row[data-row="${serial}-a"]`).nextElementSibling.hidden;
  const press = async () => { icon().dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await settle(); };
  await press(); assert.equal(shown(), true, '展開時圖示會換掉，那一下點擊不能又被整列的點擊收起來');
  await press(); assert.equal(shown(), false);
});

test('明細｜點一列展開完整內容，編輯與刪除在展開那一列；一次只開一列，再點收起', async () => {
  const detail = id => el(`tbody tr.cf-row[data-row="${id}"]`).nextElementSibling;
  const more = id => el(`tbody tr.cf-row[data-row="${id}"] .cf-more`);
  assert.equal(detail(`${serial}-a`).hidden, true); assert.equal(more(`${serial}-a`).getAttribute('aria-expanded'), 'false');
  el(`tbody tr.cf-row[data-row="${serial}-a"] td`).click(); await settle();
  assert.equal(detail(`${serial}-a`).hidden, false); assert.equal(more(`${serial}-a`).getAttribute('aria-expanded'), 'true');
  assert.match(detail(`${serial}-a`).textContent, /2025\/03\/04.*合成帳戶.*居住 \/ 房租/);
  assert.ok(detail(`${serial}-a`).querySelector(`[data-edit="${serial}-a"]`)); assert.ok(detail(`${serial}-a`).querySelector(`[data-del="${serial}-a"]`));
  await click(`tbody tr.cf-row[data-row="${serial}-b"] .cf-more`);
  assert.equal(detail(`${serial}-a`).hidden, true, '一次只開一列'); assert.equal(detail(`${serial}-b`).hidden, false);
  await click(`tbody tr.cf-row[data-row="${serial}-b"] .cf-more`);
  assert.equal(detail(`${serial}-b`).hidden, true);
  assert.equal(reads(), 0); assert.equal(writes().length, 0);
  el(`tbody tr.cf-row[data-row="${serial}-a"] td`).click(); await settle();
  await click(`[data-del="${serial}-a"]`);
  assert.equal(rows.some(row => row.id === `${serial}-a`), false, '從展開那一列刪除照舊會刪');
  assert.equal(writes().length, 1);
});

/** 一題：還沒認出來的一筆、已經算成內轉的一筆。 */
const ownQuestion = () => ({ acct: '006-90020001****7702', names: ['合庫'], kept: 0, rows: [
  { id: `${serial}-a`, date: '2025-03-04', summary: '跨行轉出', account: '合成帳戶', out: true, amount: 21000, moved: false, kind: '' },
  { id: `${serial}-x`, date: '2025-02-04', summary: '跨行轉出', account: '合成帳戶', out: true, amount: 7, moved: true, kind: '內轉' }] });
const pickOwn = own => el(`#modal-root input[data-acct][value="${own}"]`).click();

test('自己帳戶之間轉的錢｜有才在最上面多一塊，寫還沒認出來的有幾筆，後面重畫時焦點還在那一顆上；那一份讀不到，收支照樣看得到', async () => {
  assert.equal(el('.cf-own'), null);
  ownAsks = [ownQuestion(), { ...ownQuestion(), acct: '808-90040001****7707' }]; await renderCashflow();
  assert.equal(text('.cf-own p'), '有 2 筆錢，可能是在你登記的帳戶之間轉的，現在算成支出或收入。');
  await click('#cfOwn'); assert.equal(document.querySelectorAll('#modal-root legend').length, 2); await click('#modal-root [data-act="back"]');
  assert.equal(el('.ov-board').firstElementChild, el('.cf-own'));
  el('#cfOwn').focus(); await renderCashflow();
  assert.equal(document.activeElement, el('#cfOwn'));
  const before = snapshot();
  endpointQueue.set('/api/own-transfers', [() => readError()]); await renderCashflow();
  assert.equal(el('.cf-own'), null); assert.equal(el('#cashflowReadError'), null); assert.deepEqual(snapshot(), before);
});

test('自己帳戶之間轉的錢｜按「看清單」選好存起來：送出去的是那一題加上他選的，視窗關掉、這一頁重讀，那一塊就不見；之後再說就什麼都沒送', async () => {
  const [q] = ownAsks = [ownQuestion()]; await renderCashflow(); calls = [];
  await click('#cfOwn');
  assert.equal(text('#modal-root h2'), '這是你登記的帳戶嗎？');
  pickOwn(true); await click('#modal-root [data-act="back"]');
  assert.deepEqual([el('#modal-root .modal'), calls], [null, []]);
  await click('#cfOwn'); pickOwn(false); await click('#modal-root [data-act="own-save"]');
  assert.deepEqual(ownAnswers, [[{ ...q, own: false }]]);
  assert.deepEqual([el('#modal-root .modal'), el('.cf-own'), reads()], [null, null, 1]);
  assert.match(text('#toast-root'), /已把 1 筆改成內轉。/);
});

test('自己帳戶之間轉的錢｜沒有改成的，原因寫在視窗裡；後面這一頁也重讀：關掉再按「看清單」，看到的是現在的', async () => {
  const [q] = ownAsks = [ownQuestion()]; await renderCashflow();
  await click('#cfOwn'); pickOwn(true);
  failWrites = true; ownAsks = [{ ...q, rows: [{ ...q.rows[0], id: `${serial}-n`, amount: 7000 }, ...q.rows] }];
  await click('#modal-root [data-act="own-save"]');
  assert.equal(text('#modal-root [role="alert"]'), '沒有改成：清單跟剛才看到的不一樣了');
  await click('#modal-root .x-close');
  assert.equal(text('.cf-own p'), '有 2 筆錢，可能是在你登記的帳戶之間轉的，現在算成支出或收入。');
  await click('#cfOwn');
  assert.match(text('#modal-root .fd-ownrows'), /7,000/);
});

test('自己帳戶之間轉的錢｜沒有改成、後面這一頁也讀不到新的：說畫面沒更新，不說資料已儲存', async () => {
  ownAsks = [ownQuestion()]; await renderCashflow();
  await click('#cfOwn'); pickOwn(true);
  failWrites = failReads = true; await click('#modal-root [data-act="own-save"]');
  assert.match(text('#modal-root [role="alert"]'), /^沒有改成/);
  assert.match(text('#cashflowReadError'), /畫面暫時無法更新/);
  assert.doesNotMatch(text('#cashflowReadError'), /已儲存/);
});

test('自己帳戶之間轉的錢｜答案存好了、這一頁卻讀不到新的：說資料已儲存、畫面還沒更新；舊的那一列打得開，不能再送出', async () => {
  ownAsks = [ownQuestion()]; await renderCashflow();
  await click('#cfOwn'); pickOwn(true);
  failReads = true; await click('#modal-root [data-act="own-save"]');
  assert.equal(el('#modal-root .modal'), null);
  assert.match(text('#cashflowReadError'), /資料已儲存，畫面尚未更新/);
  await submit('PUT');
  assert.match(text('#toast-root'), /資料已更新.*重新讀取後再編輯/);
  assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 21000);
});

test('自己帳戶之間轉的錢｜編輯改成跟之前的回答相反：存好以後接著問其餘的，答完這一頁重讀；沒有要問的就不開；存的時候換了頁也不開', async () => {
  await submit('PUT');
  assert.equal(el('#modal-root .modal'), null);
  const ask = ownQuestion(); putMore = { ownAsk: ask };
  await submit('PUT');
  assert.equal(text('#modal-root h2'), '這是你登記的帳戶嗎？');
  assert.match(text('#modal-root .fd-body'), /你剛改的那一筆，跟你之前的回答不一樣/);
  const before = reads();
  ownDone = { moved: 1, back: 2 }; pickOwn(true); await click('#modal-root [data-act="own-save"]');
  assert.deepEqual(ownAnswers, [[{ ...ask, own: true }]]);
  assert.match(text('#toast-root'), /已把 1 筆改成內轉、2 筆改回支出或收入。/);
  assert.deepEqual([el('#modal-root .modal'), reads()], [null, before + 1]);
  holdWrite = deferred();
  await submit('PUT'); await navigate('#cards');
  holdWrite.resolve(); holdWrite = null; await settle();
  assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000);
  assert.notEqual(text('#modal-root h2'), '這是你登記的帳戶嗎？');
});

test('自己帳戶之間轉的錢｜編輯之後再問的那一次，連線斷掉：不說沒有改成，說去看那幾筆現在算成什麼、沒改到怎麼再來一次', async () => {
  putMore = { ownAsk: ownQuestion() }; ownDone = null;
  await submit('PUT'); pickOwn(true); await click('#modal-root [data-act="own-save"]');
  assert.equal(ownAnswers.length, 1, '先確認：送出去了');
  assert.equal(text('#modal-root [role="alert"]'), '沒有收到回應，不確定改了沒有。請重新整理頁面，到「銀行收支」看其餘那幾筆算成哪一類；沒改到，就再改其中一筆。');
});

test('自己帳戶之間轉的錢｜編輯存到一半把它關了、開了別的視窗：存好以後不會跳出來蓋掉', async () => {
  putMore = { ownAsk: ownQuestion() }; holdWrite = deferred();
  await submit('PUT'); await click('#modal-root .x-close');
  assert.equal(el('#modal-root .modal'), null, '先確認：關掉了');
  await click('#addCf');
  assert.equal(text('#modal-root h2'), '記一筆收支');
  holdWrite.resolve(); holdWrite = null; await settle();
  assert.equal(rows.find(x => x.id === `${serial}-a`).amount, 35000, '先確認：那一筆存好了');
  assert.equal(text('#modal-root h2'), '記一筆收支');
});

// ---------- 沒有分類的那幾種：繳信用卡費、刷金融卡 ----------
const paidCard = (/** @type {string} */ id, /** @type {any} */ more = {}) => ({ ...fixture()[0], id: `${serial}-${id}`, date: '2025-03-20', amount: 7700, category: '', subcategory: '', summary: undefined, remark: undefined,
  source: 'bank', bankKey: '本題合成鑰匙', dir: 'out', bankSummary: '合成扣款', bankNote: '合成銀行', ...more });
async function seedPaid(...more) { rows.push(...more); await renderCashflow(); calls = []; }
const openEdit = (/** @type {string} */ id) => click(`tbody [data-edit="${serial}-${id}"]`);
const picked = () => ['f_category', 'f_subcategory'].map(id => document.getElementById(id).selectedOptions[0].textContent);
const reminder = () => { const note = el('#cfCatNote'); assert.equal(note.hidden, note.textContent === ''); return note.textContent; };
const save = async () => { el('#modal-root form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle(); assert.equal(el('#modal-root form'), null); return sent.at(-1); };
const NOT_COUNTED = '繳信用卡費（不算消費）', WHEN = '這張卡的帳單有匯入才選這一項：刷卡明細已經算過消費，這裡不再算一次。', TWICE = `看起來是繳信用卡費。這張卡的帳單有匯入的話，請選「${NOT_COUNTED}」，不然會算兩次。`;

test('繳信用卡費｜匯入的卡費：列表寫「繳信用卡費」，點編輯選的也是它；只勾「套用到其他同類」，送出去的還是沒有分類', async () => {
  await seedPaid(paidCard('f'), paidCard('g'));
  assert.equal(el(`tr[data-row="${serial}-f"] .cf-cat`).textContent, '繳信用卡費');
  assert.match(el(`#cf-more-${serial}-f`).textContent, /合成帳戶·繳信用卡費·合成銀行/);
  await openEdit('f');
  assert.deepEqual(picked(), [NOT_COUNTED, '（不分子類）']);
  assert.equal(reminder(), WHEN);
  assert.equal(el('#f_category').getAttribute('aria-describedby'), 'cfCatNote'); assert.equal(el('#cfCatNote').getAttribute('role'), 'status');
  await select('f_applyAll', 'true');
  assert.deepEqual(await save(), { type: 'expense', category: '', subcategory: '', applyAll: true });
  await openEdit('g'); await select('f_amount', '77');
  assert.deepEqual(await save(), { amount: 77 }, '沒動分類的，不送分類');
});

test('繳信用卡費｜備份裡分類只有空白的，也是沒有分類：列表、視窗寫的都是「繳信用卡費」，選單不會多一項空的', async () => {
  await seedPaid(paidCard('blank', { category: ' ' }), paidCard('twin'));
  assert.equal(el(`tr[data-row="${serial}-blank"] .cf-cat`).textContent, '繳信用卡費');
  await openEdit('blank');
  assert.deepEqual(picked(), [NOT_COUNTED, '（不分子類）']); assert.equal(reminder(), WHEN);
  assert.deepEqual([...document.getElementById('f_category').options].map(option => option.textContent), ['居住', NOT_COUNTED]);
  await select('f_applyAll', 'true');
  assert.deepEqual(await save(), { type: 'expense', category: '', subcategory: '', applyAll: true });
});

test('繳信用卡費｜選錯了改得回來：換分類、換金流再換回來，都選得回「繳信用卡費」；別的分類換回來也還是原來那一個', async () => {
  await seedPaid(paidCard('f'), paidCard('h', { category: '居住', subcategory: '房租', bankSummary: '台新卡費' }), paidCard('r', { category: '居住', subcategory: '房租' }));
  await openEdit('f'); await select('f_category', '居住');
  assert.deepEqual(picked(), ['居住', '（不分子類）']); assert.equal(reminder(), '', '帳單的字看不出是繳卡費，不勸他改回去');
  await select('f_flow', 'income');
  assert.deepEqual(picked(), ['工作', '（不分子類）']); assert.equal(reminder(), '');
  await select('f_flow', 'expense');
  assert.deepEqual(picked(), [NOT_COUNTED, '（不分子類）']); assert.equal(reminder(), WHEN);
  await click('#modal-root [data-cancel]');
  await openEdit('r');
  assert.deepEqual(picked(), ['居住', '房租']); assert.equal(reminder(), '');
  await select('f_flow', 'income'); assert.deepEqual(picked(), ['工作', '（不分子類）'], '換了金流，不留原來的分類');
  await select('f_flow', 'transfer'); assert.equal(reminder(), '');
  await select('f_flow', 'expense'); assert.deepEqual(picked(), ['居住', '房租']);
  await click('#modal-root [data-cancel]');
  await openEdit('h');
  assert.equal(reminder(), TWICE, '一打開就提醒');
  await select('f_oneOff', 'true'); assert.equal(reminder(), '', '一次性的整筆不進消費'); await select('f_oneOff', 'false'); assert.equal(reminder(), TWICE);
  await select('f_category', ''); assert.equal(reminder(), WHEN);
  assert.deepEqual(await save(), { type: 'expense', category: '', subcategory: '' });
  assert.equal(el(`tr[data-row="${serial}-h"] .cf-cat`).textContent, '繳信用卡費');
});

test('繳信用卡費｜手動記一筆：支出一開始選的還是第一個分類；摘要或備註看起來是繳卡費就提醒，選了送出去的沒有分類', async () => {
  await click('#addCf');
  assert.deepEqual(picked(), ['工作', '（不分子類）']); assert.equal(reminder(), '');
  await select('f_flow', 'expense');
  assert.deepEqual(picked(), ['居住', '（不分子類）']); assert.equal(reminder(), '');
  assert.deepEqual([...document.getElementById('f_category').options].map(option => option.textContent), ['居住', NOT_COUNTED]);
  const type = (/** @type {string} */ id, /** @type {string} */ value) => { const box = document.getElementById(id); box.value = value; box.dispatchEvent(new Event('input', { bubbles: true })); return reminder(); };
  assert.deepEqual([type('f_summary', '繳信用卡'), type('f_summary', '房租'), type('f_remark', '國泰世華卡款'), type('f_remark', '')], [TWICE, '', TWICE, '']);
  type('f_summary', '繳信用卡'); await select('f_category', ''); assert.equal(reminder(), WHEN);
  document.getElementById('f_date').value = '2025-03-18'; document.getElementById('f_amount').value = '7700';
  const { type: flow, category, subcategory, summary } = await save();
  assert.deepEqual([flow, category, subcategory, summary], ['expense', '', '', '繳信用卡']);
  assert.equal(el(`tr[data-row="${serial}-new"] .cf-cat`).textContent, '繳信用卡費');
});

const SWIPE = '刷金融卡（明細記在信用卡費頁）', ELSEWHERE = '買了什麼記在「信用卡費」頁，再選分類會算兩次。', ONLY_IF = '「信用卡費」頁找得到這一筆才選這一項（刷兩次，要有兩筆），不然這筆消費就沒算到。';
/** 刷金融卡買的那一筆，記在卡片那一本的明細；帳單印的是 printed，後來改成 770。 */
const boughtWith = (/** @type {number} */ printed) => ({ ...fixture()[0], id: `${serial}-detail`, ledger: 'card', source: 'stmt', importBatch: 'c1', bankBatch: 'b1', amount: 770, stmtRef: `c7|2025-03-19|${printed}|合成店家` });

test('繳信用卡費｜刷金融卡和收入沒有分類的，打開編輯也不會被換成第一個分類；補錯分類的，找得到刷卡明細才改得回來', async () => {
  const swiped = (/** @type {number} */ printed) => ({ bankSummary: '刷卡消費', importBatch: 'b1', bankRef: `bank|900100****3301|2025-03-20|out|${printed}|70000|刷卡消費|合成銀行` });
  await seedPaid(boughtWith(7700), paidCard('s', { ...swiped(7700), amount: 770 }), paidCard('n', swiped(77)), paidCard('k', { bankSummary: '刷卡退貨', type: 'income', dir: 'in' }), paidCard('i', { type: 'income', dir: 'in' }));
  await select('cfScope', 'all');
  for (const [id, cell, option, said] of [['s', '刷金融卡', SWIPE, ELSEWHERE], ['n', '刷金融卡', SWIPE, ONLY_IF], ['k', '刷金融卡', SWIPE, ''], ['i', '—', '（不分類）', '']]) {
    assert.equal(el(`tr[data-row="${serial}-${id}"] .cf-cat`).textContent, cell);
    await openEdit(id);
    assert.deepEqual([picked()[0], reminder()], [option, said]);
    await select('f_remark', '合成備註'); assert.deepEqual(await save(), { remark: '合成備註' });
  }
  for (const [id, said] of [['s', ELSEWHERE], ['n', '']]) {
    await openEdit(id); await select('f_category', '居住'); assert.equal(reminder(), said);
    assert.deepEqual(await save(), { type: 'expense', category: '居住', subcategory: '' });
  }
  await openEdit('n');
  assert.deepEqual([...document.getElementById('f_category').options].map(option => option.textContent), ['居住'], '消費只記在這一筆的，沒有那一項'); assert.equal(reminder(), '');
  await click('#modal-root [data-cancel]');
  await openEdit('s');
  assert.equal(reminder(), ELSEWHERE, '一打開就提醒');
  await select('f_category', ''); assert.deepEqual(picked(), [SWIPE, '（不分子類）']); await select('f_applyAll', 'true');
  putMore = { applied: { changed: 0, skipped: 0, kept: 1, back: 1 } }; document.getElementById('toast-root').replaceChildren();
  assert.deepEqual(await save(), { type: 'expense', category: '', subcategory: '', applyAll: true });
  assert.equal(text('#toast-root'), '已儲存；分類同步 0 筆（1 筆沒有刷卡明細，沒有改成這一類，其中 1 筆從內轉改回來）');
  for (const [applied, said] of [[{ kept: 1 }, '1 筆已經有刷卡明細，沒有改成這一類'], [{ kept: 0, unsure: 7, still: 1 }, '7 筆分不出有沒有刷卡明細，沒有改，其中 1 筆還是內轉，請一筆一筆改']]) {
    await openEdit('s'); await select('f_category', '居住'); await select('f_applyAll', 'true');
    putMore = { applied: { changed: 1, skipped: 0, ...applied } }; document.getElementById('toast-root').replaceChildren(); await save();
    assert.equal(text('#toast-root'), `已儲存；分類同步 1 筆（${said}）`);
  }
});

test('繳信用卡費｜一份帳單刷了兩筆一樣的錢、明細只有一筆：有分類、沒分類的，兩種都選得到，下面都提醒', async () => {
  const swiped = { bankSummary: '刷卡消費', importBatch: 'b1', bankRef: 'bank|900100****3301|2025-03-20|out|7700|70000|刷卡消費|合成銀行' };
  await seedPaid(boughtWith(7700), paidCard('u', swiped), paidCard('v', { ...swiped, category: '居住', subcategory: '房租' }));
  for (const [id, option] of [['u', SWIPE], ['v', '居住']]) {
    await openEdit(id); assert.equal(picked()[0], option);
    assert.deepEqual([...document.getElementById('f_category').options].map(each => each.textContent), ['居住', SWIPE]);
    const said = []; for (const category of ['', '居住']) { await select('f_category', category); said.push(reminder()); }
    assert.deepEqual(said, [ONLY_IF, '「信用卡費」頁找得到這一筆的話，再選分類會算兩次。']);
    await click('#modal-root [data-cancel]');
  }
});

test('繳信用卡費｜備份裡卡片那一本有一筆代號一樣的：銀行收支點編輯，開的是銀行這一筆', async () => {
  await seedPaid({ ...boughtWith(7700), id: `${serial}-f` }, paidCard('f'));
  await openEdit('f');
  assert.deepEqual([document.getElementById('f_amount').value, picked()[0]], ['7700', NOT_COUNTED]);
});

test('繳信用卡費｜很早匯入的刷金融卡，另外存過摘要：照哪一欄排序，列表寫的都是「刷金融卡」；排的是看得到的字', async () => {
  await seedPaid(paidCard('o', { bankSummary: undefined, bankNote: undefined, bankKey: undefined, note: '刷卡消費・合成店家', summary: '本題合成 a0' }));
  for (const key of ['date', 'note', 'category', 'amount']) {
    await click(`[data-sort="${key}"]`);
    assert.equal(el(`tr[data-row="${serial}-o"] .cf-cat`).textContent, '刷金融卡', key);
    if (key === 'note') assert.match(ledgerIds().map(id => id.at(-1)).join(''), /aob|boa/);
  }
});

test('繳信用卡費｜照分類排序，看的是寫出來的字；匯入預覽寫的也一樣', async () => {
  await seedPaid(paidCard('f'));
  await click('[data-sort="category"]');
  assert.equal(text('.sort-tri.active'), '▲');
  assert.deepEqual(ledgerIds().slice(-1), [`${serial}-f`], '排在「居住」後面，不是當成空的排最前面');
  const cell = async (/** @type {any} */ more) => { previewTx = { category: '', subcategory: '', ...more }; await bankPreview(); const said = [...document.querySelectorAll('#modal-root .cashflow-description-cell')].at(-1).nextElementSibling.textContent; await click('#modal-root [data-close]'); return said; };
  assert.deepEqual([await cell({}), await cell({ type: 'income' }), await cell({ category: '居住', subcategory: '房租' }), await cell({ category: '居住' }), await cell({ bankSummary: '刷卡消費' })], ['繳信用卡費', '（不分類）', '居住・房租', '居住', '刷金融卡']);
});
