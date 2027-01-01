import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStatement } from '../lib/ib.js';

test('IB Flex 解析：持倉、現金流與多幣別成交損益維持同一口徑', () => {
  const parsed = parseStatement({
    FlexQueryResponse: {
      FlexStatements: {
        FlexStatement: {
          accountId: 'U-SYNTHETIC',
          fromDate: '20260101',
          toDate: '20261231',
          AccountInformation: { currency: 'USD' },
          OpenPositions: {
            OpenPosition: [
              { symbol: 'CSPX', description: 'Synthetic ETF', currency: 'USD', position: '2', costBasisMoney: '1000', markPrice: '600' },
              { symbol: 'VUSA', currency: 'GBP', position: '7', costBasisPrice: '70', markPrice: '77', fxRateToBase: '1.3' },
              { symbol: 'BADFX', currency: 'GBP', position: '7', costBasisPrice: '70', markPrice: '77', fxRateToBase: '-1.3' },
              { symbol: 'ZERO', currency: 'USD', position: '0', costBasisPrice: '99', markPrice: '100' }
            ]
          },
          CashReport: {
            CashReportCurrency: [
              { currency: 'USD', endingSettledCash: '123.45' },
              { currency: 'BASE_SUMMARY', endingCash: '456.78' }
            ]
          },
          EquitySummaryInBase: {
            EquitySummaryByReportDateInBase: [
              { reportDate: '20260101', cash: '100', stock: '1000' },
              { reportDate: '20261231', cash: '-200', stock: '1500' }
            ]
          },
          CashTransactions: {
            CashTransaction: [
              { type: 'Dividends', currency: 'USD', amount: '10' },
              { type: 'Payment In Lieu Of Dividends', currency: 'GBP', amount: '8', fxRateToBase: '1.25' },
              { type: 'Withholding Tax', currency: 'JPY', amount: '-1000' },
              { type: 'Broker Interest Paid', currency: 'EUR', amount: '-5' },
              { type: 'Broker Interest Received', currency: 'USD', amount: '2' },
              { type: 'Other Fees', currency: 'USD', amount: '-3' }
            ]
          },
          Trades: {
            Trade: [
              { symbol: 'AAPL', tradeDate: '20260701', buySell: 'SELL', quantity: '-1', tradePrice: '200', netCash: '200', fifoPnlRealized: '50', currency: 'USD' },
              { symbol: 'CSPX', tradeDate: '20260702', buySell: 'SELL', quantity: '-2', tradePrice: '600', netCash: '1200', fifoPnlRealized: '20', currency: 'GBP', fxRateToBase: '1.25' },
              { symbol: 'EWJ', tradeDate: '20260703', buySell: 'SELL', quantity: '-3', tradePrice: '80', netCash: '240', fifoPnlRealized: '100', currency: 'JPY' }
            ]
          }
        }
      }
    }
  }, (currency) => currency === 'JPY' ? 0.007 : null);

  assert.equal(parsed.account, 'U-SYNTHETIC');
  assert.equal(parsed.accountCount, 1);
  assert.deepEqual(parsed.period, { from: '20260101', to: '20261231' });
  assert.deepEqual(parsed.positions, [{
    symbol: 'CSPX', description: 'Synthetic ETF', currency: 'USD', quantity: 2, avgCost: 500, marketPrice: 600
  }, { symbol: 'VUSA', description: '', currency: 'GBP', quantity: 7, avgCost: 70, marketPrice: 77, fxRateToBase: 1.3 },
  { symbol: 'BADFX', description: '', currency: 'GBP', quantity: 7, avgCost: 70, marketPrice: 77 }], '零股數列不應成為持倉；缺均價時以總成本除股數；匯率不是正數就當作報表沒附');
  assert.deepEqual(parsed.cashByCurrency, { USD: 123.45 });
  assert.equal(parsed.baseSummaryCash, 456.78);
  assert.deepEqual(parsed.equity, { cash: -200, stock: 1500, date: '20261231' }, '淨值摘要採報表最後一日');

  assert.deepEqual(parsed.income, {
    dividends: 10,
    paymentInLieu: 10,
    withholdingTax: -7,
    interestPaid: 0,
    interestReceived: 2,
    other: -3,
    count: 5,
    skippedNoFx: 1,
    skippedNoCurrency: 0,
    estimatedNoFx: 1,
    estimatedCurrencies: ['JPY']
  }, '外幣現金流依 IBKR 匯率、設定或預設估算、估算器回 null（不支援的幣別）才略過的順序換算');

  assert.deepEqual(parsed.trades.map(t => ({ symbol: t.symbol, pnl: t.pnl, pnlBase: t.pnlBase })), [
    { symbol: 'AAPL', pnl: 50, pnlBase: 50 },
    { symbol: 'CSPX', pnl: 20, pnlBase: 25 },
    { symbol: 'EWJ', pnl: 100, pnlBase: null }
  ], 'USD 直通、IBKR 匯率換算；非 USD 缺匯率不可冒充 USD');
});

