import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPortfolioReport } from '../public/modules/portfolio-report.js';
import { JSDOM } from 'jsdom';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char] || char));

const layers = {
  core: { label: '核心（美股）', min: 45, max: 65 },
  satellite: { label: '衛星', min: 8, max: 20 },
  stock: { label: '個股', min: 0, max: 20 },
  bond: { label: '債券', min: 15, max: 30 },
  gold: { label: '黃金', min: 0, max: 10 }
};
const layerOrder = ['core', 'satellite', 'stock', 'bond', 'gold'];

const baseData = {
  rows: [{ symbol: '<TSLA>', name: '成長 & 科技', layer: 'stock', currency: 'USD', quantity: 1, avgCost: 80, price: 100, valueTwd: 3_200, costTwd: 2_560, pnlTwd: 640 }],
  accounts: [{ name: '台幣', type: 'cash', currency: 'TWD', balance: 1_000 }],
  fx: { USD: 32, TWD: 1 },
  settings: { fxLow: 28, fxHigh: 32, ib: {} },
  ibTrades: [],
  total: 3_200,
  totalCost: 2_560,
  totalPnl: 640,
  layerV: { stock: 3_200 },
  regionSources: { 美國: { v: 3_200, src: { '<TSLA>': 3_200 } } },
  eqV: 3_200,
  bondV: 0,
  goldAll: 0,
  loanTwd: 0,
  netEquity: 3_200,
  leverage: 1,
  capeInfo: { value: 30, percentile: 92, label: '偏高' }
};

test('投資報表｜原型分層不漏列且均價現價幣別只是文字', () => {
  const currency = '<b data-currency-probe>合成 & "幣別"</b>';
  const rows = [undefined, '', 'unknown', '__proto__', 'constructor', 'toString', 'core']
    .map((layer, i) => ({ ...baseData.rows[0], symbol: `SYNTH${i}`, layer, currency, avgCost: 5.4, price: 12 }));
  const original = structuredClone(rows);
  const report = buildPortfolioReport({ ...baseData, rows }, {
    viewCurrency: 'TWD', generated: '2026-10-25', sortKey: 'value', sortDir: 'asc', layers, layerOrder, escapeHtml
  });
  const dom = new JSDOM(report.html);
  try {
    const doc = dom.window.document;
    rows.forEach(row => {
      const matches = [...doc.querySelectorAll('td b')].filter(node => node.textContent === row.symbol);
      assert.equal(matches.length, 1);
      const cells = matches[0].closest('tr').cells;
      assert.equal(cells[2].textContent, `5.4 ${currency}`);
      assert.equal(cells[3].textContent, `12 ${currency}`);
    });
    assert.equal(doc.querySelectorAll('[data-currency-probe]').length, 0);
    assert.deepEqual(rows, original);
  } finally { dom.window.close(); }
});

test('投資報表｜持股曝險跟畫面同一套列法：小國併進「其他」，並在下面寫出是哪些國家', () => {
  const build = (/** @type {any} */ regionSources) => buildPortfolioReport({ ...baseData, eqV: 1_000_000, regionSources }, {
    viewCurrency: 'TWD', generated: '2026-12-18', sortKey: 'value', sortDir: 'desc', layers, layerOrder, escapeHtml
  }).html;
  const html = build({ 荷蘭: { v: 30_000, src: { XUSE: 30_000 } }, 美國: { v: 950_000, src: { CSPX: 950_000 } }, 其他: { v: 20_000, src: { XUSE: 20_000 } } });
  assert.match(html, /<td>美國<\/td>.*?95\.0%.*?<td>其他<\/td>.*?5\.0%/s);
  assert.doesNotMatch(html, /<td>荷蘭<\/td>/);
  assert.match(html, /註：「其他」含不到 5% 的國家：荷蘭 30,000 元。/);
  assert.doesNotMatch(build({ 美國: { v: 1_000_000, src: { CSPX: 1_000_000 } } }), /不到 5% 的國家/);
});

test('投資報表｜台幣口徑、分層狀態與 CAPE 維持原本內容', () => {
  const report = buildPortfolioReport(baseData, {
    viewCurrency: 'TWD', generated: '2026-07-22', sortKey: 'value', sortDir: 'desc', layers, layerOrder, escapeHtml
  });

  assert.equal(report.title, '投資組合報表 2026-07-22');
  assert.match(report.html, /總市值<\/span><b>0\.3 萬/);
  assert.match(report.html, /個股<\/td><td class="num">3,200 元<\/td><td class="num">100\.0%/);
  assert.match(report.html, /Shiller PE（CAPE）：<b>30\.00<\/b>（歷史分位 ~92%，偏高）/);
});

