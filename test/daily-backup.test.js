// 每日滾動備份（階段四 A）考題。裁決指定五條（docs/system-optimization-plan.md:43）：
// ①同日不重複建立 ②超過 30 份正確清理（計畫寫的是 30 天；改成數份數的裁示見 lib/services/backup.js 的 KEEP_COPIES）③備份失敗不影響正式庫 ④備份檔可重新開啟 ⑤清理失敗不誤刪正式檔。
// 另加：失敗累積 failStreak／成功歸零／失敗不寫 lastBackupDate（今天才會重試）／檔名樣式牆。
// STORE_FILE 指向暫存 SQLite，絕不碰真實資料。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fs, { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync, chmodSync, symlinkSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const DIR = mkdtempSync(join(tmpdir(), 'finance-daily-backup-'));
const TEST_STORE = join(DIR, 'store.db');
process.env.STORE_FILE = TEST_STORE;

const store = await import('../lib/store.js');
const { getDb, saveDb } = await import('../lib/repo.js');
const { sanitizeSettings } = await import('../lib/schema.js');
const { dailyBackupIfDue, pruneOldBackups, listBackupDates, backupDirPath, backupFileName, KEEP_COPIES } = await import('../lib/services/backup.js');

const BDIR = backupDirPath();

after(() => { try { chmodSync(BDIR, 0o755); } catch { /* 可能不存在 */ } rmSync(DIR, { recursive: true, force: true }); });

/** 重設乾淨 db＋清空備份資料夾。 */
async function reset() {
  const db = store.emptyDb();
  db.transactions = [{ id: 't1', date: '2026-07-01', type: 'expense', category: '飲食', subcategory: '餐廳', amount: 100, note: '考題資料', account: '卡A', ledger: 'card', source: 'stmt', stmtRef: 'c1|2026-07-01|100|考題資料' }];
  store.save(db);
  try { chmodSync(BDIR, 0o755); } catch { /* 尚未建立 */ }
  rmSync(BDIR, { recursive: true, force: true });
  const fresh = await getDb();
  delete (/** @type {any} */ (fresh.settings).lastBackupDate);
  fresh.settings = { ...fresh.settings, backupFailStreak: 0, backupLastError: '' };
  await saveDb(fresh);
}

test('裁決①：同日第二次呼叫不重複建立（lastBackupDate＋檔案都在＝跳過）', async () => {
  await reset();
  const r1 = await dailyBackupIfDue('2026-07-27');
  assert.equal(r1.created, true);
  assert.ok(existsSync(join(BDIR, backupFileName('2026-07-27'))));
  const r2 = await dailyBackupIfDue('2026-07-27');
  assert.equal(r2.ran, false, '同日第二次＝什麼都不做');
  assert.equal(readdirSync(BDIR).filter(n => n.startsWith('store-')).length, 1, '只有一顆');
});

test('裁決①補：記過日期但備份檔被手動刪掉 → 補做（不因記錄還在就永遠不補）', async () => {
  await reset();
  await dailyBackupIfDue('2026-07-27');
  rmSync(join(BDIR, backupFileName('2026-07-27')));
  const r = await dailyBackupIfDue('2026-07-27');
  assert.equal(r.created, true, '檔案不在就補一顆');
});

/** 那一天的每一份備份裡寫著什麼，照先後排。 @param {string} date */
const kept = (date) => listFiles(date).map((name) => {
  const d = new DatabaseSync(join(BDIR, name), { readOnly: true });
  try { return JSON.parse(/** @type {any} */ (d.prepare("SELECT data FROM kv WHERE key='transactions'").get()).data)[0].note; } finally { d.close(); }
});
const listFiles = (/** @type {string} */ date) => readdirSync(BDIR).filter((name) => name.startsWith(`store-${date}`)).sort((x, y) => x.length - y.length || x.localeCompare(y));
const write = async (/** @type {string} */ note) => { const db = await getDb(); db.transactions[0].note = note; await saveDb(db); };

