// 開庫前看資料檔狀況的那一支（lib/store-file-check.js）：直接問它，答案跟 SQLite、檔案系統自己說的比。
// 兩個入口有沒有真的用它、話說得對不對，由 test/start-store-file.test.js（start.command）與 test/store-binding.test.js（網頁）守。
// 每題都在新的暫存資料夾裡放假檔，不碰任何真實資料。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { realStoreFile, storeFileProblem } from '../lib/store-file-check.js';

const skipWin = { skip: process.platform === 'win32' };
const needsPermissions = { skip: process.platform === 'win32' || process.getuid?.() === 0 };

/** @param {import('node:test').TestContext} t */
function folder(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'finance-store-check-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 讓 fs 的某一支函式碰到指定的檔時丟指定的錯誤碼，跑完 work 就還原。
 * @template T @param {any} holder @param {string} name @param {string} path @param {string} code @param {() => T} work @returns {T} */
function withFault(holder, name, path, code, work) {
  const real = holder[name];
  const faulty = (/** @type {string} */ p, /** @type {any[]} */ ...rest) => {
    if (p === path) throw Object.assign(new Error('stand-in'), { code });
    return real(p, ...rest);
  };
  holder[name] = Object.assign(faulty, real);
  syncBuiltinESMExports();
  try { return work(); } finally { holder[name] = real; syncBuiltinESMExports(); }
}

test('真檔在哪裡：跟 SQLite 開同一個位置時自己說的一樣（相對與絕對的連結、兩層連結、走進目錄連結再回上一層、檔名最後是換行）', skipWin, (t) => {
  const dir = folder(t);
  fs.mkdirSync(join(dir, 'actual', 'child'), { recursive: true });
  fs.symlinkSync(join('actual', 'child'), join(dir, 'hop'));
  const ledger = (/** @type {string} */ name) => { const d = new DatabaseSync(join(dir, name)); d.exec('CREATE TABLE t (x)'); d.close(); return name; };
  const link = (/** @type {string} */ to, /** @type {string} */ name) => { fs.symlinkSync(to, join(dir, name)); return name; };
  const shapes = [
    ledger('plain.db'), ledger('帳 本.db'), ledger('actual/inner.db'), ledger('actual/main.db'),
    link('actual/inner.db', 'relative.db'), link(join(dir, 'actual/inner.db'), 'absolute.db'), link('relative.db', 'twice.db'),
    link('hop/../main.db', 'up.db'), link('up.db', 'up-twice.db'), link('hop/../../plain.db', 'up-up.db'), 'hop/../main.db',
    link(ledger('newline.db\n'), 'to-newline.db'),
  ];
  // 連結旁邊也有同名的檔時，用字面消掉 `..` 會走到它那裡去。
  ledger('main.db');
  for (const shape of shapes) {
    const path = `${dir}/${shape}`;   // 不可以用 join 組：它會先把 `..` 消掉
    const d = new DatabaseSync(path);
    const said = /** @type {any} */ (d.prepare('PRAGMA database_list').get()).file;
    d.close();
    assert.equal(realStoreFile(path), said, JSON.stringify(shape));
  }
  assert.notEqual(realStoreFile(`${dir}/up.db`), join(dir, 'main.db'), '前提：旁邊同名的那一個是另一個檔');
});

test('真檔解不到底時：一層一層走，回走得到的最後一段；路徑裡的 `..` 不自己消掉，連結繞圈也停得下來', needsPermissions, (t) => {
  const dir = folder(t);
  const locked = join(dir, 'locked');
  fs.mkdirSync(join(locked, 'child'), { recursive: true });
  fs.writeFileSync(join(locked, 'store.db'), 'fake-ledger');
  fs.symlinkSync(join('locked', 'store.db'), join(dir, 'once.db'));
  fs.symlinkSync('once.db', join(dir, 'twice.db'));
  fs.symlinkSync('locked/child/../store.db', join(dir, 'up.db'));
  fs.symlinkSync('b.db', join(dir, 'a.db'));
  fs.symlinkSync('a.db', join(dir, 'b.db'));
  fs.chmodSync(locked, 0o600);
  try {
    for (const name of ['locked/store.db', 'once.db', 'twice.db']) assert.equal(realStoreFile(join(dir, name)), join(locked, 'store.db'), name);
    assert.equal(realStoreFile(join(dir, 'up.db')), `${dir}/locked/child/../store.db`, '進不去，就不知道 `..` 會回到哪裡');
  } finally { fs.chmodSync(locked, 0o700); }
  assert.ok([join(dir, 'a.db'), join(dir, 'b.db')].includes(realStoreFile(join(dir, 'a.db'))));
});

test('相對位置：印得出完整的位置', needsPermissions, (t) => {
  const dir = folder(t);
  const before = process.cwd();
  fs.mkdirSync(join(dir, 'locked', 'child'), { recursive: true });
  fs.chmodSync(join(dir, 'locked'), 0o600);
  process.chdir(dir);
  // 後面那一個連所在的資料夾都解不出來，要靠程式自己補成完整的位置
  try { for (const name of ['locked/store.db', 'locked/child/store.db']) assert.equal(realStoreFile(name), join(dir, name)); } finally { process.chdir(before); fs.chmodSync(join(dir, 'locked'), 0o700); }
});

test('分得出三件事：那裡沒有這個檔、進不去看不到、查不出來', needsPermissions, (t) => {
  const dir = folder(t);
  const file = join(dir, 'ledger', 'store.db');
  fs.mkdirSync(join(dir, 'ledger'));
  fs.writeFileSync(file, 'fake-ledger');
  fs.symlinkSync('b.db', join(dir, 'a.db'));
  fs.symlinkSync('a.db', join(dir, 'b.db'));
  assert.equal(storeFileProblem(file), null, '對照：沒有問題');
  const missing = { ENOENT: join(dir, 'nowhere.db'), ENOTDIR: file + '/', ENAMETOOLONG: join(dir, 'x'.repeat(300)), ELOOP: join(dir, 'a.db') };
  for (const [code, path] of Object.entries(missing)) {
    assert.throws(() => fs.statSync(path), { code }, '前提：系統真的回這個碼');
    assert.deepEqual(storeFileProblem(path), { kind: 'missing', at: path }, code);
  }
  fs.chmodSync(join(dir, 'ledger'), 0o600);
  try { assert.deepEqual(storeFileProblem(file), { kind: 'folder', at: file }); } finally { fs.chmodSync(join(dir, 'ledger'), 0o700); }
  assert.deepEqual(withFault(fs, 'statSync', file, 'EPERM', () => storeFileProblem(file)), { kind: 'folder', at: file });
  assert.deepEqual(withFault(fs, 'statSync', file, 'EIO', () => storeFileProblem(file)), { kind: 'unknown', at: file, code: 'EIO' });
  assert.deepEqual(withFault(fs.realpathSync, 'native', file, 'EIO', () => storeFileProblem(file)), { kind: 'unknown', at: file, code: 'EIO' });
  assert.deepEqual(withFault(fs, 'accessSync', file, 'EIO', () => storeFileProblem(file)), { kind: 'unknown', at: file, code: 'EIO' });
  for (const code of ['EACCES', 'EPERM', 'EROFS']) assert.deepEqual(withFault(fs, 'accessSync', file, code, () => storeFileProblem(file)), { kind: 'perm', at: file }, code);
});

test('旁邊的 -wal、-shm：不在就略過，在而不能用說是權限，查不出來的停下（含名字長到系統不收）；連結也照真檔旁邊的看', needsPermissions, (t) => {
  const dir = folder(t);
  const file = join(dir, 'store.db'), link = join(dir, 'alias.db');
  fs.writeFileSync(file, 'fake-ledger');
  fs.symlinkSync('store.db', link);
  for (const side of ['-wal', '-shm']) for (const from of [file, link]) {
    const at = file + side;
    const ask = () => storeFileProblem(from);
    assert.equal(ask(), null, '不在');
    fs.writeFileSync(at, 'x');
    assert.equal(ask(), null, '在而且能用');
    for (const mode of [0o400, 0o200, 0o000]) { fs.chmodSync(at, mode); assert.deepEqual(ask(), { kind: 'side', at, side }, mode.toString(8)); }
    fs.rmSync(at, { force: true });
    fs.writeFileSync(at, 'x');
    for (const code of ['EACCES', 'EPERM', 'EROFS']) assert.deepEqual(withFault(fs, 'accessSync', at, code, ask), { kind: 'side', at, side }, code);
    assert.deepEqual(withFault(fs, 'accessSync', at, 'EIO', ask), { kind: 'unknown', at, side, code: 'EIO' }, '檔在，讀寫權限查不出來');
    fs.rmSync(at);
    for (const to of ['nowhere', 'store.db' + side]) { fs.symlinkSync(to, at); assert.deepEqual(ask(), { kind: 'side', at, side }, '斷掉的、繞圈的連結也算在'); fs.rmSync(at); }
    for (const code of ['EACCES', 'EPERM']) assert.deepEqual(withFault(fs, 'lstatSync', at, code, ask), { kind: 'side', at, side }, code);
    assert.deepEqual(withFault(fs, 'lstatSync', at, 'EIO', ask), { kind: 'unknown', at, side, code: 'EIO' });
  }
});

test('名字長到系統不收旁邊那兩個檔：停下。這不會擋到用得了的帳本：同一本帳換成這麼長的名字，SQLite 也寫不進去', skipWin, (t) => {
  const dir = folder(t);
  const short = join(dir, 'short.db'), long = join(dir, 'x'.repeat(252));
  const write = (/** @type {string} */ p, /** @type {string} */ sql) => { const d = new DatabaseSync(p); try { d.exec(sql); } finally { d.close(); } };
  write(short, 'CREATE TABLE t (x)');
  fs.copyFileSync(short, long);
  assert.throws(() => fs.lstatSync(long + '-wal'), { code: 'ENAMETOOLONG' }, '前提：系統真的不收這麼長的名字');
  assert.deepEqual(storeFileProblem(long), { kind: 'unknown', at: long + '-wal', side: '-wal', code: 'ENAMETOOLONG' });
  write(short, 'INSERT INTO t VALUES (7)');
  assert.throws(() => write(long, 'INSERT INTO t VALUES (7)'), { code: 'ERR_SQLITE_ERROR' });
});

test('主檔的四種壞法各說各的；空的或只有 1 位元組的先說，不說成權限', needsPermissions, (t) => {
  const dir = folder(t);
  const put = (/** @type {string} */ name, /** @type {string} */ text, mode = 0o600) => { const p = join(dir, name); fs.writeFileSync(p, text); fs.chmodSync(p, mode); return p; };
  fs.mkdirSync(join(dir, 'folder.db'));
  assert.deepEqual(storeFileProblem(join(dir, 'folder.db')), { kind: 'notFile', at: join(dir, 'folder.db') });
  for (const mode of [0o600, 0o000]) {
    const empty = put('empty' + mode, '', mode), one = put('one' + mode, 'x', mode);
    assert.deepEqual(storeFileProblem(empty), { kind: 'empty', at: empty });
    assert.deepEqual(storeFileProblem(one), { kind: 'oneByte', at: one });
  }
  for (const mode of [0o400, 0o200, 0o000]) { const p = put('perm' + mode, 'xx', mode); assert.deepEqual(storeFileProblem(p), { kind: 'perm', at: p }, mode.toString(8)); }
  const two = put('two.db', 'xx');
  assert.equal(storeFileProblem(two), null, '對照：2 位元組就不歸這一道管');
});
