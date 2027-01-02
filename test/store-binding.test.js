// FIN-054：樹根有 .store-file.local 時，資料檔沒帶到、不在、不是這個網頁的帳本就拒絕，永不建新帳本。
// 也守沒有那個檔的樹：建新帳本之前先看旁邊，不蓋掉還沒併回主檔的資料。
// 每題自己複製一份來源到暫存資料夾、自己決定樹根有沒有那個檔，不碰正式樹、不開任何真帳本。
// 本題不守：HOSTED（isHosted() 時直接跳過這道檢查，這裡沒起 HOSTED）；啟動器那一層由 test/start-store-file.test.js 守。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { gitEnv } from '../lib/git-env.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

/** @param {import('node:test').TestContext} t @param {'file'|'dir'|'broken-link'|null} binding */
function fixture(t, binding) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'finance-store-binding-')));
  const source = join(root, 'source');
  t.after(() => {
    const modules = join(source, 'node_modules');
    if (fs.existsSync(modules)) fs.unlinkSync(modules);
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.mkdirSync(join(source, 'data'), { recursive: true });
  for (const part of ['lib', 'public', 'scripts', 'server.js', 'package.json']) fs.cpSync(join(ROOT, part), join(source, part), { recursive: true });
  fs.copyFileSync(join(ROOT, 'data/seed.json'), join(source, 'data/seed.json'));
  fs.symlinkSync(fs.realpathSync(join(ROOT, 'node_modules')), join(source, 'node_modules'), 'dir');
  const marker = join(source, '.store-file.local');
  if (binding === 'file') fs.writeFileSync(marker, '/synthetic/elsewhere/store.db\n');
  if (binding === 'dir') fs.mkdirSync(marker);
  if (binding === 'broken-link') fs.symlinkSync(join(root, 'missing-target'), marker);
  // 啟動成功的題會在系統暫存區建網頁索引資料夾（被 kill 時不收）；放進 tmp/，不算在「沒多出檔」的比對裡。
  const tmp = join(root, 'tmp');
  fs.mkdirSync(tmp);
  const env = { ...gitEnv(), NOTEASY_HOSTED: '', TMPDIR: tmp, TMP: tmp, TEMP: tmp };
  delete env.STORE_FILE;
  return { root, source, env };
}

/** 暫存資料夾底下的每一個路徑和它的內容（不跟連結進 node_modules、略過 tmp/）；比對跑前跑後＝沒有多出或少掉任何檔，也沒有哪一個的內容被改過。
 * -shm 只記名字：它不帶資料，以 WAL 方式讀檔時 SQLite 會重建。 @param {string} dir */
function listing(dir) {
  /** @type {string[]} */ const out = [];
  const walk = (/** @type {string} */ d) => {
    for (const name of fs.readdirSync(d)) {
      const p = join(d, name);
      if (p === join(dir, 'tmp')) continue;
      const st = fs.lstatSync(p);
      out.push(`${relative(dir, p)}｜${st.isSymbolicLink() ? fs.readlinkSync(p) : st.isFile() && !p.endsWith('-shm') ? contentOf(p, st) : ''}`);
      if (st.isDirectory() && !st.isSymbolicLink()) walk(p);
    }
  };
  walk(dir);
  return out.sort();
}

const sha = (/** @type {string} */ p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
/** 讀不到的（那一題就是要它讀不到），看大小和改過的時間。 @param {string} p @param {fs.Stats} st */
const contentOf = (p, st) => { try { return sha(p); } catch { return `${st.size} ${st.mtimeMs}`; } };

/** 主檔與旁邊三種日誌檔各自的雜湊（不存在記 null）。 @param {string} file */
const sideHashes = (file) => Object.fromEntries(['', '-wal', '-shm', '-journal'].map((s) => [s || 'main', fs.existsSync(file + s) ? sha(file + s) : null]));

/** 子行程跑完 code 就以 process.exit 結束：不跑收尾、不關庫，旁邊的日誌照當下的樣子留著。 @param {string} code @param {Record<string,any>=} opts */
function exitWithoutClose(code, opts = {}) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code + '\nprocess.exit(0);'], { encoding: 'utf8', ...opts });
  assert.equal(r.status, 0, r.stdout + r.stderr);
}

/** 對照：把這組檔複製到別處、照指定開法開一次、查一句再關，回傳開之前與之後的雜湊——證明夾具真的會被那種開法改到。
 * @param {string} root @param {string} file @param {string[]} sides @param {'rw'|'ro'=} mode */
function openControl(root, file, sides, mode = 'rw') {
  const dir = fs.mkdtempSync(join(root, 'control-'));
  const copy = join(dir, 'copy.db');
  for (const s of ['', ...sides]) if (fs.existsSync(file + s)) fs.copyFileSync(file + s, copy + s);
  const before = sideHashes(copy);
  const u = pathToFileURL(copy);
  u.searchParams.set('mode', mode);
  const d = new DatabaseSync(u.href);
  d.prepare("SELECT name FROM pragma_table_info('kv')").all();
  d.close();
  const after = sideHashes(copy);
  fs.rmSync(dir, { recursive: true, force: true });
  return { before, after };
}

/** 在這個位置做一個外來的 SQLite 檔，旁邊留著沒收尾的 -journal。 @param {string} file */
function leaveHotJournal(file) {
  const d = new DatabaseSync(file);
  d.exec('CREATE TABLE t (x)'); d.exec('INSERT INTO t VALUES (1)'); d.close();
  // 交易做到一半就結束行程：cache_size 1 逼 SQLite 提交前就把改過的頁寫回主檔、原頁存進 -journal，留下要回滾的熱日誌。
  exitWithoutClose(`import { DatabaseSync } from 'node:sqlite';
    const d = new DatabaseSync(${JSON.stringify(file)});
    d.exec('PRAGMA cache_size = 1'); d.exec('BEGIN');
    for (let i = 0; i < 500; i++) d.exec('INSERT INTO t VALUES (randomblob(1000))');`);
  assert.ok(fs.statSync(file + '-journal').size > 0, '夾具要真的留下沒收尾的 -journal');
}

async function freePort() {
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const port = /** @type {any} */ (s.address()).port;
  s.close();
  await once(s, 'close');
  return port;
}

/** 帶著替身的那一次，替身要真的被碰到：沒碰到的話，那一題什麼都沒測，照樣是綠的。 @param {{fault?:string}} c @param {string} stderr */
function faultHit(c, stderr) {
  if (c.fault) assert.ok(stderr.includes(c.fault), `${c.fault} 沒有被碰到：${stderr}`);
}

