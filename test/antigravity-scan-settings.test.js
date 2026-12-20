// Antigravity（agy）那一列的設定考題：掃描走隔離箱（本人 2026-12-09 選 a，套件 #141 留言 7554390476、7557009198），
// 複審用 agy 自帶的沙箱（本人 2026-12-18），用 --reviewer Antigravity 指名。
// 為什麼要釘：掃描指令要是改回直接起 agy、不經 --agy-exec，產生器與其他設定考題都照樣綠，隔離箱卻整個不見；
// 複審那一行少了沙箱、放行多一條、拒絕少一條，也沒有別的考題會紅；版本改了卻沒記實測，放行範圍就對著沒量過的版本。
// 本檔不守的：隔離箱本身的行為由共用檔 tests/agy-box.test.js 守；agy 在執行期是否照設定擋、網路搜尋，
// 是實測與已登記的限制，記在 settings.json 的 reviewers「Antigravity」列 verified／promptOnly，不是考題。
// ⚠️ 安全宣告（AGENTS 鐵則 11）：複審那一行的考題會 `git init` 兩個暫存倉庫（在 os.tmpdir() 底下、跑完刪掉），環境從零組，
//    只給 PATH 與暫存的 HOME，不是 process.env 扣掉幾個；不碰任何真倉庫、不讀家目錄設定。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import reviewLaunch from '../tools/review-launch.js';
import preflight from '../tools/preflight.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const settings = JSON.parse(fs.readFileSync(path.join(ROOT, 'settings.json'), 'utf8'));
const row = (settings.reviewers || []).find((r) => r && r.participant === 'Antigravity');
const AGY_VERSION = (/--agy-version (\d+\.\d+\.\d+)/u.exec((row && row.scanCommand) || '') || [])[1];

/** 用正式的 substitute 與 splitCommandArgs 填好、拆好 Antigravity 那一列的掃描指令（跟 --scan --run 走的同一條路）。 */
function filledArgv() {
  const tokens = { model: 'gemini-4-neon-xhigh', effort: 'xhigh', scanTree: '/tmp/scan-tree', promptFile: '/tmp/scan/prompt.md', outFile: '/tmp/scan/output.log', change: '1', project: 'owner/repo' };
  return reviewLaunch.splitCommandArgs(reviewLaunch.substitute(row.scanCommand, tokens, '考題用的掃描指令').text, '考題用的掃描指令');
}

test('Antigravity 那一列：登記、來源字串、--scanner 指名時解得出它自己那一份；Grok 已退役、指名就拒', () => {
  assert.ok(row, 'settings.json 的 reviewers 缺 Antigravity 列');
  const who = settings.participants.find((p) => p.id === 'Antigravity');
  assert.ok(who && who.account === 'teacherjung', 'participants 要登記 Antigravity 與貼文帳號');
  assert.ok(settings.sources.some((s) => s.string === 'Antigravity CLI'), 'sources 要登記「Antigravity CLI」，標頭的來源字串才認得');
  assert.equal(row.source, 'Antigravity CLI');
  assert.deepEqual(reviewLaunch.templateProblems(settings), []);

  const usable = settings.participants.map((p) => p.id);
  assert.equal(reviewLaunch.resolveScannerSpec(settings, undefined, usable).scanner, 'Antigravity', '不帶 --scanner 用預設那一位');
  const spec = reviewLaunch.resolveScannerSpec(settings, 'Antigravity', usable);
  // gemini-4-neon-xhigh 配 --effort max 時 agy 直接報錯退出（2026-12-07 實測），所以最高推理登記 xhigh
  assert.deepEqual([spec.scanner, spec.origin, spec.strongest, spec.maxEffort, spec.source, spec.command],
    ['Antigravity', 'scanner', 'gemini-4-neon-xhigh', 'xhigh', 'Antigravity CLI', row.scanCommand]);
  // 人讀的設定頁也要看得到它怎麼起掃描（tools/build-settings.js 另印的那一張）：改由別人當預設掃描者時只剩這一處
  assert.match(fs.readFileSync(path.join(ROOT, 'PROJECT-SETTINGS.md'), 'utf8'), /它當掃描者時的啟動指令樣板[^\n]*\n\|---\|---\|\n(?:\|[^\n]*\n)*\| Antigravity \| node tools/u);
  // Grok 座位 2026-12-16 起退役、2026-12-17 拆掉 reviewers 那一列（停損線配套②）：--scanner Grok 要明確被拒
  assert.throws(() => reviewLaunch.resolveScannerSpec(settings, 'Grok', usable), /--scanner 給的「Grok」是已退役的 Grok 座位/u);
});

