// 雙擊入口 start.command 讀主目錄樹根的本機檔 .store-file.local（一行絕對路徑）帶 STORE_FILE 啟動。
// 為什麼要驗「拒絕」那一半：這個檔寫壞或資料檔不在時，啟動檔要在 npm 之前停下、說出是哪一種壞法。
// 本檔不守網頁那一層的拒絕（lib/store.js 的 bindingProblem），那一層由 test/store-binding.test.js 守。
// 每題都在新的暫存資料夾裡放一份 start.command 複本，用假的 npm／open 接住啟動；
// 不碰任何真實資料，也不建 Git 倉庫。資料檔一律是本題自己寫的假內容。
// 複本旁邊刻意不放 node_modules：拒絕若被挪到「第一次安裝」之後，假 npm 會被叫到（install），拒絕題就紅。
// 從專案資料夾外面起（跟 Finder 雙擊時工作目錄不在專案裡同型）：start.command 開頭的 cd 不見了，讀檔題就紅。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, symlinkSync, rmSync, existsSync, chmodSync, readdirSync, realpathSync, lstatSync, readlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gitEnv } from '../lib/git-env.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
const UNSET = '<沒帶>';

/**
 * 列出資料夾底下所有路徑（相對、排序）。自己逐層走、只進真的資料夾：
 * readdirSync 的 recursive 會跟著連結走進去，那樣接到倉庫 scripts 的連結會把倉庫的檔列進來，
 * 別的考題同時在 scripts 底下寫暫存檔就會被誤算成「多出來的檔」。
 */
function listTree(root, rel = '') {
  const out = [];
  for (const ent of readdirSync(join(root, rel), { withFileTypes: true })) {
    const p = rel ? join(rel, ent.name) : ent.name;
    out.push(p);
    if (ent.isDirectory()) out.push(...listTree(root, p));
  }
  return out.sort();
}

/** 每一個路徑現在的內容；連結記它寫的位置，讀不到的（那一題就是要它讀不到）看大小和改過的時間。 @param {string} root */
function contents(root) {
  return listTree(root).map((rel) => {
    const at = join(root, rel), st = lstatSync(at);
    if (st.isSymbolicLink()) return `${rel}｜${readlinkSync(at)}`;
    if (!st.isFile()) return rel;
    try { return `${rel}｜${readFileSync(at, 'latin1')}`; } catch { return `${rel}｜${st.size} ${st.mtimeMs}`; }
  });
}

