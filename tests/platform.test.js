// 守平台介面（規矩 E5、H1）。
//
// 為什麼有這一層：原專案七支閘直接呼叫某一個平台的指令列工具，合計三千多行。實際量過，
// 它們只用到平台的九個動作。所以套件定九個問題與答案形狀，各專案自己填一條指令去問。
// （2026-09-14 加第十個 allComments：待裁清單要掃整個專案的留言。）
// （2026-10-08 加第十一、十二個 repoTree、repoFile：下游落後在套件這邊讀使用專案的倉庫。）
// （2026-12-07 加第十三個 allCommentsPage，選填：待裁清單一頁一頁問、失敗只重問那一頁。）
//
// 守得到的：
//   ①沒登記的動作被問到＝丟錯，**絕不回空答案**——空陣列會讓「沒有未撤銷的阻擋」「沒有別支疊在上面」
//     這種判斷靜靜變成通過（規矩 E5）；
//   ②指令起不來、被訊號殺掉、退出碼非零、印出來不是 JSON＝丟錯；
//   ③答案形狀不合就丟錯：少欄位、型別不對、單行欄位裡有換行或空白字串、**多出沒約定的欄位**；
//   ④指令樣板沒用到它該用的參數＝丟錯（那條指令問的不是我要問的那一支）；參數沒給、給了不吃的也丟錯；
//   ⑤動作清單只有一份正本：設定產生器照它排版，登記了清單外的動作就紅；
//   ⑥清單型動作收兩種寫法：一整個陣列、或一行一個陣列（分頁時很常見）——但每一行都要是合格的陣列，
//     有一行不是就整個當查不到。這一格是 2026-09-13 拿真平台試出來的：常見平台工具分頁時每頁各印一個陣列，
//     而它的「取值」與「併頁」兩個選項互斥，於是單靠它印不出單一 JSON。
//   ⑦一頁一頁問（askEveryPage）：問到空頁為止；退非零（transient）只重問那一頁、等待照 RETRY_WAITS_MS；
//     試滿還失敗、或重問也一樣的錯（形狀、JSON、參數）＝丟錯並說第幾頁、前面抓到幾則，**不回半份**；
//     重複的同一則只留一次，整頁重複或翻不到空頁＝丟錯；答案不是陣列（含假平台什麼都沒回）＝丟錯、不重問；選填動作沒登記不算缺。
//   ⑧讀整個專案的留言（askAllComments）：登記了 allCommentsPage 就一頁一頁問、不問 allComments；沒登記（缺、填未設定）只問一次
//     allComments；設定照樣交給平台；平台物件的方法照 platform.ask(...) 呼叫（方法裡用 this 照常）；某一頁試滿還失敗照樣丟錯、說第幾頁。
//
// ⚠️ 守不到的：**答案是不是真的**。這一層只驗形狀；翻譯寫錯、平台騙人，都擋不住——
//    原專案那些閘同樣只能相信平台回的東西。也不驗那條指令有沒有副作用。
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ask, askEveryPage, askAllComments, isRegistered, missingOperations, runCommand, parseList, OPERATIONS, PlatformError, LINE_BREAK, UNSET, RETRY_WAITS_MS } = require('../tools/platform.js');
const { read: readSettings } = require('../tools/settings-data.js');
const { build: buildSettings } = require('../tools/build-settings.js');
const { unfilled } = require('./helpers/kit-copy.js');

const NUL = '\u0000';

/** 一份把每個動作都登記好的設定；每個動作回一筆合格的答案。 */
const GOOD = {
  change: { id: '7', title: '標題', body: '說明\n可以多行', baseBranch: 'main', headBranch: 'topic', headSha: 'abc123', state: 'OPEN', isDraft: false, isCrossRepo: false, autoMergeOn: false, changedFileCount: '3', author: 'someone' },
  openChanges: [{ id: '7', baseBranch: 'main', headBranch: 'topic', headSha: 'abc123', isDraft: false, author: 'someone' }],
  comments: [{ id: 'c1', author: 'someone', body: '通過', createdAt: '2026-09-13T00:00:00Z' }],
  allComments: [{ id: 'c1', author: 'someone', body: '通過', createdAt: '2026-09-13T00:00:00Z', change: '7' }],
  allCommentsPage: [{ id: 'c1', author: 'someone', body: '通過', createdAt: '2026-09-13T00:00:00Z', change: '7' }],
  changedFiles: [{ path: 'a.js', status: 'modified', previousPath: null }],
  checks: [{ name: '三關', status: 'completed', conclusion: 'success', completedAt: '2026-09-13T01:00:00Z', producer: 'ci' }],
  requiredChecks: [{ name: '三關', producer: 'ci' }],
  branchSha: { sha: 'abc123' },
  repoTree: [{ path: 'tools/a.js', sha: 'abc123' }],
  repoFile: { content: '{\n  "x": 1\n}\n' },
};

