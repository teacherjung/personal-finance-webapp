#!/usr/bin/env node
// 開工與送審前體檢總表（規矩 D1、F6、K5、D4、F11、G1）：把開工前與送審前散在多支的唯讀檢查與 AI 座位體檢收成一鍵執行；只列不擋。
//
// 為什麼：開工前要跑 pending-rulings、backlog-touch、downstream-lag，送審前還要再跑 backlog-touch、stale-text、risk-tier，
// 多家 AI 協作時還要確認本機各家 CLI 執行檔（與 Grok 盒外憑證檔）在不在。散成 5〜6 條指令時容易漏跑其中一條；
// 收成單一入口，不傳變更編號跑開工前項目、傳變更編號一併跑送審前項目，各支原本的獨立工具與判斷邏輯維持原樣不重複實作。
//
// 誠實劃界（規矩 K3）：
//   ①這支只是唯讀總表，不是合併閘；個別項目（待裁、待辦、下游落後、舊文字、風險分級）的守不到範圍見各支工具檔頭；
//   ②AI 座位體檢預設只看設定裡登記的啟動指令執行檔在不在（以及走 --grok-exec 時盒外 ~/.grok/auth.json、走 --agy-exec 時箱子專用登入檔是否為一般檔案），
//     絕不讀取或印出憑證內容，也不發網路請求驗權杖有沒有過期；加上 --probe [<座位識別值>] 時才會在暫存區開極小審查樹實跑點火並驗 prepareVerdict／prepareScan 收件。
//
// 退出碼：0＝所有執行的項目都順利算完（含「0 筆命中」、C1 黃燈提醒、座位缺執行檔或點火未過的提醒）／2＝參數不對，或任一子工具算不出來（如設定未填、平台問不到、基準版本找不到、--probe 指定了不存在的座位）／130、143＝--probe 點火期間收到 SIGINT、SIGTERM 取消。⚠️ 不是閘。
'use strict';
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gitEnv } = require('./git-env.js');
const { ask } = require('./platform.js');
const { read: readSettings } = require('./settings-data.js');
const { run: runPending } = require('./pending-rulings.js');
const { run: runBacklog } = require('./backlog-touch.js');
const { run: runDownstream } = require('./downstream-lag.js');
const { run: runStale } = require('./stale-text.js');
const { run: runRisk, gitIn } = require('./risk-tier.js');
const { substitute, prepareVerdict, prepareScan, isScanOnlyReviewer, lstatChain, AGY_BIN_REL, AGY_LOGIN_HOME_REL, AGY_TOKEN_REL } = require('./review-launch.js');
const { rolesOf, canonicalRole } = require('./gates/check-collab-fields.js');

const UNSET = '未設定';
const USAGE = '用法：node tools/preflight.js [<變更編號>] [--base <基準版本>] [--skip-downstream] [--skip-seats] [--probe [<座位識別值>]]';

function filled(v) {
  return typeof v === 'string' && v.trim() !== '' && v.trim() !== UNSET;
}

/** 解析指令列參數。不認得的旗標或多餘位置參數回 { error }。 */
function parseArgs(argv = []) {
  const out = { change: undefined, base: undefined, skipDownstream: false, skipSeats: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--base') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) return { error: `--base 後面要接基準版本。${USAGE}` };
      out.base = v;
      i += 1;
    } else if (a === '--skip-downstream') {
      out.skipDownstream = true;
    } else if (a === '--skip-seats') {
      out.skipSeats = true;
    } else if (a === '--probe') {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--') && !/^\d+$/u.test(next)) {
        out.probe = next;
        i += 1;
      } else {
        out.probe = '*';
      }
    } else if (a.startsWith('--probe=')) {
      const v = a.slice('--probe='.length).trim();
      if (!v) return { error: `--probe= 後面要接座位識別值。${USAGE}` };
      out.probe = v;
    } else if (a.startsWith('--')) {
      return { error: `不認得的參數：${a}。${USAGE}` };
    } else if (out.change === undefined) {
      out.change = a;
    } else {
      return { error: `多給了一個參數：${a}。${USAGE}` };
    }
  }
  if (out.probe && out.skipSeats) {
    return { error: `--probe 與 --skip-seats 不能同時使用。${USAGE}` };
  }
  return out;
}

/**
 * 檢查目前開啟中的變更支數（規矩 C1：每個專案各工作線全體最多兩支進行中、草稿也算）。
 * 只列不擋：達 2 支或以上時印黃燈提醒；問不到平台時退 2。
 */
function checkOpenChanges({ settings = readSettings(), platform = { ask } } = {}) {
  let changes;
  try {
    changes = platform.ask('openChanges', {}, { settings });
  } catch (e) {
    return {
      code: 2,
      lines: [`進行中變更（C1）：問不到平台開啟中變更清單（${(e && e.message) || '不明'}）——算不出來。`],
      openChanges: null,
    };
  }
  if (!Array.isArray(changes)) {
    return {
      code: 2,
      lines: ['進行中變更（C1）：平台回傳的開啟中變更清單格式不對——算不出來。'],
      openChanges: null,
    };
  }
  const fmt = (c) => `#${c.id}${c.isDraft ? '（草稿）' : ''}`;
  if (changes.length >= 2) {
    return {
      code: 0,
      lines: [
        `進行中變更（C1）：⚠️ 目前已開啟 ${changes.length} 支（${changes.map(fmt).join('、')}），已達或超過 C1「每個專案各工作線全體最多兩支、草稿也算」上限（只列不擋）`,
      ],
      openChanges: changes,
    };
  }
  const desc = changes.length === 0 ? '0 支' : `1 支（${fmt(changes[0])}）`;
  return {
    code: 0,
    lines: [`進行中變更（C1）：目前開啟 ${desc}（未達 2 支上限；只列不擋）`],
    openChanges: changes,
  };
}

/** 組合執行檔搜尋目錄清單：維持既有 env.PATH 優先順序，常見本機安裝路徑僅作後備。 */
function buildSearchDirs({ env = process.env, homedir = os.homedir() } = {}) {
  const home = homedir || '';
  const extra = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    home ? path.join(home, '.local', 'bin') : '',
    home ? path.join(home, '.grok', 'bin') : '',
  ].filter(Boolean);
  return [...new Set([...String((env && env.PATH) || '').split(path.delimiter).filter(Boolean), ...extra])];
}

/** 在環境 PATH 與常見本機安裝路徑裡找可執行檔（純檔案系統檢查，不起子行程）；若已帶路徑則只驗該路徑本身。 */
function defaultWhich(bin, { env = process.env, homedir = os.homedir(), fsImpl = fs } = {}) {
  if (!bin || typeof bin !== 'string') return null;
  if (bin.includes('/') || bin.includes(path.sep)) {
    try {
      const st = fsImpl.statSync(bin);
      if (!st.isFile()) return null;
      fsImpl.accessSync(bin, fsImpl.constants.X_OK);
      return bin;
    } catch {
      return null;
    }
  }
  const dirs = buildSearchDirs({ env, homedir });
  for (const d of dirs) {
    const candidate = path.join(d, bin);
    try {
      const st = fsImpl.statSync(candidate);
      if (!st.isFile()) continue;
      fsImpl.accessSync(candidate, fsImpl.constants.X_OK);
      return candidate;
    } catch {
      /* 繼續找下一個目錄 */
    }
  }
  return null;
}

