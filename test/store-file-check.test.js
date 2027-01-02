// 開庫前看資料檔狀況的那一支（lib/store-file-check.js）：直接問它，答案跟 SQLite、檔案系統自己說的比。
// 兩個入口有沒有真的用它、話說得對不對，由 test/start-store-file.test.js（start.command）與 test/store-binding.test.js（網頁）守。
// 每題都在新的暫存資料夾裡放假檔，不碰任何真實資料。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { realStoreFile, storeFileProblem, storeLocation } from '../lib/store-file-check.js';

const skipWin = { skip: process.platform === 'win32' };
const needsPermissions = { skip: process.platform === 'win32' || process.getuid?.() === 0 };

/** @param {import('node:test').TestContext} t */
function folder(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'finance-store-check-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 照正式開庫的開法（lib/store.js：file: URI、先唯讀）開一次，回 SQLite 自己說的真檔位置。 @param {string} path @returns {string} */
function opened(path) {
  const location = pathToFileURL(path);
  location.searchParams.set('mode', 'ro');
  const d = new DatabaseSync(location.href);
  try { return /** @type {any} */ (d.prepare('PRAGMA database_list').get()).file; } finally { d.close(); }
}

/** 讓 fs 的某一支函式碰到指定的檔時丟指定的錯誤碼，跑完 work 就還原；一次都沒碰到就紅（沒碰到＝那一題什麼都沒測）。同一個檔有兩種寫法時，兩種都要給。
 * @template T @param {any} holder @param {string} name @param {string | string[]} path @param {string} code @param {() => T} work @returns {T} */
function withFault(holder, name, path, code, work) {
  const real = holder[name];
  let hits = 0;
  const faulty = (/** @type {string | Buffer} */ p, /** @type {any[]} */ ...rest) => {
    if ([path].flat().includes(String(p))) { hits++; throw Object.assign(new Error('stand-in'), { code }); }
    return real(p, ...rest);
  };
  holder[name] = Object.assign(faulty, real);
  syncBuiltinESMExports();
  try {
    const said = work();
    assert.ok(hits, `替身要真的被碰到：${name} ${path}`);
    return said;
  } finally { holder[name] = real; syncBuiltinESMExports(); }
}

test('真檔在哪裡：跟正式開庫時 SQLite 自己說的一樣（相對與絕對的連結、兩層連結、走進目錄連結再回上一層、檔名最後是換行）', skipWin, (t) => {
  const dir = folder(t);
  fs.mkdirSync(join(dir, 'actual', 'child'), { recursive: true });
  fs.symlinkSync(join('actual', 'child'), join(dir, 'hop'));
  const ledger = (/** @type {string} */ name) => { const d = new DatabaseSync(join(dir, name)); d.exec('CREATE TABLE t (x)'); d.close(); return name; };
  const link = (/** @type {string} */ to, /** @type {string} */ name) => { fs.symlinkSync(to, join(dir, name)); return name; };
  const shapes = [   // 最後一行是設定裡直接寫 `..`、`.`、兩條斜線的，其他的 `..` 在連結指到的位置裡
    ledger('plain.db'), ledger('帳 本.db'), ledger('actual/inner.db'), ledger('actual/main.db'),
    link('actual/inner.db', 'relative.db'), link(join(dir, 'actual/inner.db'), 'absolute.db'), link('relative.db', 'twice.db'),
    link('hop/../main.db', 'up.db'), link('up.db', 'up-twice.db'), link('hop/../../plain.db', 'up-up.db'),
    link(ledger('newline.db\n'), 'to-newline.db'), ledger('100%2F#?.db'),
    'hop/../main.db', 'hop/../hop/../up.db', './/actual/./child/../main.db',
  ];
  // 連結旁邊也有同名的檔時，用字面消掉 `..` 會走到它那裡去。
  ledger('main.db');
  for (const shape of shapes) {
    const path = `${dir}/${shape}`;   // 不可以用 join 組：它會先把 `..` 消掉
    assert.deepEqual(realStoreFile(storeLocation(path)), { at: opened(path), code: '' }, JSON.stringify(shape));
    const own = realStoreFile(path), system = { at: own.at, code: '' };
    try { system.at = fs.realpathSync.native(path); } catch (e) { system.code = /** @type {any} */ (e).code; }   // 有一個照寫的走不到
    assert.deepEqual(own, system, '照寫的走，跟系統自己走的一樣：' + JSON.stringify(shape));
  }
  assert.equal(realStoreFile(`${dir}/up.db`).at, join(dir, 'actual', 'main.db'), '前提：連結指到的 `..` 照檔案系統走，是 actual 裡的那一個');
  assert.deepEqual([storeLocation(`${dir}/hop/../main.db`), realStoreFile(`${dir}/hop/../main.db`).at], [join(dir, 'main.db'), join(dir, 'actual', 'main.db')], '前提：設定裡直接寫的 `..`，兩種走法是兩個檔');
  assert.deepEqual([realStoreFile('/'), realStoreFile('/..')], [{ at: '/', code: '' }, { at: '/', code: '' }]);
});

test('設定裡直接寫「連到別處的資料夾/../帳本」：兩種走法走到的兩個帳本都要能用，說的是出問題的那一個；旁邊的檔只看開庫真的會打開的那一個', needsPermissions, (t) => {
  /** @type {Record<string, (p: string) => void>} */ const spoil = {
    perm: p => fs.chmodSync(p, 0o400), empty: p => fs.writeFileSync(p, ''), oneByte: p => fs.writeFileSync(p, 'x'), missing: p => fs.rmSync(p),
    notFile: p => { fs.rmSync(p); fs.mkdirSync(p); }, side: p => fs.writeFileSync(p + '-wal', 'w', { mode: 0o400 }),
  };
  const place = () => {
    const dir = folder(t);
    fs.mkdirSync(join(dir, 'actual', 'child'), { recursive: true });
    fs.symlinkSync(join('actual', 'child'), join(dir, 'hop'));
    const text = `${dir}/hop/../book.db`, written = join(dir, 'actual', 'book.db'), used = join(dir, 'book.db');
    for (const p of [written, used]) { const d = new DatabaseSync(p); d.exec('CREATE TABLE t (x)'); d.close(); }
    assert.deepEqual([fs.realpathSync.native(text), opened(text)], [written, used], '前提：檔案系統走到的、正式開庫打開的，是兩個檔');
    assert.equal(storeFileProblem(text), null, '對照：兩個都好好的');
    return { dir, text, written, used };
  };
  for (const [kind, harm] of Object.entries(spoil)) {
    const first = place();
    harm(first.written);
    assert.deepEqual(storeFileProblem(first.text), kind === 'side' ? null : { kind, at: first.written }, '檔案系統走到的那一個：' + kind);
    const second = place();
    harm(second.used);
    assert.deepEqual(storeFileProblem(second.text), kind === 'side' ? { kind, at: second.used + '-wal', side: '-wal' } : { kind, at: second.used }, '打開的那一個：' + kind);
  }
  // 走不過去、查不出來的，印的也是出問題的那一個卡在哪裡。
  const { dir, text, written, used } = place(), dunno = { kind: 'unknown', why: '資料檔的狀況查不出來', code: 'EIO' };
  // 只有照寫的那一串查不出來、真正的位置問得到的，照寫的印：那一個是好好的帳本。
  for (const name of ['statSync', 'accessSync']) for (const [path, at] of /** @type {[string | string[], string][]} */ ([[[text, written], written], [text, text], [used, used]])) assert.deepEqual(withFault(fs, name, path, 'EIO', () => storeFileProblem(text)), { ...dunno, at }, name + ' ' + at);
  assert.deepEqual(withFault(fs.realpathSync, 'native', used, 'EIO', () => storeFileProblem(text)), { ...dunno, at: used });
  fs.chmodSync(join(dir, 'actual', 'child'), 0o600);
  try { assert.deepEqual(storeFileProblem(text), { kind: 'folder', at: `${dir}/actual/child/../book.db` }); } finally { fs.chmodSync(join(dir, 'actual', 'child'), 0o700); }
  // `..` 前面是一般檔、最後多打一個斜線：系統走不過去，不可以說成另一個好好的帳本找不到。
  for (const odd of ['actual/book.db/../book.db', 'hop/../book.db/', 'hop/../book.db/.']) {
    const path = `${dir}/${odd}`, stuck = odd.startsWith('hop') ? written + odd.slice('hop/../book.db'.length) : path;
    assert.throws(() => fs.statSync(path), { code: 'ENOTDIR' }, '前提：系統真的走不過去');
    assert.deepEqual(storeFileProblem(path), { kind: 'missing', at: stuck }, odd);
  }
});

test('擋下來時說的位置，再問一次系統，理由要對它成立：寫得太長、連結層數太多時，不可以指著一個好好的帳本說找不到', needsPermissions, (t) => {
  const answer = (/** @type {() => void} */ ask) => { try { ask(); return ''; } catch (e) { return String(/** @type {any} */ (e).code); } };
  const size = (/** @type {string} */ p) => fs.statSync(p, { throwIfNoEntry: false })?.size, rw = (/** @type {string} */ p) => answer(() => fs.accessSync(p, fs.constants.R_OK | fs.constants.W_OK));
  /** 這個理由對這個位置成不成立，只問系統 @type {Record<string, (p: string) => boolean>} */ const holds = {
    missing: p => ['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP'].includes(answer(() => fs.statSync(p))), folder: p => answer(() => fs.statSync(p)) === 'EACCES',
    notFile: p => !fs.statSync(p).isFile(), empty: p => size(p) === 0, oneByte: p => size(p) === 1, perm: p => rw(p) === 'EACCES', side: p => rw(p) === 'EACCES',
  };
  /** @type {Record<string, (p: string) => void>} */ const states = {
    good: () => {}, missing: p => fs.rmSync(p), empty: p => fs.writeFileSync(p, ''), oneByte: p => fs.writeFileSync(p, 'x'), perm: p => fs.chmodSync(p, 0o400),
    notFile: p => { fs.rmSync(p); fs.mkdirSync(p); }, side: p => fs.writeFileSync(p + '-wal', 'w', { mode: 0o400 }),
  };
  // 一層連一層的連結：36 層，Mac 不收、Linux 收（40 層以內）。很多個 /.：4,200 個字，兩邊都不收。
  const long = '/.'.repeat(2100), shapes = ['in/book.db', 'in/./book.db', 'in//book.db', 'in/../in/book.db', 'hop/../book.db', 'n36/./book.db', 'n36/../in/book.db', `in${long}/book.db`, `hop/..${long}/book.db`, 'locked/./book.db', 'in/book.db/', 'gone/../in/book.db', './link.db'];
  const refused = new Set(), tooFar = new Set();
  for (const [state, harm] of Object.entries(states)) for (const shape of shapes) {
    const dir = folder(t), text = `${dir}/${shape}`;
    for (const each of ['in', 'actual/child', 'locked']) fs.mkdirSync(join(dir, each), { recursive: true });
    for (const each of ['in', 'actual', 'locked', '.']) fs.writeFileSync(join(dir, each, 'book.db'), 'fake-ledger');
    fs.symlinkSync('actual/child', join(dir, 'hop')); fs.symlinkSync('in/book.db', join(dir, 'link.db'));
    for (let i = 1; i <= 36; i++) fs.symlinkSync(i === 1 ? 'in' : `n${i - 1}`, join(dir, `n${i}`));
    harm(join(dir, shape.startsWith('hop') ? 'actual' : shape.startsWith('locked') ? 'locked' : 'in', 'book.db'));
    fs.chmodSync(join(dir, 'locked'), 0o600);
    try {
      const problem = storeFileProblem(text), system = answer(() => fs.statSync(text)), label = `${state} ${shape.slice(0, 30)}`;
      if (problem) { refused.add(problem.kind); assert.ok(holds[problem.kind](problem.at), `${label}：說 ${problem.kind}，印 ${problem.at.slice(0, 200)}`); }
      if (!['ENAMETOOLONG', 'ELOOP'].includes(system)) continue;
      tooFar.add(system);
      assert.deepEqual(problem, { kind: 'missing', at: state === 'missing' ? realStoreFile(text).at : text }, label);   // 真的沒有檔的，印它該在的位置
      if (state === 'good') assert.equal(storeFileProblem(realStoreFile(text).at), null, '前提：一段一段走得到，而且是一個好好的帳本');
    } finally { fs.chmodSync(join(dir, 'locked'), 0o700); }
  }
  assert.deepEqual([...refused].sort(), Object.keys(holds).sort(), '前提：每一種理由都真的出現過');
  assert.ok(tooFar.has('ENAMETOOLONG'), '前提：真的有系統嫌太長的');
});

test('真檔走不到底時：說得出是什麼原因、卡在哪裡，路徑裡的 `..` 不自己消掉；連結繞圈也停得下來；真檔不在的，是它該在的位置', needsPermissions, (t) => {
  const dir = folder(t), stuck = (/** @type {string} */ name) => { const { at, code } = realStoreFile(join(dir, name)); return [at, code]; };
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
    for (const name of ['locked/store.db', 'once.db', 'twice.db']) assert.deepEqual(stuck(name), [join(locked, 'store.db'), 'EACCES'], name);
    assert.deepEqual(stuck('up.db'), [`${dir}/locked/child/../store.db`, 'EACCES'], '進不去，就不知道連結裡的 `..` 會回到哪裡');
  } finally { fs.chmodSync(locked, 0o700); }
  const loop = stuck('a.db');
  assert.ok([join(dir, 'a.db'), join(dir, 'b.db')].includes(loop[0]), loop[0]);
  assert.equal(loop[1], 'ELOOP');
  // 沒有繞圈、只是一層接一層：40 層以內走得到，再多就停
  for (let i = 1; i <= 41; i++) fs.symlinkSync(i === 1 ? 'locked/store.db' : `n${i - 1}`, join(dir, `n${i}`));
  assert.deepEqual([stuck('n40'), stuck('n41')[1]], [[join(locked, 'store.db'), ''], 'ELOOP']);
  const long = 'x'.repeat(300);
  for (const [path, at, code] of [['locked/store.db/../store.db', 'locked/store.db/../store.db', 'ENOTDIR'], ['locked/store.db/', 'locked/store.db/', 'ENOTDIR'], ['locked/store.db/.', 'locked/store.db/.', 'ENOTDIR'], ['gone.db/', 'gone.db/', 'ENOENT'], ['locked/', 'locked', ''], ['.//locked/.', 'locked', '']]) {
    assert.deepEqual(realStoreFile(`${dir}/${path}`), { at: `${dir}/${at}`, code }, path);   // 不可以用 join 組：它會先整理掉
  }
  for (const [to, at, code] of [['gone.db', `${dir}/gone.db`, ''], [long, `${dir}/${long}`, 'ENAMETOOLONG'], ['gone/store.db', `${dir}/gone/store.db`, 'ENOENT'], ['locked/store.db/x', `${locked}/store.db/x`, 'ENOTDIR'], [`${long}/x`, `${dir}/${long}/x`, 'ENAMETOOLONG']]) {
    fs.symlinkSync(to, join(dir, 'odd.db'));
    assert.deepEqual(stuck('odd.db'), [at, code], to);
    fs.rmSync(join(dir, 'odd.db'));
  }
  // 讀連結時出錯：停在那裡，不可以當成「不是連結」往下走
  for (const [name, path, at] of [['once.db', join(dir, 'once.db'), join(dir, 'once.db')], ['once.db', locked, join(locked, 'store.db')], ['once.db', join(locked, 'store.db'), join(locked, 'store.db')]]) {
    assert.deepEqual(withFault(fs, 'readlinkSync', path, 'EIO', () => stuck(name)), [at, 'EIO'], path);
  }
});

