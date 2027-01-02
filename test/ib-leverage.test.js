// 融資槓桿跟著股價動（2026-12-23）：借款照上次「IBKR 同步」的報表，股票照同一份報表的股數、乘現在的股價。
//
// 走真的 syncIb（餵假報表）→ 改持股現價（等於自動更新報價做的事）→ 真的 buildSummary 與 buildPortfolioModel。
// 算槓桿的題都用 shown() 對兩頁：算法只有 public/modules/ib-leverage.js 一份，但接線有前後兩處，只接一處時另一頁會停在舊數字。
// 標準答案由考題自己算（報表股數 × 現在的股價 × 匯率），不借實作那一支。
//
// 本支不守：報表的官方數字缺欄或壞掉時整份丟掉（test/ib-sync-integrity.test.js）、同步時哪個股價比較新（test/price-time.test.js）、
// 維持率（test/codex-r11.test.js）與上限（test/derive-reminders.test.js）的判準。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TEST_STORE = join(tmpdir(), `finance-ib-leverage-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { syncIb } = await import('../lib/services/ib-sync.js');
const { refreshQuotesIfStale } = await import('../lib/services/market-data.js');
const { getDb, saveDb, emptyDb } = await import('../lib/repo.js');
const { buildSummary } = await import('../lib/derive.js');
const { buildOverview } = await import('../lib/overview.js');
const { sanitizeSettings } = await import('../lib/schema.js');
const { buildPortfolioModel } = await import('../public/modules/portfolio-model.js');
const { LOAN_LATER, loanDay, loanNote, stockNote } = await import('../public/modules/ib-leverage.js');
const { marginCallDistance } = await import('../public/modules/portfolio-calculations.js');

after(() => { for (const suffix of ['', '-wal', '-shm', '.bak', '.pre-ledger-migration.bak']) { try { rmSync(TEST_STORE + suffix); } catch { /* 沒有就算了 */ } } });

const USD = 32, GBP = 41.6, LOAN = 22700;
const CSPX = { symbol: 'CSPX', currency: 'USD', quantity: 100, marketPrice: 700, avgCost: 500 };
const QQQM = { symbol: 'QQQM', currency: 'USD', quantity: 100, marketPrice: 300, avgCost: 200 };
/** 報表：兩檔共 100,000 美元、借 22,700。 */
const report = (over = {}) => ({
  positions: [CSPX, QQQM], equity: { stock: 100000, cash: -LOAN, date: '2026-11-19' },
  trades: [], rawTrades: [], cashByCurrency: {}, hasCashReport: false, hasCashDetail: false, baseCurrency: 'USD', ...over,
});
const press = (/** @type {any} */ feed) => syncIb(/** @type {any} */ (async () => feed));

/** 全新的帳本（可以先放幾檔持股），按一次同步。 */
async function synced(feed = report(), holdings = []) {
  const db = emptyDb();
  db.settings = { ...db.settings, usdTwd: USD, fxTwd: { GBP, JPY: 0.21 }, levCapPct: 1.3, ibMaintenancePct: 25 };
  db.holdings = holdings.map((each, i) => ({ id: `old${i}`, name: each.symbol, layer: 'core', avgCost: 1, currency: 'USD', source: 'ib', ...each }));
  await saveDb(db);
  return press(feed);
}
/** 直接改帳本裡的東西（股價自動更新、手改、刪除都是改這裡）。 */
async function edit(/** @type {(db: any) => void} */ change) { const db = await getDb(); change(db); await saveDb(db); }
/** 跟自動更新股價一樣：換掉現價，記下是什麼時候抓的。 */
const setPrices = (/** @type {Record<string, any>} */ prices, at = new Date()) => edit(db => { for (const each of db.holdings) if (each.symbol in prices) Object.assign(each, { price: prices[each.symbol], priceAt: at.toISOString() }); });

/** 兩頁現在各顯示多少；不一樣就當場紅。 */
async function shown() {
  const db = await getDb(), back = buildSummary(db), front = buildPortfolioModel(db.holdings, db.accounts, db.settings), { broker } = buildOverview(db, back.reminders);
  const lev = back.ib.equityWiped ? Infinity : back.ib.leverage, distance = back.ib.mcDist;
  assert.equal(front.leverage === Infinity ? 'wiped' : front.leverage.toFixed(9), lev === Infinity ? 'wiped' : lev.toFixed(9), '總覽與投資組合頁的槓桿要一樣');
  for (const [name, a, b] of /** @type {[string, any, any][]} */ ([['借款', back.ib.loan, broker.loan], ['借款', back.ib.loan, front.loanTwd], ['股票', broker.value, front.ibValTwd], ['怎麼算的', broker.basis, front.ibBasis]]))
    assert.deepEqual(a, b, `總覽與投資組合頁的${name}要一樣`);
  assert.ok(Math.abs(distance - (marginCallDistance(front.ibValTwd, front.loanTwd, 25) ?? 0)) < 1e-9, '總覽與投資組合頁的斷頭距離要一樣');
  return { lev, distance, loan: front.loanTwd / USD, ...front.ibBasis, reminder: back.reminders.find(each => each.key.startsWith('ib-')) };
}
const near = (/** @type {number} */ got, /** @type {number} */ want, /** @type {string} */ why) => assert.ok(Math.abs(got - want) < 0.0005, `${why}：應該是 ${want.toFixed(3)}，實際 ${got.toFixed(3)}`);
/** 標準答案：股票值這麼多美元、借 22,700 時的槓桿。 */
const times = (/** @type {number} */ stock, loan = LOAN) => stock / (stock - loan);

