// 守跨PR試合併閘（規矩 H4）。原專案：兩支各自全綠、合起來紅，一個晚上兩次，平台看不到。
//
// 守得到的：
//   ①分類只看死法：文字衝突＝1、三關紅＝1、執行不起來（起不來、被殺、126／127、試合併失敗卻沒有未合併檔案）＝2；
//   ②有一筆執行不起來就整輪退 2，但已確定的阻擋要照樣點名；結果形狀不對＝2；
//   ③主幹從這支接上之後沒再前進＝0、不建臨時樹；別支開著的PR不問也不試（規矩 H4）；
//   ④三關指令沒登記、主幹名沒填、不在版本控制樹裡、本機沒有那些版本、平台問不到＝2；
//   ⑤準備指令有登記就先跑，失敗＝執行不起來；三關逐條跑、第一條紅就停；
//   ⑥所有外部指令的環境都清掉 GIT_ 那一族（規矩 E4）；臨時樹不管哪條路出去都清掉；
//   ⑦真的用一個臨時倉庫跑一遍：主幹前進到相容＝綠、衝突＝1、主幹的檢查擋掉這支的內容＝1；
//   ⑧綠的才再問一次主幹：途中又前進＝2、再問時問不到＝2（兩種講法分開）；合起來會壞的不再問、照樣回 1；
//   ⑨主幹版本只認平台回報的：沒登記、問不到、回空的都＝2，不退回看本機那一份；不是平台的錯就炸出去。
//
// ⚠️ 守不到的：兩支合起來語意矛盾但三關沒覆蓋到的地方；這道閘放行之後、按下合併鍵之前主幹又前進；
//    臨時樹的執行環境跟合併後的相依清單一不一致——那是準備指令與三關指令自己的責任
//    （原專案為此寫了二百五十行套件管理器專用的核對，沒搬）。
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gateRun, evaluate, cantRunSignal, checksOf, runCommand } = require('../tools/gates/check-cross-merge.js');
const { ask, PlatformError } = require('../tools/platform.js');
const { gitEnv } = require('../tools/git-env.js');
const { runInCopy } = require('./helpers/kit-copy.js');

const ok = (id) => ({ id, ok: true, why: '' });
const bad = (id, kind) => ({ id, ok: false, kind, why: `${kind} 的原因` });

test('①②分類只看死法；執行不起來整輪退 2 但已確定的阻擋要點名；形狀不對＝2', () => {
  assert.equal(evaluate([ok('8'), ok('9')]).code, 0);
  assert.equal(evaluate([ok('8'), bad('9', 'conflict')]).code, 1);
  assert.equal(evaluate([bad('9', 'red')]).code, 1);
  const mixed = evaluate([bad('8', 'red'), bad('9', 'cantRun')]);
  assert.equal(mixed.code, 2, '執行不起來＝下不了定論');
  assert.match(mixed.message, /已確定的阻擋（三關紅）/u, '已確定的紅不因下不了定論而消失');
  for (const shape of ['x', [null], [{ id: '8' }], [{ id: '8', ok: true, why: '', kind: 'red' }], [{ id: '8', ok: false, why: '' }], [{ id: '8', ok: false, why: '', kind: '別的' }], [{ id: '', ok: true, why: '' }]]) {
    assert.equal(evaluate(shape).code, 2, JSON.stringify(shape));
  }
  // 死法字串出現在 why 裡不影響分類
  assert.equal(evaluate([{ id: '8', ok: false, kind: 'red', why: '文字衝突 這幾個字剛好在測試輸出裡' }]).code, 1);
});

/** 假平台：只准問這一支與主幹；問開著的PR清單就炸（規矩 H4：不跟別支試）。主幹版本照給的順序回，最後一個重複用。 */
function fakePlatform(headSha, mainShas = []) {
  let n = 0;
  return {
    ask: (op) => {
      if (op === 'change') return { id: 'self', headSha, baseBranch: 'main' };
      if (op === 'branchSha') {
        const sha = mainShas[Math.min(n, mainShas.length - 1)];
        n += 1;
        if (sha === null) throw new PlatformError('問不到');
        if (sha === TypeError) throw new TypeError('程式寫錯');
        return sha === undefined ? {} : { sha };
      }
      throw new Error(`不該問 ${op}`);
    },
  };
}

test('③主幹從這支接上之後沒再前進＝0，不建臨時樹；不問別支開著的PR', () => {
  assert.equal(evaluate([]).code, 0);
  const repo = { root: () => '/r', has: () => true, isAncestor: () => true, worktreeAdd: () => { throw new Error('不該建臨時樹'); } };
  const r = gateRun('7', { settings: { mainBranch: 'main', checks: { commands: [['true']] } }, platform: fakePlatform('a', ['m']), repo });
  assert.equal(r.code, 0);
  assert.match(r.lines.join('\n'), /不需要試/u);
});

