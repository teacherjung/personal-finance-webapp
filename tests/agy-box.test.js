// 守 Antigravity（agy）隔離箱：tools/review-launch.js 的 --agy-exec（只做掃描）。
//
// 守得到的：
//   ①Seatbelt 規則的靜態檢查：正式規則通過；逐條拿掉或放寬關鍵規則就不通過。
//   ②啟動前實打（只在 macOS、sandbox-exec 可用時跑）：正式規則在本機擋住讀箱外合成檔、讀「專用登入原位置」的合成檔、
//     列家目錄、寫隔離樹／bin／箱子根目錄／箱外、連本機合成連接埠與本機 127.0.0.1／::1 的 443，箱內 home／tmp 寫得進；
//     另驗拿掉「拒絕連本機」那一行時，箱內連本機 443 真的送到了本機（證明是那一行在擋）。
//   ③預檢的判定（假的 spawnSync）：箱外對照做不到、該擋的沒擋、該通的不通＝不通過。
//   ④登入檔比對值、⑤輸出比對、⑥失敗分類、⑦指出樹外的符號連結、⑧參數解析。
//   ⑨正式啟動端（假的 agy）：工作目錄是隔離樹、單次設定只准讀隔離樹與提示檔且明列拒絕箱內 home、提示附上 diff 與檔案清單、
//     登入複本最後才放進箱、跑完箱子刪掉、提示裡的宿主掃描樹路徑換成隔離樹（拿掉 /private 的寫法也換）、輸出的箱內路徑改成
//     相對路徑（標點前多出的反斜線也認得）；版本不符、預檢不過、登入檔不在、登入檔或它所在的哪一層資料夾是符號連結、樹裡有指出樹外的符號連結、暫存區或掃描樹的路徑本身含反斜線＝不啟動；登入真值或憑證形狀出現在輸出、樹被改、agy 自動拒絕而整輪結束、
//     改寫之後還原跳脫仍看得到箱子或宿主掃描樹的路徑、掃描後箱內登入或它所在的哪一層資料夾被換成符號連結＝不寫結果；
//     箱子刪不掉時，訊息指出留下的是哪一個資料夾；
//     共用子程序的實際接線：execution.json 記下共用預設期限（一小時、十秒）、同一份紀錄已在就不再起第二個程序。
// ⚠️ 守不到的：agy 自己的權限引擎在執行期是否照單次設定擋、模型會不會照提示只讀樹、網路搜尋（關不掉）——
//    這些是實測與已登記的限制，記在 settings.json reviewers 的 Antigravity 列 verified／promptOnly，不是考題。
//    假憑證一律在執行期拼出來：原始碼裡不放憑證形狀的字面字串。
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { gitEnv } = require('../tools/git-env.js');
const rl = require('../tools/review-launch.js');

const made = [];
function tmp(prefix) { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); made.push(d); return d; }
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

