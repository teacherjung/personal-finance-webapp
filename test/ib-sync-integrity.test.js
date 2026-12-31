// IB 同步與匯率的「數字不可靜靜失真」考題（夜班稽核第二批A，2026-08-05）
//
// 起因＝2026-08-04 夜班突變體檢：`lib/ib.js` 與 `lib/services/ib-sync.js` 有八處
// 「註解自己寫明理由」的規則，弄壞之後 1487 題全綠——也就是那些理由目前沒有任何考題背書。
// 本檔補的就是那八處。共同的病型是本專案最貴的一種：**數字錯了卻沒有任何註記**
//（畫面照樣說「同步完成」、旗標是 0），使用者看不到自己的淨值/收入被算錯。
//
// 隔離：`STORE_FILE` 指向 os 暫存檔（同 robustness.test.js 規矩），絕不碰真實 `data/`。
// 手法：`syncIb(fakeFetch)` 注入合成的 Flex 解析結果（不打真 IB）；解析層的題直接餵 XML 物件給
// `parseStatement`。每一題都釘住「規則被弄壞時會怎麼錯」，不是只檢查現況跑得過。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inspect } from 'node:util';

const TEST_STORE = join(tmpdir(), `finance-ib-integrity-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const store = await import('../lib/store.js');
const { parseStatement, fetchFlex } = await import('../lib/ib.js');
const { syncIb } = await import('../lib/services/ib-sync.js');
const { buildSummary } = await import('../lib/derive.js');

after(() => {
  for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm', '.json']) {
    try { rmSync(TEST_STORE + suf); } catch { /* 可能不存在 */ }
  }
});

/** 合成一份「只有現金交易」的 Flex 回應（其餘區塊留空，避免無關旗標干擾）。
 * @param {Record<string, any>[]} cashTransactions */
function flexWithCash(cashTransactions) {
  return {
    FlexQueryResponse: {
      FlexStatements: {
        FlexStatement: {
          accountId: 'U-TEST',
          AccountInformation: { currency: 'USD' },
          CashTransactions: { CashTransaction: cashTransactions },
        },
      },
    },
  };
}

/** syncIb 用的假解析結果（欄位齊全的空殼，測哪一項就覆蓋哪一項）。
 * @param {Record<string, any>} over */
function fakeParsed(over = {}) {
  return async () => ({
    positions: [], cashByCurrency: {}, equity: null, income: null, trades: [],
    account: 'U-TEST', period: {}, ...over,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 一、匯率欄的空值與非正值：不可乘成 0 元收入（lib/ib.js 的 fx / est 兩道）
// ─────────────────────────────────────────────────────────────────────────────

test('IB 現金流｜fxRateToBase 是空字串／null → 走「缺匯率」路線，不可被算成 0 元收入', () => {
  // ⚠️ 病因：`Number('')` 與 `Number(null)` 都是 0、都通過 Number.isFinite ⇒ 若不先判空值，
  //    GBP 100 的股息會被乘 0 變成 0 元，而且 income.count++ ⇒ 畫面顯示「已計入」、
  //    skippedNoFx 是 0＝一個字都不提醒。同檔 cashAmt 上方註解早就點名過這個病
  //    （「Number('') 是 0，把空白當成零會直接清空真實現金」），匯率欄是同型缺口。
  for (const blank of ['', null]) {
    const parsed = parseStatement(flexWithCash([
      { type: 'Dividends', currency: 'GBP', amount: '100', fxRateToBase: blank },
    ]), () => null);
    const inc = parsed.income;
    assert.equal(inc?.dividends, 0, `fxRateToBase=${JSON.stringify(blank)}：不可有金額進股息`);
    assert.equal(inc?.count, 0, '不可計入筆數（計入＝畫面說「已計入」）');
    assert.equal(inc?.skippedNoFx, 1,
      `fxRateToBase=${JSON.stringify(blank)} 應落「缺匯率」計數——`
      + '被當成匯率 0 的話金額歸零卻標成已計入，使用者看不到股息不見了');
  }
});

test('IB 現金流｜設定的估算匯率是 0 或負數 → 落 skippedNoFx，不可標成「已用設定匯率估算」', () => {
  // ⚠️ `if (est != null && est > 0)` 的 `> 0` 是承重的：使用者手打成 0、或設定欄被清空成 0 時，
  //    金額會乘 0 變 0 並計入 estimatedNoFx ⇒ 畫面標「已用設定匯率估算」，實際上整筆消失。
  for (const bad of [0, -1.5]) {
    const parsed = parseStatement(flexWithCash([
      { type: 'Dividends', currency: 'JPY', amount: '10000' },   // 無 fxRateToBase、非 USD ⇒ 走估算路
    ]), () => bad);
    const inc = parsed.income;
    assert.equal(inc?.skippedNoFx, 1, `估算匯率=${bad}：應落「缺匯率」而不是估算`);
    assert.equal(inc?.estimatedNoFx, 0, `估算匯率=${bad}：不可標成「已用設定匯率估算」`);
    assert.equal(inc?.dividends, 0, '不可有 0 元金額混進股息');
    assert.equal(inc?.count, 0, '不可計入筆數');
  }
  // 反面（防止整段被關掉也綠）：正常估算匯率仍要照走估算路。
  const ok = parseStatement(flexWithCash([
    { type: 'Dividends', currency: 'JPY', amount: '10000' },
  ]), () => 0.0064);
  assert.equal(ok.income?.estimatedNoFx, 1, '合法估算匯率要照常估算並標註');
  assert.equal(ok.income?.skippedNoFx, 0);
  assert.ok((ok.income?.dividends ?? 0) > 0, '合法估算要真的換出金額');
});

test('IB 現金流｜fxRateToBase 是 0 或負數 → 視同沒有報表匯率（USD 直通／設定或預設估算／不計入分支），不可乘成 0 元／負值還標「已計入」', () => {
  // ⚠️ 病因：`Number.isFinite(0)` 是 true——0 不是匯率，是報表壞值。照乘的話 GBP 100 的股息
  //    變 0 元、count++ ⇒ 畫面「已計入」、skippedNoFx=0 零提醒；負數更會把收入變成支出。
  //    同檔題名關鍵字「fxRateToBase 是空字串／null」那題釘的是空字串／null，
  //    這一題釘的是 #407 複審當時記錄在案、當時沒做的 0／負數：正值牆。
  for (const bad of ['0', '-1.3']) {
    const parsed = parseStatement(flexWithCash([
      { type: 'Dividends', currency: 'GBP', amount: '100', fxRateToBase: bad },
    ]), () => null);   // 設定也沒有估算匯率 ⇒ 唯一誠實的出路＝skippedNoFx
    const inc = parsed.income;
    assert.equal(inc?.dividends, 0, `fxRateToBase=${bad}：不可有金額進股息`);
    assert.equal(inc?.count, 0, `fxRateToBase=${bad}：不可計入筆數（計入＝畫面說「已計入」）`);
    assert.equal(inc?.skippedNoFx, 1,
      `fxRateToBase=${bad} 應落「缺匯率」計數——乘 0 歸零／乘負變號都比「少一筆」更難察覺`);
  }
  // 反面（防「一律 skip」的過度修法）：壞 fx 只是失去「報表 fxRateToBase」這個來源，USD 直通與設定或預設估算仍照走。
  // ①壞 fx＋幣別是 USD ⇒ 走 USD 直通分支，金額照原值計入。
  const usd = parseStatement(flexWithCash([
    { type: 'Dividends', currency: 'USD', amount: '100', fxRateToBase: '0' },
  ]), () => null);
  assert.equal(usd.income?.dividends, 100, '壞 fx 的 USD 列要走直通、不可被 skip');
  assert.equal(usd.income?.skippedNoFx, 0);
  assert.equal(usd.income?.count, 1);
  // ②壞 fx＋非 USD＋設定有估算匯率 ⇒ 走設定估算分支並標註。
  const est = parseStatement(flexWithCash([
    { type: 'Dividends', currency: 'JPY', amount: '10000', fxRateToBase: '-2' },
  ]), () => 0.0064);
  assert.equal(est.income?.estimatedNoFx, 1, '壞 fx 的非 USD 列要走設定或預設估算並標註');
  assert.equal(est.income?.skippedNoFx, 0);
  assert.ok((est.income?.dividends ?? 0) > 0, '估算要真的換出金額');
});

/** 合成一份「只有成交」的 Flex 回應（其餘區塊留空）。 @param {Record<string, any>[]} tradeRows */
function flexWithTrades(tradeRows) {
  return {
    FlexQueryResponse: {
      FlexStatements: {
        FlexStatement: {
          accountId: 'U-TEST',
          AccountInformation: { currency: 'USD' },
          Trades: { Trade: tradeRows },
        },
      },
    },
  };
}

test('IB 成交｜fxRateToBase 是 0 或負數 → 匯率欄正規化成 null，pnlBase 依幣別（USD 直通保留原損益、非 USD 才 null），不可歸零或變號', () => {
  // ⚠️ 病因鏈：後端 `pnl * 0 = 0` 寫進 pnlBase，而前端 tradePnlBase（portfolio-calculations.js）
  //    先看 pnlBase != null、才看 fxRateToBase > 0 ⇒ 後端存了 0，前端的 fxRateToBase > 0
  //    分支就不會被評估——GBP 賣出的已實現損益靜靜消失（或變號）進交易摘要與 XIRR。
  const bads = ['0', '-1.27'];
  const parsed = parseStatement(flexWithTrades(bads.map(fx => ({
    symbol: 'HSBA', tradeDate: '20260810', buySell: 'SELL', quantity: '-10',
    tradePrice: '7', netCash: '70', fifoPnlRealized: '250', currency: 'GBP', fxRateToBase: fx,
  }))), () => null);
  assert.equal(parsed.trades.length, 2);
  for (const [i, t] of parsed.trades.entries()) {
    assert.equal(t.pnlBase, null,
      `fxRateToBase=${bads[i]}：pnlBase 要 null（前端 tradePnlBase() 收到 null 才會走它自己的具名分支；0 會被當成合法損益），不可是 0／負值`);
    assert.equal(t.fxRateToBase, null,
      '壞匯率不可原樣入庫——前端 tradePnlBase() 的 fxRateToBase 分支讀它，要看到「缺」而不是 0');
  }
  // 反面：合法匯率照算；USD 列在壞 fx 下走 USD 直通分支（pnlBase＝原損益）。
  const ok = parseStatement(flexWithTrades([
    { symbol: 'HSBA', tradeDate: '20260810', buySell: 'SELL', quantity: '-10',
      tradePrice: '7', netCash: '70', fifoPnlRealized: '250', currency: 'GBP', fxRateToBase: '1.27' },
    { symbol: 'VOO', tradeDate: '20260810', buySell: 'SELL', quantity: '-1',
      tradePrice: '400', netCash: '400', fifoPnlRealized: '50', currency: 'USD', fxRateToBase: '0' },
  ]), () => null);
  assert.equal(ok.trades[0].pnlBase, 250 * 1.27, '合法匯率要真的換算，不可一律 null');
  assert.equal(ok.trades[0].fxRateToBase, 1.27);
  assert.equal(ok.trades[1].pnlBase, 50, '壞 fx 的 USD 列要走直通（pnlBase＝原損益）');
});

// ─────────────────────────────────────────────────────────────────────────────
// 二、Flex 取報表的錯誤處理：fail-closed 與 1019 白名單（lib/ib.js 三道）
// ─────────────────────────────────────────────────────────────────────────────

/** 假 IB 伺服器：依序回傳給定的 XML（第一份是 SendRequest 的回應）。
 * `fetch.calls` 會記錄總共被打了幾次——**次數本身就是契約**（Codex #407 r1 H①：
 * 只驗最終錯誤訊息的話，「偷偷重試一次、第二次才丟同一個錯」照樣綠）。
 * `fetch.urls` 依序記下每次請求的網址：第二步帶哪個查詢碼由第一步的回應決定，送去哪裡不由它決定。
 * @param {(string|Uint8Array)[]} xmls 文字，或直接給位元組 */
function fakeIbSequence(xmls) {
  const fn = /** @type {any} */ (async (/** @type {string} */ url) => {
    fn.urls.push(String(url));
    const body = xmls[Math.min(fn.calls++, xmls.length - 1)];
    const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
    return {
      ok: true,
      headers: { get: (/** @type {string} */ k) => (k === 'content-length' ? String(bytes.byteLength) : null) },
      body: (async function* () { yield bytes; })(),
    };
  });
  fn.calls = 0;
  fn.urls = [];
  return fn;
}

/** 把 ~ 換成這一個位元組。 @param {string} text @param {number} byte */
const withByte = (text, byte) => Uint8Array.from(Buffer.from(text), each => each === 0x7E ? byte : each);
const SEND_OK = '<FlexStatementResponse><Status>Success</Status><ReferenceCode>1</ReferenceCode>'
  + '<Url>https://x/GetStatement</Url></FlexStatementResponse>';
/** 同步會讀的報表區段，和那一段裡的一列叫什麼（沒有列的是空字串）。問 parseStatement 自己，不照 lib/ib.js 的清單抄：這裡走得到的讀法多了一種、清單忘了列，下面用到的題就會紅。要有某個值才會去讀的，問不出來。
 *  標籤是大寫開頭的，小寫開頭的是屬性。 @type {Record<string, string>} */
const ROWS = {};
const listen = (/** @type {(tag: string) => any} */ on) => new Proxy({}, { get: (_, key) => typeof key === 'string' && /^[A-Z]/.test(key) ? on(key) : undefined });
parseStatement({ FlexQueryResponse: { FlexStatements: { FlexStatement: listen(section => { ROWS[section] ??= ''; return listen(row => {
  assert.ok(!ROWS[section] || ROWS[section] === row, `${section} 裡讀了兩種列（${ROWS[section]}、${row}）：lib/ib.js 的清單一段只記一種，下面的樣本也是`);
  ROWS[section] = row;
}); }) } } });
assert.ok(ROWS.Trades === 'Trade' && ROWS.AccountInformation === '', '前提：問得出它讀了什麼');
/** 有列的那幾段。 */ const SECTIONS = Object.keys(ROWS).filter(name => ROWS[name]);
const REPORT_OK = '<FlexQueryResponse><FlexStatements><FlexStatement accountId="U-OK">'
  + '<AccountInformation currency="USD"/><OpenPositions/></FlexStatement></FlexStatements></FlexQueryResponse>';

test('IB 第一步｜Flex 拒絕請求（Status 不是 Success）→ 立刻丟出它的原因，不可帶著空 code 往下走', async () => {
  // ⚠️ 判準是 `!== 'Success'` 而不是 `=== 'Failure'`：Status 缺失或寫別的字（IB 曾回 Warn）
  //    都必須擋。放行的後果＝ReferenceCode 是 undefined 繼續打第二步，
  //    使用者看不到「請檢查 Token 與 Query ID」，只拿到後面某個難懂的錯。
  const real = globalThis.fetch;
  for (const status of ['Fail', 'Warn', undefined]) {
    const statusTag = status === undefined ? '' : `<Status>${status}</Status>`;
    const fake = fakeIbSequence([
      `<FlexStatementResponse>${statusTag}<ErrorMessage>Invalid token</ErrorMessage></FlexStatementResponse>`,
    ]);
    globalThis.fetch = /** @type {any} */ (fake);
    try {
      const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
      assert.ok(err, `Status=${status}：IB 拒絕了請求，卻沒有擋下來`);
      assert.match(err.message, /Invalid token/,
        '要把 IB 給的原因原樣帶出來（不然使用者不知道是 Token 還是 Query ID 的問題）');
      // ⚠️ 次數也是契約（Codex #407 r2 M③）：第一步就該停，不可偷偷往下打第二步。
      assert.equal(fake.calls, 1,
        `第一步被拒就該停＝只有一次請求，實際 ${fake.calls} 次（往下打＝帶著空的 ReferenceCode 走）`);
    } finally { globalThis.fetch = real; }
  }
});

test('IB 第一步｜回來的連狀態回應都不是（空白、一般網頁、斷在半路）、或說成功卻沒有剛好一個查詢碼 → 停在這一步，說看不懂，不叫人去查 Token；拒絕了只是沒寫原因，才叫人查', async () => {
  const real = globalThis.fetch;
  const token = 'token-07/7+7';
  const unreadable = 'IB 這次的回應看不懂，你的資料沒有動。請稍後再試。';
  try {
    for (const [body, said] of [
      ['', unreadable],
      ['<html><body><h1>Service unavailable</h1></body></html>', unreadable],
      [`<FlexStatementResponse><Status>Success</Status><ReferenceCode of="${token}`, unreadable],   // 解析器的原句會夾著這一段
      // 斷在半路，前面那幾個標籤照樣讀得出來：沒有查詢碼、或有查詢碼但是沒有收尾
      ['<FlexStatementResponse><Status a="1">Success</Status>', unreadable], ['<FlexStatementResponse><Status>Success</Status><ReferenceCode>7</ReferenceCode>', unreadable],
      // 往下走的話，會拿 undefined、空白或 [object Object] 去取報表。寫在 CDATA 裡的空白、看不見的字元，解析器不會拿掉
      ...['', '<ReferenceCode/>', ...[' ', '<![CDATA[   ]]>', '<![CDATA[\n\t]]>', '\u200b'].map(blank => `<ReferenceCode>${blank}</ReferenceCode>`), '<ReferenceCode>7</ReferenceCode><ReferenceCode>77</ReferenceCode>', '<ReferenceCode><a>7</a></ReferenceCode>']
        .map(code => [`<FlexStatementResponse><Status>Success</Status>${code}</FlexStatementResponse>`, unreadable]),
      ['<FlexStatementResponse><Status>Fail</Status></FlexStatementResponse>', 'IB 拒絕請求：未知錯誤（請檢查 Token 與 Query ID）'],
    ]) {
      const fake = fakeIbSequence([body]);
      globalThis.fetch = /** @type {any} */ (fake);
      const err = await fetchFlex(token, 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
      assert.equal(err?.message, said, body || '空白');
      assert.ok(!inspect(err, { depth: 9 }).includes(token), '收到的那一段不可以跟著錯誤帶出去');
      assert.equal(fake.calls, 1, `${body || '空白'}：停在第一步，實際 ${fake.calls} 次`);
    }
  } finally { globalThis.fetch = real; }
});

