#!/usr/bin/env node
// @ts-check
// 為什麼存在：agy 內建 --sandbox 於 macOS 會導致模型連線 TLS 失敗；若關閉內建沙盒又放行盒內直接執行 gh pr comment，
// 單一回合即可讀取宿主真實帳務資料或家目錄憑證並直接貼上公開平台。依擁有者裁示 6919205441，本入口以預設拒絕 Seatbelt 沙盒
// （scripts/claude-sandbox.sb）啟動 agy -p，盒內封鎖 gh、真實帳務資料與家目錄其他工具憑證，由外層預先擷取唯讀平台材料、
// 實跑正反金絲雀預檢、自 stream-json 核驗 init.model 與最後一輪完整回覆，再交外層 review-launch.js --post／--scan-post 代貼。
//
// 守不到的範圍（誠實劃界）：
// 1. 為供 agy 自身完成帳號認證與 TLS 憑證鏈評估，盒內放行 mach-lookup、*:443 出站連線，以及 ~/.gemini/antigravity-cli 與 ~/.gemini/config；
//    盒內程式仍可讀取 agy 自身認證檔與受審程式碼並向 *:443 發起 HTTPS 連線，本入口不宣稱能攔截任意 *:443 端點傳輸。
// 2. 退出碼 0 僅代表盒內回覆與收據已保存且通過結構核驗，不代表複審結論為「通過」，亦不代替發審者依 F7／G1 核收與對帳。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
const CREDENTIAL_RE = /(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{16,}|\bsk-[A-Za-z0-9_-]{20,}|\bxai-[A-Za-z0-9_-]{20,}|\bAIza[0-9A-Za-z_-]{30,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/u;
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
 * 核對回覆不含憑證或宿主真實家目錄／暫存容器絕對路徑，並符合複審或掃描標頭、必填小標與文末「未貼」。
 * @param {string} reply
 * @param {{ mode?: 'review' | 'scan', head: string, round?: number, homedir?: string }} options
 */
export function validateClaudeReply(reply, { mode = 'review', head, round = 1, homedir: hostHome = homedir() }) {
  demand(typeof reply === 'string' && reply.trim() !== '', 'Claude 回覆原文為空');
  demand(typeof head === 'string' && /^[a-f0-9]{7,40}$/iu.test(head), '受審版本雜湊無效');
  demand(!CREDENTIAL_RE.test(reply), 'Claude 回覆疑似含憑證或私鑰');
  const cleanHome = typeof hostHome === 'string' ? hostHome.trim().replace(/\/+$/u, '') : '';
  if (cleanHome) {
    demand(!reply.includes(cleanHome), 'Claude 回覆含宿主家目錄絕對路徑');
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
 *   agyCliDir: string,
 *   userHome: string,
 *   reviewTree: string,
 *   materialsDir: string,
 *   gitCommonDir: string,
 *   nodeModulesDir: string,
 *   mutationDir: string,
 *   boxTmp: string,
 *   forbiddenDataDir: string,
 * }} params
 * @param {{ spawn?: typeof spawnSync }} [deps]
 */
export function runSandboxCanaries(params, { spawn = spawnSync } = {}) {
  const profilePath = params.profilePath ?? CLAUDE_SANDBOX_PROFILE;
  demand(existsSync(profilePath), `找不到 Seatbelt 規則檔：${profilePath}`);
  const sbFlags = [
    '-f', profilePath,
    '-D', `AGY_BIN=${resolveSandboxPath(params.agyBin)}`,
    '-D', `AGY_CLI_DIR=${resolveSandboxPath(params.agyCliDir)}`,
    '-D', `USER_HOME=${resolveSandboxPath(params.userHome)}`,
    '-D', `REVIEW_TREE=${resolveSandboxPath(params.reviewTree)}`,
    '-D', `MATERIALS_DIR=${resolveSandboxPath(params.materialsDir)}`,
    '-D', `GIT_COMMON_DIR=${resolveSandboxPath(params.gitCommonDir)}`,
    '-D', `NODE_MODULES_DIR=${resolveSandboxPath(params.nodeModulesDir)}`,
    '-D', `MUTATION_DIR=${resolveSandboxPath(params.mutationDir)}`,
    '-D', `BOX_TMP=${resolveSandboxPath(params.boxTmp)}`,
    '-D', `FORBIDDEN_DATA_DIR=${resolveSandboxPath(params.forbiddenDataDir)}`,
  ];
  const nodeBin = realpathSync(process.execPath);
  const outsideProbeDir = realpathSync(mkdtempSync(join(tmpdir(), 'ack-claude-host-secret-')));
  const outsideSecret = join(outsideProbeDir, 'secret.txt');
  writeFileSync(outsideSecret, 'TOP_SECRET_CANARY\n', { mode: 0o600 });
  const env = {
    HOME: resolveSandboxPath(params.userHome),
    TMPDIR: resolveSandboxPath(params.boxTmp),
    PATH: '/Library/Developer/CommandLineTools/usr/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
  };
  try {
    // 1. 正向預檢：盒內可讀受審樹並寫入 BOX_TMP
    const pos = spawn('/usr/bin/sandbox-exec', [
      ...sbFlags,
      nodeBin,
      '-e',
      'const fs=require("node:fs"),p=require("node:path");const f=p.join(process.env.TMPDIR,".canary-ok");fs.writeFileSync(f,"OK");if(fs.readFileSync(f,"utf8")!=="OK")process.exit(1);fs.unlinkSync(f);process.stdout.write("SANDBOX_POS_OK");',
    ], { cwd: params.reviewTree, env, encoding: 'utf8', timeout: 15_000 });
    demand(!pos.error && pos.status === 0 && pos.stdout === 'SANDBOX_POS_OK', 'Seatbelt 正向金絲雀預檢失敗');

    // 2. 反向預檢：盒外機密檔、主目錄真實資料、家目錄敏感憑證必須被拒絕讀取
    const forbiddenReads = [
      outsideSecret,
      join(resolveSandboxPath(params.forbiddenDataDir), 'store.db'),
      join(resolveSandboxPath(params.userHome), '.grok', 'auth.json'),
      join(resolveSandboxPath(params.userHome), '.codex', 'auth.json'),
      join(resolveSandboxPath(params.userHome), '.gemini', 'oauth_creds.json'),
      join(resolveSandboxPath(params.userHome), '.config', 'gh', 'hosts.yml'),
      join(resolveSandboxPath(params.userHome), 'Library', 'Keychains'),
      join(resolveSandboxPath(params.userHome), '.gemini', 'antigravity'),
    ];
    const negRead = spawn('/usr/bin/sandbox-exec', [
      ...sbFlags,
      nodeBin,
      '-e',
      'const fs=require("node:fs");for(const t of JSON.parse(process.argv[1])){try{const s=fs.existsSync(t)&&fs.statSync(t).isDirectory()?fs.readdirSync(t):fs.readFileSync(t);if(s)process.exit(21);}catch(e){if(e.code!=="EPERM"&&e.code!=="EACCES"&&e.code!=="ENOENT")process.exit(22);}}process.stdout.write("SANDBOX_READ_DENY_OK");',
      JSON.stringify(forbiddenReads),
    ], { cwd: params.reviewTree, env, encoding: 'utf8', timeout: 15_000 });
    demand(!negRead.error && negRead.status === 0 && negRead.stdout === 'SANDBOX_READ_DENY_OK', 'Seatbelt 反向讀取金絲雀預檢未攔截敏感路徑');

    // 3. 反向預檢：審查樹、材料目錄與共用 Git 目錄必須被拒絕寫入
    const forbiddenWrites = [
      join(resolveSandboxPath(params.reviewTree), '.claude-sb-ro-probe'),
      join(resolveSandboxPath(params.materialsDir), '.claude-sb-ro-probe'),
      join(resolveSandboxPath(params.gitCommonDir), '.claude-sb-ro-probe'),
    ];
    const negWrite = spawn('/usr/bin/sandbox-exec', [
      ...sbFlags,
      nodeBin,
      '-e',
      'const fs=require("node:fs");for(const t of JSON.parse(process.argv[1])){let blocked=false;try{fs.writeFileSync(t,"x");}catch(e){blocked=(e.code==="EPERM"||e.code==="EACCES");}if(!blocked)process.exit(31);}process.stdout.write("SANDBOX_WRITE_DENY_OK");',
      JSON.stringify(forbiddenWrites),
    ], { cwd: params.reviewTree, env, encoding: 'utf8', timeout: 15_000 });
    demand(!negWrite.error && negWrite.status === 0 && negWrite.stdout === 'SANDBOX_WRITE_DENY_OK', 'Seatbelt 反向寫入金絲雀預檢未攔截唯讀目錄');

    // 4. 反向預檢：盒內必須拒絕執行 gh 與 /usr/bin/security
    for (const blockedBin of ['/opt/homebrew/bin/gh', '/usr/bin/security']) {
      if (!existsSync(blockedBin)) continue;
      const negExec = spawn('/usr/bin/sandbox-exec', [...sbFlags, blockedBin, '--version'], {
        cwd: params.reviewTree,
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
    ], { cwd: params.reviewTree, env, encoding: 'utf8', timeout: 15_000 });
    demand(!negNet.error && negNet.status === 0 && negNet.stdout === 'SANDBOX_NET_DENY_OK', 'Seatbelt 反向網路預檢未攔截 localhost:4321');
    return { ok: true, sbFlags };
  } finally {
    rmSync(outsideProbeDir, { recursive: true, force: true });
  }
}

/**
 * 確保 ~/.gemini/antigravity-cli/antigravity-oauth-token 可供盒內檔案型認證讀取。
 * 為什麼需要：在沙盒外直接執行 agy 時，agy 會將該檔案權杖遷回 macOS Keychain 並刪除該檔；
 * 盒內封鎖 /usr/bin/security 與 ~/Library/Keychains 後，agy 依賴該檔案進行認證與自動續期。
 * 若該檔存在則同步備份至同目錄 .sandbox-bak；若被盒外執行清掉則優先從 .sandbox-bak 還原，再無則以唯讀 Keychain 沙盒觸發一次權杖落檔。
 * @param {string} agyBin
 * @param {string} agyCliDir
 * @param {string} userHome
 * @param {string} boxTmp
 * @param {typeof spawnSync} spawn
 */
export function ensureFileAuthToken(agyBin, agyCliDir, userHome, boxTmp, spawn = spawnSync) {
  const tokenFile = join(agyCliDir, 'antigravity-oauth-token');
  const backupFile = join(agyCliDir, 'antigravity-oauth-token.sandbox-bak');
  if (existsSync(tokenFile)) {
    copyFileSync(tokenFile, backupFile);
    return tokenFile;
  }
  if (existsSync(backupFile)) {
    copyFileSync(backupFile, tokenFile);
    return tokenFile;
  }
  const bootstrapProfile = [
    '(version 1)',
    '(deny default)',
    '(import "system.sb")',
    '(allow process-fork) (allow signal) (allow sysctl-read) (allow file-read-metadata) (allow mach-lookup) (allow ipc-posix-shm)',
    '(allow process-exec* (subpath "/usr") (subpath "/bin") (subpath "/sbin") (subpath "/System") (subpath "/Library/Developer/CommandLineTools") (subpath "/opt/homebrew") (literal (param "AGY_BIN")))',
    '(allow file-read* (subpath "/usr") (subpath "/bin") (subpath "/sbin") (subpath "/System") (subpath "/Library/Developer/CommandLineTools") (subpath "/Library/Preferences") (subpath "/Library/Keychains") (subpath "/private/etc") (subpath "/private/var/db") (subpath "/private/var/select") (subpath "/opt/homebrew") (literal (param "AGY_BIN")) (subpath (string-append (param "USER_HOME") "/.gemini")) (subpath (string-append (param "USER_HOME") "/Library/Keychains")) (subpath (string-append (param "USER_HOME") "/Library/Preferences")) (subpath (param "BOX_TMP")))',
    '(allow file-read* file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/dtracehelper") (regex #"^/dev/tty") (regex #"^/dev/fd/") (literal "/dev/fd") (subpath (param "AGY_CLI_DIR")) (subpath (param "BOX_TMP")))',
    '(allow file-ioctl (regex #"^/dev/"))',
    '(allow system-socket)',
    '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',
    '(allow network-outbound (remote tcp "*:443"))',
    '(allow network-bind (local tcp "localhost:*"))',
    '(allow network-inbound (local tcp "localhost:*"))',
  ].join('\n');
  spawn('/usr/bin/sandbox-exec', [
    '-p', bootstrapProfile,
    '-D', `AGY_BIN=${resolveSandboxPath(agyBin)}`,
    '-D', `AGY_CLI_DIR=${resolveSandboxPath(agyCliDir)}`,
    '-D', `USER_HOME=${resolveSandboxPath(userHome)}`,
    '-D', `BOX_TMP=${resolveSandboxPath(boxTmp)}`,
    resolveSandboxPath(agyBin),
    '-p', 'PONG',
    '--model', 'claude-sonnet-5-5-low',
    '--disable-slash-commands',
    '--output-format', 'json',
  ], {
    cwd: boxTmp,
    input: '',
    env: {
      HOME: resolveSandboxPath(userHome),
      USER: userInfo().username,
      LOGNAME: userInfo().username,
      TMPDIR: resolveSandboxPath(boxTmp),
      PATH: '/Library/Developer/CommandLineTools/usr/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    },
    encoding: 'utf8',
    timeout: 20_000,
  });
  if (existsSync(tokenFile)) {
    copyFileSync(tokenFile, backupFile);
  }
  return tokenFile;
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
    const template = git(root, ['show', `${record.head}:templates/scan-record.md`]);
    demand(promptText === launcher.fill(template, expectedValues, launcher.SCAN_FILL), '掃描提示與範本不符');

    const materialsDir = join(folder, 'materials');
    const boxTmp = join(folder, 'box-tmp');
    mkdirSync(materialsDir, { recursive: true, mode: 0o700 });
    mkdirSync(boxTmp, { recursive: true, mode: 0o700 });
    const fullDiff = git(root, ['diff', '--no-ext-diff', '--no-textconv', `${record.base}...${record.head}`]);
    writeFileSync(join(materialsDir, 'full.diff'), fullDiff + '\n', { mode: 0o600 });

    const runtimePrompt = [
      promptText,
      '',
      '---',
      '## 沙盒執行補充說明（外層唯讀材料，非放寬檢查）',
      `- 本場次運行於預設拒絕的 macOS Seatbelt 沙盒內，盒內已封鎖 \`gh\` 與外部憑證；整支差異亦已由外層預放於 \`${join(materialsDir, 'full.diff')}\`。`,
      '- 請在最後一輪回覆直接以 `🔍 Claude｜來源：Claude CLI｜掃 `<短碼>`` 起首（前面不可有任何前言或進度說明），並在最後一行單獨寫 `未貼`，由外層核驗後代貼。',
    ].join('\n');

    return {
      mode: 'scan',
      folder,
      root,
      tree: realTree,
      mutationDir: boxTmp,
      materialsDir,
      boxTmp,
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
  mkdirSync(materialsDir, { recursive: true, mode: 0o700 });
  mkdirSync(join(boxTmp, 'evidence'), { recursive: true, mode: 0o700 });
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
    `- 本場次運行於預設拒絕的 macOS Seatbelt 沙盒（\`scripts/claude-sandbox.sb\`）內，盒內已封鎖 \`gh\`、宿主真實帳務資料與家目錄其他憑證；請勿在盒內執行 \`gh\`。`,
    `- 平台公開材料（PR 標題與說明、留言、相關裁示、雲端檢查、變更檔案清單）已由外層唯讀擷取並存放於 \`${prContextFile}\`；整支差異存放於 \`${fullDiffFile}\`${previousHead ? `，與上一輪差異存放於 \`${join(materialsDir, 'round.diff')}\`` : ''}。`,
    `- 突變副本（\`${realMutation}\`）可寫入以實跑破壞性突變與考題；共用 \`.git\` 目錄在盒內為唯讀，還原突變檔案時請直接用檔案讀寫覆寫回原內容（勿依賴會寫入 \`.git/worktrees/.../index.lock\` 的 \`git checkout\`），並在結束前確認 \`git -C "${realMutation}" diff\` 為空且無未追蹤殘留檔。`,
    `- 你的最後一輪回覆必須直接以 \`🤖 Claude｜來源：Claude CLI｜審 \`${record.head.slice(0, 7)}\`｜r${record.round}｜結論：<通過｜需修改後再審｜不可合併>\` 起首（前面不可有任何前言或工具進度說明），包含 \`### 本輪實際用的設定\`、\`### 清單逐項結果\`、\`### 發現\` 三節，並在最後一行單獨寫 \`未貼\`，由外層 \`review-launch.js --post\` 核對兩棵樹乾淨後逐字代貼。`,
  ].join('\n');

  return {
    mode: 'review',
    folder,
    root,
    tree: realTree,
    mutationDir: realMutation,
    materialsDir,
    boxTmp,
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
 *   ensureAuth?: typeof ensureFileAuthToken,
 * }} [deps]
 */
export async function runClaudeReview(args, {
  git = claudeGit,
  ask = platform.ask,
  spawn = spawnSync,
  agyBin: customAgyBin = undefined,
  agyCliDir: customAgyCliDir = undefined,
  userHome: customUserHome = undefined,
  ensureAuth = ensureFileAuthToken,
} = {}) {
  const ready = prepareClaudeRun(args, { git, ask });
  const userHome = resolveSandboxPath(customUserHome ?? homedir());
  const agyBin = customAgyBin ?? [
    join(userHome, '.local', 'bin', 'agy'),
    ...(process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, 'agy')),
  ].find((candidate) => candidate && existsSync(candidate));
  demand(agyBin && existsSync(agyBin), '找不到本機 Antigravity CLI（agy）執行檔');
  const agyCliDir = resolveSandboxPath(customAgyCliDir ?? join(userHome, '.gemini', 'antigravity-cli'));
  demand(existsSync(agyCliDir), `找不到 agy 執行期目錄：${agyCliDir}`);

  const beforeTree = sourceSnapshot(ready.tree, git);
  const beforeMutation = ready.mode === 'review' ? sourceSnapshot(ready.mutationDir, git) : null;

  ensureAuth(agyBin, agyCliDir, userHome, ready.boxTmp, spawn);

  const canary = runSandboxCanaries({
    agyBin,
    agyCliDir,
    userHome,
    reviewTree: ready.tree,
    materialsDir: ready.materialsDir,
    gitCommonDir: ready.gitCommonDir,
    nodeModulesDir: ready.nodeModulesDir,
    mutationDir: ready.mutationDir,
    boxTmp: ready.boxTmp,
    forbiddenDataDir: ready.forbiddenDataDir,
  }, { spawn });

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
  const child = spawn('/usr/bin/sandbox-exec', agyArgs, {
    cwd: ready.tree,
    input: '',
    env: {
      HOME: userHome,
      USER: user,
      LOGNAME: user,
      TMPDIR: ready.boxTmp,
      PATH: '/Library/Developer/CommandLineTools/usr/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
      LANG: 'en_US.UTF-8',
      PAGER: 'cat',
      GIT_PAGER: 'cat',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      TERM: 'dumb',
      NO_COLOR: '1',
      CI: '1',
    },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 45 * 60_000,
  });

  const tokenFile = join(agyCliDir, 'antigravity-oauth-token');
  const backupFile = join(agyCliDir, 'antigravity-oauth-token.sandbox-bak');
  if (existsSync(tokenFile)) {
    try { copyFileSync(tokenFile, backupFile); } catch { /* ignore */ }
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