/** 直接執行 server.js：等它退出，或印出「已啟動」後打一次 /api/db 再關掉。 @param {{source:string, env:Record<string,any>, fault?:string}} c @param {string=} storeFile */
async function startServer(c, storeFile) {
  const port = await freePort();
  const env = { ...c.env, PORT: String(port) };
  if (storeFile !== undefined) env.STORE_FILE = storeFile;
  const child = spawn(process.execPath, ['server.js'], { cwd: c.source, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '', started = false, api = null;
  child.stdout.on('data', (b) => { stdout += b; });
  child.stderr.on('data', (b) => { stderr += b; });
  // 等 close 而不是 exit：exit 時子行程的輸出可能還沒讀完，之後有題要核 stderr 寫了什麼（#769 掃描第 2 條）。
  const exited = once(child, 'close');
  const deadline = Date.now() + 30000;
  while (!started && child.exitCode === null && Date.now() < deadline) {
    if (stdout.includes('已啟動')) started = true;
    else await new Promise((r) => setTimeout(r, 50));
  }
  if (started) {
    const res = await fetch(`http://127.0.0.1:${port}/api/db`);
    api = { status: res.status, body: await res.text() };
    child.kill();
  } else if (child.exitCode === null) child.kill();
  const [code] = await exited;
  faultHit(c, stderr);
  return { code, started, stdout, stderr, api };
}

/** 讓子行程裡 fs 的某一支函式（連同它的 .native）碰到指定的檔時丟指定的錯誤碼（預先載入的替身），別的檔照常；回傳帶著它的 c。同一個檔有兩種寫法時，兩種都要給。
 * 碰到時在子行程的錯誤輸出留一句，startServer、openViaRepo 會核它真的被碰到過（faultHit）。
 * @template {{root:string, env:Record<string,any>}} C @param {C} c @param {'statSync'|'lstatSync'|'accessSync'|'realpathSync'|'readlinkSync'} name @param {string} code @param {string | string[]} path @returns {C & { fault: string }} */
function withFault(c, name, code, path) {
  const fault = `[替身] ${name} ${code}`;
  const preload = join(c.root, 'tmp', `${name}-${code}-fault.mjs`);
  fs.writeFileSync(preload, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
    const faulty = (real) => (p, ...rest) => {
      if (!${JSON.stringify([path].flat())}.includes(String(p))) return real(p, ...rest);
      console.error(${JSON.stringify(fault)});
      throw Object.assign(new Error('stand-in ' + p), { code: '${code}' });
    };
    const real = fs.${name};
    fs.${name} = faulty(real);
    if (real.native) fs.${name}.native = faulty(real.native);
    syncBuiltinESMExports();`);
  return { ...c, fault, env: { ...c.env, NODE_OPTIONS: '--import ' + pathToFileURL(preload).href } };
}

/** 子行程直接經櫃檯開庫（不經 server.js 的監聽前檢查），回報成功或公開錯誤訊息；回傳最後一次，每一次的結果在 all。
 * attempts > 1＝同一個行程連開幾次：開庫失敗時若沒把連線清掉，第二次會直接拿到上一次的連線、繞過檢查。
 * @param {{source:string, env:Record<string,any>, fault?:string}} c @param {string} storeFile @param {string=} extra @param {number=} attempts */
async function openViaRepo(c, storeFile, extra = '', attempts = 1) {
  const repo = JSON.stringify(pathToFileURL(join(c.source, 'lib/repo.js')).href);
  const code = `import * as repo from ${repo};
    const all = [];
    for (let i = 0; i < ${attempts}; i++) {
      try { const db = await repo.getDb(); ${extra} all.push({ ok: true, history: db.history.map((h) => h.id) }); }
      catch (e) { all.push({ ok: false, message: e.message }); }
    }
    console.log(JSON.stringify({ ...all[all.length - 1], all }));`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { cwd: c.source, env: { ...c.env, STORE_FILE: storeFile }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', (b) => { stdout += b; });
  child.stderr.on('data', (b) => { stderr += b; });
  // 等 close 而不是 exit：exit 時子行程的輸出可能還沒讀完，有題要核本機終端印了什麼。
  const [exit] = await once(child, 'close');
  assert.equal(exit, 0, stdout + stderr);
  faultHit(c, stderr);
  return { ...JSON.parse(stdout.trim().split('\n').pop() || '{}'), stdout, stderr };
}

/** 本題用來當「真帳本」的資料檔：在沒有本機檔的複本裡經櫃檯種出來，再存一筆本題專屬的標記。 @param {import('node:test').TestContext} t @param {string} file @param {string} mark */
async function makeLedger(t, file, mark) {
  const plain = fixture(t, null);
  const r = await openViaRepo(plain, file, `db.history.push({ id: ${JSON.stringify(mark)}, month: '2026-01', amount: 1 }); await repo.saveDb(db); db.history = (await repo.getDb()).history;`);
  assert.ok(r.ok && r.history.includes(mark), JSON.stringify(r));
}

/** 一批最多 6 個一起跑：每一個都要開好幾個行程，全部同時開會把機器塞滿。有一個錯了，也等同一批的都結束才丟出去，不然收資料夾時還有行程在寫。
 * @template T @param {T[]} list @param {(each: T, i: number) => Promise<void>} work */
async function inBatches(list, work) {
  for (let i = 0; i < list.length; i += 6) {
    for (const done of await Promise.allSettled(list.slice(i, i + 6).map((each, j) => work(each, i + j)))) if (done.status === 'rejected') throw done.reason;
  }
}

const REFUSED = /樹根有 \.store-file\.local/;

test('樹根有本機檔、沒帶 STORE_FILE：開始監聽前就退非零、說明理由，暫存資料夾裡沒有多出任何檔', async (t) => {
  const c = fixture(t, 'file');
  const before = listing(c.root);
  const r = await startServer(c);
  assert.equal(r.started, false, r.stdout);
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, REFUSED);
  assert.match(r.stderr, /沒有帶 STORE_FILE/);
  assert.deepEqual(listing(c.root), before);
});

test('本機檔是資料夾或斷掉的連結也算有：照樣拒絕', async (t) => {
  for (const kind of /** @type {const} */ (['dir', 'broken-link'])) {
    const c = fixture(t, kind);
    const before = listing(c.root);
    const r = await startServer(c);
    assert.equal(r.code, 1, `${kind}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /沒有帶 STORE_FILE/, kind);
    assert.deepEqual(listing(c.root), before, kind);
  }
});

test('沒有本機檔的樹照舊：沒帶 STORE_FILE 也啟動，新資料庫放入示範資料並在終端說一聲', async (t) => {
  const c = fixture(t, null);
  const r = await startServer(c);
  assert.equal(r.started, true, r.stderr);
  assert.equal(r.api?.status, 200, r.api?.body);
  assert.ok(fs.statSync(join(c.source, 'data/store.db')).size > 0);
  assert.match(r.stdout, /這是新的資料庫：已放入示範資料/);
});

test('本機檔在、STORE_FILE 指到不存在的位置：監聽前拒絕；直接經櫃檯開庫也拒絕，不建資料夾、訊息不帶位置', async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'not-yet', 'store.db');
  const before = listing(c.root);
  const r = await startServer(c, file);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /資料檔不存在或讀不到/);
  const o = await openViaRepo(c, file);
  assert.equal(o.ok, false, o.stdout);
  assert.match(o.message, /資料檔不存在或讀不到/);
  assert.ok(!o.message.includes(c.root), '公開訊息不可帶本機位置');
  assert.ok(o.stderr.includes(file), '位置要印在本機終端');
  assert.deepEqual(listing(c.root), before);
});

test('本機檔在、STORE_FILE 指到空檔或資料夾：拒絕，原檔原封不動', async (t) => {
  const c = fixture(t, 'file');
  const empty = join(c.root, 'empty.db');
  fs.writeFileSync(empty, '');
  const folder = join(c.root, 'folder.db');
  fs.mkdirSync(folder);
  const before = listing(c.root);
  for (const [file, reason] of [[empty, /資料檔是空的/], [folder, /不是一般檔案/]]) {
    const r = await startServer(c, /** @type {string} */ (file));
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /** @type {RegExp} */ (reason));
    assert.doesNotMatch(r.stderr, /要查看的檔/, '出問題的就是主檔：它的位置已經印在前面');
    const o = await openViaRepo(c, /** @type {string} */ (file));
    assert.equal(o.ok, false, o.stdout);
    assert.match(o.message, /** @type {RegExp} */ (reason));
  }
  assert.equal(fs.statSync(empty).size, 0);
  assert.deepEqual(listing(c.root), before);
});

test('本機檔在、STORE_FILE 指到讀寫權限不對的真帳本（唯讀、只能寫、讀不到）：開始監聽前就拒絕、理由說是權限，經櫃檯開也拒絕，檔案位元組不變', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'ledger', 'store.db');
  await makeLedger(t, file, 'binding-perm-' + process.pid + '-' + Date.now());
  const hash = sha(file);
  for (const mode of [0o400, 0o200, 0o000]) {
    fs.chmodSync(file, mode);
    const before = listing(c.root);
    const r = await startServer(c, file);
    assert.equal(r.started, false, `${mode.toString(8)}: ${r.stdout}`);
    assert.equal(r.code, 1, r.stderr);
    assert.match(r.stderr, /讀寫權限不對/);
    assert.doesNotMatch(r.stderr, /桌面捷徑/, '開始監聽前的檢查也不叫人換個方式啟動');
    assert.ok(r.stderr.includes(file), '訊息叫人查看本機終端印出的位置：開始監聽前的拒絕要印出來');
    const o = await openViaRepo(c, file);
    assert.equal(o.ok, false, o.stdout);
    assert.match(o.message, /讀寫權限不對/);
    assert.doesNotMatch(o.message, /桌面捷徑/, '換個方式啟動解決不了權限');
    assert.ok(!o.message.includes(c.root), '公開訊息不可帶本機位置');
    assert.ok(o.stderr.includes(file), '訊息叫人查看本機終端印出的位置：經櫃檯開的拒絕也要印出來');
    assert.deepEqual(listing(c.root), before, mode.toString(8));
  }
  fs.chmodSync(file, 0o600);
  assert.equal(sha(file), hash);
});

test('本機檔在、資料檔所在的資料夾進不去：開始監聽前就拒絕、理由說是資料夾的權限，不說成找不到、不叫人換個方式啟動', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const c = fixture(t, 'file');
  const dir = join(c.root, 'ledger');
  const file = join(dir, 'store.db');
  await makeLedger(t, file, 'binding-folder-' + process.pid + '-' + Date.now());
  const hash = sha(file);
  // 連結放在進得去的資料夾、指到進不去的那一個：理由一樣是資料夾，不是找不到。
  const link = join(c.root, 'alias.db');
  fs.symlinkSync(join('ledger', 'store.db'), link);   // 用相對位置寫的連結：印出來也要是完整位置
  const check = (/** @type {string} */ text, /** @type {string} */ label) => {
    assert.match(text, /資料檔所在的資料夾進不去/, label);
    assert.doesNotMatch(text, /不存在|桌面捷徑/, '檔還在；換個方式啟動也解決不了資料夾的權限');
  };
  try {
    for (const mode of [0o600, 0o000]) {
      fs.chmodSync(dir, mode);
      const label = mode.toString(8);
      const r = await startServer(c, link);
      assert.equal(r.started, false, label + ' ' + r.stdout);
      assert.equal(r.code, 1, r.stderr);
      check(r.stderr, label);
      const o = await openViaRepo(c, file);
      assert.equal(o.ok, false, o.stdout);
      check(o.message, label);
      assert.ok(!o.message.includes(c.root), '公開訊息不可帶本機位置');
      assert.ok(r.stderr.includes('要查看的檔：' + JSON.stringify(file)), '從連結啟動，要查看的是它指到的那個檔：' + r.stderr);
      assert.ok(o.stderr.includes(file), '位置要印在本機終端');
    }
  } finally { fs.chmodSync(dir, 0o700); }
  assert.equal(sha(file), hash);
  // 系統也可能回 EPERM（macOS 用 sandbox-exec 擋一個假資料夾量過）；考題用替身回這個碼。
  const denied = await openViaRepo(withFault(c, 'statSync', 'EPERM', file), file);
  assert.equal(denied.ok, false, denied.stdout);
  check(denied.message, 'EPERM');
});