test('同步之後股價跌，槓桿自己變高、超過上限就警告；漲回來也跟著降', async () => {
  await synced();
  const day0 = await shown();
  near(day0.lev, times(100000), '剛同步完');
  assert.equal(day0.reminder.level, 'info', '前提：沒跌的時候在上限 1.3 倍內，不警告');
  for (const [fall, level] of /** @type {[number, string][]} */ ([[5, 'warn'], [20, 'warn'], [40, 'warn'], [50, 'danger'], [-15, 'info']])) {
    const f = 1 - fall / 100;
    await setPrices({ CSPX: 700 * f, QQQM: 300 * f });
    const now = await shown();
    near(now.lev, times(100000 * f), `股價${fall > 0 ? `跌 ${fall}` : `漲 ${-fall}`}%`);
    near(now.loan, LOAN, '借款不會跟著股價變');
    near(now.distance / 100, 1 - LOAN / (0.75 * 100000 * f), `股價變 ${-fall}% 之後的斷頭距離`);
    assert.deepEqual([now.reminder.level, now.reminder.title.includes('超過上限')], [level, level !== 'info'], `股價變 ${-fall}%（${now.reminder.title}）`);
  }
});

test('已經出清、但還留在持股表上的那一檔不算進股票：算進去槓桿會變低，該警告的不警告', async () => {
  const result = await synced(report(), [{ symbol: 'GOOGL', quantity: 50, price: 200 }]);
  assert.deepEqual(result.missing.map(each => each.symbol), ['GOOGL'], '前提：報表裡沒有它，而且還在持股表上');
  near((await shown()).lev, times(100000), '剛同步完');
  await setPrices({ CSPX: 560, QQQM: 240, GOOGL: 160 });
  near((await shown()).lev, times(80000), '都跌兩成');
});

test('下次同步之前手改股數、刪掉一檔：槓桿照報表的股數，刪掉的那檔停在同步那天的值', async () => {
  await synced();
  await edit(db => { db.holdings.find(each => each.symbol === 'CSPX').quantity = 170; });
  near((await shown()).lev, times(100000), '自己把股數改多：借款沒有跟著多，改了不可以變安全');
  await setPrices({ CSPX: 560, QQQM: 240 });
  near((await shown()).lev, times(80000), '改過股數之後跌兩成');
  await edit(db => { db.holdings = db.holdings.filter(each => each.symbol !== 'QQQM'); });
  near((await shown()).lev, times(56000 + 30000), '刪掉 QQQM：CSPX 跌兩成，QQQM 停在同步那天的 30,000');
  assert.deepEqual((await shown()).unmarked, ['QQQM'], '報表上還有它、卻不跟股價了：要點名，不可以讀起來像每一檔都是最新的');
});

test('英鎊計價的持股：英鎊自己漲跌也算進去', async () => {
  const VUSA = { symbol: 'VUSA', currency: 'GBP', quantity: 500, marketPrice: 80, avgCost: 70 };   // 500 × 80 × 1.3＝52,000 美元
  await synced(report({ positions: [{ ...CSPX, quantity: 60, marketPrice: 800 }, VUSA] }));
  near((await shown()).lev, times(100000), '剛同步完');
  await edit(db => { db.settings.fxTwd.GBP = GBP * 0.9; });
  near((await shown()).lev, times(48000 + 52000 * 0.9), '英鎊跌一成、股價沒動');
});

test('同步時帳本上的匯率是好幾天前的：起點用報表自己的匯率，接著抓到新的，同一段匯率變動不可以再加一次', async () => {
  const VUSA = { symbol: 'VUSA', currency: 'GBP', quantity: 500, marketPrice: 80, avgCost: 70, fxRateToBase: 1.3 };   // 報表的總額已經用 1.3 換過
  const feed = report({ positions: [{ ...CSPX, quantity: 60, marketPrice: 800, fxRateToBase: 1 }, VUSA] });
  await synced(feed);
  for (const [why, holdings] of /** @type {[string, any][]} */ ([['已經在持股表上的', undefined], ['這次才新建的', []]])) {
    await edit(db => { db.settings.fxTwd.GBP = GBP * 0.9; db.holdings = holdings ?? db.holdings; });
    await press(feed);
    await edit(db => { db.settings.fxTwd.GBP = GBP; });
    near((await shown()).lev, times(100000), `股價沒動、匯率也跟報表那天一樣（${why}）`);
  }
});