/** 把一個答案包成「印出 JSON 的指令」。 */
const emit = (value) => ['node', '-e', 'process.stdout.write(process.argv[1])', JSON.stringify(value)];

function settingsWith(operations, name = '測試平台') {
  return { platform: { name, operations } };
}
function allRegistered(overrides = {}) {
  const ops = {};
  for (const [name, op] of Object.entries(OPERATIONS)) {
    if (op.kind === 'action') ops[name] = ['node', '-e', 'void 0', '{change}'];
    else ops[name] = [...emit(GOOD[name]), ...op.params.map((p) => `{${p}}`)];
  }
  return settingsWith({ ...ops, ...overrides });
}
const ARGS = { change: '7', sha: 'abc123', branch: 'main', repo: 'acme/app', ref: 'main', path: 'kit-lock.json', page: '1' };
const argsFor = (name) => Object.fromEntries(OPERATIONS[name].params.map((p) => [p, ARGS[p]]));

test('每個動作都問得到，而且答案就是登記的指令印出來的東西', () => {
  const settings = allRegistered();
  for (const [name, op] of Object.entries(OPERATIONS)) {
    const got = ask(name, argsFor(name), { settings });
    if (op.kind === 'action') assert.equal(got, null, `${name} 是動作，不該有答案`);
    else assert.deepEqual(got, GOOD[name], `${name} 的答案對不上`);
  }
});

test('沒登記的動作＝丟錯，絕不回一個空答案', () => {
  for (const bad of [undefined, [], [UNSET], '未設定', null]) {
    const settings = allRegistered({ comments: bad });
    assert.throws(() => ask('comments', { change: '7' }, { settings }), PlatformError, JSON.stringify(bad));
  }
  // ⚠️ 這一題的重點：不是「有沒有丟錯」，是**不可以回空陣列**。
  // 回空陣列的話，「沒有未撤銷的阻擋」會變成真，閘就靜靜放行。
  let returned = 'no-return';
  try { returned = ask('comments', { change: '7' }, { settings: settingsWith({}) }); } catch { /* 預期 */ }
  assert.equal(returned, 'no-return', '沒登記的時候絕對不可以有回傳值');
});

test('空白設定一個動作都沒登記，missingOperations 要照實列出每一個必填的（不讀本倉庫那份：專案填了就不是空的）', () => {
  assert.deepEqual(missingOperations(unfilled()), Object.keys(OPERATIONS).filter((name) => !OPERATIONS[name].optional));
  assert.equal(missingOperations(allRegistered()).length, 0);
});

test('指令起不來、被殺掉、退非零、印的不是 JSON：全部丟錯', () => {
  const cases = [
    ['起不來', ['/no/such/platform-binary']],
    ['被訊號殺掉', ['node', '-e', 'process.kill(process.pid,"SIGKILL")']],
    // ⚠️ 這一格要印出**合格的 JSON** 再退非零，不然是「不是 JSON」那道先擋下來，
    //    退出碼那道檢查就沒被考到（突變驗過：原本寫成什麼都不印，拿掉退出碼檢查仍然全綠）。
    ['退非零但印出合格的答案', ['node', '-e', 'process.stdout.write("[]"); process.exit(3)']],
    ['印的不是 JSON', ['node', '-e', 'process.stdout.write("not json")']],
    ['印的是 JSON 但不是陣列', ['node', '-e', 'process.stdout.write("{}")']],
  ];
  for (const [name, cmd] of cases) {
    const settings = allRegistered({ comments: [...cmd, '{change}'] });
    assert.throws(() => ask('comments', { change: '7' }, { settings }), PlatformError, name);
  }
});