// ---- 缺幣別不冒充 USD（2026-07-28 修；Codex gpt-5.6-sol 重審發現）----
// `securityTrades` 早就做到「缺 Currency 不猜 USD」，但持股／現金流／ibTrades 三條舊路沒跟上：
// Flex Query 少勾一個 Currency 欄，GBP 100 的股息就被當成 USD 100 加總（少算 27%），
// 而且 skippedNoFx 是 0＝畫面一個字都不會提。這正是專案自己禁止的「默默算錯」。
test('IB 解析｜現金交易缺幣別：有「正的」fxRateToBase 照算；連有效匯率也沒有＝跳過並計入 skippedNoCurrency', () => {
  const parsed = parseStatement({
    FlexQueryResponse: { FlexStatements: { FlexStatement: {
      accountId: 'U-SYNTH',
      CashTransactions: { CashTransaction: [
        { type: 'Dividends', amount: '100', fxRateToBase: '1.27' },   // 缺幣別但有「正的」匯率 → 照算（換算正確；0／負數不算數＝`test/ib-sync-integrity.test.js` 的「IB 現金流｜fxRateToBase 是 0 或負數」那題）
        { type: 'Dividends', amount: '100' },                          // 缺幣別又沒有有效匯率 → 不猜
        { type: 'Dividends', amount: '100', fxRateToBase: '0' },      // 缺幣別＋壞匯率（0）→ 計入 skippedNoCurrency、不進 skippedNoFx
        { type: 'Dividends', amount: '100', fxRateToBase: '-1' },     // 缺幣別＋壞匯率（負數）→ 計入 skippedNoCurrency、不進 skippedNoFx
        { type: 'Broker Interest Received', currency: 'USD', amount: '5' },
      ] },
    } } },
  }, () => null);
  assert.equal(parsed.income.dividends, 127, '有「正的」fxRateToBase 就照算——fxRateToBase 分支與幣別無關（0／負數＝壞值）');
  assert.equal(parsed.income.skippedNoCurrency, 3, '缺幣別且沒有有效匯率（缺、0、負數）＝三列都跳過，不可以當成 USD 100 加總');
  assert.equal(parsed.income.skippedNoFx, 0, '這是「缺幣別」不是「缺匯率」，兩種病要分開計數才修得對地方');
  assert.equal(parsed.income.interestReceived, 5, '正常的列不受影響');
});

test('IB 解析｜成交紀錄缺幣別且沒有有效匯率：currency 留空、pnlBase 為 null（不當 USD 直通進 XIRR）；有正匯率仍照算', () => {
  const parsed = parseStatement({
    FlexQueryResponse: { FlexStatements: { FlexStatement: {
      accountId: 'U-SYNTH',
      Trades: { Trade: [
        { symbol: 'VWRL', tradeDate: '20260701', buySell: 'SELL', quantity: '-1', fifoPnlRealized: '20' },
        { symbol: 'VUAA', tradeDate: '20260702', buySell: 'SELL', quantity: '-1', fifoPnlRealized: '30', fxRateToBase: '1.27' },
        { symbol: 'VEVE', tradeDate: '20260703', buySell: 'SELL', quantity: '-1', fifoPnlRealized: '40', fxRateToBase: '0' },
      ] },
    } } },
  }, () => null);
  assert.equal(parsed.trades[0].currency, '', '不知道就說不知道');
  assert.equal(parsed.trades[0].pnlBase, null, '缺幣別又沒有有效匯率＝算不出基準損益，不可以拿原值冒充');
  assert.equal(parsed.trades[1].pnlBase, 38.1, '有「正的」匯率照算（30 × 1.27）——缺幣別不擋 fxRateToBase 分支');
  assert.equal(parsed.trades[2].pnlBase, null, '缺幣別＋壞匯率（0）＝沒有有效匯率，pnlBase 要 null');
  assert.equal(parsed.trades[2].fxRateToBase, null, '壞匯率不可原樣入庫');
});

test('IB 解析｜持股缺幣別在 parse 層就是空字串（USD 預設只發生在同步寫入，已一併修掉）', () => {
  const parsed = parseStatement({
    FlexQueryResponse: { FlexStatements: { FlexStatement: {
      accountId: 'U-SYNTH',
      OpenPositions: { OpenPosition: { symbol: 'VWRL', position: '10', costBasisPrice: '80', markPrice: '100' } },
    } } },
  }, () => null);
  assert.equal(parsed.positions[0].currency, '');
});

test('列數上限：**跨 statement 累計**（10 份各 3 萬筆＝總量 30 萬筆，以前每份都沒超標就全放行）', async () => {
  const { MAX_IB_ROWS } = await import('../lib/parse-limits.js');
  // 每份都在上限之下（六成），但十份加起來遠遠超過
  const 每份 = Math.floor(MAX_IB_ROWS * 0.6);
  const 一筆 = { type: 'Dividends', amount: '1', currency: 'USD', fxRateToBase: '1' };
  const mkStmt = () => ({
    accountId: 'U-SYNTH', AccountInformation: { currency: 'USD' },
    CashTransactions: { CashTransaction: Array.from({ length: 每份 }, () => 一筆) },
  });

  assert.doesNotThrow(() => parseStatement({
    FlexQueryResponse: { FlexStatements: { FlexStatement: mkStmt() } },
  }, () => 1), '單獨一份在上限之下，必須照常放行');

  let err = /** @type {any} */ (null);
  try {
    parseStatement({
      FlexQueryResponse: { FlexStatements: { FlexStatement: [mkStmt(), mkStmt()] } },
    }, () => 1);
  } catch (e) { err = e; }
  assert.ok(err, '兩份加起來已經超過上限，卻沒被擋——「每份各自檢查」就是這樣被繞過的');
  assert.equal(err.status, 400);
  assert.match(err.message, /現金交易/);
});