test('帳戶的基準幣別不是美元：報表的總額、借款、起點都是用那種錢寫的，換算要用它的匯率', async () => {
  const cases = /** @type {[string, string, string, number, number?][]} */ ([   // 說明、報表寫的、其實是哪一種、一美元與一英鎊各換多少（沒寫英鎊的＝報表沒附匯率）
    ['英鎊', 'GBP', 'GBP', USD / GBP, 1], ['日圓', 'JPY', 'JPY', USD / 0.21, GBP / 0.21], ['台幣', 'TWD', 'TWD', USD, GBP], ['英鎊，報表沒附匯率：用帳本上的換', 'GBP', 'GBP', USD / GBP],
    ['報表沒寫是哪一種：換算匯率剛好是 1 的那一檔就是用它計價的', '', 'GBP', USD / GBP, 1], ['報表沒寫是哪一種、也沒附匯率：當成美元', '', 'USD', 1],
  ]);
  for (const [why, baseCurrency, really, usd, gbp] of cases) {
    const rate = (/** @type {number|undefined} */ fxRateToBase) => (gbp ? { fxRateToBase } : {});
    const positions = [{ ...CSPX, quantity: 60, marketPrice: 800, ...rate(usd) }, { symbol: 'VUSA', currency: 'GBP', quantity: 500, marketPrice: 80, avgCost: 70, ...rate(gbp) }];   // 48,000＋52,000 美元
    await synced(report({ baseCurrency, positions, equity: { stock: 100000 * usd, cash: -LOAN * usd, date: '2026-11-19' } }));
    const now = await shown();
    near(now.lev, times(100000), `${why}：剛同步完，股價與匯率都沒動`);
    near(now.loan, LOAN, `${why}：借款`);
    await setPrices({ CSPX: 640, VUSA: 64 });
    near((await shown()).lev, times(80000), `${why}：都跌兩成`);
    await edit(db => { db.settings.fxTwd.GBP = GBP * 0.9; });
    near((await shown()).lev, times(38400 + 41600 * 0.9, really === 'GBP' ? LOAN * 0.9 : LOAN), `${why}：英鎊再跌一成，英鎊的那一檔變少；借的是英鎊的話，借款也一起變少`);
  }
});

test('系統換算不了帳戶的基準幣別、或看不出是哪一種：倍數照報表那天的，不可以拿別種錢的漲跌加減', async () => {
  const cases = /** @type {[string, string, number, any?][]} */ ([
    ['歐元', 'EUR', 0.9], ['歐元，報表沒附匯率', 'EUR', 0.9, {}], ['韓元：金額大上千倍', 'KRW', 1400], ['報表沒寫、每一檔的換算匯率又都不是 1', '', 0.9],
  ]);
  for (const [why, baseCurrency, usd, rate = { fxRateToBase: usd }] of cases) {
    await synced(report({ baseCurrency, positions: [CSPX, QQQM].map(each => ({ ...each, ...rate })), equity: { stock: 100000 * usd, cash: -LOAN * usd, date: '2026-11-19' } }));
    for (const prices of [{}, { CSPX: 560, QQQM: 240 }]) {
      await setPrices(prices);
      const now = await shown();
      near(now.lev, times(100000), `${why}（${JSON.stringify(prices)}）`);
      assert.equal(now.stockBy, 'unpriced', `${why}：畫面要說不會跟著股價`);
    }
  }
});

test('報表沒給市價的那一檔不跟著動：網頁上那個價不是報表那天的，拿它當起點會憑空多出一段漲跌', async () => {
  await synced(report({ positions: [{ ...CSPX, marketPrice: 0 }, QQQM] }), [{ symbol: 'CSPX', quantity: 100, price: 500 }]);
  await setPrices({ CSPX: 700, QQQM: 300 });
  near((await shown()).lev, times(100000), '500 是很久以前的價，抓到今天的 700 不代表漲了四成');
  await setPrices({ CSPX: 700, QQQM: 240 });
  near((await shown()).lev, times(94000), '有給市價的那一檔照樣跟');
  assert.deepEqual((await shown()).unmarked, ['CSPX'], '停在報表那天的值，畫面要點名：大跌的時候它不會跟著變');
});

test('現價被清成空白、或打成 0：當作沒有新的股價，不是一股不值', async () => {
  for (const blank of [null, 0, '', 'abc']) {
    await synced();
    await setPrices({ CSPX: 560, QQQM: 240 });
    await edit(db => { const cspx = db.holdings.find(each => each.symbol === 'CSPX'); cspx.price = blank === 'abc' ? undefined : blank; delete cspx.priceAt; });
    const now = await shown();
    near(now.lev, times(70000 + 24000), `CSPX 的現價是 ${JSON.stringify(blank)}`);
    assert.deepEqual([now.behind, now.uncoded, now.unmarked], [[], [], ['CSPX']], '停在報表那天的值：要點名，而且只點一次');
  }
});

test('全部被平倉、只剩欠款：持股表上還留著的不可以把「淨值為負」蓋掉', async () => {
  await synced();
  await press(report({ positions: [], equity: { stock: 0, cash: -LOAN, date: '2026-12-21' } }));
  assert.equal((await getDb()).holdings.length, 2, '前提：兩檔都還在持股表上');
  const now = await shown();
  assert.deepEqual([now.lev, now.stockBy], [Infinity, 'empty']);
  assert.equal(now.reminder.key, 'ib-underwater');
  assert.ok(now.reminder.detail.endsWith(`借款是 ${loanDay(now)} 同步的。`), now.reminder.detail);
});

