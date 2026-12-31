// @ts-check
// 共用表單 openForm 的數字欄：原本的值帶小數時，改成整數（例如把餘額改成 0）要送得出去。
//
// 為什麼要這支：瀏覽器把沒寫的 step 當成 1，而且從欄位原本的值起算；原值是 x.37 時 0 不在格點上，
// 表單根本不會發出 submit（William 12/17 在銀行帳戶頁改餘額時碰到）。
// 本檔用 JSDOM 載入真的 public/app.js，再呼叫 form.requestSubmit()：JSDOM 跟瀏覽器一樣先檢查欄位，
// 不合格就不發 submit，所以 onSubmit 有沒有收到值就是答案。每題開頭先用一個沒寫 step 的對照欄位，
// 證明這個環境真的會擋（不然考題永遠綠）。
// 反方向也要守：只收整數的欄位（卡片的結帳日、繳款日）要自己給 step 1，不可跟著變成小數也收
// （Codex #782 r1：繳款日 20.5 存得進去，付款時間軸卻認不得、整張卡消失）——「卡片的結帳日與繳款日」那題開的是真的卡片表單。
// 本檔不守：有給 step 的欄位在原值比 step 更細時的同類問題（portfolio-forms.js 那幾欄，待辦 FIN-122）；
// 也不驗真瀏覽器跳出來的提示框長相。
/* global document */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