test('本機檔在、真帳本旁邊的 -wal 或 -shm 不能讀或不能寫：開始監聽前就拒絕、說出是哪一個，檔案都不動；權限改回來讀得到只在 -wal 裡的那一筆，兩個都不在也照常開', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'ledger', 'store.db');
  await makeLedger(t, file, 'binding-side-base-' + process.pid + '-' + Date.now());
  // 再存一筆、不關庫就結束：旁邊留下 -wal 與 -shm，最後那一筆只在 -wal 裡。
  const mark = 'binding-side-' + process.pid + '-' + Date.now();
  const plain = fixture(t, null);
  exitWithoutClose(`import * as repo from ${JSON.stringify(pathToFileURL(join(plain.source, 'lib/repo.js')).href)};
    const db = await repo.getDb();
    db.history.push({ id: ${JSON.stringify(mark)}, month: '2026-02', amount: 2 });
    await repo.saveDb(db);`, { cwd: plain.source, env: { ...plain.env, STORE_FILE: file } });
  const hashes = sideHashes(file);
  assert.ok(hashes['-wal'] && hashes['-shm'], '前提：旁邊真的有 -wal 與 -shm');
  assert.ok(!fs.readFileSync(file).includes(mark), '前提：最後那一筆還沒併回主檔');
  // 連結在別的資料夾、用別的檔名，要解開兩層才到真檔；兩層旁邊都沒有 -wal、-shm：要核的是真檔旁邊那兩個。
  const link = join(c.root, 'elsewhere', 'alias.db');
  fs.mkdirSync(join(c.root, 'elsewhere'));
  fs.symlinkSync(file, join(c.root, 'elsewhere', 'via.db'));
  fs.symlinkSync('via.db', link);
  const before = listing(c.root);
  const check = (/** @type {string} */ text, /** @type {string} */ stderr, /** @type {string} */ side, /** @type {string} */ label) => {
    assert.ok(text.includes('資料檔旁邊的 ' + side + ' 檔讀寫權限不對'), label + ' ' + text);
    assert.doesNotMatch(text, /桌面捷徑/, '換個方式啟動解決不了權限');
    assert.ok(stderr.includes('要查看的檔：' + JSON.stringify(file + side)), '本機終端要印出真檔旁邊的那一個：' + label + ' ' + stderr);
  };
  for (const side of ['-wal', '-shm']) for (const mode of [0o400, 0o200, 0o000]) {
    fs.chmodSync(file + side, mode);
    const label = side + ' ' + mode.toString(8);
    const r = await startServer(c, link);
    const o = await openViaRepo(c, file);
    fs.chmodSync(file + side, 0o600);
    assert.equal(r.started, false, label + ' ' + r.stdout);
    assert.equal(r.code, 1, label + ' ' + r.stderr);
    check(r.stderr, r.stderr, side, label);
    assert.equal(o.ok, false, label + ' ' + o.stdout);
    check(o.message, o.stderr, side, label);
    assert.ok(!o.message.includes(c.root), '公開訊息不可帶本機位置');
    assert.deepEqual(sideHashes(file), hashes, label);
    assert.deepEqual(listing(c.root), before, label);
  }
  // 連結也算在（連到好好的檔也一樣，SQLite 不跟著走）：只有確認真的不在才略過。那不是權限，說成權限會叫人查錯地方：公開訊息說無法開啟，本機終端說它是什麼。
  for (const [side, to] of [['-wal', 'nowhere'], ['-wal', 'store.db-kept'], ['-shm', 'store.db-shm']]) {
    fs.renameSync(file + side, file + '-kept');
    fs.symlinkSync(to, file + side);
    const r = await startServer(c, link);
    const o = await openViaRepo(c, file);
    fs.unlinkSync(file + side);
    fs.renameSync(file + '-kept', file + side);
    assert.equal(r.started, false, side + ' ' + r.stdout);
    assert.equal(r.code, 1, side + ' ' + r.stderr);
    assert.equal(o.ok, false, side + ' ' + o.stdout);
    for (const [text, stderr] of [[r.stderr, r.stderr], [o.message, o.stderr]]) {
      assert.match(text, /本機資料庫無法開啟/, side);
      assert.doesNotMatch(text, /權限|桌面捷徑/, side);
      assert.ok(stderr.includes('原因：' + JSON.stringify(`資料檔旁邊的 ${side} 不是一般檔案（是連結）：${file}${side}`)), side + ' ' + stderr);
    }
    assert.ok(!o.message.includes(c.root), '公開訊息不可帶本機位置');
    assert.deepEqual(sideHashes(file), hashes, side);
  }
  const back = await openViaRepo(c, link);
  assert.ok(back.ok && back.history.includes(mark), back.stdout + back.stderr);
  // 正常關掉一次，SQLite 會把兩個都收走。
  const d = new DatabaseSync(file);
  d.prepare('SELECT count(*) FROM kv').get(); d.close();
  assert.ok(!fs.existsSync(file + '-wal') && !fs.existsSync(file + '-shm'), '前提：兩個都不在');
  const absent = await openViaRepo(c, link);
  assert.ok(absent.ok && absent.history.includes(mark), absent.stdout + absent.stderr);
});

test('本機檔在、資料檔或它旁邊的檔查不出來（讀取出錯，不是沒有也不是權限）：開始監聽前就拒絕、不猜；是哪一個、系統給的原因都印在本機終端', async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'ledger', 'store.db');
  await makeLedger(t, file, 'binding-unknown-' + process.pid + '-' + Date.now());
  const hashes = sideHashes(file);
  const before = listing(c.root);
  for (const [name, at, which] of /** @type {const} */ ([['statSync', file, '資料檔'], ['accessSync', file, '資料檔'], ['realpathSync', file, '資料檔'], ['lstatSync', file + '-wal', '資料檔旁邊的 -wal 檔']])) {
    const bad = withFault(c, name, 'EIO', at);
    const r = await startServer(bad, file);
    assert.equal(r.started, false, name + ' ' + r.stdout);
    assert.equal(r.code, 1, r.stderr);
    const o = await openViaRepo(bad, file);
    assert.equal(o.ok, false, o.stdout);
    for (const [text, stderr] of [[r.stderr, r.stderr], [o.message, o.stderr]]) {
      assert.match(text, /本機資料庫無法開啟/, name);
      assert.doesNotMatch(text, /不存在|權限|桌面捷徑/, name);
      assert.ok(stderr.includes('原因：' + JSON.stringify(`${which}的狀況查不出來（EIO）：${at}`)), name + ' ' + stderr);
    }
    assert.ok(!o.message.includes(c.root), '公開訊息不可帶本機位置');
    assert.deepEqual(sideHashes(file), hashes, name);
  }
  assert.deepEqual(listing(c.root), before);
  const ok = await openViaRepo(c, file);
  assert.equal(ok.ok, true, '對照：拿掉替身就開得起來 ' + ok.stdout);
});

/** 設定直接寫「連到別處的資料夾/../帳本」：檔案系統走到的（written）跟正式開庫打開的（used）是兩個檔。兩個都放真的帳本，各有自己的標記。
 * @param {import('node:test').TestContext} t @param {string} root */
async function twoLedgers(t, root) {
  fs.mkdirSync(join(root, 'actual', 'child'), { recursive: true });
  fs.symlinkSync(join('actual', 'child'), join(root, 'hop'));
  const text = `${root}/hop/../book.db`;   // 不可以用 join 組：它會先把 `..` 消掉
  const written = join(root, 'actual', 'book.db'), used = join(root, 'book.db'), tag = process.pid + '-' + Date.now();
  const marks = { written: 'hop-written-' + tag, used: 'hop-used-' + tag, later: 'hop-later-' + tag };
  for (const [file, mark] of [[written, marks.written], [used, marks.used]]) {
    await makeLedger(t, file, mark);
    const d = new DatabaseSync(file); d.prepare('SELECT count(*) FROM kv').get(); d.close();   // 正常關掉一次，旁邊的兩個檔會收走
    for (const name of fs.readdirSync(join(file, '..'))) if (name.startsWith('book.db.')) fs.rmSync(join(file, '..', name));   // 建假帳本時留下的備份拿掉：下面要看的是這次自己備份的
  }
  assert.equal(fs.realpathSync.native(text), written, '前提：檔案系統自己走，會走到 actual 裡的那一個');
  return { text, written, used, marks };
}