test('相對位置：印得出完整的位置', needsPermissions, (t) => {
  const dir = folder(t);
  const before = process.cwd();
  fs.mkdirSync(join(dir, 'locked', 'child'), { recursive: true });
  fs.chmodSync(join(dir, 'locked'), 0o600);
  process.chdir(dir);
  // 第二個連所在的資料夾都解不出來，要靠程式自己補成完整的位置；第三個卡在進不去的資料夾，不可以當作走得過去
  try { for (const name of ['locked/store.db', 'locked/child/store.db', 'locked/../locked/store.db']) assert.deepEqual(realStoreFile(name), { at: `${dir}/${name}`, code: 'EACCES' }); } finally { process.chdir(before); fs.chmodSync(join(dir, 'locked'), 0o700); }
});

test('分得出三件事：走不到那個檔、進不去看不到、查不出來', needsPermissions, (t) => {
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
  // 三個步驟各丟每一種碼：只有系統說是權限的才說成權限；說不準的把系統給的碼留著。
  const unsure = (/** @type {string} */ code, why = '的狀況查不出來') => ({ kind: 'unknown', at: file, why: '資料檔' + why, code });
  const codes = ['EACCES', 'EPERM', 'ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP', 'EROFS', 'EIO', 'EMFILE'];
  for (const code of codes) {
    const denied = code === 'EACCES' || code === 'EPERM', disk = code === 'EROFS' ? '在唯讀的磁碟上' : undefined;
    const ask = (/** @type {any} */ holder, /** @type {string} */ name) => withFault(holder, name, file, code, () => storeFileProblem(file));
    assert.deepEqual(ask(fs, 'statSync'), denied ? { kind: 'folder', at: file } : code in missing ? { kind: 'missing', at: file } : unsure(code, disk), 'statSync ' + code);
    assert.deepEqual(ask(fs, 'accessSync'), denied ? { kind: 'perm', at: file } : unsure(code, disk), 'accessSync ' + code);
    assert.deepEqual(ask(fs.realpathSync, 'native'), unsure(code, disk), 'realpathSync.native ' + code);
  }
});

