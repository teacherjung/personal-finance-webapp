// 銀行帳戶頁：餘額下面那行「這個餘額最後一次是哪一天、從哪裡更新的」（對帳單／手動／IB 同步）。
//
// 這一族考題要守的**不是排版**，是兩件會讓使用者誤判的事：
// ① 那行字必須真的出現在**餘額那一格**（跑真的 `bankAccRow`，不是比對字串常數）——
//    渲染函式沒接上、或接到別的欄位，使用者就看不到判斷依據。
// ② 文案不可以宣稱成「餘額截至 X 日」。`balanceAsOf` 是最後一次更新的那天（對帳單的參考日或手動填的那天），
//    那天之後錢照樣會進出；講成「餘額正確到這天」是**假話**，而假話比沒有標示更糟
//    （沒標示時使用者知道自己不知道）。手動那天怎麼蓋上去的由 test/manual-balance-date.test.js 守。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { balanceAsOfNote } from '../public/modules/accounts-model.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(ROOT, path), 'utf8');

/** 從原始碼切出一個具名函式（與 bank-accounts-states-ui.test.js 同法：考題跑真的實作，不抄一份） */
function namedFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `找不到 ${name}`);
  const open = source.indexOf('{', start);
  let depth = 1;
  for (let i = open + 1; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  assert.fail(`${name} 缺少右大括號`);
}

/** 用真的 `bankAccRow` 產一列 HTML；`balanceAsOfNote` 也是真的那一支（兩者接不上就會在這裡爆） */
function renderRow(account) {
  const source = read('public/modules/assets.js');
  const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const icon = name => `<svg data-icon="${name}"></svg>`;
  const moneyCur = (n, cur) => `${cur} ${Number(n).toLocaleString('en-US')}`;
  const row = Function('esc', 'icon', 'moneyCur', 'balanceAsOfNote',
    `${namedFunction(source, 'bankAccRow')}; return bankAccRow;`)(esc, icon, moneyCur, balanceAsOfNote);
  return row(account);
}

/** 餘額格的**完整可見文字**（剝掉所有標籤）。
 *  ⚠️ r9 阻擋：asOfSmallText 只看 <small> 裡面——把假宣稱接在 </small> **後面**，
 *  字照樣顯示在餘額格、守衛卻看不到。可見文字要整格一起釘：格子裡只准有金額＋那行小字，
 *  多一個字都是在對使用者說話、都要有人核准。 */
function balanceCellText(html) {
  return balanceCell(html).replace(/<[^>]+>/gu, '');
}

/** 餘額格裡那行小字的**完整內容**（逐字比對用）。
 *  ⚠️ 這支函式是三輪阻擋磨出來的，每一道都有名字：
 *  r4「包含正句＋列舉禁詞」被接一段繞過 → 改整串等值；
 *  r6 唯一性只放在兩題 → 收進本函式、所有呼叫者自動受保護；
 *  r7 只認 class="…" 雙引號字面 → 改成**解析元素**：<small> 用單雙引號、任何屬性順序寫都認得，
 *  而且**餘額格裡任何形狀的 <small> 也只准一個**（沒掛 class 的偷渡版一樣算）。
 *  誠實劃界：擋的是等價寫法（引號／屬性順序／多 class），不追對抗性藏匿
 *  （#452 已裁示不防刻意隱藏——那不是真實的失敗模式）。 */