/** 備一個可以雙擊的假專案資料夾；回傳路徑與「跑一次 start.command」的函式。 */
function makeEntry(t) {
  const dir = mkdtempSync(join(tmpdir(), 'finance-store-file-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin'); mkdirSync(bin);
  const marker = join(dir, 'npm-called');
  const openMarker = join(dir, 'open-called');
  writeFileSync(join(bin, 'node'), `#!/bin/sh\nexec ${quote(process.execPath)} "$@"\n`, { mode: 0o700 });
  // 假 npm 每被叫一次記一行：參數與它看到的 STORE_FILE、STORE_PATH（沒帶就記 UNSET），證明位置有沒有真的傳到啟動那一步、有沒有傳到不該收的那幾步。
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nprintf '%s|%s|%s\\n' "$*" "\${STORE_FILE-${UNSET}}" "\${STORE_PATH-${UNSET}}" >> ${quote(marker)}\n`, { mode: 0o700 });
  // 假 open 也記它看到的兩個變數（FIN-060：開瀏覽器的子行程不該收到位置）。
  writeFileSync(join(bin, 'open'), `#!/bin/sh\nprintf '%s|%s\\n' "\${STORE_FILE-${UNSET}}" "\${STORE_PATH-${UNSET}}" >> ${quote(openMarker)}\n`, { mode: 0o700 });
  const project = join(dir, 'project'); mkdirSync(project);
  writeFileSync(join(project, 'start.command'), readFileSync(join(ROOT, 'start.command')));
  for (const part of ['lib', 'scripts']) symlinkSync(join(ROOT, part), join(project, part));
  const run = (extraEnv = {}) => {
    const env = { ...gitEnv(), PATH: bin + ':' + process.env.PATH, ...extraEnv };
    for (const name of ['STORE_FILE', 'STORE_PATH']) if (!(name in extraEnv)) delete env[name];
    const before = contents(dir);
    const r = spawnSync('/bin/bash', [join(project, 'start.command')], { cwd: dir, env, encoding: 'utf8' });
    const after = contents(dir), changed = [...after.filter((each) => !before.includes(each)), ...before.filter((each) => !after.includes(each))];   // 多出來、不見了、內容不一樣的
    const called = existsSync(marker);
    // 照被叫的順序列出每一次（第一次啟動會先 install 再 start）；args／storeFile 取最後那一次。
    const calls = called ? readFileSync(marker, 'utf8').split('\n').filter(Boolean).map((l) => l.split('|')) : [];
    const [args, storeFile] = calls.length ? calls[calls.length - 1] : [null, null];
    // seen＝每一次 npm 看到的 [參數, STORE_FILE, STORE_PATH]；opened＝開瀏覽器那一次看到的 [STORE_FILE, STORE_PATH]，沒被叫就是 null。
    // spawnSync 要等背景的開瀏覽器那個子殼也關掉輸出才回來，所以回來時它已經跑過了。
    const opened = existsSync(openMarker) ? readFileSync(openMarker, 'utf8').split('\n').filter(Boolean).map((l) => l.split('|')) : null;
    return { status: r.status, out: r.stdout + r.stderr, called, calls: calls.map(([a]) => a), args, storeFile, seen: calls, opened, changed };
  };
  return {
    dir, project, run,
    point: (/** @type {string} */ to) => writeFileSync(join(project, '.store-file.local'), to + '\n'),
    forget: () => rmSync(marker, { force: true }),   // 同一題前面正常啟動過時，拒絕之前先把「npm 被叫過」的紀錄收掉
  };
}

/** 旁邊那個檔的拒絕要在同一行說出是哪一個、在哪裡：名稱說錯而位置對，照著看的人會去查錯的檔。 */
const sideLine = (/** @type {string} */ real, /** @type {string} */ side) => `資料檔旁邊的 ${side} 檔要能讀也要能寫，現在的權限不行：${real}${side}\n`;

/** 跑一次 start.command，讓它叫起來的 node 碰到指定的檔時丟指定的錯誤碼（預先載入的替身），別的檔照常；替身一次都沒碰到就紅（沒碰到＝那一題什麼都沒測）。
 * @param {{ dir: string, run: (env?: Record<string, string>) => any }} entry @param {string} name @param {string} path @param {string} code */
function runWithFault({ dir, run }, name, path, code) {
  const preload = join(dir, `${name}-${code}.mjs`);
  writeFileSync(preload, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
    const faulty = (real) => (p, ...rest) => {
      if (String(p) !== ${JSON.stringify(path)}) return real(p, ...rest);
      console.error('替身碰到了');
      throw Object.assign(new Error('stand-in'), { code: '${code}' });
    };
    const real = fs.${name};
    fs.${name} = faulty(real);
    if (real.native) fs.${name}.native = faulty(real.native);
    syncBuiltinESMExports();`);
  const r = run({ NODE_OPTIONS: '--import ' + pathToFileURL(preload).href });
  assert.ok(r.out.includes('替身碰到了'), `${name} ${path} 沒有被碰到：${r.out}`);
  return r;
}

/** 在暫存資料夾外層放一個假的資料檔（路徑含空白，跟常見的使用者資料夾名稱同型）。 */
function makeDataFile(dir, content = 'fake-ledger') {
  const home = join(dir, 'App Support', 'ledger'); mkdirSync(home, { recursive: true });
  const file = join(home, 'store.db');
  writeFileSync(file, content);
  return file;
}

const skipWin = { skip: process.platform === 'win32' };

test('沒有 .store-file.local：照舊啟動，不替呼叫端帶 STORE_FILE', skipWin, (t) => {
  const { run } = makeEntry(t);
  const r = run();
  assert.equal(r.status, 0, r.out);
  assert.equal(r.args, 'start');
  assert.equal(r.storeFile, UNSET);
});

test('沒有 .store-file.local：呼叫端自己帶的 STORE_FILE 原樣帶給啟動那一步，安裝與開瀏覽器收不到；帶空字串當作沒帶', skipWin, (t) => {
  // 第一次啟動（會先安裝）與日常啟動（不跑安裝）各走一次。
  for (const installed of [false, true]) {
    const { project, run } = makeEntry(t);
    if (installed) mkdirSync(join(project, 'node_modules'));
    const r = run({ STORE_FILE: '/private/tmp/preview-x/store.db' });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.seen, [...(installed ? [] : [['install', UNSET, UNSET]]), ['start', '/private/tmp/preview-x/store.db', UNSET]]);
    assert.deepEqual(r.opened, [[UNSET, UNSET]], '開瀏覽器那個子行程要真的被叫到，而且收不到位置');
  }
  const empty = makeEntry(t).run({ STORE_FILE: '' });
  assert.equal(empty.status, 0, empty.out);
  assert.deepEqual(empty.seen, [['install', UNSET, UNSET], ['start', UNSET, UNSET]]);
});

test('檔指到存在的資料檔：用那個位置帶 STORE_FILE 啟動（路徑含空白也行）', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  const data = makeDataFile(dir);
  writeFileSync(join(project, '.store-file.local'), data + '\n');
  const r = run();
  assert.equal(r.status, 0, r.out);
  assert.equal(r.args, 'start');
  assert.equal(r.storeFile, data);
});

test('檔的位置蓋過呼叫端帶進來的 STORE_FILE', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  const data = makeDataFile(dir);
  writeFileSync(join(project, '.store-file.local'), data);
  const r = run({ STORE_FILE: join(dir, 'elsewhere.db') });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.storeFile, data);
});

test('檔用 Windows 換行（CRLF）存：去掉行尾的 CR 再用', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  const data = makeDataFile(dir);
  writeFileSync(join(project, '.store-file.local'), data + '\r\n');
  const r = run();
  assert.equal(r.status, 0, r.out);
  assert.equal(r.storeFile, data);
});

// 各種拒絕各自的理由。每題要對到自己那一句：只認共同結尾「這次不啟動」的話，
// 拿掉前面某一道檢查、讓它掉進後面那一道，題目照樣綠（Antigravity 掃 #755 指出）。
const REASON = {
  notFile: /不是可以讀的一般檔案/,
  multiLine: /只能寫一行資料檔的絕對路徑/,
  notAbsolute: /第一行要是資料檔的絕對路徑/,
  noData: /找不到 \.store-file\.local 指的資料檔，或它是空的/,
  perm: /資料檔要能讀也要能寫/,
  oneByte: /資料檔只有 1 個位元組，跟空檔一樣不能開/,
  broken: /資料檔的狀況查不出來（node 指令失敗）/,
  notText: /第一行有讀不懂的字（不是 UTF-8），不知道指的是哪一個檔/,
  folder: /資料檔所在的資料夾進不去/,
};

/**
 * 拒絕的共同斷言：非零、npm（連第一次安裝）沒被叫到、說明是本題那一種理由而且只說一次，本題的暫存資料夾
 * （專案複本、假資料檔所在的資料夾都在裡面）跑完沒有多出、少掉任何檔或資料夾，也沒有哪一個檔的內容被改過。
 * 暫存資料夾以外的地方不在本題射程。
 */
function assertRefused(r, project, reason, extra) {
  assert.equal(r.status, 1, r.out);
  assert.equal(r.called, false, `寫壞或找不到時要在 npm 之前停下（被叫了：${r.calls.join('、')}）`);
  assert.match(r.out, /這次不啟動/);
  if (typeof reason === 'string') assert.ok(r.out.includes(reason), r.out); else assert.match(r.out, reason, r.out);
  assert.equal(r.out.split('無法啟動：').length, 2, `理由只說一次：說了兩種，照著看的人不知道要查哪一個。實得：${r.out}`);
  assert.equal(existsSync(join(project, 'data')), false, '不可在專案裡長出 data 資料夾');
  assert.deepEqual(r.changed, [], '拒絕時暫存資料夾裡不可多出、少掉或改到任何檔');
  if (extra) extra();
}

test('檔指到的資料檔不在：拒絕啟動，也不在那個位置建新檔', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  const missing = join(dir, 'App Support', 'ledger', 'store.db');
  writeFileSync(join(project, '.store-file.local'), missing + '\n');
  const r = run();
  assertRefused(r, project, REASON.noData, () => {
    assert.equal(existsSync(missing), false);
    assert.equal(existsSync(join(dir, 'App Support')), false, '不可替它建資料夾');
  });
});

test('檔指到的資料檔是空的：拒絕啟動', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  const data = makeDataFile(dir, '');
  writeFileSync(join(project, '.store-file.local'), data + '\n');
  assertRefused(run(), project, REASON.noData);
});

test('檔指到的資料檔只有 1 個位元組：跟空檔一樣拒絕啟動', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  const data = makeDataFile(dir, 'x'), link = join(dir, 'alias.db');
  symlinkSync(data, link);
  for (const from of [data, link]) {
    writeFileSync(join(project, '.store-file.local'), from + '\n');
    const r = run();
    assertRefused(r, project, REASON.oneByte, () => assert.ok(r.out.includes(from), '位置要印在終端'));
  }
});

test('檔指到的位置最後多打一個斜線：說找不到，不說成量大小的工具壞掉', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  writeFileSync(join(project, '.store-file.local'), makeDataFile(dir) + '/\n');
  assertRefused(run(), project, REASON.noData);
});

test('檔指到的資料檔只有 1 個位元組而且讀不到：理由說 1 位元組，不說成權限', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const { dir, project, run } = makeEntry(t);
  const data = makeDataFile(dir, 'x');
  writeFileSync(join(project, '.store-file.local'), data + '\n');
  chmodSync(data, 0o000);
  assertRefused(run(), project, REASON.oneByte);
});

test('檔指到的資料檔唯讀、只能寫或讀不到：拒絕啟動，理由說是權限', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  for (const mode of [0o400, 0o200, 0o000]) {
    const { dir, project, run } = makeEntry(t);
    const data = makeDataFile(dir);
    writeFileSync(join(project, '.store-file.local'), data + '\n');
    chmodSync(data, mode);
    // 收尾的整夾刪除不需要檔案本身的權限，所以不必先改回。
    const r = run();
    assertRefused(r, project, REASON.perm, () => assert.ok(r.out.includes(data), `${mode.toString(8)}：位置要印在終端`));
  }
});

test('檔指到的資料檔所在的資料夾進不去、再上一層進不去，或它是連到那裡的連結：理由說是資料夾的權限，不說成找不到檔', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  // 資料檔放在另一個暫存資料夾：進不去的資料夾不能放在 listTree 會逐層走的那一棵裡。
  const outside = mkdtempSync(join(tmpdir(), 'finance-store-folder-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const data = makeDataFile(outside);
  const link = join(outside, 'alias.db');
  symlinkSync(relative(outside, data), link);   // 用相對位置寫的連結：印出來也要是完整位置
  const twice = join(outside, 'twice.db');
  symlinkSync('alias.db', twice);
  for (const [blocked, from] of [['App Support/ledger', data], ['App Support', data], ['App Support/ledger', link], ['App Support/ledger', twice]]) {
    const { project, run } = makeEntry(t);
    writeFileSync(join(project, '.store-file.local'), from + '\n');
    chmodSync(join(outside, blocked), 0o600);
    let r;
    try { r = run(); } finally { chmodSync(join(outside, blocked), 0o700); }
    assertRefused(r, project, REASON.folder, () => {
      const shown = [outside, realpathSync(outside)].map((d) => `：${d}/App Support/ledger/store.db\n`);   // macOS 的 /var 是連到 /private/var 的連結，兩種寫法是同一個檔
      assert.ok(shown.some((s) => r.out.includes(s)), `${blocked}：印的要是真檔的位置，連結自己的資料夾沒有問題：${r.out}`);
      assert.doesNotMatch(r.out, REASON.noData);
    });
  }
  assert.equal(readFileSync(data, 'utf8'), 'fake-ledger');
  // 系統也可能回 EPERM（macOS 用 sandbox-exec 擋一個假資料夾量過）；考題用替身回這個碼。
  const entry = makeEntry(t);
  entry.point(data);
  assertRefused(runWithFault(entry, 'statSync', data, 'EPERM'), entry.project, REASON.folder);
});

test('資料檔或它旁邊的檔查不出來（讀取出錯，不是沒有也不是權限）：拒絕啟動，把系統給的原因印出來，不說成找不到、不說成權限、不說成量不到大小', skipWin, (t) => {
  const entry = makeEntry(t), { dir, project, point } = entry;
  const data = makeDataFile(dir), real = realpathSync(data);
  point(data);
  for (const side of ['-wal', '-shm']) writeFileSync(data + side, 'x');
  for (const [name, path, which] of [
    ['statSync', data, '資料檔'], ['accessSync', data, '資料檔'], ['realpathSync', data, '資料檔'],
    ...['-wal', '-shm'].flatMap((side) => ['lstatSync', 'accessSync'].map((name) => [name, real + side, `資料檔旁邊的 ${side} 檔`])),
  ]) {
    const r = runWithFault(entry, name, path, 'EIO');
    assertRefused(r, project, `無法啟動：${which}的狀況查不出來（EIO）：${path === data ? real : path}\n`);
    assert.doesNotMatch(r.out, /找不到|權限|大小/, name + ' ' + path);
  }
});

test('資料檔旁邊的 -wal 或 -shm 不能讀或不能寫：拒絕啟動、說出是哪一個，檔案都不動；權限正常或兩個都不在就照常啟動', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const { dir, project, run, point, forget } = makeEntry(t);
  const data = makeDataFile(dir);
  const real = realpathSync(data);
  // 連結在別的資料夾、用別的檔名，要解開兩層才到真檔；兩層旁邊都沒有 -wal、-shm：要核的是真檔旁邊那兩個（SQLite 放在那裡）。
  const link = join(dir, 'alias.db');
  symlinkSync(data, join(dir, 'via.db'));
  symlinkSync('via.db', link);
  const files = ['', '-wal', '-shm'].map((s) => data + s);
  writeFileSync(files[1], 'w'); writeFileSync(files[2], 's');
  const contents = () => files.map((f) => readFileSync(f, 'utf8'));
  for (const side of ['-wal', '-shm']) for (const mode of [0o400, 0o200, 0o000]) for (const from of [data, link]) {
    point(from);
    chmodSync(data + side, mode);
    const r = run();
    chmodSync(data + side, 0o600);
    assertRefused(r, project, sideLine(real, side));
    assert.deepEqual(contents(), ['fake-ledger', 'w', 's']);
  }
  // 兩個都正常：照常啟動，帶過去的還是檔裡寫的那個位置，不是解開後的。
  for (const from of [data, link]) {
    point(from);
    const r = run();
    assert.equal(r.status, 0, r.out);
    assert.equal(r.storeFile, from);
  }
  rmSync(files[1]); rmSync(files[2]);
  assert.equal(run().status, 0, '兩個都不在是正常的');
  // 連結（壞掉的也是）和資料夾也算在：只有確認真的不在才略過。那不是權限，說成權限會叫人查錯地方。
  for (const side of ['-wal', '-shm']) for (const [what, make] of /** @type {[string, () => void][]} */ ([
    ['是連結', () => symlinkSync('nowhere', data + side)], ['是連結', () => symlinkSync('store.db' + side, data + side)], ['是資料夾', () => mkdirSync(data + side, 0o500)]])) {
    make();
    forget();
    const r = run();
    rmSync(data + side, { recursive: true });
    assertRefused(r, project, `無法啟動：資料檔旁邊的 ${side} 不是一般檔案（${what}）：${real}${side}\n`);
    assert.doesNotMatch(r.out, /權限/, side);
  }
});

test('檔裡直接寫「連到別處的資料夾/../帳本」：兩種走法走到的兩個帳本都要能用，說的是出問題的那一個；旁邊的檔只看網頁真的會打開的那一個', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const { dir, project, run, point, forget } = makeEntry(t);
  mkdirSync(join(dir, 'actual', 'child'), { recursive: true });
  symlinkSync(join('actual', 'child'), join(dir, 'hop'));
  const text = `${dir}/hop/../book.db`, written = join(dir, 'actual', 'book.db'), used = join(dir, 'book.db');   // text 不可以用 join 組：它會先把 `..` 消掉
  const reset = () => { for (const [file, name] of [[written, 'written-ledger'], [used, 'used-ledger']]) { rmSync(file, { force: true }); writeFileSync(file, name); } };
  reset();
  point(text);
  assert.equal(readFileSync(text, 'utf8'), 'written-ledger', '前提：檔案系統自己走，會走到 actual 裡的那一個；網頁開的是哪一個由 test/store-binding.test.js 量');
  writeFileSync(written + '-wal', 'w', { mode: 0o400 });
  const ok = run();
  assert.equal(ok.status, 0, ok.out);
  assert.equal(ok.storeFile, text, '帶過去的還是檔裡寫的那一串');
  writeFileSync(used + '-wal', 'w', { mode: 0o400 });
  forget();
  assertRefused(run(), project, sideLine(realpathSync(used), '-wal'));
  rmSync(used + '-wal');
  for (const [reason, harm] of /** @type {[RegExp, (file: string) => void][]} */ ([
    [REASON.noData, file => rmSync(file)], [REASON.noData, file => writeFileSync(file, '')], [REASON.oneByte, file => writeFileSync(file, 'x')], [REASON.perm, file => chmodSync(file, 0o400)],
  ])) for (const bad of [written, used]) {
    const at = bad === written ? join(realpathSync(join(dir, 'actual')), 'book.db') : used;
    reset(); harm(bad);
    const r = run();
    assertRefused(r, project, reason, () => assert.deepEqual(r.out.match(/：\/.*/g), ['：' + at], '印的是出問題的那一個：' + r.out));
  }
  // 寫得太長，系統走不到；自己一段一段走會走到 actual 裡那個好好的帳本，不可以指著它說找不到。
  reset();
  const long = `${dir}/hop/..${'/.'.repeat(2100)}/book.db`;
  point(long);
  const far = run();
  assertRefused(far, project, REASON.noData, () => assert.deepEqual(far.out.match(/：\/.*/g), ['：' + long], '照設定寫的印：' + far.out));
});

test('連結裡先走進目錄連結再回上一層（`hop/../main.db`）：照檔案系統真的走到的那一個帳本查，不看連結旁邊同名的那一個', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const { dir, project, run, point, forget } = makeEntry(t);
  mkdirSync(join(dir, 'actual', 'child'), { recursive: true });
  symlinkSync(join('actual', 'child'), join(dir, 'hop'));
  const data = join(dir, 'actual', 'main.db'), link = join(dir, 'link.db'), beside = join(dir, 'main.db');
  writeFileSync(data, 'fake-ledger');
  symlinkSync('hop/../main.db', link);   // 不可以用 join 組：它會先把 `..` 消掉
  point(link);
  assert.equal(readFileSync(link, 'utf8'), 'fake-ledger', '前提：系統走到的是 actual 裡的那一個');
  const ok = run();
  assert.equal(ok.status, 0, '連結旁邊沒有同名的檔也照常啟動：' + ok.out);
  assert.equal(ok.storeFile, link);
  writeFileSync(beside, 'another-ledger');
  writeFileSync(beside + '-wal', 'w', { mode: 0o400 });
  const still = run();
  assert.equal(still.status, 0, '別的帳本旁邊的檔唯讀，跟這一個沒有關係：' + still.out);
  writeFileSync(data + '-wal', 'w', { mode: 0o400 });
  chmodSync(beside + '-wal', 0o600);
  forget();
  assertRefused(run(), project, sideLine(realpathSync(data), '-wal'));
});

test('連結指到的檔名最後是換行：那也是檔名的一部分，照常啟動', skipWin, (t) => {
  const { dir, run, point } = makeEntry(t);
  const link = join(dir, 'shortcut.db');
  writeFileSync(join(dir, 'real.db\n'), 'fake-ledger');
  symlinkSync('real.db\n', link);
  point(link);
  const r = run();
  assert.equal(r.status, 0, r.out);
  assert.equal(r.storeFile, link);
});

test('兩本帳本的檔名只差最後一個換行，連結指到的那一本旁邊的檔唯讀：拒絕時同一行就看得出是哪一本的，不會剛好印成另一本', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const { dir, project, run, point } = makeEntry(t);
  const other = join(realpathSync(dir), 'real.db'), link = join(dir, 'alias.db');
  writeFileSync(other, 'another-ledger');
  writeFileSync(other + '\n', 'fake-ledger');
  symlinkSync('real.db\n', link);
  point(link);
  for (const side of ['-wal', '-shm']) {
    writeFileSync(other + '\n' + side, 'w', { mode: 0o400 });
    assertRefused(run(), project, `資料檔旁邊的 ${side} 檔要能讀也要能寫，現在的權限不行：${JSON.stringify(`${other}\n${side}`)}\n`);
    rmSync(other + '\n' + side);
  }
});

test('主檔名長到後面接不下 -wal：查不出旁邊有沒有那個檔，在 npm 之前停下、印出系統給的原因，不說成權限', skipWin, (t) => {
  const { dir, project, run, point } = makeEntry(t);
  const long = join(realpathSync(dir), 'x'.repeat(253));
  writeFileSync(long, 'fake-ledger');
  point(long);
  assertRefused(run(), project, `無法啟動：資料檔旁邊的 -wal 檔的狀況查不出來（ENAMETOOLONG）：${long}-wal\n`);
});

test('呼叫端的 SHELLOPTS 開著 errexit：找不到、資料夾進不去、旁邊的檔唯讀，三種都照樣把理由說出來', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const { dir, project, run, point, forget } = makeEntry(t);
  const strict = () => run({ SHELLOPTS: 'errexit' });
  const data = makeDataFile(dir);
  point(data);
  assert.equal(strict().status, 0, '對照：沒有問題時照常啟動');
  forget();
  writeFileSync(data + '-shm', 's', { mode: 0o400 });
  assertRefused(strict(), project, sideLine(realpathSync(data), '-shm'));
  const outside = mkdtempSync(join(tmpdir(), 'finance-store-strict-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const locked = makeDataFile(outside);
  point(locked);
  chmodSync(join(outside, 'App Support', 'ledger'), 0o600);
  let r;
  try { r = strict(); } finally { chmodSync(join(outside, 'App Support', 'ledger'), 0o700); }
  assertRefused(r, project, REASON.folder);
  point(join(dir, 'nowhere.db'));
  assertRefused(strict(), project, REASON.noData);
});

test('看資料檔狀況的那一支自己壞掉：在 npm 之前停下；先印了像樣的位置再失敗也一樣，不拿它印的東西往下走', skipWin, (t) => {
  // 假 node 只在看資料檔那一次失敗，檢查版本的那次照常。
  for (const body of ['exit 1', 'exit 4', 'cat; echo; exit 1', 'kill -9 $$']) {
    const { dir, project, run, point } = makeEntry(t);
    const data = makeDataFile(dir);
    point(data);
    writeFileSync(join(dir, 'bin', 'node'), `#!/bin/sh\nif [ "$1" = lib/store-file-check.js ]; then ${body}; fi\nexec ${quote(process.execPath)} "$@"\n`, { mode: 0o700 });
    const r = run();
    assertRefused(r, project, REASON.broken, () => assert.equal(readFileSync(data, 'utf8'), 'fake-ledger'));
    assert.equal(r.out.startsWith(data + '\n'), body.startsWith('cat'), '對照：只有那一種先印了位置：' + r.out);
  }
});

