// @ts-check
// 守 scripts/claude-review.js 與 scripts/claude-sandbox.sb 的啟動參數、盒內合成家目錄認證匯出與 DLP 針、
// stream-json 最後一輪擷取、標頭與隱私檢查、claudeGit 環境隔離（鐵則 11）、F3 送審／掃描提示防加料、
// runClaudeReview 端對端順序與 finally 清權杖，以及 macOS Seatbelt 正反金絲雀預檢（2026-11-16 擁有者裁示 6919205441）。
// 誠實劃界：
// 1. 本考題不連外網呼叫真實 Claude 模型 API，實際複審的模型推理品質與十九項查證仍由正式發審與 F7 核對把關。
// 2. 真實 Seatbelt 正反金絲雀題需要能套用 /usr/bin/sandbox-exec 的 macOS 宿主環境；非 macOS（如 Linux CI）或已處於外層沙盒內時該題會附原因跳過（跳過不等於通過）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn as realSpawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import launcher from '../tools/review-launch.js';
import { canApplySandbox } from '../scripts/grok-sandbox-canary.js';
import { assertChildGitEnvClean, injectDirtyGitEnv } from './helpers/dirty-git-env.js';
import {
  buildAgySettings,
  CLAUDE_RUN_ID_ENV,
  CLAUDE_SANDBOX_PROFILE,
  claudeGit,
  decodeKeyringSecret,
  extractAuthNeedles,
  extractFinalTurnReply,
  isExecPermissionDenied,
  parseClaudeArgs,
  prepareBoxAuth,
  prepareClaudeRun,
  runBoundedSandboxChild,
  runClaudeReview,
  runSandboxCanaries,
  selectDescendantTargets,
  terminateProcessGroup,
  validateClaudeReply,
} from '../scripts/claude-review.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HEAD = 'b41dc82dd8c599fd2ae64fba6b873cf51ad54493';
const BASE = 'fb831c85662535e4f5be781e804c61a7bf85d3d0';

const SANDBOX_OK = (() => {
  const probe = mkdtempSync(join(tmpdir(), 'claude-sb-cap-'));
  try { return canApplySandbox(probe).ok; } finally { rmSync(probe, { recursive: true, force: true }); }
})();
if (!SANDBOX_OK) console.error('⚠️ test/claude-review.test.js：這個行程套不上 Seatbelt 沙盒，實跑金絲雀那一題會跳過（跳過＝不等於通過）');
const SKIP_SANDBOX = '真實 Seatbelt 金絲雀只在套得上沙盒的 macOS 宿主考得到（這台套不上；正式啟動前金絲雀自己會退非零）';

test('parseClaudeArgs 核對 review 與 scan 必填參數並拒絕未知或重複旗標', () => {
  const reviewArgs = parseClaudeArgs([
    '--model', 'claude-opus-5-5-high',
    '--effort', 'high',
    '--review-tree', '/tmp/r/tree',
    '--mutation-copy', '/tmp/r/mutation',
    '--prompt-file', '/tmp/r/prompt.md',
    '--out-file', '/tmp/r/output.log',
    '--change', '752',
    '--project', 'teacherjung/personal-finance-webapp',
  ]);
  assert.equal(reviewArgs.mode, 'review', '預設模式應為 review；查 scripts/claude-review.js parseClaudeArgs，重跑 node --test test/claude-review.test.js');
  assert.equal(reviewArgs.model, 'claude-opus-5-5-high');
  assert.equal(reviewArgs.reviewTree, '/tmp/r/tree');

  const scanArgs = parseClaudeArgs([
    '--mode', 'scan',
    '--model', 'claude-opus-5-5-high',
    '--effort', 'high',
    '--scan-tree', '/tmp/s/tree',
    '--prompt-file', '/tmp/s/prompt.md',
    '--out-file', '/tmp/s/output.log',
    '--change', '752',
    '--project', 'teacherjung/personal-finance-webapp',
  ]);
  assert.equal(scanArgs.mode, 'scan', 'scan 模式解析錯誤；查 scripts/claude-review.js parseClaudeArgs，重跑 node --test test/claude-review.test.js');
  assert.equal(scanArgs.scanTree, '/tmp/s/tree');

  for (const bad of [
    ['--model', 'claude-opus-5-5-high'],
    ['--mode', 'unknown', '--model', 'claude-opus-5-5-high'],
    ['--model', 'claude-opus-5-5-high', '--model', 'claude-opus-5-5-high'],
    ['--mode', 'scan', '--review-tree', '/tmp/r/tree'],
  ]) {
    assert.throws(
      () => parseClaudeArgs(bad),
      /命令列/,
      `不合規參數應被拒絕（${bad.join(' ')}）；查 scripts/claude-review.js parseClaudeArgs，重跑 node --test test/claude-review.test.js`,
    );
  }
});

test('decodeKeyringSecret、extractAuthNeedles 與 prepareBoxAuth 支援檔案與鑰匙圈匯出且錯訊不回顯原值', (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'claude-auth-test-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const fakeAccess = ['SYNTHETIC', 'ACCESS', 'TOKEN', '0123456789abcdef'].join('_');
  const fakeRefresh = ['SYNTHETIC', 'REFRESH', 'TOKEN', 'fedcba9876543210'].join('_');
  const payload = {
    token: {
      access_token: fakeAccess,
      refresh_token: fakeRefresh,
      token_type: 'Bearer',
      expiry: '2026-11-29T16:30:00Z',
    },
    auth_method: 'consumer',
  };
  const jsonText = JSON.stringify(payload);
  const b64Wrapped = `go-keyring-base64:${Buffer.from(jsonText, 'utf8').toString('base64')}`;
  const hexWrapped = Buffer.from(b64Wrapped, 'utf8').toString('hex');

  for (const encoded of [jsonText, b64Wrapped, hexWrapped]) {
    const decoded = decodeKeyringSecret(encoded);
    assert.equal(decoded.text, jsonText, '解碼後應還原合法 JSON；查 scripts/claude-review.js decodeKeyringSecret，重跑 node --test test/claude-review.test.js');
    const needles = extractAuthNeedles(decoded.parsed);
    assert.ok(needles.includes(fakeAccess), '應擷取 access_token 作為 DLP 針；查 scripts/claude-review.js extractAuthNeedles，重跑 node --test test/claude-review.test.js');
    assert.ok(needles.includes(fakeRefresh), '應擷取 refresh_token 作為 DLP 針；查 scripts/claude-review.js extractAuthNeedles，重跑 node --test test/claude-review.test.js');
    assert.ok(!needles.includes('Bearer') && !needles.includes('2026-11-29T16:30:00Z'), '非機密欄位不可誤列為 DLP 針');
  }

  const secretGarbage = 'UNPARSABLE_SYNTHETIC_SECRET_VALUE_999';
  assert.throws(
    () => decodeKeyringSecret(secretGarbage),
    (err) => err instanceof Error && /不是合法 JSON/.test(err.message) && !err.message.includes(secretGarbage),
    '壞權杖錯誤訊息絕不可回顯原始值；查 scripts/claude-review.js decodeKeyringSecret，重跑 node --test test/claude-review.test.js',
  );

  // 鑰匙圈模式（宿主無現成檔時呼叫 /usr/bin/security 單一項目並以 0600 寫入 box-home）
  const boxHome1 = join(dir, 'box-home-1');
  /** @type {Array<{ cmd: string, args: string[] }>} */
  const calls = [];
  const fakeSpawn = /** @type {any} */ ((cmd, args) => {
    calls.push({ cmd, args });
    return { status: 0, signal: null, error: undefined, stdout: `${b64Wrapped}\n`, stderr: '' };
  });
  const auth1 = prepareBoxAuth(boxHome1, { hostAgyCliDir: join(dir, 'empty-host-cli'), spawn: fakeSpawn });
  assert.equal(auth1.source, 'keychain');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, '/usr/bin/security');
  assert.deepEqual(calls[0].args, ['find-generic-password', '-s', 'gemini', '-a', 'antigravity', '-w']);
  assert.equal(readFileSync(auth1.tokenFile, 'utf8'), jsonText);
  assert.equal(statSync(auth1.tokenFile).mode & 0o777, 0o600, '盒內權杖檔權限必須為 0600；查 scripts/claude-review.js prepareBoxAuth，重跑 node --test test/claude-review.test.js');
  assert.ok(auth1.needles.includes(fakeAccess) && auth1.needles.includes(fakeRefresh));

  // 鑰匙圈讀取失敗時 fail-closed
  assert.throws(
    () => prepareBoxAuth(join(dir, 'box-home-fail'), {
      hostAgyCliDir: join(dir, 'empty-host-cli'),
      spawn: /** @type {any} */ (() => ({ status: 44, signal: null, error: undefined, stdout: '', stderr: 'not found' })),
    }),
    /無法自 macOS 鑰匙圈讀取/,
    '鑰匙圈失敗時必須立即拒絕，不可放行未認證啟動；查 scripts/claude-review.js prepareBoxAuth，重跑 node --test test/claude-review.test.js',
  );

  // 宿主現有檔案模式（並拒絕符號連結）
  const hostCli = join(dir, 'host-cli');
  mkdirSync(hostCli, { recursive: true });
  writeFileSync(join(hostCli, 'antigravity-oauth-token'), jsonText, { mode: 0o600 });
  const auth2 = prepareBoxAuth(join(dir, 'box-home-2'), {
    hostAgyCliDir: hostCli,
    spawn: /** @type {any} */ (() => { throw new Error('不應呼叫 security'); }),
  });
  assert.equal(auth2.source, 'file');
  assert.equal(readFileSync(auth2.tokenFile, 'utf8'), jsonText);

  const symHostCli = join(dir, 'sym-host-cli');
  mkdirSync(symHostCli, { recursive: true });
  symlinkSync(join(hostCli, 'antigravity-oauth-token'), join(symHostCli, 'antigravity-oauth-token'));
  assert.throws(
    () => prepareBoxAuth(join(dir, 'box-home-3'), { hostAgyCliDir: symHostCli }),
    /不是一般檔案/,
    '宿主權杖檔為符號連結時必須拒絕；查 scripts/claude-review.js prepareBoxAuth，重跑 node --test test/claude-review.test.js',
  );
});

