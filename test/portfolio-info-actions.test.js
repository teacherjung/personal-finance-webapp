import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPortfolioInfoActions } from '../public/modules/portfolio-info-actions.js';

const escapeHtml = value => String(value ?? '').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

test('投資說明互動｜所有入口各開正確標題、尺寸與已算好的內容', () => {
  const elements = new Map();
  const ids = [
    'tradesFull', 'totalValueInfo', 'totalCostInfo', 'assetStockInfo', 'assetBondInfo',
    'assetCashInfo', 'assetGoldInfo', 'xirrInfo', 'disciplineInfo', 'regionInfo'
  ];
  for (const id of ids) elements.set(id, { onclick: null });
  const incomeButton = { dataset: { info: 'pil' }, onclick: null };
  const opened = [];
  const actions = createPortfolioInfoActions({
    getElement: id => elements.get(id) || null,
    getAll: selector => selector === '.info-link[data-info]' ? [incomeButton] : [],
    openInfo: (title, html, options) => opened.push({ title, html, options }),
    follow: () => {},
    escapeHtml,
    formatMoney: value => `${value} 元`
  });
  actions.bind({
    ibTrades: [{ date: '20260101', symbol: '<AAPL>', buySell: 'BUY' }],
    total: 100, equityValue: 60, bondValue: 30, goldValue: 10,
    rows: [{ symbol: 'AAPL', costTwd: 50, valueTwd: 60 }, { symbol: ' kweb ', valueTwd: 1 }, { symbol: 'IAU', valueTwd: 1 }, { symbol: 'CSKR', valueTwd: 0 }, { symbol: 'ZZZ', valueTwd: 1 }], totalCost: 50,
    stockRows: [{ symbol: 'AAPL', valueTwd: 60 }], allBase: 120,
    bondRows: [{ symbol: 'BOND', valueTwd: 30 }],
    cashAccounts: [{ name: '現金帳戶', valueTwd: 20 }], cashValue: 20,
    goldRows: [{ symbol: 'GOLD', valueTwd: 5 }],
    goldAccounts: [{ name: '黃金存摺', valueTwd: 5 }], goldAll: 10,
    caps: { stock: 5, equity: 90, country: 15, china: 15, lev: 1.3, maint: 25 }
  });

  incomeButton.onclick();
  for (const id of ids) elements.get(id).onclick();

  assert.deepEqual(opened.map(item => item.title), [
    '替代股息（Payment in Lieu）', '完整交易明細', '總市值', '成本',
    '股票', '債券', '現金', '黃金', '年化報酬（XIRR）', '紀律檢查', '持股曝險'
  ]);
  assert.deepEqual(opened.slice(1, 9).map(item => item.options?.size), ['xl', 'md', 'sm', 'sm', 'sm', 'sm', 'sm', 'md']);
  assert.match(opened[1].html, /&lt;AAPL&gt;/);
  assert.match(opened[2].html, /100 元 ＝ 股票 60 元 \+ 債券 30 元 \+ 黃金 10 元/);
  assert.match(opened[9].html, /在所有環境都活著/);
  assert.deepEqual([...opened[10].html.matchAll(/<li><b>(.*?)<\/b>/g)].map(m => m[1]), ['KWEB'], '只列手上有市值、系統拆得出來的股票 ETF');
  assert.match(opened[10].html, /KWEB<\/b>：中國<span class="muted">（\d{4}\/\d{2}\/\d{2} 的資料）/);
});

test('投資說明互動｜後面那一頁換了數字：開著的視窗拿同一個做法、用新的數字再寫一次，跟關掉重開看到的一樣', () => {
  /** @type {Map<string, any>} */ const elements = new Map(['tradesFull', 'totalValueInfo', 'totalCostInfo', 'assetStockInfo', 'assetBondInfo', 'assetCashInfo', 'assetGoldInfo', 'regionInfo', 'disciplineInfo'].map(id => [id, { onclick: null }]));
  /** @type {any[]} */ const opened = [], followed = [];
  const { bind } = createPortfolioInfoActions({
    getElement: id => elements.get(id) || null, getAll: () => [], escapeHtml, formatMoney: value => `${value} 元`,
    openInfo: (title, html) => { opened.push({ title, html }); return opened.at(-1); },
    follow: (box, html) => { followed.push({ box, html }); },
  });
  const numbers = (/** @type {number} */ n) => ({
    etfWeightsCheckedAt: new Date(2026, 11, n).toISOString(), ibTrades: [{ date: '20261201', symbol: `T${n}`, buySell: 'BUY' }], total: 100 * n, equityValue: 60 * n, bondValue: 30 * n, goldValue: 10 * n, totalCost: 50 * n, allBase: 120 * n, cashValue: 20 * n, goldAll: 10 * n,
    rows: [{ symbol: n > 1 ? 'KWEB' : 'EWJ', costTwd: 50 * n, valueTwd: 60 * n }], stockRows: [{ symbol: 'VT', valueTwd: 60 * n }], bondRows: [{ symbol: 'BND', valueTwd: 30 * n }], cashAccounts: [{ name: '現金帳戶', valueTwd: 20 * n }],
    goldRows: [{ symbol: 'GLD', valueTwd: 5 * n }], goldAccounts: [{ name: '黃金存摺', valueTwd: 5 * n }], caps: { stock: 5 * n, equity: 90, country: 15, china: 15, lev: 1.3, maint: 25 },
  });
  const press = () => { opened.length = 0; for (const { onclick } of elements.values()) onclick(); return opened.map(({ html }) => html); };
  bind(numbers(1));
  const before = press(), boxes = [...opened], again = followed.splice(0);
  assert.deepEqual(again.map(({ box }) => box), boxes, '每一個都要跟，跟的是它自己那一塊');
  bind(numbers(7));
  const reopened = press();
  for (const [i, { html }] of again.entries()) {
    assert.notEqual(reopened[i], before[i], `前提：「${boxes[i].title}」的數字會變`);
    assert.equal(html(numbers(7)), reopened[i], boxes[i].title);
  }
});

test('投資說明互動｜頁面缺少可選按鈕時安全略過', () => {
  const actions = createPortfolioInfoActions({
    getElement: () => null,
    getAll: () => [],
    openInfo: () => assert.fail('不應開窗'),
    follow: () => {},
    escapeHtml,
    formatMoney: value => `${value} 元`
  });
  assert.doesNotThrow(() => actions.bind({}));
});
