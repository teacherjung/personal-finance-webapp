// Antigravity（agy）掃描座位的設定考題。本人 2026-12-09 指示掃描全部改用 Antigravity 的 Gemini Neon 最高推理，
// 同日在套件 #141 選 a：先替 agy 做隔離箱、箱子用一份專用登入（套件 #141 留言 7554390476、7557009198）。
// 為什麼要釘：預設掃描指令要是改回直接起 agy、不經 --agy-exec，產生器與其他設定考題都照樣綠，隔離箱卻整個不見；
// --agy-version 改了卻沒記實測，箱子的放行範圍就對著沒量過的版本。
// 掃描指令在設定裡有兩份（那一列的 scanCommand、scanner.command）：釘隔離箱的幾題讀那一列的，預設那一份靠「逐字相同」那一句接上，
// 換掃描者之後這幾題照樣守著留下來的那一份（FIN-076，套件 #149）。
// 本檔不守的：隔離箱本身的行為（Seatbelt 規則、啟動前實打、輸出比對）由共用檔 tests/agy-box.test.js 守；
// agy 權限引擎在執行期是否照單次設定擋、網路搜尋——那些是實測與已登記的限制，
// 記在 settings.json 的 reviewers「Antigravity」列 verified／promptOnly，不是考題。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import reviewLaunch from '../tools/review-launch.js';
import preflight from '../tools/preflight.js';

const settings = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url), 'utf8'));
const row = settings.reviewers.find((r) => r.participant === 'Antigravity');
const scanCommand = settings.scanner.command;
const usable = settings.participants.map((p) => p.id);

/** 用正式的 substitute 與 splitCommandArgs 填好、拆好 Antigravity 那一列的掃描指令（跟 --scan --run 走的同一條路）。 */
function filledArgv() {
  const tokens = { model: 'gemini-4-neon-xhigh', effort: 'xhigh', scanTree: '/tmp/scan-tree', promptFile: '/tmp/scan/prompt.md', outFile: '/tmp/scan/output.log', change: '1', project: 'owner/repo' };
  return reviewLaunch.splitCommandArgs(reviewLaunch.substitute(row.scanCommand, tokens, '考題用的掃描指令').text, '考題用的掃描指令');
}

test('Antigravity 是預設掃描者：登記、來源字串、產生器解析；Claude、Grok 仍可指名', () => {
  assert.ok(row, 'settings.json 的 reviewers 缺 Antigravity 列');
  const who = settings.participants.find((p) => p.id === 'Antigravity');
  assert.ok(who && who.account === 'teacherjung', 'participants 要登記 Antigravity 與貼文帳號');
  assert.ok(settings.sources.some((s) => s.string === 'Antigravity CLI'), 'sources 要登記「Antigravity CLI」，掃描標頭的來源字串才認得');
  assert.equal(row.source, 'Antigravity CLI');
  assert.deepEqual(reviewLaunch.templateProblems(settings), []);

  // FIN-064 單次（本人 2026-12-13 選 a）：預設掃描者暫時登記 Gemini 起一次正式掃描，掃完撤回這一顆、改回 Antigravity。
  assert.equal(reviewLaunch.resolveScannerSpec(settings, undefined, usable).scanner, 'Gemini');
  assert.equal(scanCommand, settings.reviewers.find((r) => r.participant === 'Gemini').scanCommand, '暫時登記的預設掃描指令要跟 Gemini 列的 scanCommand 逐字相同');
  {
    const spec = reviewLaunch.resolveScannerSpec(settings, 'Antigravity', usable);
    assert.equal(spec.scanner, 'Antigravity');
    assert.equal(spec.origin, 'reviewers', '預設掃描者暫時是 Gemini，指名 Antigravity 用那一列自己的掃描指令');
    assert.equal(spec.strongest, 'gemini-4-neon-xhigh');
    // gemini-4-neon-xhigh 配 --effort max 時 agy 直接報錯退出（2026-12-07 實測），所以最高推理登記 xhigh
    assert.equal(spec.maxEffort, 'xhigh');
    assert.equal(spec.command, row.scanCommand);
  }

  const claude = reviewLaunch.resolveScannerSpec(settings, 'Claude', usable);
  assert.equal(claude.origin, 'reviewers');
  assert.match(claude.command, /^cd \{scanTree\} && claude -p /u, '--scanner Claude 照舊走 Claude CLI 的唯讀掃描');
  const grok = reviewLaunch.resolveScannerSpec(settings, 'Grok', usable);
  assert.equal(grok.origin, 'reviewers');
  assert.match(grok.command, /--grok-exec --mode scan /u, '--scanner Grok 照舊走 Grok 的隔離掃描入口');
});