test('旁邊的 -wal、-shm：不在就略過；連結（連到好好的檔也算）、資料夾、特殊檔說它不是一般檔案，SQLite 也真的打不開；系統說是權限的才說是權限，其他的說查不出來；帳本是連結時照真檔旁邊的看', needsPermissions, (t) => {
  const dir = folder(t);
  const file = join(dir, 'store.db'), link = join(dir, 'alias.db'), away = join(dir, 'away');
  const d = new DatabaseSync(file); d.exec('PRAGMA journal_mode=WAL; CREATE TABLE t (x)'); d.close();
  fs.symlinkSync('store.db', link);
  /** 這個帳本現在讀得到、寫得進去嗎 */
  const works = () => { try { const d = new DatabaseSync(file); try { d.exec('INSERT INTO t VALUES (7)'); return true; } finally { d.close(); } } catch (e) { assert.equal(/** @type {any} */ (e).code, 'ERR_SQLITE_ERROR'); return false; } };
  for (const side of ['-wal', '-shm']) for (const from of [file, link]) {
    const at = file + side;
    const ask = () => storeFileProblem(from);
    assert.equal(ask(), null, '不在');
    fs.writeFileSync(at, '');
    assert.equal(ask(), null, '在而且能用');
    assert.equal(works(), true, '對照：一般檔就打得開');
    fs.rmSync(at, { force: true });
    fs.writeFileSync(away, '');
    for (const [what, make] of /** @type {[string, () => unknown][]} */ ([
      ['是連結', () => fs.symlinkSync(away, at)], ['是連結', () => fs.symlinkSync('nowhere', at)], ['是連結', () => fs.symlinkSync('store.db' + side, at)], ['是連結', () => fs.symlinkSync('.', at)],
      ['是資料夾', () => fs.mkdirSync(at)], ['是資料夾', () => fs.mkdirSync(at, 0o500)], ['是特殊檔', () => spawnSync('mkfifo', [at])],
    ])) {
      make();
      assert.deepEqual(ask(), { kind: 'unknown', at, side, why: `資料檔旁邊的 ${side} 不是一般檔案`, code: what });
      assert.equal(works(), false, '前提：SQLite 真的打不開：' + what);
      fs.rmSync(file + '-wal', { recursive: true, force: true }); fs.rmSync(file + '-shm', { recursive: true, force: true });   // SQLite 試著開的時候會留下或收走旁邊的檔
    }
    for (const mode of [0o400, 0o200, 0o000]) { fs.writeFileSync(at, 'x'); fs.chmodSync(at, mode); assert.deepEqual(ask(), { kind: 'side', at, side }, mode.toString(8)); fs.rmSync(at, { force: true }); }
    // 兩個步驟各丟每一種碼
    for (const code of ['EACCES', 'EPERM', 'ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP', 'EROFS', 'EIO', 'EMFILE']) {
      fs.writeFileSync(at, 'x');
      const want = code === 'EACCES' || code === 'EPERM' ? { kind: 'side', at, side }
        : code === 'ENOENT' ? null   // 看的時候剛好不見了＝正在關的程式把它收走，照常往下
        : { kind: 'unknown', at, side, why: `資料檔旁邊的 ${side} 檔${code === 'EROFS' ? '在唯讀的磁碟上' : '的狀況查不出來'}`, code };
      for (const step of ['lstatSync', 'accessSync']) assert.deepEqual(withFault(fs, step, at, code, ask), want, step + ' ' + code);
      fs.rmSync(at);
    }
  }
});

