// 續費日自動推進（使用者定 2026-07-26）＋過期提醒不再有 30 天下限。
//
// 病根：nextCharge 是使用者手填的固定日期、不會自己走；日期一過那筆就從「未來 30 天」的續費時間線
// 消失（使用者實際資料 26 筆訂閱裡有 5 筆卡在過去）。
// 這裡鎖三件會出錯的事：
//   ①該推的推、**不該推的一筆都不能動**（尤其「使用者手動輸入停用日」＝使用者明確要求的例外）
//   ②**推日期不可以改到任何金額**——攤提看的是 since/endsOn/amount/cycle，跟 nextCharge 無關
//   ③1/31 這種月底日不可以一路縮成 28 號（每期都要從原始日期重算）
// 隔離：STORE_FILE 指向 os 暫存檔（同 server.test.js 規矩），絕不碰真實 data/。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { addMonthsToDate, rolledNextCharge, chargeAnchorDay, costForMonth } from '../public/modules/subscriptions-model.js';

const TEST_STORE = join(tmpdir(), `finance-autoroll-${process.pid}.db`);
process.env.STORE_FILE = TEST_STORE;

const { getDb, saveDb } = await import('../lib/repo.js');
const { rollDueSubscriptions } = await import('../lib/services/subscriptions.js');
const { nowLocal, takeSnapshotIfDue } = await import('../lib/services/snapshot.js');
const { buildSummary } = await import('../lib/derive.js');

after(() => {
  for (const suf of ['', '.bak', '.pre-ledger-migration.bak', '-wal', '-shm', '.json']) { try { rmSync(TEST_STORE + suf); } catch { /* 可能不存在 */ } }
});

const TODAY = '2026-07-26';