test('答案形狀不合就丟錯：少欄位、型別不對、單行欄位有換行、空字串、多出沒約定的欄位', () => {
  const bad = [
    ['少欄位', [{ id: 'c1', author: 'a', body: 'b' }]],
    ['型別不對（是非值給了字串）', [{ ...GOOD.openChanges[0], isDraft: 'false' }]],
    ['單行欄位有換行', [{ ...GOOD.comments[0], author: '前\n後' }]],
    ['單行欄位是空的', [{ ...GOOD.comments[0], id: '   ' }]],
    ['多出沒約定的欄位', [{ ...GOOD.comments[0], extra: '多的' }]],
    ['整筆不是物件', ['字串']],
    ['整筆是 null', [null]],
  ];
  for (const [name, value] of bad) {
    const op = name.includes('是非值') ? 'openChanges' : 'comments';
    const settings = allRegistered({ [op]: [...emit(value), ...OPERATIONS[op].params.map((p) => `{${p}}`)] });
    assert.throws(() => ask(op, argsFor(op), { settings }), PlatformError, name);
  }
});

test('可以多行的欄位真的允許多行與空字串（不要把說明欄誤殺）', () => {
  const value = [{ ...GOOD.comments[0], body: '' }, { ...GOOD.comments[0], body: '一\n二\n三' }];
  const settings = allRegistered({ comments: [...emit(value), '{change}'] });
  assert.deepEqual(ask('comments', { change: '7' }, { settings }), value);
});

test('還沒有結論的檢查場次：conclusion 可以是 null，但不可以是別的型別', () => {
  const pending = [{ name: '三關', status: 'in_progress', conclusion: null, completedAt: null, producer: 'ci' }];
  assert.deepEqual(ask('checks', { sha: 'abc' }, { settings: allRegistered({ checks: [...emit(pending), '{sha}'] }) }), pending);
  const wrong = [{ name: '三關', status: 'in_progress', conclusion: 7, completedAt: null, producer: 'ci' }];
  assert.throws(() => ask('checks', { sha: 'abc' }, { settings: allRegistered({ checks: [...emit(wrong), '{sha}'] }) }), PlatformError);
});

test('指令樣板沒用到它該用的參數＝丟錯（那條指令問的不是我要問的那一支）', () => {
  const settings = allRegistered({ comments: emit(GOOD.comments) });   // 少了 {change}
  assert.throws(() => ask('comments', { change: '7' }, { settings }), /沒有用到/u);
});

test('參數沒給、給了不吃的參數、動作名字不存在：都丟錯', () => {
  const settings = allRegistered();
  assert.throws(() => ask('comments', {}, { settings }), /少了參數/u);
  assert.throws(() => ask('comments', { change: '' }, { settings }), /少了參數/u);
  assert.throws(() => ask('comments', { change: '7', sha: 'x' }, { settings }), /不吃參數/u);
  assert.throws(() => ask('沒這個動作', {}, { settings }), PlatformError);
});

test('參數真的被換進指令裡（不是換了個地方寫死）', () => {
  const seen = [];
  const settings = allRegistered();
  ask('comments', { change: '12345' }, { settings, run: (cmd, args) => { seen.push([cmd, ...args]); return { status: 0, stdout: '[]', stderr: '' }; } });
  assert.ok(seen[0].includes('12345'), `指令裡應該出現PR編號：${JSON.stringify(seen[0])}`);
  assert.ok(!seen[0].some((x) => x.includes('{change}')), '記號要被換掉');
});

test('多出來的欄位：連原型鏈上的名字也算多出來（constructor、toString、__proto__）', () => {
  for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const out = `{"sha":"abc1234","${key}":"extra"}`;
    const settings = allRegistered({ branchSha: ['node', '-e', 'process.stdout.write(process.argv[1])', out, '{branch}'] });
    assert.throws(() => ask('branchSha', { branch: 'main' }, { settings }), /多了沒約定的欄位/u, key);
  }
});