/** 這個帳本的歷史紀錄裡有沒有這個標記。不可以唯讀開：那樣旁邊的兩個檔會留著。 @param {string} file @param {string} mark */
function holds(file, mark) {
  const d = new DatabaseSync(file);
  try { return /** @type {any} */ (d.prepare("SELECT data FROM kv WHERE key = 'history'").get()).data.includes(mark); } finally { d.close(); }
}

test('本機檔在、STORE_FILE 直接寫「連到別處的資料夾/../帳本」，兩個位置都有帳本：讀寫、旁邊的檔、日誌都照正式開庫打開的那一個；備份照正式版放在另一個旁邊，內容是打開的那一個，另一個帳本自己沒有被改到', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const c = fixture(t, 'file'), { text, written, used, marks } = await twoLedgers(t, c.root), kept = sha(written);
  // 沒有要開的那一個，旁邊的檔唯讀：沒有關係，照常啟動。
  fs.writeFileSync(written + '-wal', '', { mode: 0o400 });
  const r = await startServer(c, text);
  assert.equal(r.started, true, r.stderr);
  assert.equal(r.api?.status, 200, r.api?.body);
  assert.deepEqual([marks.used, marks.written].map(mark => r.api?.body.includes(mark)), [true, false], '讀到的是打開的那一個');
  assert.deepEqual([holds(written + '.bak', marks.used), fs.existsSync(used + '.bak')], [true, false], '啟動備份');
  const service = JSON.stringify(pathToFileURL(join(c.source, 'lib/services/backup.js')).href);
  const saved = await openViaRepo(c, text, `db.history.push({ id: ${JSON.stringify(marks.later)}, month: '2026-03', amount: 3 }); await repo.saveDb(db); repo.backupNow();
    await (await import(${service})).dailyBackupIfDue('2027-01-02'); db.history = (await repo.getDb()).history;`);
  assert.ok(saved.ok && saved.history.includes(marks.later), saved.stdout + saved.stderr);
  fs.rmSync(written + '-wal');
  assert.deepEqual([used, written + '.manual.bak', join(c.root, 'backups', 'store-2027-01-02.db')].map(file => holds(file, marks.later)), [true, true, true], '存進打開的那一個；操作前備份、每日備份的內容也是它');
  assert.equal(sha(written), kept);
  // 換成要開的那一個旁邊的檔唯讀：拒絕，說的是它旁邊的那一個。
  fs.writeFileSync(used + '-shm', 's', { mode: 0o400 });
  const side = await openViaRepo(c, text);
  assert.match(side.message, /資料檔旁邊的 -shm 檔讀寫權限不對/);
  assert.ok(side.stderr.includes('要查看的檔：' + JSON.stringify(used + '-shm')), side.stderr);
  fs.rmSync(used + '-shm'); fs.rmSync(used);
  // 要開的那一個旁邊有沒收尾的日誌：印的是它旁邊的那一個，不是另一個旁邊（那裡沒有日誌）。
  leaveHotJournal(used);
  const hot = await openViaRepo(c, text);
  assert.match(hot.message, /沒收尾的日誌/);
  assert.ok(hot.stderr.includes('日誌：' + JSON.stringify(used + '-journal')), hot.stderr);
  assert.equal(sha(written), kept, '從頭到尾，另一個帳本都沒有被改到');
});

test('本機檔在、STORE_FILE 直接寫「連到別處的資料夾/../帳本」，兩個位置有一個的帳本不能用：開始監聽前就拒絕，說的、印的都是出問題的那一個，兩個檔都不動', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const c = fixture(t, 'file');
  /** 這幾種在開任何 SQLite 連線之前就會停，所以放假內容就好。 @type {[RegExp, (path: string) => void][]} */
  const harms = [
    [/資料檔不存在或讀不到/, path => fs.rmSync(path)],
    [/指的不是一般檔案/, path => { fs.rmSync(path); fs.mkdirSync(path); }],
    [/資料檔是空的/, path => fs.writeFileSync(path, '')],
    [/資料檔只有 1 個位元組/, path => fs.writeFileSync(path, 'x')],
    [/資料檔讀寫權限不對/, path => fs.chmodSync(path, 0o400)],
  ];
  const cases = harms.flatMap(([reason, harm]) => ['actual/book.db', 'book.db'].map(which => ({ reason, harm, which })));
  const folder = (/** @type {number} */ i) => {
    const dir = join(c.root, 'case' + i);
    fs.mkdirSync(join(dir, 'actual', 'child'), { recursive: true });
    fs.symlinkSync(join('actual', 'child'), join(dir, 'hop'));
    fs.writeFileSync(join(dir, 'actual', 'book.db'), 'written-ledger'); fs.writeFileSync(join(dir, 'book.db'), 'used-ledger');
    fs.writeFileSync(join(dir, 'book.db-wal'), 'only-here');
    return dir;
  };
  await inBatches(cases, async ({ reason, harm, which }, i) => {
    const dir = folder(i), bad = join(dir, which), text = `${dir}/hop/../book.db`, label = `${which} ${reason}`;
    harm(bad);
    const before = listing(dir);
    const r = await startServer(c, text), o = await openViaRepo(c, text);
    assert.deepEqual([r.started, r.code, o.ok], [false, 1, false], label + r.stdout + o.stdout);
    for (const [said, stderr] of [[r.stderr, r.stderr], [o.message, o.stderr]]) {
      assert.match(said, reason, label);
      // 打開的那一個，位置就是定位印的主檔；另一個要另外印，不然人會照著主檔那一行去查好好的那一個。
      assert.ok(stderr.includes('主檔：' + JSON.stringify(join(dir, 'book.db'))), stderr);
      assert.deepEqual(stderr.match(/要查看的檔：.*/g), which === 'book.db' ? null : ['要查看的檔：' + JSON.stringify(bad)], label);
    }
    assert.ok(!o.message.includes(c.root), '公開訊息不可帶本機位置');
    assert.deepEqual(listing(dir), before, label);
  });
  // 走不過去、查不出來的也一樣：印的是另一個卡在哪裡。
  const dir = folder(cases.length), text = `${dir}/hop/../book.db`, written = join(dir, 'actual', 'book.db'), before = listing(dir);
  const broken = await openViaRepo(withFault(c, 'statSync', 'EIO', [text, written]), text);
  assert.ok(!broken.ok && broken.stderr.includes('原因：' + JSON.stringify(`資料檔的狀況查不出來（EIO）：${written}`)), broken.stdout + broken.stderr);
  // 寫得太長，系統走不到；自己一段一段走會走到 actual 裡那個好好的帳本：要查看的是設定寫的那一串，不可以指著它說不在。
  const long = `${dir}/hop/..${'/.'.repeat(2100)}/book.db`, far = await openViaRepo(c, long);
  assert.match(far.message, /資料檔不存在或讀不到/);
  assert.deepEqual(far.stderr.match(/要查看的檔：.*/g), ['要查看的檔：' + JSON.stringify(long.slice(0, 2048) + '…（已截短）')]);
  fs.chmodSync(join(dir, 'actual', 'child'), 0o600);
  const locked = await openViaRepo(c, text);
  fs.chmodSync(join(dir, 'actual', 'child'), 0o700);
  assert.match(locked.message, /資料檔所在的資料夾進不去/);
  assert.ok(locked.stderr.includes('要查看的檔：' + JSON.stringify(`${dir}/actual/child/../book.db`)), locked.stderr);
  assert.deepEqual(listing(dir), before);
});