test('addMonthsToDate：月底收到當月最後一天，不溢位到下個月', () => {
  assert.equal(addMonthsToDate('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsToDate('2028-01-31', 1), '2028-02-29');   // 閏年
  assert.equal(addMonthsToDate('2026-01-15', 12), '2027-01-15');
  assert.equal(addMonthsToDate('2026-12-05', 1), '2027-01-05');   // 跨年
  assert.equal(addMonthsToDate('', 1), '');
  assert.equal(addMonthsToDate('壞資料', 1), '');
});

test('rolledNextCharge：該推的推到「第一個未來日期」，一次補到位', () => {
  assert.equal(rolledNextCharge({ cycle: 'monthly', nextCharge: '2026-07-05' }, TODAY), '2026-08-05');
  assert.equal(rolledNextCharge({ cycle: 'monthly', nextCharge: '2026-02-05' }, TODAY), '2026-08-05', '逾期五期也只推到下一個未來日，不補記過去每一期');
  assert.equal(rolledNextCharge({ cycle: 'yearly', nextCharge: '2025-07-05' }, TODAY), '2027-07-05');
  assert.equal(rolledNextCharge({ cycle: 'quarterly', nextCharge: '2026-05-20' }, TODAY), '2026-08-20');
  // 半年繳 1/20：+6 月＝7/20，仍早於今天(7/26) → 必須再推一期到 2027-01-20（不可停在還是過去的日期）
  assert.equal(rolledNextCharge({ cycle: 'semiannual', nextCharge: '2026-01-20' }, TODAY), '2027-01-20');
});

test('rolledNextCharge：月底錨定——每期從原始日期重算，1/31 不會一路縮成 28 號', () => {
  // 1/31 月繳、今天 4/10 → 4/30（若拿收月底後的 2/28 再加，會變成 4/28＝錯）
  assert.equal(rolledNextCharge({ cycle: 'monthly', nextCharge: '2026-01-31' }, '2026-04-10'), '2026-04-30');
  // 再跑一次（新日期已是未來）＝不動
  assert.equal(rolledNextCharge({ cycle: 'monthly', nextCharge: '2026-04-30' }, '2026-04-10'), null);
  // 推過月底後回到 31 天的月份要還原成 31 號
  assert.equal(rolledNextCharge({ cycle: 'monthly', nextCharge: '2026-01-31' }, '2026-03-05'), '2026-03-31');
});

test('rolledNextCharge：不該推的一筆都不能動', () => {
  const cases = [
    [{ cycle: 'monthly', nextCharge: '2026-08-05' }, '還沒到期'],
    [{ cycle: 'monthly', nextCharge: TODAY }, '今天要扣＝維持顯示「今天」'],
    [{ cycle: 'lifetime', nextCharge: '2026-07-05' }, '終身訂閱沒有續費'],
    [{ cycle: 'monthly', nextCharge: '2026-07-05', endsOn: '2026-09-01' }, '使用者手動輸入停用日（使用者指定的例外）'],
    [{ cycle: 'monthly', nextCharge: '2026-07-05', status: 'ending' }, '標成即將停用'],
    [{ cycle: 'monthly', nextCharge: '2026-07-05', status: 'ended' }, '已結束'],
    [{ cycle: 'monthly', nextCharge: '2026-07-05', active: false }, '已停用'],
    [{ cycle: 'monthly', nextCharge: '' }, '沒填續費日'],
    [{ cycle: 'monthly', nextCharge: '2026/07/05' }, '格式不合＝不猜'],
    [{ cycle: 'monthly' }, '缺欄位'],
    [null, '空物件'],
  ];
  for (const [sub, why] of cases) assert.equal(rolledNextCharge(sub, TODAY), null, String(why));
});

test('自動推進（服務層）：只動續費日、金額一分不變、沒得推就不寫檔', async () => {
  const db = await getDb();
  db.subscriptions = [
    { id: 's1', name: '月繳過期', cycle: 'monthly', amount: 390, since: '2026-01', nextCharge: '2026-07-05', category: '工作' },
    { id: 's2', name: '有停用日', cycle: 'monthly', amount: 200, since: '2026-01', nextCharge: '2026-07-05', endsOn: '2026-09-01', status: 'ending', category: '工作' },
    { id: 's3', name: '未來', cycle: 'monthly', amount: 100, since: '2026-01', nextCharge: '2026-08-20', category: '工作' },
    { id: 's4', name: '終身', cycle: 'lifetime', amount: 3000, since: '2026-01', nextCharge: '2026-07-05', category: '工作' },
  ];
  delete db.settings.subsLastRolledAt;
  await saveDb(db);
  // 推之前先記下每一筆的每月攤提（推日期不可以改到任何一個月的錢）
  const before = db.subscriptions.map(s => ['2026-06', '2026-07', '2026-08'].map(m => costForMonth(s, m)));
  const cardBefore = buildSummary(await getDb()).subscriptions.monthly;   // ⚠️ 真欄位在 summary.subscriptions.monthly（寫錯名字會變 undefined===undefined 的假斷言）

  const t0 = Date.now();
  const r = await rollDueSubscriptions(TODAY);
  const t1 = Date.now();
  assert.deepEqual(r.rolled, [{ id: 's1', name: '月繳過期', from: '2026-07-05', to: '2026-08-05' }],
    '只有 s1 該推；有停用日／未來／終身都不可被動到');
  const after = (await getDb()).subscriptions;
  assert.equal(after.find(s => s.id === 's1').nextCharge, '2026-08-05');
  assert.equal(after.find(s => s.id === 's2').nextCharge, '2026-07-05', '使用者手動輸入停用日的那筆維持原樣');
  assert.equal(after.find(s => s.id === 's3').nextCharge, '2026-08-20');
  assert.equal(after.find(s => s.id === 's4').nextCharge, '2026-07-05');
  // ⚠️ 金額不變（本考題的重點）
  assert.deepEqual(after.map(s => ['2026-06', '2026-07', '2026-08'].map(m => costForMonth(s, m))), before,
    '推續費日不可改動任何一個月的攤提金額');
  assert.ok(cardBefore > 0, '前置條件：這批合成訂閱本月確實有金額（否則下一行是空斷言）');
  assert.equal(buildSummary(await getDb()).subscriptions.monthly, cardBefore, '總覽的訂閱月費也不可變');
  // 記下「上次真的推進」的時間（#653 留言 5905965930「開始記錄」）：ISO 時間、跟這次推進同一次寫檔
  const stamp = (await getDb()).settings?.subsLastRolledAt;
  assert.ok(typeof stamp === 'string' && Date.parse(stamp) >= t0 && Date.parse(stamp) <= t1,
    `真的推了就要記**這一次**的 ISO 時間（實得 ${stamp}；要落在 ${new Date(t0).toISOString()}〜${new Date(t1).toISOString()}）`);
  // 冪等：再跑一次沒有任何一筆要推。「時間不動」比對一個不可能是現在的值，不靠兩次呼叫之間時鐘有沒有走
  const SENTINEL = '2000-01-01T00:00:00.000Z';
  { const d = await getDb(); d.settings.subsLastRolledAt = SENTINEL; await saveDb(d); }
  assert.deepEqual((await rollDueSubscriptions(TODAY)).rolled, [], '推完再跑＝零變動（每次開 app 都會跑）');
  assert.equal((await getDb()).settings?.subsLastRolledAt, SENTINEL, '沒推任何一筆＝時間不動');
});

test('打開 App 記下今天的那一步會順便推，說得出推了哪一筆', async () => {
  const db = await getDb();
  db.subscriptions = [{ id: 'o1', name: '過期', cycle: 'monthly', amount: 70, since: '2020-01', nextCharge: '2020-01-07', category: '工作' }];
  await saveDb(db);
  const { subsRolled } = await takeSnapshotIfDue();
  assert.deepEqual(subsRolled?.map(each => [each.id, each.from]), [['o1', '2020-01-07']]);
  assert.ok((await getDb()).subscriptions[0].nextCharge >= nowLocal().date);
});

test('名稱讀不出來的訂閱（備份裡存成物件）、或存成清單的，照樣推到下一期，也不擋別筆', async () => {
  const db = await getDb();
  db.subscriptions = [JSON.parse('{"toString":null}'), ['影音'], '別筆'].map((name, i) => ({ id: `s${i}`, name, amount: 100, cycle: 'monthly', status: 'active', active: true, nextCharge: '2026-07-05' }));
  await saveDb(db);
  assert.deepEqual((await rollDueSubscriptions(TODAY)).rolled, ['', '影音', '別筆'].map((name, i) => ({ id: `s${i}`, name, from: '2026-07-05', to: '2026-08-05' })));
  assert.deepEqual((await getDb()).subscriptions.map(s => s.nextCharge), Array(3).fill('2026-08-05'));
});

test('電腦日期比紀錄還早：打開 App 時續費日也不推，照錯的日子推會停在不對的日期', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const db = await getDb();
  db.subscriptions = [{ id: 'o2', name: '過期', cycle: 'monthly', amount: 70, since: '2020-01', nextCharge: '2020-01-07', category: '工作' }];
  await saveDb(db);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() - 7 * 86_400_000 });
  const { skipped, subsRolled } = await takeSnapshotIfDue();
  assert.ok(skipped, '前置條件：真的被當成日期倒退');
  assert.deepEqual([subsRolled, (await getDb()).subscriptions[0].nextCharge], [undefined, '2020-01-07']);
});

