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
import { inspect } from 'node:util';
import { watchSaves } from './helpers/watch-saves.js';

const TEST_STORE = join(tmpdir(), `finance-ib-integrity-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const store = await import('../lib/store.js');
const { parseStatement, fetchFlex } = await import('../lib/ib.js');
const { syncIb } = await import('../lib/services/ib-sync.js');
const { accountFingerprint } = await import('../lib/services/security-trades.js');
const { secSummarize } = await import('../public/modules/securities-view.js');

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
  const { saves, unwatch } = watchSaves(TEST_STORE);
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
  } finally { unwatch(); globalThis.fetch = real; }
});

test('IB 同步｜數字、幣別、種類寫成編號的，數字有千分位逗號的，跟直接寫的一樣入帳，查帳那一份也是；讀不成數字的，整次停下，帳本不動、一次都不存檔', async () => {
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
  store.save(db0);
  const { saves, unwatch } = watchSaves(TEST_STORE);
  /** 接著同步一次。 @param {string} body */
  const sync = async body => {
    const fake = fakeIbSequence([SEND_OK, body]);
    globalThis.fetch = /** @type {any} */ (fake);
    const said = await syncIb().then((/** @type {any} */ r) => r, (/** @type {any} */ e) => ({ error: e.message, status: e.status }));
    return { said, calls: fake.calls };
  };
  /** 寫進去的整本帳；每次都不一樣的（時間、編號、批次）拿掉。`readLate` 不是報表裡的內容，另外有一題（題名關鍵字「現在才讀得懂的那一筆成交」）。 */
  const wrote = () => JSON.parse(JSON.stringify(store.load(), (key, value) => ['id', 'importBatch', 'importedAt', 'lastSync', 'priceAt', 'readLate'].includes(key) ? undefined : value));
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
  } finally { unwatch(); globalThis.fetch = real; }
});

/** 下面幾題共用：一份報表一份報表同步進帳本，看是整次停下、還是真的寫進去。用完要 close()。 */
function bench() {
  const real = globalThis.fetch;
  /** 照這份報表同步一次。 @param {string} body */
  const sync = async body => {
    const fake = fakeIbSequence([SEND_OK, body]);
    globalThis.fetch = /** @type {any} */ (fake);
    const said = /** @type {any} */ (await syncIb().then((/** @type {any} */ r) => r, (/** @type {any} */ e) => ({ error: e.message, status: e.status })));
    return { said, calls: fake.calls, db: /** @type {any} */ (store.load()) };
  };
  /** @type {Record<string, Record<string, string>>} 每一種列平常寫的 */
  const USUAL = { FlexStatement: { accountId: 'U7', fromDate: '20261101', toDate: '20261130' }, OpenPosition: { symbol: 'CSPX', currency: 'USD', position: '9', markPrice: '70', costBasisPrice: '65' },
    Trade: { symbol: 'CSPX', tradeDate: '20261102', buySell: 'SELL', quantity: '-1', tradePrice: '1200', tradeMoney: '1200', netCash: '1199', currency: 'USD' } };
  /** @param {string} tag @param {Record<string, string>} [cells] @param {string} [kids] */
  const row = (tag, cells = {}, kids = '') => `<${tag} ${Object.entries({ ...USUAL[tag], ...cells }).map(([name, value]) => `${name}="${value}"`).join(' ')}>${kids}</${tag}>`;
  const holding = (/** @type {Record<string, string>} */ cells = {}, kids = '') => row('OpenPosition', cells, kids), trade = (/** @type {Record<string, string>} */ cells = {}, kids = '') => row('Trade', cells, kids);
  /** 一份報表。現金、官方淨值給了別的數字，寫進去一點點都看得出來。 @param {{ hold?: string[], trades?: string[], own?: Record<string, string>, more?: string, cash?: number, money?: string }} what */
  const paper = ({ hold = [holding()], trades = [], own = {}, more = '', cash = 7, money = `<CashReportCurrency currency="USD" endingCash="${cash}"/>` }) => `<FlexQueryResponse><FlexStatements count="1">${row('FlexStatement', own, `<AccountInformation currency="USD"/><OpenPositions>${hold.join('')}</OpenPositions><CashReport>${money}</CashReport>`
    + `<EquitySummaryInBase><EquitySummaryByReportDateInBase reportDate="20261130" stock="630" cash="${cash}"/></EquitySummaryInBase><Trades>${trades.join('')}</Trades>${more}`)}</FlexStatements></FlexQueryResponse>`;
  /** #854 以前存進帳本的寫法，跟把 `&amp;#88;` 讀成的字一模一樣：先同步這種寫法的，帳上就是那時候的樣子。 @param {string} text */
  const before = text => text.replaceAll('&#', '&amp;#');
  /** 從空的帳本開始，先同步這一份，再加上手填的持股、筆記和別家的成交。 @param {string} body @param {(db: any) => void} [change] */
  const start = async (body, change = () => {}) => {
    const db0 = store.emptyDb();
    store.save({ ...db0, settings: { ...db0.settings, ib: { flexToken: 'tok', flexQueryId: 'qid' } } });
    const { said, db } = await sync(body);
    assert.equal(said.ok, true, '前提：先前那一份收得進去');
    const [theirs] = structuredClone(db.securityTrades);
    db.holdings.push({ id: 'mine', symbol: 'MINE', name: '手填的', layer: 'gold', currency: 'USD', quantity: 7, price: 70 });
    db.research = [{ id: 'note', symbol: 'CSP&#88;', thesis: '合成' }];
    for (const cell of theirs ? ['readLate', 'readOld', 'otherIds'] : []) delete theirs[cell];   // 只有 IBKR 同步會記的，別家的不會有
    if (theirs) db.securityTrades.push({ ...theirs, id: 'theirs', source: 'taishin', sourceRef: 'tw|別家的' });
    change(db);
    store.save(db);
    for (const has of [db.accounts.length, db.settings.ib.lastSync, db.settings.ib.lastEquity]) assert.ok(has, '前提：現金、同步時間、官方淨值都在帳上');
    return db;
  };
  store.save(store.emptyDb());
  const { saves, unwatch } = watchSaves(TEST_STORE);
  /** 整次停下，一個字都不寫。 @param {string} body @param {string} why */
  const stops = async (body, why) => {
    const was = JSON.stringify(store.load()), seen = saves(), { said, calls } = await sync(body);
    assert.deepEqual([said, calls], [{ error: 'IB 這次的回應看不懂，你的資料沒有動。請稍後再試。', status: 400 }, 2], why);
    assert.deepEqual([JSON.stringify(store.load()) === was, saves()], [true, seen], `${why}：帳本原封不動，一次都不可以存檔`);
  };
  /** 收得進去，而且真的寫了。 @param {string} body @param {string} why */
  const takes = async (body, why) => {
    const seen = saves(), { said, db } = await sync(body);
    assert.deepEqual([said.error, said.ok, saves() !== seen], [undefined, true, true], why);
    const refs = db.securityTrades.map((/** @type {any} */ r) => r.sourceRef);
    assert.equal(new Set(refs).size, refs.length, `${why}：同一個鍵不可以有兩筆`);
    return { said, db, mine: db.securityTrades.filter((/** @type {any} */ r) => r.source === 'ibkr') };
  };
  /** 收得進去，只是分不清的那幾列先不收：查帳一筆都不動、說有幾列沒納入；持股照樣更新，`ibTrades` 每一列都在。 @param {string} body @param {string} why @param {number} [left] */
  const leaves = async (body, why, left = 1) => {
    const was = store.load().securityTrades, { said, db } = await takes(body, why);
    assert.deepEqual([said.secTradesSkipped, said.secSkippedReasons.unsure, said.secTradesAdded, db.securityTrades], [left, left, 0, was], why);
    assert.deepEqual([said.updated, db.ibTrades.length], [1, body.match(/<Trade [^>]*>/g)?.length], why);
  };
  return { holding, trade, paper, before, sync, start, stops, takes, leaves, close: () => { unwatch(); globalThis.fetch = real; } };
}
/** 三種官方編號，和它在鍵裡的名字；最後一個是沒有官方編號的。 */
const KINDS = /** @type {[string, string][]} */ ([['transactionID', 'txn'], ['tradeID', 'trd'], ['ibExecID', 'exe'], ['', '']]);
/** 外面那幾層的屬性跟裡面的標籤同名：#854 以前，裡面的會被蓋掉。 @param {string} section @param {string} row */
const HIDE = (section, row) => [['FlexQueryResponse', 'FlexStatements'], ['FlexStatements', 'FlexStatement'], ['FlexStatement', section], [section, row]].map(([outer, name]) => (/** @type {string} */ body) => body.replace(new RegExp(`<${outer}\\b`), `$& ${name}="0"`));

