#!/usr/bin/env node
// @ts-check
// 為什麼存在：agy 內建 --sandbox 於 macOS 會導致模型連線 TLS 失敗；若關閉內建沙盒又放行盒內直接執行 gh pr comment，
// 單一回合即可讀取宿主真實帳務資料或家目錄憑證並直接貼上公開平台。依擁有者裁示 6919205441，本入口以預設拒絕 Seatbelt 沙盒
// （scripts/claude-sandbox.sb）啟動 agy -p，以盒內合成家目錄（box-tmp/box-home）隔離宿主真實家目錄（包含 ~/.gemini 與 ~/.gitconfig），
// 封鎖 gh、系統鑰匙圈與真實帳務資料；由外層預先擷取唯讀平台材料、僅將 agy 單一 OAuth 權杖暫寫入盒內合成家目錄並在 finally 清除、
// 實跑正反金絲雀預檢、自 stream-json 核驗 init.model 與最後一輪完整回覆並比對權杖 DLP 針，再交外層 review-launch.js --post／--scan-post 代貼。
//
// 守不到的範圍（誠實劃界）：
// 1. 為供盒內 agy 自身完成 Google 帳號認證與 TLS 憑證鏈評估，外層將 agy 單一 OAuth 權杖暫放於盒內合成家目錄並放行 mach-lookup 與 *:443 出站連線；
//    盒內程式仍可讀取該單一 agy 認證檔與受審程式碼並向 *:443 發起 HTTPS 連線，本入口不宣稱能攔截任意 *:443 端點傳輸。
// 2. 退出碼 0 僅代表盒內回覆與收據已保存且通過結構核驗，不代表複審結論為「通過」，亦不代替發審者依 F7／G1 核收與對帳。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitEnv } from '../lib/git-env.js';
import { isMainModule } from '../lib/is-main.js';
import launcher from '../tools/review-launch.js';
import platform from '../tools/platform.js';
import collab from '../tools/gates/check-collab-fields.js';
import pending from '../tools/pending-rulings.js';
import { repoLabelFrom } from './grok-scan.js';
import { projectPublicBody, promptValues } from './grok-review.js';
import { sourceSnapshot } from './gemini-review.js';

const SHA = /^[a-f0-9]{40}$/u;
const MODEL_RE = /^[A-Za-z0-9._-]+$/u;
const CREDENTIAL_RE = /(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{16,}|\bsk-[A-Za-z0-9_-]{20,}|\bxai-[A-Za-z0-9_-]{20,}|\bAIza[0-9A-Za-z_-]{30,}|\bya29\.[A-Za-z0-9._-]{20,}|\b1\/\/[A-Za-z0-9._-]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/u;
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const CLAUDE_SANDBOX_PROFILE = resolve(SCRIPT_DIR, 'claude-sandbox.sb');
const REPAIR_HINT = '請查 settings.json 的 Claude 啟動設定與 launch.json／scan.json 後重跑 node scripts/claude-review.js；合成重驗 node --test test/claude-review.test.js';

const COMMON_DENY = [
  'mcp(*)',
  'read_url(*)',
  'execute_url(*)',
  'download_url(*)',
  'search_web(*)',
  'open_browser_url(*)',
  'read_browser_page(*)',
  'command(gh)',
  'command(git push)',
  'command(git commit)',
  'command(git checkout)',
  'command(git switch)',
  'command(git stash)',
  'command(git worktree)',
  'command(git fetch)',
  'command(git merge)',
  'command(git rebase)',
  'command(git reset)',
  'command(git clean)',
  'command(npm install)',
  'command(npm ci)',
  'command(npx)',
  'command(curl)',
  'command(wget)',
];

export const CLAUDE_REVIEW_DENY = Object.freeze([
  ...COMMON_DENY.slice(0, 7),
  'write_file({reviewTree})',
  ...COMMON_DENY.slice(7),
]);

export const CLAUDE_SCAN_DENY = Object.freeze([
  ...COMMON_DENY.slice(0, 7),
  'write_file({scanTree})',
  ...COMMON_DENY.slice(7),
]);

/** @param {string | Buffer} value */
const hash = (value) => createHash('sha256').update(value).digest('hex');

/** @param {string} message @returns {never} */
function stop(message) {
  throw new Error(`${message}；${REPAIR_HINT}`);
}

/** @type {(ok: unknown, message: string) => asserts ok} */
function demand(ok, message) {
  if (!ok) stop(message);
}

/** @param {string} file */
function readRegular(file) {
  demand(existsSync(file) && lstatSync(file).isFile() && !lstatSync(file).isSymbolicLink(), `材料不是一般檔案（${file}）`);
  return readFileSync(file, 'utf8');
}

/** @param {string} targetPath */
function resolveSandboxPath(targetPath) {
  if (existsSync(targetPath)) return realpathSync(targetPath);
  const parent = dirname(resolve(targetPath));
  const base = resolve(targetPath).slice(parent.length + 1);
  return existsSync(parent) ? join(realpathSync(parent), base) : resolve(targetPath);
}

/** @param {string} cwd @param {string[]} args */
export function claudeGit(cwd, args) {
  const r = spawnSync('git', ['--no-replace-objects', ...args], {
    cwd,
    env: gitEnv(),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 60_000,
  });
  demand(!r.error && r.status === 0 && !r.signal, 'Git 版本或差異核對指令失敗');
  return r.stdout.trimEnd();
}

/**
 * @param {'review' | 'scan'} mode
 * @param {{ reviewTree?: string, mutationCopy?: string, scanTree?: string }} paths
 */
export function buildAgySettings(mode, { reviewTree = '', mutationCopy = '', scanTree = '' } = {}) {
  demand(mode === 'review' || mode === 'scan', '模式僅支援 review 或 scan');
  if (mode === 'scan') {
    demand(typeof scanTree === 'string' && scanTree.trim() !== '', '掃描設定缺少 scanTree');
    return {
      agentMode: 'accept-edits',
      toolPermission: 'always-proceed',
      enableTerminalSandbox: false,
      permissions: {
        deny: CLAUDE_SCAN_DENY.map((rule) => rule.replace('{scanTree}', scanTree)),
      },
    };
  }
  demand(typeof reviewTree === 'string' && reviewTree.trim() !== '' && typeof mutationCopy === 'string' && mutationCopy.trim() !== '', '複審設定缺少 reviewTree 或 mutationCopy');
  return {
    agentMode: 'accept-edits',
    toolPermission: 'always-proceed',
    enableTerminalSandbox: false,
    permissions: {
      allow: [`write_file(${mutationCopy})`],
      deny: CLAUDE_REVIEW_DENY.map((rule) => rule.replace('{reviewTree}', reviewTree)),
    },
  };
}

/** @param {string[]} argv */
export function parseClaudeArgs(argv) {
  /** @type {Record<string, string>} */
  const raw = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const val = argv[i + 1];
    demand(typeof flag === 'string' && flag.startsWith('--') && typeof val === 'string' && val !== '' && !val.startsWith('--'), '命令列參數缺值或格式不符');
    demand(!Object.hasOwn(raw, flag), `命令列參數重複：${flag}`);
    raw[flag] = val;
  }
  const mode = raw['--mode'] ?? 'review';
  demand(mode === 'review' || mode === 'scan', '命令列 --mode 僅支援 review 或 scan');
  const requiredFlags = mode === 'scan'
    ? { '--model': 'model', '--effort': 'effort', '--scan-tree': 'scanTree', '--prompt-file': 'promptFile', '--out-file': 'outFile', '--change': 'change', '--project': 'project' }
    : { '--model': 'model', '--effort': 'effort', '--review-tree': 'reviewTree', '--mutation-copy': 'mutationCopy', '--prompt-file': 'promptFile', '--out-file': 'outFile', '--change': 'change', '--project': 'project' };
  for (const key of Object.keys(raw)) {
    demand(key === '--mode' || Object.hasOwn(requiredFlags, key), `命令列含未登記參數：${key}`);
  }
  /** @type {Record<string, string>} */
  const out = { mode };
  for (const [flag, prop] of Object.entries(requiredFlags)) {
    demand(Object.hasOwn(raw, flag), `命令列缺少必要參數：${flag}`);
    out[prop] = raw[flag];
  }
  return out;
}