test('過期提醒沒有 30 天下限（使用者要求補漏洞 2026-07-26）', async () => {
  const db = await getDb();
  // 自動推進「這次沒跑到」的情境（電腦時鐘倒退時整段每日維護會被略過；或使用者手動填了過去的日期後沒再開 app）
  // ——這正是提醒要當安全網的時候：**不呼叫 rollDueSubscriptions**，直接看提醒牆。
  db.subscriptions = [{ id: 'x2', name: '過期很久', cycle: 'monthly', amount: 100, since: '2026-01', nextCharge: '2026-01-05', category: '工作' }];
  await saveDb(db);
  const overdue = buildSummary(await getDb()).reminders.filter(r => /續費日已過/.test(r.title));
  assert.equal(overdue.length, 1);
  assert.match(overdue[0].title, /過期很久/);
  assert.equal(overdue[0].level, 'warn');
  // 舊行為（只提醒 30 天內）會讓這筆完全消失——時間線只畫未來 30 天、提醒又不提＝愈久愈安靜
  assert.ok(Number(/已過 (\d+) 天/.exec(overdue[0].title)?.[1]) > 30, '過期超過 30 天仍然提醒');
});

test('月底錨點：連續兩次維護（跨月分開跑）不可一路縮到 28 號（Codex 複審 2026-07-26）', async () => {
  // 病根：只留得下收月底後的結果 → 1/31 推成 2/28，下個月再推就從 28 起算變 3/28。
  const db = await getDb();
  db.subscriptions = [{ id: 'a1', name: '月底扣款', cycle: 'monthly', amount: 100, since: '2026-01', nextCharge: '2026-01-31', category: '工作' }];
  await saveDb(db);
  await rollDueSubscriptions('2026-02-05');    // 第一次開 app（二月）
  const after1 = (await getDb()).subscriptions[0];
  assert.equal(after1.nextCharge, '2026-02-28', '二月沒有 31 號 → 收到當月最後一天');
  assert.equal(after1.chargeAnchorDay, 31, '原本的號數要留著，否則下個月回不去 31');
  await rollDueSubscriptions('2026-03-05');    // 下個月再開一次
  assert.equal((await getDb()).subscriptions[0].nextCharge, '2026-03-31', '三月有 31 號 → 必須回到 31（不是 3/28）');
  await rollDueSubscriptions('2026-04-05');
  assert.equal((await getDb()).subscriptions[0].nextCharge, '2026-04-30', '四月只有 30 天 → 收到 30，錨點仍是 31');
  assert.equal((await getDb()).subscriptions[0].chargeAnchorDay, 31);
});