test('檔指到的是資料夾：拒絕啟動', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  const folder = join(dir, 'App Support'); mkdirSync(folder);
  writeFileSync(join(project, '.store-file.local'), folder + '\n');
  assertRefused(run(), project, REASON.noData);
});

test('檔是空的：拒絕啟動', skipWin, (t) => {
  const { project, run } = makeEntry(t);
  writeFileSync(join(project, '.store-file.local'), '');
  assertRefused(run(), project, REASON.notAbsolute);
});

test('讀到的位置不是 UTF-8：在 npm 之前停下、說是那一行的字讀不懂，不管換成 U+FFFD（�）之後的名字有沒有帳本；真的叫那個名字的照常啟動；中間有空字元的，網頁拿到的就是檢查過的那一段', skipWin, (t) => {
  const { dir, project, run, point, forget } = makeEntry(t);
  // 單獨一個 FF、只剩半個的中文字、多餘長度的寫法、單獨的代理對：Node 收到時換成一到三個 U+FFFD。
  for (const [name, bytes] of /** @type {[string, number[]][]} */ ([['a', [0xff]], ['b', [0xe5, 0xb8]], ['c', [0xc0, 0xaf]], ['d', [0xed, 0xa0, 0x80]]])) {
    const line = Buffer.concat([Buffer.from(`${dir}/${name}`), Buffer.from(bytes), Buffer.from('.db')]), other = line.toString();
    writeFileSync(join(project, '.store-file.local'), Buffer.concat([line, Buffer.from('\n')]));
    for (const there of [false, true]) {
      if (there) writeFileSync(other, 'another-ledger');
      forget();
      const r = run();
      assertRefused(r, project, REASON.notText, () => assert.ok(!r.out.includes('\ufffd'), '不可以印換過的名字，那是另一本：' + r.out));
    }
    point(other);
    const ok = run();
    assert.equal(ok.status, 0, '對照：真的叫這個名字的（合法的 UTF-8）要能開：' + ok.out);
    assert.equal(ok.storeFile, other);
  }
  // 空字元：Mac 的殼層只讀到它前面那一段；會跳過它、把後面接上去的殼層，接出來的不是 UTF-8。
  const front = join(dir, 'front.db');
  writeFileSync(join(project, '.store-file.local'), Buffer.concat([Buffer.from(front), Buffer.from([0, 0xff]), Buffer.from('.db\n')]));
  for (const there of [false, true]) {
    if (there) writeFileSync(front, 'fake-ledger');
    forget();
    const r = run();
    // 前面那一段有檔的，不可以說找不到：不是照它開，就是說那一行的字讀不懂。
    if (there && r.called) assert.deepEqual([r.status, r.storeFile], [0, front], r.out);
    else assertRefused(r, project, there || r.out.includes('UTF-8') ? REASON.notText : REASON.noData);
  }
});