test('IB 第一步｜說成功時給的查詢碼：裡面有英文字母或數字的，原樣送去取報表；一個都沒有的，停在這一步。給的能不能用，由 IBKR 在下一步說', async () => {
  const real = globalThis.fetch;
  try {
    // 鍵盤打得出來的 ASCII 一個一個試；後面幾個是好幾個字的，和不在 ASCII 裡的
    for (const code of [...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)), '___', '７', '碼', '\u00a0', '0123', 'A-7_7', '_7_']) {
      const fake = fakeIbSequence([`<FlexStatementResponse><Status>Success</Status><ReferenceCode>${code.replace('&', '&amp;').replace('<', '&lt;')}</ReferenceCode></FlexStatementResponse>`,
        '<FlexStatementResponse><ErrorCode>1017</ErrorCode></FlexStatementResponse>']);
      globalThis.fetch = /** @type {any} */ (fake);
      const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
      const given = [...code].some(each => (each >= '0' && each <= '9') || (each >= 'A' && each <= 'Z') || (each >= 'a' && each <= 'z'));
      assert.deepEqual([fake.calls, err?.message], given ? [2, 'IB 取得報表失敗：1017'] : [1, 'IB 這次的回應看不懂，你的資料沒有動。請稍後再試。'], `「${code}」`);
      if (given) assert.equal(new URL(fake.urls[1]).searchParams.get('q'), code, '原樣送出去');
    }
  } finally { globalThis.fetch = real; }
});

test('IB 第二步｜非 1019 的錯誤碼立刻失敗（不可當成「還在產生中」重試到逾時）', async () => {
  // ⚠️ 1019＝報表還在產生中（唯一該重試的）。Token 過期、Query 被刪等真實錯誤若也被當成 1019，
  //    會重試 15 次共 45 秒，最後只吐「IB 報表準備逾時，請稍後再試」——
  //    把「可修的設定錯誤」講成「暫時性問題」，使用者會一直重試。
  const real = globalThis.fetch;
  const fake = fakeIbSequence([
    SEND_OK,
    '<FlexStatementResponse><ErrorCode>1020</ErrorCode><ErrorMessage>Invalid request or unable to validate request.</ErrorMessage></FlexStatementResponse>',
  ]);
  globalThis.fetch = /** @type {any} */ (fake);
  try {
    const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
    assert.ok(err, '非 1019 的錯誤碼必須當場失敗');
    assert.match(err.message, /unable to validate request/, '要把 IB 的錯誤訊息帶出來');
    assert.doesNotMatch(err.message, /逾時/, '不可退化成「逾時」——那會把可修的錯講成暫時性問題');
    // ⚠️ **次數也是契約**（Codex #407 r1 H①）：只驗訊息的話，「偷偷重試一次、
    //    第二次才丟同一個錯」會照樣綠——而那正是「把可修的設定錯當成暫時性問題」的行為。
    assert.equal(fake.calls, 2,
      `非 1019 的錯誤碼必須「立刻」失敗＝總共只有兩次請求（SendRequest 1＋GetStatement 1），實際 ${fake.calls} 次`);
  } finally { globalThis.fetch = real; }
});

test('IB 第二步｜1019（還在產生中）、沒寫錯誤碼的，真的會重試，下一輪成功就正常回報表', async () => {
  // 這一題釘兩件事：①1019 在白名單內（不可當硬錯誤）②重試上限不是 1
  //（改成只試一次，任何不是立刻就緒的報表都會直接「準備逾時」＝IB 同步在真實使用上基本壞掉）。
  // ⚠️ 刻意用**真實**的 3 秒等待（production 的 sleep 寫死在 getStatement 裡）：
  //    試過 node:test 的假計時器，非同步鏈太深、tick 時機難掌握會變成不穩定考題——
  //    寧可讓這一題慢 3 秒，也不要一顆偶爾紅的考題（不穩定考題會訓練人忽略紅燈）。
  // ⚠️ 這一題出生時當場抓到一個**真 bug**：fast-xml-parser 把 `<ErrorCode>1019</ErrorCode>`
  //    解析成數字 1019，原本的 `r.ErrorCode !== '1019'` 恆真 ⇒ 白名單失效、重試是死碼，
  //    IB 只要沒有立刻備妥報表就會失敗（訊息還寫著 in progress）。所以錯誤碼要讀成文字再比。
  const real = globalThis.fetch;
  const fake = fakeIbSequence([
    SEND_OK,
    '<FlexStatementResponse><ErrorCode>1019</ErrorCode><ErrorMessage>Statement generation in progress.</ErrorMessage><Url>https://other-host.example/GetStatement</Url></FlexStatementResponse>',
    '<FlexStatementResponse><Status>Warn</Status></FlexStatementResponse>',
    '<FlexQueryResponse><FlexStatements><FlexStatement accountId="U-RETRY">'
      + '<AccountInformation currency="USD"/><OpenPositions/></FlexStatement></FlexStatements></FlexQueryResponse>',
  ]);
  globalThis.fetch = /** @type {any} */ (fake);
  try {
    const parsed = await fetchFlex('tok', 'qid', () => 1);
    assert.equal(parsed.account, 'U-RETRY',
      '1019 之後的重試必須真的發生並拿到報表（拿不到＝白名單或重試上限壞了）');
    // ⚠️ 次數也是契約（Codex #407 r2 M③）：成功之後不可再多抓一次。
    assert.equal(fake.calls, 4,
      `恰好四次請求（SendRequest→1019→沒寫錯誤碼→成功），實際 ${fake.calls} 次`);
    const built = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement?t=tok&q=1&v=3';
    assert.deepEqual(fake.urls.slice(1), [built, built, built], '再問一次也送到內建的網址，帶同一個查詢碼');
  } finally { globalThis.fetch = real; }
});

// ─────────────────────────────────────────────────────────────────────────────
// 二之一、Flex 第一步的回應：查詢碼保留原字串（lib/ib.js 的 sendRequest）
// ─────────────────────────────────────────────────────────────────────────────