test('月底錨點：閏年 2/29 與「使用者自己改過日期」', async () => {
  const db = await getDb();
  db.subscriptions = [{ id: 'b1', name: '閏年', cycle: 'monthly', amount: 100, since: '2026-01', nextCharge: '2028-01-31', chargeAnchorDay: 31, category: '工作' }];
  await saveDb(db);
  await rollDueSubscriptions('2028-02-05');
  assert.equal((await getDb()).subscriptions[0].nextCharge, '2028-02-29', '2028 是閏年 → 29 號');
  // 使用者把日期改成 15 號（舊錨點 31 不可復活）
  const db2 = await getDb();
  db2.subscriptions[0].nextCharge = '2028-02-15';
  await saveDb(db2);
  assert.equal(chargeAnchorDay((await getDb()).subscriptions[0]), 15, '對不上舊錨點＝使用者改過，改用新號數');
  await rollDueSubscriptions('2028-03-10');   // 今天 3/10：2/15 已過 → 推到 3/15（而不是回到月底）
  assert.equal((await getDb()).subscriptions[0].nextCharge, '2028-03-15', '照使用者改的 15 號走');
  assert.equal((await getDb()).subscriptions[0].chargeAnchorDay, 15, '錨點也要換成使用者改的號數');
});

test('只動續費日與錨點：整筆物件的其他欄位一字不變（Codex 複審建議的加嚴版）', async () => {
  const db = await getDb();
  const base = { id: 'c1', name: '完整欄位', cycle: 'monthly', amount: 390, since: '2026-01', nextCharge: '2026-07-05',
    category: '工作', card: 'c-1', email: 'x@example.com', status: 'active', active: true, order: 3, considerCancel: false };
  db.subscriptions = [{ ...base }];
  await saveDb(db);
  await rollDueSubscriptions(TODAY);
  const after = (await getDb()).subscriptions[0];
  const { nextCharge, chargeAnchorDay: anchor, ...rest } = after;
  const baseRest = { ...base };
  delete baseRest.nextCharge;
  assert.deepEqual(rest, baseRest, '除了續費日與錨點，其餘欄位（含金額、週期、卡片、信箱、排序）必須一字不變');
  assert.equal(nextCharge, '2026-08-05');
  assert.equal(anchor, 5);
});
