// @ts-check
// 複審結論聯集閘：本專案的登記與文件守表題（2026-09-18 搬家第 7 步起改守專案側）。
//
// 起因是一場**真實事故**：#383 上出現兩份都自稱「Claude 複審」、結論相反的留言（GitHub 上兩則都是 `teacherjung`）。
// 危險的不是有兩份，是**看起來一樣有效而結論相反**，於是「最後一則說通過」等於放行。
// 判斷本身（標頭怎麼讀、只有同一位能解除、作廢上一則、放行只認指定那一位）從切換日（2026-09-17）起住套件
// `tools/gates/check-review-verdicts.js`，行為題在套件 `tests/check-review-verdicts.test.js`；舊閘 `scripts/check-review-verdicts.js`
// 與它的 121 題行為題（重述／豁免／缺 sha／雜湊四族救濟、真實語料 25 份）2026-09-18 搬家第 7 步退役。
// 本檔只守本專案這一側：閘登記為已啟用且指回 RULES F4／F5、範本與 RULES 的逐字句、來源字串表（settings.json 的 sources
// ＝ PROJECT-SETTINGS.md 那張表）、範本裡的救法。
// ⚠️ 誠實劃界：文件題只證明「規則寫在該寫的地方、沒有被靜靜刪掉」，證明不了任何人真的照著打字（那要靠審查）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gitEnv } from '../lib/git-env.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');


/** RULES.md 的【F5】那一段（從【F5】起、到下一條【 之前）：「阻擋只有同一位能解除、同一位是誰、放行只認誰」F5 本來就逐字有；套件 #54（2026-10-09 合併）把範本裡的那幾句改成一句指到 F5，所以這幾題改綁這一段。用段落當錨、不用行號。 */
const f5Block = (/** @type {string} */ rules) => { const m = /^【F5】[\s\S]*?(?=^【)/mu.exec(rules); return m ? m[0] : ''; };

test('合併程序真的把聯集閘登記成一道（settings.json 的 gates；順序由執行器保證）', () => {
  const settings = JSON.parse(readFileSync(join(ROOT, 'settings.json'), 'utf8'));
  const gates = Array.isArray(settings.gates) ? settings.gates : [];
  const gate = gates.find((g) => Array.isArray(g.args) && g.args.includes('tools/gates/check-review-verdicts.js'));
  assert.ok(gate, 'settings.json 的 gates 沒有登記 tools/gates/check-review-verdicts.js——執行器不會跑聯集閘，規則會退回「靠記性」');
  assert.equal(gate.command, 'node', '聯集閘登記的指令不是 node——執行器起不了它');
  // 執行器只跑 state === '已啟用' 的閘（tools/merge.js）：登記了但停用＝一樣不會跑（Codex #611 r1 中①，停用實測 136 題仍綠）
  assert.equal(gate.state, '已啟用', '聯集閘登記成「' + gate.state + '」——執行器只跑已啟用的閘，正式審查會被靜靜漏跑');
  assert.ok(existsSync(join(ROOT, 'tools/gates/check-review-verdicts.js')), '登記的閘檔不存在＝登記了也跑不到');
  // 登記的規矩條號要指回結論標頭那兩條（RULES F4、F5）——閘與規矩對不上，讀登記表的人會找錯條
  assert.match(String(gate.rules || ''), /(?:^|[^A-Za-z0-9_])F4(?![A-Za-z0-9_])/, '聯集閘的登記沒有指回 RULES F4（標頭形狀）');
  assert.match(String(gate.rules || ''), /(?:^|[^A-Za-z0-9_])F5(?![A-Za-z0-9_])/, '聯集閘的登記沒有指回 RULES F5（只有同一位能解除、放行只認指定那一位）');
  // 合併指令本身要登記著（沒有 mergeCommand 的話執行器停在閘後、不會合併——那時「閘在合併前」是空話）
  assert.ok(settings.mergeCommand && settings.mergeCommand.command, 'settings.json 沒有登記 mergeCommand');
});

