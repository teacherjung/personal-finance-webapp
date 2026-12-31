// 證券交易 S2：IB 同步雙寫（ibTrades 鏡像＝報表範圍內整段換新、範圍外保留 vs securityTrades upsert 永不刪）。
// 鏡像跨次同步保留舊成交的考題在 test/ib-trades-history.test.js。
// 一致性語意＝「同步窗內 ibTrades ⊆ securityTrades」**而非相等**（S1 複審：期間縮短後筆數必不等）。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { watchSaves } from './helpers/watch-saves.js';

const TEST_STORE = join(tmpdir(), `finance-sec-sync-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { syncIb } = await import('../lib/services/ib-sync.js');
const { getDb, saveDb, getSettings, updateSettings } = await import('../lib/repo.js');
const { accountFingerprint } = await import('../lib/services/security-trades.js');
const { parseStatement, UNREADABLE } = await import('../lib/ib.js');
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

/** 下面兩題共用：一筆 1,200 的成交，逐格換掉；價格寫了千分位逗號的那種，#854 以前收不進來。 @param {...object} cells */
const one = (...cells) => raw(Object.assign({ quantity: 1, tradePrice: 1200, tradeMoney: 1200, netCash: -1201, ibCommission: -1 }, ...cells)), late = { '&': { tradePrice: '1,200' } };
const sync = (/** @type {any[]} */ rows) => syncIb(feed(rows, rows.map(lean))), trades = async () => (await getDb()).securityTrades;

test('IB 同步｜同一天、同一檔、同一個方向，有 #854 以前收不進來的成交：分不清是更正還是另一筆，這次才收得進來的先不收、照實說幾筆；帳上那一筆才是的，整次停下，帳本不動、一次都不存檔。分得清的照收，再送一次不變，合計分幣別對得上', async () => {
  const keep = structuredClone(await getDb()), { saves, unwatch } = watchSaves(TEST_STORE), { warn } = console, KINDS = ['transactionID', 'tradeID', 'ibExecID', ''];
  const id = (/** @type {string} */ kind, /** @type {string} */ no) => (kind ? { [kind]: no } : {});
  /** 空的查帳，先一份一份收下這些。 @param {any[][]} reports */
  const start = async reports => { await saveDb({ ...structuredClone(keep), securityTrades: [] }); for (const rows of reports) await sync(rows); };
  /** 帳上先有 first，再來 next：停下。next 的每一列倒過來排也一樣。 @param {string} why @param {any[]} first @param {any[]} next @param {(row: any) => void} [older] 把帳上那一筆改成以前存的樣子 */
  const stops = async (why, first, next, older) => {
    for (const rows of [next, next.toReversed()]) {
      await start([first]);
      if (older) { const db = await getDb(); older(db.securityTrades[0]); await saveDb(db); }
      const was = JSON.stringify(await getDb()), count = saves();
      await assert.rejects(sync(rows), { message: UNREADABLE, status: 400 }, why);
      assert.deepEqual([JSON.stringify(await getDb()) === was, saves()], [true, count], `${why}：帳本不動、一次都不存檔`);
    }
  };
  /** 帳上先有 first，再來 next：收得進去，分不清的那一列先不收。查帳一筆都不動；說的筆數一列只算一次，跟別的原因分開記；`ibTrades` 每一列都在。 @param {string} why @param {any[]} first @param {any[]} next @param {Record<string, number>} [others] 別的原因各幾筆 @param {(row: any) => void} [older] */
  const leaves = async (why, first, next, others = {}, older) => {
    for (const rows of [next, next.toReversed()]) {
      await start([first]);
      if (older) { const db = await getDb(); older(db.securityTrades[0]); await saveDb(db); }
      const was = structuredClone(await trades());
      for (const turn of ['第一次', '再送一次']) {
        const said = await sync(rows), reasons = Object.fromEntries(Object.entries(said.secSkippedReasons).filter(([, n]) => n));
        assert.deepEqual([await trades(), reasons, said.secTradesSkipped, said.secTradesAdded], [was, { unsure: 1, ...others }, 1 + Object.values(others).reduce((sum, n) => sum + n, 0), 0], `${why}｜${turn}`);
        assert.deepEqual((await getDb()).ibTrades.slice(-rows.length), rows.map(lean), `${why}：每一列都在 ibTrades`);
      }
    }
  };
  console.warn = () => {};   // 每同步一次就印一句「沒有現金那一段」，這裡同步幾百次
  try {
    const FIXED = { netCash: -1202 };
    for (const kind of KINDS) for (const other of KINDS.filter(each => each !== kind || !each)) {
      const why = `${kind || '沒有編號'} → ${other || '沒有編號'}`;
      await leaves(`${why}｜更正過，這次多收`, [one(id(kind, '7'))], [one(id(other, '77'), FIXED, late)]);
      await stops(`${why}｜先多收，直接寫的更正過`, [one(id(kind, '7'), late)], [one(id(other, '77'), FIXED)]);
      // 收不進來的那一列說不定是任何一筆，不能當成帳上那一筆有列出來
      for (const [skip, reason] of /** @type {[object, string][]} */ ([[{ currency: 'EUR' }, 'unsupportedCurrency'], [{ currency: '' }, 'missingCurrency'], [{ netCash: '' }, 'missingCore'], [{ ibCommissionCurrency: 'EUR' }, 'unsupportedFeeCurrency'], [{ buySell: 'BUY (Ca.)' }, 'cancelOrUnknown'], [{ tradeDate: '' }, 'badRow']])) {
        await leaves(`${why}｜多一列收不進來的 ${JSON.stringify(skip)}`, [one(id(kind, '7'))], [one(id(other, '77'), FIXED, late), one(id(kind, '9'), skip)], { [reason]: 1 });
      }
    }
    await stops('沒有編號，只靠數量抵掉、內容沒有對上', [one(late)], [one(FIXED, { ibCommission: -2 }), one({ ibCommissionCurrency: 'GBP' }, late)]);
    for (const kind of KINDS.filter(Boolean)) {
      await start([[one(late)]]);
      const was = JSON.stringify(await getDb());
      await assert.rejects(sync([one(id(kind, '77'), { tradeDate: '2026-01-14' }), one(id(kind, '77'), FIXED)]), { message: UNREADABLE }, `${kind}｜同一個編號列了兩次，留下來的是最後那一列`);
      assert.equal(JSON.stringify(await getDb()), was);
    }
    // 帳上的帳戶是以前原樣存的編號寫法。排在第二的編號一樣就停；一個都沒有一樣的、內容又更正過，分不出來，照收（FIN-269）
    const older = (/** @type {any} */ row) => { const fp = accountFingerprint('U999&#48;001'); row.sourceRef = row.sourceRef.replace(FP, fp); row.sourceAccountId = fp; };
    await leaves('帳戶是編號寫法，排在第二的編號一樣', [one({ tradeID: '8' })], [one({ transactionID: '7', tradeID: '8' }, FIXED, late)], {}, older);
    await start([[one({ tradeID: '8' })]]); const db = await getDb(); older(db.securityTrades[0]); await saveDb(db);
    assert.equal((await sync([one({ transactionID: '7' }, FIXED, late)])).secTradesAdded, 1);

    // 分得清的：三筆、兩種編號，其中一筆是多收的；另一筆英鎊的在別的方向，也是多收的
    for (const kind of KINDS.filter(Boolean)) for (const other of KINDS.filter(each => each && each !== kind)) {
      const why = `${kind} 兩筆、${other} 一筆`, A = one(id(kind, '7')), B = (/** @type {object} */ how) => one(id(other, '8'), { netCash: -1199 }, how), C = one(id(kind, '77'), { netCash: -1198 }), G = (/** @type {object} */ how) => one(id(kind, '9'), { buySell: 'SELL', currency: 'GBP', netCash: 1193, ibCommission: -7 }, how);
      for (const rows of [[B(late), C], [C, B(late)]]) {
        await start([[A, B(late), G(late)]]);
        const first = await trades();
        assert.deepEqual(first.map((/** @type {any} */ r) => 'readLate' in r), [false, true, true], why);
        assert.equal((await sync(rows)).secTradesAdded, 1, why);
        const { USD, GBP } = secSummarize(await trades());
        assert.deepEqual([USD, GBP], [{ count: 3, buy: 3598, sell: 0, fees: 3, net: -3598 }, { count: 1, buy: 0, sell: 1193, fees: 7, net: 1193 }], why);
        const four = await trades();
        assert.equal((await sync([...rows, G(late)])).secTradesAdded, 0, `${why}｜再送一次`);
        assert.deepEqual(await trades(), four, `${why}｜再送一次`);
        // 直接寫的來了：還是第一次的那幾筆，只有記號拿掉
        assert.equal((await sync([C, B({}), G({}), A])).secTradesAdded, 0, `${why}｜直接寫的`);
        const sure = await trades();
        assert.deepEqual(sure.map((/** @type {any} */ r) => 'readLate' in r), [false, false, false, false], why);
        for (const was of first) {
          const now = sure.find((/** @type {any} */ r) => r.id === was.id);
          assert.deepEqual([now.importBatch, now.importedAt, now.sourceRef, now.netSettlement], [was.importBatch, was.importedAt, was.sourceRef, was.netSettlement], `${why}｜第一次的編號、批次、時間留著`);
        }
      }
    }
  } finally { console.warn = warn; unwatch(); await saveDb(keep); }
});

test('IB 同步｜一份接一份來：#854 以前收不進來的那幾列，不可以悄悄蓋掉、多記，也不可以沒收卻不說。帳上的費用、分幣別的合計對得上，第一次的編號、批次、時間留著；沒納入的一列算一次，再送一次也照說；說不出該不收哪一列的，整次停下、帳本不動', async () => {
  const keep = structuredClone(await getDb()), { warn } = console, seven = { transactionID: '7' }, none = { ibCommission: '' };
  /** 手續費有千分位逗號，#854 以前讀成沒有。 @param {number} n */
  const comma = n => ({ ibCommission: -n, '&': { ibCommission: `-${n.toLocaleString('en-US')}` } });
  const eight = { ...seven, tradeID: '8' }, cancel = { buySell: 'BUY (Ca.)' }, other = one({ transactionID: '1', netCash: -1200 }), STOP = /** @type {any} */ (null);
  /** 一份：來了哪幾列、收進幾筆（STOP＝整次停下）、分不清的幾筆、別的原因幾筆。最後帳上是〔應收付、手續費、稅、手續費的幣別〕，合計的費用是 fees。 @type {[string, [any[], number, number, number?][], any[][], number][]} */
  const STORIES = [
    ['手續費更正過，只靠數量抵得掉', [[[one()], 1, 0], [[one({ ibCommission: -2 }, late)], 0, 1]], [[1201, 1, 0, null]], 1],
    ['手續費換成英鎊', [[[one()], 1, 0], [[one({ ibCommissionCurrency: 'GBP' }, late)], 0, 1]], [[1201, 1, 0, null]], 1],
    ['更正過、後來又改回去，那一次沒有寫編號', [[[one({ transactionID: '8' })], 1, 0], [[one({ transactionID: '8', netCash: -1202 }, late), one({ ibCommission: -2 })], 1, 0], [[one(late)], 0, 1], [[one()], STOP, 0], [[one({ transactionID: '8' })], 0, 0]], [[1201, 1, 0, null], [1201, 2, 0, null]], 3],
    ['只有手續費更正過、後來又改回去，那一次沒有寫編號；中間來過指紋一樣的另一筆', [[[one(seven)], 1, 0], [[one({ ibCommission: -5 }), one(seven, { ibCommission: -2 }, late)], 1, 0], [[one(late)], 0, 1], [[one()], STOP, 0]], [[1201, 2, 0, null], [1201, 5, 0, null]], 7],
    ['取消列先來、數量寫 0；原來那一筆後來才到，又更正過', [[[other, one(seven, cancel, { quantity: 0 })], 1, 0, 1], [[other, one(seven, late)], 0, 1], [[one(seven, { netCash: -1199 }, late)], 0, 1]], [[1200, 1, 0, null]], 1],
    ['原來那一筆跟取消列一起來過，又只剩它', [[[other, one(seven, late), one(seven, cancel)], 1, 1, 1], [[other, one(seven, late)], 0, 1]], [[1200, 1, 0, null]], 1],
    ['先收了，後來才取消；之後又來更正它', [[[one(seven, late)], 1, 0], [[one(seven, late), one(seven, cancel)], 0, 0, 1], [[one(seven, { ibCommission: -2 }, late)], 0, 1]], [[1201, 1, 0, null]], 1],
    ['transactionID 是一筆的、tradeID 是另一筆的：不可以蓋掉', [[[one(eight), one({ transactionID: '9', tradeID: '10', netCash: -3000 })], 2, 0], [[one({ transactionID: '9', tradeID: '8', netCash: -1202 }, late)], 0, 1]], [[1201, 1, 0, null], [3000, 1, 0, null]], 2],
    ['一起列出來、tradeID 一樣的兩列', [[[one(eight)], 1, 0], [[one(eight), one({ transactionID: '9', tradeID: '8' }, late)], 0, 1]], [[1201, 1, 0, null]], 1],
    ['三種編號，中間有一份少寫一種', [[[one(eight, { ibExecID: '7.1.1' })], 1, 0], [[one(seven, { ibExecID: '7.1.1' })], 0, 0], [[one({ transactionID: '9', tradeID: '8', netCash: -1202 }, late)], 0, 1]], [[1201, 1, 0, null]], 1],
    ['手續費以前讀成沒有的那一筆，跟另一筆一起再來', [[[one(comma(1234))], 1, 0], [[one({ ibCommission: -2 }), one(comma(1234))], 1, 0]], [[1201, 2, 0, null], [1201, 1234, 0, null]], 1236],
    ['手續費以前讀成沒有的那一筆，這次直接寫；另一筆沒寫手續費', [[[one(comma(1234))], 1, 0], [[one({ ibCommission: -1234 }), one(none)], 1, 0]], [[1201, null, 0, null], [1201, 1234, 0, null]], 1234],
    ['同一個官方編號，這次沒寫費用', [[[one(seven, { taxes: 3 })], 1, 0], [[one(seven, none, { taxes: '' }, late)], 0, 1], [[one(seven, { taxes: 3, netCash: -1202 }, late)], 0, 0]], [[1202, 1, 3, null]], 4],
    ['同一個官方編號，費用明寫成別的、明寫 0', [[[one(seven, { taxes: 3 })], 1, 0], [[one(seven, { ibCommission: -2, taxes: 0 }, late)], 0, 0]], [[1201, 2, 0, null]], 2],
    ['同一天有取消列，說不定取消的就是多收的那一筆', [[[one(seven, late), one({ transactionID: '9', buySell: 'BUY (Ca.)' })], 0, 1, 1], [[one(seven, late)], 1, 0]], [[1201, 1, 0, null]], 1],
    ['三種編號都有，更正時 transactionID 換了號碼、ibExecID 只差最後一段', [[[one(seven, { tradeID: '8', ibExecID: '00c5.7.01.01' })], 1, 0], [[one({ transactionID: '9', tradeID: '10', ibExecID: '00c5.7.01.02', netCash: -1202 }, late)], 0, 1], [[one(seven, { tradeID: '8', ibExecID: '00c5.7.01.01' }), one({ transactionID: '11', tradeID: '12', ibExecID: '00c5.8.01.01', netCash: -1203 }, late)], 1, 0]], [[1201, 1, 0, null], [1203, 1, 0, null]], 2],
    ['三份都多收，一份比一份多一筆', [[[one(seven, late)], 1, 0], [[one(seven, late), one({ transactionID: '8', netCash: -1202 }, late)], 1, 0], [[one(seven), one({ transactionID: '8', netCash: -1202 }), one({ transactionID: '9', netCash: -1203 }, late)], 1, 0]], [[1201, 1, 0, null], [1202, 1, 0, null], [1203, 1, 0, null]], 3],
  ];
  console.warn = () => {};
  try {
    for (const [name, reports, want, fees] of STORIES) for (const flip of [false, true]) {
      const why = `${name}${flip ? '｜每一份的列倒過來排' : ''}`, first = new Map();
      await saveDb({ ...structuredClone(keep), securityTrades: [] });
      for (const [n, [rows, added, unsure, others = 0]] of reports.entries()) for (const turn of [added, 0]) {
        const list = flip ? rows.toReversed() : rows, step = `${why}｜第 ${n + 1} 份${turn === added ? '' : '再送一次'}`;
        if (added === STOP) { const was = JSON.stringify(await getDb()); await assert.rejects(sync(list), { message: UNREADABLE, status: 400 }, step); assert.equal(JSON.stringify(await getDb()), was, step); continue; }
        const said = await sync(list);
        assert.deepEqual([said.secTradesAdded, said.secSkippedReasons.unsure, said.secTradesSkipped], [turn, unsure, unsure + others], step);
        for (const { sourceRef, id, importBatch, importedAt } of await trades()) {
          if (!first.has(sourceRef)) first.set(sourceRef, [id, importBatch, importedAt]);
          assert.deepEqual([id, importBatch, importedAt], first.get(sourceRef), `${step}：第一次的編號、批次、時間`);
        }
      }
      const rows = await trades(), { USD } = secSummarize(rows);
      assert.deepEqual(rows.map((/** @type {any} */ r) => [r.netSettlement, r.commission ?? null, r.tax, r.commissionCurrency ?? null]).sort((/** @type {any[]} */ a, /** @type {any[]} */ b) => a[0] - b[0] || a[1] - b[1]), want, why);
      assert.deepEqual([USD.count, USD.buy, USD.fees], [want.length, want.reduce((sum, [net]) => sum + net, 0), fees], why);
    }
  } finally { console.warn = warn; await saveDb(keep); }
});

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