// ---- 整條路真的有用到那兩道牆嗎（不是只有「函式本身是對的」）----------------
// ⚠️ 這兩題是補上來的：原本只考 readCappedText／assertXmlRowLimits **本身**，
//    結果把 lib/ib.js 改回 `res.text()`、或把 assertXmlRowLimits 整行刪掉，考題**全綠**。
//    純函式考題證明的是「牆蓋得對」，證明不了「牆有蓋在路上」。這兩題打的是真的 fetchFlex。

/** 假的 IB 伺服器：第一次回 SendRequest 的成功回應，第二次回你給的報表。 @param {string} statementXml */
function fakeIbFetch(statementXml) {
  let call = 0;
  return async () => {
    call++;
    const body = call === 1
      ? '<FlexStatementResponse><Status>Success</Status><ReferenceCode>1</ReferenceCode><Url>https://x/GetStatement</Url></FlexStatementResponse>'
      : statementXml;
    const bytes = new TextEncoder().encode(body);
    return {
      ok: true,
      headers: { get: (/** @type {string} */ k) => (k === 'content-length' ? String(bytes.byteLength) : null) },
      body: (async function* () { yield bytes; })(),
    };
  };
}

/** 數解析器被叫了幾次。「擋在解析之前」要靠它看：解析完才擋的話，丟出來的錯一模一樣。用完要 stop()。 */
async function watchParser() {
  const { XMLParser } = await import('fast-xml-parser');
  const parse = XMLParser.prototype.parse;
  const seen = { parses: 0, stop() { XMLParser.prototype.parse = parse; } };
  XMLParser.prototype.parse = function (/** @type {any} */ ...args) { seen.parses++; return parse.apply(this, /** @type {any} */ (args)); };
  return seen;
}

test('整條路｜IB 回應過大：在 getText 就擋掉（不是等 res.text() 把它整包吃進記憶體）', async () => {
  const { fetchFlex } = await import('../lib/ib.js');
  const { MAX_IB_XML_BYTES } = await import('../lib/parse-limits.js');
  const real = globalThis.fetch;
  // 宣告一個超大的 Content-Length：走 readCappedText 會當場 400，走 res.text() 會開始收
  globalThis.fetch = /** @type {any} */ (async () => ({
    ok: true,
    headers: { get: (/** @type {string} */ k) => (k === 'content-length' ? String(MAX_IB_XML_BYTES + 1) : null) },
    body: { cancel: async () => {}, [Symbol.asyncIterator]: async function* () { yield new Uint8Array(1); } },
    text: async () => 'x'.repeat(10),          // ← 走舊路的話會拿到這個、然後一路無事通過
  }));
  try {
    const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
    assert.ok(err, 'IB 回了一個宣告 40MB+ 的回應，整條路竟然沒有擋——牆沒蓋在路上');
    assert.equal(err.code, 'xml_too_large');
    assert.equal(err.status, 400);
  } finally { globalThis.fetch = real; }
});

test('整條路｜列數上限擋在 parse 之前，而且涵蓋 OpenPosition（以前完全沒數）', async () => {
  const { fetchFlex } = await import('../lib/ib.js');
  const { MAX_IB_ROWS } = await import('../lib/parse-limits.js');
  const real = globalThis.fetch;
  // 20 萬筆持倉：parseStatement 對 OpenPosition **一條上限都沒有**，
  // 所以這一題只有「parse 之前用原始 XML 數」那道牆擋得到。
  const bomb = '<FlexQueryResponse><FlexStatements><FlexStatement accountId="U1">'
    + `<OpenPositions>${'<OpenPosition symbol="X" position="1"/>'.repeat(MAX_IB_ROWS + 1)}</OpenPositions>`
    + '</FlexStatement></FlexStatements></FlexQueryResponse>';
  globalThis.fetch = /** @type {any} */ (fakeIbFetch(bomb));
  const seen = await watchParser();
  try {
    const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
    assert.ok(err, '20 萬筆持倉暢行無阻——列數牆沒蓋在 parse 之前那條路上');
    assert.equal(err.code, 'ib_too_many_rows');
    assert.match(err.message, /持倉/);
    assert.equal(seen.parses, 1, '只解析過第一步那一份：報表要在解析之前就擋下');
  } finally { globalThis.fetch = real; seen.stop(); }
});

test('整條路｜正常份量的報表照常解析得出來（上限不可以誤殺正常同步）', async () => {
  const { fetchFlex } = await import('../lib/ib.js');
  const ok = '<FlexQueryResponse><FlexStatements><FlexStatement accountId="U1" fromDate="20260101" toDate="20261231">'
    + '<AccountInformation currency="USD"/>'
    + '<OpenPositions><OpenPosition symbol="CSPX" currency="USD" position="2" costBasisPrice="500" markPrice="600"/></OpenPositions>'
    + '</FlexStatement></FlexStatements></FlexQueryResponse>';
  const real = globalThis.fetch;
  globalThis.fetch = /** @type {any} */ (fakeIbFetch(ok));
  try {
    const parsed = await fetchFlex('tok', 'qid', () => 1);
    assert.equal(parsed.positions.length, 1, '正常報表被擋掉了＝上限訂得有問題');
    assert.equal(parsed.positions[0].symbol, 'CSPX');
  } finally { globalThis.fetch = real; }
});