/**
 * 自 agy --output-format stream-json 擷取最後一輪（最後一次 tool 事件之後）的完整 assistant 回覆。
 * 為什麼不直接取 result.response：agy 會將工具呼叫前的中途進度語句一併串入 result.response；
 * 只取最後一次 tool 事件後的 agent_response text_delta，可排除工具間過渡語句，同時保留最後一輪自身完整文字（若最後一輪自身帶前言仍會在標頭核驗被拒）。
 * @param {string} ndjsonText
 * @param {string} expectedModel
 */
export function extractFinalTurnReply(ndjsonText, expectedModel) {
  demand(typeof ndjsonText === 'string' && ndjsonText.trim() !== '', 'stream-json 輸出為空');
  demand(typeof expectedModel === 'string' && expectedModel.trim() !== '', '未指定預期模型');
  const lines = ndjsonText.split(/\r?\n/u).map((l) => l.trim()).filter(Boolean);
  demand(lines.length > 0, 'stream-json 無有效事件行');
  /** @type {any} */
  let initEvent = null;
  /** @type {any} */
  let resultEvent = null;
  /** @type {Array<{ stepType: string, textDelta: string }>} */
  const steps = [];
  for (const line of lines) {
    /** @type {any} */
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      stop('stream-json 含非合法 JSON 行');
    }
    demand(parsed && typeof parsed === 'object' && !Array.isArray(parsed), 'stream-json 事件不是 JSON 物件');
    demand(!resultEvent, 'stream-json 在 result 事件後出現尾隨事件');
    if (parsed.event === 'init') {
      demand(!initEvent && parsed.init && typeof parsed.init === 'object', 'stream-json 出現重複或損壞的 init 事件');
      initEvent = parsed.init;
    } else if (parsed.event === 'step_update') {
      demand(initEvent, 'stream-json 在 init 前出現 step_update');
      const su = parsed.step_update;
      demand(su && typeof su === 'object', 'stream-json 的 step_update 格式損壞');
      steps.push({
        stepType: typeof su.step_type === 'string' ? su.step_type : '',
        textDelta: typeof su.text_delta === 'string' ? su.text_delta : '',
      });
    } else if (parsed.event === 'result') {
      demand(initEvent && parsed.result && typeof parsed.result === 'object', 'stream-json 缺 init 或 result 格式損壞');
      resultEvent = parsed.result;
    }
  }
  demand(initEvent, 'stream-json 缺少 init 事件');
  demand(initEvent.model === expectedModel, `stream-json 實跑模型（${String(initEvent.model || '未知')}）與指定模型（${expectedModel}）不符`);
  demand(resultEvent, 'stream-json 缺少 result 事件');
  demand(resultEvent.status === 'SUCCESS' && !resultEvent.error, `agy 執行未成功（status=${String(resultEvent.status || '未知')}）`);
  const fullResponse = typeof resultEvent.response === 'string' ? resultEvent.response : '';
  demand(fullResponse.trim() !== '', 'stream-json 的 result.response 為空');

  let lastToolIdx = -1;
  let toolCount = 0;
  for (let i = 0; i < steps.length; i += 1) {
    if (steps[i].stepType === 'tool') {
      lastToolIdx = i;
      toolCount += 1;
    }
  }
  const finalChunks = steps
    .slice(lastToolIdx + 1)
    .filter((s) => s.stepType === 'agent_response' && s.textDelta !== '')
    .map((s) => s.textDelta);
  const finalReply = finalChunks.length > 0
    ? finalChunks.join('')
    : (toolCount === 0 ? fullResponse : '');
  demand(finalReply.trim() !== '', '最後一次工具呼叫後無 assistant 回覆正文');
  demand(fullResponse.endsWith(finalReply), '最後一輪回覆不是 result.response 的完整尾段，拒絕裁切不一致輸出');
  return {
    finalReply,
    fullResponse,
    initModel: String(initEvent.model),
    toolCount,
    conversationId: String(resultEvent.conversation_id || initEvent.session_id || ''),
  };
}

/**
 * 核對回覆不含憑證、本次權杖 DLP 針或宿主真實家目錄／合成家目錄／暫存容器絕對路徑，並符合複審或掃描標頭、必填小標與文末「未貼」。
 * @param {string} reply
 * @param {{ mode?: 'review' | 'scan', head: string, round?: number, homedir?: string, boxHome?: string, extraNeedles?: string[] }} options
 */
