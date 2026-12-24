// 守「專案設定只有一份」：值住在 settings.json，PROJECT-SETTINGS.md 是產物。
//
// 為什麼：每一支機器都要讀專案設定。值若只寫在那份 Markdown 裡，機器得去解讀表格；
// 兩邊各存一份就會漂——套件倉庫的案例簿裡「同一條規矩寫在六個地方各漏一項」是有代價的實例。
//
// 守得到的：
//   ①PROJECT-SETTINGS.md 與重新產生的結果逐字元相同（手改就紅）；
//   ②每個會被輸出的欄位都合契約（單行、非空、無空字元），並且編成字面文字；
//   ③機器啟用狀態只能填約定的那三種；
//   ④啟用表裡每一支機器標的規矩條號都真的存在（機器與規矩兩份不可以各指各的）；
//   ⑤**標籤與登記不可以互相矛盾**：本文標「靠自覺」的條號，不可以同時有一支「已啟用」的機器登記在它名下。
//     2026-09-13 稽核抓到三條（A1、A5、K1）：本文說沒有機器、登記表說已啟用。收法是兩邊各退一步——
//     合併指令不讀合併預授權，所以它只登記 H1；設定產生器守的是「值只有一份」，所以改登記 K1；
//     而 K1 確實有機器守（三份產物逐字元比對），所以標籤照實改掉，不再寫「靠自覺」。
//   ⑥本文與機器索引指名的每一份範本都要真的在，而且帶著它自己的固定小標；
//   ⑦每一支工具都要有同名的考題檔。2026-09-13 稽核抓到：整支考題檔改名或刪掉，全卷照樣退 0——
//     沒有任何東西在數考題。這一題就是那個金絲雀；
//   ⑧**閘的登記對帳（規矩 H1）**：tools/gates/ 裡的每一支閘都要登記在 settings.json 的 gates，
//     登記的每一道閘檔案都要在——磁碟與登記是兩個獨立來源，一邊漏了另一邊就紅。
//     原專案的對帳題是「腳本自報的閘名 vs 文件點名的閘名」；這裡文件是產物、閘由合併指令從登記讀，
//     所以第二個獨立來源只剩磁碟上的檔案。合併指令只跑登記的閘，所以「寫了閘卻忘了登記」正是這題要抓的。
//
//   ⑨**考題用的空白設定跟得上真設定**（2026-09-13 搬家驗屋）：「真的跑一遍指令」的題改在複本裡、配一份空白設定跑，
//     不讀本倉庫那份（專案填了真設定之後，讀它＝紅燈、問真平台、在真禁區埋假機密）。那份空白設定的欄位名與型別
//     要跟 settings.json 一模一樣，而且對外動作的欄位真的都是「未設定」——不然複本裡跑的就不是「沒填」那條路。
//
// ⚠️ 守不到的：欄位填的值對不對（填了「未設定」以外的字不代表那台機器真的裝好）、
//    「已啟用」是不是真的啟用（那要靠人去驗，驗過才把日期填上）、
//    以及機器索引 MACHINES.md 與這張啟用表有沒有漏對——那兩份的表是不同軸（一份按規矩條號、
//    一份按機器），我試過拿名字互比，結果是拿標籤定義表去比機器名，屬於誤判，已撤掉。
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build, read, outFile, STATES, customBinaryExtensions } = require('../tools/build-settings.js');
const { read: readRules } = require('../tools/build-rules.js');
const { unfilled, UNFILLED_FILE } = require('./helpers/kit-copy.js');
const { OPERATIONS } = require('../tools/platform.js');
const OPTIONAL_OPERATIONS = Object.keys(OPERATIONS).filter((name) => OPERATIONS[name].optional);
const { spawnSync } = require('node:child_process');
const { gitEnv } = require('../tools/git-env.js');

/**
 * 把遠端網址拆成路徑的每一段（去掉 .git、小寫）：https://host/a/b.git、ssh://user@host/a/b.git、
 * user@host:a/b.git（scp 簡寫）、本機路徑都收。只在「倉庫身分對得上遠端」那一題用。
 */
