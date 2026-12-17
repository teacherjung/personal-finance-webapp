// @ts-check
// 假 Grok 只驗正式複審材料與安全流程；不證明真模型的審查品質。
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdtempSync, lstatSync, readlinkSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { captureDiskSnapshot, verifyDiskLedger, diskLedgerSha256 } from '../scripts/grok-disk-snapshots.js';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { MODEL_WALK_MAX_NODES, reviewModelsQualified, runScan } from '../scripts/grok-scan.js';
import { sandboxEnv } from '../scripts/grok-sandbox-canary.js';
import { cleanupTempRoots, fakeCanary, fakeGrok, fakeRelay, isolated, keep, promptFile, SANDBOX_OK, SKIP_AFTER_CANARY, tinyRepo, withGrok } from './helpers/grok-scan-flow-fixtures.js';

after(cleanupTempRoots);
const hash = (/** @type {string | Buffer} */ value) => createHash('sha256').update(value).digest('hex');
const identity = { project: 'owner/repo', change: '17', reviewer: 'Grok', source: 'Grok CLI', round: 1 };

const keyDiagnosticSentinel = 'SYNTHETIC-RUNNER-KEY-REASON-PRIVATE';
const keyDiagnosticRow = { type: 'assistant', content: 'FAKE-REPLY', model_id: 'grok-4.7', reasoning_effort: 'xhigh' };
for (const [name, raw, reason] of [
  ['原始同名', '{"content":"' + keyDiagnosticSentinel + '",' + JSON.stringify(keyDiagnosticRow).slice(1), 'DUPLICATE_MEMBER'],
  ['解碼同名', '{"\\u0063ontent":"' + keyDiagnosticSentinel + '",' + JSON.stringify(keyDiagnosticRow).slice(1), 'DUPLICATE_MEMBER'],
  ['巢狀物件', JSON.stringify({ ...keyDiagnosticRow, content: { [keyDiagnosticSentinel]: keyDiagnosticSentinel } }), 'NESTED_VALUE'],
  ['巢狀陣列', JSON.stringify({ ...keyDiagnosticRow, content: [keyDiagnosticSentinel] }), 'NESTED_VALUE'],
  ['未知純量', JSON.stringify({ ...keyDiagnosticRow, [keyDiagnosticSentinel]: keyDiagnosticSentinel }), 'KEY_SET_MISMATCH'],
  ['缺核心', JSON.stringify({ type: 'assistant', model_id: 'grok-4.7', reasoning_effort: 'xhigh' }), 'KEY_SET_MISMATCH'],
]) test(`真 runner 鍵診斷只在完成後拒收並清理：${name}`, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  let candidate = '', candidateExisted = false;
  const { result, iso, box, logs, observed } = await reviewRun({
    shell: `printf '%s\\n' '${raw}' > "$ws/fake-session/chat_history.jsonl"`,
    onLog: line => {
      if (!line.startsWith('\n配方聲明可抄：')) return;
      candidate = line.match(/結果包=(.*?)（launch.json/u)?.[1] ?? '';
      candidateExisted = existsSync(join(candidate, 'launch.json'));
    },
  });
  assert.ok(observed, '本題必須實際建立材料並啟動合成 CLI');
  assert.ok(candidateExisted && candidate, '清理考題須先證明本題候選包確實建立');
  const completed = logs.findIndex(line => /^複審結束：.*；grok 退出碼 0；回覆 10 UTF-16 碼元；程序群組已收束$/u.test(line));
  assert.ok(completed >= 0, '本題 CLI 須完整成功退出後才量拒收');
  const diagnostics = logs.filter(line => line.startsWith('final-key-reason='));
  assert.deepEqual(diagnostics, ['final-key-reason=' + reason], '須由真 runner 印出且只印固定原因');
  const diagnosed = logs.indexOf(diagnostics[0]);
  const refused = logs.findIndex(line => line.startsWith('⛔ ') && line.includes('final-selection=FINAL_KEYS'));
  assert.ok(diagnosed > completed && refused > diagnosed, '診斷必須位於 CLI 完成後及原本拒收路徑內');
  assert.equal(result.code, 2); assert.equal(result.review, undefined);
  assert.ok(!logs.join('\n').includes(keyDiagnosticSentinel));
  assert.ok(!JSON.stringify(result).includes(keyDiagnosticSentinel));
  assert.ok(!logs.some(line => line.startsWith('final-root-structure=')));
  assert.deepEqual(readdirSync(iso.resultsRoot), []);
  assert.equal(existsSync(candidate), false); assert.equal(existsSync(box), false);
});

for (const [name, options, reason] of [
  ['非零退出', { fake: { status: 1 } }, 'grok 退出碼 1'],
  ['缺末列', { shell: 'rm "$ws/fake-session/chat_history.jsonl"' }, 'final-selection=TRANSCRIPT_MISSING'],
  ['多 root', { shell: 'mkdir "$ws/00000000-0000-4000-8000-000000000002"; cp "$ws/fake-session/chat_history.jsonl" "$ws/00000000-0000-4000-8000-000000000002/chat_history.jsonl"' }, 'final-selection=ROOT_CARDINALITY'],
  ['重複原始鍵', { shell: `printf '%s\\n' '{"model_id":"grok-4.7","type":"assistant","content":"FAKE-REPLY","model_id":"grok-4.7","reasoning_effort":"xhigh"}' > "$ws/fake-session/chat_history.jsonl"` }, 'final-selection=FINAL_KEYS'],
  ['工具欄', { shell: `printf '%s\\n' '{"type":"assistant","content":"FAKE-REPLY","model_id":"grok-4.7","reasoning_effort":"xhigh","tool_calls":[]}' > "$ws/fake-session/chat_history.jsonl"` }, 'final-selection=FINAL_KEYS'],
]) test(`四鍵真 runner 拒收且不留正式結果：${name}`, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const { result, iso, box, logs, observed } = await reviewRun({ ...options, fake: { ...options.fake, finalShape: 'four' } });
  assert.ok(observed, '本題啟動前材料必須已建立');
  assert.equal(result.code, 2, result.summary.join('\n'));
  assert.ok(logs.some(line => line.includes(reason)), logs.join('\n'));
  assert.equal(result.review, undefined); assert.deepEqual(readdirSync(iso.resultsRoot), []);
  assert.equal(existsSync(box), false);
});