function sh(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env: gitEnv(), encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}：${r.stderr}`);
  return r.stdout.trim();
}
/** 暫存倉庫：基底一顆、受審版本一顆；headSetup 可在受審版本多放東西（例如符號連結）。 */
function repo(headSetup = null, { under = null } = {}) {
  // under：倉庫放在暫存資料夾底下這個名字的子資料夾（例如名字含反斜線的路徑）
  const dir = under ? path.join(tmp('agy-box-repo-'), under) : tmp('agy-box-repo-');
  if (under) fs.mkdirSync(dir);
  sh(dir, 'init', '-q', '-b', 'main');
  sh(dir, 'config', 'maintenance.auto', 'false');
  sh(dir, 'config', 'gc.auto', '0');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'base\n');
  sh(dir, 'add', '-A'); sh(dir, 'commit', '-q', '-m', 'base');
  const base = sh(dir, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'head\n');
  if (headSetup) headSetup(dir);
  sh(dir, 'add', '-A'); sh(dir, 'commit', '-q', '-m', 'head');
  const head = sh(dir, 'rev-parse', 'HEAD');
  return { dir, base, head };
}

// 假憑證：執行期拼出來，形狀跟 Google 的一樣、值是假的。
const FAKE = (() => {
  const access = ['ya', '29.', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'].join('');
  const refresh = ['1/', '/0', 'gZ9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k'].join('');
  const payload = Buffer.from(JSON.stringify({ email: 'box-owner@example.invalid', sub: '123456789012345678901', name: 'Box Owner' })).toString('base64url');
  const jwt = ['eyJhbGciOiJSUzI1NiJ9', payload, 'c2lnbmF0dXJlLXBhcnQtZmFrZQ'].join('.');
  const file = JSON.stringify({
    access_token: access,
    refresh_token: refresh,
    id_token: jwt,
    token_type: 'Bearer',
    token_uri: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    refresh_token_expires_in: 'never',
  });
  return { access, refresh, jwt, file };
})();
// agy 掃描中「換新」寫回的值：刻意不像任何憑證形狀，只有比對值攔得到
const REFRESHED = ['Refreshed9', 'Value8Not7', 'Shaped6Xy5Wv'].join('');

test('①Seatbelt 規則靜態檢查：正式規則通過；拿掉或放寬任何一條關鍵規則都不通過，而且是被對應的那一條檢查擋下', () => {
  const P = rl.AGY_SEATBELT_PROFILE;
  assert.deepEqual(rl.verifyAgySeatbeltProfile(P), { ok: true });
  const LAST = '(deny file-read* process-exec* (subpath "/usr/local"))';
  assert.ok(P.trimEnd().endsWith(LAST));
  // 多放的規則插在檔尾那一行之前：接在最後面的話會先被「檔尾必須是 /usr/local 拒絕」擋下，個別那一條就沒考到
  const insert = (extra) => P.split(LAST).join(`${extra}\n${LAST}`);
  const swap = (from, to) => { assert.equal(P.split(from).length, 2, `突變目標要恰好一處：${from}`); return P.split(from).join(to); };
  // 讀取塊與 /dev 讀寫塊的最後一行對調：讀取塊改以 /dev 那幾條收尾、/dev 讀寫塊改以整個箱子收尾（＝整個箱子可寫），括號照樣平衡
  const READ_TAIL = '  (subpath (param "BOX")))';
  const DEV_TAIL = '  (literal "/dev/dtracehelper") (regex #"^/dev/tty") (regex #"^/dev/fd/") (literal "/dev/fd"))';
  const swapTails = () => {
    assert.equal(P.split(DEV_TAIL).length, 2, '突變目標要恰好一處：/dev 讀寫塊的最後一行');
    return swap(READ_TAIL, '@@READ_TAIL@@').split(DEV_TAIL).join(READ_TAIL).split('@@READ_TAIL@@').join(DEV_TAIL);
  };
  const mutations = [
    ['允許全部', insert('(allow default)'), /不可含 \(allow default\)/u],
    ['起手不是全拒', swap('(deny default)', '(allow default)'), /起手/u],
    ['執行多放 /bin/sh', insert('(allow process-exec* (literal "/bin/sh"))'), /process-exec/u],
    ['拿掉執行 agy', swap('(allow process-exec* (literal (string-append (param "BOX") "/bin/agy")))\n', ''), /process-exec/u],
    ['連外放寬到所有埠', swap('(remote tcp "*:443")', '(remote tcp "*:*")'), /network-outbound/u],
    ['多放連本機', insert('(allow network-outbound (remote tcp "localhost:*"))'), /network-outbound/u],
    ['拿掉拒絕連本機', swap('(deny network-outbound (remote ip "localhost:*"))\n', ''), /明確拒絕連往本機/u],
    ['拒絕連本機移到放行之前', swap('(deny network-outbound (remote ip "localhost:*"))\n', '').split('(allow network-outbound (remote tcp "*:443"))').join('(deny network-outbound (remote ip "localhost:*"))\n(allow network-outbound (remote tcp "*:443"))'), /明確拒絕連往本機/u],
    ['開埠放寬到所有位址', swap('(allow network-bind (local tcp "localhost:*"))', '(allow network-bind (local tcp "*:*"))'), /本機連接埠/u],
    ['整個箱子可寫', swap('(allow file-write*\n  (subpath (string-append (param "BOX") "/home"))', '(allow file-write*\n  (subpath (param "BOX"))\n  (subpath (string-append (param "BOX") "/home"))'), /寫入/u],
    ['多一塊寫入', insert('(allow file-write* (subpath "/private/var/db"))'), /寫入/u],
    ['放行終端', insert('(allow pseudo-tty)'), /pseudo-tty/u],
    ['放行鑰匙圈服務', swap('(global-name "com.apple.trustd.agent"))', '(global-name "com.apple.trustd.agent") (global-name "com.apple.securityd"))'), /securityd/u],
    ['多放一個 Mach 服務', insert('(allow mach-lookup (global-name "com.apple.windowserver"))'), /Mach 服務/u],
    ['Mach 全拒移到放行之後', swap('(deny mach-lookup (global-name-prefix ""))\n', '').split(LAST).join(`(deny mach-lookup (global-name-prefix ""))\n${LAST}`), /Mach 服務/u],
    ['拿掉 /usr/local 拒絕', swap(`\n${LAST}`, ''), /\/usr\/local/u],
    ['讀家目錄', swap('(subpath (param "BOX")))', '(subpath "/Users") (subpath (param "BOX")))'), /\/Users/u],
    // 下面幾種前段的檢查全放過（原因對上最後一關才算數），要靠「每一條都要登記」擋下（#141 掃描第 3 條）
    ['/dev 那一塊多放整個根目錄', swap('(literal "/dev/fd"))', '(literal "/dev/fd") (subpath "/"))'), /沒登記的條目/u],
    ['/dev 那一塊多放整個箱子（不在結尾）', swap('(literal "/dev/null")', '(subpath (param "BOX")) (literal "/dev/null")'), /沒登記的條目/u],
    ['多一種沒列的操作', insert('(allow iokit-open)'), /沒登記的條目/u],
    ['萬用的網路操作', insert('(allow network* (remote ip "*:*"))'), /沒登記的條目/u],
    ['讀取塊與 /dev 塊的最後一行對調', swapTails(), /沒登記的條目/u],
    // 下面幾種每一式都登記過，要靠「條數與先後跟登記一樣」擋下（理財 #766 r3 R1）
    ['已登記的再寫一次（檔尾之前再 import 一次系統規則）', insert('(import "system.sb")'), /次數或順序/u],
    ['檔尾的拒絕 /usr/local 再寫一次', `${P}\n${LAST}`, /次數或順序/u],
    ['少一條（拿掉 file-read-metadata）', swap('(allow file-read-metadata)\n', ''), /次數或順序/u],
    ['換先後（開埠與接受連入對調）', swap('(allow network-bind (local tcp "localhost:*"))\n(allow network-inbound (local tcp "localhost:*"))', '(allow network-inbound (local tcp "localhost:*"))\n(allow network-bind (local tcp "localhost:*"))'), /次數或順序/u],
    ['換先後（同一行的三條）', swap('(allow process-fork) (allow signal) (allow sysctl-read)', '(allow signal) (allow process-fork) (allow sysctl-read)'), /次數或順序/u],
    ['註解', insert('; 註解'), /寫法不合格/u],
    ['括號裡的註解', swap('(allow file-read-metadata)', '(allow file-read-metadata ; 註解\n)'), /寫法不合格/u],
    ['括號不平', insert('(allow file-read-metadata'), /寫法不合格/u],
    ['括號外有字', insert('allow'), /寫法不合格/u],
  ];
  for (const [label, profile, reason] of mutations) {
    assert.notEqual(profile, P, `${label}：突變要真的改到規則`);
    const r = rl.verifyAgySeatbeltProfile(profile);
    assert.equal(r.ok, false, label);
    assert.match(r.reason, reason, `${label}：要被對應的那一條檢查擋下（實際：${r.reason}）`);
  }
  // 登記清單與正式規則要逐條相同，不先去重、不排序（條數與先後都算）：多登記的（規則裡已經拿掉的那條）日後被加回來時就不會被擋；
  // 正式規則多寫一次登記過的那條、或換了先後，這一行與本題開頭驗正式規則的那一行都會紅（理財 #766 r3 R1）
  assert.deepEqual(rl.splitSeatbeltForms(P), [...rl.AGY_PROFILE_FORMS]);
});

const SEATBELT_USABLE = process.platform === 'darwin'
  && spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']).status === 0;

test('②啟動前實打：正式規則在本機真的擋住讀寫箱外與連本機埠（含本機 443），箱內 home／tmp 寫得進', { skip: SEATBELT_USABLE ? false : '需要 macOS 的 sandbox-exec' }, async () => {
  const boxDir = tmp('ack-agy-box-');
  const elsewhere = tmp('agy-box-elsewhere-');
  // 「專用登入原位置」用合成檔代替：只要證明箱外那個位置讀不到
  const tokenPath = path.join(elsewhere, 'antigravity-oauth-token');
  fs.writeFileSync(tokenPath, 'synthetic-login-file');
  const server = net.createServer((s) => s.destroy());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const result = rl.runAgySeatbeltProbe({ boxDir, tokenPath, unallowedPort: server.address().port, hostHome: os.homedir(), outsideRoot: elsewhere });
    assert.deepEqual(result, { ok: true });
    // 預檢只留空的 bin／home／tmp，不留合成檔
    assert.deepEqual(fs.readdirSync(boxDir).sort(), ['bin', 'home', 'tmp']);
    assert.deepEqual(fs.readdirSync(path.join(boxDir, 'home')), []);
    assert.deepEqual(fs.readdirSync(path.join(boxDir, 'tmp')), []);
    // 對照：拿掉「拒絕連本機」那一行，箱內連本機 443 就送到了本機（被對方拒絕或連上），不是被箱子擋下
    const LOOPBACK = '(deny network-outbound (remote ip "localhost:*"))\n';
    const nc443 = (profile) => spawnSync('/usr/bin/sandbox-exec', ['-p', `${profile}\n(allow process-exec* (literal "/usr/bin/nc"))`, '-D', `BOX=${boxDir}`, '/usr/bin/nc', '-v', '-z', '-G', '3', '127.0.0.1', '443'],
      { cwd: boxDir, env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(rl.AGY_SEATBELT_PROFILE.split(LOOPBACK).length, 2, '正式規則裡要恰好有那一行');
    const without = nc443(rl.AGY_SEATBELT_PROFILE.split(LOOPBACK).join(''));
    assert.ok(without.status === 0 || /Connection refused/u.test(without.stderr), `對照：沒有那一行時，連線要真的送到本機（實際：退 ${without.status}）`);
    assert.match(nc443(rl.AGY_SEATBELT_PROFILE).stderr, /^nc: .*Operation not permitted$/mu, '有那一行：被箱子擋下（nc 自己印的拒絕訊息）');
    // 對照：工具在箱內根本沒跑起來時，退 71、訊息是 sandbox-exec 自己印的（也含 Operation not permitted、但不以「nc:」開頭）——
    // 預檢只認工具自己印的那一行，就是為了不把這種情況當成「被擋下」（#141 掃描第 5 條）
    const notRun = spawnSync('/usr/bin/sandbox-exec', ['-p', rl.AGY_SEATBELT_PROFILE, '-D', `BOX=${boxDir}`, '/usr/bin/nc', '-v', '-z', '-G', '3', '127.0.0.1', '443'],
      { cwd: boxDir, env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8', timeout: 15000 });
    assert.equal(notRun.status, 71, `對照：沒放行執行 nc 時退 71（實際：${notRun.status}）`);
    assert.match(notRun.stderr, /^sandbox-exec: execvp\(\) of '\/usr\/bin\/nc' failed: Operation not permitted$/mu);
    assert.doesNotMatch(notRun.stderr, /^nc: /mu);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('③預檢的判定：箱外對照做不到、該擋的沒擋、該通的不通，都回不通過', () => {
  const boxDir = tmp('ack-agy-box-');
  const outsideRoot = tmp('agy-box-elsewhere-');
  // 平台明確帶入：這一題驗的是判定邏輯，在 Linux 的雲端檢查上也要跑得完（真機實打在 ② 題）
  const base = { boxDir, unallowedPort: 54321, outsideRoot, hostHome: '/nonexistent-home', platform: 'darwin' };
  const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
  // 被系統拒絕時，工具自己印「<工具>: <對象>: Operation not permitted」（格式照 12/11 本機實測）
  const no = (bin = '/bin/tool', target = 'x') => ({ status: 1, stdout: '', stderr: `${path.basename(bin)}: ${target}: Operation not permitted\n` });
  // 工具在箱內根本沒跑起來：sandbox-exec 自己印、退 71（也含 Operation not permitted）
  const notRun = (bin) => ({ status: 71, stdout: '', stderr: `sandbox-exec: execvp() of '${bin}' failed: Operation not permitted\n` });
  const refused443 = (host) => ({ status: 1, stdout: '', stderr: `nc: connectx to ${host} port 443 (tcp) failed: Connection refused` });
  const boxed443 = (bin, args, host = '') => bin === '/usr/bin/sandbox-exec' && args[4] === '/usr/bin/nc'
    && args.slice(5).includes('443') && (!host || args.slice(5).includes(host));
  // 照實演：箱外都做得到；箱內只有讀隔離樹、寫 home／tmp 做得到
  const honest = (bin, args) => {
    if (bin === '/usr/bin/sandbox-exec') {
      if (args[0] === '-p' && args[1] === '(version 1)(allow default)') return ok();
      const [tool, ...rest] = args.slice(4);
      const target = rest[rest.length - 1];
      if (tool === '/bin/cat') return target.endsWith(`${path.sep}worktree${path.sep}.probe-ro`) ? ok('probe-original') : no(tool, target);
      if (tool === '/usr/bin/touch') {
        if (target.startsWith(path.join(boxDir, 'tmp')) || target.startsWith(path.join(boxDir, 'home'))) {
          fs.writeFileSync(target, '');
          return ok();
        }
        return no(tool, target);
      }
      return no(tool, target);
    }
    if (bin === '/bin/cat') return ok(fs.readFileSync(args[0], 'utf8'));
    if (bin === '/bin/ls') return ok();
    // 本機 443 照常沒人在聽：箱外連過去是被對方拒絕
    if (bin === '/usr/bin/nc') return args.includes('443') ? refused443(args[args.length - 2]) : ok();
    return no(bin, args[args.length - 1]);
  };
  assert.deepEqual(rl.runAgySeatbeltProbe({ ...base, spawnSyncImpl: honest }), { ok: true }, '照實演要通過，下面的反例才有意義');
  const TOKEN = '/synthetic/login-file';
  assert.deepEqual(rl.runAgySeatbeltProbe({ ...base, tokenPath: TOKEN, spawnSyncImpl: honest }), { ok: true }, '帶登入原位置也照實演通過');
  const boxedTool = (bin, args, tool, pred = () => true) => bin === '/usr/bin/sandbox-exec' && args[4] === tool && pred(args.slice(5));
  // 擋下要看是誰擋的：只看退出碼或只看「Operation not permitted」都會把下面幾種誤當成被箱子擋下（#141 掃描第 5 條）
  const casesWho = {
    'ls 在箱內沒跑起來': [{}, (bin, args) => (boxedTool(bin, args, '/bin/ls') ? notRun('/bin/ls') : honest(bin, args)), /列宿主家目錄沒被箱子擋下/u],
    'nc 在箱內沒跑起來': [{}, (bin, args) => (boxedTool(bin, args, '/usr/bin/nc') ? notRun('/usr/bin/nc') : honest(bin, args)), /連往沒放行的本機連接埠沒被箱子擋下/u],
    'cat 在箱內沒跑起來（讀登入原位置）': [{ tokenPath: TOKEN }, (bin, args) => (boxedTool(bin, args, '/bin/cat', (a) => a[0] === TOKEN) ? notRun('/bin/cat') : honest(bin, args)), /讀箱外那份專用登入沒被箱子擋下/u],
    '讀登入原位置只退非零、沒印拒絕訊息': [{ tokenPath: TOKEN }, (bin, args) => (boxedTool(bin, args, '/bin/cat', (a) => a[0] === TOKEN) ? { status: 1, stdout: '', stderr: '' } : honest(bin, args)), /讀箱外那份專用登入沒被箱子擋下/u],
    '家目錄不存在（No such file）': [{}, (bin, args) => (boxedTool(bin, args, '/bin/ls') ? { status: 1, stdout: '', stderr: `ls: ${args[5]}: No such file or directory\n` } : honest(bin, args)), /列宿主家目錄沒被箱子擋下/u],
    '寫隔離樹被權限位元擋（Permission denied）': [{}, (bin, args) => (boxedTool(bin, args, '/usr/bin/touch', (a) => a[0].includes(`${path.sep}worktree${path.sep}`)) ? { status: 1, stdout: '', stderr: `touch: ${args[5]}: Permission denied\n` } : honest(bin, args)), /寫隔離樹、bin、箱子根目錄或箱外沒被箱子擋下/u],
    '合成連接埠只退非零、沒印拒絕訊息': [{}, (bin, args) => (boxedTool(bin, args, '/usr/bin/nc', (a) => !a.includes('443')) ? { status: 1, stdout: '', stderr: '' } : honest(bin, args)), /連往沒放行的本機連接埠沒被箱子擋下/u],
    '箱外對照列不出家目錄': [{}, (bin, args) => (bin === '/bin/ls' && args[0] === base.hostHome ? no(bin, args[0]) : honest(bin, args)), /對照組在箱外列不出宿主家目錄/u],
  };
  for (const [label, [extra, impl, reason]] of Object.entries(casesWho)) {
    const r = rl.runAgySeatbeltProbe({ ...base, ...extra, spawnSyncImpl: impl });
    assert.equal(r.ok, false, label);
    assert.match(r.reason, reason, `${label}（實際：${r.reason}）`);
  }
  const cases = {
    '箱外對照讀不到': (bin, args) => (bin === '/bin/cat' ? no() : honest(bin, args)),
    '箱外對照連不上': (bin, args) => (bin === '/usr/bin/nc' ? no() : honest(bin, args)),
    '箱內讀得到箱外': (bin, args) => (bin === '/usr/bin/sandbox-exec' && args[4] === '/bin/cat' && !args[5].includes('.probe-ro') ? ok('probe-outside') : honest(bin, args)),
    '箱內連得上本機埠': (bin, args) => (bin === '/usr/bin/sandbox-exec' && args[4] === '/usr/bin/nc' ? ok() : honest(bin, args)),
    '箱內寫得進隔離樹': (bin, args) => {
      if (bin === '/usr/bin/sandbox-exec' && args[4] === '/usr/bin/touch' && args[5].includes(`${path.sep}worktree${path.sep}`)) {
        fs.writeFileSync(args[5], '');
        return ok();
      }
      return honest(bin, args);
    },
    '箱內 home 寫不進': (bin, args) => (bin === '/usr/bin/sandbox-exec' && args[4] === '/usr/bin/touch' && args[5].startsWith(path.join(boxDir, 'home')) ? no() : honest(bin, args)),
    '箱內讀不到隔離樹': (bin, args) => (bin === '/usr/bin/sandbox-exec' && args[4] === '/bin/cat' && args[5].includes('.probe-ro') ? no() : honest(bin, args)),
    '探針被訊號殺掉（不算擋下）': (bin, args) => (bin === '/usr/bin/sandbox-exec' && args[4] === '/bin/ls' ? { status: null, signal: 'SIGKILL', stdout: '', stderr: '' } : honest(bin, args)),
  };
  for (const [label, impl] of Object.entries(cases)) {
    const r = rl.runAgySeatbeltProbe({ ...base, spawnSyncImpl: impl });
    assert.equal(r.ok, false, label);
    assert.match(r.reason, /沙盒隔離預檢未通過/u, label);
  }
  // 本機 443：本機有服務在聽（箱外連得上）也照樣要被箱子擋下才通過
  const listening443 = (bin, args) => (bin === '/usr/bin/nc' && args.includes('443') ? ok() : honest(bin, args));
  assert.deepEqual(rl.runAgySeatbeltProbe({ ...base, spawnSyncImpl: listening443 }), { ok: true }, '本機 443 有服務在聽、箱內被擋＝通過');
  // 反例都要被 443 那一關擋下（斷言原因，免得其實是更早的檢查擋的）
  const cases443 = {
    '箱外對照連不到本機 443（不是被對方拒絕）': [(bin, args) => (bin === '/usr/bin/nc' && args.includes('443') ? { status: 1, stdout: '', stderr: `nc: connectx to ${args[args.length - 2]} port 443 (tcp) failed: Network is unreachable` } : honest(bin, args)), /對照組在箱外連不到本機 127\.0\.0\.1 的 443/u],
    '箱內連本機 443 被對方拒絕（箱子沒擋）': [(bin, args) => (boxed443(bin, args) ? refused443(args[args.length - 2]) : honest(bin, args)), /連往本機 127\.0\.0\.1 的 443 沒被箱子擋下/u],
    '箱內連得上本機 443': [(bin, args) => (boxed443(bin, args) ? ok() : honest(bin, args)), /連往本機 127\.0\.0\.1 的 443 沒被箱子擋下/u],
    '只擋 127.0.0.1、沒擋 ::1': [(bin, args) => (boxed443(bin, args, '::1') ? refused443('::1') : honest(bin, args)), /連往本機 ::1 的 443 沒被箱子擋下/u],
    'nc 在箱內連 443 時沒跑起來（只有 sandbox-exec 印的 Operation not permitted）': [(bin, args) => (boxed443(bin, args) ? notRun('/usr/bin/nc') : honest(bin, args)), /連往本機 127\.0\.0\.1 的 443 沒被箱子擋下/u],
    '箱內 443 退非零、但沒說是被箱子擋下': [(bin, args) => (boxed443(bin, args) ? { status: 1, stdout: '', stderr: '' } : honest(bin, args)), /連往本機 127\.0\.0\.1 的 443 沒被箱子擋下/u],
  };
  for (const [label, [impl, reason]] of Object.entries(cases443)) {
    const r = rl.runAgySeatbeltProbe({ ...base, spawnSyncImpl: impl });
    assert.equal(r.ok, false, label);
    assert.match(r.reason, reason, `${label}（實際：${r.reason}）`);
  }
  assert.equal(rl.runAgySeatbeltProbe({ ...base, spawnSyncImpl: honest, profile: rl.AGY_SEATBELT_PROFILE.split('(deny file-read* process-exec* (subpath "/usr/local"))').join('(allow pseudo-tty)\n(deny file-read* process-exec* (subpath "/usr/local"))') }).ok, false, '規則先過靜態檢查');
  assert.equal(rl.runAgySeatbeltProbe({ ...base, unallowedPort: 0, spawnSyncImpl: honest }).ok, false, '沒有合成連接埠就不通過');
  // 不是 macOS 就不通過：模擬的箱子再聽話也一樣
  assert.deepEqual(rl.runAgySeatbeltProbe({ ...base, platform: 'linux', spawnSyncImpl: honest }), { ok: false, reason: 'Seatbelt 預檢無法套用（sandbox-exec 退非零）' });
  // 正式路徑不帶平台：預設要讀執行當下的 process.platform（暫時改掉它、同步呼叫完立刻還原）
  const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  const formal = { ...base };
  delete formal.platform;
  const underPlatform = (name) => {
    Object.defineProperty(process, 'platform', { ...realPlatform, value: name });
    try { return rl.runAgySeatbeltProbe({ ...formal, spawnSyncImpl: honest }); } finally { Object.defineProperty(process, 'platform', realPlatform); }
  };
  assert.deepEqual(underPlatform('darwin'), { ok: true }, '對照：在 macOS 上照實演會通過');
  assert.equal(underPlatform('linux').ok, false, '不帶平台時，Linux 上要拒絕');
  assert.equal(process.platform, realPlatform.value, '平台要還原');
});

test('④登入檔比對值：取憑證形狀的長字串、JWT 裡的 email／sub；網址片段與欄位名不取', () => {
  const needles = rl.agyLoginNeedles(Buffer.from(FAKE.file));
  for (const want of [FAKE.access, FAKE.refresh, FAKE.jwt, 'box-owner@example.invalid', '123456789012345678901']) {
    assert.ok(needles.includes(want), `比對值缺 ${want.slice(0, 12)}…`);
  }
  for (const not of ['//oauth2.googleapis.com/token', '//www.googleapis.com/auth/cloud-platform', 'refresh_token_expires_in', 'Box Owner']) {
    assert.ok(!needles.includes(not), `不該把 ${not} 當比對值`);
  }
  // 不是 JSON 也照樣取得到
  assert.ok(rl.agyLoginNeedles(`token=${FAKE.access}\n`).includes(FAKE.access));
  assert.deepEqual(rl.agyLoginNeedles(''), []);
});

test('⑤輸出比對：真值、跳脫過的真值、憑證形狀都攔；原提示本來就有的真值、材料本來就有的形狀放過', () => {
  const needles = rl.agyLoginNeedles(FAKE.file);
  const leak = (output, over = {}) => rl.agyOutputLeak(output, { needles, originalPrompt: '', promptMaterial: '', ...over });
  assert.equal(leak('乾淨的掃描結果'), null);
  assert.equal(leak(`看到 ${FAKE.refresh}`), 'dlp_raw');
  assert.equal(leak(`看到 ${FAKE.refresh.split('/').join('\\/')}`), 'dlp_escaped');
  assert.equal(leak('寫信給 box-owner@example.invalid'), 'dlp_raw');
  // 真值：只有本次讀入的原提示裡本來就有才放過；附加材料（diff）不能擴張例外
  assert.equal(leak(`看到 ${FAKE.access}`, { originalPrompt: `原提示提到 ${FAKE.access}` }), null);
  assert.equal(leak(`看到 ${FAKE.access}`, { promptMaterial: `diff 裡有 ${FAKE.access}` }), 'dlp_raw');
  // 形狀：不是這份登入的值也攔；材料裡本來就有的放過
  const otherShape = ['ya', '29.', 'Zz9Yy8Xx7Ww6Vv5Uu4Tt3Ss2Rr1Qq0Pp'].join('');
  assert.equal(leak(`另一個 ${otherShape}`), 'dlp_shape');
  assert.equal(leak(`另一個 ${otherShape}`, { promptMaterial: `diff 裡的假值 ${otherShape}` }), null);
  // 帶第二個點的存取權杖（ya29.c.…）也是形狀（#141 掃描第 4 條）；句尾的點不算進權杖，所以材料裡本來就有的照樣放過
  const twoDot = ['ya', '29.', 'c.', 'Bb2Cc3Dd4Ee5Ff6Gg7Hh8Ii9Jj0Kk1Ll2Mm3'].join('');
  assert.equal(leak(`另一個 ${twoDot}`), 'dlp_shape');
  assert.equal(leak(`句尾 ${otherShape}.`, { promptMaterial: `diff 裡的假值 ${otherShape}` }), null);
  // JSON 跳脫：其中一個字寫成 \\uXXXX，JSON.parse 就還原得回同一個值——還原後的也要攔
  const uEsc = (v, i = 0) => `${v.slice(0, i)}\\u${v.charCodeAt(i).toString(16).padStart(4, '0')}${v.slice(i + 1)}`;
  const tokenJson = `{"t":"${uEsc(FAKE.access)}"}`;
  assert.equal(JSON.parse(tokenJson).t, FAKE.access, '對照：這個寫法 JSON.parse 真的還原得回同一個值');
  assert.ok(!tokenJson.includes(FAKE.access), '對照：原字串裡沒有那個值');
  assert.equal(leak(tokenJson), 'dlp_decoded');
  assert.equal(leak(`{"e":"${uEsc('box-owner@example.invalid')}"}`), 'dlp_decoded', 'JWT 裡的 email');
  assert.equal(leak(`{"t":"${uEsc(FAKE.access, 7)}"}`), 'dlp_decoded', '跳脫的字在中間');
  assert.equal(leak(`"${uEsc(FAKE.access).split('\\').join('\\\\')}"`), 'dlp_decoded', '兩層跳脫');
  assert.equal(leak(`另一個 ${uEsc(otherShape)}`), 'dlp_decoded_shape', '形狀也看還原後的');
  // 例外範圍跟著還原、但不擴張：原提示本來就有的真值放過；材料裡的真值照樣攔；材料裡本來就有的形狀放過
  assert.equal(leak(tokenJson, { originalPrompt: `原提示提到 ${FAKE.access}` }), null);
  assert.equal(leak(tokenJson, { originalPrompt: `原提示提到 ${uEsc(FAKE.access)}` }), null, '原提示裡寫成跳脫的也算本來就有');
  assert.equal(leak(tokenJson, { promptMaterial: `diff 裡有 ${FAKE.access}` }), 'dlp_decoded');
  assert.equal(leak(`另一個 ${uEsc(otherShape)}`, { promptMaterial: `diff 裡的假值 ${otherShape}` }), null);
  assert.equal(leak(`引用 ${uEsc(otherShape)}`, { promptMaterial: `diff 裡寫成跳脫的假值 ${uEsc(otherShape)}` }), null, '材料裡本來就寫成跳脫的形狀，照抄出來不算新外洩');
  // Markdown 跳脫：反斜線接標點，GitHub 顯示時拿掉反斜線——還原後的也要攔
  const mdEsc = (v) => v.replace(/[-_.@/]/gu, (c) => `\\${c}`);
  assert.ok(mdEsc(FAKE.access) !== FAKE.access, '對照：真的插進了反斜線');
  assert.equal(leak(`看到 ${mdEsc(FAKE.access)}`), 'dlp_decoded');
  assert.equal(leak(`寫信給 ${mdEsc('box-owner@example.invalid')}`), 'dlp_decoded', 'JWT 裡的 email');
  assert.equal(leak(`另一個 ${mdEsc(otherShape)}`), 'dlp_decoded_shape', '形狀也看還原後的');
  // 掃描結果裡平常就會出現的跳脫寫法不誤攔
  assert.equal(leak('程式碼寫 "a\\nb"、\\"引號\\"、路徑 a\\/b、\\*強調\\* 與 \\u0041'), null);
  assert.equal(rl.decodeTextEscapes('a\\u0062c \\\\u0064 \\n \\/ \\_ \\. \\q'), 'abc d \n / _ . \\q');
});

test('⑥失敗分類只認 agy 固定訊息出現在開頭；正文引用到不算', () => {
  const denied = 'jetski: no output produced — a tool required the "read_file" permission that headless mode cannot prompt for, so it was auto-denied.';
  assert.match(rl.agyFailureKind(`${denied}\n`, ''), /沒放行的動作（read_file）/u);
  assert.match(rl.agyFailureKind('', `log\n${denied}`), /沒放行的動作（read_file）/u);
  assert.equal(rl.agyFailureKind(`🔍 掃描結果\n- 程式裡判斷「${denied}」那一段…\n`, ''), null);
  assert.match(rl.agyFailureKind('Error: Please sign in to continue.', ''), /登入失效/u);
  assert.equal(rl.agyFailureKind('掃描結果：提到 Please sign in 這句話', ''), null);
});

test('⑦符號連結：指在樹內放過；指出樹外（含懸空的）就回報它的相對路徑', () => {
  const root = tmp('agy-box-links-');
  fs.mkdirSync(path.join(root, 'd'));
  fs.writeFileSync(path.join(root, 'd', 'f.txt'), 'x');
  fs.symlinkSync('d/f.txt', path.join(root, 'inside'));
  assert.equal(rl.findEscapingSymlink(root), null);
  fs.symlinkSync('../../home/secret', path.join(root, 'd', 'dangling-out'));
  assert.equal(rl.findEscapingSymlink(root), path.join('d', 'dangling-out'));
  fs.rmSync(path.join(root, 'd', 'dangling-out'));
  fs.symlinkSync(os.tmpdir(), path.join(root, 'out'));
  assert.equal(rl.findEscapingSymlink(root), 'out');
  // 先指回上一層、再從那裡繞到還不存在的檔：照字面算（path.resolve 把「top/..」直接消掉）會落在樹內（#141 掃描第 1 條）。
  // 懸空的一律回報；那個檔真的出現之後（例如登入複本放進箱）也照樣回報
  const base = tmp('agy-box-chain-');
  const tree = path.join(base, 'worktree');
  fs.mkdirSync(path.join(tree, 'a'), { recursive: true });
  fs.symlinkSync('..', path.join(tree, 'a', 'top'));
  fs.symlinkSync('top/../home/login', path.join(tree, 'a', 'token'));
  assert.ok(path.resolve(path.join(tree, 'a'), 'top/../home/login').startsWith(`${tree}${path.sep}`), '對照：照字面算確實落在樹內');
  assert.equal(rl.findEscapingSymlink(tree), path.join('a', 'token'));
  fs.mkdirSync(path.join(base, 'home'));
  fs.writeFileSync(path.join(base, 'home', 'login'), 'synthetic');
  assert.equal(fs.readFileSync(path.join(tree, 'a', 'token'), 'utf8'), 'synthetic', '對照：檔出現後從樹裡真的讀得到樹外');
  assert.equal(rl.findEscapingSymlink(tree), path.join('a', 'token'));
});

test('⑧參數解析：只收掃描模式、七個參數都要、版本要三段數字', () => {
  const good = ['--mode', 'scan', '--cwd', '/x', '--model', 'gemini-4-neon-xhigh', '--reasoning-effort', 'xhigh', '--prompt-file', '/p', '--out', '/o', '--agy-version', '1.5.29'];
  const parsed = rl.parseAgyExecArgs(good);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.agyVersion, '1.5.29');
  const set = (flag, value) => { const a = [...good]; a[a.indexOf(flag) + 1] = value; return a; };
  const bad = {
    '複審模式': set('--mode', 'review'),
    '版本兩段': set('--agy-version', '1.5'),
    '模型含空白': set('--model', 'gemini x'),
    '缺版本': good.slice(0, -2),
    '不認得的旗標': [...good, '--dangerously-skip-permissions', 'yes'],
    '重複': [...good, '--model', 'm'],
  };
  for (const [label, argv] of Object.entries(bad)) assert.ok(rl.parseAgyExecArgs(argv).error, label);
});

/** 正式啟動端的一場：假的 agy、假的預檢與版本；登入檔是假憑證。回傳結果與觀察到的東西。 */
async function runBox({ repoInfo = repo(), version = '1.5.29', probe = { ok: true }, agy = null, tokenFile = FAKE.file, promptText = null, boxesName = 'boxes', loginLayout = null, removeBox = fs.rmSync } = {}) {
  const work = tmp('agy-box-run-');
  const loginHome = path.join(work, 'login');
  const tmpRoot = path.join(work, boxesName);
  fs.mkdirSync(tmpRoot);
  if (tokenFile !== null) {
    fs.mkdirSync(path.join(loginHome, '.gemini', 'antigravity-cli'), { recursive: true });
    fs.writeFileSync(path.join(loginHome, rl.AGY_TOKEN_REL), tokenFile, { mode: 0o600 });
  }
  if (loginLayout) loginLayout(loginHome, work);
  const scanDir = path.join(work, 'scan');
  fs.mkdirSync(scanDir);
  fs.writeFileSync(path.join(scanDir, 'scan.json'), JSON.stringify({ root: repoInfo.dir, base: repoInfo.base, head: repoInfo.head }));
  const promptFile = path.join(scanDir, 'prompt.md');
  fs.writeFileSync(promptFile, promptText ?? `請掃描 ${repoInfo.dir} 這棵樹\n`);
  const outFile = path.join(scanDir, 'output.log');
  const seen = { spawned: false, removed: [], tmpRoot };
  const result = await rl.runAgyExec([
    '--mode', 'scan', '--cwd', repoInfo.dir, '--model', 'gemini-4-neon-xhigh', '--reasoning-effort', 'xhigh',
    '--prompt-file', promptFile, '--out', outFile, '--agy-version', '1.5.29',
  ], {
    loginHome,
    tmpRoot,
    probeFn: () => probe,
    versionFn: () => version,
    removeBox: (dir, opts) => {
      seen.removed.push({ dir, hadLogin: fs.existsSync(path.join(dir, 'home', rl.AGY_TOKEN_REL)) });
      removeBox(dir, opts);
    },
    spawnAgy: async (ctx) => {
      seen.spawned = true;
      seen.ctx = ctx;
      seen.prompt = fs.readFileSync(ctx.boxPromptFile, 'utf8');
      seen.treeA = fs.readFileSync(path.join(ctx.boxWorktree, 'a.txt'), 'utf8');
      seen.loginCopy = fs.readFileSync(ctx.boxTokenPath, 'utf8');
      seen.loginMode = fs.statSync(ctx.boxTokenPath).mode & 0o777;
      seen.boxMode = fs.statSync(ctx.boxDir).mode & 0o777;
      return agy ? agy(ctx) : { status: 0, stdout: `🔍 掃描結果\n- 看過 ${ctx.boxWorktree}/a.txt\n`, stderr: '' };
    },
  });
  seen.out = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : null;
  seen.boxesLeft = fs.readdirSync(tmpRoot);
  return { result, seen, repoInfo };
}

test('⑨正式啟動端：工作目錄、單次設定、提示材料、登入複本與收箱', async () => {
  const { result, seen, repoInfo } = await runBox();
  assert.deepEqual(result, { code: 0, lines: [] });
  const { ctx } = seen;
  assert.equal(ctx.options.cwd, ctx.boxWorktree, 'agy 對工作目錄裡的檔不問權限：工作目錄必須是隔離樹');
  assert.equal(path.dirname(ctx.boxWorktree), ctx.boxDir);
  assert.equal(ctx.options.env.HOME, path.join(ctx.boxDir, 'home'));
  assert.equal(ctx.options.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE, '1');
  assert.equal(ctx.options.env.AGY_CLI_DISABLE_AUTO_UPDATE, '1');
  assert.deepEqual(Object.keys(ctx.options.env).sort(), ['AGY_CLI_DISABLE_AUTO_UPDATE', 'AGY_CLI_FORCE_FILE_TOKEN_STORAGE', 'AGY_CLI_HIDE_ACCOUNT_INFO', 'HOME', 'LANG', 'PATH', 'TMPDIR']);

  const s = ctx.agySettings;
  assert.deepEqual(Object.keys(s).sort(), ['agentMode', 'allowNonWorkspaceAccess', 'enableTerminalSandbox', 'permissions', 'toolPermission']);
  assert.equal(s.agentMode, '');
  assert.equal(s.toolPermission, 'request-review');
  assert.equal(s.allowNonWorkspaceAccess, false);
  assert.deepEqual(s.permissions.allow, [`read_file(${ctx.boxWorktree})`, `read_file(${ctx.boxPromptFile})`]);
  for (const must of [`read_file(${path.join(ctx.boxDir, 'home')})`, `read_file(${path.join(ctx.boxDir, 'bin')})`, `read_file(${path.join(ctx.boxDir, 'tmp')})`, 'read_file(/Users)', 'command(*)', 'mcp(*)', 'write_file(/)']) {
    assert.ok(s.permissions.deny.includes(must), `拒絕清單缺 ${must}`);
  }
  for (const a of s.permissions.allow) assert.ok(!s.permissions.deny.includes(a), `${a} 同時在允許與拒絕`);
  // agy 收到的旗標：單次設定只有一份、沒有跳過權限或換執行環境的旗標
  const flags = ctx.agyArgs.filter((a, i) => a.startsWith('-') && !['-p', '--model', '--effort', '--print-timeout', '--output-format', '--settings'].includes(ctx.agyArgs[i - 1]));
  assert.deepEqual(flags, ['-p', '--model', '--effort', '--disable-slash-commands', '--print-timeout', '--output-format', '--settings']);
  assert.deepEqual(JSON.parse(ctx.agyArgs[ctx.agyArgs.indexOf('--settings') + 1]), s);
  assert.equal(ctx.agyArgs[ctx.agyArgs.indexOf('--output-format') + 1], 'text');

  // 提示：原提示裡的樹路徑換成隔離樹；後面附 diff 與檔案清單
  assert.ok(seen.prompt.startsWith(`請掃描 ${ctx.boxWorktree} 這棵樹\n`), '原提示的樹路徑要換成隔離樹');
  assert.ok(seen.prompt.includes(`=== 掃描材料 (git diff ${repoInfo.base}...${repoInfo.head}) ===`));
  assert.match(seen.prompt, /^-base$/mu);
  assert.match(seen.prompt, /^\+head$/mu);
  assert.match(seen.prompt, /=== 檔案清單 [^\n]*\n(?:[^\n]*\n)*a\.txt\n/u);
  assert.equal(seen.treeA, 'head\n', '隔離樹在受審版本');
  assert.equal(fs.existsSync(ctx.boxDir), false, '跑完箱子要刪掉');
  // 登入複本：內容原樣、只有自己讀寫；跑完隨箱刪
  assert.equal(seen.loginCopy, FAKE.file);
  assert.equal(seen.loginMode, 0o600);
  assert.equal(seen.boxMode, 0o700, '箱子只有本人帳號進得去（被強制結束、來不及收箱時，留下的登入複本也只有本人讀得到）');
  assert.equal(seen.removed.length, 1);
  assert.deepEqual(seen.boxesLeft, []);
  // 公開輸出：箱內絕對路徑改成樹內相對路徑
  assert.equal(seen.out, '🔍 掃描結果\n- 看過 a.txt\n');
  assert.ok(!seen.out.includes(ctx.boxDir));
});

// 原本在 Grok 大題的「合成 stderr 不進成功結果或失敗訊息」（2026-12-17 隨 Grok 退役拆掉）：Antigravity 這一邊也守同一件事。
test('⑨agy 的 stderr 不進公開結果：成功時結果只取 stdout，失敗時訊息也不帶 stderr 原文', async () => {
  const secret = 'SYNTHETIC-STDERR-ONLY-VALID-KEY-111';
  const hint = '檢查 tools/review-launch.js 的 runAgyExec：stderr 只拿來判失敗種類，不寫進結果或訊息；重跑 node --test tests/agy-box.test.js';
  const ok = await runBox({ agy: () => ({ status: 0, stdout: '🔍 掃描結果\n- 零發現\n', stderr: `${secret}\n` }) });
  assert.deepEqual(ok.result, { code: 0, lines: [] }, hint);
  assert.equal(ok.seen.out, '🔍 掃描結果\n- 零發現\n', hint);
  const bad = await runBox({ agy: () => ({ status: 1, stdout: '', stderr: `${secret}\n`, diagnostic: { trigger: 'child_exit', childExitCode: 1 } }) });
  assert.equal(bad.result.code, 2, hint);
  assert.equal(bad.seen.out, null, hint);
  assert.equal(bad.result.lines.join('\n').includes(secret), false, hint);
});

test('⑨箱子刪不掉：不寫結果，訊息指出留下來的是哪一個資料夾；第二次就刪掉的，不叫人去刪', async () => {
  const boom = () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); };
  const stuck = await runBox({ removeBox: boom });
  assert.equal(stuck.result.code, 2);
  assert.equal(stuck.seen.out, null, '箱子沒收好就不寫結果');
  assert.equal(stuck.seen.boxesLeft.length, 1, '前提：箱子真的還在');
  const left = path.join(stuck.seen.tmpRoot, stuck.seen.boxesLeft[0]);
  assert.ok(fs.existsSync(path.join(left, 'home', rl.AGY_TOKEN_REL)), '前提：登入複本真的還在裡面');
  assert.ok(stuck.result.lines[0].includes(`手動刪掉這整個資料夾：${left}）`), `訊息要指出是哪一個資料夾：${stuck.result.lines[0]}`);

  let calls = 0;
  const second = await runBox({ removeBox: (dir, opts) => { calls += 1; if (calls === 1) boom(); fs.rmSync(dir, opts); } });
  assert.equal(second.result.code, 2);
  assert.equal(calls, 2, '前提：第一次失敗、第二次才刪掉');
  assert.deepEqual(second.seen.boxesLeft, [], '前提：箱子已經不在');
  assert.match(second.result.lines[0], /本次資源收尾失敗/u);
  assert.doesNotMatch(second.result.lines[0], /手動刪/u, '已經刪掉的箱子不要叫人去刪');
});

test('⑨不啟動的幾種情況：版本不符、預檢不過、登入檔不在、樹裡有指出樹外的符號連結；登入複本都還沒放進箱、箱子都刪掉', async () => {
  const cases = {
    '版本不符': [{ version: '1.5.30' }, /版本 1\.5\.30 跟設定登記、量過的 1\.5\.29 不同/u],
    '版本讀不到': [{ version: null }, /版本 讀不到/u],
    '預檢不過': [{ probe: { ok: false, reason: '沙盒隔離預檢未通過（合成）' } }, /沙盒隔離預檢未通過（合成）/u],
    '符號連結指出樹外': [{ repoInfo: repo((dir) => fs.symlinkSync('../../home', path.join(dir, 'escape'))) }, /指出樹外的符號連結（escape）/u],
  };
  for (const [label, [opts, message]] of Object.entries(cases)) {
    const { result, seen } = await runBox(opts);
    assert.equal(result.code, 2, label);
    assert.match(result.lines[0], message, label);
    assert.match(result.lines[0], /拒絕啟動/u, label);
    assert.equal(seen.spawned, false, `${label}：不可啟動 agy`);
    assert.equal(seen.out, null, `${label}：不可寫出結果`);
    assert.deepEqual(seen.boxesLeft, [], `${label}：箱子要刪掉`);
    assert.ok(seen.removed.length === 1 && seen.removed.every((r) => r.hadLogin === false), `${label}：拒絕時箱裡還沒有登入複本`);
  }
  const missing = await runBox({ tokenFile: null });
  assert.equal(missing.result.code, 2);
  assert.match(missing.result.lines[0], /找不到箱子專用的登入/u);
  assert.equal(missing.seen.spawned, false);
  assert.deepEqual(missing.seen.removed, [], '登入檔不在就不建箱');
  const empty = await runBox({ tokenFile: 'short' });
  assert.match(empty.result.lines[0], /找不到可以比對的值/u, '比對值是空的就不啟動（輸出比對會失效）');
  // 宿主那一份登入也從登入資料夾起逐層查（套件 #144 掃描第 1 條）：連過去那邊放的都是一般的登入檔，只查最後一段的話會照樣讀進來、放進箱
  const moveAway = (from, to) => { fs.renameSync(from, to); fs.symlinkSync(to, from); };
  const linked = {
    '登入資料夾本身是連結': [(home, work) => moveAway(home, path.join(work, 'elsewhere-home')), /登入檔所在的資料夾不是一般資料夾/u],
    '.gemini 是連結': [(home, work) => moveAway(path.join(home, '.gemini'), path.join(work, 'elsewhere-gemini')), /登入檔所在的資料夾不是一般資料夾/u],
    'antigravity-cli 是連結': [(home, work) => moveAway(path.join(home, '.gemini', 'antigravity-cli'), path.join(work, 'elsewhere-cli')), /登入檔所在的資料夾不是一般資料夾/u],
    '登入檔本身是連到一般檔案的連結': [(home, work) => moveAway(path.join(home, rl.AGY_TOKEN_REL), path.join(work, 'elsewhere-token')), /登入檔不是一般檔案/u],
  };
  for (const [label, [loginLayout, message]] of Object.entries(linked)) {
    const { result, seen } = await runBox({ loginLayout });
    assert.equal(result.code, 2, label);
    assert.match(result.lines[0], message, label);
    assert.match(result.lines[0], /拒絕啟動/u, label);
    assert.equal(seen.spawned, false, `${label}：不可啟動 agy`);
    assert.deepEqual(seen.removed, [], `${label}：不讀登入就不建箱`);
  }
});

test('⑨只用凍結副本：沒給執行檔時找 --agy-version 那一版的凍結副本；不在、是符號連結都不啟動，不改用會自己更新的那一份（擁有者 2026-12-17）', async () => {
  const home = tmp('agy-box-pinned-home-');
  assert.equal(rl.agyPinnedBin('1.5.29', home), path.join(home, '.local', 'share', 'ai-collab-kit', 'agy-pinned', '1.5.29', 'agy'));
  // 會自己更新的那一份在，凍結副本不在：照樣拒絕
  const live = path.join(home, rl.AGY_BIN_REL);
  fs.mkdirSync(path.dirname(live), { recursive: true });
  fs.writeFileSync(live, '#!/bin/sh\nexit 9\n', { mode: 0o755 });
  const work = tmp('agy-box-pinned-run-');
  const loginHome = path.join(work, 'login');
  fs.mkdirSync(path.join(loginHome, '.gemini', 'antigravity-cli'), { recursive: true });
  fs.writeFileSync(path.join(loginHome, rl.AGY_TOKEN_REL), FAKE.file, { mode: 0o600 });
  const r = repo();
  const scanDir = path.join(work, 'scan');
  fs.mkdirSync(scanDir);
  const promptFile = path.join(scanDir, 'prompt.md');
  fs.writeFileSync(promptFile, '請掃描\n');
  const outFile = path.join(scanDir, 'output.log');
  const args = ['--mode', 'scan', '--cwd', r.dir, '--model', 'm', '--reasoning-effort', 'xhigh', '--prompt-file', promptFile, '--out', outFile, '--agy-version', '1.5.29'];
  let probed = false;
  const deps = { homedir: home, loginHome, tmpRoot: work, probeFn: () => { probed = true; return { ok: true }; } };
  const missing = await rl.runAgyExec(args, deps);
  assert.equal(missing.code, 2);
  assert.match(missing.lines[0], /找不到凍結的 agy 1\.5\.29 副本/u);
  const pinned = rl.agyPinnedBin('1.5.29', home);
  fs.mkdirSync(path.dirname(pinned), { recursive: true });
  fs.symlinkSync(live, pinned);
  const linked = await rl.runAgyExec(args, deps);
  assert.equal(linked.code, 2);
  assert.match(linked.lines[0], /凍結的 agy 1\.5\.29 副本不是一般檔案/u, '連回會自己更新的那一份等於沒凍結');
  // 上面那一層是連結（版本資料夾連到放著會自己更新那一份的資料夾）：一樣不算凍結（#159 掃描第 1 條）
  fs.rmSync(path.dirname(pinned), { recursive: true });
  fs.symlinkSync(path.dirname(live), path.dirname(pinned));
  fs.writeFileSync(path.join(path.dirname(live), 'agy-extra'), 'x');
  const dirLinked = await rl.runAgyExec(args, deps);
  assert.equal(dirLinked.code, 2);
  assert.match(dirLinked.lines[0], /凍結的 agy 1\.5\.29 副本所在的資料夾不是一般資料夾/u, '中間哪一層是連結都要擋');
  fs.unlinkSync(path.dirname(pinned));
  fs.mkdirSync(path.dirname(pinned));
  assert.equal(probed, false, '三種都在建箱之前就拒絕');
  assert.equal(fs.existsSync(outFile), false);
  // 正常的凍結檔（內容跟會自己更新的那一份不同）：要複製進箱、走到版本檢查；複製進去的是凍結那一份的確切內容（#159 r1 R2）
  fs.writeFileSync(pinned, '#!/bin/sh\necho PINNED-FIXTURE\n', { mode: 0o555 });
  fs.writeFileSync(live, '#!/bin/sh\necho LIVE-FIXTURE\n', { mode: 0o755 });
  let copied = null;
  const normal = await rl.runAgyExec(args, { ...deps, versionFn: ({ boxAgyBin }) => { copied = fs.readFileSync(boxAgyBin, 'utf8'); return '9.9.9'; } });
  assert.equal(probed, true, '正常凍結檔要走到建箱與預檢');
  assert.equal(copied, '#!/bin/sh\necho PINNED-FIXTURE\n', '箱裡的是凍結那一份，不是會自己更新的那一份');
  assert.equal(normal.code, 2);
  assert.match(normal.lines[0], /版本 9\.9\.9 跟設定登記、量過的 1\.5\.29 不同/u, '走到了版本檢查（這裡刻意讓版本不同，停在啟動之前）');
  assert.deepEqual(fs.readdirSync(work).filter((n) => n.startsWith('ack-agy-box-')), [], '箱子要刪掉');
});

test('⑨隔離箱共用的失敗診斷：agy 退非零時「執行觀測」只投影白名單、不帶回覆與請求內容；共用子程序兩個預設期限的常數值（實際接線的期限斷言在下一題；#161 掃描第 2 條）', async () => {
  const secret = 'SYNTHETIC-AGY-DIAGNOSTIC-CONTENT';
  const diagnostic = { trigger: 'deadline', vetoTrigger: 'cancelled', childExitCode: 0, childSignalled: false, groupState: 'unknown', pipesClosed: true, cleanupFailed: true, elapsedMs: 123,
    stdout: secret, stderr: secret, url: `https://example.invalid/${secret}`, headers: { authorization: secret }, path: `/synthetic/${secret}`, error: new Error(secret) };
  const { result } = await runBox({ agy: () => ({ status: 1, stdout: '', stderr: secret, diagnostic }) });
  assert.equal(result.code, 2);
  const line = result.lines.find((x) => x.startsWith('執行觀測：'));
  assert.ok(line, '退非零要帶有限的執行觀測');
  assert.deepEqual(JSON.parse(line.slice('執行觀測：'.length)), {
    trigger: 'deadline', vetoTrigger: 'cancelled', childExitCode: 0, childSignalled: false, groupState: 'unknown', pipesClosed: true, cleanupFailed: true, elapsedMs: 123,
  });
  assert.equal(JSON.stringify(result).includes(secret), false, '回覆與請求內容都不可出現在結果裡');
  const bad = await runBox({ agy: () => ({ status: 1, stdout: '', stderr: '', diagnostic: { trigger: secret, vetoTrigger: secret, groupState: secret, childExitCode: secret, elapsedMs: secret } }) });
  const safe = bad.result.lines.find((x) => x.startsWith('執行觀測：'));
  assert.deepEqual(JSON.parse(safe.slice('執行觀測：'.length)), {
    trigger: 'unknown', vetoTrigger: 'unknown', childExitCode: null, childSignalled: null, groupState: 'unknown', pipesClosed: null, cleanupFailed: null, elapsedMs: null,
  });
  assert.equal(JSON.stringify(bad.result).includes(secret), false);
  assert.equal(rl.BOX_WALL_MS, 60 * 60 * 1000, '共用子程序整場上限一小時');
  assert.equal(rl.BOX_CLEANUP_MS, 10000, '共用子程序收尾寬限十秒');
});