function remoteSegments(url) {
  let p = url.trim();
  const scp = /^[^/@:]+@[^/:]+:(.+)$/u.exec(p);
  if (scp) p = scp[1];
  else { try { p = new URL(p).pathname; } catch { /* 不是網址＝本機路徑，照原樣拆 */ } }
  return p.replace(/\.git\/?$/u, '').split('/').filter(Boolean).map((s) => s.toLowerCase());
}

test('PROJECT-SETTINGS.md 與 settings.json 產生的結果逐字元相同（設定說明是產物、不要手改）', () => {
  assert.equal(
    fs.readFileSync(outFile, 'utf8'),
    build(read()),
    'PROJECT-SETTINGS.md 跟 settings.json 對不上：那份說明是產物，要改請改 settings.json，再跑 node tools/build-settings.js',
  );
});

test('個別工具登記的完整名字列入設定說明，空欄與缺欄仍列空', () => {
  const data = unfilled();
  data.forbidden.allowedTools = ['mcp__probe_exact__Repo.Get', 'mcp__probe_apps__provider__read-record'];
  const line = build(data).split('\n').find((s) => s.startsWith('- 個別准用的完整工具名'));
  assert.ok(line, '設定說明漏掉個別工具名：檢查 tools/build-settings.js 的禁區節，重跑 node --test tests/settings.test.js');
  assert.ok(line.endsWith('mcp\\_\\_probe\\_exact\\_\\_Repo\\.Get、mcp\\_\\_probe\\_apps\\_\\_provider\\_\\_read\\-record'),
    '完整工具名的大小寫、分段或符號被改掉：檢查 tools/build-settings.js 的禁區節，重跑 node --test tests/settings.test.js');
  for (const value of [[], undefined]) {
    data.forbidden.allowedTools = value;
    const emptyLine = build(data).split('\n').find((s) => s.startsWith('- 個別准用的完整工具名'));
    assert.ok(emptyLine && emptyLine.endsWith('（空）'), '空清單仍須看得見：檢查 tools/build-settings.js 的禁區節，重跑 node --test tests/settings.test.js');
  }
});

test('啟用狀態只能填約定的那三種', () => {
  for (const machine of read().machines) {
    assert.ok(
      STATES.includes(machine.state),
      `機器「${machine.name}」的狀態是「${machine.state}」，不在 ${STATES.join('／')} 裡`,
    );
  }
});

test('啟用表裡每一支機器標的規矩條號都存在', () => {
  const ids = [];
  for (const section of readRules().sections) {
    for (const rule of section.rules) ids.push(`${section.letter}${rule.n}`);
  }
  for (const machine of read().machines) {
    const cited = machine.rules.split('、').map((x) => x.trim()).filter(Boolean);
    assert.ok(cited.length > 0, `機器「${machine.name}」沒有標任何規矩條號`);
    for (const id of cited) {
      assert.ok(ids.includes(id), `機器「${machine.name}」標了不存在的條號 ${id}`);
    }
  }
});

/** 從 MACHINES.md 的標籤定義表抽名字（跟 rules-length 那題同一個來源），再判一個標籤的**名字**是哪一個。 */
function labelNames() {
  const text = fs.readFileSync(path.join(__dirname, '..', 'MACHINES.md'), 'utf8');
  const at = text.indexOf('每條最後一行的執行者標籤，定義在這裡、只在這裡');
  assert.ok(at >= 0, '找不到標籤定義表');
  const names = [];
  for (const line of text.slice(at).split('\n')) {
    if (!line.startsWith('|')) { if (names.length) break; continue; }
    const first = line.split('|')[1].trim();
    if (!first || first.startsWith('---') || first === '標籤') continue;
    names.push(first);
  }
  assert.ok(names.includes('靠自覺'), '定義表裡要有「靠自覺」');
  return names;
}
const labelOf = (tag, names) => names.filter((n) => tag.startsWith(n)).sort((a, b) => b.length - a.length)[0] || null;