/** 從 command 樣板擷取要檢查的 CLI 執行檔（保留明確路徑），以及是否走 --grok-exec 沙盒通道。 */
function extractCommandSpec(command) {
  const text = String(command || '').trim();
  if (!text || text === UNSET) return { bin: null, usesGrokExec: false };
  if (/(?:^|[\s/\\])review-launch\.js(?:\s+[^\n]*?)?\s+--grok-exec(?=\s|$)/u.test(text)) {
    return { bin: 'grok', usesGrokExec: true };
  }
  if (/(?:^|[\s/\\])review-launch\.js(?:\s+[^\n]*?)?\s+--agy-exec(?=\s|$)/u.test(text)) {
    return { bin: 'agy', usesGrokExec: false, usesAgyExec: true };
  }
  const segments = text.split(/\s*(?:&&|;)\s*/u).map((s) => s.trim()).filter(Boolean);
  for (const seg of segments) {
    const tokens = seg.split(/\s+/u).filter(Boolean);
    let idx = 0;
    while (idx < tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(tokens[idx]) || tokens[idx] === 'env')) {
      idx += 1;
    }
    if (idx >= tokens.length) continue;
    const first = tokens[idx].replace(/^['"]|['"]$/gu, '');
    const base = path.basename(first);
    if (base === 'cd' || base === 'export') continue;
    if (!first || first.startsWith('-') || first.startsWith('{')) return { bin: null, usesGrokExec: false };
    return { bin: first, usesGrokExec: false };
  }
  return { bin: null, usesGrokExec: false };
}

const RECOGNIZED_PROBE_FAILURE_RULES = [
  [/OAuth.*expired|token.*expired|Failed to authenticate|authentication_error|UNAUTHENTICATED|invalid_grant/iu, '認證失敗（OAuth 或權杖已過期，請重新登入該 CLI）'],
  [/prepayment credits are depleted|credits.*depleted|insufficient_quota|\b402\b/iu, 'API 額度或預付餘額不足（HTTP 402／請檢查帳戶額度與帳單設定）'],
  [/RESOURCE_EXHAUSTED|rate.?limit|quota.*exceeded|\b429\b/iu, 'API 速率或配額達上限（HTTP 429／RESOURCE_EXHAUSTED）'],
  [/ModelNotFoundError|model.*not found|does not exist/iu, '找不到指定模型（ModelNotFoundError）'],
  [/not trusted|folder.*trust|--skip-trust/iu, '工作資料夾未獲 CLI 信任（請確認 --skip-trust 或信任設定）'],
  [/掃描模式缺少合法的 scan\.json/u, '掃描模式缺少合法的 scan.json'],
  // Antigravity 隔離箱（--agy-exec）的拒絕與拒收：排在 Grok 的同名規則之前，否則會被標成 Grok
  [/找不到箱子專用的登入|箱子專用的登入檔|箱子專用的登入失效/u, 'Antigravity 箱子專用登入不在、不可用或失效（照協作套件 README 掃描那一項的一行指令登入）'],
  [/跟設定登記、量過的 \d+\.\d+\.\d+ 不同/u, 'agy 版本跟設定登記的不同（先照協作套件 README 掃描那一項重量箱子，再改 --agy-version）'],
  [/（Antigravity 隔離執行）：[^\n]*沙盒隔離預檢未通過/u, 'Antigravity 隔離箱預檢未通過'],
  [/（Antigravity 隔離執行）：[^\n]*DLP 攔截/u, 'Antigravity 輸出比對攔下（含專用登入的值或憑證形狀）'],
  [/（Antigravity 隔離執行）：[^\n]*沒放行的動作/u, 'agy 碰到沒放行的動作、整輪結束'],
  [/沙盒隔離預檢未通過/u, 'Grok 沙盒隔離預檢未通過'],
  [/憑證準備失敗/u, 'Grok 盒外憑證準備失敗'],
  [/內容安全檢查未通過|dlp_[a-z_]+/iu, 'Grok 內容安全檢查未通過'],
];

const UNSUPPORTED_SCRATCH_SCRIPT_REASON =
  '此入口依賴專案樹內腳本，空白點火樹無法進行點火檢查；請改由該座位正式入口與專案考題驗證';

const NODE_BUILTIN_FRAME = '[ \\t]+at (?:node:[a-z0-9_/-]+:\\d+:\\d+|[^\\n()]+ \\(node:[a-z0-9_/-]+:\\d+:\\d+\\))';
const NODE_TRACE_HINT_LINE = '\\(Use `node --trace-(?:warnings|deprecation) \\.\\.\\.` to show where the warning was created\\)';
const NODE_TRACE_HINT_RE = new RegExp(`^${NODE_TRACE_HINT_LINE}$`, 'u');
const NODE_FATAL_ENTRY_MODULE_NOT_FOUND_RE = new RegExp(
  '^'
  + `((?:\\(node:\\d+\\) (?:\\[[A-Z0-9_-]+\\] )?(?:Deprecation|Experimental)Warning: [^\\n]+\\n(?:${NODE_TRACE_HINT_LINE}\\n)?)*)`
  + 'node:internal\\/modules\\/cjs\\/loader:\\d+\\n'
  + '[ \\t]*throw err;\\n'
  + '[ \\t]*\\^\\n\\n'
  + "Error: Cannot find module '([^'\\r\\n]+)'\\n"
  + `((?:${NODE_BUILTIN_FRAME}\\n)*${NODE_BUILTIN_FRAME}) \\{\\n`
  + "  code: 'MODULE_NOT_FOUND',\\n"
  + '  requireStack: \\[\\]\\n'
  + '\\}'
  + '(?:\\n\\nNode\\.js v\\d+\\.\\d+\\.\\d+((?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?))?'
  + '$',
  'u',
);

/**
 * 依點火子行程的執行結果判斷是否因空白點火樹缺少專案內 Node 入口腳本而無法點火。
 * 僅在退出碼為 1、stdout 與輸出檔皆空、正規化（去除頭尾純空白）後的整段 stderr 吻合封閉文法
 * NODE_FATAL_ENTRY_MODULE_NOT_FOUND_RE（僅允許 DeprecationWarning／ExperimentalWarning 與固定 trace 提示行、
 * requireStack: []、僅含 node: 內建堆疊框架、嚴格 SemVer 版本行尾端），且非純數字自由欄位
 * （剝除 PID 後之警告代碼與內文、剝除 :行號:欄號 後之堆疊框架名稱與 node: 模組名、版本預發行／建置尾段）
 * 皆未命中 RECOGNIZED_PROBE_FAILURE_RULES，且缺檔目標位於 spawn 前封存的點火樹根內並於磁碟確認不存在
 * （ENOENT／ENOTDIR）時回傳固定靜態白燈診斷；絕不回顯 stderr 擷取的任何路徑或文字。
 *
 * 誠實劃界（本分類器擋不住的範圍）：
 * 1. 退 1、stdout 與輸出檔皆空、且 stderr 與真 Node 入口缺檔簽章逐字相同的程序（偽造或逐字轉送），無法區分。
 * 2. 被掃描的非純數字自由欄位只擋已列入 RECOGNIZED_PROBE_FAILURE_RULES 的字樣，未列入者不在保證範圍內。
 * 3. 缺檔目標路徑文字本身不參與真失敗規則比對（避免 macOS /var/folders/ 配檔名誤中規則），只驗位置與磁碟不存在。
 */
function detectMissingScratchTreeModule(runRes, scratchRoots = [], { fsImpl = fs, rawOut = '' } = {}) {
  const none = { unsupported: false, reason: null };
  if (!runRes || runRes.error || runRes.cancelled || runRes.signal || runRes.timedOut || runRes.cleanupFailed) {
    return none;
  }
  // Node 啟動入口未捕獲 MODULE_NOT_FOUND 一律退出 1；其他退出碼（含 2、7 或 POSIX 訊號轉碼 >= 128）保守維持紅燈與原退出碼。
  if (runRes.status !== 1) {
    return none;
  }
  if (String(runRes.stdout || '').trim() !== '' || String(rawOut || '').trim() !== '') {
    return none;
  }
  const rawStderr = typeof runRes.stderr === 'string' ? runRes.stderr : '';
  if (!rawStderr || rawStderr.length > 16384) return none;
  const stderr = rawStderr.replace(/\r\n?/gu, '\n').trim();
  const match = NODE_FATAL_ENTRY_MODULE_NOT_FOUND_RE.exec(stderr);
  if (!match) return none;

  const warningPrefix = match[1] || '';
  const rawTarget = match[2];
  const framesBlock = match[3] || '';
  const versionTail = match[4] || '';

  const scannableSegments = [];
  if (warningPrefix) {
    // 剝除行首 (node:<PID>) 標頭與固定 trace 提示行，避免 PID 為 402／429 誤中 \b402\b／\b429\b，只掃警告代碼與內文。
    for (const line of warningPrefix.split('\n')) {
      if (!line || NODE_TRACE_HINT_RE.test(line)) continue;
      scannableSegments.push(line.replace(/^\(node:\d+\)\s+/u, ''));
    }
  }
  if (framesBlock) {
    // 剝除每個堆疊框架的 :行號:欄號，避免 Node 內部行號或欄號為 402／429 誤中規則，只掃框架函式名與 node: 模組名。
    for (const line of framesBlock.split('\n')) {
      scannableSegments.push(line.replace(/(node:[a-z0-9_/-]+):\d+:\d+/gu, '$1'));
    }
  }
  if (versionTail) {
    scannableSegments.push(versionTail);
  }
  if (scannableSegments.some((seg) => RECOGNIZED_PROBE_FAILURE_RULES.some(([re]) => re.test(seg)))) {
    return none;
  }

  const candidateRoots = [];
  for (const root of Array.isArray(scratchRoots) ? scratchRoots : []) {
    if (!root || typeof root !== 'string') continue;
    const norm = path.resolve(root);
    if (!candidateRoots.includes(norm)) candidateRoots.push(norm);
  }
  if (!candidateRoots.length) return none;

  if (!rawTarget || !path.isAbsolute(rawTarget)) return none;
  const normTarget = path.resolve(rawTarget);
  let insideScratchRoot = false;
  for (const rootPath of candidateRoots) {
    const rootPrefix = rootPath.endsWith(path.sep) ? rootPath : `${rootPath}${path.sep}`;
    if (!normTarget.startsWith(rootPrefix)) continue;
    if (normTarget.slice(rootPrefix.length)) {
      insideScratchRoot = true;
      break;
    }
  }
  if (!insideScratchRoot) return none;

  let missingOnDisk = false;
  try {
    fsImpl.lstatSync(normTarget);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      missingOnDisk = true;
    }
  }
  if (!missingOnDisk) return none;

  return {
    unsupported: true,
    reason: UNSUPPORTED_SCRATCH_SCRIPT_REASON,
  };
}