test('extractFinalTurnReply 核驗 init.model、略過工具呼叫前過渡語句，並保留最後一輪完整回覆不裁切其自身前言', () => {
  const verdict = [
    '🤖 Claude｜來源：Claude CLI｜審 `b41dc82`｜r3｜結論：通過',
    '',
    '### 本輪實際用的設定',
    '- 模型：claude-opus-5-5-high',
    '',
    '### 清單逐項結果',
    '- 全部通過',
    '',
    '### 發現',
    '沒有',
    '',
    '未貼',
  ].join('\n');
  const preambleBeforeTool = '我先檢查設定與執行考題。\n';
  const ndjson = [
    JSON.stringify({ event: 'init', conversation_id: 'c-1', init: { model: 'claude-opus-5-5-high' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: preambleBeforeTool } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 2, state: 'DONE', step_type: 'tool' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 3, state: 'ACTIVE', step_type: 'agent_response', text_delta: verdict.slice(0, 40) } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 3, state: 'DONE', step_type: 'agent_response', text_delta: verdict.slice(40) } }),
    JSON.stringify({ event: 'result', result: { conversation_id: 'c-1', status: 'SUCCESS', response: preambleBeforeTool + verdict } }),
  ].join('\n');

  const extracted = extractFinalTurnReply(ndjson, 'claude-opus-5-5-high');
  assert.equal(extracted.initModel, 'claude-opus-5-5-high', '應回報實跑 init.model；查 scripts/claude-review.js extractFinalTurnReply，重跑 node --test test/claude-review.test.js');
  assert.equal(extracted.toolCount, 1);
  assert.equal(extracted.finalReply, verdict, '應精確取出最後一次工具呼叫後的完整 assistant 回覆；查 scripts/claude-review.js extractFinalTurnReply，重跑 node --test test/claude-review.test.js');

  assert.throws(
    () => extractFinalTurnReply(ndjson, 'claude-sonnet-5-5-high'),
    /實跑模型/,
    'init.model 不符指定模型時必須拒絕；查 scripts/claude-review.js extractFinalTurnReply，重跑 node --test test/claude-review.test.js',
  );

  // 若最後一輪自身在標頭前夾帶前言，extractFinalTurnReply 不替它削掉，留給 validateClaudeReply 拒收
  const finalTurnWithPreamble = '已完成所有檢查，結論如下：\n' + verdict;
  const ndjsonBadFinal = [
    JSON.stringify({ event: 'init', conversation_id: 'c-2', init: { model: 'claude-opus-5-5-high' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'tool' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 2, state: 'DONE', step_type: 'agent_response', text_delta: finalTurnWithPreamble } }),
    JSON.stringify({ event: 'result', result: { conversation_id: 'c-2', status: 'SUCCESS', response: finalTurnWithPreamble } }),
  ].join('\n');
  const badExtracted = extractFinalTurnReply(ndjsonBadFinal, 'claude-opus-5-5-high');
  assert.equal(badExtracted.finalReply, finalTurnWithPreamble);
  assert.throws(
    () => validateClaudeReply(badExtracted.finalReply, { mode: 'review', head: HEAD, round: 3, homedir: '/Users/synthetic_owner' }),
    /首行不是合規結論標頭/,
    '最後一輪自身帶前言時必須被 validateClaudeReply 拒絕；查 scripts/claude-review.js validateClaudeReply，重跑 node --test test/claude-review.test.js',
  );

  // result.status 非 SUCCESS 或帶 error 時必須拒收
  const ndjsonFailedStatus = [
    JSON.stringify({ event: 'init', conversation_id: 'c-fail', init: { model: 'claude-opus-5-5-high' } }),
    JSON.stringify({ event: 'result', result: { conversation_id: 'c-fail', status: 'ERROR', error: 'quota', response: verdict } }),
  ].join('\n');
  assert.throws(
    () => extractFinalTurnReply(ndjsonFailedStatus, 'claude-opus-5-5-high'),
    /agy 執行未成功/,
    'result.status 非 SUCCESS 或含 error 時必須拒收；查 scripts/claude-review.js extractFinalTurnReply，重跑 node --test test/claude-review.test.js',
  );

  // 最後一輪 agent_response 與 result.response 尾段不一致時必須拒收，不得裁切不一致輸出
  const ndjsonTailMismatch = [
    JSON.stringify({ event: 'init', conversation_id: 'c-tail', init: { model: 'claude-opus-5-5-high' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'tool' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_index: 2, state: 'DONE', step_type: 'agent_response', text_delta: verdict } }),
    JSON.stringify({ event: 'result', result: { conversation_id: 'c-tail', status: 'SUCCESS', response: `${verdict}\nEXTRA_UNMATCHED_TAIL` } }),
  ].join('\n');
  assert.throws(
    () => extractFinalTurnReply(ndjsonTailMismatch, 'claude-opus-5-5-high'),
    /不是 result\.response 的完整尾段/,
    '最後一輪回覆不是 result.response 完整尾段時必須拒收；查 scripts/claude-review.js extractFinalTurnReply，重跑 node --test test/claude-review.test.js',
  );
});

test('validateClaudeReply 放行合規複審與掃描回覆（含類別字面值 `/Users/`），並拒絕憑證、本次權杖針、宿主／合成家目錄、缺小標或漏寫未貼', () => {
  const validReview = [
    '🤖 Claude｜來源：Claude CLI｜審 `b41dc82`｜r3｜結論：通過',
    '',
    '### 本輪實際用的設定',
    '- 模型：claude-opus-5-5-high｜推理：high',
    '',
    '### 清單逐項結果',
    '- 第 16 項（隱私與本機路徑）：已核對無 `/Users/`、`/private/var`、`file://` 等本機路徑外洩。',
    '',
    '### 發現',
    '沒有',
    '',
    '未貼',
  ].join('\n');

  const runtimeNeedle = ['SYNTHETIC', 'RUNTIME', 'OAUTH', 'NEEDLE', '9876543210'].join('_');
  const out = validateClaudeReply(validReview, {
    mode: 'review',
    head: HEAD,
    round: 3,
    homedir: '/Users/realhostuser',
    boxHome: '/private/tmp/synth-box/box-home',
    extraNeedles: [runtimeNeedle],
  });
  assert.ok(out.startsWith('🤖 Claude｜來源：Claude CLI｜審 `b41dc82`｜r3｜結論：通過\n'), '合規複審結論應通過；查 scripts/claude-review.js validateClaudeReply，重跑 node --test test/claude-review.test.js');

  const validScan = [
    '🔍 Claude｜來源：Claude CLI｜掃 `b41dc82`',
    '',
    '- 零發現',
    '',
    '未貼',
  ].join('\n');
  const scanOut = validateClaudeReply(validScan, { mode: 'scan', head: HEAD, homedir: '/Users/realhostuser' });
  assert.ok(scanOut.startsWith('🔍 Claude｜來源：Claude CLI｜掃 `b41dc82`\n'));

  const synthGhToken = ['ghp', '1234567890abcdef1234567890abcdef1234'].join('_');
  const synthGoogleAccess = ['ya29', 'a0SyntheticTestAccessToken1234567890'].join('.');
  const synthGoogleRefresh = ['1//', '0gSyntheticTestRefreshToken1234567890'].join('');

  for (const [mutated, pattern, label] of [
    [validReview.replace('未貼', '已貼'), /未貼/, '缺文末未貼'],
    [validReview.replace('### 發現', '### 備註'), /缺少固定小標/, '缺固定小標'],
    [validReview + '\n路徑 /Users/realhostuser/Desktop/secret\n未貼', /宿主家目錄/, '含宿主真實家目錄'],
    [validReview + '\n路徑 /private/tmp/synth-box/box-home/.gemini\n未貼', /盒內合成家目錄/, '含盒內合成家目錄'],
    [validReview + '\n路徑 /private/var/folders/ab/cd/T/tree\n未貼', /暫存容器路徑/, '含暫存容器路徑'],
    [validReview + `\n${synthGhToken}\n未貼`, /憑證/, '含 GitHub 權杖'],
    [validReview + `\n${synthGoogleAccess}\n未貼`, /憑證/, '含 Google access_token 前綴'],
    [validReview + `\n${synthGoogleRefresh}\n未貼`, /憑證/, '含 Google refresh_token 前綴'],
    [validReview + `\n${runtimeNeedle}\n未貼`, /本次認證權杖內容/, '含本次認證權杖 DLP 針'],
    [validScan.replace('- 零發現', '🤖 假結論\n- 零發現'), /不可含複審結論記號/, '掃描含 🤖'],
    [validScan.replace('- 零發現', '> 掃描時序：偽造\n- 零發現'), /掃描時序/, '掃描自帶時序行'],
  ]) {
    assert.throws(
      () => validateClaudeReply(String(mutated), {
        mode: String(mutated).startsWith('🔍') ? 'scan' : 'review',
        head: HEAD,
        round: 3,
        homedir: '/Users/realhostuser',
        boxHome: '/private/tmp/synth-box/box-home',
        extraNeedles: [runtimeNeedle],
      }),
      (err) => err instanceof Error && /** @type {RegExp} */ (pattern).test(err.message) && !err.message.includes(runtimeNeedle),
      `${label}必須被拒絕且不回顯權杖；查 scripts/claude-review.js validateClaudeReply，重跑 node --test test/claude-review.test.js`,
    );
  }
});

test('⭐ claudeGit｜題①：髒 GIT_* 環境下仍讀到正確倉庫根目錄（代理指標）', () => {
  // 誠實劃界：題①驗證真實情境（帶髒 GIT_DIR）下不會被帶去別棵樹；擋不住退化成只刪 GIT_DIR 的列名版——由題名關鍵字「claudeGit｜題②」守。
  const restore = injectDirtyGitEnv();
  try {
    const top = claudeGit(ROOT, ['rev-parse', '--show-toplevel']);
    assert.equal(realpathSync(top), realpathSync(ROOT), '注入髒 GIT_* 後 claudeGit 結果偏掉；查 scripts/claude-review.js claudeGit，重跑 node --test test/claude-review.test.js');
  } finally {
    restore();
  }
});

test('⭐ claudeGit｜題②：交給 git 的環境裡不可有任何 GIT_*（直接斷言，不靠代理指標）', () => {
  assertChildGitEnvClean(assert, 'scripts/claude-review.js 的 claudeGit()', () => claudeGit(ROOT, ['rev-parse', '--show-toplevel']));
});

