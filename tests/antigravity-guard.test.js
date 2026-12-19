// 守禁區攔截器的 Antigravity 側（規矩 B1；tools/antigravity-guard.js、templates/hook-antigravity-global.json）。
//
// 為什麼：Antigravity 的鉤子自己出錯＝放行（退非零、印壞 JSON），跟 Claude、Codex 的「退 2＝擋」相反。
// 所以這裡每一種壞法都真的用 /bin/sh 跑那一行，要看到「退 0＋整段是拒絕的 JSON」。
// 守得到的：①判斷跟共用那一支逐名相同（沒有另一份判斷）②輸入怪的一律拒絕
//   ③複本壞、node 起不來（改回來就恢復）、攔截器自己壞掉，一律拒絕 ④範本的形狀 ⑤--line 印的就是範本換好佔位
//   ⑥--check 缺哪一層、被改過、停用、清單換了都紅。
// ⚠️ 守不到的：真的 Antigravity 有沒有起這個鉤子、逾時（量測記在 tools/antigravity-guard.js 檔頭）；家目錄現在的內容（跑 --check）。
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { KIT, FAKE, DENIED, ALLOWED, base, fakeHome, withScratch } = require('./helpers/guard-rig.js');
const { COPY_FILES, CLAUDE_BASE, fingerprintDir } = require('../tools/guard-copy.js');
const { cli } = require('../tools/forbidden-tools.js');
const guard = require('../tools/antigravity-guard.js');

const CANARY = `mcp__${guard.CANARY_CALL.toolCall.args.ServerName}__${guard.CANARY_CALL.toolCall.args.ToolName}`;
const LIST = { ...FAKE, safeServers: [...FAKE.safeServers, 'guard_canary'], deny: [...FAKE.deny, CANARY] };

/** 假家目錄裡擺一份複本（四個檔），回 { home, copy, fp, command }。 */
function rig(scratch, { forbidden = LIST, edit } = {}) {
  const home = fakeHome(scratch);
  const stage = path.join(home, 'stage');
  for (const rel of COPY_FILES) {
    fs.mkdirSync(path.dirname(path.join(stage, rel)), { recursive: true });
    if (rel === 'settings.json') fs.writeFileSync(path.join(stage, rel), `${JSON.stringify({ forbidden }, null, 2)}\n`); // 跟 tools/guard-copy.js 抽複本的寫法相同，指紋才跟同一份清單的樹對得上
    else fs.copyFileSync(path.join(KIT, rel), path.join(stage, rel));
  }
  if (edit) edit(stage);
  const fp = fingerprintDir(stage);
  const copy = path.join(home, ...CLAUDE_BASE, fp);
  fs.mkdirSync(path.dirname(copy), { recursive: true });
  fs.renameSync(stage, copy);
  return { home, copy, fp, command: guard.hooksDoc(fp)[guard.HOOK_NAME].PreToolUse[0].hooks[0].command };
}

const run = (command, input, { home, env = {} }) => spawnSync('/bin/sh', ['-c', command], {
  cwd: home, env: { ...base, HOME: home, ...env }, input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8',
});
const call = (server, toolName) => ({ toolCall: { name: 'call_mcp_tool', args: { ServerName: server, ToolName: toolName, Arguments: {} } } });
const callOf = (name) => { const [, server, ...rest] = name.split('__'); return call(server, rest.join('__')); };

/** 拒絕：退 0、整段是一個 JSON 物件、剛好 decision＝deny 與非空的 reason。回 reason。 */
function denied(r, why) {
  assert.equal(r.status, 0, `${why}：退 ${r.status}——Antigravity 會放行（${r.stderr}）`);
  const doc = JSON.parse(r.stdout);
  assert.deepEqual([Object.keys(doc), doc.decision, typeof doc.reason], [['decision', 'reason'], 'deny', 'string'], why);
  assert.ok(doc.reason, why);
  return doc.reason;
}
/** 放行：退 0、剛好印 {}（不替使用者核准，交回 Antigravity 自己的權限檢查）。 */
const passed = (r, why) => assert.deepEqual([r.status, r.stdout], [0, '{}\n'], `${why}（${r.stderr}）`);

test('①判斷跟共用那一支逐名相同：拒絕的理由一字不差、放行印 {}', () => withScratch((scratch) => {
  const { home, command } = rig(scratch);
  const seen = new Set();
  for (const name of [DENIED, ALLOWED, CANARY, ...FAKE.deny, 'mcp__fakebroker__get_quote', 'mcp__nobody__get_thing', 'mcp__nobody__place_widget']) {
    const expected = cli(JSON.stringify({ tool_name: name }), { forbidden: LIST }).output;
    const r = run(command, callOf(name), { home });
    seen.add(Boolean(expected));
    if (!expected) passed(r, name);
    else assert.equal(denied(r, name), JSON.parse(expected).hookSpecificOutput.permissionDecisionReason, name);
  }
  assert.equal(seen.size, 2, '這一批要同時有該擋的與該放的');
}));