test('四鍵真 runner 拒收且不留正式結果：錯工作區', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const reply = 'FAKE-REPLY';
  const { result, iso, box, logs, observed } = await reviewRun({ fake: { finalShape: 'four', reply },
    shell: 'mv "$ws" "$GROK_HOME/sessions/%2Fother%2Fsrc"; ws="$GROK_HOME/sessions/%2Fother%2Fsrc"' });
  assert.ok(observed, '本題啟動前材料必須已建立');
  const endings = logs.map((line, index) => ({ line, index })).filter(entry => entry.line.startsWith('複審結束：'));
  assert.equal(endings.length, 1, '本題須有且只有一筆 CLI 完成紀錄');
  const completed = endings[0].line.match(new RegExp(`^複審結束：(\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z)；grok 退出碼 0；回覆 ${reply.length} UTF-16 碼元；程序群組已收束$`, 'u'));
  assert.ok(completed, '本題 CLI 須正常完成、產生固定合成回覆並收束群組');
  assert.equal(new Date(completed[1]).toISOString(), completed[1]);
  assert.equal(result.code, 2, result.summary.join('\n'));
  const refusal = logs.findIndex(line => line.startsWith('⛔ 驗屍：找不到這次的 session 日誌（找不到 workspace 日誌目錄：'));
  assert.ok(refusal > endings[0].index, '本題須在 CLI 完成後由精確 workspace 日誌檢查拒收');
  assert.ok(!logs.some(line => line.includes('final-selection=')), '上游拒收後不能進入末列選取診斷');
  assert.equal(result.review, undefined); assert.deepEqual(readdirSync(iso.resultsRoot), []);
  assert.ok(box, '本題須實際建立隔離盒'); assert.equal(existsSync(box), false);
});

test('合法四鍵不能蓋過全 stdout 的 DLP，拒收不回聲且先於 selector', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const live = 'SYNTHETIC-FOUR-FINAL-LIVE-SENTINEL';
  const { result, iso, logs, observed, box } = await reviewRun({ fake: { finalShape: 'four' }, shell: `printf '%s' '${live}'`, deps: { liveSecret: live } });
  assert.ok(observed); assert.equal(result.code, 1, result.summary.join('\n'));
  assert.equal(result.review, undefined); assert.equal(existsSync(box), false);
  assert.ok(!logs.some(line => line.includes('final-selection=') || line.includes(live)));
  assert.equal(readdirSync(iso.resultsRoot).length, 1);
  const directory = join(iso.resultsRoot, readdirSync(iso.resultsRoot)[0]);
  assert.deepEqual(readdirSync(directory).sort(), ['incident.json', 'launch.json']);
  assert.ok(!readFileSync(join(directory, 'incident.json'), 'utf8').includes(live));
});

test('複審資格採精確的非空全員集合，不按陌生名稱推級別', () => {
  for (const models of [[], undefined, 'grok-4.7', [null], [61713], ['grok-4.5'], ['grok-4.8'], ['grok-4.7', 'grok-4.5'], ['grok-4.7', 'grok-4.7-other'], ['toString']]) {
    assert.equal(reviewModelsQualified(models), false);
  }
  assert.equal(reviewModelsQualified(['grok-4.6-build', 'grok-4.7']), true);
});

test('通用沙箱環境不包含複審模型專用的合成 USER', () => {
  assert.equal(Object.hasOwn(sandboxEnv('/synthetic-box'), 'USER'), false);
});

/** @param {Record<string, any>} [options] */
async function reviewRun(options = {}) {
  const repo = tinyRepo({ firstCommitFiles: { '.gitattributes': 'tree-only.txt export-ignore\n', 'RULES.md': 'base rules\n', ...options.repoFiles } });
  const inst = fakeGrok({ formalTranscript: true, model: 'grok-4.7', ...options.fake });
  if (options.versionProbe) {
    const bin = join(inst, 'bin', 'grok');
    const body = readFileSync(bin, 'utf8');
    const target = 'if [ "$1" = "--version" ]; then';
    assert.ok(body.includes(target));
    writeFileSync(bin, body.replace(target, `${target} ${options.versionProbe};`));
  }
  if (options.shell) {
    const bin = join(inst, 'bin', 'grok');
    const body = readFileSync(bin, 'utf8');
    assert.ok(body.includes("printf '%s' \"FAKE-REPLY\""));
    writeFileSync(bin, body.replace("printf '%s' \"FAKE-REPLY\"", options.shell + "\nprintf '%s' \"FAKE-REPLY\""));
  }
  const iso = isolated();
  const logs = [];
  let box = '';
  let observed;
  const result = await (options.runner ?? runScan)(/** @type {any} */ ({ base: repo.base, head: repo.head, promptFile: promptFile('F3-UNCHANGED-PROMPT'), repo: repo.dir,
    purpose: 'review', model: 'grok-4.7', effort: 'xhigh', review: { ...identity, previousHead: repo.base }, ...options.args }),
  { ...iso, ...withGrok(inst), relayScript: fakeRelay(), ...options.deps, log: (line) => {
    logs.push(line);
    if (line.startsWith('盒子：')) box = line.slice('盒子：'.length);
    options.onLog?.(line, box);
    if (line.startsWith('複審開始：') && existsSync(join(box, 'review-manifest.json'))) {
      observed = {
        manifest: JSON.parse(readFileSync(join(box, 'review-manifest.json'), 'utf8')),
        material: readFileSync(join(box, 'materials.md'), 'utf8'),
        base: readFileSync(join(box, 'base', 'a.txt'), 'utf8'),
        head: readFileSync(join(box, 'src', 'a.txt'), 'utf8'),
        mutation: readFileSync(join(box, 'mutation', 'a.txt'), 'utf8'),
        archivedOut: readFileSync(join(box, 'src', 'tree-only.txt'), 'utf8'),
      };
    }
  } });
  return { result, observed, repo, box, iso, logs };
}