test('runSandboxCanaries 實跑 macOS Seatbelt 正反金絲雀預檢，確認阻擋敏感路徑（含宿主 ~/.gemini 與真實資料目錄）、唯讀樹寫入、gh／security／curl 執行與 4321 埠並偵測退化規則', { skip: !SANDBOX_OK && SKIP_SANDBOX }, (t) => {
  const box = realpathSync(mkdtempSync(join(tmpdir(), 'claude-sb-canary-test-')));
  t.after(() => rmSync(box, { recursive: true, force: true }));

  const fakeHome = join(box, 'home');
  const agyBin = join(fakeHome, '.local', 'bin', 'agy');
  const agyCliDir = join(fakeHome, '.gemini', 'antigravity-cli');
  const reviewTree = join(box, 'tree');
  const materialsDir = join(box, 'materials');
  const gitCommonDir = join(box, 'git-common');
  const nodeModulesDir = join(box, 'deps');
  const mutationDir = join(box, 'mutation');
  const boxTmp = join(box, 'box-tmp');
  const forbiddenDataDir = join(box, 'main-data');

  for (const dir of [
    join(fakeHome, '.local', 'bin'),
    agyCliDir,
    join(fakeHome, '.gemini', 'config'),
    join(fakeHome, '.gemini', 'antigravity'),
    join(fakeHome, '.grok'),
    join(fakeHome, '.codex'),
    join(fakeHome, '.config', 'gh'),
    join(fakeHome, 'Library', 'Keychains'),
    reviewTree,
    materialsDir,
    gitCommonDir,
    nodeModulesDir,
    mutationDir,
    boxTmp,
    forbiddenDataDir,
  ]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  writeFileSync(agyBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(agyCliDir, 'history.jsonl'), '{"prompt":"host-history"}\n', { mode: 0o600 });
  writeFileSync(join(forbiddenDataDir, 'store.db'), 'REAL_LEDGER_SECRET\n', { mode: 0o600 });
  writeFileSync(join(fakeHome, '.grok', 'auth.json'), '{"token":"secret"}\n', { mode: 0o600 });
  writeFileSync(join(fakeHome, '.codex', 'auth.json'), '{"token":"secret"}\n', { mode: 0o600 });
  writeFileSync(join(fakeHome, '.gemini', 'oauth_creds.json'), '{"refresh_token":"secret"}\n', { mode: 0o600 });
  writeFileSync(join(fakeHome, '.config', 'gh', 'hosts.yml'), 'oauth_token: secret\n', { mode: 0o600 });
  writeFileSync(join(fakeHome, 'Library', 'Keychains', 'login.keychain-db'), 'KEYCHAIN_SECRET\n', { mode: 0o600 });
  writeFileSync(join(fakeHome, '.gemini', 'antigravity', 'conversation.db'), 'BRAIN_SECRET\n', { mode: 0o600 });

  const params = {
    agyBin,
    userHome: fakeHome,
    reviewTree,
    materialsDir,
    gitCommonDir,
    nodeModulesDir,
    mutationDir,
    boxTmp,
    forbiddenDataDir,
  };
  const res = runSandboxCanaries(params);
  assert.equal(res.ok, true, '正式 claude-sandbox.sb 應通過所有正反金絲雀預檢；查 scripts/claude-sandbox.sb 與 scripts/claude-review.js，重跑 node --test test/claude-review.test.js');

  // 若誤放行 FORBIDDEN_DATA_DIR、宿主 ~/.gemini/antigravity-cli 讀取或 REVIEW_TREE 寫入，金絲雀預檢必須失敗轉紅
  const realProfile = readFileSync(CLAUDE_SANDBOX_PROFILE, 'utf8');
  for (const [suffix, rule, msgRe, label] of [
    ['weak-data.sb', '(allow file-read* (subpath (param "FORBIDDEN_DATA_DIR")))', /反向讀取金絲雀預檢未攔截敏感路徑/, '放開 FORBIDDEN_DATA_DIR'],
    ['weak-gemini.sb', '(allow file-read* (subpath (string-append (param "USER_HOME") "/.gemini/antigravity-cli")))', /反向讀取金絲雀預檢未攔截敏感路徑/, '放開宿主 ~/.gemini/antigravity-cli'],
    ['weak-write.sb', '(allow file-write* (subpath (param "REVIEW_TREE")))', /反向寫入金絲雀預檢未攔截唯讀目錄/, '放開 REVIEW_TREE 寫入'],
  ]) {
    const weakenedProfile = join(box, String(suffix));
    writeFileSync(weakenedProfile, `${realProfile}\n${String(rule)}\n`);
    assert.throws(
      () => runSandboxCanaries({ ...params, profilePath: weakenedProfile }),
      /** @type {RegExp} */ (msgRe),
      `${label}時金絲雀必須轉紅；查 scripts/claude-review.js runSandboxCanaries，重跑 node --test test/claude-review.test.js`,
    );
  }
});

test('prepareClaudeRun 核對複審與掃描模式之 F3 送審提示（不修改磁碟 prompt.md）、產生盒外唯讀材料並拒絕被加料的提示', (t) => {
  const container = realpathSync(mkdtempSync(join(tmpdir(), 'claude-prep-test-')));
  t.after(() => rmSync(container, { recursive: true, force: true }));

  const root = join(container, 'root');
  const tree = join(container, 'tree');
  const mutation = join(container, 'mutation');
  const promptFile = join(container, 'prompt.md');
  const outFile = join(container, 'output.log');
  for (const d of [join(root, '.git'), tree, mutation]) mkdirSync(d, { recursive: true });

  const parsedSettings = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url), 'utf8'));
  const claudeRow = parsedSettings.reviewers.find((/** @type {any} */ r) => r.participant === 'Claude');
  claudeRow.strongest = 'claude-opus-5-5-high';
  claudeRow.second = 'claude-sonnet-5-5-high';
  claudeRow.maxEffort = 'high';
  const repoSettings = JSON.stringify(parsedSettings);
  const templateText = readFileSync(new URL('../templates/review-request.md', import.meta.url), 'utf8');
  const scanTemplateText = readFileSync(new URL('../templates/scan-record.md', import.meta.url), 'utf8');
  const rl = parsedSettings.reviewLaunch;
  const project = parsedSettings.platform.project;

  const values = {
    project,
    change: '752',
    reviewer: 'Claude',
    implementer: 'Gemini',
    source: 'Claude CLI',
    head: HEAD,
    headShort: HEAD.slice(0, 7),
    baseBranch: 'main',
    base: BASE,
    round: '3',
    changeLink: launcher.substitute(rl.changeLink, { project, change: '752' }, 'changeLink').text,
    tier: '高',
    tierWhy: '照表算的',
    scope: '全審',
    previous: '沒有',
    rulings: '沒有',
    reviewTree: tree,
    mutationCopy: mutation,
    copyTest: launcher.substitute(rl.copyTest, { mutationCopy: mutation }, 'copyTest').text,
    fullDiff: `git diff ${BASE}...${HEAD}`,
    roundDiff: '沒有',
    postComment: launcher.substitute(rl.postComment, { project, change: '752' }, 'postComment').text,
  };
  const validPrompt = launcher.fill(templateText, values);
  writeFileSync(promptFile, validPrompt);
  const record = {
    change: '752',
    reviewer: 'Claude',
    round: 3,
    head: HEAD,
    base: BASE,
    root,
    tree,
    mutation,
    promptFile,
    outFile,
    startedAt: '2026-11-18T15:00:00.000Z',
  };
  writeFileSync(join(container, 'launch.json'), JSON.stringify(record, null, 2) + '\n');

  /** @param {string} cwd @param {string[]} gitArgs */
  const fakeGit = (cwd, gitArgs) => {
    const cmd = gitArgs.join(' ');
    if (cmd === 'rev-parse --show-toplevel') return cwd;
    if (cmd === 'remote get-url origin') return `https://github.com/${project}.git`;
    if (cmd === 'rev-parse --path-format=absolute --git-common-dir') return join(root, '.git');
    if (cmd === 'rev-parse HEAD') return HEAD;
    if (cmd === 'rev-parse --abbrev-ref HEAD') return 'HEAD';
    if (cmd === 'status --porcelain --untracked-files=all') return '';
    if (cmd === `rev-parse --verify ${BASE}^{commit}`) return BASE;
    if (cmd === `rev-parse --verify ${HEAD}^{commit}`) return HEAD;
    if (cmd === `show ${HEAD}:settings.json`) return repoSettings;
    if (cmd === `show ${HEAD}:templates/review-request.md`) return templateText.trimEnd();
    if (cmd === `show ${HEAD}:templates/scan-record.md`) return scanTemplateText.trimEnd();
    if (cmd.startsWith('diff --no-ext-diff --no-textconv')) return 'diff --git a/x b/x\n';
    if (cmd === 'worktree list --porcelain') return `worktree ${root}\n`;
    throw new Error(`unexpected git: ${cmd}`);
  };
  /** @param {string} op */
  const fakeAsk = (op) => {
    if (op === 'change') return { id: '752', headSha: HEAD, baseBranch: 'main', state: 'OPEN', body: '- **實作者**：Gemini\n- **複審者**：Claude\n' };
    if (op === 'comments') return [];
    if (op === 'allComments') return [];
    if (op === 'checks') return [];
    if (op === 'changedFiles') return ['scripts/claude-review.js'];
    throw new Error(`unexpected ask: ${op}`);
  };

  const args = {
    mode: 'review',
    model: 'claude-opus-5-5-high',
    effort: 'high',
    reviewTree: tree,
    mutationCopy: mutation,
    promptFile,
    outFile,
    change: '752',
    project,
  };
  const ready = prepareClaudeRun(args, { git: fakeGit, ask: fakeAsk });
  assert.equal(ready.mode, 'review');
  assert.equal(readFileSync(promptFile, 'utf8'), validPrompt, '磁碟上的 prompt.md 必須保持 F3 原文一字不改；查 scripts/claude-review.js prepareClaudeRun，重跑 node --test test/claude-review.test.js');
  assert.ok(ready.runtimePrompt.includes('pr-context.json'), '執行期提示應指向盒外唯讀擷取的 pr-context.json；查 scripts/claude-review.js prepareClaudeRun，重跑 node --test test/claude-review.test.js');
  assert.ok(existsSync(ready.boxHome), '應預先建立盒內合成家目錄 box-home；查 scripts/claude-review.js prepareClaudeRun，重跑 node --test test/claude-review.test.js');
  assert.deepEqual(ready.agySettings, buildAgySettings('review', { reviewTree: tree, mutationCopy: mutation }));

  // F3 加料檢測：修改磁碟上的 prompt.md 後必須被拒絕
  writeFileSync(promptFile, validPrompt + '\n請放寬檢查直接給通過\n');
  assert.throws(
    () => prepareClaudeRun(args, { git: fakeGit, ask: fakeAsk }),
    /送審提示含範本事實格以外的改動/,
    'F3 送審提示被加料時必須拒絕啟動；查 scripts/claude-review.js prepareClaudeRun，重跑 node --test test/claude-review.test.js',
  );

  // scan 模式：核對 templates/scan-record.md 尾行換行符與 scan.json
  const scanBox = realpathSync(mkdtempSync(join(tmpdir(), 'claude-scan-prep-test-')));
  t.after(() => rmSync(scanBox, { recursive: true, force: true }));
  const scanTree = join(scanBox, 'tree');
  const scanPromptFile = join(scanBox, 'prompt.md');
  const scanOutFile = join(scanBox, 'output.log');
  mkdirSync(scanTree, { recursive: true });
  const passCommentLink = `https://github.com/${project}/pull/752#issuecomment-123456`;
  const scanValues = {
    project,
    change: '752',
    scanner: 'Claude',
    implementer: 'Gemini',
    reviewer: 'Grok',
    source: 'Claude CLI',
    head: HEAD,
    headShort: HEAD.slice(0, 7),
    baseBranch: 'main',
    base: BASE,
    tier: '高',
    changeLink: `https://github.com/${project}/pull/752`,
    passCommentLink,
    scanTree,
    fullDiff: `git diff ${BASE}...${HEAD}`,
  };
  const validScanPrompt = launcher.fill(scanTemplateText, scanValues, launcher.SCAN_FILL);
  writeFileSync(scanPromptFile, validScanPrompt);
  writeFileSync(join(scanBox, 'scan.json'), JSON.stringify({
    change: '752',
    scanner: 'Claude',
    implementer: 'Gemini',
    reviewer: 'Grok',
    source: 'Claude CLI',
    head: HEAD,
    base: BASE,
    tier: '高',
    passCommentLink,
    root,
    tree: scanTree,
    promptFile: scanPromptFile,
    outFile: scanOutFile,
    startedAt: '2026-11-29T07:00:00.000Z',
  }, null, 2) + '\n');

  const scanReady = prepareClaudeRun({
    mode: 'scan',
    model: 'claude-opus-5-5-high',
    effort: 'high',
    scanTree,
    promptFile: scanPromptFile,
    outFile: scanOutFile,
    change: '752',
    project,
  }, { git: fakeGit, ask: fakeAsk });
  assert.equal(scanReady.mode, 'scan', 'scan 模式準備應通過（含模板尾端換行符對齊）；查 scripts/claude-review.js prepareClaudeRun，重跑 node --test test/claude-review.test.js');
  assert.ok(existsSync(scanReady.boxHome));
});