/** 收集設定裡登記的 reviewers 與 scanner 座位清單。 */
function collectSeats(settings = {}) {
  const seats = new Map();
  const { usable } = rolesOf(settings);
  // 座位用正規化過的識別值當 key（canonicalRole，認不得的退回去頭尾空白）：識別值帶頭尾空白或大小寫不同時，掃描解析器認得是同一位，
  // 原字串當 key 會把同一位拆成兩個座位，指定點火只點到其中一個（套件 #149 掃描第 2 條）
  const seatKey = (v) => canonicalRole(v, usable) || v.trim();
  for (const r of Array.isArray(settings.reviewers) ? settings.reviewers : []) {
    if (!r || !filled(r.participant)) continue;
    const key = seatKey(r.participant);
    const shown = {
      source: filled(r.source) ? r.source : '未填來源',
      model: filled(r.strongest) ? r.strongest : '未填模型',
      effort: filled(r.maxEffort) ? r.maxEffort : '未填推理',
    };
    // 只做掃描的那一列（判準在 review-launch.js 的 isScanOnlyReviewer，只看那一列自己）：座位只收它自己的掃描指令，
    // 點火不必先過一個不存在的複審。不跳過它：跳過的話，換掃描者或停掃之後這個座位會從體檢整個消失（理財 FIN-076）。
    // 兩種指令都沒填的列照舊列為「未填」。
    if (isScanOnlyReviewer(settings, r)) {
      const scanSpec = { mode: 'scan', command: r.scanCommand, ...shown };
      seats.set(key, {
        participant: key,
        roles: ['掃描候選'],
        ...shown,
        commands: [r.scanCommand],
        probeCommand: r.scanCommand,
        probeMode: 'scan',
        probeSpecs: [scanSpec],
      });
      continue;
    }
    const revSpec = { mode: 'review', command: r.command, ...shown };
    const roles = ['複審候選'];
    const commands = [r.command];
    const probeSpecs = [revSpec];
    // 這一列自己的掃描指令（--scanner 指名它時用的那一份）也收進體檢與點火：掃描走隔離執行器（--grok-exec、--agy-exec）而複審不走的列，
    // 只看複審指令就查不到隔離執行器起的那一支執行檔與憑證（理財 FIN-063）。
    if (filled(r.scanCommand)) {
      roles.push('掃描候選');
      commands.push(r.scanCommand);
      probeSpecs.push({ ...revSpec, mode: 'scan', command: r.scanCommand });
    }
    seats.set(key, {
      participant: key,
      roles,
      source: revSpec.source,
      model: revSpec.model,
      effort: revSpec.effort,
      commands,
      probeCommand: r.command,
      probeMode: 'review',
      probeSpecs,
    });
  }
  const sc = settings.scanner || {};
  // 停掃有兩種寫法（scanner.tool 或 scanner.participant 填「無」），兩種都不收預設掃描者的座位：
  // 只看 tool 的話，participant 填「無」時會多列一個叫「無」、啟動指令未填的座位
  if (sc && sc.tool !== '無' && filled(sc.participant) && sc.participant.trim() !== '無') {
    const scanSpec = {
      mode: 'scan',
      command: sc.command,
      source: filled(sc.source) ? sc.source : '未填來源',
      model: filled(sc.strongest) ? sc.strongest : '未填模型',
      effort: filled(sc.maxEffort) ? sc.maxEffort : '未填推理',
    };
    const key = seatKey(sc.participant);
    const existing = seats.get(key);
    if (existing) {
      existing.roles.push('掃描者');
      // 預設掃描者那一列自己的 scanCommand 跟 scanner 這一份同指令、同模型、同推理、同來源字串時，點火不重跑同一份。
      // 來源字串也比：它會進點火提示與收件核驗，驗過列內那一份不代表預設那一份（套件 #149 r1 R2）
      const same = existing.probeSpecs.some((p) => p.mode === 'scan' && p.command === scanSpec.command && p.model === scanSpec.model && p.effort === scanSpec.effort && p.source === scanSpec.source);
      if (!same) {
        existing.commands.push(sc.command);
        existing.probeSpecs.push(scanSpec);
      }
    } else {
      seats.set(key, {
        participant: key,
        roles: ['掃描者'],
        source: scanSpec.source,
        model: scanSpec.model,
        effort: scanSpec.effort,
        commands: [sc.command],
        probeCommand: sc.command,
        probeMode: 'scan',
        probeSpecs: [scanSpec],
      });
    }
  }
  return seats;
}

/**
 * 檢查設定裡登記的 AI 座位（複審者名單 + 掃描者）在本機的 CLI 執行檔與必要盒外憑證檔狀態。
 * 唯讀、只列不擋（退出碼永遠 0），絕不讀取或輸出憑證檔內容。
 */