test('預設執行器清掉 GIT_ 那一族：子行程看不到 GIT_DIR（規矩 E4；r1 High①）', () => {
  const prev = process.env.GIT_DIR; process.env.GIT_DIR = '/no/such/repo';
  try {
    const r = runCommand(process.execPath, ['-e', 'process.stdout.write(String("GIT_DIR" in process.env))']);
    assert.equal(r.stdout, 'false');
    process.env.GH_TOKEN_TEST = 'keep';
    const keep = runCommand(process.execPath, ['-e', 'process.stdout.write(String("GH_TOKEN_TEST" in process.env))']);
    assert.equal(keep.stdout, 'true', '平台自己的環境變數要留著');
  } finally { if (prev === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = prev; delete process.env.GH_TOKEN_TEST; }
});

test('{project} 記號把倉庫身分釘進指令；設定沒填就丟錯；登記的選倉環境變數會被清掉（r2 High①）', () => {
  const echo = ['node', '-e', 'process.stdout.write(JSON.stringify({sha: process.argv[1]}))', '{project}', '{branch}'];
  const settings = allRegistered({ branchSha: echo });
  settings.platform.project = 'owner/repo';
  assert.deepEqual(ask('branchSha', { branch: 'main' }, { settings }), { sha: 'owner/repo' }, '記號要被換成設定的值');
  for (const bad of [undefined, '', '未設定']) {
    const s2 = allRegistered({ branchSha: echo }); s2.platform.project = bad;
    assert.throws(() => ask('branchSha', { branch: 'main' }, { settings: s2 }), /platform\.project 還沒填/u, JSON.stringify(bad));
  }
  const prev = process.env.PLATFORM_PICK_REPO_TEST; process.env.PLATFORM_PICK_REPO_TEST = 'other/repo';
  try {
    const probe = ['node', '-e', 'process.stdout.write(JSON.stringify({sha: String("PLATFORM_PICK_REPO_TEST" in process.env)}))', '{branch}'];
    const s3 = allRegistered({ branchSha: probe }); s3.platform.clearEnv = ['PLATFORM_PICK_REPO_TEST'];
    assert.deepEqual(ask('branchSha', { branch: 'main' }, { settings: s3 }), { sha: 'false' }, '登記的選倉變數要被清掉');
    const s4 = allRegistered({ branchSha: probe });
    assert.deepEqual(ask('branchSha', { branch: 'main' }, { settings: s4 }), { sha: 'true' }, '沒登記的變數留著（認證用的不能誤殺）');
  } finally { if (prev === undefined) delete process.env.PLATFORM_PICK_REPO_TEST; else process.env.PLATFORM_PICK_REPO_TEST = prev; }
});

test('GitHub 範本：每一條讀寫指令都用 {project} 釘倉庫（讀別的倉庫的兩條用 {repo}、不混用）、不用 {owner}/{repo} 佔位；登記要清 GH_REPO 與 GH_HOST', () => {
  const doc = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'templates', 'platform-github.json'), 'utf8'));
  for (const [name, argv] of Object.entries(doc.operations)) {
    const joined = argv.join(' ');
    // 讀別的倉庫的那兩個（下游落後）用 {repo} 指名：一樣寫死在指令裡、不由環境變數決定
    const pin = OPERATIONS[name].params.includes('repo') ? '{repo}' : '{project}';
    assert.ok(joined.includes(pin), `${name} 沒有用 ${pin} 釘倉庫`);
    if (pin === '{repo}') assert.ok(!joined.includes('{project}'), `${name} 問的是別的倉庫，不可以混用 {project}`);
    assert.ok(!joined.includes('{owner}/{repo}'), `${name} 還在用工具自己的佔位（會被 GH_REPO 改寫）`);
  }
  assert.deepEqual([...doc.clearEnv].sort(), ['GH_HOST', 'GH_REPO']);
  assert.deepEqual(Object.keys(doc.operations).sort(), Object.keys(OPERATIONS).sort(), '範本要涵蓋每一個動作（新增動作時範本沒跟上，抄的人就少一條）');
  // requiredChecks：平台用負數（-1）或不給 app_id 表示「任何來源都算」，要翻成 null（搬家前準備）。
  // ⚠️ 這裡只是絆線（看翻譯字面有沒有處理負數），不是跑 jq 驗行為——套件考題不綁 jq 這個外部工具
  const rc = doc.operations.requiredChecks.join(' ');
  assert.match(rc, /\(\.app_id \/\/ -1\) < 0/u, 'requiredChecks 要把負數或缺的 app_id 翻成 null（寫成 if .app_id then 的話 -1 會變成一個叫「-1」的產生者）');
  // 可執行性（r3 Medium④：change 多貼了一個 {change}，填完設定仍跑不起來）：每個記號每條指令最多出現一次，
  // 該動作的參數記號要剛好一次；展開後的 argv 沒有殘留記號
  for (const [name, argv] of Object.entries(doc.operations)) {
    const joined = argv.join(' ');
    for (const token of ['{change}', '{sha}', '{branch}', '{project}', '{repo}', '{ref}', '{path}', '{page}']) {
      assert.ok(joined.split(token).length - 1 <= 1, `${name} 的 ${token} 出現超過一次`);
    }
    for (const p of OPERATIONS[name].params) assert.equal(joined.split(`{${p}}`).length - 1, 1, `${name} 少了或多了參數記號 {${p}}`);
    const settings = { platform: { project: 'o/r', operations: { [name]: argv } } };
    const seen = [];
    try { ask(name, Object.fromEntries(OPERATIONS[name].params.map((p) => [p, 'x'])), { settings, run: (cmd, args) => { seen.push([cmd, ...args]); return { status: 0, stdout: OPERATIONS[name].kind === 'list' ? '[]' : '{}', stderr: '' }; } }); } catch { /* 物件型答案會因形狀不合丟錯，這裡只看展開 */ }
    assert.ok(seen.length === 1 && !seen[0].some((a) => /\{(change|sha|branch|project|repo|ref|path|page)\}/u.test(a)), `${name} 展開後還有記號：${JSON.stringify(seen[0])}`);
  }
});