test('用舊版程式同步過、還沒有逐檔紀錄的帳本：跌了看得到；表上多留一檔、或一檔都沒有時，不會比報表那天更安全', async () => {
  await synced(report(), [{ symbol: 'GOOGL', quantity: 50, price: 200 }]);
  await edit(db => { delete db.settings.ib.lastEquity.positions; });
  near((await shown()).lev, times(100000), '表上多了已經出清的 10,000：照報表的總額');
  assert.equal((await shown()).stockBy, 'old', '畫面要說清楚漲了不會跟');
  await edit(db => { db.holdings = db.holdings.filter(each => each.symbol !== 'GOOGL'); });
  await setPrices({ CSPX: 560, QQQM: 240 });
  near((await shown()).lev, times(80000), '都跌兩成');
  await edit(db => { db.holdings = []; });
  near((await shown()).lev, times(100000), '表上一檔都沒有');
});

test('還沒有逐檔紀錄的舊報表：買的跟放空的剛好相抵，股票就是 0、要說淨值為負；0 股、沒有股價的不算，一檔都沒有才用報表的總額', async () => {
  const pair = (/** @type {number} */ up, /** @type {number} */ bought, /** @type {number} */ down, /** @type {number} */ sold) => [{ symbol: 'GOOGL', quantity: bought, price: up }, { symbol: 'TSLA', quantity: -sold, price: down }];
  const sum = (/** @type {{ quantity: number, price: number }[]} */ rows) => rows.reduce((all, each) => all + each.quantity * each.price * 31.25, 0);
  assert.deepEqual([sum(pair(100.01, 3, 300.03, 1)) !== 0, sum(pair(147.2, 25, 147.2, 25))], [true, 0], '前提：直接加，一組剛好是 0，一組會留一點尾數');
  for (const rows of [pair(100.01, 3, 300.03, 1), pair(147.2, 25, 147.2, 25)]) {
    await synced(report({ positions: [], equity: { stock: 10000, cash: -500, date: '2026-11-19' } }), rows);
    await edit(db => { delete db.settings.ib.lastEquity.positions; db.settings.usdTwd = 31.25; });
    const now = await shown();
    assert.deepEqual([now.stockBy, now.lev, now.distance, now.reminder.key], ['old', Infinity, 0, 'ib-underwater']);
    for (const empty of [{ quantity: 0 }, { price: 0 }]) {
      await edit(db => { for (const each of db.holdings) Object.assign(each, empty); });
      near((await shown()).lev, times(10000, 500), `表上的都算不進去（${JSON.stringify(empty)}）：照報表的總額`);
    }
  }
});

test('報表上每一檔都有現價：報表的總額要剛好扣乾淨，股票跟投資組合的合計是同一個數字', async () => {
  const rows = [['CSPX', 8.125], ['QQQM', 7.875]].map(([symbol, quantity]) => ({ symbol, currency: 'USD', quantity, marketPrice: 230.01, avgCost: 200 }));
  await synced(report({ positions: rows, equity: { stock: 3680.16, cash: -500, date: '2026-11-19' } }));
  await edit(db => { db.settings.usdTwd = 31.25; });
  await setPrices({ CSPX: 230, QQQM: 230 });
  assert.equal((await shown()).stockBy, 'marks');
  const six = (/** @type {number} */ n) => Number(n.toFixed(6));
  assert.ok(six(six(3680.16 * 31.25) - six(8.125 * 230.01 * 31.25) - six(7.875 * 230.01 * 31.25) + 16 * 230 * 31.25) < 115_000, '前提：每一檔先換成台幣再扣，會差一點點');
  const { holdings, accounts, settings } = await getDb(), page = buildPortfolioModel(holdings, accounts, settings);
  assert.deepEqual([page.ibValTwd, page.total], [115_000, 115_000]);
});

test('欠款再少也是欠款：股票歸零、只欠不到百萬分之一元，也要說淨值為負，不可以變成沒有借款', async () => {
  await synced(report({ positions: [], equity: { stock: 0, cash: -1e-8, date: '2026-11-19' } }));
  const byReport = await shown();
  await synced(report({ positions: [], equity: null, cashByCurrency: { USD: -LOAN }, hasCashReport: true }));
  await edit(db => { db.accounts.find(each => each.ibCashCur === 'USD').balance = -1e-8; });
  const byCash = await shown();
  assert.deepEqual([byReport, byCash].map(each => [each.stockBy, each.lev, each.reminder?.key]), [['empty', Infinity, 'ib-underwater'], ['table', Infinity, 'ib-underwater']]);
});

