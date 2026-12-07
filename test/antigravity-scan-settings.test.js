// Antigravity（agy）掃描座位的設定考題。
// 為什麼要釘：agy 不經本專案的錢攔截器，掃描時的權限由 scanCommand 帶的單次 --settings 決定；
// 這份設定被改寬（多一條允許、少一條關鍵拒絕、改成自動核准、再追加一份 --settings）時，產生器與其他設定考題都照樣綠。
// 本檔不守的：agy 權限引擎在執行期是否真的照這份設定擋，以及單次設定管不到的部分（網路搜尋、本機整機允許規則）——
// 那些是 2026-12-07 的本機實測與已登記的限制，紀錄在 settings.json 該列的 verified 與
// docs/project-collaboration.md「Antigravity 掃描（本專案）」，不是考題。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import reviewLaunch from '../tools/review-launch.js';

const settings = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url), 'utf8'));
const row = settings.reviewers.find((r) => r.participant === 'Antigravity');

// 有值的旗標與不帶值的旗標；agy 收到的旗標序列必須逐一等於 EXPECTED_FLAGS。
const VALUE_FLAGS = new Set(['-p', '--model', '--effort', '--print-timeout', '--settings', '--output-format']);
const EXPECTED_FLAGS = ['-p', '--model', '--effort', '--disable-slash-commands', '--print-timeout', '--settings', '--output-format'];

/**
 * 用正式的 substitute 填好 scanCommand，交給 /bin/sh 跑，PATH 最前面放一支假 agy 記下它實際收到的 argv 與工作目錄。
 * 為什麼不從字串裡用正規式抓 --settings：agy 碰到兩份 --settings 時採用最後一份（Codex #757 r1 實測），
 * 字串比對只看得到第一份；從殼展開後的 argv 核才是 agy 真正讀到的那一份。
 * 環境從零組（只給 PATH／HOME），假 agy 不呼叫任何 AI、不連網。
 * prompt：提示檔內容；null＝不建提示檔。回傳殼的退出碼、假 agy 有沒有被叫起來，叫起來了才有 argv／cwd。
 */
const DEFAULT_PROMPT = '假的掃描提示：第一行\n第二行含 \'單引號\' 與 "雙引號" 與 $HOME';
function runWithFakeAgy(command, { prompt = DEFAULT_PROMPT } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'agy-argv-'));
  try {
    const bin = path.join(root, 'bin');
    const scanTree = path.join(root, 'tree');
    mkdirSync(bin);
    mkdirSync(scanTree);
    const dump = path.join(root, 'dump.cjs');
    writeFileSync(dump, 'process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));\n');
    const fake = path.join(bin, 'agy');
    const ranMarker = path.join(root, 'agy-ran');
    writeFileSync(fake, `#!/bin/sh\necho ran >> '${ranMarker}'\nexec '${process.execPath}' '${dump}' "$@"\n`);
    chmodSync(fake, 0o755);
    const promptFile = path.join(root, 'prompt.md');
    if (prompt !== null) writeFileSync(promptFile, prompt);
    const outFile = path.join(root, 'output.log');
    const tokens = { model: 'gemini-4-neon-xhigh', effort: 'xhigh', scanTree, promptFile, outFile, change: '1', project: 'owner/repo' };
    const filled = reviewLaunch.substitute(command, tokens, '考題用的掃描指令').text;
    const r = spawnSync('/bin/sh', ['-c', filled], { cwd: root, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: root }, encoding: 'utf8' });
    const agyRan = existsSync(ranMarker);
    const seen = agyRan ? JSON.parse(readFileSync(outFile, 'utf8')) : {};
    // scanTree＝填進樣板的原值（讀檔允許規則裡應該出現的就是它）；realTree＝解開符號連結後的實際位置，用來核工作目錄
    return { ...seen, status: r.status, stderr: r.stderr, agyRan, prompt, scanTree, realTree: realpathSync(scanTree) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** 把 argv 拆成旗標序列與各旗標的值；認不得的旗標、或旗標混著值（--x=y）都原樣當成旗標，讓序列比對轉紅。 */
function parseAgyArgv(argv) {
  const flags = [];
  const values = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    flags.push(a);
    if (VALUE_FLAGS.has(a)) {
      (values[a] ||= []).push(argv[i + 1]);
      i += 1;
    }
  }
  return { flags, values };
}

