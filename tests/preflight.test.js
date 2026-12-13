// 守開工與送審前體檢總表（tools/preflight.js）：
//   ①參數解析：不給編號＝開工前模式（待裁、待辦、下游落後、AI 座位 4 項）；給編號＝送審前模式（加跑舊文字掃描與風險分級共 6 項）；
//     支援 --base、--skip-downstream、--skip-seats；不認得的旗標或多給位置參數＝退 2；
//   ②總退出碼：全部子項目退 0 才退 0；任一子項目退非 0（或拋錯）時總退出碼為 2，但後續子項目仍照常跑完印出；
//   ③AI 座位體檢（checkSeats）：從 reviewers 與 scanner 收集座位、辨識一般指令與 --grok-exec 沙盒指令；
//     只驗執行檔與 Grok 盒外 auth.json 一般檔案存在（連結檔不算），絕不讀取或輸出 auth.json 裡的私密內容；
//   ④真的跑一遍指令（空白設定的複本）：設定未填時退 2；
//   ⑤真 CLI 長輸出經管線與普通檔案 fd 逐位元組一致（避免超過 64 KiB 管線緩衝未排空即截斷尾段），且 EPIPE 退 2；
//   ⑥C1 開啟支數提醒與 AI 座位十秒點火試跑（probeSeats / --probe）；
//   ⑦執行期歸類空白點火樹內缺失 Node 入口腳本（封閉文法＋固定白燈無回顯＋非純數字自由欄位已辨識失敗掃描）。
//     誠實劃界（本分類器與本檔考題擋不住的範圍）：
//     (1) 退 1、stdout 與輸出檔皆空、且 stderr 與真 Node 入口缺檔簽章逐字相同的程序（偽造或逐字轉送）分不出來；
//     (2) 被掃描的非純數字自由欄位只擋已列入 RECOGNIZED_PROBE_FAILURE_RULES 的字樣；
//     (3) 目標路徑文字不參與真失敗規則掃描，只驗位置位於封存樹根內與磁碟不存在。
//   ⑧收尾時 kill 回 EPERM 只算這一刻不明（runProbeCommand；套件 #147 的 Fable 代裁）：期限內再探到 ESRCH 才收、到期限仍 EPERM 拒收、
//     EPERM 以外的錯誤不等滿期限就拒收、送訊號回 EPERM 不當場記失敗；探到 EPERM 的那一組不送訊號，同時另一組活著的照送。
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gitEnv } = require('../tools/git-env.js');
const { collectSeats, run, parseArgs, checkOpenChanges, checkSeats, probeSeats, runProbeCommand, summarizeProbeFailure, extractCommandSpec, detectMissingScratchTreeModule, defaultWhich } = require('../tools/preflight.js');
const { runInCopy, unfilled } = require('./helpers/kit-copy.js');

test('① parseArgs 與 extractCommandSpec：合法參數與壞參數分類', async () => {
  assert.deepEqual(parseArgs([]), { change: undefined, base: undefined, skipDownstream: false, skipSeats: false });
  assert.deepEqual(parseArgs(['115', '--base', 'origin/main', '--skip-downstream', '--skip-seats']), {
    change: '115',
    base: 'origin/main',
    skipDownstream: true,
    skipSeats: true,
  });
  assert.deepEqual(parseArgs(['--probe']), { change: undefined, base: undefined, skipDownstream: false, skipSeats: false, probe: '*' });
  assert.deepEqual(parseArgs(['--probe', 'Codex']), { change: undefined, base: undefined, skipDownstream: false, skipSeats: false, probe: 'Codex' });
  assert.deepEqual(parseArgs(['134', '--probe=Grok']), { change: '134', base: undefined, skipDownstream: false, skipSeats: false, probe: 'Grok' });
  for (const bad of [['--base'], ['--base', '--skip-seats'], ['--unknown'], ['1', '2'], ['--probe='], ['--probe', '--skip-seats']]) {
    assert.ok(parseArgs(bad).error, `應拒收壞參數：${bad.join(' ')}`);
    assert.equal((await run(bad)).code, 2);
  }
  assert.deepEqual(extractCommandSpec('codex exec --cd {reviewTree}'), { bin: 'codex', usesGrokExec: false });
  assert.deepEqual(extractCommandSpec('cd {reviewTree} && claude -p --model {model}'), { bin: 'claude', usesGrokExec: false });
  assert.deepEqual(extractCommandSpec('cd {scanTree} && GEMINI_EFFORT={effort} gemini -p -m {model}'), { bin: 'gemini', usesGrokExec: false });
  assert.deepEqual(extractCommandSpec('/custom/dir/gemini -p'), { bin: '/custom/dir/gemini', usesGrokExec: false });
  assert.deepEqual(extractCommandSpec('cd {reviewTree}'), { bin: null, usesGrokExec: false });
  assert.deepEqual(extractCommandSpec('node tools/review-launch.js --grok-exec --mode scan --cwd {scanTree}'), { bin: 'grok', usesGrokExec: true });
  assert.deepEqual(extractCommandSpec('未設定'), { bin: null, usesGrokExec: false });
});

test('② 開工前模式（4 項）與送審前模式（6 項）：串接各子工具，任一項非 0 時總退出碼為 2 但其餘照跑', async () => {
  const called = [];
  const fakeRunners = (failId = null) => ({
    pendingRulings: () => { called.push('pending'); return { code: failId === 'pending' ? 2 : 0, lines: ['pending-line'] }; },
    backlogTouch: ({ argv }) => { called.push(`backlog:${argv.join(' ')}`); return { code: 0, lines: ['backlog-line'] }; },
    downstreamLag: () => { called.push('downstream'); return { code: failId === 'downstream' ? 2 : 0, lines: ['downstream-line'] }; },
    staleText: (argv) => { called.push(`stale:${argv.join(' ')}`); return { code: 0, lines: ['stale-line'] }; },
    riskTier: (id) => { called.push(`risk:${id}`); return { code: 0, lines: [`risk-line-${id}`] }; },
    seats: () => { called.push('seats'); return { code: 0, lines: ['seats-line'] }; },
  });

  // (a) 開工前模式：跑 4 項
  const preWork = await run(['--base', 'HEAD~1'], { runners: fakeRunners() });
  assert.equal(preWork.code, 0);
  assert.deepEqual(called, ['pending', 'backlog:--base HEAD~1', 'downstream', 'seats']);
  assert.match(preWork.lines.join('\n'), /開工前模式｜共 4 項/u);

  // (b) 送審前模式：跑 6 項
  called.length = 0;
  const preReview = await run(['115', '--base', 'HEAD~1'], { runners: fakeRunners() });
  assert.equal(preReview.code, 0);
  assert.deepEqual(called, ['pending', 'backlog:--base HEAD~1', 'downstream', 'stale:--base HEAD~1', 'risk:115', 'seats']);
  assert.match(preReview.lines.join('\n'), /送審前模式（變更 115）｜共 6 項/u);

  // (c) 中途有子工具退 2 時，後面子工具仍照跑，且總退出碼為 2
  called.length = 0;
  const partialFail = await run(['--skip-seats'], { runners: fakeRunners('pending') });
  assert.equal(partialFail.code, 2);
  assert.deepEqual(called, ['pending', 'backlog:', 'downstream']);

  // (d) 中途有子工具拋錯時，該節記為退 2、總退出碼為 2，且後面子工具仍照跑（r4 Finding 1）
  called.length = 0;
  const thrownRun = await run(['--skip-seats'], {
    runners: {
      ...fakeRunners(),
      pendingRulings: () => { called.push('pending-throw'); throw new Error('子工具炸了'); },
    },
  });
  assert.equal(thrownRun.code, 2);
  assert.equal(thrownRun.sections[0].code, 2);
  assert.match(thrownRun.lines.join('\n'), /未預期錯誤（子工具炸了）——算不出來/u);
  assert.deepEqual(called, ['pending-throw', 'backlog:', 'downstream']);

  // (e) 中途有子工具回傳壞形狀時，該節記為退 2、總退出碼為 2，且後面子工具仍照跑
  called.length = 0;
  const badShapeRun = await run(['--skip-seats'], {
    runners: {
      ...fakeRunners(),
      pendingRulings: () => { called.push('pending-null'); return null; },
    },
  });
  assert.equal(badShapeRun.code, 2);
  assert.equal(badShapeRun.sections[0].code, 2);
  assert.match(badShapeRun.lines.join('\n'), /回傳格式不對——算不出來/u);
  assert.deepEqual(called, ['pending-null', 'backlog:', 'downstream']);
});