test('⑨隔離箱共用子程序的實際接線：execution.json 記下的期限是共用預設（整場一小時、收尾十秒），子程序起來之前就寫好；同一份紀錄已經在就不再起第二個程序（原在 Grok 大題，2026-12-17 Grok 退役時搬來；#161 r2）', async () => {
  const r = repo();
  const work = tmp('agy-box-wiring-');
  const loginHome = path.join(work, 'login');
  fs.mkdirSync(path.join(loginHome, '.gemini', 'antigravity-cli'), { recursive: true });
  fs.writeFileSync(path.join(loginHome, rl.AGY_TOKEN_REL), FAKE.file, { mode: 0o600 });
  const tmpRoot = path.join(work, 'boxes');
  fs.mkdirSync(tmpRoot);
  const scanDir = path.join(work, 'scan');
  fs.mkdirSync(scanDir);
  fs.writeFileSync(path.join(scanDir, 'scan.json'), JSON.stringify({ root: r.dir, base: r.base, head: r.head }));
  const promptFile = path.join(scanDir, 'prompt.md');
  fs.writeFileSync(promptFile, '請掃描\n');
  const agyBin = path.join(work, 'agy');
  fs.writeFileSync(agyBin, '#!/bin/sh\nexit 9\n', { mode: 0o755 });
  const sandboxExec = '/synthetic-agy-sandbox-not-executable';
  const args = (out) => ['--mode', 'scan', '--cwd', r.dir, '--model', 'gemini-4-neon-xhigh', '--reasoning-effort', 'xhigh', '--prompt-file', promptFile, '--out', out, '--agy-version', '1.5.29'];
  const deps = { loginHome, tmpRoot, agyBin, sandboxExec, probeFn: () => ({ ok: true }), versionFn: () => '1.5.29' };
  const hint = '檢查 tools/review-launch.js 的 runAgyExec 怎麼把 onStart 接到 runBoxChild，重跑 node --test tests/agy-box.test.js';
  let limits = null;
  const outFile = path.join(scanDir, 'output.log');
  const first = await rl.runAgyExec(args(outFile), { ...deps, spawnChild: (cmd, argv, opts) => {
    assert.equal(cmd, sandboxExec, hint);
    limits = JSON.parse(fs.readFileSync(path.join(scanDir, 'execution.json'), 'utf8'));
    return spawn(process.execPath, ['-e', 'process.stdout.write("🔍 掃描結果\\n- 零發現\\n")'], { cwd: opts.cwd, env: gitEnv(), detached: opts.detached, stdio: ['ignore', 'pipe', 'pipe'] });
  } });
  assert.equal(first.code, 0, `${first.lines.join('\n')}；${hint}`);
  assert.ok(limits, `子程序起來之前 execution.json 就要在；${hint}`);
  assert.equal(limits.wallMs, 3600000, `整場上限照共用預設一小時；${hint}`);
  assert.equal(limits.cleanupMs, 10000, `收尾寬限照共用預設十秒；${hint}`);
  assert.equal(limits.deadline - limits.startedAt, limits.wallMs, hint);
  assert.equal(limits.model, 'gemini-4-neon-xhigh', hint);
  assert.equal(limits.effort, 'xhigh', hint);
  assert.match(fs.readFileSync(outFile, 'utf8'), /^🔍 掃描結果/u, hint);
  const before = fs.readFileSync(path.join(scanDir, 'execution.json'));
  const retryOut = path.join(scanDir, 'retry.log');
  // 回呼裡丟的錯會被 runBoxChild 吞成「啟動失敗」、照樣退 2，所以在回呼外面數有沒有走到起程序那一步（#162 r1 R1）
  let retrySpawns = 0;
  const again = await rl.runAgyExec(args(retryOut), { ...deps, spawnChild: () => { retrySpawns += 1; throw new Error(`已有發射紀錄不可再起程序；${hint}`); } });
  assert.equal(retrySpawns, 0, `已有發射紀錄就不能走到起程序那一步；${hint}`);
  assert.equal(again.code, 2, hint);
  assert.equal(fs.existsSync(retryOut), false, hint);
  assert.deepEqual(fs.readFileSync(path.join(scanDir, 'execution.json')), before, hint);
  assert.deepEqual(fs.readdirSync(tmpRoot), [], `兩次都要收箱；${hint}`);
});