/**
 * 標籤與登記互相矛盾的清單（空＝沒矛盾）。已安裝未啟用的也算（搬家修正 r1 B2）：專案填完設定就會把它改成已啟用——
 * 只看已啟用的話，套件倉庫裡永遠綠、專案一啟用才紅（待裁清單工具就是這樣撞上的）。只有還沒移植的不算。
 */
function contradictions(machines, tags, names) {
  const out = [];
  for (const machine of machines) {
    if (machine.state === '未移植') continue;
    for (const id of machine.rules.split('、').map((x) => x.trim()).filter(Boolean)) {
      const tag = tags.get(id);
      if (!tag) { out.push(`機器「${machine.name}」標了不存在的條號 ${id}`); continue; }
      // r1 Medium⑭：原本只比整串等於「靠自覺」，加一句射程說明（「靠自覺；尚未接線」）就繞過去了
      if (labelOf(tag, names) === '靠自覺') {
        out.push(`機器「${machine.name}」登記成${machine.state}、標的是 ${id}，但本文說 ${id} 靠自覺（「${tag}」）——兩份說法必須擇一改正，不可以並存`);
      }
    }
  }
  return out;
}

test('本文標「靠自覺」的條號，不可以同時有一支已安裝或已啟用的機器登記在它名下（看標籤的名字，不看整串）', () => {
  const names = labelNames();
  const tags = new Map();
  for (const section of readRules().sections) {
    for (const rule of section.rules) tags.set(`${section.letter}${rule.n}`, rule.tag);
  }
  assert.deepEqual(contradictions(read().machines, tags, names), []);
  // 判準本身（假資料）：已安裝未啟用的也要抓；還沒移植的不抓；標籤名字看開頭
  const fakeTags = new Map([['Z1', '靠自覺；工具只列清單'], ['Z2', '清單腳本列；照做靠自覺']]);
  const m = (state, rules = 'Z1') => ({ name: `假機器（${state}）`, rules, state });
  assert.equal(contradictions([m('已安裝未啟用')], fakeTags, names).length, 1, '已安裝未啟用、掛在靠自覺底下＝矛盾（專案一啟用就撞）');
  assert.equal(contradictions([m('已啟用')], fakeTags, names).length, 1);
  assert.equal(contradictions([m('未移植')], fakeTags, names).length, 0, '還沒移植的不算');
  assert.equal(contradictions([m('已啟用', 'Z2')], fakeTags, names).length, 0, '標籤開頭是機器名字＝不矛盾');
  assert.equal(labelOf('靠自覺；尚未接線', names), '靠自覺', '帶射程說明的標籤名字還是靠自覺');
  assert.equal(labelOf('考題只守清單一致；合理性靠自覺', names), '考題', '名字看開頭，不看後面提到的字');
});