test('專案未登記掃描者時，正式複審仍使用 reviewers 與隔離流程', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const settings = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url), 'utf8'));
  settings.scanner = { ...settings.scanner, participant: '無', tool: '無' };
  const settingsFile = join(keep(mkdtempSync(join(tmpdir(), 'review-without-scanner-'))), 'settings.json');
  assert.equal(settings.scanner.tool, '無');
  // Grok 座位 2026-12-16 起退役，真設定已拿掉它的複審列；這一題考的是留著的隔離流程本身，所以題內自備一列合成的 Grok 複審列（照退役前那一列）
  const reviewer = {"participant": "Grok", "strongest": "grok-4.7", "second": "未設定", "maxEffort": "xhigh", "autoMode": "自動選模", "source": "Grok CLI", "command": "node {reviewTree}/scripts/grok-review.js --model {model} --effort {effort} --review-tree {reviewTree} --mutation-copy {mutationCopy} --prompt-file {promptFile} --out-file {outFile} --change {change} --project {project}"};
  assert.equal(settings.reviewers.some((row) => row.participant === 'Grok'), false, '前提：真設定已沒有 Grok 複審列');
  settings.reviewers = [...settings.reviewers, reviewer];
  writeFileSync(settingsFile, JSON.stringify(settings));
  let probes = 0;
  const { result, observed, repo, box } = await reviewRun({
    args: { model: reviewer.strongest, effort: reviewer.maxEffort },
    deps: { settingsFile, runCanary: async () => { probes++; return { code: 0, lines: ['synthetic review canary'] }; } },
  });
  assert.equal(probes, 1, '複審仍須走掃前檢查；此替身不證明真隔離有效');
  assert.equal(result.code, 0, result.summary.join('\n'));
  assert.ok(observed, '合成模型須收到本題新建的正式材料');
  assert.equal(result.review?.head, repo.head);
  assert.equal(result.review?.model, reviewer.strongest);
  assert.equal(result.review?.effort, reviewer.maxEffort);
  assert.equal(result.review?.reply, 'FAKE-REPLY');
  assert.ok(result.review);
  const launch = JSON.parse(readFileSync(join(result.review.resultsDir, 'launch.json'), 'utf8'));
  assert.equal(launch.profileSha256, hash(readFileSync(new URL('../scripts/grok-sandbox.sb', import.meta.url))));
  assert.equal(existsSync(box), false);
});

test('複審非零仍拒收並清理，轉送診斷只留下經驗證的固定資料', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const record = { route: 'responses', status: 429, phase: 'complete', error: 'none' };
  for (const item of [record, { ...record, privateField: 'PRIVATE-DIAGNOSTIC' }]) {
    const { result, logs, box, iso, observed } = await reviewRun({ fake: { status: 1, reply: 'PRIVATE-FAILED-REPLY' }, deps: { relayScript: fakeRelay('ok', '[relay] diagnostic: ' + JSON.stringify(item) + '\n') } });
    assert.ok(observed, '必須走到模型啟動才驗失敗清理');
    assert.equal(result.code, 2);
    assert.equal(result.review, undefined);
    assert.equal(existsSync(box), false);
    assert.deepEqual(readdirSync(iso.resultsRoot), []);
    assert.ok(!logs.join('\n').includes('PRIVATE-'));
    const line = logs.find((value) => value.startsWith('轉送器固定診斷：'));
    assert.ok(line, '非零路徑沒有留下固定診斷');
    const diagnostic = JSON.parse(line.slice('轉送器固定診斷：'.length));
    assert.equal(diagnostic.valid, item === record);
    if (item === record) assert.deepEqual(diagnostic.groups, [{ ...record, count: 1 }]);
  }
});

test('正式複審拒絕未指定模型或推理；不借掃描預設值補空格', async () => {
  for (const args of [{ model: undefined }, { effort: undefined }, { purpose: 'unknown' }, { review: { ...identity, source: 'Claude CLI' } }]) {
    const { result, logs } = await reviewRun({ args });
    assert.equal(result.code, 2, '修正 runner 的用途與複審參數檢查後重跑本檔');
    assert.ok(!logs.some((line) => line.startsWith('盒子：')), '修正建盒前檢查後重跑本檔');
  }
});