test('IB 同步｜認得出是哪一檔、哪一筆的那幾格（帳戶、代號、三種成交編號）寫成編號（`CSP&#88;`）、或寫成子標籤的，整次停下：帳本不動、一次都不存檔，說看不懂，不叫人去改 Flex Query；字面就長那樣的照樣收', async () => {
  const { holding, trade, paper, before, start, stops, takes, close } = bench();
  try {
    // 每一格、每一種編號寫法；也看那一列後面會不會略過、沒有成交、排在前面還是後面
    await start(paper({ trades: [trade()] }));
    const CELLS = /** @type {[string, string, string][]} */ ([['FlexStatement', 'accountId', 'U7'], ['OpenPosition', 'symbol', 'CSPX'], ['Trade', 'accountId', 'U7'], ['Trade', 'symbol', 'CSPX'], ['Trade', 'transactionID', '1234'], ['Trade', 'tradeID', '1234'], ['Trade', 'ibExecID', '1234']]);
    const SKIPPED = { FlexStatement: [{}, { fromDate: '' }], OpenPosition: [{}, { position: '0' }, { position: '' }, { currency: 'EUR' }], Trade: [{}, { quantity: '0' }, { currency: 'EUR' }, { currency: '' }, { netCash: '' }, { buySell: '' }, { transactionID: '7' }] };
    /** 有這一列的兩份報表。 @type {Record<string, (cells: Record<string, string>, kids?: string) => string[]>} */
    const papers = { FlexStatement: (own, more) => [paper({ own, more, trades: [trade()] }), paper({ own, more })],
      OpenPosition: (...it) => { const one = holding(...it), other = holding({ symbol: 'VT' }); return [paper({ hold: [other, one] }), paper({ hold: [one, other] })]; },
      Trade: (...it) => { const one = trade(...it), other = trade({ transactionID: '77' }); return [paper({ trades: [other, one] }), paper({ trades: [one, other] })]; } };
    for (const [tag, name, plain] of CELLS) {
      const last = plain.length - 1, coded = [`&#${plain.charCodeAt(0)};${plain.slice(1)}`, `${plain.slice(0, last)}&#${plain.charCodeAt(last)};`, `${plain[0]}&#x${plain.charCodeAt(1).toString(16)};${plain.slice(2)}`, `&#000${plain.charCodeAt(0)};${plain.slice(1)}`, `${plain}&#32;`];
      for (const text of coded) for (const cells of SKIPPED[/** @type {'Trade'} */ (tag)]) for (const body of papers[tag]({ ...cells, [name]: text })) await stops(body, `${tag} ${name}="${text}" ${JSON.stringify(cells)}`);
      // 子標籤：直接寫的、空的、CDATA、寫成編號的；那一格的屬性空著、或好好的也在
      for (const text of [plain, '', `<![CDATA[${plain}]]>`, coded[0]]) for (const beside of ['', plain]) for (const body of papers[tag]({ [name]: beside }, `<${name}>${text}</${name}>`)) await stops(body, `<${tag} ${name}="${beside}"> 裡面的 <${name}>${text}`);
    }

    // 收下來會讓帳錯掉的幾種混法
    for (const [why, first, next] of /** @type {[string, Parameters<typeof paper>[0], Parameters<typeof paper>[0]][]} */ ([
      ['同一檔、沒有官方編號的同一筆，這次代號寫成編號、幣別也是', { trades: [trade()] }, { hold: [holding({ symbol: 'CSP&#88;', currency: 'U&#83;D' })], trades: [trade({ symbol: 'CSP&#88;', currency: 'U&#83;D' })] }],
      ['兩筆沒有官方編號的，一筆直接寫、一筆寫成編號', { trades: [trade(), trade({ symbol: 'CSP&#88;' })].map(before) }, { trades: [trade(), trade({ symbol: 'CSP&#88;' })] }],
      ['兩種寫法存成兩筆，這次兩筆都還是那樣寫', { trades: [trade({ transactionID: '&#49;234' }), trade({ transactionID: '1&#50;34', netCash: '1198' })].map(before) }, { trades: [trade({ transactionID: '&#49;234', netCash: '1197' }), trade({ transactionID: '1&#50;34', netCash: '1196' })] }],
      ['字面就長那樣的那一筆這次是零股，另一筆真的寫成編號', { trades: [before(trade({ transactionID: '&#49;234', netCash: '700' }))] }, { trades: [before(trade({ transactionID: '&#49;234', netCash: '700', quantity: '0' })), trade({ transactionID: '&#49;234' })] }],
      ['字面就長那樣的那一筆在前面，另一筆編號、幣別都寫成編號', { trades: [before(trade({ transactionID: '&#49;234', netCash: '700' }))] }, { trades: [before(trade({ transactionID: '&#49;234', netCash: '700' })), trade({ transactionID: '&#49;234', currency: 'U&#83;D' })] }],
      ['一筆的帳戶字面就長那樣，另一筆真的寫成編號', { trades: [before(trade({ accountId: 'U&#55;', transactionID: '7', netCash: '700' }))] }, { trades: [before(trade({ accountId: 'U&#55;', transactionID: '7', netCash: '700' })), trade({ accountId: 'U&#55;', transactionID: '7' })] }]])) {
      await start(paper({ cash: 77, ...first }));
      for (const turn of [next, { ...next, trades: next.trades?.toReversed() }]) await stops(paper(turn), why);
    }

    // 字面就長那樣的，照原樣收。金額改過的更新在原來那一筆上，第一次匯入的時間、批次留著；沒有改的不多一筆
    const facts = (/** @type {any} */ r) => [r.id, r.importBatch, r.importedAt, r.netSettlement];
    for (const [name, kind] of KINDS.slice(0, 3)) {
      const own = (/** @type {string} */ netCash) => paper({ hold: [holding({ symbol: 'A&amp;#88;' })], trades: [trade({ accountId: 'U&amp;#55;', symbol: 'A&amp;#88;', [name]: '&amp;#49;234', netCash })] });
      await start(paper({ trades: [trade({ transactionID: '7' })] }));
      const { said: added, db, mine } = await takes(own('1199'), `字面的 ${name}`);
      assert.deepEqual([added.secTradesAdded, mine.length, mine[1].sourceAccountLabel, mine[1].symbol, mine[1].sourceRef, db.holdings.map((/** @type {any} */ h) => [h.symbol, h.quantity])],
        [1, 2, 'IBKR …#55;', 'A&#88;', `ib|${kind}|${accountFingerprint('U&#55;')}|&#49;234`, [['CSPX', 9], ['MINE', 7], ['A&#88;', 9]]]);
      const { said: changed, mine: rows } = await takes(own('1197'), `字面的 ${name}，金額改過`);
      assert.deepEqual([changed.secTradesAdded, changed.secTradesUpdated, facts(rows[1])], [0, 1, [...facts(mine[1]).slice(0, 3), 1197]]);
    }
    // 別的區段、別的列有同名的格子，或只是名字裡有句點、看起來像同一層，跟認帳沒有關係，照收
    const CODED = 'accountId="U&#55;" symbol="CSP&#88;" transactionID="&#49;234" tradeID="&#49;234" ibExecID="&#49;234"', KIDS = '<accountId>U&#55;</accountId><symbol>CSP&#88;</symbol>';
    const others = await takes(paper({ trades: [`<Lot ${CODED}>${KIDS}</Lot>`], more: `<CashTransactions><CashTransaction ${CODED} type="Dividends" currency="USD" amount="11"/></CashTransactions><SecuritiesInfo><SecurityInfo ${CODED}>${KIDS}</SecurityInfo></SecuritiesInfo>`
      + `<Other><FlexStatement ${CODED}>${KIDS}</FlexStatement></Other><Other.Trade>${KIDS}</Other.Trade><Trades.Trade ${CODED}>${KIDS}</Trades.Trade>` }), '別的區段');
    assert.equal(others.db.settings.ib.income.dividends, 11);
  } finally { close(); }
});