test('Antigravity 掃描指令：經 --agy-exec 隔離箱起；填好、拆好之後執行器的參數解析收得下', () => {
  const argv = filledArgv();
  assert.deepEqual(argv.slice(0, 3), ['node', 'tools/review-launch.js', '--agy-exec'], '掃描指令要經 --agy-exec 隔離箱');
  const parsed = reviewLaunch.parseAgyExecArgs(argv.slice(3));
  assert.equal(parsed.error, undefined, parsed.error);
  assert.equal(parsed.mode, 'scan');
  assert.equal(parsed.cwd, '/tmp/scan-tree');
  assert.equal(parsed.model, 'gemini-4-neon-xhigh');
  assert.equal(parsed.effort, 'xhigh');
  // 直接起 agy、或在指令列帶權限設定與跳過權限的旗標，都會繞過箱子
  assert.doesNotMatch(row.scanCommand, /(?:^|[\s;&|(])agy(?:\s|$)|--settings|--dangerously-skip-permissions|--sandbox|--add-dir/u);
});

test('--agy-version 跟 Antigravity 列 verified 記的實測版本一致', () => {
  const { agyVersion } = reviewLaunch.parseAgyExecArgs(filledArgv().slice(3));
  assert.match(agyVersion, /^\d+\.\d+\.\d+$/u);
  assert.ok(row.verified.includes(`agy ${agyVersion}（`), '改了 --agy-version，就要在 Antigravity 列的 verified 記下那一版的實測');
  assert.ok(row.command.includes(` AGY_PIN="$HOME/.local/share/ai-collab-kit/agy-pinned/${agyVersion}" `), '複審那一行用的凍結副本要跟掃描同一版：升級時兩條指令一起改');
});

/**
 * 把 Antigravity 複審那一行填好，交給正式執行入口 defaultRunExec 跑（不連外、不碰真的 agy）。
 * 家目錄換成暫存的，凍結資料夾裡放一支假 agy，PATH 後面另有一支同版的日常 agy：查版本跑 ver；真的起跑就記下在哪裡、
 * 跑的是哪一支、收到什麼 --settings，印 say、退 rc。審查樹與突變副本預設都是真的 git 倉庫；git 只列其中一個＝另一個是普通資料夾。
 */
function runReview({ ver, rc = 0, pinned = 0o755, say, git = ['tree', 'mutation'] }) {
  const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ack-agy-command-')));
  const before = { HOME: process.env.HOME, PATH: process.env.PATH };
  const at = (name) => path.join(box, name);
  const bin = path.join(box, '.local', 'share', 'ai-collab-kit', 'agy-pinned', AGY_VERSION, 'agy');
  const daily = path.join(box, 'daily', 'agy');
  try {
    for (const d of [path.dirname(bin), path.dirname(daily), at('tree'), at('mutation')]) fs.mkdirSync(d, { recursive: true });
    for (const d of git) assert.equal(spawnSync('git', ['init', '-q', at(d)], { env: { PATH: before.PATH ?? '', HOME: box } }).status, 0);
    fs.writeFileSync(at('prompt.md'), '提示');
    fs.writeFileSync(at('say.txt'), say);
    const fake = `#!/bin/sh\nif [ "$1" = --version ]; then ${ver}; exit; fi\n{ pwd; echo "$0"; } > '${at('started')}'\nwhile [ $# -gt 0 ]; do if [ "$1" = --settings ]; then printf %s "$2" > '${at('settings.json')}'; fi; shift; done\ncat '${at('say.txt')}'\nexit ${rc}\n`;
    if (pinned !== null) fs.writeFileSync(bin, fake, { mode: pinned });
    fs.writeFileSync(daily, fake, { mode: 0o755 });
    const tokens = { model: row.strongest, effort: row.maxEffort, reviewTree: at('tree'), mutationCopy: at('mutation'), promptFile: at('prompt.md'), outFile: at('output.log'), change: '1', project: 'owner/repo' };
    Object.assign(process.env, { HOME: box, PATH: `${path.dirname(daily)}:${before.PATH}` });
    let error = '';
    try { reviewLaunch.defaultRunExec(reviewLaunch.substitute(row.command, tokens, '考題用的複審指令').text, { record: { root: ROOT } }); } catch (e) { error = e.message; }
    const read = (name) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), 'utf8') : null);
    return { error, started: read('started'), out: read('output.log'), settings: read('settings.json'), box, frozen: `${at('tree')}\n${bin}\n` };
  } finally {
    Object.assign(process.env, before);
    fs.rmSync(box, { recursive: true, force: true });
  }
}
const VERDICT = '🤖 Antigravity｜來源：Antigravity CLI｜審 `abc1234`｜r1｜結論：通過\n內文\n未貼\n';
const SAME = `echo ${AGY_VERSION}`;