test('預設執行器：起不來回 status null，不是 0', () => {
  assert.equal(runCommand('/no/such/platform-binary', []).status, null);
  assert.equal(runCommand(process.execPath, ['-e', 'process.exit(5)']).status, 5);
});

test('動作清單只有一份正本：設定產生器照它排版，登記了清單外的動作就紅', () => {
  const data = readSettings();
  const printed = buildSettings(data);
  for (const name of Object.keys(OPERATIONS)) {
    assert.ok(printed.includes(name), `設定說明裡找不到動作 ${name}`);
  }
  const withUnknown = JSON.parse(JSON.stringify(data));
  withUnknown.platform.operations.somethingElse = ['x'];
  assert.throws(() => buildSettings(withUnknown), /沒有定義的動作/u);
});

test('換行那一組跟資料契約那一份逐字元相同（兩邊不可以各自漂）', () => {
  // 平台層刻意不 require 案例簿的產生器，所以這一題替兩邊對帳。
  const { checkPlain } = require('../tools/build-casebook-index.js');
  const breakers = ['\n', '\r', '\u0085', '\u2028', '\u2029', '\v', '\f'];
  for (const ch of breakers) {
    assert.ok(LINE_BREAK.test(`前${ch}後`), `平台層漏了 ${JSON.stringify(ch)}`);
    assert.throws(() => checkPlain(`前${ch}後`, '對帳'), undefined, `資料契約漏了 ${JSON.stringify(ch)}`);
  }
  for (const ch of ['a', '中', ' ', NUL]) {
    assert.equal(LINE_BREAK.test(`前${ch}後`), false, `${JSON.stringify(ch)} 不該被算成換行`);
  }
});

test('清單型動作：一整個陣列、一行一個陣列都收；壞掉的一行就整個當查不到', () => {
  const a = { name: 'x', producer: null };
  assert.deepEqual(parseList('[]', 'requiredChecks'), []);
  assert.deepEqual(parseList(JSON.stringify([a, a]), 'requiredChecks'), [a, a]);
  // 分頁：一行一頁
  assert.deepEqual(parseList(`${JSON.stringify([a])}\n${JSON.stringify([a, a])}\n`, 'requiredChecks'), [a, a, a]);
  // 排版過的單一陣列（跨行）也要收
  assert.deepEqual(parseList(JSON.stringify([a], null, 2), 'requiredChecks'), [a]);
  for (const bad of ['', '   ', 'not json', '{}', `${JSON.stringify([a])}\nnot json`, `${JSON.stringify([a])}\n{}`]) {
    assert.throws(() => parseList(bad, 'requiredChecks'), PlatformError, JSON.stringify(bad));
  }
});