test('裁決①補：電腦日期調過（往回，或跑到前面、調回來又備份過），那一天的檔案已經在了：另外存一份，原來的不動；真的到了那一天，當天的帳本也有一份', async () => {
  await reset();
  for (const [date, note] of [
    ['2026-07-27', '27 號早上'], ['2026-07-28', '28 號早上'], ['2026-07-27', '28 號中午，日期調回昨天'], ['2026-07-28', '28 號下午，調回來'],
    ['2026-07-29', '28 號晚上，日期跑到明天'], ['2026-07-28', '28 號深夜，又調回來'], ['2026-07-29', '真的 29 號早上'],
  ]) {
    await write(note);
    assert.deepEqual([(await dailyBackupIfDue(date)).created, (await dailyBackupIfDue(date)).ran], [true, false], note);
  }
  assert.deepEqual(kept('2026-07-27'), ['27 號早上', '28 號中午，日期調回昨天']);
  assert.deepEqual(kept('2026-07-28'), ['28 號早上', '28 號下午，調回來', '28 號深夜，又調回來']);
  assert.deepEqual(kept('2026-07-29'), ['28 號晚上，日期跑到明天', '真的 29 號早上']);
});

test('裁決①補：當天匯入過別的備份：匯入的內容也備份一份，匯入前的那一份還在', async () => {
  await reset();
  await write('匯入前');
  await dailyBackupIfDue('2026-07-28');
  const book = structuredClone(await getDb());
  book.transactions[0].note = '匯入的';
  book.settings = { ...store.emptyDb().settings, ...sanitizeSettings(book.settings, { allowIbSyncFields: true }) };   // 匯入的設定走這一支（lib/routes/core.js 的 /api/import）
  await saveDb(book);
  assert.equal((await dailyBackupIfDue('2026-07-28')).created, true);
  assert.deepEqual(kept('2026-07-28'), ['匯入前', '匯入的']);
});

/** 2026-06-01 起的第幾天。 @param {number} n */
const day = n => new Date(Date.UTC(2026, 5, n)).toISOString().slice(0, 10);
/** 從第 `from` 天到第 `to` 天，每 `step` 天一份。 @param {number} from @param {number} to @param {number} [step] */
const days = (from, to, step = 1) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => day(from + i * step));

test('裁決②：留日期最新的 30 份，更早的才清；很久才開、日期跳到明年、日期調回來都一樣', () => {
  assert.equal(KEEP_COPIES, 30);
  for (const [note, had, today, gone] of /** @type {[string, string[], string, string[]][]} */ ([
    ['每天都開', days(1, 30), day(31), [day(1)]],
    ['隔 31 天才開', days(1, 30), day(61), [day(1)]],
    ['每週開一次，不到 30 份', days(1, 64, 7), day(71), []],
    ['加上今天剛好 30 份', days(1, 29), '2027-12-31', []],
    ['日期跳到明年', days(1, 30), '2027-12-31', [day(1)]],
    ['多出好幾份（以前沒清掉的）', days(1, 33), day(34), days(1, 4)],
    ['日期跳到明年備份過、調回來：明年那一份不清，也不占一份', [...days(1, 30), '2027-12-31'], day(31), [day(1)]],
    ['日期在明年走了一個月才調回來：調回來之後的都留著', [...days(1, 5), ...days(366, 396)], day(6), []],
  ])) {
    rmSync(BDIR, { recursive: true, force: true }); mkdirSync(BDIR, { recursive: true });
    for (const each of [...had, today]) writeFileSync(join(BDIR, backupFileName(each)), 'x');
    const out = pruneOldBackups(today);
    assert.deepEqual([out.pruned.sort(), out.failed], [gone.map(each => backupFileName(each)), []], note);
    assert.deepEqual(listBackupDates().sort(), [...had, today].filter(each => !gone.includes(each)).sort(), note);
    assert.deepEqual(pruneOldBackups(today).pruned, [], `${note}：再跑一次沒有可清的`);
  }
});

