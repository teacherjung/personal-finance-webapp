// @ts-check
// 帳戶型別與負債判準：**前端的單一真相**（純資料＋純函式，不碰 DOM／API，所以考題可以直接 import 跑行為級斷言）。
//
// 為什麼要有這一檔（#409 r8，Codex 用兩條實測繞法逼出來的）：
// ① `public/modules/assets.js` 原本自己寫死一份負債判準
//    `['mortgage','loan','liability'].includes(x.type) || Number(x.balance) < 0`——
//    **它現在就已經少了 `creditcard`**：同一筆信用卡帳戶在 `lib/derive.js`（淨資產）與
//    `fxExposure`（幣別曝險）都算負債，資產頁卻畫成藍標籤、餘額不標紅。
//    把它再改成 `['loan']`（連房貸都不算負債）全套 1501 題照樣全綠＝**零考題**看著這份判準。
// ② 帳戶表單的型別選項原本手抄七個，而 `lib/schema.js` 的 `FIELD_SCHEMA.accounts.type` 枚舉有
//    九個合法值——`liability` 與 `creditcard` 存得進去卻**選不到**。當時 `public/app.js` 的下拉
//    只在值完全相同時才加 `selected`、送出時讀 `select.value`，沒有 option 命中時瀏覽器選第一個
//    （`cash`）⇒ 在資產頁打開這種帳戶、只改個名字按儲存，就靜靜 PUT `type:'cash'`：
//    50 萬負債變成 50 萬資產、淨資產一次跳 100 萬。這是活著的病，不是假設。
//    ⚠️ **「靜靜換成第一項」那個機制已於 #409 修掉**（`public/modules/form-options.js`：現值不在選項裡
//    就保留它並標 selected）。本檔仍必須涵蓋每一個合法型別——保留只擋住「值被改掉」，
//    使用者仍然選不到、而且下拉裡看到的是原始代碼而不是中文標籤。
//
// ⇒ 兩者都改成從**同一份 `LIABILITY_TYPES`** 長出來：表單選項與資產頁的紅字判準不再是複本。
//    新增一個負債型別**還要改的地方**（刻意逐一列名、不寫「共幾處」——這一族的數字已經漂過兩次：
//    「兩處」→ r5 改成「三處」→ r8 實測發現還有第四第五份）：
//      ・本檔的 `LIABILITY_TYPES`
//      ・`lib/derive.js` 的同名複本（前端不能 import `lib/`，所以後端那份仍是刻意的複本）
//      ・`lib/schema.js` 的 `FIELD_SCHEMA.accounts.type` 枚舉（寫入牆；漏改＝算得出負債卻存不進去）
//    「是不是還有第六份藏在別的檔案」不靠人記：`test/exposure-sync-integrity.test.js` 有一題
//    全站掃描，只准上面三個檔案出現這些型別字串（該題自己寫了擋不住什麼）。

import { ASSET_CLASSES } from './theme.js';

/**
 * 負債型帳戶白名單（前端）。與 `lib/derive.js` 的同名複本是刻意同步點——
 * 兩份走散＝淨資產與幣別曝險方向相反而沒有紅燈（考題：`test/exposure-sync-integrity.test.js`）。
 */
export const LIABILITY_TYPES = new Set(['loan', 'liability', 'mortgage', 'creditcard']);

/**
 * 負債型別的中文標籤；**鍵集合必須與 `LIABILITY_TYPES` 精確相等**（考題釘住），
 * 而且這個物件的**鍵順序＝下拉裡負債選項的顯示順序**。
 * 漏寫標籤不會讓使用者選不到（`accountTypeOptions()` 會退回 `型別（負債）` 的通用標籤），
 * 所以那是體感問題、不是資料問題——考題釘的是「有沒有人幫新型別寫中文」。
 * @type {Record<string, string>}
 */
export const LIABILITY_TYPE_LABELS = {
  mortgage: '房貸（負債）',
  loan: '其他貸款（負債）',
  creditcard: '信用卡未繳餘額（負債）',
  liability: '其他負債',
};

/** 非負債的帳戶型別選項（順序＝下拉顯示順序）。 */
export const ASSET_TYPES = [
  { value: 'cash', label: '現金 / 存款' },
  { value: 'investment', label: '證券 / 投資' },
  { value: 'property', label: '房產 / 財產' },
  { value: 'insurance-cv', label: '保單現值' },
  { value: 'other', label: '其他資產' },
];

/** 負債選項的顯示順序：標籤表列到的照它的順序，沒列到的排在最後。 @param {string} t */
const liabilityOrder = (t) => {
  const i = Object.keys(LIABILITY_TYPE_LABELS).indexOf(t);
  return i < 0 ? Object.keys(LIABILITY_TYPE_LABELS).length : i;
};

/**
 * 帳戶表單的型別下拉選項＝資產型別 ＋ **每一個** `LIABILITY_TYPES` 成員。
 * ⚠️ 刻意做成**函式**而不是模組層常數：這樣它讀的一定是「當下那個 Set」，
 *    考題的動態探針（往 Set 塞一個型別、要求選項立刻長出來）才證明得了
 *    「選項是從那份白名單長出來的，不是另一份手抄複本」。
 * @returns {{value: string, label: string}[]}
 */
