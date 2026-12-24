// 帳單印的「繳款截止日」：lib/statement.js extractDueDate 的判準。
// 總覽付款時間軸靠這個日期把應繳金額對到卡片的繳款日（lib/derive.js computeUpcomingPayments），
// 所以讀錯比讀不到糟：讀不到只是退回「查看帳單」，讀錯會把錯的金額掛上去。
// 整條管線（解析 → 預覽 → 匯入 → 批次列表）在 test/statement-pipeline.test.js；
// AI 路與規則卡路在 test/ai-card-pipeline.test.js；時間軸怎麼用它在 test/upcoming-payments.test.js。
// 判準照 Fable 裁示（#781 r2 之後換成白名單）：https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7793888714
// 夾具裡的結帳日、截止日都是合成的；隔幾天（15、16 天）不是哪家銀行的實際天數。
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

test('截止日｜期別字跟標籤之間隔著空白、全形空白、PDF 分格或短字也認得；前面緊接「本期」才收', () => {
  for (const p of ['上期', '前期', '下期', '上次', '前次', '下次']) {
    assert.equal(extractDueDate(`${p} 繳款截止日：115/11/20`), null, `${p}＋半形空白`);
    assert.equal(extractDueDate(`${p}\u3000繳款截止日：115/11/20`), null, `${p}＋全形空白`);
    assert.equal(extractDueDate(`帳單結帳日：115/10/04 ${p}帳單 繳款截止日：115/11/20`), null, `${p}帳單＋空白`);
    assert.equal(extractDueDate(`${p}${' '.repeat(12)}繳款截止日：115/11/20`), null, `${p}＋對齊欄位用的一長串空白`);
    assert.equal(extractDueDate(`${[...p].join(' ')} 繳款截止日：115/11/20`), null, `${p}兩個字被拆開（PDF 逐字取字）`);
  }
  assert.equal(extractDueDate('上期帳單 本期繳款截止日：115/02/20'), '2026-02-20', '前面緊接「本期」，更前面不看');
  // 前面緊接的是前一個欄位的數字：跟「下期（11月）繳款截止日」同一個結構，只能一起收或一起不收（裁示選不收）
  assert.equal(extractDueDate('上期應繳 1,200 繳款截止日：115/02/20'), null, '前面是別的欄位＝認不出，不能定日期');
  assert.equal(extractDueDate('上期應繳 1,200 本期繳款截止日：115/02/20'), '2026-02-20', '對照：同一行加上「本期」就收');
});

test('截止日｜標籤跟日期中間只容許空白、冒號和一段括號說明：截止日空著時不借旁邊欄位的日期', () => {
  assert.equal(extractDueDate('繳款截止日：-- 結帳日 115/10/20'), null, '截止日欄空著、後面是結帳日');
  assert.equal(extractDueDate('繳款截止日： 帳單結帳日：115/10/04'), null);
  assert.equal(extractDueDate('繳款截止日 請見繳款聯 115/10/20'), null, '夾了別的字');
  assert.equal(extractDueDate('繳款截止日 : 115/01/20'), '2026-01-20', '空白加半形冒號');
  assert.equal(extractDueDate('繳款截止日：民國115年01月20日'), '2026-01-20', '日期前面寫「民國」');
});

test('截止日｜一處能定、一處認不出（前文「（繳款聯）」）：日期不同整份 null，相同照收', () => {
  assert.equal(extractDueDate('繳款截止日：115/01/20\n（繳款聯）繳款截止日 115/01/21'), null);
  assert.equal(extractDueDate('繳款截止日：115/01/20\n（繳款聯）繳款截止日 2026/01/20'), '2026-01-20');
});

test('截止日｜兩處都能定、日期不同＝不知道哪個對，回 null；相同照收（Codex #781 r3#3）', () => {
  // 結帳日 10/04，10/20、10/21 都在天數窗口內、沒給帳單期別：擋下來的只能是「定出來的要恰好一個」
  assert.equal(extractDueDate('帳單結帳日：115/10/04\n繳款截止日：115/10/20\n本期繳款截止日：115/10/21'), null, '行首＋「本期」');
  assert.equal(extractDueDate('帳單結帳日：115/10/04 繳款截止日：115/10/20\n繳款截止日：115/10/21'), null, '結帳日欄＋行首');
  assert.equal(extractDueDate('帳單結帳日：115/10/04\n繳款截止日：115/10/20\n本期繳款截止日：115/10/20'), '2026-10-20', '對照：兩處都能定、日期相同照收');
});