test('投資報表｜借款旁邊寫明是哪天同步的；沒有借款、或不知道日期就不寫', () => {
  const said = over => buildPortfolioReport({ ...baseData, ...over }, {
    viewCurrency: 'TWD', generated: '2026-07-22', sortKey: 'value', sortDir: 'desc', layers, layerOrder, escapeHtml
  }).html.match(/IB 淨值<\/span>.*?<small>(.*?)<\/small>/)[1];
  assert.match(said({ loanTwd: 700_000, syncDay: '11/20' }), /^IB 融資 [^（]+（11\/20 同步）・IB 融資槓桿/);
  for (const over of [{ loanTwd: 700_000, syncDay: null }, { syncDay: '11/20' }]) assert.doesNotMatch(said(over), /（/);
});

test('投資報表｜所有持股文字都經共用消毒器，不可把標的名稱當 HTML', () => {
  const report = buildPortfolioReport(baseData, {
    viewCurrency: 'TWD', generated: '2026-07-22', sortKey: 'value', sortDir: 'desc', layers, layerOrder, escapeHtml
  });

  assert.doesNotMatch(report.html, /<TSLA>/);
  assert.match(report.html, /&lt;TSLA&gt;/);
  assert.match(report.html, /成長 &amp; 科技/);
});

test('投資報表｜美元計價、IB 現金流與交易摘要使用同一換算口徑', () => {
  const data = {
    ...baseData,
    settings: {
      fxLow: 28,
      fxHigh: 35,
      ib: { income: { from: '202601', to: '202606', dividends: 10, paymentInLieu: 2, withholdingTax: -1, interestPaid: -3, interestReceived: 1, skippedNoCurrency: 2 } }
    },
    ibTrades: [{ symbol: 'AAPL', buySell: 'SELL', pnl: 5, currency: 'USD' }]
  };
  const report = buildPortfolioReport(data, {
    viewCurrency: 'USD', generated: '2026-07-22', sortKey: 'toString', sortDir: 'desc', layers, layerOrder, escapeHtml
  });

  assert.match(report.html, /總市值<\/span><b>0\.1 K USD/);
  assert.match(report.html, /IBKR 現金流 <span>期間資料不完整或無效，尚未核對/);
  assert.match(report.html, /交易摘要 <span>共 1 筆（買 0／賣 1）/);
  assert.match(report.html, /AAPL \+5 USD/);
});


test('A4 報表｜換匯區間：打 0 的那一邊不寫；兩邊都打 0 就整句不寫', () => {
  const zone = (/** @type {number} */ usd, /** @type {any} */ limits) => new JSDOM(buildPortfolioReport({ ...baseData, fx: { USD: usd, TWD: 1 }, settings: { ib: {}, ...limits } }, {
    viewCurrency: 'TWD', generated: '2026-12-31', sortKey: 'value', sortDir: 'desc', layers, layerOrder, escapeHtml
  }).html).window.document.querySelectorAll('h2');
  const said = (/** @type {number} */ usd, /** @type {any} */ limits) => [...zone(usd, limits)].map(each => each.textContent).find(text => text?.startsWith('幣別淨曝險與匯率'))?.replace('幣別淨曝險與匯率', '').trim();
  for (const [limits, high, middle, low] of /** @type {[any, string, string, string][]} */ ([
    [{}, '已進入「美元→台幣」分批區（≥32）', '中間區（28–32），不動作', '已進入「台幣→美元」分批區（≤28）'],
    [{ fxLow: 0 }, '已進入「美元→台幣」分批區（≥32）', '低於 32，不動作', '低於 32，不動作'],
    [{ fxHigh: 0 }, '高於 28，不動作', '高於 28，不動作', '已進入「台幣→美元」分批區（≤28）'],
    [{ fxHigh: 0, fxLow: 0 }, '', '', ''],
  ])) assert.deepEqual([said(32, limits), said(30, limits), said(28, limits)], [high, middle, low], JSON.stringify(limits));
});

// A4 報表與活動卡是**同一份數字的兩個出口**，註記口徑要一致（2026-07-28）：
// 列印出來的報表少了註記，讀的人完全沒有機會發現總額不完整。
test('A4 報表｜報表沒有幣別欄的筆數要跟活動卡一樣出聲', () => {
  const data = {
    ...baseData,
    settings: { fxLow: 28, fxHigh: 35, ib: { income: { from: '202601', to: '202606', dividends: 10, skippedNoCurrency: 2 } } },
    ibTrades: [],
  };
  const report = buildPortfolioReport(data, {
    viewCurrency: 'USD', generated: '2026-07-22', sortKey: 'toString', sortDir: 'desc', layers, layerOrder, escapeHtml
  });
  assert.match(report.html, /2 筆現金交易的報表沒有幣別欄/);
  assert.match(report.html, /未計入上列金額/);

  const clean = buildPortfolioReport({
    ...baseData,
    settings: { fxLow: 28, fxHigh: 35, ib: { income: { from: '202601', to: '202606', dividends: 10 } } },
    ibTrades: [],
  }, { viewCurrency: 'USD', generated: '2026-07-22', sortKey: 'toString', sortDir: 'desc', layers, layerOrder, escapeHtml });
  assert.doesNotMatch(clean.html, /沒有幣別欄/, '沒有缺漏就不該出現註記');
});

