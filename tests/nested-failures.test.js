'use strict';
// tests/helpers/nested-failures.js 的考題：拿這一版 node 真的印出來的 spec 與 TAP 報告餵它。
// 為什麼用真的報告：兩種格式都跟著 node 版本走，手寫的樣本會跟真的漂開。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { gitEnv } = require('../tools/git-env.js');
const { nestedFailureDetails, nestedFailureNote, LIMITS } = require('./helpers/nested-failures.js');

// 紅題比上限多；「很長的訊息」那題的行數與第一行長度都超過上限。
const FAILING = [
  "const test = require('node:test');",
  "const assert = require('node:assert/strict');",
  "test('外層', async (t) => {",
  "  await t.test('子題會紅', () => { assert.equal('unknown', 'empty', '合成訊息：群組狀態'); });",
  "  await t.test('子題會過', () => {});",
  '});',
  "test('會過的那題', () => {});",
  "test('拋錯的那題', () => { throw new Error('合成的錯'); });",
  "test('很長的訊息', () => { assert.fail(['長'.repeat(1000), ...Array.from({ length: 11 }, (_, i) => `第 ${i + 2} 行`)].join('\\n')); });",
  "for (let i = 1; i <= 6; i += 1) test(`多出來的第 ${i} 題`, () => { assert.fail(`第 ${i} 題的訊息`); });",
].join('\n');
const PASSING = "require('node:test')('都過', () => {});";
// 前面的考題自己頂格印出跟報告那一節同名的行（套件 #148 掃描第 3 條）。
const PRINTS_SUMMARY_LINE = [
  "const test = require('node:test');",
  "const assert = require('node:assert/strict');",
  "test('自己印出同名行的那題', () => { console.log('✖ failing tests:'); console.log('✖ 不是報告裡的題'); });",
  "test('真正紅的那題', () => { assert.equal('a', 'b', '真正的訊息'); });",
].join('\n');
// 錯誤訊息裡夾著子行程的 TAP（例如包著另一份考卷跑的考題把子行程輸出接進斷言訊息；套件 #148 掃描第 3 條）。
const NESTED_TAP_IN_MESSAGE = [
  "const test = require('node:test');",
  "const assert = require('node:assert/strict');",
  "test('訊息裡夾著子行程的 TAP', () => { assert.fail(['子行程輸出：', 'TAP version 13', '    not ok 1 - 子行程裡的題', '1..1'].join('\\n')); });",
  "test('真正的第二題', () => { assert.equal('a', 'b', '第二題的訊息'); });",
].join('\n');