test('IB 同步｜#854 以前會略過、現在讀得懂的列（別的格子寫成編號、數字有千分位逗號），認不出是不是帳上那一檔的，整次停下；認不出是不是帳上那一筆的，那一列先不收、照實說：不多一份、不蓋掉別的；認得出來的照收', async () => {
  const { holding, trade, paper, before, start, stops, takes, leaves, close } = bench();
  /** 讓那一筆成交以前會略過的寫法。 @type {Record<string, string>[]} */
  const LATE = [{ currency: 'U&#83;D' }, { tradeDate: '2026110&#50;' }, { buySell: 'S&#69;LL' }, { quantity: '&#45;1' }, { tradePrice: '1,200' }, { netCash: '1,199' }, { tradeMoney: '&#49;200' }, { ibCommissionCurrency: 'US&#68;' }];
  /** @type {Record<string, string>[]} */
  const LATE_HOLD = [{ currency: 'U&#83;D' }, { position: '&#57;' }];
  /** 帳上存著的編號寫法 → 這次寫的：十進位、十六進位、大寫的十六進位；帳上只有一部分是編號、別的是字面；字面的那個 & 又寫成編號。 */
  const IDS = /** @type {[string, string][]} */ ([['&#55;', '7'], ['&#x37;', '7'], ['7&#x2D;7', '7-7'], ['&#49;2&#51;4', '&amp;#49;234'], ['&#38;#49;234', '&amp;#49;234']]);
  const SYMBOLS = /** @type {[string, string][]} */ ([['CSP&#88;', 'CSPX'], ['CSP&#x58;', 'CSPX'], ['&#x4B;WEB', 'KWEB'], ['C&#83;P&#88;', 'CSP&amp;#88;'], ['CSP&#38;#88;', 'CSP&amp;#88;']]);
  const [late] = LATE, id = (/** @type {string} */ name, value = '7') => name ? { [name]: value } : {};
  try {
    for (const [name] of KINDS) {
      // 帳上那一筆的帳戶、編號、代號是編號寫法，這次直接寫：看不出是不是同一筆
      for (const [why, first, next] of /** @type {[string, Record<string, string>, Record<string, string>][]} */ ([
        ['帳戶寫成編號', { accountId: 'U&#55;' }, { accountId: 'U7' }], ['整個都寫成編號', { accountId: '&#85;&#x37;' }, { accountId: 'U7' }], ['真的是兩個帳戶', { accountId: 'U8' }, { accountId: 'U7' }],
        ...(name ? IDS : SYMBOLS).map(([was, now]) => [`${name || '代號'} 帳上是 ${was}`, { [name || 'symbol']: was }, { [name || 'symbol']: now }])])) {
        await start(paper({ trades: [before(trade({ ...id(name), ...first }))] }));
        for (const cells of why === '帳戶寫成編號' ? LATE : [late]) await leaves(paper({ trades: [trade({ ...id(name), ...next, ...cells })] }), `${name || '沒有編號'}｜${why}｜${JSON.stringify(cells)}`);
      }
      // 內容一樣，一邊有編號、一邊沒有，或是別種編號
      for (const [other] of KINDS.filter(([each]) => each !== name)) {
        await start(paper({ trades: [trade(id(other, '77'))] }));
        await leaves(paper({ trades: [trade({ ...id(name), ...late })] }), `帳上是 ${other || '沒有編號'}，這次是 ${name || '沒有編號'}`);
      }
      // 這次的字面就像編號寫法，鍵跟帳上那一筆一模一樣：帳上那一筆說不定是別的，內容不一樣就不蓋
      const literal = { accountId: 'U&#55;', ...id(name) };
      await start(paper({ trades: [before(trade({ ...literal, netCash: '700' }))] }));
      if (name) await leaves(paper({ trades: [before(trade(literal)).replace('USD', 'U&#83;D')] }), `${name}｜帳戶的字面撞上舊的`);
      const { mine } = await takes(paper({ trades: [before(trade({ ...literal, netCash: '700' })).replace('USD', 'U&#83;D')] }), `${name || '沒有編號'}｜字面的、內容都一樣`);
      assert.equal(mine.length, 1);
      if (name) {
        await start(paper({ trades: [before(trade({ [name]: '&#49;234', netCash: '700' }))] }));
        await leaves(paper({ trades: [trade({ [name]: '&amp;#49;234', ...late })] }), `${name}｜編號的字面撞上舊的`);
      }
      // 外面哪一層的屬性跟裡面的標籤同名，以前裡面被它蓋掉、一列都讀不到，也一樣要比
      await start(paper({ trades: [before(trade({ ...id(name), accountId: 'U&#55;' }))] }));
      for (const hide of HIDE('Trades', 'Trade')) await leaves(hide(paper({ trades: [trade(id(name))] })), `${name || '沒有編號'}｜被蓋掉的｜${hide}`);
    }
    // 沒有編號、字面的：帳上有一筆，這次兩筆，多的那一筆說不定就是帳上另外記的那一種
    const literal = before(trade({ symbol: 'CSP&#88;' }));
    await start(paper({ trades: [literal] }));
    await leaves(paper({ trades: [literal, literal.replace('USD', 'U&#83;D')] }), '字面的，帳上不夠');
    // 同一份報表裡，同一個編號有兩種內容：後一筆會蓋掉前一筆。收以前就收得進來的那一種，另一種說沒納入
    for (const list of [[trade(id('transactionID')), trade({ ...id('transactionID'), netCash: '700', ...late })], [trade({ ...id('transactionID'), netCash: '700', ...late }), trade(id('transactionID'))]]) {
      await start(paper({ trades: [trade({ transactionID: '77' })] }));
      const { said, mine } = await takes(paper({ trades: list }), '同一個編號兩種內容');
      assert.deepEqual([said.secTradesAdded, said.secSkippedReasons.unsure, mine.map((/** @type {any} */ r) => [r.netSettlement, 'readLate' in r])], [1, 1, [[1199, false], [1199, false]]]);
    }

    // 持股
    for (const [why, first, next] of /** @type {[string, Record<string, string>, Record<string, string>][]} */ ([...SYMBOLS.map(([was, now]) => [`帳上是 ${was}`, { symbol: was }, { symbol: now }]), ...[{ position: '5' }, { currency: 'GBP' }, { markPrice: '77' }, { costBasisPrice: '60' }].map(was => ['字面撞上舊的、內容不一樣', { symbol: 'CSP&#88;', ...was }, { symbol: 'CSP&amp;#88;' }])])) {
      await start(paper({ hold: [before(holding(first))] }));
      for (const cells of LATE_HOLD) await stops(paper({ hold: [holding({ ...next, ...cells })] }), `持股｜${why}｜${JSON.stringify([first, cells])}`);
      for (const hide of HIDE('OpenPositions', 'OpenPosition')) await stops(hide(paper({ hold: [holding(next)] })), `持股｜${why}｜被蓋掉的｜${hide}`);
    }

    // 停下來的那一次，舊格式的鍵也不可以先換過去；收得進去的那一次才換，不多一筆
    const old = (/** @type {any} */ db) => { for (const r of db.securityTrades) if (r.source === 'ibkr') r.sourceRef = r.sourceRef.replace(/\|[0-9a-f]{12}\|/, '|'); };
    for (const [name, kind] of KINDS.slice(0, 3)) {
      await start(paper({ trades: [trade({ ...id(name), ...late })] }), old);
      await stops(paper({ trades: [trade({ symbol: 'CSPX' })] }), `${name}｜舊格式的鍵`);
      await start(paper({ trades: [before(trade({ ...id(name), accountId: 'U&#55;' }))] }), old);
      const { said: told, mine: kept } = await takes(paper({ trades: [trade({ ...id(name), ...late })] }), `${name}｜舊格式的鍵，這一列先不收`);
      assert.deepEqual([told.secSkippedReasons.unsure, kept.map((/** @type {any} */ r) => r.sourceRef)], [1, [`ib|${kind}|${accountFingerprint('U&#55;')}|7`]]);
      const db = await start(paper({ trades: [trade(id(name))] }), old);
      assert.equal(db.securityTrades[0].sourceRef, `ib|${kind}|7`, '前提：帳上是舊格式的鍵');
      const { said, mine } = await takes(paper({ trades: [trade({ ...id(name), netCash: '1,197' })] }), `${name}｜舊格式的鍵，同一筆`);
      assert.deepEqual([said.secTradesAdded, mine.map((/** @type {any} */ r) => [r.id, r.sourceRef, r.netSettlement])], [0, [[db.securityTrades[0].id, `ib|${kind}|${accountFingerprint('U7')}|7`, 1197]]]);
    }

    // 認得出來的照收：帳上沒有的加一筆、有的更新在原來那一筆上；數字跟直接寫的一樣
    const shown = (/** @type {any[]} */ rows) => rows.map(r => [r.tradeDate, r.side, r.quantity, r.price, r.grossAmount, r.netSettlement, r.currency]);
    const PLAIN = ['2026-11-02', 'sell', 1, 1200, 1200, 1199, 'USD'];
    for (const [name] of KINDS) for (const cells of LATE) {
      const why = `${name || '沒有編號'}｜${JSON.stringify(cells)}`, body = paper({ trades: [trade({ ...id(name), ...cells })] });
      await start(paper({ trades: [trade({ ...id(name, '77'), tradeDate: '20261103' })] }));
      const { said, mine } = await takes(body, `${why}｜帳上沒有`);
      assert.deepEqual([said.secTradesAdded, shown(mine)], [1, [['2026-11-03', ...PLAIN.slice(1)], PLAIN]], why);
      const { said: again, mine: same } = await takes(body, `${why}｜再送一次`);
      assert.deepEqual([again.secTradesAdded, same.map((/** @type {any} */ r) => r.id), shown(same)], [0, mine.map((/** @type {any} */ r) => r.id), shown(mine)], why);
    }
    // 帳上是直接寫的，這次的字面像編號寫法：看得出是兩筆、兩檔，照收
    for (const [name] of KINDS) {
      await start(paper({ trades: [trade(id(name, '1234'))] }));
      const { mine } = await takes(paper({ trades: [trade({ ...(name ? { [name]: '&amp;#49;234' } : { symbol: 'CSP&amp;#88;' }), ...late })] }), `${name || '沒有編號'}｜帳上是直接寫的`);
      assert.deepEqual(mine.map((/** @type {any} */ r) => r[name ? 'sourceRef' : 'symbol'].split('|').at(-1)), name ? ['1234', '&#49;234'] : ['CSPX', 'CSP&#88;']);
    }
    /** 帳上先有這些，這次來這些：照收，查帳變成這幾筆。 @param {string} why @param {string[]} first @param {string[]} next @param {number} count @param {Record<string, string>} [own] @param {(db: any) => void} [change] */
    const fine = async (why, first, next, count, own = {}, change) => { await start(paper({ trades: first }), change); const { mine } = await takes(paper({ own, trades: next }), why); assert.equal(mine.length, count, why); return mine; };
    const seven = id('transactionID'), LITERAL = { symbol: 'CSP&amp;#88;' };
    for (const other of [{ tradeDate: '20261103' }, { buySell: 'BUY' }]) await fine(`別天、別的方向：${JSON.stringify(other)}`, [trade(other)], [trade({ ...seven, ...late })], 2);
    // 同一天、同一個方向，內容不一樣：報表兩筆都列出來的，就是兩筆。只列了多收的那一筆，說不定是帳上那一筆更正過、編號又換了種類
    for (const other of /** @type {Record<string, string>[]} */ ([{ quantity: '-2' }, { tradePrice: '1300' }, { netCash: '1198' }, { tradeID: '7', netCash: '700' }])) {
      await fine(`內容不一樣：${JSON.stringify(other)}`, [trade(other)], [trade(other), trade({ ...seven, ...late })], 2);
      await start(paper({ trades: [trade(other)] }));
      await leaves(paper({ trades: [trade({ ...seven, ...late })] }), `內容不一樣，帳上那一筆沒有列出來：${JSON.stringify(other)}`);
    }
    await fine('帳上已經有那一筆，別的帳戶也有同一個編號；報表把那一筆列了兩次', [trade({ ...seven, accountId: 'U8' }), trade(seven)], [trade({ ...seven, ...late }), trade({ ...seven, ...late })], 2);
    assert.equal((await fine('代號的字面像編號寫法、成交編號不是：更正照收', [trade({ ...seven, ...LITERAL })], [trade({ ...seven, ...LITERAL, netCash: '1,197' })], 1))[0].netSettlement, 1197);
    await fine('沒有編號的兩筆，只有手續費不一樣', [], [trade(late), trade({ ...late, ibCommission: '-1' })], 2);
    await fine('幣別不支援的，現在也會略過，不用比', [trade(seven)], [trade({ currency: 'E&#85;R' })], 1);
    await fine('帳上那一筆的欄位順序不一樣，內容一樣', [trade({ ...seven, accountId: 'U&amp;#55;' })], [trade({ ...seven, accountId: 'U&amp;#55;', ...late })], 1, {}, db => { db.securityTrades = db.securityTrades.map((/** @type {any} */ r) => Object.fromEntries(Object.entries(r).reverse())); });
    await fine('帳上的代號、編號寫著不存在的字', [before(trade({ transactionID: '&#9999999;' })), before(trade({ symbol: 'A&#9999999;' }))], [trade({ ...seven, ...late, netCash: '700' })], 3);
    // 沒有編號的，靠內容認：同一天同價的兩筆還是兩筆，多一筆才多一列
    const none = await start(paper({ trades: [trade(), trade()] }));
    for (const [count, added] of [[2, 0], [3, 1], [3, 0]]) {
      const { said, mine } = await takes(paper({ trades: Array(count).fill(trade(late)) }), `沒有編號的 ${count} 筆`);
      assert.deepEqual([said.secTradesAdded, mine.length, mine[0].id], [added, count, none.securityTrades[0].id]);
    }
    for (const cells of LATE_HOLD) {
      const { id: first } = (await start(paper({}))).holdings[0];
      const { db } = await takes(paper({ hold: [holding({ ...cells, markPrice: '77' }), holding({ ...cells, symbol: 'VT' }), holding({ ...cells, symbol: 'CSP&amp;#88;' })] }), `持股｜${JSON.stringify(cells)}`);
      const held = db.holdings.map((/** @type {any} */ h) => [h.symbol, h.quantity, h.currency, h.price]);
      assert.deepEqual([db.holdings[0].id, held], [first, [['CSPX', 9, 'USD', 77], ['MINE', 7, 'USD', 70], ['VT', 9, 'USD', 70], ['CSP&#88;', 9, 'USD', 70]]]);
      assert.deepEqual((await takes(paper({ hold: [holding({ ...cells, symbol: 'CSP&amp;#88;' })] }), '字面的那一檔再送一次')).db.holdings.map((/** @type {any} */ h) => [h.symbol, h.quantity, h.currency, h.price]), held);
    }
    // 字面的那一檔，這次只有股數讀得到：別的格子不會動，不算不一樣
    await start(paper({ hold: [holding({ symbol: 'CSP&amp;#88;' })] }));
    assert.deepEqual((await takes(paper({ hold: [holding({ symbol: 'CSP&amp;#88;', position: '&#57;', currency: '', markPrice: '', costBasisPrice: '' })] }), '字面的那一檔，只有股數')).db.holdings[0].price, 70);

    // 帳上沒有多收的，以前就收得進來的列不比，照原來的收：兩個帳戶同一個編號是兩筆。帳上存著編號寫法、這次每一格都直接寫的，也會另外加一筆（守不到，FIN-269）
    for (const [accountId, transactionID] of [['U8', '7'], ['U&#55;', '7'], ['U7', '&#55;']]) {
      await start(paper({ trades: [before(trade({ accountId, transactionID }))] }));
      const { mine } = await takes(paper({ trades: [trade({ ...id('transactionID'), description: 'CSP&#88;', settleDateTarget: '2026110&#52;' })] }), `每一格都直接寫｜${accountId} ${transactionID}`);
      assert.deepEqual([mine.length, mine[1].name, mine[1].settlementDate], [2, 'CSPX', '2026-11-04']);
    }
    // 外面那幾層另外有大寫開頭的屬性，可是沒有跟裡面的標籤同名：以前就讀得到，也不比
    await fine('外層有別的大寫屬性', [before(trade({ ...seven, accountId: 'U&#55;' }))], [trade(seven)], 2, { Period: 'LastMonth' });
    await start(paper({ hold: [before(holding({ symbol: 'CSP&#88;' }))] }));
    assert.deepEqual((await takes(paper({}), '持股每一格都直接寫')).db.holdings.map((/** @type {any} */ h) => h.symbol), ['CSP&#88;', 'MINE', 'CSPX']);
  } finally { close(); }
});

