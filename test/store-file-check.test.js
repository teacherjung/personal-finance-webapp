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
import { pathToFileURL } from 'node:url';
import { realStoreFile, storeFileProblem } from '../lib/store-file-check.js';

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

/** 讓 fs 的某一支函式碰到指定的檔時丟指定的錯誤碼，跑完 work 就還原；一次都沒碰到就紅（沒碰到＝那一題什麼都沒測）。
 * @template T @param {any} holder @param {string} name @param {string} path @param {string} code @param {() => T} work @returns {T} */
function withFault(holder, name, path, code, work) {
  const real = holder[name];
  let hits = 0;
  const faulty = (/** @type {string} */ p, /** @type {any[]} */ ...rest) => {
    if (p === path) { hits++; throw Object.assign(new Error('stand-in'), { code }); }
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
    const { at, code } = realStoreFile(path);
    assert.deepEqual([at, code], [opened(path), ''], JSON.stringify(shape));
  }
  assert.equal(realStoreFile(`${dir}/up.db`).at, join(dir, 'actual', 'main.db'), '前提：連結指到的 `..` 照檔案系統走，是 actual 裡的那一個');
  assert.equal(realStoreFile(`${dir}/hop/../main.db`).at, join(dir, 'main.db'), '前提：設定裡直接寫的 `..` 先消掉，是旁邊同名的那一個');
  // 一路經過的每一個名字都交出來，資料夾是連結的也算：要靠它認出「這個位置是不是帳本正在用的」。
  const passed = realStoreFile(`${dir}/up-twice.db`).passed;
  assert.deepEqual(passed.filter(p => p.startsWith(dir + '/')).map(p => p.slice(dir.length + 1)), ['up-twice.db', 'up.db', 'hop', 'actual', 'actual/child', 'actual/main.db']);
  assert.deepEqual(passed.filter(p => !p.startsWith(dir + '/')), dir.split('/').slice(1).map((_, i, all) => '/' + all.slice(0, i + 1).join('/')), '前面的資料夾也在');
});

