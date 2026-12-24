import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import settingsBuilder from '../tools/build-settings.js';
import reviewLaunch from '../tools/review-launch.js';
import collabFields from '../tools/gates/check-collab-fields.js';
import reviewVerdicts from '../tools/gates/check-review-verdicts.js';
import pendingRulings from '../tools/pending-rulings.js';

const settings = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url), 'utf8'));

test('專案設定產出的分工為 Claude 實作、Antigravity 複審、Codex 掃描（本人 2026-12-22；Grok、Gemini 座位已退役），並保留 Claude CLI 掃描樣板', () => {
  const rendered = settingsBuilder.build(settings);
  assert.equal(rendered, readFileSync(new URL('../PROJECT-SETTINGS.md', import.meta.url), 'utf8'));
  assert.ok(rendered.includes('實作者＝Claude；複審者＝Antigravity'));
  assert.ok(rendered.includes('- 掃描者識別值：Codex；怎麼起：Codex CLI（codex exec，唯讀沙箱）'));
  // 本人 2026-12-22 指示由 Codex 掃描；唯讀沙箱、兩份逐字相同
  assert.equal(settings.scanner.participant, 'Codex');
  assert.equal(settings.scanner.source, 'codex CLI');
  assert.match(settings.scanner.command, / -s read-only -C \{scanTree\} -o \{outFile\} - < \{promptFile\}$/u);
  assert.equal(settings.reviewers.find(item => item.participant === 'Codex').scanCommand, settings.scanner.command);
  const usable = settings.participants.map(row => row.id);
  // 預設掃描者的模型與推理也要釘：改弱了，--scan 會照跑、只是掃得比較淺（RULES G1）
  const defaultScan = reviewLaunch.resolveScannerSpec(settings, undefined, usable);
  assert.deepEqual([defaultScan.scanner, defaultScan.origin, defaultScan.source, defaultScan.strongest, defaultScan.maxEffort],
    ['Codex', 'scanner', 'codex CLI', 'gpt-6-astra', 'max']);
  const codexRow = settings.reviewers.find(item => item.participant === 'Codex');
  assert.deepEqual([codexRow.source, codexRow.strongest, codexRow.maxEffort], [defaultScan.source, defaultScan.strongest, defaultScan.maxEffort], '預設掃描者要跟它自己那一列一致');
  // --scanner Claude 起的是 Claude 列的 scanCommand（Claude CLI 唯讀掃描；William 2026-11-29 指示登記的那一份）
  const spec = reviewLaunch.resolveScannerSpec(settings, 'Claude', usable);
  assert.equal(spec.scanner, 'Claude');
  assert.match(spec.command, /^cd \{scanTree\} && claude -p "\$\(cat \{promptFile\}\)" --model \{model\} --effort \{effort\} --permission-mode dontAsk --setting-sources user,project /u);
  assert.doesNotMatch(spec.command, /reviewTree|review-tree|mutationCopy|mutation-copy|--dangerously-skip-permissions/u);
  assert.ok(!Object.hasOwn(settings.scanner, 'nativeSources'));
  assert.match(settings.scanner.assignedBy, /7257511571/u);
  assert.match(settings.scanner.assignedBy, /G1/u);
  assert.match(settings.scanner.assignedBy, /額度用完/u);

  // Gemini 自己那套程式 2026-12-18 起退役（本人「一次刪掉」）；Antigravity 呼叫 Gemini 4 Neon 的掃描不受影響
  assert.throws(() => reviewLaunch.resolveScannerSpec(settings, 'Gemini', usable), /--scanner 給的「Gemini」既不是專案設定的預設掃描者，也不在 reviewers 清單裡/u);
});

test('專案停用掃描設定讓掃描啟動入口在外部命令前拒絕', () => {
  let calls = 0;
  const disabled = structuredClone(settings); disabled.scanner.participant = '無'; disabled.scanner.tool = '無';
  const result = reviewLaunch.main(['--scan', '17'], { settings: disabled, platform: { ask: () => { calls++; throw Error('UNEXPECTED_SCAN'); } } });
  assert.equal(result.code, 2);
  assert.deepEqual(result.lines, ['送審產生器：本專案沒有設定掃描者（PR說明的「### 複審後掃」下寫「未執行：本專案無掃描者」）——沒有產生。']);
  assert.equal(calls, 0);
});