test('本文與機器索引指名的每一份範本都在，而且帶著自己的固定小標', () => {
  const root = path.join(__dirname, '..');
  const machines = fs.readFileSync(path.join(root, 'MACHINES.md'), 'utf8');
  const cited = [...machines.matchAll(/`(templates\/[a-z0-9-]+(?:\.(?:md|json|yml))?)`/gu)].map((m) => m[1]);
  assert.ok(cited.length >= 5, `機器索引只指到 ${cited.length} 份範本：那張表的形狀變了`);
  const onDisk = fs.readdirSync(path.join(root, 'templates')).map((f) => `templates/${f}`);
  for (const file of new Set(cited)) {
    assert.ok(onDisk.includes(file), `機器索引指到 ${file}，但檔案不在`);
  }
  for (const file of onDisk) {
    assert.ok(cited.includes(file), `${file} 在倉庫裡，但機器索引那張表沒指到它——沒人指的範本會靜靜爛掉`);
  }
  // 固定小標是規矩 E1、G3 指名的字串：範本要真的吐得出來——**在機器讀得到的行的行首**，不是藏在註解或圍欄裡
  // （r1 Medium⑮：原本用 includes，把小標改成 HTML 註解照樣綠，填範本後畫面上根本沒有那個小標）
  // 「讀哪些行」只有一份實作（r2 Medium③：這裡原本自己寫一份，三個反引號就提早關掉四個反引號的圍欄）
  // r5 之後只讀開頭那一段：固定小標要出現在範本的第一個特殊行（引用、圍欄、註解、圖片、連結定義、縮排…）之前
  const { leadingLines } = require('../tools/markdown-effective.js');
  const hasHeading = (md, re) => leadingLines(md).lines.some((l) => re.test(l));
  const must = [['templates/pr-body.md', /^### 複審後掃\s*$/u], ['templates/scan-record.md', /^\*\*掃描時序\*\*/u]];
  for (const [file, re] of must) {
    const md = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(hasHeading(md, re), `${file} 開頭那一段裡找不到固定小標 ${re}（讀到第 ${leadingLines(md).stopAt} 行就停了）`);
  }
  const H = /^### 複審後掃\s*$/u;
  assert.ok(hasHeading('a\n### 複審後掃\nb', H), '對照組：正常寫的小標要認得');
  assert.ok(!hasHeading('a\n<!--\n### 複審後掃\n-->\nb', H), '小標包在註解裡＝不算');
  assert.ok(!hasHeading('```\n### 複審後掃\n```', H), '圍欄裡的行不算');
  assert.ok(!hasHeading('````md\n範例\n```\n### 複審後掃\n````\nb', H), '四反引號圍欄（r2 反例）');
  assert.ok(!hasHeading(['```md', '<!--', '```', '-->', '```', '### 複審後掃', '```', 'b'].join('\n'), H), '交錯的註解與圍欄（r3 反例）');
  for (const f of ['```', '~~~']) {
    assert.ok(!hasHeading([`${f}md <!--`, 'x', f, `${f}md`, '-->', '### 複審後掃', f].join('\n'), H), `${f}：圍欄開頭行帶註解記號（r4 反例）`);
  }
  assert.ok(!hasHeading('> 上輪\n### 複審後掃', H), '引用後直接接小標：不在開頭那一段（r5 反例三；要寫在引用前面）');
});

test('每一支工具都有同名的考題檔（考題檔被刪掉或改名要有人發現）', () => {
  const root = path.join(__dirname, '..');
  const toolsDir = path.join(root, 'tools');
  const gatesDir = path.join(toolsDir, 'gates');
  const tools = fs.readdirSync(toolsDir).filter((f) => f.endsWith('.js')).sort();
  // 閘住在 tools/gates/，一樣要有同名考題（新增一道閘就一定被數到）
  const gates = fs.existsSync(gatesDir) ? fs.readdirSync(gatesDir).filter((f) => f.endsWith('.js')).sort() : [];
  const tests = new Set(fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.js')));
  assert.ok(tools.length >= 5, `tools/ 只剩 ${tools.length} 支：這一題自己的前提變了`);
  // 產生器三支共用同一份資料契約，考題另立一支；其餘一支工具對一支考題
  const shared = {
    'build-rules.js': 'rules-length.test.js',
    'build-casebook-index.js': 'casebook.test.js',
    'build-settings.js': 'settings.test.js',
    'settings-data.js': 'settings.test.js',   // 只有一個讀取函式，跟設定產生器同一支考題
  };
  for (const tool of tools) {
    const expected = shared[tool] || tool.replace(/\.js$/u, '.test.js');
    assert.ok(tests.has(expected), `工具 ${tool} 找不到對應的考題檔 ${expected}——被刪掉或改名了嗎`);
  }
  for (const gate of gates) {
    const expected = gate.replace(/\.js$/u, '.test.js');
    assert.ok(tests.has(expected), `閘 gates/${gate} 找不到對應的考題檔 ${expected}——被刪掉或改名了嗎`);
  }
  assert.ok(tests.has('data-contract.test.js'), '資料契約的負向考題不見了');
  // 跟 tests/manifest.test.js 互相盯著（r1 Medium⑫：這一支自己被刪掉時原本沒有人數考題）
  assert.ok(tests.has('manifest.test.js'), '考題清單那一支不見了');
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'manifest.json'), 'utf8'));
  assert.ok(manifest.includes('settings.test.js'), '這一支要在清單上');
});