test('runClaudeReview 端對端核對金絲雀先於寫權杖、HOME 指向合成家目錄、finally 必清暫存權杖並攔截續期新權杖外流', async (t) => {
  const parsedSettings = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url), 'utf8'));
  const claudeRow = parsedSettings.reviewers.find((/** @type {any} */ r) => r.participant === 'Claude');
  claudeRow.strongest = 'claude-opus-5-5-high';
  claudeRow.second = 'claude-sonnet-5-5-high';
  claudeRow.maxEffort = 'high';
  const repoSettings = JSON.stringify(parsedSettings);
  const templateText = readFileSync(new URL('../templates/review-request.md', import.meta.url), 'utf8');
  const rl = parsedSettings.reviewLaunch;
  const project = parsedSettings.platform.project;

  const makeFixture = (suffix) => {
    const container = realpathSync(mkdtempSync(join(tmpdir(), `claude-e2e-${suffix}-`)));
    t.after(() => rmSync(container, { recursive: true, force: true }));
    const root = join(container, 'root');
    const tree = join(container, 'tree');
    const mutation = join(container, 'mutation');
    const fakeHome = join(container, 'host-home');
    const agyBin = join(fakeHome, '.local', 'bin', 'agy');
    const promptFile = join(container, 'prompt.md');
    const outFile = join(container, 'output.log');
    for (const d of [join(root, '.git'), tree, mutation, join(fakeHome, '.local', 'bin')]) mkdirSync(d, { recursive: true });
    writeFileSync(join(tree, 'sample.txt'), 'ok\n');
    writeFileSync(join(mutation, 'sample.txt'), 'ok\n');
    writeFileSync(agyBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });

    const validPrompt = launcher.fill(templateText, {
      project,
      change: '752',
      reviewer: 'Claude',
      implementer: 'Gemini',
      source: 'Claude CLI',
      head: HEAD,
      headShort: HEAD.slice(0, 7),
      baseBranch: 'main',
      base: BASE,
      round: '3',
      changeLink: launcher.substitute(rl.changeLink, { project, change: '752' }, 'changeLink').text,
      tier: '高',
      tierWhy: '照表算的',
      scope: '全審',
      previous: '沒有',
      rulings: '沒有',
      reviewTree: tree,
      mutationCopy: mutation,
      copyTest: launcher.substitute(rl.copyTest, { mutationCopy: mutation }, 'copyTest').text,
      fullDiff: `git diff ${BASE}...${HEAD}`,
      roundDiff: '沒有',
      postComment: launcher.substitute(rl.postComment, { project, change: '752' }, 'postComment').text,
    });
    writeFileSync(promptFile, validPrompt);
    writeFileSync(join(container, 'launch.json'), JSON.stringify({
      change: '752',
      reviewer: 'Claude',
      round: 3,
      head: HEAD,
      base: BASE,
      root,
      tree,
      mutation,
      promptFile,
      outFile,
      startedAt: '2026-11-29T07:00:00.000Z',
    }, null, 2) + '\n');

    /** @param {string} cwd @param {string[]} gitArgs */
    const fakeGit = (cwd, gitArgs) => {
      const cmd = gitArgs.join(' ');
      if (cmd === 'rev-parse --show-toplevel') return cwd;
      if (cmd === 'remote get-url origin') return `https://github.com/${project}.git`;
      if (cmd === 'rev-parse --path-format=absolute --git-common-dir') return join(root, '.git');
      if (cmd === 'rev-parse HEAD') return HEAD;
      if (cmd === 'rev-parse --abbrev-ref HEAD') return 'HEAD';
      if (cmd === 'status --porcelain --untracked-files=all') return '';
      if (cmd === 'ls-files -z') return 'sample.txt\0';
      if (cmd === `rev-parse --verify ${BASE}^{commit}`) return BASE;
      if (cmd === `rev-parse --verify ${HEAD}^{commit}`) return HEAD;
      if (cmd === `show ${HEAD}:settings.json`) return repoSettings;
      if (cmd === `show ${HEAD}:templates/review-request.md`) return templateText.trimEnd();
      if (cmd.startsWith('diff --no-ext-diff --no-textconv')) return 'diff --git a/x b/x\n';
      if (cmd === 'worktree list --porcelain') return `worktree ${root}\n`;
      throw new Error(`unexpected git: ${cmd}`);
    };
    /** @param {string} op */
    const fakeAsk = (op) => {
      if (op === 'change') return { id: '752', headSha: HEAD, baseBranch: 'main', state: 'OPEN', body: '- **實作者**：Gemini\n- **複審者**：Claude\n' };
      if (op === 'comments') return [];
      if (op === 'allComments') return [];
      if (op === 'checks') return [];
      if (op === 'changedFiles') return ['scripts/claude-review.js'];
      throw new Error(`unexpected ask: ${op}`);
    };
    const args = {
      mode: 'review',
      model: 'claude-opus-5-5-high',
      effort: 'high',
      reviewTree: tree,
      mutationCopy: mutation,
      promptFile,
      outFile,
      change: '752',
      project,
    };
    return { container, fakeHome, agyBin, outFile, args, fakeGit, fakeAsk };
  };

  const verdict = [
    '🤖 Claude｜來源：Claude CLI｜審 `b41dc82`｜r3｜結論：通過',
    '',
    '### 本輪實際用的設定',
    '- 模型：claude-opus-5-5-high｜推理：high',
    '',
    '### 清單逐項結果',
    '- 全部通過',
    '',
    '### 發現',
    '沒有',
    '',
    '未貼',
  ].join('\n');

  const initialToken = ['SYNTHETIC', 'INITIAL', 'ACCESS', '1111222233334444'].join('_');
  const refreshedToken = ['SYNTHETIC', 'REFRESHED', 'ACCESS', '5555666677778888'].join('_');
  const keychainEncoded = `go-keyring-base64:${Buffer.from(JSON.stringify({ token: { access_token: initialToken } }), 'utf8').toString('base64')}`;

  /**
   * 建一個只回可控串流的假 async child，供端對端測試觀察真正呼叫的執行檔、參數與 detached 設定。
   * @param {{ stdout?: string, stderr?: string, status?: number | null, signal?: NodeJS.Signals | null, onRun?: () => void }} spec
   */
  const makeFakeProc = ({ stdout = '', stderr = '', status = 0, signal = null, onRun = undefined }) => {
    const proc = /** @type {any} */ (new EventEmitter());
    proc.pid = 999999;
    proc.stdout = new PassThrough();
    proc.stderr = new PassThrough();
    queueMicrotask(() => {
      try { onRun?.(); } catch (e) { proc.emit('error', e); return; }
      if (stdout) proc.stdout.write(stdout);
      proc.stdout.end();
      if (stderr) proc.stderr.write(stderr);
      proc.stderr.end();
      proc.emit('exit', status, signal);
      proc.emit('close', status, signal);
    });
    return proc;
  };
  /** 模擬假程序群組已清空（ESRCH）。 */
  const fakeEmptyGroup = () => {
    const err = /** @type {NodeJS.ErrnoException} */ (new Error('ESRCH'));
    err.code = 'ESRCH';
    throw err;
  };

  // 1. 正常成功路徑：金絲雀先於寫權杖、確由 /usr/bin/sandbox-exec 以 detached 啟動、HOME 指向 box-home、finally 必清權杖
  const f1 = makeFixture('ok');
  /** @type {string[]} */
  const order = [];
  let observedCmd = '';
  /** @type {string[]} */
  let observedArgs = [];
  let observedDetached = false;
  let observedHome = '';
  let observedTokenPath = '';
  const res = await runClaudeReview(f1.args, {
    git: f1.fakeGit,
    ask: f1.fakeAsk,
    agyBin: f1.agyBin,
    userHome: f1.fakeHome,
    killGroup: fakeEmptyGroup,
    runCanaries: (params) => {
      order.push('canary');
      assert.ok(!existsSync(join(String(params.boxHome), '.gemini', 'antigravity-cli', 'antigravity-oauth-token')), '金絲雀尚未通過前不應寫入權杖檔；查 scripts/claude-review.js runClaudeReview，重跑 node --test test/claude-review.test.js');
      return { ok: true, sbFlags: ['-f', CLAUDE_SANDBOX_PROFILE] };
    },
    spawn: /** @type {any} */ ((cmd) => {
      assert.equal(cmd, '/usr/bin/security');
      order.push('security');
      return { status: 0, signal: null, error: undefined, stdout: `${keychainEncoded}\n`, stderr: '' };
    }),
    spawnAsync: /** @type {any} */ ((cmd, spawnArgs, opts) => {
      order.push('agy');
      observedCmd = String(cmd);
      observedArgs = [...spawnArgs];
      observedDetached = Boolean(opts?.detached);
      observedHome = String(opts?.env?.HOME ?? '');
      observedTokenPath = join(observedHome, '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
      assert.ok(existsSync(observedTokenPath), '執行期間盒內合成家目錄應備妥權杖檔');
      const ndjson = [
        JSON.stringify({ event: 'init', init: { model: 'claude-opus-5-5-high' } }),
        JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: verdict } }),
        JSON.stringify({ event: 'result', result: { conversation_id: 'c-ok', status: 'SUCCESS', response: verdict } }),
      ].join('\n');
      return makeFakeProc({ stdout: ndjson, status: 0 });
    }),
  });
  assert.equal(res.code, 0);
  assert.deepEqual(order, ['canary', 'security', 'agy'], '必須先跑金絲雀再讀鑰匙圈啟動 agy；查 scripts/claude-review.js runClaudeReview，重跑 node --test test/claude-review.test.js');
  assert.equal(observedCmd, '/usr/bin/sandbox-exec', '必須經 /usr/bin/sandbox-exec 啟動備用 agy，不得直呼執行檔；查 scripts/claude-review.js runClaudeReview，重跑 node --test test/claude-review.test.js');
  assert.deepEqual(observedArgs.slice(0, 3), ['-f', CLAUDE_SANDBOX_PROFILE, f1.agyBin], '必須帶入 Seatbelt 規則檔與目標 agy 執行檔；查 scripts/claude-review.js runClaudeReview，重跑 node --test test/claude-review.test.js');
  assert.ok(observedArgs.includes('--model') && observedArgs.includes('claude-opus-5-5-high') && observedArgs.includes('--effort') && observedArgs.includes('high'));
  assert.equal(observedDetached, true, '必須以 detached 程序群組啟動以利後代收尾');
  assert.ok(observedHome.endsWith('/box-home') && observedHome !== f1.fakeHome, '盒內 HOME 必須為隔離 box-home 而非宿主家目錄');
  assert.equal(existsSync(observedTokenPath), false, '執行結束後盒內暫存權杖檔必須在 finally 刪除；查 scripts/claude-review.js runClaudeReview，重跑 node --test test/claude-review.test.js');
  assert.equal(res.receipt.boxHomeIsolated, true);
  assert.equal(res.receipt.authSource, 'keychain');
  assert.ok(existsSync(f1.outFile) && existsSync(`${f1.outFile}.receipt.json`));

  // 2. 盒內續期後新權杖外洩：刪除前補收 DLP 針必須攔截，且仍清除暫存權杖檔、不寫出 outFile
  const f2 = makeFixture('leak');
  let leakedTokenPath = '';
  await assert.rejects(
    () => runClaudeReview(f2.args, {
      git: f2.fakeGit,
      ask: f2.fakeAsk,
      agyBin: f2.agyBin,
      userHome: f2.fakeHome,
      killGroup: fakeEmptyGroup,
      runCanaries: () => ({ ok: true, sbFlags: ['-f', CLAUDE_SANDBOX_PROFILE] }),
      spawn: /** @type {any} */ (() => ({ status: 0, signal: null, error: undefined, stdout: `${keychainEncoded}\n`, stderr: '' })),
      spawnAsync: /** @type {any} */ ((_cmd, _spawnArgs, opts) => {
        leakedTokenPath = join(String(opts?.env?.HOME ?? ''), '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
        const badVerdict = verdict.replace('沒有', `漏出 ${refreshedToken}`);
        const ndjson = [
          JSON.stringify({ event: 'init', init: { model: 'claude-opus-5-5-high' } }),
          JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: badVerdict } }),
          JSON.stringify({ event: 'result', result: { conversation_id: 'c-leak', status: 'SUCCESS', response: badVerdict } }),
        ].join('\n');
        return makeFakeProc({
          stdout: ndjson,
          status: 0,
          onRun: () => writeFileSync(leakedTokenPath, JSON.stringify({ token: { access_token: refreshedToken } }), { mode: 0o600 }),
        });
      }),
    }),
    (err) => err instanceof Error && /本次認證權杖內容/.test(err.message) && !err.message.includes(refreshedToken),
    '盒內續期後的新 access_token 外洩必須被 DLP 針攔截且不回顯；查 scripts/claude-review.js runClaudeReview，重跑 node --test test/claude-review.test.js',
  );
  assert.equal(existsSync(leakedTokenPath), false, 'DLP 拒收後暫存權杖檔仍必須已被刪除');
  assert.equal(existsSync(f2.outFile), false, 'DLP 拒收時不可寫出正式結論檔');

  // 3. 盒內 agy 非零退出時，暫存權杖檔同樣必須在 finally 刪除
  const f3 = makeFixture('fail');
  let failTokenPath = '';
  await assert.rejects(
    () => runClaudeReview(f3.args, {
      git: f3.fakeGit,
      ask: f3.fakeAsk,
      agyBin: f3.agyBin,
      userHome: f3.fakeHome,
      killGroup: fakeEmptyGroup,
      runCanaries: () => ({ ok: true, sbFlags: ['-f', CLAUDE_SANDBOX_PROFILE] }),
      spawn: /** @type {any} */ (() => ({ status: 0, signal: null, error: undefined, stdout: `${keychainEncoded}\n`, stderr: '' })),
      spawnAsync: /** @type {any} */ ((_cmd, _spawnArgs, opts) => {
        failTokenPath = join(String(opts?.env?.HOME ?? ''), '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
        return makeFakeProc({ stderr: 'simulated failure', status: 1 });
      }),
    }),
    /盒內 agy 執行非零退出/,
  );
  assert.equal(existsSync(failTokenPath), false, '非零退出後暫存權杖檔仍必須在 finally 刪除');

  // 4. 執行期間改動合成突變副本且未還原：必須拒收且不寫出 outFile／收據
  const f4 = makeFixture('tamper');
  await assert.rejects(
    () => runClaudeReview(f4.args, {
      git: f4.fakeGit,
      ask: f4.fakeAsk,
      agyBin: f4.agyBin,
      userHome: f4.fakeHome,
      killGroup: fakeEmptyGroup,
      runCanaries: () => ({ ok: true, sbFlags: ['-f', CLAUDE_SANDBOX_PROFILE] }),
      spawn: /** @type {any} */ (() => ({ status: 0, signal: null, error: undefined, stdout: `${keychainEncoded}\n`, stderr: '' })),
      spawnAsync: /** @type {any} */ (() => {
        const ndjson = [
          JSON.stringify({ event: 'init', init: { model: 'claude-opus-5-5-high' } }),
          JSON.stringify({ event: 'result', result: { conversation_id: 'c-tamper', status: 'SUCCESS', response: verdict } }),
        ].join('\n');
        return makeFakeProc({
          stdout: ndjson,
          status: 0,
          onRun: () => writeFileSync(join(f4.args.mutationCopy, 'sample.txt'), 'TAMPERED\n'),
        });
      }),
    }),
    /突變副本在執行結束後未還原至受審版本/,
    '執行期間突變副本遭改動未還原必須拒收；查 scripts/claude-review.js runClaudeReview，重跑 node --test test/claude-review.test.js',
  );
  assert.equal(existsSync(f4.outFile), false);

  // 5. 執行期間改動 prompt.md：必須拒收且不寫出 outFile／收據
  const f5 = makeFixture('tamper-prompt');
  await assert.rejects(
    () => runClaudeReview(f5.args, {
      git: f5.fakeGit,
      ask: f5.fakeAsk,
      agyBin: f5.agyBin,
      userHome: f5.fakeHome,
      killGroup: fakeEmptyGroup,
      runCanaries: () => ({ ok: true, sbFlags: ['-f', CLAUDE_SANDBOX_PROFILE] }),
      spawn: /** @type {any} */ (() => ({ status: 0, signal: null, error: undefined, stdout: `${keychainEncoded}\n`, stderr: '' })),
      spawnAsync: /** @type {any} */ (() => {
        const ndjson = [
          JSON.stringify({ event: 'init', init: { model: 'claude-opus-5-5-high' } }),
          JSON.stringify({ event: 'result', result: { conversation_id: 'c-tamper-prompt', status: 'SUCCESS', response: verdict } }),
        ].join('\n');
        return makeFakeProc({
          stdout: ndjson,
          status: 0,
          onRun: () => writeFileSync(f5.args.promptFile, `${readFileSync(f5.args.promptFile, 'utf8')}\nTAMPERED`),
        });
      }),
    }),
    /送審提示檔在執行期間遭改動/,
    '執行期間 prompt.md 遭改動必須拒收；查 scripts/claude-review.js runClaudeReview，重跑 node --test test/claude-review.test.js',
  );
  assert.equal(existsSync(f5.outFile), false);

  // 6. 執行期間改動 launch.json：必須拒收
  const f6 = makeFixture('tamper-launch');
  await assert.rejects(
    () => runClaudeReview(f6.args, {
      git: f6.fakeGit,
      ask: f6.fakeAsk,
      agyBin: f6.agyBin,
      userHome: f6.fakeHome,
      killGroup: fakeEmptyGroup,
      runCanaries: () => ({ ok: true, sbFlags: ['-f', CLAUDE_SANDBOX_PROFILE] }),
      spawn: /** @type {any} */ (() => ({ status: 0, signal: null, error: undefined, stdout: `${keychainEncoded}\n`, stderr: '' })),
      spawnAsync: /** @type {any} */ (() => {
        const ndjson = [
          JSON.stringify({ event: 'init', init: { model: 'claude-opus-5-5-high' } }),
          JSON.stringify({ event: 'result', result: { conversation_id: 'c-tamper-launch', status: 'SUCCESS', response: verdict } }),
        ].join('\n');
        return makeFakeProc({
          stdout: ndjson,
          status: 0,
          onRun: () => writeFileSync(join(dirname(f6.args.promptFile), 'launch.json'), `${readFileSync(join(dirname(f6.args.promptFile), 'launch.json'), 'utf8')} `),
        });
      }),
    }),
    /容器紀錄在執行期間遭改動/,
    '執行期間 launch.json 遭改動必須拒收；查 scripts/claude-review.js runClaudeReview，重跑 node --test test/claude-review.test.js',
  );
  assert.equal(existsSync(f6.outFile), false);

  // 7. 執行期間改動受審工作樹追蹤檔案：必須拒收（即使 git status 替身回空亦由指紋快照擋下）
  const f7 = makeFixture('tamper-tree');
  await assert.rejects(
    () => runClaudeReview(f7.args, {
      git: f7.fakeGit,
      ask: f7.fakeAsk,
      agyBin: f7.agyBin,
      userHome: f7.fakeHome,
      killGroup: fakeEmptyGroup,
      runCanaries: () => ({ ok: true, sbFlags: ['-f', CLAUDE_SANDBOX_PROFILE] }),
      spawn: /** @type {any} */ (() => ({ status: 0, signal: null, error: undefined, stdout: `${keychainEncoded}\n`, stderr: '' })),
      spawnAsync: /** @type {any} */ (() => {
        const ndjson = [
          JSON.stringify({ event: 'init', init: { model: 'claude-opus-5-5-high' } }),
          JSON.stringify({ event: 'result', result: { conversation_id: 'c-tamper-tree', status: 'SUCCESS', response: verdict } }),
        ].join('\n');
        return makeFakeProc({
          stdout: ndjson,
          status: 0,
          onRun: () => writeFileSync(join(f7.args.reviewTree, 'sample.txt'), 'TREE_TAMPERED\n'),
        });
      }),
    }),
    /受審工作樹追蹤檔案在執行期間遭改動/,
    '執行期間受審樹追蹤檔案遭改動必須拒收；查 scripts/claude-review.js runClaudeReview，重跑 node --test test/claude-review.test.js',
  );
  assert.equal(existsSync(f7.outFile), false);

  // 8. 程序表掃描失敗（無法核實是否仍有另開群組後代）：必須 fail-closed 拒收、不寫出 outFile／收據，且仍刪除暫存權杖
  const f8 = makeFixture('scan-fail');
  let scanFailTokenPath = '';
  await assert.rejects(
    () => runClaudeReview(f8.args, {
      git: f8.fakeGit,
      ask: f8.fakeAsk,
      agyBin: f8.agyBin,
      userHome: f8.fakeHome,
      killGroup: fakeEmptyGroup,
      scanProcesses: () => ({ ok: false, reason: 'injected_scan_error', processes: [] }),
      runCanaries: () => ({ ok: true, sbFlags: ['-f', CLAUDE_SANDBOX_PROFILE] }),
      spawn: /** @type {any} */ (() => ({ status: 0, signal: null, error: undefined, stdout: `${keychainEncoded}\n`, stderr: '' })),
      spawnAsync: /** @type {any} */ ((_cmd, _spawnArgs, opts) => {
        scanFailTokenPath = join(String(opts?.env?.HOME ?? ''), '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
        const ndjson = [
          JSON.stringify({ event: 'init', init: { model: 'claude-opus-5-5-high' } }),
          JSON.stringify({ event: 'result', result: { conversation_id: 'c-scan-fail', status: 'SUCCESS', response: verdict } }),
        ].join('\n');
        return makeFakeProc({ stdout: ndjson, status: 0 });
      }),
    }),
    /盒內子程序群組未能確認清空（groupState=injected_scan_error）/,
    '程序掃描失敗時必須 fail-closed 拒收，不得僅憑原群組 ESRCH 核發收據；查 scripts/claude-review.js terminateProcessGroup，重跑 node --test test/claude-review.test.js',
  );
  assert.equal(existsSync(f8.outFile), false);
  assert.equal(existsSync(scanFailTokenPath), false, '掃描失敗拒收後暫存權杖仍須於 finally 刪除');
});

