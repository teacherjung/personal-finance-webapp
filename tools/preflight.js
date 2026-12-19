#!/usr/bin/env node
// 開工與送審前體檢總表（規矩 D1、F6、K5、D4、F11、G1）：把開工前與送審前散在多支的唯讀檢查與 AI 座位體檢收成一鍵執行；只列不擋。
//
// 為什麼：開工前要跑 pending-rulings、backlog-touch、downstream-lag，送審前還要再跑 backlog-touch、stale-text、risk-tier，
// 多家 AI 協作時還要確認本機各家 CLI 執行檔（與隔離箱要用的專用登入檔）在不在。散成 5〜6 條指令時容易漏跑其中一條；
// 收成單一入口，不傳變更編號跑開工前項目、傳變更編號一併跑送審前項目，各支原本的獨立工具與判斷邏輯維持原樣不重複實作。
//
// 誠實劃界（規矩 K3）：
//   ①這支只是唯讀總表，不是合併閘；個別項目（待裁、待辦、下游落後、舊文字、風險分級）的守不到範圍見各支工具檔頭；
//   ②AI 座位體檢只看設定裡登記的啟動指令執行檔在不在（以及走 --agy-exec 時箱子專用登入檔是否為一般檔案；走 2026-12-17 拆掉的 --grok-exec 與 Grok 座位直接報「這個座位起不來」），
//     絕不讀取或印出憑證內容，也不發網路請求驗權杖有沒有過期，也不實際起任何一家 CLI：座位起不起得來，要到正式送審或掃描那一次才知道。
//
// 退出碼：0＝所有執行的項目都順利算完（含「0 筆命中」、C1 黃燈提醒、座位缺執行檔的提醒）／2＝參數不對，或任一子工具算不出來（如設定未填、平台問不到、基準版本找不到）。⚠️ 不是閘。
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ask, fileCommentStore } = require('./platform.js');
const { read: readSettings } = require('./settings-data.js');
const { run: runPending } = require('./pending-rulings.js');
const { run: runBacklog } = require('./backlog-touch.js');
const { run: runDownstream } = require('./downstream-lag.js');
const { run: runStale } = require('./stale-text.js');
const { run: runRisk, gitIn } = require('./risk-tier.js');
const { isScanOnlyReviewer, isRetiredSeat, lstatChain, agyPinnedBin, agyPinnedState, AGY_LOGIN_HOME_REL, AGY_TOKEN_REL } = require('./review-launch.js');
const { rolesOf, canonicalRole } = require('./gates/check-collab-fields.js');

const UNSET = '未設定';
const USAGE = '用法：node tools/preflight.js [<變更編號>] [--base <基準版本>] [--skip-downstream] [--skip-seats]';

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
    } else if (a.startsWith('--')) {
      return { error: `不認得的參數：${a}。${USAGE}` };
    } else if (out.change === undefined) {
      out.change = a;
    } else {
      return { error: `多給了一個參數：${a}。${USAGE}` };
    }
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

/**
 * 從 command 樣板擷取要檢查的 CLI 執行檔（保留明確路徑），以及是否走 --agy-exec 隔離箱。
 * 走 --grok-exec 的回 retiredExec：那個執行器 2026-12-17 隨 Grok 座位退役拆掉了，送審產生器當成不認得的參數；
 * 不照一般指令解析，免得把開頭的 node 報成「就緒」。
 */
function extractCommandSpec(command) {
  const text = String(command || '').trim();
  if (!text || text === UNSET) return { bin: null };
  if (/(?:^|[\s/\\])review-launch\.js(?:\s+[^\n]*?)?\s+--grok-exec(?=\s|$)/u.test(text)) {
    return { bin: null, retiredExec: '--grok-exec' };
  }
  if (/(?:^|[\s/\\])review-launch\.js(?:\s+[^\n]*?)?\s+--agy-exec(?=\s|$)/u.test(text)) {
    const ver = text.match(/\s--agy-version\s+(\d+\.\d+\.\d+)(?=\s|$)/u);
    return ver ? { bin: 'agy', usesAgyExec: true, agyVersion: ver[1] } : { bin: 'agy', usesAgyExec: true };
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
    if (!first || first.startsWith('-') || first.startsWith('{')) return { bin: null };
    return { bin: first };
  }
  return { bin: null };
}