let cached;
/** scanCommand 經殼展開後 agy 收到的 argv（整檔共用一次）。 */
function agyCall() {
  if (!cached) {
    const r = runWithFakeAgy(row.scanCommand);
    assert.equal(r.status, 0, `掃描指令在殼裡沒跑完：${r.stderr}`);
    assert.ok(r.agyRan, '假 agy 要被叫起來');
    cached = r;
  }
  return cached;
}

/** agy 實際收到的那一份 --settings；旗標序列先核過，所以一定只有一份。 */
function agySettings() {
  const { flags, values } = parseAgyArgv(agyCall().argv);
  assert.deepEqual(flags, EXPECTED_FLAGS, '旗標序列不對：多一個、少一個、重複（例如第二份 --settings）或寫成 --x=y 都會讓 agy 讀到的設定跟這裡核的不同');
  assert.equal(values['--settings'].length, 1);
  return JSON.parse(values['--settings'][0]);
}

test('Antigravity 掃描座位：登記、來源字串與產生器解析', () => {
  assert.ok(row, 'settings.json 的 reviewers 缺 Antigravity 列');
  const who = settings.participants.find((p) => p.id === 'Antigravity');
  assert.ok(who && who.account === 'teacherjung', 'participants 要登記 Antigravity 與貼文帳號');
  assert.ok(settings.sources.some((s) => s.string === 'Antigravity CLI'), 'sources 要登記「Antigravity CLI」，掃描標頭的來源字串才認得');
  assert.equal(row.source, 'Antigravity CLI');
  assert.deepEqual(reviewLaunch.templateProblems(settings), []);

  const usable = settings.participants.map((p) => p.id);
  const spec = reviewLaunch.resolveScannerSpec(settings, 'Antigravity', usable);
  assert.equal(spec.scanner, 'Antigravity');
  assert.equal(spec.origin, 'reviewers');
  assert.equal(spec.strongest, 'gemini-4-neon-xhigh');
  // gemini-4-neon-xhigh 配 --effort max 時 agy 直接報錯退出（2026-12-07 實測），所以最高推理登記 xhigh
  assert.equal(spec.maxEffort, 'xhigh');
  assert.equal(spec.command, row.scanCommand, '產生器要用登記的 scanCommand，不可由複審樣板推導');
  // 預設掃描者不因這一列改變：只有帶 --scanner Antigravity 才會用到它
  assert.equal(reviewLaunch.resolveScannerSpec(settings, undefined, usable).scanner, settings.scanner.participant);
});

test('Antigravity 掃描指令：只在掃描樹起、不帶自動核准、輸出整份寫進結果檔', () => {
  const cmd = row.scanCommand;
  assert.ok(cmd.startsWith('cd {scanTree} && prompt="$(cat {promptFile})" && [ -n "$prompt" ] && agy -p "$prompt$(printf '), cmd);
  assert.ok(cmd.includes('" --model {model} --effort {effort} '), cmd);
  assert.ok(cmd.endsWith(' --output-format text < /dev/null > {outFile}'), '結果檔只收最終回覆的純文字，--scan-post 才讀得到第一行標頭');
  assert.match(cmd, / --disable-slash-commands /u);
  assert.match(cmd, / --print-timeout \d+s /u);
  // 這幾個旗標任何一個出現，權限設定就會被跳過、放寬或換到別的執行環境
  assert.doesNotMatch(cmd, /--dangerously-skip-permissions|--mode\b|--sandbox\b|--remote-agent|--remote-control|--continue|--conversation|--resume|--add-dir|--agent\b|--prompt-interactive|(?:^|\s)-[cir]\s/u);
});