test('IB 同步｜同一檔持股、同一種現金，同一份裡列了兩次、寫的又不一樣，其中有一格是 #854 以前讀不懂的：看不出該聽哪一列，整次停下，不管照哪一種順序列。兩列說的一樣、會略過的那一列、每一格都直接寫的，照收', async () => {
  const { holding, paper, sync, start, stops, takes, close } = bench();
  const cash = (/** @type {Record<string, string>} */ cells) => `<CashReportCurrency ${Object.entries({ currency: 'USD', endingCash: '100', ...cells }).map(([name, value]) => `${name}="${value}"`).join(' ')}/>`;
  /** 每一種順序。 @param {Record<string, string>[]} rows @returns {Record<string, string>[][]} */
  const orders = rows => (rows.length < 2 ? [rows] : rows.flatMap((each, n) => orders(rows.toSpliced(n, 1)).map(rest => [each, ...rest])));
  /** 寫成報表裡的持股、或現金，每一種順序各一份。 @param {Record<string, string>[]} rows @param {(cells: Record<string, string>) => string} write */
  const each = (rows, write) => orders(rows).map(list => paper(write === cash ? { money: list.map(write).join('') } : { hold: list.map(write) }));
  const held = (/** @type {any} */ db) => db.holdings.filter((/** @type {any} */ h) => h.symbol === 'CSPX').map((/** @type {any} */ h) => [h.quantity, h.currency, h.price, h.avgCost]);
  const money = (/** @type {any} */ db) => db.accounts.map((/** @type {any} */ a) => [a.currency, a.balance]);
  try {
    await start(paper({}));
    for (const rows of /** @type {Record<string, string>[][]} */ ([[{ position: '50' }, { position: '1,200' }], [{ position: '50' }, { position: '1,200', currency: 'GBP' }], [{ position: '3,000' }, { position: '1,000' }, { position: '2,000' }], [{}, { position: '1,200' }, {}], [{ position: '50' }, { position: '1200' }, { position: '1,200' }],
      [{}, { markPrice: '1,200' }], [{ markPrice: '1200' }, { markPrice: '1,200', currency: 'GBP' }], [{}, { costBasisPrice: '1,065' }], [{ costBasisPrice: '' }, { costBasisPrice: '', costBasisMoney: '1,065' }], [{ markPrice: '77' }, { currency: 'U&#83;D' }]])) {
      for (const body of each(rows, holding)) await stops(body, `持股：${JSON.stringify(rows)}`);
    }
    for (const rows of /** @type {Record<string, string>[][]} */ ([[{}, { endingCash: '1,234' }], [{}, { endingCash: '&#50;00' }], [{}, { endingCash: '', endingSettledCash: '1,234' }], [{}, { currency: 'U&#83;D', endingCash: '200' }], [{ endingCash: '3,000' }, { endingCash: '1,000' }, { endingCash: '2,000' }], [{}, { endingCash: '1234' }, { endingCash: '1,234' }],
      [{ currency: 'BASE_SUMMARY' }, { currency: 'BASE_SUMMARY', endingCash: '1,234' }]])) {
      for (const body of each(rows, cash)) await stops(body, `現金：${JSON.stringify(rows)}`);
    }
    // 被外面同名的屬性蓋掉的，以前一列都讀不到
    const [holds, cashes] = [paper({ hold: [holding(), holding({ position: '50' })] }), paper({ money: cash({}) + cash({ endingCash: '200' }) })];
    for (const hide of HIDE('OpenPositions', 'OpenPosition')) await stops(hide(holds), `持股被蓋掉的｜${hide}`);
    for (const hide of HIDE('CashReport', 'CashReportCurrency')) await stops(hide(cashes), `現金被蓋掉的｜${hide}`);

    for (const [why, rows, want] of /** @type {[string, Record<string, string>[], any[]][]} */ ([['兩列說的一樣', [{ position: '1,200' }, { position: '1200' }], [1200, 'USD', 70, 65]], ['零股的那一列略過', [{}, { position: '0', markPrice: '1,200' }], [9, 'USD', 70, 65]],
      ['幣別不支援的那一列略過', [{}, { position: '1,200', currency: 'EUR' }], [9, 'USD', 70, 65]], ['另一列是別檔', [{}, { symbol: 'VT', position: '1,200' }], [9, 'USD', 70, 65]]])) {
      for (const body of each(rows, holding)) assert.deepEqual(held((await takes(body, `持股：${why}`)).db), [want], why);
    }
    for (const [why, rows, want] of /** @type {[string, Record<string, string>[], any[]][]} */ ([['兩列說的一樣', [{ endingCash: '1,234' }, { endingCash: '1234' }], [['USD', 1234]]], ['沒有金額的那一列略過', [{ endingCash: '' }, { endingCash: '1,234' }], [['USD', 1234]]],
      ['不支援的幣別略過', [{}, { currency: 'EUR', endingCash: '1,234' }, { currency: 'EUR', endingCash: '200' }], [['USD', 100]]], ['另一列是別種幣別', [{}, { currency: 'GBP', endingCash: '1,234' }], [['USD', 100], ['GBP', 1234]]]])) {
      for (const body of each(rows, cash)) { await start(paper({})); assert.deepEqual(money((await takes(body, `現金：${why}`)).db), want, why); }
    }
    // 每一格都直接寫的，照以前那樣：後一列算數（FIN-166）
    for (const [n, body] of each([{ position: '50' }, { position: '60' }], holding).entries()) assert.deepEqual(held((await takes(body, '持股每一格都直接寫')).db), [[[60, 50][n], 'USD', 70, 65]]);
    for (const [n, body] of each([{}, { endingCash: '200' }], cash).entries()) { await start(paper({})); assert.deepEqual(money((await takes(body, '現金每一格都直接寫')).db), [['USD', [200, 100][n]]]); }

    // 兩份報表的，照原來說清楚為什麼不收，不說看不懂
    const [one] = /** @type {RegExpExecArray} */ (/<FlexStatement .*<\/FlexStatement>/s.exec(paper({ money: cash({ endingCash: '1,234' }), hold: [holding({ position: '1,200' })] })));
    assert.match((await sync(paper({}).replace('</FlexStatements>', `${one}</FlexStatements>`))).said.error, /產出了 2 份報表/);
  } finally { close(); }
});