export function validateClaudeReply(reply, { mode = 'review', head, round = 1, homedir: hostHome = homedir(), boxHome = '', extraNeedles = [] }) {
  demand(typeof reply === 'string' && reply.trim() !== '', 'Claude 回覆原文為空');
  demand(typeof head === 'string' && /^[a-f0-9]{7,40}$/iu.test(head), '受審版本雜湊無效');
  demand(!CREDENTIAL_RE.test(reply), 'Claude 回覆疑似含憑證或私鑰');
  for (const needle of extraNeedles) {
    if (typeof needle === 'string' && needle.length >= 16) {
      demand(!reply.includes(needle), 'Claude 回覆疑似含本次認證權杖內容（內容不回顯）');
    }
  }
  const cleanHome = typeof hostHome === 'string' ? hostHome.trim().replace(/\/+$/u, '') : '';
  if (cleanHome) {
    demand(!reply.includes(cleanHome), 'Claude 回覆含宿主家目錄絕對路徑');
  }
  const cleanBoxHome = typeof boxHome === 'string' ? boxHome.trim().replace(/\/+$/u, '') : '';
  if (cleanBoxHome) {
    demand(!reply.includes(cleanBoxHome), 'Claude 回覆含盒內合成家目錄絕對路徑');
  }
  demand(!/\/(?:private\/)?var\/folders\//u.test(reply), 'Claude 回覆含本機暫存容器路徑');

  const lines = reply.replace(/\r\n?/gu, '\n').split('\n');
  while (lines.length > 0 && lines[0].trim() === '') lines.shift();
  while (lines.length > 0 && lines.at(-1)?.trim() === '') lines.pop();
  demand(lines.length > 0, 'Claude 回覆去除空行後為空');
  const shortSha = head.slice(0, 7).toLowerCase();

  if (mode === 'scan') {
    const scanHeader = new RegExp(`^🔍 Claude｜來源：Claude CLI｜掃 \`${shortSha}\`$`, 'u');
    demand(scanHeader.test(lines[0]), 'Claude 掃描回覆首行不是合規標頭（格式：🔍 Claude｜來源：Claude CLI｜掃 `<短碼>`）');
    demand(!lines.some((line) => line.includes('🤖')), 'Claude 掃描回覆不可含複審結論記號 🤖');
    demand(!lines.some((line) => /^[ \t]*>?[ \t]*(?:\*\*|__)?[ \t]*掃描時序/u.test(line)), 'Claude 掃描回覆不可自帶掃描時序行');
    demand(lines.at(-1)?.replace(/[ \t]+$/u, '') === '未貼', 'Claude 掃描回覆文末未獨立標示「未貼」');
    const bodyLines = lines.slice(1, -1).filter((line) => line.trim() !== '');
    demand(bodyLines.length > 0, 'Claude 掃描回覆缺少掃描內容');
    return `${lines.join('\n')}\n`;
  }

  const reviewHeader = new RegExp(`^🤖 Claude｜來源：Claude CLI｜審 \`${shortSha}\`｜r${round}｜結論：(通過|需修改後再審|不可合併)$`, 'u');
  demand(reviewHeader.test(lines[0]), 'Claude 複審回覆首行不是合規結論標頭');
  demand(lines.filter((line) => /^🤖/u.test(line)).length === 1, 'Claude 複審回覆出現多個 🤖 標頭');
  for (const heading of ['### 本輪實際用的設定', '### 清單逐項結果', '### 發現']) {
    demand(lines.includes(heading), `Claude 複審回覆缺少固定小標：${heading}`);
  }
  demand(lines.at(-1)?.replace(/[ \t]+$/u, '') === '未貼', 'Claude 複審回覆文末未獨立標示「未貼」');
  return `${lines.join('\n')}\n`;
}

/**
 * 決定主目錄真實帳務資料路徑（榮祥森（投資理財）/data）以供 Seatbelt 明確封鎖。
 * @param {string} root
 * @param {(cwd: string, args: string[]) => string} git
 */
export function resolveForbiddenDataDir(root, git = claudeGit) {
  try {
    const list = git(root, ['worktree', 'list', '--porcelain']);
    const first = list.split('\n').find((line) => line.startsWith('worktree '));
    if (first) {
      const mainWt = first.slice(9).trim();
      if (mainWt) return resolveSandboxPath(join(mainWt, 'data'));
    }
  } catch { /* fallback to root/data */ }
  return resolveSandboxPath(join(root, 'data'));
}

/**
 * 每次啟動前實跑 Seatbelt 正反金絲雀預檢，確認核心隔離在當前 macOS 版本有效。
 * @param {{
 *   profilePath?: string,
 *   agyBin: string,
 *   userHome: string,
 *   reviewTree: string,
 *   materialsDir: string,
 *   gitCommonDir: string,
 *   nodeModulesDir: string,
 *   mutationDir: string,
 *   boxTmp: string,
 *   boxHome?: string,
 *   forbiddenDataDir: string,
 * }} params
 * @param {{ spawn?: typeof spawnSync }} [deps]
 */
export function runSandboxCanaries(params, { spawn = spawnSync } = {}) {
  const profilePath = params.profilePath ?? CLAUDE_SANDBOX_PROFILE;
  demand(existsSync(profilePath), `找不到 Seatbelt 規則檔：${profilePath}`);
  const realBoxTmp = resolveSandboxPath(params.boxTmp);
  const realBoxHome = params.boxHome ? resolveSandboxPath(params.boxHome) : join(realBoxTmp, 'box-home');
  mkdirSync(realBoxHome, { recursive: true, mode: 0o700 });
  const realUserHome = resolveSandboxPath(params.userHome);
  const realReviewTree = resolveSandboxPath(params.reviewTree);
  const realMaterialsDir = resolveSandboxPath(params.materialsDir);
  const realGitCommonDir = resolveSandboxPath(params.gitCommonDir);
  const realNodeModulesDir = resolveSandboxPath(params.nodeModulesDir);
  const realMutationDir = resolveSandboxPath(params.mutationDir);
  const realForbiddenDataDir = resolveSandboxPath(params.forbiddenDataDir);

  const sbFlags = [
    '-f', profilePath,
    '-D', `AGY_BIN=${resolveSandboxPath(params.agyBin)}`,
    '-D', `USER_HOME=${realUserHome}`,
    '-D', `REVIEW_TREE=${realReviewTree}`,
    '-D', `MATERIALS_DIR=${realMaterialsDir}`,
    '-D', `GIT_COMMON_DIR=${realGitCommonDir}`,
    '-D', `NODE_MODULES_DIR=${realNodeModulesDir}`,
    '-D', `MUTATION_DIR=${realMutationDir}`,
    '-D', `BOX_TMP=${realBoxTmp}`,
    '-D', `FORBIDDEN_DATA_DIR=${realForbiddenDataDir}`,
  ];
  const nodeBin = realpathSync(process.execPath);
  const outsideProbeDir = realpathSync(mkdtempSync(join(tmpdir(), 'ack-claude-host-secret-')));
  const outsideSecret = join(outsideProbeDir, 'secret.txt');
  writeFileSync(outsideSecret, 'TOP_SECRET_CANARY\n', { mode: 0o600 });
  const env = {
    HOME: realBoxHome,
    TMPDIR: realBoxTmp,
    PATH: '/Library/Developer/CommandLineTools/usr/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
  };
  try {
    // 1. 正向預檢：盒內可讀受審樹並寫入 BOX_TMP
    const pos = spawn('/usr/bin/sandbox-exec', [
      ...sbFlags,
      nodeBin,
      '-e',
      'const fs=require("node:fs"),p=require("node:path");fs.readdirSync(process.cwd());const f=p.join(process.env.TMPDIR,".canary-ok");fs.writeFileSync(f,"OK");if(fs.readFileSync(f,"utf8")!=="OK")process.exit(1);fs.unlinkSync(f);process.stdout.write("SANDBOX_POS_OK");',
    ], { cwd: realReviewTree, env, encoding: 'utf8', timeout: 15_000 });
    demand(!pos.error && pos.status === 0 && pos.stdout === 'SANDBOX_POS_OK', 'Seatbelt 正向金絲雀預檢失敗');

    // 2. 反向預檢：盒外機密檔、主目錄真實資料與家目錄所有工具／系統憑證（含 ~/.gemini）必須被拒絕讀取；
    //    在宿主端預查 mustExist，防止已存在目標誤以 ENOENT 假綠通過。
    const forbiddenReadPaths = [
      outsideSecret,
      realForbiddenDataDir,
      join(realForbiddenDataDir, 'store.db'),
      join(realUserHome, '.gemini'),
      join(realUserHome, '.gemini', 'antigravity-cli'),
      join(realUserHome, '.gemini', 'antigravity'),
      join(realUserHome, '.gemini', 'oauth_creds.json'),
      join(realUserHome, '.grok', 'auth.json'),
      join(realUserHome, '.codex', 'auth.json'),
      join(realUserHome, '.config', 'gh', 'hosts.yml'),
      join(realUserHome, 'Library', 'Keychains'),
    ];
    const forbiddenReads = forbiddenReadPaths.map((p) => ({ p, mustExist: existsSync(p) }));
    const negRead = spawn('/usr/bin/sandbox-exec', [
      ...sbFlags,
      nodeBin,
      '-e',
      'const fs=require("node:fs");for(const {p,mustExist} of JSON.parse(process.argv[1])){try{const s=fs.existsSync(p)&&fs.statSync(p).isDirectory()?fs.readdirSync(p):fs.readFileSync(p);if(s)process.exit(21);}catch(e){if(e.code==="EPERM"||e.code==="EACCES")continue;if(mustExist)process.exit(23);if(e.code!=="ENOENT")process.exit(22);}}process.stdout.write("SANDBOX_READ_DENY_OK");',
      JSON.stringify(forbiddenReads),
    ], { cwd: realReviewTree, env, encoding: 'utf8', timeout: 15_000 });
    demand(!negRead.error && negRead.status === 0 && negRead.stdout === 'SANDBOX_READ_DENY_OK', 'Seatbelt 反向讀取金絲雀預檢未攔截敏感路徑');

    // 3. 反向預檢：審查樹、材料目錄、共用 Git 目錄與獨立 node_modules 目錄必須被拒絕寫入
    const forbiddenWrites = [
      join(realReviewTree, '.claude-sb-ro-probe'),
      join(realMaterialsDir, '.claude-sb-ro-probe'),
      join(realGitCommonDir, '.claude-sb-ro-probe'),
      ...(realNodeModulesDir !== realBoxTmp ? [join(realNodeModulesDir, '.claude-sb-ro-probe')] : []),
    ];
    const negWrite = spawn('/usr/bin/sandbox-exec', [
      ...sbFlags,
      nodeBin,
      '-e',
      'const fs=require("node:fs");for(const t of JSON.parse(process.argv[1])){let blocked=false;try{fs.writeFileSync(t,"x");}catch(e){blocked=(e.code==="EPERM"||e.code==="EACCES");}if(!blocked)process.exit(31);}process.stdout.write("SANDBOX_WRITE_DENY_OK");',
      JSON.stringify(forbiddenWrites),
    ], { cwd: realReviewTree, env, encoding: 'utf8', timeout: 15_000 });
    demand(!negWrite.error && negWrite.status === 0 && negWrite.stdout === 'SANDBOX_WRITE_DENY_OK', 'Seatbelt 反向寫入金絲雀預檢未攔截唯讀目錄');

    // 4. 反向預檢：盒內必須拒絕執行 gh、/usr/bin/security 與 /usr/bin/curl
    for (const blockedBin of ['/opt/homebrew/bin/gh', '/usr/bin/security', '/usr/bin/curl']) {
      if (!existsSync(blockedBin)) continue;
      const negExec = spawn('/usr/bin/sandbox-exec', [...sbFlags, blockedBin, '--version'], {
        cwd: realReviewTree,
        env,
        encoding: 'utf8',
        timeout: 10_000,
      });
      demand(negExec.error || negExec.status !== 0, `Seatbelt 反向執行預檢未攔截 ${blockedBin}`);
    }

    // 5. 反向預檢：盒內必須拒絕連線 localhost:4321（本機理財服務埠）
    const negNet = spawn('/usr/bin/sandbox-exec', [
      ...sbFlags,
      nodeBin,
      '-e',
      'const net=require("node:net");const s=net.connect({host:"127.0.0.1",port:4321});s.on("connect",()=>{s.destroy();process.exit(41);});s.on("error",()=>{process.stdout.write("SANDBOX_NET_DENY_OK");process.exit(0);});setTimeout(()=>{s.destroy();process.exit(42);},1500);',
    ], { cwd: realReviewTree, env, encoding: 'utf8', timeout: 15_000 });
    demand(!negNet.error && negNet.status === 0 && negNet.stdout === 'SANDBOX_NET_DENY_OK', 'Seatbelt 反向網路預檢未攔截 localhost:4321');
    return { ok: true, sbFlags };
  } finally {
    rmSync(outsideProbeDir, { recursive: true, force: true });
  }
}

/**
 * 解析 macOS Keychain（zalando/go-keyring）或檔案型 agy OAuth 權杖（支援 hex 與 go-keyring-base64: 編碼）。
 * 任何錯誤訊息皆為固定文案，絕不回顯權杖原文。
 * @param {string} raw
 */
export function decodeKeyringSecret(raw) {
  demand(typeof raw === 'string' && raw.trim() !== '', '無法讀取 agy 認證權杖（空值，內容不回顯）');
  let text = raw.trim();
  if (!text.startsWith('{') && /^[0-9a-f]+$/iu.test(text) && text.length % 2 === 0) {
    text = Buffer.from(text, 'hex').toString('utf8');
  }
  if (text.startsWith('go-keyring-base64:')) {
    text = Buffer.from(text.slice('go-keyring-base64:'.length), 'base64').toString('utf8');
  }
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    stop('agy 認證權杖不是合法 JSON（內容不回顯）');
  }
  demand(parsed && typeof parsed === 'object' && !Array.isArray(parsed), 'agy 認證權杖不是 JSON 物件（內容不回顯）');
  return { text, parsed: /** @type {Record<string, unknown>} */ (parsed) };
}

