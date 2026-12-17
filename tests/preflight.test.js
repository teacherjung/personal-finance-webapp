// 守開工與送審前體檢總表（tools/preflight.js）：
//   ①參數解析：不給編號＝開工前模式（待裁、待辦、下游落後、AI 座位 4 項）；給編號＝送審前模式（加跑舊文字掃描與風險分級共 6 項）；
//     支援 --base、--skip-downstream、--skip-seats；不認得的旗標或多給位置參數＝退 2；
//   ②總退出碼：全部子項目退 0 才退 0；任一子項目退非 0（或拋錯）時總退出碼為 2，但後續子項目仍照常跑完印出；
//   ③AI 座位體檢（checkSeats）：從 reviewers 與 scanner 收集座位、辨識一般指令與 --agy-exec 隔離箱指令（各列自己的掃描指令也收）；
//     隔離箱只驗執行檔與專用登入一般檔案存在（連結檔不算），絕不讀取或輸出登入內容；走 2026-12-17 拆掉的 --grok-exec 不算就緒；
//   ④真的跑一遍指令（空白設定的複本）：設定未填時退 2；
//   ⑤真 CLI 長輸出經管線與普通檔案 fd 逐位元組一致（避免超過 64 KiB 管線緩衝未排空即截斷尾段），且 EPIPE 退 2；
//   ⑥C1 開啟支數提醒（checkOpenChanges）與它在總表裡的接線。
// 點火試跑（--probe）2026-12 拿掉了：座位起不起得來，本檔不測，要到正式送審或掃描那一次才知道。
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gitEnv } = require('../tools/git-env.js');
const { collectSeats, run, parseArgs, checkOpenChanges, checkSeats, extractCommandSpec, defaultWhich } = require('../tools/preflight.js');
const { runInCopy, unfilled } = require('./helpers/kit-copy.js');