test('正式材料的 git 子行程收到的環境不含 GIT 家族，dirty GIT_DIR 不會換掉受審版本', async () => {
  const repo = tinyRepo();
  const fake = fakeGrok({ formalTranscript: true, model: 'grok-4.7' });
  const root = keep(mkdtempSync(join(tmpdir(), 'review-git-env-')));
  const observed = join(root, 'received.jsonl');
  const wrapper = `#!${process.execPath}\nconst fs=require('node:fs'); const cp=require('node:child_process'); fs.appendFileSync(${JSON.stringify(observed)},JSON.stringify({args:process.argv.slice(2),keys:Object.keys(process.env).filter(k=>k.startsWith('GIT_'))})+'\\n'); const r=cp.spawnSync('/usr/bin/git',process.argv.slice(2),{env:process.env}); process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status??2);\n`;
  writeFileSync(join(root, 'git'), wrapper, { mode: 0o755 });
  const before = { PATH: process.env.PATH, GIT_DIR: process.env.GIT_DIR, GIT_FUTURE_REVIEW_CANARY: process.env.GIT_FUTURE_REVIEW_CANARY };
  try {
    process.env.PATH = root + ':' + before.PATH;
    process.env.GIT_DIR = join(root, 'wrong-repository');
    process.env.GIT_FUTURE_REVIEW_CANARY = 'must-not-reach-child';
    const result = await runScan({ base: repo.base, head: repo.head, repo: repo.dir, promptFile: promptFile(), purpose: 'review', model: 'grok-4.7', effort: 'xhigh', review: { ...identity, previousHead: repo.base } }, { ...isolated(), ...withGrok(fake), relayScript: fakeRelay(), log: () => {} });
    const rows = readFileSync(observed, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.ok(rows.some((row) => row.args.includes('ls-tree') && row.args.includes('-rz')), '修正複審材料 git 呼叫後重跑本檔');
    assert.ok(rows.some((row) => row.args.includes('cat-file') && row.args.includes('blob')), '修正 blob 讀取接線後重跑本檔');
    assert.ok(rows.some((row) => row.args.includes('diff') && row.args.includes(`${repo.base}..${repo.head}`)), '修正 previousHead 的本輪差異接線後重跑本檔');
    assert.ok(rows.some((row) => row.args.includes('config') && row.args.includes('--get') && row.args.includes('remote.origin.url')), '修正原始遠端標籤讀取接線後重跑本檔');
    for (const row of rows) assert.deepEqual(row.keys, [], '修正該 git 呼叫的 gitEnv 後重跑本檔');
    if (SANDBOX_OK) { assert.equal(result.code, 0, result.summary.join('\n')); assert.equal(result.review?.head, repo.head); }
  } finally {
    for (const [key, value] of Object.entries(before)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

test('正式複審保留基底、受審與突變材料，原文與 manifest 可核對', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const { result, observed, repo, box, iso } = await reviewRun({ shell: 'printf mutation-only > ../mutation/a.txt' });
  assert.equal(result.code, 0, result.summary.join('\n'));
  assert.ok(observed, '修正 runner 的正式材料建立後重跑本檔');
  assert.equal(observed.base, 'hello\n');
  assert.equal(observed.head, 'hello world\n');
  assert.equal(observed.mutation, observed.head);
  assert.equal(observed.archivedOut, 'TREE-ONLY-PUBLIC-VALUE\n');
  assert.ok(observed.material.includes('F3-UNCHANGED-PROMPT'));
  assert.ok(!observed.material.includes('不要跑整套 npm test'));
  assert.equal(observed.manifest.head, repo.head);
  assert.equal(observed.manifest.base, repo.base);
  assert.equal(observed.manifest.snapshots.head.files['a.txt'].sha256, hash(observed.head));
  assert.equal(observed.manifest.snapshots.mutation.files['a.txt'].sha256, hash(observed.mutation));
  assert.ok(result.review, '修正 runner 的成功收據後重跑本檔');
  assert.equal(result.review.reply, 'FAKE-REPLY');
  assert.equal(result.review.replySha256, hash(result.review.reply));
  assert.equal(result.review.source, 'Grok CLI');
  assert.equal(result.review.head, repo.head);
  assert.equal(result.review.manifestSha256, hash(JSON.stringify(observed.manifest, null, 2) + '\n'));
  assert.equal(existsSync(box), false);
  const saved = JSON.parse(readFileSync(join(iso.resultsRoot, readdirSync(iso.resultsRoot)[0], 'review-result.json'), 'utf8'));
  assert.equal(saved.replySha256, result.review.replySha256);
});

test('正式複審把本輪明確指定的模型、推理與固定合成 USER 傳進 CLI，不拿掃描設定或外層 USER 代替', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const previous = process.env.USER;
  process.env.USER = 'SYNTHETIC-OUTER-USER';
  try {
    const { result, iso } = await reviewRun({ args: { model: 'grok-4.6', effort: 'high' }, fake: { model: 'grok-4.6' }, shell: 'printf "%s\\n" "$@"; printf "REVIEW-USER=<%s>\\n" "${USER-NOT-PRESENT}"' });
    assert.equal(result.code, 0, result.summary.join('\n'));
    assert.ok(result.review, '修正 runner 正式複審回傳後重跑本檔');
    assert.ok(result.review.stdout.includes('--model\ngrok-4.6\n'));
    assert.ok(result.review.stdout.includes('--reasoning-effort\nhigh\n'));
    assert.ok(result.review.stdout.includes('REVIEW-USER=<group:everyone>\n'));
    assert.ok(!result.review.stdout.includes('SYNTHETIC-OUTER-USER'));
    const launch = JSON.parse(readFileSync(join(iso.resultsRoot, readdirSync(iso.resultsRoot)[0], 'launch.json'), 'utf8'));
    assert.equal(launch.env.USER, 'group:everyone');
  } finally {
    if (previous === undefined) delete process.env.USER; else process.env.USER = previous;
  }
});

test('正式複審在首次未信任 CLI 之前備妥材料與突變相依副本', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const files = ['src/a.txt', 'base/a.txt', 'mutation/a.txt', 'src/node_modules/eslint/package.json', 'mutation/node_modules/eslint/package.json', 'materials.md', 'review-manifest.json'];
  const versionProbe = files.map((file) => `[ -f ${file} ]`).join(' && ') + ' || exit 93';
  const { result } = await reviewRun({ versionProbe });
  assert.equal(result.code, 0, result.summary.join('\n'));
  assert.ok(result.review, '修正首次未信任 CLI 前的建置順序後重跑本檔');
});

for (const purpose of ['review', 'scan']) {
  test(`${purpose === 'review' ? '正式複審' : '掃描'}在首次未信任 CLI 前完成可信父寫，版本程式植鏈後不覆寫盒外標記`, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
    const root = keep(mkdtempSync(join(tmpdir(), 'grok-parent-write-')));
    const outside = join(root, 'owned-marker.txt');
    const marker = `SYNTHETIC-PARENT-WRITE-${purpose}\n`;
    writeFileSync(outside, marker);
    const outFile = join(root, 'scan-result.txt');
    const files = ['canary-inside.txt', 'materials.md', 'src/a.txt', 'src/node_modules/eslint/package.json',
      ...(purpose === 'review' ? ['base/a.txt', 'mutation/a.txt', 'mutation/node_modules/eslint/package.json', 'review-manifest.json', 'full.diff', 'round.diff'] : [])];
    const quote = (/** @type {string} */ value) => `'${value.replace(/'/g, "'\\''")}'`;
    const versionProbe = `${files.map((file) => `[ -f ${quote(file)} ]`).join(' && ')} && printf READY > tmp/parent-write-ready || printf NOT_READY > tmp/parent-write-ready; printf 'VERSION\\n' >> tmp/version-events; rm -f canary-inside.txt; ln -s ${quote(outside)} canary-inside.txt || exit 94`;
    let canaryCalls = 0;
    let readiness = '', versionEvents = '', linkTarget = '';
    // 此假 canary 只重現固定父寫點，不量真金絲雀的全機探針或沙箱能力。
    const { result } = await reviewRun({
      args: { purpose, ...(purpose === 'scan' ? { outFile } : {}) }, versionProbe,
      deps: { runCanary: async (/** @type {string} */ box) => {
        canaryCalls++;
        writeFileSync(join(box, 'canary-inside.txt'), 'INSIDE-OK\n');
        return { code: 0, lines: ['（本題可信父寫完成）'] };
      } },
      onLog: (/** @type {string} */ line, /** @type {string} */ box) => {
        if (!line.startsWith('複審開始：') && !line.startsWith('掃描開始：')) return;
        const ready = join(box, 'tmp', 'parent-write-ready');
        const events = join(box, 'tmp', 'version-events');
        readiness = existsSync(ready) ? readFileSync(ready, 'utf8') : 'MISSING';
        versionEvents = existsSync(events) ? readFileSync(events, 'utf8') : '';
        const inside = join(box, 'canary-inside.txt');
        linkTarget = existsSync(inside) && lstatSync(inside).isSymbolicLink() ? readlinkSync(inside) : '';
      },
    });
    assert.equal(result.code, 0, result.summary.join('\n'));
    assert.equal(canaryCalls, 1, '修正可信 canary 接線後重跑本檔');
    assert.equal(versionEvents, 'VERSION\n', '修正版本查詢接線後重跑本檔');
    assert.equal(linkTarget, outside, '修正本題假版本的植鏈操作後重跑本檔');
    assert.equal(readFileSync(outside, 'utf8'), marker, '修正首次未信任 CLI 與可信父寫順序後重跑本檔');
    assert.equal(readiness, 'READY', '修正原始碼、相依、材料與可信 canary 的前置順序後重跑本檔');
    if (purpose === 'review') assert.ok(result.review, '修正正式結果產生路徑後重跑本檔');
    else assert.equal(readFileSync(outFile, 'utf8'), 'FAKE-REPLY', '修正掃描輸出接線後重跑本檔');
  });
}

for (const [label, shell] of [
  ['受審檔', 'printf changed > a.txt'],
  ['基底檔', 'printf changed > ../base/a.txt'],
  ['新增檔', 'printf added > new.txt'],
  ['manifest', 'printf changed > ../review-manifest.json'],
  ['原始差異', 'printf changed > ../full.diff'],
  ['提示材料', 'printf changed > ../materials.md'],
]) test(`正式複審在執行後發現${label}被改，不產生正式結果`, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const { result, iso, box } = await reviewRun({ shell });
  assert.equal(result.code, 2, '修正 runner 的快照前後比對後重跑本檔');
  assert.equal(result.review, undefined);
  assert.deepEqual(readdirSync(iso.resultsRoot), []);
  assert.equal(existsSync(box), false);
});