export function accountTypeOptions() {
  const liabilities = [...LIABILITY_TYPES]
    .sort((a, b) => liabilityOrder(a) - liabilityOrder(b))
    .map(value => ({ value, label: LIABILITY_TYPE_LABELS[value] || `${value}（負債）` }));
  return [...ASSET_TYPES, ...liabilities];
}

/**
 * 這個帳戶算不算負債（資產頁的橘標籤與紅字判準）。
 * 口徑與 `lib/derive.js` 的 `computeAssets` 一致：**型別在白名單，或餘額是負的**
 *（負債型帳戶填正數是允許的資料形狀，兩邊都兜住）。
 * @param {{type?: string, balance?: any}} x
 */
export const isLiabilityAccount = (x) => LIABILITY_TYPES.has(x?.type || '') || Number(x?.balance) < 0;

/**
 * 資產類別寫成文字。不用 `lib/derive.js` 的 textOf：手改過的備份存成清單（['房產']）或數字 0 的，寫得成文字，歸類不可以因此換地方；
 * 一轉字串就拋錯的才用 blank 代替。 @template {string|null} B @param {unknown} v @param {B} blank @returns {string|B}
 */
export const classText = (v, blank) => { try { return String(v); } catch { return blank; } };

const KNOWN = new Set(ASSET_CLASSES.map(([name]) => String(name)));
/** 使用者自己打的字；沒填、空字串、只有空白的都是空的。 @param {unknown} own */
export const ownText = (own) => { const text = own ? classText(own, '') : ''; return text.trim() ? text : ''; };

/**
 * 這個帳戶算在哪一類資產。總覽、現金餘額、可支應生活、資產配置頁、配置提醒，還有投資組合頁的現金與黃金，都問這一份：同一筆錢在兩個地方算成兩種東西，數字就對不起來。
 * 寫的是固定五類之一就照它，前後多打的空白不算。只有房產寫成現金的還是房產：存款改登記成房產時，類別不一定跟著換，房子不是能花的錢。其他的字看種類：房產算房產；字裡有「黃金」的（黃金存摺）算黃金，不可以因為多打兩個字
 * 就變成能花的錢，房產先判是因為地名也會有這兩個字；存款算現金，別的資產照他打的字，沒打就算「其他」。連種類都沒有的當存款。
 * 要在加總之前問：加總之後，使用者自己打的字跟沒填的就分不出來了。
 * 改了這裡或 allocationClass() 的分法，lib/services/insights.js 的 CLASS_RULE 要加一：洞察的書籤拿類別的名字認「偏離目標」那幾則。
 * 放在前端這一側，是因為 `lib/` 讀得到 `public/`、反過來不行。
 * @param {{ class?: unknown, type?: unknown }} account @returns {string}
 */
export function accountClass({ class: own, type }) {
  const text = ownText(own), name = text.trim(), house = type === 'property';
  if (KNOWN.has(name) && !(house && name === '現金')) return name;
  if (house) return '房產';
  if (name.includes('黃金')) return '黃金';
  return !type || type === 'cash' ? '現金' : text || '其他';
}

/** 每一類的目標；帳本裡可能有兩筆同名的（以前的視窗不擋，手改過的備份也會有），以後面那筆為準。 @param {{ class?: unknown, targetPct?: unknown }[]|undefined} targets @returns {Map<string, number>} */
export const aimsOf = (targets) => new Map((targets || []).map(each => [classText(each.class, ''), Number(each.targetPct || 0)]));
/** 有設目標的類別名稱。 @param {{ class?: unknown, targetPct?: unknown }[]|undefined} targets @returns {Set<string>} */
export const aimedClasses = (targets) => new Set([...aimsOf(targets)].filter(([, pct]) => pct > 0).map(([name]) => name));
/**
 * 資產配置頁與配置提醒的分法：自己打的字有設目標，就自成一類，才比得出差多少；沒設的、打的就是五類之一的，照 accountClass()。
 * 不把目標併進五類：那是他自己訂的，改了他也看不到是誰改的。先比原字、再比去掉前後空白的：設定目標那個視窗存新名稱時會去掉空白。
 * 手改過的備份把類別存成空的清單時，字是空的、目標也對得上，所以比原字時不挑空的。
 * @param {{ class?: unknown, type?: unknown }} account @param {Set<string>} aimed aimedClasses() 給的 @returns {string}
 */
export function allocationClass(account, aimed) {
  const own = account.class ? classText(account.class, null) : null, name = own?.trim();
  if (own !== null && !KNOWN.has(own) && aimed.has(own)) return own;
  return name && !KNOWN.has(name) && aimed.has(name) ? name : accountClass(account);
}