test('閘的登記對帳（規矩 H1）：磁碟上的每一支閘都有登記，登記的每一道閘都在磁碟上', () => {
  const root = path.join(__dirname, '..');
  const onDisk = fs.readdirSync(path.join(root, 'tools', 'gates')).filter((f) => f.endsWith('.js')).map((f) => `tools/gates/${f}`).sort();
  assert.ok(onDisk.length >= 5, `tools/gates/ 只剩 ${onDisk.length} 支：這一題自己的前提變了`);
  // 每一筆登記先驗形狀、再對帳；不先濾掉看不懂的登記（r1 Medium⑬：濾掉＝登記了不存在的閘也全綠）
  const registered = [];
  for (const g of read().gates) {
    assert.equal(g.command, 'node', `閘「${g.name}」的指令不是 node：登記的形狀變了`);
    assert.ok(Array.isArray(g.args) && g.args.length === 1 && typeof g.args[0] === 'string', `閘「${g.name}」的參數不是剛好一個檔案路徑`);
    assert.ok(g.args[0].startsWith('tools/gates/') && g.args[0].endsWith('.js'), `閘「${g.name}」登記的路徑「${g.args[0]}」不在 tools/gates/ 底下`);
    assert.ok(fs.existsSync(path.join(root, g.args[0])), `閘「${g.name}」登記的檔案「${g.args[0]}」不存在`);
    assert.ok(!registered.includes(g.args[0]), `閘「${g.name}」的檔案「${g.args[0]}」被登記了兩次`);
    registered.push(g.args[0]);
  }
  registered.sort();
  for (const file of onDisk) assert.ok(registered.includes(file), `磁碟上有 ${file}，但 settings.json 的 gates 沒登記它——合併指令不會跑它`);
  assert.deepEqual(registered, onDisk, '登記的集合要跟磁碟一模一樣');
});