function asOfSmallText(html) {
  const classesOf = (/** @type {string} */ attrs) => {
    // ⚠️ 屬性名要有左邊界（r8 阻擋①）：沒有的話 `data-class="bank-balance-asof"` 也被認成 class
    //    ——CSS 已失效、考題卻照樣綠。開頭或空白之後的 `class=` 才算。
    const m = /(?:^|\s)class\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/u.exec(attrs);
    return ((m && (m[1] ?? m[2] ?? m[3])) || '').split(/\s+/u);
  };
  // 整列掛該 class 的 <small> 恰好一個（複製到別的欄位＝2＝紅）
  const rowSmalls = [...html.matchAll(/<small\b([^>]*)>([\s\S]*?)<\/small>/gu)];
  const noted = rowSmalls.filter((m) => classesOf(m[1]).includes('bank-balance-asof'));
  assert.equal(noted.length, 1,
    `整列掛 bank-balance-asof 的 <small> 必須恰好一個（實際 ${noted.length}）——單引號、屬性換序的寫法一樣要數到`);
  // 餘額格裡任何形狀的 <small> 恰好一個，而且**那一個自己就要掛著 class**（r8 阻擋②）：
  // 原本比「內文相等」——把掛 class 的搬去幣別格、餘額格留一個同文字的裸 <small>，
  // 內文照樣相等＝假綠。「是不是同一個元素」要看它自己的屬性，不是看字長得像不像。
  const cellSmalls = [...balanceCell(html).matchAll(/<small\b([^>]*)>([\s\S]*?)<\/small>/gu)];
  assert.equal(cellSmalls.length, 1,
    `餘額格裡任何形狀的 <small> 都只准一個（實際 ${cellSmalls.length}）——沒掛 class 的偷渡版一樣算`);
  assert.ok(classesOf(cellSmalls[0][1]).includes('bank-balance-asof'),
    '餘額格裡那一個 <small> 自己就要掛 bank-balance-asof——樣式掛在別處的複本上＝這行小字沒有樣式');
  return cellSmalls[0][2];
}

/** 取出 `data-label="餘額"` 那一格的內容——「字有出現在這一列」不算數，要在**餘額格裡** */
function balanceCell(html) {
  const m = /<td data-label="餘額"[^>]*>([\s\S]*?)<\/td>/u.exec(html);
  assert.ok(m, '找不到餘額欄位（<td data-label="餘額">）');
  return m[1];
}


const ACCOUNT = Object.freeze({ id: 'a1', name: '測試銀行 活存', currency: 'TWD', balance: 12345, accountNoLast4: '1234' });

test('有現值參考日：餘額格裡出現「由「對帳單」更新（<日期>）」，金額本身還在', () => {
  const html = renderRow({ ...ACCOUNT, balanceAsOf: '2026-05-31' });
  const cell = balanceCell(html);
  assert.match(cell, /TWD 12,345/, '金額不見了——旁註不可以擠掉主角');
  assert.equal(asOfSmallText(html), '由「對帳單」更新（2026-05-31）', '★整串逐字（同上：只驗「包含」補不完）');
  assert.equal(balanceCellText(html), 'TWD 12,345由「對帳單」更新（2026-05-31）',
    '★整格可見文字＝金額＋小字，一個字都不准多（r9：接在 </small> 後面的字 small 守衛看不到）');
  assert.doesNotMatch(cell, /餘額截至|正確到/u, '不可以宣稱成「餘額截至/正確到某日」——那天之後錢照樣會進出');
});

test('沒有現值參考日：餘額格裡明說「未由對帳單更新過」，不是留白', () => {
  const html = renderRow({ ...ACCOUNT });
  const cell = balanceCell(html);
  assert.match(cell, /TWD 12,345/);
  // ⚠️ r5 阻擋：這題原本只做「包含」，於是接一句「—這筆餘額由手動維護」照樣全綠
  //    ——那句對「帳單讀不到現值參考日」的帳戶是**假話**。整串等值才關得住。
  assert.equal(asOfSmallText(html), '未由對帳單更新過',
    '★整串逐字：留白會被讀成「這個餘額是新的」，多接一句又會把來源講死');
  assert.equal(balanceCellText(html), 'TWD 12,345未由對帳單更新過', '★整格可見文字（r9）');
  assert.match(cell, /bank-balance-asof-none/, '「沒有日期」要有自己的樣式鉤子，才能跟有日期的視覺分開');
});

// ⚠️ 這題**不是**在證明髒值會從正常路徑流進來——寫入端 `lib/schema.js` 的 `'date'` 已經擋掉了
//（實測：`save()` 對 `2026-02-30` 直接丟例外）。它守的是顯示層自己的失敗模式：
// 萬一資料庫檔被手改、或日後多出繞過 save() 的寫入路徑，這格要看起來「沒日期」，
// 不可以把假日期原樣印在餘額旁邊冒充真的。
test('髒日期不原樣印在餘額旁邊（顯示層不相信自己的輸入）', () => {
  for (const bad of ['', '2026-13-45', '2026-02-30', '2026/05/31', '31-05-2026', 20260531, { d: '2026-05-31' }, null]) {
    assert.equal(balanceCellText(renderRow({ ...ACCOUNT, balanceAsOf: bad })), 'TWD 12,345未由對帳單更新過',
      `★髒值 ${JSON.stringify(bad)}：整格可見文字（r9）`);
    assert.equal(asOfSmallText(renderRow({ ...ACCOUNT, balanceAsOf: bad })), '未由對帳單更新過',
      `★髒值 ${JSON.stringify(bad)} 要**整串**退回「沒有」——只驗「包含」的話，`
      + '把髒日期接在後面（「未由對帳單更新過（2026-02-30）」）照樣會過');
  }
});