test('檔寫的是相對路徑：拒絕啟動', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  makeDataFile(dir);
  // 從專案資料夾看，這個相對路徑真的指得到一個存在的資料檔——拒絕要靠「不是絕對路徑」，不是靠找不到。
  writeFileSync(join(project, '.store-file.local'), '../App Support/ledger/store.db\n');
  assertRefused(run(), project, REASON.notAbsolute);
});

test('.store-file.local 本身是資料夾：算有、拒絕啟動', skipWin, (t) => {
  const { project, run } = makeEntry(t);
  mkdirSync(join(project, '.store-file.local'));
  assertRefused(run(), project, REASON.notFile);
});

test('.store-file.local 是斷掉的連結：算有、拒絕啟動', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  symlinkSync(join(dir, 'no-such-file'), join(project, '.store-file.local'));
  assertRefused(run(), project, REASON.notFile);
});

test('.store-file.local 讀不到：算有、拒絕啟動', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const { dir, project, run } = makeEntry(t);
  const data = makeDataFile(dir);
  const f = join(project, '.store-file.local');
  writeFileSync(f, data + '\n');
  chmodSync(f, 0o000);
  // 收尾的整夾刪除不需要讀權限，所以不必先改回權限。
  assertRefused(run(), project, REASON.notFile);
});

