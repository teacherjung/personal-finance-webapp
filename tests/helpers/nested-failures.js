// 考題專用：包整份考卷再跑一遍的考題（tests/git-env.test.js、tests/filled-settings.test.js）紅的時候，
// 把巢狀那一輪失敗題的訊息有上限地整理出來，接在題名行後面印。
//
// 為什麼要印：只有題名行時，看不出巢狀那一輪紅在哪一句、是不是機器太忙（理財 #769 推送被擋那次就是這樣；
// 那支的代裁要這兩題有上限地加印：https://github.com/teacherjung/personal-finance-webapp/pull/769#issuecomment-7651744176 ）。
// 只用在斷言訊息裡，別拿它判斷過不過：那支代裁定的是只加印、斷言一字不動。
//
// 認兩種報告：spec（「✖ failing tests:」那一節：每題一行 ✖ 題名，下面縮排的是錯誤）與 TAP（not ok 後面縮排的 YAML 區塊）。
// git-env 那一題沒指定格式，node 預設印哪一種跟版本有關，所以兩種都認；都認不出時回空字串，訊息就只有題名行。
// 呼叫堆疊、位置、耗時這幾行不印：佔行數，又不說紅在哪一句。考題＝tests/nested-failures.test.js（拿這一版 node 真的印出來的兩種報告餵它）。
// 套件 #148 掃描第 2、3 條踩到的三件，各有考題：環境帶 FORCE_COLOR 時 spec 報告就算接管線也帶色彩碼，先去掉再認；
// 前面的考題自己也可能頂格印出「✖ failing tests:」，所以錨在最後一個；錯誤訊息裡夾著子行程的 TAP 時，縮排的 not ok 屬於那一題的區塊，讀完整塊再往下找下一題。

const { stripVTControlCharacters } = require('node:util');

const LIMITS = { tests: 5, lines: 8, chars: 300 };
const NOISE = /^\s*(?:at |---\s*$|\.\.\.\s*$|[{}]\s*$|(?:duration_ms|type|location|failureType|generatedMessage|diff):)/u;

function nestedFailureDetails(output, limits = LIMITS) {
  const lines = stripVTControlCharacters(String(output ?? '')).split('\n');
  const section = lines.findLastIndex((l) => /^✖ failing tests:\s*$/u.test(l));
  const isStart = section >= 0 ? (l) => /^✖ /u.test(l) : (l) => /^\s*not ok \d+/u.test(l);
  const indent = (l) => l.length - l.trimStart().length;
  const blocks = [];
  for (let i = section + 1; i < lines.length && blocks.length < limits.tests; i += 1) {
    if (!isStart(lines[i])) continue;
    const base = indent(lines[i]);
    const kept = [lines[i].trim().slice(0, limits.chars)];
    let skipDeeperThan = -1;   // TAP 的「stack: |-」：比它深的行都是堆疊
    let j = i + 1;
    for (; j < lines.length; j += 1) {
      const l = lines[j];
      if (l.trim() === '') continue;
      const depth = indent(l);
      if (depth <= base) break;
      if (skipDeeperThan >= 0 && depth > skipDeeperThan) continue;
      skipDeeperThan = -1;
      if (/^\s*stack: \|-?\s*$/u.test(l)) { skipDeeperThan = depth; continue; }
      if (NOISE.test(l)) continue;
      if (kept.length < limits.lines) kept.push(l.trimEnd().slice(0, limits.chars));
    }
    blocks.push(kept.join('\n'));
    i = j - 1;   // 從結束這一塊的那一行接著找：塊裡縮排的 not ok 不另算一題
  }
  return blocks.join('\n');
}

function nestedFailureNote(output) {
  const details = nestedFailureDetails(output);
  return details ? `\n——巢狀那一輪失敗題的訊息（最多 ${LIMITS.tests} 題、每題 ${LIMITS.lines} 行）——\n${details}` : '';
}

module.exports = { nestedFailureDetails, nestedFailureNote, LIMITS };