test('純函式 balanceAsOfNote：真日曆才算數，回傳的 date 只在 has 為真時有值', () => {
  const good = balanceAsOfNote({ balanceAsOf: '2026-05-31' });
  assert.deepEqual(good, { has: true, date: '2026-05-31', source: 'statement', text: '由「對帳單」更新（2026-05-31）' });
  for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-05-32']) {
    assert.equal(balanceAsOfNote({ balanceAsOf: bad }).has, false, `${bad} 不是真實日期`);
    assert.equal(balanceAsOfNote({ balanceAsOf: bad }).date, '', `${bad} 不該回傳 date`);
  }
  assert.equal(balanceAsOfNote(undefined).has, false, '沒帶帳戶不可以爆掉（渲染中途丟例外＝整頁白掉）');
  assert.equal(balanceAsOfNote({}).text, '未由對帳單更新過');
});

test('手動更新的餘額：餘額格裡出現「由「手動」更新（<日期>）」，不可以說成對帳單更新的', () => {
  const html = renderRow({ ...ACCOUNT, balanceAsOf: '2026-12-16', balanceSource: 'manual' });
  assert.equal(asOfSmallText(html), '由「手動」更新（2026-12-16）', '★整串逐字');
  assert.equal(balanceCellText(html), 'TWD 12,345由「手動」更新（2026-12-16）', '★整格可見文字＝金額＋小字');
  assert.doesNotMatch(balanceCell(html), /對帳單/u, '手動填的數字不可以講成對帳單更新的');
  assert.deepEqual(balanceAsOfNote({ balanceAsOf: '2026-12-16', balanceSource: 'manual' }),
    { has: true, date: '2026-12-16', source: 'manual', text: '由「手動」更新（2026-12-16）' });
  assert.equal(balanceAsOfNote({ balanceAsOf: '2026-12-16', balanceSource: 'statement' }).text, '由「對帳單」更新（2026-12-16）',
    '對照組：明寫 statement 照舊講對帳單');
  assert.equal(balanceAsOfNote({ balanceAsOf: '2026-02-30', balanceSource: 'manual' }).text, '未由對帳單更新過',
    '手動的日期一樣要過真實日曆，壞日期不印');
  assert.equal(balanceAsOfNote({ ibCashCur: 'USD', balanceAsOf: '2026-12-16', balanceSource: 'manual' }).text, '由「手動」更新（2026-12-16）',
    'IB 現金帳戶手動改過餘額：講手動，不可以講成同步來的');
});