test('報表沒有淨值那一段：股票只加總 IBKR 的持股，別家券商的不算；借款照 IBKR 現金帳戶的負餘額，別種外幣的正餘額不抵', async () => {
  await synced(report({ equity: null, cashByCurrency: { USD: -LOAN, GBP: 10000 }, hasCashReport: true }), [{ symbol: '2330', quantity: 700, price: 1077, currency: 'TWD', source: 'manual' }]);
  const now = await shown();
  near(now.lev, times(100000), '剛同步完');
  assert.deepEqual([now.syncedAt, now.reportDay, now.stockBy], [null, null, 'table'], '借款照帳戶餘額算：不可以說是今天同步的；股票直接加總持股表，漲跌都跟得到');
  assert.doesNotMatch(now.reminder.detail, /同步/);
  await setPrices({ CSPX: 560 });
  assert.deepEqual((await shown()).uncoded, ['QQQM'], '沒算進去的 2330 不點名');
  await edit(db => { db.settings.ib.lastEquity = { stock: 0, cash: 7, date: '20261119', positions: [], unmarked: ['CSPX'] }; });
  const zero = await shown();
  assert.deepEqual([zero.stockBy, zero.unmarked, zero.reportDay], ['table', [], null], '報表的股票總額是 0、又沒有欠款：一樣照持股表加總，沒有誰停在報表那天');
  await setPrices({ QQQM: 240 });
  near((await shown()).lev, times(80000), '都跌兩成');
  await edit(db => { for (const each of db.holdings) { each.quoteSymbol = each.symbol; if (each.symbol === 'CSPX') each.priceAt = '2026-11-10T21:00:00.000Z'; else delete each.priceAt; } });
  assert.deepEqual((await shown()).behind, ['QQQM'], '沒採用的那份報表是 11/19 的：不可以拿它當 QQQM 的日子，反過來說 CSPX 是舊的');
});

test('報表上的幣別系統不支援、持股表上剛好有同代號的一檔：那一檔這次沒被更新，不可以拿它的舊股價當起點', async () => {
  await synced(report({ positions: [{ ...CSPX, currency: 'EUR' }, QQQM] }), [{ symbol: 'CSPX', quantity: 100, price: 500 }]);
  await setPrices({ CSPX: 700 });
  near((await shown()).lev, times(100000), '500 → 700 是這次同步之前的事');
  assert.deepEqual((await shown()).unmarked, ['CSPX']);
});

test('同一個代號報表上有兩列、其中一列算不出市值：那一半停在報表那天的值，要點名，而且只點一次', async () => {
  for (const other of [{ currency: 'EUR' }, { marketPrice: 0 }]) {
    await synced(report({ positions: [CSPX, { ...CSPX, ...other }, QQQM] }));
    assert.deepEqual((await shown()).unmarked, ['CSPX'], JSON.stringify(other));
    await edit(db => { db.holdings = db.holdings.filter(each => each.symbol !== 'CSPX'); });
    assert.deepEqual((await shown()).unmarked, ['CSPX'], '持股表上也刪掉了');
  }
});

test('報表把同一檔拆成兩列：起點只記一筆，跌一次不可以扣兩次', async () => {
  await synced(report({ positions: [CSPX, CSPX, QQQM] }));
  await setPrices({ CSPX: 560, QQQM: 240 });
  near((await shown()).lev, times(80000), '都跌兩成');
});

test('同一個代號有兩筆：認前面那筆，跟同步時改的是同一筆', async () => {
  await synced(report(), [{ symbol: 'cspx ', quantity: 7, price: 500 }, { symbol: 'CSPX', quantity: 7, price: 77, source: 'manual' }]);
  await setPrices({ 'cspx ': 560, QQQM: 240 });
  near((await shown()).lev, times(80000), '前面那筆才是同步寫進去的');
});

test('逐檔紀錄每次同步整份換掉：報表沒列持倉時不可以沿用上一份的起點', async () => {
  await synced();
  await setPrices({ CSPX: 560, QQQM: 240 });
  await press(report({ positions: [], equity: { stock: 80000, cash: -LOAN, date: '2026-12-21' } }));
  assert.deepEqual((await getDb()).settings.ib.lastEquity.positions, [], '前提：這份報表一檔都沒列');
  const now = await shown();
  near(now.lev, times(80000), '沿用舊起點的話，同一段跌幅會扣兩次');
  assert.equal(now.stockBy, 'unpriced', '剛按過同步還是沒有：要說報表少了什麼，不可以又叫人再按一次');
});