test('STORE_FILE 直接寫「連到別處的資料夾/../帳本」：舊版 JSON 照正式版從檔案系統走到的那一個旁邊搬，動手前的備份也放那裡；打開的那一個旁邊有更新的同名 JSON 也不會換成它', { skip: process.platform === 'win32' }, async (t) => {
  const c = fixture(t, 'file'), { text, written, used } = await twoLedgers(t, c.root), tag = process.pid + '-' + Date.now();
  const d = new DatabaseSync(used); d.prepare("DELETE FROM kv WHERE key IN ('__dbUpdatedAt', '__ledgerMigratedAt')").run(); d.close();   // 搬家之後還沒有另外存過；帳本歸屬也還沒補過
  const put = (/** @type {string} */ file, /** @type {string} */ mark, /** @type {number} */ later) => {
    const seed = JSON.parse(fs.readFileSync(join(c.source, 'data/seed.json'), 'utf8')), when = Date.now() / 1000 + later;
    fs.writeFileSync(file, JSON.stringify({ ...seed, history: [{ id: mark, month: '2026-01', amount: 1 }] }));
    fs.utimesSync(file, when, when);
  };
  put(written.replace(/db$/, 'json'), 'json-written-' + tag, -60);   // 比搬家早：搬過一次就不再搬
  assert.deepEqual((await openViaRepo(c, text)).history, ['json-written-' + tag]);
  put(used.replace(/db$/, 'json'), 'json-used-' + tag, 60);
  for (const when of ['重開', '再開一次']) assert.deepEqual((await openViaRepo(c, text)).history, ['json-written-' + tag], when);
  const old = new DatabaseSync(used); old.prepare("DELETE FROM kv WHERE key = '__secTradesContractAt'").run();   // 還沒清掃過，躺著一筆不合格式的舊證券交易
  old.prepare("INSERT INTO kv(key, data) VALUES('securityTrades', ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data").run(JSON.stringify([{ id: 'old', symbol: 'DEMO', tradeDate: '2026-10-12' }])); old.close();
  assert.deepEqual((await openViaRepo(c, text)).history, ['json-written-' + tag]);
  assert.deepEqual(['.pre-ledger-migration.bak', '.pre-sec-contract.bak'].map(end => [written, used].map(file => fs.existsSync(file + end))), [[true, false], [true, false]], '兩種動手前的備份');
});

test('沒有本機檔、主檔不在或是空的，旁邊還有沒有併回去的資料：不建新帳本，原樣留著、說得出是哪一個檔；把主檔放回去，資料還在', { skip: process.platform === 'win32' }, async (t) => {
  const c = fixture(t, null), file = join(c.root, 'book.db');
  const marks = { main: 'stranded-main-' + process.pid + '-' + Date.now(), side: 'stranded-side-' + process.pid + '-' + Date.now() };
  await makeLedger(t, file, marks.main);
  // 存進去還沒併回主檔就結束：這一筆只在 -wal 裡。
  exitWithoutClose(`import { DatabaseSync } from 'node:sqlite';
    const d = new DatabaseSync(${JSON.stringify(file)}); d.exec('PRAGMA wal_autocheckpoint = 0');
    const history = JSON.parse(d.prepare("SELECT data FROM kv WHERE key = 'history'").get().data);
    d.prepare("UPDATE kv SET data = ? WHERE key = 'history'").run(JSON.stringify([...history, { id: ${JSON.stringify(marks.side)}, month: '2026-04', amount: 4 }]));`);
  const whole = fs.readFileSync(file), wal = fs.readFileSync(file + '-wal');
  assert.deepEqual([whole.includes(marks.side), wal.includes(marks.side)], [false, true], '前提：只在 -wal 裡');
  // as-book.db 是指到主檔的連結：要看的是真檔旁邊，不是連結旁邊。
  const cases = ['', 'hop/../', 'as-'].flatMap(way => [null, 0, 1].flatMap(size => ['-wal', '-journal'].map(side => ({ way, size, side }))));
  await inBatches(cases, async ({ way, size, side }, i) => {
    const dir = join(c.root, 'case' + i), book = join(dir, 'book.db'), label = `${way} ${size} ${side}`;
    fs.mkdirSync(join(dir, 'actual', 'child'), { recursive: true });
    fs.symlinkSync(join('actual', 'child'), join(dir, 'hop'));
    fs.symlinkSync('book.db', join(dir, 'as-book.db'));
    fs.writeFileSync(join(dir, 'actual', 'book.db'), 'another-ledger');
    if (size !== null) fs.writeFileSync(book, whole.subarray(0, size));
    fs.writeFileSync(book + side, wal);
    const before = listing(dir), hashes = sideHashes(book);
    const r = await openViaRepo(c, `${dir}/${way}book.db`, '', 2);
    assert.deepEqual(r.all.map((/** @type {any} */ x) => x.ok), [false, false], label + r.stdout);
    assert.match(r.message, /本機資料庫安全建立失敗/, label);
    assert.ok(!r.message.includes(c.root), '公開訊息不可帶本機位置');
    assert.ok(r.stderr.includes('原因：' + JSON.stringify(`資料檔不在或是空的，旁邊卻還有 ${book}${side}，裡面可能有只存在那裡的資料。建新的帳本會蓋掉它，這次不建。`)), label + r.stderr);
    assert.deepEqual([sideHashes(book), listing(dir)], [hashes, before], label);
  });
  // 寫的是相對位置、開庫之前換過工作資料夾：看的是那時候真的會打開的那一個旁邊。
  const moved = join(c.root, 'moved');
  fs.mkdirSync(moved); fs.writeFileSync(join(moved, 'later.db-wal'), wal);
  exitWithoutClose(`import assert from 'node:assert/strict'; import { getDb } from ${JSON.stringify(pathToFileURL(join(c.source, 'lib/repo.js')).href)};
    process.chdir(${JSON.stringify(moved)}); await assert.rejects(getDb(), /本機資料庫安全建立失敗/);`, { cwd: c.root, env: { ...c.env, STORE_FILE: 'later.db' } });
  assert.deepEqual([fs.readdirSync(moved), fs.readFileSync(join(moved, 'later.db-wal')).equals(wal)], [['later.db-wal'], true]);
  // 從網頁來的第一次讀取也一樣，不會回一本示範帳本。
  fs.rmSync(file); fs.rmSync(file + '-shm');
  const r = await startServer(c, file);
  assert.deepEqual([r.started, r.api?.status, sideHashes(file).main, fs.readFileSync(file + '-wal').equals(wal)], [true, 500, null, true], r.stderr);
  assert.match(r.api?.body || '', /本機資料庫安全建立失敗/);
  fs.writeFileSync(file, whole);
  const back = await openViaRepo(c, file);
  assert.ok(back.ok && [marks.main, marks.side].every(mark => back.history.includes(mark)), back.stdout + back.stderr);
});

test('沒有本機檔、主檔不在，旁邊的 -wal、-journal 也不在或是空的：照舊建新帳本；查不出來的停下', { skip: process.platform === 'win32' }, async (t) => {
  const c = fixture(t, null);
  for (const [i, sides] of [[], ['-wal'], ['-journal'], ['-shm']].entries()) {
    const file = join(c.root, `new${i}`, 'store.db');
    fs.mkdirSync(join(c.root, `new${i}`));
    for (const side of sides) fs.writeFileSync(file + side, side === '-shm' ? 'left-over' : '');   // -shm 不帶資料，有內容也不擋
    const r = await openViaRepo(c, file);
    assert.equal(r.ok, true, sides + r.stdout + r.stderr);
    assert.match(r.stdout, /這是新的資料庫：已放入示範資料/);
  }
  const file = join(c.root, 'unsure.db');
  for (const [name, path, why] of /** @type {const} */ ([['lstatSync', file + '-wal', 'stand-in ' + file + '-wal'], ['statSync', file, 'stand-in ' + file], ['readlinkSync', c.root, '資料檔的位置查不出來（EIO）']])) {
    const r = await openViaRepo(withFault(c, name, 'EIO', path), file);
    assert.equal(r.ok, false, path + r.stdout);
    assert.match(r.message, /本機資料庫安全建立失敗/);
    assert.ok(r.stderr.includes('原因：' + JSON.stringify(why)), r.stderr);
    assert.equal(fs.existsSync(file), false, path);
  }
  // 主檔有內容就不問真檔在哪裡：用上面那個讀不到連結的替身再開一次，帳本照樣打得開。
  assert.equal((await openViaRepo(c, file)).ok, true);
  const open = await openViaRepo({ ...withFault(c, 'readlinkSync', 'EIO', c.root), fault: '' }, file);
  assert.deepEqual([open.ok, open.stderr.includes('[替身]')], [true, false], open.stderr);
});

test('沒有本機檔、STORE_FILE 是連結而指到的檔名不是 UTF-8，主檔是空的、旁邊還有沒有併回去的資料：不建新帳本，原樣留著；主檔好好的，照樣打得開', { skip: process.platform === 'win32' }, async (t) => {
  const c = fixture(t, null), dir = join(c.root, 'raw'), link = join(dir, 'book.db'), raw = Buffer.concat([Buffer.from('real'), Buffer.from([0xff]), Buffer.from('.db')]);
  fs.mkdirSync(dir); fs.symlinkSync(raw, link);
  const real = Buffer.concat([Buffer.from(dir + '/'), raw]), wal = Buffer.concat([real, Buffer.from('-wal')]);
  // Mac 平常的磁碟（APFS）不收這種檔名：那裡連結指到的檔一定不在，只驗它停下、沒有多出檔。Linux 與 HFS+ 收
  let kept = true;
  try { fs.writeFileSync(real, ''); fs.writeFileSync(wal, 'only-copy'); } catch (e) { kept = false; assert.equal(/** @type {any} */ (e).code, 'EILSEQ'); }
  const names = () => fs.readdirSync(dir, 'buffer').map(n => n.toString('latin1')).sort(), before = names();
  const r = await openViaRepo(c, link);
  assert.equal(r.ok, false, r.stdout);
  assert.match(r.message, /本機資料庫安全建立失敗/);
  assert.ok(r.stderr.includes('資料檔的位置查不出來（EILSEQ）'), r.stderr);
  assert.deepEqual(names(), before, '沒有多出檔，也沒有少');
  if (!kept) return;
  assert.deepEqual([fs.statSync(real).size, fs.readFileSync(wal, 'utf8')], [0, 'only-copy']);
  fs.unlinkSync(wal);
  await makeLedger(t, join(c.root, 'plain.db'), 'raw-name-mark');
  fs.copyFileSync(join(c.root, 'plain.db'), real);
  const ok = await openViaRepo(c, link);
  assert.ok(ok.ok && ok.history.includes('raw-name-mark'), ok.stdout + ok.stderr);
});

