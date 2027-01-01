// 證券交易 S2：IB 同步雙寫（ibTrades 鏡像＝報表範圍內整段換新、範圍外保留 vs securityTrades upsert 永不刪）。
// 鏡像跨次同步保留舊成交的考題在 test/ib-trades-history.test.js。
// 一致性語意＝「同步窗內 ibTrades ⊆ securityTrades」**而非相等**（S1 複審：期間縮短後筆數必不等）。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TEST_STORE = join(tmpdir(), `finance-sec-sync-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { syncIb } = await import('../lib/services/ib-sync.js');
const { getDb, saveDb, getSettings, updateSettings } = await import('../lib/repo.js');
const { accountFingerprint } = await import('../lib/services/security-trades.js');
const { parseStatement } = await import('../lib/ib.js');
const { secSummarize } = await import('../public/modules/securities-view.js');
const FP = accountFingerprint('U9990001');

after(() => { for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm']) { try { rmSync(TEST_STORE + suf); } catch { /* 不存在 */ } } });

await updateSettings({ ib: { flexToken: 'test-token', flexQueryId: 'q1' } });
assert.ok((await getSettings()).ib);

/** 合成 Flex 原始 Trade 屬性（假帳號 U9990001）。 @param {object} extra */
const raw = (extra) => ({ accountId: 'U9990001', tradeDate: '2026-01-13', settleDateTarget: '2026-01-15',
  symbol: 'CSPX', description: 'ISHARES', buySell: 'BUY', quantity: 10, tradePrice: 800, tradeMoney: 8000,
  netCash: -8005, ibCommission: -5, taxes: 0, currency: 'USD', listingExchange: 'LSEETF', ...extra });

/** 合成 syncIb 注入資料（只餵 trades/rawTrades，其他區塊最小化）。 @param {any[]} rawTrades @param {any[]} trades */
const feed = (rawTrades, trades) => async () => ({
  positions: [], cashByCurrency: {}, hasCashReport: false, hasCashDetail: false, cashDetailIncomplete: false,
  baseCurrency: 'USD', baseSummaryCash: null, statementCount: 1, accountCount: 1,
  equity: null, income: null, trades, rawTrades, period: { from: '2026-01-01', to: '2026-01-31' },
});

const T1 = raw({ transactionID: 'TXN-1' });
const T2 = raw({ buySell: 'SELL', quantity: -5, netCash: 3990, transactionID: '', tradeID: '', ibExecID: 'EX-2', symbol: 'EIMI' });
const CANCEL = raw({ buySell: 'BUY (Ca.)', transactionID: 'TXN-9' });
const lean = (/** @type {any} */ t) => ({ symbol: t.symbol, date: t.tradeDate, buySell: t.buySell, quantity: t.quantity, price: t.tradePrice, netCash: t.netCash, pnl: 0, currency: t.currency, fxRateToBase: 1, pnlBase: 0 });

test('首次同步：正常列入庫、取消列跳過＋回報；ibTrades 鏡像收下整份報表（含取消列）；同步窗 ⊆ 成立', async () => {
  const r = await syncIb(feed([T1, T2, CANCEL], [T1, T2, CANCEL].map(lean)));
  assert.equal(r.secTradesAdded, 2);
  assert.equal(r.secTradesSkipped, 1, 'BUY (Ca.) 取消列不入查帳集合');
  const db = await getDb();
  assert.equal(db.securityTrades.length, 2);
  assert.equal(db.ibTrades.length, 3, '鏡像收下報表裡每一列（含取消列，交易摘要/XIRR 口徑不動）');
  const sec = db.securityTrades.find((/** @type {any} */ x) => x.symbol === 'CSPX');
  assert.equal(sec.sourceRef, `ib|txn|${FP}|TXN-1`, '官方識別碼 identifier-first（含帳戶指紋段）');
  assert.equal(sec.side, 'buy');
  assert.equal(sec.cashDirection, 'out');
  assert.equal(sec.netSettlement, 8005, '絕對值＋方向分離');
  assert.equal(sec.settlementDate, '2026-01-15', 'Flex settleDateTarget 有值就帶入（藍圖以為只能留空）');
  const eimi = db.securityTrades.find((/** @type {any} */ x) => x.symbol === 'EIMI');
  assert.equal(eimi.sourceRef, `ib|exe|${FP}|EX-2`);
  assert.equal(eimi.quantity, 5, '負數量取絕對值、方向看 side');
  assert.ok(!JSON.stringify(db.securityTrades).includes('U9990001'), '不落帳號原文（只有指紋＋遮罩 label）');
});

test('重同步同窗：0 新增、就地更新（冪等）；importBatch/importedAt 保留首次', async () => {
  const before = (await getDb()).securityTrades.find((/** @type {any} */ x) => x.symbol === 'CSPX');
  const r = await syncIb(feed([{ ...T1, tradePrice: 810 }, T2], [T1, T2].map(lean)));
  assert.equal(r.secTradesAdded, 0);
  assert.equal(r.secTradesUpdated, 2);
  const after2 = (await getDb()).securityTrades.find((/** @type {any} */ x) => x.symbol === 'CSPX');
  assert.equal(after2.price, 810, '重疊期間以來源最新值更新');
  assert.equal(after2.importBatch, before.importBatch, '批次歸屬保留首次');
});

test('期間縮短：securityTrades 永不刪（查帳歷史保留）；同步窗 ⊆ 而非相等', async () => {
  const r = await syncIb(feed([T1], [lean(T1)]));
  assert.equal(r.secTradesAdded, 0);
  const db = await getDb();
  assert.equal(db.ibTrades.length, 1, '同一期間內的鏡像以新報表為準');
  assert.equal(db.securityTrades.length, 2, '共同集合保留歷史（EIMI 還在）');
  // ⊆：本窗鏡像的每一筆都能在共同集合找到對應
  for (const t of db.ibTrades) {
    assert.ok(db.securityTrades.some((/** @type {any} */ s) => s.symbol === String(t.symbol).toUpperCase() && s.tradeDate === t.date), `鏡像列 ${t.symbol} 必在共同集合`);
  }
});

test('退路指紋（無官方識別碼）：跨批 ref 穩定（|#1 恆在）、重同步不長幽靈', async () => {
  const NOID = raw({ symbol: 'VT', transactionID: '', tradeID: '', ibExecID: '', tradeDate: '2026-01-20' });
  await syncIb(feed([NOID], [lean(NOID)]));
  const ref1 = (await getDb()).securityTrades.find((/** @type {any} */ x) => x.symbol === 'VT').sourceRef;
  assert.match(ref1, /^ib\|fp\|.*\|#1$/, '唯一退路指紋也帶 |#1（跨批穩定）');
  const r = await syncIb(feed([NOID], [lean(NOID)]));
  assert.equal(r.secTradesAdded, 0, '同一筆不因重同步變幽靈');
  assert.equal((await getDb()).securityTrades.filter((/** @type {any} */ x) => x.symbol === 'VT').length, 1);
});

test('缺帳戶識別的原始列：跳過＋回報，不用空指紋入庫（防跨帳戶互撞去重）', async () => {
  const NOACCT = raw({ accountId: '', symbol: 'QQQ', transactionID: 'TXN-7' });
  const r = await syncIb(feed([NOACCT], [lean(NOACCT)]));
  assert.equal(r.secTradesAdded, 0);
  assert.equal(r.secTradesSkipped, 1);
  assert.ok(!(await getDb()).securityTrades.some((/** @type {any} */ x) => x.symbol === 'QQQ'));
});

test('櫃檯守門：同步寫入的列經 saveDb 往返仍完整（schema 型別/必填全過）', async () => {
  const db = await getDb();
  const count = db.securityTrades.length;
  await saveDb(db);   // 再過一次寫入牆
  assert.equal((await getDb()).securityTrades.length, count, '合法列不被櫃檯濾除');
});

test('幣別牆：IB 不支援幣別（EUR）成交 → 跳過＋回報，不讓櫃檯枚舉驗證炸掉整次同步', async () => {
  const EUR = raw({ symbol: 'DAX1', currency: 'EUR', transactionID: 'TXN-EUR' });
  const r = await syncIb(feed([EUR], [lean(EUR)]));
  assert.equal(r.secTradesAdded, 0);
  assert.ok(r.secTradesSkipped >= 1);
  assert.ok(!(await getDb()).securityTrades.some((/** @type {any} */ x) => x.symbol === 'DAX1'));
});

test('自審根治｜IB 視窗位移：同指紋兩筆（僅手續費異）→ 位移後只剩一筆時不覆寫另一筆、不長孤兒', async () => {
  const A = raw({ symbol: 'GLDW', transactionID: '', tradeID: '', ibExecID: '', tradeDate: '2026-02-10', ibCommission: -5 });
  const B = raw({ symbol: 'GLDW', transactionID: '', tradeID: '', ibExecID: '', tradeDate: '2026-02-10', ibCommission: -7 });
  await syncIb(feed([A, B], [lean(A), lean(B)]));
  const twoRows = (await getDb()).securityTrades.filter((/** @type {any} */ x) => x.symbol === 'GLDW');
  assert.equal(twoRows.length, 2);
  const r = await syncIb(feed([B], [lean(B)]));   // 視窗位移：A 滾出
  assert.equal(r.secTradesAdded, 0, '不新增');
  const after = (await getDb()).securityTrades.filter((/** @type {any} */ x) => x.symbol === 'GLDW');
  assert.equal(after.length, 2, '歷史保留');
  assert.deepEqual(after.map((/** @type {any} */ x) => x.commission).sort(), [5, 7], 'A(5) 未被 B(7) 覆寫（原 HIGH：#1 重配蓋掉 A）');
});

test('自審 #4｜官方識別碼列就地更新＝整列取代：來源欄位消失時舊值不殘留', async () => {
  const T = raw({ symbol: 'AAPL', transactionID: 'TXN-STALE', settleDateTarget: '2026-01-15' });
  await syncIb(feed([T], [lean(T)]));
  assert.equal((await getDb()).securityTrades.find((/** @type {any} */ x) => x.symbol === 'AAPL').settlementDate, '2026-01-15');
  const T2 = { ...T }; delete /** @type {any} */ (T2).settleDateTarget;
  await syncIb(feed([T2], [lean(T2)]));
  const row = (await getDb()).securityTrades.find((/** @type {any} */ x) => x.symbol === 'AAPL');
  assert.equal(row.settlementDate, undefined, '來源已無交割日 → 舊值清除、不殘留');
  assert.ok(row.id && row.importBatch, 'id/批次仍保留首次');
});

test('Codex S2r1#1/#2｜缺幣別/缺核心金額/壞列 → 分原因跳過（以原始列數計）、不猜 USD 不入庫', async () => {
  const NOCUR = raw({ symbol: 'NC1', transactionID: 'TXN-NC', currency: '' });
  const NOCORE = { accountId: 'U9990001', tradeDate: '2026-01-13', symbol: 'NC2', buySell: 'BUY', quantity: 10, transactionID: 'TXN-NB', currency: 'USD' };
  const BADROW = raw({ symbol: '', transactionID: 'TXN-BAD' });   // 缺代號＝normalize null
  const r = await syncIb(feed([NOCUR, NOCORE, BADROW], []));
  assert.equal(r.secTradesAdded, 0);
  assert.equal(r.secTradesSkipped, 3, '總數以原始列數為基準（壞列也算）');
  assert.equal(r.secSkippedReasons.missingCurrency, 1);
  assert.equal(r.secSkippedReasons.missingCore, 1);
  assert.equal(r.secSkippedReasons.badRow, 1);
  assert.ok(!(await getDb()).securityTrades.some((/** @type {any} */ x) => ['NC1', 'NC2'].includes(x.symbol)), '缺幣別/核心金額不入庫');
});

test('Codex S2r1#2｜Trade 缺 Account ID → 繼承外層 statement 帳戶（parseStatement 層）', () => {
  const j = { FlexQueryResponse: { FlexStatements: { FlexStatement: {
    accountId: 'U9990001', fromDate: '2026-01-01', toDate: '2026-01-31',
    Trades: { Trade: { tradeDate: '2026-01-13', symbol: 'VT', buySell: 'BUY', quantity: 10, tradePrice: 100, tradeMoney: 1000, netCash: -1001, currency: 'USD', transactionID: 'T-IN' } },
  } } } };
  const parsed = parseStatement(j);
  assert.equal(parsed.rawTrades.length, 1);
  assert.equal(parsed.rawTrades[0].accountId, 'U9990001', '外層帳戶補給缺 Account ID 的 Trade 節點');
});

test('Codex S2r1#4｜跨帳戶同 transactionID：兩帳戶各自一筆、不互相覆蓋；舊格式鍵一次性遷移', async () => {
  const A = raw({ symbol: 'XACC', transactionID: 'TXN-42', accountId: 'U1111111' });
  await syncIb(feed([A], [lean(A)]));
  const B = raw({ symbol: 'XACC', transactionID: 'TXN-42', accountId: 'U2222222', tradePrice: 999 });
  await syncIb(feed([B], [lean(B)]));
  const rows = (await getDb()).securityTrades.filter((/** @type {any} */ x) => x.symbol === 'XACC');
  assert.equal(rows.length, 2, 'A 不被 B 覆蓋（原 Codex 重現：只剩一筆）');
  // 遷移：種一筆舊格式官方鍵 → 同步後升級成含指紋段
  const db = await getDb();
  db.securityTrades.push({ id: 'legacy1', source: 'ibkr', sourceRef: 'ib|txn|LEGACY-9', tradeDate: '2026-01-05', side: 'buy',
    cashDirection: 'out', quantity: 1, currency: 'USD', symbol: 'LGC', sourceAccountId: 'abcdefabcdef',
    price: 100, grossAmount: 100, netSettlement: 101,   // 核心金額必填（Codex S3r2#4）——種子列也要滿足合約
    sourceAccountLabel: 'IBKR …0000', importBatch: 'ib-sync-old', importedAt: '2026-01-05T00:00:00Z' });
  await saveDb(db);
  await syncIb(feed([], []));
  const legacy = (await getDb()).securityTrades.find((/** @type {any} */ x) => x.id === 'legacy1');
  assert.equal(legacy.sourceRef, 'ib|txn|abcdefabcdef|LEGACY-9', '舊鍵補上自帶指紋段（冪等）');
  await syncIb(feed([], []));
  assert.equal((await getDb()).securityTrades.find((/** @type {any} */ x) => x.id === 'legacy1').sourceRef, 'ib|txn|abcdefabcdef|LEGACY-9', '再跑不重複升級');
});

test('Codex S2r1#3｜commissionCurrency 進庫且過櫃檯（GBP 手續費、USD 交易）', async () => {
  const GF = raw({ symbol: 'GFEE', transactionID: 'TXN-GF', ibCommissionCurrency: 'GBP' });
  await syncIb(feed([GF], [lean(GF)]));
  const row = (await getDb()).securityTrades.find((/** @type {any} */ x) => x.symbol === 'GFEE');
  assert.equal(row.commissionCurrency, 'GBP');
  assert.equal(row.currency, 'USD');
});

test('Codex S3r2#1（高）｜不支援的手續費幣別（EUR）→ 跳過該筆＋分原因回報，整次同步不炸', async () => {
  const before = (await getDb()).securityTrades.length;
  const EF = raw({ symbol: 'EFEE', transactionID: 'TXN-EF', ibCommissionCurrency: 'EUR' });   // 交易 USD、手續費 EUR
  const OK = raw({ symbol: 'OKAY', transactionID: 'TXN-OK2' });
  const r = await syncIb(feed([EF, OK], [lean(EF), lean(OK)]));   // 原重現：EF 走到櫃檯被枚舉拒絕 → 路由 500、OK 也一起陪葬
  assert.equal(r.secSkippedReasons.unsupportedFeeCurrency, 1, '分原因回報（使用者才知道是手續費幣別）');
  assert.ok(!(await getDb()).securityTrades.some((/** @type {any} */ x) => x.symbol === 'EFEE'), 'EUR 手續費列不入庫');
  assert.ok((await getDb()).securityTrades.some((/** @type {any} */ x) => x.symbol === 'OKAY'), '同批其他合法列照常入庫（同步沒有整次失敗）');
  assert.equal((await getDb()).securityTrades.length, before + 1);
});

// ---- 報表的寫法 #854 以前讀不懂的成交（數字有千分位逗號、字寫成編號）----
// 讀進來的每一格是現在的讀法；那時讀不懂的幾格，報表上原本的字另外放在 `&` 底下（lib/ib.js）。本節直接餵這個樣子，
// 從報表的字開始走的在 test/ib-sync-integrity.test.js。

/** 一筆 1,200 的成交，逐格換掉。 @param {...object} cells */
const one = (...cells) => raw(Object.assign({ quantity: 1, tradePrice: 1200, tradeMoney: 1200, netCash: -1201, ibCommission: -1 }, ...cells));
/** 這一筆的這幾格，在報表上寫成那時讀不懂的樣子：滿一千的有千分位逗號，別的第一個字寫成編號。 @param {any} row @param {...string} names */
const unread = (row, ...names) => ({ ...row, '&': Object.fromEntries(names.map(name => [name, Math.abs(row[name]) >= 1000 ? row[name].toLocaleString('en-US') : String(row[name]).replace(/^./, c => `&#${c.charCodeAt(0)};`)])) });
const sync = (/** @type {any[]} */ rows) => syncIb(feed(rows, rows.map(lean))), trades = async () => (await getDb()).securityTrades;
/** 從空的查帳開始，先一份一份收下這些。 @param {any[][]} reports */
const start = async (...reports) => { await saveDb({ ...await getDb(), securityTrades: [], ibTrades: [] }); for (const rows of reports) await sync(rows); };
/** 取消列。 */
const CANCELLED = { buySell: 'BUY (Ca.)' };
/** 有說的那幾個原因。 @param {any} said */
const why = said => Object.fromEntries(Object.entries(said.secSkippedReasons).filter(([, n]) => n));
/** 同步幾百次，每一次都會在主控台說一句。 @param {() => Promise<void>} body */
const quiet = body => async () => { const { warn } = console, was = structuredClone(await getDb()); console.warn = () => {}; try { await body(); } finally { console.warn = warn; await saveDb(was); } };

test('IB 同步｜成交記進查帳，有一格的寫法 #854 以前讀不懂、那一格又非有不可：不收，說是寫法讀不懂；照現在的讀法也不能記的，說那個原因。帳上的一筆都不動，再送一次也照說，`ibTrades` 每一列都在；直接寫的來了才換', quiet(async () => {
  const id = { transactionID: '7', ibCommissionCurrency: 'USD' }, other = one({ transactionID: '8' });
  /** 照現在的讀法也不能記的那一格 → 說哪個原因。 @type {[object, string][]} */
  const REASONS = [[{}, 'unsure'], [{ quantity: 1200 }, 'unsure'], [{ buySell: 'SELL', quantity: -1, netCash: 1199 }, 'unsure'], [{ currency: 'EUR' }, 'unsupportedCurrency'], [{ currency: '' }, 'missingCurrency'], [{ netCash: '' }, 'missingCore'], [{ tradePrice: '' }, 'missingCore'],
    [{ ibCommissionCurrency: 'EUR' }, 'unsupportedFeeCurrency'], [CANCELLED, 'cancelOrUnknown'], [{ tradeDate: '' }, 'badRow'], [{ quantity: 0 }, 'badRow'], [{ symbol: '' }, 'badRow'], [{ accountId: '' }, 'missingAccount']];
  for (const [cells, reason] of REASONS) for (const name of ['tradePrice', 'quantity', 'netCash', 'currency', 'buySell', 'tradeDate', 'ibCommissionCurrency']) {
    const row = one(id, cells), step = `${JSON.stringify(cells)}｜讀不懂的是 ${name}`;
    if (row[name] === '') continue;   // 空的沒有別的寫法
    await start([one(id, { netCash: -1199 }), other]);
    const was = structuredClone(await trades());
    for (const turn of ['第一次', '再送一次']) for (const rows of [[unread(row, name), other], [other, unread(row, name)]]) {
      const said = await sync(rows), db = await getDb();
      assert.deepEqual([said.secTradesSkipped, why(said), said.secTradesAdded, said.secAmountsUnread], [1, { [reason]: 1 }, 0, []], `${step}｜${turn}`);
      assert.deepEqual(db.securityTrades, was, `${step}｜${turn}`);
      assert.deepEqual(db.ibTrades, rows.map(lean), `${step}｜${turn}`);
    }
    // 對照：同一筆直接寫。不能記的還是不能記，原因一樣；能記的換成這次的內容，還是那一筆
    const said = await sync([row, other]), [now] = await trades();
    if (reason === 'unsure') assert.deepEqual([why(said), now.id, now.importBatch, now.netSettlement, now.quantity], [{}, was[0].id, was[0].importBatch, Math.abs(Number(row.netCash)), Math.abs(row.quantity)], step);
    else assert.deepEqual([why(said), await trades()], [{ [reason]: 1 }, was], step);
  }
}));

test('IB 同步｜一份接一份來，有幾格的寫法 #854 以前讀不懂：查帳最後跟那時收同樣幾份報表一樣，不會多記、不會漏、也不會蓋錯；略過的筆數也一樣', quiet(async () => {
  const buy = (/** @type {string} */ no, /** @type {number} */ net, /** @type {number} */ fee, more = {}) => one(no ? { transactionID: no } : {}, { netCash: -net, ibCommission: -fee }, more);
  const sell = (/** @type {string} */ no, /** @type {number} */ net, /** @type {number} */ fee, more = {}) => buy(no, net, fee, { buySell: 'SELL', quantity: -1, netCash: net, ...more });
  const ids = (/** @type {string} */ transactionID, /** @type {string} */ tradeID, /** @type {string} */ ibExecID, more = {}) => one({ transactionID, tradeID, ibExecID }, more);
  /** 名字、每一份的成交、最後帳上〔筆數、買進、賣出、費用〕。 @type {[string, any[][], number[]][]} */
  const STORIES = [
    ['更正過、後來又改回去；帳上另外有一筆沒有編號的，跟更正後一樣', [[buy('1', 1201, 1), buy('', 1202, 2), buy('', 1201, 1)], [unread(buy('1', 1202, 2), 'tradePrice')], [buy('', 1201, 1), buy('', 1202, 2)]], [3, 3604, 0, 4]],
    ['同上，賣出', [[sell('1', 1199, 1), sell('', 1198, 2), sell('', 1199, 1)], [unread(sell('1', 1198, 2), 'tradePrice')], [sell('', 1199, 1), sell('', 1198, 2)]], [3, 0, 3596, 4]],
    ['兩筆各少寫兩種編號，都對得上帳上的', [[ids('9', '81', '99'), ids('1', '81', '91')], [unread(ids('', '81', ''), 'tradePrice'), unread(ids('', '', '91'), 'tradePrice')]], [2, 2402, 0, 2]],
    ['換了一種編號，金額也更正過', [[one({ transactionID: '7' })], [unread(one({ tradeID: '8', netCash: -1202 }), 'netCash')]], [1, 1201, 0, 1]],
    ['沒有編號，這次多收得懂一筆、少寫了手續費', [[buy('', 1201, 1)], [unread(buy('', 1201, 0), 'tradePrice'), unread(buy('', 1202, 2), 'tradePrice')]], [1, 1201, 0, 1]],
    ['取消列先來、數量寫 0；原來那一筆後來才到', [[one({ transactionID: '7' }, CANCELLED, { quantity: 0 })], [unread(one({ transactionID: '7' }), 'currency')]], [0, 0, 0, 0]],
    ['原來那一筆跟取消列一起來', [[buy('1', 1200, 1)], [unread(one({ transactionID: '7' }), 'quantity'), unread(one({ transactionID: '9' }, CANCELLED), 'quantity')]], [1, 1200, 0, 1]],
    ['同一個編號，更正過的那一份讀不懂', [[one({ transactionID: '7' })], [unread(one({ transactionID: '7', netCash: -1202 }), 'netCash')]], [1, 1201, 0, 1]],
  ];
  /** 帳上的樣子：每次都不一樣的（編號、批次、時間）拿掉。 */
  const ledger = async () => (await trades()).map((/** @type {any} */ { id, importBatch, importedAt, ...row }) => { void id; void importBatch; void importedAt; return row; });
  /** 一份一份同步，回最後帳上的和每一份說的。 @param {any[][]} reports */
  const run = async reports => { await start(); const told = []; for (const rows of reports) { const said = await sync(rows); told.push([said.secTradesAdded, said.secTradesSkipped]); } return { rows: await ledger(), told }; };
  for (const [name, reports, [count, bought, sold, fees]] of STORIES) for (const flip of [false, true]) {
    const each = flip ? reports.map(rows => rows.toReversed()) : reports, step = `${name}${flip ? '｜每一份倒過來排' : ''}`;
    const { rows, told } = await run(each);
    const { USD = { count: 0, buy: 0, sell: 0, fees: 0 } } = /** @type {any} */ (secSummarize(await trades()));
    assert.deepEqual([USD.count, USD.buy, USD.sell, USD.fees], [count, bought, sold, fees], step);
    assert.deepEqual({ rows, told }, await run(each.map(list => list.map(({ '&': before, ...now }) => ({ ...now, ...before })))), `${step}｜跟那時讀到的一樣`);
    assert.notDeepEqual(rows, (await run(each.map(list => list.map(({ '&': before, ...now }) => { void before; return now; })))).rows, `${step}｜前提：照現在的讀法收，帳上會不一樣`);
  }
}));

test('IB 同步｜成交記進了查帳，可是手續費、稅或成交額的寫法讀不懂：那一格空著、或用了別欄的數字，要說是哪幾筆。帳上本來就對的、報表真的沒寫、真的是 0 的，不說', quiet(async () => {
  const seven = { transactionID: '7' }, fee = { ibCommission: -1234 }, cells = ['grossAmount', 'commission', 'tax', 'netSettlement'];
  const shown = async () => (await trades()).map((/** @type {any} */ r) => cells.map(name => r[name] ?? null));
  /** 一份一份同步，看最後那一次說了哪幾筆、帳上是什麼；再送一次也一樣。 @param {string} step @param {any[][]} reports @param {string[]} told @param {any[][]} want */
  const ends = async (step, reports, told, want) => {
    await start(...reports.slice(0, -1));
    for (const turn of ['第一次', '再送一次']) {
      const said = await sync(/** @type {any[]} */ (reports.at(-1)));
      assert.deepEqual([said.secAmountsUnread, said.secTradesSkipped, await shown()], [told, 0, want], `${step}｜${turn}`);
    }
  };
  // 同一個編號，這次的寫法讀不懂：手續費會從對的變成空著，成交額會換成別欄的數字
  await ends('手續費', [[one(seven, fee)], [unread(one(seven, fee), 'ibCommission')]], ['CSPX'], [[1200, null, 0, 1201]]);
  await ends('稅', [[one(seven, { taxes: 7 })], [unread(one(seven, { taxes: 7 }), 'taxes')]], ['CSPX'], [[1200, 1, null, 1201]]);
  await ends('成交額，還有另一欄可以用', [[unread(one(seven, { proceeds: -1177 }), 'tradeMoney')]], ['CSPX'], [[1177, 1, 0, 1201]]);
  await ends('另一筆剛好一樣多，直接寫', [[one(seven, fee), unread(one({ transactionID: '8', symbol: 'VT' }, fee), 'ibCommission')]], ['VT'], [[1200, 1234, 0, 1201], [1200, null, 0, 1201]]);
  await ends('帳上另一筆剛好一樣多，這次沒列', [[one({ transactionID: '8', symbol: 'VT' }, fee)], [unread(one(seven, fee), 'ibCommission')]], ['CSPX'], [[1200, 1234, 0, 1201], [1200, null, 0, 1201]]);
  await ends('三格都讀不懂，還是一筆', [[unread(one(seven, fee, { taxes: 7, proceeds: -1177 }), 'ibCommission', 'taxes', 'tradeMoney')]], ['CSPX'], [[1177, null, null, 1201]]);
  await ends('兩檔、三筆', [[unread(one(seven, fee), 'ibCommission'), unread(one({ transactionID: '8', symbol: 'VT' }, fee), 'ibCommission'), unread(one({ transactionID: '9', symbol: 'VT' }, fee), 'ibCommission')]], ['CSPX', 'VT', 'VT'], Array(3).fill([1200, null, 0, 1201]));
  // 同一個編號在一份報表裡列了兩次：帳上是最後那一列，說也只說一筆
  await ends('列了兩次，都讀不懂', [[unread(one(seven, fee), 'ibCommission'), unread(one(seven, fee), 'ibCommission')]], ['CSPX'], [[1200, null, 0, 1201]]);
  await ends('列了兩次，最後那一列直接寫', [[unread(one(seven, fee), 'ibCommission'), one(seven, fee)]], [], [[1200, 1234, 0, 1201]]);
  await ends('列了兩次，最後那一列直接寫，金額、代號都不一樣：前一列沒有留在帳上', [[unread(one(seven, { symbol: 'VT' }, fee), 'ibCommission'), one(seven, { ibCommission: -5 })]], [], [[1200, 5, 0, 1201]]);
  await ends('列了兩次，最後那一列讀不懂，金額不一樣', [[one(seven, { ibCommission: -5 }), unread(one(seven, fee), 'ibCommission')]], ['CSPX'], [[1200, null, 0, 1201]]);
  // 沒有編號的：帳上的那一筆不會被蓋掉，本來就對的不說；一筆只能抵一筆
  await ends('沒有編號，帳上已經記對', [[one(fee)], [unread(one(fee), 'ibCommission')]], [], [[1200, 1234, 0, 1201]]);
  await ends('沒有編號，帳上已經記對，報表沒寫稅', [[one(fee, { taxes: '' })], [unread(one(fee, { taxes: '' }), 'ibCommission')]], [], [[1200, 1234, null, 1201]]);
  await ends('沒有編號，手續費後來改過、直接寫，讀不懂的是名稱：不是讀法的關係', [[one(fee)], [unread(one({ ibCommission: -77 }), 'description')]], [], [[1200, 1234, 0, 1201]]);
  for (const rows of [[unread(one(fee), 'ibCommission'), one(fee)], [one(fee), unread(one(fee), 'ibCommission')]]) await ends('沒有編號，兩筆一樣的，只有一筆記對', [[one(fee)], rows], ['CSPX'], [[1200, 1234, 0, 1201], [1200, null, 0, 1201]]);
  await ends('沒有編號，兩筆一樣的都讀不懂：說兩筆', [[unread(one(fee), 'ibCommission'), unread(one(fee), 'ibCommission')]], ['CSPX', 'CSPX'], [[1200, null, 0, 1201], [1200, null, 0, 1201]]);
  // 不用說的
  await ends('直接寫的', [[one(seven, fee)]], [], [[1200, 1234, 0, 1201]]);
  await ends('這次直接寫，改回來了', [[unread(one(seven, fee), 'ibCommission')], [one(seven, fee)]], [], [[1200, 1234, 0, 1201]]);
  await ends('報表沒寫手續費和稅，成交額本來就用另一欄', [[one(seven, { ibCommission: '', taxes: '', tradeMoney: '', proceeds: -1177 })]], [], [[1177, null, null, 1201]]);
  await ends('手續費真的是 0', [[one(seven, { ibCommission: 0 })]], [], [[1200, 0, 0, 1201]]);
  for (const no of [seven, {}]) {
    await ends('手續費真的是 0、寫成編號：空著，加起來一樣', [[unread(one(no, { ibCommission: 0 }), 'ibCommission')]], [], [[1200, null, 0, 1201]]);
    await ends('稅真的是 0、寫成編號', [[unread(one(no, { taxes: 0 }), 'taxes')]], [], [[1200, 1, null, 1201]]);
  }
  await ends('成交額用不到的那一欄讀不懂', [[unread(one(seven, { proceeds: -1177 }), 'proceeds')]], [], [[1200, 1, 0, 1201]]);
  await ends('名稱、交割日讀不懂，不是錢', [[unread(one(seven), 'description', 'settleDateTarget')]], [], [[1200, 1, 0, 1201]]);
  // 有一筆沒收進去、有一筆收了但手續費空著：各說各的，不重複算
  await start();
  /** @type {string[]} */ const said = [];
  console.warn = line => { if (line.includes('證券交易集合')) said.push(line); };   // quiet 會放回去
  const both = await sync([unread(one(seven, fee), 'ibCommission'), unread(one({ transactionID: '8', symbol: 'VT' }, fee), 'ibCommission', 'tradePrice'), one({ transactionID: '9', symbol: 'QQQ' }, CANCELLED)]);
  assert.deepEqual([both.secAmountsUnread, both.secTradesSkipped, why(both), await shown()], [['CSPX'], 2, { unsure: 1, cancelOrUnknown: 1 }, [[1200, null, 0, 1201]]]);
  assert.deepEqual(said.map(line => ['跳過 2 筆', '1 筆的金額跟報表不一樣（CSPX）'].filter(words => line.includes(words))), [['跳過 2 筆'], ['1 筆的金額跟報表不一樣（CSPX）']], '主控台也說');
}));

// ---- 新持股缺幣別＝不建、回報（2026-07-28 修；Codex gpt-5.6-sol 重審發現）----
// 原本 `currency: p.currency || 'USD'` 會把一檔 GBP 標的存成美元，之後市值、淨資產、
// 單一國家／個股上限全部靜默算錯。猜錯幣別的代價遠大於「少建一檔、畫面出聲」。
test('IB 同步｜新持股沒有幣別＝不建立、列進 skippedNoCurrency（不可以猜 USD）', async () => {
  const feedPos = (positions) => async () => ({
    positions, cashByCurrency: {}, hasCashReport: false, hasCashDetail: false, cashDetailIncomplete: false,
    baseCurrency: 'USD', baseSummaryCash: null, statementCount: 1, accountCount: 1,
    equity: null, income: null, trades: [], rawTrades: [], period: { from: '2026-01-01', to: '2026-01-31' },
  });
  const before = (await getDb()).holdings.length;
  const r = await syncIb(feedPos([
    { symbol: 'NOCUR', description: '沒有幣別的標的', currency: '', quantity: 10, avgCost: 80, marketPrice: 100 },
    { symbol: 'HASCUR', description: '有幣別', currency: 'USD', quantity: 5, avgCost: 10, marketPrice: 12 },
  ]));
  assert.deepEqual(r.skippedNoCurrency, ['NOCUR'], '缺幣別的新持股要被點名回報，不可以靜默建成 USD');
  const db = await getDb();
  assert.equal(db.holdings.length, before + 1, '只建了有幣別的那一檔');
  assert.ok(!db.holdings.find(h => h.symbol === 'NOCUR'), '幣別不明的持股絕不入庫');
  assert.equal(db.holdings.find(h => h.symbol === 'HASCUR')?.currency, 'USD');
});

test('IB 同步｜既有持股的幣別不會被「報表這次沒給幣別」洗掉（原本就對，補考題釘住）', async () => {
  const db0 = await getDb();
  db0.holdings.push({ id: 'keep-gbp', symbol: 'KEEPGBP', name: 'GBP 標的', layer: 'satellite',
    currency: 'GBP', quantity: 1, price: 10, avgCost: 10, source: 'ib' });
  await saveDb(db0);
  const feedPos = (positions) => async () => ({
    positions, cashByCurrency: {}, hasCashReport: false, hasCashDetail: false, cashDetailIncomplete: false,
    baseCurrency: 'USD', baseSummaryCash: null, statementCount: 1, accountCount: 1,
    equity: null, income: null, trades: [], rawTrades: [], period: { from: '2026-01-01', to: '2026-01-31' },
  });
  await syncIb(feedPos([{ symbol: 'KEEPGBP', currency: '', quantity: 3, avgCost: 11, marketPrice: 13 }]));
  const h = (await getDb()).holdings.find(x => x.symbol === 'KEEPGBP');
  assert.equal(h.currency, 'GBP', '既有持股保住原幣別');
  assert.equal(h.quantity, 3, '數量照常更新（既有持股不因缺幣別被整筆跳過）');
});

test('IB 同步｜skippedNoCurrency 要**存進 db** 而不只是同步當下的回傳（Codex 複審阻擋#1）', async () => {
  // 病根：settings.ib.income 是逐欄白名單，漏了新欄位＝同步當下看得到、重新整理就消失，
  // 而金額總額已經排除了那些筆——「數字少了卻沒有任何註記」正是本專案禁止的默默算錯。
  const feedIncome = async () => ({
    positions: [], cashByCurrency: {}, hasCashReport: false, hasCashDetail: false, cashDetailIncomplete: false,
    baseCurrency: 'USD', baseSummaryCash: null, statementCount: 1, accountCount: 1, equity: null,
    income: { dividends: 100, paymentInLieu: 0, withholdingTax: 0, interestPaid: 0, interestReceived: 0, other: 0,
      count: 1, skippedNoFx: 0, skippedNoCurrency: 3, estimatedNoFx: 0, estimatedCurrencies: [] },
    trades: [], rawTrades: [], period: { from: '2026-01-01', to: '2026-01-31' },
  });
  const r = await syncIb(feedIncome);
  assert.equal(r.incomeNoCurrency, 3, '同步回傳要有');
  const fresh = await getDb();   // ← 重讀資料庫：這一步才是 Codex 抓到的破口
  assert.equal(fresh.settings.ib.income.skippedNoCurrency, 3,
    '重讀之後不見了＝活動卡與 A4 報表會顯示「已排除部分收入的總額」卻不再註明缺漏');
  assert.equal(fresh.settings.ib.income.dividends, 100, '既有欄位不受影響');
});
