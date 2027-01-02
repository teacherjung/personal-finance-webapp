import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIABILITY_TYPES } from '../public/modules/accounts-model.js';
import { buildPortfolioModel } from '../public/modules/portfolio-model.js';

const holdings = [
  { symbol: 'CSPX', layer: 'core', currency: 'USD', price: 100, quantity: 2, avgCost: 80, source: 'ib' },
  { symbol: '00719B', layer: 'bond', currency: 'TWD', price: 30, quantity: 10, avgCost: 25 },
  { symbol: 'IAU', layer: 'gold', currency: 'USD', price: 50, quantity: 1, avgCost: 40 },
  { symbol: '0050', layer: 'satellite', price: 100, quantity: 2, avgCost: 90 }
];

const accounts = [
  { name: '台幣', type: 'cash', class: '現金', currency: 'TWD', balance: 1_000 },
  { name: '英鎊', type: 'cash', class: '現金', currency: 'GBP', balance: 10 },
  { name: '黃金存摺', type: 'asset', class: '黃金', currency: 'TWD', balance: 500 },
  { name: 'IB USD', type: 'cash', class: '現金', currency: 'USD', balance: -50, ibCashCur: 'USD' },
  { name: '房貸', type: 'mortgage', class: '負債', currency: 'TWD', balance: -100 }
];

test('投資模型｜持股、成本、資產分類與帳戶都維持台幣口徑', () => {
  const model = buildPortfolioModel(holdings, accounts, {
    usdTwd: 32,
    fxTwd: { GBP: 40.8, JPY: 0.22 },
    ib: {}
  });

  assert.deepEqual(model.rows.map(row => ({
    symbol: row.symbol,
    valueTwd: row.valueTwd,
    costTwd: row.costTwd,
    pnlTwd: row.pnlTwd
  })), [
    { symbol: 'CSPX', valueTwd: 6_400, costTwd: 5_120, pnlTwd: 1_280 },
    { symbol: '00719B', valueTwd: 300, costTwd: 250, pnlTwd: 50 },
    { symbol: 'IAU', valueTwd: 1_600, costTwd: 1_280, pnlTwd: 320 },
    { symbol: '0050', valueTwd: 200, costTwd: 180, pnlTwd: 20 }
  ]);
  assert.deepEqual({
    total: model.total,
    totalCost: model.totalCost,
    totalPnl: model.totalPnl,
    eqV: model.eqV,
    bondV: model.bondV,
    goldV: model.goldV,
    cashV: model.cashV,
    goldAll: model.goldAll,
    allBase: model.allBase
  }, {
    total: 8_500,
    totalCost: 6_830,
    totalPnl: 1_670,
    eqV: 6_600,
    bondV: 300,
    goldV: 1_600,
    cashV: 1_408,
    goldAll: 2_100,
    allBase: 10_408
  });
  assert.deepEqual(model.cashAccounts.map(account => [account.name, account.valueTwd]), [
    ['台幣', 1_000],
    ['英鎊', 408]
  ]);
  assert.deepEqual(model.goldAccounts.map(account => [account.name, account.valueTwd]), [
    ['黃金存摺', 500]
  ]);
  assert.deepEqual(model.regionMap, { 美國: 6_400, 台灣: 200 });
});

test('投資模型｜負債不算進現金與黃金：存著「現金」或「黃金」、欠款填正的填負的都一樣，點開的明細也不列；旁邊真的現金與黃金照算，存款沒填類別也算現金', () => {
  const own = [
    { name: '活存', type: 'cash', class: '現金', currency: 'TWD', balance: 700 }, { name: '零錢', type: 'other', class: '現金', currency: 'TWD', balance: 70 },
    { name: '沒填類別', type: 'cash', currency: 'TWD', balance: 7 }, { name: '房子', type: 'property', class: '房產', currency: 'TWD', balance: 7_000 }, { name: '空的', type: 'cash', class: '現金', currency: 'TWD', balance: 0 },
    { name: '金存摺', type: 'cash', class: '黃金', currency: 'TWD', balance: 40 }, { name: '金條', type: 'other', class: '黃金', currency: 'TWD', balance: 4 }];
  /** 股票、債券、現金、黃金、四種合計，和兩份明細的名字。 @param {any[]} debts */
  const read = debts => {
    const model = buildPortfolioModel(holdings, [...debts, ...own], { usdTwd: 32, ib: {} });
    return [model.eqV, model.bondV, model.cashV, model.goldAll, model.allBase, model.cashAccounts.map(account => [account.name, account.valueTwd]), model.goldAccounts.map(account => [account.name, account.valueTwd])];
  };
  const without = [6_600, 300, 777, 1_644, 9_321, [['活存', 700], ['零錢', 70], ['沒填類別', 7]], [['金存摺', 40], ['金條', 4]]];
  assert.deepEqual(read([]), without);
  for (const type of LIABILITY_TYPES) for (const kept of ['現金', '黃金']) for (const balance of [300_000, 0, -300_000]) {
    assert.deepEqual(read([{ name: '欠款', type, class: kept, currency: 'TWD', balance }]), without, `${type} 存著「${kept}」、餘額 ${balance}`);
  }
  const model = buildPortfolioModel([], [{ name: '歐元貸款', type: 'loan', class: '現金', currency: 'EUR', balance: 300 }], { usdTwd: 32, ib: {} });
  assert.deepEqual(model.missingFx, [{ currency: 'EUR', count: 1, liabilities: 1 }], '不算進現金，缺匯率的提醒還是要說到這筆負債');
});

