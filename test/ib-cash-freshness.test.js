// 銀行帳戶頁 IB 現金帳戶那行「由「IB同步」更新（YYYY-MM-DD）」的日期從哪裡來，用真的 `syncIb` 釘住。
//
// William 2026-12-17 要的規則：IBKR 沒給現金報表就不換日期，等下次同步真的拿到數字再換。
// 所以日期寫在每個帳戶自己的 `balanceAsOf`（`balanceSource: 'ib'`），只有報表**決定了**那個帳戶餘額的路才寫；
// 不拿 `settings.ib.lastSync`：#454 r1 量到它每次同步結束都會前進，現金報表缺的時候也一樣
// ——拿它當「由 IB 同步更新」的日期，就是拿沒動過的舊餘額冒充當天的數字。
//
// 每一題自己種帳戶、自己種一個本題專屬的舊日期（鐵則 9③），再跑一次同步：
// 會寫的路斷言日期換成今天，不寫的路斷言那個舊日期原封不動，並另外斷言這次同步真的跑完（lastSync 前進）。
// 本支不守：那行字長什麼樣（test/bank-accounts-asof-ui.test.js）、帳戶表單改 IB 帳戶時蓋手動章（test/manual-balance-date.test.js）。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TEST_STORE = join(tmpdir(), `finance-ib-cash-fresh-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { syncIb } = await import('../lib/services/ib-sync.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const { balanceAsOfNote } = await import('../public/modules/accounts-model.js');

after(() => {
  for (const suffix of ['', '-wal', '-shm', '.bak', '.pre-ledger-migration.bak']) {
    try { rmSync(TEST_STORE + suffix); } catch { /* 沒有就算了 */ }
  }
});

const OLD_SYNC = '2026-01-01T00:00:00.000Z';

/** 電腦當下的當地日（跟 lib/today-record.js nowLocal 同一個算法；考題自己算，不借實作那一支） */
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** 一份「有持倉、但**沒有** Cash Report」的合成解析結果——IBKR 實際會出的形狀之一。 */
const FEED_WITHOUT_CASH = Object.freeze({
  positions: [],
  trades: [],
  rawTrades: [],
  cashByCurrency: {},
  hasCashReport: false,
  hasCashDetail: false,
  baseCurrency: 'USD',
});

/** 種帳戶＋把 lastSync 撥回舊值，跑一次同步，回傳同步後的帳戶表與 lastSync。
 *  ⚠️ 斷言 lastSync 前進＝這次同步真的走到寫檔那一步（「日期沒動」才不會只是同步整個沒跑）。 */
async function syncWith(accounts, feed) {
  const db = await getDb();
  db.accounts = accounts.map(a => ({ type: 'cash', class: '現金', ...a }));
  db.settings = { ...(db.settings || {}), ib: { ...(db.settings?.ib || {}), lastSync: OLD_SYNC } };
  await saveDb(db);
  const before = localToday();
  const result = await syncIb(/** @type {any} */ (async () => feed));
  const after1 = await getDb();
  assert.notEqual(after1.settings.ib.lastSync, OLD_SYNC, '前提：這次同步真的跑完、寫回了資料庫');
  const byId = Object.fromEntries((after1.accounts || []).map(a => [a.id, a]));
  return { byId, result, today: [before, localToday()] };
}

/** 斷言這個帳戶這次被同步蓋上今天（跨午夜時兩天都算） */
function assertStampedToday(acc, today, label) {
  assert.ok(today.includes(acc.balanceAsOf), `★${label}：日期要換成今天（實際 ${acc.balanceAsOf}）`);
  assert.equal(acc.balanceSource, 'ib', `★${label}：來源要標成 IB 同步`);
}

