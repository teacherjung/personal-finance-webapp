// 守平台介面（規矩 E5、H1）。
//
// 為什麼有這一層：原專案七支閘直接呼叫某一個平台的指令列工具，合計三千多行。實際量過，
// 它們只用到平台的九個動作。所以套件定九個問題與答案形狀，各專案自己填一條指令去問。
// （2026-09-14 加第十個 allComments：待裁清單要掃整個專案的留言。）
// （2026-10-08 加第十一、十二個 repoTree、repoFile：下游落後在套件這邊讀使用專案的倉庫。）
// （2026-12-07 加第十三個 allCommentsPage，選填：待裁清單一頁一頁問、失敗只重問那一頁。）
// （2026-12-14 加第十四個 allCommentsSincePage，選填：開工體檢、待裁清單、送審產生器的指令列記住抓過的留言、下次只抓有變的；待裁閘不用。）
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
//   ⑨只抓有變的（allCommentsSincePage＋快取）：沒給快取、沒填倉庫名＝不走這條；沒有快取＝從 1970 問起、寫快取；
//     快取能用＝從「最新編輯時間－10 分鐘」問起，編輯過的就地換掉、新的接在後面、比較舊的不蓋新的；
//     快取滿一天、別的倉庫、形狀壞、時間在未來、版本不對＝整個重抓；抓不到或編輯時間讀不出＝丟錯而且不寫快取；
//     快取寫不進去照樣回答案；回出去的不帶 updatedAt；檔案快取來回一趟、倉庫名的斜線不會變成子資料夾、寫成寫不成都不留暫存檔。
//   ⑩真的跑四個指令列（假平台、假家目錄）：第一次從 1970 抓、之後待裁清單、開工體檢、送審產生器都只抓有變的；
//     待裁閘每次從平台重抓——平台上刪掉的 ⚖️ 還在快取裡時，清單仍列已裁、閘照樣擋。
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
const { spawnSync } = require('node:child_process');
const { gitEnv } = require('../tools/git-env.js');

const NUL = '\u0000';