test('Antigravity 掃描指令經殼展開後：agy 在掃描樹起、旗標序列固定、只收到一份 --settings', () => {
  const call = agyCall();
  const { flags, values } = parseAgyArgv(call.argv);
  assert.deepEqual(flags, EXPECTED_FLAGS);
  // 假 agy 回報的工作目錄已是解開連結後的路徑；暫存資料夾此時已刪，不能再 realpath
  assert.equal(call.cwd, call.realTree, 'agy 要在掃描樹裡起');
  assert.equal(values['-p'].length, 1);
  assert.ok(values['-p'][0].startsWith(call.prompt + '\n\n'), '提示要整份原樣送進 -p，不被殼拆開或展開；座位說明只能接在提示後面');
  assert.deepEqual(values['--model'], ['gemini-4-neon-xhigh']);
  assert.deepEqual(values['--effort'], ['xhigh']);
  assert.deepEqual(values['--output-format'], ['text']);
  assert.match(values['--print-timeout'][0], /^\d+s$/u);
});

// 為什麼要先讀進變數再判空：座位說明接在提示後面，要是照舊寫成「$(cat 提示檔; printf 說明)」，提示檔讀不到時
// cat 失敗、printf 照跑，agy 會只帶著座位說明開跑一整輪，到 --scan-post 才因沒有標頭被拒收（#761 掃描）。
test('Antigravity 掃描指令：提示檔讀不到或是空的，殼在叫 agy 之前就停、退非零', () => {
  for (const [label, prompt] of [['提示檔不存在', null], ['提示檔是空的', '']]) {
    const r = runWithFakeAgy(row.scanCommand, { prompt });
    assert.notEqual(r.status, 0, `${label}：掃描指令要退非零`);
    assert.equal(r.agyRan, false, `${label}：假 agy 不該被叫起來`);
  }
});

test('Antigravity 單次權限設定：預設模式、允許清單逐字釘住、關鍵拒絕都在', () => {
  const s = agySettings();
  // 只准這五個鍵：多一個鍵就可能換掉模式或權限層級，要當成設計變更來審
  assert.deepEqual(Object.keys(s).sort(), ['agentMode', 'allowNonWorkspaceAccess', 'enableTerminalSandbox', 'permissions', 'toolPermission']);
  // agentMode 空字串＝Default：Auto 模式會自動讀寫工作區以外（agy changelog），print 模式下改由允許清單決定
  assert.equal(s.agentMode, '');
  // strict 會讓允許清單對讀檔失效（2026-12-07 實測連掃描樹都讀不到），所以用 request-review
  assert.equal(s.toolPermission, 'request-review');
  assert.equal(s.allowNonWorkspaceAccess, false);
  assert.equal(s.enableTerminalSandbox, false);
  assert.deepEqual(Object.keys(s.permissions).sort(), ['allow', 'deny']);

  // 允許清單逐字釘住：加寬一條就要改這裡，審查才看得到。
  // 不放 sed／awk／find／sort／uniq／rg：它們能在程式內部寫檔或執行別的程式，不經殼的導向檢查。
  // 也不放 node（含 node --test：--import 能直接跑一段程式）與 git grep（-O 會起外部程式）：#757 掃描指出、改成拒絕。
  // 讀檔只准本場的掃描樹與旁邊的 deps：樣板寫 {scanTree}，正式產生器填進來的是本場那棵樹的路徑。
  // 要多一條 deps：樹裡的 node_modules 連到掃描樹外的 deps，只准掃描樹時升級套件的支一讀套件檔就被拒、整輪回覆為空（#756 兩次）。
  // 不放寬到整個掃描資料夾（{scanTree}/..）：同資料夾的 scan.json 記著本機路徑，掃描用不到（#758 掃描）。
  const tree = agyCall().scanTree;
  assert.deepEqual(s.permissions.allow, [
    `read_file(${tree})`, `read_file(${tree}/../deps)`,
    'command(git diff)', 'command(git log)', 'command(git show)', 'command(git status)',
    'command(git ls-files)', 'command(git blame)', 'command(git rev-parse)',
    'command(cat)', 'command(head)', 'command(tail)', 'command(wc)', 'command(ls)', 'command(grep)',
    'command(cut)', 'command(tr)', 'command(diff)', 'command(stat)', 'command(file)',
    'command(echo)', 'command(pwd)', 'command(cd)',
  ]);

  const deny = new Set(s.permissions.deny);
  for (const must of [
    'mcp(*)', // 錢的邊界：agy 不經本專案攔截器，連接器一律拒
    'write_file(/)', // 掃描不改檔：拒絕規則勝過允許規則
    // 本機 agy 存有整機共用的允許規則（git worktree、/usr/bin/git switch、git -C …），單次設定只能用拒絕蓋掉
    'command(git worktree)', 'command(git switch)', 'command(/usr/bin/git switch)', 'command(git -C)',
    'command(git checkout)', 'command(git commit)', 'command(git push)',
    // node 整族與 git grep 不放行（理由見上方允許清單的註解）；列進拒絕，模型收到錯誤後才會繼續掃
    'command(node)', 'command(git grep)',
    // 2026-12-07 試跑時模型自己用過 node -e；列進拒絕是讓它收到錯誤後繼續掃，
    // 不列的話 print 模式碰到沒登記的動作會整輪結束、回覆為空
    'command(node -e)', 'command(node --eval)', 'command(python3)', 'command(sed)', 'command(find)',
    'command(gh)', 'command(curl)', 'command(wget)', 'command(npm)', 'command(npx)',
    'command(env)', 'command(printenv)',
  ]) assert.ok(deny.has(must), `拒絕清單缺 ${must}`);
  // 拒絕勝過允許：兩張清單重疊的那一條等於沒允許，代表清單寫錯了
  for (const a of s.permissions.allow) assert.ok(!deny.has(a), `${a} 同時在允許與拒絕清單`);
});