test('④設定沒填、不在樹裡、本機沒有版本、平台問不到＝2；不是平台的錯就炸出去', () => {
  const platform = fakePlatform('aaa', ['m']);
  const base = { mainBranch: 'main', checks: { commands: [['true']] } };
  assert.equal(gateRun('7', { settings: { ...base, mainBranch: '未設定' }, platform }).code, 2);
  assert.equal(gateRun('7', { settings: { ...base, checks: { commands: [['未設定']] } }, platform }).code, 2, '沒登記三關＝不放行');
  assert.equal(gateRun('7', { settings: { ...base, checks: {} }, platform }).code, 2);
  assert.equal(gateRun('7', { settings: base, platform, repo: { root: () => null } }).code, 2, '不在樹裡');
  const noSha = gateRun('7', { settings: base, platform, repo: { root: () => '/r', has: (root, sha) => sha !== 'aaa' } });
  assert.equal(noSha.code, 2, '本機沒有這一支的版本');
  assert.match(noSha.lines.join('\n'), /本機沒有這一支的版本/u);
  const noMain = gateRun('7', { settings: base, platform, repo: { root: () => '/r', has: (root, sha) => sha !== 'm' } });
  assert.equal(noMain.code, 2, '本機沒有主幹的版本');
  assert.match(noMain.lines.join('\n'), /本機找不到主幹 main/u);
  assert.equal(gateRun('7', { settings: base, platform: { ask() { throw new PlatformError('x'); } } }).code, 2);
  assert.equal(gateRun(undefined, { settings: base, platform }).code, 2);
  assert.throws(() => gateRun('7', { settings: base, platform: { ask() { throw new TypeError('程式寫錯'); } } }), TypeError);
});

test('cantRunSignal：起不來、被殺、126／127＝執行不起來；其餘非零＝跑得起來的紅', () => {
  assert.ok(cantRunSignal({ status: null, error: 'ENOENT' }));
  assert.ok(cantRunSignal({ status: null, signal: 'SIGKILL' }));
  assert.ok(cantRunSignal({ status: 127 }));
  assert.ok(cantRunSignal({ status: 126 }));
  assert.equal(cantRunSignal({ status: 1 }), null);
  assert.equal(cantRunSignal({ status: 2 }), null);
});

test('checksOf：準備指令填「無」或未設定＝不跑；三關至少一條；登記裡混一條壞的＝整個不算數', () => {
  assert.equal(checksOf({}), null);
  assert.equal(checksOf({ checks: { commands: [['未設定']] } }), null);
  for (const mixed of [[['a'], ['未設定']], [['a'], []], [['a'], 'b'], [['a'], ['']]]) assert.equal(checksOf({ checks: { commands: mixed } }), null, JSON.stringify(mixed));
  assert.equal(checksOf({ checks: { prepareWorktree: [''], commands: [['a']] } }), null, '準備指令形狀錯也不算數');
  assert.deepEqual(checksOf({ checks: { prepareWorktree: ['無'], commands: [['a'], ['b']] } }), { prepare: null, commands: [['a'], ['b']] });
  assert.deepEqual(checksOf({ checks: { prepareWorktree: ['npm', 'ci'], commands: [['a']] } }).prepare, ['npm', 'ci']);
});

test('⑥預設執行器清掉 GIT_ 那一族環境變數（規矩 E4；起不來回 status null）', () => {
  const prev = process.env.GIT_DIR;
  process.env.GIT_DIR = '/no/such/dir';
  try {
    const r = runCommand([process.execPath, '-e', 'process.stdout.write(String("GIT_DIR" in process.env))'], os.tmpdir());
    assert.equal(r.stdout, 'false', '子行程不可以看到 GIT_DIR');
  } finally { if (prev === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = prev; }
  assert.equal(runCommand(['/no/such/binary-for-test'], os.tmpdir()).status, null);
});

/** 建一個臨時倉庫：主幹一顆、三支分支——相容、文字衝突、規則擋內容。回各分支的 sha 與根路徑。 */
function tempRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cross-merge-repo-'));
  const git = (...args) => { const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', env: { ...gitEnv(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' } }); if (r.status !== 0) throw new Error(`git ${args.join(' ')}：${r.stderr}`); return r.stdout.trim(); };
  const write = (f, s) => fs.writeFileSync(path.join(root, f), s);
  git('init', '-q', '-b', 'main');
  // 身分寫進倉庫自己的設定（搬家前準備）：閘在臨時工作樹裡 git merge 用的是清過 GIT_ 的環境，
  // 上面那幾個 GIT_AUTHOR／COMMITTER 變數到不了它；雲端 Linux 機器沒有全域身分時合併會失敗。臨時工作樹共用這份設定。
  git('config', 'user.name', 't'); git('config', 'user.email', 't@x');
  // 三關＝這支腳本：規則檔說不准的字不可以出現在內容檔裡
  write('check.js', "const fs=require('fs');const rule=fs.readFileSync('rule.txt','utf8').trim();const body=fs.readFileSync('body.txt','utf8');if(rule&&body.includes(rule)){console.error('rule '+rule+' forbids body');process.exit(1)}console.log('ok')");
  write('rule.txt', '\n'); write('body.txt', 'hello\n'); write('other.txt', 'x\n');
  git('add', '.'); git('commit', '-q', '-m', 'base');
  const main = git('rev-parse', 'HEAD');
  const branch = (name, edits) => { git('checkout', '-q', '-b', name, main); for (const [f, s] of edits) write(f, s); git('add', '.'); git('commit', '-q', '-m', name); const sha = git('rev-parse', 'HEAD'); git('checkout', '-q', 'main'); return sha; };
  const self = branch('self', [['body.txt', 'hello world\n']]);            // 本支：內容檔加了 world
  const compatible = branch('compatible', [['other.txt', 'y\n']]);        // 相容：動別的檔
  const conflict = branch('conflict', [['body.txt', 'goodbye\n']]);       // 文字衝突：同一行
  const forbids = branch('forbids', [['rule.txt', 'world\n']]);           // 規則擋內容：沒有檔案衝突，合起來三關紅
  return { root, self, compatible, conflict, forbids };
}

