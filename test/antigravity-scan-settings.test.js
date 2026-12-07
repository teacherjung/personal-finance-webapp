// Antigravity（agy）掃描座位的設定考題。
// 為什麼要釘：agy 沒有本專案的錢攔截器，掃描時能做什麼只靠 scanCommand 裡那份單次 --settings；
// 這份設定被改寬（多一條允許、少一條拒絕、改成自動核准）時，產生器與其他設定考題都照樣綠。
// 本檔不守的：agy 權限引擎在執行期是否真的照這份設定擋——那是 2026-12-07 的本機實測，紀錄在
// settings.json 該列的 verified 與 docs/project-collaboration.md「Antigravity 掃描（本專案）」，不是考題。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import reviewLaunch from '../tools/review-launch.js';

const settings = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url), 'utf8'));
const row = settings.reviewers.find((r) => r.participant === 'Antigravity');

/** 取出 scanCommand 裡 --settings '…' 那一段 JSON。單引號內不可再出現單引號，否則殼會拆錯。 */
function agySettings(command) {
  const m = /--settings '([^']*)'/u.exec(command);
  assert.ok(m, 'scanCommand 找不到 --settings \'…\'；查 settings.json 的 Antigravity 列');
  return JSON.parse(m[1]);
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
  assert.ok(cmd.startsWith('cd {scanTree} && agy -p "$(cat {promptFile})" --model {model} --effort {effort} '), cmd);
  assert.ok(cmd.endsWith(' --output-format text < /dev/null > {outFile}'), '結果檔只收最終回覆的純文字，--scan-post 才讀得到第一行標頭');
  assert.match(cmd, / --disable-slash-commands /u);
  assert.match(cmd, / --print-timeout \d+s /u);
  // 這幾個旗標任何一個出現，權限設定就會被跳過、放寬或換到別的執行環境
  assert.doesNotMatch(cmd, /--dangerously-skip-permissions|--mode\b|--sandbox\b|--remote-agent|--remote-control|--continue|--conversation|--resume|--add-dir|--agent\b|--prompt-interactive|(?:^|\s)-[cir]\s/u);
});

test('Antigravity 單次權限設定：預設模式、允許清單逐字釘住、關鍵拒絕都在', () => {
  const s = agySettings(row.scanCommand);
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
  assert.deepEqual(s.permissions.allow, [
    'read_file({scanTree})',
    'command(git diff)', 'command(git log)', 'command(git show)', 'command(git status)',
    'command(git ls-files)', 'command(git grep)', 'command(git blame)', 'command(git rev-parse)',
    'command(node --test)',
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
    // 2026-12-07 試跑時模型自己用過 node -e；列進拒絕是讓它收到錯誤後繼續掃，
    // 不列的話 print 模式碰到沒登記的動作會整輪結束、回覆為空
    'command(node -e)', 'command(node --eval)', 'command(python3)', 'command(sed)', 'command(find)',
    'command(gh)', 'command(curl)', 'command(wget)', 'command(npm)', 'command(npx)',
    'command(env)', 'command(printenv)',
  ]) assert.ok(deny.has(must), `拒絕清單缺 ${must}`);
  // 拒絕勝過允許：兩張清單重疊的那一條等於沒允許，代表清單寫錯了
  for (const a of s.permissions.allow) assert.ok(!deny.has(a), `${a} 同時在允許與拒絕清單`);
});

test('Antigravity 正式複審樣板只印拒絕訊息、不啟動任何 AI', () => {
  assert.doesNotMatch(row.command, /\bagy\b/u, '本人只授權掃描；複審樣板不可起 agy');
  const filled = row.command.replace(/\{(\w+)\}/gu, (_, k) => ({ model: 'gemini-4-neon-xhigh', effort: 'xhigh', reviewTree: '/nonexistent/review-tree' })[k]);
  const r = spawnSync('/bin/sh', ['-c', filled], { encoding: 'utf8' });
  assert.equal(r.status, 2, `複審樣板應退 2：${r.stderr}`);
  assert.match(r.stderr, /只登記為掃描者/u);
  assert.equal(r.stdout, '');
});
