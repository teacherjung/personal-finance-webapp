// @ts-check
// 背景重畫前後，焦點、游標、打到一半的字、展開的那幾塊與捲到哪裡放回去（public/modules/hold-place.js）。
// 接在哪幾頁、哪幾個視窗，由 test/day-refresh-ui.test.js 守。守不到：真瀏覽器裡數字格的游標、真的輸入法（jsdom 沒有真的打字）、真的捲動。
/* global document */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { findMarked, holdLate, holdPage, holdPlace, markOf, pageDraws, swap as put, typedOut, watchTyping } from '../public/modules/hold-place.js';

const { window: win } = new JSDOM('<main id="view" tabindex="-1"></main><aside></aside>');
for (const name of ['document', 'Event']) Object.defineProperty(globalThis, name, { value: /** @type {any} */ (win)[name], configurable: true });
const page = /** @type {HTMLElement} */ (document.querySelector('main')), aside = /** @type {HTMLElement} */ (document.querySelector('aside'));
const el = (/** @type {string} */ sel) => /** @type {any} */ (document.querySelector(sel));
const type = (/** @type {string} */ sel, /** @type {string} */ value) => { el(sel).value = value; return el(sel); };
/** 換成一模一樣的新內容，或換成 next。 @param {() => void} hold @param {string} [next] */
const swap = (hold, next = page.innerHTML) => { page.innerHTML = next; assert.ok(document.activeElement === document.body, '前提：換掉之後焦點就不見了'); hold(); };
beforeEach(() => { /** @type {any} */ (document.activeElement).blur(); aside.innerHTML = '<button id="outside">外面</button>'; });

test('焦點放回同一顆：靠 id、說明、data- 或連到哪裡認；說明裡的數字變了也認得；一樣的有好幾顆就照第幾顆，少了就到最後一顆', () => {
  const links = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => `<a href="#a" data-go>第 ${i} 個</a>`).join('');
  const row = (/** @type {number} */ pct) => `<button data-row="股票" aria-label="股票：實際 ${pct}%">股票</button><a href="#cards">查看帳單</a>`;
  for (const sel of ['[data-row]', '[href="#cards"]']) {
    page.innerHTML = row(56);
    el(sel).focus();
    swap(holdPlace(page), row(57));
    assert.ok(document.activeElement === el(sel), sel);
  }
  for (const [sel, next, lands] of [['#one', undefined, '#one'], ['[aria-label="關閉"]', undefined, '[aria-label="關閉"]'], ['[data-ov="net"]', undefined, '[data-ov="net"]'],
    ['a:nth-of-type(2)', undefined, 'a:nth-of-type(2)'], ['a:nth-of-type(3)', links(2), 'a:nth-of-type(2)']]) {
    page.innerHTML = `<button id="one">一</button><button aria-label="關閉">×</button><button data-ov="assets">總資產</button><button data-ov="net">淨資產</button>${links(3)}`;
    el(String(sel)).focus();
    swap(holdPlace(page), next);
    assert.ok(document.activeElement === el(String(lands)), String(sel));
  }
});

test('展開、收起的和捲到哪裡都照舊；焦點停在可以展開的那一行，靠它外面那一塊認；放回焦點時不捲動', () => {
  const html = '<details data-ph="a" open><summary>甲</summary></details><details data-ph="b"><summary>乙</summary></details><details><summary>沒有記號</summary></details><div class="tbl"></div><div class="tbl wide"></div><div class="tbl wide"></div>';
  page.innerHTML = html;
  const folds = () => [...page.querySelectorAll('details')].map(each => each.open), boxes = () => [...page.querySelectorAll('.tbl')].map(each => [each.scrollLeft, each.scrollTop]);
  for (const [i, open] of [false, true, true].entries()) page.querySelectorAll('details')[i].open = open;
  Object.assign(page.querySelectorAll('.tbl')[2], { scrollLeft: 70, scrollTop: 7 });
  el('[data-ph="b"] summary').focus();
  assert.ok(document.activeElement === el('[data-ph="b"] summary'), '前提：停得上去');
  const hold = holdPlace(page), { focus } = win.HTMLElement.prototype, /** @type {any[]} */ how = [];
  /** @type {any} */ (win).HTMLElement.prototype.focus = function (/** @type {any} */ opts) { how.push(opts); focus.call(this, opts); };
  try { swap(hold, html); } finally { win.HTMLElement.prototype.focus = focus; }
  assert.deepEqual([folds(), boxes()], [[false, true, false], [[0, 0], [0, 0], [70, 7]]], '沒有記號的那一塊認不出來，照新的');
  assert.ok(document.activeElement === el('[data-ph="b"] summary'));
  assert.deepEqual(how, [{ preventScroll: true }]);
});