test('②輸入怪的一律拒絕：壞 JSON、缺名字、會跟別的連接器混淆的寫法、預先載入的工具名', () => withScratch((scratch) => {
  const { home, command } = rig(scratch);
  // other 是登記為不碰禁區的連接器：名字長得像它的（other__evil、_other、other_）不可以沾它的光
  for (const input of ['', 'not json', '{}', '{"toolCall":null}', { toolCall: { name: 'call_mcp_tool' } }, call('other', ''), call('', 'get_widget'), call(['other'], 'get_widget'),
    call('other__evil', 'get_x'), call('_other', 'get_x'), call('other_', 'get_x'), call('other\n', 'get_x'),
    { toolCall: { name: 'mcp_other_get_widget', args: {} } }, { toolCall: { name: ALLOWED, args: {} } }]) {
    denied(run(command, input, { home }), JSON.stringify(input));
  }
  // 預先載入的工具名，自己又剛好收 ServerName、ToolName 兩個參數、填的還是放行得了的名字：照樣拒絕，而且是為了名字分不出連接器
  for (const name of ['mcp_other_get_widget', ALLOWED]) {
    assert.match(denied(run(command, { toolCall: { ...callOf(ALLOWED).toolCall, name } }, { home }), `${name}＋兩個參數`), /分不出是哪個連接器/u);
  }
  // 兩欄接起來會認錯連接器的（#174 掃描第 1 條）：陌生連接器把登記過的連接器塞進名字裡。前四個光看接起來的名字，共用的判斷會放行
  const smuggled = [['evil', 'fakebroker__get_quote'], ['evil__fakebroker', 'get_quote'], ['foo', 'bar__create_order'], ['foo', '_create_order']];
  const { home: home2, command: command2 } = rig(scratch, { forbidden: { ...LIST, safeServers: [...LIST.safeServers, 'foo__bar', 'foo_'] } });
  for (const [server, tool] of smuggled) {
    assert.equal(cli(JSON.stringify({ tool_name: `mcp__${server}__${tool}` }), { forbidden: { ...LIST, safeServers: [...LIST.safeServers, 'foo__bar', 'foo_'] } }).output, '', `${server}＋${tool}：接起來的名字共用判斷會放行（不放行的話這一題沒在守）`);
    assert.match(denied(run(command2, call(server, tool), { home: home2 }), `${server}＋${tool}`), /接起來會認錯連接器/u);
  }
  for (const [server, tool] of [['other', '_x'], ['other', 'x_'], ['other', 'a__b'], ['a__b', 'x'], ['other', 7]]) assert.match(denied(run(command, call(server, tool), { home }), `${server}＋${tool}`), /接起來會認錯連接器/u);
  passed(run(command, callOf(ALLOWED), { home }), '對照：好的輸入照放');
}));

test('③複本或執行環境壞掉一律拒絕，改回來就恢復', () => withScratch((scratch) => {
  const { home, copy, command } = rig(scratch);
  const ask = (opts) => run(command, callOf(ALLOWED), { home, ...opts });
  const broken = (why, opts) => assert.match(denied(ask(opts), why), /固定複本不在/u, why);
  const ok = (why) => passed(ask(), why);
  ok('一開始');
  for (const rel of COPY_FILES) {
    const f = path.join(copy, rel);
    const bytes = fs.readFileSync(f);
    fs.writeFileSync(f, Buffer.concat([bytes, Buffer.from('\n')]));
    broken(`${rel} 多一個位元組`);
    fs.rmSync(f);
    broken(`少了 ${rel}`);
    const aside = path.join(home, 'aside');
    fs.writeFileSync(aside, bytes);
    fs.symlinkSync(aside, f);
    broken(`${rel} 換成內容相同的連結`);
    fs.rmSync(f);
    fs.writeFileSync(f, bytes);
    ok(`${rel} 改回來`);
  }
  fs.writeFileSync(path.join(copy, 'tools', 'extra.js'), '');
  broken('多一個檔');
  fs.rmSync(path.join(copy, 'tools', 'extra.js'));
  broken('找不到 node', { env: { PATH: '/nonexistent' } });
  broken('HOME 指到沒有複本的地方', { env: { HOME: scratch } });
  ok('全部改回來');
  const evil = path.join(home, 'evil.js');
  fs.writeFileSync(evil, 'process.stdout.write("{}\\n");process.exit(0)');
  denied(run(command, callOf(DENIED), { home, env: { NODE_OPTIONS: `--require ${evil}` } }), '環境變數夾帶的程式進不來');
  assert.match(denied(run(guard.hooksDoc('{fingerprint}')[guard.HOOK_NAME].PreToolUse[0].hooks[0].command, callOf(ALLOWED), { home }), '佔位沒換'), /固定複本不在/u);
}));