test('連結指到的檔名不是 UTF-8：停在那個連結，不去看換過字的那個名字；真檔在的話，旁邊的檔照原本的位元組看，印的是 file: 網址', needsPermissions, (t) => {
  const dir = folder(t), link = join(dir, 'book.db'), plain = join(dir, 'plain.db'), raw = Buffer.concat([Buffer.from('a b%'), Buffer.from([0xff]), Buffer.from('.db')]);
  fs.symlinkSync(raw, link);
  assert.ok(raw.equals(fs.readlinkSync(link, 'buffer')), '前提：連結裡真的是那幾個位元組');
  const other = join(dir, raw.toString()), real = Buffer.concat([Buffer.from(dir + '/'), raw]);
  fs.writeFileSync(other, 'another-ledger'); fs.writeFileSync(other + '-wal', 'x', { mode: 0o400 });
  assert.deepEqual(realStoreFile(link), { at: link, code: 'EILSEQ' });
  // Mac 平常的磁碟不收這種檔名，所以讓系統說真檔在那裡、說旁邊的檔沒有權限：問的要是原本的位元組。
  fs.writeFileSync(plain, 'fake-ledger');
  const { native } = fs.realpathSync, { lstatSync, accessSync } = fs;
  for (const side of ['-wal', '-shm']) {
    /** @type {string[]} */ const asked = [], path = Buffer.concat([real, Buffer.from(side)]), same = (/** @type {any} */ p) => Buffer.isBuffer(p) && p.equals(path);
    fs.realpathSync.native = /** @type {any} */ ((/** @type {string} */ p, /** @type {any} */ how) => p !== plain ? native(p, how) : how === 'buffer' ? real : real.toString());
    fs.lstatSync = /** @type {any} */ ((/** @type {any} */ p, /** @type {any[]} */ ...rest) => { if (!same(p)) return lstatSync(p, ...rest); asked.push('在不在'); return lstatSync(plain); });
    fs.accessSync = (p, mode) => { if (!same(p)) return accessSync(p, mode); asked.push('權限'); throw Object.assign(new Error('stand-in'), { code: 'EACCES' }); };
    syncBuiltinESMExports();
    let said;
    try { said = storeFileProblem(plain); } finally { fs.realpathSync.native = native; Object.assign(fs, { lstatSync, accessSync }); syncBuiltinESMExports(); }
    assert.deepEqual([said, asked], [{ kind: 'side', at: `file://${encodeURI(dir)}/a%20b%25%FF.db${side}`, side }, ['在不在', '權限']]);
  }
  // 收這種檔名的磁碟（Linux、HFS+）：用真的檔再看一次
  try { fs.writeFileSync(real, 'fake-ledger'); } catch (e) { assert.equal(/** @type {any} */ (e).code, 'EILSEQ'); return assert.deepEqual(storeFileProblem(link), { kind: 'missing', at: link }); }
  assert.equal(storeFileProblem(link), null, '好好的帳本照樣打得開，不看另一個檔旁邊的');
  for (const side of ['-wal', '-shm']) {
    const beside = Buffer.concat([real, Buffer.from(side)]);
    fs.writeFileSync(beside, 'x', { mode: 0o400 });
    const said = storeFileProblem(link);
    assert.ok(said?.kind === 'side' && said.side === side && !said.at.includes('\ufffd'), JSON.stringify(said));
    fs.unlinkSync(beside);
  }
});