test('展開、收起改回來的時候，上面變高或變矮，瀏覽器會自己跟著捲一段：捲回他原來看的地方', () => {
  const html = '<details data-ph="a" open></details>', { documentElement: whole } = document;
  page.innerHTML = html;
  el('details').open = false;
  whole.scrollTop = 700;
  const hold = holdPage(page), { get, set } = /** @type {any} */ (Object.getOwnPropertyDescriptor(win.HTMLDetailsElement.prototype, 'open'));
  page.innerHTML = html;
  Object.defineProperty(el('details'), 'open', { get, set(/** @type {boolean} */ open) { set.call(this, open); whole.scrollTop = 519; } });
  hold();
  assert.deepEqual([el('details').open, whole.scrollTop], [false, 700]);
});

test('換掉整頁的那一刻變矮，瀏覽器會先往上捲：捲回的是換掉之前的地方，焦點也照樣放回去', () => {
  const { documentElement: whole } = document;
  page.innerHTML = '<button id="one">一</button>';
  el('#one').focus();
  whole.scrollTop = 2300;
  const hold = holdPage(page);
  page.innerHTML = '<button id="one">一</button>';
  whole.scrollTop = 849;
  hold();
  assert.deepEqual([whole.scrollTop, document.activeElement === el('#one')], [2300, true]);
});

test('只換一塊的不碰整頁捲到哪裡：那一塊在他看的地方上面、又變高了，瀏覽器會自己跟著捲', () => {
  const { documentElement: whole } = document, { get, set } = /** @type {any} */ (Object.getOwnPropertyDescriptor(win.Element.prototype, 'scrollTop'));
  /** @type {number[]} */ const wrote = [];
  Object.defineProperty(whole, 'scrollTop', { configurable: true, get, set(/** @type {number} */ y) { wrote.push(y); set.call(this, y); } });
  try { put(page, '<p>變高了</p>'); holdPlace(page)(); } finally { delete (/** @type {any} */ (whole)).scrollTop; }
  assert.deepEqual([page.textContent, wrote], ['變高了', []]);
});

test('比頁面晚到的那幾塊先擺舊的：還是原來那一塊，接好的東西都在；舊的那一頁沒有、或新的這一頁沒有的，就不動', () => {
  page.innerHTML = '<div id="fees">舊的</div><div id="gone">不見的</div>';
  const [fees] = page.children, put = holdLate(page, '#fees', '#gone', '#new');
  page.innerHTML = '<p>別的</p><div id="fees">讀取中</div><div id="new">新的</div>';
  put();
  assert.deepEqual([page.children[1] === fees, page.textContent], [true, '別的舊的新的']);
});

test('注音打到一半，等他選好字、字也放進格子裡了才放行；沒有在打、打的在別的地方、或他已經離開那一格，都不用等', async () => {
  watchTyping(document);
  page.innerHTML = '<input id="note"><input id="other">'; aside.innerHTML = '<input id="far">';
  const compose = (/** @type {string} */ type) => el('#note').dispatchEvent(new Event(type, { bubbles: true }));
  /** 放行的時候格子裡是什麼；還沒放行就是 null。 @param {HTMLElement} root */
  const wait = root => { const seen = { /** @type {string|null} */ value: null }; typedOut(root).then(() => { seen.value = el('#note').value; }); return seen; };
  const soon = () => new Promise(r => setTimeout(r, 5));
  const free = wait(page);
  await soon();
  el('#note').focus(); compose('compositionstart'); el('#note').value = 'ㄔㄨˊ';
  const typing = wait(page), away = wait(aside);
  await soon();
  assert.deepEqual([free.value, typing.value, away.value], ['', null, 'ㄔㄨˊ']);
  compose('compositionend');
  await null; await null;
  el('#note').value = '除息';   // 有的瀏覽器先說選好了，字晚一點才放進去
  await soon();
  assert.equal(typing.value, '除息');
  compose('compositionstart');
  el('#other').focus();
  const left = wait(page);
  await soon();
  assert.equal(left.value, '除息');
  compose('compositionend');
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

test('好幾次畫同時在路上：他的那一次一開始，比它早的就不算；只是數字換新的，畫上去了才讓比它早的不算，沒畫成就像沒有這一次', () => {
  const draws = pageDraws(), first = draws(false), says = (/** @type {any[]} */ ...list) => list.map(each => [each.counts(), each.shown()]);
  assert.deepEqual([says(first), first.show(), says(first)], [[[true, false]], false, [[false, true]]]);
  const early = draws(true), his = draws(false), newer = draws(true);
  assert.deepEqual(says(first, early, his, newer), [[false, true], [false, false], [true, false], [true, false]], '畫面上的還是第一次畫的');
  assert.equal(newer.show(), true, '他的還沒畫上去，是代替它的');
  assert.deepEqual(says(first, early, his, newer), [[false, false], [false, false], [false, false], [false, true]]);
  const last = draws(true), again = draws(false);
  assert.deepEqual([says(last, again, pageDraws()(true)), again.show(), draws(true).show()], [[[false, false], [true, false], [true, false]], false, false], '別頁的另外算；他的已經畫上去了，後面的就不是代替它');
});