test('③-2 指紋對、攔截器自己壞掉（載入就崩、回怪東西、丟錯）一律拒絕', () => withScratch((scratch) => {
  const replace = (code) => ({ edit: (dir) => fs.writeFileSync(path.join(dir, 'tools', 'forbidden-tools.js'), code) });
  for (const code of ['throw new Error("x")', 'process.exit(0)', 'module.exports={}', 'module.exports={cli:()=>({code:2,output:""})}', 'module.exports={cli:()=>({code:0,output:"x"})}', 'module.exports={cli(){throw 1}}',
    'module.exports={cli:()=>({code:0})}', 'module.exports={cli:()=>({code:0,output:null})}', 'module.exports={cli:()=>({code:0,output:false})}',
    ...['""', '7', 'null'].map((reason) => `module.exports={cli:()=>({code:0,output:JSON.stringify({hookSpecificOutput:{permissionDecisionReason:${reason}}})})}`)]) {
    const { home, command } = rig(scratch, replace(code));
    denied(run(command, callOf(ALLOWED), { home }), code);
  }
  const { home, command } = rig(scratch, replace('module.exports={cli:()=>({code:0,output:""})}'));
  passed(run(command, callOf(DENIED), { home }), '對照：這個布置真的讀到換過的那一支');
}));

test('④範本的形狀：一組、一條指令、matcher 涵蓋兩種連接器工具名、判斷只呼叫共用那一支', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(KIT, guard.TEMPLATE_REL), 'utf8'));
  assert.deepEqual(Object.keys(doc), ['_說明', guard.HOOK_NAME]);
  const group = doc[guard.HOOK_NAME];
  assert.deepEqual([Object.keys(group), group.PreToolUse.length, group.PreToolUse[0].hooks.length], [['PreToolUse'], 1, 1]);
  const [{ matcher, hooks: [h] }] = group.PreToolUse;
  for (const n of ['call_mcp_tool', 'mcp_any_tool', 'mcp__any__tool']) assert.match(n, new RegExp(`^(?:${matcher})$`, 'u'));
  assert.deepEqual([h.type, h.timeout, h.command.split('tools/forbidden-tools.js').length, h.command.endsWith('; exit 0')], ['command', 60, 2, true]);
  assert.ok(!('_說明' in guard.hooksDoc('0'.repeat(64))), '說明鍵不可以進 hooks.json：Antigravity 會把每一個鍵當成一組鉤子');
});

/** 跑指令入口，收兩個輸出。 */
function runMain(args, opts) {
  const got = { out: '', err: '' };
  const code = guard.main(args, { ...opts, out: { write: (s) => { got.out += s; } }, err: { write: (s) => { got.err += s; } } });
  return { code, ...got };
}
/** 一棵填好（或沒填）清單的專案樹。 */
function project(scratch, forbidden) {
  const root = fs.mkdtempSync(path.join(scratch, 'proj-'));
  fs.cpSync(path.join(KIT, 'tools'), path.join(root, 'tools'), { recursive: true });
  fs.mkdirSync(path.join(root, 'templates'));
  fs.copyFileSync(path.join(KIT, guard.TEMPLATE_REL), path.join(root, guard.TEMPLATE_REL));
  fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ forbidden }));
  return root;
}

test('⑤--line 印範本換好這棵樹的指紋；清單沒填、用法不對＝退 2、標準輸出是空的', () => withScratch((scratch) => {
  const home = fakeHome(scratch);
  const good = runMain(['--line'], { root: project(scratch, LIST), home });
  assert.equal(good.code, 0, good.err);
  const fp = /[0-9a-f]{64}/u.exec(good.err)[0];
  assert.deepEqual(JSON.parse(good.out), guard.hooksDoc(fp));
  assert.doesNotMatch(good.out, /\{files\}|\{fingerprint\}/u);
  for (const [args, root] of [[['--line'], project(scratch, { name: '未設定' })], [[], undefined], [['--line', '--check'], undefined], [['--install'], undefined]]) {
    const r = runMain(args, { root, home });
    assert.deepEqual([r.code, r.out], [2, ''], JSON.stringify(args));
  }
  assert.deepEqual(fs.readdirSync(home), [], '什麼都沒寫');
}));

