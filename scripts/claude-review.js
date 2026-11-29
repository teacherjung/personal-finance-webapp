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
// 3. 程序樹監督以獨立 detached 群組搭配每輪唯一環境記號（CLAUDE_SANDBOX_RUN_ID）、工作目錄／命令掃描（macOS ps／lsof／KERN_PROCARGS2，Linux /proc）
//    與 ppid 遞移閉包追蹤並終止另開群組後代，無法核實清空時一律 fail-closed 拒收；惟非特權 macOS 缺乏 cgroups／PR_SET_CHILD_SUBREAPER／kqueue NOTE_TRACK，
//    若惡意後代於 double-fork 脫離父程序時同時清空全部環境變數、切離執行目錄且不含執行路徑字樣，非特權作業系統層面無法再歸屬本輪。
import { spawn as spawnChild, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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

    // 4. 反向預檢：先在盒外確認無害查詢指令正常退 0（建立正向對照，防不支援旗標或壞檔假綠），
    //    再驗證盒內執行同一指令確由權限拒絕（EPERM／EACCES／Operation not permitted）
    const blockedExecTargets = [
      { bin: '/opt/homebrew/bin/gh', args: ['--version'] },
      { bin: '/usr/bin/security', args: ['help'] },
      { bin: '/usr/bin/curl', args: ['--version'] },
    ];
    for (const { bin: blockedBin, args: probeArgs } of blockedExecTargets) {
      if (!existsSync(blockedBin)) continue;
      const hostControl = spawn(blockedBin, probeArgs, {
        cwd: realReviewTree,
        env,
        encoding: 'utf8',
        timeout: 10_000,
      });
      demand(!hostControl.error && hostControl.status === 0, `Seatbelt 反向執行預檢盒外對照失敗：${blockedBin} ${probeArgs.join(' ')}`);
      const negExec = spawn('/usr/bin/sandbox-exec', [...sbFlags, blockedBin, ...probeArgs], {
        cwd: realReviewTree,
        env,
        encoding: 'utf8',
        timeout: 10_000,
      });
      demand(isExecPermissionDenied(negExec), `Seatbelt 反向執行預檢未以權限拒絕攔截 ${blockedBin}`);
    }

    // 5. 反向預檢：盒內必須以核心權限拒絕（EPERM／EACCES）攔截 localhost:4321；
    //    普通 ECONNREFUSED（該埠未監聽）不得視為沙盒生效
    const negNet = spawn('/usr/bin/sandbox-exec', [
      ...sbFlags,
      nodeBin,
      '-e',
      'const net=require("node:net");const s=net.connect({host:"127.0.0.1",port:4321});s.on("connect",()=>{s.destroy();process.exit(41);});s.on("error",(e)=>{const c=e&&e.code;if(c==="EPERM"||c==="EACCES"){process.stdout.write("SANDBOX_NET_DENY_OK");process.exit(0);return;}process.stderr.write("UNEXPECTED_NET_ERROR:"+String(c));process.exit(43);});setTimeout(()=>{s.destroy();process.exit(42);},1500);',
    ], { cwd: realReviewTree, env, encoding: 'utf8', timeout: 15_000 });
    demand(!negNet.error && negNet.status === 0 && negNet.stdout === 'SANDBOX_NET_DENY_OK', 'Seatbelt 反向網路預檢未以權限拒絕攔截 localhost:4321');
    return { ok: true, sbFlags };
  } finally {
    rmSync(outsideProbeDir, { recursive: true, force: true });
  }
}

/**
 * 核對反向執行探針是否確由權限拒絕（EPERM／EACCES 或 sandbox-exec Operation not permitted），
 * 排除不支援旗標（例如 exit 2 illegal option）、ENOENT 或其他普通非零退出造成假綠。
 * @param {import('node:child_process').SpawnSyncReturns<string>} res
 */
