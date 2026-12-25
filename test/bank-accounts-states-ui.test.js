/* global document, location */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(ROOT, path), 'utf8');

function namedFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `找不到 ${name}`);
  const open = source.indexOf('{', start);
  let depth = 1;
  for (let i = open + 1; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  assert.fail(`${name} 缺少右大括號`);
}

function stateHelpers(source) {
  const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const icon = name => `<svg data-icon="${name}"></svg>`;
  const notice = Function('esc', 'icon', `${namedFunction(source, 'bankAccountNoticeHtml')}; return bankAccountNoticeHtml;`)(esc, icon);
  const error = Function('esc', 'icon', `${namedFunction(source, 'bankAccountLoadErrorHtml')}; return bankAccountLoadErrorHtml;`)(esc, icon);
  return { notice, error };
}

function assertStateBehavior(source) {
  const { notice, error } = stateHelpers(source);
  assert.equal(notice(''), '');
  const noticeHtml = notice('已新增 <帳戶>');
  assert.match(noticeHtml, /role="status"/);
  assert.match(noticeHtml, /aria-live="polite"/);
  assert.match(noticeHtml, /已新增 &lt;帳戶&gt;/);
  assert.doesNotMatch(noticeHtml, /已新增 <帳戶>/);

  const errorHtml = error('<script>alert(1)</script>');
  assert.match(errorHtml, /role="alert"/);
  assert.match(errorHtml, /data-icon="alert"/);
  assert.match(errorHtml, /id="retryBankAccounts"/);
  assert.match(errorHtml, /該操作可能已經成功；請先重新載入確認/, '讀取失敗時分不出剛才的寫入成功了沒，不可保證「沒有改到」');
  assert.match(errorHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(errorHtml, /<script>alert/);
}

function assertStateWiring(source) {
  assert.match(source, /const seq = currentRouteSeq\(\);\s*const notice = bankAccountNotice;\s*bankAccountNotice = '';\s*let db;\s*try \{/,
    '成功訊息必須在非同步重讀前取出並清空，切頁時不可殘留到下一輪');
  assert.match(source, /try \{\s*db = await api\('\/db'\);\s*\} catch \(error\) \{/);
  assert.match(source, /if \(seq !== currentRouteSeq\(\)\) return;\s*view\(\)\.innerHTML = bankAccountLoadErrorHtml/);
  assert.match(source, /byId\('retryBankAccounts'\)\.onclick = \(\) => renderBankAccounts\(\);/);
  assert.match(source, /const notice = bankAccountNotice;\s*bankAccountNotice = '';[\s\S]*bankAccountNoticeHtml\(notice\)/);
  assert.match(source, /function rerenderBankAccountsAfterSave\(seq, message\) \{\s*if \(seq !== currentRouteSeq\(\)\) return;/);
  assert.match(source, /onDone: \(\) => rerenderBankAccountsAfterSave\(seq, '銀行帳戶已新增'\)/);
  assert.match(source, /onDone: \(\) => rerenderBankAccountsAfterSave\(seq, '銀行帳戶資料已更新'\)/);
  assert.match(source, /class="bank-empty-actions"/);
  assert.match(source, /id="addBankAccEmpty"/);
  assert.match(source, /class="btn-ghost" href="#cashflow"/);
}

function assertStateCss(css) {
  assert.match(css, /\.bank-account-notice \{[^}]*background: var\(--accent-soft\);[^}]*border: 1px solid var\(--accent\);/);
  assert.match(css, /\.bank-account-error \{[^}]*min-height: 330px;[^}]*border: 2px solid var\(--frame\);/);
  assert.match(css, /\.bank-empty-actions \{[^}]*flex-wrap: wrap;/);
  assert.match(css, /@media \(max-width: 520px\) \{[\s\S]*\.bank-empty-actions \{[^}]*flex-direction: column;/);
  assert.doesNotMatch(css, /background:\s*var\(--(?:action|pos|pos-soft)\)/, '狀態容器不可把頁面染成綠色');
  assert.doesNotMatch(css, /var\(--panel\)/, '銀行帳戶專屬樣式不可引用未定義的色票');
}

test('銀行帳戶狀態：成功與錯誤訊息可辨識，外部錯誤文字一律消毒', () => {
  assertStateBehavior(read('public/modules/assets.js'));
});

test('銀行帳戶狀態：失敗可重試，空白狀態同時保留新增與匯入兩條路', () => {
  assertStateWiring(read('public/modules/assets.js'));
});

test('銀行帳戶狀態：暖米橘容器與手機單欄操作由專屬樣式擁有', () => {
  assertStateCss(read('public/bank-accounts.css'));
});

test('銀行帳戶狀態：拿掉消毒、重試接線或手機操作排列時考題會紅', () => {
  const source = read('public/modules/assets.js');
  const css = read('public/bank-accounts.css');
  assert.throws(() => assertStateBehavior(source.replace("esc(message || '無法連線')", "message || '無法連線'")));
  assert.throws(() => assertStateWiring(source.replace("byId('retryBankAccounts').onclick = () => renderBankAccounts();", '// retry removed')));
  assert.throws(() => assertStateWiring(source.replaceAll('href="#cashflow"', 'href="#dashboard"')));
  const earlyNoticeCapture = "const notice = bankAccountNotice;\n  bankAccountNotice = '';\n  let db;";
  assert.ok(source.includes(earlyNoticeCapture), '成功訊息時序突變目標必須存在');
  assert.throws(() => assertStateWiring(source.replace(earlyNoticeCapture, 'let db;')));
  const mobileStack = 'width: 100%; align-items: stretch; flex-direction: column;';
  assert.ok(css.includes(mobileStack), '手機操作排列突變目標必須存在');
  assert.throws(() => assertStateCss(css.replace(mobileStack, mobileStack.replace('column', 'row'))));
  const errorCodeSurface = 'background: var(--card-2); border: 1px solid var(--line);';
  assert.ok(css.includes(errorCodeSurface), '錯誤詳情色票突變目標必須存在');
  assert.throws(() => assertStateCss(css.replace(errorCodeSurface, errorCodeSurface.replace('--card-2', '--panel'))));
});

// ---- 真的按鉛筆、真的存檔：頁面在 jsdom 裡跑，存檔送到真的後端（帳本是暫存檔）。守不到：真瀏覽器的樣子 ----

const STORE = join(tmpdir(), `finance-test-bank-accounts-page-${process.pid}.db`);
const cleanups = [];
after(() => { for (const each of cleanups) each(); for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm']) rmSync(STORE + suf, { force: true }); });
/** 開 App 會自動跑的那幾步不送到後端（有的會連外抓報價） */
const BOOT = /^\/api\/(quotes|snapshot|backup|statement|etf-weights|accounts\/reconcile-names)/;
/** @type {any} */ let desk;
const $ = selector => document.querySelector(selector);
/** 把提示點掉：只從畫面拿掉的話，它的計時器還在，整支要多等好幾秒才結束 */
const hush = () => { for (const each of document.querySelectorAll('#toast-root .toast')) each.click(); };
/** 等到畫面變成那樣；等不到就說等什麼 @param {() => any} ready @param {string} what */
async function until(ready, what) {
  for (let i = 0; i < 400; i++) { if (ready()) return; await new Promise(r => setTimeout(r, 5)); }
  assert.fail(`等不到：${what}`);
}
/** 換一本帳本，走進銀行帳戶頁 @param {any[]} accounts */
async function openPage(accounts) {
  if (!desk) {
    process.env.STORE_FILE = STORE;   // 要在載入後端之前設好
    const repo = await import('../lib/repo.js'), server = (await import('../server.js')).app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`, send = globalThis.fetch, writes = [];
    const win = new JSDOM('<nav id="nav"></nav><button id="snapshotBtn"></button><main id="view"></main><div id="modal-root"></div><div id="toast-root"></div>', { url: `${base}/#insurance`, pretendToBeVisual: true }).window;
    win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    for (const name of ['window', 'document', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: win[name] });
    globalThis.fetch = async (path, init = {}) => {
      if (BOOT.test(path)) return new Response('{}');
      if ((init.method ?? 'GET') !== 'GET') writes.push(`${init.method} ${path}`);
      return send(base + path, init);
    };
    cleanups.push(() => { hush(); server.closeAllConnections(); server.close(); win.close(); globalThis.fetch = send; });
    desk = { ...repo, writes };
    await (await import('../public/app.js')).bootSettled;
  }
  $('#modal-root [data-cancel]')?.click();   // 上一題紅在半路，視窗還開著：不關掉，這一題也會跟著紅
  await desk.saveDb({ ...await desk.getDb(), accounts: structuredClone(accounts), transactions: [] });
  location.hash = '#insurance'; await until(() => $('#view h1') && !$('.bank-accounts-page'), '先離開這一頁');
  location.hash = '#bank'; await until(() => document.querySelectorAll('.bank-account-table [data-edit]').length === accounts.filter(each => each.type === 'cash').length, '帳戶清單');
  desk.writes.length = 0; hush();
}
const account = (id, name, more = {}) => ({ id, name, type: 'cash', class: '現金', currency: 'TWD', balance: 7, balanceAsOf: '2026-12-07', balanceSource: 'manual', ...more });
/** 不在這一頁、可是在同一份清單裡的房子 */
const house = id => account(id, '合成房產', { type: 'other', class: '房產', balance: 7000000 });
/** 按第幾列的鉛筆 @param {number} n */
const pencil = n => document.querySelectorAll('.bank-account-table [data-edit]')[n].click();
/** 在開著的視窗裡改名、按儲存 @param {string} name */
const rename = name => { $('#f_name').value = name; $('#modalForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); };
const saved = async () => (await desk.getDb()).accounts;

test('銀行帳戶｜鉛筆開的是它自己那一列：編號是數字的、跟另一個寫起來一樣的，都改得了名；不會變成新增，也不會改到別的帳戶', async () => {
  const before = JSON.parse(JSON.stringify([house(8), account(7, undefined, { balance: 907000 }), account('7', '文字的'), account(0, '零', { accountNo: '900100773301', bank: '台新' }), account('07', '零七'), account('a/b?c#d 100%', '有符號'), account('...', '三個點'), account('8', '跟房子的 8 只差型別')]));
  for (const [n, own] of before.slice(1).entries()) {
    await openPage(before);
    pencil(n);
    assert.deepEqual([$('#modal-root h2').textContent, $('#f_name').value, $('#f_balance').value], ['編輯帳戶', own.name ?? '', String(own.balance)], `第 ${n + 1} 列`);
    rename('薪轉'); await until(() => $('.bank-account-notice'), '存好的那一句');
    assert.deepEqual(await saved(), before.map(each => each === own ? { ...own, name: '薪轉' } : each), `第 ${n + 1} 列：只改它的名稱；編號、餘額、日期照原樣，帳戶沒有變多`);
    assert.deepEqual(desk.writes, [`PUT /api/accounts/${encodeURIComponent(own.id)}`]);
  }
});

test('銀行帳戶｜編號壞掉、或兩個帳戶用同一個：按鉛筆只說改不了，不開視窗，也不會開成新增', async () => {
  const broken = [undefined, null, '', '.', '..', true, ['a'], { a: 1 }].map(id => account(id, '壞的')), twins = [account('x', '甲'), account('x', '乙'), account(7, '丙'), account(7, '丁'), account('h', '跟房子同一個編號')];
  const all = JSON.parse(JSON.stringify([...broken, ...twins, house('h')]));
  await openPage(all);
  for (const [n, own] of all.slice(0, -1).entries()) {
    hush(); pencil(n);
    assert.deepEqual([$('#modal-root').children.length, $('#toast-root .err')?.textContent], [0, '這個帳戶的編號壞了，這裡改不了。請到「設定」匯入一份沒有壞的備份。'], `編號 ${JSON.stringify(own.id)}｜${own.name}`);
  }
  assert.deepEqual([desk.writes, await saved()], [[], all]);
});

test('銀行帳戶｜編輯窗開著的時候，那個編號換成別的帳戶：存不進去，說原因，打好的字還在', async () => {
  await openPage([account(7, '甲')]);
  pencil(0); assert.equal($('#f_name').value, '甲');
  const other = [account(7, '另一份備份的帳戶', { balance: 77 })];
  await desk.saveDb({ ...await desk.getDb(), accounts: structuredClone(other) });
  rename('薪轉'); await until(() => $('#toast-root').textContent, '說原因');
  assert.deepEqual([$('#toast-root .err')?.textContent, $('#f_name').value, await saved()], ['帳戶資料跟打開的時候不一樣，這次沒有存。請重新整理頁面，再改一次。', '薪轉', other]);
  // 程式發的編號（文字）不會換人用：開著的時候在別的分頁改過，照樣存得進去
  await openPage([account('mine', '甲')]);
  pencil(0); await desk.saveDb({ ...await desk.getDb(), accounts: [account('mine', '甲', { class: '別的分頁改的' })] });
  rename('薪轉'); await until(() => $('.bank-account-notice'), '存好的那一句');
  assert.equal((await saved())[0].name, '薪轉');
});