// 必須實改登記、重跑原題，才能抓到「純函式對、正式斷言仍用子字串」的接線缺口。
// 複製本檔後只選原登記題，避免驗證題再呼叫自己；TAP 題名、題數與原因須同時對上。
const registrationCases = [
  ['現值', 'A2、F4、F5', null],
  ['不鎖 A2', 'F4、F5', null],
  ['倒序及其他條號', 'F5、J1、F4', null],
  ['空白', ' F4 F5 ', null],
  ['逗號', 'F4,F5', null],
  ['中文標點', 'F4；F5。', null],
  ['括號', '(F4)[F5]', null],
  ['換行', 'F4\nF5', null],
  ['近似條號與合法引用並存', 'AF4 F40 _F4 F5x F50 F5_；F4、F5', null],
  ['中文鄰字', '前F4後、前F5後', null],
  ['非 ASCII 鄰字', 'éF4K、ſF5é', null],
  ['F4 缺失', 'A2、F5', 'F4'],
  ['F4 數字延伸', 'F40、F5', 'F4'],
  ['F4 字母前綴', 'AF4、F5', 'F4'],
  ['F4 字母後綴', 'F4x、F5', 'F4'],
  ['F4 底線前綴', '_F4、F5', 'F4'],
  ['F4 底線後綴', 'F4_、F5', 'F4'],
  ['F4 小寫', 'f4、F5', 'F4'],
  ['F5 缺失', 'A2、F4', 'F5'],
  ['F5 數字延伸', 'F4、F50', 'F5'],
  ['F5 字母前綴', 'F4、AF5', 'F5'],
  ['F5 字母後綴', 'F4、F5x', 'F5'],
  ['F5 底線前綴', 'F4、_F5', 'F5'],
  ['F5 底線後綴', 'F4、F5_', 'F5'],
  ['F5 小寫', 'F4、f5', 'F5'],
];