test('正式複審安全鏈失敗、沒有原文或模型足跡時不產生正式結果', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  for (const options of [{ deps: { runCanary: fakeCanary(1) } }, { fake: { reply: '' } }, { fake: { noToolFootprint: true } }, { fake: { status: 1 } }, { fake: { model: undefined } }]) {
    const { result, iso } = await reviewRun(options);
    assert.equal(result.code, 2, result.summary.join('\n'));
    assert.equal(result.review, undefined);
    assert.deepEqual(readdirSync(iso.resultsRoot), []);
  }
});

test('正式複審接受已登記的 4.6 以上單一或混合模型，保留指定值與實際投影', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const models = ['grok-4.6', 'grok-4.6-build', 'grok-4.7', 'grok-4.7-build'];
  for (let bits = 1; bits < (1 << models.length); bits++) {
    const selected = models.filter((_, i) => bits & (1 << i));
    const { result, iso, box } = await reviewRun({ fake: { model: selected[0], sessionLines: selected.map(model_id => JSON.stringify({ model_id })) } });
    assert.equal(result.code, 0, result.summary.join('\n'));
    assert.ok(result.review, '模型資格合格仍須取得完整正式結果');
    assert.equal(result.review.model, 'grok-4.7');
    assert.equal(result.review.effort, 'xhigh');
    assert.deepEqual(result.review.observedModels, selected);
    assert.equal(result.review.modelFloor, '4.6');
    assert.equal(result.review.modelQualified, true);
    assert.ok(result.review.recipe.includes(`模型=${selected.join('＋')}｜`));
    assert.equal(readdirSync(iso.resultsRoot).length, 1);
    const saved = JSON.parse(readFileSync(join(iso.resultsRoot, readdirSync(iso.resultsRoot)[0], 'review-result.json'), 'utf8'));
    assert.deepEqual(saved.observedModels, selected);
    assert.equal(existsSync(box), false);
  }
});

test('正式複審模型核對失敗只回已核集合，仍清除未合格結果', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const unknown = 'SYNTHETIC-UNRECOGNIZED-MODEL-61713';
  const hostile = '/synthetic/account/SENTINEL-61713\\t';
  const overLimit = JSON.stringify({ model_id: 'grok-4.6', nodes: Array(MODEL_WALK_MAX_NODES).fill(0) });
  for (const [fake, expected] of [
    [{ model: 'grok-4.5' }, '查不出來'],
    [{ model: 'grok-4.8' }, '查不出來'],
    [{ model: 'grok-4.7-unregistered' }, '查不出來'],
    [{ model: undefined }, '查不出來'],
    [{ model: unknown }, '查不出來'],
    [{ sessionLines: ['{"model_id":"grok-4.5"}'] }, 'grok-4.7'],
    [{ sessionLines: [JSON.stringify({ model_id: hostile })] }, 'grok-4.7'],
    [{ sessionLines: [overLimit] }, 'grok-4.7'],
    [{ model: undefined, sessionLines: [overLimit] }, '查不出來'],
    [{ model: undefined, sessionLines: [overLimit, JSON.stringify({ model_id: unknown })] }, '查不出來'],
    [{ sessionLines: [overLimit, JSON.stringify({ model_id: unknown })] }, 'grok-4.7'],
    [{ model: undefined, sessionLines: ['{"model_id":"grok-4.6"}', overLimit, JSON.stringify({ model_id: unknown })] }, 'grok-4.6'],
    [{ sessionLines: ['{"model_id":"grok-4.6"}', '{"model_id":61713}'] }, 'grok-4.6＋grok-4.7'],
  ]) {
    const { result, iso, box } = await reviewRun({ fake });
    assert.equal(result.code, 2);
    assert.equal(result.review, undefined);
    const diagnostic = result.summary.find(line => line.includes('實際模型紀錄')) ?? '';
    assert.equal(diagnostic, `⛔ 正式複審的實際模型紀錄不完整或未符合已登記的 4.6 以上資格；模型紀錄摘要：${expected}。核對模型與 session 格式後重跑 scripts/grok-review.js`);
    assert.ok(!diagnostic.includes(unknown) && !diagnostic.includes('61713'), '陌生值與未信任計數不能進診斷文字');
    assert.deepEqual(readdirSync(iso.resultsRoot), []);
    assert.equal(existsSync(box), false);
  }
});