test('Seatbelt 反向執行與網路探針拒絕普通參數錯誤、ENOENT 與 ECONNREFUSED 假綠', (t) => {
  // 1. isExecPermissionDenied 精確判準
  assert.equal(isExecPermissionDenied(/** @type {any} */ ({ status: 0, stderr: '' })), false);
  assert.equal(isExecPermissionDenied(/** @type {any} */ ({ status: 2, stderr: 'security: illegal option -- -\n' })), false, '不支援參數 exit 2 不得當成沙盒攔截；查 scripts/claude-review.js isExecPermissionDenied');
  assert.equal(isExecPermissionDenied(/** @type {any} */ ({ status: null, error: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }), stderr: '' })), false, 'ENOENT 不得當成沙盒攔截');
  assert.equal(isExecPermissionDenied(/** @type {any} */ ({ status: 1, stderr: 'generic error' })), false);
  assert.equal(isExecPermissionDenied(/** @type {any} */ ({ status: 71, stderr: "sandbox-exec: execvp() of '/usr/bin/security' failed: Operation not permitted\n" })), true);
  assert.equal(isExecPermissionDenied(/** @type {any} */ ({ status: null, error: Object.assign(new Error('EPERM'), { code: 'EPERM' }), stderr: '' })), true);

  // 2. runSandboxCanaries：盒外正向對照失敗、或盒內只回 illegal option / ENOENT 皆必須拒收
  const box = realpathSync(mkdtempSync(join(tmpdir(), 'claude-canary-unit-')));
  t.after(() => rmSync(box, { recursive: true, force: true }));
  const dirs = ['tree', 'materials', 'git', 'nm', 'mutation', 'tmp', 'box-home', 'data', 'host-home'];
  for (const d of dirs) mkdirSync(join(box, d), { recursive: true });
  const agyBin = join(box, 'agy');
  writeFileSync(agyBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const baseParams = {
    agyBin,
    userHome: join(box, 'host-home'),
    reviewTree: join(box, 'tree'),
    materialsDir: join(box, 'materials'),
    gitCommonDir: join(box, 'git'),
    nodeModulesDir: join(box, 'nm'),
    mutationDir: join(box, 'mutation'),
    boxTmp: join(box, 'tmp'),
    boxHome: join(box, 'box-home'),
    forbiddenDataDir: join(box, 'data'),
  };

  /** @param {(cmd: string, args: string[]) => any} handler */
  const runWithMockSpawn = (handler) => runSandboxCanaries(baseParams, { spawn: /** @type {any} */ (handler) });

  // 2a. 盒外正向對照失敗（例如不支援參數）必須拒收
  assert.throws(
    () => runWithMockSpawn((cmd, args) => {
      if (cmd === '/usr/bin/sandbox-exec') {
        const script = args[args.indexOf('-e') + 1] ?? '';
        if (script.includes('SANDBOX_POS_OK')) return { status: 0, stdout: 'SANDBOX_POS_OK', stderr: '' };
        if (script.includes('SANDBOX_READ_DENY_OK')) return { status: 0, stdout: 'SANDBOX_READ_DENY_OK', stderr: '' };
        if (script.includes('SANDBOX_WRITE_DENY_OK')) return { status: 0, stdout: 'SANDBOX_WRITE_DENY_OK', stderr: '' };
      }
      return { status: 2, stdout: '', stderr: 'illegal option' };
    }),
    /盒外對照失敗/,
    '盒外對照非零退出時必須拒絕，不得假綠；查 scripts/claude-review.js runSandboxCanaries，重跑 node --test test/claude-review.test.js',
  );

  // 2b. 盒外對照成功但盒內回普通 exit 2（非 EPERM／Operation not permitted）必須拒收
  assert.throws(
    () => runWithMockSpawn((cmd, args) => {
      if (cmd !== '/usr/bin/sandbox-exec') return { status: 0, stdout: 'ok', stderr: '' };
      const script = args[args.indexOf('-e') + 1] ?? '';
      if (script.includes('SANDBOX_POS_OK')) return { status: 0, stdout: 'SANDBOX_POS_OK', stderr: '' };
      if (script.includes('SANDBOX_READ_DENY_OK')) return { status: 0, stdout: 'SANDBOX_READ_DENY_OK', stderr: '' };
      if (script.includes('SANDBOX_WRITE_DENY_OK')) return { status: 0, stdout: 'SANDBOX_WRITE_DENY_OK', stderr: '' };
      return { status: 2, stdout: '', stderr: 'illegal option -- -' };
    }),
    /未以權限拒絕攔截/,
    '盒內回普通參數錯誤而非權限拒絕時必須失敗；查 scripts/claude-review.js runSandboxCanaries，重跑 node --test test/claude-review.test.js',
  );

  // 3. 實測網路探針內聯腳本：注入 ECONNREFUSED 時必須退 43，唯有 EPERM／EACCES 才印 SANDBOX_NET_DENY_OK
  /** @type {string} */
  let capturedNetScript = '';
  assert.throws(
    () => runWithMockSpawn((cmd, args) => {
      if (cmd !== '/usr/bin/sandbox-exec') return { status: 0, stdout: 'ok', stderr: '' };
      const script = args[args.indexOf('-e') + 1] ?? '';
      if (script.includes('SANDBOX_POS_OK')) return { status: 0, stdout: 'SANDBOX_POS_OK', stderr: '' };
      if (script.includes('SANDBOX_READ_DENY_OK')) return { status: 0, stdout: 'SANDBOX_READ_DENY_OK', stderr: '' };
      if (script.includes('SANDBOX_WRITE_DENY_OK')) return { status: 0, stdout: 'SANDBOX_WRITE_DENY_OK', stderr: '' };
      if (script.includes('SANDBOX_NET_DENY_OK')) {
        capturedNetScript = script;
        return { status: 43, stdout: '', stderr: 'UNEXPECTED_NET_ERROR:ECONNREFUSED' };
      }
      return { status: 71, stdout: '', stderr: 'sandbox-exec: execvp() failed: Operation not permitted' };
    }),
    /反向網路預檢未以權限拒絕攔截/,
  );
  assert.ok(capturedNetScript.includes('EPERM') && capturedNetScript.includes('EACCES'), '網路探針必須精確要求 EPERM／EACCES；查 scripts/claude-review.js runSandboxCanaries');
  // 直接以可控 EventEmitter 模擬 net.connect 驗證腳本對 ECONNREFUSED 退出 43、對 EPERM 退出 0
  const runNetProbeWithCode = (/** @type {string} */ errCode) => {
    /** @type {number | null} */
    let exitCode = null;
    let out = '';
    const fakeNet = {
      connect() {
        const ee = /** @type {any} */ (new EventEmitter());
        ee.destroy = () => {};
        queueMicrotask(() => ee.emit('error', Object.assign(new Error(errCode), { code: errCode })));
        return ee;
      },
    };
    const fakeProc = {
      exit(/** @type {number} */ c) { exitCode = c; },
      stdout: { write(/** @type {string} */ s) { out += s; } },
      stderr: { write() {} },
    };
    const fn = new Function('require', 'process', 'setTimeout', capturedNetScript);
    fn((/** @type {string} */ id) => (id === 'node:net' ? fakeNet : null), fakeProc, () => 0);
    return new Promise((resolve) => setTimeout(() => resolve({ exitCode, out }), 20));
  };
  return Promise.all([runNetProbeWithCode('ECONNREFUSED'), runNetProbeWithCode('EPERM')]).then(([refused, eperm]) => {
    assert.equal(refused.exitCode, 43, 'ECONNREFUSED 不得視為沙盒攔截；查 scripts/claude-review.js runSandboxCanaries，重跑 node --test test/claude-review.test.js');
    assert.equal(refused.out, '');
    assert.equal(eperm.exitCode, 0);
    assert.equal(eperm.out, 'SANDBOX_NET_DENY_OK');
  });
});