test('IB 第一步｜查詢碼保留原字串（前導零、0x 開頭、超長數字、網址裡有別的意思的符號）→ 取報表那一步原樣送出', async () => {
  // FIN-066：解析器的預設設定會把長得像數字的標籤文字轉成數字——0123 變 123、0x1A 變 26、
  // 22 位數字變成科學記號——取報表那一步就拿著別的碼去要報表。
  // 斷言打在第二步實際送出的網址上，不只看解析結果；Url 照 IBKR 正式回應的樣子寫。
  const real = globalThis.fetch;
  for (const code of ['0123', '0x1A', '1234567890123456789012', '7&t=7#7']) for (const text of [code.replace('&', '&amp;'), `<![CDATA[${code}]]>`]) {
    const fake = fakeIbSequence([
      `<FlexStatementResponse><Status>Success</Status><ReferenceCode>${text}</ReferenceCode>`
        + '<Url>https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement</Url>'
        + '</FlexStatementResponse>',
      '<FlexQueryResponse><FlexStatements><FlexStatement accountId="U-CODE">'
        + '<AccountInformation currency="USD"/><OpenPositions/></FlexStatement></FlexStatements></FlexQueryResponse>',
    ]);
    globalThis.fetch = /** @type {any} */ (fake);
    try {
      const parsed = await fetchFlex('tok', 'qid', () => 1);
      assert.equal(parsed.account, 'U-CODE', `查詢碼 ${code}：整條路要走完、拿到報表`);
      assert.equal(fake.calls, 2,
        `查詢碼 ${code}：恰好兩次請求（SendRequest→GetStatement），實際 ${fake.calls} 次`);
      assert.equal(new URL(fake.urls[1]).searchParams.get('q'), code,
        `查詢碼 ${code} 要原樣送出（被轉成數字就是另一個碼）`);
    } finally { globalThis.fetch = real; }
  }
});

/** XML 不准的字，直接寫在回應裡的（不是寫成編號）；傳得過來的才放（落單的代理字元，傳輸時就變成 U+FFFD 了）。前四個 trim() 會當成空白去掉。 */
const FORBIDDEN = [0x0B, 0x0C, 0x1, 0x8, 0xE, 0x1F, 0xFFFE, 0xFFFF];

test('IB 狀態回應｜字寫成編號的，還原一次再看：查詢碼看的跟送出去的是同一個；錯誤碼還原以後是 1019 才重試；XML 不准的字，不猜，停下來', async () => {
  const real = globalThis.fetch, wait = globalThis.setTimeout, unread = 'IB 這次的回應看不懂，你的資料沒有動。請稍後再試。';
  const refused = '<FlexStatementResponse><ErrorCode>1017</ErrorCode></FlexStatementResponse>';
  /** @param {string[]} bodies */
  const ask = async bodies => {
    const fake = fakeIbSequence(bodies);
    globalThis.fetch = /** @type {any} */ (fake);
    const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
    return { said: err?.message, sent: fake.urls.slice(1).map((/** @type {string} */ url) => new URL(url).searchParams.get('q')) };
  };
  try {
    globalThis.setTimeout = /** @type {any} */ ((/** @type {any} */ fn, /** @type {number} */ ms, /** @type {any[]} */ ...rest) => wait(fn, ms === 3000 ? 1 : ms, ...rest));
    const coded = (/** @type {string} */ text) => ask([`<FlexStatementResponse><Status>Success</Status><ReferenceCode>${text}</ReferenceCode></FlexStatementResponse>`, refused]);
    for (const [text, code] of [['&#48;123', '0123'], ['&#x41;7', 'A7'], ['&#x4a;7', 'J7'], ['<![CDATA[&#95;]]>', '&#95;'], ['&amp;#95;', '&#95;'], ['&#38;#95;', '&#95;'], ['7&amp;t=7#7', '7&t=7#7'], ['7&lt;&gt;&quot;&apos;', '7<>"\''],
      ['&#x1F600;7', '😀7'], ['&#xD7FF;7', '\uD7FF7'], ['&#xE000;7', '\uE0007'], ['&#xFFFD;7', '\uFFFD7'], ['&#x10FFFF;7', '\u{10FFFF}7'], ['7&#9;7&#10;7&#13;7&#32;7', '7\t7\n7\r7 7'],
      // 一個標籤裡分成幾段寫的，接起來跟寫成一段的一樣；整個的前後有空白的，去掉
      ['7 8', '7 8'], ['7 <![CDATA[8]]>', '7 8'], ['7&#32;<![CDATA[8]]>', '7 8'], ['<![CDATA[7]]> 8', '7 8'], ['<![CDATA[7 ]]><![CDATA[8]]>', '7 8'], ['7 <!--說明-->8', '7 8'], ['\n 7 \n', '7'], ['<![CDATA[ 7 ]]>', '7'], ['&#32;7&#10;', '7']])
      assert.deepEqual(await coded(text), { said: 'IB 取得報表失敗：1017', sent: [code] }, text);
    for (const text of ['&#95;', '&#x5F;', '&#32;', `&#${'0'.repeat(30)}95;`, '1&#0;2', '1&#8;2', '1&#31;2', '1&#xD800;2', '1&#xDFFF;2', '1&#xFFFE;2', '1&#x110000;2', '1&#;2', '1&#x;2', '1&#X41;2', '1&#1a;2', '1&#+65;2', '1&nbsp;2', '1&constructor;2', '1&x;2', ...FORBIDDEN.flatMap(code => ['1?2', '?12', '12?'].map(text => text.replace('?', String.fromCharCode(code))))])
      assert.deepEqual(await coded(text), { said: unread, sent: [] }, text);
    const told = (/** @type {string} */ text) => ask([SEND_OK, `<FlexStatementResponse><ErrorCode>${text}</ErrorCode></FlexStatementResponse>`, refused]);
    assert.deepEqual(await told('1&#48;19'), { said: 'IB 取得報表失敗：1017', sent: ['1', '1'] }, '還原以後是 1019：再問一次');
    for (const [text, code] of [['0&#49;019', '01019'], ['1 019', '1 019'], ['1 <![CDATA[019]]>', '1 019'], ['<![CDATA[1]]>\n019', '1\n019']]) assert.deepEqual(await told(text), { said: `IB 取得報表失敗：${code}`, sent: ['1'] }, text);
    for (const text of [' 1019\n', '<![CDATA[ 1019 ]]>', '10<![CDATA[19]]>', '1019&#32;']) assert.deepEqual((await told(text)).sent, ['1', '1'], `${text}：就是 1019`);
    assert.deepEqual(await ask([' <FlexStatementResponse>\n<Status> Success\n</Status><ReferenceCode>7</ReferenceCode></FlexStatementResponse>', refused]), { said: 'IB 取得報表失敗：1017', sent: ['7'] });
    assert.deepEqual(await ask([SEND_OK, '<FlexStatementResponse><ErrorCode>1012</ErrorCode><ErrorCode>1013</ErrorCode></FlexStatementResponse>']), { said: 'IB 取得報表失敗：1012,1013', sent: ['1'] }, '兩個錯誤碼都印得出來');
    assert.deepEqual(await ask(['<FlexStatementResponse>\n </FlexStatementResponse>']), { said: unread, sent: [] }, '裡面只有空白：沒有人拒絕');
    for (const text of ['1&#0;019', '10&#xD800;19', '1&nbsp;019']) {
      const { said, sent } = await told(text);
      assert.deepEqual([/沒有送來完整的報表/.test(said ?? ''), sent], [true, ['1']], `${text}：不可以拿掉那個字，變成 1019 再重試`);
    }
  } finally { globalThis.fetch = real; globalThis.setTimeout = wait; }
});

test('IB 第一步｜子標籤帶著屬性時照樣讀成文字 → 查詢碼原樣送出、拒絕的原因讀得懂', async () => {
  // FIN-078：讀屬性的解析器會把帶屬性的子標籤變成物件——查詢碼送出去變成 [object Object]，
  // 成功的回應被當成拒絕，拒絕的原因也只剩 [object Object]。
  const real = globalThis.fetch;
  try {
    const ok = fakeIbSequence([
      '<FlexStatementResponse timestamp="t"><Status a="1">Success</Status><ReferenceCode type="x">0123</ReferenceCode>'
        + '<Url a="1">https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement</Url></FlexStatementResponse>',
      REPORT_OK,
    ]);
    globalThis.fetch = /** @type {any} */ (ok);
    assert.equal((await fetchFlex('tok', 'qid', () => 1)).account, 'U-OK');
    assert.equal(new URL(ok.urls[1]).searchParams.get('q'), '0123');
    for (const [tag, reason] of [['ErrorMessage', 'Invalid token'], ['ErrorCode', '1012']]) {
      const refused = fakeIbSequence([`<FlexStatementResponse><Status a="1">Fail</Status><${tag} a="1">${reason}</${tag}></FlexStatementResponse>`]);
      globalThis.fetch = /** @type {any} */ (refused);
      const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
      assert.equal(err?.message, 'IB 拒絕請求：' + reason, tag);
      assert.equal(refused.calls, 1, tag);
    }
  } finally { globalThis.fetch = real; }
});

test('IB 第二步｜錯誤碼照原字串比：0、01019、0x3FB、1019.0 都不是 1019，立刻失敗、不重試', async () => {
  // FIN-078：先轉成數字再比的話，0 會被當成沒有錯誤碼、後三種會被當成 1019，兩種都白等 45 秒才說「逾時」。
  // 第三個回應刻意放一份好的報表：被當成「還在產生中」時，等 3 秒就會拿到它、變成同步成功，這一題就紅。
  const real = globalThis.fetch;
  try {
    for (const code of ['0', '01019', '0x3FB', '1019.0']) {
      const fake = fakeIbSequence([SEND_OK, `<FlexStatementResponse><ErrorCode>${code}</ErrorCode></FlexStatementResponse>`, REPORT_OK]);
      globalThis.fetch = /** @type {any} */ (fake);
      const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
      assert.equal(err?.message, 'IB 取得報表失敗：' + code, `錯誤碼 ${code} 要當場失敗，而且原樣印出來`);
      assert.equal(fake.calls, 2, `錯誤碼 ${code}：恰好兩次請求，實際 ${fake.calls} 次`);
    }
    globalThis.fetch = /** @type {any} */ (fakeIbSequence([SEND_OK, '<FlexStatementResponse><ErrorCode a="1">1012</ErrorCode></FlexStatementResponse>', REPORT_OK]));
    await assert.rejects(fetchFlex('tok', 'qid', () => 1), { message: 'IB 取得報表失敗：1012' }, '子標籤帶著屬性時，印出來的還是那個碼');
  } finally { globalThis.fetch = real; }
});

test('IB 第二步｜第一步的回應說送去哪裡都不理，一律送到內建的網址，查詢碼原樣帶著', async () => {
  // FIN-077：token 接在網址後面，照單全收＝那份回應說送去哪就送去哪。IBKR 別的主機也不用：它自己的說明寫著要忽略這個網址。
  // 標籤大小寫各放一個：IBKR 的說明兩種寫法都有。
  const real = globalThis.fetch;
  try {
    for (const url of [
      'https://other-host.example/GetStatement',
      'https://interactivebrokers.com.other-host.example/GetStatement',
      'https://notinteractivebrokers.com/GetStatement',
      'https://ndcdyn.interactivebrokers.com.other-host.example/GetStatement',
      'https://ndcdyn.interactivebrokers.com@other-host.example/GetStatement',
      'https://ndcdyn.interactivebrokers.com/Other/GetStatement',
      'https://gdcdyn.interactivebrokers.com/Universal/servlet/FlexStatementService.GetStatement',
      'https://name:word@ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement',
      'http://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement',
      'not a url',
      '',
    ]) {
      const fake = fakeIbSequence([`<FlexStatementResponse><Status>Success</Status><ReferenceCode>0123</ReferenceCode><Url>${url}</Url><url>${url}</url></FlexStatementResponse>`, REPORT_OK]);
      globalThis.fetch = /** @type {any} */ (fake);
      assert.equal((await fetchFlex('tok', 'qid', () => 1)).account, 'U-OK', `${url}：同步照常完成`);
      assert.deepEqual(fake.urls, [
        'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/SendRequest?t=tok&q=qid&v=3',
        'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement?t=tok&q=0123&v=3',
      ], url);
    }
  } finally { globalThis.fetch = real; }
});