test('檔寫了兩行位置（例如用 >> 追加了新位置）：拒絕啟動，不靜靜用第一行', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  const data = makeDataFile(dir);
  // 第一行指的舊資料檔還在、也不是空的：只讀第一行的話會照常啟動，所以這題靠的是「第二行有字」那一道。
  writeFileSync(join(project, '.store-file.local'), data + '\n' + join(dir, 'new-place', 'store.db') + '\n');
  assertRefused(run(), project, REASON.multiLine);
});

test('檔結尾多了空行：照常用第一行啟動', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  const data = makeDataFile(dir);
  writeFileSync(join(project, '.store-file.local'), data + '\n\n  \n');
  const r = run();
  assert.equal(r.status, 0, r.out);
  assert.equal(r.storeFile, data);
});

test('第一次啟動（沒有 node_modules）：先安裝再啟動，位置照樣帶到啟動那一步', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  const data = makeDataFile(dir);
  writeFileSync(join(project, '.store-file.local'), data + '\n');
  const r = run();
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.calls, ['install', 'start'], '複本旁沒有 node_modules：拒絕題靠這一點證明「在安裝之前停下」');
  assert.equal(r.storeFile, data);
  // FIN-060：位置只帶給啟動那一步；安裝（含相依套件的安裝腳本）與開瀏覽器都收不到，啟動檔自己的 STORE_PATH 也不外傳。
  assert.deepEqual(r.seen, [['install', UNSET, UNSET], ['start', data, UNSET]]);
  assert.deepEqual(r.opened, [[UNSET, UNSET]], '開瀏覽器那個子行程要真的被叫到，而且收不到位置');
});