function checkSeats(settings = {}, {
  which,
  env = process.env,
  homedir = os.homedir(),
  authFile = path.join(homedir || os.homedir(), '.grok', 'auth.json'),
  grokBin = path.basename(path.dirname(authFile)) === '.grok'
    ? path.join(path.dirname(authFile), 'bin', 'grok')
    : path.join(homedir || os.homedir(), '.grok', 'bin', 'grok'),
  agyBin = path.join(homedir || os.homedir(), AGY_BIN_REL),
  agyLoginHome = path.join(homedir || os.homedir(), AGY_LOGIN_HOME_REL),
  fsImpl = fs,
} = {}) {
  const resolveBin = typeof which === 'function' ? which : (b) => defaultWhich(b, { env, homedir, fsImpl });
  const div = settings.defaultDivision || {};
  const impl = filled(div.implementer) ? div.implementer : '未設定';
  const rev = filled(div.reviewer) ? div.reviewer : '未設定';
  const sc = settings.scanner || {};
  const scanName = sc.tool === '無' ? '無' : (filled(sc.participant) ? sc.participant : '未設定');

  const seats = collectSeats(settings);

  const lines = [
    `AI 座位體檢｜分工設定：實作＝${impl}、複審＝${rev}、掃描＝${scanName}｜已登記 CLI 座位 ${seats.size} 個（只列不擋）`,
  ];
  if (!seats.size) {
    lines.push('  （專案設定尚未登記任何 reviewers 或 scanner 座位）');
    return { code: 0, lines, seats: [] };
  }

  const results = [];
  for (const seat of seats.values()) {
    const specs = seat.commands.map((c) => extractCommandSpec(c));
    const usesGrokExec = specs.some((s) => s.usesGrokExec);
    const usesAgyExec = specs.some((s) => s.usesAgyExec);
    if (!specs.length || specs.some((s) => !s.bin)) {
      lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：⚠️ 啟動指令未填或無法解析執行檔`);
      results.push({ participant: seat.participant, bin: null, binPath: null, usesGrokExec, authReady: null, ok: false });
      continue;
    }
    const checkTargets = [];
    const seenTargetKeys = new Set();
    for (const s of specs) {
      // 隔離執行器起的是固定位置的執行檔（Grok：~/.grok/bin/grok；agy：~/.local/bin/agy），不照 PATH 找
      const fixedBin = s.usesGrokExec ? grokBin : (s.usesAgyExec ? agyBin : null);
      const key = fixedBin ? `fixed:${fixedBin}` : `std:${s.bin}`;
      if (seenTargetKeys.has(key)) continue;
      seenTargetKeys.add(key);
      checkTargets.push({
        label: fixedBin || s.bin,
        displayBin: s.bin,
        path: fixedBin ? defaultWhich(fixedBin, { env, homedir, fsImpl }) : resolveBin(s.bin),
      });
    }
    const missingBins = checkTargets.filter((r) => !r.path).map((r) => r.label);
    const allBinsOk = missingBins.length === 0;
    const bin = allBinsOk ? [...new Set(checkTargets.map((r) => r.displayBin))].join('、') : missingBins.join('、');
    const binPath = allBinsOk ? [...new Set(checkTargets.map((r) => r.path))].join('、') : null;
    let authReady = null;
    let authNote = '';
    if (usesGrokExec) {
      try {
        const st = fsImpl.lstatSync(authFile);
        authReady = st.isFile() && !st.isSymbolicLink();
      } catch {
        authReady = false;
      }
      authNote = authReady
        ? '；Grok 盒外憑證檔就緒（僅驗一般檔案存在，不讀內容）'
        : `；⚠️ 找不到 Grok 盒外憑證一般檔案（${authFile}）`;
    }
    if (usesAgyExec) {
      // 跟隔離執行器同一支查法（lstatChain）：從登入資料夾起逐層查，哪一層是連結都不算就緒
      let agyLogin = 'missing';
      try {
        agyLogin = lstatChain(agyLoginHome, AGY_TOKEN_REL, fsImpl);
      } catch {
        // 讀不到＝沒登入：維持「不在」
      }
      const agyLoginReady = agyLogin === 'file';
      authReady = authReady !== false && agyLoginReady;
      authNote += agyLoginReady
        ? '；Antigravity 箱子專用登入就緒（僅驗一般檔案存在，不讀內容）'
        : agyLogin === 'dir-not-real'
          ? '；⚠️ Antigravity 箱子專用登入所在的資料夾不是一般資料夾（不跟隨符號連結）'
          : '；⚠️ 找不到 Antigravity 箱子專用登入的一般檔案（擁有者照協作套件 README 掃描那一項的一行指令登入一次）';
    }
    const ok = Boolean(binPath) && (authReady === null || authReady === true);
    const binNote = binPath
      ? `執行檔 ${bin} 就緒（${binPath}）`
      : `⚠️ 找不到執行檔 ${bin}（輪到此座位時請先確認安裝與 PATH）`;
    lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：${binNote}${authNote}`);
    results.push({ participant: seat.participant, bin, binPath: binPath || null, usesGrokExec, authReady, ok });
  }
  return { code: 0, lines, seats: results };
}

/**
 * 將點火失敗濃縮為固定分類診斷摘要（白名單制，不直接回顯 CLI 原始 result／stdout／stderr，杜絕短權杖、email 或路徑外洩）。
 */
function summarizeProbeFailure(runRes, rawOut, verdictErr) {
  if (runRes && runRes.error) {
    if (runRes.error.code === 'ETIMEDOUT') {
      return runRes.cleanupFailed ? '執行逾時（子程序群組未完成收尾）' : '執行逾時';
    }
    if (runRes.error.code === 'ECANCELLED') {
      return runRes.cleanupFailed ? '執行已取消（子程序群組未完成收尾）' : '執行已取消';
    }
    if (runRes.error.code === 'ECLEANUP') {
      return '子程序群組未完成收尾';
    }
    const safeCode = typeof runRes.error.code === 'string' && /^[A-Z0-9_]{2,24}$/u.test(runRes.error.code)
      ? `（${runRes.error.code}）`
      : '';
    return `子行程啟動失敗${safeCode}`;
  }
  const trimmedOut = String(rawOut || '').trim();
  const combined = `${String((runRes && runRes.stderr) || '')}\n${String((runRes && runRes.stdout) || '')}\n${trimmedOut}`;
  for (const [re, message] of RECOGNIZED_PROBE_FAILURE_RULES) {
    if (re.test(combined)) return message;
  }
  if (/ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|Cannot find module/iu.test(combined)) {
    return '找不到啟動腳本或模組（MODULE_NOT_FOUND，請檢查命令路徑與相依套件）';
  }
  if (verdictErr && typeof verdictErr.message === 'string') {
    const msg = verdictErr.message;
    if (/是空的/u.test(msg)) return 'CLI 未產生結論輸出（輸出檔為空）';
    if (/不是合規標頭/u.test(msg)) return '輸出第一行不是合規標頭（🤖／🔍 格式不符或含前言雜訊）';
    if (/角色是|不是本支/u.test(msg)) return '輸出標頭角色與座位識別值不符';
    if (/來源是|不是設定登記的/u.test(msg)) return '輸出標頭來源與設定登記字串不符';
    if (/審的是|掃的是|對不上/u.test(msg)) return '輸出標頭版本短碼與點火樹 HEAD 不符';
    if (/缺少固定小標|本輪實際用的設定|清單逐項結果|驗了什麼|發現/u.test(msg)) return '複審輸出缺少固定小標';
    return '輸出未通過收件格式核驗';
  }
  if (!trimmedOut && (!runRes || runRes.status === 0)) {
    return '未產生有效結論輸出';
  }
  return 'CLI 執行失敗（已遮蔽原始輸出，請於本機單獨執行該 CLI 檢查登入與連線狀態）';
}

function makeProbeError(code) {
  const err = new Error(code);
  err.code = code;
  return err;
}

/**
 * 以非同步事件迴圈與獨立程序群組（detached: true）執行點火命令。
 * - 從 exit、error、逾時或取消即啟動群組收尾（不等 close 才開始，避免後代持有管線造成無限等待）；
 * - 取消或殘留程序收尾時先送 SIGTERM、保留非同步寬限期（預設 360ms 供內層如 runGrokChild 的 250ms 升級收尾），仍存活再送 SIGKILL；
 * - 確認程序群組清空（ESRCH）且管線關閉才回傳；若在 cleanupMs 期限內無法確認清空，明確標記 cleanupFailed 與 ECLEANUP 錯誤。
 * - 探測或送訊號回 EPERM 只算那一組這一刻不明、不記失敗，期限內照原間隔再探；探到 EPERM 的那一輪不送訊號給它（套件 #147 的 Fable 代裁；理由見 probeGroups 上方）。
 */
