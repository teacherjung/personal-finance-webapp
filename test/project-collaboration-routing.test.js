// FIN-057：協作附則改成依任務讀（本人 12/07 裁只改本檔；12/08 照 Fable 5.2 的建議定「每次開工」那一列與「審查」節三塊）。
// 守的是「每一節都有人讀、該每次讀的寫著每次讀」：附則每個 ### 小節都出現在「怎麼讀本檔」那張表裡，表裡的名字都是現有小節；
// 每次開工那一列的六節、跟「每次開工另讀」寫在同一段的三塊；依任務讀的列寫「…之前」，啟動外部工具那幾列寫「不論什麼用途」；
// 複審座位全文讀；AGENTS.md 第 1 條的前半寫「不分任務，全文讀」RULES.md 與共用底層契約。
// 不守：AI 實際有沒有照表讀——那靠坐複審座位的一方全文讀、抓到「沒讀某節才犯的錯」就加回（附則「怎麼讀本檔」節）。
// 也不守：要求還寫著、卻被同一段另一句抵消（例如後面補一句「可以跳過」）；本檔只查要求的字還在、時機跟它寫在同一段。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const ANNEX = readFileSync(join(ROOT, 'docs', 'project-collaboration.md'), 'utf8');
const AGENTS = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8');

// 小節名＝`### ` 標題裡第一個全形左括號之前的字：標題常帶「（RULES …）」這類尾巴，表裡只寫名字。
const sectionName = (title) => title.split('（')[0].trim();