test('裁決②：同一天存了好幾個檔，算一份：一起留、一起清；不認得的檔一律不動', async () => {
  await reset();
  mkdirSync(BDIR, { recursive: true });
  const [first, , ...rest] = days(1, 30), more = (/** @type {string} */ each) => [2, 3, 10].map(nth => backupFileName(each, nth)), middle = more(day(15));
  for (const name of [...[first, ...rest].map(each => backupFileName(each)), ...more(first), ...middle]) writeFileSync(join(BDIR, name), 'old');
  const others = ['store.db', `${backupFileName(first)}.bak`, `store-${first}-自己留的.db`];   // 不合樣式＝不碰（⑤的另一半）
  for (const name of others) writeFileSync(join(BDIR, name), 'not-a-daily-backup');
  assert.deepEqual((await dailyBackupIfDue(day(31))).pruned, [], '29 天加今天，剛好 30 份：多出來的檔不算');
  const r = await dailyBackupIfDue(day(32));
  assert.equal(r.created, true);
  assert.deepEqual(r.pruned.sort(), [backupFileName(first), ...more(first)].sort());
  assert.deepEqual(readdirSync(BDIR).sort(), [...others, ...middle, ...[...rest, day(31), day(32)].map(each => backupFileName(each))].sort(), '不認得的檔名絕不刪');
});

test('裁決③＋失敗行為：備份失敗 → 正式庫不受影響、failStreak 累積、不寫 lastBackupDate（今天會重試）', async () => {
  await reset();
  // 讓 backups 這個路徑變成「檔案」→ 寫 backups/store-….db 必炸（ENOTDIR）＝穩定模擬失敗
  writeFileSync(BDIR, 'i-am-a-file-not-a-dir');
  const r1 = await dailyBackupIfDue('2026-07-27');
  assert.equal(r1.created, false);
  assert.equal(r1.failStreak, 1);
  assert.ok(r1.error, '失敗訊息要據實回報');
  const s1 = /** @type {any} */ ((await getDb()).settings);
  assert.equal(s1.lastBackupDate, undefined, '失敗絕不可寫 lastBackupDate——否則今天不會重試');
  assert.equal(s1.backupFailStreak, 1);
  // 連續失敗累積（畫面據此提高強度）
  const r2 = await dailyBackupIfDue('2026-07-27');
  assert.equal(r2.failStreak, 2);
  // 正式庫完好：讀回資料、能照常寫入
  const db = await getDb();
  assert.equal(db.transactions.length, 1, '正式庫資料完好');
  await saveDb(db);
  // 修好之後同一天就能成功，且 failStreak 歸零
  rmSync(BDIR);
  const r3 = await dailyBackupIfDue('2026-07-27');
  assert.equal(r3.created, true, '修好後同日重試成功');
  assert.equal(r3.failStreak, 0);
  assert.equal(/** @type {any} */ ((await getDb()).settings).backupFailStreak, 0, '成功歸零');
  assert.equal(/** @type {any} */ ((await getDb()).settings).lastBackupDate, '2026-07-27');
});

test('裁決④：備份檔可重新開啟＝真的 SQLite、kv 內容與正式庫一致', async () => {
  await reset();
  const r = await dailyBackupIfDue('2026-07-27');
  assert.equal(r.created, true);
  const d = new DatabaseSync(/** @type {string} */ (r.file), { readOnly: true });
  try {
    const row = /** @type {any} */ (d.prepare("SELECT data FROM kv WHERE key='transactions'").get());
    const txs = JSON.parse(row.data);
    assert.equal(txs.length, 1);
    assert.equal(txs[0].note, '考題資料');
    assert.equal(/** @type {any} */ (d.prepare('PRAGMA integrity_check').get()).integrity_check, 'ok');
  } finally { d.close(); }
});

