import { test } from 'node:test';
import assert from 'node:assert/strict';
import { incomeActivityHtml, INCOME_INFO, tradesActivityHtml, dividendActivityHtml } from '../public/modules/portfolio-activity.js';
import { ibDate } from '../lib/services/security-trades.js';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char] || char));
const twd = { escapeHtml, viewCurrency: 'TWD', usdRate: 32 };
const usd = { escapeHtml, viewCurrency: 'USD', usdRate: 32 };

test('投資活動｜IB 現金流維持原本合計、正負號與雙計價格式', () => {
  const settings = { ib: { income: {
    dividends: 100, paymentInLieu: 20, withholdingTax: -10,
    interestPaid: -5, interestReceived: 2, from: '202507', to: '202606'
  } } };

  const twdHtml = incomeActivityHtml(settings, twd);
  const usdHtml = incomeActivityHtml(settings, usd);

  assert.match(twdHtml, /IB 現金流/);
  assert.match(twdHtml, /（期間資料不完整或無效，尚未核對）/);
  assert.match(twdHtml, /股息[\s\S]*\+0\.38 萬/);
  assert.match(twdHtml, /融資利息[\s\S]*−0\.02 萬/);
  assert.match(twdHtml, /淨現金流[\s\S]*\+0\.34 萬/);
  assert.match(usdHtml, /股息[\s\S]*\+0\.12 K USD/);
  assert.match(usdHtml, /淨現金流[\s\S]*\+0\.11 K USD/);
});

test('投資活動｜IB 現金流明說估算與略過筆數，幣別經消毒', () => {
  const html = incomeActivityHtml({ ib: { income: {
    estimatedNoFx: 2, estimatedCurrencies: ['GBP', '<JPY>'], skippedNoFx: 1
  } } }, twd);

  assert.match(html, /2 筆（GBP、&lt;JPY&gt;）/);
  assert.match(html, /1 筆現金交易的幣別系統不支援/);   // 丙-2：只有不支援的幣別才會被略過
  assert.doesNotMatch(html, /<JPY>/);
  assert.equal(INCOME_INFO.pil[0], '替代股息（Payment in Lieu）');
});

// 「缺幣別」與「缺匯率」是兩種病，註記必須分開講（2026-07-28）：
// 金額總額已經排除了那些筆，**少了註記就是默默算錯**——這是本卡片最不能退讓的一條。
test('投資活動｜IB 現金流：報表沒有幣別欄的筆數要獨立出聲，並指路 Flex Query', () => {
  const html = incomeActivityHtml({ ib: { income: { skippedNoCurrency: 3 } } }, twd);
  assert.match(html, /3 筆現金交易的報表沒有幣別欄/);
  assert.match(html, /未計入上列金額/, '要說清楚「這個數字不含什麼」');
  assert.match(html, /Cash Transactions/, '要指路到 Flex Query 的哪一個區塊，使用者才修得到');
});

test('投資活動｜沒有缺幣別時不出現那行註記（不可以無條件嚇使用者）', () => {
  const html = incomeActivityHtml({ ib: { income: { dividends: 100, skippedNoCurrency: 0 } } }, twd);
  assert.doesNotMatch(html, /沒有幣別欄/);
});