test('⑨考題用的空白設定跟 settings.json 形狀一致，而且對外動作的欄位真的沒填', () => {
  // 形狀＝欄位名與型別；陣列只看「是陣列」（填設定會改長度）
  const shape = (v) => (Array.isArray(v) ? 'array'
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])])) : typeof v);
  const withoutAssignments = (data) => {
    require('../tools/ruling-assignments.js').assignmentsOf(data);
    customBinaryExtensions(data);
    const required = { ...data };
    delete required.rulingAssignments;
    delete required.binaryExtensions;
    // 選填的平台動作（tools/platform.js 的 OPERATIONS 標 optional）：既有專案同步之後設定裡沒有這一格是合法的
    //（Codex #140 r1 R1：只比形狀會讓同步後的三關紅），所以兩邊都拿掉再比；有填的就要是陣列，填成別的型別照樣紅。
    const operations = data.platform && data.platform.operations;
    if (operations && typeof operations === 'object' && !Array.isArray(operations)) {
      const kept = { ...operations };
      for (const name of OPTIONAL_OPERATIONS) {
        if (Object.hasOwn(kept, name)) assert.ok(Array.isArray(kept[name]), `選填的平台動作 ${name} 有填就要是陣列`);
        delete kept[name];
      }
      required.platform = { ...data.platform, operations: kept };
    }
    return required;
  };
  assert.deepEqual(shape(withoutAssignments(unfilled())), shape(withoutAssignments(read())), `${path.basename(UNFILLED_FILE)} 的形狀跟 settings.json 不一樣：設定多了或少了一欄，空白設定要一起改`);
  assert.deepEqual(
    shape(withoutAssignments(unfilled())),
    shape(withoutAssignments({ ...read(), binaryExtensions: ['.bmp', '.WAV'] })),
    '合法選填 binaryExtensions 欄位不應破壞設定形狀檢查',
  );
  assert.throws(() => withoutAssignments({ ...read(), binaryExtensions: '.bmp' }), /二進位副檔名設定（binaryExtensions）/u);
  assert.throws(() => withoutAssignments({ ...read(), binaryExtensions: ['bmp'] }), /二進位副檔名設定（binaryExtensions\[0\]）/u);
  // 既有專案同步之後：設定裡沒有選填的平台動作也要過；必填的少一格照樣看得出來；選填的填成別的型別照樣紅
  assert.ok(OPTIONAL_OPERATIONS.length >= 1, '前提：至少有一個選填的平台動作（沒有＝下面的相容對照不成立）');
  // 不要求那一格本來就在：使用專案同步了這支考題、自己的設定還沒有選填動作時，這裡要照樣過（拿掉＝什麼都不做）
  const withoutOps = (data, names) => {
    const operations = { ...data.platform.operations };
    for (const name of names) delete operations[name];
    return { ...data, platform: { ...data.platform, operations } };
  };
  assert.deepEqual(shape(withoutAssignments(unfilled())), shape(withoutAssignments(withoutOps(read(), OPTIONAL_OPERATIONS))),
    '設定裡沒有選填的平台動作（既有專案同步後的樣子）不應破壞設定形狀檢查');
  assert.ok(Object.hasOwn(read().platform.operations, 'allComments'), '前提：設定裡有必填的 allComments（沒有＝下面的對照組不成立）');
  assert.notDeepEqual(shape(withoutAssignments(unfilled())), shape(withoutAssignments(withoutOps(read(), ['allComments']))),
    '對照組：少了必填的平台動作要看得出來');
  for (const name of OPTIONAL_OPERATIONS) {
    const bad = { ...read() };
    bad.platform = { ...bad.platform, operations: { ...bad.platform.operations, [name]: 'gh api' } };
    assert.throws(() => withoutAssignments(bad), new RegExp(`選填的平台動作 ${name} 有填就要是陣列`, 'u'));
  }
  assert.notDeepEqual(shape({ a: { b: 1 } }), shape({ a: { b: '1' } }), '對照組：型別變了要看得出來');
  assert.notDeepEqual(shape({ a: {} }), shape({ a: { b: [] } }), '對照組：多一欄要看得出來');

  const u = unfilled();
  const UNSET = '未設定';
  assert.equal(u.mainBranch, UNSET);
  assert.equal(u.platform.project, UNSET);
  for (const [op, argv] of Object.entries(u.platform.operations)) assert.deepEqual(argv, [UNSET], `平台動作 ${op} 要沒填`);
  assert.equal(u.forbidden.name, UNSET);
  assert.equal(u.scanner.participant, UNSET);
  assert.deepEqual(Object.keys(u.scanner), ['participant', 'tool', 'assignedBy', 'tieBreak', 'fallback'], '掃描者只寫名字與程序，模型、推理、來源、指令住 reviewers 那一列');
  assert.equal(u.mergeCommand.command, UNSET);
  assert.deepEqual(u.checks.commands, [[UNSET]]);
  assert.equal(u.checks.mainWorktree, UNSET, '主目錄布局要沒登記（三關執行器照舊放行、全綠那一行說沒驗）');
  assert.deepEqual(u.checks.indexAnchors, [UNSET], '索引錨點要沒登記');
  for (const p of u.participants) assert.equal(p.id, UNSET, `身分「${p.role}」要沒填`);
  assert.deepEqual(u.defaultDivision, { implementer: UNSET, reviewer: UNSET }, '分工設定要沒填（空白範本不可以帶套件倉庫自己的分工）');
  assert.equal(u.owner, UNSET, '擁有者要沒填（空白範本不可以帶套件倉庫自己的擁有者）');
});