test('本機檔在、STORE_FILE 是先走進目錄連結再回上一層的連結（`hop/../store.db`）：看的是真的會開的那一個帳本旁邊，不是連結旁邊同名的那一個', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'actual', 'store.db'), beside = join(c.root, 'store.db'), link = join(c.root, 'link.db');
  const mark = 'binding-hop-' + process.pid + '-' + Date.now();
  await makeLedger(t, file, mark);
  fs.mkdirSync(join(c.root, 'actual', 'child'));
  fs.symlinkSync(join('actual', 'child'), join(c.root, 'hop'));
  fs.symlinkSync('hop/../store.db', link);   // 不可以用 join 組：它會先把 `..` 消掉
  fs.writeFileSync(beside, 'another-ledger');
  fs.writeFileSync(beside + '-wal', 'w', { mode: 0o400 });
  const ok = await openViaRepo(c, link);
  assert.ok(ok.ok && ok.history.includes(mark), '別的帳本旁邊的檔唯讀，跟這一個沒有關係：' + ok.stdout + ok.stderr);
  fs.chmodSync(beside + '-wal', 0o600);
  fs.writeFileSync(file + '-shm', 's', { mode: 0o400 });
  const o = await openViaRepo(c, link);
  assert.equal(o.ok, false, o.stdout);
  assert.match(o.message, /資料檔旁邊的 -shm 檔讀寫權限不對/);
  assert.ok(o.stderr.includes('要查看的檔：' + JSON.stringify(file + '-shm')), o.stderr);
});

test('本機檔在、STORE_FILE 指到只有 1 位元組而且讀不到的檔：理由說 1 位元組，不說成權限', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'one-byte.db');
  fs.writeFileSync(file, 'x');
  fs.chmodSync(file, 0o000);
  const r = await startServer(c, file);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /資料檔只有 1 個位元組/);
  assert.doesNotMatch(r.stderr, /讀寫權限不對/);
});

test('本機檔在、STORE_FILE 指到不是這個網頁帳本的 SQLite 檔：開庫時拒絕（同一個行程第二次開也拒絕），檔案位元組不變、不長 -wal、不灌示範資料', async (t) => {
  const c = fixture(t, 'file');
  const other = join(c.root, 'other.db');
  const d1 = new DatabaseSync(other);
  d1.exec('CREATE TABLE notes (x TEXT)'); d1.close();
  const kvOnly = join(c.root, 'kv-only.db');
  const d2 = new DatabaseSync(kvOnly);
  d2.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, data TEXT NOT NULL); INSERT INTO kv VALUES ('transactions', '[]')"); d2.close();
  // 同名表、有 key 欄也有 settings 列，但缺 data 欄（#759 掃描第 2 條）：只核表名與 settings 列會放行它、接著切 WAL 寫檔。
  const noData = join(c.root, 'kv-no-data.db');
  const d3 = new DatabaseSync(noData);
  d3.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT); INSERT INTO kv VALUES ('settings', '{}')"); d3.close();
  // 同名表但沒有 key 欄：查 settings 列那一步會丟 SQLite 錯誤，要歸到「不是帳本」而不是「無法開啟」。
  const noKey = join(c.root, 'kv-no-key.db');
  const d4 = new DatabaseSync(noKey);
  d4.exec("CREATE TABLE kv (k TEXT, data TEXT); INSERT INTO kv VALUES ('settings', '{}')"); d4.close();
  const before = listing(c.root);
  for (const file of [other, kvOnly, noData, noKey]) {
    const hash = sha(file);
    const r = await startServer(c, file);
    assert.equal(r.started, true, r.stderr);
    assert.equal(r.api?.status, 500, r.api?.body);
    assert.match(r.api?.body || '', /不是這個網頁的帳本/);
    assert.ok(!(r.api?.body || '').includes(c.root), '公開訊息不可帶本機位置');
    const o = await openViaRepo(c, file, '', 2);
    assert.deepEqual(o.all.map((/** @type {any} */ x) => x.ok), [false, false], o.stdout);
    for (const x of o.all) assert.match(x.message, /不是這個網頁的帳本/, '同一個行程第二次開也要照樣拒絕');
    assert.equal(sha(file), hash, file);
  }
  assert.deepEqual(listing(c.root), before);
});

test('本機檔在、STORE_FILE 指到旁邊帶沒收尾 -journal 的外來 SQLite 檔：唯讀確認時就拒絕、理由說是日誌，主檔與 -journal 位元組不變、沒多出檔', async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'hot.db');
  leaveHotJournal(file);
  const control = openControl(c.root, file, ['-journal']);
  assert.notEqual(control.after.main, control.before.main, '對照：讀寫連線會回滾日誌、改到主檔');
  assert.equal(control.after['-journal'], null, '對照：讀寫連線會把 -journal 收掉');
  const before = listing(c.root);
  const hashes = sideHashes(file);
  assert.equal(hashes['-wal'], null, '前提：回滾模式的夾具旁邊沒有 -wal');
  assert.equal(hashes['-shm'], null, '前提：回滾模式的夾具旁邊沒有 -shm');
  const r = await startServer(c, file);
  assert.equal(r.started, true, r.stderr);
  assert.equal(r.api?.status, 500, r.api?.body);
  assert.match(r.api?.body || '', /沒收尾的日誌/);
  assert.match(r.api?.body || '', /不要刪除、改名或只移走那個 -journal/);
  assert.doesNotMatch(r.api?.body || '', /桌面捷徑/, '照「用桌面捷徑啟動」做只會再撞一次');
  assert.ok(!(r.api?.body || '').includes(c.root), '公開訊息不可帶本機位置');
  const o = await openViaRepo(c, file, '', 2);
  assert.deepEqual(o.all.map((/** @type {any} */ x) => x.ok), [false, false], o.stdout);
  for (const x of o.all) {
    assert.match(x.message, /沒收尾的日誌/, '同一個行程第二次開也要照樣拒絕');
    assert.match(x.message, /不要刪除、改名或只移走那個 -journal/);
    assert.ok(!x.message.includes(c.root), '公開訊息不可帶本機位置');
  }
  assert.ok(o.stderr.includes('日誌：' + JSON.stringify(file + '-journal')), '本機終端要印出日誌的位置：' + o.stderr);
  assert.deepEqual(sideHashes(file), hashes);
  assert.deepEqual(listing(c.root), before);
  // STORE_FILE 是別的資料夾裡、別的檔名的連結時，日誌還是在真檔旁邊（FIN-082）：照連結那一側印，會叫人去找一個不存在的檔。
  const link = join(c.root, 'elsewhere', 'alias.db');
  fs.mkdirSync(join(c.root, 'elsewhere'));
  fs.symlinkSync(file, link);
  const viaLink = await openViaRepo(c, link);
  assert.equal(viaLink.ok, false, viaLink.stdout);
  assert.match(viaLink.message, /沒收尾的日誌/);
  assert.ok(viaLink.stderr.includes('日誌：' + JSON.stringify(file + '-journal')), '要印真檔旁邊的那一個：' + viaLink.stderr);
  // 開檔前查得到真檔、說日誌時卻查不出來（realStoreFile 只在說日誌時問；連結自己、真檔的資料夾各一次）：說沒查到、查到哪裡，不拿半路的位置拼一個日誌出來——人會照著去保留一個不存在的檔。
  // 低階錯誤的原文帶著本機位置，也不可取代這則拒絕跑到公開訊息裡。
  for (const [stuck, seen] of [[link, link], [c.root + '/elsewhere', link], [file, file]]) {
    const unresolved = await openViaRepo(withFault(c, 'readlinkSync', 'EIO', stuck), link);
    assert.match(unresolved.message, /沒收尾的日誌/);
    assert.ok(unresolved.stderr.includes('日誌的位置查不出來（EIO），只查到：' + JSON.stringify(seen)), unresolved.stderr);
    assert.ok(!unresolved.stderr.includes('-journal"'), '沒有印出任何一個日誌的位置：' + unresolved.stderr);
  }
  assert.deepEqual(sideHashes(file), hashes);
});