test('IB 兩步｜對方要求轉到別的地方（HTTP 302、301、303、307、308），或回 404、500 → 停下來說連線失敗，別的地方一個請求都收不到', async () => {
  // 真的起兩台本機伺服器：跟不跟著轉，是 fetch 自己的行為，假的 fetch 看不出來。
  const real = globalThis.fetch;
  /** @type {string[]} */ const elsewhere = [], asked = [];
  let redirectAt = '', status = 302;
  const other = createServer((req, res) => { elsewhere.push(String(req.url)); res.end(REPORT_OK); }).listen(0, '127.0.0.1');
  const ibkr = createServer((req, res) => {
    const step = new URL(String(req.url), 'http://x').pathname.split('/').at(-1) ?? '';
    asked.push(step);
    if (step === redirectAt) { res.writeHead(status, { Location: `http://127.0.0.1:${/** @type {any} */ (other.address()).port}${req.url}` }); return res.end(); }
    return res.end(step === 'SendRequest' ? SEND_OK : REPORT_OK);
  }).listen(0, '127.0.0.1');
  try {
    await Promise.all([other, ibkr].map(server => server.listening || once(server, 'listening')));
    globalThis.fetch = /** @type {any} */ ((/** @type {string} */ url, /** @type {any} */ options) => {
      const { pathname, search } = new URL(url);
      return real(`http://127.0.0.1:${/** @type {any} */ (ibkr.address()).port}${pathname}${search}`, options);
    });
    for (status of [302, 301, 303, 307, 308, 404, 500]) for (const [step, expected] of /** @type {[string, string[]][]} */ ([['SendRequest', ['SendRequest']], ['GetStatement', ['SendRequest', 'GetStatement']]])) {
      redirectAt = step; asked.length = 0;
      const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
      assert.equal(err?.message, `IB 連線失敗，請稍後再試 (HTTP ${status})`, step);
      assert.deepEqual(asked, expected, `${status}、${step}：前提＝真的走到那一步，而且沒有再試一次`);
    }
    assert.deepEqual(elsewhere, [], '轉過去的那個地方不可以收到請求（網址裡有 token）');
    // 對照：不轉的時候同一條路走得完
    redirectAt = '';
    assert.equal((await fetchFlex('tok', 'qid', () => 1)).account, 'U-OK');
  } finally {
    globalThis.fetch = real;
    for (const server of [other, ibkr]) { server.close(); server.closeAllConnections(); }
  }
});

test('IB 兩步｜對方一直不回：等 20 秒就停，說是逾時', async () => {
  // 不用 t.mock.timers：跟前面開真連線的那一題一起跑，假鐘到了第二輪不會響（單跑會響）。
  const real = globalThis.fetch, wait = globalThis.setTimeout, turn = () => new Promise(r => { setImmediate(r); });
  try {
    for (const silentAt of [1, 2]) {
      const accepted = fakeIbSequence([SEND_OK]);
      let calls = 0, said = '還在等';
      /** @type {(() => void)[]} */ const alarms = [];
      globalThis.setTimeout = /** @type {any} */ ((/** @type {() => void} */ ring, /** @type {number} */ ms) => ms === 20_000 ? void alarms.push(ring) : wait(ring, ms));
      globalThis.fetch = /** @type {any} */ ((/** @type {string} */ url, /** @type {any} */ options) => ++calls < silentAt ? accepted(url)
        : new Promise((_, stop) => { options.signal.addEventListener('abort', () => stop(options.signal.reason)); }));
      fetchFlex('tok', 'qid', () => 1).catch((/** @type {any} */ e) => { said = e.message; });
      while (calls < silentAt) await turn();
      assert.deepEqual([alarms.length, said], [silentAt, '還在等'], `第 ${silentAt} 步：每一次連線各自等 20 秒`);
      alarms[silentAt - 1](); await turn();   // 20 秒到了
      assert.equal(said, 'IB 連線逾時，請稍後再試', `第 ${silentAt} 步：不停的話，按鈕會一直停在「同步中」`);
    }
  } finally { globalThis.fetch = real; globalThis.setTimeout = wait; }
});