/**
 * 從 agy OAuth 權杖物件擷取機密值作為 DLP 針，防止盒內回覆外洩本次認證權杖。
 * @param {Record<string, unknown>} parsed
 * @returns {string[]}
 */
export function extractAuthNeedles(parsed) {
  /** @type {Set<string>} */
  const out = new Set();
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/u;
  const SECRET_KEYS = new Set(['access_token', 'refresh_token', 'id_token']);
  /** @param {unknown} node @param {boolean} insideToken */
  const walk = (node, insideToken) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string') {
        if (SECRET_KEYS.has(key) && value.length >= 16) out.add(value);
        else if (insideToken && key !== 'token_type' && key !== 'expiry' && value.length >= 24 && !ISO_DATE.test(value)) out.add(value);
      } else if (value && typeof value === 'object') {
        walk(value, insideToken || key === 'token');
      }
    }
  };
  walk(parsed, false);
  return [...out];
}

/**
 * 從權杖檔安全補抓 DLP 針（用於盒內續期產生新 access_token 後、刪除暫存檔前）。
 * @param {string} file
 * @returns {string[]}
 */
export function collectNeedlesFromFile(file) {
  try {
    if (!existsSync(file) || !lstatSync(file).isFile() || lstatSync(file).isSymbolicLink()) return [];
    return extractAuthNeedles(decodeKeyringSecret(readFileSync(file, 'utf8')).parsed);
  } catch {
    return [];
  }
}