/** 收集設定裡登記的 reviewers 與 scanner 座位清單。 */
function collectSeats(settings = {}) {
  const seats = new Map();
  const { usable } = rolesOf(settings);
  // 座位用正規化過的識別值當 key（canonicalRole，認不得的退回去頭尾空白）：識別值帶頭尾空白或大小寫不同時，掃描解析器認得是同一位，
  // 原字串當 key 會把同一位拆成兩個座位（套件 #149 掃描第 2 條）
  const seatKey = (v) => canonicalRole(v, usable) || v.trim();
  for (const r of Array.isArray(settings.reviewers) ? settings.reviewers : []) {
    if (!r || !filled(r.participant)) continue;
    const key = seatKey(r.participant);
    const shown = {
      source: filled(r.source) ? r.source : '未填來源',
      model: filled(r.strongest) ? r.strongest : '未填模型',
      effort: filled(r.maxEffort) ? r.maxEffort : '未填推理',
    };
    // 只做掃描的那一列（判準在 review-launch.js 的 isScanOnlyReviewer，只看那一列自己）：座位只收它自己的掃描指令。
    // 不跳過它：跳過的話，換掃描者或停掃之後這個座位會從體檢整個消失（理財 FIN-076）。
    // 兩種指令都沒填的列照舊列為「未填」。
    if (isScanOnlyReviewer(settings, r)) {
      seats.set(key, {
        participant: key,
        roles: ['掃描候選'],
        ...shown,
        commands: [r.scanCommand],
      });
      continue;
    }
    const roles = ['複審候選'];
    const commands = [r.command];
    // 這一列自己的掃描指令（--scanner 指名它時用的那一份）也收進體檢：掃描走隔離執行器（例如 --agy-exec）而複審不走的列，
    // 只看複審指令就查不到隔離執行器起的那一支執行檔與憑證（理財 FIN-063）。
    if (filled(r.scanCommand)) {
      roles.push('掃描候選');
      commands.push(r.scanCommand);
    }
    seats.set(key, {
      participant: key,
      roles,
      ...shown,
      commands,
    });
  }
  const sc = settings.scanner || {};
  // 停掃有兩種寫法（scanner.tool 或 scanner.participant 填「無」），兩種都不收預設掃描者的座位：
  // 只看 tool 的話，participant 填「無」時會多列一個叫「無」、啟動指令未填的座位
  if (sc && sc.tool !== '無' && filled(sc.participant) && sc.participant.trim() !== '無') {
    const key = seatKey(sc.participant);
    const existing = seats.get(key);
    if (existing) {
      existing.roles.push('掃描者');
      if (!existing.commands.includes(sc.command)) existing.commands.push(sc.command);
    } else {
      seats.set(key, {
        participant: key,
        roles: ['掃描者'],
        source: filled(sc.source) ? sc.source : '未填來源',
        model: filled(sc.strongest) ? sc.strongest : '未填模型',
        effort: filled(sc.maxEffort) ? sc.maxEffort : '未填推理',
        commands: [sc.command],
      });
    }
  }
  return seats;
}

/**
 * 檢查設定裡登記的 AI 座位（複審者名單 + 掃描者）在本機的 CLI 執行檔與隔離箱專用登入檔狀態。
 * 唯讀、只列不擋（退出碼永遠 0），絕不讀取或輸出憑證檔內容。
 */