test('⑨b 空白設定跟 settings.json 在套件共用的欄位逐字相同（只准專案自己的值不同）', () => {
  // 為什麼（2026-09-26 套件倉庫填了自己的設定之後）：根目錄那份從此是套件倉庫自己的值、空白範本是給新專案的正本，
  // 變成兩份。⑨ 只比形狀、陣列只看「是陣列」，所以套件共用的東西（機器表的名字與條號、閘的名字／條號／指令、
  // 位置表的項目與條號、貼文帳號資格）在其中一份改了、另一份沒跟上，⑨ 不會紅——新專案會拿到少一列機器或指錯條號的範本。
  // 刻意不比的：識別值值域（使用專案可以放寬）、參與者、分工設定、來源字串、位置的值、掃描發射者、機器與閘的狀態——那些本來就是專案自己的值。
  // 閘的順序各專案可以不同（合併指令照登記順序跑），所以排序後比。
  const a = read();
  const u = unfilled();
  assert.deepEqual(u.machines.map((m) => [m.name, m.rules]), a.machines.map((m) => [m.name, m.rules]), '機器表的名字或條號兩份不一樣：要改請兩份一起改（settings.json 與 tests/helpers/unfilled-settings.json），再跑 node tools/build-settings.js');
  const gateKey = (g) => JSON.stringify([g.name, g.rules, g.command, g.args]);
  assert.deepEqual(u.gates.map(gateKey).sort(), a.gates.map(gateKey).sort(), '閘的名字、條號或指令兩份不一樣：要改請兩份一起改（settings.json 與 tests/helpers/unfilled-settings.json），再跑 node tools/build-settings.js');
  assert.deepEqual(u.locations.map((l) => [l.item, l.rules]), a.locations.map((l) => [l.item, l.rules]), '位置表的項目或條號兩份不一樣：要改請兩份一起改（settings.json 與 tests/helpers/unfilled-settings.json），再跑 node tools/build-settings.js');
  assert.equal(u.accountRule, a.accountRule, '貼文帳號資格兩份不一樣：要改請兩份一起改（settings.json 與 tests/helpers/unfilled-settings.json），再跑 node tools/build-settings.js');
});

test('設定的倉庫身分要跟這棵樹的遠端倉庫對得上（照舊習慣抄了套件根目錄那份設定卡＝紅）', (t) => {
  // 為什麼（裁示者 2026-09-27 要的）：套件倉庫根目錄的 settings.json 填了套件自己的值之後，新專案照舊習慣抄它，
  // 合併指令就會去問、甚至合併套件倉庫的PR；而從設定到按鍵之前，沒有任何一處核對「設定寫的倉庫」跟「這棵樹連到哪個倉庫」。
  // 判法：platform.project 的每一段，要等於 origin 網址路徑最後的那幾段（去掉 .git；大小寫不分——多數平台不分）。
  // 守不到的：沒有 origin、或 settings.json 不在某個倉庫的根目錄（考題在複本裡跑）＝跳過並寫明；
  //   它只比「兩者一致」，origin 本身指錯倉庫看不出來；倉庫身分沒填（空白設定）也跳過。
  const project = read().platform && read().platform.project;
  if (!project || project === '未設定') { t.skip('倉庫身分沒填（空白設定）：沒有東西可以比'); return; }
  const root = path.join(__dirname, '..');
  const git = (...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env: gitEnv() });
  const top = git('rev-parse', '--show-toplevel');
  if (top.status !== 0 || fs.realpathSync(top.stdout.trim()) !== fs.realpathSync(root)) { t.skip('settings.json 所在的目錄不是某個倉庫的根目錄（考題在複本裡跑）：沒有遠端可以比'); return; }
  const url = git('remote', 'get-url', 'origin');
  if (url.status !== 0) { t.skip('這個倉庫沒有 origin 遠端：沒有東西可以比'); return; }
  const want = project.split('/').filter(Boolean).map((s) => s.toLowerCase());
  assert.ok(want.length >= 1, '倉庫身分要至少有一段');
  assert.deepEqual(
    remoteSegments(url.stdout).slice(-want.length),
    want,
    `settings.json 的 platform.project 是「${project}」，這棵樹的 origin 卻是 ${url.stdout.trim()}：設定卡指向別的倉庫（抄到套件根目錄那份？），合併指令與閘會去動那個倉庫`,
  );
  // 對照組：拆網址的那一支要認得三種寫法
  assert.deepEqual(remoteSegments('git@github.com:Owner/Repo.git'), ['owner', 'repo'], 'scp 簡寫要拆得出來');
  assert.deepEqual(remoteSegments('https://example.com/a/b/c.git/'), ['a', 'b', 'c'], 'https 多層路徑要拆得出來');
  assert.deepEqual(remoteSegments('ssh://git@example.com/x/y.git'), ['x', 'y'], 'ssh 網址要拆得出來');
});