function report(reporter, source, extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nested-failures-'));
  try {
    fs.writeFileSync(path.join(dir, 'sample.test.js'), source);
    const env = gitEnv();
    delete env.NODE_TEST_CONTEXT;   // 不拿掉的話子行程的 node --test 不管紅不紅都退 0
    // 帶不帶色彩碼不跟著跑考題的環境走：沒指定就不帶，考色彩碼的那題自己指定 FORCE_COLOR。
    for (const k of ['FORCE_COLOR', 'NO_COLOR', 'NODE_DISABLE_COLORS']) delete env[k];
    Object.assign(env, extraEnv);
    return spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, 'sample.test.js'], { cwd: dir, env, encoding: 'utf8' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// 每題的第一行頂格（題名行），其餘行都有縮排：照這個切回一題一塊。
function blocks(details) {
  const out = [];
  for (const line of details.split('\n')) {
    if (/^\S/u.test(line)) out.push([line]);
    else out.at(-1).push(line);
  }
  return out;
}

for (const reporter of ['spec', 'tap']) {
  test(`巢狀失敗訊息（${reporter} 報告）：抓得到斷言訊息與實際值、不帶呼叫堆疊與位置，題數、行數、每行長度都有上限`, () => {
    const r = report(reporter, FAILING);
    assert.notEqual(r.status, 0, `前提：樣本考卷有紅題（${r.stderr}）`);
    const details = nestedFailureDetails(r.stdout);
    assert.match(details, /合成訊息：群組狀態/u);
    assert.match(details, /'unknown' !== 'empty'|actual: 'unknown'/u, '實際值要印出來');
    assert.match(details, /合成的錯/u);
    assert.doesNotMatch(details, /^\s*at /mu, '呼叫堆疊不印');
    assert.doesNotMatch(details, /sample\.test\.js/u, '位置不印');
    const got = blocks(details);
    assert.equal(got.length, LIMITS.tests, '紅題比上限多：只印上限那麼多題');
    for (const b of got) assert.ok(b.length <= LIMITS.lines, `每題最多 ${LIMITS.lines} 行：\n${b.join('\n')}`);
    const long = got.find((b) => /很長的訊息/u.test(b[0]));
    assert.ok(long, '前提：很長的訊息那題在印出的題裡');
    assert.equal(long.length, LIMITS.lines, '那題的行數超過上限：剛好印到上限');
    assert.ok(details.split('\n').every((l) => l.length <= LIMITS.chars), `每行最多 ${LIMITS.chars} 字`);
    assert.match(details, /長{100}/u, '太長的那一行截短後仍印出來');
    assert.equal(nestedFailureNote(r.stdout).endsWith(details), true);
    assert.match(nestedFailureNote(r.stdout), /^\n——巢狀那一輪失敗題的訊息/u);
  });

  test(`巢狀失敗訊息（${reporter} 報告）：全綠時是空字串，斷言訊息跟原本一樣只有題名行`, () => {
    const r = report(reporter, PASSING);
    assert.equal(r.status, 0, `前提：樣本考卷全綠（${r.stdout}${r.stderr}）`);
    assert.equal(nestedFailureDetails(r.stdout), '');
    assert.equal(nestedFailureNote(r.stdout), '');
  });
}

// 環境帶 FORCE_COLOR 時，spec 報告就算接管線也帶色彩碼（套件 #148 掃描第 2 條）。
test('巢狀失敗訊息（spec 報告、環境帶 FORCE_COLOR）：去掉色彩碼後照樣抓得到，印出來的也不帶色彩碼', () => {
  const r = report('spec', FAILING, { FORCE_COLOR: '1' });
  assert.ok(r.stdout.includes('\u001b['), '前提：這一版 node 在 FORCE_COLOR=1 時，spec 報告接管線也帶色彩碼');
  const details = nestedFailureDetails(r.stdout);
  assert.match(details, /合成訊息：群組狀態/u);
  assert.match(details, /合成的錯/u);
  assert.equal(blocks(details).length, LIMITS.tests, '紅題比上限多：只印上限那麼多題');
  assert.ok(!details.includes('\u001b'), '印出來的不帶色彩碼');
});

test('巢狀失敗訊息（spec 報告）：考題自己頂格印出「✖ failing tests:」時，只認報告最後那一節', () => {
  const r = report('spec', PRINTS_SUMMARY_LINE);
  assert.ok((r.stdout.match(/^✖ failing tests:[ \t]*$/gmu) || []).length >= 2, `前提：考題自己印的那一行頂格出現在報告裡：\n${r.stdout}`);
  const got = blocks(nestedFailureDetails(r.stdout));
  assert.equal(got.length, 1, `只有一題紅：\n${got.map((b) => b.join('\n')).join('\n')}`);
  assert.match(got[0][0], /真正紅的那題/u);
  assert.match(got[0].join('\n'), /真正的訊息/u);
});

for (const reporter of ['spec', 'tap']) {
  test(`巢狀失敗訊息（${reporter} 報告）：錯誤訊息裡夾著子行程的 TAP 時，裡面縮排的 not ok 不另算一題`, () => {
    const r = report(reporter, NESTED_TAP_IN_MESSAGE);
    assert.match(r.stdout, /^\s+not ok 1 - 子行程裡的題/mu, `前提：子行程那一行縮排出現在報告裡：\n${r.stdout}`);
    const got = blocks(nestedFailureDetails(r.stdout));
    const names = got.map((b) => (/訊息裡夾著子行程的 TAP|真正的第二題/u.exec(b[0]) || [b[0]])[0]);
    assert.deepEqual(names, ['訊息裡夾著子行程的 TAP', '真正的第二題']);
  });
}