/** 接在提示後面的座位說明（提示原文與它之間隔一個空行）。 */
function seatNote() {
  const call = agyCall();
  return parseAgyArgv(call.argv).values['-p'][0].slice(call.prompt.length + 2);
}

// 為什麼要接說明：agy 沒有「沒列就回錯誤」的設定，print 模式碰到兩張清單都沒列的指令會整輪結束、回覆為空
// （#760 兩次：模型用「指令 < 相對路徑」讀檔）；拒絕清單加 command(*) 會連允許的指令一起拒（2026-12-07 實測），
// 只能靠說明讓模型不去碰清單外的指令。本題只守說明的內容跟允許清單一致，不證明模型照做。
test('Antigravity 座位說明：列出的終端指令＝允許清單的指令（多列、漏列都轉紅），並要求讀檔用 cat 管線、只讀掃描樹、git 不加選項', () => {
  const note = seatNote();
  assert.match(note, /^（本座位的終端限制）/u);
  const m = note.match(/終端只准用這些指令：(.+?)；可以用管線串接/u);
  assert.ok(m, '座位說明要有「終端只准用這些指令：…；可以用管線串接」這一句');
  const listed = m[1].split(/、|，以及 /u);
  const allowed = agySettings().permissions.allow.flatMap((a) => {
    const c = a.match(/^command\((.+)\)$/u);
    return c ? [c[1]] : [];
  });
  assert.deepEqual([...listed].sort(), [...allowed].sort(), '說明列的指令要和允許清單的 command(…) 逐一相同：允許清單改了，說明要跟著改');
  assert.match(note, /「cat 檔案 \| 指令」/u);
  assert.match(note, /不要寫「指令 < 檔案」/u);
  // 另兩種同樣會讓整輪結束的寫法（#761 掃描）：讀掃描樹外的檔（例如截斷訊息指的暫存檔）、git 子指令前面加選項
  assert.match(note, /讀檔工具只能讀掃描樹裡的檔案/u);
  assert.match(note, /git 子指令前面不要加任何選項/u);
});

test('Antigravity 正式複審樣板只印拒絕訊息、不啟動任何 AI', () => {
  assert.doesNotMatch(row.command, /\bagy\b/u, '本人只授權掃描；複審樣板不可起 agy');
  const filled = row.command.replace(/\{(\w+)\}/gu, (_, k) => ({ model: 'gemini-4-neon-xhigh', effort: 'xhigh', reviewTree: '/nonexistent/review-tree' })[k]);
  const r = spawnSync('/bin/sh', ['-c', filled], { encoding: 'utf8' });
  assert.equal(r.status, 2, `複審樣板應退 2：${r.stderr}`);
  assert.match(r.stderr, /只登記為掃描者/u);
  assert.equal(r.stdout, '');
});
