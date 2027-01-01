import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addUp } from '../public/modules/money-math.js';
import { researchFormModel, researchSectionHtml } from '../public/modules/portfolio-research.js';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const formatPercent = (value, digits = 1) => `${(Number(value) || 0).toFixed(digits)}%`;
const formatters = { escapeHtml, formatPercent };

const holding = (overrides = {}) => ({
  symbol: 'AAPL', name: 'Apple', layer: 'stock', costTwd: 100, pnlTwd: 25,
  ...overrides
});

test('個股研究卡｜只顯示個股層，研究代號不分大小寫並保留原報酬口徑', () => {
  const html = researchSectionHtml([
    holding(),
    holding({ symbol: 'CSPX', name: 'Index', layer: 'core' })
  ], [{ symbol: 'aapl', thesis: '服務收入成長', metrics: '毛利率', risks: '估值過高' }], formatters);

  assert.match(html, /AAPL/);
  assert.match(html, /服務收入成長/);
  assert.match(html, /關鍵指標：.*毛利率/);
  assert.match(html, /風險：.*估值過高/);
  assert.match(html, />\+25\.0%<\/span>/);
  assert.doesNotMatch(html, /CSPX|Index/);
});

test('個股研究卡｜只列最近四筆檢查點，最新一筆排最前面且不改原陣列', () => {
  const checkpoints = Array.from({ length: 6 }, (_, index) => ({ date: `2026-0${index + 1}-01`, note: `note-${index + 1}` }));
  const before = structuredClone(checkpoints);
  const html = researchSectionHtml([holding()], [{ symbol: 'AAPL', thesis: '論點', checkpoints }], formatters);

  assert.ok(html.indexOf('note-6') < html.indexOf('note-5'));
  assert.match(html, /note-6/);
  assert.match(html, /note-3/);
  assert.doesNotMatch(html, /note-2|note-1/);
  assert.deepEqual(checkpoints, before);
});

test('個股研究卡｜空狀態與未寫論點提示維持原樣', () => {
  assert.match(researchSectionHtml([], [], formatters), /尚無個股研究卡/);
  const html = researchSectionHtml([holding({ pnlTwd: -10 })], [], formatters);
  assert.match(html, /還沒寫投資論點/);
  assert.match(html, /<span class="tag amber">-10\.0%<\/span>/);
  assert.match(html, /data-add-cp="AAPL"/);
});

test('個股研究卡｜同代號拆成多筆時只顯示一張卡並合併報酬', () => {
  const html = researchSectionHtml([
    holding({ costTwd: 100, pnlTwd: 10 }),
    holding({ symbol: ' aapl ', costTwd: 50, pnlTwd: 20 })
  ], [], formatters);

  assert.equal((html.match(/data-add-cp="AAPL"/g) || []).length, 1);
  assert.equal((html.match(/id="cp_AAPL"/g) || []).length, 1);
  assert.match(html, />\+20\.0%<\/span>/);
});

test('個股研究卡｜同代號拆成三筆，換個先後報酬率都一樣', () => {
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]], sum = (/** @type {number[]} */ values, /** @type {number[]} */ order) => order.reduce((total, i) => total + values[i], 0);
  for (const [pnl, cost] of [[[466.56, 177.42, 4_501.02], [70_000, 0, 0]], [[3_990, 0, 0], [2_024.06, 2_168.33, 15_807.61]]]) {
    assert.equal(new Set(orders.map(order => (sum(pnl, order) / sum(cost, order) * 100).toFixed(1))).size, 2, '前提：直接加，印出來的報酬率會差 0.1%');
    const shown = orders.map(order => researchSectionHtml(order.map(i => holding({ costTwd: cost[i], pnlTwd: pnl[i] })), [], formatters).match(/\+([\d.]+%)/)?.[1]);
    assert.deepEqual([new Set(shown).size, shown.includes(undefined)], [1, false], String(pnl));
  }
  const even = [9_000_004_999.999998, .000001, -9_000_004_999.999998, -.000001], turns = [[0, 1, 2, 3], [3, 0, 2, 1]];   // 剛好抵銷：賺的跟賠的，或買進跟放空的成本
  assert.ok(sum(even, turns[1]) < 0 && turns[1].reduce((total, i) => addUp([total, even[i]]), 0) < 0, '前提：直接加、或一次只加兩個，有的先後會變成賠');
  for (const turn of turns) for (const each of [(/** @type {number} */ i) => ({ costTwd: 7, pnlTwd: even[i] }), (/** @type {number} */ i) => ({ costTwd: even[i], pnlTwd: 7 })]) {
    assert.match(researchSectionHtml(turn.map(i => holding(each(i))), [], formatters), /tag green">\+0\.0%/, String(turn));
  }
});

test('個股研究卡｜所有使用者文字與資料屬性進 HTML 前都消毒', () => {
  const symbol = 'X" onmouseover="alert(1)';
  const html = researchSectionHtml([
    holding({ symbol, name: '<img src=x onerror=alert(1)>' })
  ], [{
    symbol,
    thesis: '<script>alert(1)</script>',
    checkpoints: [{ date: '<b>date</b>', note: '<svg onload=alert(1)>' }]
  }], formatters);

  assert.match(html, /X&quot; ONMOUSEOVER=&quot;ALERT\(1\)/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;svg onload=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<script>|<img |<svg onload/);
});

test('個股研究表單｜回傳既有資料；新代號則使用空值並保留固定欄位', () => {
  const existing = { id: 'r1', symbol: 'AAPL', thesis: '既有論點' };
  const edit = researchFormModel('aapl', [existing]);
  assert.equal(edit.existing, existing);
  assert.equal(edit.values, existing);
  assert.equal(edit.symbol, 'AAPL');
  assert.equal(edit.title, 'AAPL 研究卡');
  assert.deepEqual(edit.fields.map(field => field.key), ['thesis', 'metrics', 'risks']);

  const fresh = researchFormModel('GOOGL', [existing]);
  assert.equal(fresh.existing, null);
  assert.deepEqual(fresh.values, {});
});