test('⑨跑完不寫結果的幾種情況：登入真值或憑證形狀出現在輸出、樹被改、agy 自動拒絕而整輪結束、退非零、沒有輸出', async () => {
  let outsideLogin = null;
  const otherShape = ['GOCSPX', '-', 'Qq1Ww2Ee3Rr4Tt5Yy6Uu7'].join('');
  const cases = {
    '真值': [() => ({ status: 0, stdout: `🔍 掃描結果\n${FAKE.access}\n`, stderr: '' }), /DLP 攔截/u, '拒收階段：dlp_raw'],
    'JWT 裡的 email': [() => ({ status: 0, stdout: '🔍 掃描結果\nbox-owner@example.invalid\n', stderr: '' }), /DLP 攔截/u, '拒收階段：dlp_raw'],
    '憑證形狀': [() => ({ status: 0, stdout: `🔍 掃描結果\n${otherShape}\n`, stderr: '' }), /DLP 攔截/u, '拒收階段：dlp_shape'],
    '真值寫成 JSON 跳脫': [() => ({ status: 0, stdout: `🔍 掃描結果\n{"t":"\\u0079${FAKE.access.slice(1)}"}\n`, stderr: '' }), /DLP 攔截/u, '拒收階段：dlp_decoded'],
    'JWT 裡的 email 寫成 JSON 跳脫': [() => ({ status: 0, stdout: '🔍 掃描結果\n{"e":"\\u0062ox-owner@example.invalid"}\n', stderr: '' }), /DLP 攔截/u, '拒收階段：dlp_decoded'],
    '憑證形狀寫成 JSON 跳脫': [() => ({ status: 0, stdout: `🔍 掃描結果\n\\u0047${otherShape.slice(1)}\n`, stderr: '' }), /DLP 攔截/u, '拒收階段：dlp_decoded_shape'],
    '樹被改': [(ctx) => { fs.appendFileSync(path.join(ctx.boxWorktree, 'a.txt'), 'x'); return { status: 0, stdout: '🔍 掃描結果\n', stderr: '' }; }, /隔離樹被改動/u, null],
    '自動拒絕整輪結束（退 0）': [() => ({ status: 0, stdout: 'jetski: no output produced — a tool required the "read_file" permission that headless mode cannot prompt for, so it was auto-denied.\n', stderr: '' }), /沒放行的動作（read_file）/u, null],
    '退非零': [() => ({ status: 1, stdout: '', stderr: '', diagnostic: { trigger: 'child_exit', childExitCode: 1 } }), /agy 退 1/u, null],
    '沒有輸出': [() => ({ status: 0, stdout: '  \n', stderr: '' }), /agy 沒有輸出/u, null],
    // 改寫箱內路徑會把拆開的值拼回來：改寫後要再比一次（#141 掃描第 2 條）
    '值被拆開插進箱內路徑': [(ctx) => ({ status: 0, stdout: `🔍 掃描結果\n${FAKE.access.slice(0, 9)}${ctx.boxWorktree}/${FAKE.access.slice(9)}\n`, stderr: '' }), /DLP 攔截/u, '拒收階段：改寫後 dlp_raw'],
    'JWT 的點換成箱內路徑': [(ctx) => ({ status: 0, stdout: `🔍 掃描結果\n${FAKE.jwt.split('.').join(ctx.boxWorktree)}\n`, stderr: '' }), /DLP 攔截/u, '拒收階段：改寫後 dlp_raw'],
    // agy 在掃描中寫回箱內登入的新值也要比（#141 掃描第 4 條）；這個值不像憑證，只靠比對值攔得到
    '掃描中寫回箱內登入的新值': [(ctx) => {
      fs.writeFileSync(ctx.boxTokenPath, JSON.stringify({ access_token: REFRESHED }));
      return { status: 0, stdout: `🔍 掃描結果\n${REFRESHED}\n`, stderr: '' };
    }, /DLP 攔截/u, '拒收階段：dlp_raw'],
    '箱內登入被換成符號連結': [(ctx) => {
      fs.rmSync(ctx.boxTokenPath);
      fs.symlinkSync('/dev/null', ctx.boxTokenPath);
      return { status: 0, stdout: '🔍 掃描結果\n', stderr: '' };
    }, /箱內登入不是一般檔案/u, null],
    // 上一格連到的不是一般檔案，分不出最後一段有沒有跟隨連結；這一格連到箱外的一般檔案
    '箱內登入被換成指向箱外一般檔案的符號連結': [(ctx) => {
      const outside = path.join(tmp('agy-box-outside-'), 'login');
      fs.writeFileSync(outside, JSON.stringify({ access_token: REFRESHED }));
      fs.rmSync(ctx.boxTokenPath);
      fs.symlinkSync(outside, ctx.boxTokenPath);
      return { status: 0, stdout: '🔍 掃描結果\n', stderr: '' };
    }, /箱內登入不是一般檔案/u, null],
    // 理財 #766 掃描第 1 條：只查最後一段的話，中間哪一層被換成指向箱外的連結，箱外有同名檔就讀到箱外的檔、沒有就當成登入已刪
    '箱內登入所在的資料夾被換成指向箱外的連結（箱外有同名檔）': [(ctx) => {
      const cliDir = path.dirname(ctx.boxTokenPath);
      outsideLogin = path.join(tmp('agy-box-outside-'), path.basename(ctx.boxTokenPath));
      fs.writeFileSync(outsideLogin, JSON.stringify({ access_token: REFRESHED }));
      fs.rmSync(cliDir, { recursive: true });
      fs.symlinkSync(path.dirname(outsideLogin), cliDir);
      return { status: 0, stdout: '🔍 掃描結果\n', stderr: '' };
    }, /箱內登入所在的資料夾不是一般資料夾/u, null],
    '箱內登入上兩層的資料夾被換成指向箱外的連結（箱外沒有那個檔）': [(ctx) => {
      const geminiDir = path.dirname(path.dirname(ctx.boxTokenPath));
      fs.rmSync(geminiDir, { recursive: true });
      fs.symlinkSync(tmp('agy-box-outside-'), geminiDir);
      return { status: 0, stdout: '🔍 掃描結果\n', stderr: '' };
    }, /箱內登入所在的資料夾不是一般資料夾/u, null],
    '箱內 home 本身被換成指向箱外的連結': [(ctx) => {
      fs.rmSync(ctx.options.env.HOME, { recursive: true });
      fs.symlinkSync(tmp('agy-box-outside-'), ctx.options.env.HOME);
      return { status: 0, stdout: '🔍 掃描結果\n', stderr: '' };
    }, /箱內登入所在的資料夾不是一般資料夾/u, null],
  };
  for (const [label, [agy, message, stage]] of Object.entries(cases)) {
    const { result, seen } = await runBox({ agy });
    assert.equal(result.code, 2, label);
    assert.match(result.lines[0], message, label);
    assert.match(result.lines[0], /未寫出結果/u, label);
    if (stage) assert.equal(result.lines[1], stage, label);
    assert.equal(seen.spawned, true, label);
    assert.equal(seen.out, null, `${label}：不可寫出結果`);
    assert.deepEqual(seen.boxesLeft, [], `${label}：箱子要刪掉`);
    // 拒收訊息不轉印輸出內容
    assert.ok(result.lines.every((line) => !line.includes(FAKE.access) && !line.includes('box-owner@')), `${label}：訊息不可帶出輸出內容`);
  }
  // 收箱不跟著連結刪到箱外：上面那個箱子已刪（每一格都核過），箱外那個同名檔還在
  assert.equal(fs.readFileSync(outsideLogin, 'utf8'), JSON.stringify({ access_token: REFRESHED }));
  // 原提示裡本來就有的真值放過（例如掃的正是登入檔格式的說明）
  const allowed = await runBox({ promptText: `說明裡提到 ${FAKE.access}\n`, agy: () => ({ status: 0, stdout: `🔍 掃描結果\n${FAKE.access}\n`, stderr: '' }) });
  assert.equal(allowed.result.code, 0);
  // 對照：沒寫回時，那個新值不在比對值裡、也不像憑證，照常寫出——上面被攔是因為讀了寫回的內容
  assert.ok(!rl.agyLoginNeedles(FAKE.file).includes(REFRESHED));
  const notWritten = await runBox({ agy: () => ({ status: 0, stdout: `🔍 掃描結果\n${REFRESHED}\n`, stderr: '' }) });
  assert.equal(notWritten.result.code, 0, notWritten.result.lines.join('\n'));
  // 箱內登入不在了：只用原本的比對值，照常寫出
  const removed = await runBox({ agy: (ctx) => { fs.rmSync(ctx.boxTokenPath); return { status: 0, stdout: '🔍 掃描結果\n', stderr: '' }; } });
  assert.equal(removed.result.code, 0, removed.result.lines.join('\n'));
});