test('⑦⑧⑨真的跑一遍：主幹沒前進＝不用試、前進到相容＝綠、文字衝突＝1、主幹的規則擋掉這支的內容＝1；試的途中又前進＝2', () => {
  const repo = tempRepo();
  try {
    const settings = { mainBranch: 'main', checks: { prepareWorktree: ['無'], commands: [[process.execPath, 'check.js']] } };
    const git = (...args) => spawnSync('git', args, { cwd: repo.root, encoding: 'utf8', env: gitEnv() });
    const go = (mainShas, s = settings) => { const r = gateRun('self', { settings: s, platform: fakePlatform(repo.self, mainShas), cwd: repo.root }); return { code: r.code, text: r.lines.join('\n') }; };
    const expect = (r, code, re) => { assert.equal(r.code, code, r.text); assert.match(r.text, re); };
    expect(go([git('rev-parse', 'main').stdout.trim()]), 0, /不需要試/u);
    expect(go([repo.compatible]), 0, /跟最新主幹合起來是綠的（主幹-main）/u);
    expect(go([repo.conflict]), 1, /主幹-main.*文字衝突/u);
    expect(go([repo.forbids]), 1, /主幹-main.*三關指令紅了/u); // 沒有檔案衝突、各自都綠，合起來才紅——這道閘存在的理由
    // ⑧試完再問一次：途中又前進、或再問時問不到＝2；合起來會壞的照樣回 1、不被蓋掉
    expect(go([repo.compatible, repo.forbids]), 2, /途中主幹 main 又前進/u);
    expect(go([repo.compatible, null]), 2, /合起來是綠的，但試完再問主幹時問不到平台（問不到）/u);
    assert.throws(() => go([repo.compatible, TypeError]), TypeError);
    expect(go([repo.conflict, TypeError]), 1, /文字衝突/u); // 再問就會炸：證明已經失敗的不再問
    // 平台回報的主幹本機還沒抓下來＝2，不拿舊的本機 main 呼攏放行
    expect(go(['deadbeefdeadbeefdeadbeefdeadbeefdeadbeef']), 2, /本機找不到主幹 main 的最新版本/u);
    // ⑨第一次就問不到、或平台回空的＝2；本機主幹參照就在手邊（而且沒前進）也不拿來頂替
    expect(go([null]), 2, /問不到平台（問不到）/u);
    expect(go([]), 2, /平台沒有回報主幹 main 的版本/u);
    assert.throws(() => go([TypeError]), TypeError);
    // 沒登記這個動作（走真的平台介面，不是假的）＝2
    const unregistered = { ...settings, platform: { operations: { branchSha: ['未設定'] } } };
    const halfReal = { ask: (op, args, opts) => (op === 'branchSha' ? ask(op, args, opts) : fakePlatform(repo.self).ask(op)) };
    const u = gateRun('self', { settings: unregistered, platform: halfReal, cwd: repo.root });
    assert.equal(u.code, 2); assert.match(u.lines.join('\n'), /問不到平台/u);
    // 三關起不來＝2，不是 1；準備指令失敗＝2
    expect(go([repo.compatible], { ...settings, checks: { commands: [['/no/such/check-binary']] } }), 2, /執行不起來/u);
    expect(go([repo.compatible], { ...settings, checks: { prepareWorktree: [process.execPath, '-e', 'process.exit(3)'], commands: [['true']] } }), 2, /準備指令失敗/u);
    // 臨時樹要清掉：倉庫的 worktree 清單只剩主樹
    const wt = git('worktree', 'list').stdout.trim().split('\n');
    assert.equal(wt.length, 1, `臨時樹沒清乾淨：\n${wt.join('\n')}`);
  } finally { fs.rmSync(repo.root, { recursive: true, force: true }); }
});

test('真的跑一遍指令（空白設定的複本，不讀本倉庫那份）：設定未填，退 2', () => {
  assert.equal(runInCopy('tools/gates/check-cross-merge.js', ['7']).status, 2);
  assert.equal(runInCopy('tools/gates/check-cross-merge.js').status, 2);
});