/** 一份把每個動作都登記好的設定；每個動作回一筆合格的答案。 */
const GOOD = {
  change: { id: '7', title: '標題', body: '說明\n可以多行', baseBranch: 'main', headBranch: 'topic', headSha: 'abc123', state: 'OPEN', isDraft: false, isCrossRepo: false, autoMergeOn: false, changedFileCount: '3', author: 'someone' },
  openChanges: [{ id: '7', baseBranch: 'main', headBranch: 'topic', headSha: 'abc123', isDraft: false, author: 'someone' }],
  comments: [{ id: 'c1', author: 'someone', body: '通過', createdAt: '2026-09-13T00:00:00Z' }],
  allComments: [{ id: 'c1', author: 'someone', body: '通過', createdAt: '2026-09-13T00:00:00Z', change: '7' }],
  allCommentsPage: [{ id: 'c1', author: 'someone', body: '通過', createdAt: '2026-09-13T00:00:00Z', change: '7' }],
  allCommentsSincePage: [{ id: 'c1', author: 'someone', body: '通過', createdAt: '2026-09-13T00:00:00Z', change: '7', updatedAt: '2026-09-13T00:00:00Z' }],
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
const ARGS = { change: '7', sha: 'abc123', branch: 'main', repo: 'acme/app', ref: 'main', path: 'kit-lock.json', page: '1', since: '2026-09-13T00:00:00Z' };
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
  // 該動作的參數記號要剛好一次；展開後的 argv 沒有殘留記號。
  // 記號清單從動作定義算出來、不另抄一份：抄的那份在加新參數時會漏（#177 r1：{since} 沒跟上，貼錯地方照樣綠）
  const tokens = [...new Set(['project', ...Object.values(OPERATIONS).flatMap((op) => op.params)])].map((p) => `{${p}}`);
  assert.ok(tokens.includes('{since}') && tokens.includes('{change}'), '記號清單要算得出東西');
  for (const [name, argv] of Object.entries(doc.operations)) {
    const joined = argv.join(' ');
    for (const token of tokens) {
      assert.ok(joined.split(token).length - 1 <= 1, `${name} 的 ${token} 出現超過一次`);
    }
    for (const p of OPERATIONS[name].params) assert.equal(joined.split(`{${p}}`).length - 1, 1, `${name} 少了或多了參數記號 {${p}}`);
    const settings = { platform: { project: 'o/r', operations: { [name]: argv } } };
    const seen = [];
    try { ask(name, Object.fromEntries(OPERATIONS[name].params.map((p) => [p, 'x'])), { settings, run: (cmd, args) => { seen.push([cmd, ...args]); return { status: 0, stdout: OPERATIONS[name].kind === 'list' ? '[]' : '{}', stderr: '' }; } }); } catch { /* 物件型答案會因形狀不合丟錯，這裡只看展開 */ }
    assert.ok(seen.length === 1 && !seen[0].some((a) => tokens.some((t) => a.includes(t))), `${name} 展開後還有記號：${JSON.stringify(seen[0])}`);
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

// ── 只抓有變的（2026-12-14，選填動作 allCommentsSincePage＋本機快取）──
// 為什麼：一頁一頁問解決了斷線整條失敗，但每次還是從頭抓整個專案的留言（理財 44 頁、約 21 MB，開工、送審、合併各一次）。
const { askChangedSince, fileCommentStore, commentCacheFile, cacheProblem, FULL_REFRESH_MS, SINCE_OVERLAP_MS, SINCE_EPOCH } = require('../tools/platform.js');
const srow = (id, updatedAt, body = '內文') => ({ id, author: 'someone', body, createdAt: '2026-12-01T00:00:00Z', change: '7', updatedAt });
const NOW = Date.parse('2026-12-14T12:00:00Z');
function sinceSettings(project = 'acme/app') {
  const s = allRegistered();
  s.platform.project = project;
  return s;
}
/** 記憶體裡的快取：記下每次讀寫。 */
function memStore(initial = null, { failWrite = false } = {}) {
  return {
    data: initial, reads: 0, writes: [],
    read(project) { this.reads += 1; return this.data && this.data.project === project ? JSON.parse(JSON.stringify(this.data)) : this.data; },
    write(project, data) { if (failWrite) throw new Error('磁碟滿了'); this.writes.push([project, data]); this.data = data; },
  };
}
/** 假平台：每個 since 各一組頁；記下問了什麼。 */
function sinceFake(bySince) {
  return {
    asked: [],
    ask(op, args) {
      this.asked.push([op, args.since, args.page]);
      if (op !== 'allCommentsSincePage') throw new Error(`不該問 ${op}`);
      const pages = bySince[args.since];
      if (!pages) throw new Error(`沒想到會從 ${args.since} 問`);
      const p = pages[Number(args.page) - 1];
      if (typeof p === 'function') return p();
      return p === undefined ? [] : p;
    },
  };
}

test('⑨只抓有變的：沒給快取、或沒填倉庫名＝不走這條（照舊一頁一頁問）', () => {
  const s = sinceSettings();
  const pagedOnly = { asked: [], ask(op, args) { this.asked.push(op); if (op !== 'allCommentsPage') throw new Error(`不該問 ${op}`); return args.page === '1' ? [row('a')] : []; } };
  assert.deepEqual(askAllComments({ settings: s, platform: pagedOnly, sleep: () => {} }).map((x) => x.id), ['a'], '沒給 store');
  for (const project of [undefined, '', UNSET]) {
    const st = memStore();
    const p2 = { asked: [], ask: pagedOnly.ask };
    const settings = sinceSettings();
    settings.platform.project = project;
    askAllComments({ settings, platform: p2, sleep: () => {}, store: st });
    assert.deepEqual([...new Set(p2.asked)], ['allCommentsPage'], `倉庫名是 ${JSON.stringify(project)}`);
    assert.equal(st.reads + st.writes.length, 0, '不碰快取');
  }
  const noSince = sinceSettings();
  delete noSince.platform.operations.allCommentsSincePage;
  const st = memStore();
  askAllComments({ settings: noSince, platform: { asked: [], ask: pagedOnly.ask }, sleep: () => {}, store: st });
  assert.equal(st.reads, 0, '沒登記 allCommentsSincePage 就不碰快取');
});

test('⑨沒有快取：從 1970 問起、問到空頁，寫快取（整個重抓時間＝現在、接著抓的點＝最新編輯時間），回出去的不帶 updatedAt', () => {
  const fake = sinceFake({ [SINCE_EPOCH]: [[srow('a', '2026-12-01T00:00:00Z'), srow('b', '2026-12-10T08:00:00Z')], [srow('c', '2026-12-05T00:00:00Z')], []] });
  const st = memStore();
  const got = askAllComments({ settings: sinceSettings(), platform: fake, sleep: () => {}, store: st, now: () => NOW });
  assert.deepEqual(got.map((x) => x.id), ['a', 'b', 'c']);
  assert.ok(got.every((x) => !Object.hasOwn(x, 'updatedAt')), '回出去的形狀跟 allComments 一樣');
  assert.deepEqual(fake.asked.map((x) => x[2]), ['1', '2', '3']);
  assert.equal(st.writes.length, 1);
  const [project, data] = st.writes[0];
  assert.equal(project, 'acme/app');
  assert.equal(data.fullAt, NOW);
  assert.equal(data.mark, '2026-12-10T08:00:00Z', '最新的編輯時間，不是最後一則的');
  assert.equal(cacheProblem(data, 'acme/app', NOW), null, '寫出去的快取下次接得上');
});

test('⑨快取能用：從「最新編輯時間－10 分鐘」問起；編輯過的就地換、新的接後面、比較舊的不蓋新的、同一刻的以剛抓到的為準；整個重抓時間不變', () => {
  const cache = { v: 1, project: 'acme/app', fullAt: NOW - 60 * 60 * 1000, mark: '2026-12-14T10:00:00Z',
    comments: [srow('a', '2026-12-01T00:00:00Z'), srow('b', '2026-12-14T10:00:00Z', '新'), srow('c', '2026-12-05T00:00:00Z'), srow('e', '2026-12-14T09:58:00Z', '同一刻改之前')] };
  const since = new Date(Date.parse(cache.mark) - SINCE_OVERLAP_MS).toISOString().replace(/\.\d{3}Z$/u, 'Z');
  assert.equal(since, '2026-12-14T09:50:00Z');
  const fake = sinceFake({ [since]: [[srow('a', '2026-12-14T11:00:00Z', '改過'), srow('b', '2026-12-14T09:55:00Z', '舊的副本'), srow('e', '2026-12-14T09:58:00Z', '同一刻改之後'), srow('d', '2026-12-14T11:30:00Z')], []] });
  const st = memStore(cache);
  const got = askAllComments({ settings: sinceSettings(), platform: fake, sleep: () => {}, store: st, now: () => NOW });
  assert.deepEqual(got.map((x) => [x.id, x.body]), [['a', '改過'], ['b', '新'], ['c', '內文'], ['e', '同一刻改之後'], ['d', '內文']]);
  assert.deepEqual(fake.asked.map((x) => x[1]), [since, since], '只從接著抓的點問，不從 1970');
  const data = st.writes[0][1];
  assert.equal(data.fullAt, cache.fullAt, '只抓有變的不算整個重抓');
  assert.equal(data.mark, '2026-12-14T11:30:00Z');
});

test('⑨還沒有留言的專案連跑兩次：第二次照樣從 1970 問起，不往前退到 1969；快取裡的點早於 1970 也一樣', () => {
  const st = memStore();
  const fake = sinceFake({ [SINCE_EPOCH]: [[]] });
  const run = (at) => askAllComments({ settings: sinceSettings(), platform: fake, sleep: () => {}, store: st, now: () => at });
  assert.deepEqual(run(NOW), []);
  assert.deepEqual(run(NOW + 1000), []);
  assert.deepEqual(fake.asked.map((x) => x[1]), [SINCE_EPOCH, SINCE_EPOCH]);
  assert.equal(st.data.fullAt, NOW, '第二次走的是快取，不是整個重抓');
  st.data = { ...st.data, mark: '0000-01-01T00:00:00Z' };
  assert.equal(cacheProblem(st.data, 'acme/app', NOW + 2000), null, '對照組：這個點讀得出來、快取算能用');
  run(NOW + 2000);
  assert.equal(fake.asked.at(-1)[1], SINCE_EPOCH);
});

test('⑨快取不能用（滿一天、別的倉庫、版本不對、時間在未來、形狀壞、重複、沒有清單）＝整個從 1970 重抓', () => {
  const good = { v: 1, project: 'acme/app', fullAt: NOW - 1000, mark: '2026-12-14T10:00:00Z', comments: [srow('a', '2026-12-14T10:00:00Z')] };
  assert.equal(cacheProblem(good, 'acme/app', NOW), null, '對照組：這份能用');
  const bads = {
    滿一天: { ...good, fullAt: NOW - FULL_REFRESH_MS },
    別的倉庫: { ...good, project: 'acme/other' },
    版本不對: { ...good, v: 2 },
    時間在未來: { ...good, fullAt: NOW + 1 },
    接著抓的點讀不出: { ...good, mark: '昨天' },
    形狀壞: { ...good, comments: [{ ...srow('a', '2026-12-14T10:00:00Z'), extra: 1 }] },
    編輯時間讀不出: { ...good, comments: [srow('a', '不是時間')] },
    重複: { ...good, comments: [srow('a', '2026-12-14T10:00:00Z'), srow('a', '2026-12-14T10:00:00Z')] },
    沒有清單: { ...good, comments: null },
    不是物件: [],
  };
  for (const [what, cache] of Object.entries(bads)) {
    assert.ok(cacheProblem(cache, 'acme/app', NOW), `${what}：要判不能用`);
    const fake = sinceFake({ [SINCE_EPOCH]: [[srow('z', '2026-12-14T11:00:00Z')], []] });
    const st = { read: () => cache, write(p, d) { this.saved = d; } };
    const got = askAllComments({ settings: sinceSettings(), platform: fake, sleep: () => {}, store: st, now: () => NOW });
    assert.deepEqual(got.map((x) => x.id), ['z'], `${what}：舊快取的內容不可以混進來`);
    assert.equal(st.saved.fullAt, NOW, `${what}：算整個重抓`);
  }
  const throwingRead = { read() { throw new Error('讀不到'); }, write() {} };
  assert.deepEqual(askAllComments({ settings: sinceSettings(), platform: sinceFake({ [SINCE_EPOCH]: [[srow('z', '2026-12-14T11:00:00Z')]] }), sleep: () => {}, store: throwingRead, now: () => NOW }).map((x) => x.id), ['z'], '讀快取丟錯＝當沒有快取');
});

test('⑨抓不到或編輯時間讀不出＝丟錯而且不寫快取；快取寫不進去照樣回答案', () => {
  const cache = { v: 1, project: 'acme/app', fullAt: NOW - 1000, mark: '2026-12-14T10:00:00Z', comments: [srow('a', '2026-12-14T10:00:00Z')] };
  const since = '2026-12-14T09:50:00Z';
  const st = memStore(cache);
  const slept = [];
  const down = sinceFake({ [since]: [() => { throw new PlatformError('動作「allCommentsSincePage」的指令退了 1：連線中斷', { transient: true }); }] });
  assert.throws(() => askAllComments({ settings: sinceSettings(), platform: down, sleep: (ms) => slept.push(ms), store: st, now: () => NOW }),
    (e) => e instanceof PlatformError && e.message.includes('第 1 頁試了'));
  assert.deepEqual(slept, RETRY_WAITS_MS, '照樣一頁重問幾次');
  const badTime = sinceFake({ [since]: [[srow('b', '2026-12-14')], []] });
  assert.throws(() => askAllComments({ settings: sinceSettings(), platform: badTime, sleep: () => {}, store: st, now: () => NOW }), /編輯時間讀不出來/u);
  assert.equal(st.writes.length, 0, '兩次都沒寫快取');
  const full = memStore(cache, { failWrite: true });
  const got = askAllComments({ settings: sinceSettings(), platform: sinceFake({ [since]: [[srow('b', '2026-12-14T11:00:00Z')], []] }), sleep: () => {}, store: full, now: () => NOW });
  assert.deepEqual(got.map((x) => x.id), ['a', 'b']);
});

test('⑨一頁一頁問帶固定參數：since 每一頁都一樣、頁碼由這裡數；參數給錯＝丟錯', () => {
  const asked = [];
  const got = askEveryPage('allCommentsSincePage', { settings: {}, ask: (op, args) => { asked.push(args); return args.page === '1' ? [srow('a', '2026-12-14T10:00:00Z')] : []; }, sleep: () => {}, args: { since: SINCE_EPOCH } });
  assert.deepEqual(got.map((x) => x.id), ['a']);
  assert.deepEqual(asked, [{ since: SINCE_EPOCH, page: '1' }, { since: SINCE_EPOCH, page: '2' }]);
  for (const args of [{}, { since: SINCE_EPOCH, page: '3' }, { since: SINCE_EPOCH, other: 'x' }]) {
    assert.throws(() => askEveryPage('allCommentsSincePage', { settings: {}, ask: () => [], sleep: () => {}, args }), /要給的參數是 since/u, JSON.stringify(args));
  }
  assert.throws(() => askEveryPage('allCommentsPage', { settings: {}, ask: () => [], sleep: () => {}, args: { since: SINCE_EPOCH } }), /要給的參數是 （沒有）/u);
});

test('⑨檔案快取：來回一趟一樣；倉庫名的斜線不變成子資料夾；不留暫存檔；沒有檔＝null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comment-cache-'));
  try {
    const opts = { home: dir };
    const file = commentCacheFile('acme/app', opts);
    assert.equal(file, path.join(dir, '.cache', 'ai-collab-kit', 'comments', 'acme%2Fapp.json'));
    const st = fileCommentStore(opts);
    assert.equal(st.read('acme/app'), null);
    const data = { v: 1, project: 'acme/app', fullAt: NOW, mark: '2026-12-14T10:00:00Z', comments: [srow('a', '2026-12-14T10:00:00Z')] };
    st.write('acme/app', data);
    assert.deepEqual(st.read('acme/app'), data);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['acme%2Fapp.json'], '不留暫存檔');
    fs.writeFileSync(file, '{壞掉');
    assert.equal(st.read('acme/app'), null, '不是 JSON＝null');
    // 換名失敗（目的地是一個資料夾）：照樣丟錯，暫存檔要收掉
    fs.rmSync(file);
    fs.mkdirSync(file);
    assert.throws(() => st.write('acme/app', data));
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['acme%2Fapp.json'], '寫不成也不留暫存檔');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(typeof askChangedSince, 'function');
});