test('分頁的答案照樣逐筆驗形狀（收得寬不等於驗得鬆）', () => {
  const page1 = JSON.stringify([{ name: 'a', producer: null }]);
  const page2 = JSON.stringify([{ name: 'b' }]);   // 少了 producer
  const cmd = (out) => ['node', '-e', 'process.stdout.write(process.argv[1])', out, '{branch}'];
  const ok = ask('requiredChecks', { branch: 'main' }, { settings: allRegistered({ requiredChecks: cmd(`${page1}\n${page1}`) }) });
  assert.equal(ok.length, 2);
  assert.throws(
    () => ask('requiredChecks', { branch: 'main' }, { settings: allRegistered({ requiredChecks: cmd(`${page1}\n${page2}`) }) }),
    /少了「producer」/u,
  );
});

// ── 一頁一頁問（2026-12-07，選填動作 allCommentsPage）──
// 為什麼：allComments 一條指令翻完整個專案的留言，翻頁途中斷一次線就整條退非零；askEveryPage 讓失敗只重問那一頁，
// 試滿還失敗照樣丟錯（不回半份答案）。下面多數題用假的 ask 控制每一頁的答案與失敗，sleep 換成只記錄、不真的等。
const row = (id) => ({ id, author: 'someone', body: '內文', createdAt: '2026-09-13T00:00:00Z', change: '7' });
/** 假的 ask：pages[n-1] 是第 n 頁的答案；放函式＝每問一次呼叫一次（可以丟錯）；超出的頁是空的。 */
function pagedAsk(pages, asked = []) {
  return (op, args) => {
    asked.push([op, args.page]);
    const p = pages[Number(args.page) - 1];
    if (typeof p === 'function') return p();
    return p === undefined ? [] : p;
  };
}
/** 前 times 次丟「退非零」那種錯，之後回 value。 */
function flaky(times, value) {
  let left = times;
  return () => {
    if (left > 0) { left -= 1; throw new PlatformError('動作「allCommentsPage」的指令退了 1：連線中斷', { transient: true }); }
    return value;
  };
}

test('一頁一頁問：照頁數問到空頁為止、接成一個陣列，順序照平台給的', () => {
  const asked = [];
  const slept = [];
  const got = askEveryPage('allCommentsPage', { settings: {}, ask: pagedAsk([[row('a'), row('b')], [row('c')], []], asked), sleep: (ms) => slept.push(ms) });
  assert.deepEqual(got.map((x) => x.id), ['a', 'b', 'c']);
  assert.deepEqual(asked, [['allCommentsPage', '1'], ['allCommentsPage', '2'], ['allCommentsPage', '3']]);
  assert.deepEqual(slept, [], '沒失敗就不等');
  assert.deepEqual(askEveryPage('allCommentsPage', { settings: {}, ask: pagedAsk([[]]), sleep: () => {} }), [], '第 1 頁就是空的＝一則都沒有');
});

test('一頁一頁問：某一頁退非零只重問那一頁；試滿還失敗就丟錯、說第幾頁與前面抓到幾則，不回半份', () => {
  const asked = [];
  const slept = [];
  const got = askEveryPage('allCommentsPage', { settings: {}, ask: pagedAsk([[row('a'), row('b')], flaky(RETRY_WAITS_MS.length, [row('c')]), []], asked), sleep: (ms) => slept.push(ms) });
  assert.deepEqual(got.map((x) => x.id), ['a', 'b', 'c'], '重問成功之後照常接下去');
  assert.deepEqual(asked.map((x) => x[1]), ['1', ...Array(RETRY_WAITS_MS.length + 1).fill('2'), '3'], '只重問失敗的那一頁，第 1 頁不重問');
  assert.deepEqual(slept, RETRY_WAITS_MS, '每次重問前照順序等');

  const slept2 = [];
  let returned = 'no-return';
  assert.throws(() => {
    returned = askEveryPage('allCommentsPage', { settings: {}, ask: pagedAsk([[row('a'), row('b')], flaky(99, [row('c')]), []]), sleep: (ms) => slept2.push(ms) });
  }, (e) => e instanceof PlatformError && e.message.includes(`第 2 頁試了 ${RETRY_WAITS_MS.length + 1} 次都抓不到（前 1 頁已抓到 2 則）`) && e.message.includes('連線中斷'));
  assert.equal(returned, 'no-return', '抓不全不可以回半份答案');
  assert.deepEqual(slept2, RETRY_WAITS_MS);
});