test('呼叫端帶著 STORE_FILE 與同名的 STORE_PATH：有本機檔時只有啟動那一步收到檔裡的位置；沒有本機檔時 STORE_PATH 不會被當成位置', skipWin, (t) => {
  const bound = makeEntry(t);
  const data = makeDataFile(bound.dir);
  writeFileSync(join(bound.project, '.store-file.local'), data + '\n');
  const caller = { STORE_FILE: join(bound.dir, 'caller-file.db'), STORE_PATH: join(bound.dir, 'caller-path.db') };
  const r = bound.run(caller);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.seen, [['install', UNSET, UNSET], ['start', data, UNSET]]);
  assert.deepEqual(r.opened, [[UNSET, UNSET]]);
  const unbound = makeEntry(t);
  const u = unbound.run({ STORE_PATH: join(unbound.dir, 'caller-path.db') });
  assert.equal(u.status, 0, u.out);
  assert.deepEqual(u.seen, [['install', UNSET, UNSET], ['start', UNSET, UNSET]]);
  assert.deepEqual(u.opened, [[UNSET, UNSET]]);
});

test('資料檔的位置只出現在啟動那一步的環境裡：換成別的變數名，安裝與開瀏覽器也收不到', skipWin, (t) => {
  const { dir, run, point } = makeEntry(t);
  const data = makeDataFile(dir);
  point(data);
  // 假 npm／open 只記「環境裡有幾行帶著本題自己的這個位置」，不記內容：整份環境寫下來、失敗時再印出來，會把呼叫端不相干的東西帶進紀錄。
  const count = (/** @type {string} */ step) => `printf '%s %s\\n' ${step} "$(env | grep -cF -e ${quote(data)} -e ${quote(realpathSync(data))})" >> ${quote(join(dir, 'seen-by'))}\n`;
  writeFileSync(join(dir, 'bin', 'npm'), '#!/bin/sh\n' + count('"$1"'), { mode: 0o700 });
  writeFileSync(join(dir, 'bin', 'open'), '#!/bin/sh\n' + count('open'), { mode: 0o700 });
  for (const extra of [{}, { STORE_PATH: 'caller' }, { SHELLOPTS: 'allexport' }]) {
    const r = run({ ...extra, UNRELATED: 'example/ledger/store.db' });
    assert.equal(r.status, 0, '要走得到啟動那一步');
    const seen = Object.fromEntries(readFileSync(join(dir, 'seen-by'), 'utf8').trim().split('\n').map((l) => l.split(' ')));
    assert.deepEqual(Object.entries(seen).sort(), [['install', '0'], ['open', '0'], ['start', '1']], `${Object.keys(extra)}：只有啟動那一步帶著位置`);
    rmSync(join(dir, 'seen-by'));
  }
});