test('跌了之後按同步：報表的收盤價比較舊，警告不可以因此不見；接著那次抓股價也真的會去抓', async () => {
  await synced();
  await edit(db => { for (const each of db.holdings) each.quoteSymbol = `LEV-${each.symbol}`; });   // 專屬代號：報價快取整個程式共用
  const now = { 'LEV-CSPX': 560, 'LEV-QQQM': 240, 'TWD=X': USD, 'GBPTWD=X': GBP, 'JPYTWD=X': 0.21 };
  const fetchImpl = /** @type {any} */ (async (/** @type {string} */ url) => {
    const symbol = decodeURIComponent(String(url).split('/chart/')[1]?.split('?')[0] ?? '');
    return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: /** @type {any} */ (now)[symbol], currency: symbol.endsWith('=X') ? 'TWD' : 'USD' } }] } }));
  });
  const fetchPrices = () => refreshQuotesIfStale({ fetchImpl, quoteTtlMs: 0 });
  assert.equal((await fetchPrices()).refreshed, true, '前提：先抓過一次，時間記成現在');
  const { quotesLastAt } = (await getDb()).settings;
  near((await shown()).lev, times(80000), '前提：抓到今天的股價（比報表低兩成）');
  assert.equal((await fetchPrices()).reason, 'fresh', '前提：一小時內再抓會被略過');
  await press(report());
  const pressed = await shown();
  near(pressed.lev, times(80000), '按完同步、還沒再抓股價');
  assert.match(pressed.reminder.title, /超過上限/);
  assert.equal((await getDb()).settings.quotesLastAt, quotesLastAt, '接著要是抓不到，研究頁與開機檢查還要說得出現在的價是哪天抓的');
  Object.assign(now, { 'LEV-CSPX': 490, 'LEV-QQQM': 210 });
  assert.equal((await fetchPrices()).refreshed, true, '同步之後要能馬上再抓，不可以被「一小時內抓過」擋掉');
  near((await shown()).lev, times(70000), '再跌一成');
});

test('逐檔紀錄壞掉只丟那一份：股票總額與借款還在；好的那一份存檔、還原備份都原樣留著', async () => {
  await synced();
  const good = (await getDb()).settings.ib.lastEquity;
  assert.deepEqual(good.positions, [{ symbol: 'CSPX', quantity: 100, value: 70000 }, { symbol: 'QQQM', quantity: 100, value: 30000 }]);
  const restore = (/** @type {any} */ positions, /** @type {string[]} */ badOut = []) => ({ badOut, equity: sanitizeSettings({ ib: { lastEquity: { ...good, positions } } }, { allowIbSyncFields: true, badOut }).ib.lastEquity });
  assert.deepEqual(restore(good.positions), { badOut: [], equity: good }, '好的原樣留著');
  const total = { ...good }; delete total.positions;
  for (const bad of ['oops', null, {}, [null], [{ symbol: 'CSPX', quantity: 100 }], [{ symbol: 'CSPX', quantity: '100', value: 70000 }], [{ symbol: 7, quantity: 100, value: 70000 }], [{ symbol: 'CSPX', quantity: NaN, value: 70000 }]]) {
    const { equity, badOut } = restore(bad);
    assert.deepEqual(equity, total, `${JSON.stringify(bad)}：整包丟掉的話借款會變成照帳戶餘額算`);
    assert.equal(badOut.length, 1, '要說出來，不可以靜靜丟掉');
    await assert.rejects(edit(db => { db.settings.ib.lastEquity = { ...good, positions: bad }; }), /positions/, `${JSON.stringify(bad)}：存檔時當場擋下`);
  }
  assert.deepEqual((await getDb()).settings.ib.lastEquity, good, '被擋下的那幾次沒有寫進去');
});

test('算不出市值的那幾檔的名單、或基準幣別那一欄壞掉：只丟壞的那一欄，每一檔的紀錄還在；股數是 0 的那一列不算', async () => {
  const EUNL = { symbol: 'EUNL', currency: 'EUR', quantity: 7, marketPrice: 70 };
  await synced(report({ positions: [CSPX, QQQM, EUNL, { ...EUNL, symbol: ' eunl ' }, { ...EUNL, symbol: '' }, { ...EUNL, symbol: 'GONE', quantity: 0 }, { ...EUNL, symbol: 'BARE', currency: '' }] }));
  const good = (await getDb()).settings.ib.lastEquity;
  assert.deepEqual([good.unmarked, good.currency], [['EUNL', 'BARE'], 'USD'], '拆成兩列只記一次；沒有代號的點不了名；有市價、沒寫幣別而沒建立的也要點名');
  const restore = (/** @type {any} */ over, /** @type {string[]} */ badOut = []) => ({ badOut, equity: sanitizeSettings({ ib: { lastEquity: { ...good, ...over } } }, { allowIbSyncFields: true, badOut }).ib.lastEquity });
  assert.deepEqual(restore({}), { badOut: [], equity: good }, '好的原樣留著');
  for (const [key, bads] of /** @type {[string, any[]][]} */ ([['unmarked', ['EUNL', null, {}, [7], [null]]], ['currency', [null, 7, {}, ['USD']]]])) for (const bad of bads) {
    const { equity, badOut } = restore({ [key]: bad }), rest = { ...good };
    delete rest[key];
    assert.deepEqual([equity, badOut.length], [rest, 1], `${key}：${JSON.stringify(bad)}`);
    await assert.rejects(edit(db => { db.settings.ib.lastEquity = { ...good, [key]: bad }; }), new RegExp(key), `${key}：${JSON.stringify(bad)}，存檔時當場擋下`);
  }
});