test('Antigravity 掃描指令：經 --agy-exec 隔離箱起；填好、拆好之後執行器的參數解析收得下', () => {
  const argv = filledArgv();
  assert.deepEqual(argv.slice(0, 3), ['node', 'tools/review-launch.js', '--agy-exec'], '預設掃描指令要經 --agy-exec 隔離箱');
  const parsed = reviewLaunch.parseAgyExecArgs(argv.slice(3));
  assert.equal(parsed.error, undefined, parsed.error);
  assert.equal(parsed.mode, 'scan');
  assert.equal(parsed.cwd, '/tmp/scan-tree');
  assert.equal(parsed.model, 'gemini-4-neon-xhigh');
  assert.equal(parsed.effort, 'xhigh');
  // 直接起 agy、或在指令列帶權限設定與跳過權限的旗標，都會繞過箱子
  assert.doesNotMatch(row.scanCommand, /(?:^|[\s;&|(])agy(?:\s|$)|--settings|--dangerously-skip-permissions|--sandbox|--add-dir/u);
});

test('--agy-version 跟 Antigravity 列 verified 記的實測版本一致', () => {
  const { agyVersion } = reviewLaunch.parseAgyExecArgs(filledArgv().slice(3));
  assert.match(agyVersion, /^\d+\.\d+\.\d+$/u);
  assert.ok(row.verified.includes(`agy ${agyVersion}（`), '改了 --agy-version，就要在 Antigravity 列的 verified 記下那一版的實測');
});

test('Antigravity 正式複審：複審指令刻意未設定，送審產生器開樹、問平台之前就拒絕', () => {
  assert.equal(row.command, '未設定', '本人只授權掃描：複審指令留「未設定」，要改成可複審得先有本人的指示');
  assert.equal(reviewLaunch.isScanOnlyReviewer(settings, row), true);
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-review-refuse-'));
  try {
    const asked = [];
    assert.throws(
      () => reviewLaunch.launch('1', 'Antigravity', { settings, dir, platform: { ask: (op) => { asked.push(op); throw new Error('不該問平台'); } } }),
      (e) => e instanceof reviewLaunch.LaunchError && /只登記為掃描者/u.test(e.message),
    );
    assert.deepEqual(asked, [], '拒絕要在問平台之前');
    assert.deepEqual(readdirSync(dir), [], '拒絕要在開任何樹、寫任何檔之前');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('開工體檢用本專案的真設定：Antigravity 座位認得隔離箱、查專用登入，點火只跑掃描那一份並通過收件核驗', async () => {
  const { checkSeats, probeSeats } = preflight;
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'agy-preflight-home-')));
  try {
    const agyBin = path.join(home, reviewLaunch.AGY_BIN_REL);
    const loginFile = path.join(home, reviewLaunch.AGY_LOGIN_HOME_REL, reviewLaunch.AGY_TOKEN_REL);
    mkdirSync(path.dirname(agyBin), { recursive: true });
    writeFileSync(agyBin, '#!/bin/sh\nexit 9\n', { mode: 0o755 });
    const seatOf = (res) => res.seats.find((x) => x.participant === 'Antigravity');
    const opts = { env: { PATH: '/usr/bin:/bin' }, homedir: home };
    // 登入還沒做：體檢要點名缺的是箱子專用登入
    const before = checkSeats(settings, opts);
    assert.equal(seatOf(before).ok, false);
    assert.match(before.lines.join('\n'), /Antigravity[^\n]*找不到 Antigravity 箱子專用登入/u);
    mkdirSync(path.dirname(loginFile), { recursive: true });
    writeFileSync(loginFile, 'synthetic', { mode: 0o600 });
    const after = checkSeats(settings, opts);
    assert.equal(seatOf(after).ok, true);
    assert.equal(seatOf(after).binPath, agyBin, '查的是隔離執行器會起的那一支 agy');
    assert.match(after.lines.join('\n'), /Antigravity[^\n]*箱子專用登入就緒/u);

    const ran = [];
    const res = await probeSeats(settings, {
      ...opts,
      seatFilter: 'Antigravity',
      spawnSyncImpl: (_bin, args) => {
        const cmd = args[1];
        ran.push(cmd);
        const outFile = /--out\s+(\S+)/u.exec(cmd)[1];
        const promptFile = /--prompt-file\s+(\S+)/u.exec(cmd)[1];
        // 假的執行器：照點火提示原樣輸出（提示第一行是說明，第二行起是要原樣輸出的內容）
        writeFileSync(outFile, readFileSync(promptFile, 'utf8').split('\n').slice(1).join('\n'));
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(ran.length, 1, '只跑掃描那一份，不先跑複審');
    assert.match(ran[0], /^node tools\/review-launch\.js --agy-exec --mode scan /u);
    assert.equal(res.probes[0].ok, true, res.lines.join('\n'));
    assert.match(res.lines.join('\n'), /Antigravity[^\n]*🟢 點火通過[^\n]*prepareScan/u);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('換預設掃描者、停掃之後（記憶體裡改真設定、不寫檔）：Antigravity 照樣是只做掃描、設定檢查沒有問題；換掃描者後指名它解出來的跟換之前預設那一份相同，停掃後照舊拒絕（FIN-076）', () => {
  // FIN-064 單次（本人 2026-12-13 選 a）：預設掃描者暫時登記 Gemini 起一次正式掃描，掃完撤回這一顆、改回 Antigravity。
  const before = reviewLaunch.resolveScannerSpec(settings, 'Antigravity', usable);
  const claude = settings.reviewers.find((r) => r.participant === 'Claude');
  assert.ok(claude, '換掃描者要用 Claude 那一列');
  const switched = {
    ...settings,
    scanner: { ...settings.scanner, participant: 'Claude', tool: 'Claude CLI', source: claude.source, strongest: claude.strongest, maxEffort: claude.maxEffort, command: claude.scanCommand },
  };
  assert.equal(reviewLaunch.resolveScannerSpec(switched, undefined, usable).scanner, 'Claude', '前提：不帶 --scanner 解出來的已換成 Claude');
  assert.equal(reviewLaunch.isScanOnlyReviewer(switched, row), true);
  assert.deepEqual(reviewLaunch.templateProblems(switched), []);
  const named = reviewLaunch.resolveScannerSpec(switched, 'Antigravity', usable);
  for (const k of ['command', 'strongest', 'maxEffort', 'source']) {
    assert.equal(named[k], before[k], `換掃描者後 --scanner Antigravity 的 ${k} 要跟換之前預設那一份相同`);
  }
  // 兩種停掃寫法（scanner.tool 或 scanner.participant 填「無」）：指名 Antigravity 都拒絕（套件 #149 r1 R1）
  const stopForms = {
    'tool 填「無」': { ...settings.scanner, tool: '無' },
    'participant 填「無」': { participant: '無', tool: '未設定', strongest: '未設定', maxEffort: '未設定', source: '未設定', command: '未設定' },
  };
  for (const [form, scanner] of Object.entries(stopForms)) {
    const stopped = { ...settings, scanner };
    assert.equal(reviewLaunch.isScanOnlyReviewer(stopped, row), true, form);
    assert.deepEqual(reviewLaunch.templateProblems(stopped), [], form);
    assert.throws(() => reviewLaunch.resolveScannerSpec(stopped, 'Antigravity', usable), /本專案沒有設定掃描者/u, `停掃（${form}）後指名 Antigravity 照舊拒絕`);
  }
});