async function runProbeCommand(cmd, {
  cwd,
  env,
  timeoutMs = 60000,
  graceMs = 550,
  cleanupMs = 3000,
  pgidFile = null,
  cancelState = null,
  spawnImpl = spawn,
  spawnSyncImpl = spawnSync,
  kill = process.kill.bind(process),
} = {}) {
  const ownCancelState = !cancelState;
  const activeCancelState = cancelState || {
    signal: null,
    exitCode: null,
    listeners: new Set(),
  };
  const ownOnSignal = (sig) => {
    const normalized = sig === 'SIGINT' ? 'SIGINT' : 'SIGTERM';
    if (!activeCancelState.signal) {
      activeCancelState.signal = normalized;
      activeCancelState.exitCode = normalized === 'SIGINT' ? 130 : 143;
      process.exitCode = activeCancelState.exitCode;
    }
    for (const fn of [...activeCancelState.listeners]) {
      try { fn(normalized); } catch { /* ignore */ }
    }
  };
  if (ownCancelState) {
    process.on('SIGINT', ownOnSignal);
    process.on('SIGTERM', ownOnSignal);
  }

  let ownPgidFile = null;
  const effectivePgidFile = pgidFile || (() => {
    ownPgidFile = path.join(
      os.tmpdir(),
      `ack-probe-pgids-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`,
    );
    return ownPgidFile;
  })();
  const spawnEnv = env ? { ...env, ACK_PROBE_PGID_FILE: effectivePgidFile } : { ...process.env, ACK_PROBE_PGID_FILE: effectivePgidFile };

  try {
    if (activeCancelState.signal) {
      return {
        status: null,
        stdout: '',
        stderr: '',
        error: makeProbeError('ECANCELLED'),
        cancelled: true,
        cancelSignal: activeCancelState.signal,
        groupEmpty: true,
        cleanupFailed: false,
      };
    }

    if (spawnSyncImpl !== spawnSync) {
      const syncRes = spawnSyncImpl('/bin/sh', ['-c', cmd], {
        cwd,
        env: spawnEnv,
        encoding: 'utf8',
        timeout: timeoutMs,
      });
      if (activeCancelState.signal) {
        return {
          status: null,
          stdout: (syncRes && syncRes.stdout) || '',
          stderr: (syncRes && syncRes.stderr) || '',
          error: makeProbeError('ECANCELLED'),
          cancelled: true,
          cancelSignal: activeCancelState.signal,
          groupEmpty: true,
          cleanupFailed: false,
        };
      }
      return {
        status: syncRes ? syncRes.status : null,
        stdout: (syncRes && syncRes.stdout) || '',
        stderr: (syncRes && syncRes.stderr) || '',
        error: (syncRes && syncRes.error) || null,
        cancelled: false,
        cancelSignal: null,
        groupEmpty: true,
        cleanupFailed: false,
      };
    }

    const effTimeoutMs = Math.max(1, Number(timeoutMs) || 60000);
    const effCleanupMs = Math.max(40, Number(cleanupMs) || 3000);
    const effGraceMs = Math.max(0, Math.min(Number.isFinite(Number(graceMs)) ? Number(graceMs) : 550, effCleanupMs));

    let child;
    try {
      child = spawnImpl('/bin/sh', ['-c', cmd], {
        cwd,
        env: spawnEnv,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      const spawnError = err instanceof Error ? err : new Error(String(err));
      return {
        status: null,
        stdout: '',
        stderr: '',
        error: activeCancelState.signal ? makeProbeError('ECANCELLED') : spawnError,
        cancelled: Boolean(activeCancelState.signal),
        cancelSignal: activeCancelState.signal || null,
        groupEmpty: true,
        cleanupFailed: false,
      };
    }

    const pid = child.pid;
    const trustedPid = Number.isSafeInteger(pid) && pid > 1;
    let stdout = '';
    let stderr = '';
    let childExited = false;
    let exitStatus = null;
    let closed = false;
    let timedOut = false;
    let cancelledSignal = activeCancelState.signal || null;
    let spawnErr = null;
    let finishing = false;
    const termSentPids = new Set();
    let cleanupFailed = !trustedPid;
    let settled = false;
    let settle;
    const done = new Promise((resolve) => { settle = resolve; });

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (d) => { stdout += d; });
    child.stderr?.on('data', (d) => { stderr += d; });

    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    function readPgidState() {
      const pids = [];
      if (trustedPid) pids.push(pid);
      let startingCount = 0;
      let resolvedCount = 0;
      let readError = false;
      if (effectivePgidFile) {
        try {
          if (fs.existsSync(effectivePgidFile)) {
            const raw = fs.readFileSync(effectivePgidFile, 'utf8');
            for (const rawLine of raw.split(/\r?\n/u)) {
              const line = rawLine.trim();
              if (!line) continue;
              if (line === 'starting') {
                startingCount += 1;
              } else if (line === 'aborted') {
                resolvedCount += 1;
              } else if (line.startsWith('pid:')) {
                const n = Number(line.slice(4).trim());
                if (Number.isSafeInteger(n) && n > 1) {
                  resolvedCount += 1;
                  if (!pids.includes(n)) pids.push(n);
                } else {
                  readError = true;
                }
              } else {
                const n = Number(line);
                if (Number.isSafeInteger(n) && n > 1) {
                  if (!pids.includes(n)) pids.push(n);
                }
              }
            }
          }
        } catch (err) {
          if (!err || err.code !== 'ENOENT') readError = true;
        }
      }
      return {
        pids,
        unconfirmedStart: readError || startingCount > resolvedCount,
      };
    }
    // 每一組各探一次。群組只剩還沒被回收的殭屍時 macOS 回 EPERM、回收後才回 ESRCH（套件待辦「Grok 有界子程序」12/12 的量測），
    // 所以 EPERM 只代表那一組「這一刻不明」：收尾期限內再探，全部都探到 ESRCH 才算清空；
    // 有一組丟 EPERM 以外的錯誤、或沒有可追蹤的群組＝unknown：這一輪不送訊號，也不為它等滿收尾期限；等管線關閉、子程序結束時照樣重探，
    // 收尾最後再探一次、以那一次為準（套件 #147 的 Fable 代裁只放寬 EPERM，這一類照舊）。
    // alive 只列這一輪探到活著的那幾組：訊號只送給它們，探到 EPERM 的那一組不送、只等下一輪。
    function probeGroups() {
      const { pids } = readPgidState();
      if (pids.length === 0) return { state: 'unknown', alive: [] };
      const alive = [];
      let eperm = false;
      for (const targetPid of pids) {
        try {
          kill(-targetPid, 0);
          alive.push(targetPid);
        } catch (err) {
          if (err && err.code === 'EPERM') eperm = true;
          else if (!err || err.code !== 'ESRCH') return { state: 'unknown', alive: [] };
        }
      }
      return { state: alive.length ? 'alive' : eperm ? 'eperm' : 'empty', alive };
    }
    // 送訊號回 ESRCH（已經不在）或 EPERM（這一刻不明，下一輪的探測定）都不算失敗；其他錯誤當場記失敗
    function signalTo(targetPids, signal) {
      let ok = true;
      for (const targetPid of targetPids) {
        if (signal === 'SIGTERM') {
          if (termSentPids.has(targetPid)) continue;
          termSentPids.add(targetPid);
        }
        try {
          kill(-targetPid, signal);
        } catch (err) {
          if (!err || (err.code !== 'ESRCH' && err.code !== 'EPERM')) ok = false;
        }
      }
      return ok;
    }

    async function finish() {
      if (finishing) return;
      finishing = true;
      clearTimeout(timer);
      const cleanupDeadline = Date.now() + effCleanupMs;
      let forceAt = null;
      let probe = probeGroups();
      if (probe.state === 'alive') {
        forceAt = Date.now() + effGraceMs;
        if (!signalTo(probe.alive, 'SIGTERM')) cleanupFailed = true;
      }
      while ((probe.state === 'alive' || probe.state === 'eperm' || !closed || (!childExited && !spawnErr)) && Date.now() < cleanupDeadline) {
        if (probe.state === 'alive') {
          if (forceAt === null) forceAt = Date.now() + effGraceMs;
          if (!signalTo(probe.alive, 'SIGTERM')) cleanupFailed = true;
          if (Date.now() >= forceAt || Date.now() + 40 >= cleanupDeadline) {
            if (!signalTo(probe.alive, 'SIGKILL')) cleanupFailed = true;
          }
        }
        await delay(20);
        probe = probeGroups();
      }
      if (probe.state === 'alive') {
        if (!signalTo(probe.alive, 'SIGKILL')) cleanupFailed = true;
        await delay(20);
      }
      await delay(0);
      const state = probeGroups().state;
      const { unconfirmedStart } = readPgidState();
      const groupEmpty = (state === 'empty' || (spawnErr !== null && !trustedPid)) && !unconfirmedStart;
      if (!groupEmpty || !closed || (!childExited && !spawnErr)) {
        cleanupFailed = true;
      }
      activeCancelState.listeners.delete(onCancel);
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref?.();
      if (settled) return;
      settled = true;
      const finalCancel = activeCancelState.signal || cancelledSignal || null;
      if (finalCancel) {
        settle({
          status: null,
          stdout,
          stderr,
          error: makeProbeError('ECANCELLED'),
          cancelled: true,
          cancelSignal: finalCancel,
          groupEmpty,
          cleanupFailed,
        });
        return;
      }
      if (timedOut) {
        settle({
          status: null,
          stdout,
          stderr,
          error: makeProbeError('ETIMEDOUT'),
          cancelled: false,
          cancelSignal: null,
          groupEmpty,
          cleanupFailed,
        });
        return;
      }
      if (spawnErr) {
        settle({
          status: null,
          stdout,
          stderr,
          error: spawnErr,
          cancelled: false,
          cancelSignal: null,
          groupEmpty,
          cleanupFailed,
        });
        return;
      }
      if (cleanupFailed) {
        settle({
          status: exitStatus,
          stdout,
          stderr,
          error: makeProbeError('ECLEANUP'),
          cancelled: false,
          cancelSignal: null,
          groupEmpty,
          cleanupFailed: true,
        });
        return;
      }
      settle({
        status: exitStatus,
        stdout,
        stderr,
        error: null,
        cancelled: false,
        cancelSignal: null,
        groupEmpty: true,
        cleanupFailed: false,
      });
    }

    function onCancel(sig) {
      const normalized = sig === 'SIGINT' ? 'SIGINT' : 'SIGTERM';
      if (!cancelledSignal) cancelledSignal = normalized;
      if (finishing) {
        const probe = probeGroups();
        if (probe.state === 'alive') {
          if (!signalTo(probe.alive, 'SIGTERM')) cleanupFailed = true;
        }
        return;
      }
      void finish();
    }

    activeCancelState.listeners.add(onCancel);
    const timer = setTimeout(() => {
      timedOut = true;
      void finish();
    }, effTimeoutMs);

    child.once('error', (err) => {
      spawnErr = err instanceof Error ? err : new Error(String(err));
      void finish();
    });
    child.once('exit', (code) => {
      childExited = true;
      exitStatus = code;
      void finish();
    });
    child.once('close', (code) => {
      closed = true;
      if (exitStatus === null) exitStatus = code;
      void finish();
    });

    if (activeCancelState.signal) {
      onCancel(activeCancelState.signal);
    } else if (!trustedPid) {
      void finish();
    }

    return await done;
  } finally {
    if (ownPgidFile) {
      try { fs.rmSync(ownPgidFile, { force: true }); } catch { /* ignore */ }
    }
    if (ownCancelState) {
      process.removeListener('SIGINT', ownOnSignal);
      process.removeListener('SIGTERM', ownOnSignal);
    }
  }
}

/**
 * 對已登記的 AI 座位執行十秒極小點火試跑（--probe [<座位識別值>]）。
 * 在系統暫存區建立極小隔離 Git 樹與標準通過提示，對座位登記的每一個角色模式實跑啟動樣板並交由 prepareVerdict／prepareScan 驗收件格式。
 */
async function probeSeats(settings = {}, {
  seatFilter = '*',
  cwd = process.cwd(),
  timeoutMs = 60000,
  graceMs = 550,
  cleanupMs = 3000,
  which,
  env = process.env,
  homedir = os.homedir(),
  authFile = path.join(homedir || os.homedir(), '.grok', 'auth.json'),
  grokBin,
  agyBin,
  agyLoginHome,
  fsImpl = fs,
  spawnImpl = spawn,
  spawnSyncImpl = spawnSync,
  kill = process.kill.bind(process),
} = {}) {
  const staticCheck = checkSeats(settings, { which, env, homedir, authFile, grokBin, agyBin, agyLoginHome, fsImpl });
  const seatMap = collectSeats(settings);
  const allEntries = [...seatMap.values()];
  if (!allEntries.length) {
    return { code: 0, lines: ['AI 座位點火試跑：尚未登記任何座位'], probes: [] };
  }
  const filterNorm = String(seatFilter || '*').trim().toLowerCase();
  const targets = filterNorm === '*'
    ? allEntries
    : allEntries.filter((s) => s.participant.toLowerCase() === filterNorm);
  if (!targets.length) {
    return {
      code: 2,
      lines: [
        `AI 座位點火試跑：找不到已登記的座位「${seatFilter}」（已登記：${allEntries.map((s) => s.participant).join('、')}）。`,
      ],
      probes: [],
    };
  }

  const { usable } = rolesOf(settings);
  const usableRoles = usable.length ? usable : allEntries.map((s) => s.participant);
  const staticByParticipant = new Map(staticCheck.seats.map((s) => [s.participant, s]));
  const lines = [
    `AI 座位點火試跑（--probe｜目標：${filterNorm === '*' ? `全部 ${targets.length} 個座位` : targets[0].participant}｜只列不擋）：`,
  ];
  const probes = [];

  const cancelState = {
    signal: null,
    exitCode: null,
    listeners: new Set(),
  };
  const onSignal = (sig) => {
    const normalized = sig === 'SIGINT' ? 'SIGINT' : 'SIGTERM';
    if (!cancelState.signal) {
      cancelState.signal = normalized;
      cancelState.exitCode = normalized === 'SIGINT' ? 130 : 143;
      process.exitCode = cancelState.exitCode;
    }
    for (const fn of [...cancelState.listeners]) {
      try { fn(normalized); } catch { /* ignore */ }
    }
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    for (const seat of targets) {
      if (cancelState.signal) break;
      const st = staticByParticipant.get(seat.participant);
      if (!st || !st.ok) {
        const reason = '執行檔或盒外憑證檔未就緒，略過點火';
        lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：🔴 ${reason}`);
        probes.push({ participant: seat.participant, ok: false, status: null, reason });
        continue;
      }

      const specsToRun = Array.isArray(seat.probeSpecs) && seat.probeSpecs.length > 0
        ? seat.probeSpecs
        : [{
            mode: seat.probeMode || 'review',
            command: seat.probeCommand,
            source: seat.source,
            model: seat.model,
            effort: seat.effort,
          }];
      const probeRootRaw = fs.mkdtempSync(path.join(os.tmpdir(), `ack-probe-${seat.participant.toLowerCase()}-`));
      const probeRoot = fs.realpathSync(probeRootRaw);
      const reviewTree = path.join(probeRoot, 'tree');
      const mutationCopy = path.join(probeRoot, 'mutation');
      const promptFile = path.join(probeRoot, 'prompt.md');
      const outFile = path.join(probeRoot, 'output.log');
      const t0 = Date.now();
      let shouldBreak = false;
      let keepProbeRoot = false;
      try {
        const resolvedDirs = st.binPath
          ? st.binPath.split('、').map((p) => path.dirname(p)).filter(Boolean)
          : [];
        const searchDirs = [...new Set([...resolvedDirs, ...buildSearchDirs({ env, homedir })])];
        const probeEnv = gitEnv({
          ...env,
          PATH: searchDirs.join(path.delimiter),
        });
        const clearEnvList = Array.isArray(settings?.platform?.clearEnv)
          ? settings.platform.clearEnv
          : [];
        for (const k of clearEnvList) delete probeEnv[k];
        delete probeEnv.CLAUDECODE;

        fs.mkdirSync(reviewTree, { recursive: true });
        const runGitStep = (args, stepCwd = reviewTree) => spawnSync('git', args, {
          cwd: stepCwd,
          env: probeEnv,
          encoding: 'utf8',
        });
        const stepOk = (r) => Boolean(r && !r.error && !r.signal && r.status === 0);
        const initRes = runGitStep(['init', '-q', '-b', 'main']);
        const hasLocalGitDir = stepOk(initRes) && fs.existsSync(path.join(reviewTree, '.git'));
        const nameRes = hasLocalGitDir ? runGitStep(['config', '--local', 'user.name', 'probe']) : null;
        const emailRes = stepOk(nameRes) ? runGitStep(['config', '--local', 'user.email', 'probe@localhost']) : null;
        const gitStepsOk = stepOk(emailRes);
        let headSha = '';
        let treeReady = false;
        if (gitStepsOk) {
          fs.writeFileSync(path.join(reviewTree, 'README.md'), 'probe\n');
          const addRes = runGitStep(['add', 'README.md']);
          const commitRes = stepOk(addRes)
            ? runGitStep(['commit', '--no-gpg-sign', '-q', '-m', 'probe'])
            : null;
          const revRes = stepOk(commitRes)
            ? runGitStep(['rev-parse', '--verify', 'HEAD'])
            : null;
          const candidateSha = stepOk(revRes)
            ? String(revRes.stdout || '').trim()
            : '';
          if (/^[0-9a-f]{40}$/u.test(candidateSha) && fs.existsSync(path.join(reviewTree, '.git'))) {
            const cloneRes = runGitStep(['clone', '--quiet', reviewTree, mutationCopy], probeRoot);
            const mutRev = stepOk(cloneRes)
              ? runGitStep(['rev-parse', '--verify', 'HEAD'], mutationCopy)
              : null;
            const mutSha = stepOk(mutRev)
              ? String(mutRev.stdout || '').trim()
              : '';
            if (mutSha === candidateSha && fs.existsSync(path.join(mutationCopy, '.git'))) {
              headSha = candidateSha;
              treeReady = true;
            }
          }
        }
        await new Promise((r) => setImmediate(r));
        if (cancelState.signal) {
          const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
          const reason = '執行已取消';
          lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：🔴 點火失敗（${elapsedSec}s｜未完成｜${reason}）`);
          probes.push({ participant: seat.participant, ok: false, status: null, reason });
          break;
        }
        if (!treeReady) {
          const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
          const reason = '建立隔離點火 Git 樹失敗（請確認本機 git 可正常執行 init／commit／clone）';
          lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：🔴 點火失敗（${elapsedSec}s｜${reason}）`);
          probes.push({ participant: seat.participant, ok: false, status: null, reason });
          continue;
        }
        const headShort = headSha.slice(0, 7);
        const scratchRoots = [];
        for (const dir of [reviewTree, mutationCopy, path.join(probeRootRaw, 'tree'), path.join(probeRootRaw, 'mutation')]) {
          const norm = path.resolve(dir);
          if (!scratchRoots.includes(norm)) scratchRoots.push(norm);
          try {
            const real = path.resolve(fs.realpathSync(norm));
            if (real && !scratchRoots.includes(real)) scratchRoots.push(real);
          } catch { /* ignore */ }
        }

        const metaPayload = JSON.stringify({ base: headSha, head: headSha, root: reviewTree });
        fs.writeFileSync(path.join(probeRoot, 'launch.json'), metaPayload);
        fs.writeFileSync(path.join(probeRoot, 'scan.json'), metaPayload);

        const verifiedNames = [];
        const unsupportedSpecs = [];
        let seatFailed = null;
        for (const spec of specsToRun) {
          const rawTemplate = String(spec.command || '');
          const isScanProbe = spec.mode === 'scan' || /--mode\s+scan\b/u.test(rawTemplate);
          const modeLabel = specsToRun.length > 1 ? `［${isScanProbe ? '掃描' : '複審'}］` : '';
          const specSource = filled(spec.source) ? spec.source : seat.source;
          const specModel = filled(spec.model) ? spec.model : seat.model;
          const specEffort = filled(spec.effort) ? spec.effort : seat.effort;

          try { fs.rmSync(outFile, { force: true }); } catch { /* ignore */ }
          try { fs.rmSync(path.join(probeRoot, 'execution.json'), { force: true }); } catch { /* ignore */ }
          const promptBody = isScanProbe
            ? [
                '這是座位接線十秒點火試跑（不要呼叫任何工具或讀取檔案，直接原樣輸出以下 4 行即可）：',
                `🔍 ${seat.participant}｜來源：${specSource}｜掃 \`${headShort}\``,
                '',
                '- 零發現',
                '未貼',
                '',
              ].join('\n')
            : [
                '這是座位接線十秒點火試跑（不要呼叫任何工具或讀取檔案，直接原樣輸出以下 8 行即可）：',
                `🤖 ${seat.participant}｜來源：${specSource}｜審 \`${headShort}\`｜r1｜結論：通過`,
                '',
                '### 本輪實際用的設定',
                '- 點火試跑',
                '',
                '### 清單逐項結果',
                '- 零發現',
                '未貼',
                '',
              ].join('\n');
          fs.writeFileSync(promptFile, promptBody);

          const { text: cmd } = substitute(rawTemplate, {
            model: specModel,
            effort: specEffort,
            reviewTree,
            scanTree: reviewTree,
            mutationCopy,
            promptFile,
            outFile,
            change: '1',
            project: (settings.platform && filled(settings.platform.project)) ? settings.platform.project : 'probe/repo',
          }, `${seat.participant}${modeLabel} 點火指令`);

          const runRes = await runProbeCommand(cmd, {
            cwd,
            env: probeEnv,
            timeoutMs,
            graceMs,
            cleanupMs,
            pgidFile: path.join(probeRoot, '.ack-probe-pgids'),
            cancelState,
            spawnImpl,
            spawnSyncImpl,
            kill,
          });
          if (runRes && runRes.cleanupFailed) {
            keepProbeRoot = true;
            shouldBreak = true;
          }
          if ((runRes && runRes.cancelled) || cancelState.signal) {
            shouldBreak = true;
          }
          const effectiveRunRes = cancelState.signal && (!runRes || !runRes.cancelled)
            ? {
                ...(runRes || {}),
                status: null,
                error: makeProbeError('ECANCELLED'),
                cancelled: true,
                cancelSignal: cancelState.signal,
              }
            : runRes;
          const rawOut = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '';
          let verdictErr = null;
          let verdictOk = false;
          const verifierName = isScanProbe ? 'prepareScan' : 'prepareVerdict';
          if (!effectiveRunRes.error && effectiveRunRes.status === 0 && rawOut.trim()) {
            try {
              if (isScanProbe) {
                prepareScan(rawOut, {
                  scanner: seat.participant,
                  source: specSource,
                  head: headSha,
                  usable: usableRoles,
                  forceGrok: String(specSource).includes('Grok'),
                });
              } else {
                prepareVerdict(rawOut, {
                  reviewer: seat.participant,
                  source: specSource,
                  round: 1,
                  head: headSha,
                  usable: usableRoles,
                });
              }
              verdictOk = true;
            } catch (err) {
              verdictErr = err;
            }
          }

          if (!verdictOk) {
            const missingScratch = detectMissingScratchTreeModule(effectiveRunRes, scratchRoots, { rawOut });
            if (missingScratch.unsupported) {
              unsupportedSpecs.push({ modeLabel, reason: missingScratch.reason });
              if (shouldBreak) break;
              continue;
            }
            const baseReason = summarizeProbeFailure(effectiveRunRes, rawOut, verdictErr);
            seatFailed = {
              status: effectiveRunRes ? effectiveRunRes.status : null,
              reason: `${modeLabel}${baseReason}`,
              cleanupFailed: Boolean(effectiveRunRes && effectiveRunRes.cleanupFailed),
              retainedProbeRoot: keepProbeRoot ? probeRoot : null,
            };
            break;
          }
          verifiedNames.push(verifierName);
          if (shouldBreak) break;
        }

        const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
        if (seatFailed) {
          const codeLabel = typeof seatFailed.status === 'number' ? `退 ${seatFailed.status}` : '未完成';
          lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：🔴 點火失敗（${elapsedSec}s｜${codeLabel}｜${seatFailed.reason}）`);
          probes.push({
            participant: seat.participant,
            ok: false,
            status: seatFailed.status,
            reason: seatFailed.reason,
            ...(seatFailed.cleanupFailed ? { cleanupFailed: true, probeRoot } : {}),
          });
        } else if (unsupportedSpecs.length === 0) {
          lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：🟢 點火通過（${elapsedSec}s｜輸出通過 ${verifiedNames.join('＋')} 收件核驗）`);
          probes.push({ participant: seat.participant, ok: true, status: 0, reason: null });
        } else if (verifiedNames.length === 0) {
          const reason = unsupportedSpecs.map((u) => `${u.modeLabel}${u.reason}`).join('；');
          lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：⚪ 此入口無法點火檢查（${elapsedSec}s｜${reason}）`);
          probes.push({
            participant: seat.participant,
            ok: false,
            unsupported: true,
            status: null,
            reason,
          });
        } else {
          const unsupportedText = unsupportedSpecs.map((u) => `${u.modeLabel}${u.reason}`).join('；');
          const reason = `已通過 ${verifiedNames.join('＋')} 收件核驗；另${unsupportedText}`;
          lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：⚪ 部分入口無法點火檢查（${elapsedSec}s｜${reason}）`);
          probes.push({
            participant: seat.participant,
            ok: false,
            unsupported: true,
            partialOk: true,
            status: 0,
            reason,
          });
        }
      } catch (e) {
        const reason = summarizeProbeFailure(null, '', e);
        lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：🔴 點火失敗（${reason}）`);
        probes.push({ participant: seat.participant, ok: false, status: null, reason });
      } finally {
        if (!keepProbeRoot) {
          try { fs.rmSync(probeRoot, { recursive: true, force: true }); } catch { /* ignore */ }
        }
      }
      if (shouldBreak) break;
    }
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  }

  const anyCleanupFailed = probes.some((p) => Boolean(p && p.cleanupFailed));
  if (cancelState.signal) {
    const cancelCode = cancelState.exitCode || (cancelState.signal === 'SIGINT' ? 130 : 143);
    process.exitCode = cancelCode;
    return {
      code: cancelCode,
      cancelled: true,
      cancelSignal: cancelState.signal,
      ...(anyCleanupFailed ? { cleanupFailed: true } : {}),
      lines,
      probes,
    };
  }

  return {
    code: 0,
    ...(anyCleanupFailed ? { cleanupFailed: true } : {}),
    lines,
    probes,
  };
}

/**
 * 執行開工／送審前體檢總表（非同步回傳 Promise）。
 * 不帶變更編號＝開工前模式（待裁、待辦、下游落後、AI 座位）；帶變更編號＝送審前模式（加跑舊文字掃描與合併前風險分級）。
 */
async function run(argv = [], {
  settings = readSettings(),
  platform = { ask },
  cwd = process.cwd(),
  which,
  authFile,
  fsImpl,
  spawnImpl,
  spawnSyncImpl,
  kill,
  runners = {},
} = {}) {
  const parsed = parseArgs(argv);
  if (parsed.error) return { code: 2, lines: [parsed.error] };

  const openChangesConfigured = Boolean(
    runners.openChanges
    || (!runners.pendingRulings
      && settings
      && settings.platform
      && settings.platform.operations
      && Array.isArray(settings.platform.operations.openChanges)
      && settings.platform.operations.openChanges.length > 0
      && settings.platform.operations.openChanges.every(filled)),
  );

  const baseArgv = parsed.base ? ['--base', parsed.base] : [];
  const tasks = [
    {
      id: 'pending-rulings',
      title: '待裁清單（D1）',
      exec: async () => {
        const pendingRes = await (runners.pendingRulings || runPending)({ settings, platform });
        if (!openChangesConfigured) return pendingRes;
        const openRes = await (runners.openChanges || checkOpenChanges)({ settings, platform });
        if (!pendingRes || typeof pendingRes.code !== 'number' || !Array.isArray(pendingRes.lines)) return pendingRes;
        if (!openRes || typeof openRes.code !== 'number' || !Array.isArray(openRes.lines)) return openRes;
        return {
          code: pendingRes.code !== 0 || openRes.code !== 0 ? 2 : 0,
          lines: [...openRes.lines, ...pendingRes.lines],
        };
      },
    },
    {
      id: 'backlog-touch',
      title: '開工印待辦（F6）',
      exec: async () => (runners.backlogTouch || runBacklog)({ settings, cwd, argv: baseArgv }),
    },
  ];

  if (!parsed.skipDownstream) {
    tasks.push({
      id: 'downstream-lag',
      title: '下游落後（開工手動跑）',
      exec: async () => (runners.downstreamLag || runDownstream)({ settings, platform, root: cwd }),
    });
  }

  if (parsed.change !== undefined) {
    tasks.push(
      {
        id: 'stale-text',
        title: '舊文字掃描（K5）',
        exec: async () => (runners.staleText || runStale)(baseArgv, { settings, cwd }),
      },
      {
        id: 'risk-tier',
        title: `合併前風險分級（D4｜變更 ${parsed.change}）`,
        exec: async () => (runners.riskTier || runRisk)(parsed.change, { settings, platform, git: gitIn(cwd) }),
      },
    );
  }

  if (!parsed.skipSeats) {
    tasks.push({
      id: 'seats',
      title: '參與 AI 座位體檢（F11、G1）',
      exec: async () => {
        const baseRes = await (runners.seats || checkSeats)(settings, { which, authFile, fsImpl });
        if (!parsed.probe) return baseRes;
        const probeRes = await (runners.probeSeats || probeSeats)(settings, {
          seatFilter: parsed.probe,
          cwd,
          which,
          authFile,
          fsImpl,
          spawnImpl,
          spawnSyncImpl,
          kill,
        });
        if (probeRes && (probeRes.cancelled || probeRes.code === 130 || probeRes.code === 143)) {
          return {
            code: probeRes.code,
            cancelled: true,
            cancelSignal: probeRes.cancelSignal || null,
            lines: [...baseRes.lines, ...probeRes.lines],
            seats: baseRes.seats,
            probes: probeRes.probes,
          };
        }
        return {
          code: baseRes.code !== 0 || probeRes.code !== 0 ? 2 : 0,
          lines: [...baseRes.lines, ...probeRes.lines],
          seats: baseRes.seats,
          probes: probeRes.probes,
        };
      },
    });
  }

  const modeLabel = parsed.change !== undefined ? `送審前模式（變更 ${parsed.change}）` : '開工前模式';
  const lines = [`開工／送審前體檢總表｜${modeLabel}｜共 ${tasks.length} 項（唯讀、只列不擋）`];
  let overallCode = 0;
  const sections = [];

  for (let i = 0; i < tasks.length; i += 1) {
    const t = tasks[i];
    lines.push('', `=== [${i + 1}/${tasks.length}] ${t.title} ===`);
    let res;
    try {
      res = await t.exec();
    } catch (e) {
      res = { code: 2, lines: [`${t.title}：未預期錯誤（${(e && e.message) || '不明'}）——算不出來。`] };
    }
    if (!res || typeof res.code !== 'number' || !Array.isArray(res.lines)) {
      res = { code: 2, lines: [`${t.title}：回傳格式不對——算不出來。`] };
    }
    lines.push(...res.lines);
    sections.push({ id: t.id, code: res.code, lines: res.lines });
    if (res.cancelled || res.code === 130 || res.code === 143) {
      overallCode = res.code;
      break;
    }
    if (res.code !== 0) overallCode = 2;
  }

  return { code: overallCode, lines, sections };
}

async function main() {
  let result;
  try {
    result = await run(process.argv.slice(2));
  } catch (e) {
    result = { code: 2, lines: [`體檢總表：沒預期到的錯誤（${(e && e.code) || (e && e.message) || '不明'}）——算不出來。`] };
  }
  process.exitCode = result.code;
  process.stdout.on('error', () => { process.exitCode = 2; });
  process.stdout.write(`${result.lines.join('\n')}\n`);
}

if (require.main === module) {
  void main();
}

module.exports = { run, parseArgs, checkOpenChanges, collectSeats, checkSeats, probeSeats, runProbeCommand, summarizeProbeFailure, extractCommandSpec, detectMissingScratchTreeModule, defaultWhich, USAGE };