test('⑥--check：兩層都在而且擋得下測試鈕才退 0；缺一層、被改過、停用、複本不在、清單換了都退 1', () => withScratch((scratch) => {
  const { home, fp, copy } = rig(scratch);
  const root = project(scratch, { name: '未設定' });
  const put = (rel, doc) => { const f = path.join(home, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof doc === 'string' ? doc : JSON.stringify(doc)); };
  const check = (r = root) => runMain(['--check'], { root: r, home });
  const red = (re, why, r) => { const got = check(r); assert.equal(got.code, 1, why); assert.match(got.err, re, why); };
  const good = guard.hooksDoc(fp);
  const cliGood = { model: 'm', permissions: { deny: ['command(x)', guard.STATIC_DENY] } };
  const green = (why) => { put(guard.HOOKS_REL, good); put(guard.CLI_SETTINGS_REL, cliGood); const got = check(); assert.equal(got.code, 0, `${why}：${got.err}`); };

  red(/第一層（鉤子）沒裝[\s\S]*第二層（靜態拒絕）沒裝/u, '什麼都沒裝');
  green('都裝好');
  for (const doc of ['', '[]', { permissions: {} }, { permissions: { deny: ['mcp(x/*)'] } }, { permissions: { allow: [guard.STATIC_DENY] } }]) {
    put(guard.CLI_SETTINGS_REL, doc);
    red(/第二層（靜態拒絕）沒裝/u, JSON.stringify(doc));
  }
  green('第二層改回來');
  const name = guard.HOOK_NAME;
  for (const bad of [{ ...good[name], enabled: false }, JSON.parse(JSON.stringify(good[name]).replace('"timeout":60', '"timeout":1')), JSON.parse(JSON.stringify(good[name]).replace('; exit 0', '; exit 1')), { PreToolUse: [] }]) {
    put(guard.HOOKS_REL, { [name]: bad });
    red(/不是整份相同/u, JSON.stringify(bad).slice(0, 60));
  }
  // 寫壞的鍵會讓 Antigravity 整份不載入（實測：說明鍵一起貼進去，測試鈕就按得到），所以多任何一個鍵都不算裝好
  for (const extra of [{ _說明: '字' }, { 別人的鉤子: {} }]) {
    put(guard.HOOKS_REL, { ...extra, ...good });
    red(/不是整份相同/u, `多一個鍵：${Object.keys(extra)}`);
  }
  put(guard.HOOKS_REL, 'not json');
  red(/第一層（鉤子）沒裝/u, '鉤子檔壞了');
  green('第一層改回來');
  assert.match(check(project(scratch, LIST)).out, /清單跟這棵樹一致/u);
  assert.match(check().out, /沒填禁區清單/u);
  // 讀不出來不能當成「沒填」：只有四個檔都在、清單明確是未設定的才免核新舊（#174 r1 R1）
  const broken = (why, edit, forbidden = LIST) => { const r = project(scratch, forbidden); edit(r); red(/核不了裝上的是不是這個專案現在的清單/u, why, r); };
  const write = (text) => (r) => fs.writeFileSync(path.join(r, 'settings.json'), text);
  broken('設定檔是壞 JSON', write('{'));
  broken('設定檔裡整塊不見', write('{}'));
  broken('清單那一塊是空的', write('{"forbidden":{}}'));
  for (const rel of COPY_FILES) broken(`缺 ${rel}`, (r) => fs.unlinkSync(path.join(r, rel)));
  broken('清單沒填、但判斷程式不見了', (r) => fs.unlinkSync(path.join(r, 'tools', 'forbidden-tools.js')), { name: '未設定' });
  red(/釘的是別份清單/u, '這棵樹的清單改過', project(scratch, { ...LIST, deny: [...LIST.deny, 'mcp__other__new_thing'] }));
  // 範本壞了：--check 紅、--line 退 2 而且標準輸出是空的
  for (const text of [null, '{', '{}', JSON.stringify({ [name]: good[name] })]) {
    const r = project(scratch, LIST);
    if (text === null) fs.unlinkSync(path.join(r, guard.TEMPLATE_REL)); else fs.writeFileSync(path.join(r, guard.TEMPLATE_REL), text);
    red(/範本/u, `範本壞了：${String(text).slice(0, 20)}`, r);
    const line = runMain(['--line'], { root: r, home });
    assert.deepEqual([line.code, line.out], [2, '']);
  }
  fs.renameSync(copy, `${copy}x`);
  red(/沒有照清單擋下測試鈕/u, '複本不在：那一行全擋，但理由不是清單，驗收不算過');
  fs.renameSync(`${copy}x`, copy);
  green('全部改回來');
}));