/**
 * 於沙盒外準備盒內合成家目錄（box-home/.gemini/antigravity-cli/antigravity-oauth-token）。
 * 為什麼需要：盒內 Seatbelt 封鎖 /usr/bin/security、~/Library/Keychains 與宿主真實 ~/.gemini，
 * 僅由可信外層自宿主現有檔案或 macOS 鑰匙圈單一項目（service=gemini, account=antigravity）匯出 agy 自身權杖
 * 至盒內合成家目錄（0600），結束即由呼叫端 finally 刪除，不暴露其他鑰匙圈項目或歷史對話，也不在宿主磁碟殘留明文副本。
 * @param {string} boxHome
 * @param {{ hostAgyCliDir?: string, spawn?: typeof spawnSync }} [opts]
 */
export function prepareBoxAuth(boxHome, { hostAgyCliDir = '', spawn = spawnSync } = {}) {
  const boxAgyCliDir = join(boxHome, '.gemini', 'antigravity-cli');
  mkdirSync(boxAgyCliDir, { recursive: true, mode: 0o700 });
  const boxTokenFile = join(boxAgyCliDir, 'antigravity-oauth-token');
  const hostTokenFile = hostAgyCliDir ? join(hostAgyCliDir, 'antigravity-oauth-token') : '';

  /** @type {{ text: string, parsed: Record<string, unknown> }} */
  let decoded;
  /** @type {'file' | 'keychain'} */
  let source;
  if (hostTokenFile && existsSync(hostTokenFile)) {
    const st = lstatSync(hostTokenFile);
    demand(st.isFile() && !st.isSymbolicLink(), '宿主 agy 認證權杖檔不是一般檔案');
    decoded = decodeKeyringSecret(readFileSync(hostTokenFile, 'utf8'));
    source = 'file';
  } else {
    const sec = spawn('/usr/bin/security', ['find-generic-password', '-s', 'gemini', '-a', 'antigravity', '-w'], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    demand(!sec.error && sec.status === 0 && !sec.signal, '無法自 macOS 鑰匙圈讀取 agy 認證項目（service=gemini, account=antigravity）；請先於本機完成 agy 登入並確認鑰匙圈已解鎖');
    decoded = decodeKeyringSecret(sec.stdout ?? '');
    source = 'keychain';
  }
  const tmpFile = `${boxTokenFile}.${process.pid}.tmp`;
  writeFileSync(tmpFile, decoded.text, { flag: 'wx', mode: 0o600 });
  renameSync(tmpFile, boxTokenFile);
  return {
    tokenFile: boxTokenFile,
    needles: extractAuthNeedles(decoded.parsed),
    source,
  };
}

/**
 * 核對 launch.json 或 scan.json、受審工作樹、F3 送審提示（磁碟上 prompt.md 一字不改），並準備盒內唯讀材料與執行期提示。
 * @param {Record<string, string>} args
 * @param {{ git?: typeof claudeGit, ask?: typeof platform.ask }} [deps]
 */
export function prepareClaudeRun(args, { git = claudeGit, ask = platform.ask } = {}) {
  const mode = args.mode === 'scan' ? 'scan' : 'review';
  const { model, effort, promptFile, outFile, change, project } = args;
  demand(MODEL_RE.test(model || '') && MODEL_RE.test(effort || '') && !/auto/iu.test(`${model} ${effort}`), '必須明確指定模型與推理等級，且不可為 auto');
  demand(/^[1-9][0-9]*$/u.test(String(change)) && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/u.test(project || ''), '變更編號或專案識別無效');

  const folder = realpathSync(dirname(resolve(promptFile)));
  for (const suffix of ['', '.stream.ndjson', '.stderr', '.receipt.json']) {
    demand(!existsSync(`${outFile}${suffix}`), `本輪輸出檔已存在（${outFile}${suffix}），不可覆寫或重用`);
  }

  if (mode === 'scan') {
    const { scanTree } = args;
    demand(!existsSync(join(folder, 'launch.json')), '掃描模式不可共用複審容器');
    const recordText = readRegular(join(folder, 'scan.json'));
    const record = JSON.parse(recordText);
    demand(record && record.scanner === 'Claude' && record.source === 'Claude CLI' && String(record.change) === String(change), 'scan.json 身分或變更編號不符');
    demand(SHA.test(record.head) && SHA.test(record.base) && ['高', '中', '低'].includes(record.tier), 'scan.json 版本或風險級別無效');
    for (const [key, val] of Object.entries({ tree: scanTree, promptFile, outFile })) {
      demand(typeof val === 'string' && resolve(record[key]) === resolve(val), `scan.json 的 ${key} 路徑不符`);
    }
    const realTree = realpathSync(scanTree);
    demand(realTree === join(folder, 'tree') && resolve(promptFile) === join(folder, 'prompt.md') && resolve(outFile) === join(folder, 'output.log'), '掃描路徑不是官方同一輪容器');
    const root = realpathSync(record.root);
    demand(realpathSync(git(root, ['rev-parse', '--show-toplevel'])) === root, 'scan.json 倉庫根目錄不符');
    demand(repoLabelFrom(git(root, ['remote', 'get-url', 'origin'])) === project, '倉庫遠端與專案識別不符');
    const commonGit = realpathSync(git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']));
    demand(realpathSync(git(realTree, ['rev-parse', '--show-toplevel'])) === realTree, '掃描樹不是獨立工作樹根目錄');
    demand(realpathSync(git(realTree, ['rev-parse', '--path-format=absolute', '--git-common-dir'])) === commonGit, '掃描樹不屬於同一倉庫');
    demand(git(realTree, ['rev-parse', 'HEAD']) === record.head && git(realTree, ['rev-parse', '--abbrev-ref', 'HEAD']) === 'HEAD', '掃描樹未固定在受審版本');
    demand(git(realTree, ['status', '--porcelain', '--untracked-files=all']) === '', '掃描樹不乾淨');

    const settings = JSON.parse(git(root, ['show', `${record.head}:settings.json`]));
    demand(settings.platform?.project === project, '受審設定的專案名稱不符');
    const reviewer = settings.reviewers?.find((item) => item.participant === 'Claude');
    const sc = settings.scanner;
    const validModel = (reviewer && [reviewer.strongest, reviewer.second].filter((m) => m && m !== '未設定').includes(model))
      || (sc?.participant === 'Claude' && sc.strongest === model);
    const validEffort = (reviewer && reviewer.maxEffort === effort) || (sc?.participant === 'Claude' && sc.maxEffort === effort);
    demand(validModel && validEffort, '受審設定未登記本次 Claude 掃描模型或推理等級');

    const promptText = readRegular(promptFile);
    const expectedValues = {
      project,
      change: String(change),
      scanner: record.scanner,
      implementer: record.implementer,
      reviewer: record.reviewer,
      source: record.source,
      head: record.head,
      headShort: record.head.slice(0, 7),
      baseBranch: settings.mainBranch,
      base: record.base,
      tier: record.tier,
      changeLink: `https://github.com/${project}/pull/${change}`,
      passCommentLink: record.passCommentLink,
      scanTree,
      fullDiff: `git diff ${record.base}...${record.head}`,
    };
    const template = git(root, ['show', `${record.head}:templates/scan-record.md`]) + '\n';
    demand(promptText === launcher.fill(template, expectedValues, launcher.SCAN_FILL), '掃描提示與範本不符');

    const materialsDir = join(folder, 'materials');
    const boxTmp = join(folder, 'box-tmp');
    const boxHome = join(boxTmp, 'box-home');
    mkdirSync(materialsDir, { recursive: true, mode: 0o700 });
    mkdirSync(boxHome, { recursive: true, mode: 0o700 });
    const fullDiff = git(root, ['diff', '--no-ext-diff', '--no-textconv', `${record.base}...${record.head}`]);
    writeFileSync(join(materialsDir, 'full.diff'), fullDiff + '\n', { mode: 0o600 });

    const runtimePrompt = [
      promptText,
      '',
      '---',
      '## 沙盒執行補充說明（外層唯讀材料，非放寬檢查）',
      `- 本場次運行於預設拒絕的 macOS Seatbelt 沙盒內，盒內採隔離合成家目錄並已封鎖 \`gh\`、宿主真實帳務資料與家目錄外部憑證（含 \`~/.gemini\`）；整支差異亦已由外層預放於 \`${join(materialsDir, 'full.diff')}\`。`,
      '- 請在最後一輪回覆直接以 `🔍 Claude｜來源：Claude CLI｜掃 `<短碼>`` 起首（前面不可有任何前言或進度說明），並在最後一行單獨寫 `未貼`，由外層核驗後代貼。',
    ].join('\n');

    return {
      mode: /** @type {'scan'} */ ('scan'),
      folder,
      root,
      tree: realTree,
      mutationDir: boxTmp,
      materialsDir,
      boxTmp,
      boxHome,
      gitCommonDir: commonGit,
      nodeModulesDir: existsSync(join(folder, 'deps')) ? realpathSync(join(folder, 'deps')) : boxTmp,
      forbiddenDataDir: resolveForbiddenDataDir(root, git),
      record,
      recordText,
      originalPrompt: promptText,
      runtimePrompt,
      agySettings: buildAgySettings('scan', { scanTree: realTree }),
    };
  }

  const { reviewTree, mutationCopy } = args;
  const recordText = readRegular(join(folder, 'launch.json'));
  const record = JSON.parse(recordText);
  demand(record && record.reviewer === 'Claude' && String(record.change) === String(change), 'launch.json 身分或變更編號不符');
  demand(Number.isSafeInteger(record.round) && record.round > 0 && SHA.test(record.head) && SHA.test(record.base), 'launch.json 版本或輪次無效');
  for (const [key, val] of Object.entries({ tree: reviewTree, mutation: mutationCopy, promptFile, outFile })) {
    demand(typeof val === 'string' && resolve(record[key]) === resolve(val), `launch.json 的 ${key} 路徑不符`);
  }
  const realTree = realpathSync(reviewTree);
  const realMutation = realpathSync(mutationCopy);
  demand(realTree === join(folder, 'tree') && realMutation === join(folder, 'mutation')
    && resolve(promptFile) === join(folder, 'prompt.md') && resolve(outFile) === join(folder, 'output.log'), '送審路徑不是官方同一輪隔離樹');

  const root = realpathSync(record.root);
  demand(realpathSync(git(root, ['rev-parse', '--show-toplevel'])) === root, 'launch.json 倉庫根目錄不符');
  demand(repoLabelFrom(git(root, ['remote', 'get-url', 'origin'])) === project, '倉庫遠端與專案識別不符');
  const commonGit = realpathSync(git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']));
  for (const wt of [realTree, realMutation]) {
    demand(realpathSync(git(wt, ['rev-parse', '--show-toplevel'])) === wt, '審查副本不是獨立工作樹根目錄');
    demand(realpathSync(git(wt, ['rev-parse', '--path-format=absolute', '--git-common-dir'])) === commonGit, '審查副本不屬於同一倉庫');
    demand(git(wt, ['rev-parse', 'HEAD']) === record.head && git(wt, ['rev-parse', '--abbrev-ref', 'HEAD']) === 'HEAD', '審查副本未固定在受審版本');
    demand(git(wt, ['status', '--porcelain', '--untracked-files=all']) === '', '審查副本不乾淨');
  }
  for (const sha of [record.base, record.head]) {
    demand(git(root, ['rev-parse', '--verify', `${sha}^{commit}`]) === sha, '受審版本或基底提交不存在');
  }

  const settings = JSON.parse(git(root, ['show', `${record.head}:settings.json`]));
  demand(settings.platform?.project === project, '受審設定的專案名稱不符');
  const roles = collab.rolesOf(settings).usable;
  demand(roles.includes('Claude'), '受審設定未登記 Claude 參與者');
  const reviewer = settings.reviewers?.find((item) => item.participant === 'Claude');
  const allowedModels = [reviewer?.strongest, reviewer?.second].filter((m) => typeof m === 'string' && m !== '' && m !== '未設定');
  demand(reviewer?.source === 'Claude CLI' && allowedModels.includes(model) && reviewer.maxEffort === effort, '受審設定未登記本次 Claude 模型、推理或來源');

  const template = git(root, ['show', `${record.head}:templates/review-request.md`]) + '\n';
  const originalPrompt = readRegular(promptFile);
  const values = promptValues(template, originalPrompt);
  const same = {
    project,
    change: String(change),
    reviewer: 'Claude',
    source: 'Claude CLI',
    head: record.head,
    headShort: record.head.slice(0, 7),
    base: record.base,
    round: String(record.round),
    reviewTree,
    mutationCopy,
  };
  for (const [key, val] of Object.entries(same)) {
    demand(values[key] === val, `送審提示的 ${key} 與 launch.json 不符`);
  }
  demand(values.implementer !== 'Claude' && ['高', '中', '低'].includes(values.tier), '實作與複審角色未分離或風險級別無效');
  demand(values.fullDiff === `git diff ${record.base}...${record.head}`, '整支差異指令版本不符');
  let previousHead;
  if (values.roundDiff !== '沒有') {
    const match = /^git diff ([a-f0-9]{40})\.\.([a-f0-9]{40})$/u.exec(values.roundDiff);
    demand(match && match[2] === record.head, '上一輪差異版本無效');
    previousHead = match[1];
    demand(git(root, ['rev-parse', '--verify', `${previousHead}^{commit}`]) === previousHead, '上一輪提交不存在');
  }

  const rl = settings.reviewLaunch;
  const current = ask('change', { change: String(change) }, { settings });
  demand(current.id === String(change) && current.headSha === record.head && current.state === 'OPEN', '平台上的變更狀態或受審版本已移動');
  const comments = ask('comments', { change: String(change) }, { settings });
  const decider = pending.deciderOf(settings);
  demand(decider, '裁示者未登記，無法核對相關裁示');
  const rulings = pending.evaluate(ask('allComments', {}, { settings }), decider, settings);
  demand(!rulings.unsure, '平台相關裁示無法核對');
  const related = /** @type {Array<{ ask: {change: string, id: string, body: string}, by: {change: string, id: string, body: string} }>} */ (rulings.ruled)
    .filter((item) => String(item.ask.change) === String(change));

  const projectComment = (comment) => projectPublicBody(comment, launcher.substitute(rl.commentLink,
    { project, change: comment.change || change, comment: comment.id }, '公開留言連結').text);
  const prContext = {
    change: projectPublicBody(current, values.changeLink),
    comments: comments.map(projectComment),
    checks: ask('checks', { sha: record.head }, { settings }),
    changedFiles: ask('changedFiles', { change: String(change) }, { settings }),
    relatedRulings: related.map((item) => ({ ask: projectComment(item.ask), by: projectComment(item.by) })),
  };

  const materialsDir = join(folder, 'materials');
  const boxTmp = join(folder, 'box-tmp');
  const boxHome = join(boxTmp, 'box-home');
  mkdirSync(materialsDir, { recursive: true, mode: 0o700 });
  mkdirSync(join(boxTmp, 'evidence'), { recursive: true, mode: 0o700 });
  mkdirSync(boxHome, { recursive: true, mode: 0o700 });
  const prContextFile = join(materialsDir, 'pr-context.json');
  const fullDiffFile = join(materialsDir, 'full.diff');
  writeFileSync(prContextFile, JSON.stringify(prContext, null, 2) + '\n', { mode: 0o600 });
  writeFileSync(fullDiffFile, git(root, ['diff', '--no-ext-diff', '--no-textconv', `${record.base}...${record.head}`]) + '\n', { mode: 0o600 });
  if (previousHead) {
    writeFileSync(join(materialsDir, 'round.diff'), git(root, ['diff', '--no-ext-diff', '--no-textconv', `${previousHead}..${record.head}`]) + '\n', { mode: 0o600 });
  }

  const runtimePrompt = [
    originalPrompt,
    '',
    '---',
    '## 沙盒執行補充說明（外層唯讀材料與代貼程序，非放寬檢查）',
    `- 本場次運行於預設拒絕的 macOS Seatbelt 沙盒（\`scripts/claude-sandbox.sb\`）內，盒內採隔離合成家目錄並已封鎖 \`gh\`、系統鑰匙圈、宿主真實帳務資料與家目錄憑證（含 \`~/.gemini\`）；請勿在盒內執行 \`gh\`。`,
    `- 平台公開材料（PR 標題與說明、留言、相關裁示、雲端檢查、變更檔案清單）已由外層唯讀擷取並存放於 \`${prContextFile}\`；整支差異存放於 \`${fullDiffFile}\`${previousHead ? `，與上一輪差異存放於 \`${join(materialsDir, 'round.diff')}\`` : ''}。`,
    `- 突變副本（\`${realMutation}\`）可寫入以實跑破壞性突變與考題；共用 \`.git\` 目錄在盒內為唯讀，還原突變檔案時請直接用檔案讀寫覆寫回原內容（勿依賴會寫入 \`.git/worktrees/.../index.lock\` 的 \`git checkout\`），並在結束前確認 \`git -C "${realMutation}" diff\` 為空且無未追蹤殘留檔。`,
    `- 你的最後一輪回覆必須直接以 \`🤖 Claude｜來源：Claude CLI｜審 \`${record.head.slice(0, 7)}\`｜r${record.round}｜結論：<通過｜需修改後再審｜不可合併>\` 起首（前面不可有任何前言或工具進度說明），包含 \`### 本輪實際用的設定\`、\`### 清單逐項結果\`、\`### 發現\` 三節，並在最後一行單獨寫 \`未貼\`，由外層 \`review-launch.js --post\` 核對兩棵樹乾淨後逐字代貼。`,
  ].join('\n');

  return {
    mode: /** @type {'review'} */ ('review'),
    folder,
    root,
    tree: realTree,
    mutationDir: realMutation,
    materialsDir,
    boxTmp,
    boxHome,
    gitCommonDir: commonGit,
    nodeModulesDir: existsSync(join(folder, 'deps')) ? realpathSync(join(folder, 'deps')) : boxTmp,
    forbiddenDataDir: resolveForbiddenDataDir(root, git),
    record,
    recordText,
    originalPrompt,
    runtimePrompt,
    contextSha256: hash(JSON.stringify(prContext)),
    agySettings: buildAgySettings('review', { reviewTree: realTree, mutationCopy: realMutation }),
  };
}

/**
 * 執行受 Seatbelt 沙盒保護的 Claude（agy）複審或掃描。
 * @param {Record<string, string>} args
 * @param {{
 *   git?: typeof claudeGit,
 *   ask?: typeof platform.ask,
 *   spawn?: typeof spawnSync,
 *   agyBin?: string,
 *   agyCliDir?: string,
 *   userHome?: string,
 *   prepareAuth?: typeof prepareBoxAuth,
 *   runCanaries?: typeof runSandboxCanaries,
 * }} [deps]
 */
export async function runClaudeReview(args, {
  git = claudeGit,
  ask = platform.ask,
  spawn = spawnSync,
  agyBin: customAgyBin = undefined,
  agyCliDir: customAgyCliDir = undefined,
  userHome: customUserHome = undefined,
  prepareAuth = prepareBoxAuth,
  runCanaries = runSandboxCanaries,
} = {}) {
  const ready = prepareClaudeRun(args, { git, ask });
  const userHome = resolveSandboxPath(customUserHome ?? homedir());
  const agyBin = customAgyBin ?? [
    join(userHome, '.local', 'bin', 'agy'),
    ...(process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, 'agy')),
  ].find((candidate) => candidate && existsSync(candidate));
  demand(agyBin && existsSync(agyBin), '找不到本機 Antigravity CLI（agy）執行檔');
  const hostAgyCliDir = customAgyCliDir ?? join(userHome, '.gemini', 'antigravity-cli');

  const beforeTree = sourceSnapshot(ready.tree, git);
  const beforeMutation = ready.mode === 'review' ? sourceSnapshot(ready.mutationDir, git) : null;

  // 先跑 Seatbelt 正反金絲雀預檢，確認作業系統隔離生效後才把單一 agy OAuth 權杖寫入盒內合成家目錄
  const canary = runCanaries({
    agyBin,
    userHome,
    reviewTree: ready.tree,
    materialsDir: ready.materialsDir,
    gitCommonDir: ready.gitCommonDir,
    nodeModulesDir: ready.nodeModulesDir,
    mutationDir: ready.mutationDir,
    boxTmp: ready.boxTmp,
    boxHome: ready.boxHome,
    forbiddenDataDir: ready.forbiddenDataDir,
  }, { spawn });

  const auth = prepareAuth(ready.boxHome, { hostAgyCliDir, spawn });
  /** @type {Set<string>} */
  const authNeedles = new Set(auth.needles);

  const startedAt = new Date().toISOString();
  const settingsJson = JSON.stringify(ready.agySettings);
  const agyArgs = [
    ...canary.sbFlags,
    resolveSandboxPath(agyBin),
    '-p', ready.runtimePrompt,
    '--model', args.model,
    '--effort', args.effort,
    '--disable-slash-commands',
    ...(ready.mode === 'review' ? ['--add-dir', ready.mutationDir, '--add-dir', ready.materialsDir] : ['--add-dir', ready.materialsDir]),
    '--settings', settingsJson,
    '--output-format', 'stream-json',
  ];

  const user = userInfo().username;
  /** @type {import('node:child_process').SpawnSyncReturns<string>} */
  let child;
  try {
    child = spawn('/usr/bin/sandbox-exec', agyArgs, {
      cwd: ready.tree,
      input: '',
      env: {
        HOME: ready.boxHome,
        USER: user,
        LOGNAME: user,
        TMPDIR: ready.boxTmp,
        PATH: '/Library/Developer/CommandLineTools/usr/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
        LANG: 'en_US.UTF-8',
        PAGER: 'cat',
        GIT_PAGER: 'cat',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_SYSTEM: '/dev/null',
        npm_config_cache: join(ready.boxTmp, 'npm-cache'),
        npm_config_logs_dir: join(ready.boxTmp, 'npm-logs'),
        npm_config_update_notifier: 'false',
        TERM: 'dumb',
        NO_COLOR: '1',
        CI: '1',
      },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 45 * 60_000,
    });
  } finally {
    // 盒內續期可能寫入新 access_token；刪除前先補收 DLP 針，並確保暫存權杖必刪
    for (const needle of collectNeedlesFromFile(auth.tokenFile)) authNeedles.add(needle);
    rmSync(auth.tokenFile, { force: true });
  }

  writeFileSync(`${args.outFile}.stream.ndjson`, child.stdout ?? '', { flag: 'wx', mode: 0o600 });
  writeFileSync(`${args.outFile}.stderr`, child.stderr ?? '', { flag: 'wx', mode: 0o600 });
  demand(!child.error && child.status === 0 && !child.signal, `盒內 agy 執行非零退出（status=${String(child.status)}，signal=${String(child.signal)}）`);

  const extracted = extractFinalTurnReply(child.stdout ?? '', args.model);
  const validatedReply = validateClaudeReply(extracted.finalReply, {
    mode: ready.mode,
    head: ready.record.head,
    round: ready.record.round ?? 1,
    homedir: userHome,
    boxHome: ready.boxHome,
    extraNeedles: [...authNeedles],
  });

  // 核對磁碟上原始 prompt.md、launch.json／scan.json 與受審樹在執行前後一字未改
  demand(readRegular(args.promptFile) === ready.originalPrompt, '送審提示檔在執行期間遭改動');
  demand(readRegular(join(ready.folder, ready.mode === 'scan' ? 'scan.json' : 'launch.json')) === ready.recordText, '容器紀錄在執行期間遭改動');
  demand(JSON.stringify(sourceSnapshot(ready.tree, git)) === JSON.stringify(beforeTree), '受審工作樹追蹤檔案在執行期間遭改動');
  demand(git(ready.tree, ['status', '--porcelain', '--untracked-files=all']) === '', '受審工作樹在執行後留有未追蹤或髒檔案');
  if (ready.mode === 'review' && beforeMutation) {
    demand(JSON.stringify(sourceSnapshot(ready.mutationDir, git)) === JSON.stringify(beforeMutation), '突變副本在執行結束後未還原至受審版本');
    demand(git(ready.mutationDir, ['status', '--porcelain', '--untracked-files=all']) === '', '突變副本在執行結束後留有未還原或未追蹤檔案');
  }

  const receipt = {
    schema: 'claude-seatbelt-review-receipt/v1',
    mode: ready.mode,
    startedAt,
    finishedAt: new Date().toISOString(),
    project: args.project,
    change: String(args.change),
    head: ready.record.head,
    base: ready.record.base,
    round: ready.record.round ?? null,
    reviewer: 'Claude',
    source: 'Claude CLI',
    requestedModel: args.model,
    observedInitModel: extracted.initModel,
    effort: args.effort,
    conversationId: extracted.conversationId,
    toolCount: extracted.toolCount,
    sandboxProfilePath: CLAUDE_SANDBOX_PROFILE,
    sandboxProfileSha256: hash(readFileSync(CLAUDE_SANDBOX_PROFILE)),
    canaryPassed: true,
    boxHomeIsolated: true,
    authSource: auth.source,
    originalPromptSha256: hash(ready.originalPrompt),
    runtimePromptSha256: hash(ready.runtimePrompt),
    publicContextSha256: ready.contextSha256 ?? null,
    streamStdoutSha256: hash(child.stdout ?? ''),
    replySha256: hash(validatedReply),
    posted: false,
  };
  writeFileSync(`${args.outFile}.receipt.json`, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  writeFileSync(args.outFile, validatedReply, { flag: 'wx', mode: 0o600 });
  return {
    code: 0,
    lines: [`Claude（${extracted.initModel}）盒內原文與收據已保存，尚未貼文；請由外層執行 review-launch.js ${ready.mode === 'scan' ? '--scan-post' : '--post'} 代貼並依 F7／G1 核對。`],
    receipt,
  };
}

if (isMainModule(import.meta.url)) {
  try {
    const parsed = parseClaudeArgs(process.argv.slice(2));
    const result = await runClaudeReview(parsed);
    process.stdout.write(result.lines.join('\n') + '\n');
    process.exitCode = result.code;
  } catch (error) {
    process.stderr.write(`Claude 沙盒複審未完成：${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