test('設定裡直接寫「連到別處的資料夾/../帳本」：看的是開庫真的會打開的那一個，另一個怎麼了都不管', needsPermissions, (t) => {
  /** @type {Record<string, (p: string) => void>} */ const spoil = {
    perm: p => fs.chmodSync(p, 0o400), empty: p => fs.writeFileSync(p, ''), oneByte: p => fs.writeFileSync(p, 'x'), missing: p => fs.rmSync(p),
    notFile: p => { fs.rmSync(p); fs.mkdirSync(p); }, side: p => fs.writeFileSync(p + '-wal', 'w', { mode: 0o400 }),
  };
  for (const [kind, harm] of Object.entries(spoil)) for (const which of ['另一個', '要開的']) {
    const dir = folder(t);
    fs.mkdirSync(join(dir, 'actual', 'child'), { recursive: true });
    fs.symlinkSync(join('actual', 'child'), join(dir, 'hop'));
    const text = `${dir}/hop/../book.db`, other = join(dir, 'actual', 'book.db'), used = join(dir, 'book.db');
    for (const p of [other, used]) { const d = new DatabaseSync(p); d.exec('CREATE TABLE t (x)'); d.close(); }
    assert.equal(opened(text), used, '前提：正式開庫打開的是這一個');
    assert.equal(fs.realpathSync.native(text), other, '前提：檔案系統自己走，會走到另一個');
    assert.equal(storeFileProblem(text), null, '對照：兩個都好好的');
    harm(which === '另一個' ? other : used);
    const said = storeFileProblem(text);
    if (which === '另一個') assert.equal(said, null, kind);
    else assert.deepEqual([said?.kind, said?.at], [kind, kind === 'side' ? used + '-wal' : used]);
  }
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
  // 第二個連所在的資料夾都解不出來，要靠程式自己補成完整的位置
  try { for (const name of ['locked/store.db', 'locked/child/store.db', 'locked/../locked/store.db']) assert.equal(realStoreFile(name).at, join(dir, name)); } finally { process.chdir(before); fs.chmodSync(join(dir, 'locked'), 0o700); }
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

test('旁邊的 -wal、-shm：不在就略過；系統說是權限的才說是權限，壞掉的連結說是連結，其他的說查不出來；帳本是連結時照真檔旁邊的看', needsPermissions, (t) => {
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
    /** @param {string} code @param {string} why */
    const unsure = (code, why) => ({ kind: 'unknown', at, side, why: `資料檔旁邊的 ${side} 檔${why}`, code });
    const gone = '是一個連結，指到的檔不在', loop = '是一個連結，層數太多或繞圈，走不到真的檔', long = '是一個連結，寫的位置太長，查不到指到的檔', dunno = '的狀況查不出來';
    // 真的壞連結：指到不在的、中間不是資料夾的、名字長到系統不收的、指回自己的；沒有繞圈也走得到檔，只是層數太多的
    for (let i = 1; i <= 60; i++) fs.symlinkSync(i === 1 ? 'store.db' : `n${i - 1}${side}`, join(dir, `n${i}${side}`));
    for (const [to, code, why] of [['nowhere', 'ENOENT', gone], ['store.db/x', 'ENOTDIR', gone], ['x'.repeat(300), 'ENAMETOOLONG', long], ['store.db' + side, 'ELOOP', loop], ['n60' + side, 'ELOOP', loop]]) {
      fs.symlinkSync(to, at);
      assert.throws(() => fs.accessSync(at), { code }, '前提：系統真的回這個碼');
      assert.deepEqual(ask(), unsure(code, why), code);
      fs.rmSync(at);
    }
    for (let i = 1; i <= 60; i++) fs.rmSync(join(dir, `n${i}${side}`));
    // 檔在、也讀得到，只是連結寫得太長：Mac 把連結接起來算長度，說太長；走得到的系統就沒有問題。不可以說成指到的檔不在。
    const slow = './'.repeat(300), here = join(dir, 'here');
    fs.symlinkSync(slow + '.', here); fs.symlinkSync(`here/${slow}store.db`, at);
    assert.equal(fs.readFileSync(join(here, 'store.db'), 'utf8'), 'fake-ledger', '前提：一段一段走，真的有檔');
    let system = '';
    try { fs.accessSync(at); } catch (e) { system = /** @type {any} */ (e).code; }
    assert.deepEqual(ask(), system ? unsure('ENAMETOOLONG', long) : null);
    fs.rmSync(at); fs.rmSync(here);
    // 兩個步驟各丟每一種碼，旁邊那個是一般檔、是連結各一次
    for (const code of ['EACCES', 'EPERM', 'ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP', 'EROFS', 'EIO', 'EMFILE']) for (const isLink of [false, true]) {
      if (isLink) fs.symlinkSync('store.db', at); else fs.writeFileSync(at, 'x');
      const denied = code === 'EACCES' || code === 'EPERM', label = `${code} ${isLink ? '連結' : '一般檔'}`;
      const why = code === 'EROFS' ? '在唯讀的磁碟上' : !isLink ? dunno : code === 'ELOOP' ? loop : code === 'ENAMETOOLONG' ? long : ['ENOENT', 'ENOTDIR'].includes(code) ? gone : dunno;
      // 一般檔看的時候剛好不見了＝正在關的程式把它收走，照常往下
      const want = denied ? { kind: 'side', at, side } : code === 'ENOENT' && !isLink ? null : unsure(code, why);
      assert.deepEqual(withFault(fs, 'accessSync', at, code, ask), want, 'accessSync ' + label);
      const asked = denied ? { kind: 'side', at, side } : code === 'ENOENT' ? null : unsure(code, code === 'EROFS' ? '在唯讀的磁碟上' : dunno);
      assert.deepEqual(withFault(fs, 'lstatSync', at, code, ask), asked, 'lstatSync ' + label);
      fs.rmSync(at);
    }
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