test('沒拿到現金報表：餘額、日期、來源都不動（lastSync 照樣前進，所以日期不可以拿它）', async () => {
  const { byId } = await syncWith([
    { id: 'usd', name: 'IBKR 美元現金', currency: 'USD', ibCashCur: 'USD', balance: 1000,
      balanceAsOf: '2026-01-02', balanceSource: 'ib' },
    { id: 'gbp', name: 'IBKR 英鎊現金', currency: 'GBP', ibCashCur: 'GBP', balance: 300,
      balanceAsOf: '2026-01-03', balanceSource: 'manual' },
  ], FEED_WITHOUT_CASH);
  assert.equal(byId.usd.balance, 1000, '★沒有現金報表就不猜餘額（ib-sync 的保守路線）');
  assert.equal(byId.usd.balanceAsOf, '2026-01-02', '★日期停在上次真的更新的那天');
  assert.equal(byId.usd.balanceSource, 'ib');
  assert.equal(balanceAsOfNote(byId.usd).text, '由「IB同步」更新（2026-01-02）');
  assert.equal(byId.gbp.balanceAsOf, '2026-01-03', '★手動改過的那一筆也不動');
  assert.equal(byId.gbp.balanceSource, 'manual', '★沒拿到數字就不可以把手動的講成同步來的');
});

test('原本沒有日期：缺現金報表時同步完仍沒有日期，拿到這個幣別的數字才有（#780 r1#1）', async () => {
  // 說明窗講「要等同步拿到它的現金數字才會出現日期」的依據：這個欄位寫入以前就建好的 IB 帳戶沒有日期與來源，
  // 缺報表的同步不可以替它編一個日期；對照組證明同一個帳戶拿到數字就會有。
  const seed = [{ id: 'usd', name: 'IBKR 美元現金', currency: 'USD', ibCashCur: 'USD', balance: 1234 }];
  const missing = await syncWith(seed, FEED_WITHOUT_CASH);
  assert.equal(missing.byId.usd.balance, 1234, '前提：沒有現金報表，餘額沿用');
  assert.equal(missing.byId.usd.balanceAsOf, undefined, '★缺報表的同步不可以替它補上日期');
  assert.equal(missing.byId.usd.balanceSource, undefined, '★也不可以標成 IB 同步來的');
  assert.equal(balanceAsOfNote(missing.byId.usd).text, 'IB 現金帳戶（尚無更新日期）', '★畫面仍只講身分');
  const got = await syncWith(seed, { ...FEED_WITHOUT_CASH, hasCashReport: true, hasCashDetail: true, cashByCurrency: { USD: 1300 } });
  assertStampedToday(got.byId.usd, got.today, '對照組：拿到數字');
  assert.ok(got.today.map(d => `由「IB同步」更新（${d}）`).includes(balanceAsOfNote(got.byId.usd).text), '對照組：畫面出現日期');
});

test('拿到這個幣別的現金數字：餘額、日期、來源一起換', async () => {
  const { byId, today } = await syncWith([
    { id: 'usd', name: 'IBKR 美元現金', currency: 'USD', ibCashCur: 'USD', balance: 1000,
      balanceAsOf: '2026-01-04', balanceSource: 'manual' },
  ], { ...FEED_WITHOUT_CASH, hasCashReport: true, hasCashDetail: true, cashByCurrency: { USD: 2500 } });
  assert.equal(byId.usd.balance, 2500, '前提：有現金報表就真的更新了餘額');
  assertStampedToday(byId.usd, today, '有明細的幣別');
});