test('IB 同步｜現在才讀得懂的那一筆成交，帳上記著 `readLate`：直接寫的來了才拿掉；換了一種編號、或變成沒有編號又出現，直接寫的整次停下、帳本不動、一次都不存檔，也是現在才讀得懂的就先不收、照實說。查帳的合計，跟真的那幾筆一樣', async () => {
  const { trade, paper, start, stops, takes, leaves, close } = bench();
  const late = { tradePrice: '1,200' }, id = (/** @type {string} */ name, value = '7') => (name ? { [name]: value } : {});
  try {
    for (const [name] of KINDS) {
      const why = name || '沒有編號', once = paper({ trades: [trade({ ...id(name), ...late })] });
      await start(paper({}));
      const { said, mine: [first] } = await takes(once, why);
      assert.deepEqual([said.secTradesAdded, first.readLate], [1, true], why);
      for (const [other] of KINDS.filter(([each]) => each !== name)) for (const [cells, check] of /** @type {[Record<string, string>, typeof stops][]} */ ([[{}, stops], [late, leaves]])) await check(paper({ trades: [trade({ ...id(other, '77'), ...cells })] }), `${why}，換成 ${other || '沒有編號'}`);
      const { said: again, mine: same } = await takes(once, `${why}｜再送一次`);
      assert.deepEqual([again.secTradesAdded, same], [0, [first]], why);
      // 直接寫的來了：還是那一筆，只有記號拿掉。之後它就是平常的一筆：換一種編號，照 #854 以前那樣另外加一筆（FIN-269）
      const { said: sure, mine: plain } = await takes(paper({ trades: [trade(id(name))] }), `${why}｜直接寫的`), { readLate, ...rest } = first;
      assert.deepEqual([readLate, sure.secTradesAdded, plain], [true, 0, [rest]], why);
      const [other] = KINDS.find(([each]) => each !== name) ?? [''];
      assert.equal((await takes(paper({ trades: [trade(id(other, '77'))] }), `${why}｜確認過以後，換成別種編號`)).mine.length, 2, why);
    }
    // 同一份報表把同一筆列了兩次：一列帶兩種編號、價格寫了逗號，另一列只有第二種
    const twice = [trade({ transactionID: '7001', tradeID: '8001', ...late }), trade({ tradeID: '8001' })];
    for (const trades of [twice, twice.toReversed()]) {
      await start(paper({}));
      const { said, mine } = await takes(paper({ trades }), '同一筆列了兩次');
      assert.deepEqual([said.secTradesAdded, said.secSkippedReasons.unsure, mine.map((/** @type {any} */ r) => [r.sourceRef.split('|')[3], 'readLate' in r])], [1, 1, [['8001', false]]]);
    }
    // 收得進來的，合計跟真的一樣；同一份再送一次、下一份每一格都直接寫，都不會變
    await start(paper({}));
    const three = (/** @type {Record<string, string>} */ cells) => [trade({ transactionID: '1', ...cells }), trade({ transactionID: '2', netCash: '1190' }), trade({ transactionID: '3', currency: 'GBP', buySell: 'BUY', netCash: '-1210', ibCommission: '-7', ...cells })];
    for (const trades of [three(late), three(late), three({})]) {
      const { USD, GBP } = secSummarize((await takes(paper({ trades }), '兩種幣別')).mine);
      assert.deepEqual([USD, GBP], [{ count: 2, buy: 0, sell: 2389, fees: 0, net: 2389 }, { count: 1, buy: 1210, sell: 0, fees: 7, net: -1210 }]);
    }
    assert.deepEqual((await takes(paper({ trades: three({}) }), '兩種幣別')).mine.map((/** @type {any} */ r) => 'readLate' in r), [false, false, false]);
    // 以前就收得進來、只是手續費有逗號讀成沒有的那一筆，跟指紋一樣的另一筆一起來：各記一筆，帳上那一筆是以前存的、現在存的都一樣
    const fee = (/** @type {string} */ ibCommission) => trade({ ibCommission }), old = (/** @type {any} */ db) => { for (const row of db.securityTrades) { delete row.commission; delete row.readOld; } };
    for (const [why, change, want] of /** @type {[string, any, any[]][]} */ ([['以前存的', old, [null, 5]], ['現在存的', () => {}, [1777, 5]]])) {
      await start(paper({ trades: [fee('-1,777')] }), change);
      for (const trades of [[fee('-5'), fee('-1,777')], [fee('-1,777'), fee('-5')]]) assert.deepEqual((await takes(paper({ trades }), why)).mine.map((/** @type {any} */ r) => r.commission ?? null), want, why);
    }
  } finally { close(); }
});

