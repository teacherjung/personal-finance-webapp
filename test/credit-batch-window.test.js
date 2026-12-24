// @ts-check
// 信用卡「匯入紀錄」窗：回應晚到時不蓋掉別的窗、不把已經關掉的窗推回來、不在別頁畫信用卡費，連按也只送一次；
// 不知道有沒有寫進去時說「結果未確認」、不重送；舊清單在讀到新的之前只能看。
//
// 做法：JSDOM 載入真的 public/app.js，接本機的真伺服器（合成帳本放暫存目錄），把指定的那一個請求或回應按住、弄壞，
// 趁這段時間做使用者會做的事（關窗、重開、換頁、開別的表單），再放行看畫面。
// 本檔不守：真瀏覽器的 prompt／confirm 長相；重讀之後，先前那個沒有回應的請求會不會更晚才寫進去。
/* global document, window, location */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { JSDOM } from 'jsdom';

const dir = fs.mkdtempSync(join(tmpdir(), 'finance-batch-window-'));
process.env.STORE_FILE = join(dir, 'synthetic.db');
process.env.NOTEASY_HOSTED = '';
/** @type {any} */ let listener;
// 收尾要掛在檔案層：掛在題目裡面的話，第一題做完伺服器就關了。
after(() => { listener?.closeAllConnections(); listener?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

/** 後端已經做完，回應在半路出事的幾種樣子。 @type {Record<string, (res: Response) => Response>} */
const BROKEN = {
  回應還沒到就斷線: () => { throw new TypeError('fetch failed'); },
  回應傳到一半斷線: () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"ok":tr')); c.error(new TypeError('terminated')); } }), { status: 200 }),
  回的是空白內容: () => new Response('{}', { status: 200 }),
  只說好沒說改了什麼: () => new Response('{"ok":true}', { status: 200 }),
  回的是中途的錯誤頁: () => new Response('<html>Bad Gateway</html>', { status: 502, statusText: 'Bad Gateway' }),
  回的是中途的錯誤碼: () => new Response('{"message":"Bad Gateway"}', { status: 502, statusText: 'Bad Gateway' }),
};
/** 完整的成功回應有這幾格，少一格都不算。 @type {Record<string, string[]>} */
const PARTS = { month: ['ok', 'stmtMonth'], delete: ['ok', 'removed'], reassign: ['ok', 'cardName', 'moved', 'dropped'] };
const LESS = '回應少了 ';
async function without(/** @type {Response} */ res, /** @type {string} */ part) {
  const body = /** @type {any} */ (await res.json());
  assert.ok(part in body, `真的回應要先有「${part}」，拿掉才有意義`); delete body[part];
  return new Response(JSON.stringify(body), { status: 200 });
}
const LIST = 'GET /api/statement/batches';
const POSTS = { month: 'POST /api/statement/batch/month', delete: 'POST /api/statement/batch/delete', reassign: 'POST /api/statement/reassign' };
const CARD_ID = /** @type {Record<string, string>} */ ({ 合成卡甲: 'card1', 合成卡乙: 'card2' });
const tx = (/** @type {string} */ id, /** @type {string} */ account, /** @type {string} */ importBatch, /** @type {number} */ amount, /** @type {string} */ note) => ({
  id, date: '2026-12-02', type: 'expense', category: '飲食', subcategory: '', amount, account, note, storeKey: note, stmtRef: `${CARD_ID[account]}|2026-12-02|${amount}|${note}`,
  source: 'stmt', ledger: 'card', importBatch, importedAt: '2026-12-01T00:00:00.000Z', stmtMonth: '' });

/** @type {any} */ let env;
async function boot() {
  if (env) return env;
  const http = globalThis.fetch;
  const repo = await import('../lib/repo.js');
  const { app: server } = await import('../server.js');
  listener = server.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const base = 'http://127.0.0.1:' + listener.address().port;
  const win = new JSDOM('<!doctype html><nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div>',
    { url: base + '/#transactions', pretendToBeVisual: true }).window;
  for (const key of ['window', 'document', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'KeyboardEvent',
    'MouseEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) {
    Object.defineProperty(globalThis, key, { value: /** @type {any} */ (win)[key], configurable: true, writable: true });
  }
  Object.defineProperty(globalThis, 'Chart', { configurable: true, value: class { destroy() {} } });
  const state = { calls: /** @type {string[]} */ ([]), hold: /** @type {any} */ (null), fail: /** @type {string|string[]} */ (''), broken: /** @type {any} */ (null), busy: 0, holds: /** @type {any[]} */ ([]) };
  // 打開 App 那幾步（報價、快照、備份…）不是本檔要測的：一律回空的，不碰合成帳本也不出網。
  const bootSteps = /\/(refresh-auto|snapshot\/auto|backup\/daily|reconcile-names|normalize-auto)$/;
  globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url, /** @type {any} */ init = {}) => {
    const key = `${init.method || 'GET'} ${url}`;
    if (bootSteps.test(url)) return new Response('{}', { status: 200 });
    assert.ok(url.startsWith('/api/'), '本檔不出網');
    state.calls.push(key);
    state.busy++;
    const wait = async (/** @type {boolean} */ early) => {
      const held = state.hold;
      if (held?.key !== key || held.early !== early) return;
      state.hold = null; state.busy--; held.reached(); await held.gate; state.busy++;
    };
    try {
      await wait(true);
      const res = [state.fail].flat().includes(key) ? new Response(JSON.stringify({ error: '合成的失敗' }), { status: 503 }) : await http(base + url, init);
      await wait(false);
      if (state.broken?.key !== key) return res;
      const how = state.broken.how;
      return how.startsWith(LESS) ? await without(res, how.slice(LESS.length)) : BROKEN[how](res);
    } finally { state.busy--; }
  });
  const app = await import('../public/app.js');
  await app.bootSettled;
  env = { repo, app, state, win };
  return env;
}
const $ = (/** @type {string} */ s) => /** @type {any} */ (document.querySelector(s));
const sleep = (/** @type {number} */ ms) => new Promise(r => setTimeout(r, ms));
async function settle() { for (let quiet = 0, n = 0; quiet < 4 && n < 500; n++) { await sleep(5); quiet = env.state.busy ? 0 : quiet + 1; } }
async function go(/** @type {string} */ hash) {
  if (location.hash === hash) await env.app.router(); else window.location.hash = hash;
  await settle();
}
const windowTitle = () => $('#modal-root h2')?.textContent || '';
const pageTitle = () => $('#view h1')?.textContent || '';
const toasts = () => [...document.querySelectorAll('#toast-root > *')].map(n => n.textContent?.trim());
const posts = (/** @type {any} */ state) => state.calls.filter((/** @type {string} */ c) => c.startsWith('POST ')).length;
const notice = () => $('#modal-root [data-batch-notice] span')?.textContent || '';   // 清單只能看的時候才有
const controls = () => document.querySelectorAll('#modal-root [data-setmonth], #modal-root [data-reassign], #modal-root [data-delbatch]').length;
const records = () => [...document.querySelectorAll('#modal-root tbody tr')].map(r => `${r.children[0].textContent?.trim()} ${r.children[1]?.children[0]?.textContent?.trim()}`);
const BEFORE = ['合成卡甲 2026-12', '合成卡乙 2026-12'];
/** @typedef {'month'|'delete'|'reassign'} Kind @type {Record<Kind, {records: string[], list: string[], said: string}>} 改好之後：匯入紀錄窗、後面的列表、該說的結果 */
const AFTER = {
  month: { records: ['合成卡甲 2026-11', '合成卡乙 2026-12'], list: ['合成卡甲', '合成卡甲', '合成卡乙'], said: '已設為 2026-11' },
  delete: { records: ['合成卡乙 2026-12'], list: ['合成卡乙'], said: '已刪除 2 筆' },
  reassign: { records: ['合成卡乙 2026-12', '合成卡乙 2026-12'], list: ['合成卡乙', '合成卡乙', '合成卡乙'], said: '已改到「合成卡乙」，2 筆' },
};
const KINDS = /** @type {Kind[]} */ (Object.keys(AFTER));
/** 窗與後面的列表都是改好之後的樣子，而且可以繼續改。 @param {Kind} kind */
function assertFresh(kind) {
  assert.equal(windowTitle(), '匯入紀錄'); assert.equal($('#modal-root [data-batch-notice]'), null, '可以改的時候，沒有「只能看」那一塊');
  assert.deepEqual(records(), AFTER[kind].records); assert.equal(controls(), 3 * AFTER[kind].records.length);
  assert.deepEqual(listCards(), AFTER[kind].list);
}
/** 舊清單留在窗裡只能看。 @param {RegExp} why */
function assertLocked(why) {
  assert.equal(windowTitle(), '匯入紀錄'); assert.match(notice(), why); assert.match(notice(), /下面是之前讀到的內容，只能看/);
  assert.deepEqual(records(), BEFORE); assert.equal(controls(), 0, '舊清單不可以再拿來改');
}
const listCards = () => [...document.querySelectorAll('#view .credit-ledger tbody tr')].map(r => r.children[1]?.textContent?.trim());

/** 每題重來：合成帳本兩批（卡甲兩筆、卡乙一筆）、信用卡費頁、沒有開著的窗。 */
async function fresh() {
  const { repo, state } = await boot();
  // 前一題紅在半路時，它按住的請求還沒放：不放掉的話，這一題的窗會一直「還在等結果」，整支卡住而不是紅
  state.hold = null; for (const h of state.holds.splice(0)) h.release();
  await settle();
  $('#modal-root .x-close')?.click();
  const db = repo.emptyDb();
  db.cards = [{ id: CARD_ID.合成卡甲, name: '合成卡甲', type: 'credit', issuer: '合成銀行', lastFour: '1234' }, { id: CARD_ID.合成卡乙, name: '合成卡乙', type: 'credit', issuer: '合成銀行', lastFour: '5678' }];
  db.transactions = [tx('a1', '合成卡甲', 'b1', 150, '合成店一'), tx('a2', '合成卡甲', 'b1', 300, '合成店二'), tx('b1', '合成卡乙', 'b2', 80, '合成店三')];
  await repo.saveDb(db);
  Object.assign(state, { hold: null, fail: '', broken: null });
  await go('#transactions');
  const months = $('#monthSel'); if (months && months.value !== '2026-12') { months.value = '2026-12'; months.onchange({ target: months }); await settle(); }
  $('#toast-root').textContent = '';
  state.calls.length = 0;
  assert.equal(pageTitle(), '信用卡費'); assert.equal(listCards().length, 3, '合成帳本要先在畫面上，不然以下的題測不到東西');
  return state;
}
/** 按住指定的那一個；seen＝它已經送出。early＝連伺服器都還沒收到（不給的話，伺服器做完了、回應還沒回來）。 @param {any} state @param {string} key */
function holdNext(state, key, early = false) {
  /** @type {any} */ const h = { key, early };
  h.gate = new Promise(r => { h.release = r; });
  h.seen = new Promise((ok, no) => { h.reached = ok; setTimeout(() => no(new Error(`沒有送出：${key}`)), 5000).unref(); });
  state.hold = h; state.holds.push(h);
  return h;
}
async function openRecords() { $('#stmtBatches').click(); await settle(); assert.equal(windowTitle(), '匯入紀錄'); }
/** 在開著的匯入紀錄窗，對第一批（卡甲那兩筆）做一個改動。 @param {string} kind */
async function press(kind) {
  if (kind === 'month') { /** @type {any} */ (globalThis).prompt = () => '2026-11'; $('#modal-root [data-setmonth]').click(); }
  if (kind === 'delete') { window.confirm = () => true; $('#modal-root [data-delbatch]').click(); }
  if (kind === 'reassign') { $('#modal-root [data-reassign]').click(); await settle(); assert.equal(windowTitle(), '整批改到其他卡片'); $('#modalForm').onsubmit({ preventDefault() {} }); }
}
/** 做一個改動，停在「已送出、還沒有結果」。 @param {any} state @param {Kind} kind */
async function sendAndHold(state, kind, early = false) {
  await openRecords();
  const h = holdNext(state, POSTS[kind], early);
  await press(kind);
  await h.seen;
  return h;
}
async function openOtherForm() {
  env.app.openForm({ title: '別的表單', fields: [{ key: 'marker', label: '說明' }], onSubmit() {} });
  await settle();
  $('#f_marker').value = '還沒存的字';
}

test('匯入紀錄｜讀取失敗要說一聲，不能按了沒反應', async () => {
  const state = await fresh();
  state.fail = LIST;
  try { $('#stmtBatches').click(); await settle(); } finally { state.fail = ''; }
  assert.equal(windowTitle(), '');
  assert.deepEqual(toasts(), ['讀取匯入紀錄失敗：合成的失敗']);
});

test('匯入紀錄｜人已經換了頁才讀取失敗：不在別頁說', async () => {
  const state = await fresh(), h = holdNext(state, LIST, true);
  $('#stmtBatches').click(); await h.seen;
  await go('#cards');
  state.fail = LIST;
  try { h.release(); await settle(); } finally { state.fail = ''; }
  assert.deepEqual(toasts(), []); assert.equal(windowTitle(), '');
});

test('匯入紀錄｜清單晚到：人已經開了別的表單或換了頁，就不開窗', async () => {
  let state = await fresh(), h = holdNext(state, LIST);
  $('#stmtBatches').click(); await h.seen;
  await openOtherForm();
  h.release(); await settle();
  assert.equal(windowTitle(), '別的表單'); assert.equal($('#f_marker').value, '還沒存的字', '晚到的窗不可蓋掉沒存的輸入');

  state = await fresh(); h = holdNext(state, LIST);
  $('#stmtBatches').click(); await h.seen;
  await go('#cards');
  h.release(); await settle();
  assert.equal(windowTitle(), '', '換頁之後不可以再跳出匯入紀錄');
});

test('匯入紀錄｜網址已經換了、路由還沒跑到：晚到的清單不開窗，重讀到一半的列表也不畫', async () => {
  // 用 replaceState 停在這一小段：網址換了，但不會觸發 hashchange，換頁世代還沒前進
  const leave = () => window.history.replaceState(null, '', '#cards');
  try {
    let state = await fresh(), h = holdNext(state, LIST);
    $('#stmtBatches').click(); await h.seen;
    leave(); h.release(); await settle();
    assert.equal(windowTitle(), '');
    window.history.replaceState(null, '', '#transactions');

    state = await fresh(); h = await sendAndHold(state, 'delete');
    const list = holdNext(state, 'GET /api/transactions');
    h.release(); await list.seen;
    leave(); list.release(); await settle();
    assert.equal(listCards().length, 3, '人已經要走了，不可以再畫信用卡費');
  } finally { window.history.replaceState(null, '', '#transactions'); }
});

for (const kind of /** @type {const} */ (['month', 'delete', 'reassign'])) {
  test(`匯入紀錄｜${kind}：回應晚到，先關掉的窗不推回來，也不蓋掉別的表單`, async () => {
    let state = await fresh(), h = await sendAndHold(state, kind);
    $('#modal-root .x-close').click();
    h.release(); await settle();
    assert.equal(windowTitle(), '', '人已經關掉的窗不可以自己跳回來');
    assert.deepEqual(toasts(), [AFTER[kind].said], '關窗不撤回已送出的改動：結果還是要說'); assert.deepEqual(listCards(), AFTER[kind].list);

    state = await fresh(); h = await sendAndHold(state, kind);
    await openOtherForm();
    h.release(); await settle();
    assert.equal(windowTitle(), '別的表單'); assert.equal($('#f_marker').value, '還沒存的字');
  });

  test(`匯入紀錄｜${kind}：回應晚到，人已經到別頁，那一頁不可以被畫成信用卡費`, async () => {
    const state = await fresh(), h = await sendAndHold(state, kind);
    await go('#cards');
    const before = $('#view').innerHTML;
    h.release(); await settle();
    assert.equal(location.hash, '#cards'); assert.equal(pageTitle(), '卡片追蹤'); assert.equal($('#view').innerHTML, before);
    assert.deepEqual(toasts(), []);
  });
}

test('匯入紀錄｜窗開著就換到別頁、又換回來：留在畫面上的那一窗按什麼都不送', async () => {
  const state = await fresh();
  await openRecords();
  const asked = /** @type {string[]} */ ([]);
  /** @type {any} */ (globalThis).prompt = () => { asked.push('prompt'); return '2026-11'; };
  window.confirm = () => { asked.push('confirm'); return true; };
  for (const hash of ['#cards', '#transactions']) {
    await go(hash);
    assert.equal(windowTitle(), '匯入紀錄', '窗還在畫面上，這一題才測得到東西'); assert.equal(controls(), 6);
    for (const act of ['setmonth', 'delbatch', 'reassign']) { $(`#modal-root [data-${act}]`).click(); await settle(); }
    assert.equal(posts(state), 0, `${hash}｜一個改動都不可以送出去`); assert.deepEqual(asked, []); assert.equal(windowTitle(), '匯入紀錄');
  }
  assert.equal((await env.repo.getDb()).transactions.length, 3);
});

test('匯入紀錄｜刪除連按只送一次、只說一次結果，後面的列表跟著更新', async () => {
  const state = await fresh(), h = await sendAndHold(state, 'delete');
  $('#modal-root [data-delbatch]').click(); await settle();
  h.release(); await settle();
  assert.equal(state.calls.filter((/** @type {string} */ c) => c === POSTS.delete).length, 1);
  assert.deepEqual(toasts(), ['已刪除 2 筆']);
  assert.equal(windowTitle(), '匯入紀錄'); assert.equal(document.querySelectorAll('#modal-root [data-delbatch]').length, 1);
  assert.deepEqual(listCards(), ['合成卡乙']);
});

test('匯入紀錄｜刪除整批先問一次，話裡講得出是哪一批；按「取消」不送', async () => {
  const state = await fresh(), asked = /** @type {any[]} */ ([]);
  await openRecords();
  window.confirm = text => { asked.push(text); return false; };
  $('#modal-root [data-delbatch]').click(); await settle();
  assert.deepEqual(asked, ['確定要刪除「整批 2 筆（合成卡甲，2026-12-02~2026-12-02）」嗎？此動作無法復原。']);
  assert.equal(posts(state), 0); assert.deepEqual(records(), BEFORE); assert.equal((await env.repo.getDb()).transactions.length, 3);
});

test('匯入紀錄｜改年月：前後多打的空白不算，留白＝清除；按「取消」不送', async () => {
  const state = await fresh(), before = /** @type {any[]} */ ([]);
  await openRecords();
  const type = async (/** @type {string|null} */ answer) => {
    /** @type {any} */ (globalThis).prompt = (/** @type {string} */ _text, /** @type {string} */ now) => { before.push(now); return answer; };
    $('#modal-root [data-setmonth]').click(); await settle();
  };
  await type(' 2026-11 '); assertFresh('month');
  await type('  '); assert.deepEqual(records(), BEFORE);
  await type(null);
  assert.deepEqual(toasts(), ['已設為 2026-11', '已清除，退回推估值']); assert.equal(posts(state), 2);
  assert.deepEqual(before, ['', '2026-11', ''], '輸入格先放現在的年月；推估的不算');
});

test('匯入紀錄｜後面的列表：沒有改動時打開這一窗不重讀；改好一次只重讀一次', async () => {
  const state = await fresh(), reads = () => state.calls.filter((/** @type {string} */ c) => c === 'GET /api/transactions').length;
  await openRecords(); assert.equal(reads(), 0);
  await press('month'); await settle(); assertFresh('month'); assert.equal(reads(), 1);
  $('#modal-root .x-close').click(); await openRecords(); assert.equal(reads(), 1);
});

test('匯入紀錄｜只能看的那一窗：重新讀取還沒好的時候按鈕按不下去；人換到別頁之後，按了不讀', async () => {
  const state = await fresh(), lists = () => state.calls.filter((/** @type {string} */ c) => c === LIST).length;
  await openRecords();
  state.broken = { key: POSTS.month, how: '回的是空白內容' };
  await press('month'); await settle(); assertLocked(/結果未確認/);
  state.fail = LIST;
  const h = holdNext(state, LIST, true), button = $('#modal-root [data-reread]');
  button.click(); await h.seen; assert.equal(button.disabled, true);
  h.release(); await settle(); assertLocked(/讀取匯入紀錄失敗/); assert.equal($('#modal-root [data-reread]').disabled, false, '沒讀到，要能再按一次');
  state.fail = '';
  await go('#cards'); assert.equal(windowTitle(), '匯入紀錄', '窗還在畫面上，這一題才測得到東西');
  const read = lists(); $('#modal-root [data-reread]').click(); await settle();
  assert.equal(lists(), read);
});

test('匯入紀錄｜整批改卡片之後，窗重開、後面的列表也換成新卡片', async () => {
  const state = await fresh(), h = await sendAndHold(state, 'reassign');
  h.release(); await settle();
  assert.deepEqual(toasts(), ['已改到「合成卡乙」，2 筆']);
  assert.equal(windowTitle(), '匯入紀錄');
  assert.deepEqual(listCards(), ['合成卡乙', '合成卡乙', '合成卡乙']);
});

for (const kind of KINDS) {
  for (const how of [...Object.keys(BROKEN), ...PARTS[kind].map(part => LESS + part)]) {
    test(`匯入紀錄｜${kind}：後端已寫入、${how}：說結果未確認，不重送，重讀之後才能再改`, async () => {
      const state = await fresh();
      await openRecords();
      state.broken = { key: POSTS[kind], how };
      await press(kind); await settle();
      const rows = (await env.repo.getDb()).transactions.filter((/** @type {any} */ t) => t.importBatch === 'b1');
      assert.ok(kind === 'delete' ? !rows.length : rows.length === 2 && rows.every((/** @type {any} */ t) => kind === 'month' ? t.stmtMonth === '2026-11' : t.account === '合成卡乙'), '這一題要測的是「其實已經寫了」');
      assertLocked(/^「(設定帳單年月|刪除整批|改卡片)」的結果未確認：.*請重新讀取匯入紀錄核對，先不要再做一次。/);
      assert.deepEqual(toasts(), [], '寫在窗裡就好，不另外說成失敗');
      assert.ok(!state.calls.includes('GET /api/transactions'), '後面的列表等重讀成功再一起換：現在讀到的可能還沒改');
      $('#modal-root [data-reread]').click(); await settle();
      assertFresh(kind);
      assert.equal(posts(state), 1, '從頭到尾只送過一次');
    });
  }

  test(`匯入紀錄｜${kind}：結果未確認、重讀又失敗：兩件事都要留在窗裡，舊清單照樣不收改動`, async () => {
    const state = await fresh();
    await openRecords();
    state.broken = { key: POSTS[kind], how: '回應傳到一半斷線' };
    await press(kind); await settle();
    state.fail = LIST;
    $('#modal-root [data-reread]').click(); await settle();
    assertLocked(/結果未確認.*讀取匯入紀錄失敗：合成的失敗/);
    state.fail = '';
    $('#modal-root [data-reread]').click(); await settle();
    assertFresh(kind); assert.equal(posts(state), 1);
  });

  test(`匯入紀錄｜${kind}：窗關掉之後才斷線：重開就是重讀，兩處都換成新的`, async () => {
    const state = await fresh(), h = await sendAndHold(state, kind);
    state.broken = { key: POSTS[kind], how: '回應傳到一半斷線' };
    $('#modal-root .x-close').click();
    h.release(); await settle();
    assert.equal(windowTitle(), '', '人已經關掉的窗不可以自己跳回來');
    assert.equal(toasts().length, 1); assert.match(String(toasts()[0]), /結果未確認/);
    await openRecords(); await settle();
    assertFresh(kind); assert.equal(posts(state), 1);
  });

  test(`匯入紀錄｜${kind}：關窗再打開時前一個改動還沒結束：先只能看，有結果就自己換成新的`, async () => {
    const state = await fresh(), h = await sendAndHold(state, kind, true);
    $('#modal-root .x-close').click(); await settle();
    await openRecords();
    assertLocked(/^前一個改動還在等結果/);
    h.release(); await settle();
    assertFresh(kind); assert.equal(posts(state), 1);
    assert.deepEqual(toasts(), [AFTER[kind].said]);
  });

  test(`匯入紀錄｜${kind}：重開的窗讀到一半改動才寫好：讀到的舊清單不算，再讀一次`, async () => {
    const state = await fresh(), h = await sendAndHold(state, kind, true);
    $('#modal-root .x-close').click(); await settle();
    const list = holdNext(state, LIST);
    $('#stmtBatches').click(); await list.seen;
    h.release(); await settle();
    list.release(); await settle();
    assertFresh(kind); assert.equal(posts(state), 1);
  });

  test(`匯入紀錄｜${kind}：同一頁重畫過之後才回來：照樣只說一次結果，窗與列表都更新`, async () => {
    const state = await fresh(), h = await sendAndHold(state, kind);
    await env.app.router(); await settle();
    h.release(); await settle();
    assertFresh(kind); assert.equal(posts(state), 1);
    assert.deepEqual(toasts(), [AFTER[kind].said]);
  });
}

for (const kind of /** @type {const} */ (['month', 'delete'])) {
  test(`匯入紀錄｜${kind}：確認改好、新清單讀不到：分開講，舊清單不收改動，重讀成功才恢復`, async () => {
    const state = await fresh(), h = await sendAndHold(state, kind);
    state.fail = LIST;
    h.release(); await settle();
    assert.deepEqual(toasts(), [AFTER[kind].said]);
    assertLocked(/^剛才的改動已經存好，但讀取匯入紀錄失敗：合成的失敗。/);
    assert.deepEqual(listCards(), AFTER[kind].list, '後面的列表讀得到，照樣要更新');
    state.fail = '';
    $('#modal-root [data-reread]').click(); await settle();
    assertFresh(kind); assert.equal(posts(state), 1);
  });

  test(`匯入紀錄｜${kind}：確認改好、新清單和後面的列表都讀不到：重讀成功時兩處一起換`, async () => {
    const state = await fresh(), h = await sendAndHold(state, kind);
    state.fail = [LIST, 'GET /api/transactions'];
    h.release(); await settle();
    assert.deepEqual(toasts(), [AFTER[kind].said, '載入失敗：合成的失敗']); assertLocked(/^剛才的改動已經存好，但讀取匯入紀錄失敗/);
    assert.equal(listCards().length, 3, '後面還是舊的列表，這一題才測得到東西');
    state.fail = '';
    $('#modal-root [data-reread]').click(); await settle();
    assertFresh(kind); assert.equal(posts(state), 1);
  });

  test(`匯入紀錄｜${kind}：確認改好、新清單還在讀：這時按舊清單不送`, async () => {
    const state = await fresh(), h = await sendAndHold(state, kind), list = holdNext(state, LIST);
    h.release(); await list.seen;
    assert.deepEqual(records(), BEFORE, '眼前還是舊清單，這一題才測得到東西');
    await press(kind); await settle();
    assert.equal(posts(state), 1);
    $('#modal-root [data-reassign]').click(); await settle();
    assert.equal(windowTitle(), '匯入紀錄', '舊清單也不可以進改卡片');
    list.release(); await settle();
    assertFresh(kind);
  });
}

test('匯入紀錄｜改卡片確認改好、新清單讀不到：分開講，不留舊清單', async () => {
  const state = await fresh(), h = await sendAndHold(state, 'reassign');
  state.fail = LIST;
  h.release(); await settle();
  assert.deepEqual(toasts(), [AFTER.reassign.said, '剛才的改動已經存好，但讀取匯入紀錄失敗：合成的失敗']);
  assert.equal(windowTitle(), ''); assert.deepEqual(listCards(), AFTER.reassign.list);
});

test('匯入紀錄｜後端說不行：照它的話講，清單沒有舊、可以馬上再改；重開後才被拒絕也會解鎖', async () => {
  const state = await fresh();
  await openRecords();
  const dialog = $('#modal-root .modal');
  const wrongMonth = () => { /** @type {any} */ (globalThis).prompt = () => '2026-13'; $('#modal-root [data-setmonth]').click(); };
  wrongMonth(); await settle();
  const no = '設定失敗：帳單年月格式須為 YYYY-MM（例：2026-01）';
  assert.deepEqual(toasts(), [no]); assert.equal($('#modal-root .modal'), dialog); assert.equal(notice(), '');

  const h = holdNext(state, POSTS.month, true);
  wrongMonth(); await h.seen;
  $('#modal-root .x-close').click(); await openRecords();
  assertLocked(/^前一個改動還在等結果/);
  h.release(); await settle();
  assert.deepEqual(toasts(), [no, no]); assert.equal(notice(), ''); assert.deepEqual(records(), BEFORE);
  await press('month'); await settle();
  assertFresh('month');
});

test('匯入紀錄｜連按兩下：只認後一次。先按的先回來不開窗；後按的失敗了，先按的晚到也不開窗', async () => {
  let state = await fresh(), first = holdNext(state, LIST);
  $('#stmtBatches').click(); await first.seen;
  const second = holdNext(state, LIST);
  $('#stmtBatches').click(); await second.seen;
  first.release(); await settle();
  assert.equal(windowTitle(), '', '先按的那一次已經不算數');
  second.release(); await settle();
  assert.equal(windowTitle(), '匯入紀錄'); assert.deepEqual(toasts(), []);

  state = await fresh(); first = holdNext(state, LIST);
  $('#stmtBatches').click(); await first.seen;
  state.fail = LIST;
  $('#stmtBatches').click(); await settle();
  assert.deepEqual(toasts(), ['讀取匯入紀錄失敗：合成的失敗']);
  first.release(); await settle();
  assert.equal(windowTitle(), '', '後一次已經說失敗了，不可以再跳出一個窗');
});

test('匯入紀錄｜換頁又回來、重開匯入紀錄：前一頁送出的改動一有結果，這一窗與列表照樣換成新的', async () => {
  const state = await fresh(), h = await sendAndHold(state, 'delete', true);
  $('#modal-root .x-close').click();
  await go('#cards'); await go('#transactions');
  await openRecords();
  assertLocked(/^前一個改動還在等結果/);
  h.release(); await settle();
  assertFresh('delete'); assert.equal(posts(state), 1);
  assert.deepEqual(toasts(), [], '送出時的那一頁已經離開，不在這裡報它的結果');
});