/** @type {any} */
let app;
async function bootApp() {
  if (app) return app;
  const dom = new JSDOM(`<!doctype html><html><body>
    <nav id="nav"><a href="#dashboard" data-route="dashboard">總覽</a></nav>
    <button id="snapshotBtn"></button>
    <main id="view"></main><div id="modal-root"></div><div id="toast-root"></div>
  </body></html>`, { url: 'http://localhost/#dashboard', pretendToBeVisual: true });
  const win = dom.window;
  const set = (key, value) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  for (const key of ['document', 'window', 'location', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event',
    'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'MutationObserver', 'requestAnimationFrame', 'getComputedStyle']) {
    set(key, win[key]);
  }
  set('fetch', async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  app = await import('../public/app.js');
  await app.bootSettled;
  await new Promise(resolve => setTimeout(resolve, 0));
  return app;
}

/** 對照：同一個 JSDOM 裡，沒寫 step、原值帶小數的數字欄改成 0 必須被判不合格。 */
function assertEnvironmentRejectsOffGrid() {
  const form = document.createElement('form');
  form.innerHTML = '<input type="number" value="1234.37">';
  const input = /** @type {HTMLInputElement} */ (form.querySelector('input'));
  input.value = '0';
  assert.equal(input.checkValidity(), false, '對照：這個環境要跟瀏覽器一樣擋下不在格點上的值，不然以下的題測不到東西');
}

/**
 * 開一張真的 openForm、改欄位、照瀏覽器的方式送出；回傳 onSubmit 收到的值（沒送出＝null）。
 * @param {any[]} fields @param {Record<string, any>} values @param {Record<string, string>} edits
 */
async function openEditSubmit(fields, values, edits) {
  const a = await bootApp();
  /** @type {Record<string, any>|null} */
  let got = null;
  a.openForm({ title: '數字欄', fields, values, onSubmit: async (/** @type {Record<string, any>} */ out) => { got = out; } });
  await Promise.resolve();
  for (const [key, value] of Object.entries(edits)) {
    /** @type {HTMLInputElement} */ (document.querySelector('#f_' + key)).value = value;
  }
  /** @type {HTMLFormElement} */ (document.querySelector('#modalForm')).requestSubmit();
  await new Promise(resolve => setTimeout(resolve, 0));
  // 沒送出時窗還開著：關掉，下一題才是乾淨的開窗
  /** @type {HTMLElement|null} */ (document.querySelector('#modal-root .x-close'))?.click();
  return got;
}

test('欄位小字｜畫在欄位下方，文字會跳脫；沒給小字就沒有那一行', async () => {
  const a = await bootApp();
  a.openForm({ title: '小字', fields: [{ key: 'country', label: '國家', type: 'text', note: '選<b>主要</b>做生意的國家' }, { key: 'plain', label: '說明', type: 'text' }], values: {}, onSubmit: async () => {} });
  const notes = [...document.querySelectorAll('#modalForm .field-note')];
  assert.deepEqual(notes.map(n => n.textContent), ['選<b>主要</b>做生意的國家']);
  assert.ok(notes[0].parentElement?.querySelector('#f_country'), '小字要跟它說明的欄位在同一格');
  /** @type {HTMLElement|null} */ (document.querySelector('#modal-root .x-close'))?.click();
});

test('只送改過的格子（onlyChanged）｜跟帳本裡的比：開窗的時候程式先幫他填的，帳本裡沒有，也要送；沒有給的窗照樣整張送', async () => {
  const a = await bootApp();
  for (const [onlyChanged, want] of /** @type {[boolean|undefined, any][]} */ ([[true, { name: '乙', place: '幫他填的' }], [undefined, { name: '乙', place: '幫他填的', amount: 7, note: '' }]])) {
    /** @type {any} */ let got = null;
    a.openForm({
      title: '改過的', onlyChanged, values: { name: '甲', amount: 7 },
      fields: [{ key: 'name', label: '名稱' }, { key: 'place', label: '地方' }, { key: 'amount', label: '金額', type: 'number' }, { key: 'note', label: '備註' }],
      onMount: (/** @type {HTMLElement} */ root) => { /** @type {HTMLInputElement} */ (root.querySelector('#f_place')).value = '幫他填的'; },
      onSubmit: async (/** @type {any} */ out) => { got = out; },
    });
    await Promise.resolve();
    /** @type {HTMLInputElement} */ (document.querySelector('#f_name')).value = '乙';
    /** @type {HTMLFormElement} */ (document.querySelector('#modalForm')).requestSubmit();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(got, want);
  }
});

test('只送改過的格子（onlyChanged）｜必填的照樣整張檢查：帳本裡本來就空著、他沒有動的，也擋下來；帳本裡沒有的數字、勾選，沒動就不送，存壞的照窗上補好', async () => {
  const a = await bootApp();
  for (const [values, want] of /** @type {[any, any][]} */ ([
    [{ name: '', amount: 7 }, null], [{ amount: 7 }, null],
    [{ name: '甲' }, {}], [{ name: '甲', amount: null }, {}], [{ name: '甲', amount: 7 }, {}], [{ name: '甲', amount: 7, flag: null }, {}], [{ name: '甲', amount: 7, flag: 'false' }, { flag: false }], [{ name: '甲', amount: 7, flag: true }, {}],
  ])) {
    /** @type {any} */ let got = null;
    a.openForm({ title: '沒有動', onlyChanged: true, values, fields: [{ key: 'name', label: '名稱', required: true }, { key: 'amount', label: '金額', type: 'number' }, { key: 'flag', label: '勾選', type: 'checkbox' }], onSubmit: async (/** @type {any} */ out) => { got = out; } });
    await Promise.resolve();
    /** @type {HTMLFormElement} */ (document.querySelector('#modalForm')).requestSubmit();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual([got, document.querySelectorAll('#modalForm').length], [want, want ? 0 : 1], JSON.stringify(values));
    /** @type {HTMLElement|null} */ (document.querySelector('#modal-root .x-close'))?.click();
  }
});

const BALANCE = { key: 'balance', label: '目前餘額（原幣，負債請填負數）', type: 'number', required: true };

test('數字欄｜原本的餘額帶小數，改成 0 送得出去，收到的是數字 0', async () => {
  await bootApp();
  assertEnvironmentRejectsOffGrid();
  const got = await openEditSubmit([BALANCE], { balance: 1234.37 }, { balance: '0' });
  assert.deepEqual(got, { balance: 0 }, '原值 1234.37 改成 0 要能存（沒給 step 的數字欄不可被瀏覽器擋下）');
});

test('數字欄｜負數、比原值更細的小數、從整數改成小數，都送得出去', async () => {
  await bootApp();
  assertEnvironmentRejectsOffGrid();
  assert.deepEqual(await openEditSubmit([BALANCE], { balance: -1500.5 }, { balance: '-2000.125' }), { balance: -2000.125 });
  assert.deepEqual(await openEditSubmit([BALANCE], { balance: 100 }, { balance: '12.345' }), { balance: 12.345 });
  assert.deepEqual(await openEditSubmit([BALANCE], {}, { balance: '0.01' }), { balance: 0.01 }, '新建（沒有原值）也照收');
});

test('數字欄｜有給 step 的照給的值；不是數字欄的不加 step', async () => {
  const a = await bootApp();
  a.openForm({
    title: '屬性',
    fields: [
      { key: 'price', label: '現價', type: 'number', step: '0.01' },
      { key: 'qty', label: '股數', type: 'number' },
      { key: 'name', label: '名稱' },
    ],
    values: { price: 12.5, qty: 3.25, name: '甲' },
    onSubmit: async () => {},
  });
  await Promise.resolve();
  const stepOf = (/** @type {string} */ key) => document.querySelector('#f_' + key)?.getAttribute('step') ?? null;
  assert.equal(stepOf('price'), '0.01', '有給 step 的欄位照它給的值（同類風險見待辦 FIN-122）');
  assert.equal(stepOf('qty'), 'any', '沒給 step 的數字欄寫 any');
  assert.equal(stepOf('name'), null, '文字欄不加 step');
  /** @type {HTMLElement|null} */ (document.querySelector('#modal-root .x-close'))?.click();
});

test('數字欄｜卡片的結帳日與繳款日仍只收整數：小數日號送不出去、整數照存（開的是真的卡片表單）', async () => {
  const a = await bootApp();
  assertEnvironmentRejectsOffGrid();
  const card = { id: 'c1', type: 'credit', name: '合成卡', statementDay: 5, dueDay: 20 };
  /** @type {any[]} */
  const puts = [];
  const json = (/** @type {any} */ data) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (/** @type {any} */ url, /** @type {any} */ init = {}) => {
    const u = String(url);
    if (String(init.method || 'GET').toUpperCase() === 'PUT') { const body = JSON.parse(init.body); puts.push({ url: u, body }); return json({ ...card, ...body }); }
    if (/\/api\/cards$/.test(u)) return json([card]);
    return json({});
  } });
  globalThis.window.history.replaceState(null, '', '#cards');
  await a.router();
  await new Promise(resolve => setTimeout(resolve, 30));
  const editAndSubmit = async (/** @type {string} */ key, /** @type {string} */ value) => {
    /** @type {HTMLElement} */ (document.querySelector('[data-edit="c1"]')).click();
    await Promise.resolve();
    const input = /** @type {HTMLInputElement} */ (document.querySelector('#f_' + key));
    assert.ok(input, '找不到卡片表單的欄位 ' + key);
    input.value = value;
    /** @type {HTMLFormElement} */ (document.querySelector('#modalForm')).requestSubmit();
    await new Promise(resolve => setTimeout(resolve, 30));
    /** @type {HTMLElement|null} */ (document.querySelector('#modal-root .x-close'))?.click();
  };
  await editAndSubmit('dueDay', '20.5');
  await editAndSubmit('statementDay', '5.5');
  assert.equal(puts.length, 0, '小數的繳款日、結帳日都不可送出去');
  await editAndSubmit('dueDay', '21');
  assert.equal(puts.length, 1, '對照：整數照存');
  assert.equal(puts[0].body.dueDay, 21);
});