test('截止日｜日期的年、月、日之間只認同一行的空白：換行接下一行的數字不成一處（Codex #781 r3#1）', () => {
  // 標籤都在行首（前文是空的＝能定），擋下來的只能是「同一行」這一條，不是前文白名單
  const C = '帳單結帳日：115/10/04\n';
  assert.equal(extractDueDate(`${C}繳款截止日：115/10/20`), '2026-10-20', '對照：同一行的完整日期照收');
  for (const [label, text] of [
    ['日的前面換行（Codex 重現：紅利點數補成日子）', '繳款截止日：115/10/\n20 點紅利待兌換'],
    ['月的前面換行', '繳款截止日：115/\n10/20 活動起始日期'],
    ['年後面換行', '繳款截止日：115\n/10/20'],
    ['月後面換行', '繳款截止日：115/10\n/20'],
    ['年月日寫法：年後面換行', '繳款截止日：115年\n10月20日'],
    ['年月日寫法：月後面換行', '繳款截止日：115年10月\n20日'],
    ['標籤與日期之間換行', '繳款截止日：\n115/10/20'],
    ['標籤與日期之間換行（沒有冒號）', '繳款截止日\n115/10/20'],
  ]) {
    assert.equal(extractDueDate(C + text), null, label);
    assert.equal(extractDueDate(C + text.replace(/\n/g, '\r\n')), null, `${label}（\\r\\n）`);
  }
  // 標籤後面不是完整日期＝那一處不成立，不因此整份不收：下一行另一處完整的照讀
  assert.equal(extractDueDate(`${C}繳款截止日：115/10/\n本期繳款截止日：115/10/20`), '2026-10-20', '不完整的那一處不算數');
  assert.equal(extractDueDate(`${C}繳款截止日：115 / 10 / 20`), '2026-10-20', '同一行的半形空白照收');
  assert.equal(extractDueDate(`${C}繳款截止日：115\t/\t10\t/\t20`), '2026-10-20', '同一行的 Tab 照收');
  assert.equal(extractDueDate(`${C}繳款截止日：115\u3000/\u300010\u3000/\u300020`), '2026-10-20', '同一行的全形空白照收');
  assert.equal(extractDueDate(`${C}繳款截止日：115年 10月 20日`), '2026-10-20', '年月日寫法、同一行空白照收');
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

test('截止日｜前文只認三種：行首、緊接「本期／本次」、整段恰好是結帳日欄；其他寫法一律認不出（單獨出現＝null）', () => {
  // r2 兩例＋各種沒列在程式裡的字：證明是白名單（不是「看到某些字才擋」）
  const others = [
    '下期（11月）', '下期 2026/11', '下期（11）', '下期：結帳日 115/11/04', '下期帳單結帳日：115/11/04',
    '次期', '下一期', '下月', '上月', 'Next', '信用卡', '您的', '甲乙丙', 'ABC 123', '蘋果', 'Zebra', '★', '預計下次結帳日',
    '本期應繳總金額 46,299', '上期應繳 1,200'
  ];
  for (const p of others) {
    assert.equal(extractDueDate(`${p} 繳款截止日：115/11/20`), null, p);
    assert.equal(extractDueDate(`${p}繳款截止日：115/11/20`), null, `${p}（沒有空白）`);
  }
  assert.equal(extractDueDate('帳單結帳日：115/10/04\n下期（11月）繳款截止日：115/11/20'), null, 'Codex r2 重現二');
  // 能定的三種，隔著各種空白
  assert.equal(extractDueDate('繳款截止日：115/10/20'), '2026-10-20', '行首');
  assert.equal(extractDueDate('   繳款截止日：115/10/20'), '2026-10-20', '行首前面只有空白');
  assert.equal(extractDueDate('\u3000繳款截止日：115/10/20'), '2026-10-20', '行首前面只有全形空白');
  assert.equal(extractDueDate('本期繳款截止日：115/10/20'), '2026-10-20');
  assert.equal(extractDueDate('本 期 繳款截止日：115/10/20'), '2026-10-20', '「本期」被拆開');
  assert.equal(extractDueDate(`本期${' '.repeat(12)}繳款截止日：115/10/20`), '2026-10-20', '一長串對齊空白');
  assert.equal(extractDueDate('本次\u3000繳款截止日：115/10/20'), '2026-10-20', '「本次」＋全形空白');
  assert.equal(extractDueDate('帳單結帳日：115/10/04 繳款截止日：115/10/20'), '2026-10-20', '帳單結帳日欄');
  assert.equal(extractDueDate('帳單結帳日：115/10/04    繳款截止日：115/10/20'), '2026-10-20', '結帳日欄＋PDF 分格');
  assert.equal(extractDueDate('結帳日期：2026/10/04 繳款截止日：2026/10/20'), '2026-10-20', '結帳日期欄');
  assert.equal(extractDueDate('本期結帳日 115/10/04，繳款截止日 115/10/20'), '2026-10-20', '本期結帳日欄＋逗號');
  assert.equal(extractDueDate('帳單結帳日：115年10月04日　繳款截止日：115年10月20日'), '2026-10-20', '年月日寫法');
});

test('截止日｜結帳日欄要整段恰好就是它：欄前、欄後多了別的字或另一個欄位都認不出', () => {
  assert.equal(extractDueDate('下期帳單結帳日：115/11/04 繳款截止日：115/11/20'), null, '欄名前面多了「下期」');
  assert.equal(extractDueDate('帳單結帳日：115/10/04 請注意 繳款截止日：115/10/20'), null, '結帳日欄後面夾了別的字');
  assert.equal(extractDueDate('卡號末四碼 1234 帳單結帳日：115/10/04 繳款截止日：115/10/20'), null, '前面還有另一個欄位');
  assert.equal(extractDueDate('台新 帳單結帳日：115/10/04 繳款截止日：115/10/20'), null, '結帳日欄前面有銀行名（代價：沒校準過的版面讀不到）');
});

test('截止日｜認不出的那一處不能定日期：日期跟定出來的相同照收、不同整份 null', () => {
  assert.equal(extractDueDate('（繳款聯）繳款截止日 115/01/20'), null, '只有認不出的＝定不出來');
  assert.equal(extractDueDate('繳款截止日：115/01/20\n（繳款聯）繳款截止日 2026/01/20'), '2026-01-20', '相同日期');
  assert.equal(extractDueDate('繳款截止日：115/01/20\n（繳款聯）繳款截止日 115/01/21'), null, '不同日期');
  assert.equal(extractDueDate('繳款截止日：115/01/20\n信用卡 繳款截止日：115/02/20'), null, '認不出的日期不同');
  assert.equal(extractDueDate('下期繳款截止日：115/02/20\n繳款截止日：115/01/20'), '2026-01-20', '別期那一處跳過，不否決');
});

test('截止日｜括號只認假日順延（兩個位置）與星期（只在日期後面）；20 字以內的其他內容＝認不出', () => {
  assert.equal(extractDueDate('繳款截止日（如遇假日順延）115/10/20'), '2026-10-20');
  assert.equal(extractDueDate('繳款截止日(遇例假日順延) 115/10/20'), '2026-10-20');
  assert.equal(extractDueDate('繳款截止日：115/10/20（星期二）'), '2026-10-20');
  assert.equal(extractDueDate('繳款截止日：115/10/20 (週二)'), '2026-10-20');
  assert.equal(extractDueDate('繳款截止日：115年10月20日（二）'), '2026-10-20', '只寫一個字的星期');
  assert.equal(extractDueDate('繳款截止日：115/10/20（遇假日順延）'), '2026-10-20');
  assert.equal(extractDueDate('帳單結帳日：115/10/04\n繳款截止日（下期）115/11/20'), null, 'Codex r2 重現一');
  for (const c of ['（下期）', '(次期)', '（下期，遇假日順延）', '（11月）', '（請見繳款聯）', '（星期二）', '()']) {
    assert.equal(extractDueDate(`繳款截止日${c}115/10/20`), null, `標籤與日期之間：${c}`);
  }
  for (const c of ['（下期）', '(次期)', '（11月帳單）', '（蘋果）']) {
    assert.equal(extractDueDate(`繳款截止日：115/10/20${c}`), null, `日期後面：${c}`);
    assert.equal(extractDueDate(`繳款截止日：115/10/20\n繳款截止日：115/10/20${c}`), '2026-10-20', `日期後面：${c}＋另一處能定的同日期＝不影響`);
  }
});

test('截止日｜讀得到結帳日時，截止日要在結帳日之後 1 到 35 天（含兩端）；35 是推論，夾具日期是合成的', () => {
  const at = (/** @type {string} */ due) => extractDueDate(`帳單結帳日：115/10/04\n繳款截止日：${due}`);
  assert.equal(at('115/10/03'), null, '比結帳日早');
  assert.equal(at('115/10/04'), null, '同一天（0 天）');
  assert.equal(at('115/10/05'), '2026-10-05', '1 天');
  assert.equal(at('115/11/08'), '2026-11-08', '35 天');
  assert.equal(at('115/11/09'), null, '36 天');
  assert.equal(extractDueDate('帳單結帳日：115/10/04\n繳款截止日：115/11/20'), null, '沒寫期別字的下一期日期，天數擋下');
  assert.equal(extractDueDate('帳單結帳日：115/10/04\n下期\n繳款截止日：115/11/20'), null, '期別字在別行，天數擋下');
  assert.equal(extractDueDate('結帳日 2026/10/04\n繳款截止日：2026/11/20'), null, '裸「結帳日」也讀得到');
  assert.equal(extractDueDate('繳款截止日：115/11/20'), '2026-11-20', '讀不到結帳日＝不做這道');
  assert.equal(extractDueDate('帳單結帳日：115/02/30\n繳款截止日：115/04/20'), '2026-04-20', '結帳日不是真的日子＝不做這道');
  assert.equal(extractDueDate('帳單結帳日：115年10月04日\n繳款截止日：115年11月20日'), null, '結帳日印成年月日也讀得到，47 天擋下');
  assert.equal(extractDueDate('帳單結帳日：115年10月04日\n繳款截止日：115年10月20日'), '2026-10-20', '對照：年月日寫法、16 天照收');
  assert.equal(extractDueDate('帳單結帳日：115/10/4\n繳款截止日：115/11/20'), null, '日只印一位數也讀得到，47 天擋下');
  assert.equal(extractDueDate('帳單結帳日：115/10\n繳款截止日：115/11/20'), '2026-11-20', '結帳日沒印是哪一天＝不做這道');
  assert.equal(extractDueDate('帳單截止日：115/10/04\n繳款截止日：115/11/20'), '2026-11-20', '界線（待辦 FIN-123 ①）：結帳日用別的名稱印，讀不到就不做這道');
  // 印成年月日、又不是單獨一個結帳日欄，或跟這份帳單的年月對不起來：不拿來算天數，本來讀得到的截止日照收
  for (const line of ['結帳日：', '您的結帳日自115年12月01日起調整', '帳單結帳日：115年11月25日']) assert.equal(extractDueDate(`${line}\n繳款截止日：115年11月10日`, '2026-10'), '2026-11-10', line);
  assert.equal(extractDueDate('帳單結帳日：115/11/25\n繳款截止日：115/11/10', '2026-10'), null, '對照：印成斜線的照舊擋');
});

test('截止日｜只認得出別期的結帳日、或結帳日的數字拆成兩行：截止日要寫「本期／本次」才收，不然退回「查看帳單」', () => {
  // 剔掉別期的結帳日之後就沒有天數檢查可做，這不可以變成收下可疑日期的理由
  const noOwn = ['下期帳單結帳日：115/11/04', '下期 結帳日：115/11/04', '下次結帳日：115/11/04', '下期：帳單結帳日：115年11月04日', '上期帳單結帳日：115/09/04',
    '（上期）結帳日 115年09月04日', '帳單結帳日：115/11/04（下期）', '帳單結帳日：115/\n11/04 活動', '帳單結帳日：115年10月\n04日'];
  for (const c of noOwn) for (const month of [null, '2026-10']) {
    for (const due of ['115/10/20', '115/11/20']) {
      assert.equal(extractDueDate(`${c}\n繳款截止日：${due}`, month), null, `${c}｜${due}｜期別 ${month}`);
      assert.equal(extractDueDate(`繳款截止日：${due}\n${c}`, month), null, `${c}印在後面｜${due}｜期別 ${month}`);
    }
    for (const says of ['本期', '本次']) assert.equal(extractDueDate(`${c}\n${says}繳款截止日：115/10/20`, month), '2026-10-20', `${c}｜截止日寫明${says}`);
    assert.equal(extractDueDate(`${c}\n結帳日：115/10/04\n繳款截止日：115/10/20`, month), '2026-10-20', `${c}｜也印了這一期的結帳日：照天數收`);
    assert.equal(extractDueDate(`${c}\n結帳日：115/10/04\n繳款截止日：115/11/20`, month), null, `${c}｜也印了這一期的結帳日：照天數擋`);
  }
  assert.equal(extractDueDate('下期結帳日：115/11/04\n繳款截止日：115/11/20\n本期繳款截止日（下期）：115/11/20'), null, '寫著「本期」的那一處，括號裡卻是「下期」：不算寫明');
});

test('截止日｜也印著別期的結帳日時，這一期的結帳日印法不夠準：拿它算天數，對得上照收、對不上不收', () => {
  const last = '上期結帳日：115/09/04\n';
  for (const own of ['本期結帳日\n115年10月04日', '帳單結帳日\n民國115年10月4日（日）', '當期結帳日：115/10/04', '當期帳單結帳日：115年10月04日', '帳單日期：115年10月04日',
    '帳單日期：115年10月04日 （下期）結帳日：115/11/04']) {
    assert.equal(extractDueDate(`${last}${own}\n繳款截止日：115/10/20`), '2026-10-20', own);
    assert.equal(extractDueDate(`${last}${own}\n繳款截止日：115/11/20`), null, `${own}｜47 天，是下一期的`);
  }
  // 這幾個不是這一期的結帳日，日期剛好在天數裡也不算
  for (const line of ['您的結帳日自115年10月10日起調整', '帳單結帳日：115年10月10日起改為每月10日', '帳單結帳日：115/\n10/10 活動', '結帳日 繳款截止日\n115年10月10日', '帳單結帳日：115年10月', '帳單結帳日\n115年09月31日'])
    assert.equal(extractDueDate(`${last}${line}\n繳款截止日：115/10/20`), null, line);
});

test('截止日｜結帳日和截止日跨月、跨年照收，旁邊印著下期的結帳日也一樣', () => {
  assert.equal(extractDueDate('下期帳單結帳日：115/11/25\n帳單結帳日：115/10/25\n繳款截止日：115/11/10', '2026-10'), '2026-11-10');
  assert.equal(extractDueDate('帳單結帳日：115年12月20日 下期結帳日：116年01月20日\n繳款截止日：116/01/05', '2026-12'), '2027-01-05');
});

// 以下照 Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7805787839（Antigravity #781 複審後掃描第 2 條與 4.1）
const D_1120 = '繳款截止日：115/11/20';

test('截止日｜日期後面同一行還緊接一段沒比進來的圓括號＝認不出：太長、巢狀、沒收尾、第二段', () => {
  // 略過括號的話，括號裡寫「下期」也會把下一期的日期收下
  const nbsp = String.fromCharCode(0xa0);
  const paren = (/** @type {number} */ n) => `（下期${'帳'.repeat(n - 2)}）`;
  for (const [label, text] of /** @type {const} */ ([
    ['巢狀', `${D_1120}（下期（11月））`],
    ['超過 20 字', `${D_1120}（下期帳單預計繳款期限，實際日期以次月帳單公告為準）`],
    ['沒收尾', `${D_1120}（下期`],
    ['白名單括號後面還有第二段', `${D_1120}（週二）（下期）`],
    ['半形括號巢狀', `${D_1120}(下期(11月))`],
    ['隔一個半形空白', `${D_1120} （下期（11月））`],
    ['隔一個不換行空白', `${D_1120}${nbsp}（下期）`],
    ['括號裡 21 個字', `${D_1120}${paren(21)}`],
    ['年月日寫法', '繳款截止日：115年11月20日（下期（11月））'],
  ])) {
    assert.equal(extractDueDate(text), null, label);
  }
  assert.equal(extractDueDate(`${D_1120}${paren(20)}`), null, '對照：括號裡 20 個字、不在白名單（比進來了，照舊認不出）');
  assert.equal(extractDueDate(`繳款截止日：115/10/20\n${D_1120}（下期（11月））`), null, '認不出、不是沒看到：日期不同整份 null');
  assert.equal(extractDueDate(`${D_1120}\n${D_1120}（下期（11月））`), '2026-11-20', '認不出的那一處日期相同照收');
});

test('截止日｜日期後面只看同一行：換行後的括號、白名單括號、括號以外的欄位照收', () => {
  assert.equal(extractDueDate(`${D_1120}\n（下期帳單預計繳款期限，實際日期以次月帳單公告為準）`), '2026-11-20', '換行後才是括號');
  assert.equal(extractDueDate(`${D_1120}\r\n（下期（11月））`), '2026-11-20', 'CRLF 換行後才是括號');
  assert.equal(extractDueDate(`${D_1120}（星期五）`), '2026-11-20', '白名單括號');
  assert.equal(extractDueDate(`${D_1120}${String.fromCharCode(0x3000)}應繳總金額：46,299`), '2026-11-20', '全形空白後面是別的欄位');
});

test('截止日｜代價：日期後面的括號不是恰好一段白名單說明就讀不到（太長的假日順延說明、兩段、折到下一行）', () => {
  assert.equal(extractDueDate(`${D_1120}（如遇例假日或國定假日則順延至次一銀行營業日，敬請留意）`), null, '超過 20 字的假日順延說明');
  assert.equal(extractDueDate(`${D_1120}（五）（遇假日順延）`), null, '星期與假日順延兩段');
  assert.equal(extractDueDate(`${D_1120}（遇假日順延至\n次一營業日）`), null, '括號折到下一行');
});

test('截止日｜標籤與日期之間太長或巢狀的括號＝不成一處（等於沒看到），不否決別處', () => {
  for (const c of ['（如遇例假日或國定假日則順延至次一銀行營業日辦理）', '（下期（11月））']) {
    assert.equal(extractDueDate(`繳款截止日${c}115/11/20`), null, `單獨出現：${c}`);
    assert.equal(extractDueDate(`本期繳款截止日：115/10/20\n繳款截止日${c}115/11/20`), '2026-10-20', `不否決別處：${c}`);
  }
});

test('截止日｜前文只看最靠近標籤的 22 個非空白字：最長的結帳日欄照收、欄前多一個字認不出；空白不算字數', () => {
  // 22 的來由見 lib/statement.js 的 DUE_PREFIX_MAX
  assert.equal(extractDueDate('本期結帳日期：民國2026年10月04日；繳款截止日：2026/10/20'), '2026-10-20', '21 個字的結帳日欄');
  assert.equal(extractDueDate('台本期結帳日期：民國2026年10月04日；繳款截止日：2026/10/20'), null, '欄前多一個字');
  const sp = ' '.repeat(5000);
  assert.equal(extractDueDate(`下期${sp}${D_1120}`), null, '下期隔 5,000 個空白仍是別期');
  assert.equal(extractDueDate(`本期${sp}${D_1120}`), '2026-11-20', '本期隔 5,000 個空白仍能定');
  assert.equal(extractDueDate(`${sp}${D_1120}`), '2026-11-20', '行首 5,000 個空白＝標籤在行首');
});

test('截止日｜同一行很多處：不是平方時間（同一行 32,000 處在 3 秒 CPU 時間內做完）', () => {
  // 守的是「不是平方」，不是「多快」。#781 掃描後修正時在開發機量到：切到行首再去空白的舊寫法在這個輸入花 33 秒 CPU 時間，
  // 一個字一個字走的寫法 0.08 秒；3 秒兩邊都留了十倍以上。
  // 量 CPU 時間（process.cpuUsage），別的考題同時在跑時比牆上時間穩。
  const text = `${D_1120} `.repeat(32000);
  const t0 = process.cpuUsage();
  const got = extractDueDate(text);
  const { user, system } = process.cpuUsage(t0);
  assert.equal(got, '2026-11-20');
  assert.ok((user + system) / 1e6 < 3, `花了 ${((user + system) / 1e6).toFixed(2)} 秒 CPU 時間`);
});