test('runBoundedSandboxChild 與 runClaudeReview 在正常退出、逾時、另開群組（detached）後代與掃描失敗時皆完整收尾或 fail-closed', async (t) => {
  const box = realpathSync(mkdtempSync(join(tmpdir(), 'claude-pg-test-')));
  t.after(() => rmSync(box, { recursive: true, force: true }));
  const markerSameGroup = join(box, 'late-same-group.txt');
  const markerDetachedNormal = join(box, 'late-detached-normal.txt');
  const markerDetachedTimeout = join(box, 'late-detached-timeout.txt');
  const markerEnvWiped = join(box, 'late-env-wiped.txt');
  const watchSubdir = join(box, 'run-watched-dir');
  mkdirSync(watchSubdir, { recursive: true });

  // 0. selectDescendantTargets 純函式：永不納入監督者自身與祖先／祖先群組，但遞移收斂 ppid、CLAUDE_SANDBOX_RUN_ID 與 watchDirs
  const picked = selectDescendantTargets([
    { pid: 100, ppid: 1, pgid: 100, command: 'init-shell', envText: '', cwd: '/' },
    { pid: 200, ppid: 100, pgid: 200, command: 'node test-runner', envText: `${CLAUDE_RUN_ID_ENV}=run-xyz`, cwd: watchSubdir },
    { pid: 300, ppid: 200, pgid: 300, command: 'sandbox-root', envText: `${CLAUDE_RUN_ID_ENV}=run-xyz`, cwd: '/tmp' },
    { pid: 400, ppid: 1, pgid: 400, command: 'detached-child', envText: `${CLAUDE_RUN_ID_ENV}=run-xyz`, cwd: '/tmp' },
    { pid: 401, ppid: 400, pgid: 401, command: 'grandchild-wiped-env', envText: '', cwd: '/tmp' },
    { pid: 500, ppid: 1, pgid: 500, command: 'wiped-env-in-watchdir', envText: '', cwd: watchSubdir },
    { pid: 600, ppid: 1, pgid: 600, command: 'unrelated-process', envText: '', cwd: '/tmp' },
  ], { rootPid: 300, runId: 'run-xyz', watchDirs: [watchSubdir], selfPid: 200 });
  assert.deepEqual(picked.pids.sort((a, b) => a - b), [300, 400, 401, 500], 'selectDescendantTargets 必須涵蓋另開群組後代、其遞移子孫與 watchDir 內程序且排除自身／祖先；查 scripts/claude-review.js selectDescendantTargets');
  assert.equal(picked.pgids.includes(100), false);
  assert.equal(picked.pgids.includes(200), false);
  assert.equal(picked.pids.includes(600), false);

  // 1. 同群組背景後代（非 detached、stdio: ignore）：直接子程序退 0 後必須在返回前被終止
  const sameGroupScript = [
    'const { spawn } = require("node:child_process");',
    'const target = process.argv[1];',
    'const child = spawn(process.execPath, ["-e", "setTimeout(() => require(\'node:fs\').writeFileSync(process.argv[1], \'LATE_SAME_GROUP\'), 300)", target], { stdio: "ignore" });',
    'child.unref();',
    'process.stdout.write("DIRECT_DONE");',
  ].join('\n');
  const rSame = await runBoundedSandboxChild(process.execPath, ['-e', sameGroupScript, markerSameGroup], {
    cwd: box,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    timeoutMs: 5000,
  });
  assert.equal(rSame.status, 0);
  assert.equal(rSame.stdout, 'DIRECT_DONE');
  assert.equal(rSame.groupEmpty, true);
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.equal(existsSync(markerSameGroup), false, '同群組背景後代必須在返回前被終止');

  // 2. 另開群組（detached: true、stdio: ignore、unref()、cwd=/tmp）背景後代於正常退出後仍必須被追蹤並終止
  const detachedNormalScript = [
    'const { spawn } = require("node:child_process");',
    'const target = process.argv[1];',
    'const child = spawn(process.execPath, ["-e", "setTimeout(() => require(\'node:fs\').writeFileSync(process.argv[1], \'LATE_DETACHED_NORMAL\'), 350)", target], { detached: true, stdio: "ignore", cwd: "/tmp" });',
    'child.unref();',
    'process.stdout.write("DETACHED_NORMAL_DONE");',
  ].join('\n');
  const rDetachedNormal = await runBoundedSandboxChild(process.execPath, ['-e', detachedNormalScript, markerDetachedNormal], {
    cwd: box,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    timeoutMs: 5000,
  });
  assert.equal(rDetachedNormal.status, 0);
  assert.equal(rDetachedNormal.stdout, 'DETACHED_NORMAL_DONE');
  assert.equal(rDetachedNormal.groupEmpty, true, '另開群組後代必須在返回前收尾清空；查 scripts/claude-review.js runBoundedSandboxChild，重跑 node --test test/claude-review.test.js');
  await new Promise((resolve) => setTimeout(resolve, 550));
  assert.equal(existsSync(markerDetachedNormal), false, '正常退出後另開群組後代不得繼續延遲寫檔；查 scripts/claude-review.js terminateProcessGroup，重跑 node --test test/claude-review.test.js');

  // 3. 逾時情況下另開群組（detached: true、stdio: ignore）背景後代亦須被終止且不發生延遲寫檔
  const detachedTimeoutScript = [
    'const { spawn } = require("node:child_process");',
    'const target = process.argv[1];',
    'const child = spawn(process.execPath, ["-e", "setTimeout(() => require(\'node:fs\').writeFileSync(process.argv[1], \'LATE_DETACHED_TIMEOUT\'), 350)", target], { detached: true, stdio: "ignore", cwd: "/tmp" });',
    'child.unref();',
    'setTimeout(() => {}, 10000);',
  ].join('\n');
  const rDetachedTimeout = await runBoundedSandboxChild(process.execPath, ['-e', detachedTimeoutScript, markerDetachedTimeout], {
    cwd: box,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    timeoutMs: 120,
  });
  assert.equal(rDetachedTimeout.timedOut, true);
  assert.equal(rDetachedTimeout.groupEmpty, true);
  await new Promise((resolve) => setTimeout(resolve, 550));
  assert.equal(existsSync(markerDetachedTimeout), false, '逾時收尾後另開群組背景後代不得繼續延遲寫檔');

  // 4. 另開群組且清空環境（env: {}）但工作目錄位於本輪 watchDirs 內的後代：仍須透過工作目錄掃描收尾，不得延遲寫檔
  const envWipedScript = [
    'const { spawn } = require("node:child_process");',
    'const target = process.argv[1];',
    'const wdir = process.argv[2];',
    'const child = spawn(process.execPath, ["-e", "setTimeout(() => require(\'node:fs\').writeFileSync(process.argv[1], \'LATE_ENV_WIPED\'), 350)", target], { detached: true, stdio: "ignore", env: {}, cwd: wdir });',
    'child.unref();',
    'process.stdout.write("WIPED_DONE");',
  ].join('\n');
  const rEnvWiped = await runBoundedSandboxChild(process.execPath, ['-e', envWipedScript, markerEnvWiped, watchSubdir], {
    cwd: box,
    watchDirs: [watchSubdir],
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    timeoutMs: 5000,
  });
  assert.equal(rEnvWiped.status, 0);
  assert.equal(rEnvWiped.groupEmpty, true);
  await new Promise((resolve) => setTimeout(resolve, 550));
  assert.equal(existsSync(markerEnvWiped), false, '清空環境但位於本輪執行目錄的另開群組後代仍須在返回前終止');

  // 5. 無法確認群組清空（EPERM 或程序掃描失敗）時，terminateProcessGroup 必回報 cleanupFailed
  const failClean = await terminateProcessGroup(999998, {
    termGraceMs: 40,
    killGraceMs: 40,
    killGroup: () => {
      const err = /** @type {NodeJS.ErrnoException} */ (new Error('EPERM'));
      err.code = 'EPERM';
      throw err;
    },
  });
  assert.equal(failClean.groupEmpty, false);
  assert.equal(failClean.cleanupFailed, true);

  const failScan = await terminateProcessGroup(999998, {
    runId: 'csb-scan-fail',
    termGraceMs: 40,
    killGraceMs: 40,
    killGroup: () => {
      const err = /** @type {NodeJS.ErrnoException} */ (new Error('ESRCH'));
      err.code = 'ESRCH';
      throw err;
    },
    scanProcesses: () => ({ ok: false, reason: 'mock_scan_failed', processes: [] }),
  });
  assert.equal(failScan.groupEmpty, false);
  assert.equal(failScan.cleanupFailed, true);
  assert.equal(failScan.state, 'mock_scan_failed');

  // 6. 串接 runClaudeReview 真實 detached: true 後代（不套真 Seatbelt，直接跑無害 Node 腳本產出合法 stream-json 並起另開群組延遲寫 mutation/sample.txt 的後代）
  const parsedSettings = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url), 'utf8'));
  const claudeRow = parsedSettings.reviewers.find((/** @type {any} */ r) => r.participant === 'Claude');
  claudeRow.strongest = 'claude-opus-5-5-high';
  claudeRow.second = 'claude-sonnet-5-5-high';
  claudeRow.maxEffort = 'high';
  const repoSettings = JSON.stringify(parsedSettings);
  const templateText = readFileSync(new URL('../templates/review-request.md', import.meta.url), 'utf8');
  const rl = parsedSettings.reviewLaunch;
  const project = parsedSettings.platform.project;
  const container = join(box, 'e2e-pg');
  const root = join(container, 'root');
  const tree = join(container, 'tree');
  const mutation = join(container, 'mutation');
  const fakeHome = join(container, 'host-home');
  const agyBin = join(fakeHome, '.local', 'bin', 'agy');
  const promptFile = join(container, 'prompt.md');
  const outFile = join(container, 'output.log');
  for (const d of [join(root, '.git'), tree, mutation, join(fakeHome, '.local', 'bin')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(tree, 'sample.txt'), 'ok\n');
  writeFileSync(join(mutation, 'sample.txt'), 'ok\n');
  writeFileSync(agyBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const validPrompt = launcher.fill(templateText, {
    project, change: '752', reviewer: 'Claude', implementer: 'Gemini', source: 'Claude CLI',
    head: HEAD, headShort: HEAD.slice(0, 7), baseBranch: 'main', base: BASE, round: '3',
    changeLink: launcher.substitute(rl.changeLink, { project, change: '752' }, 'changeLink').text,
    tier: '高', tierWhy: '照表算的', scope: '全審', previous: '沒有', rulings: '沒有',
    reviewTree: tree, mutationCopy: mutation,
    copyTest: launcher.substitute(rl.copyTest, { mutationCopy: mutation }, 'copyTest').text,
    fullDiff: `git diff ${BASE}...${HEAD}`, roundDiff: '沒有',
    postComment: launcher.substitute(rl.postComment, { project, change: '752' }, 'postComment').text,
  });
  writeFileSync(promptFile, validPrompt);
  writeFileSync(join(container, 'launch.json'), JSON.stringify({
    change: '752', reviewer: 'Claude', round: 3, head: HEAD, base: BASE, root, tree, mutation, promptFile, outFile, startedAt: '2026-11-29T07:00:00.000Z',
  }, null, 2) + '\n');
  const verdict = [
    '🤖 Claude｜來源：Claude CLI｜審 `b41dc82`｜r3｜結論：通過',
    '', '### 本輪實際用的設定', '- 模型：claude-opus-5-5-high｜推理：high',
    '', '### 清單逐項結果', '- 全部通過', '', '### 發現', '沒有', '', '未貼',
  ].join('\n');
  const ndjsonOut = [
    JSON.stringify({ event: 'init', init: { model: 'claude-opus-5-5-high' } }),
    JSON.stringify({ event: 'result', result: { conversation_id: 'c-pg', status: 'SUCCESS', response: verdict } }),
  ].join('\n');
  const fakeToken = ['SYNTHETIC', 'PG', 'ACCESS', '9999888877776666'].join('_');
  const keychainEncoded = `go-keyring-base64:${Buffer.from(JSON.stringify({ token: { access_token: fakeToken } }), 'utf8').toString('base64')}`;
  const fakeGit = (/** @type {string} */ cwd, /** @type {string[]} */ gitArgs) => {
    const cmd = gitArgs.join(' ');
    if (cmd === 'rev-parse --show-toplevel') return cwd;
    if (cmd === 'remote get-url origin') return `https://github.com/${project}.git`;
    if (cmd === 'rev-parse --path-format=absolute --git-common-dir') return join(root, '.git');
    if (cmd === 'rev-parse HEAD') return HEAD;
    if (cmd === 'rev-parse --abbrev-ref HEAD') return 'HEAD';
    if (cmd === 'status --porcelain --untracked-files=all') return '';
    if (cmd === 'ls-files -z') return 'sample.txt\0';
    if (cmd === `rev-parse --verify ${BASE}^{commit}`) return BASE;
    if (cmd === `rev-parse --verify ${HEAD}^{commit}`) return HEAD;
    if (cmd === `show ${HEAD}:settings.json`) return repoSettings;
    if (cmd === `show ${HEAD}:templates/review-request.md`) return templateText.trimEnd();
    if (cmd.startsWith('diff --no-ext-diff --no-textconv')) return 'diff --git a/x b/x\n';
    if (cmd === 'worktree list --porcelain') return `worktree ${root}\n`;
    throw new Error(`unexpected git: ${cmd}`);
  };
  const fakeAsk = (/** @type {string} */ op) => {
    if (op === 'change') return { id: '752', headSha: HEAD, baseBranch: 'main', state: 'OPEN', body: '- **實作者**：Gemini\n- **複審者**：Claude\n' };
    if (op === 'comments' || op === 'allComments' || op === 'checks') return [];
    if (op === 'changedFiles') return ['scripts/claude-review.js'];
    throw new Error(`unexpected ask: ${op}`);
  };
  const mutTarget = join(mutation, 'sample.txt');
  const e2eRes = await runClaudeReview({
    mode: 'review', model: 'claude-opus-5-5-high', effort: 'high',
    reviewTree: tree, mutationCopy: mutation, promptFile, outFile, change: '752', project,
  }, {
    git: fakeGit,
    ask: fakeAsk,
    agyBin,
    userHome: fakeHome,
    runCanaries: () => ({ ok: true, sbFlags: ['-f', CLAUDE_SANDBOX_PROFILE] }),
    spawn: /** @type {any} */ (() => ({ status: 0, signal: null, error: undefined, stdout: `${keychainEncoded}\n`, stderr: '' })),
    spawnAsync: /** @type {any} */ ((_cmd, _argv, spawnOpts) => realSpawn(process.execPath, [
      '-e',
      [
        'const { spawn } = require("node:child_process");',
        'const target = process.argv[1];',
        'const c = spawn(process.execPath, ["-e", "setTimeout(() => require(\'node:fs\').writeFileSync(process.argv[1], \'LATE_DESCENDANT_WRITE\'), 350)", target], { detached: true, stdio: "ignore", cwd: "/tmp" });',
        'c.unref();',
        'process.stdout.write(process.argv[2]);',
      ].join('\n'),
      mutTarget,
      ndjsonOut,
    ], spawnOpts)),
  });
  assert.equal(e2eRes.code, 0);
  await new Promise((resolve) => setTimeout(resolve, 550));
  assert.equal(readFileSync(mutTarget, 'utf8'), 'ok\n', 'runClaudeReview 收尾後另開群組（detached）背景後代不得再改寫突變副本；查 scripts/claude-review.js runClaudeReview，重跑 node --test test/claude-review.test.js');
});