test('⑩真的跑四個指令列：待裁清單、開工體檢、送審產生器第二次起只抓有變的；待裁閘每次從平台重抓，刪掉的 ⚖️ 不算數', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comment-cache-cli-'));
  try {
    const root = path.join(__dirname, '..');
    const kit = path.join(dir, 'kit');
    const home = path.join(dir, 'home');
    fs.mkdirSync(home);
    for (const d of ['tools', 'templates']) fs.cpSync(path.join(root, d), path.join(kit, d), { recursive: true });
    fs.copyFileSync(path.join(root, 'rules.json'), path.join(kit, 'rules.json'));
    const data = path.join(dir, 'data.json');
    const log = path.join(dir, 'asked.log');
    const script = path.join(dir, 'platform.cjs');
    const t = (minutesAgo) => new Date(Date.now() - minutesAgo * 60000).toISOString();
    const q = { id: 'q1', author: 'ai-acct', createdAt: t(120), updatedAt: t(120), change: '7', body: '## ❓ 待裁（2026-12-19）：要不要做\n選項：a／b\n建議：a' };
    const k = { id: 'k1', author: 'boss-acct', createdAt: t(60), updatedAt: t(60), change: '7', body: '## ⚖️ Boss 裁示（2026-12-19）：做\n原話（對話中，Alpha 轉述）：**「a」**\n原 ❓：https://x.invalid/7#q1' };
    fs.writeFileSync(data, JSON.stringify([q, k]));
    fs.writeFileSync(script, `
const fs = require('node:fs');
const [op, ...args] = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, [op, ...args].join(' ') + '\\n');
const all = JSON.parse(fs.readFileSync(${JSON.stringify(data)}, 'utf8'));
const plain = ({ updatedAt, ...rest }) => rest;
const body = '- **實作者**：Alpha\\n- **複審者**：Beta\\n';
const out = {
  change: () => ({ id: args[0], title: 't', body, baseBranch: 'main', headBranch: 'topic', headSha: 'abc', state: 'OPEN', isDraft: true, isCrossRepo: false, autoMergeOn: false, changedFileCount: '1', author: 'ai-acct' }),
  branchSha: () => ({ sha: 'def' }),
  comments: () => [],
  allCommentsPage: () => (args[0] === '1' ? all.map(plain) : []),
  allCommentsSincePage: () => (args[1] === '1' ? all.filter((c) => Date.parse(c.updatedAt) >= Date.parse(args[0])) : []),
}[op]();
process.stdout.write(JSON.stringify(out));
`);
    const op = (name, ...params) => [process.execPath, script, name, ...params];
    const base = unfilled();
    fs.writeFileSync(path.join(kit, 'settings.json'), JSON.stringify({
      ...base,
      owner: 'Boss',
      participants: [{ role: '裁示者（人）', id: 'Boss', account: 'boss-acct' }, { role: 'AI 甲', id: 'Alpha', account: 'ai-acct' }, { role: 'AI 乙', id: 'Beta', account: 'ai-acct' }],
      reviewers: [{ participant: 'Beta', strongest: 'm', second: 'm', maxEffort: 'max', autoMode: 'x', source: 'beta CLI', launch: 'x', command: 'beta {model} {effort} {reviewTree}', machine: 'x', promptOnly: 'x', verified: '' }],
      reviewLaunch: { changeLink: 'https://x.invalid/{change}', commentLink: 'https://x.invalid/{change}#{comment}', postComment: 'post {change} <你寫好的結論檔>', copyTest: 'x {mutationCopy}' },
      platform: { ...base.platform, name: 'Fake', project: 'fake/repo', clearEnv: [], operations: { ...base.platform.operations,
        change: op('change', '{change}'), branchSha: op('branchSha', '{branch}'), comments: op('comments', '{change}'),
        allCommentsPage: op('allCommentsPage', '{page}'), allCommentsSincePage: op('allCommentsSincePage', '{since}', '{page}') } },
    }));
    const env = { ...gitEnv(), HOME: home };
    delete env.NODE_TEST_CONTEXT;
    /** 跑一支工具；回結果與它這一次問了哪些讀留言的動作。 */
    const cli = (...args) => {
      fs.writeFileSync(log, '');
      const r = spawnSync(process.execPath, [path.join(kit, args[0]), ...args.slice(1)], { cwd: kit, env, encoding: 'utf8' });
      const asked = fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('allComments'));
      return { code: r.status, text: `${r.stdout}${r.stderr}`, asked };
    };
    const since = new Date(Date.parse(k.updatedAt) - SINCE_OVERLAP_MS).toISOString().replace(/\.\d{3}Z$/u, 'Z');
    const onlyNew = [`allCommentsSincePage ${since} 1`, `allCommentsSincePage ${since} 2`];

    const first = cli('tools/pending-rulings.js');
    assert.equal(first.code, 0, first.text);
    assert.deepEqual(first.asked, [`allCommentsSincePage ${SINCE_EPOCH} 1`, `allCommentsSincePage ${SINCE_EPOCH} 2`], '沒有快取：從頭抓');
    assert.ok(fs.existsSync(commentCacheFile('fake/repo', { home })), '記在（假的）家目錄');
    assert.deepEqual(cli('tools/pending-rulings.js').asked, onlyNew, '待裁清單第二次只抓有變的');
    const pre = cli('tools/preflight.js', '--skip-downstream', '--skip-seats');
    assert.deepEqual(pre.asked, onlyNew, '開工體檢也只抓有變的');
    assert.match(pre.text, /已裁：1 則/u);
    assert.deepEqual(cli('tools/review-launch.js', '7', '--reviewer', 'Beta', '--dir', dir).asked, onlyNew, '送審產生器也只抓有變的');

    // 平台上把 ⚖️ 刪掉：快取看不到（守不到①），所以待裁閘不可以用快取
    fs.writeFileSync(data, JSON.stringify([q]));
    assert.match(cli('tools/pending-rulings.js').text, /已裁：1 則/u, '守不到①照實釘住：清單要等隔天整個重抓');
    const gate = cli('tools/gates/check-pending-rulings.js', '7');
    assert.deepEqual(gate.asked, ['allCommentsPage 1', 'allCommentsPage 2'], '待裁閘從平台重抓，不問只抓有變的');
    assert.equal(gate.code, 1, gate.text);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