test('投資活動｜交易摘要維持多幣別損益優先序、排名與匯率說明', () => {
  const trades = [
    { symbol: 'AAPL', pnl: 200, currency: 'USD' },
    { symbol: 'AAPL', pnl: -50, currency: 'USD' },
    { symbol: 'CSPX', pnl: 100, currency: 'GBP', fxRateToBase: 1.2 },
    { symbol: 'JPLOSS', pnl: -32_000, currency: 'JPY' },
    { symbol: 'MISS', pnl: -80, currency: 'EUR' }
  ];
  const settings = { usdTwd: 32, fxTwd: { JPY: 0.2 }, ib: { income: { from: '202501', to: '202512' } } };
  const html = tradesActivityHtml(trades, settings, usd);

  assert.match(html, /已實現損益（FIFO）/);
  assert.match(html, /\+0\.1 K USD/); // 150 + 120 - 200 = 70 USD
  assert.ok(html.indexOf('AAPL') < html.indexOf('CSPX'));
  assert.match(html, /JPLOSS[\s\S]*−0\.2 K USD/);
  assert.match(html, /換算匯率來自 IBKR/);
  assert.match(html, /提醒：JPY 有些交易沒有 IBKR 記下的成交當天匯率，先用設定裡的匯率估算，金額可能和 IBKR 有些差距。/);
  // 同步會留住報表期間以前的舊成交（mergeIbTrades），下次同步補不到它們的匯率：提醒不承諾「下次同步會改用 IBKR 匯率」（Codex #778 r1#3）。
  assert.doesNotMatch(html, /下次 IBKR 同步/, '提醒不可承諾下次同步就會改用 IBKR 匯率');
  assert.match(html, /提醒：EUR 是系統不支援的幣別/);   // 丙-2
});

test('投資活動｜從報表的字到交易摘要：帳戶基準是哪一種錢、匯率怎麼寫，美元賺的都是同一個數字；賣出後來取消的互抵，哪一筆在前、編號一不一樣都是 0', async () => {
  const { fetchFlex } = await import('../lib/ib.js');
  const real = globalThis.fetch, coded = (/** @type {string} */ text) => text.replace(/.$/, last => `&#${last.charCodeAt(0)};`);
  /** 交易摘要那張卡的字。 @param {string} info 帳戶的基準幣別 @param {string[]} rows */
  const card = async (info, rows) => {
    const answers = ['<FlexStatementResponse><Status>Success</Status><ReferenceCode>1</ReferenceCode></FlexStatementResponse>',
      `<FlexQueryResponse><FlexStatements><FlexStatement accountId="U7" fromDate="20261101" toDate="20261130"><AccountInformation currency="${info}"/><Trades>${rows.join('')}</Trades></FlexStatement></FlexStatements></FlexQueryResponse>`];
    globalThis.fetch = /** @type {any} */ (async () => new Response(answers.shift()));
    return tradesActivityHtml((await fetchFlex('tok', 'qid', () => null)).trades, { usdTwd: 32 }, usd);
  };
  const row = (/** @type {Record<string, string>} */ over) => `<Trade ${Object.entries({ symbol: 'CSPX', tradeDate: '20261102', buySell: 'SELL', quantity: '-7', fifoPnlRealized: '7000', currency: 'USD', fxRateToBase: '1', transactionID: '71', ...over }).map(([name, value]) => `${name}="${value}"`).join(' ')}/>`;
  const undo = { buySell: 'SELL (Ca.)', quantity: '7', fifoPnlRealized: '-7000' };
  try {
    const want = await card('USD', [row({})]), nothing = await card('USD', [row({ fifoPnlRealized: '0' })]);
    assert.match(want, /\+7\.0 K USD/); assert.match(nothing, /0\.0 K USD/);
    for (const [info, rate] of [['JPY', '150'], ['EUR', '0.9'], ['GBP', '0.8']]) for (const write of [(/** @type {string} */ text) => text, coded])
      assert.equal(await card(write(info), [row({ fxRateToBase: write(rate) })]), want, `${write(info)} ${write(rate)}`);
    for (const sold of ['SELL', 'S&#69;LL']) for (const id of ['71', '77']) for (const back of [false, true]) {
      const rows = [row({ buySell: sold }), row({ ...undo, transactionID: id })];
      assert.equal(await card('USD', back ? rows.reverse() : rows), nothing, `${sold}　取消的編號 ${id}　倒著排：${back}`);
    }
  } finally { globalThis.fetch = real; }
});

