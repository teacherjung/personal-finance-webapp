// @ts-check
// 背景重畫前後，焦點、游標與打到一半的字放回去（public/modules/hold-place.js）。
// 接在哪幾頁、哪幾個視窗，由 test/day-refresh-ui.test.js 守。守不到：真瀏覽器裡數字格的游標（jsdom 沒有真的打字）。
/* global document */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { findMarked, holdPlace, markOf } from '../public/modules/hold-place.js';

const { window: win } = new JSDOM('<main id="view" tabindex="-1"></main><aside></aside>');
for (const name of ['document', 'Event']) Object.defineProperty(globalThis, name, { value: /** @type {any} */ (win)[name], configurable: true });
const page = /** @type {HTMLElement} */ (document.querySelector('main')), aside = /** @type {HTMLElement} */ (document.querySelector('aside'));
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const type = (/** @type {string} */ sel, /** @type {string} */ value) => { el(sel).value = value; return el(sel); };
/** 換成一模一樣的新內容，或換成 next。 @param {() => void} hold @param {string} [next] */
const swap = (hold, next = page.innerHTML) => { page.innerHTML = next; assert.ok(document.activeElement === document.body, '前提：換掉之後焦點就不見了'); hold(); };
beforeEach(() => { /** @type {any} */ (document.activeElement).blur(); aside.innerHTML = '<button id="outside">外面</button>'; });

test('焦點放回同一顆：靠 id、說明或 data- 認；一樣的有好幾顆就照第幾顆，少了就到最後一顆', () => {
  const links = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => `<a href="#a" data-go>第 ${i} 個</a>`).join('');
  for (const [sel, next, lands] of [['#one', undefined, '#one'], ['[aria-label="關閉"]', undefined, '[aria-label="關閉"]'], ['[data-ov="net"]', undefined, '[data-ov="net"]'],
    ['a:nth-of-type(2)', undefined, 'a:nth-of-type(2)'], ['a:nth-of-type(3)', links(2), 'a:nth-of-type(2)']]) {
    page.innerHTML = `<button id="one">一</button><button aria-label="關閉">×</button><button data-ov="assets">總資產</button><button data-ov="net">淨資產</button>${links(3)}`;
    el(String(sel)).focus();
    swap(holdPlace(page), next);
    assert.ok(document.activeElement === el(String(lands)), String(sel));
  }
});

test('認不出來、不見了、或他自己點了別的地方，就不動焦點', () => {
  page.innerHTML = '<button>沒有記號</button><button id="gone">不見</button>';
  el('button').focus();
  swap(holdPlace(page));
  assert.ok(document.activeElement === document.body, '沒有記號的認不出來');
  el('#gone').focus();
  swap(holdPlace(page), '<button id="other">別的</button>');
  assert.ok(document.activeElement === document.body, '那一顆沒有了');
  el('#other').focus();
  const hold = holdPlace(page);
  page.innerHTML = '<button id="other">別的</button>';
  el('#outside').focus();
  hold();
  assert.ok(document.activeElement === el('#outside'), '他已經點了別的地方，不搶回來');
  const away = holdPlace(page);
  aside.innerHTML = '';
  swap(away, '<button id="outside">同名的</button>');
  assert.ok(document.activeElement === document.body, '本來就不在這一塊裡：不可以換進來');
  page.focus();
  holdPlace(page)();
  assert.ok(document.activeElement === page, '停在整塊上的照舊');
});

test('打到一半的字和游標留著，旁邊跟著算的也重算；沒動過的照新的，拉桿不動，不見的那一格就算了', () => {
  const html = (/** @type {string} */ old) => `<input id="note" value=""><input id="same" value="${old}"><input id="slide" type="range" min="0" max="${old}" value="0"><input value="沒有 id"><output></output>`;
  page.innerHTML = `<input id="gone">${html('7')}`;
  type('#gone', '不見的'); type('#note', '等除息後再看'); type('#slide', '5'); type('input:not([id])', '打到一半');
  el('#note').focus();
  el('#note').setSelectionRange(1, 3);
  page.oninput = e => { el('output').textContent += `${/** @type {any} */ (e.target).id}；`; };
  swap(holdPlace(page), html('70'));
  assert.deepEqual([el('#note').value, el('#note').selectionStart, el('#note').selectionEnd], ['等除息後再看', 1, 3]);
  assert.deepEqual([el('#same').value, el('#slide').value, el('input:not([id])').value], ['70', '0', '沒有 id'], '他沒改過的照新的；拉桿由它自己的畫面算');
  assert.equal(el('output').textContent, 'note；', '有放回去的那一格才通知');
});

test('數字格的游標放在最後面，接著打的數字才會接在後面；格子還是數字格', () => {
  const html = '<input id="cash" type="number" value="12">';
  page.innerHTML = html;
  el('#cash').focus();
  const hold = holdPlace(page);
  page.innerHTML = html;
  /** @type {any[]} */
  const set = [], cash = el('#cash'), { setSelectionRange } = cash;
  cash.setSelectionRange = function (/** @type {number} */ from, /** @type {number} */ to) { set.push([cash.type, from, to]); setSelectionRange.call(cash, from, to); };
  hold();
  assert.deepEqual([document.activeElement === cash, set, cash.type, cash.value], [true, [['text', 2, 2]], 'number', '12']);
});

test('記號：標籤也算，順序照原來的；空的、找不到都回空的', () => {
  page.innerHTML = '<a data-k="1">一</a><button data-k="1">二</button>';
  assert.notEqual(markOf(el('a')), markOf(el('button')));
  assert.ok(findMarked(page, markOf(el('button'))) === el('button'));
  assert.deepEqual([markOf(null), findMarked(page, ''), findMarked(page, 'A\ndata-k=2')], ['', undefined, undefined]);
});