test('一頁一頁問：重問也一樣的錯（形狀、JSON、參數）不重問，直接丟錯並說第幾頁；不是平台錯的照原樣往外丟', () => {
  const slept = [];
  const shapeErr = () => { throw new PlatformError('「allCommentsPage」第 1 筆 少了「change」這一格'); };
  assert.throws(() => askEveryPage('allCommentsPage', { settings: {}, ask: pagedAsk([[row('a')], shapeErr]), sleep: (ms) => slept.push(ms) }),
    (e) => e instanceof PlatformError && /^第 2 頁抓不到（前 1 頁已抓到 1 則）：/u.test(e.message));
  assert.deepEqual(slept, [], '翻譯錯了重問也一樣，不等不重問');
  assert.throws(() => askEveryPage('allCommentsPage', { settings: {}, ask: pagedAsk([() => { throw new TypeError('程式寫錯'); }]), sleep: () => {} }), TypeError);
});

test('一頁一頁問：答案不是陣列（含什麼都沒回的 undefined）＝丟錯並說第幾頁，那一頁只問一次', () => {
  for (const [what, bad] of [['undefined', undefined], ['null', null], ['物件', { id: 'x' }]]) {
    let calls = 0;
    // 呼叫次數設上限：退回「答案還是 undefined 就續問」的寫法時，這一題在上限處丟普通錯而轉紅，不會讓整份考卷卡住
    const ask = (op, args) => { calls += 1; if (calls > 20) throw new Error('一直問下去'); return args.page === '1' ? [row('a')] : bad; };
    assert.throws(() => askEveryPage('allCommentsPage', { settings: {}, ask, sleep: () => {} }),
      (e) => e instanceof PlatformError && e.message === '第 2 頁的答案不是一個陣列', what);
    assert.equal(calls, 2, `${what}：第 2 頁只問一次`);
  }
});

test('一頁一頁問：後面的頁重複出現的同一則只留一次；整頁都重複、翻不到空頁、動作不對都丟錯', () => {
  const got = askEveryPage('allCommentsPage', { settings: {}, ask: pagedAsk([[row('a'), row('b')], [row('b'), row('c')], []]), sleep: () => {} });
  assert.deepEqual(got.map((x) => x.id), ['a', 'b', 'c'], '翻頁途中前面插進一則、後面的頁往後挪：重複的那一則只留第一次');
  assert.throws(() => askEveryPage('allCommentsPage', { settings: {}, ask: pagedAsk([[row('a')], [row('a')], []]), sleep: () => {} }),
    /第 2 頁的 1 則全都在前面的頁出現過/u, '指令沒照 {page} 翻時每一頁都一樣，不可以一直問下去');
  let k = 0;
  const endless = () => { k += 1; return [row(`r${k}`)]; };
  assert.throws(() => askEveryPage('allCommentsPage', { settings: {}, ask: () => endless(), sleep: () => {}, maxPages: 3 }), /翻到第 3 頁還沒遇到空頁/u);
  assert.equal(k, 3, '翻到上限就停，不多問');
  assert.throws(() => askEveryPage('allComments', { settings: {}, ask: () => [], sleep: () => {} }), /不是一頁一頁問的清單型動作/u);
});

test('退非零＝可以重問（transient）；起不來、被訊號殺掉、印的不是 JSON 都不算', () => {
  const cases = [
    ['退非零', ['node', '-e', 'process.stdout.write("[]"); process.exit(3)'], true],
    ['起不來', ['/no/such/platform-binary'], false],
    ['被訊號殺掉', ['node', '-e', 'process.kill(process.pid,"SIGKILL")'], false],
    ['印的不是 JSON', ['node', '-e', 'process.stdout.write("not json")'], false],
  ];
  for (const [name, cmd, transient] of cases) {
    const settings = allRegistered({ comments: [...cmd, '{change}'] });
    assert.throws(() => ask('comments', { change: '7' }, { settings }), (e) => e instanceof PlatformError && e.transient === transient, name);
  }
});