test('投資活動｜無資料不渲染卡片，交易代號與幣別不會成為 HTML', () => {
  assert.equal(incomeActivityHtml({ ib: {} }, twd), '');
  assert.equal(tradesActivityHtml([], { ib: {} }, twd), '');

  const html = tradesActivityHtml([
    { symbol: '<img src=x onerror=alert(1)>', pnl: 10, currency: 'USD' },
    { symbol: 'MISS', pnl: 10, currency: '<GBP>' }
  ], { ib: {} }, twd);
  assert.doesNotMatch(html, /<img /);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;GBP&gt;/);
});

test('丙-2｜交易摘要註記：預設匯率估的幣別單獨一行（講「先用預設匯率估算」、不可講「未計入」），不支援的幣別另一行', () => {
  const html = tradesActivityHtml([
    { symbol: 'B', pnl: 32, currency: 'GBP', date: '20250101' },
    { symbol: 'D', pnl: 500, currency: 'EUR', date: '20250101' },
  ], { usdTwd: 32 }, { escapeHtml: (v) => String(v), viewCurrency: 'USD', usdRate: 32 });
  assert.match(html, /GBP 交易缺少 IBKR 匯率、也還沒抓到匯率，先用預設匯率估算/);
  assert.match(html, /EUR 是系統不支援的幣別/);
  assert.doesNotMatch(html, /GBP[^<]*未計入/, '預設估的 GBP 是計入的');
});

test('丙-2｜台幣計價時，美元匯率是預設值 → IB 現金流與交易摘要都要標「台幣換算用的美元匯率是預設值」；抓到的不標；USD 計價不標', async () => {
  const { FX_DEFAULT_TWD } = await import('../public/modules/fx-rates.js');
  const income = { ib: { income: { dividends: 100, count: 1 } } };
  const dflt = { escapeHtml, viewCurrency: 'TWD', usdRate: FX_DEFAULT_TWD.USD, usdRateSource: /** @type {'default'} */ ('default') };
  const note = new RegExp(`台幣換算用的美元匯率是預設值 ${FX_DEFAULT_TWD.USD}`);
  assert.match(incomeActivityHtml(income, dflt), note);
  assert.match(tradesActivityHtml([{ symbol: 'A', pnl: 100, currency: 'USD', date: '20250101' }], {}, dflt), note);
  const live = { ...dflt, usdRateSource: /** @type {'live'} */ ('live') };
  assert.doesNotMatch(incomeActivityHtml(income, live), /預設值/);
  const usdView = { ...dflt, viewCurrency: 'USD' };
  assert.doesNotMatch(incomeActivityHtml(income, usdView), /預設值/, 'USD 計價不經台幣換算、不標');
});

test('配息參考卡｜完整期間與未格式化 G 注入 USD 格式器，說明計算口徑', () => {
  const income = {periodBasis:'ib-flex-single-statement-v1',from:'20260115',to:'20260320',dividends:12.5,paymentInLieu:0,count:1,skippedNoFx:0,skippedNoCurrency:0,estimatedNoFx:1};
  const calls=[];
  const html=dividendActivityHtml({ib:{income}}, {escapeHtml,formatCurrency:(...args)=>{calls.push(args);return '<13 USD>';}});
  assert.deepEqual(calls,[[12.5,'USD']]);
  assert.match(html,/2026\/01\/15–2026\/03\/20/);
  assert.match(html,/&lt;13 USD&gt;/);
  assert.match(html,/含匯率估算/);
  assert.match(html,/畫面金額依既有格式四捨五入/);
  assert.match(html,/本次輸入的參考單價/);
  assert.match(html,/不是可買股數或買賣建議/);
  assert.match(html,/替代股息是券商借出股票時代付的現金/);
  assert.match(incomeActivityHtml({ib:{income}},usd),/2026\/01\/15–2026\/03\/20/);
  assert.equal(dividendActivityHtml({ib:{}},{escapeHtml,formatCurrency:()=>{throw Error('沒有收入不能格式化');}}),'');
});