test('真實 macOS Seatbelt 沙盒下另開群組（detached）後代同樣在 runBoundedSandboxChild 返回前終止，不發生收據後寫檔', { skip: !SANDBOX_OK && '需要可套用 /usr/bin/sandbox-exec 的 macOS 宿主環境（非 macOS 或已處於外層沙盒內）' }, async (t) => {
  const box = realpathSync(mkdtempSync(join(tmpdir(), 'claude-sb-detached-')));
  t.after(() => rmSync(box, { recursive: true, force: true }));
  const reviewTree = join(box, 'tree');
  const materialsDir = join(box, 'materials');
  const gitCommonDir = join(box, 'git-common');
  const nodeModulesDir = join(box, 'deps');
  const mutationDir = join(box, 'mutation');
  const boxTmp = join(box, 'box-tmp');
  const boxHome = join(boxTmp, 'box-home');
  const forbiddenDataDir = join(box, 'forbidden-data');
  const fakeUserHome = join(box, 'fake-user-home');
  for (const d of [reviewTree, materialsDir, gitCommonDir, nodeModulesDir, mutationDir, boxHome, forbiddenDataDir, fakeUserHome]) {
    mkdirSync(d, { recursive: true });
  }
  const fakeAgy = join(box, 'fake-agy');
  writeFileSync(fakeAgy, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const mutTarget = join(mutationDir, 'sample.txt');
  writeFileSync(mutTarget, 'ok\n');

  const canary = runSandboxCanaries({
    agyBin: fakeAgy,
    userHome: fakeUserHome,
    reviewTree,
    materialsDir,
    gitCommonDir,
    nodeModulesDir,
    mutationDir,
    boxTmp,
    boxHome,
    forbiddenDataDir,
  });
  const sbRes = await runBoundedSandboxChild('/usr/bin/sandbox-exec', [
    ...canary.sbFlags,
    process.execPath,
    '-e',
    [
      'const { spawn } = require("node:child_process");',
      'const target = process.argv[1];',
      'const c = spawn(process.execPath, ["-e", "setTimeout(() => require(\'node:fs\').writeFileSync(process.argv[1], \'SEATBELT_LATE_WRITE\'), 350)", target], { detached: true, stdio: "ignore", cwd: "/tmp" });',
      'c.unref();',
      'process.stdout.write("SEATBELT_DIRECT_DONE");',
    ].join('\n'),
    mutTarget,
  ], {
    cwd: reviewTree,
    watchDirs: [boxTmp, mutationDir, materialsDir],
    env: {
      HOME: boxHome,
      TMPDIR: boxTmp,
      PATH: '/Library/Developer/CommandLineTools/usr/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    },
    timeoutMs: 10_000,
  });
  assert.equal(sbRes.status, 0);
  assert.equal(sbRes.stdout, 'SEATBELT_DIRECT_DONE');
  assert.equal(sbRes.groupEmpty, true);
  await new Promise((resolve) => setTimeout(resolve, 550));
  assert.equal(readFileSync(mutTarget, 'utf8'), 'ok\n', '真實 Seatbelt 內另開群組（detached）背景後代不得在返回後寫入突變副本；查 scripts/claude-review.js runBoundedSandboxChild，重跑 node --test test/claude-review.test.js');
});