test('借款是哪天的、股價是哪一刻的：都從算槓桿的那一份來', async () => {
  await synced();
  const none = await shown();
  assert.deepEqual([none.syncedAt, none.reportDay, none.stockBy, none.pricedAt], [(await getDb()).settings.ib.lastSync, '2026-11-19', 'marks', null]);
  assert.ok(none.reminder.detail.includes(`借款是 ${loanNote(none)}${LOAN_LATER}`), `還了款、還沒同步時，提醒會繼續叫人還款，所以要講是哪天的借款（${none.reminder.detail}）`);
  await setPrices({ CSPX: 700 }, new Date('2026-12-22T21:00:00.000Z'));
  await setPrices({ QQQM: 300 }, new Date('2026-12-21T21:00:00.000Z'));
  assert.equal((await shown()).pricedAt, '2026-12-22T21:00:00.000Z', '取最新的那一檔');
  const ahead = new Date(Date.now() + 3_600_000);
  await setPrices({ CSPX: 700 }, ahead);
  assert.equal((await shown()).pricedAt, ahead.toISOString(), '兩台電腦的時鐘差一點，不算未來');
  for (const date of ['abc', '20261399', '']) {
    await edit(db => { db.settings.ib.lastEquity.date = date; });
    assert.equal((await shown()).reportDay, null, `讀不出是哪一天：${date}`);
  }
});

test('帳本沒記到是哪天同步的：借款還是照報表，提醒與說明都不可以說成照帳戶餘額算', async () => {
  await synced();
  await edit(db => { db.settings.ib.lastSync = null; });
  await setPrices({ CSPX: 560, QQQM: 240 });
  const now = await shown();
  assert.deepEqual([now.loan, now.syncedAt, now.stockBy], [LOAN, null, 'marks'], '前提：借款是報表那一份');
  assert.match(now.reminder.detail, /借款是 上次同步的金額（報表到 (\d+\/)?11\/19）。還款或買賣之後/);
});

test('直接加總持股表的時候：現價是空白的、股數是 0 的沒有算進去，它們留下的時間不可以拿來說「股價到哪一刻」，也不點名', async () => {
  await synced(report({ equity: null }));
  await edit(db => { db.accounts = [{ id: 'cash', name: 'IBKR 現金', type: 'cash', class: '現金', currency: 'USD', ibCashCur: 'USD', balance: -7000 }]; db.holdings[0].quoteSymbol = 'CSPX.L'; });
  await setPrices({ CSPX: 700 }, new Date('2026-12-10T21:00:00.000Z'));
  for (const [why, left] of /** @type {[string, any][]} */ ([['現價是空白的', { price: null }], ['股數是 0 的', { price: 300, quantity: 0 }]])) {
    await edit(db => { Object.assign(db.holdings[1], { quantity: 100, priceAt: '2026-12-22T21:00:00.000Z', ...left }); });
    const now = await shown();
    assert.deepEqual([now.stockBy, now.pricedAt, now.behind, now.uncoded], ['table', '2026-12-10T21:00:00.000Z', [], []], why);
  }
});

test('哪幾檔的股價沒有跟上，要點名：沒抓到的、停住超過一個星期的、沒有報價代號的；各國休市差幾天不算', async () => {
  await synced(report(), [{ symbol: 'GOOGL', quantity: 50, price: 200, quoteSymbol: 'GOOGL' }]);
  const lag = async () => { const { behind, uncoded } = await shown(); return [behind, uncoded]; };
  const code = (/** @type {Record<string, string>} */ codes) => edit(db => { for (const each of db.holdings) if (each.symbol in codes) each.quoteSymbol = codes[each.symbol]; });
  assert.deepEqual(await lag(), [[], ['CSPX', 'QQQM']], '同步新建的持股沒有報價代號：股價永遠不會自己動，一檔都沒抓到新的也要說');
  await code({ CSPX: 'CSPX.L', QQQM: 'QQQM' });
  assert.deepEqual(await lag(), [[], []], '都還是報表 11/19 的收盤價：沒有誰比誰舊');
  await setPrices({ CSPX: 700 }, new Date('2026-11-19T16:35:00.000Z'));
  assert.deepEqual(await lag(), [[], []], 'CSPX 抓到的還是報表那天的');
  await setPrices({ CSPX: 700 }, new Date('2026-11-20T16:35:00.000Z'));
  assert.deepEqual(await lag(), [['QQQM'], []], 'QQQM 還是報表的價；已經出清、沒有算進去的 GOOGL 不點名');
  await setPrices({ QQQM: 300 }, new Date('2026-12-14T21:00:00.000Z'));
  for (const [newest, behind] of /** @type {[string, string[]][]} */ ([['2026-12-21T00:30:00.000Z', []], ['2026-12-22T00:30:00.000Z', ['QQQM']]])) {
    await setPrices({ CSPX: 700 }, new Date(newest));
    assert.deepEqual(await lag(), [behind, []], `QQQM 停在 12/14，CSPX 到 ${newest}`);
  }
  await setPrices({ QQQM: 300 }, new Date('2099-01-01T00:00:00.000Z'));
  assert.deepEqual([(await shown()).pricedAt, ...await lag()], ['2026-12-22T00:30:00.000Z', ['QQQM'], []], '時鐘曾經快過頭、記到未來的時間不能信');
  await code({ QQQM: '' });
  for (const [typed, uncoded] of /** @type {[string, string[]][]} */ ([['2026-12-07T21:00:00.000Z', ['QQQM']], ['2026-12-21T21:00:00.000Z', ['QQQM']], ['2026-12-22T21:00:00.000Z', []]])) {
    await setPrices({ QQQM: 300 }, new Date(typed));
    assert.deepEqual(await lag(), [[], uncoded], `沒有代號、${typed} 手填的`);
  }
});