for (const [label, options] of [
  ['JSONL 截斷', { fake: { sessionLines: ['{"model_id":"grok-4.6"'] } }],
  ['JSON 截斷', { shell: `printf '%s' '{"model_id":"grok-4.6"' > "$ws/fake-session/model.json"` }],
  ['JSONL 非 UTF-8', { shell: `printf '{"model_id":"grok-4.7","note":"\\377"}' > "$ws/fake-session/model.jsonl"` }],
  ['JSON 非 UTF-8', { shell: `printf '{"model_id":"grok-4.7","note":"\\377"}' > "$ws/fake-session/model.json"` }],
  ['JSON 空內容', { shell: ': > "$ws/fake-session/model.json"' }],
]) {
  test(`正式複審拒收損毀模型紀錄：${label}，有效工具與模型足跡不能掩蓋它`, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
    const { result, iso, box } = await reviewRun(options);
    assert.equal(result.code, 2, '修正正式用途的模型日誌完整性檢查後重跑本檔');
    assert.equal(result.review, undefined);
    assert.deepEqual(readdirSync(iso.resultsRoot), []);
    assert.equal(existsSync(box), false);
    assert.ok(result.summary.some((line) => line.includes('模型紀錄無法完整解碼或解析')), '需走到模型日誌完整性檢查，不能借前置失敗冒充拒收');
  });

  test(`掃描保留損毀模型紀錄的既有判準：${label}`, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
    const { result, iso, box } = await reviewRun({ ...options, args: { purpose: 'scan' } });
    assert.equal(result.code, 0, result.summary.join('\n'));
    assert.equal(result.review, undefined);
    assert.equal(readdirSync(iso.resultsRoot).length, 1);
    assert.equal(existsSync(box), false);
    assert.ok(result.summary.some((line) => line.includes('模型=grok-4.7')));
  });
}


test('完整 root final 與 CLI 進度分列保存，Unicode 範圍使用 UTF-8 bytes', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const prefix = '進度🙂\n';
  const { result, iso, logs } = await reviewRun({ shell: `printf '%s' '${prefix}'` });
  assert.equal(result.code, 0, result.summary.join('\n'));
  assert.ok(result.review);
  assert.equal(result.review.reply, 'FAKE-REPLY');
  assert.equal(result.review.stdout, prefix + 'FAKE-REPLY');
  assert.equal(result.review.stdoutSha256, hash(prefix + 'FAKE-REPLY'));
  assert.equal(result.review.selection.byteStart, Buffer.byteLength(prefix));
  const saved = JSON.parse(readFileSync(join(iso.resultsRoot, readdirSync(iso.resultsRoot)[0], 'review-result.json'), 'utf8'));
  assert.deepEqual(saved, result.review);
  assert.ok(!logs.some(line => line.startsWith('final-key-reason=')));
});

for (const [name, code, shell] of [
  ['缺 root transcript', 'TRANSCRIPT_MISSING', 'rm "$ws/fake-session/chat_history.jsonl"'],
  ['最後 user 不能倒找 assistant', 'FINAL_KEYS', `printf '%s\n' '{"type":"user","content":"FAKE-REPLY"}' >> "$ws/fake-session/chat_history.jsonl"`],
  ['多 root', 'ROOT_CARDINALITY', 'mkdir "$ws/00000000-0000-4000-8000-000000000002"; cp "$ws/fake-session/chat_history.jsonl" "$ws/00000000-0000-4000-8000-000000000002/chat_history.jsonl"'],
  ['重複 stdout', 'UNIQUE_MATCH', "printf 'FAKE-REPLY'"],
  ['非 final 機器人標記', 'PREFIX_MARKER', "printf '🤖 假前綴\\n'"],
]) test(`安全 runner 不對不明 final fallback stdout：${name}`, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const { result, iso, box, logs } = await reviewRun({ shell });
  assert.equal(result.code, 2, result.summary.join('\n'));
  assert.ok(result.summary.some(line => line.includes(`final-selection=${code}`)));
  assert.ok(!logs.join('\n').includes('🤖 假前綴'));
  assert.equal(result.review, undefined); assert.deepEqual(readdirSync(iso.resultsRoot), []);
  assert.equal(existsSync(box), false);
});

test('final 選取不能蓋過完整 stdout 的 DLP 事故', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const live = 'SYNTHETIC-FINAL-LIVE-SENTINEL-ONLY';
  const { result, iso } = await reviewRun({ shell: `printf '%s' '${live}'`, deps: { liveSecret: live } });
  assert.equal(result.code, 1, result.summary.join('\n')); assert.equal(result.review, undefined);
  assert.ok(!result.summary.some(line => line.includes('final-selection=')));
  const directory = join(iso.resultsRoot, readdirSync(iso.resultsRoot)[0]);
  assert.equal(existsSync(join(directory, 'review-result.json')), false);
  assert.equal(existsSync(join(directory, 'incident.json')), true);
});


for (const [name, options] of [
  ['模型', { fake: { model: 'grok-4.5' } }],
  ['材料', { shell: 'printf changed > a.txt' }],
  ['行為足跡', { fake: { noToolFootprint: true } }],
  ['掃前試探', { deps: { runCanary: fakeCanary(1) } }],
]) test(`前置安全檢查拒收時不產生 selector 碼或保留失敗結果：${name}`, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const shell = (options.shell ?? '') + '\nrm "$ws/fake-session/chat_history.jsonl"';
  const { result, iso, logs, box } = await reviewRun({ ...options, shell });
  assert.equal(result.code, 2);
  assert.ok(!logs.some(line => line.includes('final-selection=') || line.includes('final-root-structure=') || line.includes('final-key-reason=')));
  assert.equal(result.review, undefined);
  assert.deepEqual(readdirSync(iso.resultsRoot), []);
  assert.equal(existsSync(box), false);
});