test('整條路｜真 XML 經解析器讀出的金額、名稱與識別碼逐欄正確（解析器升版或改選項的回歸守門）', async () => {
  // 為什麼走 fetchFlex、餵 XML 字串：直接把 JS 物件餵給 parseStatement 的題，測不到 fast-xml-parser 這一層；
  // 升版（FIN-055、#756）或改 lib/ib.js 的解析選項時會靜靜變的正是這一層。
  // 本題釘的是 lib/ib.js 現行選項下的讀法：五個標準實體要解碼（公司名常見 S&P、AT&T）；
  // 屬性值一律保持字串——純數字的代號（港股 700）與識別碼不可被轉成數字、空白屬性不可變成 0（parseStatement 靠「空白＝沒有金額」）。
  // 數字字元參照（&#x2014; 這類）刻意不放：2026-12-07 在 5.10.1 與 5.12.1 量到都不解碼，釘住它會把不理想的行為寫成正確答案。
  // 本題不守：兩步的狀態回應 <FlexStatementResponse>（查詢碼、錯誤碼）怎麼讀；那一段由 test/ib-sync-integrity.test.js 守。
  const { fetchFlex } = await import('../lib/ib.js');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<FlexQueryResponse queryName="q" type="AF">
<FlexStatements count="1">
<FlexStatement accountId="U1234567" fromDate="20260101" toDate="20261231" period="LastYear">
<AccountInformation accountId="U1234567" currency="USD"/>
<OpenPositions>
<OpenPosition accountId="U1234567" currency="USD" symbol="CSPX" description="ISHARES CORE S&amp;P 500" position="12.5" costBasisPrice="480.25" costBasisMoney="6003.125" markPrice="600.10"/>
<OpenPosition accountId="U1234567" currency="GBP" symbol="M&amp;G" description="M&amp;G &apos;PLC&apos; &quot;ORD&quot; &lt;X&gt;" position="-100" costBasisPrice="2.5" markPrice="2.75"/>
<OpenPosition accountId="U1234567" currency="HKD" symbol="700" description="TENCENT HOLDINGS LTD" position="100" costBasisPrice="300" markPrice="350"/>
</OpenPositions>
<CashReport>
<CashReportCurrency accountId="U1234567" currency="BASE_SUMMARY" endingCash="-1234.56"/>
<CashReportCurrency accountId="U1234567" currency="USD" endingCash="-2000.5" endingSettledCash="-1999"/>
<CashReportCurrency accountId="U1234567" currency="GBP" endingCash="" endingSettledCash="300.25"/>
</CashReport>
<EquitySummaryInBase>
<EquitySummaryByReportDateInBase reportDate="20261230" cash="-1500" stock="9000"/>
<EquitySummaryByReportDateInBase reportDate="20261231" cash="-1234.56" stock="9876.54"/>
</EquitySummaryInBase>
<CashTransactions>
<CashTransaction currency="USD" fxRateToBase="1" type="Dividends" amount="12.34"/>
<CashTransaction currency="GBP" fxRateToBase="1.27" type="Withholding Tax" amount="-1.5"/>
</CashTransactions>
<Trades>
<Trade accountId="U1234567" currency="USD" symbol="CSPX" tradeDate="20260315" buySell="BUY" quantity="2" tradePrice="500.5" netCash="-1001.35" fifoPnlRealized="0" fxRateToBase="1" transactionID="28712345678" taxes=""/>
</Trades>
</FlexStatement>
</FlexStatements>
</FlexQueryResponse>`;
  const { XMLValidator } = await import('fast-xml-parser');
  assert.equal(XMLValidator.validate(xml), true, '考題餵的必須是合法 XML，否則量到的是解析器對壞輸入的容錯、不是正常讀法');
  const real = globalThis.fetch;
  globalThis.fetch = /** @type {any} */ (fakeIbFetch(xml));
  try {
    const parsed = await fetchFlex('tok', 'qid', () => null);
    assert.equal(parsed.account, 'U1234567');
    assert.equal(parsed.baseCurrency, 'USD');
    assert.deepEqual(parsed.period, { from: '20260101', to: '20261231' });
    assert.deepEqual(parsed.positions, [
      { symbol: 'CSPX', description: 'ISHARES CORE S&P 500', currency: 'USD', quantity: 12.5, avgCost: 480.25, marketPrice: 600.1 },
      { symbol: 'M&G', description: 'M&G \'PLC\' "ORD" <X>', currency: 'GBP', quantity: -100, avgCost: 2.5, marketPrice: 2.75 },
      { symbol: '700', description: 'TENCENT HOLDINGS LTD', currency: 'HKD', quantity: 100, avgCost: 300, marketPrice: 350 },
    ], '持倉的名稱要解碼標準實體、純數字代號要保持字串、數量與價格要讀對（負數＝放空）');
    assert.deepEqual(parsed.cashByCurrency, { USD: -2000.5, GBP: 300.25 },
      'GBP 的期末現金是空白屬性：要退到已交割現金 300.25；變成 0 代表空白屬性被轉成數字了');
    assert.equal(parsed.baseSummaryCash, -1234.56);
    assert.equal(parsed.hasCashReport, true);
    assert.equal(parsed.hasCashDetail, true);
    assert.equal(parsed.cashDetailIncomplete, false);
    assert.deepEqual(parsed.equity, { cash: -1234.56, stock: 9876.54, date: '20261231' }, '官方淨值取最後一列，負現金＝融資');
    assert.equal(parsed.income.count, 2);
    assert.equal(parsed.income.dividends, 12.34);
    assert.ok(Math.abs(parsed.income.withholdingTax - (-1.5 * 1.27)) < 1e-9, `預扣稅要乘報表匯率：${parsed.income.withholdingTax}`);
    assert.deepEqual(parsed.trades, [
      { symbol: 'CSPX', date: '20260315', buySell: 'BUY', quantity: 2, price: 500.5, netCash: -1001.35, pnl: 0, currency: 'USD', fxRateToBase: 1, pnlBase: 0 },
    ], '只有一筆成交時解析器給的是物件不是陣列，也要讀成一筆');
    assert.equal(parsed.rawTrades[0].transactionID, '28712345678',
      '成交識別碼要保持報表原字串：一旦被轉成數字，帶前導零或超過安全整數位數的識別碼就會走樣，去重鍵（lib/services/security-trades.js）跟著變');
    assert.equal(parsed.rawTrades[0].taxes, '', '空白屬性要保持空字串（下游靠它分辨「沒有值」與 0）');
  } finally { globalThis.fetch = real; }
});

test('整條路｜千分位逗號只從寫數字的格子拿掉：代號、名稱、成交編號寫著 1,234 的，原樣留著', async () => {
  const { fetchFlex } = await import('../lib/ib.js');
  const n = '1,234', real = globalThis.fetch;
  globalThis.fetch = /** @type {any} */ (fakeIbFetch(`<FlexQueryResponse><FlexStatements count="1"><FlexStatement accountId="U7"><OpenPositions><OpenPosition symbol="${n}" description="${n}" currency="USD" position="${n}" costBasisPrice="${n}" markPrice="${n}"/></OpenPositions>`
    + `<Trades><Trade accountId="U7" symbol="${n}" description="${n}" tradeDate="20261207" buySell="BUY" quantity="${n}" tradePrice="1" netCash="-${n}" currency="USD" transactionID="${n}" tradeID="${n}" ibExecID="${n}"/></Trades></FlexStatement></FlexStatements></FlexQueryResponse>`));
  try {
    const { positions: [held], rawTrades: [trade] } = await fetchFlex('tok', 'qid', () => null);
    assert.deepEqual([held.symbol, held.description, held.quantity, held.avgCost, held.marketPrice], [n, n, 1234, 1234, 1234]);
    assert.deepEqual(['symbol', 'description', 'transactionID', 'tradeID', 'ibExecID', 'quantity', 'netCash'].map(name => trade[name]), [n, n, n, n, n, '1234', '-1234']);
  } finally { globalThis.fetch = real; }
});

/** 一個數字、一個字的最後一碼寫成編號（`150` → `15&#48;`）。 @param {string} text */
const coded = text => text.replace(/.$/, last => `&#${last.charCodeAt(0)};`);

test('整條路｜報表的匯率是換成帳戶基準幣別的，不一定是換美元的：基準不是美元，股息、成交損益不可以照它乘。美元照原額，其他幣別照設定的匯率估，不支援的說換不了；持股的匯率照留。匯率、基準幣別寫成編號也一樣', async () => {
  const { fetchFlex } = await import('../lib/ib.js');
  const real = globalThis.fetch, mine = { GBP: 1.25, JPY: 0.01 }, rows = [['USD', '100'], ['GBP', '10'], ['JPY', '700'], ['CHF', '5'], ['', '3']];
  /** 同樣五筆，股息和賣出各一份。 @param {(text: string) => string} write @param {string} info @param {string} own @param {string[]} rates */
  const read = async (write, info, own, rates) => {
    const cells = rows.map(([currency, amount], i) => ({ currency, amount, rate: write(rates[i]) }));
    const xml = `<FlexQueryResponse><FlexStatements><FlexStatement accountId="U7" fromDate="20261101" toDate="20261130">${info && `<AccountInformation currency="${write(info)}"/>`}
      <OpenPositions>${own && `<OpenPosition symbol="OWN" currency="${own}" position="7" costBasisPrice="65" markPrice="70" fxRateToBase="1"/>`}<OpenPosition symbol="CSPX" currency="USD" position="7" costBasisPrice="65" markPrice="70" fxRateToBase="${write(rates[0])}"/></OpenPositions>
      <CashTransactions>${cells.map(({ currency, amount, rate }) => `<CashTransaction type="Dividends" currency="${currency}" amount="${amount}" fxRateToBase="${rate}"/>`).join('')}</CashTransactions>
      <Trades>${cells.map(({ currency, amount, rate }) => `<Trade symbol="CSPX" tradeDate="20261102" buySell="SELL" quantity="-1" currency="${currency}" fifoPnlRealized="${amount}" fxRateToBase="${rate}"/>`).join('')}</Trades>
    </FlexStatement></FlexStatements></FlexQueryResponse>`;
    globalThis.fetch = /** @type {any} */ (fakeIbFetch(xml));
    const { income, trades, positions } = await fetchFlex('tok', 'qid', cur => mine[/** @type {'GBP'|'JPY'} */ (cur)] ?? null);
    return { 股息: Number(income.dividends.toFixed(6)), 估的: [income.estimatedNoFx, ...(income.estimatedCurrencies || [])], 換不了: income.skippedNoFx, 沒幣別: income.skippedNoCurrency,
      損益: trades.map(each => (each.pnlBase === null ? null : Number(each.pnlBase.toFixed(6)))), 存的匯率: trades.map(each => each.fxRateToBase), 持股的匯率: positions.find(p => p.symbol === 'CSPX')?.fxRateToBase };
  };
  const yen = ['150', '190', '1', '170', '150'], dollar = ['1', '1.3', '0.007', '1.1', '1.3'], none = [null, null, null, null, null];
  const notDollar = { 股息: 119.5, 估的: [2, 'GBP', 'JPY'], 換不了: 1, 沒幣別: 1, 損益: [100, null, null, null, null], 存的匯率: none, 持股的匯率: 150 };   // 100 ＋ 10 × 1.25 ＋ 700 × 0.01
  const byReport = { 估的: [0], 換不了: 0, 沒幣別: 0 };
  try {
    for (const [name, write] of /** @type {[string, (text: string) => string][]} */ ([['直接寫', text => text], ['寫成編號', coded]])) {
      assert.deepEqual(await read(write, 'JPY', '', yen), notDollar, `${name}：帳戶資料寫著日圓`);
      assert.deepEqual(await read(write, '', 'JPY', yen), notDollar, `${name}：沒有帳戶資料，持股裡匯率是 1 的那一檔是日圓`);
      for (const [info, own] of [['USD', ''], ['', 'usd']]) assert.deepEqual(await read(write, info, own, dollar), { ...byReport, 股息: 127.3, 損益: [100, 13, 4.9, 5.5, 3.9], 存的匯率: [1, 1.3, 0.007, 1.1, 1.3], 持股的匯率: 1 }, `${name}：基準是美元（${info}｜${own}），照報表的匯率`);
    }
    // 看不出基準的，只用 #854 以前讀得懂的匯率：那時當成換美元的。寫成編號的那時當成沒有，跟著用的話，猜錯的會更多
    assert.deepEqual(await read(text => text, '', '', dollar), { ...byReport, 股息: 127.3, 損益: [100, 13, 4.9, 5.5, 3.9], 存的匯率: [1, 1.3, 0.007, 1.1, 1.3], 持股的匯率: 1 }, '看不出基準：直接寫的');
    assert.deepEqual(await read(coded, '', '', yen), notDollar, '看不出基準：寫成編號的');
  } finally { globalThis.fetch = real; }
});

// ============================================================================
// 元素總數上限（Codex 收官審查 #1，2026-07-28）
// ============================================================================
//
// 病根不是「白名單漏了幾個標籤」，是**兩件事**：
//   ① `IB_ROW_TAGS` 是白名單，只數四種標籤——IB 官方還有 CorporateAction／Transfer／
//      InterestAccrual 等十幾種區段完全不受約束（實測 50,001 筆 `<CorporateAction/>` 通過）。
//   ② `MAX_IB_XML_CHARS = 40MB` 本身就是死亡線：實測 40MB 真實排版直接 OOM 打死行程，
//      而那是一份**完全合法、完全被列數牆數到**的報表。把更多標籤加進白名單修不好這個。

test('整條路｜白名單以外的區段也要擋（不然加幾個標籤名就被繞過）', async () => {
  const { fetchFlex } = await import('../lib/ib.js');
  const { MAX_IB_XML_ELEMENTS } = await import('../lib/parse-limits.js');
  const real = globalThis.fetch;
  // CorporateAction 不在 IB_ROW_TAGS 裡，但它是 IB 官方 Flex Query 真的會產生的區段
  const rows = '<CorporateAction/>'.repeat(MAX_IB_XML_ELEMENTS + 10);
  const xml = `<FlexQueryResponse><FlexStatements count="1"><FlexStatement><CorporateActions>${rows}</CorporateActions></FlexStatement></FlexStatements></FlexQueryResponse>`;
  globalThis.fetch = /** @type {any} */ (fakeIbFetch(xml));
  const seen = await watchParser();
  try {
    const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
    assert.ok(err, '白名單以外的區段暢行無阻——總量牆沒蓋在 parse 之前那條路上');
    assert.equal(err.code, 'ib_too_many_elements');
    assert.equal(err.status, 400);
    assert.match(err.message, /縮短/, '訊息要告訴使用者「該做什麼」');
    assert.equal(seen.parses, 1, '只解析過第一步那一份：報表要在解析之前就擋下');
  } finally { globalThis.fetch = real; seen.stop(); }
});

test('整條路｜連「還沒出現過的未來區段」也要擋（防止有人把牆改回白名單）', async () => {
  // ⚠️ 這一題**刻意不寫死任何真實標籤名**。寫死的話，下一個人把總量牆改回
  //    「再加四個名字進 IB_ROW_TAGS」也照樣綠——那正是 Codex #1 的原病。
  const { fetchFlex } = await import('../lib/ib.js');
  const { MAX_IB_XML_ELEMENTS } = await import('../lib/parse-limits.js');
  const real = globalThis.fetch;
  try {
    // ⚠️ 標籤名要**短**：`<FutureSectionWeHaventSeen/>` 是 28 bytes，50 萬個就是 14MB，
    //    會先撞到位元組上限（那也是對的，只是不是這一題要考的東西）。
    //    這裡要單獨考「元素數」這道牆，所以讓位元組數遠低於上限。
    //    `Zq9` 是刻意虛構的名字——**這一題的重點就是「連沒見過的區段也要擋」**，
    //    寫死真實標籤名的話，下一個人把牆改回白名單也照樣綠。
    // 後五種的開頭不是英文字母（FIN-079）：解析器照樣把每一個做成一個節點，數的時候也不可漏掉。
    for (const one of ['<Transfer/>', '<IntAcc/>', '<Zq9/>', '<Xyz/>', '<é/>', '<:/>', '<1/>', '<!a/>', '<?a?>']) {
      const xml = `<FlexQueryResponse><FlexStatements count="1"><FlexStatement>${one.repeat(MAX_IB_XML_ELEMENTS + 10)}</FlexStatement></FlexStatements></FlexQueryResponse>`;
      globalThis.fetch = /** @type {any} */ (fakeIbFetch(xml));
      const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
      assert.equal(err?.code, 'ib_too_many_elements', `${one} 沒被擋——牆退化成白名單了`);
    }
  } finally { globalThis.fetch = real; }
});

test('整條路｜第一步（送出請求）的回應也在解析前數元素：超標當場停、不往下打第二步', async () => {
  // FIN-065：getText 只限位元組；同樣的位元組數塞滿極小元素，解析時的記憶體高得多
  // （量測見 lib/parse-limits.js 的 MAX_IB_XML_ELEMENTS）。這一題考的是第一步那一次解析。
  const { fetchFlex } = await import('../lib/ib.js');
  const { MAX_IB_XML_ELEMENTS, MAX_IB_XML_CHARS } = await import('../lib/parse-limits.js');
  const head = '<FlexStatementResponse><Status>Success</Status><ReferenceCode>1</ReferenceCode>';
  const real = globalThis.fetch;
  /** 第一步回這一段文字，走一次 fetchFlex；回傳丟出來的錯與打了幾次。 @param {string} text @param {number=} declared 回應自己宣告的長度 */
  const firstStep = async (text, declared) => {
    const bytes = new TextEncoder().encode(text);
    let calls = 0;
    globalThis.fetch = /** @type {any} */ (async () => {
      calls++;
      return {
        ok: true,
        headers: { get: (/** @type {string} */ k) => (k === 'content-length' ? String(declared ?? bytes.byteLength) : null) },
        body: Object.assign((async function* () { yield bytes; })(), { cancel: async () => {} }),
      };
    });
    const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
    return { err, calls };
  };
  const seen = await watchParser();
  try {
    // 對照：元素沒有超標時，解析器真的有被叫到（叫不到的話，下面的「0 次」什麼都沒證明）。用被拒絕的回應，才會停在第一步
    await firstStep('<FlexStatementResponse><Status>Fail</Status></FlexStatementResponse>');
    assert.equal(seen.parses, 1, '前提：看得到解析器被叫到');
    for (const one of ['<a/>', '<é/>', '<?a?>']) {
      seen.parses = 0;
      const { err, calls } = await firstStep(`${head}${one.repeat(MAX_IB_XML_ELEMENTS)}`);
      assert.equal(seen.parses, 0, `${one}：要在解析之前就擋下`);
      assert.ok(err, '第一步的回應元素超過上限，整條路竟然沒有擋');
      assert.equal(err.code, 'ib_too_many_elements', `${one}：要由數元素那道牆擋下（實際：${err.code ?? err.message}）`);
      assert.equal(err.status, 400);
      assert.equal(calls, 1, `第一步被擋就該停＝只有一次請求，實際 ${calls} 次`);
      assert.match(err.message, /還沒拿到報表/);
      assert.doesNotMatch(err.message, /縮短/, '這一步還沒有報表，叫人縮短報表期間沒有用');
    }
    // 位元組那道牆在第一步也換成同一句（FIN-079）。
    const big = await firstStep(head, MAX_IB_XML_CHARS + 1);
    assert.equal(big.err?.code, 'xml_too_large');
    assert.equal(big.err?.status, 400);
    assert.match(big.err.message, /還沒拿到報表/);
    assert.doesNotMatch(big.err.message, /縮短/);
  } finally { globalThis.fetch = real; seen.stop(); }
});

/** 一份真實排版的報表（成交帶 50 個屬性、合法巢狀），剛好塞滿位元組上限：扣掉外殼，塞得下幾列就幾列，剩下的補空白。 */
async function fullReport() {
  const { MAX_IB_XML_BYTES } = await import('../lib/parse-limits.js');
  const one = `<Trade ${Array.from({ length: 50 }, (_, i) => `a${i}="v${i}0000"`).join(' ')}/>`;
  const wrap = (/** @type {string} */ inside) => `<FlexQueryResponse><FlexStatements count="1"><FlexStatement><Trades>${inside}</Trades></FlexStatement></FlexStatements></FlexQueryResponse>`;
  const rows = Math.floor((MAX_IB_XML_BYTES - wrap('').length) / one.length), xml = wrap(one.repeat(rows)).padEnd(MAX_IB_XML_BYTES);
  assert.equal(Buffer.byteLength(xml), MAX_IB_XML_BYTES, '前提：剛好塞滿');
  return { xml, rows };
}

test('位元組上限是「從 512MB 這台機器推導出來」的，不是憑感覺——用子行程真的驗一次：剛好塞滿的讀得完，裡面有中文也一樣；多一個位元組就停，字數沒有超過也停', async () => {
  // ⚠️ 這一題是整組裡最重要的：它把「40MB 是怎麼來的」從註解變成**可重跑的事實**。
  //    舊的 40MB 沒有任何量測背書，而實測它就是死亡線。這一題會在有人把上限調回去時直接紅。
  const { spawnSync } = await import('node:child_process');
  const { XMLValidator } = await import('fast-xml-parser');
  const { MAX_IB_XML_BYTES, MAX_IB_XML_CHARS } = await import('../lib/parse-limits.js');
  const { xml, rows } = await fullReport();
  // 一個中文字是三個位元組、一個字：位元組多一個，字數反而少一個。後面還有一道量字數的，只多一個空格的話是它擋的，看不出邊收邊數的這一道有沒有在數
  const wide = xml.replace('v00000', '元0000');
  // 有一個不是英文的字，整份在記憶體裡就變成一個字兩個位元組；「從頭到尾都是准的字」那種比法（lib/ib.js 的 ILLEGAL 為什麼反過來寫），也只有遇到這種的才會讀到一半丟例外
  const mixed = xml.replace('v00000', '元000');
  assert.ok(Buffer.byteLength(mixed) === MAX_IB_XML_BYTES && mixed.includes('元'), '前提：有中文，還是剛好塞滿');
  assert.ok(Buffer.byteLength(wide) === MAX_IB_XML_BYTES + 1 && wide.length < MAX_IB_XML_CHARS, '前提：位元組超過、字數沒有');
  assert.equal(XMLValidator.validate(xml.trim()), true, '考題的排版必須是合法巢狀——閉合順序寫錯過一次，解析器不驗證照樣過，但那就不是真實 IB 排版了');
  // 走的是真的 fetchFlex（只換掉網路）：量大小、檢查標籤、讀進來、整理成成交都算在內，不是只跑一次解析器。報表從標準輸入給子行程。
  // 說了長度（Content-Length）的在收之前就擋，沒說的邊收邊數，兩道各考一次；印出讀到幾筆成交：「活著」與「讀得完整」是兩件事
  const script = `
    const { readFileSync } = await import('node:fs');
    const { fetchFlex } = await import(${JSON.stringify(new URL('../lib/ib.js', import.meta.url).href)});
    const xml = readFileSync(0, 'utf8');
    for (const body of [xml, xml.replace('v00000', '元000'), xml + ' ', xml.replace('v00000', '元0000')]) for (const told of [false, true]) {
      const answers = ['<FlexStatementResponse><Status>Success</Status><ReferenceCode>1</ReferenceCode></FlexStatementResponse>', body];
      globalThis.fetch = async () => { const text = answers.shift(); return new Response(text, told ? { headers: { 'content-length': String(Buffer.byteLength(text)) } } : {}); };
      console.log(await fetchFlex('tok', 'qid', () => 1).then(r => r.trades.length, e => e.code + ' ' + answers.length));
    }`;
  const r = spawnSync(process.execPath, ['--max-old-space-size=400', '--input-type=module', '-e', script], { encoding: 'utf8', input: xml, timeout: 120_000 });
  assert.equal(r.status, 0,
    `一份塞滿上限（${Math.round(xml.length / 1048576)}MB）的真實排版報表，` +
    `在模擬 Render 的 400MB heap 下必須讀得完。實際 exit=${r.status} signal=${r.signal}。\n${r.stderr.slice(-300)}\n` +
    '這一題紅了代表位元組上限訂得太高——它必須從目標機器的記憶體推導，不是憑感覺。');
  assert.deepEqual(r.stdout.trim().split('\n'), [...Array(4).fill(`${rows}`), ...Array(4).fill('xml_too_large 0')],
    '前兩行：塞滿的兩種都要讀到每一筆，靜默丟列也要紅。後面四行：多一個位元組的都要停');
});

test('元素上限對真實報表要有二十倍以上的餘裕（別把牆訂到誤殺）', async () => {
  const { MAX_IB_XML_ELEMENTS, countXmlElements, assertXmlElementLimit } = await import('../lib/parse-limits.js');
  // 一份「塞滿到位元組上限」的真實排版報表有多少元素？整份拿來數，外殼也算
  const { xml, rows } = await fullReport(), realistic = countXmlElements(xml);
  assert.equal(realistic, rows + 4);
  assert.ok(MAX_IB_XML_ELEMENTS / realistic >= 20,
    `元素上限對「塞滿的真實報表」（${realistic} 個元素）只有 ${(MAX_IB_XML_ELEMENTS / realistic).toFixed(1)} 倍餘裕，太緊`);
  // 結束標籤不算（算了的話，成對寫的元素會重複數）；其餘每一個 `<` 都算：註解與宣告多數幾個不會誤擋，少數一種就是一個洞（FIN-079）
  assert.equal(countXmlElements('<a/><b></b>'), 2, '結束標籤不算');
  assert.equal(assertXmlElementLimit('<a/>'.repeat(500_000)), 500_000, '剛好 50 萬個照收');
  assert.throws(() => assertXmlElementLimit('<a/>'.repeat(500_001)), { code: 'ib_too_many_elements' });
  assert.equal(countXmlElements('<é/><:/><1/><!a/><?a?><![CDATA[x]]><!-- x -->'), 7);
  for (let c = 1; c < 128; c++) if (c !== 47) assert.equal(countXmlElements(`<${String.fromCharCode(c)}/>`), 1, `< 後面接第 ${c} 號字元也要算`);
});
