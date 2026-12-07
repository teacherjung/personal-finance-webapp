// FIN-054：樹根有 .store-file.local 時，資料檔沒帶到、不在、不是這個網頁的帳本就拒絕，永不建新帳本。
// 每題自己複製一份來源到暫存資料夾、自己決定樹根有沒有那個檔，不碰正式樹、不開任何真帳本。
// 本題不守：HOSTED（isHosted() 時直接跳過這道檢查，這裡沒起 HOSTED）；啟動器那一層由 test/start-store-file.test.js 守。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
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

/** 暫存資料夾底下的每一個路徑（不跟連結進 node_modules、略過 tmp/）；比對跑前跑後＝沒有多出或少掉任何檔。 @param {string} dir */
function listing(dir) {
  /** @type {string[]} */ const out = [];
  const walk = (/** @type {string} */ d) => {
    for (const name of fs.readdirSync(d)) {
      const p = join(d, name);
      if (p === join(dir, 'tmp')) continue;
      out.push(relative(dir, p));
      const st = fs.lstatSync(p);
      if (st.isDirectory() && !st.isSymbolicLink()) walk(p);
    }
  };
  walk(dir);
  return out.sort();
}

const sha = (/** @type {string} */ p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');

async function freePort() {
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const port = /** @type {any} */ (s.address()).port;
  s.close();
  await once(s, 'close');
  return port;
}

/** 直接執行 server.js：等它退出，或印出「已啟動」後打一次 /api/db 再關掉。 @param {{source:string, env:Record<string,any>}} c @param {string=} storeFile */
async function startServer(c, storeFile) {
  const port = await freePort();
  const env = { ...c.env, PORT: String(port) };
  if (storeFile !== undefined) env.STORE_FILE = storeFile;
  const child = spawn(process.execPath, ['server.js'], { cwd: c.source, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '', started = false, api = null;
  child.stdout.on('data', (b) => { stdout += b; });
  child.stderr.on('data', (b) => { stderr += b; });
  const exited = once(child, 'exit');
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
  return { code, started, stdout, stderr, api };
}

/** 子行程直接經櫃檯開庫（不經 server.js 的監聽前檢查），回報成功或公開錯誤訊息；回傳最後一次，每一次的結果在 all。
 * attempts > 1＝同一個行程連開幾次：開庫失敗時若沒把連線清掉，第二次會直接拿到上一次的連線、繞過檢查。
 * @param {{source:string, env:Record<string,any>}} c @param {string} storeFile @param {string=} extra @param {number=} attempts */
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
  const [exit] = await once(child, 'exit');
  assert.equal(exit, 0, stdout + stderr);
  return { ...JSON.parse(stdout.trim().split('\n').pop() || '{}'), stdout, stderr };
}

/** 本題用來當「真帳本」的資料檔：在沒有本機檔的複本裡經櫃檯種出來，再存一筆本題專屬的標記。 @param {import('node:test').TestContext} t @param {string} file @param {string} mark */
async function makeLedger(t, file, mark) {
  const plain = fixture(t, null);
  const r = await openViaRepo(plain, file, `db.history.push({ id: ${JSON.stringify(mark)}, month: '2026-01', amount: 1 }); await repo.saveDb(db); db.history = (await repo.getDb()).history;`);
  assert.ok(r.ok && r.history.includes(mark), JSON.stringify(r));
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
    const o = await openViaRepo(c, /** @type {string} */ (file));
    assert.equal(o.ok, false, o.stdout);
    assert.match(o.message, /** @type {RegExp} */ (reason));
  }
  assert.equal(fs.statSync(empty).size, 0);
  assert.deepEqual(listing(c.root), before);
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
