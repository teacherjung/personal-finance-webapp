// public/modules/select-arrow.js：單選下拉包上圖示箭頭。樣子（電腦版才顯示、離右邊多遠）由 test/shared-style.test.js 守，這裡只守包的動作。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { wrapSelects, watchSelects } from '../public/modules/select-arrow.js';
import { icon } from '../public/modules/icons.js';

const page = body => new JSDOM(`<main>${body}</main>`).window.document;
const arrowOf = sel => sel.parentElement?.matches('.sel') ? sel.parentElement.querySelector(':scope > .sel-arrow') : null;

test('單選下拉包進 .sel、後面放圖示庫的 chevron-down 18px（螢幕閱讀器不唸）；多選、多列、已有箭頭的包裝不包', () => {
  const doc = page(`<label>帳戶 <select id="one"><option>A</option></select></label>
    <select id="multi" multiple></select><select id="rows" size="3"></select><select id="sized" size="1"></select>
    <div class="cashflow-select"><select id="own"></select><span class="cashflow-select-arrow"></span></div>`);
  wrapSelects(doc);
  for (const id of ['one', 'sized']) {
    const sel = doc.getElementById(id), arrow = arrowOf(sel);
    assert.ok(arrow, `#${id} 要包起來`);
    assert.equal(arrow.getAttribute('aria-hidden'), 'true', '箭頭只是裝飾');
    assert.equal(arrow.innerHTML, JSDOM.fragment(icon('chevron-down', 18)).firstElementChild.outerHTML, '箭頭跟信用卡費頁的年、月下拉是同一個圖示');
    assert.deepEqual([...sel.parentElement.children].map(el => el.className || el.id), [id, 'sel-arrow'], '包裝裡只有下拉與箭頭，下拉在前');
  }
  assert.ok(doc.getElementById('one').closest('label'), '包在 label 裡的下拉還在 label 裡');
  for (const id of ['multi', 'rows', 'own']) assert.ok(!doc.getElementById(id).closest('.sel'), `#${id} 不包`);
  assert.equal(doc.querySelectorAll('.cashflow-select-arrow, .sel-arrow').length, 3, '已有箭頭的包裝不會多一個');
});

test('包第二次不會再包一層；下拉原本的值、事件與 id 都在', () => {
  const doc = page('<select id="pick"><option value="a">A</option><option value="b">B</option></select>');
  const sel = doc.getElementById('pick');
  sel.value = 'b';
  let changed = 0;
  sel.addEventListener('change', () => { changed += 1; });
  wrapSelects(doc);
  wrapSelects(doc);
  wrapSelects(sel);
  assert.equal(doc.querySelectorAll('.sel').length, 1);
  assert.equal(doc.querySelectorAll('.sel-arrow').length, 1);
  assert.equal(doc.getElementById('pick'), sel, '還是同一個元素');
  assert.equal(sel.value, 'b');
  sel.dispatchEvent(new doc.defaultView.Event('change'));
  assert.equal(changed, 1);
});

test('包的時候下拉正拿著焦點：焦點留在它身上（有 moveBefore 用它搬，沒有就搬完聚焦回去）', () => {
  for (const withMove of [false, true]) {
    const doc = page('<button id="before">前</button><select id="pick"><option>A</option></select>');
    const sel = doc.getElementById('pick'), view = doc.defaultView;
    const moved = [];
    if (withMove) {
      // jsdom 沒有 moveBefore：補一個跟瀏覽器一樣「搬了焦點還在」的版本，確認有的時候走它
      view.Element.prototype.moveBefore = function (node, child) {
        moved.push(node.id);
        const had = doc.activeElement === node;
        this.insertBefore(node, child);
        if (had) node.focus();
      };
    }
    sel.focus();
    assert.equal(doc.activeElement, sel);
    wrapSelects(doc);
    assert.ok(sel.closest('.sel'), withMove ? '有 moveBefore 時包好' : '沒有 moveBefore 時包好');
    assert.equal(doc.activeElement, sel, withMove ? '有 moveBefore：焦點還在下拉上' : '沒有 moveBefore：焦點還在下拉上');
    assert.deepEqual(moved, withMove ? ['pick'] : []);
  }
});

test('觀察者：之後才加進來的下拉也包（整頁重畫、彈窗、局部重畫），同一個包裝裡換掉的下拉不再多包一層', async () => {
  const doc = page('<div id="host"><select id="first"></select></div>');
  const observer = watchSelects(doc.body);
  try {
    assert.ok(arrowOf(doc.getElementById('first')), '開始觀察時已經在頁面上的先包');
    const host = doc.getElementById('host');
    host.insertAdjacentHTML('beforeend', '<div class="modal"><form><select id="later"></select><select id="many" multiple></select></form></div>');
    const lone = doc.createElement('select');
    lone.id = 'lone';
    host.append(lone);
    await Promise.resolve();
    assert.ok(arrowOf(doc.getElementById('later')), '一段 HTML 裡的下拉');
    assert.ok(arrowOf(lone), '直接加進來的下拉');
    assert.ok(!doc.getElementById('many').closest('.sel'), '多選的不包');
    const replacement = doc.createElement('select');
    lone.replaceWith(replacement);
    await Promise.resolve();
    assert.equal(replacement.parentElement.className, 'sel');
    assert.equal(replacement.parentElement.parentElement, host, '換掉的下拉留在原本的包裝裡，不再多一層');
    assert.equal(doc.querySelectorAll('.sel-arrow').length, 3);
  } finally {
    observer.disconnect();
  }
});

test('頁面一開就觀察整個 body，在第一次畫頁面之前', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  assert.match(app, /import \{ watchSelects \} from '\.\/modules\/select-arrow\.js';/);
  const watch = app.search(/^watchSelects\(document\.body\);$/m), first = app.search(/^router\(\);$/m);
  assert.ok(watch >= 0 && first >= 0 && watch < first, 'watchSelects(document.body) 要寫在最上層、在第一次 router() 之前');
});

test('加進來又馬上被拿掉的下拉不包、也不丟錯；同一批後面真正掛上去的照包（瀏覽器原生 moveBefore 對沒掛在頁面上的節點會丟錯）', async () => {
  const doc = page('<div id="host"></div>');
  const view = doc.defaultView;
  // 照瀏覽器的規格：要搬的節點或目的地沒掛在頁面上就丟 HierarchyRequestError
  view.Element.prototype.moveBefore = function (node, child) {
    if (!this.isConnected || !node.isConnected) throw new view.DOMException('not connected', 'HierarchyRequestError');
    this.insertBefore(node, child);
  };
  const loose = doc.createElement('select');
  assert.doesNotThrow(() => wrapSelects(loose), '直接拿沒掛上去的下拉來包也不丟錯');
  assert.equal(loose.parentElement, null, '沒掛上去的不包');
  const observer = watchSelects(doc.body);
  try {
    const host = doc.getElementById('host');
    host.insertAdjacentHTML('beforeend', '<div id="gone"><select id="brief"></select></div>');
    doc.getElementById('gone').remove();
    host.insertAdjacentHTML('beforeend', '<select id="stays"></select>');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.ok(arrowOf(doc.getElementById('stays')), '同一批後面真正掛上去的下拉照包');
  } finally { observer.disconnect(); delete view.Element.prototype.moveBefore; }
});