test('名字長到系統不收旁邊那兩個檔：停下。這不會擋到用得了的帳本：同一本帳換成這麼長的名字，SQLite 也寫不進去', skipWin, (t) => {
  const dir = folder(t);
  const short = join(dir, 'short.db'), long = join(dir, 'x'.repeat(252));
  const write = (/** @type {string} */ p, /** @type {string} */ sql) => { const d = new DatabaseSync(p); try { d.exec(sql); } finally { d.close(); } };
  write(short, 'CREATE TABLE t (x)');
  fs.copyFileSync(short, long);
  assert.throws(() => fs.lstatSync(long + '-wal'), { code: 'ENAMETOOLONG' }, '前提：系統真的不收這麼長的名字');
  assert.deepEqual(storeFileProblem(long), { kind: 'unknown', at: long + '-wal', side: '-wal', why: '資料檔旁邊的 -wal 檔的狀況查不出來', code: 'ENAMETOOLONG' });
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

test('雙擊時印的位置：看不見的字和最後的空白寫得出來，都在一行裡、讀得回原本的檔；平常的名字照原樣印', skipWin, (t) => {
  const dir = folder(t), check = fileURLToPath(new URL('../lib/store-file-check.js', import.meta.url));
  /** @param {string} name */
  const printed = (name) => {
    fs.writeFileSync(join(dir, name), '');   // 空檔：拒絕的理由印的就是寫的這個位置
    const r = spawnSync(process.execPath, [check], { input: `${dir}/${name}`, encoding: 'utf8' });
    assert.equal(r.status, 3, r.stdout + r.stderr);
    return r.stdout.split('\n')[1].split('或它是空的：')[1];
  };
  for (const name of ['plain.db', '我的 帳本.db', 'a b c.db', 'e\u0301.db', 'q"uote.db', 'back\\slash.db', '100%2F#?.db']) assert.equal(printed(name), `${dir}/${name}`);
  const code = String.fromCharCode, strange = ['\n', '\r', '\t', ' ', code(27), code(127), code(133), code(160), code(0x200b), code(0x2028), code(0x202e), code(0x3000), String.fromCodePoint(0xe0001), code(0xfe0f), code(0x3164), code(0x2800)];
  for (const name of [...strange.map((each) => 'real.db' + each), 'two  blanks.db', `in${code(0x200b)}side.db`, `${code(0x3164)} ${code(0x3164)}.db`]) {
    const shown = printed(name), label = JSON.stringify(name) + ' → ' + shown;
    assert.match(shown, /^".*"$/, '要加引號：' + label);
    assert.equal(JSON.parse(shown), `${dir}/${name}`, label);
    assert.doesNotMatch(shown, /(?! )[\p{C}\p{Z}\p{DI}\u2800]/u, '看不見的都要寫成代號：' + label);
  }
  assert.equal(printed('two  blanks.db'), JSON.stringify(`${dir}/two  blanks.db`), '一般的空白留著，只加引號');
});