test('一頁一頁問接真的執行器：{page} 換成頁碼，第 2 頁第一次退非零、重問一次後接完', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-paged-'));
  try {
    const marker = path.join(dir, 'failed-once');
    // 第 2 頁第一次退 1（模擬斷線），之後照常；第 3 頁起是空的
    const script = [
      'const fs = require("fs"); const [page, marker] = process.argv.slice(1);',
      'if (page === "2" && !fs.existsSync(marker)) { fs.writeFileSync(marker, "x"); process.stderr.write("connection reset"); process.exit(1); }',
      'const ids = { "1": ["a", "b"], "2": ["c"] }[page] || [];',
      'process.stdout.write(JSON.stringify(ids.map((id) => ({ id, author: "someone", body: "內文", createdAt: "2026-09-13T00:00:00Z", change: "7" }))));',
    ].join('\n');
    const settings = allRegistered({ allCommentsPage: [process.execPath, '-e', script, '{page}', marker] });
    const slept = [];
    const got = askEveryPage('allCommentsPage', { settings, sleep: (ms) => slept.push(ms) });
    assert.deepEqual(got.map((x) => x.id), ['a', 'b', 'c']);
    assert.ok(fs.existsSync(marker), '前提：第 2 頁真的失敗過一次');
    assert.deepEqual(slept, [RETRY_WAITS_MS[0]], '只等了一次（第 2 頁重問一次就好）');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('選填的動作沒登記不算缺：missingOperations 不列它、isRegistered 照實回', () => {
  const optional = Object.keys(OPERATIONS).filter((name) => OPERATIONS[name].optional);
  assert.ok(optional.includes('allCommentsPage'), '前提：allCommentsPage 是選填');
  const s = allRegistered();
  for (const name of optional) delete s.platform.operations[name];
  assert.deepEqual(missingOperations(s), []);
  assert.equal(isRegistered('allCommentsPage', s), false);
  assert.equal(isRegistered('allCommentsPage', allRegistered()), true);
  assert.equal(isRegistered('allCommentsPage', allRegistered({ allCommentsPage: [UNSET] })), false);
  assert.equal(isRegistered('allComments', allRegistered({ allComments: [] })), false);
});

test('⑧讀整個專案的留言：登記了 allCommentsPage 就一頁一頁問、不問 allComments；沒登記只問一次 allComments', () => {
  // 假平台的方法用 this 讀自己的答案：askAllComments 要照 platform.ask(...) 呼叫，把方法拆下來單獨呼叫會讀不到 this
  const fake = (pages) => ({
    pages, asked: [], given: [],
    ask(op, args, opts) {
      this.asked.push([op, args.page]);
      this.given.push(opts && opts.settings);
      if (op === 'allComments') return [row('whole')];
      return this.pages[Number(args.page) - 1] || [];
    },
  });
  const s = allRegistered();
  assert.ok(isRegistered('allCommentsPage', s), '前提：這份設定登記了 allCommentsPage');
  const paged = fake([[row('a')], [row('b')], []]);
  assert.deepEqual(askAllComments({ settings: s, platform: paged, sleep: () => {} }).map((x) => x.id), ['a', 'b']);
  assert.deepEqual(paged.asked, [['allCommentsPage', '1'], ['allCommentsPage', '2'], ['allCommentsPage', '3']], '問到空頁為止、不問 allComments');
  assert.ok(paged.given.every((g) => g === s), '每一頁都把同一份設定交給平台');

  const missing = allRegistered();
  delete missing.platform.operations.allCommentsPage;
  for (const [what, settings] of [['沒登記', missing], ['填未設定', allRegistered({ allCommentsPage: [UNSET] })]]) {
    const whole = fake([]);
    assert.deepEqual(askAllComments({ settings, platform: whole, sleep: () => {} }).map((x) => x.id), ['whole'], what);
    assert.deepEqual(whole.asked, [['allComments', undefined]], `${what}：只問一次 allComments`);
    assert.deepEqual(whole.given, [settings], `${what}：設定照樣交給平台`);
  }

  const slept = [];
  const failing = {
    ask(op, args) {
      if (args.page === '2') throw new PlatformError('動作「allCommentsPage」的指令退了 1：連線中斷', { transient: true });
      return args.page === '1' ? [row('a')] : [];
    },
  };
  assert.throws(() => askAllComments({ settings: s, platform: failing, sleep: (ms) => slept.push(ms) }),
    (e) => e instanceof PlatformError && e.message.includes(`第 2 頁試了 ${RETRY_WAITS_MS.length + 1} 次都抓不到（前 1 頁已抓到 1 則）`));
  assert.deepEqual(slept, RETRY_WAITS_MS, '用的是傳進來的 sleep（考題不真的等）');
});