test('就地解釋接上去了：說明按鈕存在、綁得到，而且文案講出兩種來源、不是保證、匯入時怎麼比新舊', () => {
  const source = read('public/modules/assets.js');
  assert.match(source, /id="balanceAsOfInfo"/u, '沒有說明按鈕');
  assert.match(source, /byId\('balanceAsOfInfo'\)\.onclick = openBalanceAsOfInfo;/u, '按鈕沒綁上——看得到點不動');
  const body = namedFunction(source, 'openBalanceAsOfInfo');
  assert.match(body, /openInfo\(/u, '說明窗要走共用的 openInfo');
  assert.match(body, /<strong>不是<\/strong>「餘額今天一定是對的」：那天之後錢照樣會進出/u,
    '說明必須點破這一句：不寫，使用者會把它讀成「餘額正確到這天」——這正是這行小字最容易造成的誤解');
  assert.match(body, /「由『對帳單』更新（日期）」＝最後一次是匯入銀行對帳單，括號裡是那份帳單算到的那一天/u, '要講對帳單那一種與日期是哪一天');
  assert.match(body, /「由『手動』更新（日期）」＝最後一次是你在帳戶表單自己填餘額（新建帳戶也算），括號裡是填的那一天；只改名字不算/u, '要講手動那一種與它的界線');
  assert.match(body, /只有帳單的日期比這行的日期新<\/strong>，才會用帳單的數字蓋掉/u, '要講之後匯入對帳單時誰算數（William 選 a）');
  assert.doesNotMatch(body, /這個日期不會跟著動|只有匯入對帳單會寫它/u, '舊的說法（手動改餘額不動日期）已不成立');
  assert.match(body, /現值參考日/u, '要交代「沒有日期」的另一個成因：帳單上讀不到現值參考日');
});

// ── IB 同步的現金帳戶 ─────────────────────────
// 日期與來源讀帳戶自己的 `balanceAsOf`／`balanceSource`（`lib/services/ib-sync.js` 只在報表決定了餘額時寫）；
// 不讀 `settings.ib.lastSync`——它在現金報表缺的時候也前進。哪幾條同步路會寫、哪幾條不寫由 test/ib-cash-freshness.test.js 守；
// 這一族守的是畫面：有 IB 日期才講 IB 同步、手動改過講手動、其餘只講身分，而且不可以講成對帳單。
const IB_ACCOUNT = Object.freeze({ ...ACCOUNT, name: 'IBKR 美元現金', currency: 'USD', ibCashCur: 'USD' });

test('IB 現金帳戶：同步寫過日期就講「由「IB同步」更新（<日期>）」，不可以說成對帳單', () => {
  const html = renderRow({ ...IB_ACCOUNT, balanceAsOf: '2026-12-16', balanceSource: 'ib' });
  const cell = balanceCell(html);
  assert.equal(balanceCellText(html), 'USD 12,345由「IB同步」更新（2026-12-16）',
    '★整格可見文字（r9：把一句話接在 </small> 後面，small 守衛看不到）');
  assert.equal(asOfSmallText(html), '由「IB同步」更新（2026-12-16）', '★整串逐字');
  assert.doesNotMatch(cell, /對帳單/u, '★IB 帳戶不靠對帳單，IBKR 也不出這種對帳單');
  assert.deepEqual(balanceAsOfNote({ ...IB_ACCOUNT, balanceAsOf: '2026-12-16', balanceSource: 'ib' }),
    { has: true, date: '2026-12-16', source: 'ib', text: '由「IB同步」更新（2026-12-16）' });
});

test('IB 現金帳戶：沒有 IB 寫的日期就只講身分，不編日期、不講成同步來的', () => {
  // 來源不對（沒有／對帳單）、日期沒有或是假的：一律退回身分。這個欄位寫入以前同步的帳戶、從沒同步過的、
  // `data/seed.json` 的預設都是這個樣子——餘額可能是使用者自己填的，時間不知道就說不知道。
  const cases = [{}, { balanceAsOf: '2026-12-16' }, { balanceAsOf: '2026-12-16', balanceSource: 'statement' },
    { balanceSource: 'ib' }, { balanceAsOf: '', balanceSource: 'ib' }, { balanceAsOf: '2026-02-30', balanceSource: 'ib' },
    { balanceAsOf: '2026-13-01', balanceSource: 'ib' }, { balanceAsOf: 20261216, balanceSource: 'ib' }];
  for (const extra of cases) {
    const html = renderRow({ ...IB_ACCOUNT, ...extra });
    assert.equal(balanceCellText(html), 'USD 12,345IB 現金帳戶（尚無更新日期）', `★${JSON.stringify(extra)}：整格可見文字（r9）`);
    assert.equal(asOfSmallText(html), 'IB 現金帳戶（尚無更新日期）',
      `★${JSON.stringify(extra)}：**整串逐字**＝只講身分。多接任何一句都是把來源或時間講死`);
  }
  assert.match(balanceCell(renderRow({ ...IB_ACCOUNT })), /bank-balance-asof-none/u, '「沒有日期」要掛沒有日期的樣式');
});

test('IB 的來源標記不可以外溢到一般銀行帳戶', () => {
  const cell = balanceCell(renderRow({ ...ACCOUNT, balanceAsOf: '2026-12-16', balanceSource: 'ib' }));
  assert.match(cell, /未由對帳單更新過/u,
    '★是不是 IB 現金帳戶只看 ibCashCur；一般帳戶標著 ib 也不可以講成 IB 同步或對帳單');
  assert.doesNotMatch(cell, /IB ?同步|由「對帳單」/u);
});

test('說明窗要交代 IB 那一種：日期是同步真的拿到數字那天，沒拿到就停住', () => {
  const body = namedFunction(read('public/modules/assets.js'), 'openBalanceAsOfInfo');
  assert.match(body, /由『IB同步』更新（日期）/u, '說明窗要提到這種列長什麼樣');
  assert.match(body, /IB 同步真的拿到這個帳戶現金數字的那一天/u, '★要講日期是哪一天');
  assert.match(body, /日期也停在上次真的更新的那天<\/strong>，不會因為又同步了一次就往前走/u,
    '★要講沒拿到現金報表時日期不動（William 2026-12-17 要的）');
  assert.match(body, /那行會變成「由『手動』更新」/u, '★要講手動改過 IB 帳戶的餘額會改講手動');
  assert.match(body, /「IB 現金帳戶（尚無更新日期）」/u, '★要講沒有日期的那一種');
  assert.match(body, /要等哪一次 IB 同步<strong>拿到它的現金數字<\/strong>才會出現日期，沒拿到現金報表的那幾次仍會寫這句/u,
    '★日期什麼時候出現要講條件：沒拿到現金報表時同步完仍沒有日期（#780 r1#1 實測）');
  assert.doesNotMatch(body, /跑一次 IB 同步就會有/u, '★無條件的承諾不成立：缺現金報表時跑完仍沒有日期（#780 r1#1）');
  assert.match(body, /IB 那幾個則是再跑一次 IB 同步/u,
    '★結尾的「怎麼更新」要分流——一概叫使用者去匯對帳單，跟「IB 沒有對帳單可匯」自相矛盾');
  assert.doesNotMatch(body, /每次 IB 同步就會更新/u,
    '★這句話不成立：同步沒拿到現金報表時餘額與日期都不動');
  assert.doesNotMatch(body, /上次『IB同步』|整次 IB 同步的時間/u, '舊的說法（日期是上次同步時間）已不成立');
  assert.match(body, /沒有對帳單可以匯/u,
    '★要講明「這種帳戶沒有對帳單可匯」——不然使用者會照另一段去找一條不存在的路');
});

test('畫面文字不可以住在 CSS：content 只准裝飾符號字串／attr／none／normal（r10–r12）', () => {
  // ⚠️ 這題三輪磨出來（r10 CJK content／r11 註解與 link 屬性序／r12 英文假話＋掃描器語彙洞）。
  //    規則從黑名單翻成**白名單**：content 裡的字串 literal 一律不得含任何文字或數字
  //    （\p{L}\p{N}，任何語言）——「對使用者說話的字住在 HTML」不分語言。
  //    custom property 的字串（字型名這類）**不用管**：var 進不了 content（r12 定案），
  //    它們到不了畫面。空字串與 ›、✘ 這類純符號放行；attr() **只准**手機欄位標籤那一條
  //    （名字＋selector 一起綁——「值來自 HTML 所以守衛看得到」是 r14 推翻的錯誤理由：
  //    剝標籤時屬性值一起被剝掉，data-* 正好是守衛的盲區）。
  //    content 的**值形狀白名單化**（只准字串／attr／none／normal）：var、counter、url 全關——
  //    也因此 custom property 裡的字串（字型名這類）不用管，它們進不了 content。
  //    掃描器＝字串感知的小型解析器：屬性名大小寫不敏感、字串裡的分號不會截斷宣告、
  //    註解在字串外才剝。@import 一律禁止（匯進來的檔案逃出掃描射程；現況本來就零使用）。
  const attrOf = (/** @type {string} */ attrs, /** @type {string} */ name) => {
    const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'iu').exec(attrs);
    return m ? (m[1] ?? m[2] ?? m[3]) : '';
  };
  /** 剝註解（字串感知：字串裡的 /* 不算註解） @param {string} css */
  const stripComments = (css) => {
    let out = '', inStr = null;
    for (let i = 0; i < css.length; i++) {
      const c = css[i];
      if (inStr) {
        out += c;
        if (c === '\\') { out += css[i + 1] ?? ''; i++; continue; }
        if (c === inStr) inStr = null;
        continue;
      }
      if (c === '"' || c === "'") { inStr = c; out += c; continue; }
      if (c === '/' && css[i + 1] === '*') {
        const end = css.indexOf('*/', i + 2);
        i = (end === -1 ? css.length : end + 1); out += ' '; continue;
      }
      out += c;
    }
    return out;
  };
  /** 逐宣告收集：字串掛在哪個屬性底下＋content 完整值＋**它住在哪個 selector 底下**
   *（r15 阻擋：attr(data-label) 的白名單必須綁 selector，不然任何規則都能借這個名字搬字）
   * @param {string} clean */
  const declarations = (clean) => {
    /** @type {{selector: string, prop: string, strings: string[], value: string}[]} */
    const decls = [];
    let prop = null, buf = '', value = '', inStr = null, cur = '', strings = [], selector = '';
    const flush = () => {
      if (prop !== null) decls.push({ selector, prop, strings, value: value.trim() });
      prop = null; buf = ''; value = ''; strings = [];
    };
    for (let i = 0; i < clean.length; i++) {
      const c = clean[i];
      if (inStr) {
        if (c === '\\') { cur += clean[i + 1] ?? ''; value += c + (clean[i + 1] ?? ''); i++; continue; }
        if (c === inStr) { strings.push(cur); inStr = null; value += c; continue; }
        cur += c; value += c; continue;
      }
      if (c === '"' || c === "'") { inStr = c; cur = ''; if (prop !== null) value += c; continue; }
      if (c === '{') {   // 進 block：塊頭＝selector（@media 之下的內層 selector 會再覆蓋一次）
        selector = (prop !== null ? `${prop}:${value}` : buf).trim();
        prop = null; buf = ''; value = ''; strings = [];
        continue;
      }
      if (c === ';' || c === '}') { flush(); continue; }
      if (prop === null) {
        buf += c;
        if (c === ':') prop = buf.slice(0, -1).trim().toLowerCase();
      } else value += c;
    }
    flush();
    return decls;
  };
  /** @param {string} css @param {string} where */
  const scanCss = (css, where) => {
    const clean = stripComments(css);
    assert.doesNotMatch(clean, /@import/iu,
      `★${where} 用了 @import——匯進來的檔案逃出這題的射程，一律禁止（現況零使用）`);
    assert.doesNotMatch(clean, /@counter-style/iu,
      `★${where} 用了 @counter-style——它的 symbols/prefix/suffix 都能定義畫上畫面的文字，一律禁止（現況零使用）`);
    // ⚠️ r19 阻擋：background-image: url(data:image/svg+xml,…<text>假話</text>…) ——
    //    **一張寫著字的圖**跟一行字在畫面上沒有差別。逐屬性列舉（background/border-image/
    //    cursor/mask…）補不完，關整個能力：CSS 一律不准載圖（url/image-set/cross-fade/image()；
    //    全站現況零使用——圖示都是 JS 端的行內 SVG、背景都是漸層與色票）。
    //    日後真要在 CSS 放圖＝這題紅、人工審那張圖。
    for (const fn of [/\burl\s*\(/iu, /image-set\s*\(/iu, /cross-fade\s*\(/iu, /\bimage\s*\(/iu]) {
      assert.doesNotMatch(clean, fn,
        `★${where} 用了 CSS 圖片函式（${fn}）——寫著字的圖＝守衛看不到的字，CSS 一律不載圖（現況零使用）`);
    }
    for (const d of declarations(clean)) {
      // ⚠️ r16 阻擋：content 不是唯一會畫字的屬性——list-style-type 可帶**任意字串**當清單符號
      //    （display: list-item 一配就上畫面，Chromium 實測會渲染）。字串規則同 content。
      if (d.prop.startsWith('list-style')) {   // 整個家族（r18：列舉兩個名字漏了 list-style-image——
                                               //  它自己也能掛 url()；-position 只有關鍵字值、順帶無害）
        for (const text of d.strings) {
          assert.doesNotMatch(text, /[\p{L}\p{N}]/u,
            `★${where} 的「${d.prop}」帶著文字「${text}」——清單符號也是畫在畫面上的字，同 content 規則`);
        }
        // ⚠️ r17 阻擋②：只驗直接字串不夠——list-style-type: var(--x) 讓 custom property
        //    那條搬字路重新開門（r12 關 content 的 var 時就是同一個理由）。url() 同理
        //    （marker 圖片可以是一張寫滿字的圖）。關鍵字（none/disc/inside…）照常放行。
        assert.doesNotMatch(d.value, /\b(?:var|url)\s*\(/iu,
          `★${where} 的「${d.prop}」用了 var/url——文字（或文字圖）從守衛看不到的地方進畫面`);
        continue;
      }
      if (d.prop !== 'content') continue;   // 其他屬性的字串（字型名、custom property 的字型堆疊）
                                            // 不會渲染成使用者看得到的話——content 的值形狀在下面
                                            // 白名單化之後，var() 進不了 content，那些字串也就到不了畫面
      for (const text of d.strings) {
        assert.doesNotMatch(text, /[\p{L}\p{N}]/u,
          `★${where} 的 content 帶著文字「${text}」——對使用者說話的字必須住在 HTML（任何語言、含數字都算）`);
      }
      // 值形狀白名單：只准 字串／attr(data-label)／none／normal。var()、counter()、url()…一律紅——
      // 每一個都是「文字從守衛看不到的地方進畫面」的通道，與其逐一列黑名單不如關門。
      // ⚠️ attr() **不是**全面放行（r14 阻擋）：我原本的理由「值來自 HTML、守衛看得到」是錯的——
      //    balanceCellText 剝標籤時把屬性值一起剝掉了，塞進 data-* 屬性的假話守衛根本看不到。
      //    唯一合法用途＝手機版欄位標籤 attr(data-label)，而 data-label 的值被
      //    bank-accounts-forest-ui 的欄名 deepEqual 釘死（『帳戶末四碼／幣別／餘額』），
      //    改值＝那題紅。其他任何 attr(＝從守衛盲區搬文字上畫面。
      // ⚠️ r15 阻擋：只驗 attr 的**名字**不夠——把 data-label 掛到 <small> 自己身上、
      //    再用 .bank-balance-asof::after { content: attr(data-label) } 一樣搬字上畫面。
      //    白名單＝「名字＋selector」一起綁：唯一合法的就是手機欄位標籤那一條規則。
      const MOBILE_LABEL_SELECTOR = '.bank-account-table td[data-label]::before';
      for (const a of d.value.matchAll(/attr\s*\(([^)]*)\)/giu)) {
        assert.ok(a[1].trim().toLowerCase() === 'data-label'
            && d.selector.replace(/\s+/gu, ' ') === MOBILE_LABEL_SELECTOR,
          `★${where} 的「${d.selector}」用了 attr(${a[1].trim()})——屬性值在守衛的盲區`
          + `（剝標籤時連值一起剝掉）。唯一合法的是 ${MOBILE_LABEL_SELECTOR} 的 attr(data-label)`);
      }
      const residue = d.value
        .replace(/"[^"]*"|'[^']*'/gu, ' ')
        .replace(/attr\s*\([^)]*\)/giu, ' ')
        .replace(/\b(?:none|normal)\b/giu, ' ')
        .trim();
      assert.equal(residue, '',
        `★${where} 的 content 出現「${residue}」——content 只准字串／attr()／none／normal，`
        + 'var、counter、url 這些都是守衛看不到的文字來源');
    }
  };
  const index = read('public/index.html');
  // ⚠️ HTML 的標籤與屬性名不分大小寫（r13 阻擋②）：<LINK REL="STYLESHEET"> 一樣合法，
  //    只認小寫＝等價改寫就讓整份樣式表逃出射程（fail-open）。
  const hrefs = [...index.matchAll(/<link\b([^>]*)>/giu)]
    .filter((m) => attrOf(m[1], 'rel').toLowerCase().split(/\s+/u).includes('stylesheet'))
    .map((m) => attrOf(m[1], 'href'));
  // ⚠️ r22 阻擋：<base href="https://…"> 一行就把下面所有「合法相對路徑」重定向到外部網域
  //    ——相對路徑白名單整個失效。現況零使用，一律禁止。
  assert.doesNotMatch(index, /<base\b/iu,
    '★index.html 出現 <base>——它能把所有相對路徑的樣式表重定向到外部來源，相對路徑白名單就白做了');
  // ⚠️ r21 阻擋：上一版把 http(s) 的 href **默默排除**＝fail-open——掛一條外部 <link>，
  //    整份假話 CSS 就在守衛射程外。與禁 @import 同理：**掃描讀不到的樣式表不是放過、是禁止**。
  //    href 只准單純的本地相對路徑（repo 裡讀得到＝掃得到）；http(s)／協定相對 //／data: 全紅。
  for (const href of hrefs) {
    assert.match(href, /^[\w-]+(?:\/[\w.-]+)*\.css$/u,
      `★index.html 掛了掃描讀不到的樣式表「${href}」——外部或非單純相對路徑＝守衛射程外，一律 fail-closed`);
  }
  assert.ok(hrefs.length >= 5, `index.html 應該掛著多份樣式表（實際 ${hrefs.length}）——抓不到＝這題在驗空氣`);
  for (const href of hrefs) scanCss(read(`public/${href}`), href);
  for (const style of index.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/giu)) {
    scanCss(style[1], 'index.html 行內 <style>');
  }
  // ⚠️ CSS 不只住在 .css 檔（r13 阻擋①）：列印預覽（openPrintWindow）是 JS 生的 HTML，
  //    樣式在 app.js 的 PRINT_SHELL_CSS 與各報表的 extraCss 樣板字串裡——那個視窗根本
  //    不載 index.html 的樣式表，塞在這裡的 content 前面的掃描全部看不到。
  //    收集方式＝命名慣例（變數名含 css，不分大小寫）；PRINT_SHELL_CSS 另設錨點斷言，
  //    改名或搬家會當場紅、逼人回來更新收集規則，而不是靜靜漏掃。
  const jsFiles = ['public/app.js',
    ...readdirSync(join(ROOT, 'public/modules')).filter((f) => f.endsWith('.js')).map((f) => `public/modules/${f}`)];
  let cssLiterals = 0, sawPrintShell = false;
  for (const jf of jsFiles) {
    const js = read(jf);
    for (const m of js.matchAll(/(?:const|let|var)\s+(\w*css\w*)\s*=\s*`([\s\S]*?)`/giu)) {
      cssLiterals++;
      if (m[1] === 'PRINT_SHELL_CSS') sawPrintShell = true;
      scanCss(m[2], `${jf} 的 ${m[1]} 樣板`);
    }
  }
  assert.ok(sawPrintShell, 'app.js 的 PRINT_SHELL_CSS 收集不到了——改名或搬家請同步更新這裡的收集規則');
  // ⚠️ r17 阻擋①：行內 style 屬性是另一條畫字路——<small style="display:list-item;
  //    list-style-type:'假話'">，字直接顯示、上面的樣式表掃描全部管不到。與其去解析
  //    每一個 style 屬性（模板插值讓它解析不完整），不如整類關門：**JS 與 HTML 一律
  //    不准出現 list-style／listStyle**（樣式表裡的由上面的解析器管；現況 JS/HTML 零使用）。
  //    日後真的需要行內清單樣式＝這題紅、來人工審一次。
  // style 屬性（行內樣式）同樣不准載圖——抽取器對模板插值的巢狀引號解析不完整（誠實劃界），
  //    但字面寫在 style 屬性裡的圖片函式一定抓得到。
  for (const jf of ['public/index.html', ...jsFiles]) {
    const src = read(jf);
    for (const m of src.matchAll(/(?:^|\s)style\s*=\s*(?:"([^"]*)"|'([^']*)')/giu)) {
      const val = m[1] ?? m[2];
      // ⚠️ r20：這組禁令必須與樣式表那組**同一份四函式集合**——上一版漏抄了 image()，
      //    兩組清單不一致＝行內路徑獨漏一個函式。
      assert.doesNotMatch(val, /\burl\s*\(|image-set\s*\(|cross-fade\s*\(|\bimage\s*\(/iu,
        `★${jf} 的行內 style 載了圖（「${val.slice(0, 60)}」）——寫著字的圖＝守衛看不到的字`);
    }
  }
  for (const jf of ['public/index.html', ...jsFiles]) {
    assert.doesNotMatch(read(jf), /list-?style/iu,
      `★${jf} 出現 list-style／listStyle——行內清單符號能把任意字串畫上畫面`
      + '（style 屬性、el.style 都一樣），這一類只准住在樣式表裡給解析器審');
  }
  assert.ok(cssLiterals >= 3, `JS 裡的 CSS 樣板應該至少三份（PRINT_SHELL_CSS＋兩份報表 extraCss，實際 ${cssLiterals}）`);
});