test('Antigravity 複審那一行穿過正式執行入口實跑（假的 agy，不連外）：凍結副本不在、版本查不到或不對就不起跑，agy 失敗整行失敗又不留結論檔（套件 #175 r1、r2、掃描）', () => {
  for (const verdict of [VERDICT, VERDICT.replace(/^(.*)\n/u, '**$1**\n')]) {
    const ok = runReview({ ver: SAME, say: `啟動雜訊\n${verdict}` });
    assert.deepEqual([ok.error, ok.started, ok.out], ['', ok.frozen, verdict], '版本對、agy 正常結束：在審查樹起跑凍結的那一支，標頭前的雜訊去掉（標頭加粗也認得，跟結論閘一致）');
  }
  const failed = runReview({ ver: SAME, say: VERDICT, rc: 7 });
  assert.match(failed.error, /啟動指令退 7/u, 'agy 中途失敗，就算已經印出一份像樣的結論，整行也要失敗');
  assert.deepEqual([failed.started, failed.out], [failed.frozen, null], '失敗的場次不能留下結論檔');
  for (const [name, why, opts] of [
    ['凍結副本不在、PATH 後面有同版的日常 agy', /凍結的agy版本不對：查詢失敗/u, { ver: SAME, pinned: null }],
    ['凍結副本不能執行、PATH 後面有同版的日常 agy', /凍結的agy版本不對：查詢失敗/u, { ver: SAME, pinned: 0o644 }],
    ['別的版本', /凍結的agy版本不對：9\.9\.9/u, { ver: 'echo 9.9.9' }],
    ['查詢失敗、沒印東西', /凍結的agy版本不對：查詢失敗/u, { ver: 'exit 7' }],
    ['查詢成功、沒印東西', /凍結的agy版本不對：/u, { ver: ':' }],
    ['印對了但查詢失敗', /凍結的agy版本不對：查詢失敗/u, { ver: `${SAME}; exit 3` }],
    ['只有開頭像', /凍結的agy版本不對：/u, { ver: `${SAME}0` }],
    ['前面多印一行', /凍結的agy版本不對：/u, { ver: `echo 更新中; ${SAME}` }],
    ['後面多印一行', /凍結的agy版本不對：有新版/u, { ver: `${SAME}; echo 有新版` }],
    // 兩個 git 目錄各自查不到：不停的話，放行清單會多出空的路徑
    ['只有主倉庫的 git 目錄查不到', /查不到主倉庫的git目錄/u, { ver: SAME, git: ['mutation'] }],
    ['只有突變副本的 git 目錄查不到', /查不到突變副本的git目錄/u, { ver: SAME, git: ['tree'] }],
  ]) {
    const r = runReview({ say: VERDICT, ...opts });
    assert.match(r.error, why, `${name}：要說出為什麼停`);
    assert.deepEqual([r.started, r.out], [null, null], `${name}：不能起跑`);
  }
});

test('Antigravity 正式複審：用 agy 自帶的沙箱、關掉自動模式、放行與拒絕清單逐項釘死（核的是殼展開之後 agy 真的收到的那一份）', () => {
  const cmd = row.command;
  assert.equal(reviewLaunch.isScanOnlyReviewer(settings, row), false);
  assert.ok(cmd.startsWith('cd {reviewTree} && '), '先切到審查樹');
  for (const part of [' && env agy -p ', ' --sandbox ', ' --no-server ', ' --add-dir {mutationCopy} ', ' < /dev/null > {outFile}.raw && ']) assert.ok(cmd.includes(part), `複審指令要帶「${part}」`);
  assert.doesNotMatch(cmd, /--dangerously-skip-permissions/u);
  const got = runReview({ ver: SAME, say: VERDICT });
  const st = JSON.parse(got.settings);
  const [tree, copy] = ['tree', 'mutation'].map((d) => path.join(got.box, d));
  // agentMode 留空＝關掉自動模式：留著預設值，模型自己要求跳出沙箱的指令會被自動放行（2026-12-18 實測）
  assert.deepEqual([st.agentMode, st.enableTerminalSandbox, st.allowNonWorkspaceAccess, st.toolPermission, st.trustedWorkspaces], ['', true, false, 'proceed-in-sandbox', [tree, copy]]);
  assert.deepEqual(st.permissions.allow, [`read_file(${tree})`, `read_file(${copy})`, `read_file(${tree}/.git)`, `write_file(${copy})`, `write_file(${copy}/.git)`,
    ...['pr view', 'pr diff', 'pr checks', 'run view', 'run list'].map((c) => `command(gh ${c})`)], '放行清單：寫只有突變副本與它的 git 目錄，沙箱外只有五條 gh 唯讀查詢');
  assert.deepEqual(st.permissions.deny, [`write_file(${tree})`, `read_file(${got.box}/Library)`, `read_file(${got.box}/.gemini)`, 'mcp(*)', 'execute_url(*)', 'read_url(*)',
    ...['gh pr comment', 'gh pr review', 'gh pr edit', 'gh pr ready', 'gh pr close', 'gh pr merge', 'gh api', 'git commit', 'git push'].map((c) => `command(${c})`)], '拒絕清單：連接器工具一律拒（禁區第二層）、不准自己貼留言或合併');
});