export function isExecPermissionDenied(res) {
  if (!res || res.status === 0) return false;
  const errCode = /** @type {NodeJS.ErrnoException | undefined} */ (res.error)?.code;
  if (errCode === 'EPERM' || errCode === 'EACCES') return true;
  if (errCode) return false;
  return /Operation not permitted|Permission denied/iu.test(String(res.stderr ?? ''));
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

/** @param {number} ms */
const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

export const CLAUDE_RUN_ID_ENV = 'CLAUDE_SANDBOX_RUN_ID';

/**
 * 預設對整組 detached 子程序群組送訊號（POSIX 負 PID＝整個 process group）。
 * @param {number} pid
 * @param {NodeJS.Signals | 0} signal
 */
function defaultKillGroup(pid, signal) {
  process.kill(-pid, signal);
}

/**
 * 預設對單一 PID 送訊號（涵蓋另開 session／process group 的後代）。
 * @param {number} pid
 * @param {NodeJS.Signals | 0} signal
 */
function defaultKillPid(pid, signal) {
  process.kill(pid, signal);
}

/**
 * @typedef {{
 *   pid: number,
 *   ppid: number,
 *   pgid: number,
 *   command: string,
 *   envText: string,
 *   cwd: string,
 * }} ProcessRecord
 */

/**
 * @typedef {{ ok: true, processes: ProcessRecord[] } | { ok: false, reason: string, processes: ProcessRecord[] }} ProcessScanResult
 */

/**
 * 解析 lsof `-F pn` 或 `-F pRgn` 輸出。
 * @param {string} stdout
 */
function parseLsofRecords(stdout) {
  /** @type {Map<number, { pid: number, ppid: number, pgid: number, cwd: string }>} */
  const map = new Map();
  /** @type {{ pid: number, ppid: number, pgid: number, cwd: string } | null} */
  let cur = null;
  for (const line of String(stdout ?? '').split(/\r?\n/u)) {
    if (!line) continue;
    const tag = line[0];
    const val = line.slice(1);
    if (tag === 'p') {
      const pid = Number.parseInt(val, 10);
      if (Number.isInteger(pid) && pid > 0) {
        cur = map.get(pid) ?? { pid, ppid: 0, pgid: 0, cwd: '' };
        map.set(pid, cur);
      } else {
        cur = null;
      }
    } else if (cur) {
      if (tag === 'R') {
        const ppid = Number.parseInt(val, 10);
        if (Number.isInteger(ppid) && ppid >= 0) cur.ppid = ppid;
      } else if (tag === 'g') {
        const pgid = Number.parseInt(val, 10);
        if (Number.isInteger(pgid) && pgid >= 0) cur.pgid = pgid;
      } else if (tag === 'n' && val.startsWith('/')) {
        cur.cwd = val;
      }
    }
  }
  return map;
}

/**
 * 以 macOS KERN_PROCARGS2（非 setuid，於巢狀 Seatbelt 內亦可執行）檢查指定 PID 是否含特定環境或路徑針。
 * @param {number[]} pids
 * @param {string[]} needles
 * @param {typeof spawnSync} spawn
 */
function scanDarwinProcargs(pids, needles, spawn) {
  if (pids.length === 0 || needles.length === 0) return { ok: true, matched: new Map() };
  if (!existsSync('/usr/bin/python3')) return { ok: false, matched: new Map() };
  const py = [
    'import ctypes, json, sys',
    'pids = json.loads(sys.argv[1])',
    'needles = [n.encode("utf-8") for n in json.loads(sys.argv[2]) if n]',
    'libc = ctypes.CDLL("/usr/lib/libSystem.B.dylib")',
    'hits = {}',
    'for pid in pids:',
    '  mib = (ctypes.c_int * 3)(1, 49, int(pid))',
    '  size = ctypes.c_size_t(0)',
    '  if libc.sysctl(mib, 3, None, ctypes.byref(size), None, 0) != 0 or size.value <= 0:',
    '    continue',
    '  buf = ctypes.create_string_buffer(size.value)',
    '  if libc.sysctl(mib, 3, buf, ctypes.byref(size), None, 0) != 0:',
    '    continue',
    '  raw = buf.raw[:size.value]',
    '  found = [n.decode("utf-8") for n in needles if n in raw]',
    '  if found:',
    '    hits[str(pid)] = "\\n".join(found)',
    'sys.stdout.write(json.dumps(hits))',
  ].join('\n');
  const res = spawn('/usr/bin/python3', ['-c', py, JSON.stringify(pids), JSON.stringify(needles)], {
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (res.error || res.status !== 0) return { ok: false, matched: new Map() };
  try {
    const parsed = /** @type {Record<string, string>} */ (JSON.parse(res.stdout || '{}'));
    /** @type {Map<number, string>} */
    const matched = new Map();
    for (const [k, v] of Object.entries(parsed)) {
      const pid = Number.parseInt(k, 10);
      if (Number.isInteger(pid) && pid > 0 && typeof v === 'string') matched.set(pid, v);
    }
    return { ok: true, matched };
  } catch {
    return { ok: false, matched: new Map() };
  }
}

/**
 * 掃描本機目前執行中程序（macOS 優先 ps axeww＋lsof cwd，於 setuid ps 受阻時降級為非 setuid lsof＋KERN_PROCARGS2；Linux 讀 /proc）。
 * 任何掃描工具失敗皆回傳 ok: false（fail-closed，不得假設無存活後代）。
 * @param {{
 *   runId?: string,
 *   watchDirs?: string[],
 *   spawn?: typeof spawnSync,
 *   platformName?: string,
 * }} [opts]
 * @returns {ProcessScanResult}
 */
export function scanHostProcesses({
  runId = '',
  watchDirs = [],
  spawn = spawnSync,
  platformName = process.platform,
} = {}) {
  const normDirs = watchDirs.filter(Boolean).map((d) => resolveSandboxPath(d));
  const needles = [
    ...(runId ? [`${CLAUDE_RUN_ID_ENV}=${runId}`] : []),
    ...normDirs,
  ];
  if (platformName === 'darwin') {
    const uid = typeof process.getuid === 'function' ? String(process.getuid()) : '';
    const ps = spawn('/bin/ps', ['axeww', '-o', 'pid=,ppid=,pgid=,command='], {
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    if (!ps.error && ps.status === 0) {
      /** @type {Map<number, ProcessRecord>} */
      const byPid = new Map();
      for (const line of String(ps.stdout ?? '').split(/\r?\n/u)) {
        const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/u.exec(line);
        if (!m) continue;
        const pid = Number.parseInt(m[1], 10);
        const ppid = Number.parseInt(m[2], 10);
        const pgid = Number.parseInt(m[3], 10);
        const command = m[4] ?? '';
        byPid.set(pid, { pid, ppid, pgid, command, envText: command, cwd: '' });
      }
      if (normDirs.length > 0 && uid && existsSync('/usr/sbin/lsof')) {
        const lsof = spawn('/usr/sbin/lsof', ['-n', '-P', '-a', '-u', uid, '-d', 'cwd', '-F', 'pn'], {
          encoding: 'utf8',
          timeout: 10_000,
          maxBuffer: 32 * 1024 * 1024,
        });
        if (lsof.error || lsof.status !== 0) {
          return { ok: false, reason: 'darwin_lsof_cwd_failed', processes: [] };
        }
        for (const [pid, rec] of parseLsofRecords(lsof.stdout ?? '')) {
          const existing = byPid.get(pid);
          if (existing) existing.cwd = rec.cwd;
        }
      }
      return { ok: true, processes: [...byPid.values()] };
    }
    // 巢狀 Seatbelt 內 setuid /bin/ps 會回 Operation not permitted，改走非 setuid lsof＋KERN_PROCARGS2
    if (!uid || !existsSync('/usr/sbin/lsof')) {
      return { ok: false, reason: 'darwin_ps_failed', processes: [] };
    }
    const lsof = spawn('/usr/sbin/lsof', ['-n', '-P', '-a', '-u', uid, '-d', 'cwd', '-F', 'pRgn'], {
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    if (lsof.error || lsof.status !== 0) {
      return { ok: false, reason: 'darwin_lsof_failed', processes: [] };
    }
    const lsofMap = parseLsofRecords(lsof.stdout ?? '');
    const pids = [...lsofMap.keys()].filter((p) => p !== process.pid && p > 1);
    const procargs = scanDarwinProcargs(pids, needles, spawn);
    if (!procargs.ok) {
      return { ok: false, reason: 'darwin_procargs_failed', processes: [] };
    }
    /** @type {ProcessRecord[]} */
    const processes = [];
    for (const [pid, rec] of lsofMap) {
      const hitText = procargs.matched.get(pid) ?? '';
      processes.push({
        pid,
        ppid: rec.ppid,
        pgid: rec.pgid,
        command: hitText,
        envText: hitText,
        cwd: rec.cwd,
      });
    }
    return { ok: true, processes };
  }
  if (platformName === 'linux') {
    /** @type {string[]} */
    let entries;
    try {
      entries = readdirSync('/proc');
    } catch {
      return { ok: false, reason: 'procfs_unavailable', processes: [] };
    }
    /** @type {ProcessRecord[]} */
    const processes = [];
    for (const name of entries) {
      if (!/^\d+$/u.test(name)) continue;
      const pid = Number.parseInt(name, 10);
      /** @type {string} */
      let statRaw;
      try {
        statRaw = readFileSync(`/proc/${name}/stat`, 'utf8');
      } catch {
        continue;
      }
      const closeIdx = statRaw.lastIndexOf(')');
      if (closeIdx < 0) continue;
      const rest = statRaw.slice(closeIdx + 2).trim().split(/\s+/u);
      const ppid = Number.parseInt(rest[1] ?? '0', 10);
      const pgid = Number.parseInt(rest[2] ?? '0', 10);
      if (!Number.isInteger(ppid) || !Number.isInteger(pgid)) continue;
      let envText = '';
      let command = '';
      let cwd = '';
      try {
        envText = readFileSync(`/proc/${name}/environ`, 'utf8').replace(/\0/gu, '\n');
      } catch {
        // 他人程序或瞬時退出程序略過環境讀取
      }
      try {
        command = readFileSync(`/proc/${name}/cmdline`, 'utf8').replace(/\0/gu, ' ');
      } catch {
        // 同上
      }
      try {
        cwd = readlinkSync(`/proc/${name}/cwd`);
      } catch {
        // 同上
      }
      processes.push({ pid, ppid, pgid, command, envText, cwd });
    }
    return { ok: true, processes };
  }
  return { ok: false, reason: 'unsupported_platform', processes: [] };
}

/**
 * 判斷路徑 target 是否位於目錄 dir 之內（或等於 dir）。
 * @param {string} target
 * @param {string} dir
 */
function isPathInsideDir(target, dir) {
  if (!target || !dir) return false;
  if (target === dir || target.startsWith(`${dir}/`)) return true;
  if (dir.startsWith('/private/')) {
    const unprefixed = dir.slice('/private'.length);
    if (target === unprefixed || target.startsWith(`${unprefixed}/`)) return true;
  }
  return false;
}

/**
 * 從程序快照選出所有歸屬本輪執行的目標 PID 與安全可發訊的 PGID（涵蓋原群組、CLAUDE_SANDBOX_RUN_ID、執行目錄與 ppid／pgid 遞移閉包）。
 * 永遠排除本程序（selfPid）與其全部祖先及所屬群組，絕不誤殺監督者自身。
 * @param {ProcessRecord[]} processes
 * @param {{
 *   rootPid: number,
 *   runId?: string,
 *   watchDirs?: string[],
 *   selfPid?: number,
 * }} opts
 */
export function selectDescendantTargets(processes, {
  rootPid,
  runId = '',
  watchDirs = [],
  selfPid = process.pid,
}) {
  /** @type {Map<number, ProcessRecord>} */
  const byPid = new Map();
  for (const p of processes) byPid.set(p.pid, p);

  /** @type {Set<number>} */
  const protectedPids = new Set([selfPid]);
  let curPid = selfPid;
  for (let hop = 0; hop < 64; hop += 1) {
    const rec = byPid.get(curPid);
    if (!rec || rec.ppid <= 1 || protectedPids.has(rec.ppid)) break;
    protectedPids.add(rec.ppid);
    curPid = rec.ppid;
  }
  /** @type {Set<number>} */
  const protectedPgids = new Set([0, 1]);
  for (const pid of protectedPids) {
    const rec = byPid.get(pid);
    if (rec && rec.pgid > 1) protectedPgids.add(rec.pgid);
  }

  const normDirs = watchDirs.filter(Boolean).map((d) => resolveSandboxPath(d));
  const runNeedle = runId ? `${CLAUDE_RUN_ID_ENV}=${runId}` : '';

  /** @type {Set<number>} */
  const matched = new Set();
  for (const p of processes) {
    if (p.pid <= 1 || protectedPids.has(p.pid)) continue;
    const hitRoot = p.pid === rootPid || (p.pgid === rootPid && !protectedPgids.has(rootPid));
    const hitRun = runNeedle !== '' && (p.envText.includes(runNeedle) || p.command.includes(runNeedle));
    const hitDir = normDirs.some((dir) => isPathInsideDir(p.cwd, dir) || p.command.includes(dir));
    if (hitRoot || hitRun || hitDir) matched.add(p.pid);
  }

  let changed = true;
  while (changed) {
    changed = false;
    /** @type {Set<number>} */
    const matchedPgids = new Set();
    for (const pid of matched) {
      const rec = byPid.get(pid);
      if (rec && rec.pgid > 1 && !protectedPgids.has(rec.pgid)) matchedPgids.add(rec.pgid);
    }
    for (const p of processes) {
      if (p.pid <= 1 || protectedPids.has(p.pid) || matched.has(p.pid)) continue;
      if (p.ppid === rootPid || matched.has(p.ppid) || matchedPgids.has(p.pgid)) {
        matched.add(p.pid);
        changed = true;
      }
    }
  }

  const pids = [...matched];
  /** @type {Set<number>} */
  const pgidSet = new Set();
  for (const pid of pids) {
    const rec = byPid.get(pid);
    if (rec && rec.pgid > 1 && !protectedPgids.has(rec.pgid)) pgidSet.add(rec.pgid);
  }
  return { pids, pgids: [...pgidSet] };
}

/**
 * 終止並確認 detached 子程序群組及所有可追蹤後代（含另開 session／process group 者）全部退出；
 * 僅在原群組回 ESRCH 且最新程序掃描零殘留時回傳清空，掃描失敗或仍有存活一律 fail-closed。
 * @param {number | undefined} pid
 * @param {{
 *   killGroup?: (pid: number, signal: NodeJS.Signals | 0) => void,
 *   killPid?: (pid: number, signal: NodeJS.Signals | 0) => void,
 *   runId?: string,
 *   watchDirs?: string[],
 *   scanProcesses?: ((opts: { rootPid: number, runId: string, watchDirs: string[] }) => ProcessScanResult) | null,
 *   termGraceMs?: number,
 *   killGraceMs?: number,
 *   pollMs?: number,
 * }} [opts]
 */
export async function terminateProcessGroup(pid, {
  killGroup = defaultKillGroup,
  killPid = defaultKillPid,
  runId = '',
  watchDirs = [],
  scanProcesses = (runId !== '' || watchDirs.length > 0) ? scanHostProcesses : null,
  termGraceMs = 500,
  killGraceMs = 1500,
  pollMs = 20,
} = {}) {
  if (!Number.isInteger(pid) || (/** @type {number} */ (pid)) <= 0) {
    return { groupEmpty: false, cleanupFailed: true, state: 'invalid_pid' };
  }
  const pgid = /** @type {number} */ (pid);
  /** @param {number} targetPgid */
  const probeGroup = (targetPgid) => {
    try {
      killGroup(targetPgid, 0);
      return 'alive';
    } catch (e) {
      const code = /** @type {NodeJS.ErrnoException} */ (e)?.code;
      if (code === 'ESRCH') return 'empty';
      if (code === 'EPERM') return 'eperm';
      return 'error';
    }
  };
  /** @param {number} targetPgid @param {NodeJS.Signals} sig */
  const sendGroup = (targetPgid, sig) => {
    try {
      killGroup(targetPgid, sig);
      return 'sent';
    } catch (e) {
      const code = /** @type {NodeJS.ErrnoException} */ (e)?.code;
      if (code === 'ESRCH') return 'empty';
      if (code === 'EPERM') return 'eperm';
      return 'error';
    }
  };
  /** @param {number} targetPid @param {NodeJS.Signals} sig */
  const sendPid = (targetPid, sig) => {
    try {
      killPid(targetPid, sig);
      return 'sent';
    } catch (e) {
      const code = /** @type {NodeJS.ErrnoException} */ (e)?.code;
      if (code === 'ESRCH') return 'empty';
      if (code === 'EPERM') return 'eperm';
      return 'error';
    }
  };
  const inspect = () => {
    const grpState = probeGroup(pgid);
    if (grpState === 'error') {
      return { status: /** @type {'error'} */ ('error'), state: 'unknown', pids: /** @type {number[]} */ ([]), pgids: /** @type {number[]} */ ([]) };
    }
    if (!scanProcesses) {
      if (grpState === 'empty') return { status: /** @type {'empty'} */ ('empty'), state: 'empty', pids: [], pgids: [] };
      return { status: /** @type {'alive'} */ ('alive'), state: grpState, pids: [], pgids: [] };
    }
    const scan = scanProcesses({ rootPid: pgid, runId, watchDirs });
    if (!scan || !scan.ok) {
      return { status: /** @type {'error'} */ ('error'), state: scan?.reason || 'scan_failed', pids: [], pgids: [] };
    }
    const { pids, pgids } = selectDescendantTargets(scan.processes, { rootPid: pgid, runId, watchDirs });
    if (grpState === 'empty' && pids.length === 0) {
      return { status: /** @type {'empty'} */ ('empty'), state: 'empty', pids, pgids };
    }
    return { status: /** @type {'alive'} */ ('alive'), state: pids.length > 0 ? 'survivors_remaining' : grpState, pids, pgids };
  };
  /** @param {NodeJS.Signals} sig @param {{ pids: number[], pgids: number[] }} targets */
  const signalTargets = (sig, targets) => {
    const r0 = sendGroup(pgid, sig);
    if (r0 === 'error') return 'error';
    for (const g of targets.pgids) {
      if (g === pgid) continue;
      if (sendGroup(g, sig) === 'error') return 'error';
    }
    for (const p of targets.pids) {
      if (sendPid(p, sig) === 'error') return 'error';
    }
    return 'sent';
  };
  /** @param {number} budgetMs @param {NodeJS.Signals} sig */
  const waitEmpty = async (budgetMs, sig) => {
    const deadline = Date.now() + budgetMs;
    while (true) {
      const current = inspect();
      if (current.status === 'empty' || current.status === 'error' || Date.now() >= deadline) return current;
      // 輪詢期間若發現新分叉出的另開群組後代，立即補送訊號
      if (current.pids.length > 0 && signalTargets(sig, current) === 'error') {
        return { status: /** @type {'error'} */ ('error'), state: 'unknown', pids: current.pids, pgids: current.pgids };
      }
      await sleep(Math.min(pollMs, Math.max(1, deadline - Date.now())));
    }
  };

  let cur = inspect();
  if (cur.status === 'empty') return { groupEmpty: true, cleanupFailed: false, state: 'empty' };
  if (cur.status === 'error') return { groupEmpty: false, cleanupFailed: true, state: cur.state };

  if (signalTargets('SIGTERM', cur) === 'error') return { groupEmpty: false, cleanupFailed: true, state: 'unknown' };
  cur = await waitEmpty(termGraceMs, 'SIGTERM');
  if (cur.status === 'empty') return { groupEmpty: true, cleanupFailed: false, state: 'empty' };
  if (cur.status === 'error') return { groupEmpty: false, cleanupFailed: true, state: cur.state };

  if (signalTargets('SIGKILL', cur) === 'error') return { groupEmpty: false, cleanupFailed: true, state: 'unknown' };
  cur = await waitEmpty(killGraceMs, 'SIGKILL');
  return {
    groupEmpty: cur.status === 'empty',
    cleanupFailed: cur.status !== 'empty',
    state: cur.status === 'empty' ? 'empty' : cur.state,
  };
}

/**
 * 以獨立 detached 程序群組與每輪唯一環境記號（CLAUDE_SANDBOX_RUN_ID）啟動盒內命令，
 * 不論正常退出、失敗、緩衝超限或逾時皆先收淨原群組及另開群組後代並確認清空才返回。
 * @param {string} cmd
 * @param {string[]} argv
 * @param {{
 *   cwd: string,
 *   env: Record<string, string>,
 *   runId?: string,
 *   watchDirs?: string[],
 *   timeoutMs?: number,
 *   maxBuffer?: number,
 * }} opts
 * @param {{
 *   spawnAsync?: typeof spawnChild,
 *   killGroup?: (pid: number, signal: NodeJS.Signals | 0) => void,
 *   killPid?: (pid: number, signal: NodeJS.Signals | 0) => void,
 *   scanProcesses?: ((opts: { rootPid: number, runId: string, watchDirs: string[] }) => ProcessScanResult) | null,
 *   termGraceMs?: number,
 *   killGraceMs?: number,
 * }} [deps]
 */
export async function runBoundedSandboxChild(cmd, argv, opts, {
  spawnAsync = spawnChild,
  killGroup = defaultKillGroup,
  killPid = defaultKillPid,
  scanProcesses = undefined,
  termGraceMs = 500,
  killGraceMs = 1500,
} = {}) {
  const timeoutMs = opts.timeoutMs ?? 45 * 60_000;
  const maxBuffer = opts.maxBuffer ?? 64 * 1024 * 1024;
  const runId = opts.runId || `csb-${randomBytes(12).toString('hex')}`;
  const watchDirs = opts.watchDirs ?? [];
  const childEnv = { ...opts.env, [CLAUDE_RUN_ID_ENV]: runId };
  return await new Promise((resolvePromise) => {
    /** @type {Buffer[]} */
    const outChunks = [];
    /** @type {Buffer[]} */
    const errChunks = [];
    let outBytes = 0;
    let errBytes = 0;
    let timedOut = false;
    let bufferExceeded = false;
    /** @type {Error | null} */
    let spawnError = null;
    /** @type {number | null} */
    let exitCode = null;
    /** @type {NodeJS.Signals | null} */
    let exitSignal = null;
    let settled = false;
    /** @type {Promise<{ groupEmpty: boolean, cleanupFailed: boolean, state: string }> | null} */
    let teardownPromise = null;

    const proc = spawnAsync(cmd, argv, {
      cwd: opts.cwd,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });

    const startTeardown = () => {
      if (!teardownPromise) {
        teardownPromise = typeof proc.pid === 'number' && proc.pid > 0
          ? terminateProcessGroup(proc.pid, {
              killGroup,
              killPid,
              runId,
              watchDirs,
              ...(scanProcesses !== undefined ? { scanProcesses } : {}),
              termGraceMs,
              killGraceMs,
            })
          : Promise.resolve({ groupEmpty: true, cleanupFailed: false, state: 'empty' });
      }
      return teardownPromise;
    };

    const finish = async () => {
      if (settled) return;
      settled = true;
      clearTimeout(wallTimer);
      clearTimeout(pipeSafetyTimer);
      const grp = await startTeardown();
      resolvePromise({
        status: exitCode,
        signal: exitSignal,
        error: spawnError,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
        timedOut,
        bufferExceeded,
        groupEmpty: grp.groupEmpty,
        cleanupFailed: grp.cleanupFailed,
        groupState: grp.state,
        runId,
      });
    };

    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let pipeSafetyTimer;
    const wallTimer = setTimeout(() => {
      timedOut = true;
      startTeardown().then(() => finish());
    }, timeoutMs);
    wallTimer.unref?.();

    proc.stdout?.on('data', (/** @type {Buffer} */ chunk) => {
      outBytes += chunk.length;
      if (outBytes <= maxBuffer) {
        outChunks.push(chunk);
      } else if (!bufferExceeded) {
        bufferExceeded = true;
        startTeardown().then(() => finish());
      }
    });
    proc.stderr?.on('data', (/** @type {Buffer} */ chunk) => {
      errBytes += chunk.length;
      if (errBytes <= maxBuffer) {
        errChunks.push(chunk);
      } else if (!bufferExceeded) {
        bufferExceeded = true;
        startTeardown().then(() => finish());
      }
    });

    proc.on('error', (err) => {
      spawnError = err;
      finish();
    });

    proc.on('exit', (code, signal) => {
      exitCode = code;
      exitSignal = signal;
      // 直接子程序一退出即啟動整組與另開群組後代收尾，避免背景後代在管線關閉或驗樹之後繼續寫入突變副本
      startTeardown();
      pipeSafetyTimer = setTimeout(() => finish(), termGraceMs + killGraceMs + 500);
      pipeSafetyTimer.unref?.();
    });

    proc.on('close', (code, signal) => {
      if (exitCode === null && code !== null) exitCode = code;
      if (exitSignal === null && signal !== null) exitSignal = signal;
      finish();
    });
  });
}

/**
 * 執行 Seatbelt 沙盒內 agy 複審或掃描：
 * 1. 先跑正反金絲雀預檢，確認隔離生效；
 * 2. 預檢通過後才匯出單一 agy OAuth 權杖至盒內合成家目錄；
 * 3. 以獨立程序群組與每輪唯一執行記號啟動沙盒並確認原群組及可追蹤後代全數退出，始終在 finally 補收續期針並刪除暫存權杖檔；
 * 4. 核驗 init.model、輸出安全（含本次權杖 DLP 針與 box-home 路徑）、受審樹與突變副本乾淨後才寫出結果與收據。
 * @param {ReturnType<typeof parseClaudeArgs>} args
 * @param {{
 *   git?: typeof claudeGit,
 *   ask?: typeof platform.ask,
 *   spawn?: typeof spawnSync,
 *   spawnAsync?: typeof spawnChild,
 *   killGroup?: (pid: number, signal: NodeJS.Signals | 0) => void,
 *   killPid?: (pid: number, signal: NodeJS.Signals | 0) => void,
 *   scanProcesses?: ((opts: { rootPid: number, runId: string, watchDirs: string[] }) => ProcessScanResult) | null,
 *   timeoutMs?: number,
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
  spawnAsync = spawnChild,
  killGroup = defaultKillGroup,
  killPid = defaultKillPid,
  scanProcesses = undefined,
  timeoutMs = 45 * 60_000,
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
  /** @type {Awaited<ReturnType<typeof runBoundedSandboxChild>>} */
  let child;
  try {
    child = await runBoundedSandboxChild('/usr/bin/sandbox-exec', agyArgs, {
      cwd: ready.tree,
      watchDirs: [ready.boxTmp, ready.mutationDir, ready.materialsDir],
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
      maxBuffer: 64 * 1024 * 1024,
      timeoutMs,
    }, { spawnAsync, killGroup, killPid, ...(scanProcesses !== undefined ? { scanProcesses } : {}) });
  } finally {
    // 盒內續期可能寫入新 access_token；刪除前先補收 DLP 針，並確保暫存權杖必刪
    for (const needle of collectNeedlesFromFile(auth.tokenFile)) authNeedles.add(needle);
    rmSync(auth.tokenFile, { force: true });
  }

  writeFileSync(`${args.outFile}.stream.ndjson`, child.stdout ?? '', { flag: 'wx', mode: 0o600 });
  writeFileSync(`${args.outFile}.stderr`, child.stderr ?? '', { flag: 'wx', mode: 0o600 });
  demand(child.groupEmpty && !child.cleanupFailed, `盒內子程序群組未能確認清空（groupState=${String(child.groupState)}），拒收本輪輸出並保留隔離紀錄`);
  demand(!child.timedOut, `盒內 agy 執行逾時（timeoutMs=${String(timeoutMs)}）`);
  demand(!child.bufferExceeded, '盒內 agy 輸出超過 64 MiB 上限');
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