test('① parseArgs 與 extractCommandSpec：合法參數與壞參數分類', async () => {
  assert.deepEqual(parseArgs([]), { change: undefined, base: undefined, skipDownstream: false, skipSeats: false });
  assert.deepEqual(parseArgs(['115', '--base', 'origin/main', '--skip-downstream', '--skip-seats']), {
    change: '115',
    base: 'origin/main',
    skipDownstream: true,
    skipSeats: true,
  });
  // 點火試跑拿掉之後，--probe 的每一種寫法都是不認得的參數
  for (const bad of [['--base'], ['--base', '--skip-seats'], ['--unknown'], ['1', '2'], ['--probe'], ['--probe', 'Codex'], ['134', '--probe=Grok'], ['--probe=']]) {
    assert.ok(parseArgs(bad).error, `應拒收壞參數：${bad.join(' ')}`);
    assert.equal((await run(bad)).code, 2);
  }
  assert.deepEqual(extractCommandSpec('codex exec --cd {reviewTree}'), { bin: 'codex' });
  assert.deepEqual(extractCommandSpec('cd {reviewTree} && claude -p --model {model}'), { bin: 'claude' });
  assert.deepEqual(extractCommandSpec('cd {scanTree} && GEMINI_EFFORT={effort} gemini -p -m {model}'), { bin: 'gemini' });
  assert.deepEqual(extractCommandSpec('/custom/dir/gemini -p'), { bin: '/custom/dir/gemini' });
  assert.deepEqual(extractCommandSpec('cd {reviewTree}'), { bin: null });
  assert.deepEqual(extractCommandSpec('node tools/review-launch.js --grok-exec --mode scan --cwd {scanTree}'), { bin: null, retiredExec: '--grok-exec' });
  assert.deepEqual(extractCommandSpec('未設定'), { bin: null });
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

test('③ checkSeats 與 defaultWhich：AI 座位體檢、保留明確路徑、同人雙角色命令聯集；這一列自己的掃描指令走隔離執行器時也查專用登入；走已拆掉的 --grok-exec 不算就緒', () => {
  const { agyPinnedBin } = require('../tools/review-launch.js');
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ack-preflight-test-')));
  try {
    const binDir = path.join(tmp, 'bin');
    fs.mkdirSync(binDir);
    for (const name of ['claude', 'codex', 'gemini']) {
      const p = path.join(binDir, name);
      fs.writeFileSync(p, '#!/bin/sh\n', { mode: 0o755 });
    }
    assert.equal(defaultWhich('codex', { env: { PATH: binDir }, homedir: tmp }), path.join(binDir, 'codex'));
    assert.equal(defaultWhich('no-such-cli', { env: { PATH: binDir }, homedir: tmp }), null);
    assert.equal(defaultWhich(path.join(tmp, 'no-such-dir', 'gemini'), { env: { PATH: binDir }, homedir: tmp }), null, '帶明確路徑時只查該路徑，不拿 PATH 同名檔冒充');

    // 後備目錄搜尋：以 fsImpl 替身完全隔離本機真實安裝，驗三個後備目錄於 PATH 缺項時皆可命中且維持既有優先順序
    // （原本的第四個 ~/.grok/bin 隨 Grok 座位 2026-12-17 退役拿掉）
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
    ];
    for (const fallbackDir of fallbackDirs) {
      const targetBin = path.join(fallbackDir, 'some-cli');
      assert.equal(
        defaultWhich('some-cli', { env: { PATH: '' }, homedir: tmp, fsImpl: makeFakeFs([targetBin]) }),
        targetBin,
        `PATH 缺項且僅 ${fallbackDir} 有候選時須命中該後備目錄；查 tools/preflight.js buildSearchDirs，重跑 node --test tests/preflight.test.js`,
      );
    }
    assert.equal(
      defaultWhich('some-cli', { env: { PATH: '' }, homedir: tmp, fsImpl: makeFakeFs([path.join(tmp, '.grok', 'bin', 'some-cli')]) }),
      null,
      '~/.grok/bin 不再是後備目錄；查 tools/preflight.js buildSearchDirs，重跑 node --test tests/preflight.test.js',
    );
    const usrLocalCli = path.join('/usr/local/bin', 'some-cli');
    const homeCli = path.join(tmp, '.local', 'bin', 'some-cli');
    const pathCli = path.join(binDir, 'some-cli');
    assert.equal(
      defaultWhich('some-cli', { env: { PATH: '' }, homedir: tmp, fsImpl: makeFakeFs([usrLocalCli, homeCli]) }),
      usrLocalCli,
      '較早後備目錄（/usr/local/bin）已有候選時應優先命中，不可被 ~/.local/bin 蓋過；查 tools/preflight.js buildSearchDirs，重跑 node --test tests/preflight.test.js',
    );
    assert.equal(
      defaultWhich('some-cli', { env: { PATH: binDir }, homedir: tmp, fsImpl: makeFakeFs([pathCli, usrLocalCli, homeCli]) }),
      pathCli,
      'env.PATH 內候選應優先於所有後備目錄；查 tools/preflight.js buildSearchDirs，重跑 node --test tests/preflight.test.js',
    );

    const settings = {
      defaultDivision: { implementer: 'Gemini', reviewer: 'Codex' },
      reviewers: [
        { participant: 'Claude', source: 'Claude Code', strongest: 'claude-opus-4-7', maxEffort: 'xhigh', command: 'claude -p' },
        { participant: 'Codex', source: 'Codex CLI', strongest: 'gpt-5.4', maxEffort: 'xhigh', command: 'codex exec' },
        { participant: 'Gemini', source: 'Gemini CLI', strongest: 'gemini-3.1-pro-preview', maxEffort: 'high', command: 'gemini -p' },
      ],
      scanner: { participant: 'Gemini', tool: 'Gemini CLI', source: 'Gemini CLI', strongest: 'gemini-3.1-pro-preview', maxEffort: 'high', command: 'gemini -p --scan' },
    };
    const okRes = checkSeats(settings, { which: (b) => defaultWhich(b, { env: { PATH: binDir }, homedir: tmp }), homedir: tmp });
    assert.equal(okRes.code, 0);
    assert.equal(okRes.seats.length, 3);
    assert.ok(okRes.seats.every((s) => s.ok), okRes.lines.join('\n'));
    assert.ok(okRes.seats.every((s) => s.authReady === null), '一般指令不查登入檔');

    // 指定了不存在的絕對路徑時，即使 PATH 有同名 gemini 也必須報未就緒（Finding 2）
    const badPathRes = checkSeats({
      ...settings,
      reviewers: [
        { participant: 'Gemini', source: 'Gemini CLI', strongest: 'gemini-3.1-pro-preview', maxEffort: 'high', command: `${path.join(tmp, 'no-such-dir', 'gemini')} -p` },
      ],
      scanner: { tool: '無' },
    }, {
      which: (b) => defaultWhich(b, { env: { PATH: binDir }, homedir: tmp }),
      homedir: tmp,
    });
    assert.equal(badPathRes.seats[0].ok, false, '明確路徑不存在時不可因 PATH 同名執行檔而報就緒');

    // 同一參與者複審用一般指令、掃描走隔離執行器（--agy-exec）時，仍必須查隔離箱的專用登入（Finding 3；原本用 --grok-exec 考，2026-12-17 改用還在用的 --agy-exec）
    const agyScan = 'node tools/review-launch.js --agy-exec --mode scan --cwd {scanTree} --model {model} --reasoning-effort {effort} --prompt-file {promptFile} --out {outFile} --agy-version 1.2.3';
    const pinned = agyPinnedBin('1.2.3', tmp);
    fs.mkdirSync(path.dirname(pinned), { recursive: true });
    fs.writeFileSync(pinned, '#!/bin/sh\nexit 9\n', { mode: 0o755 });
    const splitRoleRes = checkSeats({
      defaultDivision: { implementer: 'Gemini', reviewer: 'Delta' },
      reviewers: [
        { participant: 'Delta', source: 'Delta CLI', strongest: 'm', maxEffort: 'xhigh', command: 'claude -p' },
      ],
      scanner: { participant: 'Delta', tool: 'Delta CLI', source: 'Delta CLI', strongest: 'm', maxEffort: 'xhigh', command: agyScan },
    }, {
      which: (b) => defaultWhich(b, { env: { PATH: binDir }, homedir: tmp }),
      homedir: tmp,
    });
    assert.equal(splitRoleRes.seats[0].authReady, false, '同名座位其中一角走隔離執行器時必須查專用登入');
    assert.equal(splitRoleRes.seats[0].ok, false, splitRoleRes.lines.join('\n'));

    // 掃描指令寫在這一列自己的 scanCommand、預設掃描者是別人或停掃時，也要查專用登入（理財 FIN-063：只看各列的複審指令會漏掉這一份）
    for (const scanner of [{ participant: 'Claude', tool: 'Claude CLI', source: 'Claude CLI', strongest: 'opus', maxEffort: 'max', command: 'claude -p' }, { tool: '無' }]) {
      const ownScanRes = checkSeats({
        defaultDivision: { implementer: 'Gemini', reviewer: 'Delta' },
        reviewers: [
          { participant: 'Delta', source: 'Delta CLI', strongest: 'm', maxEffort: 'xhigh', command: 'claude -p', scanCommand: agyScan },
        ],
        scanner,
      }, {
        which: (b) => defaultWhich(b, { env: { PATH: binDir }, homedir: tmp }),
        homedir: tmp,
      });
      const ownScanSeat = ownScanRes.seats.find((s) => s.participant === 'Delta');
      assert.equal(ownScanSeat.authReady, false, `這一列自己的掃描指令走隔離執行器時必須查專用登入（掃描者：${scanner.participant || '停掃'}）`);
      assert.equal(ownScanSeat.ok, false);
    }

    // 走已拆掉的 --grok-exec：開頭的 node 找得到也不算就緒，訊息講明是退役的執行器（2026-12-17 Grok 退役）；別的參與者照抄這條指令也一樣
    const nodeDir = path.dirname(process.execPath);
    const seatWhich = (b) => defaultWhich(b, { env: { PATH: `${binDir}${path.delimiter}${nodeDir}` }, homedir: tmp });
    for (const where of ['command', 'scanCommand']) {
      const row = { participant: 'Delta', source: 'delta CLI', strongest: 'delta-1', maxEffort: 'high', command: 'claude -p' };
      row[where] = 'node tools/review-launch.js --grok-exec --mode scan --cwd {scanTree}';
      const retiredRes = checkSeats({ reviewers: [row], scanner: { tool: '無' } }, { which: seatWhich, homedir: tmp });
      const retiredSeat = retiredRes.seats.find((s) => s.participant === 'Delta');
      assert.equal(retiredSeat.ok, false, `${where}：${retiredRes.lines.join('\n')}`);
      assert.match(retiredRes.lines.join('\n'), /Delta[^\n]*啟動指令走已拆掉的 --grok-exec（Grok 座位 2026-12-16 起退役），這個座位起不來/u, where);
    }
    // Grok 座位本身退役：指令寫的是找得到的一般 CLI 也不算就緒，識別值大小寫不同照樣認（#162 掃描第 2 條：不靠設定剛好拿掉那一列）
    for (const id of ['Grok', 'grok']) {
      const grokRes = checkSeats({ reviewers: [{ participant: id, source: 'xAI CLI', strongest: 'grok-4.7', maxEffort: 'xhigh', command: 'claude -p' }], scanner: { tool: '無' } }, { which: seatWhich, homedir: tmp });
      const grokSeat = grokRes.seats.find((s) => s.participant === id);
      assert.equal(grokSeat.ok, false, `${id}：${grokRes.lines.join('\n')}`);
      assert.match(grokRes.lines.join('\n'), /Grok 座位 2026-12-16 起退役，送審產生器指名它複審或掃描都會被拒，這個座位起不來/u, id);
    }
    // 對照：同一列換成別的識別值就照一般座位查（claude 在假 PATH 裡找得到）
    const ctrl = checkSeats({ reviewers: [{ participant: 'Delta', source: 'delta CLI', strongest: 'delta-1', maxEffort: 'high', command: 'claude -p' }], scanner: { tool: '無' } }, { which: seatWhich, homedir: tmp });
    assert.equal(ctrl.seats.find((s) => s.participant === 'Delta').ok, true, ctrl.lines.join('\n'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('③-2 collectSeats：各列自己的 scanCommand 也收進體檢（理財 FIN-063），跟預設掃描者那一份同指令時不重複收；識別值帶頭尾空白或大小寫不同照樣是同一個座位', () => {
  const deltaScan = 'node tools/review-launch.js --agy-exec --mode scan --cwd {scanTree} --model {model} --reasoning-effort {effort} --prompt-file {promptFile} --out {outFile} --agy-version 1.2.3';
  const delta = { participant: 'Delta', source: 'Delta CLI', strongest: 'm-strong', maxEffort: 'xhigh', command: 'node {reviewTree}/scripts/delta-review.js --model {model} --effort {effort}', scanCommand: deltaScan };
  const claude = { participant: 'Claude', source: 'Claude CLI', strongest: 'opus', maxEffort: 'max', command: 'cd {reviewTree} && claude -p x --model {model} --effort {effort}' };
  const claudeScanner = { participant: 'Claude', tool: 'Claude CLI', source: 'Claude CLI', strongest: 'opus', maxEffort: 'max', command: 'cd {scanTree} && claude -p x --model {model} --effort {effort}' };
  const deltaScanner = { participant: 'Delta', tool: 'Delta CLI', source: 'Delta CLI', strongest: 'm-strong', maxEffort: 'xhigh', command: deltaScan };
  const commandsOf = (scanner, who = 'Delta') => collectSeats({ reviewers: [delta, claude], scanner }).get(who).commands;
  // 預設掃描者是別人、或停掃：這一列自己的掃描指令照樣收進來
  for (const scanner of [claudeScanner, { tool: '無' }]) {
    assert.deepEqual(commandsOf(scanner), [delta.command, deltaScan], `掃描者：${scanner.participant || '停掃'}`);
  }
  // 沒填 scanCommand 的列只有複審那一份；它同時是預設掃描者時，scanner 那一份也收
  assert.deepEqual(commandsOf({ tool: '無' }, 'Claude'), [claude.command]);
  assert.deepEqual(commandsOf(claudeScanner, 'Claude'), [claude.command, claudeScanner.command]);
  // 預設掃描者就是這一列、兩份同指令（模型、推理、來源字串不同也一樣）：指令不重複收
  for (const scanner of [deltaScanner, { ...deltaScanner, strongest: 'm-stronger' }, { ...deltaScanner, maxEffort: 'high' }, { ...deltaScanner, source: 'Delta CLI｜typo' }]) {
    assert.deepEqual(commandsOf(scanner), [delta.command, deltaScan]);
  }
  // scanner 那一份的指令不一樣：兩份都收
  assert.deepEqual(commandsOf({ ...deltaScanner, command: 'other-scan --model {model}' }), [delta.command, deltaScan, 'other-scan --model {model}']);
  // 識別值帶頭尾空白或大小寫不同：掃描解析器認得是同一位，座位也只有一個、key 是登記的識別值（套件 #149 掃描第 2 條）
  const participants = [{ id: 'Delta' }, { id: 'Claude' }];
  for (const [label, reviewers, scanner, withParticipants] of [
    ['預設掃描者帶頭尾空白', [delta, claude], { ...deltaScanner, participant: ' Delta ' }, true],
    ['預設掃描者大小寫不同', [delta, claude], { ...deltaScanner, participant: 'delta' }, true],
    ['那一列帶頭尾空白', [{ ...delta, participant: ' Delta ' }, claude], deltaScanner, true],
    // 設定裡沒有參與者名單（認不得任何識別值）：退回去頭尾空白之後比
    ['沒有參與者名單、預設掃描者帶頭尾空白', [delta, claude], { ...deltaScanner, participant: ' Delta ' }, false],
  ]) {
    const seats = collectSeats(withParticipants ? { participants, reviewers, scanner } : { reviewers, scanner });
    assert.deepEqual([...seats.keys()], ['Delta', 'Claude'], label);
    assert.equal(seats.get('Delta').participant, 'Delta', label);
    assert.deepEqual(seats.get('Delta').roles, ['複審候選', '掃描候選', '掃描者'], label);
    assert.deepEqual(seats.get('Delta').commands, [delta.command, deltaScan], `${label}：兩份掃描指令相同，不重複收`);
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

test('⑥ C1 開啟支數提醒（checkOpenChanges）：0／1／2 支與平台失敗；總表把它印在待裁清單那一項', async () => {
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

  // 2. 總表的接線：登記了 openChanges 時，C1 那一行印在待裁清單那一項的最前面；它算不出來時那一項與總退出碼都是 2，待裁清單照印
  const wiredRunners = (openChanges) => ({
    pendingRulings: () => ({ code: 0, lines: ['pending-ok'] }),
    openChanges,
    backlogTouch: () => ({ code: 0, lines: ['backlog-ok'] }),
    seats: () => ({ code: 0, lines: ['seats-static-ok'], seats: [{ participant: 'Codex', ok: true }] }),
  });
  const wired = await run(['--skip-downstream'], {
    runners: wiredRunners(() => ({ code: 0, lines: ['進行中變更（C1）：⚠️ 目前已開啟 2 支'] })),
  });
  assert.equal(wired.code, 0);
  assert.deepEqual(wired.sections[0].lines, ['進行中變更（C1）：⚠️ 目前已開啟 2 支', 'pending-ok']);
  assert.deepEqual(wired.sections.map((s) => s.id), ['pending-rulings', 'backlog-touch', 'seats']);
  const wiredFail = await run(['--skip-downstream'], {
    runners: wiredRunners(() => ({ code: 2, lines: ['進行中變更（C1）：問不到平台開啟中變更清單（合成）——算不出來。'] })),
  });
  assert.equal(wiredFail.code, 2);
  assert.equal(wiredFail.sections[0].code, 2);
  assert.deepEqual(wiredFail.sections[0].lines, ['進行中變更（C1）：問不到平台開啟中變更清單（合成）——算不出來。', 'pending-ok']);
  assert.deepEqual(wiredFail.sections.map((s) => s.id), ['pending-rulings', 'backlog-touch', 'seats'], '後面的項目照跑');
});

test('走 --agy-exec 的座位：認得隔離箱、查箱子專用登入（只驗一般檔案、不讀內容）；只做掃描的那一列不收複審', () => {
  const { agyPinnedBin, AGY_LOGIN_HOME_REL, AGY_TOKEN_REL } = require('../tools/review-launch.js');
  assert.deepEqual(
    extractCommandSpec('node tools/review-launch.js --agy-exec --mode scan --cwd {scanTree} --out {outFile}'),
    { bin: 'agy', usesAgyExec: true },
  );
  assert.deepEqual(
    extractCommandSpec('node tools/review-launch.js --agy-exec --mode scan --cwd {scanTree} --out {outFile} --agy-version 1.2.3'),
    { bin: 'agy', usesAgyExec: true, agyVersion: '1.2.3' },
    '帶 --agy-version 的要取出版本：體檢查的是那一版的凍結副本',
  );
  {
    // 凍結副本末段是符號連結：執行器會拒絕，體檢也不能說就緒（#159 r1 R1）
    const h = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ack-preflight-agy-link-')));
    try {
      const real = path.join(h, 'real-agy');
      fs.writeFileSync(real, '#!/bin/sh\nexit 9\n', { mode: 0o755 });
      const pinnedLink = agyPinnedBin('1.2.3', h);
      fs.mkdirSync(path.dirname(pinnedLink), { recursive: true });
      fs.symlinkSync(real, pinnedLink);
      const loginF = path.join(h, AGY_LOGIN_HOME_REL, AGY_TOKEN_REL);
      fs.mkdirSync(path.dirname(loginF), { recursive: true });
      fs.writeFileSync(loginF, 'synthetic', { mode: 0o600 });
      const cmd = 'node tools/review-launch.js --agy-exec --mode scan --cwd {scanTree} --model {model} --reasoning-effort {effort} --prompt-file {promptFile} --out {outFile} --agy-version 1.2.3';
      const st = {
        participants: [{ role: '裁示者（人）', id: 'Boss', account: 'boss' }, { role: 'AI', id: 'Delta', account: 'ai' }],
        defaultDivision: { implementer: 'Boss', reviewer: 'Boss' },
        reviewers: [{ participant: 'Delta', strongest: 'm', second: '未設定', maxEffort: 'high', autoMode: '不開', source: 'Delta CLI', command: '未設定', scanCommand: cmd }],
        scanner: { participant: 'Delta', tool: 'Delta CLI', source: 'Delta CLI', strongest: 'm', maxEffort: 'high', command: cmd },
      };
      const linked = checkSeats(st, { env: { PATH: '/usr/bin:/bin' }, homedir: h });
      assert.equal(linked.seats.find((x) => x.participant === 'Delta').ok, false, linked.lines.join('\n'));
      // 上面那一層是連結：也不算就緒（#159 掃描第 1 條）
      fs.rmSync(path.dirname(pinnedLink), { recursive: true });
      const realDir = path.join(h, 'real-dir');
      fs.mkdirSync(realDir);
      fs.copyFileSync(real, path.join(realDir, 'agy'));
      fs.chmodSync(path.join(realDir, 'agy'), 0o755);
      fs.symlinkSync(realDir, path.dirname(pinnedLink));
      const dirLinked = checkSeats(st, { env: { PATH: '/usr/bin:/bin' }, homedir: h });
      assert.equal(dirLinked.seats.find((x) => x.participant === 'Delta').ok, false, dirLinked.lines.join('\n'));
      // 指令沒帶或寫壞 --agy-version：算沒有，而且不拿說明文字去查檔（#159 掃描第 3 條）
      for (const bad of [cmd.replace(' --agy-version 1.2.3', ''), cmd.replace('1.2.3', '1.2')]) {
        const looked = [];
        const spy = { ...fs, lstatSync: (q, ...r) => { looked.push(String(q)); return fs.lstatSync(q, ...r); }, statSync: (q, ...r) => { looked.push(String(q)); return fs.statSync(q, ...r); } };
        const res = checkSeats({ ...st, reviewers: [{ ...st.reviewers[0], scanCommand: bad }], scanner: { ...st.scanner, command: bad } }, { env: { PATH: '/usr/bin:/bin' }, homedir: h, fsImpl: spy });
        assert.equal(res.seats.find((x) => x.participant === 'Delta').ok, false, bad);
        assert.match(res.lines.join('\n'), /指令沒帶 --agy-version 或不是「主\.次\.修」三段數字/u, bad);
        assert.ok(!looked.some((q) => q.includes('凍結副本')), '不可把說明文字當路徑查');
      }
    } finally {
      fs.rmSync(h, { recursive: true, force: true });
    }
  }
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ack-preflight-agy-')));
  try {
    const agyBin = agyPinnedBin('1.2.3', home);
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
    // 「不讀內容」要有考題撐著（理財 #766 r1 R3；原本比照的 Grok 盒外憑證那題 2026-12-17 隨 Grok 退役拆掉，現在守「不讀內容」的就是這一題）：種本題專屬的假值，盯住讀檔 API 與標準輸出、標準錯誤。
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
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('只做掃描的座位不靠「現在是不是預設掃描者」認：它是預設、換成別人、兩種停掃寫法，座位都在、查的是隔離箱與專用登入；停掃不多列一個叫「無」的座位（理財 FIN-076）', () => {
  const { agyPinnedBin, AGY_LOGIN_HOME_REL, AGY_TOKEN_REL } = require('../tools/review-launch.js');
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ack-preflight-scan-only-')));
  try {
    const agyBin = agyPinnedBin('1.2.3', home);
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
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