test('DLP 拒收時不以 selector 診斷留下原文或正式結果', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const { result, iso, logs } = await reviewRun({ shell: 'printf "%s" "fake-owner@example.test"; rm "$ws/fake-session/chat_history.jsonl"' });
  assert.equal(result.code, 1);
  assert.ok(!logs.some(line => line.includes('final-selection=') || line.includes('final-root-structure=') || line.includes('final-key-reason=')));
  const directory = join(iso.resultsRoot, readdirSync(iso.resultsRoot)[0]);
  assert.deepEqual(readdirSync(directory), ['incident.json', 'launch.json']);
  assert.ok(!readFileSync(join(directory, 'incident.json'), 'utf8').includes('fake-owner@example.test'));
  assert.equal(result.review, undefined);
});


for (const [name, shell, expected] of [
  ['多 UUID', 'mkdir "$ws/00000000-0000-4000-8000-000000000002"; cp "$ws/fake-session/chat_history.jsonl" "$ws/00000000-0000-4000-8000-000000000002/chat_history.jsonl"',
    { rootComponents: 'MULTIPLE', uuidComponents: 'MULTIPLE', exactUuidTranscripts: 'MULTIPLE', directWorkspaceFilePresent: false, nonUuidNestedComponentPresent: false, otherWorkspaceTopComponentPresent: false, equivalentEncodedWorkspacePresent: false }],
]) test(`安全 runner 在既有拒收之後只印 root 有限結構且清掉原材料：${name}`, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const { result, iso, box, logs } = await reviewRun({ shell });
  assert.equal(result.code, 2, result.summary.join('\n')); assert.equal(result.review, undefined);
  assert.ok(result.summary.some(line => line.includes('final-selection=ROOT_CARDINALITY')));
  const projected = logs.filter(line => line.startsWith('final-root-structure='));
  assert.equal(projected.length, 1);
  assert.deepEqual(JSON.parse(projected[0].slice('final-root-structure='.length)), expected);
  assert.ok(!projected[0].includes('SYNTHETIC')); assert.ok(!projected[0].includes(box));
  assert.ok(!logs.some(line => line.startsWith('final-key-reason=')));
  assert.deepEqual(readdirSync(iso.resultsRoot), []); assert.equal(existsSync(box), false);
});


test('直層 prompt_history 保留全快照稽核，正式選取只取 UUID transcript', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const metadata = JSON.stringify({ type: 'assistant', content: '🤖 合成 metadata 假結論', model_id: 'grok-4.7', model_fingerprint: 'synthetic', reasoning_effort: 'xhigh' });
  const { result, iso, box, logs } = await reviewRun({ shell: `printf '%s\\n' '${metadata}' > "$ws/prompt_history.jsonl"` });
  assert.equal(result.code, 0, result.summary.join('\n'));
  assert.equal(result.review.reply, 'FAKE-REPLY');
  assert.ok(result.review.selection.transcriptPath.endsWith('/00000000-0000-4000-8000-000000000001/chat_history.jsonl'));
  assert.ok(!logs.some(line => line.startsWith('final-root-structure=')));
  assert.equal(readdirSync(iso.resultsRoot).length, 1); assert.equal(existsSync(box), false);
});

for (const [name, target] of [
  ['預期 workspace 直層', '"$ws/metadata.json"'],
  ['其他 workspace 直層', '"$GROK_HOME/sessions/%2Fother%2Fsrc/metadata.json"'],
]) test(`直層檔排除候選仍不能躲過 DLP：${name}`, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const { result, iso, box, logs } = await reviewRun({ shell: `mkdir -p "$GROK_HOME/sessions/%2Fother%2Fsrc"; printf '%s\\n' '{"note":"fake-owner@example.test"}' > ${target}` });
  assert.equal(result.code, 1, result.summary.join('\n')); assert.equal(result.review, undefined);
  assert.ok(!logs.some(line => line.includes('final-selection=') || line.includes('final-root-structure=')));
  const directory = join(iso.resultsRoot, readdirSync(iso.resultsRoot)[0]);
  assert.deepEqual(readdirSync(directory), ['incident.json', 'launch.json']);
  assert.ok(!readFileSync(join(directory, 'incident.json'), 'utf8').includes('fake-owner@example.test'));
  assert.equal(existsSync(box), false);
});

for (const [name, data] of [
  ['低階模型', '{"type":"assistant","model_id":"grok-4.5"}'],
  ['壞 JSON', '{BROKEN-SYNTHETIC-JSON'],
]) test(`直層檔排除候選仍受解析與模型稽核：${name}`, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const { result, iso, box, logs } = await reviewRun({ shell: `printf '%s\\n' '${data}' > "$ws/metadata.json"` });
  assert.equal(result.code, 2, result.summary.join('\n')); assert.equal(result.review, undefined);
  assert.ok(result.summary.some(line => line.includes('模型')));
  assert.ok(!logs.some(line => line.includes('final-selection=') || line.includes('final-root-structure=')));
  assert.deepEqual(readdirSync(iso.resultsRoot), []); assert.equal(existsSync(box), false);
});



const flowHint = "核對 scripts/grok-scan.js 的正式輸出／來源帳接線；重跑 node --test test/grok-scan-flow-review.test.js";
for (const channel of ['stdout', 'stderr']) {
  test('正式複審輸出上限拒收與清理：' + channel, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
    const shell = "/usr/bin/head -c 8388609 /dev/zero | /usr/bin/tr '\\000' 'q'" + (channel === 'stderr' ? ' >&2' : '');
    const { result, logs, iso, box, observed } = await reviewRun({ shell });
    assert.ok(observed, ('須已建立本題材料並走到模型啟動') + '；' + flowHint);
    assert.equal(result.code, 2, flowHint);
    assert.equal(result.review, undefined, flowHint);
    assert.ok(result.summary.some(line => line.includes('任一通道超過 8388608 UTF-16 碼元')), flowHint);
    assert.ok(logs.some(line => line.includes('grok 退出碼 0')), flowHint);
    assert.ok(!logs.some(line => line.startsWith('final-key-reason=')), flowHint);
    assert.deepEqual(readdirSync(iso.resultsRoot), [], flowHint);
    assert.equal(existsSync(box), false, flowHint);
    assert.ok(!logs.join('\n').includes('q'.repeat(200)), ('失敗摘要不帶可控輸出') + '；' + flowHint);
  });
}