test('IB 兩步｜連線的原始錯誤寫著整個網址時，token 不會跟著錯誤帶出去，也不會印到終端機、出現在同步的回應裡', async (t) => {
  const real = globalThis.fetch;
  const { app } = await import('../server.js');
  const served = app.listen(0, '127.0.0.1');
  await once(served, 'listening');
  /** @type {any[]} */ const printed = [];
  for (const how of /** @type {const} */ (['log', 'info', 'warn', 'error', 'debug'])) t.mock.method(console, how, (/** @type {any[]} */ ...args) => { printed.push(args); });
  const token = 'token-07/7+7';
  try {
    for (const failsAt of [1, 2]) for (const cutInBody of [false, true]) for (const [error, said] of /** @type {[(url: string) => Error, string][]} */ ([
      [url => new TypeError(`Failed to parse URL from ${url}`), 'IB 連線失敗，請確認網路後再試 (TypeError)'],
      [url => new TypeError('fetch failed', { cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${url}`), { code: 'ENOTFOUND' }) }), 'IB 連線失敗，請確認網路後再試 (ENOTFOUND)'],
      [url => new TypeError('fetch failed', { cause: new Error(`沒有代碼的原因 ${url}`) }), 'IB 連線失敗，請確認網路後再試 (TypeError)'],
      [url => Object.assign(new Error(`等太久 ${url}`), { name: 'AbortError' }), 'IB 連線逾時，請稍後再試'],
      // 自己帶著狀態值的，也不是我們寫的那一句：連代碼都跟「報表太大」一樣也不行
      [url => Object.assign(new Error(`對方忙線 ${url}`), { status: 503 }), 'IB 連線失敗，請確認網路後再試 (Error)'],
      [url => Object.assign(new Error(`太大 ${url}`), { status: 400, code: 'xml_too_large' }), 'IB 連線失敗，請確認網路後再試 (Error)'],
      // 該是代碼、該是名稱的地方塞了網址；丟出來的根本不是錯誤，是一串字
      [url => new TypeError('fetch failed', { cause: { code: url } }), 'IB 連線失敗，請確認網路後再試 (TypeError)'],
      [url => Object.assign(new Error('名稱不是名稱'), { name: `ENOTFOUND ${url}` }), 'IB 連線失敗，請確認網路後再試 (Error)'],
      [url => /** @type {any} */ (url), 'IB 連線失敗，請確認網路後再試 (Error)'],
    ])) {
      const accepted = fakeIbSequence([SEND_OK]);
      let calls = 0;
      globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url) => {
        assert.ok(url.includes(encodeURIComponent(token)), '前提：網址裡真的有 token');
        if (++calls < failsAt) return accepted(url);
        // 內容收到一半才斷，跟一開始就連不上走同一條路
        if (cutInBody) return { ok: true, headers: { get: () => null }, body: (async function* () { yield new TextEncoder().encode('<Flex'); throw error(url); })() };
        throw error(url);
      });
      store.save({ ...store.emptyDb(), settings: { ...store.emptyDb().settings, ib: { flexToken: token, flexQueryId: 'qid' } } });
      const err = await syncIb().then(() => null, (/** @type {any} */ e) => e);
      assert.equal(calls, failsAt, '前提：真的斷在那一步，而且沒有再試一次');
      assert.deepEqual([err?.message, err?.status], [said, 400], '還看得出是哪一種連線問題');
      calls = 0;
      const answer = await real(`http://127.0.0.1:${/** @type {any} */ (served.address()).port}/api/ib/sync`, { method: 'POST' }), body = await answer.text();
      assert.deepEqual([answer.status, JSON.parse(body)], [400, { ok: false, error: said }], '畫面收到的就是這一句');
      // inspect＝console.error 印出來的樣子，連 cause 一起
      for (const secret of [token, encodeURIComponent(token)]) assert.ok(!(inspect([err, printed], { depth: 9 }) + body).includes(secret), said);
    }
  } finally { globalThis.fetch = real; served.close(); served.closeAllConnections(); }
});

test('IB 第二步｜一份報表 500,000 個項目照收，500,001 個就停', async () => {
  const real = globalThis.fetch;
  // 外層三個標籤也算：FlexQueryResponse、FlexStatements、FlexStatement，再加 OpenPositions
  const report = (/** @type {number} */ items) => `<FlexQueryResponse><FlexStatements><FlexStatement accountId="U7"><OpenPositions/>${'<a/>'.repeat(items - 4)}</FlexStatement></FlexStatements></FlexQueryResponse>`;
  try {
    globalThis.fetch = /** @type {any} */ (fakeIbSequence([SEND_OK, report(500_000)]));
    assert.equal((await fetchFlex('tok', 'qid', () => 1)).account, 'U7');
    globalThis.fetch = /** @type {any} */ (fakeIbSequence([SEND_OK, report(500_001)]));
    await assert.rejects(() => fetchFlex('tok', 'qid', () => 1), { code: 'ib_too_many_elements' });
  } finally { globalThis.fetch = real; }
});

test('IB 第二步｜報表斷在半路、或中間少了一個標籤 → 斷在哪一個字、少哪一個都停下，不當成一份短一點的報表', async () => {
  // 斷掉之前的那幾列照樣讀得出來：往下走的話，沒寫到的持股會被問要不要移除，成交與配息少一截也沒有人說。
  // 中間少一個結束標籤也一樣：後面那幾段會被當成前一段的內容，最後一個標籤還是好好的，只看結尾看不出來。
  const real = globalThis.fetch;
  const row = (/** @type {string} */ symbol) => `<OpenPosition symbol="${symbol}" currency="USD" position="7"/>`;
  const whole = `<FlexQueryResponse><FlexStatements count="1"><FlexStatement accountId="U7"><AccountInformation currency="USD"/><OpenPositions>${row('CSPX')}${row('QQQM')}</OpenPositions>`
    + '<CashReport><CashReportCurrency currency="USD" endingCash="77"/></CashReport><EquitySummaryInBase><EquitySummaryByReportDateInBase reportDate="20261130" cash="77" stock="700"/></EquitySummaryInBase>'
    + '<Trades><Trade symbol="CSPX" tradeDate="20261102" buySell="BUY" quantity="7" tradePrice="70" currency="USD"/></Trades><CashTransactions/></FlexStatement></FlexStatements></FlexQueryResponse>';
  try {
    // 塞滿結束標籤的，數元素那一道看不到（結束標籤不算），要在這裡停：12 MB 的這種寫法，解析要用掉 370 MB
    const pairs = [...whole.matchAll(/<\/?\w+(?: [^>]*[^/])?>/g)];   // 開始與結束標籤，不含自己收尾的那種
    assert.equal(pairs.length, 14, '前提：三層外殼、四段有內容的，各一對');
    for (const body of [...Array.from(whole, (_, at) => whole.slice(0, at)), ...pairs.map(tag => whole.slice(0, tag.index) + whole.slice(tag.index + tag[0].length)), whole.replace('</Trades>', '</Trades></a>x</a>x')]) {
      globalThis.fetch = /** @type {any} */ (fakeIbSequence([SEND_OK, body]));
      const err = await fetchFlex('tok', 'qid', () => 1).then(() => null, (/** @type {any} */ e) => e);
      assert.match(err?.message ?? '沒有停下', /沒有送來完整的報表/, body);
    }
    // 對照：整份都到了就讀得出來。結尾多換行、註解、處理指令，開頭有宣告、宣告前面多了空行，都是合法的寫法
    const declared = '<?xml version="1.0" encoding="UTF-8"?>\n';
    for (const body of ['\n', ' \r\n', '<!-- 報表結束 -->', '\n<?done?>\n'].map(after => whole + after).concat(whole, declared + whole, '\n \r\n' + declared + whole)) {
      globalThis.fetch = /** @type {any} */ (fakeIbSequence([SEND_OK, body]));
      const { positions, trades, cashByCurrency, equity } = await fetchFlex('tok', 'qid', () => 1);
      assert.deepEqual([positions.length, trades.length, cashByCurrency, equity?.stock], [2, 1, { USD: 77 }, 700], body);
    }
    // 兩個帳戶的報表在這一步照收：不收的那句話由同步那一層說，這裡攔下的話，他會看到「沒有送來完整的報表」
    globalThis.fetch = /** @type {any} */ (fakeIbSequence([SEND_OK, whole.replace(/<FlexStatement .*<\/FlexStatement>/, '$&$&')]));
    const two = await fetchFlex('tok', 'qid', () => 1);
    assert.deepEqual([two.statementCount, two.positions.length, two.trades.length], [2, 4, 2]);
  } finally { globalThis.fetch = real; }
});

test('IB 第二步｜回來的不是報表（CSV 格式、空白、一般網頁、空殼、只有帳戶編號、斷在半路、標籤對不起來、區段名只寫在屬性上、列放在別的地方）→ 整次同步停下，一次都不存檔；第一步就看不懂的也是；有報表就照常', async () => {
  // 走完整路徑：只換掉網路，讀取、解析、寫回都是真的。往下走的話，每一種都會讀成「什麼都沒有的報表」、同步照樣算成功。
  const real = globalThis.fetch;
  const token = 'token-07/7+7';
  const db0 = store.emptyDb();
  db0.settings = { ...db0.settings, ib: { ...(db0.settings.ib || {}), flexToken: token, flexQueryId: 'qid', lastSync: '2026-12-01T00:00:00.000Z', lastEquity: { stock: 980, cash: -77 } } };
  db0.holdings = [{ id: 'kept', symbol: 'CSPX', name: 'CSPX', currency: 'USD', quantity: 7, price: 700, avgCost: 70, layer: 'core', source: 'ib' }];
  db0.accounts = [{ id: 'cash', name: 'IBKR 現金（USD）', type: 'cash', currency: 'USD', balance: -77, source: 'ib' }];
  db0.ibTrades = [{ symbol: 'CSPX', date: '20261101', buySell: 'BUY', quantity: 7 }];
  store.save(db0);
  const before = JSON.stringify(store.load());
  // 另開一條連線看 data_version：別的連線存一次檔它就變一次，存進一模一樣的帳本也看得出來（每次存檔都會另外寫下存檔的時間）
  const watcher = new DatabaseSync(TEST_STORE, { readOnly: true });
  const saves = () => /** @type {any} */ (watcher.prepare('PRAGMA data_version').get()).data_version;
  const report = (/** @type {string} */ inside) => `<FlexQueryResponse><FlexStatements count="1"><FlexStatement accountId="U7">${inside}</FlexStatement></FlexStatements></FlexQueryResponse>`;
  try {
    const seen = saves();
    for (const body of ['"BOF","U7","q"\n"BOS","Trades"\n"CSPX","7"\n', '', '<html><body><h1>Service unavailable</h1><Trades/></body></html>', '<FlexStatementResponse/>',
      '<FlexQueryResponse/>', '<FlexQueryResponse></FlexQueryResponse>', '<html/></FlexQueryResponse>', '<FlexQueryResponse><FlexStatements count="0"/></FlexQueryResponse>', report('').replace(' accountId="U7"', ''),
      report('只有 Trades 這幾個字').replace(' accountId="U7"', ''), report(''), report('<AccountInformation currency="USD"/>'),
      // 斷在半路：斷在一列寫完之後、斷在一列的中間（解析器的原句會夾著這一段，這裡剛好有 token）
      report('<OpenPositions/>').replace(/<\/FlexStatement>.*$/, ''), `<FlexQueryResponse><FlexStatements><FlexStatement accountId="${token}`,
      // 中間少一個結束標籤，結尾是好的：持股那一段會被當成現金那一段的內容
      report('<CashReport><CashReportCurrency currency="USD" endingCash="77"/><OpenPositions><OpenPosition symbol="CSPX" currency="USD" position="7"/></OpenPositions>'),
      // 區段的名字只寫在屬性上：屬性和子標籤讀進來在同一層，不分開的話會當成「有那一段、裡面沒東西」
      ...Object.keys(ROWS).flatMap(name => ['0', ''].map(value => report('').replace('accountId="U7"', `accountId="U7" ${name}="${value}"`))),
      // 同一段出現兩次：讀進來是一份清單，裡面的列一筆都讀不到。每一種只重複那一段：別段也重複的話，看不出擋下來的是哪一段
      ...SECTIONS.map(name => report(`<${name}/>`.repeat(2))),
      // 標籤都成對、那一段也在，可是列放在別的地方：同一段裡面又有一段、別的區段裡、帳戶外面、另一列裡面、自己那一段的外面
      ...SECTIONS.flatMap(name => {
        const row = ROWS[name], other = name === 'CashReport' ? 'Trades' : 'CashReport', one = `<${row} currency="USD"/>`, whole = `<${name}>${one}</${name}>`;
        return [report(`<${name}>${one}${whole}</${name}>`), report(`<${name}>${whole}</${name}>`), report(`<${name}>${one}<${name}/></${name}>`),
          report(`<${other}>${whole}</${other}>`), report(`<${name}/><${other}>${one}</${other}>`), report(`<${name}/>${one}`), report(`<${name}><${row}>${one}</${row}></${name}>`),
          report(`<${name}/>`).replace('</FlexStatements>', `${whole}</FlexStatements>`), report(`<${name}/>`).replace('</FlexStatements>', `${one}</FlexStatements>`),
          report(`<${other}><${name}/></${other}>`)];
      }),
      // 沒有列的那一段（帳戶資料）也一樣，另外放一段有的，不然擋下來的是「一段都沒有」：寫了兩次、包在自己裡面、別的區段裡、一列裡面、帳戶外面
      ...Object.keys(ROWS).filter(name => !ROWS[name]).flatMap(name => {
        const one = `<${name} currency="JPY"/>`, held = '<OpenPositions/>';
        return [report(held + one.repeat(2)), report(`${held}<${name} currency="JPY">${one}</${name}>`), report(`${held}<CashReport>${one}</CashReport>`),
          report(`<OpenPositions><OpenPosition currency="JPY">${one}</OpenPosition></OpenPositions>`), report(held).replace('</FlexStatements>', `${one}</FlexStatements>`)];
      }),
      // 屬性裡有 XML 不准的字、認不得的名稱、沒寫完的編號：拿掉或原樣留著，金額會變成別的數字
      ...['1&#0;00', '1&#xD800;00', '1&#xFFFF;00', '1&#X30;0', '1&nbsp;00', '1&x;00', '1&#4900', '1&00'].map(text => report(`<CashTransactions><CashTransaction type="Dividends" currency="USD" amount="${text}"/></CashTransactions>`)),
      // 幣別多了一個字，對不上原來的帳戶，那個帳戶會被歸零
      ...['&x;', ...FORBIDDEN.map(code => String.fromCharCode(code))].flatMap(text => [`${text}USD`, `USD${text}`].map(kind => report(`<CashReport><CashReportCurrency currency="${kind}" endingCash="-24"/></CashReport>`))),
      ...FORBIDDEN.map(code => String.fromCharCode(code)).flatMap(text => [text + report('<OpenPositions/>'), report('<OpenPositions/>') + text]),
      // 讀不懂的位元組：兩種都讀成 � 的話，編號就分不出是兩筆
      ...[0xFF, 0xFE].map(byte => withByte(report('<Trades><Trade transactionID="12~34" symbol="VT" tradeDate="20261102" buySell="BUY" quantity="7" tradePrice="70" netCash="-490" currency="USD"/></Trades>'), byte))]) {
      const fake = fakeIbSequence([SEND_OK, body]);
      globalThis.fetch = /** @type {any} */ (fake);
      const err = await syncIb().then(() => null, (/** @type {any} */ e) => e);
      assert.equal(fake.calls, 2, `${body || '空白'}：前提＝真的走到第二步`);
      assert.equal(err?.message, 'IB 這次沒有送來完整的報表，你的資料沒有動。請稍後再試。一直這樣的話，請到 IBKR 的 Flex Query 看兩件事：格式選 XML、Open Positions 等區塊有勾。', body || '空白');
      assert.ok(!inspect(err, { depth: 9 }).includes(token), `${body}：收到的那一段不可以跟著錯誤帶出去`);
      assert.equal(err.status, 400);
      assert.equal(JSON.stringify(store.load()), before, `${body || '空白'}：帳本要原封不動`);
      assert.equal(saves(), seen, `${body || '空白'}：一次都不可以存檔`);
    }
    for (const body of ['', ...['', '<ReferenceCode><![CDATA[   ]]></ReferenceCode>'].map(code => `<FlexStatementResponse><Status>Success</Status>${code}</FlexStatementResponse>`), withByte(SEND_OK.replace('1', '1~2'), 0xFF)]) {
      const fake = fakeIbSequence([body, report('<OpenPositions/>')]);
      globalThis.fetch = /** @type {any} */ (fake);
      await assert.rejects(() => syncIb(), { message: 'IB 這次的回應看不懂，你的資料沒有動。請稍後再試。', status: 400 });
      assert.deepEqual([fake.calls, JSON.stringify(store.load()), saves()], [1, before, seen], `第一步回${body || '空白'}：不可以接著去取報表`);
    }
    // 對照：同一條路收到真的報表時會寫回去（不寫的話，上面的「原封不動」什麼都沒證明）。空的持倉段是合法的「沒有持股」
    globalThis.fetch = /** @type {any} */ (fakeIbSequence([SEND_OK, report('<OpenPositions/>')]));
    assert.equal((await syncIb()).ok, true);
    assert.notEqual(store.load().settings?.ib?.lastSync, '2026-12-01T00:00:00.000Z');
    assert.notEqual(saves(), seen, '前提：這條連線看得到存檔');
    for (const section of SECTIONS) {
      globalThis.fetch = /** @type {any} */ (fakeIbSequence([SEND_OK, report(`<${section}/>`)]));
      assert.equal((await syncIb()).ok, true, `只勾 ${section} 也是報表`);
    }
    // 帳戶資料只寫一次、在該在的地方：讀得到金額是哪一種錢。少了它，同一份報表會記成美元
    for (const [told, kind] of [['<AccountInformation currency="JPY"/>', 'JPY'], ['', 'USD']]) {
      globalThis.fetch = /** @type {any} */ (fakeIbSequence([SEND_OK, report(`${told}<EquitySummaryInBase><EquitySummaryByReportDateInBase reportDate="20261207" stock="45000" cash="-1234"/></EquitySummaryInBase>`)]));
      assert.equal((await syncIb()).ok, true);
      assert.deepEqual(['cash', 'currency'].map(key => /** @type {any} */ (store.load().settings.ib?.lastEquity)?.[key]), [-1234, kind], told || '沒寫');
    }
    // 屬性跟區段同名、那一段也真的在：讀的是區段，不可以被屬性蓋掉
    globalThis.fetch = /** @type {any} */ (fakeIbSequence([SEND_OK, report('<Trades><Trade symbol="CSPX" tradeDate="20261207" buySell="BUY" quantity="7" tradePrice="70" currency="USD"/></Trades>').replace('accountId="U7"', 'accountId="U7" Trades="0"')]));
    assert.equal((await syncIb()).ok, true);
    assert.ok(store.load().ibTrades?.some((/** @type {any} */ trade) => trade.date === '20261207'), '那一筆成交要讀得到');
  } finally { watcher.close(); globalThis.fetch = real; }
});

test('IB 同步｜報表裡的字寫成編號、數字有千分位逗號的，跟直接寫的一樣入帳，查帳那一份也是；讀不成數字的，整次停下，帳本不動、一次都不存檔', async () => {
  const real = globalThis.fetch;
  /** 一份什麼都有的報表；[欄位, 直接寫的值]。後四個只有查帳那一份用得到。 */
  const FIELDS = { position: '1234', costBasisPrice: '70.5', costBasisMoney: '87000', markPrice: '77', amount: '1234.5', amountHKD: '1234.5', amountJPY: '1234.5', amountEUR: '1234.5', amountNone: '1234.5', quantity: '7', tradePrice: '1200', netCash: '8398', fifoPnlRealized: '7.5', tradeMoney: '8400', proceeds: '8400', ibCommission: '-2', taxes: '0' };
  /** 值是這個的，那一格（連同欄位名稱）整個不寫進報表。 */
  const GONE = '（不寫）';
  /** @typedef {typeof FIELDS & { currency: string, description: string, type: string, cash: string, settled: string, other: string, stock: string, fx: string, id: string }} Told */
  /** @param {Partial<Told>} change */
  const report = change => {
    const f = { ...FIELDS, currency: 'USD', description: '合成', type: 'Dividends', cash: '-1234', settled: '2345', other: 'GBP', stock: '1045000', fx: '1234.5', id: 'transactionID="T7"', ...change };
    return (`<FlexQueryResponse><FlexStatements count="1"><FlexStatement accountId="U7" fromDate="20260101" toDate="20261207"><AccountInformation currency="USD"/><OpenPositions><OpenPosition symbol="CSPX" description="${f.description}" currency="${f.currency}" position="${f.position}" costBasisPrice="${f.costBasisPrice}" costBasisMoney="${f.costBasisMoney}" markPrice="${f.markPrice}"/></OpenPositions>`
      + `<CashReport><CashReportCurrency currency="${f.currency}" endingCash="${f.cash}"/><CashReportCurrency currency="${f.other}" endingCash="" endingSettledCash="${f.settled}"/></CashReport><EquitySummaryInBase><EquitySummaryByReportDateInBase reportDate="20261207" stock="${f.stock}" cash="${f.cash}"/></EquitySummaryInBase>`
      + `<Trades><Trade ${f.id} symbol="CSPX" tradeDate="20261102" buySell="SELL" quantity="${f.quantity}" tradePrice="${f.tradePrice}" netCash="${f.netCash}" fifoPnlRealized="${f.fifoPnlRealized}" tradeMoney="${f.tradeMoney}" proceeds="${f.proceeds}" ibCommission="${f.ibCommission}" taxes="${f.taxes}" currency="USD"/></Trades>`
      + `<CashTransactions>${['Dividends', 'Withholding Tax', 'Payment In Lieu Of Dividends'].map(type => `<CashTransaction type="${type}" currency="USD" amount="11"/>`).join('')}<CashTransaction type="${f.type}" currency="USD" amount="${f.amount}"/><CashTransaction type="Withholding Tax" currency="JPY" amount="${f.amountJPY}"/>`
      + `<CashTransaction type="Payment In Lieu Of Dividends" currency="HKD" fxRateToBase="0.125" amount="${f.amountHKD}"/><CashTransaction type="Broker Interest Paid" currency="EUR" amount="${f.amountEUR}"/><CashTransaction type="Broker Interest Paid" amount="${f.amountNone}"/><CashTransaction type="Broker Interest Received" currency="KRW" fxRateToBase="${f.fx}" amount="1"/></CashTransactions></FlexStatement></FlexStatements></FlexQueryResponse>`).replace(new RegExp(` \\w+="${GONE}"`, 'g'), '');
  };
  const db0 = store.emptyDb(), held = { id: 'kept', symbol: 'CSPX', name: 'CSPX', currency: 'USD', quantity: 7, price: 70, avgCost: 70, layer: 'core', source: 'ib' };
  db0.holdings = [held];
  db0.accounts = [{ id: 'cash', name: 'IBKR 現金（USD）', type: 'cash', currency: 'USD', balance: 777, ibCashCur: 'USD' }];
  db0.ibTrades = [{ symbol: 'CSPX', date: '20261101', buySell: 'BUY', quantity: 7 }];
  db0.securityTrades = [{ id: 'old', importBatch: 'ib-sync-old', importedAt: '2026-11-01T00:00:00.000Z', source: 'ibkr', sourceRef: 'ib|txn|合成|T1', tradeDate: '2026-11-01', symbol: 'CSPX', side: 'buy', quantity: 7, price: 70, grossAmount: 490, netSettlement: 491, currency: 'USD', cashDirection: 'out' }];
  db0.settings = { ...db0.settings, usdTwd: 35, fxTwd: { JPY: 7 }, ib: { ...(db0.settings.ib || {}), flexToken: 'tok', flexQueryId: 'qid', lastSync: '2026-12-01T00:00:00.000Z', lastEquity: { stock: 980, cash: -77 } } };
  store.save(db0);   // 檔案要先在，下面那條連線才開得起來
  const watcher = new DatabaseSync(TEST_STORE, { readOnly: true });
  const saves = () => /** @type {any} */ (watcher.prepare('PRAGMA data_version').get()).data_version;
  /** 接著同步一次。 @param {string} body */
  const sync = async body => {
    const fake = fakeIbSequence([SEND_OK, body]);
    globalThis.fetch = /** @type {any} */ (fake);
    const said = await syncIb().then((/** @type {any} */ r) => r, (/** @type {any} */ e) => ({ error: e.message, status: e.status }));
    return { said, calls: fake.calls };
  };
  /** 寫進去的整本帳；每次都不一樣的（時間、編號、批次）拿掉。 */
  const wrote = () => JSON.parse(JSON.stringify(store.load(), (key, value) => ['id', 'importBatch', 'importedAt', 'lastSync', 'priceAt'].includes(key) ? undefined : value));
  /** 從同一本帳開始，照這幾份同步。 @param {Partial<Told>[]} each */
  const after = async (...each) => { store.save(structuredClone(db0)); let last; for (const change of each) last = await sync(report(change)); return { said: last?.said, db: wrote() }; };
  try {
    const usual = await after({}), { ib } = usual.db.settings, sold = usual.db.securityTrades.at(-1);
    assert.deepEqual([usual.said.error, usual.said.cashZeroed, usual.db.holdings.map((/** @type {any} */ h) => [h.quantity, h.avgCost, h.price]), usual.db.accounts[0].balance, ib.income.dividends, ib.lastEquity.cash, ib.lastEquity.stock], [undefined, 0, [[1234, 70.5, 77]], -1234, 1245.5, -1234, 1045000], '前提：直接寫的，每一格都讀得到');
    assert.deepEqual([usual.db.ibTrades.at(-1).netCash, [sold.quantity, sold.price, sold.grossAmount, sold.commission, sold.tax, sold.netSettlement], usual.db.securityTrades.length], [8398, [7, 1200, 8400, 2, 0, 8398], 2], '前提：查帳那一份也讀得到');
    assert.deepEqual([usual.db.accounts[1].balance, ib.income.paymentInLieu, ib.income.withholdingTax, ib.income.estimatedCurrencies, ib.income.interestPaid, ib.income.skippedNoFx, ib.income.skippedNoCurrency, ib.income.interestReceived], [2345, 165.31, 257.9, ['JPY'], 0, 1, 1, 1234.5], '前提：（257.9 是 11 加上 1,234.5 日圓 × 7 ÷ 35）報表的匯率、自己的匯率、換不成的、沒寫幣別的，四條路都走到');
    assert.deepEqual(await after({ position: '12&#51;4', amount: '&#49;234&#x2e;5', quantity: '&#055;', currency: 'U&#83;D', netCash: '&#56;398', fifoPnlRealized: '7&#46;5' }), usual, '寫成編號的');
    for (const space of [' ', '&#32;', '&#x20;', '&#9;', '&#10;']) assert.deepEqual(await after({ currency: `USD${space}`, type: `${space}Dividends${space}`, position: `1234${space}`, tradeMoney: `${space}8400` }), usual, `前後多了空白（${space}）`);
    const commas = { position: '1,234', amount: '1,234.5', amountHKD: '1,234.5', amountJPY: '1,234.5', settled: '2,345', fx: '1,234.5', costBasisMoney: '87,000.00', cash: '-1,234', stock: '1,045,000', tradePrice: '1,200', netCash: '8,398', tradeMoney: '8,400', proceeds: '8,400' };
    assert.deepEqual(await after(commas), usual, '千分位');
    const large = { costBasisPrice: '1234.5', markPrice: '7700', quantity: '7000', fifoPnlRealized: '-1234.5', ibCommission: '-1200', taxes: '1300' };
    assert.deepEqual(await after({ costBasisPrice: '1,234.5', markPrice: '7,700', quantity: '7,000', fifoPnlRealized: '-1,234.5', ibCommission: '-1,200', taxes: '1,300' }), await after(large), '千分位：平常不到一千的那幾格');
    // 同一筆成交再來一次、金額改過：兩邊一起換。沒有官方編號的，靠內容認得是同一筆，不會多一列
    const changed = await after({}, { netCash: '8,397', ibCommission: '-3' });
    assert.deepEqual([changed.db.ibTrades.at(-1).netCash, changed.db.securityTrades.map((/** @type {any} */ t) => [t.netSettlement, t.commission])], [8397, [[491, undefined], [8397, 3]]]);
    // 只有數字的格子去逗號：編號差一個逗號的是兩筆，後一筆不可以蓋掉前一筆
    for (const id of ['transactionID', 'tradeID', 'ibExecID']) {
      const { db } = await after({ id: `${id}="1234"` }, { id: `${id}="1,234"`, netCash: '8,397' });
      assert.deepEqual(db.securityTrades.map((/** @type {any} */ t) => t.netSettlement), [491, 8398, 8397], id);
    }
    const nameless = await after({ id: '' });
    assert.equal(nameless.db.securityTrades.length, 2, '前提');
    assert.deepEqual((await after({ id: '' }, { ...commas, id: '' })).db.securityTrades, nameless.db.securityTrades);
    // 真的零、沒填的（空白、-、--、N/A、整格沒寫），一格一格看存進去的是什麼。沒寫在這裡的格子，跟平常那一份一樣
    const told = (/** @type {any} */ db) => JSON.parse(JSON.stringify([db.holdings, db.accounts, db.ibTrades, db.securityTrades, db.settings.ib.income]));   // 照報表寫的那幾處；當天的總值是另外算的
    assert.deepEqual([report({}), report({ position: GONE })].map(text => text.includes(' position=')), [true, false], '前提：不寫的那一格，連欄位名稱都不在');
    const BLANK = ['-', '--', 'N/A', '', GONE], every = ['0', ...BLANK];
    for (const [field, texts, change] of /** @type {[keyof typeof FIELDS, string[], (db: any, sold: any) => void][]} */ ([
      ['position', every, db => { db.holdings[0] = { ...held, id: undefined }; }],   // 零股＝沒有這一檔：舊的那一筆原樣留著，另外提醒
      ['costBasisPrice', ['0', '-', '--', 'N/A'], db => { db.holdings[0].avgCost = 70; }],   // 均價讀不到：留著原來的
      ['costBasisPrice', ['', GONE], db => { db.holdings[0].avgCost = usual.db.holdings[0].avgCost; }],
      ['costBasisMoney', every, () => {}],
      ['markPrice', every, db => { db.holdings[0].price = 70; }],
      ['amount', every, db => { db.settings.ib.income.dividends = 11; }],
      ['amountHKD', every, db => { db.settings.ib.income.paymentInLieu = 11; }],
      ['amountJPY', every, db => { db.settings.ib.income.withholdingTax = 11; }],
      ['amountEUR', every, () => {}],
      ['amountNone', every, () => {}],
      ['quantity', every, db => { db.ibTrades.at(-1).quantity = 0; db.securityTrades.pop(); }],
      ['tradePrice', ['0'], (db, sold) => { db.ibTrades.at(-1).price = 0; sold.price = 0; }],
      ['tradePrice', BLANK, db => { db.ibTrades.at(-1).price = 0; db.securityTrades.pop(); }],   // 查帳那一份分得出零和沒填：沒填的不收
      ['netCash', ['0'], (db, sold) => { db.ibTrades.at(-1).netCash = 0; sold.netSettlement = 0; }],
      ['netCash', BLANK, db => { db.ibTrades.at(-1).netCash = 0; db.securityTrades.pop(); }],
      ['fifoPnlRealized', every, db => { Object.assign(db.ibTrades.at(-1), { pnl: 0, pnlBase: 0 }); }],
      ['tradeMoney', ['0'], (_, sold) => { sold.grossAmount = 0; }],
      ['tradeMoney', BLANK, () => {}],   // 退回去用 proceeds，樣本裡兩格一樣
      ['proceeds', every, () => {}],
      ['ibCommission', ['0'], (_, sold) => { sold.commission = 0; }],
      ['ibCommission', BLANK, (_, sold) => { delete sold.commission; }],
      ['taxes', ['0'], (_, sold) => { sold.tax = 0; }],
      ['taxes', BLANK, (_, sold) => { delete sold.tax; }]])) for (const text of texts) {
      const want = structuredClone(usual.db);
      change(want, want.securityTrades.at(-1));
      const got = await after({ [field]: text });
      assert.deepEqual([got.said.missing.length, told(got.db)], [field === 'position' ? 1 : 0, told(want)], `${field}="${text}"`);
    }
    store.save(structuredClone(db0));
    const before = JSON.stringify(store.load()), seen = saves();
    // 一次只壞一格，別格都是好的。零股、沒寫股數的那一列本來就不收，那一列別格壞掉的一樣要停
    const broken = [...Object.keys(FIELDS).flatMap(field => ['abc', '1,23', '1 234', '12.3.4', 'Infinity', '7股'].map(text => ({ [field]: text }))),
      ...['0', ''].flatMap(position => ['costBasisPrice', 'costBasisMoney', 'markPrice'].map(field => ({ position, [field]: 'abc' })))];
    for (const change of broken) {
      const name = JSON.stringify(change);
      assert.deepEqual(await sync(report(change)), { said: { error: 'IB 這次的回應看不懂，你的資料沒有動。請稍後再試。', status: 400 }, calls: 2 }, name);
      assert.deepEqual([JSON.stringify(store.load()), saves()], [before, seen], `${name}：帳本原封不動，一次都不可以存檔`);
    }
    // 現金明細有一列看不出是哪一種錢：說不定就是美元那一列，美元不可以歸零
    for (const currency of ['', 'US', 'USDX', 'US7', `USD${String.fromCharCode(0x200B)}`]) {
      const { said, db } = await after({ currency });
      assert.deepEqual([db.accounts.map((/** @type {any} */ a) => a.balance), said.cashZeroed, said.cashDetailIncomplete], [[777, 2345], 0, true], `幣別寫「${currency}」`);
    }
    // 一種都認不得、也沒有彙總列：兩個帳戶都沿用舊值；話要說成「有幾列讀不到」，不可以說成「只有彙總列」
    const none = await after({}, { currency: '', other: '' });
    assert.deepEqual([none.db.accounts.map((/** @type {any} */ a) => a.balance), none.said.cashZeroed, none.said.cashDetailIncomplete, none.said.cashSummaryMissing, none.said.cashDetailMissing], [[-1234, 2345], 0, true, false, false]);
    store.save(structuredClone(db0));
    assert.equal((await sync(report({}))).said.ok, true);
    assert.notEqual(saves(), seen, '前提：這條連線看得到存檔');
  } finally { watcher.close(); globalThis.fetch = real; }
});

/** 一檔持股／一筆成交，前面幾格照原樣寫進報表。 @param {string} symbol @param {number} [shares] */
const holdingRow = (symbol, shares = 9) => `<OpenPosition symbol="${symbol}" currency="USD" position="${shares}" markPrice="70" costBasisPrice="65"/>`;
/** @param {string} id @param {{ symbol?: string, day?: string, net?: number }} [over] */
const tradeRow = (id, { symbol = 'CSPX', day = '20261102', net = 1199 } = {}) => `<Trade ${id} symbol="${symbol}" tradeDate="${day}" buySell="SELL" quantity="-1" tradePrice="1200" tradeMoney="1200" netCash="${net}" currency="USD"/>`;

test('IB 同步｜代號、成交編號寫成編號的，以前原樣存在帳上：讀得懂以後，帳上那一檔、那一筆換成讀懂的寫法，不會多一份；字面就長那樣的，是另一檔、另一筆', async () => {
  const real = globalThis.fetch;
  /** 照這幾份報表接著同步，回最後一次的結果和帳本；有一次沒成功就紅。from、to 給空的，就是報表沒寫那一格。 @param {{ hold?: string[], trades?: string[], account?: string, from?: string, to?: string }[]} papers */
  const sync = async (...papers) => {
    let said;
    for (const { hold = [], trades = [], account = 'U7', from = '20261101', to = '20261130' } of papers) {
      globalThis.fetch = /** @type {any} */ (fakeIbSequence([SEND_OK, `<FlexQueryResponse><FlexStatements count="1"><FlexStatement accountId="${account}" ${from && `fromDate="${from}"`} ${to && `toDate="${to}"`}><AccountInformation currency="USD"/><OpenPositions>${hold.join('')}</OpenPositions><Trades>${trades.join('')}</Trades></FlexStatement></FlexStatements></FlexQueryResponse>`]));
      said = /** @type {any} */ (await syncIb());
      const db = store.load();
      assert.ok(!/"&":/.test(JSON.stringify([said, db])), '認帳用的那一格不可以存進帳本，也不可以送到畫面');
      assert.equal(new Set((db.securityTrades || []).map(r => r.sourceRef)).size, (db.securityTrades || []).length, '同一個鍵不可以有兩筆');
    }
    return { said, db: /** @type {any} */ (store.load()) };
  };
  /** 從空的帳本開始。 */
  const fresh = () => store.save({ ...store.emptyDb(), settings: { ...store.emptyDb().settings, ib: { flexToken: 'tok', flexQueryId: 'qid' } } });
  /** 以前存下來的寫法，跟現在把 `&amp;#88;` 讀成的字一模一樣：先同步這種寫法的，帳上就是以前的樣子。 @param {string} text */
  const before = text => text.replaceAll('&#', '&amp;#');
  const shape = (/** @type {any} */ db) => db.holdings.map((/** @type {any} */ h) => [h.id, h.symbol, h.quantity]);
  try {
    // 持股：同一檔，分層與研究筆記都留著；總值只算一次
    const coded = holdingRow('CSP&#88;'), sale = tradeRow('transactionID="7"', { symbol: 'CSP&#88;', day: '20261002' });
    fresh();
    const { db: old } = await sync({ hold: [before(coded)], trades: [before(sale)], from: '20261001' });
    assert.deepEqual([old.holdings.map((/** @type {any} */ h) => h.symbol), old.securityTrades[0].symbol, old.ibTrades[0].symbol], [['CSP&#88;'], 'CSP&#88;', 'CSP&#88;'], '前提：帳上存著原樣的寫法');
    old.holdings[0].layer = 'gold';
    old.research = [{ id: 'note', symbol: 'CSP&#88;', thesis: '合成' }];
    store.save(old);
    const worth = buildSummary(store.load()).netWorth;
    const { said, db } = await sync({ hold: [coded] });
    assert.deepEqual([said.created, said.updated, said.missing, shape(db), db.holdings[0].layer], [0, 1, [], [[old.holdings[0].id, 'CSPX', 9]], 'gold']);
    assert.deepEqual([buildSummary(store.load()).netWorth, db.research, db.securityTrades[0].symbol, db.ibTrades[0].symbol], [worth, [{ id: 'note', symbol: 'CSPX', thesis: '合成' }], 'CSPX', 'CSPX'], '總值不變；研究筆記、上個月的成交還找得到這一檔');
    assert.deepEqual(shape((await sync({ hold: [holdingRow('CSPX')] })).db), shape(db), '改成直接寫的，還是同一檔');
    // 報表已經沒有這一檔、只剩成交：提醒裡寫的是讀得懂的代號
    fresh();
    await sync({ hold: [before(coded)] });
    assert.deepEqual((await sync({ trades: [sale] })).said.missing.map((/** @type {any} */ m) => m.symbol), ['CSPX']);
    // 字面就長那樣的那一檔也在報表上：舊的那一檔是它的，研究筆記不動
    fresh();
    const { db: literal } = await sync({ hold: [before(coded)] });
    store.save({ ...literal, research: [{ id: 'note', symbol: 'CSP&#88;', thesis: '合成' }] });
    const both = await sync({ hold: [coded, before(holdingRow('CSP&#88;', 7))] });
    assert.deepEqual([both.said.missing, both.db.holdings.map((/** @type {any} */ h) => [h.symbol, h.quantity]), both.db.holdings[0].id, both.db.research[0].symbol], [[], [['CSP&#88;', 7], ['CSPX', 9]], literal.holdings[0].id, 'CSP&#88;']);
    // 帳上已經另有這一檔（研究筆記也是）：不換，不然會有兩檔 CSPX，第二檔沒有人更新、也不會被提醒
    fresh();
    const { db: two } = await sync({ hold: [before(coded), holdingRow('CSPX', 7)] });
    store.save({ ...two, research: [{ id: 'note', symbol: 'CSP&#88;', thesis: '合成' }, { id: 'other', symbol: 'CSPX', thesis: '合成' }] });
    const kept = await sync({ hold: [coded] });
    assert.deepEqual([shape(kept.db), kept.said.missing, kept.db.research.map((/** @type {any} */ r) => r.symbol)], [[[two.holdings[0].id, 'CSP&#88;', 9], [two.holdings[1].id, 'CSPX', 9]], [{ id: two.holdings[0].id, symbol: 'CSP&#88;' }], ['CSP&#88;', 'CSPX']]);
    // 兩種編號寫法都存過、報表也兩種都寫：只有一檔換得過來，另一檔照樣提醒
    fresh();
    await sync({ hold: [before(coded), before(holdingRow('CSP&#x58;', 7))] });
    const twice = await sync({ hold: [coded, holdingRow('CSP&#x58;', 7)] });
    assert.deepEqual([twice.db.holdings.map((/** @type {any} */ h) => h.symbol), twice.said.missing.map((/** @type {any} */ m) => m.symbol)], [['CSPX', 'CSP&#X58;'], ['CSP&#X58;']]);

    // 成交：三種官方編號都一樣。金額改過的更新在原來那一筆上，第一次匯入的時間、批次留著；以後改成直接寫的，還是同一筆
    const facts = (/** @type {any} */ r) => [r.id, r.importBatch, r.importedAt, r.netSettlement];
    for (const id of ['transactionID', 'tradeID', 'ibExecID']) {
      const row = `${id}="&#49;234"`;
      fresh();
      const [first] = (await sync({ trades: [before(tradeRow(row))] })).db.securityTrades;
      assert.ok(first.sourceRef.endsWith('|&#49;234'), '前提：帳上存著原樣的寫法');
      for (const next of [tradeRow(row, { net: 1197 }), tradeRow(`${id}="1234"`, { net: 1197 })]) {
        const { said: told, db: { securityTrades: rows } } = await sync({ trades: [next] });
        assert.deepEqual([told.secTradesAdded, told.secTradesUpdated, rows.map(facts)], [0, 1, [[...facts(first).slice(0, 3), 1197]]], next);
        assert.ok(rows[0].sourceRef.endsWith('|1234'));
      }
    }
    const row = 'transactionID="&#49;234"';
    /** 再同步這幾筆；回帳上每一筆的淨額。 @param {string[]} trades @param {string} [from] @param {string} [to] */
    const then = async (trades, from, to) => (await sync({ trades, from, to })).db.securityTrades.map((/** @type {any} */ r) => r.netSettlement);
    fresh();
    await sync({ trades: [before(tradeRow(row))] });
    assert.deepEqual(await then([tradeRow(row, { net: 1197 }), before(tradeRow(row, { net: 700 }))]), [700, 1197], '字面就長那樣的那一筆也在報表上：舊的那一列是它的');
    for (const [day, from, to, nets, why] of /** @type {[string, string, string, number[], string][]} */ ([
      ['20261103', '20261101', '20261130', [1197], '日期改過，報表也包到舊的那一天：是同一筆'],
      ['20261107', '20261103', '20261130', [1199, 1197], '報表從舊的那一天之後開始：不是同一筆'],
      ['20261030', '20261001', '20261031', [1199, 1197], '報表到舊的那一天之前就結束：不是同一筆'],
      ...['', '20261101'].flatMap(from => [
        ['20261102', from, '', [1197], '報表沒寫到哪一天，同一天的：是同一筆'],
        ['20261107', from, '', [1199, 1197], '報表沒寫到哪一天，日期不一樣：不是同一筆']])])) {
      fresh();
      await sync({ trades: [before(tradeRow(row))] });
      assert.deepEqual(await then([tradeRow(row, { day, net: 1197 })], from, to), nets, `${why}（${from}）`);
    }
    fresh();
    await sync({ trades: [before(tradeRow(row)), tradeRow('transactionID="1234"', { net: 1198 })] });
    assert.deepEqual(await then([tradeRow(row, { net: 1197 })]), [1199, 1197], '現在這個編號已經另有一筆：更新那一筆，舊的不動');
    // 沒有官方編號的，靠內容認（代號也在裡面）：同一天同價的兩筆還是兩筆，多一筆才多一列
    const plain = tradeRow('', { symbol: 'CSP&#88;' });
    fresh();
    const { db: { securityTrades: pair } } = await sync({ trades: [before(plain), before(plain)] });
    for (const [trades, added] of /** @type {[string[], number][]} */ ([[[plain, plain], 0], [[plain, plain, plain], 1], [Array(3).fill(tradeRow('')), 0]])) {
      const { said: told, db: { securityTrades: rows } } = await sync({ trades });
      assert.deepEqual([told.secTradesAdded, rows.slice(0, 2).map(facts), rows.every((/** @type {any} */ r) => r.symbol === 'CSPX')], [added, pair.map(facts), true]);
    }
    // 帳戶編號不換讀法：成交的鍵裡有它，換了就全部多一份
    fresh();
    await sync({ trades: [tradeRow('transactionID="7"')], account: before('U&#55;') });
    assert.equal((await sync({ trades: [tradeRow('transactionID="7"')], account: 'U&#55;' })).db.securityTrades.length, 1);
  } finally { globalThis.fetch = real; }
});

// ─────────────────────────────────────────────────────────────────────────────
// 三、同步寫回資料庫：壞值不可覆寫好值（lib/services/ib-sync.js 三道）
// ─────────────────────────────────────────────────────────────────────────────

test('IB 同步｜官方淨值壞掉時：清掉上一次的舊值、走 fallback，而且其餘資料照常存進去', async () => {
  // ⚠️ 這一題被 Codex 打回兩次，兩次都對，值得完整記下來：
  //    r1 我原本寫「壞值會靜靜存進去、把融資風險藏起來」——錯：寫入櫃檯會把整次同步整批拒絕。
  //    r2 我改成「一個壞欄位不該炸掉整次同步」，但 fixture 是**直接注入** syncIb 的，
  //       沒有走真 parser；而真 parser 當時用 `Number(e.cash || 0)`，缺欄／空白會先變成
  //       **合法的 0** ⇒ 守衛放行 ⇒ 官方淨值被存成「現金 0」＝**看起來沒有融資**。
  //       那是一個真 bug，已在同一支 PR 修掉（lib/ib.js 的 numOrNull 嚴格取值）。
  //    所以這一題現在走**完整路徑**：raw Flex → parseStatement → syncIb。
  //    另外先種一筆「上一次的舊官方淨值」——否則「壞值時保留舊值」的突變會全綠（r2 H②）。
  const rawFlex = (/** @type {Record<string, any>} */ equityRow) => ({
    FlexQueryResponse: {
      FlexStatements: {
        FlexStatement: {
          accountId: 'U-TEST', AccountInformation: { currency: 'USD' },
          EquitySummaryInBase: { EquitySummaryByReportDateInBase: [equityRow] },
          OpenPositions: { OpenPosition: [{ symbol: 'CSPX', currency: 'USD', position: '10', markPrice: '500', costBasisPrice: '480' }] },
        },
      },
    },
  });
  const OLD_EQUITY = { stock: 9999, cash: -8888 };   // 上一次同步存下來的官方淨值

  for (const badRow of [
    { reportDate: '20261231', stock: '5000' },              // 缺 cash 欄（Flex 沒勾）
    { reportDate: '20261231', stock: '5000', cash: '' },    // cash 是空字串
    { reportDate: '20261231', stock: '5000', cash: 'abc' }, // cash 不是數字
    { reportDate: '20261231', cash: '1000' },               // 缺 stock 欄
  ]) {
    const db0 = store.emptyDb();
    db0.settings = { ...db0.settings, ib: { ...(db0.settings.ib || {}), lastEquity: OLD_EQUITY } };
    store.save(db0);
    const parsed = parseStatement(rawFlex(badRow), () => null);
    const r = await syncIb(/** @type {any} */ (async () => parsed));
    const db = store.load();
    assert.equal(db.settings?.ib?.lastEquity ?? null, null,
      `${JSON.stringify(badRow)}：壞的官方淨值要清成 null（走 fallback 自算）——`
      + '①存進去＝槓桿看起來沒有融資（最危險的方向）②保留上一次的舊值＝拿過期數字算風險');
    assert.equal(r.created, 1,
      `${JSON.stringify(badRow)}：其餘資料要照常同步（不丟棄的話整次同步會被寫入櫃檯整批拒絕）`);
    assert.ok((db.holdings ?? []).some((/** @type {any} */ h) => h.symbol === 'CSPX'),
      '持倉必須真的存進資料庫');
  }

  // 反面一：合法的官方淨值（含負現金＝融資）要照存。
  {
    const db0 = store.emptyDb();
    store.save(db0);
    const parsed = parseStatement(rawFlex({ reportDate: '20261231', stock: '5000', cash: '-1200' }), () => null);
    await syncIb(/** @type {any} */ (async () => parsed));
    const eq = store.load().settings?.ib?.lastEquity;
    assert.equal(eq?.stock, 5000); assert.equal(eq?.cash, -1200);
  }
  // 反面二：**真正的 0** 現金是合法值，不可被當成「壞值」丟掉。
  {
    const db0 = store.emptyDb();
    store.save(db0);
    const parsed = parseStatement(rawFlex({ reportDate: '20261231', stock: '5000', cash: '0' }), () => null);
    await syncIb(/** @type {any} */ (async () => parsed));
    assert.equal(store.load().settings?.ib?.lastEquity?.cash, 0,
      '現金確實是零＝合法，嚴格取值不可把它一起丟掉（那會變成誤殺）');
  }
});

test('IB 同步｜手動持股的代號有大小寫或空白差異 → 認得是同一檔，不可重複建立', async () => {
  // ⚠️ 行末註解的理由：「兩邊都 trim，避免夾帶空白的符號比不中→重複建立」。
  //    比不中的後果＝同一檔在 holdings 出現兩列、市值與淨資產重複計算，
  //    而且每次同步都不會自我修正（數字靜默多算，比報錯難發現）。
  store.save({
    ...store.emptyDb(),
    holdings: [{ id: 'h1', symbol: 'cspx ', name: '手動加的', layer: 'core', currency: 'USD', quantity: 1, price: 400 }],
  });
  const r = await syncIb(/** @type {any} */ (fakeParsed({
    positions: [{ symbol: 'CSPX', currency: 'USD', quantity: 10, marketPrice: 500, avgCost: 480 }],
  })));
  const rows = (store.load().holdings ?? []).filter(h => String(h.symbol).toUpperCase().trim() === 'CSPX');
  assert.equal(rows.length, 1, '同一檔標的只能有一列（大小寫／空白不同不算不同標的）');
  assert.equal(rows[0].quantity, 10, '應該更新既有那列的股數');
  assert.equal(r.updated, 1, '要算成「更新」');
  assert.equal(r.created, 0, '不可算成「新增」（那就是重複建立）');
});

test('IB 同步｜報表缺市價／均價 → 既有持股保留原值，不可覆寫成 0（市值無聲縮水）', async () => {
  // ⚠️ 上一行註解宣告的規則：「價格/均價『有值才設』（缺市價時不寫入誤導性的 0，避免靜默把市值算成 0）」。
  //    漏勾欄位或盤前跑報表都會缺 Market Price；覆寫成 0 ⇒ 該檔市值 0 ⇒ 淨資產無聲縮水、畫面零警告。
  store.save({
    ...store.emptyDb(),
    holdings: [{ id: 'h1', symbol: 'CSPX', name: 'ETF', layer: 'core', currency: 'USD', quantity: 5, price: 500, avgCost: 480 }],
  });
  await syncIb(/** @type {any} */ (fakeParsed({
    positions: [{ symbol: 'CSPX', currency: 'USD', quantity: 6 }],   // 缺 marketPrice 與 avgCost
  })));
  const h = (store.load().holdings ?? []).find(x => x.symbol === 'CSPX');
  assert.equal(h?.quantity, 6, '股數照更新（那是報表有給的）');
  assert.equal(h?.price, 500, '缺市價時要保留原價，不可寫成 0');
  assert.equal(h?.avgCost, 480, '缺均價時要保留原均價，不可寫成 0');
});

test('收入來源｜真單份 Flex 解析到同步寫入，短期、同日、跨月均保留完整原日期', async () => {
  for (const [fromDate,toDate] of [['20260115','20260120'],['20240229','20240229'],['20260115','20260320']]) {
    store.save(store.emptyDb());
    const raw=flexWithCash([{type:'Dividends',currency:'USD',amount:'12.50'}]);
    Object.assign(raw.FlexQueryResponse.FlexStatements.FlexStatement,{fromDate,toDate});
    let calls=0;
    await syncIb(async () => {calls++;return parseStatement(raw,()=>null);});
    assert.equal(calls,1);
    const income=store.load().settings.ib.income;
    assert.equal(income.periodBasis,'ib-flex-single-statement-v1');
    assert.equal(income.from,fromDate);assert.equal(income.to,toDate);
    assert.equal(income.dividends,12.5);
  }
});

test('收入來源｜新收入缺資格不能沿用上次標記，缺收入清空', async () => {
  for (const over of [
    {statementCount:undefined}, {statementCount:'1'}, {statementCount:0},
    {period:{from:'202601',to:'20260320'}}, {period:{from:'20260231',to:'20260320'}},
    {period:{from:'20260321',to:'20260320'}}, {period:{}}, {income:null}
  ]) {
    const db=store.emptyDb();
    db.settings.ib.income={periodBasis:'ib-flex-single-statement-v1',from:'20250101',to:'20250131',dividends:91};
    store.save(db);
    let calls=0;
    const parsed=fakeParsed({statementCount:1,period:{from:'20260115',to:'20260320'},income:{dividends:13.5,paymentInLieu:0,count:1},...over});
    await assert.doesNotReject(()=>syncIb(async()=>{calls++;return parsed();}));
    assert.equal(calls,1);
    const income=store.load().settings.ib.income;
    if (over.income===null) assert.equal(income,null);
    else { assert.equal(income.dividends,13.5);assert.equal(Object.hasOwn(income,'periodBasis'),false); }
  }
});

test('收入來源｜多帳戶、不同期、同期間 bundle 與末份無收入整包拒收並保留本題原庫', async () => {
  const cases=[
    [{accountId:'U-A',fromDate:'20260101',toDate:'20260131'},{accountId:'U-B',fromDate:'20260101',toDate:'20260131'}],
    [{accountId:'U-A',fromDate:'20260101',toDate:'20260131'},{accountId:'U-A',fromDate:'20260201',toDate:'20260228'}],
    [{accountId:'U-A',fromDate:'20260101',toDate:'20260131'},{accountId:'U-A',fromDate:'20260101',toDate:'20260131'}],
    [{accountId:'U-A',fromDate:'20260101',toDate:'20260131'},{accountId:'U-A',fromDate:'20260101',toDate:'20260131',CashTransactions:{}}]
  ];
  for (const [index,pair] of cases.entries()) {
    const db=store.emptyDb();
    db.settings.ib.income={periodBasis:'ib-flex-single-statement-v1',from:'20250101',to:'20250131',dividends:81+index};
    store.save(db);const before=store.load();
    const statements=pair.map(over=>({...flexWithCash([{type:'Dividends',currency:'USD',amount:'999'}]).FlexQueryResponse.FlexStatements.FlexStatement,...over}));
    let calls=0;
    await assert.rejects(()=>syncIb(async()=>{calls++;return parseStatement({FlexQueryResponse:{FlexStatements:{FlexStatement:statements}}},()=>null);}), /單一帳戶|單一 statement/);
    assert.equal(calls,1);
    assert.deepEqual(store.load(),before);
  }
});

test('IB 同步｜內建表認不得的新代號先放個股（寧可多一條提醒，不可靜靜逃過個股上限），認得的 ETF 照舊', async () => {
  store.save(store.emptyDb());
  await syncIb(/** @type {any} */ (fakeParsed({
    positions: ['ZZUNKNOWN', 'BABA', 'KWEB'].map(symbol => ({ symbol, description: symbol, currency: 'USD', quantity: 1, marketPrice: 10, avgCost: 10 })),
  })));
  assert.deepEqual(Object.fromEntries((store.load().holdings ?? []).map(h => [h.symbol, h.layer])),
    { ZZUNKNOWN: 'stock', BABA: 'stock', KWEB: 'satellite' });
});

test('IB 同步｜重新同步不會洗掉使用者選的國家', async () => {
  const db = store.emptyDb();
  db.holdings = [{ id: 'h1', symbol: 'ZZUNKNOWN', layer: 'stock', currency: 'USD', quantity: 1, price: 10, country: '丹麥', source: 'ib' }];
  store.save(db);
  await syncIb(/** @type {any} */ (fakeParsed({ positions: [{ symbol: 'ZZUNKNOWN', currency: 'USD', quantity: 5, marketPrice: 11, avgCost: 10 }] })));
  const h = (store.load().holdings ?? [])[0];
  assert.deepEqual([h.quantity, h.country], [5, '丹麥']);
});

test('IB 同步｜新同步 SMSN 預設歸個股層，既有持股重同步時保留原層', async () => {
  store.save(store.emptyDb());
  const r1 = await syncIb(/** @type {any} */ (fakeParsed({
    positions: [{ symbol: 'SMSN', description: 'SAMSUNG ELECTRONICS-GDR', currency: 'USD', quantity: 2, marketPrice: 1300, avgCost: 1200 }],
  })));
  assert.equal(r1.created, 1);
  const created = (store.load().holdings ?? []).find(x => x.symbol === 'SMSN');
  assert.equal(created?.layer, 'stock',
    '新同步 SMSN 應依 DEFAULT_LAYER 歸入 stock：請核對 lib/services/ib-sync.js 的 DEFAULT_LAYER 並重跑 node --test test/ib-sync-integrity.test.js');

  const dbCustom = store.load();
  const target = (dbCustom.holdings ?? []).find(x => x.symbol === 'SMSN');
  assert.ok(target);
  target.layer = 'satellite';
  store.save(dbCustom);
  const r2 = await syncIb(/** @type {any} */ (fakeParsed({
    positions: [{ symbol: 'SMSN', description: 'SAMSUNG ELECTRONICS-GDR', currency: 'USD', quantity: 3, marketPrice: 1350, avgCost: 1200 }],
  })));
  assert.equal(r2.updated, 1);
  const updated = (store.load().holdings ?? []).find(x => x.symbol === 'SMSN');
  assert.equal(updated?.quantity, 3);
  assert.equal(updated?.layer, 'satellite',
    '既有 SMSN 重同步不應覆寫原層：請核對 lib/services/ib-sync.js 的既有持股更新分支並重跑 node --test test/ib-sync-integrity.test.js');
});
