// 帳單印的「繳款截止日」：lib/statement.js extractDueDate 的判準。
// 總覽付款時間軸靠這個日期把應繳金額對到卡片的繳款日（lib/derive.js computeUpcomingPayments），
// 所以讀錯比讀不到糟：讀不到只是退回「金額看帳單」，讀錯會把錯的金額掛上去。
// 整條管線（解析 → 預覽 → 匯入 → 批次列表）在 test/statement-pipeline.test.js；
// AI 路與規則卡路在 test/ai-card-pipeline.test.js；時間軸怎麼用它在 test/upcoming-payments.test.js。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractDueDate } from '../lib/statement.js';

test('截止日｜同一行、標籤後面緊接完整日期：民國／西元、斜線／點／橫線／年月日都收', () => {
  assert.equal(extractDueDate('帳單結帳日：115/01/04 繳款截止日 115/01/20'), '2026-01-20', '台新表頭的寫法（結帳日與截止日同一行）');
  assert.equal(extractDueDate('繳款截止日：2026/02/23'), '2026-02-23');
  assert.equal(extractDueDate('繳款截止日期 115.3.5'), '2026-03-05');
  assert.equal(extractDueDate('繳款期限：2026-04-10'), '2026-04-10');
  assert.equal(extractDueDate('最後繳款日 115年5月15日'), '2026-05-15');
  assert.equal(extractDueDate('本期繳款截止日：115/06/20'), '2026-06-20', '「本期」開頭照收');
  assert.equal(extractDueDate('繳款截止日(遇假日順延) 115/07/20'), '2026-07-20', '標籤與日期中間夾短的說明文字照收');
});

test('截止日｜標籤行＋數值行（日期印在下一行）不收：日期欄對錯位會拿到結帳日，讀不到比讀錯好', () => {
  assert.equal(extractDueDate('帳單結帳日 繳款截止日\n115/01/04 115/01/20'), null);
  assert.equal(extractDueDate('台新 帳單結帳日：2026/02/02 繳款截止日'), null, '標籤後面沒有日期');
});

test('截止日｜上期／前期／下期、上次／下次的截止日不收', () => {
  for (const p of ['上期', '前期', '下期', '上次', '前次', '下次']) {
    assert.equal(extractDueDate(`${p}繳款截止日：115/01/20`), null, p);
  }
  assert.equal(extractDueDate('上期繳款截止日：115/01/20 本期繳款截止日：115/02/20'), '2026-02-20', '上期那個不算，本期那個照收');
});

test('截止日｜期別字跟標籤之間隔著空白、全形空白、PDF 分格或短字也認得；最近的期別字是「本期」才收', () => {
  for (const p of ['上期', '前期', '下期', '上次', '前次', '下次']) {
    assert.equal(extractDueDate(`${p} 繳款截止日：115/11/20`), null, `${p}＋半形空白`);
    assert.equal(extractDueDate(`${p}\u3000繳款截止日：115/11/20`), null, `${p}＋全形空白`);
    assert.equal(extractDueDate(`帳單結帳日：115/10/04 ${p}帳單 繳款截止日：115/11/20`), null, `${p}帳單＋空白`);
    assert.equal(extractDueDate(`${p}${' '.repeat(12)}繳款截止日：115/11/20`), null, `${p}＋對齊欄位用的一長串空白`);
    assert.equal(extractDueDate(`${[...p].join(' ')} 繳款截止日：115/11/20`), null, `${p}兩個字被拆開（PDF 逐字取字）`);
  }
  assert.equal(extractDueDate('上期帳單 本期繳款截止日：115/02/20'), '2026-02-20', '最近的是「本期」');
  assert.equal(extractDueDate('上期應繳 1,200 繳款截止日：115/02/20'), '2026-02-20', '「上期」屬於前一個欄位（中間隔著它的數字）');
});

test('截止日｜標籤跟日期中間只容許空白、冒號和一段括號說明：截止日空著時不借旁邊欄位的日期', () => {
  assert.equal(extractDueDate('繳款截止日：-- 結帳日 115/10/20'), null, '截止日欄空著、後面是結帳日');
  assert.equal(extractDueDate('繳款截止日： 帳單結帳日：115/10/04'), null);
  assert.equal(extractDueDate('繳款截止日 請見繳款聯 115/10/20'), null, '夾了別的字');
  assert.equal(extractDueDate('繳款截止日 : 115/01/20'), '2026-01-20', '空白加半形冒號');
  assert.equal(extractDueDate('繳款截止日：民國115年01月20日'), '2026-01-20', '日期前面寫「民國」');
});

test('截止日｜同一份帳單出現兩個不同的截止日＝不知道哪個對，回 null；同一個日期印兩次照收', () => {
  assert.equal(extractDueDate('繳款截止日：115/01/20\n（繳款聯）繳款截止日 115/01/21'), null);
  assert.equal(extractDueDate('繳款截止日：115/01/20\n（繳款聯）繳款截止日 2026/01/20'), '2026-01-20');
});

test('截止日｜不是真的日子、日期後面還黏著數字＝這份版面沒讀懂，整份不收', () => {
  assert.equal(extractDueDate('繳款截止日：115/02/30'), null, '2 月沒有 30 號');
  assert.equal(extractDueDate('繳款截止日：115/13/01'), null, '沒有 13 月');
  assert.equal(extractDueDate('繳款截止日：2026/01/201'), null, '日後面還有數字＝不是一個完整日期');
  assert.equal(extractDueDate('繳款截止日：115/01/20\n繳款截止日：115/02/30'), null, '其中一個是假日子也整份不收');
});

test('截止日｜有帳單期別時：截止日要落在期別當月到之後兩個月內', () => {
  assert.equal(extractDueDate('繳款截止日：115/01/20', '2026-01'), '2026-01-20', '同月');
  assert.equal(extractDueDate('繳款截止日：115/02/05', '2026-01'), '2026-02-05', '下個月');
  assert.equal(extractDueDate('繳款截止日：115/03/05', '2026-01'), '2026-03-05', '兩個月後');
  assert.equal(extractDueDate('繳款截止日：115/04/05', '2026-01'), null, '三個月後＝多半不是這一期的');
  assert.equal(extractDueDate('繳款截止日：114/12/20', '2026-01'), null, '比期別早＝多半是上一期的');
  assert.equal(extractDueDate('繳款截止日：114/12/20', null), '2025-12-20', '沒有期別就不驗這一關');
});

test('截止日｜沒有任何截止日字樣、空輸入都回 null', () => {
  assert.equal(extractDueDate('帳單結帳日：115/01/04 本期應繳總金額 46,299'), null);
  assert.equal(extractDueDate(''), null);
  assert.equal(extractDueDate(/** @type {any} */ (undefined)), null);
});