test('開工體檢用本專案的真設定：Antigravity 座位認得隔離箱、查專用登入', () => {
  const { checkSeats } = preflight;
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ack-agy-preflight-home-')));
  try {
    const agyVersion = /--agy-version (\d+\.\d+\.\d+)/u.exec(row.scanCommand)[1];
    const agyBin = reviewLaunch.agyPinnedBin(agyVersion, home);
    const loginFile = path.join(home, reviewLaunch.AGY_LOGIN_HOME_REL, reviewLaunch.AGY_TOKEN_REL);
    fs.mkdirSync(path.dirname(agyBin), { recursive: true });
    fs.writeFileSync(agyBin, '#!/bin/sh\nexit 9\n', { mode: 0o755 });
    // 複審那一行寫的是 agy（前面把凍結副本排進 PATH）：體檢不解讀 PATH，找的是日常那一支
    const daily = path.join(home, '.local', 'bin', 'agy');
    fs.mkdirSync(path.dirname(daily), { recursive: true });
    fs.writeFileSync(daily, '#!/bin/sh\nexit 9\n', { mode: 0o755 });
    const seatOf = (res) => res.seats.find((x) => x.participant === 'Antigravity');
    const opts = { env: { PATH: '/usr/bin:/bin' }, homedir: home };
    // 登入還沒做：體檢要點名缺的是箱子專用登入
    const before = checkSeats(settings, opts);
    assert.equal(seatOf(before).ok, false);
    assert.match(before.lines.join('\n'), /Antigravity[^\n]*找不到 Antigravity 箱子專用登入/u);
    fs.mkdirSync(path.dirname(loginFile), { recursive: true });
    fs.writeFileSync(loginFile, 'synthetic', { mode: 0o600 });
    const after = checkSeats(settings, opts);
    assert.equal(seatOf(after).ok, true);
    assert.equal(seatOf(after).binPath, `${daily}、${agyBin}`, '掃描查的是隔離執行器會起的那一支 agy（登記那一版的凍結副本）');
    assert.match(after.lines.join('\n'), /Antigravity[^\n]*箱子專用登入就緒/u);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('預設掃描者換成 Codex、停掃（記憶體裡改真設定、不寫檔）：換過去之後指名 Antigravity，解出來的跟它當預設時同一份、設定檢查沒有問題；停掃後指名也拒絕（FIN-076）', () => {
  const usable = settings.participants.map((p) => p.id);
  const byDefault = reviewLaunch.resolveScannerSpec(settings, undefined, usable);
  const codex = settings.reviewers.find((r) => r.participant === 'Codex');
  const swapped = { ...settings, scanner: { ...settings.scanner, participant: 'Codex', source: codex.source, strongest: codex.strongest, maxEffort: codex.maxEffort, command: codex.scanCommand } };
  assert.deepEqual(reviewLaunch.templateProblems(swapped), []);
  assert.equal(reviewLaunch.resolveScannerSpec(swapped, undefined, usable).scanner, 'Codex');
  const named = reviewLaunch.resolveScannerSpec(swapped, 'Antigravity', usable);
  assert.equal(named.origin, 'reviewers', '不是預設掃描者時，用它自己那一列的那一份');
  assert.deepEqual({ ...named, origin: '' }, { ...byDefault, origin: '' });
  // 兩種停掃寫法（scanner.tool 或 scanner.participant 填「無」）：指名 Antigravity 都拒絕（套件 #149 r1 R1）
  const stopForms = {
    'tool 填「無」': { ...settings.scanner, tool: '無' },
    'participant 填「無」': { participant: '無', tool: '未設定', strongest: '未設定', maxEffort: '未設定', source: '未設定', command: '未設定' },
  };
  for (const [form, scanner] of Object.entries(stopForms)) {
    const stopped = { ...settings, scanner };
    assert.deepEqual(reviewLaunch.templateProblems(stopped), [], form);
    assert.throws(() => reviewLaunch.resolveScannerSpec(stopped, 'Antigravity', usable), /本專案沒有設定掃描者/u, `停掃（${form}）後指名 Antigravity 照舊拒絕`);
  }
});