test('Gemini 座位已退役、官方 Claude／Codex CLI 設定符合契約', () => {
  assert.equal(settings.reviewers.find(item => item.participant === 'Gemini'), undefined, 'Gemini 座位已退役');
  assert.ok(settings.participants.some(item => item.id === 'Gemini'), '參與者留著，只為認歷史留言');
  assert.ok(settings.sources.some(item => item.string === 'Gemini CLI'), '來源字串留著，只為認歷史留言');
  // 指名 Gemini 複審：reviewers 沒有它那一列，送審產生器開樹、問平台之前就拒絕（附則「Gemini 自己那套程式（已刪）」寫的「會被拒」）
  const dir = mkdtempSync(path.join(tmpdir(), 'gemini-review-refuse-'));
  try {
    const asked = [];
    assert.throws(
      () => reviewLaunch.launch('1', 'Gemini', { settings, dir, platform: { ask: (op) => { asked.push(op); throw new Error('不該問平台'); } } }),
      (e) => e instanceof reviewLaunch.LaunchError && /reviewers 沒有「Gemini」那一列/u.test(e.message),
    );
    assert.deepEqual(asked, [], '拒絕要在問平台之前');
    assert.deepEqual(readdirSync(dir), [], '拒絕要在開任何樹、寫任何檔之前');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const claude = settings.reviewers.find(item => item.participant === 'Claude');
  assert.equal(claude.strongest, 'claude-opus-5-5');
  assert.equal(claude.second, 'claude-fable-5-1');
  assert.equal(claude.maxEffort, 'max');
  assert.equal(claude.autoMode, 'Ultracode');
  assert.equal(claude.source, 'Claude CLI');
  assert.doesNotMatch(claude.command, /--dangerously-skip-permissions/u);
  assert.doesNotMatch(claude.scanCommand, /--dangerously-skip-permissions|reviewTree|mutationCopy/u);
  // 兩份清單拆開逐項釘：放行少一項、拒絕少一項都要紅（#789 r1 與掃描第 1、3 條）。結論與掃描回覆都由外殼代貼，貼留言只准出現在拒絕清單
  const lists = (cmd) => {
    const m = /--allowedTools '([^']*)' --disallowedTools '([^']*)'/u.exec(cmd);
    assert.ok(m, '讀不到兩份清單');
    return { allow: m[1].split(','), deny: m[2].split(',') };
  };
  const DENY_COMMON = ['Bash(gh pr comment *)', 'Bash(gh pr merge *)', 'Bash(gh pr edit *)', 'Bash(gh pr close *)', 'Bash(gh pr review *)', 'Bash(gh pr ready *)', 'Bash(git push *)', 'Bash(git commit *)', 'Bash(git checkout *)', 'Bash(git switch *)', 'Bash(git stash *)', 'Bash(git worktree *)', 'Bash(git fetch *)', 'Bash(npm install *)', 'Bash(npm ci *)', 'Bash(npx *)', 'Bash(node -e *)'];
  const READS = ['Bash(gh pr view *)', 'Bash(gh pr diff *)', 'Bash(gh pr checks *)', 'Bash(gh run view *)', 'Bash(gh run list *)'];
  assert.deepEqual(lists(claude.command), {
    allow: ['Read', 'Grep', 'Glob', 'Bash(node --test *)', 'Bash(npm --prefix {mutationCopy} test *)', 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git show *)', 'Bash(git rev-parse HEAD)', 'Bash(git -C {mutationCopy} rev-parse HEAD)', 'Bash(git -C {mutationCopy} status --porcelain)', 'Bash(git -C {mutationCopy} diff *)', 'Bash(git -C {mutationCopy} checkout -- *)', ...READS, 'Edit(/{mutationCopy}/**)'],
    deny: ['Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Workflow', 'Edit(/{reviewTree}/**)', ...DENY_COMMON],
  });
  assert.deepEqual(lists(claude.scanCommand), {
    allow: ['Read', 'Grep', 'Glob', 'Bash(node --test *)', 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git show *)', 'Bash(git rev-parse HEAD)', ...READS, 'Workflow'],
    deny: ['Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Edit(/{scanTree}/**)', ...DENY_COMMON],
  });
  assert.deepEqual(reviewLaunch.templateProblems(settings), []);
  const { text: claudeCmd } = reviewLaunch.substitute(claude.command, {
    model: claude.strongest,
    effort: claude.maxEffort,
    reviewTree: '/synthetic/review',
    mutationCopy: '/synthetic/mutation',
    promptFile: '/synthetic/prompt.md',
    outFile: '/synthetic/output.log',
    change: '752',
    project: 'teacherjung/personal-finance-webapp',
  }, 'Claude 合成命令');
  assert.match(
    claudeCmd,
    /^cd \/synthetic\/review && claude -p "\$\(cat \/synthetic\/prompt\.md\)" --model claude-opus-5-5 --effort max --permission-mode dontAsk --setting-sources user,project --add-dir \/synthetic\/mutation /u,
    'Claude 複審命令須固定以官方 claude -p 與 claude-opus-5-5／max 啟動；查 settings.json，重跑 node --test test/project-collaboration-settings.test.js',
  );
  const { text: claudeScanCmd } = reviewLaunch.substitute(claude.scanCommand, {
    model: claude.strongest,
    effort: claude.maxEffort,
    scanTree: '/synthetic/scan',
    promptFile: '/synthetic/scan-prompt.md',
    outFile: '/synthetic/scan-output.log',
    change: '752',
    project: 'teacherjung/personal-finance-webapp',
  }, 'Claude 掃描合成命令');
  assert.match(
    claudeScanCmd,
    /^cd \/synthetic\/scan && claude -p "\$\(cat \/synthetic\/scan-prompt\.md\)" --model claude-opus-5-5 --effort max --permission-mode dontAsk --setting-sources user,project --allowedTools '/u,
    'Claude 掃描命令須固定以官方 claude -p 唯讀模式啟動；查 settings.json，重跑 node --test test/project-collaboration-settings.test.js',
  );
  assert.match(claude.verified, /claude-opus-5-5/u);
  assert.doesNotMatch(claude.launch, /claude-review\.js|claude-sandbox\.sb/u);
  assert.doesNotMatch(claude.verified, /claude-review\.js|claude-sandbox\.sb/u);

  const codex = settings.reviewers.find(item => item.participant === 'Codex');
  assert.equal(codex.strongest, 'gpt-6-astra');
  assert.equal(codex.second, 'gpt-6.1-sol');
  assert.equal(codex.maxEffort, 'max');
  const { text: codexCmd } = reviewLaunch.substitute(codex.command, {
    model: codex.strongest,
    effort: codex.maxEffort,
    reviewTree: '/synthetic/review',
    outFile: '/synthetic/output.log',
    promptFile: '/synthetic/prompt.md',
  }, 'Codex 合成命令');
  assert.equal(
    codexCmd,
    'codex exec -m gpt-6-astra -c model_reasoning_effort=\'"max"\' -c approval_policy=\'"never"\' -s workspace-write -c sandbox_workspace_write.network_access=true -C /synthetic/review -o /synthetic/output.log - < /synthetic/prompt.md',
    'Codex 複審命令須固定帶 gpt-6-astra／max 與 -o {outFile}；查 settings.json，重跑 node --test test/project-collaboration-settings.test.js',
  );

  // Grok 座位 2026-12-16 起退役（本人「不要Grok這個座位了」）：reviewers 那一列拿掉，指名它掃描要被拒；參與者與來源字串留著認歷史留言
  assert.equal(settings.reviewers.some(item => item.participant === 'Grok'), false, 'Grok 已退役，reviewers 不該再有它那一列；查 settings.json，重跑 node --test test/project-collaboration-settings.test.js');
  assert.throws(() => reviewLaunch.resolveScannerSpec(settings, 'Grok', settings.participants.map(row => row.id)), /--scanner 給的「Grok」是已退役的 Grok 座位/u);
  assert.ok(settings.participants.some(row => row.id === 'Grok') && settings.sources.some(row => row.string === 'Grok CLI'), '歷史留言的 Grok 身分照舊認：參與者與來源字串留著');

  assert.equal(settings.defaultDivision.reviewer, 'Antigravity');
});

test('Sol 個案登記沿官方命令與收件防線，預設分工是 Claude 實作、Antigravity 複審', () => {
  const sol = settings.reviewers.find(row => row.participant === 'Sol');
  assert.ok(sol, '必須登記本人指定的獨立 Sol 複審；查 settings.json，重跑 node --test test/project-collaboration-settings.test.js');
  assert.ok(settings.participants.some(row => row.id === 'Sol'));
  assert.ok(settings.sources.some(row => row.string === 'codex CLI'));
  assert.equal(sol.strongest, 'gpt-6.1-sol');
  assert.equal(sol.maxEffort, 'xhigh');
  assert.equal(sol.second, '未設定');
  assert.equal(sol.source, 'codex CLI');
  assert.equal(sol.autoMode, '不使用自動模式');
  assert.equal(settings.defaultDivision.implementer, 'Claude');
  assert.equal(settings.defaultDivision.reviewer, 'Antigravity');
  const { text: command } = reviewLaunch.substitute(sol.command, {
    model: sol.strongest, effort: sol.maxEffort, reviewTree: '/synthetic/review',
    outFile: '/synthetic/output.log', promptFile: '/synthetic/prompt.md',
  }, 'Sol 合成命令');
  assert.equal(command, 'codex exec -m gpt-6.1-sol -c model_reasoning_effort=\'"xhigh"\' -c approval_policy=\'"never"\' -s workspace-write -c sandbox_workspace_write.network_access=true -C /synthetic/review -o /synthetic/output.log - < /synthetic/prompt.md');

  // 合成設定與標頭只能證明接線，實際模型及人員獨立性須另核原生場次。
  const { usable } = collabFields.rolesOf(settings);
  const body = '## 協作欄位\n\n- **實作者**：Codex\n- **複審者**：Sol\n- **預計修改的檔案**：settings.json\n- **這支若完全失敗，最糟失去什麼**：錯誤複審資格\n';
  assert.deepEqual(collabFields.problemsOf(body, usable), []);
  assert.ok(collabFields.problemsOf(body.replace('：Codex', '：Sol'), usable).length, '不准同角色自審；查 tools/gates/check-collab-fields.js 的套件正本，重跑 node --test test/project-collaboration-settings.test.js');
  assert.ok(collabFields.problemsOf(body, usable.filter(id => id !== 'Sol')).length, '未登記角色不可收件；查 tools/gates/check-collab-fields.js 的套件正本，重跑 node --test test/project-collaboration-settings.test.js');
  const head = '0123456789abcdef0123456789abcdef01234567';
  const text = '🤖 Sol｜來源：codex CLI｜審 `0123456`｜r1｜結論：通過\n\n### 本輪實際用的設定\n\n### 清單逐項結果\n';
  const opts = { reviewer: 'Sol', source: sol.source, round: 1, head, usable };
  assert.equal(reviewLaunch.prepareVerdict(text, opts).body, text);
  for (const [from, to] of [['codex CLI', 'Codex 桌面'], ['🤖 Sol', '🤖 Codex'], ['0123456', 'abcdef0'], ['｜r1｜', '｜r2｜'], ['### 清單逐項結果', '清單未完成']]) {
    assert.throws(() => reviewLaunch.prepareVerdict(text.replace(from, to), opts));
  }
  const pass = { id: 'sol-pass', createdAt: '2026-10-31T00:02:00Z', body: text };
  const blocked = { id: 'grok-block', createdAt: '2026-10-31T00:01:00Z', body: text.replace('🤖 Sol', '🤖 Grok').replace('codex CLI', 'Grok CLI').replace('結論：通過', '結論：需修改後再審') };
  assert.deepEqual(reviewVerdicts.evaluate([pass], head, 'Sol', usable).problems, []);
  assert.ok(reviewVerdicts.evaluate([blocked, pass], head, 'Sol', usable).problems.length, 'Sol 通過不可替 Grok 清除阻擋；查 tools/gates/check-review-verdicts.js 的套件正本，重跑 node --test test/project-collaboration-settings.test.js');
});

test('一般代裁預設路由的歷史段銜接（William → Carbon → Fable），保留歷史段且不回溯改配', () => {
  const carbon = settings.participants.find(row => row.id === 'Carbon');
  assert.ok(carbon && carbon.account === 'teacherjung', 'participants 必須登記 Carbon 與貼文帳號；查 settings.json，重跑 node --test test/project-collaboration-settings.test.js');
  assert.ok(!carbon.role.startsWith('裁示者'), 'Carbon 角色描述不得以「裁示者」起頭以免干擾舊預設回退；查 settings.json');
  const fable = settings.participants.find(row => row.id === 'Fable');
  assert.ok(fable && fable.account === 'teacherjung', 'participants 必須登記 Fable 與貼文帳號；查 settings.json，重跑 node --test test/project-collaboration-settings.test.js');
  assert.ok(!fable.role.startsWith('裁示者'), 'Fable 角色描述不得以「裁示者」起頭以免干擾舊預設回退；查 settings.json');

  const assignments = settings.rulingAssignments;
  const oldDefault = assignments.find(row => row.id === 'default' && row.decider === 'William');
  const carbonDefault = assignments.find(row => row.id === 'default' && row.decider === 'Carbon');
  const fableDefault = assignments.find(row => row.id === 'default' && row.decider === 'Fable');
  const sol1 = assignments.find(row => row.id === 'session25-technical');
  const sol2 = assignments.find(row => row.id === 'finance-backlog-20261019');
  assert.ok(oldDefault && oldDefault.from === null && oldDefault.until === '2026-11-16T14:27:09Z');
  assert.ok(carbonDefault && carbonDefault.from === '2026-11-16T14:27:09Z' && carbonDefault.until === '2026-11-30T16:32:54Z' && carbonDefault.source.endsWith('#issuecomment-6919206199'));
  assert.ok(fableDefault && fableDefault.from === '2026-11-30T16:32:54Z' && fableDefault.until === '2026-12-23T18:11:54Z' && fableDefault.source.endsWith('#issuecomment-7284845598'));
  assert.equal(sol1.until, '2026-11-16T14:27:09Z');
  assert.equal(sol2.until, '2026-11-16T14:27:09Z');

  const decider = pendingRulings.deciderOf(settings);
  const evalWith = (comments) => pendingRulings.evaluate(comments, decider, settings);
  const qUrl = 'https://github.com/teacherjung/personal-finance-webapp/pull/999#issuecomment-1001';

  // Fable 生效段（2026-12-01）：Fable 與擁有者 William 皆採認，已結止之 Carbon 不得再採認
  const fableQ = { id: '1001', change: '999', author: 'teacherjung', createdAt: '2026-12-01T00:00:00Z', body: '## ❓ 待裁（2026-12-01）：合成一般技術問題\n\n- a（建議預設）\n' };
  const fableAns = { id: '1002', change: '999', author: 'teacherjung', createdAt: '2026-12-01T00:05:00Z', body: `## ⚖️ Fable 裁示（2026-12-01）：採選項 a\n\n原話（對話中，Gemini 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  const williamAns = { id: '1003', change: '999', author: 'teacherjung', createdAt: '2026-12-01T00:05:00Z', body: `## ⚖️ William 裁示（2026-12-01）：採選項 a\n\n原話（對話中，Gemini 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  const expiredCarbonAns = { id: '1004', change: '999', author: 'teacherjung', createdAt: '2026-12-01T00:05:00Z', body: `## ⚖️ Carbon 裁示（2026-12-01）：已結止\n\n原話（對話中，Gemini 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  const rFable = evalWith([fableQ, fableAns]);
  assert.equal(rFable.open.length, 0, '2026-11-30T16:32:54Z 起一般待裁應由 Fable 採認；查 settings.json rulingAssignments，重跑 node --test test/project-collaboration-settings.test.js');
  assert.equal(rFable.ruled.length, 1);
  const rOwner = evalWith([fableQ, williamAns]);
  assert.equal(rOwner.open.length, 0, '擁有者 William 直接裁示於 Fable 生效段仍須維持採認');
  assert.equal(rOwner.ruled.length, 1);
  const rExpiredCarbon = evalWith([fableQ, expiredCarbonAns]);
  assert.equal(rExpiredCarbon.open.length, 1, '已結止之 Carbon 歷史段於 2026-11-30T16:32:54Z 後不得再採認');
  assert.equal(rExpiredCarbon.ruled.length, 0);

  // Carbon 歷史段（2026-11-20）：Carbon 維持採認，Fable 尚未生效不可回溯採認
  const carbonQ = { id: '1001', change: '999', author: 'teacherjung', createdAt: '2026-11-20T00:00:00Z', body: '## ❓ 待裁（2026-11-20）：Carbon 歷史段一般問題\n\n- a（建議預設）\n' };
  const carbonAns = { id: '1002', change: '999', author: 'teacherjung', createdAt: '2026-11-20T00:05:00Z', body: `## ⚖️ Carbon 裁示（2026-11-20）：歷史段有效\n\n原話（對話中，Gemini 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  const earlyFableAns = { id: '1003', change: '999', author: 'teacherjung', createdAt: '2026-11-20T00:05:00Z', body: `## ⚖️ Fable 裁示（2026-11-20）：不可回溯\n\n原話（對話中，Gemini 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  const rCarbon = evalWith([carbonQ, carbonAns]);
  assert.equal(rCarbon.open.length, 0, '2026-11-16 至 2026-11-30T16:32:54Z 之 Carbon 歷史段須維持採認');
  assert.equal(rCarbon.ruled.length, 1);
  const rEarlyFable = evalWith([carbonQ, earlyFableAns]);
  assert.equal(rEarlyFable.open.length, 1, 'Fable 不可回溯採認 2026-11-30T16:32:54Z 以前的 Carbon 歷史段待裁');
  assert.equal(rEarlyFable.ruled.length, 0);

  // 更早舊期（2026-11-01）：Carbon 與 Fable 皆不可回溯採認；舊期 Sol 範圍維持採認
  const oldQ = { id: '1001', change: '999', author: 'teacherjung', createdAt: '2026-11-01T00:00:00Z', body: '## ❓ 待裁（2026-11-01）：舊期合成一般問題\n\n- a（建議預設）\n' };
  const oldCarbonAns = { id: '1002', change: '999', author: 'teacherjung', createdAt: '2026-11-01T01:00:00Z', body: `## ⚖️ Carbon 裁示（2026-11-01）：不可回溯\n\n原話（對話中，Gemini 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  const oldFableAns = { id: '1003', change: '999', author: 'teacherjung', createdAt: '2026-11-01T01:00:00Z', body: `## ⚖️ Fable 裁示（2026-11-01）：不可回溯\n\n原話（對話中，Gemini 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  const rOldCarbon = evalWith([oldQ, oldCarbonAns]);
  assert.equal(rOldCarbon.open.length, 1, 'Carbon 不可回溯採認 2026-11-16 以前的舊期待裁；查 settings.json rulingAssignments，重跑 node --test test/project-collaboration-settings.test.js');
  assert.equal(rOldCarbon.ruled.length, 0);
  const rOldFable = evalWith([oldQ, oldFableAns]);
  assert.equal(rOldFable.open.length, 1, 'Fable 不可回溯採認 2026-11-16 以前的舊期待裁');
  assert.equal(rOldFable.ruled.length, 0);

  const oldSolQ = { id: '1001', change: '999', author: 'teacherjung', createdAt: '2026-11-01T00:00:00Z', body: '## ❓ 待裁（2026-11-01）：舊期 Sol 範圍問題\n裁示指派：finance-backlog-20261019\n\n- a（建議預設）\n' };
  const oldSolAns = { id: '1002', change: '999', author: 'teacherjung', createdAt: '2026-11-01T01:00:00Z', body: `## ⚖️ Sol 裁示（2026-11-01）：舊期有效\n裁示指派：finance-backlog-20261019\n\n原話（對話中，Codex 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  const rOldSol = evalWith([oldSolQ, oldSolAns]);
  assert.equal(rOldSol.open.length, 0, '結止舊期 Sol 範圍後仍須保留 2026-11-16 以前的歷史配對');
  assert.equal(rOldSol.ruled.length, 1);

  // 新期（2026-12-01）呼叫已結止之 Sol 範圍：不得再採認
  const expiredSolQ = { id: '1001', change: '999', author: 'teacherjung', createdAt: '2026-12-01T00:00:00Z', body: '## ❓ 待裁（2026-12-01）：已結止 Sol 範圍問題\n裁示指派：finance-backlog-20261019\n\n- a（建議預設）\n' };
  const expiredSolAns = { id: '1002', change: '999', author: 'teacherjung', createdAt: '2026-12-01T01:00:00Z', body: `## ⚖️ Sol 裁示（2026-12-01）：應失效\n裁示指派：finance-backlog-20261019\n\n原話（對話中，Codex 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  const rExpiredSol = evalWith([expiredSolQ, expiredSolAns]);
  assert.equal(rExpiredSol.open.length, 1, '已結止之 Sol 舊範圍於 2026-11-16 後不得再採認');
  assert.equal(rExpiredSol.ruled.length, 0);

  // 本人保留事項專用路由（owner-reserved）：標記該指派行的題 Fable 收不掉、只有 William 本人裁示收得掉
  const ownerReserved = assignments.find(row => row.id === 'owner-reserved');
  assert.ok(ownerReserved && ownerReserved.decider === 'William' && ownerReserved.from === '2026-11-16T14:27:09Z' && ownerReserved.until === '2026-12-08T15:12:36Z', '必須登記 owner-reserved 路由（2026-11-16T14:27:09Z〜2026-12-08T15:12:36Z）且固定由 William 本人裁示；查 settings.json rulingAssignments，重跑 node --test test/project-collaboration-settings.test.js');
  const moneyQ = { id: '1001', change: '999', author: 'teacherjung', createdAt: '2026-12-02T00:00:00Z', body: '## ❓ 待裁（2026-12-02）：錢與禁區本人保留問題\n裁示指派：owner-reserved\n\n- a（建議預設）\n' };
  const moneyFableAns = { id: '1002', change: '999', author: 'teacherjung', createdAt: '2026-12-02T00:05:00Z', body: `## ⚖️ Fable 裁示（2026-12-02）：代裁不可收口本人保留題\n裁示指派：owner-reserved\n\n原話（對話中，Gemini 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  const moneyFableUnscopedAns = { id: '1003', change: '999', author: 'teacherjung', createdAt: '2026-12-02T00:05:00Z', body: `## ⚖️ Fable 裁示（2026-12-02）：未標指派之代裁亦不可收口本人保留題\n\n原話（對話中，Gemini 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  const moneyWilliamAns = { id: '1004', change: '999', author: 'teacherjung', createdAt: '2026-12-02T00:05:00Z', body: `## ⚖️ William 裁示（2026-12-02）：本人裁示收口\n裁示指派：owner-reserved\n\n原話（對話中，Gemini 轉述）：**「a」**\n\n原待裁：${qUrl}\n` };
  assert.equal(evalWith([moneyQ, moneyFableAns]).open.length, 1, '帶 owner-reserved 指派行的本人保留題不得被 Fable 裁示收口');
  assert.equal(evalWith([moneyQ, moneyFableUnscopedAns]).open.length, 1, '帶 owner-reserved 指派行的本人保留題不得被無指派行 Fable 裁示收口');
  const rMoneyOwner = evalWith([moneyQ, moneyWilliamAns]);
  assert.equal(rMoneyOwner.open.length, 0, '帶 owner-reserved 指派行的本人保留題須由 William 本人裁示收口');
  assert.equal(rMoneyOwner.ruled.length, 1);
});

// 本人 2026-12-08 選 c（⚖️ 7521342689）：本人保留題裡的三類改先問代裁（Fable）、照做、做完告訴本人；其餘照舊只認本人。
// 路由名照 templates/ruling-record.md「路由不綁人名」取 owner-delegated：換代裁時沿用同一個 id。
// 照 templates/ruling-record.md「同一路由的範圍若實質改變，另立 id」：owner-reserved 結止，另立兩條新路由。
// 這兩條 2026-12-24 都停用（⚖️ 8024086032，由題名關鍵字「只有擁有者、裁示者兩個角色」守）；這一題守的是停用前的歷史配對。
// 切點取那一則建立時間（15:12:35Z）的下一秒：那一則本身在舊路由下裁、帶 owner-reserved 指派行，取同一秒會讓它落在舊路由結束之後、被待裁清單列成指派行不符。
test('本人保留題分兩條的那段期間（2026-12-08〜12-24）：owner-delegated 由 Fable 收口、owner-only 只認本人，owner-reserved 結止後不得再被代裁收口', () => {
  const CUT = '2026-12-08T15:12:36Z';
  const SRC = 'https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7521342689';
  const assignments = settings.rulingAssignments;
  const only = (id) => {
    const rows = assignments.filter(row => row.id === id);
    assert.equal(rows.length, 1, `${id} 要剛好一段；查 settings.json rulingAssignments，重跑 node --test test/project-collaboration-settings.test.js`);
    return rows[0];
  };
  const ownerOnly = only('owner-only');
  assert.ok(ownerOnly.decider === 'William' && ownerOnly.from === CUT && ownerOnly.until === '2026-12-24T06:52:12Z' && ownerOnly.source === SRC, 'owner-only 由 William 本人、自本人選 c 那一則的建立時間起、到本人裁兩個角色那一則為止；查 settings.json rulingAssignments');
  const delegated = only('owner-delegated');
  assert.ok(delegated.decider === 'Fable' && delegated.from === CUT && delegated.until === '2026-12-24T06:52:12Z' && delegated.source === SRC, 'owner-delegated 由 Fable、自本人選 c 那一則的建立時間起、到本人裁兩個角色那一則為止；查 settings.json rulingAssignments');
  assert.equal(assignments.filter(row => /fable/iu.test(row.id)).length, 0, '路由 id 不綁人名（templates/ruling-record.md）：換代裁時沿用同一個 id');
  assert.equal(only('owner-reserved').until, CUT, 'owner-reserved 在新路由生效那一刻結止，兩段相接不重疊');

  const decider = pendingRulings.deciderOf(settings);
  const evalWith = (comments) => pendingRulings.evaluate(comments, decider, settings);
  const qUrl = 'https://github.com/teacherjung/personal-finance-webapp/pull/999#issuecomment-1001';
  const ask = (route, at) => ({ id: '1001', change: '999', author: 'teacherjung', createdAt: at, body: `## ❓ 待裁（${at.slice(0, 10)}）：合成本人保留題\n裁示指派：${route}\n\n- a（建議預設）\n` });
  const answer = (who, route, at) => ({ id: '1002', change: '999', author: 'teacherjung', createdAt: at, body: `## ⚖️ ${who} 裁示（${at.slice(0, 10)}）：合成答覆\n${route ? `裁示指派：${route}\n` : ''}\n原話（對話中，Claude 轉述）：**「a」**\n\n原待裁：${qUrl}\n` });
  const run = (route, who, answerRoute, at = '2026-12-10T00:00:00Z', answerAt = '2026-12-10T00:05:00Z') => evalWith([ask(route, at), answer(who, answerRoute, answerAt)]);
  const openCount = (...args) => run(...args).open.length;

  const byDelegate = run('owner-delegated', 'Fable', 'owner-delegated');
  assert.equal(byDelegate.open.length, 0, 'owner-delegated 的題要能由 Fable 收口');
  assert.equal(byDelegate.near.length, 0, 'owner-delegated 生效期間內，Fable 帶同路由指派行的裁示不列疑似');
  assert.equal(openCount('owner-delegated', 'Fable', null), 1, 'owner-delegated 的題不得被無指派行的 Fable 裁示收口（那會落到 default）');
  assert.equal(openCount('owner-delegated', 'Carbon', 'owner-delegated'), 1, 'owner-delegated 只認 Fable：已結止的 Carbon 不可收口');
  assert.equal(openCount('owner-delegated', 'William', null), 0, '本人直接裁示照樣收得掉 owner-delegated 的題');
  assert.equal(openCount('owner-delegated', 'Fable', 'owner-delegated', '2026-12-02T00:00:00Z', '2026-12-02T00:05:00Z'), 1, 'owner-delegated 生效前才貼的 Fable 裁示不算數（看的是裁示的時間）');

  assert.equal(openCount('owner-only', 'Fable', 'owner-only'), 1, 'owner-only 的題不得被 Fable 收口');
  assert.equal(openCount('owner-only', 'Fable', null), 1, 'owner-only 的題不得被無指派行的 Fable 裁示收口');
  const byOwner = run('owner-only', 'William', 'owner-only');
  assert.equal(byOwner.open.length, 0, 'owner-only 的題由 William 本人收口');
  assert.equal(byOwner.near.length, 0, 'owner-only 生效期間內，本人帶同路由指派行的裁示不列疑似（本人裁示不管路由有沒有效都收口，只有這一格看得出路由有效）');

  assert.equal(openCount('owner-reserved', 'Fable', 'owner-reserved'), 1, 'owner-reserved 結止後才貼、仍標舊名的題，不可因此變成 Fable 收得掉');
  assert.equal(openCount('owner-reserved', 'Fable', null), 1, 'owner-reserved 結止後才貼、仍標舊名的題，無指派行的 Fable 也收不掉');

  // 切點那一秒：上方「切點取那一則建立時間」那段的理由，用本人裁示的疑似欄釘住。
  const atCutMinus1 = run('owner-reserved', 'William', 'owner-reserved', '2026-12-08T15:00:00Z', '2026-12-08T15:12:35Z');
  assert.equal(atCutMinus1.open.length, 0, '本人裁示收得掉 owner-reserved 的題');
  assert.equal(atCutMinus1.near.length, 0, '15:12:35Z（選 c 那一則的建立時間）還在 owner-reserved 期間內：帶舊指派行的本人裁示不列疑似');
  const atCut = run('owner-reserved', 'William', 'owner-reserved', '2026-12-08T15:00:00Z', CUT);
  assert.equal(atCut.open.length, 0, '本人裁示照樣收得掉');
  assert.equal(atCut.near.length, 1, '切點起 owner-reserved 已結止：再帶舊指派行的本人裁示要列成指派行不符');
});

// 本人 2026-12-23 UTC 主動指示一般裁示改問 Astra（⚖️ 8003520505）。他那一次沒有點名 owner-delegated 那三類，所以那條路由當時沒跟著換人
// （指派只照本人說出來的範圍登記，templates/ruling-record.md「不擴張授權」；三類 2026-12-24 才停，那由題名關鍵字「只有擁有者、裁示者兩個角色」守）。切點取那一則的建立時間。
test('一般裁示改由 Astra 接：切點那一秒換人，本人保留與三類的路由都不跟著換', () => {
  const CUT = '2026-12-23T18:11:54Z';
  const astra = settings.participants.find(row => row.id === 'Astra');
  assert.ok(astra && astra.account === 'teacherjung', 'participants 必須登記 Astra 與貼文帳號；查 settings.json，重跑 node --test test/project-collaboration-settings.test.js');
  assert.ok(!astra.role.startsWith('裁示者'), 'Astra 角色描述不得以「裁示者」起頭以免干擾舊預設回退；查 settings.json');
  const own = settings.rulingAssignments.filter(row => row.decider === 'Astra');
  assert.deepEqual(own.map(({ id, from, until, source }) => ({ id, from, until, source })), [
    { id: 'default', from: CUT, until: '2026-12-24T06:52:12Z', source: 'https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8003520505' },
    { id: 'default', from: '2026-12-24T06:52:12Z', until: null, source: 'https://github.com/teacherjung/personal-finance-webapp/pull/840#issuecomment-8024086032' },
  ], 'Astra 只接 default 一條、從本人那一則的建立時間起；讓檢查變鬆併進來時切成前後兩段、來源各指各的、中間不斷；查 settings.json rulingAssignments');

  const decider = pendingRulings.deciderOf(settings);
  const qUrl = 'https://github.com/teacherjung/personal-finance-webapp/pull/999#issuecomment-1001';
  /** 一題一答，看答的那一則收不收得掉：route＝問題標的路由，answerRoute＝答案標的路由（null＝不寫指派行）。 */
  const openCount = (who, answerAt, route = null, answerRoute = route) => {
    const line = (id) => (id ? `裁示指派：${id}\n` : '');
    return pendingRulings.evaluate([
      { id: '1001', change: '999', author: 'teacherjung', createdAt: '2026-12-20T00:00:00Z', body: `## ❓ 待裁（2026-12-20）：合成問題\n${line(route)}\n- a（建議預設）\n` },
      { id: '1002', change: '999', author: 'teacherjung', createdAt: answerAt, body: `## ⚖️ ${who} 裁示（2026-12-24）：合成答覆\n${line(answerRoute)}\n原話（對話中，Claude 轉述）：**「a」**\n\n原待裁：${qUrl}\n` },
    ], decider, settings).open.length;
  };
  const BEFORE = '2026-12-23T18:11:53Z';
  for (const route of [null, 'default']) {
    assert.equal(openCount('Astra', CUT, route), 0, `一般題從切點起由 Astra 收口（指派行：${route}）`);
    assert.equal(openCount('Fable', BEFORE, route), 0, `切點前 Fable 裁過的照舊有效（指派行：${route}）`);
    assert.equal(openCount('Astra', BEFORE, route), 1, `Astra 不可回溯採認切點以前的裁示（指派行：${route}）`);
    assert.equal(openCount('Fable', CUT, route), 1, `切點起 Fable 不再收一般題（指派行：${route}）`);
    assert.equal(openCount('William', CUT, route), 0, `本人直接裁示照樣收得掉（指派行：${route}）`);
  }
  for (const route of ['owner-only', 'owner-delegated']) {
    assert.equal(openCount('Astra', CUT, route), 1, `${route} 的題不得被 Astra 收口`);
    assert.equal(openCount('Astra', CUT, route, null), 1, `${route} 的題不得被無指派行的 Astra 裁示收口`);
  }
  assert.equal(openCount('Fable', CUT, 'owner-delegated'), 0, 'owner-delegated 照舊由 Fable 收口：一般題換人不影響它');
});

// 本人 2026-12-24（⚖️ 8024086032）：只有擁有者、裁示者兩個角色。個人資料要不要公開、刪除回到只問本人；讓檢查變鬆跟著預設裁示者。
// 範圍變了，照 templates/ruling-record.md「同一路由的範圍若實質改變，另立 id」另立 owner，不改舊兩條的用途。
test('只有擁有者、裁示者兩個角色：現在有效的只剩 default 與 owner，停用的兩條誰都不能再代裁', () => {
  const CUT = '2026-12-24T06:52:12Z';
  const BEFORE = '2026-12-24T06:52:11Z';
  const FIX = '查 settings.json 的 rulingAssignments，重跑 node --test test/project-collaboration-settings.test.js';
  const active = settings.rulingAssignments.filter(row => row.until === null);
  assert.deepEqual(active.map(row => [row.id, row.decider]).sort(), [['default', 'Astra'], ['owner', 'William']], `現在有效的只能有這兩條；${FIX}`);
  const owner = active.find(row => row.id === 'owner');
  assert.ok(owner.from === CUT && owner.source === 'https://github.com/teacherjung/personal-finance-webapp/pull/840#issuecomment-8024086032', `owner 從本人那一則的建立時間起、來源是那一則；${FIX}`);
  for (const word of ['錢與禁區', '個人資料要不要公開', '刪除', 'A5 本人點頭', '畫面驗收', 'G2 疑似破口']) assert.ok(owner.scope.includes(word), `只問本人的範圍少了「${word}」；${FIX}`);

  // 讓檢查變鬆併進一般題是本人這一則說的，前一則（8003520505）說的是照舊問 Fable：只有新的那一段可以寫它。
  const defaults = settings.rulingAssignments.filter(row => row.id === 'default' && row.decider === 'Astra');
  assert.deepEqual(defaults.map(row => row.scope.includes('讓檢查變鬆')), [false, true], `只有切點起的那一段含讓檢查變鬆；${FIX}`);

  const decider = pendingRulings.deciderOf(settings);
  const qUrl = 'https://github.com/teacherjung/personal-finance-webapp/pull/999#issuecomment-1001';
  /** 一題一答，回還沒收掉的題數；answerRoute＝答覆標的路由（null＝不寫指派行）。 */
  const openCount = (who, at, route, answerRoute = route) => {
    const line = (id) => (id ? `裁示指派：${id}\n` : '');
    return pendingRulings.evaluate([
      { id: '1001', change: '999', author: 'teacherjung', createdAt: '2026-12-20T00:00:00Z', body: `## ❓ 待裁（2026-12-20）：合成問題\n${line(route)}\n- a（建議預設）\n` },
      { id: '1002', change: '999', author: 'teacherjung', createdAt: at, body: `## ⚖️ ${who} 裁示（2026-12-24）：合成答覆\n${line(answerRoute)}\n原話（對話中，Claude 轉述）：**「a」**\n\n原待裁：${qUrl}\n` },
    ], decider, settings).open.length;
  };
  assert.equal(openCount('Fable', BEFORE, 'owner-delegated'), 0, `停用前 Fable 裁過的三類照舊有效；${FIX}`);
  const near = (route) => pendingRulings.evaluate([
    { id: '1001', change: '999', author: 'teacherjung', createdAt: '2026-12-24T07:00:00Z', body: `## ❓ 待裁（2026-12-24）：合成問題\n裁示指派：${route}\n\n- a（建議預設）\n` },
    { id: '1002', change: '999', author: 'teacherjung', createdAt: '2026-12-24T07:05:00Z', body: `## ⚖️ William 裁示（2026-12-24）：合成答覆\n裁示指派：${route}\n\n原話（對話中，Claude 轉述）：**「a」**\n\n原待裁：${qUrl}\n` },
  ], decider, settings).near.length;
  assert.equal(near('owner'), 0, `owner 生效中：本人帶同路由指派行的裁示不列疑似；${FIX}`);
  assert.equal(near('owner-only'), 1, `owner-only 已停用：再帶舊指派行要列成指派行不符；${FIX}`);
  for (const route of ['owner', 'owner-only', 'owner-delegated']) {
    for (const who of ['Fable', 'Astra']) {
      assert.equal(openCount(who, CUT, route), 1, `${route} 的題 ${who} 不能收；${FIX}`);
      assert.equal(openCount(who, CUT, route, null), 1, `${route} 的題，沒寫指派行的 ${who} 答覆也不能收；${FIX}`);
    }
    assert.equal(openCount('William', CUT, route, null), 0, `本人收得掉 ${route} 的題；${FIX}`);
  }
  assert.equal(openCount('Astra', CUT, 'default'), 0, `一般題（讓檢查變鬆也在內）由當時的裁示者收；${FIX}`);
});