test('IB 同步｜報表說取消過的成交，編號跟著那一次同步存下來（`settings.ib.cancelledIds`）：同一號、現在才讀得懂的那一列之後才來，也先不收、照實說；帳上已經有的不動。持股、現金、官方淨值照樣更新，`ibTrades` 照報表換；整次停下的，什麼都不記', async () => {
  const { holding, trade, paper, start, stops, takes, close } = bench();
  const late = { tradePrice: '1,200' }, other = trade({ transactionID: '1', tradeDate: '20261103' });
  /** 持股、現金、官方淨值都是 n 的一份。 @param {number} n @param {string[]} trades */
  const next = (n, trades) => paper({ trades: [other, ...trades], cash: n, hold: [holding({ position: `${n}` })] });
  try {
    for (const [name, kind] of KINDS.slice(0, 3)) for (const quantity of ['quantity="-1"', 'quantity="0"', 'quantity=""', '']) {
      const why = `${name}｜取消列的數量：${quantity || '沒有寫'}`, seven = { [name]: '7' }, one = trade({ ...seven, ...late }), fixed = trade({ ...seven, ...late, netCash: '1190' }), gone = trade({ ...seven, buySell: 'SELL (Ca.)' }).replace('quantity="-1"', quantity);
      let n = 10;
      /** 來了這一份：查帳加幾筆、分不清的幾筆、一共幾列沒納入；別的都換成這一份的。 @param {[number, number, number]} want @param {...string} trades */
      const sees = async ([added, unsure, all], ...trades) => {
        const was = store.load().securityTrades, { said, db } = await takes(next(++n, trades), why);
        assert.deepEqual([said.secTradesAdded, said.secSkippedReasons.unsure, said.secTradesSkipped, db.securityTrades.slice(0, was.length)], [added, unsure, all, was], why);
        assert.deepEqual([db.ibTrades.length, db.holdings[0].quantity, db.accounts[0].balance, db.settings.ib.lastEquity.cash], [trades.length + 1, n, n, n], why);
        assert.deepEqual(db.settings.ib.cancelledIds?.[0], `${accountFingerprint('U7')}|${kind}|7`, why);
      };
      // 取消列先來，原來那一筆後來才到、又更正過；別號的照收
      await start(next(7, [])); await sees([0, 0, 1], gone); await sees([0, 1, 1], one); await sees([0, 1, 1], fixed); await sees([1, 1, 1], one, trade({ [name]: '8', ...late, netCash: '1180' }));
      // 一起來過，又只剩原來那一筆
      await start(next(7, [])); await sees([0, 1, 2], one, gone); await sees([0, 1, 1], one);
      // 先收了，後來才取消：帳上那一筆還在（FIN-277），原樣再列一次的照常認得，來更正它的先不收
      await start(next(7, [one])); await sees([0, 0, 1], one, gone); await sees([0, 0, 0], one); await sees([0, 1, 1], fixed);
    }
    // 取消列跟著整次停下：不記，之後那一筆照收
    await start(next(7, [trade({ tradeID: '5', ...late })]));
    await stops(next(8, [trade({ transactionID: '77' }), trade({ transactionID: '7', tradeDate: '20261104', buySell: 'SELL (Ca.)' })]), '停下');
    assert.equal((await takes(next(9, [trade({ transactionID: '7', tradeDate: '20261104', ...late })]), '沒有記著的照收')).said.secTradesAdded, 1);
  } finally { close(); }
});