async function isolatedSourceRunner() {
  const root = keep(mkdtempSync(join(tmpdir(), 'runner-disk-source-')));
  const sourceRoot = new URL('../', import.meta.url);
  for (const item of captureDiskSnapshot('runner', 'before-box').files) {
    const target = join(root, item.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(new URL(item.path, sourceRoot)));
  }
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  const module = await import(pathToFileURL(join(root, 'scripts/grok-scan.js')).href);
  return { root, runner: module.runScan };
}

test('有限磁碟來源帳沿正式用途保存，實際 relay 與宣告程式分列', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const own = await isolatedSourceRunner(), relay = fakeRelay();
  const marker = join(dirname(relay), 'started.txt');
  writeFileSync(relay, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'actual-relay-started');\n` + readFileSync(relay, 'utf8'));
  const decoy = '// synthetic reviewed repository decoy\n';
  const { result } = await reviewRun({ runner: own.runner, repoFiles: { 'scripts/grok-scan.js': decoy, 'scripts/grok-review.js': decoy }, deps: { relayScript: relay } });
  assert.equal(result.code, 0, (result.summary.join('\n')) + '；' + flowHint);
  assert.equal(readFileSync(marker, 'utf8'), 'actual-relay-started', flowHint);
  const ledger = result.review.diskLedger;
  verifyDiskLedger(ledger, 'runner');
  assert.equal(result.review.diskLedgerSha256, diskLedgerSha256(ledger, 'runner'), flowHint);
  assert.deepEqual(ledger.snapshots.map(x => x.phase), ['before-box', 'before-relay-spawn', 'before-runner-result'], flowHint);
  for (const snapshot of ledger.snapshots) {
    assert.equal(snapshot.actualRelay.role, 'test-substitute', flowHint);
    assert.equal(snapshot.actualRelay.sha256, hash(readFileSync(relay)), flowHint);
    const runner = snapshot.files.find(x => x.path === 'scripts/grok-scan.js');
    assert.equal(runner.sha256, hash(readFileSync(join(own.root, 'scripts/grok-scan.js'))), flowHint);
    assert.notEqual(runner.sha256, hash(decoy), flowHint);
  }
  const saved = JSON.parse(readFileSync(join(result.review.resultsDir, 'disk-source-ledger.json'), 'utf8'));
  assert.deepEqual(saved, ledger, flowHint);
  const launch = JSON.parse(readFileSync(join(result.review.resultsDir, 'launch.json'), 'utf8'));
  assert.deepEqual(launch.beforeBoxDiskSnapshot, ledger.snapshots[0], flowHint);
  const runnerFile = ledger.snapshots[0].files.find(x => x.path === 'scripts/grok-scan.js');
  const profileFile = ledger.snapshots[0].files.find(x => x.path === 'scripts/grok-sandbox.sb');
  assert.equal(launch.scanScriptSha256, runnerFile.sha256, flowHint);
  assert.equal(launch.profileSha256, profileFile.sha256, flowHint);
  assert.ok(result.review.recipe.includes('runner 建盒前磁碟快照 sha256=' + runnerFile.sha256.slice(0, 12)), flowHint);
});

test('有限磁碟來源前置缺檔在建盒及金絲雀前拒收', async () => {
  const own = await isolatedSourceRunner();
  rmSync(join(own.root, 'scripts/grok-review.js'));
  let probes = 0;
  const { result, box, iso } = await reviewRun({ runner: own.runner, deps: { runCanary: async () => { probes++; return { code: 0, lines: [] }; } } });
  assert.equal(result.code, 2, flowHint);
  assert.equal(probes, 0, flowHint);
  assert.equal(box, '', flowHint);
  assert.deepEqual(readdirSync(iso.resultsRoot), [], flowHint);
  assert.ok(result.summary.some(line => line.includes('有限磁碟來源快照前置核對失敗')), flowHint);
});

test('有限磁碟來源在 relay 啟動前變動，即停止正式模型並清理', { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
  const own = await isolatedSourceRunner();
  let changed = false;
  const { result, box, iso, observed } = await reviewRun({ runner: own.runner, deps: { runCanary: async () => {
    writeFileSync(join(own.root, 'scripts/grok-review.js'), '// changed private source\n'); changed = true;
    return { code: 0, lines: [] };
  } } });
  assert.equal(changed, true, flowHint);
  assert.equal(result.code, 2, flowHint);
  assert.equal(observed, undefined, flowHint);
  assert.equal(result.review, undefined, flowHint);
  assert.ok(result.summary.some(line => line.includes('在 relay 啟動前不一致')), flowHint);
  assert.equal(existsSync(box), false, flowHint);
  assert.deepEqual(readdirSync(iso.resultsRoot), [], flowHint);
});

for (const target of ['declared-source', 'actual-relay']) {
  test('有限磁碟來源後置變動拒收並清理：' + target, { skip: !SANDBOX_OK && SKIP_AFTER_CANARY }, async () => {
    const own = await isolatedSourceRunner(), relay = fakeRelay();
    let changed = false;
    const { result, box, iso, observed, logs } = await reviewRun({ runner: own.runner, deps: { relayScript: relay }, onLog: line => {
      if (!line.startsWith('複審開始：')) return;
      const path = target === 'actual-relay' ? relay : join(own.root, 'scripts/grok-review.js');
      writeFileSync(path, readFileSync(path, 'utf8') + '\n// private post-observation change\n'); changed = true;
    } });
    assert.equal(changed, true, flowHint);
    assert.ok(observed, flowHint);
    assert.ok(logs.some(line => line.includes('grok 退出碼 0')), flowHint);
    assert.equal(result.code, 2, flowHint);
    assert.equal(result.review, undefined, flowHint);
    assert.ok(result.summary.some(line => line.includes('有限磁碟來源快照後置核對失敗')), flowHint);
    assert.equal(existsSync(box), false, flowHint);
    assert.deepEqual(readdirSync(iso.resultsRoot), [], flowHint);
  });
}