test('日期、怎麼算的、點名的寫法', () => {
  // 凌晨一點同步：在台灣，這時候存進去的時間（UTC）還是前一天，直接切字串會寫成 11/19
  const today = new Date(2026, 11, 23), on = (/** @type {number} */ y, /** @type {number} */ m, /** @type {number} */ d) => new Date(y, m - 1, d, 1).toISOString();
  assert.equal(loanDay({ syncedAt: on(2026, 11, 20) }, today), '11/20');
  assert.equal(loanDay({ syncedAt: on(2025, 11, 20) }, today), '2025/11/20', '不同年要連年份一起寫，不然會以為是今年的');
  for (const none of [null, undefined, '', 'abc', 7]) assert.equal(loanDay(/** @type {any} */ ({ syncedAt: none }), today), null);
  const esc = (/** @type {any} */ v) => String(v).replace(/</g, '&lt;');
  const basis = (/** @type {any} */ over) => ({ syncedAt: on(2026, 11, 20), reportDay: '2026-11-19', stockBy: 'marks', pricedAt: on(2026, 12, 22), behind: [], uncoded: [], unmarked: [], ...over });
  const said = (/** @type {any} */ over = {}) => stockNote(basis(over), esc, today), owed = (/** @type {any} */ over = {}) => loanNote(basis(over), today);
  assert.equal(owed(), '11/20 同步的金額（報表到 11/19）。');
  assert.equal(owed({ reportDay: null }), '11/20 同步的金額。');
  assert.equal(owed({ syncedAt: null }), '上次同步的金額（報表到 11/19）。', '沒記到是哪天同步的，還是照報表算的');
  assert.equal(owed({ stockBy: 'table', syncedAt: null }), 'IBKR 現金帳戶裡的負餘額。');
  assert.equal(said(), '11/20 同步的股數，乘最近的股價（到 12/22 01:00；休市時是收盤價）。');
  assert.equal(said({ syncedAt: null }), '上次同步的股數，乘最近的股價（到 12/22 01:00；休市時是收盤價）。');
  assert.equal(said({ pricedAt: null }), '11/20 同步的股數，乘投資組合上的現價（報表到 11/19，之後還沒抓到新的股價）。', '不可以說是報表的收盤價：剛改過報價代號的那一檔，還是舊代號抓來的價');
  assert.equal(said({ pricedAt: null, reportDay: null }), '11/20 同步的股數，乘投資組合上的現價（之後還沒抓到新的股價）。');
  assert.equal(said({ stockBy: 'table', syncedAt: null }), 'IBKR 持股的股數，乘最近的股價（到 12/22 01:00；休市時是收盤價）。');
  assert.equal(said({ stockBy: 'table', syncedAt: null, pricedAt: null }), 'IBKR 持股的股數，乘投資組合上的現價。');
  for (const [which, tail] of [['behind', '還是舊的股價：到「投資組合」按「更新報價」再抓一次；還是不行，就檢查報價代號（那一國正好放假的話不用管）。'], ['uncoded', '沒有報價代號，股價不會自己更新：到「投資組合」填上才會跟著動。'], ['unmarked', '停在報表那天的值，股價變了這裡也不會跟。']]) {
    assert.equal(said({ [which]: ['<7'] }), `11/20 同步的股數，乘最近的股價（到 12/22 01:00；休市時是收盤價）。&lt;7 ${tail}`);
    assert.equal(said({ [which]: ['A', 'B', 'C', 'D'] }), `11/20 同步的股數，乘最近的股價（到 12/22 01:00；休市時是收盤價）。A、B、C 等 4 檔${tail}`);
  }
  assert.match(said({ behind: ['A'], uncoded: ['B'], unmarked: ['C'] }), /。A 還是舊的.*。B 沒有報價代號.*。C 停在報表那天的值/);
  assert.equal(said({ stockBy: 'old' }), '11/20 那次同步還沒有記下每一檔的股價，所以股價漲了，這裡暫時不會跟。按一次「IBKR 同步」就好。');
  assert.match(said({ stockBy: 'old', syncedAt: null }), /^上次同步還沒有記下/);
  assert.equal(said({ stockBy: 'unpriced' }), 'IBKR 的報表上，沒有一檔算得出市值，所以股價漲了，這裡不會跟。到 IBKR 的 Flex Query，看 Open Positions 有沒有勾 Mark Price 和 Currency、Account Information 有沒有勾 Currency，勾好再同步一次；都勾了還是這樣，就是那幾檔、或帳戶的基準幣別這裡不支援。');
  assert.equal(said({ stockBy: 'empty' }), 'IBKR 的報表上已經沒有股票。');
});