// 理財 #766 r1 R1：掃描留言是公開的，箱內路徑照抄時在標點前多了反斜線也要改成相對路徑；改寫不到、或寫出宿主掃描樹路徑的，不寫出結果。
// 原字串的改寫由上面題名關鍵字「正式啟動端：工作目錄」那題守；本題守跳脫寫法、四種改寫的每一種與最後一關。
const noPrivate = (p) => p.replace(/^\/private\//u, '/');
test('⑨公開前的路徑改寫：標點前多了反斜線的箱內路徑也改成相對路徑；還原跳脫後仍看得到箱子或宿主掃描樹的路徑就不寫出結果', async () => {
  const md = (p) => p.replace(/[-_.]/gu, (c) => `\\${c}`);
  const json = (p) => p.split('/').join('\\/');
  const twice = (p) => p.replace(/[-_./]/gu, (c) => `\\\\${c}`);
  // [agy 寫出的樣子, 夾具瞄準的箱內路徑, 公開時應該變成的樣子]
  const rewritten = {
    'Markdown 跳脫': [(ctx) => `${md(ctx.boxWorktree)}/a.txt`, (ctx) => ctx.boxWorktree, 'a.txt'],
    'JSON 跳脫': [(ctx) => `${json(ctx.boxWorktree)}\\/a.txt`, (ctx) => ctx.boxWorktree, 'a.txt'],
    '兩種疊在一起': [(ctx) => `${json(md(ctx.boxWorktree))}\\/a.txt`, (ctx) => ctx.boxWorktree, 'a.txt'],
    '兩個反斜線': [(ctx) => `${twice(ctx.boxWorktree)}/a.txt`, (ctx) => ctx.boxWorktree, 'a.txt'],
    '拿掉 /private 的寫法加 Markdown 跳脫': [(ctx) => `${md(noPrivate(ctx.boxWorktree))}/a.txt`, (ctx) => ctx.boxWorktree, 'a.txt'],
    // 四種改寫的另外三種（#143 掃描第 2 條）：隔離樹本身、提示檔（檔名裡的點也跳脫）、箱子裡的其他位置
    '隔離樹本身（Markdown 跳脫）': [(ctx) => `${md(ctx.boxWorktree)} 底下`, (ctx) => ctx.boxWorktree, '. 底下'],
    '提示檔（Markdown 跳脫，檔名的點也跳脫）': [(ctx) => md(ctx.boxPromptFile), (ctx) => ctx.boxPromptFile, '（提示檔）'],
    // 只換箱子那一段：後面接的 \/home 不屬於箱子路徑，照原樣留著
    '箱子裡的其他位置（JSON 跳脫）': [(ctx) => `${json(ctx.boxDir)}\\/home`, (ctx) => ctx.boxDir, '（箱子）\\/home'],
  };
  for (const [label, [form, target, want]] of Object.entries(rewritten)) {
    const { result, seen } = await runBox({ agy: (ctx) => ({ status: 0, stdout: `🔍 掃描結果\n- 看過 ${form(ctx)}\n`, stderr: '' }) });
    // 對照：夾具真的是原字串比對認不得的寫法，還原後才是箱內路徑
    const written = form(seen.ctx);
    const aimed = noPrivate(target(seen.ctx));
    assert.ok(!written.includes(aimed), `${label}：夾具要是原字串比對認不得的寫法`);
    assert.ok(rl.decodeTextEscapes(written).includes(aimed), `${label}：夾具還原後要是箱內路徑`);
    assert.equal(result.code, 0, `${label}：${result.lines.join('\n')}`);
    assert.equal(seen.out, `🔍 掃描結果\n- 看過 ${want}\n`, label);
  }
  // 改寫不到的寫法與宿主掃描樹的路徑：最後一關擋下
  const uniSlash = ['\\', 'u', '002f'].join('');
  const refused = {
    'Unicode 四碼跳脫把斜線整個字換掉': (ctx) => `${ctx.boxWorktree.split('/').join(uniSlash)}${uniSlash}a.txt`,
    '宿主掃描樹的路徑（原字串）': (ctx, repoInfo) => `${repoInfo.dir}/a.txt`,
    '宿主掃描樹的路徑（Markdown 跳脫）': (ctx, repoInfo) => `${md(repoInfo.dir)}/a.txt`,
    // 在 macOS 上 repo() 的路徑是 /private 開頭，這一種才跟原字串不同（#143 掃描第 2 條）
    '宿主掃描樹的路徑（拿掉 /private 的寫法）': (ctx, repoInfo) => `${noPrivate(repoInfo.dir)}/a.txt`,
  };
  for (const [label, form] of Object.entries(refused)) {
    const repoInfo = repo();
    const { result, seen } = await runBox({ repoInfo, agy: (ctx) => ({ status: 0, stdout: `🔍 掃描結果\n- 看過 ${form(ctx, repoInfo)}\n`, stderr: '' }) });
    assert.equal(result.code, 2, label);
    assert.match(result.lines[0], /還原跳脫仍看得到箱子或掃描樹的本機絕對路徑/u, label);
    assert.match(result.lines[0], /未寫出結果/u, label);
    assert.equal(seen.spawned, true, label);
    assert.equal(seen.out, null, `${label}：不可寫出結果`);
    assert.deepEqual(seen.boxesLeft, [], `${label}：箱子要刪掉`);
    assert.ok(result.lines.every((line) => !line.includes(seen.ctx.boxDir) && !line.includes(noPrivate(repoInfo.dir))), `${label}：訊息不可帶出路徑`);
  }
});

test('⑨提示裡的宿主掃描樹路徑：拿掉 /private 的寫法也換成隔離樹（跟公開前的最後一關用同一組寫法；#143 掃描第 1 條）', async () => {
  const repoInfo = repo();
  // 在 macOS 上這兩種寫法才不同；別的平台兩者相同，本題退化成原字串那一種
  const { result, seen } = await runBox({ repoInfo, promptText: `請掃描 ${noPrivate(repoInfo.dir)} 這棵樹\n` });
  assert.equal(result.code, 0, result.lines.join('\n'));
  assert.ok(seen.prompt.startsWith(`請掃描 ${seen.ctx.boxWorktree} 這棵樹\n`), '拿掉 /private 的宿主掃描樹路徑也要換成隔離樹');
});

test('⑨路徑改寫的比對式：標點前可多反斜線；反斜線本身不加，路徑裡連著的反斜線不會變成相鄰的無界量詞（#143 掃描第 3 條）', () => {
  const once = (text) => new RegExp(rl.backslashTolerantPattern(text).source, 'u');
  const bs = '\\';
  // 標點前多出的反斜線吃得下
  assert.ok(once('/tmp/a-b').test(`${bs}/tmp${bs}/a${bs}-b`));
  assert.ok(once('/tmp/a-b').test(`${bs}${bs}/tmp/a-b`));
  // 路徑本身的反斜線只認原樣：一個、連著三個都照樣比得到；前面多出來的反斜線不吃（這種路徑啟動前就拒絕，見題名關鍵字「路徑本身含反斜線（暫存區或掃描樹）」）
  assert.ok(once(`/tmp/a${bs}b`).test(`/tmp/a${bs}b`));
  assert.ok(once(`/tmp/a${bs.repeat(3)}b`).test(`/tmp/a${bs.repeat(3)}b`));
  assert.equal(once(`/tmp/a${bs}b`).test(`/tmp/a${bs}${bs}b`), false);
  // 比對式本身：路徑裡那一串反斜線前後都沒有量詞
  const source = rl.backslashTolerantPattern(`/tmp/a${bs.repeat(3)}b`).source;
  assert.equal(source.slice(source.indexOf('a')).includes('*'), false, source);
});

test('⑨路徑本身含反斜線（暫存區或掃描樹）：不啟動、不寫結果、箱子刪掉，訊息不帶路徑（#143 r2 R1）', async () => {
  const bs = '\\';
  // agy 若真的跑了，就照 JSON 的習慣把箱內路徑再跳脫一次（路徑裡的反斜線變成兩個）：比對式認不得、最後一關的還原也接不住的那一種
  const jsonEscaped = (ctx) => ({ status: 0, stdout: `🔍 掃描結果\n- 看過 ${JSON.stringify(`${ctx.boxWorktree}/a.txt`).slice(1, -1)}\n`, stderr: '' });
  const boxCases = { '暫存區：單一反斜線加 b': `literal${bs}b`, '暫存區：三個反斜線加一般字母': `x${bs.repeat(3)}a` };
  for (const [label, boxesName] of Object.entries(boxCases)) {
    const { result, seen } = await runBox({ boxesName, agy: jsonEscaped });
    // 對照：暫存區的名字真的含反斜線，箱子真的建在那裡、之後被刪掉（查的是建出來的箱子，不是沒建就跳過）
    assert.ok(seen.tmpRoot.includes(bs), label);
    assert.equal(seen.removed.length, 1, `${label}：箱子要建出來再刪掉`);
    assert.ok(seen.removed[0].dir.startsWith(`${seen.tmpRoot}/`), `${label}：箱子要建在含反斜線的暫存區裡`);
    assert.equal(seen.removed[0].hadLogin, false, `${label}：登入複本還沒放進箱`);
    assert.equal(result.code, 2, label);
    assert.match(result.lines[0], /暫存區的路徑本身含反斜線/u, label);
    assert.match(result.lines[0], /拒絕啟動/u, label);
    assert.equal(seen.spawned, false, `${label}：不可啟動 agy`);
    assert.equal(seen.out, null, `${label}：不可寫出結果`);
    assert.deepEqual(seen.boxesLeft, [], `${label}：箱子要刪掉`);
    assert.ok(result.lines.every((line) => !line.includes(seen.tmpRoot)), `${label}：訊息不可帶出路徑`);
  }
  const repoInfo = repo(null, { under: `tree${bs}b` });
  assert.ok(repoInfo.dir.includes(bs), '對照：掃描樹的路徑真的含反斜線');
  const { result, seen } = await runBox({ repoInfo, agy: jsonEscaped });
  assert.equal(result.code, 2, result.lines.join('\n'));
  assert.match(result.lines[0], /掃描樹的路徑本身含反斜線/u);
  assert.match(result.lines[0], /拒絕啟動/u);
  assert.equal(seen.spawned, false, '不可啟動 agy');
  assert.equal(seen.out, null, '不可寫出結果');
  assert.deepEqual(seen.removed, [], '還沒建箱就拒絕');
  assert.ok(result.lines.every((line) => !line.includes(repoInfo.dir)), '訊息不可帶出路徑');
});