test('本機檔在、資料檔是 WAL 模式的外來 SQLite 檔而資料夾不能寫：唯讀開檔回的是別的唯讀延伸碼，照「無法開啟」拒絕、不說成日誌', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const c = fixture(t, 'file');
  const dir = join(c.root, 'locked');
  const file = join(dir, 'wal-closed.db');
  fs.mkdirSync(dir);
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL'); d.exec('CREATE TABLE notes (x TEXT)'); d.close();
  const hash = sha(file);
  fs.chmodSync(dir, 0o500);
  try {
    // 前提：這個夾具讓唯讀開檔回主碼 8、但延伸碼不是熱日誌那一個（776）；換了 SQLite 版本不再如此就先紅在這裡。
    const u = pathToFileURL(file);
    u.searchParams.set('mode', 'ro');
    let code = 0;
    const probe = new DatabaseSync(u.href);
    try { probe.prepare("SELECT name FROM pragma_table_info('kv')").all(); } catch (e) { code = /** @type {any} */ (e).errcode; } finally { probe.close(); }
    assert.equal(code & 0xff, 8, '前提：主碼是唯讀，實得 ' + code);
    assert.notEqual(code, 776, '前提：不是熱日誌的延伸碼');
    const o = await openViaRepo(c, file, '', 2);
    assert.deepEqual(o.all.map((/** @type {any} */ x) => x.ok), [false, false], o.stdout);
    for (const x of o.all) {
      assert.match(x.message, /本機資料庫無法開啟/);
      assert.doesNotMatch(x.message, /日誌|-journal/, '沒有日誌卻說成日誌，會叫人去找一個不存在的檔');
    }
    assert.ok(!o.stderr.includes('日誌：'), o.stderr);
  } finally { fs.chmodSync(dir, 0o700); }
  assert.equal(sha(file), hash);
  assert.deepEqual(fs.readdirSync(dir), ['wal-closed.db']);
});