function checkSeats(settings = {}, {
  which,
  env = process.env,
  homedir = os.homedir(),
  agyBin = null,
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
    const usesAgyExec = specs.some((s) => s.usesAgyExec);
    // Grok 座位本身退役：不管指令寫什麼，送審產生器指名它都會拒，這裡跟著判起不來（#162 掃描第 2 條）
    if (isRetiredSeat(seat.participant)) {
      lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：⚠️ Grok 座位 2026-12-16 起退役，送審產生器指名它複審或掃描都會被拒，這個座位起不來`);
      results.push({ participant: seat.participant, bin: null, binPath: null, authReady: null, ok: false });
      continue;
    }
    const retired = specs.find((s) => s.retiredExec);
    if (retired) {
      lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：⚠️ 啟動指令走已拆掉的 ${retired.retiredExec}（Grok 座位 2026-12-16 起退役），這個座位起不來`);
      results.push({ participant: seat.participant, bin: null, binPath: null, authReady: null, ok: false });
      continue;
    }
    if (!specs.length || specs.some((s) => !s.bin)) {
      lines.push(`  ・${seat.participant}（${seat.source}｜${seat.model}／${seat.effort}）：⚠️ 啟動指令未填或無法解析執行檔`);
      results.push({ participant: seat.participant, bin: null, binPath: null, authReady: null, ok: false });
      continue;
    }
    // agy 凍結副本跟執行器同一判準：從家目錄起逐層查，哪一層是符號連結都算沒有（連回會自己更新的那一份等於沒凍結）
    const agyAwareFixed = (bin, spec) => {
      if (spec.usesAgyExec && !agyBin) {
        if (!spec.agyVersion) return null;
        try { if (agyPinnedState(spec.agyVersion, homedir || os.homedir(), fsImpl) !== 'file') return null; } catch { return null; }
      } else if (spec.usesAgyExec) {
        try { if (!fsImpl.lstatSync(bin).isFile()) return null; } catch { return null; }
      }
      return defaultWhich(bin, { env, homedir, fsImpl });
    };
    const checkTargets = [];
    const seenTargetKeys = new Set();
    for (const s of specs) {
      // 隔離執行器起的是固定位置的執行檔（agy：指令帶的 --agy-version 那一版的凍結副本），不照 PATH 找
      const agyFixed = agyBin || (s.agyVersion ? agyPinnedBin(s.agyVersion, homedir || os.homedir()) : 'agy 凍結副本（指令沒帶 --agy-version 或不是「主.次.修」三段數字）');
      const fixedBin = s.usesAgyExec ? agyFixed : null;
      const key = fixedBin ? `fixed:${fixedBin}` : `std:${s.bin}`;
      if (seenTargetKeys.has(key)) continue;
      seenTargetKeys.add(key);
      checkTargets.push({
        label: fixedBin || s.bin,
        displayBin: s.bin,
        path: fixedBin ? agyAwareFixed(fixedBin, s) : resolveBin(s.bin),
      });
    }
    const missingBins = checkTargets.filter((r) => !r.path).map((r) => r.label);
    const allBinsOk = missingBins.length === 0;
    const bin = allBinsOk ? [...new Set(checkTargets.map((r) => r.displayBin))].join('、') : missingBins.join('、');
    const binPath = allBinsOk ? [...new Set(checkTargets.map((r) => r.path))].join('、') : null;
    let authReady = null;
    let authNote = '';
    if (usesAgyExec) {
      // 跟隔離執行器同一支查法（lstatChain）：從登入資料夾起逐層查，哪一層是連結都不算就緒
      let agyLogin = 'missing';
      try {
        agyLogin = lstatChain(agyLoginHome, AGY_TOKEN_REL, fsImpl);
      } catch {
        // 讀不到＝沒登入：維持「不在」
      }
      const agyLoginReady = agyLogin === 'file';
      authReady = agyLoginReady;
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
    results.push({ participant: seat.participant, bin, binPath: binPath || null, authReady, ok });
  }
  return { code: 0, lines, seats: results };
}

/**
 * 執行開工／送審前體檢總表（非同步回傳 Promise）。
 * 不帶變更編號＝開工前模式（待裁、待辦、下游落後、AI 座位）；帶變更編號＝送審前模式（加跑舊文字掃描與合併前風險分級）。
 * store：留言快取，轉給待裁清單（指令列給，見 platform.js 的 askAllComments）。
 */
async function run(argv = [], {
  settings = readSettings(),
  platform = { ask },
  cwd = process.cwd(),
  which,
  fsImpl,
  runners = {},
  store = null,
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
        const pendingRes = await (runners.pendingRulings || runPending)({ settings, platform, store });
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
      exec: async () => (runners.seats || checkSeats)(settings, { which, fsImpl }),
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
    if (res.code !== 0) overallCode = 2;
  }

  return { code: overallCode, lines, sections };
}

async function main() {
  let result;
  try {
    result = await run(process.argv.slice(2), { store: fileCommentStore() });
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

module.exports = { run, parseArgs, checkOpenChanges, collectSeats, checkSeats, extractCommandSpec, defaultWhich, USAGE };