test('IB 同步｜一筆帶著好幾種成交編號：認帳的那一種是一筆的、別種是另一筆的，現在才讀得懂的那一列先不收，不蓋、不多一筆；照它更正過、又改回去的那一次沒有寫編號，也不可以悄悄當成帳上本來就有', async () => {
  const { trade, paper, start, stops, takes, leaves, close } = bench();
  const late = { tradePrice: '1,200' }, both = (/** @type {string} */ transactionID, /** @type {string} */ tradeID, cells = {}) => trade({ transactionID, tradeID, ...cells }), A = both('7', '8'), B = both('9', '10', { netCash: '3000' });
  try {
    await start(paper({ trades: [A, B] }));
    await leaves(paper({ trades: [both('9', '8', { ...late, netCash: '1190' })] }), '兩種編號指的不是同一筆');
    for (const trades of [[A, B, both('11', '8', late)], [both('11', '8', late), B, A]]) await leaves(paper({ trades }), '都列出來了，別種編號一樣');
    assert.equal((await takes(paper({ trades: [A, B, both('11', '12', late)] }), '三種都不一樣的照收')).said.secTradesAdded, 1);
    // 這一份少寫一種，帳上那一種留著，之後還認得出來
    await start(paper({ trades: [A] }));
    await takes(paper({ trades: [trade({ transactionID: '7' })] }), '少寫一種'); await leaves(paper({ trades: [both('9', '8', { ...late, netCash: '1190' })] }), '少寫過一種');
    await start(paper({ trades: [A] }));
    const { mine: [fixed] } = await takes(paper({ trades: [both('7', '8', { ...late, netCash: '1190' })] }), '更正');
    assert.deepEqual([fixed.netSettlement, fixed.readOld, fixed.otherIds], [1190, { netSettlement: 1199 }, ['trd|8']]);
    await leaves(paper({ trades: [trade(late)] }), '改回去，沒有寫編號'); await stops(paper({ trades: [trade()] }), '改回去，沒有寫編號，以前就收得進來');
    const { mine } = await takes(paper({ trades: [A] }), '改回去，寫了編號');
    assert.deepEqual([mine.length, mine[0].id, mine[0].netSettlement, mine[0].readOld], [1, fixed.id, 1199, undefined]);
  } finally { close(); }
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
