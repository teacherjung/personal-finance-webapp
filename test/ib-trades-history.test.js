// ibTrades 鏡像跨次同步保留舊成交：報表範圍內整段換新、範圍外留著（合併規則與理由在 lib/services/ib-sync.js 的 mergeIbTrades）。
// 每一題自己種舊成交、自己跑同步，不吃別題留下的狀態（鐵則 9③）。
// 本支不守：交易摘要怎麼算（test/portfolio-calculations.test.js）、securityTrades 的去重（test/securities-sync.test.js）。
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TEST_STORE = join(tmpdir(), `finance-ib-trades-history-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { syncIb, mergeIbTrades } = await import('../lib/services/ib-sync.js');
const { getDb, saveDb, updateSettings } = await import('../lib/repo.js');

after(() => { for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm']) { try { rmSync(TEST_STORE + suf); } catch { /* 不存在 */ } } });

await updateSettings({ ib: { flexToken: 'test-token', flexQueryId: 'q1' } });

/** @param {string} symbol @param {string} date @param {number} [pnl] */
const tr = (symbol, date, pnl = 0) => ({ symbol, date, buySell: pnl ? 'SELL' : 'BUY', quantity: 1, price: 1, netCash: 0, pnl, currency: 'USD', fxRateToBase: 1, pnlBase: pnl });
/** @param {any[]} list */
const names = (list) => list.map(t => t.symbol).sort();

/** 合成 syncIb 注入資料：只餵成交與期間，其餘區塊最小化。 @param {any[]} trades @param {any} period */
const feed = (trades, period) => async () => ({
  positions: [], cashByCurrency: {}, hasCashReport: false, hasCashDetail: false, cashDetailIncomplete: false,
  baseCurrency: 'USD', baseSummaryCash: null, statementCount: 1, accountCount: 1,
  equity: null, income: null, trades, rawTrades: [], period,
});

/** @param {any[]} trades */
async function seedIbTrades(trades) {
  const db = await getDb();
  db.ibTrades = trades;
  await saveDb(db);
}

beforeEach(async () => { await seedIbTrades([]); });

test('同步｜新報表期間之前的舊成交留著，期間內的整段換成新報表（Flex 八碼日期）', async () => {
  await seedIbTrades([tr('OLD-OUT', '20241105', 300), tr('OLD-IN', '20251215', 70), tr('OLD-EDGE', '20251212', 1)]);
  await syncIb(feed([tr('NEW-A', '20251230', -20), tr('NEW-B', '20261215', 9)], { from: '20251212', to: '20261215' }));
  const db = await getDb();
  assert.deepEqual(names(db.ibTrades), ['NEW-A', 'NEW-B', 'OLD-OUT'],
    '期間外（早於起日）的舊成交要留下；期間內、含起日當天的舊成交要被新報表取代');
  assert.equal(db.ibTrades.find((/** @type {any} */ t) => t.symbol === 'OLD-OUT').pnl, 300, '留下的舊成交內容不變');
});

test('同步｜同一個期間連跑兩次不會多出重複的成交', async () => {
  await seedIbTrades([tr('KEEP', '2025-11-30', 5)]);
  const report = [tr('A', '2026-01-13', 10), tr('B', '2026-01-20', -4)];
  await syncIb(feed(report, { from: '2026-01-01', to: '2026-01-31' }));
  await syncIb(feed(report, { from: '2026-01-01', to: '2026-01-31' }));
  assert.deepEqual(names((await getDb()).ibTrades), ['A', 'B', 'KEEP']);
});

test('同步｜期間讀不到時改用新成交自己的日期範圍，範圍外的舊成交照樣留著', async () => {
  await seedIbTrades([tr('KEEP-OLD', '20240101', 1), tr('SAME-DAY', '20260110', 2), tr('KEEP-NEW', '20260301', 3)]);
  await syncIb(feed([tr('N1', '20260110', 4), tr('N2', '20260120', 5)], null));
  assert.deepEqual(names((await getDb()).ibTrades), ['KEEP-NEW', 'KEEP-OLD', 'N1', 'N2']);
});

test('合併｜補匯較早期間的報表只換那一段，較新的成交不動', () => {
  const stored = [tr('Y2024', '20240615', 1), tr('Y2025', '20250615', 2), tr('Y2026', '20260615', 3)];
  const merged = mergeIbTrades(stored, [tr('B2024', '20240301', 9)], { from: '20240101', to: '20241231' });
  assert.deepEqual(names(merged), ['B2024', 'Y2025', 'Y2026']);
});

test('合併｜新成交日期跑出期間外時，同一天的舊成交也換掉，不留兩份', () => {
  const merged = mergeIbTrades([tr('DUP-OLD', '20260205', 1)], [tr('DUP-NEW', '20260205', 1)], { from: '20260101', to: '20260131' });
  assert.deepEqual(names(merged), ['DUP-NEW']);
});

test('合併｜期間外的新成交只換它自己那一天，期間與那一天之間的舊成交留著', () => {
  const stored = [tr('D2023', '20230310', 1), tr('Y2024', '20240615', 2), tr('Y2025', '20250105', 3), tr('IN', '20260301', 4)];
  const merged = mergeIbTrades(stored, [tr('N1', '20260301', 5), tr('ADJ', '20230310', 6)], { from: '20251216', to: '20261215' });
  assert.deepEqual(names(merged), ['ADJ', 'N1', 'Y2024', 'Y2025'], '範圍拉到 2023-03-10 會清掉 2024、2025 年的舊成交');
});

test('合併｜期間只有一天也算期間：那天的舊成交換成新報表，新報表那天沒有成交也一樣', () => {
  const stored = [tr('DAY', '20260110', 1), tr('BEFORE', '20260109', 2)];
  const oneDay = { from: '20260110', to: '20260110' };
  assert.deepEqual(names(mergeIbTrades(stored, [], oneDay)), ['BEFORE'], '起日等於迄日不可當成倒置、退回只看新成交日期');
  assert.deepEqual(names(mergeIbTrades(stored, [tr('N', '20260110', 3)], oneDay)), ['BEFORE', 'N']);
});

test('合併｜起日晚於迄日的期間不當成範圍：沒有新成交就舊的全留，有新成交只看新成交日期', () => {
  const stored = [tr('Y2024', '20240615', 1), tr('SAME', '20260301', 2), tr('MID', '20260415', 3)];
  const inverted = { from: '20261231', to: '20240101' };
  assert.deepEqual(names(mergeIbTrades(stored, [], inverted)), ['MID', 'SAME', 'Y2024'], '倒置期間翻過來會清掉 2024-01-01 到 2026-12-31 的舊成交');
  assert.deepEqual(names(mergeIbTrades(stored, [tr('N1', '20260301', 4), tr('N2', '20260601', 5)], inverted)), ['N1', 'N2', 'Y2024'],
    '跟期間讀不到時一樣，範圍＝新成交日期的最早到最晚（2026-03-01 到 06-01），MID 在裡面');
});

test('合併｜沒有期間、也沒有新成交日期：沒有新成交就舊的全留，有新成交就整包換成新報表（不接在舊的後面）', () => {
  const stored = [tr('A', '20250101', 1), tr('B', 'garbage', 2)];
  assert.deepEqual(names(mergeIbTrades(stored, [], null)), ['A', 'B']);
  assert.deepEqual(names(mergeIbTrades(stored, [tr('C', '', 3)], { from: 'x', to: '' })), ['C'],
    '範圍讀不到時接在舊的後面＝同一份報表每同步一次就多一份');
});

/** 經正式解析器的合成 Flex 回應（日期原字串照傳，跟真的 fetchFlex 走同一段）。 @param {Record<string, string>} stmtDates @param {Record<string, any>[]} tradeRows */
async function parsedFlex(stmtDates, tradeRows) {
  const { parseStatement } = await import('../lib/ib.js');
  return parseStatement({ FlexQueryResponse: { FlexStatements: { FlexStatement: {
    accountId: 'U-TEST', AccountInformation: { currency: 'USD' }, ...stmtDates, Trades: { Trade: tradeRows },
  } } } }, () => null);
}
/** @param {string} tradeDate */
const flexRow = (tradeDate) => ({ symbol: 'SYN', tradeDate, buySell: 'SELL', quantity: '-1', tradePrice: '1', netCash: '1', fifoPnlRealized: '100', currency: 'USD', fxRateToBase: '1' });
/** @param {any[]} list */
const pnlSum = (list) => list.reduce((s, t) => s + t.pnl, 0);

test('同步｜日期是 IBKR 另一種寫法（MM/dd/yyyy）時，同一份報表連續同步三次，成交筆數與損益都不增加', async () => {
  const data = await parsedFlex({ fromDate: '01/01/2026', toDate: '01/31/2026' }, [flexRow('01/10/2026')]);
  assert.equal(data.period?.from, '01/01/2026', '前提：解析器把期間原字串照傳，本題才測得到讀不懂的日期');
  assert.equal(data.trades[0].date, '01/10/2026', '前提：成交日原字串照傳');
  for (let i = 1; i <= 3; i++) {
    await syncIb(async () => data);
    const db = await getDb();
    assert.equal(db.ibTrades.length, 1, `第 ${i} 次同步後仍只有 1 筆`);
    assert.equal(pnlSum(db.ibTrades), 100, `第 ${i} 次同步後已實現損益仍是 100，不可加倍`);
  }
});

test('同步｜期間與成交日都沒有時，同一份報表連續同步三次，成交筆數與損益都不增加', async () => {
  const data = await parsedFlex({}, [flexRow('')]);
  assert.equal(data.period, null, '前提：這份報表沒有期間');
  for (let i = 1; i <= 3; i++) {
    await syncIb(async () => data);
    const db = await getDb();
    assert.equal(db.ibTrades.length, 1, `第 ${i} 次同步後仍只有 1 筆`);
    assert.equal(pnlSum(db.ibTrades), 100, `第 ${i} 次同步後已實現損益仍是 100`);
  }
});

test('合併｜有範圍時，日期讀不到的舊成交被換掉；不是真實日期的期間端點不算數', () => {
  const stored = [tr('NODATE', '', 1), tr('BADDAY', '20250230', 2), tr('KEEP', '20250101', 3), tr('INSIDE', '20260120', 5)];
  const merged = mergeIbTrades(stored, [tr('N', '20260110', 4)], { from: '20251399', to: '20260131' });
  assert.deepEqual(names(merged), ['KEEP', 'N'], '起日 20251399 不是真實日期，範圍只剩新成交日到 2026-01-31（讀得到的迄日仍算，INSIDE 在裡面）');
});

test('合併｜舊資料不是陣列時當成沒有舊成交（舊備份可能缺這個集合）', () => {
  assert.deepEqual(names(mergeIbTrades(/** @type {any} */ (undefined), [tr('N', '20260110')], { from: '20260101', to: '20260131' })), ['N']);
});

// ---- 從報表的字開始：只換掉網路，讀取、解析、合併都是真的 ----

/** 帳上 9 月、11 月各一筆，跟一筆 10 月的，同步這一份，回剩下的代號。 @param {string} dates 報表那一層寫的期間 @param {string} inside */
async function afterPaper(dates, inside) {
  const real = globalThis.fetch, { warn } = console;
  const answers = ['<FlexStatementResponse><Status>Success</Status><ReferenceCode>1</ReferenceCode></FlexStatementResponse>',
    `<FlexQueryResponse><FlexStatements count="1"><FlexStatement accountId="U7" ${dates}><AccountInformation currency="USD"/><OpenPositions/>${inside}</FlexStatement></FlexStatements></FlexQueryResponse>`];
  globalThis.fetch = /** @type {any} */ (async () => new Response(answers.shift()));
  console.warn = () => {};
  try { assert.equal((await syncIb()).ok, true); } finally { globalThis.fetch = real; console.warn = warn; }
  return (await getDb()).ibTrades;
}
const SEED = [tr('SEP', '20260915', 12), tr('OCT', '20261031', 7), tr('NOV', '20261110', 100)];
/** 一筆成交的列。 @param {string} tradeDate */
const row = tradeDate => `<Trade symbol="NEW" tradeDate="${tradeDate}" buySell="SELL" quantity="-1" tradePrice="70" netCash="70" fifoPnlRealized="3" currency="USD"/>`;

test('同步｜報表沒有成交那一段（沒勾 Trades）：不是「這段期間沒有成交」，舊的全留，再送幾次都一樣；有那一段、裡面是空的，才把那段期間的清掉；期間寫成編號的也一樣', async () => {
  for (const dates of ['fromDate="20261101" toDate="20261130"', 'fromDate="2026110&#49;" toDate="202611&#51;0"']) {
    for (const [what, inside, left] of /** @type {[string, string, string[]][]} */ ([['沒有那一段', '', ['NOV', 'OCT', 'SEP']], ['有那一段、是空的', '<Trades/>', ['OCT', 'SEP']], ['有那一段、有一筆', `<Trades>${row('20261120')}</Trades>`, ['NEW', 'OCT', 'SEP']]])) {
      await seedIbTrades(SEED);
      for (const turn of ['第一次', '再送一次']) {
        const list = await afterPaper(dates, inside);
        assert.deepEqual(names(list), left, `${dates}｜${what}｜${turn}`);
        if (!inside) assert.equal(pnlSum(list), 119, '已實現損益不變');
      }
    }
  }
});

test('同步｜期間只有一端讀得到、成交也沒寫日期：照讀得到的那一端合併，不可以整包清掉；另一端是空的、寫成編號的空格都一樣', async () => {
  for (const blank of ['', '&#32;', '-']) for (const [dates, left] of /** @type {[string, string[]][]} */ ([[`fromDate="${blank}" toDate="20261110"`, ['NEW', 'OCT', 'SEP']], [`fromDate="20261031" toDate="${blank}"`, ['NEW', 'NOV', 'SEP']]])) {
    await seedIbTrades(SEED);
    for (const turn of ['第一次', '再送一次']) assert.deepEqual(names(await afterPaper(dates, `<Trades>${row('')}</Trades>`)), left, `${dates}｜${turn}`);
  }
  // 兩端都讀不到才整包換：接在舊的後面的話，同一份報表每送一次就多一筆
  await seedIbTrades(SEED);
  for (let i = 0; i < 2; i++) assert.deepEqual(names(await afterPaper('fromDate="&#32;" toDate=""', `<Trades>${row('')}</Trades>`)), ['NEW']);
});