test('③ checkSeats 與 defaultWhich：AI 座位體檢、保留明確路徑、同人雙角色命令聯集，且盒外憑證只 lstatSync 絕不讀取或輸出內容', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ack-preflight-test-'));
  try {
    const binDir = path.join(tmp, 'bin');
    fs.mkdirSync(binDir);
    for (const name of ['claude', 'codex', 'gemini', 'grok']) {
      const p = path.join(binDir, name);
      fs.writeFileSync(p, '#!/bin/sh\n', { mode: 0o755 });
    }
    assert.equal(defaultWhich('codex', { env: { PATH: binDir }, homedir: tmp }), path.join(binDir, 'codex'));
    assert.equal(defaultWhich('no-such-cli', { env: { PATH: binDir }, homedir: tmp }), null);
    assert.equal(defaultWhich(path.join(tmp, 'no-such-dir', 'gemini'), { env: { PATH: binDir }, homedir: tmp }), null, '帶明確路徑時只查該路徑，不拿 PATH 同名檔冒充');

    // 後備目錄搜尋：以 fsImpl 替身完全隔離本機真實安裝，驗四個後備目錄於 PATH 缺項時皆可命中且維持既有優先順序
    const makeFakeFs = (presentPaths) => {
      const present = new Set(presentPaths);
      return {
        constants: fs.constants,
        statSync: (p) => {
          if (present.has(p)) return { isFile: () => true };
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        },
        accessSync: (p) => {
          if (!present.has(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        },
      };
    };
    const fallbackDirs = [
      '/opt/homebrew/bin',
      '/usr/local/bin',
      path.join(tmp, '.local', 'bin'),
      path.join(tmp, '.grok', 'bin'),
    ];
    for (const fallbackDir of fallbackDirs) {
      const targetBin = path.join(fallbackDir, 'grok');
      assert.equal(
        defaultWhich('grok', { env: { PATH: '' }, homedir: tmp, fsImpl: makeFakeFs([targetBin]) }),
        targetBin,
        `PATH 缺項且僅 ${fallbackDir} 有候選時須命中該後備目錄；查 tools/preflight.js buildSearchDirs，重跑 node --test tests/preflight.test.js`,
      );
    }
    const usrLocalGrok = path.join('/usr/local/bin', 'grok');
    const homeGrok = path.join(tmp, '.grok', 'bin', 'grok');
    const pathGrok = path.join(binDir, 'grok');
    assert.equal(
      defaultWhich('grok', { env: { PATH: '' }, homedir: tmp, fsImpl: makeFakeFs([usrLocalGrok, homeGrok]) }),
      usrLocalGrok,
      '較早後備目錄（/usr/local/bin）已有候選時應優先命中，不可被 ~/.grok/bin 蓋過；查 tools/preflight.js buildSearchDirs，重跑 node --test tests/preflight.test.js',
    );
    assert.equal(
      defaultWhich('grok', { env: { PATH: binDir }, homedir: tmp, fsImpl: makeFakeFs([pathGrok, usrLocalGrok, homeGrok]) }),
      pathGrok,
      'env.PATH 內候選應優先於所有後備目錄；查 tools/preflight.js buildSearchDirs，重跑 node --test tests/preflight.test.js',
    );

    const secretMarker = 'SUPER-SECRET-GROK-BEARER-DO-NOT-READ';
    const grokDir = path.join(tmp, '.grok');
    const grokBinDir = path.join(grokDir, 'bin');
    fs.mkdirSync(grokBinDir, { recursive: true });
    const grokFixedBin = path.join(grokBinDir, 'grok');
    fs.writeFileSync(grokFixedBin, '#!/bin/sh\n', { mode: 0o755 });
    const authFile = path.join(grokDir, 'auth.json');
    fs.writeFileSync(authFile, JSON.stringify({ key: secretMarker }), { mode: 0o600 });

    let lstatCalls = 0;
    let readCalls = 0;
    const denyRead = (target) => {
      if (String(target) === authFile) readCalls += 1;
      throw new Error(`禁止讀取憑證檔內容：${target}`);
    };
    const spyFs = {
      ...fs,
      lstatSync: (p, ...rest) => {
        if (String(p) === authFile) lstatCalls += 1;
        return fs.lstatSync(p, ...rest);
      },
      readFileSync: denyRead,
      readFile: denyRead,
      openSync: denyRead,
      open: denyRead,
      createReadStream: denyRead,
    };

    const settings = {
      defaultDivision: { implementer: 'Gemini', reviewer: 'Codex' },
      reviewers: [
        { participant: 'Claude', source: 'Claude Code', strongest: 'claude-opus-4-7', maxEffort: 'xhigh', command: 'claude -p' },
        { participant: 'Codex', source: 'Codex CLI', strongest: 'gpt-5.4', maxEffort: 'xhigh', command: 'codex exec' },
        { participant: 'Gemini', source: 'Gemini CLI', strongest: 'gemini-3.1-pro-preview', maxEffort: 'high', command: 'gemini -p' },
        { participant: 'Grok', source: 'Grok CLI', strongest: 'grok-4.7', maxEffort: 'xhigh', command: 'node tools/review-launch.js --grok-exec --mode review' },
      ],
      scanner: {
        participant: 'Grok',
        tool: 'Grok CLI',
        source: 'Grok CLI',
        strongest: 'grok-4.7',
        maxEffort: 'xhigh',
        command: 'node tools/review-launch.js --grok-exec --mode scan',
      },
    };

    const okRes = checkSeats(settings, {
      which: (b) => defaultWhich(b, { env: { PATH: binDir }, homedir: tmp, fsImpl: spyFs }),
      authFile,
      fsImpl: spyFs,
    });
    assert.equal(okRes.code, 0);
    assert.equal(okRes.seats.length, 4);
    assert.ok(okRes.seats.every((s) => s.ok), '各家 CLI 與 Grok auth.json 皆就緒');
    assert.equal(okRes.seats.find((s) => s.participant === 'Grok').binPath, grokFixedBin, '--grok-exec 座位對應 ~/.grok/bin/grok 固定執行檔');
    assert.ok(lstatCalls > 0, '有執行 lstatSync 檢查狀態');
    assert.equal(readCalls, 0, '絕不呼叫任何檔案讀取 API 讀取 auth.json 內容');
    assert.equal(okRes.lines.join('\n').includes(secretMarker), false, '絕不可讀取或印出 auth.json 內的憑證內容');

    // --grok-exec 座位固定走 ~/.grok/bin/grok：即使 PATH 有同名 grok，固定執行檔缺席仍必須報未就緒（r2 Finding 1）
    const missingFixedGrokBinRes = checkSeats(settings, {
      which: (b) => defaultWhich(b, { env: { PATH: binDir }, homedir: tmp }),
      authFile,
      grokBin: path.join(tmp, 'missing-grok-home', '.grok', 'bin', 'grok'),
    });
    const missingFixedGrokSeat = missingFixedGrokBinRes.seats.find((s) => s.participant === 'Grok');
    assert.equal(missingFixedGrokSeat.binPath, null, '~/.grok/bin/grok 不存在時不可被 PATH 同名 grok 假綠');
    assert.equal(missingFixedGrokSeat.ok, false);

    // 指定了不存在的絕對路徑時，即使 PATH 有同名 gemini 也必須報未就緒（Finding 2）
    const badPathRes = checkSeats({
      ...settings,
      reviewers: [
        { participant: 'Gemini', source: 'Gemini CLI', strongest: 'gemini-3.1-pro-preview', maxEffort: 'high', command: `${path.join(tmp, 'no-such-dir', 'gemini')} -p` },
      ],
      scanner: { tool: '無' },
    }, {
      which: (b) => defaultWhich(b, { env: { PATH: binDir }, homedir: tmp }),
      authFile,
    });
    assert.equal(badPathRes.seats[0].ok, false, '明確路徑不存在時不可因 PATH 同名執行檔而報就緒');

    // 同一參與者複審用一般指令（grok -p）、掃描用 --grok-exec 時，仍必須檢查盒外憑證檔（Finding 3）
    const splitRoleRes = checkSeats({
      defaultDivision: { implementer: 'Gemini', reviewer: 'Grok' },
      reviewers: [
        { participant: 'Grok', source: 'Grok CLI', strongest: 'grok-4.7', maxEffort: 'xhigh', command: 'grok -p' },
      ],
      scanner: {
        participant: 'Grok',
        tool: 'Grok CLI',
        source: 'Grok CLI',
        strongest: 'grok-4.7',
        maxEffort: 'xhigh',
        command: 'node tools/review-launch.js --grok-exec --mode scan',
      },
    }, {
      which: (b) => defaultWhich(b, { env: { PATH: binDir }, homedir: tmp }),
      authFile: path.join(tmp, 'missing-auth.json'),
    });
    assert.equal(splitRoleRes.seats[0].usesGrokExec, true, '同名座位其中一角走 --grok-exec 時必須驗憑證檔');
    assert.equal(splitRoleRes.seats[0].authReady, false);
    assert.equal(splitRoleRes.seats[0].ok, false);

    // 掃描指令寫在這一列自己的 scanCommand、預設掃描者是別人或停掃時，也要驗盒外憑證檔（理財 FIN-063：只看各列的複審指令會漏掉這一份）
    for (const scanner of [{ participant: 'Claude', tool: 'Claude CLI', source: 'Claude CLI', strongest: 'opus', maxEffort: 'max', command: 'claude -p' }, { tool: '無' }]) {
      const ownScanRes = checkSeats({
        defaultDivision: { implementer: 'Gemini', reviewer: 'Grok' },
        reviewers: [
          { participant: 'Grok', source: 'Grok CLI', strongest: 'grok-4.7', maxEffort: 'xhigh', command: 'grok -p', scanCommand: 'node tools/review-launch.js --grok-exec --mode scan' },
        ],
        scanner,
      }, {
        which: (b) => defaultWhich(b, { env: { PATH: binDir }, homedir: tmp }),
        homedir: tmp,
        authFile: path.join(tmp, 'missing-auth.json'),
      });
      const ownScanSeat = ownScanRes.seats.find((s) => s.participant === 'Grok');
      assert.equal(ownScanSeat.usesGrokExec, true, `這一列自己的掃描指令走 --grok-exec 時必須驗憑證檔（掃描者：${scanner.participant || '停掃'}）`);
      assert.equal(ownScanSeat.authReady, false);
      assert.equal(ownScanSeat.ok, false);
    }

    // 符號連結的 auth.json 不算一般檔案
    const linkAuth = path.join(tmp, 'link-auth.json');
    fs.symlinkSync(authFile, linkAuth);
    const linkRes = checkSeats(settings, {
      which: (b) => defaultWhich(b, { env: { PATH: binDir }, homedir: tmp }),
      authFile: linkAuth,
    });
    const grokSeat = linkRes.seats.find((s) => s.participant === 'Grok');
    assert.equal(grokSeat.authReady, false);
    assert.equal(grokSeat.ok, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('③-2 collectSeats：各列自己的 scanCommand 也收進體檢與點火（理財 FIN-063），跟預設掃描者那一份相同時只點火一次；識別值帶頭尾空白或大小寫不同照樣是同一個座位', () => {
  const grokScan = 'node tools/review-launch.js --grok-exec --mode scan --cwd {scanTree} --model {model} --reasoning-effort {effort} --prompt-file {promptFile} --out {outFile}';
  const grok = { participant: 'Grok', source: 'Grok CLI', strongest: 'grok-4.7', maxEffort: 'xhigh', command: 'node {reviewTree}/scripts/grok-review.js --model {model} --effort {effort}', scanCommand: grokScan };
  const claude = { participant: 'Claude', source: 'Claude CLI', strongest: 'opus', maxEffort: 'max', command: 'cd {reviewTree} && claude -p x --model {model} --effort {effort}' };
  const claudeScanner = { participant: 'Claude', tool: 'Claude CLI', source: 'Claude CLI', strongest: 'opus', maxEffort: 'max', command: 'cd {scanTree} && claude -p x --model {model} --effort {effort}' };
  const grokScanner = { participant: 'Grok', tool: 'Grok CLI', source: 'Grok CLI', strongest: 'grok-4.7', maxEffort: 'xhigh', command: grokScan };
  const specsOf = (scanner) => collectSeats({ reviewers: [grok, claude], scanner }).get('Grok').probeSpecs.map((p) => [p.mode, p.command, p.model]);
  // 預設掃描者是別人、或停掃：這一列自己的掃描指令照樣收進來
  for (const scanner of [claudeScanner, { tool: '無' }]) {
    assert.deepEqual(specsOf(scanner), [['review', grok.command, 'grok-4.7'], ['scan', grokScan, 'grok-4.7']], `掃描者：${scanner.participant || '停掃'}`);
    assert.deepEqual(collectSeats({ reviewers: [grok, claude], scanner }).get('Grok').commands, [grok.command, grokScan]);
  }
  // 沒填 scanCommand 的列只有複審那一份
  assert.deepEqual(collectSeats({ reviewers: [claude], scanner: { tool: '無' } }).get('Claude').probeSpecs.map((p) => p.mode), ['review']);
  // 預設掃描者就是這一列、兩份同指令同模型同推理：點火只跑一次掃描
  assert.deepEqual(specsOf(grokScanner), [['review', grok.command, 'grok-4.7'], ['scan', grokScan, 'grok-4.7']]);
  // 兩份不一樣（scanner 那一份換了模型）：兩份都點火
  assert.deepEqual(specsOf({ ...grokScanner, strongest: 'grok-4.8' }), [['review', grok.command, 'grok-4.7'], ['scan', grokScan, 'grok-4.7'], ['scan', grokScan, 'grok-4.8']]);
  // 只差推理、或只差來源字串，也是兩份都點火：來源字串會進點火提示與收件核驗，驗過列內那一份不代表預設那一份（套件 #149 r1 R2、R4）
  const scanSpecsOf = (scanner) => collectSeats({ reviewers: [grok, claude], scanner }).get('Grok').probeSpecs.filter((p) => p.mode === 'scan').map((p) => [p.effort, p.source]);
  assert.deepEqual(scanSpecsOf({ ...grokScanner, maxEffort: 'high' }), [['xhigh', 'Grok CLI'], ['high', 'Grok CLI']]);
  assert.deepEqual(scanSpecsOf({ ...grokScanner, source: 'Grok CLI｜typo' }), [['xhigh', 'Grok CLI'], ['xhigh', 'Grok CLI｜typo']]);
  assert.deepEqual(scanSpecsOf(grokScanner), [['xhigh', 'Grok CLI']], '指令、模型、推理、來源字串都相同：只點火一次');
  // 識別值帶頭尾空白或大小寫不同：掃描解析器認得是同一位，座位也只有一個、key 是登記的識別值（套件 #149 掃描第 2 條）
  const participants = [{ id: 'Grok' }, { id: 'Claude' }];
  for (const [label, reviewers, scanner, withParticipants] of [
    ['預設掃描者帶頭尾空白', [grok, claude], { ...grokScanner, participant: ' Grok ' }, true],
    ['預設掃描者大小寫不同', [grok, claude], { ...grokScanner, participant: 'grok' }, true],
    ['那一列帶頭尾空白', [{ ...grok, participant: ' Grok ' }, claude], grokScanner, true],
    // 設定裡沒有參與者名單（認不得任何識別值）：退回去頭尾空白之後比
    ['沒有參與者名單、預設掃描者帶頭尾空白', [grok, claude], { ...grokScanner, participant: ' Grok ' }, false],
  ]) {
    const seats = collectSeats(withParticipants ? { participants, reviewers, scanner } : { reviewers, scanner });
    assert.deepEqual([...seats.keys()], ['Grok', 'Claude'], label);
    assert.equal(seats.get('Grok').participant, 'Grok', label);
    assert.deepEqual(seats.get('Grok').roles, ['複審候選', '掃描候選', '掃描者'], label);
    assert.deepEqual(seats.get('Grok').probeSpecs.map((p) => p.mode), ['review', 'scan'], `${label}：兩份掃描指令相同，只點火一次`);
  }
});

test('④ 真的跑一遍指令（空白設定的複本）：設定未填，退 2', () => {
  assert.equal(runInCopy('tools/preflight.js', ['--skip-downstream', '--skip-seats']).status, 2);
});

test('⑤ 真 CLI 長輸出經管線與普通檔案 fd 逐位元組一致；成功退 0、管線寫入錯誤（EPIPE）退 2', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-pipe-'));
  try {
    const kitRoot = path.join(__dirname, '..');
    fs.cpSync(path.join(kitRoot, 'tools'), path.join(dir, 'tools'), { recursive: true });
    fs.copyFileSync(path.join(kitRoot, 'rules.json'), path.join(dir, 'rules.json'));
    const env = gitEnv();
    delete env.NODE_TEST_CONTEXT;
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, env });
    spawnSync('git', ['config', 'user.email', 't@e.st'], { cwd: dir, env });
    spawnSync('git', ['config', 'user.name', 'T'], { cwd: dir, env });
    fs.writeFileSync(path.join(dir, 'BACKLOG.md'), '# 待辦\n\n- 哨兵待辦項目（TAIL_BACKLOG_SENTINEL_9999）｜settings.json｜當動到設定時\n');
    spawnSync('git', ['add', 'BACKLOG.md', 'tools/preflight.js'], { cwd: dir, env });
    spawnSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir, env });
    spawnSync('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], { cwd: dir, env });

    const comments = Array.from({ length: 1200 }, (_, i) => ({
      id: String(100000 + i),
      author: 'ai-acct',
      createdAt: new Date(Date.UTC(2026, 8, 13, 0, Math.floor(i / 60), i % 60)).toISOString(),
      change: String((i % 20) + 1),
      body: `## ❓ 待裁（2026-09-13）：體檢總表長輸出管線完整性第 ${String(i + 1).padStart(4, '0')} 題（避免超過 64 KiB 管線緩衝未排空即 process.exit 截斷尾段）\n選項：甲／乙\n建議：甲`,
    }));
    fs.writeFileSync(path.join(dir, 'comments.json'), JSON.stringify(comments));
    fs.writeFileSync(path.join(dir, 'dump-comments.js'), "const fs = require('node:fs'); process.stdout.write(fs.readFileSync('comments.json'));\n");
    const baseSettings = unfilled();
    const settings = {
      ...baseSettings,
      owner: 'Boss',
      participants: [
        { role: '裁示者（人）', id: 'Boss', account: 'boss-acct' },
        { role: 'AI 甲', id: 'Alpha', account: 'ai-acct' },
      ],
      mainBranch: 'main',
      backlog: { file: 'BACKLOG.md', section: '# 待辦' },
      platform: {
        ...baseSettings.platform,
        name: 'Fake',
        project: 'fake/repo',
        clearEnv: [],
        operations: {
          ...baseSettings.platform.operations,
          allComments: [process.execPath, 'dump-comments.js'],
        },
      },
    };
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings));
    const cli = path.join(dir, 'tools/preflight.js');
    const cliArgs = ['--skip-downstream', '--skip-seats'];

    // 1. 普通檔案 fd 對照組
    const outFile = path.join(dir, 'out.txt');
    const fd = fs.openSync(outFile, 'w');
    let fileRes;
    try {
      fileRes = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: dir, env, stdio: ['ignore', fd, 'pipe'] });
    } finally {
      fs.closeSync(fd);
    }
    assert.equal(fileRes.status, 0, fileRes.stderr && fileRes.stderr.toString('utf8'));
    const fileBytes = fs.readFileSync(outFile);
    assert.ok(fileBytes.length > 65536 * 2, `合成輸出需明顯大於 64 KiB 管線緩衝（實際 ${fileBytes.length} 位元組）`);
    const fileText = fileBytes.toString('utf8');
    assert.match(fileText, /體檢總表長輸出管線完整性第 1200 題/u);
    assert.match(fileText, /=== \[2\/2\] 開工印待辦（F6） ===/u, '檔案輸出尾端需含最後一節開工印待辦');
    assert.match(fileText, /TAIL_BACKLOG_SENTINEL_9999/u, '檔案輸出尾端需含待辦哨兵');

    // 2. 管線（pipe）輸出：必須與普通檔案 fd 逐位元組完全一致，不可在 65,536 位元組處截斷尾段
    const pipeRes = spawnSync(process.execPath, [cli, ...cliArgs], {
      cwd: dir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 10 * 1024 * 1024,
    });
    assert.equal(pipeRes.status, 0, pipeRes.stderr && pipeRes.stderr.toString('utf8'));
    assert.equal(pipeRes.stdout.length, fileBytes.length, `管線輸出位元組數（${pipeRes.stdout.length}）與檔案 fd（${fileBytes.length}）不一致`);
    assert.equal(Buffer.compare(pipeRes.stdout, fileBytes), 0, '管線輸出與檔案 fd 必須逐位元組完全相同');
    assert.match(pipeRes.stdout.toString('utf8'), /=== \[2\/2\] 開工印待辦（F6） ===/u, '管線輸出不得丟失末尾待辦節');
    assert.match(pipeRes.stdout.toString('utf8'), /TAIL_BACKLOG_SENTINEL_9999/u, '管線輸出不得丟失末尾待辦哨兵');

    // 3. 下游提早關閉管線（EPIPE）：必須退 2，不可假綠退 0 或未處理錯誤退 1
    const epipeExit = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [cli, ...cliArgs], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let errOut = '';
      child.stderr.on('data', (chunk) => { errOut += chunk.toString('utf8'); });
      child.stdout.once('data', () => { child.stdout.destroy(); });
      child.on('error', reject);
      child.on('close', (code, signal) => resolve({ code, signal, errOut }));
    });
    assert.equal(epipeExit.signal, null);
    assert.equal(epipeExit.code, 2, `下游提早關閉管線（EPIPE）應退 2（實際 code=${epipeExit.code}, stderr=${epipeExit.errOut}）`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('⑥ C1 開啟支數提醒（checkOpenChanges）與 AI 座位十秒點火試跑（probeSeats / --probe）', async () => {
  // 1. checkOpenChanges：0 支、1 支（未達上限）、>=2 支（含草稿印 C1 黃燈提醒，只列不擋退 0）、平台失敗退 2，且呼叫簽章為 ask('openChanges', {}, { settings })
  let askCall = null;
  const fakeSettings = { platform: { project: 'fake/repo' } };
  const zeroOpen = checkOpenChanges({
    settings: fakeSettings,
    platform: {
      ask: (opName, args, opts) => {
        askCall = { opName, args, opts };
        return [];
      },
    },
  });
  assert.equal(zeroOpen.code, 0);
  assert.equal(askCall.opName, 'openChanges');
  assert.deepEqual(askCall.args, {});
  assert.equal(askCall.opts.settings, fakeSettings);
  assert.match(zeroOpen.lines[0], /目前開啟 0 支（未達 2 支上限；只列不擋）/u);

  const oneOpen = checkOpenChanges({ platform: { ask: () => [{ id: '134', isDraft: true }] } });
  assert.equal(oneOpen.code, 0);
  assert.match(oneOpen.lines[0], /目前開啟 1 支（#134（草稿））（未達 2 支上限；只列不擋）/u);

  const twoOpen = checkOpenChanges({
    platform: { ask: () => [{ id: '134', isDraft: false }, { id: '135', isDraft: true }] },
  });
  assert.equal(twoOpen.code, 0);
  assert.match(twoOpen.lines[0], /⚠️ 目前已開啟 2 支（#134、#135（草稿）），已達或超過 C1/u);

  const errOpen = checkOpenChanges({ platform: { ask: () => { throw new Error('網路斷線'); } } });
  assert.equal(errOpen.code, 2);
  assert.match(errOpen.lines[0], /問不到平台開啟中變更清單（網路斷線）——算不出來/u);

  // 2. probeSeats：成功輸出經 prepareVerdict 核驗通過、失敗輸出固定白名單分類且不洩漏短權杖或個資、指定未知座位退 2
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ack-probe-unit-'));
  try {
    const binDir = path.join(tmp, 'bin');
    fs.mkdirSync(binDir);
    for (const name of ['codex', 'claude']) {
      fs.writeFileSync(path.join(binDir, name), '#!/bin/sh\n', { mode: 0o755 });
    }
    const settings = {
      participants: [
        { role: '裁示者（人）', id: 'Boss', account: 'boss' },
        { role: 'AI 甲', id: 'Codex', account: 'ai' },
        { role: 'AI 乙', id: 'Claude', account: 'ai' },
      ],
      defaultDivision: { implementer: 'Claude', reviewer: 'Codex' },
      platform: { project: 'fake/repo' },
      reviewers: [
        {
          participant: 'Codex',
          source: 'codex CLI',
          strongest: 'gpt-6-astra',
          maxEffort: 'max',
          command: 'codex exec -m {model} -c model_reasoning_effort=\'"max"\' -C {reviewTree} -o {outFile} - < {promptFile}',
        },
        {
          participant: 'Claude',
          source: 'Claude CLI',
          strongest: 'claude-fable-5-1',
          maxEffort: 'max',
          command: 'cd {reviewTree} && claude -p "$(cat {promptFile})" --model {model} --effort {effort} --verbose --output-format json > {outFile}',
        },
      ],
      scanner: { tool: '無' },
    };

    const which = (b) => defaultWhich(b, { env: { PATH: binDir }, homedir: tmp });

    // (a) 指定不存在的座位應退 2
    const unknownSeat = await probeSeats(settings, { seatFilter: 'NoSuchAI', which });
    assert.equal(unknownSeat.code, 2);
    assert.match(unknownSeat.lines[0], /找不到已登記的座位「NoSuchAI」/u);

    // (b) Codex 點火通過（提取 prompt 內的標準標頭寫入 outFile）、Claude 點火失敗（含 email 與短敏感值，確認白名單摘要完全不回顯原始敏感值，N4）
    const probeRes = await probeSeats(settings, {
      seatFilter: '*',
      which,
      spawnSyncImpl: (_bin, args) => {
        const cmdStr = args[1];
        const outMatch = /-o\s+([^\s]+)\s+-|(?:>\s*([^\s]+)$)/u.exec(cmdStr);
        const promptMatch = /<\s*([^\s]+)$|\$\(cat\s+([^)]+)\)/u.exec(cmdStr);
        const outFile = outMatch && (outMatch[1] || outMatch[2]);
        const promptFile = promptMatch && (promptMatch[1] || promptMatch[2]);
        if (cmdStr.includes('codex exec')) {
          const promptLines = fs.readFileSync(promptFile, 'utf8').split('\n').slice(1);
          fs.writeFileSync(outFile, promptLines.join('\n'));
          return { status: 0, stdout: '', stderr: '' };
        }
        fs.writeFileSync(outFile, JSON.stringify([
          { type: 'system', subtype: 'init' },
          {
            type: 'result',
            is_error: true,
            result: 'OAuth session expired for privateperson@example.invalid; refresh_token=private123',
          },
        ]));
        return { status: 1, stdout: '', stderr: '' };
      },
    });
    assert.equal(probeRes.code, 0);
    assert.equal(probeRes.probes.length, 2);
    assert.equal(probeRes.probes[0].participant, 'Codex');
    assert.equal(probeRes.probes[0].ok, true);
    assert.equal(probeRes.probes[1].participant, 'Claude');
    assert.equal(probeRes.probes[1].ok, false);
    const joinedLines = probeRes.lines.join('\n');
    assert.match(joinedLines, /Codex.*🟢 點火通過.*prepareVerdict/u);
    assert.match(joinedLines, /Claude.*🔴 點火失敗.*認證失敗（OAuth 或權杖已過期/u);
    assert.equal(joinedLines.includes('privateperson@example.invalid'), false, '白名單診斷摘要不得洩漏 email');
    assert.equal(joinedLines.includes('private123'), false, '白名單診斷摘要不得洩漏短權杖');
    assert.equal(probeRes.probes[1].reason.includes('privateperson@example.invalid'), false);
    assert.equal(probeRes.probes[1].reason.includes('private123'), false);
    assert.match(
      summarizeProbeFailure({ status: 1, stdout: '', stderr: '_ApiError [Error]: {\n  "message": "Your prepayment credits are depleted. account=secret999"\n}' }, '', null),
      /API 額度或預付餘額不足（HTTP 402/u,
    );
    assert.equal(
      summarizeProbeFailure({ status: 1, stdout: '', stderr: 'unexpected raw secret=my_short_pw_99' }, '', null).includes('my_short_pw_99'),
      false,
      '未知錯誤亦不得回顯原始 stderr',
    );

    // (c) N3：僅登記為掃描者（scanner-only）的座位，點火應準備合法 40-hex scan.json、送出 🔍 提示並以 prepareScan 核驗通過
    let observedScanMeta = null;
    const grokDir = path.join(tmp, '.grok');
    const grokBinDir = path.join(grokDir, 'bin');
    fs.mkdirSync(grokBinDir, { recursive: true });
    const fakeGrokBin = path.join(grokBinDir, 'grok');
    const fakeAuthFile = path.join(grokDir, 'auth.json');
    fs.writeFileSync(fakeGrokBin, '#!/bin/sh\n', { mode: 0o755 });
    fs.writeFileSync(fakeAuthFile, '{"key":"dummy"}');
    const scannerOnlySettings = {
      participants: [
        { role: '裁示者（人）', id: 'Boss', account: 'boss' },
        { role: 'AI 掃描', id: 'Grok', account: 'ai' },
      ],
      defaultDivision: { implementer: 'Boss', reviewer: 'Boss' },
      platform: { project: 'fake/repo' },
      reviewers: [],
      scanner: {
        participant: 'Grok',
        tool: 'Grok 4.7',
        source: 'Grok CLI',
        strongest: 'grok-4.7',
        maxEffort: 'xhigh',
        command: 'node tools/review-launch.js --grok-exec --mode scan --cwd {scanTree} --prompt-file {promptFile} --out-file {outFile} --model {model} --effort {effort}',
      },
    };
    const scanProbeRes = await probeSeats(scannerOnlySettings, {
      seatFilter: 'Grok',
      env: { PATH: process.env.PATH },
      homedir: tmp,
      authFile: fakeAuthFile,
      grokBin: fakeGrokBin,
      spawnSyncImpl: (_bin, args) => {
        const cmdStr = args[1];
        const outFile = /--out-file\s+([^\s]+)/u.exec(cmdStr)[1];
        const promptFile = /--prompt-file\s+([^\s]+)/u.exec(cmdStr)[1];
        const scanJsonPath = path.join(path.dirname(outFile), 'scan.json');
        observedScanMeta = JSON.parse(fs.readFileSync(scanJsonPath, 'utf8'));
        const promptLines = fs.readFileSync(promptFile, 'utf8').split('\n').slice(1);
        fs.writeFileSync(outFile, promptLines.join('\n'));
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(scanProbeRes.code, 0);
    assert.ok(observedScanMeta && /^[0-9a-f]{40}$/u.test(observedScanMeta.base) && observedScanMeta.base === observedScanMeta.head, 'scanner-only 點火必須寫入含 40-hex base/head 的 scan.json');
    assert.equal(scanProbeRes.probes[0].ok, true);
    assert.match(scanProbeRes.lines.join('\n'), /Grok.*🟢 點火通過.*prepareScan/u);

    // (d) N2：現有 PATH 優先於後備目錄（.local/bin），靜態體檢 checkSeats 與動態點火 probeSeats 必須命中同一支 CLI
    const pathFrontDir = path.join(tmp, 'path-front');
    const fallbackLocalBin = path.join(tmp, '.local', 'bin');
    fs.mkdirSync(pathFrontDir, { recursive: true });
    fs.mkdirSync(fallbackLocalBin, { recursive: true });
    const markerPath = path.join(tmp, 'which-cli-ran.txt');
    const frontCli = path.join(pathFrontDir, 'codex');
    const fallbackCli = path.join(fallbackLocalBin, 'codex');
    // 前置 CLI：寫入 front 並把標準通過內容寫進 -o 指定檔案
    fs.writeFileSync(
      frontCli,
      `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(markerPath)}, 'front');
const outIdx = process.argv.indexOf('-o');
const outFile = process.argv[outIdx + 1];
const prompt = fs.readFileSync(0, 'utf8').split('\\n').slice(1).join('\\n');
fs.writeFileSync(outFile, prompt);
`,
      { mode: 0o755 },
    );
    fs.writeFileSync(
      fallbackCli,
      `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(markerPath)}, 'fallback');
process.exit(1);
`,
      { mode: 0o755 },
    );
    const customEnv = { ...process.env, PATH: `${pathFrontDir}${path.delimiter}${process.env.PATH || ''}` };
    const singleCodexSettings = {
      ...settings,
      reviewers: [settings.reviewers[0]],
    };
    const staticOrderCheck = checkSeats(singleCodexSettings, { env: customEnv, homedir: tmp });
    assert.equal(staticOrderCheck.seats[0].binPath, frontCli, 'checkSeats 應優先選中現有 PATH 最前面的 CLI');
    const realOrderProbe = await probeSeats(singleCodexSettings, {
      seatFilter: 'Codex',
      env: customEnv,
      homedir: tmp,
    });
    assert.equal(realOrderProbe.probes[0].ok, true);
    assert.equal(fs.readFileSync(markerPath, 'utf8'), 'front', 'probeSeats 實際執行的必須與 checkSeats 同一支前置 CLI');

    // 機器很忙時，合成程式可能來不及在逾時前啟動，子題就造不出要考的情境、紅在跟產品無關的地方。
    // 所以開跑前量一次「起一個 node 再結束」要多久，時間窗取原值與它的 9 倍較大者（啟動不到原值九分之一時就是原值）；套件 #147 的代裁允許時間窗依當場量到的啟動時間決定。
    // (e) 自己量一次；(f)(f-2)(f-3) 共用同一組合成程式（壽命與忙碌時間在 (f) 寫檔時就定了），三題共用同一次量到的值：
    // 各量各的話，後面的子題量到的時間窗可能長過外層的壽命（外層忙完之後，替內層設的 7000 毫秒期限一到就收掉內層、自己結束），(f-3) 就造不出要考的情境（套件 #148 掃描第 1 條，實測過）。
    // 共用之後 (f-3) 的時間窗不超過 (f) 的，外層忙到 (f) 的時間窗加 900 毫秒才停，忙的時候它自己的計時器也跑不動，所以內層在逾時前就緒時，(f-3) 逾時那一刻外層還在。
    // 9 倍：(f)(f-3) 的巢狀啟動鏈（殼層→外層 node 載入 review-launch.js→內層 node 寫就緒檔）約是單一 node 的 3 倍（12/13 本機閒時量：鏈 p50 159、單一 node 56 毫秒），再留 3 倍。上限 30 秒。
    // 各子題先斷言前提（就緒 PID、逾時或取消那一刻該有的狀態；(f-3) 另核走的是逾時那條路），再斷言產品行為：啟動仍趕不上時先紅在前提那幾句。
    const measureStartupMs = () => {
      const startedAt = Date.now();
      spawnSync(process.execPath, ['-e', ''], { stdio: 'ignore' });
      return Date.now() - startedAt;
    };
    const scaledTimeoutMs = (baseMs, startupMs = measureStartupMs()) => Math.min(30000, Math.max(baseMs, 9 * startupMs));
    // 給產品的 kill：訊號照樣交給 process.kill，只在第一次送 SIGTERM（逾時那一刻）與第一次送 SIGKILL（寬限結束）時，記下 onTerm／onKill 看到的狀態給前提斷言用。
    // 前提只在看到的狀態跟情境矛盾時紅；產品根本沒送那個訊號時不判，交給後面的產品斷言。
    const watchingKill = (seen, { onTerm, onKill }) => (targetPid, sig) => {
      if (sig === 'SIGTERM' && !('term' in seen)) seen.term = onTerm();
      if (sig === 'SIGKILL' && onKill && !('kill' in seen)) seen.kill = onKill();
      return process.kill(targetPid, sig);
    };

    // (e) N1：點火逾時必須一併終止 /bin/sh 底下的子程序群組（含忽略 SIGTERM 的子程序），回傳「執行逾時」時已終止且不再寫入標記
    const eTimeoutMs = scaledTimeoutMs(800);
    const timeoutMarker = path.join(tmp, 'late-write-after-timeout.txt');
    const timeoutPidFile = path.join(tmp, 'timeout-child.pid');
    // 活到逾時加 800 毫秒（逾時取原值 800 時就是 1600）：逾時與寬限期間它都還活著、忽略 SIGTERM，要靠 SIGKILL 收掉。
    fs.writeFileSync(
      frontCli,
      `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(timeoutPidFile)}, String(process.pid));
process.on('SIGTERM', () => {});
setTimeout(() => {
  fs.writeFileSync(${JSON.stringify(timeoutMarker)}, 'escaped');
  process.exit(0);
}, ${eTimeoutMs + 800});
`,
      { mode: 0o755 },
    );
    const eSeen = {};
    const timeoutProbe = await probeSeats(singleCodexSettings, {
      seatFilter: 'Codex',
      env: customEnv,
      homedir: tmp,
      timeoutMs: eTimeoutMs,
      graceMs: 80,
      kill: watchingKill(eSeen, { onTerm: () => fs.existsSync(timeoutPidFile) }),
    });
    assert.equal(fs.existsSync(timeoutPidFile), true, '逾時測試的合成 CLI 應已啟動並寫出就緒 PID');
    const timeoutChildPid = Number(fs.readFileSync(timeoutPidFile, 'utf8'));
    let timeoutChildAlive = false;
    try { process.kill(timeoutChildPid, 0); timeoutChildAlive = true; } catch { /* expected ESRCH */ }
    assert.notEqual(eSeen.term, false, '前提：送出 SIGTERM 那一刻，合成 CLI 已寫出就緒 PID（不成立＝它在那之前還沒啟動：機器太忙，或 SIGTERM 送得比逾時早）');
    assert.equal(timeoutChildAlive, false, 'probeSeats 回傳時忽略 SIGTERM 的逾時子程序必須已被 SIGKILL 終止');
    assert.equal(timeoutProbe.probes[0].ok, false);
    assert.equal(timeoutProbe.probes[0].reason, '執行逾時');
    await new Promise((r) => setTimeout(r, 900));
    assert.equal(fs.existsSync(timeoutMarker), false, '逾時收尾後子程序群組必須已被終止，不得在函式回傳後繼續寫檔');

    // (f) N1（續）：巢狀 runGrokChild（忽略 SIGTERM 的內層 detached 程序群組，且外層監督程序同步忙碌到逾時加寬限之後（原值時 1800ms）、暫時無法回應 SIGTERM）於逾時或取消收尾時必須一併終止內層群組；若無法確認內層清空則標記未完成收尾、保留暫存樹並停止下一座位
    const nestedStartupMs = measureStartupMs();
    const fTimeoutMs = scaledTimeoutMs(900, nestedStartupMs);
    const nestedTicks = path.join(tmp, 'nested-grok.ticks');
    const nestedPidFile = path.join(tmp, 'nested-grok.pid');
    const nestedBusyFile = path.join(tmp, 'nested-grok.busy');
    const nestedSecondSeatMarker = path.join(tmp, 'nested-second-seat.txt');
    const nestedChildScript = path.join(tmp, 'nested-grok-child.cjs');
    const nestedWrapperScript = path.join(tmp, 'nested-grok-wrapper.cjs');
    const reviewLaunchPath = path.join(__dirname, '..', 'tools', 'review-launch.js');
    const claudeNestedCli = path.join(pathFrontDir, 'claude');
    fs.writeFileSync(
      claudeNestedCli,
      `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(nestedSecondSeatMarker)}, 'ran');\n`,
      { mode: 0o755 },
    );
    fs.writeFileSync(
      nestedChildScript,
      [
        "const fs = require('node:fs');",
        `fs.writeFileSync(${JSON.stringify(nestedPidFile)}, String(process.pid));`,
        "process.on('SIGTERM', () => {});",
        `setInterval(() => fs.appendFileSync(${JSON.stringify(nestedTicks)}, Date.now() + '\\n'), 30);`,
        `setTimeout(() => process.exit(0), ${fTimeoutMs + 7100});`,
      ].join('\n'),
    );
    fs.writeFileSync(
      nestedWrapperScript,
      [
        "const fs = require('node:fs');",
        `const { runGrokChild } = require(${JSON.stringify(reviewLaunchPath)});`,
        `runGrokChild(process.execPath, [${JSON.stringify(nestedChildScript)}], { env: process.env }, { wallMs: 7000 }).then((r) => { process.exitCode = r.status; });`,
        'const waitPid = setInterval(() => {',
        `  if (fs.existsSync(${JSON.stringify(nestedPidFile)})) {`,
        '    clearInterval(waitPid);',
        `    const busyUntil = Date.now() + ${fTimeoutMs + 900};`,
        `    fs.writeFileSync(${JSON.stringify(nestedBusyFile)}, String(busyUntil));`,
        '    while (Date.now() < busyUntil) {}',
        '  }',
        '}, 10);',
      ].join('\n'),
    );
    fs.writeFileSync(
      frontCli,
      `#!/bin/sh\nexec "${process.execPath}" "${nestedWrapperScript}"\n`,
      { mode: 0o755 },
    );
    const countLines = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).length : 0);
    // 外層看到內層就緒檔就開始同步忙碌，忙到「逾時加 900 毫秒」之後：內層夠早就緒時，忙碌蓋過逾時加寬限（120 毫秒）；有沒有蓋到由下面的前提斷言核對。
    const busyNow = () => fs.existsSync(nestedBusyFile) && Date.now() < Number(fs.readFileSync(nestedBusyFile, 'utf8'));
    const fSeen = {};
    const nestedTimeoutProbe = await probeSeats(singleCodexSettings, {
      seatFilter: 'Codex',
      env: customEnv,
      homedir: tmp,
      timeoutMs: fTimeoutMs,
      graceMs: 120,
      kill: watchingKill(fSeen, { onTerm: busyNow, onKill: busyNow }),
    });
    const ticksAtReturn = countLines(nestedTicks);
    const nestedPid = fs.existsSync(nestedPidFile) ? Number(fs.readFileSync(nestedPidFile, 'utf8')) : null;
    assert.ok(nestedPid && nestedPid > 1, '巢狀內層程序在逾時前應已啟動並寫出就緒 PID');
    await new Promise((r) => setTimeout(r, 300));
    const ticksAfterWait = countLines(nestedTicks);
    let nestedStillAlive = false;
    if (nestedPid) {
      try { process.kill(nestedPid, 0); nestedStillAlive = true; } catch { /* expected ESRCH */ }
      try { process.kill(-nestedPid, 'SIGKILL'); } catch { /* cleanup if needed */ }
    }
    assert.ok(fSeen.term !== false && fSeen.kill !== false, `前提：送出 SIGTERM 與第一次送出 SIGKILL 那兩刻，外層監督程序都在同步忙碌（term 是 false＝內層在 SIGTERM 前還沒就緒，多半是機器太忙；kill 是 false＝SIGKILL 送得比忙碌結束晚）：${JSON.stringify(fSeen)}`);
    assert.equal(nestedTimeoutProbe.probes[0].ok, false);
    assert.equal(nestedTimeoutProbe.probes[0].reason, '執行逾時');
    assert.equal(nestedStillAlive, false, '外層監督程序同步忙碌遭 SIGKILL 時，巢狀 runGrokChild 內層程序在 probeSeats 回傳時亦必須已終止');
    assert.equal(ticksAfterWait, ticksAtReturn, 'probeSeats 回傳後巢狀內層程序不得再新增任何標記');

    // (f-2) 外層監督程序同步忙碌期間（原值時 1800ms）收到 SIGINT 取消：必須回 130、終止內層群組、停止第二座位
    try { fs.unlinkSync(nestedPidFile); } catch { /* ignore */ }
    try { fs.unlinkSync(nestedBusyFile); } catch { /* ignore */ }
    try { fs.unlinkSync(nestedTicks); } catch { /* ignore */ }
    try { fs.unlinkSync(nestedSecondSeatMarker); } catch { /* ignore */ }
    const twoSeatNestedSettings = {
      ...settings,
      reviewers: [settings.reviewers[0], settings.reviewers[1]],
    };
    const prevNestedExitCode = process.exitCode;
    let nestedCancelRes;
    let busyAtCancel = false;
    // 等內層就緒的上限跟著放大；逾時比它多 5000 毫秒（等待取原值 3000 時就是 8000），讓取消先到。
    const f2WaitMs = scaledTimeoutMs(3000, nestedStartupMs);
    try {
      const nestedCancelPromise = probeSeats(twoSeatNestedSettings, {
        seatFilter: '*',
        env: customEnv,
        homedir: tmp,
        timeoutMs: f2WaitMs + 5000,
        graceMs: 120,
      });
      const f2WaitUntil = Date.now() + f2WaitMs;
      while (Date.now() < f2WaitUntil && !fs.existsSync(nestedPidFile)) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(fs.existsSync(nestedPidFile), true, '巢狀取消測試的內層程序應已寫出就緒 PID');
      // 取消要在外層同步忙碌期間送到：外層看到內層就緒檔才開始忙、寫出忙碌檔，等到它（上限同上）再送；送出那一刻有沒有在忙，回傳後由前提斷言核對。
      while (Date.now() < f2WaitUntil && !busyNow()) {
        await new Promise((r) => setTimeout(r, 15));
      }
      busyAtCancel = busyNow();
      process.emit('SIGINT', 'SIGINT');
      nestedCancelRes = await nestedCancelPromise;
    } finally {
      process.exitCode = prevNestedExitCode;
    }
    const cancelNestedPid = Number(fs.readFileSync(nestedPidFile, 'utf8'));
    const cancelTicksAtReturn = countLines(nestedTicks);
    let cancelNestedAlive = false;
    try { process.kill(cancelNestedPid, 0); cancelNestedAlive = true; } catch { /* expected ESRCH */ }
    try { process.kill(-cancelNestedPid, 'SIGKILL'); } catch { /* cleanup if needed */ }
    await new Promise((r) => setTimeout(r, 250));
    const cancelTicksAfterWait = countLines(nestedTicks);
    assert.equal(busyAtCancel, true, '前提：送出取消那一刻外層監督程序在同步忙碌（不成立＝等待上限內外層還沒開始忙，多半是機器太忙）');
    assert.equal(nestedCancelRes.code, 130);
    assert.equal(nestedCancelRes.cancelled, true);
    assert.equal(nestedCancelRes.probes.length, 1, '取消後不得啟動第二座位');
    assert.equal(fs.existsSync(nestedSecondSeatMarker), false, '取消後第二座位不得被執行');
    // 先核產品自己的回報：下一句紅的時候分得出是產品回報收尾沒確認清空，還是回報清空了、行程卻還在（套件 #147 的 Fable 代裁）
    assert.match(nestedCancelRes.probes[0].reason, /^執行已取消/u, '前提：(f-2) 那一次點火的原因是取消');
    assert.doesNotMatch(nestedCancelRes.probes[0].reason, /子程序群組未完成收尾/u, '產品自己回報取消那一次收尾沒確認清空（不是行程還在、卻回報清空）');
    assert.equal(cancelNestedAlive, false, '外層監督程序忙碌期間取消回傳時，內層 runGrokChild 程序必須已終止');
    assert.equal(cancelTicksAfterWait, cancelTicksAtReturn, '取消回傳後內層程序不得再新增標記');

    // (f-3) 當內層群組無法確認清空時（例如收尾期限內內層仍存活），逾時路徑必須標記 cleanupFailed、保留點火樹並停止第二座位
    try { fs.unlinkSync(nestedPidFile); } catch { /* ignore */ }
    try { fs.unlinkSync(nestedBusyFile); } catch { /* ignore */ }
    try { fs.unlinkSync(nestedTicks); } catch { /* ignore */ }
    try { fs.unlinkSync(nestedSecondSeatMarker); } catch { /* ignore */ }
    const f3TimeoutMs = scaledTimeoutMs(700, nestedStartupMs);
    let innerSeenRegistered = false;
    const unconfirmedNestedRes = await probeSeats(twoSeatNestedSettings, {
      seatFilter: '*',
      env: customEnv,
      homedir: tmp,
      timeoutMs: f3TimeoutMs,
      graceMs: 40,
      cleanupMs: 120,
      kill: (targetPid, sig) => {
        const innerP = fs.existsSync(nestedPidFile) ? Number(fs.readFileSync(nestedPidFile, 'utf8')) : 0;
        if (innerP > 1 && targetPid === -innerP && sig === 0) { innerSeenRegistered = true; return true; }
        return process.kill(targetPid, sig);
      },
    });
    const unconfirmedInnerPid = fs.existsSync(nestedPidFile) ? Number(fs.readFileSync(nestedPidFile, 'utf8')) : null;
    if (unconfirmedInnerPid) {
      try { process.kill(-unconfirmedInnerPid, 'SIGKILL'); } catch { /* cleanup */ }
    }
    try {
      // 前提先斷言：內層沒在收尾探群組前寫出就緒 PID 時，假 kill 沒機會回報它還在，這個子題造不出「無法確認清空」，下面那句會紅成 undefined（12/11 理財推送紅過同一句）。
      assert.equal(innerSeenRegistered, true, '前提：收尾探內層群組時內層已寫出就緒 PID、假 kill 才回報得了它還在（不成立＝內層在逾時前還沒啟動，多半是機器太忙；或收尾沒去探登記的內層群組）');
      // 另一條路（外層在逾時前自己結束、收尾探到內層還在）的原因字串也含「子程序群組未完成收尾」、cleanupFailed 也是 true，後面幾句分不出來，所以先核路徑（套件 #148 掃描第 1 條）。
      assert.match(unconfirmedNestedRes.probes[0].reason, /^執行逾時/u, '前提：(f-3) 走的是逾時那條路（不成立＝外層在逾時前就自己結束了，這一題造不出「逾時收尾時內層群組無法確認清空」）');
      assert.equal(unconfirmedNestedRes.cleanupFailed, true, '內層群組無法確認清空時頂層結果應標記 cleanupFailed');
      assert.equal(unconfirmedNestedRes.probes.length, 1, '內層群組無法確認清空時必須立即停止第二座位');
      assert.equal(unconfirmedNestedRes.probes[0].cleanupFailed, true);
      assert.match(unconfirmedNestedRes.probes[0].reason, /子程序群組未完成收尾/u);
      assert.equal(fs.existsSync(nestedSecondSeatMarker), false, '內層群組未完成收尾時不得啟動第二座位');
      assert.ok(unconfirmedNestedRes.probes[0].probeRoot && fs.existsSync(unconfirmedNestedRes.probes[0].probeRoot), '內層群組未完成收尾時必須保留暫存點火樹供查');
    } finally {
      if (unconfirmedNestedRes.probes[0] && unconfirmedNestedRes.probes[0].probeRoot) {
        fs.rmSync(unconfirmedNestedRes.probes[0].probeRoot, { recursive: true, force: true });
      }
    }

    // (g) N1（續）：外層點火收到單一主程序（pid）或整組（-pid）之 SIGINT／SIGTERM 取消時，必須退出 130／143、終止受管 CLI，且停止同座位下一角色與下一座位
    const cancelTicks = path.join(tmp, 'cancel-cli.ticks');
    const cancelPidFile = path.join(tmp, 'cancel-cli.pid');
    const firstSeatScanMarker = path.join(tmp, 'cancel-first-seat-scan-ran.txt');
    const secondSeatMarker = path.join(tmp, 'cancel-second-seat-ran.txt');
    const cancelOuterScript = path.join(tmp, 'cancel-outer.cjs');
    const preflightPath = path.join(__dirname, '..', 'tools', 'preflight.js');
    const claudeCancelCli = path.join(pathFrontDir, 'claude');
    fs.writeFileSync(
      frontCli,
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        "if (process.argv.includes('--scan-role')) {",
        `  fs.writeFileSync(${JSON.stringify(firstSeatScanMarker)}, 'ran');`,
        '  process.exit(0);',
        '}',
        `fs.appendFileSync(${JSON.stringify(cancelTicks)}, Date.now() + '\\n');`,
        `fs.writeFileSync(${JSON.stringify(cancelPidFile)}, String(process.pid));`,
        `setInterval(() => fs.appendFileSync(${JSON.stringify(cancelTicks)}, Date.now() + '\\n'), 30);`,
        'setTimeout(() => process.exit(0), 6000);',
      ].join('\n'),
      { mode: 0o755 },
    );
    fs.writeFileSync(
      claudeCancelCli,
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        `fs.writeFileSync(${JSON.stringify(secondSeatMarker)}, 'ran');`,
        'process.exit(0);',
      ].join('\n'),
      { mode: 0o755 },
    );
    const twoSeatCancelSettings = {
      ...settings,
      reviewers: [settings.reviewers[0], settings.reviewers[1]],
      scanner: {
        participant: 'Codex',
        tool: 'Codex CLI',
        source: 'codex CLI',
        strongest: 'gpt-6-astra',
        maxEffort: 'max',
        command: 'codex exec --scan-role -m {model} -C {scanTree} -o {outFile} - < {promptFile}',
      },
    };
    fs.writeFileSync(
      cancelOuterScript,
      [
        `const { run, checkSeats, probeSeats } = require(${JSON.stringify(preflightPath)});`,
        `const settings = ${JSON.stringify(twoSeatCancelSettings)};`,
        `const env = ${JSON.stringify(customEnv)};`,
        `const homedir = ${JSON.stringify(tmp)};`,
        '(async () => {',
        "  const res = await run(['--skip-downstream', '--probe'], {",
        '    settings,',
        '    runners: {',
        "      pendingRulings: () => ({ code: 0, lines: ['pending-ok'] }),",
        "      backlogTouch: () => ({ code: 0, lines: ['backlog-ok'] }),",
        '      seats: (s) => checkSeats(s, { env, homedir }),',
        '      probeSeats: (s, opts) => probeSeats(s, { ...opts, env, homedir, timeoutMs: 3000 }),',
        '    },',
        '  });',
        '  process.exitCode = res.code;',
        '  process.stdout.write(JSON.stringify(res));',
        '})();',
      ].join('\n'),
    );
    const { spawn: spawnAsync } = require('node:child_process');
    for (const cancelMode of [
      { label: '單一主程序 SIGINT (pid)', toGroup: false, sig: 'SIGINT', expectedCode: 130 },
      { label: '單一主程序 SIGTERM (pid)', toGroup: false, sig: 'SIGTERM', expectedCode: 143 },
      { label: '群組 SIGINT (-pid)', toGroup: true, sig: 'SIGINT', expectedCode: 130 },
      { label: '群組 SIGTERM (-pid)', toGroup: true, sig: 'SIGTERM', expectedCode: 143 },
    ]) {
      try { fs.unlinkSync(cancelPidFile); } catch { /* ignore */ }
      try { fs.unlinkSync(cancelTicks); } catch { /* ignore */ }
      try { fs.unlinkSync(firstSeatScanMarker); } catch { /* ignore */ }
      try { fs.unlinkSync(secondSeatMarker); } catch { /* ignore */ }
      const cancelJob = spawnAsync(process.execPath, [cancelOuterScript], {
        env: customEnv,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let cancelStdout = '';
      cancelJob.stdout.on('data', (d) => { cancelStdout += d.toString('utf8'); });
      const cancelJobExit = new Promise((r) => cancelJob.once('exit', (code, signal) => r({ code, signal })));
      for (let i = 0; i < 150 && !fs.existsSync(cancelPidFile); i += 1) {
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(fs.existsSync(cancelPidFile), true, `${cancelMode.label}：合成 CLI 應已啟動並寫出就緒 PID`);
      process.kill(cancelMode.toGroup ? -cancelJob.pid : cancelJob.pid, cancelMode.sig);
      const exitInfo = await cancelJobExit;
      const cancelTicksBefore = countLines(cancelTicks);
      await new Promise((r) => setTimeout(r, 400));
      const cancelTicksAfter = countLines(cancelTicks);
      const cancelChildPid = Number(fs.readFileSync(cancelPidFile, 'utf8'));
      let cancelChildAlive = false;
      try { process.kill(cancelChildPid, 0); cancelChildAlive = true; } catch { /* expected ESRCH */ }
      try { process.kill(cancelChildPid, 'SIGKILL'); } catch { /* cleanup */ }
      assert.equal(cancelChildAlive, false, `${cancelMode.label}：外層點火結束時，detached CLI 子程序必須已一併終止`);
      assert.equal(cancelTicksAfter, cancelTicksBefore, `${cancelMode.label}：外層點火結束後 CLI 子程序不得繼續寫入標記`);
      assert.equal(fs.existsSync(firstSeatScanMarker), false, `${cancelMode.label}：第一座位取消後不得繼續啟動同座位下一角色（掃描）`);
      assert.equal(fs.existsSync(secondSeatMarker), false, `${cancelMode.label}：第一座位取消後不得繼續啟動第二座位`);
      assert.equal(exitInfo.code, cancelMode.expectedCode, `${cancelMode.label}：CLI 退出碼必須為 ${cancelMode.expectedCode}`);
      const parsedOut = JSON.parse(cancelStdout);
      assert.equal(parsedOut.code, cancelMode.expectedCode, `${cancelMode.label}：run() 回傳碼必須保留 ${cancelMode.expectedCode}`);
      assert.match(parsedOut.lines.join('\n'), /執行已取消/u, `${cancelMode.label}：輸出應記錄執行已取消`);
    }

    // (h) N6：點火必須清掉 GIT_* 選倉環境變數與 platform.clearEnv，使 CLI 內部 Git 指向隔離點火樹而非外部 GIT_DIR
    const decoyRepo = path.join(tmp, 'decoy-git-repo');
    fs.mkdirSync(decoyRepo, { recursive: true });
    const { spawnSync: realSpawnSync } = require('node:child_process');
    realSpawnSync('git', ['init', '-q', decoyRepo], { env: gitEnv(), encoding: 'utf8' });
    const observedEnvFile = path.join(tmp, 'observed-git-env.json');
    fs.writeFileSync(
      frontCli,
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        "const { spawnSync } = require('node:child_process');",
        'const args = process.argv.slice(2);',
        "const cwd = args[args.indexOf('-C') + 1];",
        "const outFile = args[args.indexOf('-o') + 1];",
        "const r = spawnSync('git', ['rev-parse', '--absolute-git-dir'], { cwd, env: process.env, encoding: 'utf8' });",
        `fs.writeFileSync(${JSON.stringify(observedEnvFile)}, JSON.stringify({ cwd, gitDir: (r.stdout || '').trim(), ghRepo: process.env.GH_REPO || null }));`,
        "const prompt = fs.readFileSync(0, 'utf8').split('\\n').slice(1).join('\\n');",
        'fs.writeFileSync(outFile, prompt);',
      ].join('\n'),
      { mode: 0o755 },
    );
    const envWithPoison = {
      ...customEnv,
      GIT_DIR: path.join(decoyRepo, '.git'),
      GIT_WORK_TREE: decoyRepo,
      GH_REPO: 'poison/repo',
    };
    const envProbeRes = await probeSeats(
      { ...singleCodexSettings, platform: { clearEnv: ['GH_REPO'] } },
      { seatFilter: 'Codex', env: envWithPoison, homedir: tmp },
    );
    assert.equal(envProbeRes.probes[0].ok, true);
    const observedEnv = JSON.parse(fs.readFileSync(observedEnvFile, 'utf8'));
    assert.equal(observedEnv.gitDir, path.join(observedEnv.cwd, '.git'), 'CLI 內部 Git 必須指向隔離點火樹的 .git，不得受繼承 GIT_DIR 影響');
    assert.equal(observedEnv.ghRepo, null, 'platform.clearEnv 指定的環境變數必須在點火時清除');

    // (i) N7：臨時提交停用簽名（不受全域 commit.gpgsign=true 阻擋），且當 git init 失敗且 TMPDIR 位於外層 Git 倉庫內時，不可執行 git config 汙染外層倉庫
    const fakeGitDir = path.join(tmp, 'fake-git-bin');
    fs.mkdirSync(fakeGitDir, { recursive: true });
    const realGitPath = realSpawnSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).stdout.trim() || '/usr/bin/git';
    const cliRanMarker = path.join(tmp, 'n7-cli-ran.txt');
    fs.writeFileSync(
      frontCli,
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        `fs.writeFileSync(${JSON.stringify(cliRanMarker)}, 'ran');`,
        'const args = process.argv.slice(2);',
        "const outFile = args[args.indexOf('-o') + 1];",
        "const prompt = fs.readFileSync(0, 'utf8').split('\\n').slice(1).join('\\n');",
        'fs.writeFileSync(outFile, prompt);',
      ].join('\n'),
      { mode: 0o755 },
    );
    const fakeGitBin = path.join(fakeGitDir, 'git');
    fs.writeFileSync(
      fakeGitBin,
      [
        `#!${process.execPath}`,
        "const { spawnSync } = require('node:child_process');",
        'const args = process.argv.slice(2);',
        "if (process.env.FAKE_GIT_MODE === 'fail') process.exit(127);",
        "if (process.env.FAKE_GIT_MODE === 'fail-init-only' && args[0] === 'init') process.exit(1);",
        "const actual = args[0] === 'commit' ? ['-c', 'commit.gpgsign=true', '-c', 'gpg.program=/usr/bin/false', ...args] : args;",
        `const r = spawnSync(${JSON.stringify(realGitPath)}, actual, { env: process.env, encoding: 'utf8' });`,
        "process.stdout.write(r.stdout || '');",
        "process.stderr.write(r.stderr || '');",
        'process.exit(r.status === null ? 1 : r.status);',
      ].join('\n'),
      { mode: 0o755 },
    );
    const signingEnv = {
      ...customEnv,
      PATH: `${fakeGitDir}${path.delimiter}${customEnv.PATH}`,
      FAKE_GIT_MODE: 'signing',
    };
    try { fs.unlinkSync(cliRanMarker); } catch { /* ignore */ }
    const signingProbe = await probeSeats(singleCodexSettings, {
      seatFilter: 'Codex',
      env: signingEnv,
      homedir: tmp,
    });
    assert.equal(signingProbe.probes[0].ok, true, '停用臨時提交簽名後，即使全域設了 commit.gpgsign=true 亦應建樹成功並通過點火');
    assert.equal(fs.existsSync(cliRanMarker), true);

    try { fs.unlinkSync(cliRanMarker); } catch { /* ignore */ }
    const outerRepoTmp = path.join(tmp, 'outer-repo-tmpdir');
    fs.mkdirSync(outerRepoTmp, { recursive: true });
    realSpawnSync(realGitPath, ['init', '-q', outerRepoTmp], { env: gitEnv(), encoding: 'utf8' });
    realSpawnSync(realGitPath, ['config', '--local', 'user.name', 'OuterKeepName'], { cwd: outerRepoTmp, env: gitEnv(), encoding: 'utf8' });
    realSpawnSync(realGitPath, ['config', '--local', 'user.email', 'outer-keep@example.com'], { cwd: outerRepoTmp, env: gitEnv(), encoding: 'utf8' });
    const prevTmpDir = process.env.TMPDIR;
    process.env.TMPDIR = outerRepoTmp;
    let failInitOnlyProbe;
    try {
      failInitOnlyProbe = await probeSeats(singleCodexSettings, {
        seatFilter: 'Codex',
        env: { ...signingEnv, FAKE_GIT_MODE: 'fail-init-only', TMPDIR: outerRepoTmp },
        homedir: tmp,
      });
    } finally {
      if (prevTmpDir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = prevTmpDir;
    }
    assert.equal(failInitOnlyProbe.probes[0].ok, false, 'git init 失敗時必須判為點火失敗');
    assert.match(failInitOnlyProbe.probes[0].reason, /建立隔離點火 Git 樹失敗/u);
    assert.equal(fs.existsSync(cliRanMarker), false, 'git init 失敗時絕不可啟動 CLI');
    const outerNameAfter = realSpawnSync(realGitPath, ['config', '--local', '--get', 'user.name'], { cwd: outerRepoTmp, env: gitEnv(), encoding: 'utf8' }).stdout.trim();
    const outerEmailAfter = realSpawnSync(realGitPath, ['config', '--local', '--get', 'user.email'], { cwd: outerRepoTmp, env: gitEnv(), encoding: 'utf8' }).stdout.trim();
    assert.equal(outerNameAfter, 'OuterKeepName', 'git init 失敗時不得執行 git config 覆寫外層倉庫的 user.name');
    assert.equal(outerEmailAfter, 'outer-keep@example.com', 'git init 失敗時不得執行 git config 覆寫外層倉庫的 user.email');

    // (j) N8：同一座位同時登記於 reviewers 與 scanner 時，probeSeats 必須逐一實測 review 與 scan 兩條命令，任一角色命令失敗即判該座位點火失敗
    const dualRoleSettings = {
      participants: [
        { role: '裁示者（人）', id: 'Boss', account: 'boss' },
        { role: 'AI 雙棲', id: 'Grok', account: 'ai' },
      ],
      defaultDivision: { implementer: 'Boss', reviewer: 'Grok' },
      platform: { project: 'fake/repo' },
      reviewers: [
        {
          participant: 'Grok',
          tool: 'Grok 4.7',
          source: 'Grok CLI',
          strongest: 'grok-4.7',
          maxEffort: 'xhigh',
          command: 'node tools/review-launch.js --grok-exec --mode review --cwd {reviewTree} --add-dir {mutationCopy} --prompt-file {promptFile} --out-file {outFile} --model {model} --effort {effort}',
        },
      ],
      scanner: {
        participant: 'Grok',
        tool: 'Grok 4.7',
        source: 'Grok CLI',
        strongest: 'grok-4.7',
        maxEffort: 'xhigh',
        command: 'node tools/review-launch.js --grok-exec --mode scan --cwd {scanTree} --prompt-file {promptFile} --out-file {outFile} --model {model} --effort {effort}',
      },
    };
    const dualCalledModes = [];
    const dualBothPass = await probeSeats(dualRoleSettings, {
      seatFilter: 'Grok',
      env: { PATH: process.env.PATH },
      homedir: tmp,
      authFile: fakeAuthFile,
      grokBin: fakeGrokBin,
      spawnSyncImpl: (_bin, args) => {
        const cmdStr = args[1];
        const mode = /--mode\s+(review|scan)\b/u.exec(cmdStr)[1];
        dualCalledModes.push(mode);
        const outFile = /--out-file\s+([^\s]+)/u.exec(cmdStr)[1];
        const promptFile = /--prompt-file\s+([^\s]+)/u.exec(cmdStr)[1];
        fs.writeFileSync(path.join(path.dirname(outFile), 'execution.json'), JSON.stringify({ mode }), { flag: 'wx' });
        const promptLines = fs.readFileSync(promptFile, 'utf8').split('\n').slice(1);
        fs.writeFileSync(outFile, promptLines.join('\n'));
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.deepEqual(dualCalledModes, ['review', 'scan'], '雙棲座位點火必須依序實測 review 與 scan 兩條啟動命令');
    assert.equal(dualBothPass.probes[0].ok, true);
    assert.match(dualBothPass.lines.join('\n'), /Grok.*🟢 點火通過.*prepareVerdict＋prepareScan/u);

    const dualScanFail = await probeSeats(dualRoleSettings, {
      seatFilter: 'Grok',
      env: { PATH: process.env.PATH },
      homedir: tmp,
      authFile: fakeAuthFile,
      grokBin: fakeGrokBin,
      spawnSyncImpl: (_bin, args) => {
        const cmdStr = args[1];
        const mode = /--mode\s+(review|scan)\b/u.exec(cmdStr)[1];
        const outFile = /--out-file\s+([^\s]+)/u.exec(cmdStr)[1];
        const promptFile = /--prompt-file\s+([^\s]+)/u.exec(cmdStr)[1];
        if (mode === 'scan') {
          return { status: 7, stdout: '', stderr: 'scan command broken' };
        }
        const promptLines = fs.readFileSync(promptFile, 'utf8').split('\n').slice(1);
        fs.writeFileSync(outFile, promptLines.join('\n'));
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(dualScanFail.probes[0].ok, false, '雙棲座位若複審通過但掃描命令失敗，必須判為點火失敗');
    assert.equal(dualScanFail.probes[0].status, 7);
    assert.match(dualScanFail.probes[0].reason, /［掃描］/u);

    const dualReviewFail = await probeSeats(dualRoleSettings, {
      seatFilter: 'Grok',
      env: { PATH: process.env.PATH },
      homedir: tmp,
      authFile: fakeAuthFile,
      grokBin: fakeGrokBin,
      spawnSyncImpl: (_bin, args) => {
        const cmdStr = args[1];
        const mode = /--mode\s+(review|scan)\b/u.exec(cmdStr)[1];
        if (mode === 'review') {
          return { status: 5, stdout: '', stderr: 'review command broken' };
        }
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(dualReviewFail.probes[0].ok, false, '雙棲座位若複審命令失敗，必須判為點火失敗');
    assert.equal(dualReviewFail.probes[0].status, 5);
    assert.match(dualReviewFail.probes[0].reason, /［複審］/u);

    // (k) run(['--probe', 'Codex']) 串接 checkOpenChanges 與 probeSeats
    const fullProbeRun = await run(['--skip-downstream', '--probe', 'Codex'], {
      runners: {
        pendingRulings: () => ({ code: 0, lines: ['pending-ok'] }),
        openChanges: () => ({ code: 0, lines: ['進行中變更（C1）：⚠️ 目前已開啟 2 支'] }),
        backlogTouch: () => ({ code: 0, lines: ['backlog-ok'] }),
        seats: () => ({ code: 0, lines: ['seats-static-ok'], seats: [{ participant: 'Codex', ok: true }] }),
        probeSeats: (_s, { seatFilter }) => ({ code: 0, lines: [`probe-ran:${seatFilter}`], probes: [{ participant: 'Codex', ok: true }] }),
      },
    });
    assert.equal(fullProbeRun.code, 0);
    assert.match(fullProbeRun.lines.join('\n'), /進行中變更（C1）：⚠️ 目前已開啟 2 支/u);
    assert.match(fullProbeRun.lines.join('\n'), /probe-ran:Codex/u);

    // (l) N1（續）：shell 先退出、後代仍持有管線或已關閉管線時，從 exit 即啟動收尾（不假通過、不無限等待），且收尾期限內無法確認清空時明確報失敗、保留暫存樹並停止後續座位
    const pipeHolderPidFile = path.join(tmp, 'pipe-holder.pid');
    const pipeHolderTicks = path.join(tmp, 'pipe-holder.ticks');
    const pipeHolderChild = path.join(tmp, 'pipe-holder-child.cjs');
    fs.writeFileSync(
      pipeHolderChild,
      [
        "const fs = require('node:fs');",
        "process.on('SIGTERM', () => {});",
        `fs.writeFileSync(${JSON.stringify(pipeHolderPidFile)}, String(process.pid));`,
        `setInterval(() => fs.appendFileSync(${JSON.stringify(pipeHolderTicks)}, Date.now() + '\\n'), 30);`,
        'setTimeout(() => process.exit(0), 6000);',
      ].join('\n'),
    );
    fs.writeFileSync(
      frontCli,
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        "const { spawn } = require('node:child_process');",
        `spawn(process.execPath, [${JSON.stringify(pipeHolderChild)}], { stdio: 'inherit' });`,
        `const until = Date.now() + 2500; while (!fs.existsSync(${JSON.stringify(pipeHolderPidFile)}) && Date.now() < until) {}`,
        'process.exit(1);',
      ].join('\n'),
      { mode: 0o755 },
    );
    const tPipeStart = Date.now();
    const openPipeRes = await probeSeats(singleCodexSettings, {
      seatFilter: 'Codex',
      env: customEnv,
      homedir: tmp,
      timeoutMs: 5000,
      graceMs: 80,
      cleanupMs: 1200,
    });
    const pipeElapsed = Date.now() - tPipeStart;
    assert.ok(pipeElapsed < 3500, `shell 先退出但後代仍持管線時應從 exit 立即啟動收尾，不等滿 timeoutMs（實際 ${pipeElapsed}ms）`);
    assert.equal(openPipeRes.probes[0].ok, false);
    const pipeHolderPid = Number(fs.readFileSync(pipeHolderPidFile, 'utf8'));
    let pipeHolderAlive = false;
    try { process.kill(pipeHolderPid, 0); pipeHolderAlive = true; } catch { /* expected ESRCH */ }
    // 先核產品自己的回報（同 (f-2) 那一句的理由）
    assert.doesNotMatch(openPipeRes.probes[0].reason, /子程序群組未完成收尾/u, `產品自己回報收尾沒確認清空（cleanupFailed＝${openPipeRes.probes[0].cleanupFailed}）`);
    assert.equal(pipeHolderAlive, false, '持有管線的後代程序於回傳時必須已終止');
    const pipeTicksBefore = countLines(pipeHolderTicks);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(countLines(pipeHolderTicks), pipeTicksBefore, '回傳後持有管線的後代不得再新增標記');

    const closedPipePidFile = path.join(tmp, 'closed-pipe.pid');
    const closedPipeTicks = path.join(tmp, 'closed-pipe.ticks');
    const closedPipeChild = path.join(tmp, 'closed-pipe-child.cjs');
    fs.writeFileSync(
      closedPipeChild,
      [
        "const fs = require('node:fs');",
        "process.on('SIGTERM', () => {});",
        `fs.writeFileSync(${JSON.stringify(closedPipePidFile)}, String(process.pid));`,
        `setInterval(() => fs.appendFileSync(${JSON.stringify(closedPipeTicks)}, Date.now() + '\\n'), 30);`,
        'setTimeout(() => process.exit(0), 6000);',
      ].join('\n'),
    );
    fs.writeFileSync(
      frontCli,
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        "const { spawn } = require('node:child_process');",
        'const args = process.argv.slice(2);',
        "const outFile = args[args.indexOf('-o') + 1];",
        "const prompt = fs.readFileSync(0, 'utf8').split('\\n').slice(1).join('\\n');",
        'fs.writeFileSync(outFile, prompt);',
        `const bg = spawn(process.execPath, [${JSON.stringify(closedPipeChild)}], { stdio: 'ignore' });`,
        'bg.unref();',
        `const until = Date.now() + 2500; while (!fs.existsSync(${JSON.stringify(closedPipePidFile)}) && Date.now() < until) {}`,
        'process.exit(0);',
      ].join('\n'),
      { mode: 0o755 },
    );
    const closedPipeRes = await probeSeats(singleCodexSettings, {
      seatFilter: 'Codex',
      env: customEnv,
      homedir: tmp,
      timeoutMs: 4000,
      graceMs: 80,
      cleanupMs: 1200,
    });
    assert.equal(closedPipeRes.probes[0].ok, true);
    const closedPipePid = Number(fs.readFileSync(closedPipePidFile, 'utf8'));
    let closedPipeAlive = false;
    try { process.kill(closedPipePid, 0); closedPipeAlive = true; } catch { /* expected ESRCH */ }
    assert.equal(closedPipeAlive, false, '即使後代已關閉管線（close 先觸發），成功路徑亦必須清理群組殘留背景程序後才回傳');
    const closedTicksBefore = countLines(closedPipeTicks);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(countLines(closedPipeTicks), closedTicksBefore);

    // 收尾期限內無法確認清空（ECLEANUP）：報失敗、停止後續座位且不提早刪除暫存樹
    try { fs.unlinkSync(secondSeatMarker); } catch { /* ignore */ }
    fs.writeFileSync(
      frontCli,
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        'const args = process.argv.slice(2);',
        "const outFile = args[args.indexOf('-o') + 1];",
        "const prompt = fs.readFileSync(0, 'utf8').split('\\n').slice(1).join('\\n');",
        'fs.writeFileSync(outFile, prompt);',
        'process.exit(0);',
      ].join('\n'),
      { mode: 0o755 },
    );
    const stuckRes = await probeSeats(
      { ...settings, reviewers: [settings.reviewers[0], settings.reviewers[1]] },
      {
        seatFilter: '*',
        env: customEnv,
        homedir: tmp,
        graceMs: 20,
        cleanupMs: 80,
        kill: (targetPid, sig) => {
          if (targetPid < 0 && sig === 0) return true;
          return process.kill(targetPid, sig);
        },
      },
    );
    try {
      assert.equal(stuckRes.probes.length, 1, '無法確認群組清空時必須立即停止後續座位');
      assert.equal(stuckRes.probes[0].ok, false, '無法確認群組清空時不得假通過');
      assert.equal(stuckRes.probes[0].reason, '子程序群組未完成收尾');
      assert.equal(stuckRes.probes[0].cleanupFailed, true);
      assert.equal(fs.existsSync(secondSeatMarker), false, '無法確認群組清空時不得啟動第二座位');
      assert.ok(stuckRes.probes[0].probeRoot && fs.existsSync(stuckRes.probes[0].probeRoot), '無法確認群組清空時不得提早刪除暫存樹');
    } finally {
      if (stuckRes.probes[0] && stuckRes.probes[0].probeRoot) {
        fs.rmSync(stuckRes.probes[0].probeRoot, { recursive: true, force: true });
      }
    }

    // (m) N1（續）：收尾期間收到取消與重複取消訊號時，保留首個取消退出碼、只結算一次、停止後續座位且不殘留監聽器
    const cleanupCancelPidFile = path.join(tmp, 'cleanup-cancel.pid');
    const cleanupCancelChild = path.join(tmp, 'cleanup-cancel-child.cjs');
    try { fs.unlinkSync(secondSeatMarker); } catch { /* ignore */ }
    fs.writeFileSync(
      cleanupCancelChild,
      [
        "const fs = require('node:fs');",
        "process.on('SIGTERM', () => {});",
        `fs.writeFileSync(${JSON.stringify(cleanupCancelPidFile)}, String(process.pid));`,
        'setTimeout(() => process.exit(0), 5000);',
      ].join('\n'),
    );
    fs.writeFileSync(
      frontCli,
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        "const { spawn } = require('node:child_process');",
        `const bg = spawn(process.execPath, [${JSON.stringify(cleanupCancelChild)}], { stdio: 'ignore' });`,
        'bg.unref();',
        `const until = Date.now() + 2500; while (!fs.existsSync(${JSON.stringify(cleanupCancelPidFile)}) && Date.now() < until) {}`,
        'process.exit(1);',
      ].join('\n'),
      { mode: 0o755 },
    );
    const sigintCountBefore = process.listenerCount('SIGINT');
    const sigtermCountBefore = process.listenerCount('SIGTERM');
    const prevExitCode = process.exitCode;
    let cleanupCancelRes;
    try {
      const p = probeSeats(
        { ...settings, reviewers: [settings.reviewers[0], settings.reviewers[1]] },
        {
          seatFilter: '*',
          env: customEnv,
          homedir: tmp,
          timeoutMs: 4000,
          graceMs: 300,
          cleanupMs: 1500,
        },
      );
      for (let i = 0; i < 150 && !fs.existsSync(cleanupCancelPidFile); i += 1) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(fs.existsSync(cleanupCancelPidFile), true, '收尾期間取消測試的背景程序應已啟動並寫出就緒 PID');
      await new Promise((r) => setTimeout(r, 40));
      process.emit('SIGINT', 'SIGINT');
      process.emit('SIGTERM', 'SIGTERM');
      cleanupCancelRes = await p;
      assert.equal(process.exitCode, 130, '首個取消訊號 SIGINT 應將 process.exitCode 設為 130，不被後續 SIGTERM 覆寫');
    } finally {
      process.exitCode = prevExitCode;
    }
    assert.equal(cleanupCancelRes.code, 130);
    assert.equal(cleanupCancelRes.cancelled, true);
    assert.equal(cleanupCancelRes.cancelSignal, 'SIGINT');
    assert.equal(cleanupCancelRes.probes.length, 1);
    assert.equal(cleanupCancelRes.probes[0].reason, '執行已取消');
    assert.equal(fs.existsSync(secondSeatMarker), false, '收尾期間取消後不得啟動第二座位');
    const bgPid = Number(fs.readFileSync(cleanupCancelPidFile, 'utf8'));
    let bgAlive = false;
    try { process.kill(bgPid, 0); bgAlive = true; } catch { /* expected ESRCH */ }
    assert.equal(bgAlive, false, '收尾期間取消完成後背景子程序必須已終止');
    assert.equal(process.listenerCount('SIGINT'), sigintCountBefore, '不得殘留 SIGINT 監聽器');
    assert.equal(process.listenerCount('SIGTERM'), sigtermCountBefore, '不得殘留 SIGTERM 監聽器');

    // 補齊收件核驗與非零退出碼突變攔截：review 壞標頭、scan 壞標頭、以及寫出合法結論但退出碼非 0 皆必須判為失敗
    const badReviewHeaderProbe = await probeSeats(singleCodexSettings, {
      seatFilter: 'Codex',
      env: customEnv,
      homedir: tmp,
      spawnSyncImpl: (_bin, args) => {
        const outFile = /-o\s+([^\s]+)/u.exec(args[1])[1];
        fs.writeFileSync(outFile, '這不是合規複審標頭\n\n### 本輪實際用的設定\n- 測試\n\n### 清單逐項結果\n- 零發現\n');
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(badReviewHeaderProbe.probes[0].ok, false, '複審點火輸出壞標頭時必須判為點火失敗');
    assert.match(badReviewHeaderProbe.probes[0].reason, /輸出第一行不是合規標頭/u);

    const badScanHeaderProbe = await probeSeats(scannerOnlySettings, {
      seatFilter: 'Grok',
      env: { PATH: process.env.PATH },
      homedir: tmp,
      authFile: fakeAuthFile,
      grokBin: fakeGrokBin,
      spawnSyncImpl: (_bin, args) => {
        const outFile = /--out-file\s+([^\s]+)/u.exec(args[1])[1];
        fs.writeFileSync(outFile, '這不是合規掃描標頭\n\n### 驗了什麼\n- 測試\n\n### 發現\n- 零發現\n');
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(badScanHeaderProbe.probes[0].ok, false, '掃描點火輸出壞標頭時必須判為點火失敗');
    assert.match(badScanHeaderProbe.probes[0].reason, /輸出第一行不是合規標頭/u);

    const validBodyNonZeroProbe = await probeSeats(singleCodexSettings, {
      seatFilter: 'Codex',
      env: customEnv,
      homedir: tmp,
      spawnSyncImpl: (_bin, args) => {
        const outFile = /-o\s+([^\s]+)/u.exec(args[1])[1];
        const promptFile = /<\s+([^\s]+)/u.exec(args[1])[1];
        const promptLines = fs.readFileSync(promptFile, 'utf8').split('\n').slice(1);
        fs.writeFileSync(outFile, promptLines.join('\n'));
        return { status: 3, stdout: '', stderr: '' };
      },
    });
    assert.equal(validBodyNonZeroProbe.probes[0].ok, false, '即使輸出檔含合法結論正文，CLI 退出碼非 0 時仍必須判為點火失敗');
    assert.equal(validBodyNonZeroProbe.probes[0].status, 3);

    // (n) N1（續）：真控制終端機（setsid＋TIOCSCTTY）與 TIOCSWINSZ 視窗縮放（SIGWINCH）驗證——縮放不得誤判取消、不殺 CLI
    const pythonBin = defaultWhich('python3');
    assert.ok(pythonBin, '測試環境應具備 python3 以執行真 PTY TIOCSWINSZ 驗證');
    const ptyReadyFile = path.join(tmp, 'pty-cli.ready');
    const ptySettingsFile = path.join(tmp, 'pty-settings.json');
    fs.writeFileSync(
      frontCli,
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        'const args = process.argv.slice(2);',
        "const outFile = args[args.indexOf('-o') + 1];",
        "const prompt = fs.readFileSync(0, 'utf8').split('\\n').slice(1).join('\\n');",
        `fs.writeFileSync(${JSON.stringify(ptyReadyFile)}, String(process.pid));`,
        'setTimeout(() => {',
        '  fs.writeFileSync(outFile, prompt);',
        '  process.exit(0);',
        '}, 220);',
      ].join('\n'),
      { mode: 0o755 },
    );
    fs.writeFileSync(ptySettingsFile, JSON.stringify({
      ...singleCodexSettings,
      owner: 'Boss',
      mainBranch: 'main',
      backlog: { file: 'BACKLOG.md', section: '# 待辦' },
    }));
    const ptyHarness = path.join(tmp, 'pty-harness.py');
    fs.writeFileSync(
      ptyHarness,
      [
        'import fcntl, json, os, pty, select, struct, subprocess, sys, termios, time',
        'master, slave = pty.openpty()',
        'fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))',
        'resize = os.environ.get("DO_RESIZE") == "1"',
        'ready_file = os.environ["PTY_READY_FILE"]',
        'cmd = [os.environ["NODE_BIN"], os.environ["RUNNER_JS"]]',
        'def setup_ctty():',
        '    os.setsid()',
        '    try:',
        '        fcntl.ioctl(0, termios.TIOCSCTTY, 0)',
        '    except OSError:',
        '        pass',
        'proc = subprocess.Popen(cmd, stdin=slave, stdout=slave, stderr=slave, close_fds=True, preexec_fn=setup_ctty)',
        'os.close(slave)',
        'chunks = []',
        'resized = False',
        'while True:',
        '    if resize and not resized and os.path.exists(ready_file):',
        '        fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", 42, 132, 0, 0))',
        '        resized = True',
        '    r, _, _ = select.select([master], [], [], 0.02)',
        '    if r:',
        '        try:',
        '            data = os.read(master, 4096)',
        '            if data:',
        '                chunks.append(data)',
        '        except OSError:',
        '            pass',
        '    if proc.poll() is not None:',
        '        break',
        'while True:',
        '    r, _, _ = select.select([master], [], [], 0.02)',
        '    if not r:',
        '        break',
        '    try:',
        '        data = os.read(master, 4096)',
        '        if not data:',
        '            break',
        '        chunks.append(data)',
        '    except OSError:',
        '        break',
        'os.close(master)',
        'sys.stdout.write(json.dumps({"code": proc.returncode, "resized": resized, "out": b"".join(chunks).decode("utf-8", "replace")}))',
      ].join('\n'),
    );
    const ptyRunnerJs = path.join(tmp, 'pty-runner.cjs');
    fs.writeFileSync(
      ptyRunnerJs,
      [
        `const { probeSeats } = require(${JSON.stringify(preflightPath)});`,
        `const settings = ${JSON.stringify(singleCodexSettings)};`,
        '(async () => {',
        `  const res = await probeSeats(settings, { seatFilter: 'Codex', env: ${JSON.stringify(customEnv)}, homedir: ${JSON.stringify(tmp)}, timeoutMs: 3000 });`,
        '  process.exitCode = res.code;',
        "  process.stdout.write(res.lines.join('\\n') + '\\n');",
        '})();',
      ].join('\n'),
    );
    for (const doResize of ['0', '1']) {
      try { fs.unlinkSync(ptyReadyFile); } catch { /* ignore */ }
      const ptyRes = realSpawnSync(pythonBin, [ptyHarness], {
        env: {
          ...customEnv,
          DO_RESIZE: doResize,
          PTY_READY_FILE: ptyReadyFile,
          NODE_BIN: process.execPath,
          RUNNER_JS: ptyRunnerJs,
        },
        encoding: 'utf8',
      });
      assert.equal(ptyRes.status, 0, `PTY 測試腳本（DO_RESIZE=${doResize}）應正常結束：${ptyRes.stderr}`);
      const ptyParsed = JSON.parse(ptyRes.stdout);
      if (doResize === '1') {
        assert.equal(ptyParsed.resized, true, 'DO_RESIZE=1 時必須在合成 CLI 就緒後實際執行 TIOCSWINSZ 縮放');
      }
      assert.equal(ptyParsed.code, 0, `真 PTY（DO_RESIZE=${doResize}）退出碼必須為 0，不可誤判取消（實際 ${ptyParsed.code}）：${ptyParsed.out}`);
      assert.match(ptyParsed.out, /🟢 點火通過/u, `真 PTY（DO_RESIZE=${doResize}）應正常點火通過`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('⑦ probeSeats 與 detectMissingScratchTreeModule：執行期歸類空白點火樹內缺失 Node 入口腳本（固定白燈無回顯、保留已辨識失敗與非入口缺檔、🔴 > ⚪ > 🟢）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ack-preflight-runtime-'));
  try {
    // 1. 純函式單元驗證：只認退出 1、空 stdout／rawOut、整段為 Node 啟動入口未捕獲 MODULE_NOT_FOUND（requireStack: []、僅 node: 內建框架）且目標位於預先封存點火樹根內並不存在
    const realRoot = path.join(tmp, 'real-tree');
    const linkRoot = path.join(tmp, 'link-tree');
    fs.mkdirSync(realRoot, { recursive: true });
    fs.writeFileSync(path.join(realRoot, 'README.md'), 'probe\n');
    fs.symlinkSync(realRoot, linkRoot);
    const realRootResolved = fs.realpathSync(realRoot);

    const frozenRoots = [realRoot, realRootResolved];
    const frozenLinkRoots = [linkRoot, realRootResolved];
    const noPostSpawnRealpathFs = {
      lstatSync: (...a) => fs.lstatSync(...a),
      realpathSync: () => { throw new Error('執行後分類器不得重算樹根 realpath'); },
    };

    const mkNodeEntryMissingStderr = (targetPath, { includeDiagnosticsFrame = false, warningPrefix = '', nodeVersion = '26.0.0' } = {}) => {
      const frames = includeDiagnosticsFrame
        ? [
            '    at Function._resolveFilename (node:internal/modules/cjs/loader:1244:15)',
            '    at Function._load (node:internal/modules/cjs/loader:1070:27)',
            '    at TracingChannel.traceSync (node:diagnostics_channel:322:14)',
            '    at wrapModuleLoad (node:internal/modules/cjs/loader:217:24)',
            '    at Function.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:170:5)',
            '    at node:internal/main/run_main_module:36:49 {',
          ]
        : [
            '    at Module._resolveFilename (node:internal/modules/cjs/loader:1475:15)',
            '    at Module._load (node:internal/modules/cjs/loader:1261:25)',
            '    at wrapModuleLoad (node:internal/modules/cjs/loader:255:19)',
            '    at Module.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:154:5)',
            '    at node:internal/main/run_main_module:33:47 {',
          ];
      return [
        `${warningPrefix}node:internal/modules/cjs/loader:1478`,
        '  throw err;',
        '  ^',
        '',
        `Error: Cannot find module '${targetPath}'`,
        ...frames,
        "  code: 'MODULE_NOT_FOUND',",
        '  requireStack: []',
        '}',
        '',
        `Node.js v${nodeVersion}`,
        '',
      ].join('\n');
    };

    const FIXED_WHITE_REASON = '此入口依賴專案樹內腳本，空白點火樹無法進行點火檢查；請改由該座位正式入口與專案考題驗證';

    // 正例：Node 26／Node 22（含 node:diagnostics_channel）、.mjs 入口、前置 Node Warning、symlink 字面／realpath 雙根、樹內 .. 正規化；且均不回顯任何檔名或路徑
    const cjsOk = detectMissingScratchTreeModule(
      { status: 1, stdout: '', stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/grok-review.js`) },
      frozenRoots,
      { fsImpl: noPostSpawnRealpathFs },
    );
    assert.equal(cjsOk.unsupported, true);
    assert.equal(cjsOk.reason, FIXED_WHITE_REASON);
    assert.equal(Object.hasOwn(cjsOk, 'relPath'), false, '白燈結構不得附帶 stderr 擷取路徑欄位');
    assert.equal(cjsOk.reason.includes('grok-review.js'), false, '白燈診斷必須為固定靜態文案，不得回顯 stderr 檔名');
    assert.equal(cjsOk.reason.includes(realRootResolved), false, '白燈診斷不得外洩絕對路徑');

    const node22Ok = detectMissingScratchTreeModule(
      {
        status: 1,
        stdout: '',
        stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/gemini-review.js`, { includeDiagnosticsFrame: true, nodeVersion: '22.23.1' }),
      },
      frozenRoots,
      { fsImpl: noPostSpawnRealpathFs },
    );
    assert.equal(node22Ok.unsupported, true);
    assert.equal(node22Ok.reason, FIXED_WHITE_REASON);

    const mjsEntryOk = detectMissingScratchTreeModule(
      { status: 1, stdout: '', stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/esm-entry.mjs`) },
      frozenRoots,
      { fsImpl: noPostSpawnRealpathFs },
    );
    assert.equal(mjsEntryOk.unsupported, true);
    assert.equal(mjsEntryOk.reason, FIXED_WHITE_REASON);

    const withWarningOk = detectMissingScratchTreeModule(
      {
        status: 1,
        stdout: '',
        stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/warn-entry.js`, {
          warningPrefix: '(node:12345) [DEP0040] DeprecationWarning: The punycode module is deprecated.\n(Use `node --trace-deprecation ...` to show where the warning was created)\n',
        }),
      },
      frozenRoots,
      { fsImpl: noPostSpawnRealpathFs },
    );
    assert.equal(withWarningOk.unsupported, true);
    assert.equal(withWarningOk.reason, FIXED_WHITE_REASON);

    const symlinkLiteralHit = detectMissingScratchTreeModule(
      { status: 1, stdout: '', stderr: mkNodeEntryMissingStderr(`${linkRoot}/scripts/via-link.js`) },
      frozenLinkRoots,
      { fsImpl: noPostSpawnRealpathFs },
    );
    assert.equal(symlinkLiteralHit.unsupported, true);
    assert.equal(symlinkLiteralHit.reason, FIXED_WHITE_REASON);

    const symlinkRealHit = detectMissingScratchTreeModule(
      { status: 1, stdout: '', stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/via-real.js`) },
      frozenLinkRoots,
      { fsImpl: noPostSpawnRealpathFs },
    );
    assert.equal(symlinkRealHit.unsupported, true);
    assert.equal(symlinkRealHit.reason, FIXED_WHITE_REASON);

    const normInsideOk = detectMissingScratchTreeModule(
      { status: 1, stdout: '', stderr: mkNodeEntryMissingStderr(`${realRootResolved}/a/../scripts/nested.js`) },
      frozenRoots,
      { fsImpl: noPostSpawnRealpathFs },
    );
    assert.equal(normInsideOk.unsupported, true);
    assert.equal(normInsideOk.reason, FIXED_WHITE_REASON);

    // 敏感檔名單元確認：完全不回顯 token、email 或控制字元；目標檔名含 429／rate-limit／trust（含 macOS folders 路徑）仍維持 ⚪
    const esc = String.fromCharCode(0x1b);
    for (const sensitiveName of ['refresh_token=private123.js', 'privateperson@example.invalid.js', `${esc}[31mred.js`, '429.js', 'rate-limit.js', 'trust.js']) {
      const got = detectMissingScratchTreeModule(
        { status: 1, stdout: '', stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/${sensitiveName}`) },
        frozenRoots,
        { fsImpl: noPostSpawnRealpathFs },
      );
      assert.equal(got.unsupported, true, `目標檔名 ${sensitiveName} 應維持 ⚪；查 tools/preflight.js detectMissingScratchTreeModule，重跑 node --test tests/preflight.test.js`);
      assert.equal(got.reason, FIXED_WHITE_REASON);
      assert.equal(got.reason.includes(sensitiveName), false);
      assert.equal(got.reason.includes(esc), false);
    }
    const macFoldersRoot = path.join(tmp, 'folders', 'tree');
    fs.mkdirSync(macFoldersRoot, { recursive: true });
    const macFoldersRootReal = fs.realpathSync(macFoldersRoot);
    assert.equal(
      detectMissingScratchTreeModule(
        { status: 1, stdout: '', stderr: mkNodeEntryMissingStderr(`${macFoldersRootReal}/scripts/trust.js`) },
        [macFoldersRoot, macFoldersRootReal],
        { fsImpl: noPostSpawnRealpathFs },
      ).unsupported,
      true,
      '含 folders 路徑＋trust 檔名不應誤中 folder.*trust 規則；查 tools/preflight.js detectMissingScratchTreeModule，重跑 node --test tests/preflight.test.js',
    );

    // 數字位置不參與真失敗規則比對（PID 402／429、loader／框架行號欄號 402／429、預發行版 Node rc／nightly／+build 均維持 ⚪）
    for (const pid of [402, 429]) {
      const pidRes = detectMissingScratchTreeModule(
        {
          status: 1,
          stdout: '',
          stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/pid-check.js`, {
            warningPrefix: `(node:${pid}) DeprecationWarning: benign deprecation\n`,
          }),
        },
        frozenRoots,
        { fsImpl: noPostSpawnRealpathFs },
      );
      assert.equal(pidRes.unsupported, true, `PID ${pid} 之一般警告不可誤中 \\b${pid}\\b；查 tools/preflight.js detectMissingScratchTreeModule，重跑 node --test tests/preflight.test.js`);
    }
    for (const numLabel of ['402', '429']) {
      const lineColStderr = mkNodeEntryMissingStderr(`${realRootResolved}/scripts/line-check.js`)
        .replace('loader:1478', `loader:${numLabel}`)
        .replace('loader:1475:15', `loader:${numLabel}:15`)
        .replace('loader:1261:25', `loader:1261:${numLabel}`);
      assert.equal(
        detectMissingScratchTreeModule({ status: 1, stdout: '', stderr: lineColStderr }, frozenRoots, { fsImpl: noPostSpawnRealpathFs }).unsupported,
        true,
        `行號／欄號為 ${numLabel} 不可誤中 \\b${numLabel}\\b；查 tools/preflight.js detectMissingScratchTreeModule，重跑 node --test tests/preflight.test.js`,
      );
    }
    for (const prereleaseVer of ['24.0.0-rc.1', '24.0.0-nightly20261201abc', '22.23.1+build.1', '26.429.402']) {
      assert.equal(
        detectMissingScratchTreeModule(
          { status: 1, stdout: '', stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/ver-check.js`, { nodeVersion: prereleaseVer }) },
          frozenRoots,
          { fsImpl: noPostSpawnRealpathFs },
        ).unsupported,
        true,
        `合法 Node 版本 ${prereleaseVer} 應維持 ⚪；查 tools/preflight.js detectMissingScratchTreeModule，重跑 node --test tests/preflight.test.js`,
      );
    }

    // 反例：缺任一條件（非 1 退出碼、訊號、非空 stdout／rawOut、非空 requireStack、使用者堆疊、混合錯誤、非 SemVer 尾字、自由欄位內含已辨識真失敗、樹外路徑、磁碟存在、EACCES 等）皆須回 unsupported: false
    const validStderr = mkNodeEntryMissingStderr(`${realRootResolved}/scripts/x.js`);
    const validNoVersionStderr = validStderr.replace(/\n\nNode\.js v26\.0\.0\n?$/u, '\n');
    const nonEmptyRequireStackStderr = [
      'node:internal/modules/cjs/loader:1478',
      '  throw err;',
      '  ^',
      '',
      `Error: Cannot find module '${realRootResolved}/scripts/opt.cjs'`,
      'Require stack:',
      `- ${realRootResolved}/[eval]`,
      '    at Module._resolveFilename (node:internal/modules/cjs/loader:1475:15)',
      '    at [eval]:1:1 {',
      "  code: 'MODULE_NOT_FOUND',",
      `  requireStack: [ '${realRootResolved}/[eval]' ]`,
      '}',
      '',
      'Node.js v26.0.0',
    ].join('\n');
    const spoofedNodeColonFrameStderr = validStderr.replace(
      '    at Module._load (node:internal/modules/cjs/loader:1261:25)',
      '    at Object.<anonymous> (/tmp/node:internal/fake.js:1:1)',
    );
    const negativeCases = [
      ['退出 0', { status: 0, stderr: validStderr }],
      ['退出 2', { status: 2, stderr: validStderr }],
      ['退出 7', { status: 7, stderr: validStderr }],
      ['退出碼 null', { status: null, stderr: validStderr }],
      ['逾時 ETIMEDOUT', { status: 1, error: Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }), stderr: validStderr }],
      ['訊號終止', { status: 1, signal: 'SIGKILL', stderr: validStderr }],
      ['外殼訊號轉碼 128', { status: 128, stderr: validStderr }],
      ['外殼訊號轉碼 133（SIGTRAP）', { status: 133, stderr: validStderr }],
      ['外殼訊號轉碼 137（SIGKILL）', { status: 137, stderr: validStderr }],
      ['外殼訊號轉碼 143（SIGTERM）', { status: 143, stderr: validStderr }],
      ['取消執行', { status: 1, cancelled: true, stderr: validStderr }],
      ['非空 stdout', { status: 1, stdout: 'started\n', stderr: validStderr }],
      ['非空 requireStack（執行期 require 拋錯）', { status: 1, stderr: nonEmptyRequireStackStderr }],
      ['純內建框架但非空 requireStack（如 preload）', { status: 1, stderr: validStderr.replace('requireStack: []', "requireStack: [ 'internal/preload' ]") }],
      ['偽造含 node:internal 字樣的使用者路徑框架', { status: 1, stderr: spoofedNodeColonFrameStderr }],
      ['前置錯誤＋缺檔（|| 前段有實錯輸出）', { status: 1, stderr: `authentication_error: invalid_grant\n${validStderr}` }],
      ['非白名單警告前綴（AuthenticationWarning）', { status: 1, stderr: `(node:12345) AuthenticationWarning: authentication_error: invalid_grant\n${validStderr}` }],
      ['非白名單警告前綴（CustomWarning 一般訊息）', { status: 1, stderr: `(node:12345) CustomWarning: upstream probe failure\n${validStderr}` }],
      ['白名單 DeprecationWarning 內含已辨識認證失敗', { status: 1, stderr: `(node:12345) DeprecationWarning: authentication_error: invalid_grant\n${validStderr}` }],
      ['白名單 ExperimentalWarning 內含已辨識配額上限', { status: 1, stderr: `(node:12345) ExperimentalWarning: RESOURCE_EXHAUSTED 429\n${validStderr}` }],
      ['非固定字面之 trace 提示行', { status: 1, stderr: `(node:12345) DeprecationWarning: benign\n(Use \`node --trace-warnings ...\` extra text)\n${validStderr}` }],
      ['版本行同行串接認證錯誤（r6 #1）', { status: 1, stderr: `${validStderr.trimEnd()} authentication_error: invalid_grant\n` }],
      ['版本行後接非 SemVer 字元（驚嘆號）', { status: 1, stderr: `${validStderr.trimEnd()}!\n` }],
      ['版本行後接非 SemVer 字元（空白與雜字）', { status: 1, stderr: `${validStderr.trimEnd()} extra\n` }],
      ['版本行後接底線非 SemVer 字元', { status: 1, stderr: `${validStderr.trimEnd()}_dirty\n` }],
      ['無版本行時結尾大括號同行串接認證錯誤', { status: 1, stderr: `${validNoVersionStderr.trimEnd()} authentication_error: invalid_grant\n` }],
      ['無版本行時結尾大括號同行串接雜字', { status: 1, stderr: `${validNoVersionStderr.trimEnd()} extra\n` }],
      ['堆疊框架函式名稱含已辨識失敗字樣', { status: 1, stderr: validStderr.replace('at Module._load (', 'at authentication_error (') }],
      ['堆疊框架 node: 模組名含已辨識失敗字樣', { status: 1, stderr: validStderr.replace('node:internal/modules/cjs/loader:1261:25', 'node:internal/authentication_error:1261:25') }],
      ['版本預發行尾段含 -429', { status: 1, stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/x.js`, { nodeVersion: '26.0.0-429' }) }],
      ['版本預發行尾段含 -UNAUTHENTICATED', { status: 1, stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/x.js`, { nodeVersion: '26.0.0-UNAUTHENTICATED' }) }],
      ['版本預發行尾段含 --skip-trust', { status: 1, stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/x.js`, { nodeVersion: '26.0.0--skip-trust' }) }],
      ['版本建置尾段含 +invalid_grant', { status: 1, stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/x.js`, { nodeVersion: '26.0.0+invalid_grant' }) }],
      ['缺檔後接認證錯誤', { status: 1, stderr: `${validStderr}\nauthentication_error: invalid_grant\n` }],
      ['多筆缺檔（裸模組＋樹內）', { status: 1, stderr: `Error: Cannot find module 'bare-pkg'\n${validStderr}` }],
      ['已捕獲樹內缺檔＋未捕獲樹外缺檔', { status: 1, stderr: `${nonEmptyRequireStackStderr}\n${mkNodeEntryMissingStderr(`${tmp}/outside.js`)}` }],
      ['裸模組名', { status: 1, stderr: mkNodeEntryMissingStderr('no-such-pkg') }],
      ['相對路徑', { status: 1, stderr: mkNodeEntryMissingStderr('./scripts/x.js') }],
      ['可解析至樹內的相對路徑', { status: 1, stderr: mkNodeEntryMissingStderr(path.relative(process.cwd(), path.join(realRootResolved, 'scripts', 'rel-into-root.js'))) }],
      ['樹外絕對路徑', { status: 1, stderr: mkNodeEntryMissingStderr(`${tmp}/outside.js`) }],
      ['兄弟目錄前綴', { status: 1, stderr: mkNodeEntryMissingStderr(`${realRootResolved}-x/scripts/a.js`) }],
      ['.. 逃出樹根', { status: 1, stderr: mkNodeEntryMissingStderr(`${realRootResolved}/../escape.js`) }],
      ['多層 .. 逃出樹根', { status: 1, stderr: mkNodeEntryMissingStderr(`${realRootResolved}/scripts/../../escape.js`) }],
      ['指向樹根本身', { status: 1, stderr: mkNodeEntryMissingStderr(realRootResolved) }],
      ['樹內檔案實際存在於磁碟', { status: 1, stderr: mkNodeEntryMissingStderr(`${realRootResolved}/README.md`) }],
      ['只出現在 stdout（stderr 空）', { status: 1, stdout: validStderr, stderr: '' }],
      ['裸單行無 Node 入口框架', { status: 1, stderr: `Error: Cannot find module '${realRootResolved}/scripts/x.js'\n` }],
      ['超過 16 KiB 上限之 stderr', { status: 1, stderr: `${'(node:1) DeprecationWarning: ' + 'x'.repeat(17000) + '\n'}${validStderr}` }],
      ['sh 127 非 Node 簽章', { status: 127, stderr: `/bin/sh: ${realRootResolved}/scripts/x.sh: No such file or directory` }],
      ['Python can\'t open file 非 Node 簽章', { status: 2, stderr: `python3: can't open file '${realRootResolved}/scripts/x.py': [Errno 2] No such file or directory` }],
    ];
    for (const [label, resObj] of negativeCases) {
      const got = detectMissingScratchTreeModule(resObj, frozenRoots, { fsImpl: noPostSpawnRealpathFs });
      assert.equal(got.unsupported, false, `反例「${label}」不得誤判為 ⚪；查 tools/preflight.js detectMissingScratchTreeModule，重跑 node --test tests/preflight.test.js`);
    }
    assert.equal(
      detectMissingScratchTreeModule({ status: 1, stdout: '', stderr: validStderr }, frozenRoots, { fsImpl: noPostSpawnRealpathFs, rawOut: 'partial output' }).unsupported,
      false,
      '輸出檔已有內容（rawOut 非空）時不得歸類 ⚪',
    );
    const eaccesFs = {
      lstatSync: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); },
    };
    assert.equal(
      detectMissingScratchTreeModule(
        { status: 1, stdout: '', stderr: validStderr },
        frozenRoots,
        { fsImpl: eaccesFs },
      ).unsupported,
      false,
      '無法確認檔案不存在（EACCES）時不得歸類 ⚪',
    );

    // 2. summarizeProbeFailure：樹外／裸模組名／相對路徑之 Cannot find module 歸類為 MODULE_NOT_FOUND，不外洩路徑也不誤診登入失敗
    const modErrSummary = summarizeProbeFailure(
      { status: 1, stdout: '', stderr: "Error: Cannot find module '/private/tmp/ack-probe/outside/cli.js'\ncode: 'MODULE_NOT_FOUND'" },
      '',
      null,
    );
    assert.match(modErrSummary, /MODULE_NOT_FOUND/u);
    assert.doesNotMatch(modErrSummary, /登入與連線狀態|\/private\/tmp/u);

    // 3. probeSeats 真實 /bin/sh -c 端對端驗證
    const pythonBin = defaultWhich('python3');
    assert.ok(pythonBin, '測試環境應具備 python3 以執行 Python -m 模組入口點火驗證');
    const binDir = path.join(tmp, 'bin');
    const pyModDir = path.join(tmp, 'pymods');
    const auditCliDir = path.join(tmp, 'audit-cli-dir');
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(pyModDir, { recursive: true });
    fs.mkdirSync(auditCliDir, { recursive: true });

    const fakeClaude = path.join(binDir, 'claude');
    fs.writeFileSync(
      fakeClaude,
      [
        '#!/bin/sh',
        'prompt="$2"',
        'printf "%s\\n" "$prompt" | tail -n +2',
      ].join('\n') + '\n',
      { mode: 0o755 },
    );
    const fakeScanner = path.join(binDir, 'fake-scan-cli');
    fs.writeFileSync(
      fakeScanner,
      [
        '#!/bin/sh',
        'prompt_file="$1"',
        'out_file="$2"',
        'tail -n +2 "$prompt_file" > "$out_file"',
      ].join('\n') + '\n',
      { mode: 0o755 },
    );
    const fakeNodeCli = path.join(auditCliDir, 'fake-node-cli.cjs');
    fs.writeFileSync(
      fakeNodeCli,
      [
        "const fs = require('node:fs');",
        "const lines = fs.readFileSync(process.argv[2], 'utf8').split('\\n').slice(1).join('\\n');",
        'fs.writeFileSync(process.argv[3], lines);',
      ].join('\n') + '\n',
    );
    const noisyOkCli = path.join(auditCliDir, 'noisy-ok-cli.cjs');
    fs.writeFileSync(
      noisyOkCli,
      [
        "const fs = require('node:fs');",
        "process.stderr.write(`Error: Cannot find module '${process.cwd()}/scripts/ignored-on-zero.js'\\n`);",
        "const lines = fs.readFileSync(process.argv[2], 'utf8').split('\\n').slice(1).join('\\n');",
        'fs.writeFileSync(process.argv[3], lines);',
      ].join('\n') + '\n',
    );
    const timeoutWithMissingStderrCli = path.join(auditCliDir, 'timeout-stderr-cli.cjs');
    fs.writeFileSync(
      timeoutWithMissingStderrCli,
      [
        "process.stderr.write(`Error: Cannot find module '${process.cwd()}/scripts/never-white-on-timeout.js'\\n`);",
        'setTimeout(() => process.exit(1), 5000);',
      ].join('\n') + '\n',
    );
    const fakePyMod = path.join(pyModDir, 'audit_python_cli.py');
    fs.writeFileSync(
      fakePyMod,
      [
        'import sys',
        'prompt_file, out_file = sys.argv[-2], sys.argv[-1]',
        'with open(prompt_file, "r", encoding="utf-8") as f:',
        '    body = "\\n".join(f.read().split("\\n")[1:])',
        'with open(out_file, "w", encoding="utf-8") as f:',
        '    f.write(body)',
      ].join('\n') + '\n',
    );
    const outsideMissingPath = path.join(tmp, 'outside-missing-cli.js');
    const rerootExternalDirRaw = path.join(tmp, 'reroot-external-dir');
    fs.mkdirSync(rerootExternalDirRaw, { recursive: true });
    const rerootExternalDir = fs.realpathSync(rerootExternalDirRaw);
    const rerootExternalCli = path.join(auditCliDir, 'reroot-external-cli.cjs');
    fs.writeFileSync(
      rerootExternalCli,
      [
        "const fs = require('node:fs');",
        "const path = require('node:path');",
        "const { spawnSync } = require('node:child_process');",
        'const treeDir = process.argv[2];',
        'const extDir = process.argv[3];',
        'fs.renameSync(treeDir, `${treeDir}.original`);',
        'fs.symlinkSync(extDir, treeDir);',
        "const r = spawnSync(process.execPath, [path.join(extDir, 'audit-missing-external.cjs')], { stdio: 'inherit' });",
        'process.exit(r.status === null ? 1 : r.status);',
      ].join('\n') + '\n',
    );
    const realTmpBase = path.join(tmp, 'real-tmp-base');
    const aliasTmpBase = path.join(tmp, 'alias-tmp-base');
    fs.mkdirSync(realTmpBase, { recursive: true });
    fs.symlinkSync(realTmpBase, aliasTmpBase);
    const realTmpBaseResolved = fs.realpathSync(realTmpBase);
    const aliasTmpMissingCli = path.join(auditCliDir, 'alias-tmp-missing-cli.cjs');
    fs.writeFileSync(
      aliasTmpMissingCli,
      [
        "const path = require('node:path');",
        "const { spawnSync } = require('node:child_process');",
        'const reviewTreeReal = process.argv[2];',
        'const realBase = process.argv[3];',
        'const aliasBase = process.argv[4];',
        'const relUnderReal = path.relative(realBase, reviewTreeReal);',
        "const aliasMissing = path.join(aliasBase, relUnderReal, 'scripts', 'via-alias.js');",
        "const r = spawnSync(process.execPath, [aliasMissing], { stdio: 'inherit' });",
        'process.exit(r.status === null ? 1 : r.status);',
      ].join('\n') + '\n',
    );
    const caughtThenAuthCli = path.join(auditCliDir, 'caught-then-auth.cjs');
    fs.writeFileSync(
      caughtThenAuthCli,
      [
        "const path = require('node:path');",
        'const exitCode = Number(process.argv[2] || 7);',
        "try { require(path.join(process.cwd(), 'scripts', 'optional-fallback.cjs')); } catch (err) { console.error(err); }",
        "console.error('authentication_error: invalid_grant');",
        'process.exit(exitCode);',
      ].join('\n') + '\n',
    );
    const caughtThenOutsideCli = path.join(auditCliDir, 'caught-then-outside.cjs');
    fs.writeFileSync(
      caughtThenOutsideCli,
      [
        "const path = require('node:path');",
        'const outsideTarget = process.argv[2];',
        "try { require(path.join(process.cwd(), 'scripts', 'optional-fallback.cjs')); } catch (err) { console.error(err); }",
        'require(outsideTarget);',
      ].join('\n') + '\n',
    );
    const caughtThenTypeErrCli = path.join(auditCliDir, 'caught-then-typeerr.cjs');
    fs.writeFileSync(
      caughtThenTypeErrCli,
      [
        "const path = require('node:path');",
        "try { require(path.join(process.cwd(), 'scripts', 'optional-fallback.cjs')); } catch (err) { console.error(err); }",
        "throw new TypeError('unexpected runtime failure');",
      ].join('\n') + '\n',
    );
    const ansiEntryLauncher = path.join(auditCliDir, 'ansi-entry-launcher.cjs');
    fs.writeFileSync(
      ansiEntryLauncher,
      [
        "const path = require('node:path');",
        "const { spawnSync } = require('node:child_process');",
        'const treeDir = process.argv[2];',
        "const target = path.join(treeDir, 'scripts', String.fromCharCode(0x1b) + '[31mred.js');",
        "const r = spawnSync(process.execPath, [target], { stdio: 'inherit' });",
        'process.exit(r.status === null ? 1 : r.status);',
      ].join('\n') + '\n',
    );
    const ansiRequireLauncher = path.join(auditCliDir, 'ansi-require-launcher.cjs');
    fs.writeFileSync(
      ansiRequireLauncher,
      [
        "const path = require('node:path');",
        'const treeDir = process.argv[2];',
        "require(path.join(treeDir, 'scripts', String.fromCharCode(0x1b) + '[31mred.js'));",
      ].join('\n') + '\n',
    );
    const versionTailAuthCli = path.join(auditCliDir, 'version-tail-auth.cjs');
    fs.writeFileSync(
      versionTailAuthCli,
      [
        "const { spawnSync } = require('node:child_process');",
        "const path = require('node:path');",
        'const treeDir = process.argv[2];',
        'const sep = process.argv[3] === "newline" ? "\\n" : " ";',
        "const r = spawnSync(process.execPath, [path.join(treeDir, 'optional-wrapper.js')], { encoding: 'utf8' });",
        'process.stderr.write(r.stderr.trimEnd());',
        "process.stderr.write(sep + 'authentication_error: invalid_grant\\n');",
        'process.exit(1);',
      ].join('\n') + '\n',
    );
    const customEnv = {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH || '/usr/bin:/bin'}`,
      PYTHONPATH: pyModDir,
      PYTHONDONTWRITEBYTECODE: '1',
      AUDIT_CLI_DIR: auditCliDir,
    };
    delete customEnv.NODE_NO_WARNINGS;
    delete customEnv.NODE_OPTIONS;

    const mkReviewer = (participant, command, source = 'Node CLI') => ({
      participant,
      source,
      strongest: 'm1',
      maxEffort: 'max',
      command,
    });
    const seatSpecs = [
      // r1–r4 曾被靜態誤拒與官方入口（全部必須實跑 1 次並 🟢 通過）
      mkReviewer('Claude', 'cd {reviewTree} && claude -p "$(cat {promptFile})" --model {model} --effort {effort} --permission-mode dontAsk --add-dir {mutationCopy} --disallowedTools \'Write,Edit(/{reviewTree}/**)\' < /dev/null > {outFile}', 'Claude CLI'),
      mkReviewer('NodeCondSpace', `cd {reviewTree} && node --conditions production ${JSON.stringify(fakeNodeCli)} {promptFile} {outFile}`),
      mkReviewer('NodeCondEq', `cd {reviewTree} && node --conditions=production ${JSON.stringify(fakeNodeCli)} {promptFile} {outFile}`),
      mkReviewer('NodeCondShort', `cd {reviewTree} && node -C production ${JSON.stringify(fakeNodeCli)} {promptFile} {outFile}`),
      mkReviewer('NodeInlineEsm', 'cd {reviewTree} && node --input-type module -e "import fs from \'node:fs\';fs.writeFileSync(process.argv[2],fs.readFileSync(process.argv[1],\'utf8\').split(\'\\n\').slice(1).join(\'\\n\'))" {promptFile} {outFile}'),
      mkReviewer('NodeReportDirSpace', `cd {reviewTree} && node --report-directory ./reports ${JSON.stringify(fakeNodeCli)} {promptFile} {outFile}`),
      mkReviewer('NodeReportDirEq', `cd {reviewTree} && node --report-directory=./reports ${JSON.stringify(fakeNodeCli)} {promptFile} {outFile}`),
      mkReviewer('NodeReportFileSpace', `cd {reviewTree} && node --report-filename reports/report.json ${JSON.stringify(fakeNodeCli)} {promptFile} {outFile}`),
      mkReviewer('NodeReportFileEq', `cd {reviewTree} && node --report-filename=reports/report.json ${JSON.stringify(fakeNodeCli)} {promptFile} {outFile}`),
      mkReviewer('NodeEnvOptional', `cd {reviewTree} && node --env-file-if-exists ./.missing-env ${JSON.stringify(fakeNodeCli)} {promptFile} {outFile}`),
      mkReviewer('NodeUnlistedPathFlag', `cd {reviewTree} && node --trace-event-file-pattern ./trace.log ${JSON.stringify(fakeNodeCli)} {promptFile} {outFile}`),
      mkReviewer('PyModPlain', 'cd {reviewTree} && python3 -m audit_python_cli hello {promptFile} {outFile}', 'Python CLI'),
      mkReviewer('PyModRelPath', 'cd {reviewTree} && python3 -m audit_python_cli ./output.json {promptFile} {outFile}', 'Python CLI'),
      mkReviewer('PyModSlashPrompt', 'cd {reviewTree} && python3 -m audit_python_cli "Answer with output/result.json" {promptFile} {outFile}', 'Python CLI'),
      mkReviewer('EnvVarPath', 'cd {reviewTree} && node "$AUDIT_CLI_DIR/fake-node-cli.cjs" {promptFile} {outFile}'),
      mkReviewer('EnvVarBracesPath', 'cd {reviewTree} && node "${AUDIT_CLI_DIR}/fake-node-cli.cjs" {promptFile} {outFile}'),
      mkReviewer('FallbackPrimaryOk', `cd {reviewTree} && node ${JSON.stringify(fakeNodeCli)} {promptFile} {outFile} || node {reviewTree}/scripts/missing.js`),
      mkReviewer('ExitZeroNoisyStderr', `cd {reviewTree} && node ${JSON.stringify(noisyOkCli)} {promptFile} {outFile}`),
      // ⚪ 正例（固定靜態白燈，絕不回顯 stderr 檔名）
      mkReviewer('Grok', 'node {reviewTree}/scripts/grok-review.js --model {model} --effort {effort} --review-tree {reviewTree} --mutation-copy {mutationCopy} --prompt-file {promptFile} --out-file {outFile} --change {change} --project {project}', 'Grok CLI'),
      mkReviewer('Gemini', 'node {reviewTree}/scripts/gemini-review.js --model {model} --effort {effort} --review-tree {reviewTree} --mutation-copy {mutationCopy} --prompt-file {promptFile} --out-file {outFile} --change {change} --project {project}', 'Gemini CLI'),
      mkReviewer('RelNodeWrapper', 'cd {reviewTree} && node scripts/x.js --out-file {outFile}'),
      mkReviewer('EsmEntryWrapper', 'cd {reviewTree} && node scripts/esm-entry.mjs --out-file {outFile}'),
      mkReviewer('FallbackPrimaryFail', 'cd {reviewTree} && node -e "process.exit(1)" || node {reviewTree}/scripts/fallback-missing.js'),
      mkReviewer('BenignDeprecationWarningEntry', 'cd {reviewTree} && node -e "process.emitWarning(\'benign deprecation\',\'DeprecationWarning\')" && node {reviewTree}/scripts/missing-after-depwarn.js'),
      mkReviewer('Target429Entry', 'cd {reviewTree} && node scripts/429.js'),
      mkReviewer('TargetRateLimitEntry', 'cd {reviewTree} && node scripts/rate-limit.js'),
      mkReviewer('TargetTrustEntry', 'cd {reviewTree} && node scripts/trust.js'),
      mkReviewer('MixedOk', 'node {reviewTree}/scripts/mixed-review.js --out-file {outFile}', 'Mixed CLI'),
      mkReviewer('MixedFail', 'node {reviewTree}/scripts/mixed-review.js --out-file {outFile}', 'Mixed CLI'),
      mkReviewer('PreSpawnAliasMissing', `node ${JSON.stringify(aliasTmpMissingCli)} {reviewTree} ${JSON.stringify(realTmpBaseResolved)} ${JSON.stringify(aliasTmpBase)}`),
      // ⚪ 敏感檔名不回顯（token、email、ANSI 控制字元）
      mkReviewer('SensitiveTokenEntry', 'cd {reviewTree} && node scripts/refresh_token=private123.js'),
      mkReviewer('SensitiveEmailEntry', 'cd {reviewTree} && node scripts/privateperson@example.invalid.js'),
      mkReviewer('SensitiveAnsiEntry', `node ${JSON.stringify(ansiEntryLauncher)} {reviewTree}`),
      // 🔴 執行期 require 敏感檔名（非空 requireStack → 🔴 且同樣不回顯）
      mkReviewer('SensitiveTokenRequire', 'cd {reviewTree} && node -e "require(process.cwd() + \'/scripts/refresh_token=private123.js\')"'),
      mkReviewer('SensitiveEmailRequire', 'cd {reviewTree} && node -e "require(process.cwd() + \'/scripts/privateperson@example.invalid.js\')"'),
      mkReviewer('SensitiveAnsiRequire', `node ${JSON.stringify(ansiRequireLauncher)} {reviewTree}`),
      // 🔴 混合失敗反例（不得被先前的樹內缺檔遮蔽）
      mkReviewer('CaughtThenAuthExit7', `cd {reviewTree} && node ${JSON.stringify(caughtThenAuthCli)} 7`),
      mkReviewer('CaughtThenAuthExit1', `cd {reviewTree} && node ${JSON.stringify(caughtThenAuthCli)} 1`),
      mkReviewer('CaughtThenOutsideMissing', `cd {reviewTree} && node ${JSON.stringify(caughtThenOutsideCli)} ${JSON.stringify(outsideMissingPath)}`),
      mkReviewer('CaughtThenTypeError', `cd {reviewTree} && node ${JSON.stringify(caughtThenTypeErrCli)}`),
      mkReviewer('FallbackPrimaryAuthFail', 'cd {reviewTree} && node -e "console.error(\'authentication_error: invalid_grant\'); process.exit(1)" || node {reviewTree}/scripts/fallback-missing.js'),
      mkReviewer('AuthWarningThenFallback', 'cd {reviewTree} && node -e "process.emitWarning(\'authentication_error: invalid_grant\',\'AuthenticationWarning\');process.exitCode=7" || node {reviewTree}/scripts/missing-entry.cjs'),
      mkReviewer('DeprecationAuthWarningThenFallback', 'cd {reviewTree} && node -e "process.emitWarning(\'authentication_error: invalid_grant\',\'DeprecationWarning\');process.exitCode=7" || node {reviewTree}/scripts/missing-entry.cjs'),
      mkReviewer('VersionTailSameLineAuth', `node ${JSON.stringify(versionTailAuthCli)} {reviewTree} inline`),
      mkReviewer('VersionTailNewlineAuth', `node ${JSON.stringify(versionTailAuthCli)} {reviewTree} newline`),
      mkReviewer('StdoutBeforeMissing', 'cd {reviewTree} && printf "started\\n" && node scripts/missing-after-stdout.js'),
      mkReviewer('OutFileBeforeMissing', 'cd {reviewTree} && node -e "require(\'node:fs\').writeFileSync(process.argv[1], \'partial\')" {outFile} && node scripts/missing-after-out.js'),
      // 🔴 既有反例
      mkReviewer('OutsideMissing', `node ${JSON.stringify(outsideMissingPath)} {outFile}`),
      mkReviewer('BarePkgMissing', 'node -e "require(\'no-such-bare-pkg-xyz\')"'),
      mkReviewer('ExistingInsideTree', 'cd {reviewTree} && node -e "process.stderr.write(\'Error: Cannot find module \\\'\' + process.cwd() + \'/README.md\\\'\\n\'); process.exit(1)"'),
      mkReviewer('SiblingPrefix', 'cd {reviewTree} && node -e "process.stderr.write(\'Error: Cannot find module \\\'\' + process.cwd() + \'-x/scripts/a.js\\\'\\n\'); process.exit(1)"'),
      mkReviewer('DotDotEscape', 'cd {reviewTree} && node -e "process.stderr.write(\'Error: Cannot find module \\\'\' + process.cwd() + \'/../escape.js\\\'\\n\'); process.exit(1)"'),
      mkReviewer('TimeoutMissingStderr', `cd {reviewTree} && node ${JSON.stringify(timeoutWithMissingStderrCli)}`),
      mkReviewer('SignalTermMissing', 'cd {reviewTree} && node -e "try { require(process.argv[1]); } catch (e) { console.error(e); } process.kill(process.pid, \'SIGTERM\');" {reviewTree}/scripts/missing.cjs'),
      mkReviewer('SignalKillMissing', 'cd {reviewTree} && node -e "try { require(process.argv[1]); } catch (e) { console.error(e); } process.kill(process.pid, \'SIGKILL\');" {reviewTree}/scripts/missing.cjs'),
      mkReviewer('AbortUncaughtMissing', 'cd {reviewTree} && node --abort-on-uncaught-exception {reviewTree}/scripts/missing.cjs'),
      mkReviewer('MixedSignalStopsScan', 'cd {reviewTree} && node -e "try { require(process.argv[1]); } catch (e) { console.error(e); } process.kill(process.pid, \'SIGTERM\');" {reviewTree}/scripts/missing.cjs', 'Mixed CLI'),
      mkReviewer('RerootExternalMissing', `node ${JSON.stringify(rerootExternalCli)} {reviewTree} ${JSON.stringify(rerootExternalDir)}`),
      mkReviewer('MixedRerootStopsScan', `node ${JSON.stringify(rerootExternalCli)} {reviewTree} ${JSON.stringify(rerootExternalDir)}`, 'Mixed CLI'),
    ];
    const baseParticipants = [
      { id: 'William', role: '裁示者（人）', account: 'owner' },
      ...seatSpecs.map((r) => ({ id: r.participant, role: `AI ${r.participant}`, account: 'owner' })),
    ];
    const settings = {
      platform: { project: 'example/finance' },
      participants: baseParticipants,
      reviewers: seatSpecs,
      scanner: {
        participant: 'MixedOk',
        tool: 'Mixed 掃描',
        source: 'Mixed CLI',
        strongest: 'm1',
        maxEffort: 'max',
        command: 'fake-scan-cli {promptFile} {outFile}',
      },
    };
    const mixedFailSettings = {
      ...settings,
      scanner: {
        participant: 'MixedFail',
        tool: 'Mixed 失敗掃描',
        source: 'Mixed CLI',
        strongest: 'm1',
        maxEffort: 'max',
        command: 'node -e "require(\'no-such-scan-pkg-xyz\')"',
      },
    };
    const mixedSignalSettings = {
      ...settings,
      scanner: {
        participant: 'MixedSignalStopsScan',
        tool: 'Mixed 訊號中止對照掃描',
        source: 'Mixed CLI',
        strongest: 'm1',
        maxEffort: 'max',
        command: 'fake-scan-cli {promptFile} {outFile}',
      },
    };
    const mixedRerootSettings = {
      ...settings,
      scanner: {
        participant: 'MixedRerootStopsScan',
        tool: 'Mixed 換向中止對照掃描',
        source: 'Mixed CLI',
        strongest: 'm1',
        maxEffort: 'max',
        command: 'fake-scan-cli {promptFile} {outFile}',
      },
    };

    let spawnCalls = 0;
    const trackingSpawn = (...args) => {
      spawnCalls += 1;
      return spawn(...args);
    };

    // (a) r1–r4 全部合法回歸入口＋退出 0 但 stderr 含缺檔字樣：一律實跑 1 次並 🟢 通過收件
    for (const seatName of [
      'Claude',
      'NodeCondSpace',
      'NodeCondEq',
      'NodeCondShort',
      'NodeInlineEsm',
      'NodeReportDirSpace',
      'NodeReportDirEq',
      'NodeReportFileSpace',
      'NodeReportFileEq',
      'NodeEnvOptional',
      'NodeUnlistedPathFlag',
      'PyModPlain',
      'PyModRelPath',
      'PyModSlashPrompt',
      'EnvVarPath',
      'EnvVarBracesPath',
      'FallbackPrimaryOk',
      'ExitZeroNoisyStderr',
    ]) {
      spawnCalls = 0;
      const res = await probeSeats(settings, { seatFilter: seatName, env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
      assert.equal(spawnCalls, 1, `${seatName} 須實際執行 /bin/sh -c 點火 1 次；查 tools/preflight.js probeSeats，重跑 node --test tests/preflight.test.js`);
      assert.equal(res.probes[0].ok, true, `${seatName} 應正常點火通過：${res.lines.join('\n')}`);
      assert.equal(res.probes[0].status, 0);
      assert.match(res.lines.join('\n'), /🟢 點火通過.*prepareVerdict/u);
    }

    // (b) ⚪ 正例：Grok／Gemini 專案包裝腳本、cd 後相對路徑、.mjs 入口、靜默失敗後樹內備援缺檔、spawn 前已存在之 symlink TMPDIR 根別名；固定白燈不回顯檔名
    for (const [seatName, forbiddenName] of [
      ['Grok', 'grok-review.js'],
      ['Gemini', 'gemini-review.js'],
      ['RelNodeWrapper', 'scripts/x.js'],
      ['EsmEntryWrapper', 'esm-entry.mjs'],
      ['FallbackPrimaryFail', 'fallback-missing.js'],
      ['BenignDeprecationWarningEntry', 'missing-after-depwarn.js'],
      ['Target429Entry', '429.js'],
      ['TargetRateLimitEntry', 'rate-limit.js'],
      ['TargetTrustEntry', 'trust.js'],
    ]) {
      spawnCalls = 0;
      const res = await probeSeats(settings, { seatFilter: seatName, env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
      assert.equal(spawnCalls, 1, `${seatName} 採真實點火後歸類，應實際 spawn 1 次`);
      assert.equal(res.code, 0);
      assert.equal(res.probes[0].ok, false, `${seatName} 無法點火時不得假綠成 ok: true`);
      assert.equal(res.probes[0].unsupported, true, `${seatName} 須標記 unsupported: true`);
      assert.equal(res.probes[0].status, null);
      assert.equal(res.probes[0].reason, FIXED_WHITE_REASON);
      const text = res.lines.join('\n');
      assert.match(text, /⚪ 此入口無法點火檢查/u);
      assert.equal(text.includes(forbiddenName), false, `${seatName} 白燈輸出不得回顯 stderr 檔名 ${forbiddenName}：${text}`);
      assert.doesNotMatch(text, /登入與連線狀態|🔴 點火失敗|ack-probe-/u, `${seatName} 不可誤報登入失敗或外洩暫存樹絕對路徑`);
    }

    // (b2) 敏感檔名零回顯回歸（token、email、ANSI ESC 控制字元）：入口缺檔歸 ⚪ 且不回顯；執行期 require 歸 🔴 且同樣不回顯
    for (const [seatName, needle] of [
      ['SensitiveTokenEntry', 'refresh_token=private123'],
      ['SensitiveEmailEntry', 'privateperson@example.invalid'],
      ['SensitiveAnsiEntry', esc],
    ]) {
      spawnCalls = 0;
      const res = await probeSeats(settings, { seatFilter: seatName, env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
      assert.equal(spawnCalls, 1);
      assert.equal(res.probes[0].ok, false);
      assert.equal(res.probes[0].unsupported, true, `${seatName} 入口缺檔應歸 ⚪`);
      assert.equal(res.probes[0].status, null);
      assert.equal(res.probes[0].reason, FIXED_WHITE_REASON);
      const text = res.lines.join('\n');
      assert.equal(text.includes(needle), false, `${seatName} 終端輸出不得回顯敏感字串`);
      assert.equal(res.probes[0].reason.includes(needle), false, `${seatName} probes.reason 不得回顯敏感字串`);
      assert.equal(text.includes('[31m'), false);
    }
    for (const [seatName, needle] of [
      ['SensitiveTokenRequire', 'refresh_token=private123'],
      ['SensitiveEmailRequire', 'privateperson@example.invalid'],
      ['SensitiveAnsiRequire', esc],
    ]) {
      spawnCalls = 0;
      const res = await probeSeats(settings, { seatFilter: seatName, env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
      assert.equal(spawnCalls, 1);
      assert.equal(res.probes[0].ok, false);
      assert.notEqual(res.probes[0].unsupported, true, `${seatName} 執行期 require 缺檔（非空 requireStack）不得歸 ⚪`);
      assert.equal(res.probes[0].status, 1);
      const text = res.lines.join('\n');
      assert.match(text, /🔴 點火失敗.*MODULE_NOT_FOUND/u);
      assert.equal(text.includes(needle), false, `${seatName} 終端輸出不得回顯敏感字串`);
      assert.equal(res.probes[0].reason.includes(needle), false, `${seatName} probes.reason 不得回顯敏感字串`);
      assert.equal(text.includes('[31m'), false);
    }

    const prevTmpdir = process.env.TMPDIR;
    process.env.TMPDIR = aliasTmpBase;
    try {
      spawnCalls = 0;
      const aliasRes = await probeSeats(settings, { seatFilter: 'PreSpawnAliasMissing', env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
      assert.equal(spawnCalls, 1);
      assert.equal(aliasRes.probes[0].ok, false);
      assert.equal(aliasRes.probes[0].unsupported, true, `spawn 前已存在的 TMPDIR symlink 根別名須可辨識為 ⚪：${aliasRes.lines.join('\n')}`);
      assert.equal(aliasRes.probes[0].status, null);
      assert.equal(aliasRes.probes[0].reason, FIXED_WHITE_REASON);
      assert.match(aliasRes.lines.join('\n'), /⚪ 此入口無法點火檢查/u);
      assert.doesNotMatch(aliasRes.lines.join('\n'), /ack-probe-|via-alias\.js/u);
    } finally {
      if (prevTmpdir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = prevTmpdir;
    }

    // (c) 混合座位：🟢＋⚪ 歸 ⚪ 部分入口無法點火檢查（partialOk: true）；🔴＋⚪ 則 🔴 優先於 ⚪
    spawnCalls = 0;
    const mixedOkRes = await probeSeats(settings, { seatFilter: 'MixedOk', env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
    assert.equal(spawnCalls, 2, '混合座位兩個角色皆應真實執行');
    assert.equal(mixedOkRes.probes[0].ok, false);
    assert.equal(mixedOkRes.probes[0].unsupported, true);
    assert.equal(mixedOkRes.probes[0].partialOk, true);
    assert.equal(mixedOkRes.probes[0].status, 0);
    assert.match(mixedOkRes.lines.join('\n'), /⚪ 部分入口無法點火檢查.*prepareScan.*此入口依賴專案樹內腳本/u);
    assert.doesNotMatch(mixedOkRes.lines.join('\n'), /ack-probe-|mixed-review\.js/u);

    spawnCalls = 0;
    const mixedFailRes = await probeSeats(mixedFailSettings, { seatFilter: 'MixedFail', env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
    assert.equal(spawnCalls, 2);
    assert.equal(mixedFailRes.probes[0].ok, false);
    assert.notEqual(mixedFailRes.probes[0].unsupported, true, '任一角色為 🔴 時座位必須為 🔴（🔴 優先於 ⚪）');
    assert.match(mixedFailRes.lines.join('\n'), /🔴 點火失敗.*MODULE_NOT_FOUND/u);

    // (c2) 同程序混合失敗回歸：已捕獲樹內缺檔後接認證失敗（退 7 與退 1）、未捕獲樹外缺檔、TypeError、|| 前段認證錯、非空 stdout／outFile 均須保留 🔴 與原退出碼
    for (const [seatName, expectedStatus, expectedReasonRe] of [
      ['CaughtThenAuthExit7', 7, /認證失敗/u],
      ['CaughtThenAuthExit1', 1, /認證失敗/u],
      ['CaughtThenOutsideMissing', 1, /MODULE_NOT_FOUND/u],
      ['CaughtThenTypeError', 1, /MODULE_NOT_FOUND|CLI 執行失敗/u],
      ['FallbackPrimaryAuthFail', 1, /認證失敗/u],
      ['AuthWarningThenFallback', 1, /認證失敗/u],
      ['DeprecationAuthWarningThenFallback', 1, /認證失敗/u],
      ['VersionTailSameLineAuth', 1, /認證失敗/u],
      ['VersionTailNewlineAuth', 1, /認證失敗/u],
      ['StdoutBeforeMissing', 1, /MODULE_NOT_FOUND/u],
      ['OutFileBeforeMissing', 1, /MODULE_NOT_FOUND/u],
    ]) {
      spawnCalls = 0;
      const res = await probeSeats(settings, { seatFilter: seatName, env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
      assert.equal(spawnCalls, 1);
      assert.equal(res.probes[0].ok, false);
      assert.notEqual(res.probes[0].unsupported, true, `混合失敗 ${seatName} 不可被樹內缺檔遮蔽為 ⚪：${res.lines.join('\n')}`);
      assert.equal(res.probes[0].status, expectedStatus, `${seatName} 應保留原退出碼 ${expectedStatus}`);
      assert.match(res.probes[0].reason, expectedReasonRe, `${seatName} 應保留真實失敗診斷：${res.probes[0].reason}`);
      const text = res.lines.join('\n');
      assert.match(text, new RegExp(`🔴 點火失敗.*退 ${expectedStatus}`, 'u'));
      assert.doesNotMatch(text, /optional-fallback\.cjs|optional-wrapper\.js|outside-missing-cli|ack-probe-/u);
    }

    // (d) 🔴 既有反例：樹外缺檔、裸模組名、樹內檔案存在、兄弟前綴、.. 逃出樹根、執行期換向樹外根、逾時、真實外殼訊號終止與雙角色中止
    for (const seatName of ['OutsideMissing', 'BarePkgMissing', 'ExistingInsideTree', 'SiblingPrefix', 'DotDotEscape', 'RerootExternalMissing']) {
      spawnCalls = 0;
      const res = await probeSeats(settings, { seatFilter: seatName, env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
      assert.equal(spawnCalls, 1);
      assert.equal(res.probes[0].ok, false);
      assert.notEqual(res.probes[0].unsupported, true, `反例 ${seatName} 不得歸類為 ⚪`);
      assert.equal(res.probes[0].status, 1, `反例 ${seatName} 應保留原退出碼 1`);
      const text = res.lines.join('\n');
      assert.match(text, /🔴 點火失敗.*MODULE_NOT_FOUND/u, `反例 ${seatName} 應維持 🔴 並標註 MODULE_NOT_FOUND：${text}`);
      assert.doesNotMatch(text, /登入與連線狀態|ack-probe-|outside-missing-cli|audit-missing-external/u, `反例 ${seatName} 不可誤診登入失敗或外洩絕對路徑`);
    }

    spawnCalls = 0;
    const mixedRerootRes = await probeSeats(mixedRerootSettings, { seatFilter: 'MixedRerootStopsScan', env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
    assert.equal(spawnCalls, 1, '執行期間把根換向樹外後缺檔必須立刻以 🔴 結束，不得繼續啟動後續掃描角色');
    assert.equal(mixedRerootRes.probes[0].ok, false);
    assert.notEqual(mixedRerootRes.probes[0].unsupported, true);
    assert.notEqual(mixedRerootRes.probes[0].partialOk, true);
    assert.equal(mixedRerootRes.probes[0].status, 1);
    assert.match(mixedRerootRes.lines.join('\n'), /🔴 點火失敗.*退 1.*MODULE_NOT_FOUND/u);

    for (const [seatName, expectedCode] of [
      ['SignalTermMissing', 143],
      ['SignalKillMissing', 137],
      ['AbortUncaughtMissing', null],
    ]) {
      spawnCalls = 0;
      const res = await probeSeats(settings, { seatFilter: seatName, env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
      assert.equal(spawnCalls, 1);
      assert.equal(res.probes[0].ok, false);
      assert.notEqual(res.probes[0].unsupported, true, `真實訊號終止 ${seatName} 不得歸類為 ⚪；查 tools/preflight.js detectMissingScratchTreeModule，重跑 node --test tests/preflight.test.js`);
      assert.equal(typeof res.probes[0].status, 'number');
      assert.ok(res.probes[0].status >= 128, `${seatName} 應保留外殼訊號退出碼 >= 128（實際 ${res.probes[0].status}）`);
      if (expectedCode !== null) assert.equal(res.probes[0].status, expectedCode);
      assert.match(res.lines.join('\n'), new RegExp(`🔴 點火失敗.*退 ${res.probes[0].status}`, 'u'));
    }

    spawnCalls = 0;
    const mixedSignalRes = await probeSeats(mixedSignalSettings, { seatFilter: 'MixedSignalStopsScan', env: customEnv, homedir: tmp, spawnImpl: trackingSpawn });
    assert.equal(spawnCalls, 1, '雙角色首角色遭訊號終止時須立刻以 🔴 結束，不得繼續啟動後續掃描角色');
    assert.equal(mixedSignalRes.probes[0].ok, false);
    assert.notEqual(mixedSignalRes.probes[0].unsupported, true);
    assert.notEqual(mixedSignalRes.probes[0].partialOk, true);
    assert.equal(mixedSignalRes.probes[0].status, 143);
    assert.match(mixedSignalRes.lines.join('\n'), /🔴 點火失敗.*退 143/u);

    spawnCalls = 0;
    const timeoutRes = await probeSeats(settings, {
      seatFilter: 'TimeoutMissingStderr',
      env: customEnv,
      homedir: tmp,
      spawnImpl: trackingSpawn,
      timeoutMs: 400,
      graceMs: 80,
    });
    assert.equal(spawnCalls, 1);
    assert.equal(timeoutRes.probes[0].ok, false);
    assert.notEqual(timeoutRes.probes[0].unsupported, true, '逾時永不歸類 ⚪');
    assert.equal(timeoutRes.probes[0].reason, '執行逾時');
    assert.match(timeoutRes.lines.join('\n'), /🔴 點火失敗.*執行逾時/u);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('走 --agy-exec 的座位：認得隔離箱、查箱子專用登入（只驗一般檔案、不讀內容）；只做掃描的那一列不收複審', () => {
  const { AGY_BIN_REL, AGY_LOGIN_HOME_REL, AGY_TOKEN_REL } = require('../tools/review-launch.js');
  assert.deepEqual(
    extractCommandSpec('node tools/review-launch.js --agy-exec --mode scan --cwd {scanTree} --out {outFile}'),
    { bin: 'agy', usesGrokExec: false, usesAgyExec: true },
  );
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ack-preflight-agy-')));
  try {
    const agyBin = path.join(home, AGY_BIN_REL);
    const loginFile = path.join(home, AGY_LOGIN_HOME_REL, AGY_TOKEN_REL);
    fs.mkdirSync(path.dirname(agyBin), { recursive: true });
    fs.writeFileSync(agyBin, '#!/bin/sh\nexit 9\n', { mode: 0o755 });
    const row = (participant) => ({ participant, strongest: 'm-strong', second: '未設定', maxEffort: 'high', autoMode: '不開', source: `${participant} CLI`, command: '未設定' });
    const agyScan = 'node tools/review-launch.js --agy-exec --mode scan --cwd {scanTree} --model {model} --reasoning-effort {effort} --prompt-file {promptFile} --out {outFile} --agy-version 1.2.3';
    const settings = {
      participants: [{ role: '裁示者（人）', id: 'Boss', account: 'boss' }, { role: 'AI 甲', id: 'Delta', account: 'ai' }, { role: 'AI 乙', id: 'Echo', account: 'ai' }],
      defaultDivision: { implementer: 'Boss', reviewer: 'Boss' },
      platform: { project: 'fake/repo' },
      // Delta：只做掃描（複審指令未設定、自己那一列帶一份跟 scanner.command 相同的掃描指令）；Echo：兩種指令都沒填
      reviewers: [{ ...row('Delta'), scanCommand: agyScan }, row('Echo')],
      scanner: { participant: 'Delta', tool: 'Delta CLI', source: 'Delta CLI', strongest: 'm-strong', maxEffort: 'high', command: agyScan },
    };
    const opts = { env: { PATH: '/usr/bin:/bin' }, homedir: home };
    const seat = (res, who) => res.seats.find((x) => x.participant === who);
    const missing = checkSeats(settings, opts);
    assert.equal(seat(missing, 'Delta').ok, false, '專用登入不在＝不就緒');
    assert.match(missing.lines.join('\n'), /Delta[^\n]*找不到 Antigravity 箱子專用登入/u);
    // 兩種指令都沒填的那一列：照舊是漏填
    assert.match(missing.lines.join('\n'), /Echo[^\n]*啟動指令未填或無法解析執行檔/u);
    // 登入檔是符號連結：不算（隔離執行器也不跟隨）
    fs.mkdirSync(path.dirname(loginFile), { recursive: true });
    fs.writeFileSync(path.join(home, 'elsewhere'), 'synthetic');
    fs.symlinkSync(path.join(home, 'elsewhere'), loginFile);
    assert.equal(seat(checkSeats(settings, opts), 'Delta').ok, false, '符號連結不算登入就緒');
    fs.rmSync(loginFile);
    // 登入資料夾本身是連結也不算（跟隔離執行器同一支逐層查法；套件 #144 掃描第 1 條）：連過去那邊放的是一般的登入檔，只查最後一段會當成就緒
    const loginHome = path.join(home, AGY_LOGIN_HOME_REL);
    const elsewhereHome = path.join(home, 'elsewhere-login');
    fs.mkdirSync(path.dirname(path.join(elsewhereHome, AGY_TOKEN_REL)), { recursive: true });
    fs.writeFileSync(path.join(elsewhereHome, AGY_TOKEN_REL), 'synthetic');
    fs.renameSync(loginHome, `${loginHome}.real`);
    fs.symlinkSync(elsewhereHome, loginHome);
    const viaLink = checkSeats(settings, opts);
    assert.equal(seat(viaLink, 'Delta').ok, false, '登入資料夾是連結不算就緒');
    assert.match(viaLink.lines.join('\n'), /Delta[^\n]*箱子專用登入所在的資料夾不是一般資料夾/u);
    fs.unlinkSync(loginHome);
    fs.renameSync(`${loginHome}.real`, loginHome);
    // 「不讀內容」要有考題撐著（理財 #766 r1 R3，比照同檔題名關鍵字「盒外憑證只 lstatSync」那題）：種本題專屬的假值，盯住讀檔 API 與標準輸出、標準錯誤。
    // 本題盯的讀檔 API＝readFileSync、readFile、openSync、open、createReadStream、copyFileSync，而且只盯經 fsImpl 的呼叫；
    // 誠實劃界：不經 fsImpl、直接用模組 fs 讀了又不印出也不放進回傳文字的寫法，本題抓不到。
    const loginMarker = 'AGY-PREFLIGHT-LOGIN-MARKER-DO-NOT-READ';
    fs.writeFileSync(loginFile, JSON.stringify({ access_token: loginMarker }), { mode: 0o600 });
    let loginLstats = 0;
    let loginReads = 0;
    const denyLoginRead = (real) => (target, ...rest) => {
      if (String(target) === loginFile) {
        loginReads += 1;
        throw new Error('禁止讀取箱子專用登入的內容');
      }
      return real(target, ...rest);
    };
    const spyFs = {
      ...fs,
      lstatSync: (p, ...rest) => {
        if (String(p) === loginFile) loginLstats += 1;
        return fs.lstatSync(p, ...rest);
      },
      readFileSync: denyLoginRead(fs.readFileSync),
      readFile: denyLoginRead(fs.readFile),
      openSync: denyLoginRead(fs.openSync),
      open: denyLoginRead(fs.open),
      createReadStream: denyLoginRead(fs.createReadStream),
      copyFileSync: denyLoginRead(fs.copyFileSync),
    };
    const printed = [];
    const realStdoutWrite = process.stdout.write;
    const realStderrWrite = process.stderr.write;
    let ready;
    try {
      process.stdout.write = (chunk) => { printed.push(String(chunk)); return true; };
      process.stderr.write = (chunk) => { printed.push(String(chunk)); return true; };
      ready = checkSeats(settings, { ...opts, fsImpl: spyFs });
    } finally {
      process.stdout.write = realStdoutWrite;
      process.stderr.write = realStderrWrite;
    }
    assert.ok(loginLstats > 0, '受測操作確實執行：有查登入檔的狀態');
    assert.equal(loginReads, 0, '不可經 fsImpl 呼叫任何讀檔 API 讀登入檔');
    assert.ok(!printed.join('').includes(loginMarker), '不可印出登入內容');
    assert.ok(!ready.lines.join('\n').includes(loginMarker), '回傳文字不可帶登入內容');
    assert.equal(seat(ready, 'Delta').ok, true, ready.lines.join('\n'));
    assert.equal(seat(ready, 'Delta').binPath, agyBin, '查的是隔離執行器會起的那一支，不照 PATH 找');
    assert.match(ready.lines.join('\n'), /Delta[^\n]*箱子專用登入就緒（僅驗一般檔案存在，不讀內容）/u);
    // 失敗摘要：隔離箱的拒絕不可被標成 Grok
    for (const [text, want] of [
      ['送審產生器（Antigravity 隔離執行）：沙盒隔離預檢未通過（合成）——拒絕啟動。', /^Antigravity 隔離箱預檢未通過$/u],
      ['送審產生器（Antigravity 隔離執行）：輸出疑似含專用登入的值或憑證形狀（DLP 攔截）——未寫出結果。\n拒收階段：dlp_raw', /^Antigravity 輸出比對攔下/u],
      ['送審產生器（Antigravity 隔離執行）：agy 版本 9.9.9 跟設定登記、量過的 1.2.3 不同（先照協作套件 README 掃描那一項重量箱子，再改設定的 --agy-version）——拒絕啟動。', /^agy 版本跟設定登記的不同/u],
      ['送審產生器（Antigravity 隔離執行）：找不到箱子專用的登入（擁有者要先照協作套件 README 掃描那一項的一行指令登入一次）——拒絕啟動。', /^Antigravity 箱子專用登入不在/u],
      ['送審產生器（Antigravity 隔離執行）：箱子專用的登入檔所在的資料夾不是一般資料夾（不跟隨符號連結）——拒絕啟動。', /^Antigravity 箱子專用登入不在/u],
    ]) {
      assert.match(summarizeProbeFailure({ status: 2, stdout: '', stderr: text }, '', null), want, text);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('只做掃描的座位不靠「現在是不是預設掃描者」認：它是預設、換成別人、兩種停掃寫法，座位都在、查的是隔離箱與專用登入、點火只跑一次掃描；停掃不多列一個叫「無」的座位（理財 FIN-076）', async () => {
  const { AGY_BIN_REL, AGY_LOGIN_HOME_REL, AGY_TOKEN_REL } = require('../tools/review-launch.js');
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ack-preflight-scan-only-')));
  try {
    const agyBin = path.join(home, AGY_BIN_REL);
    const loginFile = path.join(home, AGY_LOGIN_HOME_REL, AGY_TOKEN_REL);
    fs.mkdirSync(path.dirname(agyBin), { recursive: true });
    fs.writeFileSync(agyBin, '#!/bin/sh\nexit 9\n', { mode: 0o755 });
    fs.mkdirSync(path.dirname(loginFile), { recursive: true });
    fs.writeFileSync(loginFile, 'synthetic', { mode: 0o600 });
    const agyScan = 'node tools/review-launch.js --agy-exec --mode scan --cwd {scanTree} --model {model} --reasoning-effort {effort} --prompt-file {promptFile} --out {outFile} --agy-version 1.2.3';
    const deltaScanner = { participant: 'Delta', tool: 'Delta CLI', source: 'Delta CLI', strongest: 'm-strong', maxEffort: 'high', command: agyScan };
    const cases = {
      它是預設掃描者: deltaScanner,
      預設掃描者換成別人: { participant: 'Echo', tool: 'Echo CLI', source: 'Echo CLI', strongest: 'e-strong', maxEffort: 'max', command: 'echo-cli scan --model {model} --effort {effort} -C {scanTree}' },
      '停掃（scanner.tool 填「無」）': { ...deltaScanner, tool: '無' },
      '停掃（scanner.participant 填「無」）': { participant: '無', tool: '未設定', strongest: '未設定', maxEffort: '未設定', source: '未設定', command: '未設定' },
    };
    const opts = { env: { PATH: '/usr/bin:/bin' }, homedir: home };
    for (const [name, scanner] of Object.entries(cases)) {
      const settings = {
        participants: [{ role: '裁示者（人）', id: 'Boss', account: 'boss' }, { role: 'AI 甲', id: 'Delta', account: 'ai' }, { role: 'AI 乙', id: 'Echo', account: 'ai' }],
        defaultDivision: { implementer: 'Boss', reviewer: 'Boss' },
        platform: { project: 'fake/repo' },
        reviewers: [
          { participant: 'Delta', strongest: 'm-strong', second: '未設定', maxEffort: 'high', autoMode: '不開', source: 'Delta CLI', command: '未設定', scanCommand: agyScan },
          { participant: 'Echo', strongest: 'e-strong', second: '未設定', maxEffort: 'max', autoMode: '不開', source: 'Echo CLI', command: 'echo-cli run --model {model} --effort {effort} -C {reviewTree}' },
        ],
        scanner,
      };
      const res = checkSeats(settings, opts);
      const text = res.lines.join('\n');
      const seat = res.seats.find((x) => x.participant === 'Delta');
      assert.ok(seat, `${name}：只做掃描的座位要在體檢清單裡`);
      assert.equal(seat.ok, true, `${name}：${text}`);
      assert.equal(seat.binPath, agyBin, `${name}：查的是隔離執行器會起的那一支 agy`);
      assert.match(text, /Delta[^\n]*箱子專用登入就緒/u, name);
      assert.doesNotMatch(text, /Delta[^\n]*啟動指令未填/u, `${name}：複審指令刻意未設定，不報未填`);
      assert.ok(!res.seats.some((x) => x.participant === '無'), `${name}：不可多列一個叫「無」的座位`);
      const ran = [];
      const probed = await probeSeats(settings, {
        ...opts,
        seatFilter: 'Delta',
        spawnSyncImpl: (_bin, args) => {
          const cmd = args[1];
          ran.push(cmd);
          const outFile = /--out\s+(\S+)/u.exec(cmd)[1];
          const promptFile = /--prompt-file\s+(\S+)/u.exec(cmd)[1];
          // 假的執行器：照點火提示原樣輸出（提示第一行是說明，第二行起是要原樣輸出的內容）
          fs.writeFileSync(outFile, fs.readFileSync(promptFile, 'utf8').split('\n').slice(1).join('\n'));
          return { status: 0, stdout: '', stderr: '' };
        },
      });
      assert.equal(ran.length, 1, `${name}：點火只跑一次（只跑掃描那一份，不先跑複審）`);
      assert.match(ran[0], /^node tools\/review-launch\.js --agy-exec --mode scan /u, name);
      assert.equal(probed.probes[0].ok, true, `${name}：${probed.lines.join('\n')}`);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('只做掃描的座位：預設掃描者那一份只差來源字串時兩份都點火，預設那一份的來源字串壞掉照樣報紅、不被列內那一份蓋過（套件 #149 r1 R2）；預設掃描者的識別值帶頭尾空白也一樣', async () => {
  const { AGY_BIN_REL, AGY_LOGIN_HOME_REL, AGY_TOKEN_REL } = require('../tools/review-launch.js');
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ack-preflight-scan-source-')));
  try {
    const agyBin = path.join(home, AGY_BIN_REL);
    const loginFile = path.join(home, AGY_LOGIN_HOME_REL, AGY_TOKEN_REL);
    fs.mkdirSync(path.dirname(agyBin), { recursive: true });
    fs.writeFileSync(agyBin, '#!/bin/sh\nexit 9\n', { mode: 0o755 });
    fs.mkdirSync(path.dirname(loginFile), { recursive: true });
    fs.writeFileSync(loginFile, 'synthetic', { mode: 0o600 });
    const agyScan = 'node tools/review-launch.js --agy-exec --mode scan --cwd {scanTree} --model {model} --reasoning-effort {effort} --prompt-file {promptFile} --out {outFile} --agy-version 1.2.3';
    const settingsWith = (scannerSource) => ({
      participants: [{ role: '裁示者（人）', id: 'Boss', account: 'boss' }, { role: 'AI 甲', id: 'Delta', account: 'ai' }],
      defaultDivision: { implementer: 'Boss', reviewer: 'Boss' },
      platform: { project: 'fake/repo' },
      reviewers: [{ participant: 'Delta', strongest: 'm-strong', second: '未設定', maxEffort: 'high', autoMode: '不開', source: 'Delta CLI', command: '未設定', scanCommand: agyScan }],
      scanner: { participant: 'Delta', tool: 'Delta CLI', source: scannerSource, strongest: 'm-strong', maxEffort: 'high', command: agyScan },
    });
    const probe = async (settings) => {
      const ran = [];
      const res = await probeSeats(settings, {
        env: { PATH: '/usr/bin:/bin' },
        homedir: home,
        seatFilter: 'Delta',
        spawnSyncImpl: (_bin, args) => {
          const cmd = args[1];
          ran.push(cmd);
          const outFile = /--out\s+(\S+)/u.exec(cmd)[1];
          const promptFile = /--prompt-file\s+(\S+)/u.exec(cmd)[1];
          // 假的執行器：照點火提示原樣輸出（提示第一行是說明，第二行起是要原樣輸出的內容）
          fs.writeFileSync(outFile, fs.readFileSync(promptFile, 'utf8').split('\n').slice(1).join('\n'));
          return { status: 0, stdout: '', stderr: '' };
        },
      });
      return { ran, res };
    };
    // 對照：來源字串也相同，只點火一次、通過
    const same = await probe(settingsWith('Delta CLI'));
    assert.equal(same.ran.length, 1);
    assert.equal(same.res.probes[0].ok, true, same.res.lines.join('\n'));
    // 預設那一份的來源字串夾了標頭分隔符：兩份都點火，預設那一份收件核驗不過，座位報紅
    const broken = await probe(settingsWith('Delta CLI｜typo'));
    assert.equal(broken.ran.length, 2, '只差來源字串也要兩份都點火');
    assert.equal(broken.res.probes[0].ok, false, broken.res.lines.join('\n'));
    // 預設掃描者的識別值帶頭尾空白：照樣是 Delta 那一個座位，指定點火 Delta 也點到預設那一份（套件 #149 掃描第 2 條）
    const paddedSettings = settingsWith('Delta CLI｜typo');
    paddedSettings.scanner.participant = ' Delta ';
    const padded = await probe(paddedSettings);
    assert.equal(padded.ran.length, 2, '帶空白的預設掃描者也要點到預設那一份');
    assert.equal(padded.res.probes[0].ok, false, padded.res.lines.join('\n'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('⑧ 收尾時 kill 回 EPERM 只算這一刻不明（runProbeCommand；套件 #147 的 Fable 代裁）：期限內再探到 ESRCH 才收、到期限仍 EPERM 拒收、EPERM 以外的錯誤不等滿期限就拒收；探到 EPERM 的那一組不送訊號，另一組活著的照送', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-eperm-'));
  const fail = (code) => Object.assign(new Error('synthetic'), { code });
  const real = (target, signal) => process.kill(target, signal);
  const run = async (cmd, cleanupMs, fake) => {
    let shPid = null;
    const events = [];
    const started = Date.now();
    const result = await runProbeCommand(cmd, {
      cwd: tmp, env: gitEnv(), timeoutMs: 10000, graceMs: 80, cleanupMs,
      spawnImpl: (...args) => { const child = spawn(...args); shPid = child.pid; return child; },
      kill: (target, signal) => {
        const who = target === -shPid ? 'sh' : 'other';
        try {
          const value = fake(target, signal, shPid);
          events.push(`${who}:${signal}:ok`);
          return value;
        } catch (err) {
          events.push(`${who}:${signal}:${err && err.code}`);
          throw err;
        }
      },
    });
    const sh = events.filter((e) => e.startsWith('sh:'));
    return { result, events, sh, elapsed: Date.now() - started, evidence: `${events.join(' ')}｜error=${result.error && result.error.code}、cleanupFailed=${result.cleanupFailed}` };
  };
  const sleeperOf = (res) => Number(String(res.result.stdout).trim());
  // 收尾用：pid 讀不到時 Number('') 是 0，process.kill(0 或 -0) 會打到跑考題的這一組，所以不是大於 1 的整數就不送
  const reap = (target, group) => {
    if (!Number.isSafeInteger(target) || target <= 1) return;
    try { process.kill(group ? -target : target, 'SIGKILL'); } catch { /* 已經不在 */ }
  };
  try {
    // ① 前 25 次探測回 EPERM，之後照真的探（sh 已結束、回收後是 ESRCH）：要收；EPERM 那幾輪一個訊號都不送。
    // 25 次是為了讓「一探到 EPERM 就定案」的判法一定紅：那種判法只在等管線關閉時重探，管線一關就只再探一次
    let probes = 0;
    const a = await run('true', 5000, (target, signal, shPid) => {
      if (signal === 0 && target === -shPid && probes++ < 25) throw fail('EPERM');
      return real(target, signal);
    });
    assert.deepEqual(a.sh.slice(0, 26), [...Array(25).fill('sh:0:EPERM'), 'sh:0:ESRCH'], a.evidence);
    assert.ok(a.sh.every((e) => e.startsWith('sh:0:')), `不明那幾輪不送訊號：${a.evidence}`);
    assert.equal(a.sh.at(-1), 'sh:0:ESRCH', a.evidence);
    assert.equal(a.result.error, null, a.evidence);
    assert.equal(a.result.cleanupFailed, false, a.evidence);
    assert.equal(a.result.groupEmpty, true, a.evidence);

    // ② 前 100 次探測都回 EPERM（每次至少隔 20 毫秒，收尾期限 300 毫秒內到不了第 100 次）：等到收尾期限才拒收；
    // 期間不只探一次，一個訊號都不送。期限被拿掉時會探到第 101 次、照真的探到 ESRCH 而收下，這一題轉紅
    let stuck = 0;
    const b = await run('true', 300, (target, signal, shPid) => {
      if (signal === 0 && target === -shPid && stuck++ < 100) throw fail('EPERM');
      return real(target, signal);
    });
    assert.ok(b.sh.length >= 3, `期限內要再探：${b.evidence}`);
    assert.ok(b.sh.every((e) => e === 'sh:0:EPERM'), b.evidence);
    assert.equal(b.result.error && b.result.error.code, 'ECLEANUP', b.evidence);
    assert.equal(b.result.cleanupFailed, true, b.evidence);
    assert.equal(b.result.groupEmpty, false, b.evidence);

    // ③ 探測丟 EPERM 以外的錯誤：照舊拒收，不為它等滿收尾期限。等管線關閉時每 20 毫秒重探、最後再探一次是原本就有的，
    // 所以這一題核「不等滿期限」，不核只探一次（只探一次那一句在 tests/review-launch.test.js 的 runGrokChild 那一題）
    const c = await run('true', 8000, (target, signal, shPid) => {
      if (signal === 0 && target === -shPid) throw fail('EINVAL');
      return real(target, signal);
    });
    assert.ok(c.sh.length >= 1 && c.sh.every((e) => e === 'sh:0:EINVAL'), c.evidence);
    assert.equal(c.result.error && c.result.error.code, 'ECLEANUP', c.evidence);
    assert.equal(c.result.cleanupFailed, true, c.evidence);
    assert.ok(c.elapsed < 8000, `不可等滿收尾期限（實際 ${c.elapsed}ms）：${c.evidence}`);

    // ④ 送 SIGTERM 回 EPERM（這裡真的把群組殺掉再丟 EPERM）：不當場記失敗，之後探到 ESRCH 就收
    const d = await run('sleep 30 >/dev/null 2>&1 & echo $!', 2000, (target, signal, shPid) => {
      if (signal === 'SIGTERM' && target === -shPid) { real(target, 'SIGKILL'); throw fail('EPERM'); }
      return real(target, signal);
    });
    try {
      assert.ok(d.sh.includes('sh:SIGTERM:EPERM'), d.evidence);
      assert.equal(d.sh.at(-1), 'sh:0:ESRCH', d.evidence);
      assert.equal(d.result.error, null, d.evidence);
      assert.equal(d.result.cleanupFailed, false, d.evidence);
      assert.throws(() => process.kill(sleeperOf(d), 0), { code: 'ESRCH' });
    } finally {
      reap(sleeperOf(d), false);
    }

    // ⑤ 兩組：sh 那一組先回 EPERM 三次，另一組（自己開群組、登記在追蹤檔）活著：活著那組在 sh 還不明時就收到 SIGTERM
    const script = path.join(tmp, 'other-group.cjs');
    fs.writeFileSync(script, [
      "const fs = require('node:fs');",
      "const { spawn } = require('node:child_process');",
      "const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });",
      'g.unref();',
      "g.once('spawn', () => {",
      '  fs.appendFileSync(process.env.ACK_PROBE_PGID_FILE, `pid:${g.pid}\\n`);',
      '  process.stdout.write(String(g.pid), () => process.exit(0));',
      '});',
    ].join('\n'));
    let shProbes = 0;
    const e = await run(`"${process.execPath}" "${script}"`, 3000, (target, signal, shPid) => {
      if (signal === 0 && target === -shPid && shProbes++ < 3) throw fail('EPERM');
      return real(target, signal);
    });
    try {
      const firstSettled = e.events.findIndex((x) => x.startsWith('sh:0:') && x !== 'sh:0:EPERM');
      const term = e.events.indexOf('other:SIGTERM:ok');
      assert.ok(term >= 0 && firstSettled >= 0 && term < firstSettled, `sh 還不明時活著那組就要收到 SIGTERM：${e.evidence}`);
      assert.ok(e.sh.every((x) => x.startsWith('sh:0:')), `不明的那一組不送訊號：${e.evidence}`);
      assert.equal(e.result.error, null, e.evidence);
      assert.equal(e.result.cleanupFailed, false, e.evidence);
      assert.throws(() => process.kill(sleeperOf(e), 0), { code: 'ESRCH' });
    } finally {
      reap(sleeperOf(e), true);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