function sections(text) {
  return [...text.matchAll(/^### (.+)$/gmu)].map((m) => ({ name: sectionName(m[1]), index: m.index }));
}

// 某一小節的內文：從它的標題到下一個 #、##、### 標題為止。
function sectionBody(text, name) {
  const hit = sections(text).find((s) => s.name === name);
  if (!hit) return null;
  const rest = text.slice(hit.index);
  const firstBreak = rest.indexOf('\n');
  if (firstBreak < 0) return rest;
  const next = rest.slice(firstBreak + 1).search(/^#{1,3} /mu);
  return next < 0 ? rest : rest.slice(0, firstBreak + 1 + next);
}

// 「怎麼讀本檔」那張表：跳過表頭與分隔線，第二欄裡「」夾的就是小節名。
function routingRows(text) {
  const body = sectionBody(text, '怎麼讀本檔');
  if (body === null) return null;
  const lines = body.split('\n').filter((l) => /^\|/u.test(l));
  return lines
    .filter((l) => !/^\|\s*-/u.test(l))
    .slice(1)
    .map((l) => {
      const cells = l.split('|').slice(1, -1).map((c) => c.trim());
      return { when: cells[0] || '', names: [...(cells[1] || '').matchAll(/「([^」]+)」/gu)].map((m) => m[1]) };
    });
}

test('附則每個小節都在「怎麼讀本檔」的表裡，表裡的名字都是現有小節', () => {
  const rows = routingRows(ANNEX);
  assert.ok(rows, '附則要有「怎麼讀本檔」小節（AGENTS.md 開工前第 1 條指到它）');
  assert.ok(rows.length >= 2, '表裡至少要有「每次開工」與一列依任務讀');
  const listed = new Set(rows.flatMap((r) => r.names));
  const existing = sections(ANNEX).map((s) => s.name);
  const unlisted = existing.filter((n) => !listed.has(n));
  assert.deepEqual(unlisted, [], `這些小節沒有列在表裡＝沒有人會讀到：${unlisted.join('、')}；先決定它屬哪一列`);
  const missing = [...listed].filter((n) => !existing.includes(n));
  assert.deepEqual(missing, [], `表裡點到的小節不存在（改名或刪節要一起改表）：${missing.join('、')}`);
});

test('每次開工那一列照 12/08 裁示留著六節，「審查」節的三塊也還在、而且寫明每次開工讀', () => {
  const rows = routingRows(ANNEX);
  const fixed = rows.filter((r) => r.when === '每次開工');
  assert.equal(fixed.length, 1, '表裡要剛好一列「每次開工」');
  for (const name of ['怎麼讀本檔', '共用檔清單', '套件檔常設指示', '工作目錄與樹', 'PR、堆疊、合併', '本次分工更新']) {
    assert.ok(fixed[0].names.includes(name), `「${name}」要留在每次開工那一列（12/08 裁示）`);
  }
  const review = sectionBody(ANNEX, '審查');
  assert.ok(review, '附則要有「審查」小節');
  assert.ok(review.split('\n').some((l) => l.startsWith('- 修不修＝RULES F6') && l.includes('讓檢查變鬆')),
    '「審查」節開頭要有「修不修＝RULES F6」那一點，且含讓檢查變鬆那一句');
  assert.ok(review.includes('**審查回饋處置'), '「審查」節要有「審查回饋處置」段');
  assert.ok(review.includes('**界線表'), '「審查」節要有「界線表」段');
  const howTo = sectionBody(ANNEX, '怎麼讀本檔');
  const blocks = ['修不修＝RULES F6', '**審查回饋處置**', '**界線表**'];
  for (const block of blocks) {
    assert.ok(howTo.includes(block), `「怎麼讀本檔」要點名每次開工另讀的這一塊：${block}`);
  }
  // 名字與時機要在同一段一起查：只查名字在不在，把開頭改成「送審之前另讀」也照樣綠（#764 r1 Codex 實測）。
  assert.ok(howTo.split('\n').some((l) => l.startsWith('每次開工另讀「審查」節裡三塊：') && blocks.every((b) => l.includes(b))),
    '三塊要寫在以「每次開工另讀「審查」節裡三塊：」開頭的同一段裡（12/08 裁示：三塊留在每次開工讀）');
});

test('啟動 Gemini、Antigravity、Grok 那幾列寫「不論什麼用途」；判不出命中哪一節＝讀全文', () => {
  const rows = routingRows(ANNEX);
  const toolSections = sections(ANNEX).map((s) => s.name).filter((n) => /^(Gemini|Antigravity|Grok)/u.test(n));
  assert.ok(toolSections.length > 0, '附則要有外部工具的小節（不然本題什麼都沒守）');
  for (const name of toolSections) {
    const owners = rows.filter((r) => r.names.includes(name));
    assert.ok(owners.length > 0 && owners.every((r) => r.when.includes('不論什麼用途') && r.when.includes('啟動')),
      `「${name}」只能由「不論什麼用途，啟動…之前」那種列點到：用途寫窄了，換個用途啟動就讀不到`);
  }
  assert.ok(sectionBody(ANNEX, '怎麼讀本檔').includes('判不出命中哪一節＝讀全文'), '「怎麼讀本檔」要寫判不出＝讀全文');
});

test('依任務讀的列都寫「…之前」，是做到那一步之前讀；坐複審座位的一方全文讀', () => {
  const rows = routingRows(ANNEX);
  const taskRows = rows.filter((r) => r.when !== '每次開工');
  assert.ok(taskRows.length > 0, '表裡要有依任務讀的列（不然本題什麼都沒守）');
  for (const r of taskRows) {
    assert.ok(r.when.endsWith('之前'), `「${r.when}」要寫成「…之前」：依任務讀＝做到那一步之前讀（12/08 裁示的配套）`);
  }
  const howTo = sectionBody(ANNEX, '怎麼讀本檔');
  assert.ok(howTo.includes('做到那一步之前讀'), '「怎麼讀本檔」要寫做到那一步之前讀，不是開工判斷一次就算');
  assert.ok(howTo.includes('坐複審座位的一方全文讀'), '「怎麼讀本檔」要寫坐複審座位的一方全文讀（抓「沒讀某節才犯的錯」靠它）');
});

test('AGENTS.md 開工前第 1 條：RULES.md 與共用底層契約全文讀，協作附則照「怎麼讀本檔」讀', () => {
  const item = AGENTS.split('\n').find((l) => l.startsWith('1. ') && l.includes('RULES.md'));
  assert.ok(item, 'AGENTS.md「開工前」要有第 1 條');
  assert.ok(item.includes('docs/contracts/shared-foundation.md') && item.includes('docs/project-collaboration.md'), '第 1 條要點名三份文件');
  assert.ok(item.includes('「怎麼讀本檔」'), '第 1 條要指到附則的「怎麼讀本檔」');
  const fullRead = item.split('；')[0];
  // 只查路徑在不在，把「不分任務，全文讀」改成「依任務選讀」也照樣綠（#764 r1 Codex 實測）。
  assert.ok(fullRead.includes('不分任務，全文讀'), '第 1 條前半要寫「不分任務，全文讀」');
  assert.ok(fullRead.includes('RULES.md') && fullRead.includes('docs/contracts/shared-foundation.md'),
    'RULES.md 與共用底層契約要留在「不分任務，全文讀」那一段');
  assert.ok(!fullRead.includes('project-collaboration'), '協作附則不可列在「不分任務，全文讀」那一段（它照「怎麼讀本檔」讀）');
  assert.ok(item.includes('錢的絕對邊界與鐵則不經路由'), '第 1 條要寫明本檔的錢的絕對邊界與鐵則不經路由');
});