// 呼叫端匯出 SHELLOPTS=allexport 時，bash 一啟動就把後面每一次賦值都自動匯出：只靠開頭的 unset STORE_PATH 擋不住。
test('呼叫端的 SHELLOPTS 開著 allexport：安裝與開瀏覽器一樣收不到位置', skipWin, (t) => {
  const { dir, project, run } = makeEntry(t);
  const data = makeDataFile(dir);
  writeFileSync(join(project, '.store-file.local'), data + '\n');
  const r = run({ SHELLOPTS: 'allexport' });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.seen, [['install', UNSET, UNSET], ['start', data, UNSET]]);
  assert.deepEqual(r.opened, [[UNSET, UNSET]]);
});

// makeEntry 不建 node_modules，啟動檔每次都先 install 再 start；這一題先建好它，走日常啟動（不跑安裝）那條路。
// 防的是清理只在第一次啟動才做（例如被搬進 `if [ ! -d node_modules ]` 那一段）：日常啟動時開瀏覽器就會收到位置（#771 掃描第 3 條）。
test('日常啟動（必要元件已經裝好、不跑安裝）：有本機檔時開瀏覽器收不到呼叫端帶的或檔裡的位置；沒有本機檔時 STORE_PATH 不會被當成位置', skipWin, (t) => {
  const bound = makeEntry(t);
  mkdirSync(join(bound.project, 'node_modules'));
  const data = makeDataFile(bound.dir);
  writeFileSync(join(bound.project, '.store-file.local'), data + '\n');
  const r = bound.run({ STORE_FILE: join(bound.dir, 'caller-file.db'), STORE_PATH: join(bound.dir, 'caller-path.db') });
  assert.equal(r.status, 0, r.out);
  // 只有 start 一次、沒有 install：先確認真的走到日常那條路。
  assert.deepEqual(r.seen, [['start', data, UNSET]]);
  assert.deepEqual(r.opened, [[UNSET, UNSET]], '開瀏覽器那個子行程要真的被叫到，而且收不到位置');
  const unbound = makeEntry(t);
  mkdirSync(join(unbound.project, 'node_modules'));
  const u = unbound.run({ STORE_PATH: join(unbound.dir, 'caller-path.db') });
  assert.equal(u.status, 0, u.out);
  assert.deepEqual(u.seen, [['start', UNSET, UNSET]]);
  assert.deepEqual(u.opened, [[UNSET, UNSET]]);
});