test('投資模型｜股票總額直接加：持股換個先後都一樣；只有債券和黃金就是 0，不留下一點點', () => {
  const at = (/** @type {string} */ symbol, /** @type {string} */ layer, /** @type {number} */ price, currency = 'TWD') => ({ symbol, layer, currency, price, quantity: 1, avgCost: 1 });
  const three = [at('CSPX', 'core', 547, 'USD'), at('VT', 'core', 2_362, 'USD'), at('QQQM', 'core', 3_341, 'USD')], stocks = (/** @type {any[]} */ rows) => buildPortfolioModel(rows, [], { usdTwd: 31.2, ib: {} }).eqV;
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]].map(order => order.map(i => three[i]));
  assert.equal(new Set(orders.map(rows => rows.reduce((sum, row) => sum + Number((row.price * 31.2).toFixed(6)), 0))).size, 2, '前提：每一檔先取過六位，直接加還是會跟著先後變');
  assert.deepEqual([...new Set(orders.map(stocks))], [195_000]);
  assert.ok(1_000.7 + 2_000.77 - 1_000.7 - 2_000.77 > 0, '前提：拿總額去扣，會留下一點點');
  assert.equal(stocks([at('00719B', 'bond', 1_000.7), at('IAU', 'gold', 2_000.77)]), 0);
});

test('投資模型｜缺官方淨值時用 IB 持股與負現金算槓桿', () => {
  const model = buildPortfolioModel(holdings, accounts, {
    usdTwd: 32,
    fxTwd: { GBP: 40.8 },
    ib: {}
  });

  assert.equal(model.ibValTwd, 6_400);
  assert.equal(model.loanTwd, 1_600);
  assert.equal(model.netEquity, 4_800);
  assert.equal(model.leverage, 4 / 3);
});

test('投資模型｜報表說股票是 0、只剩欠款：持股表上還留著的不算，仍顯示負淨值風險', () => {
  const model = buildPortfolioModel(holdings, accounts, {
    usdTwd: 32,
    fxTwd: { GBP: 40.8 },
    ib: { lastEquity: { stock: 0, cash: -20 } }
  });

  assert.equal(model.ibValTwd, 0);
  assert.equal(model.loanTwd, 640);
  assert.equal(model.netEquity, -640);
  assert.equal(model.leverage, Infinity);
});

test('投資模型｜帳戶資料暫時缺席時沿用舊頁面的空陣列退路', () => {
  const model = buildPortfolioModel([], undefined, { usdTwd: 32, ib: {} });

  assert.equal(model.total, 0);
  assert.equal(model.cashV, 0);
  assert.equal(model.goldAll, 0);
  assert.equal(model.leverage, 1);
});

// 「丙」（William 2026-09-04 裁）：沒抓到匯率用預設值照算並標註；不支援的幣別才不計入。parity 題在 test/derive.test.js。
test('丙｜buildPortfolioModel：GBP 持股與 GBP 現金沒抓到匯率 → 用預設值 41 照算、fxSource=default、defaultFx 各計一筆；EUR 帳戶不支援 → 不計入、missingFx', async () => {
  const { buildPortfolioModel: build } = await import('../public/modules/portfolio-model.js');
  const holdings = /** @type {any} */ ([
    { id: 'u', symbol: 'VT', currency: 'USD', quantity: 10, price: 100, avgCost: 90, source: 'ib' },
    { id: 'g', symbol: 'ISF', currency: 'GBP', quantity: 5, price: 8, avgCost: 7, source: 'manual' },
  ]);
  const accounts = /** @type {any} */ ([{ id: 'c', type: 'cash', class: '現金', currency: 'GBP', balance: 100 }, { id: 'e', type: 'cash', class: '現金', currency: 'EUR', balance: 30 }]);
  const m = build(holdings, accounts, /** @type {any} */ ({ usdTwd: 32 }));
  const g = m.rows.find(r => r.id === 'g');
  assert.ok(g && g.fxSource === 'default' && g.valueTwd === 5 * 8 * 41, '預設匯率的持股照算並標 fxSource=default');
  assert.equal(m.total, 10 * 100 * 32 + 5 * 8 * 41);
  assert.equal(m.cashV, 100 * 41, 'GBP 現金用預設值；EUR 不支援不計入');
  assert.deepEqual(m.defaultFx, [{ currency: 'GBP', count: 2, rate: 41 }]);
  assert.deepEqual(m.missingFx, [{ currency: 'EUR', count: 1, liabilities: 0 }]);
  const ok = build(holdings, accounts, /** @type {any} */ ({ usdTwd: 32, fxTwd: { GBP: 40 } }));
  assert.equal(ok.total, 10 * 100 * 32 + 5 * 8 * 40, '對照：抓到匯率就用即時值');
  assert.deepEqual(ok.defaultFx, []);
});
