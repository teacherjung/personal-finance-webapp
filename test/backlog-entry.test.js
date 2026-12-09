// 待辦只有一個入口（FIN-057 後半）。
// 守：①開工印待辦工具（tools/backlog-touch.js）照 settings.json 的 backlog 登記讀到的條目，跟 FIN 清單上的 FIN 條目一一對上
//      （條數相等、每一條都以「**FIN-」開頭、編號不重複）——登記改指別的檔或別的節、或 FIN 清單那一節混進不是 FIN 的條目，這題會紅；
//     ②PROJECT.md「待辦」節（標題到下一個 # 或 ## 標題）除了標題，只有兩行指路，分別連到 FIN 清單與待辦沿革歸檔——
//      在那一節多寫條目、小標、編號條或段落，這題會紅。
// 不守：FIN 條目與歸檔對照表的內容對不對（人審）；別的文件還有沒有把 PROJECT.md 當待辦入口（舊文字掃描 K5 與審查）；
//      工具找節、認條目的規則本身（套件的 tests/backlog-touch.test.js）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { itemsOf } = createRequire(import.meta.url)('../tools/backlog-touch.js');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const FIN_LIST = 'docs/backlog-status.md';
const ARCHIVE = 'docs/archive/backlog-history.md';
const FIN_ITEM = /^\*\*FIN-(\d{3})｜/u;

test('開工印待辦讀到的條目＝FIN 清單上的 FIN 條目', () => {
  const { backlog } = JSON.parse(read('settings.json'));
  const items = itemsOf(read(backlog.file), backlog.section);
  assert.ok(Array.isArray(items), `settings.json 的 backlog.section 在 ${backlog.file} 裡找不到`);
  const finLines = read(FIN_LIST).split('\n').filter((l) => /^- \*\*FIN-\d{3}｜/u.test(l));
  assert.ok(finLines.length > 0, `${FIN_LIST} 裡沒有 FIN 條目`);
  const notFin = items.filter((it) => !FIN_ITEM.test(it.text)).map((it) => `${backlog.file}:${it.line} ${it.text.slice(0, 40)}`);
  assert.deepEqual(notFin, [], '開工印待辦讀到不是 FIN 的條目：待辦只加在 FIN 清單、用 FIN 編號');
  assert.equal(items.length, finLines.length, `開工印待辦讀到 ${items.length} 條，FIN 清單有 ${finLines.length} 條：settings.json 的 backlog 要指 FIN 清單那一節`);
  const ids = items.map((it) => FIN_ITEM.exec(it.text)[1]);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert.deepEqual(dup, [], 'FIN 編號重複');
});

test('PROJECT.md「待辦」節只留兩行指路', () => {
  const lines = read('PROJECT.md').split('\n');
  const starts = lines.map((l, i) => (/^## 待辦/u.test(l) ? i : -1)).filter((i) => i >= 0);
  assert.equal(starts.length, 1, 'PROJECT.md 要剛好有一個「## 待辦」開頭的標題');
  const rest = lines.slice(starts[0] + 1);
  const end = rest.findIndex((l) => /^ {0,3}#{1,2}\s/u.test(l));
  const body = (end < 0 ? rest : rest.slice(0, end)).filter((l) => l.trim() !== '');
  assert.deepEqual(body.map((l) => l.slice(0, 2)), ['- ', '- '],
    `「待辦」節只放兩點指路，新的待辦加在 ${FIN_LIST}；現在這一節有：\n${body.map((l) => l.slice(0, 40)).join('\n')}`);
  assert.ok(body[0].includes(`](${FIN_LIST})`), `第一點要連到 ${FIN_LIST}`);
  assert.ok(body[1].includes(`](${ARCHIVE})`), `第二點要連到 ${ARCHIVE}`);
  assert.ok(fs.existsSync(path.join(ROOT, ARCHIVE)), `${ARCHIVE} 不在`);
});