test('裁決⑤：清理失敗不誤刪正式檔、也不影響今天剛建好的備份', async () => {
  await reset();
  mkdirSync(BDIR, { recursive: true });
  for (const each of days(1, 31)) writeFileSync(join(BDIR, backupFileName(each)), 'old');
  // 資料夾唯讀 → 最舊的那一份刪不掉；但今天的備份在 chmod 前已建好（先備份、後清理的順序）
  // ⚠️ 這裡直接測 pruneOldBackups 的失敗路徑（dailyBackupIfDue 的順序＝先 snapshotTo 再 prune，已由上面考題蓋住）
  chmodSync(BDIR, 0o555);
  const out = pruneOldBackups(day(31));
  chmodSync(BDIR, 0o755);
  assert.deepEqual(out.pruned, []);
  assert.deepEqual(out.failed, ['store-2026-06-01.db'], '刪不掉要據實回報、不可假裝清乾淨');
  assert.ok(existsSync(TEST_STORE), '正式庫完好');
  assert.ok(existsSync(join(BDIR, 'store-2026-06-01.db')), '刪不掉的檔還在（不會半刪）');
});

test('清理：太舊的那幾份裡，旁邊有 -wal 的（正在用，或還有沒有併回去的資料）、自己是連結的不清；查不出來的據實回報、不清', () => {
  rmSync(BDIR, { recursive: true, force: true }); mkdirSync(BDIR, { recursive: true });
  for (const each of days(1, 36)) writeFileSync(join(BDIR, backupFileName(each)), 'x');
  const [used, , unsure, link, ...gone] = days(1, 6).map(each => backupFileName(each));
  writeFileSync(join(BDIR, used + '-wal'), '');   // 沒有內容也算：資料庫開著、還沒存過東西時就是這樣
  rmSync(join(BDIR, link)); symlinkSync(used, join(BDIR, link));
  const real = fs.lstatSync;
  const faulty = (/** @type {any} */ p, /** @type {any[]} */ ...rest) => { if (p === join(BDIR, unsure + '-wal')) throw Object.assign(new Error('stand-in'), { code: 'EIO' }); return /** @type {any} */ (real)(p, ...rest); };
  fs.lstatSync = /** @type {any} */ (faulty); syncBuiltinESMExports();
  let out;
  try { out = pruneOldBackups(day(36)); } finally { fs.lstatSync = real; syncBuiltinESMExports(); }
  assert.deepEqual([out.pruned.sort(), out.failed], [[backupFileName(day(2)), ...gone], [unsure]]);
  assert.deepEqual(readdirSync(BDIR).sort(), [used, used + '-wal', unsure, link, ...days(7, 36).map(each => backupFileName(each))].sort());
});

test('壞日期不做也不記（不可拿壞字串當檔名）', async () => {
  await reset();
  for (const bad of ['', '2026/07/27', '2026-7-27', 'DROP TABLE', null, undefined]) {
    const r = await dailyBackupIfDue(/** @type {any} */ (bad));
    assert.equal(r.ran, false, `壞日期(${bad})不執行`);
  }
  assert.ok(!existsSync(BDIR) || readdirSync(BDIR).length === 0, '沒有任何檔案被建立');
});

test('listBackupDates：新到舊、只認每日備份樣式；同一天有兩份，那一天只列一次', async () => {
  await reset();
  mkdirSync(BDIR, { recursive: true });
  writeFileSync(join(BDIR, 'store-2026-07-20.db'), 'a');
  writeFileSync(join(BDIR, 'store-2026-07-25.db'), 'b');
  writeFileSync(join(BDIR, 'store-2026-07-25-2.db'), 'b');
  writeFileSync(join(BDIR, 'whatever.db'), 'c');
  assert.deepEqual(listBackupDates(), ['2026-07-25', '2026-07-20']);
});