for (const [name, rules, missing] of registrationCases) {
  test('聯集閘完整引用｜實際登記｜' + name, () => {
    const fixture = mkdtempSync(join(tmpdir(), 'review-reference-'));
    try {
      for (const file of ['package.json', 'settings.json', 'test/review-verdicts.test.js',
        'lib/git-env.js', 'tools/gates/check-review-verdicts.js']) {
        const destination = join(fixture, file);
        mkdirSync(dirname(destination), { recursive: true });
        copyFileSync(join(ROOT, file), destination);
      }
      const settings = JSON.parse(readFileSync(join(fixture, 'settings.json'), 'utf8'));
      const gate = settings.gates.find((g) => Array.isArray(g.args)
        && g.args.includes('tools/gates/check-review-verdicts.js'));
      assert.ok(gate, '夾具必須沿用實際聯集閘登記');
      gate.rules = rules;
      writeFileSync(join(fixture, 'settings.json'), JSON.stringify(settings));
      const env = gitEnv();
      // 沿用父考卷的 child-v8 標記會被 Node 當成遞迴呼叫而省略原題，退出碼卻仍為零。
      delete env.NODE_TEST_CONTEXT;
      const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap',
        '--test-name-pattern=^合併程序真的把聯集閘登記成一道', 'test/review-verdicts.test.js'],
      { cwd: fixture, env, encoding: 'utf8', timeout: 10000, maxBuffer: 2e6 });
      assert.equal(result.signal, null, result.stderr);
      assert.match(result.stdout, /^(?:ok|not ok) \d+ - 合併程序真的把聯集閘登記成一道/mu,
        '原登記題的結果必須出現');
      assert.match(result.stdout, /^# tests 1$/mu, '必須只執行原登記題');
      assert.match(result.stdout, /^# skipped 0$/mu, '不得用跳過冒充驗證');
      if (missing) {
        assert.equal(result.status, 1, missing + ' 應拒絕卻通過');
        assert.match(result.stdout, new RegExp('登記沒有指回 RULES ' + missing, 'u'),
          '必須紅在指定條號，不接受別的斷言或工具失敗');
        assert.match(result.stdout, /^# fail 1$/mu);
      } else {
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.match(result.stdout, /^# pass 1$/mu);
        assert.match(result.stdout, /^# fail 0$/mu);
      }
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
    assert.equal(existsSync(fixture), false, '自身夾具必須收掉');
  });
}

test('套件範本與規矩本文要寫下「只有同一位能解除」與自報來歷的格式（切換日起改綁 templates/verdict-header.md 與 RULES F4／F5；#54 起解除規則搬到 F5）', () => {
  // ⚠️ **剝掉 HTML 註解再比對**（Codex #385 r1 Medium⑤）：
  //    不剝的話，把整段規則包進 `<!-- -->` 就能讓「文件寫了」變成假的——
  //    而這支 PR 自己新增的固定維度第 2 條講的就是這件事，我在自己的考題裡違反了它。
  // 切換前這一題讀 AGENTS.md 的「取聯集，不取最後一則」原句與 `🤖 <角色>｜來源：` 格式行；那一節已隨
  // 切換日拿掉，正本改成套件範本（標頭行逐字）＋RULES F4／F5（規矩），docs/project-collaboration.md 附則只指路。
  const strip = (/** @type {string} */ s) => s.replace(/<!--[\s\S]*?-->/g, '');
  const tmpl = strip(readFileSync(join(ROOT, 'templates/verdict-header.md'), 'utf8'));
  assert.ok(tmpl.includes('🤖 <角色識別值>｜來源：<來源字串>｜審 `<短版本碼>`｜r<輪次>｜結論：<通過｜需修改後再審｜不可合併>'),
    'templates/verdict-header.md 沒有寫出來歷標頭的逐字格式行（含 🤖、全形｜、反引號版本碼、三選一），寫的人只能猜');
  // 2026-10-10 整批同步（Fable 代裁 R3）：套件 #54 把解除規則從範本搬進 RULES F5，範本只留一句指到 F5——讀範本的人照指路找到 F5；兩處都要站著
  assert.ok(tmpl.includes('本文 F5'), 'templates/verdict-header.md 沒有指到本文 F5——讀範本的人不會知道阻擋誰能解除');
  const rules = strip(readFileSync(join(ROOT, 'RULES.md'), 'utf8'));
  assert.ok(f5Block(rules).includes('只有同人能解'), 'RULES F5 那一段找不到「只有同人能解」——聯集規則只寫在腳本裡＝讀規矩的人不會知道');
  assert.match(rules, /^【F4】.*機器讀的標頭/mu, 'RULES F4 沒有寫「結論留言首行是機器讀的標頭」');
  assert.match(rules, /^【F5】.*只有同人能解/mu, 'RULES F5 沒有寫「每位複審者的阻擋只有同人能解」——那正是「取聯集、不取最後一則」的規矩版');
  const agents = strip(readFileSync(join(ROOT, 'AGENTS.md'), 'utf8'));
  assert.ok(agents.includes('templates/verdict-header.md'),
    'AGENTS.md 沒有指向 templates/verdict-header.md——只讀 AGENTS 的人找不到標頭格式');
});

test('範本與規矩｜「放行只認指定的那一位」在兩處要一致、不可自相矛盾（切換日起改綁 templates/verdict-header.md 與 RULES F5；#54 起規則本身住 F5、範本指過去）', () => {
  // 切換前這一題讀規則書裡講委任關係的那段（同一條規則的兩半曾經一句「放行只認指定那一位」、
  // 一句「也不構成放行」互相打架）；那一節 2026-09-17 已隨切換日拿掉。套件 #54 之後規則本身只住 RULES F5、範本只留一句指過去：
  // F5 要有「放行只認…指定的複審者」、範本要指到 F5，兩處都不可以再冒出反句。
  const strip = (/** @type {string} */ s) => s.replace(/<!--[\s\S]*?-->/g, '');
  const tmpl = strip(readFileSync(join(ROOT, 'templates/verdict-header.md'), 'utf8'));
  const rules = strip(readFileSync(join(ROOT, 'RULES.md'), 'utf8'));
  // #54 起「放行只認指定那一位」只寫在 RULES F5（Fable 代裁 R3：綁到新家、不比原來鬆）；範本那一半改成「指到 F5、而且不冒出反句」
  assert.ok(/「放行」只認「PR說明」指定的 \*\*複審者\*\*/.test(f5Block(rules)), 'RULES F5 那一段沒寫清楚「「放行」只認「PR說明」指定的 **複審者**」');
  assert.ok(tmpl.includes('「放行」認哪一位：本文 F5'), 'templates/verdict-header.md 沒有把「放行認哪一位」指到本文 F5');
  for (const [name, text] of [['templates/verdict-header.md', tmpl], ['RULES.md', rules]]) {
    assert.ok(!/也\*\*不構成放行\*\*/.test(text),
      `${name} 出現「也不構成放行」——與「放行只認指定那一位」矛盾，讀者無法判斷哪句才是規則`);
  }
});

test('標準來源字串表（settings.json 的 sources）與標頭範本的「作廢上一則」救法要站著（切換日起改綁套件登記與範本）', () => {
  // ⚠️ 誠實劃界：文件題只證明「規則寫在該寫的地方、沒有被靜靜刪掉」，
  //    證明不了任何人真的照著打字（那要靠審查與上面那道相似提醒）。
  //    但機制只活在腳本裡＝打字漂掉的人**不知道該用哪個字串、也不知道怎麼救**，
  //    #453 兩次被擋就是這樣來的。
  // 切換前這一題讀舊程序文件的「發審查提示」節（標頭格式行、角色名單指路、來源字串表、「補發、不可編輯舊留言」
  // 的補救程序）與 AGENTS 的「來源是機械身分」指路句；那份文件與那一節 2026-09-17 隨切換日拿掉。
  // 現在的家：機器讀的來源清單＝根目錄 settings.json 的 sources；人讀的同一張表＝PROJECT-SETTINGS.md
  // 「來源字串標準表」；標頭格式、來源欄的寫作義務、壞標頭的救法＝templates/verdict-header.md；只有同人能解＝RULES F5（範本指過去）。
  const settings = JSON.parse(readFileSync(join(ROOT, 'settings.json'), 'utf8'));
  const sources = Array.isArray(settings.sources) ? settings.sources : [];
  // ⚠️ **斷言整筆（工具＋字串），不是只斷言那個字串**：切換前第一版只寫 `doc.includes('`codex CLI`')`，
  //    把整列刪掉照樣全綠——同一串字在別處也出現過，includes 被別處滿足了（本專案認過的病型：
  //    同一句活兩處、改壞一處看不見；突變 M6 當場抓到）。這裡比對的是 settings.json 裡的整筆。
  const want = [
    ['本機 codex CLI 起的審查 session', 'codex CLI'],
    ['Claude Code CLI 起的審查 session', 'Claude CLI'],
    ['Codex 桌面 session', 'Codex 桌面'],
    ['Claude 桌面 session', 'Claude 桌面'],
    ['William 本人（畫面驗收／產品裁決）', 'William 本人'],
    ['Grok CLI 隔離盒起的正式複審（Grok 座位已退役；留著只為認歷史留言的來源字串）', 'Grok CLI'],
    ['Gemini 原生 CLI 正式複審（Gemini 自己那套程式已刪；留著只為認歷史留言的來源字串）', 'Gemini CLI'],
    ['Antigravity CLI 起的複審與掃描', 'Antigravity CLI'],
  ];
  assert.deepEqual(sources.map((s) => [s.tool, s.string]), want,
    'settings.json 的 sources 與標準來源字串表對不上（少一筆、多一筆、或字串被改）\n（沒有建議值，每個人就會自己編一個；改了要連 PROJECT-SETTINGS.md 那張表一起改）');
  // 人讀的那張表要跟機器清單逐筆同字（同一張表活兩處＝會漂；這裡把兩處釘在一起）
  const ps = readFileSync(join(ROOT, 'PROJECT-SETTINGS.md'), 'utf8');
  for (const [tool, string] of want) {
    assert.ok(ps.includes(`| ${tool} | ${string} |`),
      `PROJECT-SETTINGS.md 的來源字串標準表少了這一列（或與 settings.json 不同字）：| ${tool} | ${string} |`);
  }
  const tmpl = readFileSync(join(ROOT, 'templates/verdict-header.md'), 'utf8');
  // 可整行照抄的標頭格式行（發射者憑印象拼標頭＝角色欄就是這樣寫歪的：#479 r10/r11 把角色寫成「獨立審查者」）
  assert.ok(tmpl.includes('🤖 <角色識別值>｜來源：<來源字串>｜審 `<短版本碼>`｜r<輪次>｜結論：<通過｜需修改後再審｜不可合併>'),
    '範本少了可照抄的標頭格式行（含 🤖、全形｜、反引號版本碼、**逐字**三個合規結論字串——沒列出來的那次，五支 PR 全被壞標頭鎖死）');
  // 來源欄的寫作義務：從標準表挑、跨輪次一字不改、不含會變的東西；它是機械身分的一半
  assert.ok(tmpl.includes('來源字串是機械身分'), '範本少了「來源字串是機械身分」那句——打字漂掉的人不會知道自己變成了另一位審查者');
  assert.ok(tmpl.includes('PROJECT-SETTINGS.md'), '範本沒有指到 PROJECT-SETTINGS.md 的標準表——來源字串沒有建議值，每個人就會自己編一個');
  assert.ok(tmpl.includes('跨輪次一字不改'), '範本少了「同一個工具跨輪次不可改寫法」那條');
  // 壞標頭的救法：套件把舊閘的三級救濟收成「作廢上一則」一行（範本裡的那一行，不綁行號）——普通補發救不了壞標頭，這句要在
  assert.ok(tmpl.includes('作廢上一則：<那則留言的編號>'), '範本少了「作廢上一則」那行的逐字格式——標頭寫壞的人不知道怎麼自救');
  assert.ok(tmpl.includes('壞留言原地保留'), '範本少了「壞留言原地保留」——會有人照舊例去刪留言、洗掉稽核軌跡');
  // 只有同人能解：同一身分、後續輪次、對目前版本——這正是「照原輪次補發撤銷不掉」與「每個身分各自算」的規矩版
  // #54 起範本只指到 RULES F5（F5 本來就有這句；Fable 代裁 R3）：三個片段逐字都要在 F5 那一段，少一個就紅。
  // 先剝 HTML 註解（跟前兩題一樣）：包進註解的字讀的人看不到，不能算數
  const f5 = f5Block(readFileSync(join(ROOT, 'RULES.md'), 'utf8').replace(/<!--[\s\S]*?-->/g, ''));
  for (const piece of ['只有同人能解', '用後續輪次', '同人＝角色與來源字串相同']) {
    assert.ok(f5.includes(piece), `RULES F5 那一段少了「${piece}」——照原輪次補發撤銷不掉，而規則是每個身分各自算`);
  }
});