test('照 GitHub 範本填完平台動作與合併指令，設定說明書照樣產得出來；合併訊息的換行留在指令裡（搬家修正 r1 B1）', () => {
  const tpl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'templates', 'platform-github.json'), 'utf8'));
  const filled = JSON.parse(JSON.stringify(read()));
  filled.platform = { ...filled.platform, name: 'GitHub', project: 'owner/repo', clearEnv: tpl.clearEnv, operations: tpl.operations };
  filled.mergeCommand = tpl.mergeCommand;
  assert.ok(filled.mergeCommand.args.some((a) => a.includes('\n')), '前提：範本的合併訊息真的是兩行');
  let md;
  assert.doesNotThrow(() => { md = build(filled); }, '照範本抄完，產生器不可以停在「有換行」');
  const line = md.split('\n').find((l) => l.startsWith('全綠之後執行的合併指令：'));
  assert.ok(line, '說明書裡要有合併指令那一行');
  // 說明書把 ASCII 標點一律跳脫（字面編碼），所以比對跳脫後的樣子
  assert.ok(line.includes('Reviewed\\-By'), `說明書那一行要看得到 Reviewed-By：${line}`);
  assert.ok(line.includes('\\\\n'), '換行在說明書裡寫成看得見的 \\n（跳脫後是兩個反斜線加 n）');
  assert.ok(md.includes('allComments') && md.includes('repoFile') && md.includes('allCommentsPage'), '每個動作都排得出來（含選填的 allCommentsPage）');
});

test('選填裁示者指派列入設定說明；缺省維持原產物、壞形狀不能產生', () => {
  const f = require('./helpers/ruling-assignment-fixture.js').fixture();
  const data = { ...unfilled(), ...f.settings };
  const output = build(data);
  assert.ok(output.includes('### 裁示者指派（A1）'));
  assert.ok(output.includes('本工作線的工程與必要前置'));
  assert.ok(output.includes('範圍語意與來源真偽由實作者及複審核對'));
  data.rulingAssignments = null; assert.throws(() => build(data), /裁示指派設定/u);
  delete data.rulingAssignments; assert.ok(!build(data).includes('### 裁示者指派（A1）'));
});

test('複審者自己的掃描指令另列一張表：沒這一格與「未設定」的列不印，都沒有就整張不印', () => {
  const TITLE = '它當掃描者時的啟動指令樣板';
  const base = unfilled();
  const row = (participant, scanCommand) => ({ ...base.reviewers[0], participant, ...(scanCommand === undefined ? {} : { scanCommand }) });
  const participants = [...base.participants, ...['甲', '乙', '丙', '丁'].map((id) => ({ ...base.participants[0], id }))];
  const tableOf = (reviewers) => build({ ...base, participants, reviewers }).split('\n\n').find((part) => part.includes(TITLE));
  const lines = tableOf([row('甲', 'scan-a {scanTree}'), row('乙'), row('丙', '未設定'), row('丁', 'scan-d | {outFile}')]).split('\n').slice(2);
  assert.deepEqual(lines.map((l) => l.split(' | ')[0]), ['| 甲', '| 丁']);
  assert.match(lines[0], /scan/u);
  assert.equal(tableOf([row('乙'), row('丙', '未設定')]), undefined);
});