test('本機檔在、唯讀確認過後資料檔才被換成不是帳本的檔：讀寫連線上再核一次才擋得到，換進來的檔位元組不變', async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'ledger', 'store.db');
  await makeLedger(t, file, 'binding-swap-' + process.pid + '-' + Date.now());
  const other = join(c.root, 'other.db');
  const d = new DatabaseSync(other);
  d.exec('CREATE TABLE notes (x TEXT)'); d.close();
  const hash = sha(other);
  // 換檔的時機＝這次開庫裡第一次關連線（唯讀確認那條）之後：讀寫連線還沒開。
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import fs from 'node:fs';
    import { DatabaseSync } from 'node:sqlite';
    import * as repo from ${JSON.stringify(pathToFileURL(join(c.source, 'lib/repo.js')).href)};
    const close = DatabaseSync.prototype.close;
    let closed = 0;
    DatabaseSync.prototype.close = function () {
      close.call(this);
      if (closed++ === 0) fs.renameSync(${JSON.stringify(other)}, ${JSON.stringify(file)});
    };
    let message = '';
    try { await repo.getDb(); } catch (e) { message = e.message; }
    console.log(JSON.stringify({ message }));`], { cwd: c.source, env: { ...c.env, STORE_FILE: file }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!fs.existsSync(other), '前提：真的換過檔');
  assert.match(JSON.parse(r.stdout.trim().split('\n').pop() || '{}').message, /不是這個網頁的帳本/);
  assert.equal(sha(file), hash, '切 WAL、建表、灌示範資料都會改到這個檔');
});

test('本機檔在、STORE_FILE 指到 WAL 沒收尾的外來 SQLite 檔：拒絕，主檔與 -wal 位元組不變、沒多出檔', async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'wal.db');
  exitWithoutClose(`import { DatabaseSync } from 'node:sqlite';
    const d = new DatabaseSync(${JSON.stringify(file)});
    d.exec('PRAGMA journal_mode = WAL'); d.exec('PRAGMA wal_autocheckpoint = 0');
    d.exec('CREATE TABLE notes (x TEXT)'); d.exec("INSERT INTO notes VALUES ('only-in-wal')");`);
  assert.ok(fs.statSync(file + '-wal').size > 0, '夾具要真的留下沒收尾的 -wal');
  const control = openControl(c.root, file, ['-wal', '-shm']);
  assert.notEqual(control.after.main, control.before.main, '對照：讀寫連線關檔時會把 -wal 併回主檔');
  assert.equal(control.after['-wal'], null, '對照：讀寫連線關檔時會收掉 -wal');
  const before = listing(c.root);
  const hashes = sideHashes(file);
  const r = await startServer(c, file);
  assert.equal(r.started, true, r.stderr);
  assert.equal(r.api?.status, 500, r.api?.body);
  assert.match(r.api?.body || '', /不是這個網頁的帳本/);
  const o = await openViaRepo(c, file, '', 2);
  assert.deepEqual(o.all.map((/** @type {any} */ x) => x.ok), [false, false], o.stdout);
  for (const x of o.all) assert.match(x.message, /不是這個網頁的帳本/);
  const after = sideHashes(file);
  assert.equal(after.main, hashes.main, '主檔位元組不變');
  assert.equal(after['-wal'], hashes['-wal'], '-wal 位元組不變');
  // -shm 不比：以 WAL 方式讀檔時 SQLite 會重建這個索引檔，它不帶資料（寬限的範圍寫在資料與儲存契約「測試隔離慣例 B0」）。
  assert.deepEqual(listing(c.root), before);
});

test('本機檔在、STORE_FILE 指到正常關閉的 WAL 模式外來 SQLite 檔：拒絕，主檔位元組不變、原本的檔一個不少，多出來的只有 0 位元組的 -wal 與 -shm', async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'closed-wal.db');
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL'); d.exec('CREATE TABLE notes (x TEXT)'); d.exec("INSERT INTO notes VALUES ('closed')"); d.close();
  assert.deepEqual([...fs.readFileSync(file).subarray(18, 20)], [2, 2], '前提：檔頭記的是 WAL 模式');
  assert.equal(fs.existsSync(file + '-wal'), false, '前提：正常關閉，旁邊沒有 -wal');
  assert.equal(fs.existsSync(file + '-shm'), false, '前提：正常關閉，旁邊沒有 -shm');
  const before = listing(c.root);
  const main = sha(file);
  const r = await startServer(c, file);
  assert.equal(r.started, true, r.stderr);
  assert.equal(r.api?.status, 500, r.api?.body);
  assert.match(r.api?.body || '', /不是這個網頁的帳本/);
  const o = await openViaRepo(c, file, '', 2);
  assert.deepEqual(o.all.map((/** @type {any} */ x) => x.ok), [false, false], o.stdout);
  for (const x of o.all) assert.match(x.message, /不是這個網頁的帳本/);
  assert.equal(sha(file), main, '主檔位元組不變');
  const after = listing(c.root);
  for (const p of before) assert.ok(after.includes(p), '原本的檔不能少：' + p);
  // 寬限只在這一題：以 WAL 方式讀檔時 SQLite 會在旁邊新建這兩個協調檔並留著，不帶資料，本程式也不自己清。
  // 兩個都要在（有人加「確認完順手清掉」就會紅）；-shm 的內容與大小不比，-wal 必須是 0 位元組（不帶交易）。
  assert.deepEqual(after.filter((p) => !before.includes(p)).map((p) => p.split('｜')[0]).sort(), [relative(c.root, file + '-shm'), relative(c.root, file + '-wal')].sort());
  assert.equal(fs.statSync(file + '-wal').size, 0, '新建的 -wal 不能帶交易');
});

test('本機檔在、STORE_FILE 指到空檔、旁邊卻有帶內容的 -wal：開任何 SQLite 連線之前就拒絕，-wal 位元組不變', async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'empty-with-wal.db');
  exitWithoutClose(`import { DatabaseSync } from 'node:sqlite';
    const d = new DatabaseSync(${JSON.stringify(file)});
    d.exec('PRAGMA journal_mode = WAL'); d.exec('PRAGMA wal_autocheckpoint = 0');
    d.exec('CREATE TABLE notes (x TEXT)'); d.exec("INSERT INTO notes VALUES ('only-in-wal')");`);
  fs.truncateSync(file, 0);
  assert.ok(fs.statSync(file + '-wal').size > 0, '前提：旁邊的 -wal 帶著內容');
  const control = openControl(c.root, file, ['-wal', '-shm'], 'ro');
  assert.notEqual(control.before['-wal'], null, '對照：複本旁邊有 -wal');
  assert.equal(control.after['-wal'], null, '對照：主檔是空的時，連唯讀連線開檔都會刪掉旁邊的 -wal');
  const before = listing(c.root);
  const hashes = sideHashes(file);
  const r = await startServer(c, file);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /資料檔是空的/);
  const o = await openViaRepo(c, file);
  assert.equal(o.ok, false, o.stdout);
  assert.match(o.message, /資料檔是空的/);
  assert.deepEqual(sideHashes(file), hashes);
  assert.deepEqual(listing(c.root), before);
});

test('本機檔在、STORE_FILE 指到只有 1 位元組的主檔、旁邊的 -wal 帶著讀得回來的資料：開任何 SQLite 連線之前就拒絕，-wal 位元組不變', async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'one-byte-with-wal.db');
  const mark = 'one-byte-main-' + process.pid + '-' + Date.now();
  exitWithoutClose(`import { DatabaseSync } from 'node:sqlite';
    const d = new DatabaseSync(${JSON.stringify(file)});
    d.exec('PRAGMA journal_mode = WAL'); d.exec('PRAGMA wal_autocheckpoint = 0');
    d.exec('CREATE TABLE notes (x TEXT)'); d.prepare('INSERT INTO notes VALUES (?)').run(${JSON.stringify(mark)});`);
  // 前提：本題的標記只在 -wal 裡，照原本的主檔讀得回來——-wal 被刪就真的少了一筆讀得回來的資料。
  assert.ok(fs.readFileSync(file + '-wal').includes(mark), '前提：標記在 -wal 裡');
  assert.ok(!fs.readFileSync(file).includes(mark), '前提：標記不在主檔裡');
  const recover = fs.mkdtempSync(join(c.root, 'recover-'));
  for (const s of ['', '-wal']) fs.copyFileSync(file + s, join(recover, 'copy.db' + s));
  const u = pathToFileURL(join(recover, 'copy.db'));
  u.searchParams.set('mode', 'ro');
  const d = new DatabaseSync(u.href);
  assert.equal(/** @type {any} */ (d.prepare('SELECT x FROM notes').get()).x, mark, '前提：照原本的主檔讀得回標記');
  d.close();
  fs.rmSync(recover, { recursive: true, force: true });
  fs.truncateSync(file, 1);
  const control = openControl(c.root, file, ['-wal', '-shm'], 'ro');
  assert.notEqual(control.before['-wal'], null, '對照：複本旁邊有 -wal');
  assert.equal(control.after['-wal'], null, '對照：主檔只有 1 位元組時，唯讀連線開檔一樣會刪掉旁邊的 -wal');
  const before = listing(c.root);
  const hashes = sideHashes(file);
  const r = await startServer(c, file);
  const o = await openViaRepo(c, file);
  // 先核保存、再核拒絕理由：拿掉這道檢查時，紅在這裡才說得出是 -wal 被刪。
  assert.deepEqual(sideHashes(file), hashes, '主檔與 -wal 位元組不變');
  assert.deepEqual(listing(c.root), before);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /資料檔只有 1 個位元組/);
  assert.equal(o.ok, false, o.stdout);
  assert.match(o.message, /資料檔只有 1 個位元組/);
});

test('本機檔在、STORE_FILE 指到帶著沒收尾 WAL 的真帳本：照常啟動、讀到只在 -wal 裡的最後一筆', async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'ledger', 'store.db');
  await makeLedger(t, file, 'binding-base-' + process.pid + '-' + Date.now());
  // 再存一筆、不關庫就結束：這一筆只在 -wal 裡、還沒併回主檔（行程沒關庫就結束時留下的樣子）。
  const mark = 'binding-wal-' + process.pid + '-' + Date.now();
  const plain = fixture(t, null);
  const repo = JSON.stringify(pathToFileURL(join(plain.source, 'lib/repo.js')).href);
  exitWithoutClose(`import * as repo from ${repo};
    const db = await repo.getDb();
    db.history.push({ id: ${JSON.stringify(mark)}, month: '2026-02', amount: 2 });
    await repo.saveDb(db);`, { cwd: plain.source, env: { ...plain.env, STORE_FILE: file } });
  assert.ok(fs.readFileSync(file + '-wal').includes(mark), '前提：最後那一筆在 -wal 裡');
  assert.ok(!fs.readFileSync(file).includes(mark), '前提：最後那一筆還沒併回主檔');
  const r = await startServer(c, file);
  assert.equal(r.started, true, r.stderr);
  assert.equal(r.api?.status, 200, r.api?.body);
  assert.ok(JSON.parse(r.api?.body || '{}').history.some((/** @type {any} */ h) => h.id === mark), r.api?.body);
});

test('本機檔在、STORE_FILE 指到表與設定列都還只在 -wal 裡的真帳本（新建後沒併回主檔就結束）：唯讀確認讀得到 -wal，照常啟動', async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'fresh', 'store.db');
  const mark = 'binding-fresh-' + process.pid + '-' + Date.now();
  const plain = fixture(t, null);
  const repo = JSON.stringify(pathToFileURL(join(plain.source, 'lib/repo.js')).href);
  exitWithoutClose(`import * as repo from ${repo};
    const db = await repo.getDb();
    db.history.push({ id: ${JSON.stringify(mark)}, month: '2026-03', amount: 3 });
    await repo.saveDb(db);`, { cwd: plain.source, env: { ...plain.env, STORE_FILE: file } });
  // 題名關鍵字「帶著沒收尾 WAL 的真帳本」那一題的設定列已在主檔，確認時跳過 -wal 的寫法在那一題也會過；這一題的 kv 表與設定列只在 -wal 裡。
  assert.ok(!fs.readFileSync(file).includes('CREATE TABLE kv'), '前提：kv 表還沒併回主檔');
  assert.ok(fs.readFileSync(file + '-wal').includes('CREATE TABLE kv'), '前提：kv 表只在 -wal 裡');
  const r = await startServer(c, file);
  assert.equal(r.started, true, r.stderr);
  assert.equal(r.api?.status, 200, r.api?.body);
  assert.ok(JSON.parse(r.api?.body || '{}').history.some((/** @type {any} */ h) => h.id === mark), r.api?.body);
});

test('本機檔在、STORE_FILE 指到真的帳本：照常啟動、讀到本題剛存的那一筆', async (t) => {
  const c = fixture(t, 'file');
  const file = join(c.root, 'ledger', 'store.db');
  const mark = 'binding-' + process.pid + '-' + Date.now();
  await makeLedger(t, file, mark);
  const r = await startServer(c, file);
  assert.equal(r.started, true, r.stderr);
  assert.equal(r.api?.status, 200, r.api?.body);
  assert.ok(JSON.parse(r.api?.body || '{}').history.some((/** @type {any} */ h) => h.id === mark), r.api?.body);
  assert.doesNotMatch(r.stdout, /這是新的資料庫/);
});

test('搬家衝突的二選一指引：公開訊息不帶位置、不叫人刪檔，位置只印在本機終端；照②移走那組就會重新搬入', async (t) => {
  const c = fixture(t, null);
  const file = join(c.root, 'conflict', 'store.db');
  fs.mkdirSync(join(c.root, 'conflict'));
  const json = file.slice(0, -3) + '.json';
  const legacy = (/** @type {string} */ id) => JSON.stringify({ history: [{ id, month: '2026-01', amount: 1 }] });
  fs.writeFileSync(json, legacy('A'));
  assert.ok((await openViaRepo(c, file)).ok);
  const wrote = await openViaRepo(c, file, `db.history.push({ id: 'B', month: '2026-02', amount: 2 }); await repo.saveDb(db);`);
  assert.ok(wrote.ok, wrote.stdout + wrote.stderr);
  await new Promise((r) => setTimeout(r, 20));
  fs.writeFileSync(json, legacy('C'));
  const o = await openViaRepo(c, file);
  assert.equal(o.ok, false, o.stdout);
  assert.match(o.message, /二選一/);
  assert.ok(!o.message.includes(c.root), '公開訊息不可帶本機位置');
  assert.doesNotMatch(o.message, /data\/store|刪除，/);
  assert.match(o.message, /成組移到別的資料夾保存（不要刪除/);
  assert.ok(o.stderr.includes(file) && o.stderr.includes(json), '兩個檔的位置要印在本機終端');
  // 照指引②真的做一次，證明那句話做得到：只複製不移走＝再撞同一則；移走之後＝從 store.json 搬入（C），原庫那組完整留在保存處。
  const group = [file, file + '-wal', file + '-shm'].filter((f) => fs.existsSync(f));
  const copied = join(c.root, 'copied'); fs.mkdirSync(copied);
  for (const f of group) fs.copyFileSync(f, join(copied, relative(join(c.root, 'conflict'), f)));
  const again = await openViaRepo(c, file);
  assert.equal(again.ok, false, again.stdout);
  assert.match(again.message, /二選一/, '只複製、原位置還留著，重啟會再撞到同一則');
  const kept = join(c.root, 'kept'); fs.mkdirSync(kept);
  const moved = group.map((f) => { const to = join(kept, relative(join(c.root, 'conflict'), f)); fs.renameSync(f, to); return to; });
  const after = await openViaRepo(c, file);
  assert.ok(after.ok, after.stdout + after.stderr);
  assert.deepEqual(after.history, ['C'], '移走之後要從 store.json 重新搬入');
  for (const f of moved) assert.ok(fs.existsSync(f), '保存處那組要完整留著');
});