test('丙-2｜台幣報表：美元匯率是預設值 → IB 現金流與交易摘要都標「台幣換算用的美元匯率是預設值」；抓到的不標；USD 報表不標', async () => {
  const opts = { viewCurrency: 'TWD', generated: '2026-09-04', sortKey: 'value', sortDir: 'desc', layers, layerOrder, escapeHtml };
  const { FX_DEFAULT_TWD } = await import('../public/modules/fx-rates.js');
  const data = { ...baseData, fx: { USD: FX_DEFAULT_TWD.USD, TWD: 1 }, fxSources: { USD: 'default', GBP: 'default', JPY: 'default' },
    settings: { ...baseData.settings, usdTwd: undefined, ib: { income: { dividends: 100, count: 1 } } },
    ibTrades: [{ symbol: 'A', pnl: 100, currency: 'USD', buySell: 'SELL', date: '20250101' }] };
  const html = buildPortfolioReport(data, opts).html;
  const note = new RegExp(`台幣換算用的美元匯率是預設值 ${FX_DEFAULT_TWD.USD}`, 'g');
  assert.ok((html.match(note) || []).length >= 2, '現金流與交易摘要兩處都要標');
  const live = buildPortfolioReport({ ...data, fxSources: { USD: 'live' } }, opts).html;
  assert.doesNotMatch(live, /預設值 \d/);
  const usdView = buildPortfolioReport(data, { ...opts, viewCurrency: 'USD' }).html;
  assert.doesNotMatch(usdView, /預設值 \d/, 'USD 報表不經台幣換算、不標');
});

test('丙-2｜報表交易摘要：GBP 賣出沒抓到匯率 → 註記「GBP 交易以預設匯率估算」（計入合計，不是「未計入」）', () => {
  const opts = { viewCurrency: 'TWD', generated: '2026-09-04', sortKey: 'value', sortDir: 'desc', layers, layerOrder, escapeHtml };
  const data = { ...baseData, fxSources: { USD: 'live' }, settings: { ...baseData.settings, usdTwd: 32, ib: {} },
    ibTrades: [{ symbol: 'ISF', pnl: 1000, currency: 'GBP', buySell: 'SELL', date: '20250101' }] };   // 1000 GBP × 預設 41 ＝ 41,000 台幣
  const html = buildPortfolioReport(data, opts).html;
  assert.match(html, /GBP 交易以預設匯率估算/);
  assert.doesNotMatch(html, /GBP[^<]*未計入/);
  assert.match(html, /已實現損益（FIFO）[\s\S]*?<b>\+(4\.1 萬|41,000 元)<\/b>/, '「計入合計」要有斷言撐：合計必須是 1000×41 換成台幣（Codex #557 r5）');
});

test('投資報表｜完整日與舊紀錄未核對口徑，不帶入暫存參考單價或結果', () => {
  for (const [periodBasis,label] of [['ib-flex-single-statement-v1','2026/01/15–2026/03/20'], [undefined,'2026/01/15–2026/03/20；單報表期間尚未核對']]) {
    const income = {from:'20260115',to:'20260320',dividends:12.5,paymentInLieu:0,periodBasis,referencePrice:2,referenceUnits:6.25};
    const report=buildPortfolioReport({...baseData,settings:{ib:{income}}},{viewCurrency:'USD',generated:'2026-10-20',sortKey:'value',sortDir:'desc',layers,layerOrder,escapeHtml});
    assert.ok(report.html.includes('IBKR 現金流 <span>'+label+'</span>'));
    assert.doesNotMatch(report.html,/參考單價|參考單位|dividendEquivalence|6\.25/);
  }
});

test('投資報表｜交易摘要欄名寫「獲利前十／虧損前十」，名單到第十名為止', () => {
  const opts = { viewCurrency: 'USD', generated: '2026-12-16', sortKey: 'value', sortDir: 'desc', layers, layerOrder, escapeHtml };
  const ibTrades = [];
  for (let i = 1; i <= 11; i += 1) {
    ibTrades.push({ symbol: `UP${String(i).padStart(2, '0')}`, pnl: 1000 - i, currency: 'USD', buySell: 'SELL', date: '20260101' });
    ibTrades.push({ symbol: `DN${String(i).padStart(2, '0')}`, pnl: -(1000 - i), currency: 'USD', buySell: 'SELL', date: '20260101' });
  }
  const html = buildPortfolioReport({ ...baseData, ibTrades }, opts).html;
  assert.match(html, /<th>獲利前十<\/th><th>虧損前十<\/th>/);
  assert.match(html, /UP10 /);
  assert.match(html, /DN10 /);
  assert.doesNotMatch(html, /UP11|DN11/);
});