/**
 * 帳戶表單的幣別下拉選項。**必須與 `lib/schema.js` 的 `CURRENCIES` 精確相等**（考題釘住）：
 * 枚舉有、這裡沒有的幣別根本選不到（只能靠改資料庫設上去）。
 *（#409 之前更糟：那種帳戶一被打開儲存就靜靜變成第一個選項 `TWD`、之後每次換算都用錯匯率
 *  ——機制同檔頭②，那一半現在由 `form-options.js` 擋住了。⚠️ 幣別清單是**純字串陣列**，
 *  撐住這句話的是 `test/form-options.test.js` 的「純字串選項也要保留現值」那題：#409 自審實測過，
 *  只讓字串選項那一型退回舊行為，其餘考題照樣全綠——所以那一題不是裝飾，是這句話的唯一保證。）
 */
export const ACCOUNT_CURRENCIES = ['TWD', 'USD', 'GBP', 'JPY'];

/**
 * 餘額旁邊那一行小字：**這個餘額最後一次是哪一天、從哪裡更新的**。三種來源同一個格式（William 2026-12-17）：
 * 由「對帳單」更新（帳單算到的那天）／由「手動」更新（表單存檔那天）／由「IB同步」更新（同步真的寫了這個帳戶餘額的那天）。
 *
 * ⚠️ 文案為什麼不是「餘額截至 X 日」——那會說謊。`balanceAsOf` 由服務層寫（非 CRUD 白名單）：
 * 對帳單匯入寫帳單的參考日、帳戶表單新建或改了餘額寫當天（`lib/services/manual-balance.js`，`balanceSource: 'manual'`）、
 * IB 同步只在報表決定了那個現金帳戶的餘額時寫當天（`lib/services/ib-sync.js`，`balanceSource: 'ib'`）。
 * 日期之後錢照樣會進出，所以它能誠實宣稱的只有「最後一次更新是哪天、從哪裡來」，不是「餘額現在正確到哪天」。
 * 兩者的差別由頁面上的說明窗補完（assets.js 的 `openBalanceAsOfInfo`）。
 *
 * 日期先驗過再顯示。⚠️ **這不是在補一個活著的洞**：寫入端 `lib/schema.js` 的 `'date'` 已經用
 * `isRealDate` 擋掉假日曆（實測 `save()` 對 `2026-02-30` 直接丟例外），`null`／`''` 也會被矯正成 `''`。
 * 這裡再驗一次的理由只有一個——**顯示層不該相信自己的輸入**：資料庫檔被手動改過、
 * 或日後有人寫出繞過 `save()` 的路徑時，壞掉的方式應該是「這格看起來沒日期」，
 * 而不是把 `2026-13-45` 原樣印在使用者的餘額旁邊、讓他當成真的。
 *
 * ⚠️ **IB 現金帳戶（`ibCashCur`）不拿 `settings.ib.lastSync`**（#454 r1 阻擋①）：那是每次同步結束都寫的，
 * 現金報表缺失／不完整／幣別不支援時餘額刻意沿用舊值、它卻照樣前進——拿它寫「由 IB 同步更新」
 * 就是拿沒動過的舊餘額冒充當天的數字。所以 IB 列只讀帳戶自己的 `balanceAsOf`：
 * 'ib' 講 IB 同步、'manual' 講手動（表單改過的數字比上次同步新，講成同步來的就錯了；#454 r2）；
 * 沒有日期或來源不是這兩種（這個欄位寫入以前同步的、從沒同步過的、seed 的預設）只講身分、不編日期。
 * 反過來，不是 IB 帳戶卻標著 'ib' 也不講 IB 同步：是不是 IB 現金帳戶只看 `ibCashCur`。
 * 「沒拿到現金報表，日期不動」由 `test/ib-cash-freshness.test.js` 用真的 `syncIb` 釘住。
 *
 * @param {{balanceAsOf?: any, balanceSource?: any, ibCashCur?: any}} [acc]
 * @returns {{has: boolean, date: string, text: string, source: 'statement'|'manual'|'ib'|'none'}}
 */
export function balanceAsOfNote(acc) {
  const raw = acc && typeof acc.balanceAsOf === 'string' ? acc.balanceAsOf : '';
  // 過真實日曆：`2026-02-30` 格式對、日子不存在——回填後再讀出來對得上才算數。
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    && !Number.isNaN(Date.parse(`${raw}T00:00:00Z`))
    && new Date(`${raw}T00:00:00Z`).toISOString().slice(0, 10) === raw;
  const src = acc?.balanceSource;
  if (ok && src === 'manual') return { has: true, date: raw, source: 'manual', text: `由「手動」更新（${raw}）` };
  if (acc && acc.ibCashCur) {
    return ok && src === 'ib'
      ? { has: true, date: raw, source: 'ib', text: `由「IB同步」更新（${raw}）` }
      : { has: false, date: '', source: 'ib', text: 'IB 現金帳戶（尚無更新日期）' };
  }
  return ok && src !== 'ib'
    ? { has: true, date: raw, source: 'statement', text: `由「對帳單」更新（${raw}）` }
    : { has: false, date: '', source: 'none', text: '未由對帳單更新過' };
}