test('配息參考卡｜缺金額不經格式器補零，舊紀錄與惡意日期皆不冒認期間', () => {
  for (const income of [{from:'20260115',to:'20260320'}, {periodBasis:'ib-flex-single-statement-v1',from:'20260115',to:'20260320'}, {from:'<img src=x>',to:'20260131'}]) {
    const html=dividendActivityHtml({ib:{income}}, {escapeHtml,formatCurrency:()=>{throw Error('無資格金額不可格式化');}});
    assert.match(html,/尚未核對|金額不完整/);
    assert.doesNotMatch(html,/<img|稅前配息合計：/);
  }
});

test('投資活動｜交易摘要列出獲利、虧損前十，標題寫「前十」，第十一名不出現', () => {
  const trades = [];
  for (let i = 1; i <= 11; i += 1) {
    trades.push({ symbol: `WIN${String(i).padStart(2, '0')}`, pnl: 1000 - i, currency: 'USD', date: '20260101' });
    trades.push({ symbol: `LOS${String(i).padStart(2, '0')}`, pnl: -(1000 - i), currency: 'USD', date: '20260101' });
  }
  const html = tradesActivityHtml(trades, {}, usd);
  assert.match(html, /已實現獲利 前十/);
  assert.match(html, /已實現虧損 前十/);
  assert.doesNotMatch(html, /前三/);
  for (let i = 1; i <= 10; i += 1) {
    assert.match(html, new RegExp(`WIN${String(i).padStart(2, '0')}<`), `獲利第 ${i} 名要列出`);
    assert.match(html, new RegExp(`LOS${String(i).padStart(2, '0')}<`), `虧損第 ${i} 名要列出`);
  }
  assert.doesNotMatch(html, /WIN11|LOS11/, '第十一名不列');
});

test('投資活動｜交易摘要的期間跟著成交紀錄最早到最晚，不跟 IB 現金流的報表期間', () => {
  // 現金流期間刻意給另一段：期間若讀錯來源，標題會變成 2025/12–2026/12。
  const settings = { ib: { income: { from: '20251212', to: '20261211' } } };
  const html = tradesActivityHtml([
    { symbol: 'NEW', pnl: 5, currency: 'USD', date: '2026-12-15' },
    { symbol: 'OLD', pnl: 5, currency: 'USD', date: '20241105' },
    { symbol: 'BAD', pnl: 5, currency: 'USD', date: '2099-13-01' }
  ], settings, usd);
  assert.match(html, /交易摘要 <span[^>]*>（2024\/11–2026\/12）<\/span>/);
  assert.doesNotMatch(html, /2025\/12/);
  assert.doesNotMatch(html, /2099/, '格式不對的日期不參與期間');
  assert.match(html, /期間＝每次 IBKR 同步保留下來的全部成交；上面的「IB 現金流」只算最近一次同步的報表期間，兩者期間可能不同。/);

  const noDates = tradesActivityHtml([{ symbol: 'X', pnl: 5, currency: 'USD' }], settings, usd);
  assert.match(noDates, /<h3>交易摘要 <button/, '成交都沒有日期時不顯示期間，也不拿現金流期間頂替');
});

test('投資活動｜交易摘要的期間認日期，跟合併成交用的 ibDate 同一套寫法', () => {
  const period = (/** @type {any} */ date) => /交易摘要 <span[^>]*>（(.*?)）<\/span>/.exec(tradesActivityHtml([{ symbol: 'A', pnl: 5, currency: 'USD', date }], {}, usd))?.[1] ?? '';
  for (const [date, readable] of [
    ['20250301', true], ['2025-03-01', true], [' 20250301 ', true], [' 2025-03-01 ', true],
    ['2025-0301', false], ['202503-01', false], ['2025/03/01', false], ['20250230', false], ['', false], [undefined, false]
  ]) {
    assert.equal(ibDate(date), readable ? '2025-03-01' : null, `對照：合併成交讀 ${JSON.stringify(date)}`);
    assert.equal(period(date), readable ? '2025/03–2025/03' : '', `標題讀 ${JSON.stringify(date)}`);
  }
});