test('明細完整卻沒列出的幣別＝報表說是 0：歸零並換日期，本來就是 0 的也換', async () => {
  const { byId, result, today } = await syncWith([
    { id: 'usd', name: 'IBKR 美元現金', currency: 'USD', ibCashCur: 'USD', balance: 1000, balanceAsOf: '2026-01-05', balanceSource: 'ib' },
    { id: 'gbp', name: 'IBKR 英鎊現金', currency: 'GBP', ibCashCur: 'GBP', balance: 300, balanceAsOf: '2026-01-05', balanceSource: 'ib' },
    { id: 'jpy', name: 'IBKR 日圓現金', currency: 'JPY', ibCashCur: 'JPY', balance: 0, balanceAsOf: '2026-01-05', balanceSource: 'ib' },
  ], { ...FEED_WITHOUT_CASH, hasCashReport: true, hasCashDetail: true, cashByCurrency: { USD: 2500 } });
  assert.equal(byId.gbp.balance, 0, '前提：沒列出的幣別被歸零');
  assert.equal(result.cashZeroed, 1, '前提：歸零的計數只算原本不是 0 的那一筆');
  assertStampedToday(byId.gbp, today, '被歸零的幣別');
  assertStampedToday(byId.jpy, today, '本來就是 0、這次報表確認還是 0 的幣別');
});

test('明細不完整：讀到的幣別換日期，沒讀到的餘額與日期都不動', async () => {
  const { byId, today } = await syncWith([
    { id: 'usd', name: 'IBKR 美元現金', currency: 'USD', ibCashCur: 'USD', balance: 1000, balanceAsOf: '2026-01-06', balanceSource: 'ib' },
    { id: 'gbp', name: 'IBKR 英鎊現金', currency: 'GBP', ibCashCur: 'GBP', balance: 300, balanceAsOf: '2026-01-06', balanceSource: 'ib' },
  ], { ...FEED_WITHOUT_CASH, hasCashReport: true, hasCashDetail: true, cashDetailIncomplete: true, cashByCurrency: { USD: 2500 } });
  assertStampedToday(byId.usd, today, '讀到的幣別');
  assert.equal(byId.gbp.balance, 300, '前提：沒讀到的幣別沿用舊餘額');
  assert.equal(byId.gbp.balanceAsOf, '2026-01-06', '★沒讀到的幣別日期不動');
});

test('只有基準幣別彙總：基準幣別與折疊歸零的其他幣別都換日期', async () => {
  const { byId, today } = await syncWith([
    { id: 'usd', name: 'IBKR 美元現金', currency: 'USD', ibCashCur: 'USD', balance: 1000, balanceAsOf: '2026-01-07', balanceSource: 'ib' },
    { id: 'gbp', name: 'IBKR 英鎊現金', currency: 'GBP', ibCashCur: 'GBP', balance: 300, balanceAsOf: '2026-01-07', balanceSource: 'ib' },
  ], { ...FEED_WITHOUT_CASH, hasCashReport: true, hasCashDetail: false, baseCurrency: 'USD', baseSummaryCash: 4000 });
  assert.equal(byId.usd.balance, 4000, '前提：彙總入帳');
  assert.equal(byId.gbp.balance, 0, '前提：其他幣別折疊歸零');
  assertStampedToday(byId.usd, today, '基準幣別');
  assertStampedToday(byId.gbp, today, '折疊歸零的幣別');
});

test('彙總路沿用舊值的幾種（基準幣別不支援、彙總金額缺、判定不了基準幣別）：日期都不動', async () => {
  const feeds = {
    '基準幣別不支援': { baseCurrency: 'EUR', baseSummaryCash: 4000 },
    '彙總金額缺': { baseCurrency: 'USD', baseSummaryCash: undefined },
    '判定不了基準幣別': { baseCurrency: '', baseSummaryCash: 4000 },
  };
  for (const [label, extra] of Object.entries(feeds)) {
    const { byId } = await syncWith([
      { id: 'usd', name: 'IBKR 美元現金', currency: 'USD', ibCashCur: 'USD', balance: 1000, balanceAsOf: '2026-01-08', balanceSource: 'ib' },
    ], { ...FEED_WITHOUT_CASH, hasCashReport: true, hasCashDetail: false, ...extra });
    assert.equal(byId.usd.balance, 1000, `前提（${label}）：餘額沿用舊值`);
    assert.equal(byId.usd.balanceAsOf, '2026-01-08', `★${label}：日期不動`);
  }
});
