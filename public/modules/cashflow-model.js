// @ts-check
import { DEBIT_CARD_SUMMARIES, isOneOff, paysCardBill } from './categories.js';
import { asText, nameOrBlank } from './html-escape.js';
import { FILL_GOOD, SPEND_COLORS, SPEND_REST } from './theme.js';
import { birthText } from './recipe-birth-text.js';   // 規則卡出生結果的白話句（後端只給代碼；2026-08-19）

/**
 * 銀行收支頁的月份摘要。呼叫端先用 isCardTx 排除信用卡帳本；
 * 內轉欄只計轉出，收入／支出與結餘仍排除所有內轉；標成「一次性」的也不算，另外放在 oneOff。
 * @param {any[]} transactions
 * @param {string} month
 * @param {{label:string,role?:'out'|'in'|'settle'}[]} [transferSubcategories]
 */
export function cashflowMonthSummary(transactions, month, transferSubcategories = []) {
  const monthRows = (Array.isArray(transactions) ? transactions : [])
    .filter(t => t?.date?.slice(0, 7) === month);
  const sum = (/** @type {string} */ type, /** @type {boolean} */ oneOff) => monthRows
    .filter(t => t.type === type && isOneOff(t) === oneOff)
    .reduce((total, t) => total + Number(t.amount || 0), 0);
  const income = sum('income', false), expense = sum('expense', false);
  const oneOff = { count: monthRows.filter(isOneOff).length, net: sum('income', true) - sum('expense', true) };
  const transfer = transferOutTotal(monthRows, transferSubcategories);
  const dailyCount = monthRows.filter(t => cashflowInScope(t, 'daily')).length;
  return { monthRows, income, expense, transfer, net: income - expense, oneOff, dailyCount };
}

/** 內轉只加總確認是轉出的那幾筆（William 2026-10-02 裁示）。 @param {any[]} rows @param {{label:string,role?:'out'|'in'|'settle'}[]} [subs] */
export function transferOutTotal(rows, subs = []) {
  return rows.filter(t => t?.type === 'transfer' && isTransferOut(t, subs))
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);
}

/** 明細的範圍，依參考包的順序。「日常」＝收入與支出、扣掉一次性；內轉與一次性都不算在日常裡。 */
export const CASHFLOW_SCOPES = /** @type {const} */ ([
  ['daily', '日常收支'], ['income', '日常收入'], ['expense', '日常支出'], ['transfer', '內轉'], ['once', '一次性收支'], ['all', '全部交易'],
]);

/** @param {any} t @param {string} scope */
export function cashflowInScope(t, scope) {
  const plain = !isOneOff(t);
  if (scope === 'income') return t?.type === 'income' && plain;
  if (scope === 'expense') return t?.type === 'expense' && plain;
  if (scope === 'transfer') return t?.type === 'transfer';
  if (scope === 'once') return isOneOff(t);
  if (scope === 'all') return true;
  return (t?.type === 'income' || t?.type === 'expense') && plain;
}

/**
 * 主卡左邊那一行小字。比例最後才四捨五入；收入確實比較少卻進位成 100% 時寫「逾 99%」，有收入卻進位成 0% 時寫「不到 1%」。
 * @param {{dailyCount:number, income:number, expense:number, net:number}} summary @param {(n:number) => string} money 元的格式器（含「元」）由呼叫端給：本檔不 import app.js
 */
export function cashflowCoverageText({ dailyCount, income, expense, net }, money) {
  if (!dailyCount) return '尚無日常收支';
  if (!(expense > 0)) return '沒有日常支出';
  if (income === expense) return '收支平衡';
  if (income > expense) return `結餘 ${money(net)}`;
  const rate = Math.round(income / expense * 100);
  return `收入可支應 ${rate >= 100 ? '逾 99%' : rate === 0 && income > 0 ? '不到 1%' : `${rate}%`} 的支出`;
}

/** 帳戶選單的值：空字串＝全部帳戶，其餘加前綴，帳戶名剛好叫什麼都不會跟「全部」撞在一起。 @param {unknown} name */
export const cashflowAccountKey = (name) => `a:${nameOrBlank(name)}`;

/** 這個月出現過的帳戶，照名稱排；沒有填帳戶的排最後。 @param {any[]} rows @returns {{value:string, label:string}[]} */
export function cashflowAccountChoices(rows) {
  const names = [...new Set(rows.map(t => nameOrBlank(t?.account)))];
  const named = names.filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh-Hant-TW'));
  return [...named.map(name => ({ value: cashflowAccountKey(name), label: name })),
    ...(names.includes('') ? [{ value: cashflowAccountKey(''), label: '（不指定）' }] : [])];
}

/**
 * 明細先篩選（範圍、帳戶、關鍵字），之後才算筆數、小計、排序與分頁。
 * 關鍵字比對畫面上看得到的字：摘要、備註、分類、子分類、帳戶與日期（2026-11-30 與 11/30 兩種寫法）。
 * @param {any[]} rows @param {{scope:string, account:string, query:string}} filter
 */
export function cashflowLedgerRows(rows, { scope, account, query }) {
  const q = String(query || '').trim().toLowerCase();
  return rows.filter(t => {
    if (!cashflowInScope(t, scope)) return false;
    if (account && cashflowAccountKey(t?.account) !== account) return false;
    if (!q) return true;
    const { summary, note } = cashflowDescriptionLines(t);
    return [summary, note, ...cashflowCategory(t), nameOrBlank(t?.account), t?.date, cashflowDateLabel(t?.date)]
      .map(part => (typeof part === 'string' ? part : '')).join('\n').toLowerCase().includes(q);
  });
}

/**
 * 篩選後那一段的合計：內轉只計轉出（同月摘要），其餘照收入加、支出減；「全部交易」不含內轉。
 * @param {any[]} rows 已篩選 @param {string} scope @param {{label:string,role?:'out'|'in'|'settle'}[]} [subs]
 * @returns {{label:string, amount:number, signed:boolean}}
 */
export function cashflowSubtotal(rows, scope, subs = []) {
  if (scope === 'transfer') return { label: '內轉合計（只計轉出）', amount: transferOutTotal(rows, subs), signed: false };
  const net = rows.reduce((sum, t) => sum + (t?.type === 'income' ? Number(t.amount || 0) : t?.type === 'expense' ? -Number(t.amount || 0) : 0), 0);
  const label = { income: '收入合計', expense: '支出合計', once: '一次性淨額', all: '收支淨額（含一次性，不含內轉）' }[scope] || '篩選後淨額';
  return { label, amount: net, signed: true };
}

/** 每頁幾筆：比參考包的原型多，因為正式帳本一個月常有幾十筆。 */
export const CASHFLOW_PAGE_SIZE = 10;

/** 頁碼超出範圍就拉回來（刪掉最後一頁唯一一筆時）。 @param {number} count @param {number} page @param {number} [size] */
export function cashflowPage(count, page, size = CASHFLOW_PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(count / size));
  const at = Math.min(Math.max(0, Math.floor(Number(page) || 0)), pages - 1);
  return { page: at, pages, start: at * size, end: Math.min(count, (at + 1) * size) };
}

/** 帳單在銀行那一筆印的方向和金額，存在去重鍵（`bankRef`）裡，他在畫面上改不到。沒有的是空的。 @param {any} t @returns {string[]} */
const printedMove = (t) => {
  const parts = asText(t?.bankRef).split('|');
  return parts[0] === 'bank' ? parts.slice(3, 5) : parts[0] === 'bank2' ? parts.slice(4, 6) : [];
};

/** 原始方向比可編輯的子分類可靠；缺方向時才退回內轉子分類角色。 @param {any} t @param {{label:string,role?:'out'|'in'|'settle'}[]} subs */
function isTransferOut(t, subs) {
  if (t.dir === 'out' || t.dir === 'in') return t.dir === 'out';
  const [refDir] = printedMove(t);
  if (refDir === 'out' || refDir === 'in') return refDir === 'out';
  const sub = String(t.subcategory || '');
  if (sub === '內轉出') return true;
  if (!sub || sub === '內轉入' || sub === '交割') return false;
  return subs.some(x => x?.label === sub && x.role === 'out');
}

/**
 * 把月份鍵轉成頁面標題；壞值不硬猜月份。
 * @param {string} month
 */
export function cashflowPeriodLabel(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  const monthNumber = Number(match?.[2]);
  if (!match || monthNumber < 1 || monthNumber > 12) return '所選月份';
  return `${match[1]} 年 ${monthNumber} 月`;
}

/** 收支明細只顯示月／日；壞值原樣保留，避免把資料問題藏起來。 @param {unknown} date */
export function cashflowDateLabel(date) {
  const raw = String(date || '');
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const month = Number(match?.[2]);
  const day = Number(match?.[3]);
  if (!match || month < 1 || month > 12 || day < 1 || day > 31) return raw || '—';
  return `${month}/${day}`;
}

/**
 * 收支明細與編輯流程共用的兩行文字讀法，不改寫交易。
 * 新匯入列預設使用帳單原文；摘要與備註各有獨立的使用者版本。
 * 沒有完整原文的舊列才退讀共用的舊 note；信用卡帳本另有自己的用途。
 * @param {any} transaction
 * @returns {{summary: string, note: string}}
 */
export function cashflowDescriptionLines(transaction) {
  const hasBankText = typeof transaction?.bankSummary === 'string' && typeof transaction?.bankNote === 'string';
  return {
    summary: typeof transaction?.summary === 'string' ? transaction.summary
      : hasBankText ? transaction.bankSummary : (typeof transaction?.note === 'string' ? transaction.note : ''),
    note: typeof transaction?.remark === 'string' ? transaction.remark : (hasBankText ? transaction.bankNote : ''),
  };
}

/** 批次替換以帳單原文為準；舊列／手動列沒有原文時才用目前顯示文字。 @param {any} transaction @param {'summary'|'remark'} part */
export function cashflowTextKey(transaction, part) {
  const hasBankText = typeof transaction?.bankSummary === 'string' && typeof transaction?.bankNote === 'string';
  if (hasBankText) return part === 'summary' ? transaction.bankSummary : transaction.bankNote;
  const lines = cashflowDescriptionLines(transaction);
  return part === 'summary' ? lines.summary : lines.note;
}

// ---- 上傳銀行對帳單：密碼欄的告知文案（依模式分流）----
//
// 為什麼要分兩句（#437 r2 審查者抓到的 main 既有問題）：預覽與套用都是把 PDF 與密碼
// POST 給 app 伺服器（cashflow.js openBankUpload）。LOCAL 那台伺服器就是使用者這台電腦，
// 「只在這台電腦」成立；HOSTED 卻是營運方的遠端伺服器——舊文案「不會上傳」在那裡是
// **反方向誤導**（與 backup-export.js 的匯出告知同族病：講錯方向比不講更糟）。
// 伺服器端對密碼的規矩：解析當下只在記憶體使用；**預設用完即丟，只有使用者勾「記住」才持久化**
//（P0.5，使用者 2026-08-11 拍板；完整規矩見收支契約「匯入密碼池」節）。#438 埋的「不會儲存」絆線在此兌現——
// 句子改講真話：勾「記住」才儲存（LOCAL 存這台電腦／HOSTED 加密存雲端）、不勾＝只用這一次。
export const BANK_PW_NOTICE_LOCAL = '對帳單密碼（只在這台電腦解密，不會傳上網路；「記住這組密碼」選「是」才會儲存在這台電腦，下次自動嘗試）';
export const BANK_PW_NOTICE_HOSTED = '對帳單密碼（會跟 PDF 一起上傳到雲端伺服器解密；「記住這組密碼」選「是」會加密儲存在雲端，下次自動嘗試）';
/** 「記住這組密碼」勾選的標籤（**預設不勾**＝使用者拍板；密碼窗文案單一住所＝本檔）。 */
export const REMEMBER_PW_LABEL = '記住這組密碼（下次匯入自動嘗試；可到設定頁清除）';

// 上傳窗的文案（William 2026-08-12 逐點裁示）：
// ①欄位名不寫死銀行（原文「對帳單 PDF（台新綜合對帳單）」已過期）
// ②**不提台新**——未來內建讀取能力不會只有一家，點名反而會再過期一次
// ③說明**預設收起來**（想知道的人自己點開）：完整的說明在**設定頁的 AI 鑰匙卡**與同意窗
//   （後者只在 aiAskBeforeSend 打開時出現——2026-08-13 起預設不問、直接送），這裡只是預告，不必占畫面
// ④內容照 William 的版本，但**糾正兩處與事實不符**：
//   ・送出去的**不是 PDF 檔本身**，是伺服器在記憶體裡抽出來的**文字**（原檔不出去、也不落地）
//   ・送出的時機講清楚：**只有內建範本認不得版面時**才會送；預設直接送（2026-08-13 拍板，
//     設定頁的 aiAskBeforeSend 打開＝每次先問、按同意才送）。
export const BANK_UPLOAD_FILE_LABEL = '對帳單 PDF';
// 送出鈕：這個窗按下去是「上傳並預覽」，不是存檔——寫「儲存」會讓人以為當場寫進帳本了。
/** 預覽窗確認鈕的字。⚠️ **讀不到現值參考日時不可再寫「更新餘額」**（r1#3）：那次不會更新餘額，
 * 鈕上卻寫著要更新＝按下去做的事跟鈕上寫的不一樣。這是這條線一路在修的同一種病。
 * @param {boolean} balancesSkipped @param {boolean} [noAccounts] 這次**不會動任何帳戶餘額**（沒有 update/create/mature-zero 列——含「全部歧義停手」：Grok #494 掃 G3，ambiguous 列讓 rows 非空、舊判準 !rows.length 會讓鈕謊稱要更新餘額） */
export function bankApplyLabel(balancesSkipped, noAccounts) {
  // ⚠️ 兩種「這次不會更新餘額」都要改口（Codex #492 r1#2）：①讀不到現值參考日（balancesSkipped）
  //    ②這份帳單沒有可更新的帳戶（簽帳金融卡明細只印末四碼那條路）。漏掉②＝同一個畫面上面寫
  //    「只匯入交易明細」、鈕上卻寫「更新餘額＋匯入交易」，自相矛盾。
  return (balancesSkipped || noAccounts) ? '確認：只匯入交易（這次不更新餘額）' : '確認：更新餘額＋匯入交易';
}

/** 簽帳金融卡明細（Stage 5b）：預覽窗的一句白話——這份帳單的「刷卡消費明細」會記到哪張卡、幾筆、哪些不記、
 * 為什麼消費分析裡這幾筆只算卡片那一份。沒有 A 區（綜合對帳單）＝空字串、不畫；A 區讀不出來＝講原因、講「只記了帳戶明細」。
 * @param {{cards?:{name:string, exists:boolean}[], count?:number, duplicate?:number, notRecorded?:{unmatched?:number, unreadable?:number, cashflowCategorized?:number}, error?:string}|null|undefined} cl */
export function bankCardLedgerNote(cl) {
  if (cl?.error) return `這份帳單的「刷卡消費明細」這次讀不出來（${cl.error}），所以只記了帳戶明細——刷卡扣款照常分類。`;
  const cards = Array.isArray(cl?.cards) ? cl.cards : [];
  const count = Number(cl?.count) || 0;
  const nr = cl?.notRecorded || {};
  const skipped = [];
  if (Number(nr.cashflowCategorized) > 0) skipped.push(`${nr.cashflowCategorized} 筆帳戶那邊之前已經記過、帶著分類（例如匯過同期的綜合對帳單），這次不記到卡片`);
  if (Number(nr.unmatched) > 0) skipped.push(`${nr.unmatched} 筆對不上帳戶明細裡的刷卡扣款，這次不記到卡片`);
  if (Number(nr.unreadable) > 0) skipped.push(`${nr.unreadable} 筆店名或金額沒讀完整，這次不記到卡片`);
  if (!cards.length || !count) {
    return skipped.length ? `這份帳單的「刷卡消費明細」這次沒有記到卡片：${skipped.join('；')}。帳戶那邊的刷卡扣款照常分類。` : '';
  }
  const dup = Number(cl?.duplicate) || 0;
  const names = cards.map((c) => `「${c.name}」${c.exists ? '' : '（會新建這張卡）'}`).join('、');
  const fresh = count - dup;
  return `另外，這份帳單的「刷卡消費明細」${count} 筆會記到卡片 ${names} 的消費帳本`
    + `${dup ? `（其中 ${dup} 筆之前記過、這次不重複）` : ''}`
    + `${fresh ? '' : '——全部都記過了，這次不會再記'}`
    + `${skipped.length ? `；另有 ${skipped.join('；')}` : ''}`
    + '。記到卡片的那幾筆，帳戶那邊對應的刷卡扣款只記錢的流向、不分類——所以消費分析裡這幾筆只算卡片那一份。';
}

/** 銀行匯入紀錄裡一批的「筆數」格與刪除確認文字——金融卡帳單那一批連帶記了卡片消費明細（cardCount），刪除會
 * 兩本帳一起拿掉，筆數與確認句都要把兩邊講出來（只講現金流那邊＝確認 3 筆、實際刪 5 筆；Codex #503 r3#1）。
 * @param {{count:number, cardCount?:number, minDate?:string, maxDate?:string}} b */
export function bankBatchCountText(b) {
  const cc = Number(b?.cardCount) || 0;
  return cc ? `${b.count}（＋卡片消費明細 ${cc}）` : String(b.count);
}
/** @param {{count:number, cardCount?:number, minDate?:string, maxDate?:string}} b */
export function bankBatchDeleteConfirmText(b) {
  const cc = Number(b?.cardCount) || 0;
  const range = `（${b.minDate}~${b.maxDate}）`;
  return cc
    ? `整批 ${b.count} 筆收支交易＋連帶記到卡片的 ${cc} 筆刷卡消費明細${range}——兩本帳一起刪`
    : `整批 ${b.count} 筆${range}`;
}

/** 套用完成那句的「刷卡消費明細」段落（同 bankApplyDoneText 的口吻）。 @param {{cards?:{name:string, created:boolean, imported:number, skipped:number}[], imported?:number, skipped?:number, notRecorded?:{unmatched?:number, unreadable?:number, cashflowCategorized?:number}}|null|undefined} cl */
export function bankCardLedgerDoneText(cl) {
  const cards = Array.isArray(cl?.cards) ? cl.cards : [];
  const nr = cl?.notRecorded || {};
  const notRecorded = (Number(nr.cashflowCategorized) || 0) + (Number(nr.unmatched) || 0) + (Number(nr.unreadable) || 0);
  if (!cards.length && !notRecorded) return '';
  const parts = cards.map((c) => `「${c.name}」${c.created ? '（新建）' : ''} ${c.imported} 筆${c.skipped ? `、略過重複 ${c.skipped}` : ''}`);
  if (notRecorded) parts.push(`${notRecorded} 筆沒記到卡片（預覽窗有說明）`);
  return `；刷卡消費明細：${parts.join('；')}`;
}

/** 套用完成後的提示。⚠️ **餘額沒更新一定要講**——沒說＝使用者以為餘額是新的（畫面說謊）。
 * P2-3：AI 路線寫入成功會順手生成配方卡（recipe），成功/重生要講一句（使用者才知道下次免費）；
 * 失敗**不列細節**（匯入本身已成功、不用嚇人），一句「這次沒存成」即可。
 * @param {{updated:number, created:number, skipped?:number, unsupported?:number, balancesSkipped?:boolean, noAccounts?:boolean, matured?:number, replaced?:{name:string, count:number}[], cardLedger?:any}} bal
 * @param {{imported:number, skipped?:number, similarSkipped?:number, foreign?:number}} tx
 * @param {{saved?:boolean, rebirth?:boolean, reason?:string}} [recipe] */
export function bankApplyDoneText(bal, tx, recipe) {
  // ⚠️ 兩種「這次沒更新餘額」都要講（Codex #492 r1#2）：①讀不到現值參考日 ②這份帳單沒有可更新的
  //    帳戶（簽帳金融卡明細只印末四碼那條路）。漏掉②會印「帳戶：更新 0、新建 0」讓人以為壞了。
  const acct = bal.balancesSkipped
    ? '帳戶餘額：這次沒有更新（帳單讀不到「現值參考日」，不知道新舊就不敢覆蓋）'
    : bal.noAccounts
      ? '帳戶餘額：這次沒有更新（這份帳單沒有可更新的帳戶）'
      : `帳戶：更新 ${bal.updated}、新建 ${bal.created}`
        + `${bal.skipped ? `、跳過 ${bal.skipped}` : ''}${bal.unsupported ? `、略過 ${bal.unsupported} 個不支援幣別` : ''}`
        + `${bal.matured ? `、${bal.matured} 筆定存已到期歸零` : ''}`   // 到期歸零要說出來（畫面不說＝餘額被清了卻不知道）
        + (bal.replaced || []).map(({ name, count }) => `、拿掉「${name}」（換成分開記的 ${count} 張定存）`).join('');   // 有帳戶不見了，要說是哪一個、換成什麼
  const rec = recipe?.saved
    ? (recipe.rebirth ? '；版面規則卡已重生（下次同版面會先用它讀，讀得過就免費）' : '；已存成版面規則卡（下次同版面會先用它讀，讀得過就免費）')
    : (recipe ? `；版面規則卡這次沒存成（不影響本次匯入）${birthText(recipe.reason || '') ? `——${birthText(recipe.reason || '')}` : ''}` : '');   // 不寫「下次仍會用 AI 讀」：重生失敗時舊卡還在，下次仍會先試卡   // 2026-08-19：講出**哪一關**沒過（原本只有通稱＝使用者與維護者都看不到卡在哪）
  return `${acct}；交易：匯入 ${tx.imported}`
    + `${tx.skipped ? `、略過重複 ${tx.skipped}` : ''}${tx.similarSkipped ? `、依勾選跳過疑似重複 ${tx.similarSkipped}` : ''}${tx.foreign ? `、外幣 ${tx.foreign} 筆不計入` : ''}`
    + bankCardLedgerDoneText(bal.cardLedger)
    + rec;
}

/** 「這次不匯入 N 筆疑似重複」勾選框（William 2026-08-14：同期匯過另一版面時 48/57 筆重複——
 * 全放行＝現金流多算一份、全擋掉＝剩下的也進不來）。預設勾＝往「不多算錢」那邊倒；
 * tooltip 誠實講啟發式的代價：真的同帳戶同日同額刷兩次會被一起跳過（可事後手動補記）。
 * n＝預覽數出來的疑似重複筆數；0＝不畫（沒東西可跳過就不給開關）。 @param {number} n */
export function bankSkipSimilarOptionHtml(n) {
  if (!n) return '';
  return `<label class="skip-similar-opt" title="「疑似重複」是啟發式判斷（同帳戶＋同日＋同金額＋同方向）——真的刷兩次同額的也會被跳過，可事後手動補記"><input type="checkbox" id="skipSimilarChk" checked> 這次不匯入 ${Number(n)} 筆「疑似重複」</label>`;
}

export const BANK_UPLOAD_SUBMIT_LABEL = '上傳並預覽';
/** 送出後鈕上的字。⚠️ 講「上傳」不講「讀取」：按下去的第一件事就是把檔案送到 app 伺服器，
 * 之後才輪到解析（認不得時可能再送 AI）——寫「讀取」會讓人以為已經在解析了。 */
export const BANK_UPLOAD_BUSY_LABEL = '正在上傳…請稍候';

/** 疑似重複的統計區警語（整段 <p>，作者內容）。`n`＝疑似重複的筆數。
 *
 * ⚠️ 住在這裡的理由同 `bankBlockedWarningHtml`：形狀掃描守不住「加個 hidden 就看不見」
 * 這種等價繞法（r1#3 審查者實測），文案與可見性都要能直接行為測試。
 * ⚠️ **一律顯示，不可依 `blocked` 壓掉**：`blocked` 只代表「這次不更新餘額」，交易**照樣會進帳本**
 * ——壓掉這段提醒等於讓跨版式的重複交易**無聲入帳**。
 * @param {number} n
 */
export function bankSimilarWarningHtml(n) {
  return `<p style="margin:0 0 10px;padding:10px 12px;border-radius:8px;background:color-mix(in srgb, var(--warn) 10%, transparent);border:1px solid color-mix(in srgb, var(--warn) 45%, transparent);font-size:13px;line-height:1.8">⚠️ 有 <b>${n}</b> 筆的「同一個帳戶＋同一天＋同金額＋同方向」在你的資料裡<b>已經有一筆</b>了（下表標「疑似重複」）。<br>常見原因：<b>同一期間的帳單匯入了兩種版面</b>——兩份對同一筆交易的文字寫法不同，系統的防重複認不出來。真的是兩筆不同的交易也可能（同一家店刷兩次）。<br>不確定就先關掉這個視窗，到「銀行收支」頁看看那幾天是不是已經有了。</p>`;
}

/** 疑似重複的逐列標記（同上，作者內容）。 */
export function bankSimilarTagHtml() {
  return `<span class="flow-tag neg" title="同帳戶同一天同金額同方向的交易，你的資料裡已經有一筆——可能是同期間的另一種版面重複匯入">疑似重複</span>`;
}

/**
 * 讀不到「現值參考日」時的提醒（2026-08-13 起**不再是「擋下」**：餘額不更新、交易照匯）（整段 <p>，作者內容、呼叫端不 esc）。
 *
 * ⚠️ 為什麼住在這裡而不是就地寫在 `cashflow.js`（r5#2）：原本用形狀掃描守這段文案，
 * 但那種考題**守的是拼字、不是行為**——把接線寫成 `r["blocked"]`、或在前面插一段
 * 隱藏的合規分支，正則就抓不到，畫面上照樣可以要求使用者外送帳單截圖（Codex 實測示範）。
 * 搬到純函式＝**文案本身可以直接行為測試**，形狀題只剩「有沒有接上」這件小事。
 *
 * ⚠️ 誠實劃界：考題守的是「這段文案的內容」＋「cashflow.js 有接它」；
 * 有人**另外**硬插一段自己的警語 HTML，這兩題都看不到。
 */
export function bankBlockedWarningHtml() {
  return `<p style="margin:0 0 12px;padding:10px 12px;border-radius:8px;background:color-mix(in srgb, var(--warn) 10%, transparent);border:1px solid color-mix(in srgb, var(--warn) 45%, transparent);font-size:13px;line-height:1.8">⚠️ <b>這份讀不到「現值參考日」</b>（帳單上那個「資料截至某日」的日期）——所以<b>這次不會更新帳戶餘額</b>，「銀行帳戶」頁會維持原本的數字。<br><b>交易明細照樣匯入</b>：那些交易本來就用不到這個日期，只有「這份帳單的餘額比 app 裡的新嗎」才需要它。<br>要回報的話，<b>不用傳帳單內容</b>——講「哪一家銀行、哪一種版面（例如綜合對帳單／金融卡明細）」就夠了。</p>`;
}

/**
 * 銀行預覽表格底下那句話（純文字，呼叫端自己包 HTML／esc）。
 *
 * ⚠️ **排掉的筆數在「一筆都不匯入」時最需要講**（r2#1）：原本那句只掛在「有東西可匯入」的分支上，
 * 整份只有外幣或只有重複時會落到「帳單裡沒有新交易」，使用者完全不知道那幾筆去哪了——
 * 而那正是**最容易誤以為程式讀漏了**的情況。收成單一實作＝兩個分支不可能再各說各話。
 *
 * ⚠️ **本來有個 `blocked` 參數，2026-08-13 連參數一起拿掉**：它原本用來在「讀不到現值參考日」
 * 時改口成「什麼都不會寫進去」。行為改成「餘額不更新、交易照匯」之後那個改口就是錯的，
 * 而留著一個沒人用的參數只會讓下一個人以為它還有意義（沒用到就刪）。
 * 餘額那件事由 `bankBlockedWarningHtml` 那段警語負責講。
 *
 * @param {{shown:number, duplicate?:number, foreign?:number, similar?:number, skipSimilarChecked?:boolean}} n
 *   shown＝按下確認真的會寫進去的筆數（已排除重複與外幣）
 */
export function bankPreviewFootnote({ shown, duplicate = 0, foreign = 0, similar = 0, skipSimilarChecked = false }) {
  // ⚠️ 2026-08-13 起 `blocked` 只代表「**餘額**不更新」，交易照樣匯入——所以腳註不再改口，
  //    照常講「以上 N 筆會匯入」。餘額那件事由 `bankBlockedWarningHtml` 那段警語負責講。
  // ⚠️ #459 r4：「這次不匯入疑似重複」勾著時，「以上 N 筆＝按確認會匯入的全部」是**假話**
  //    （57 標示、實匯 9）——腳註必須跟著勾選狀態改口，勾選一動就重算這句（cashflow.js 接線）。
  const parts = [];
  if (duplicate > 0) parts.push(`${duplicate} 筆之前已匯入過、這次不會重複記`);
  if (foreign > 0) parts.push(`${foreign} 筆外幣明細不會匯入（尚無歷史匯率口徑，不計入台幣收支）`);
  if (shown > 0) {
    if (similar > 0 && skipSimilarChecked === true) {
      return `以上 ${shown} 筆中有 ${similar} 筆標「疑似重複」——照左下的勾選這次會跳過，`
        + `實際匯入 ${shown - similar} 筆${parts.length ? `；另有 ${parts.join('；另有 ')}` : ''}。`;
    }
    return `以上 ${shown} 筆就是按下確認會匯入的全部內容${parts.length ? `；另有 ${parts.join('；另有 ')}` : ''}。`;
  }
  if (parts.length) return `這份帳單沒有新交易要匯入：${parts.join('；')}。`;
  return '帳單裡沒有新交易。';
}

/**
 * 依 `GET /api/mode` 的回應挑句子。
 *
 * ⚠️ 保守預設的方向與 `exportNotice`（backup-export.js）**相反**，但守的是同一條原則
 * （cloud-security 契約「匯出前告知的模式分流」規則 3：問不到就往安全的方向錯）：
 * 那邊猜錯若是「以為不含機密」＝檔案被轉寄；這邊猜錯若是「以為沒上傳」＝使用者被
 * 這句話騙著把密碼送上雲——正是本次要修的病。反方向猜錯只是把本機使用者多嚇一跳。
 * 所以只有回應的**自有**欄位明確是 `hosted: false` 才講「這台電腦」，其他一律當雲端講
 * （`Object.hasOwn`＝鐵則 3.5：`Object.create({hosted:false})` 這種掛在原型鏈上的值
 * 不可以放行本機句——r1 阻擋②實測繼承屬性會騙出本機句）。
 * @param {{hosted?: unknown} | null | undefined} mode `GET /api/mode` 的回應（拿不到就傳 null）
 */
export const bankPasswordLabel = (mode) =>
  (mode && Object.hasOwn(mode, 'hosted') && mode.hosted === false ? BANK_PW_NOTICE_LOCAL : BANK_PW_NOTICE_HOSTED);

/**
 * 開上傳窗前的把關（零 app／DOM import、相依注入、行為題可直接執行——審查 r1 抓到
 * 挑句流程只躺在頁面模組裡就只考得到字面）：問一次模式（帶等待上限、問不到＝保守），
 * 並回報「等待期間路由變了沒」——晚回的視窗不可以開在別的頁面上。它呼叫的是注入的
 * 網路／計時／路由相依＝有副作用、不是純函式；開窗時序歸 runBankUpload、表單內容與
 * 上傳流程歸 cashflow.js，這裡都不管。
 * @param {{ fetchMode: () => Promise<any>,
 *           withTimeout: (work: Promise<any>, ms: number) => Promise<any>,
 *           timeoutMs: number, navSeq: () => number }} deps
 * @returns {Promise<{ label: string, stale: boolean }>}
 */
export async function bankUploadGate({ fetchMode, withTimeout, timeoutMs, navSeq }) {
  const seq = navSeq();
  let mode = null;
  try { mode = await withTimeout(fetchMode(), timeoutMs); }
  catch { /* 問不到／逾時＝保守：bankPasswordLabel(null) 回雲端那句 */ }
  return { label: bankPasswordLabel(mode), stale: navSeq() !== seq };
}

/**
 * 開上傳窗的**編排函式**（零 app／DOM import、相依全部注入，所以行為題可以直接執行它；
 * 它本身有副作用——動鎖、開視窗——不是純函式。審查 r2 抓到：busy／stale 只靠字面掃描＝
 * 「刪掉上鎖那行」「把作廢檢查搬到開窗後」都抓不到，所以連同時序一起收進來直接測。
 * 本函式只管**開窗前的時序**；表單內容與上傳流程仍歸 cashflow.js）。
 *
 * 順序是承重的，不可對調：
 * 1. busy 在 await **之前**檢查並上鎖（審查 r1 抓到：不鎖的話 await 窗口內連點開出兩條
 *    流程，晚回的那條重開視窗、把使用者已選的檔案洗掉）；已上鎖＝整段不做、**不碰鎖**
 *    （被擋下的那一下若順手解鎖，第三下就闖進來了——鎖的所有權屬於第一條流程）。
 *    ⚠️ 鎖是注入的讀寫對，**不掛在按鈕元素上**（審查 r3 抓到：換月份或明細範圍會同路由
 *    重繪整頁、換掉按鈕元素，掛在元素上的鎖跟著蒸發，兩顆新舊按鈕可以同時各開一窗）。
 * 2. 把關（問模式）回來後**先看 stale 再開窗**——等待期間切了頁，這一窗不屬於眼前的
 *    畫面，一個窗都不准開。
 * 3. finally 解鎖——把關丟錯也要解，否則按鈕永久啞掉。
 * @param {{ busy: { get: () => boolean, set: (v: boolean) => void },
 *           gate: () => Promise<{ label: string, stale: boolean }>,
 *           openUploadForm: (label: string) => void,
 *           watchModal?: () => () => boolean }} deps
 * @returns {Promise<'busy' | 'stale' | 'opened'>} 走到哪一步（考題斷言用；呼叫端不需要）
 */
export async function runBankUpload({ busy, gate, openUploadForm, watchModal }) {
  if (busy.get()) return 'busy';
  busy.set(true);
  const modalOk = watchModal ? watchModal() : () => true;   // 問 /mode 之前先看一眼共用彈窗格（唯讀）
  try {
    const g = await gate();
    // 等待期間別人接管了 #modal-root（使用者關掉這個窗、改開別的窗）＝這一窗不可以蓋上去（r16）
    if (g.stale || !modalOk()) return 'stale';
    openUploadForm(g.label);
    return 'opened';
  } finally { busy.set(false); }
}

/**
 * 「等 modal-root 清空後開下一窗」的**切頁作廢版排程**（P0.5 r4：把散寫的 `if (!onPage())` 收成
 * 一個可注入、可測的 helper——散寫的守門①蓋不全每條路②形狀考題證明不了每條路都守）。
 * **兩處都核對路由序號**：排程當下（切頁後不排）＋ callback 執行當下（排完到執行前切頁也不開）。
 * `onPage()` 回 true＝還在同一頁；`schedule` 預設 setTimeout(…,0)（等 openForm 清空 modal-root），測試可注入。
 * @param {() => boolean} onPage @param {() => void} open @param {(fn: () => void) => void} [schedule]
 */
export function openWhenOnPage(onPage, open, schedule = (fn) => setTimeout(fn, 0)) {
  if (!onPage()) return;                       // 排程前先看：已切頁＝根本不排
  schedule(() => { if (onPage()) open(); });   // callback 執行時再看：排完到執行前切頁＝不開
}

/**
 * 信用卡上傳的開窗編排（P0.5 r1#5）：與銀行同款「連點鎖＋切頁作廢＋finally 解鎖」——審查者不接受
 * 「卡片線沒有 jsdom 題」當劃界，因為時序缺陷已可重現（載入 `/cards` 的 await 窗內連點＝兩條流程）。
 * 卡片線開窗前沒有模式把關（密碼窗才 lazy 問模式），所以這裡只顧「載卡片名單」那段 await 的時序。
 * 順序同 runBankUpload：①busy 在 await 前上鎖、被擋下不碰鎖 ②載完卡片先看 stale 再開窗
 *（等待期間切頁＝一個窗都不開）③finally 解鎖。鎖是注入的讀寫對、不掛按鈕元素（同 #438 r3 教訓）。
 * @param {{ busy: { get: () => boolean, set: (v: boolean) => void },
 *           navSeq: () => number,
 *           loadCards: () => Promise<any[]>,
 *           openUploadForm: (cards: any[]) => void,
 *           watchModal?: () => () => boolean }} deps
 * @returns {Promise<'busy' | 'stale' | 'nocards' | 'opened'>}
 */
export async function runCardUpload({ busy, navSeq, loadCards, openUploadForm, watchModal }) {
  if (busy.get()) return 'busy';
  busy.set(true);
  const seq = navSeq();
  const modalOk = watchModal ? watchModal() : () => true;   // 載卡片之前先看一眼共用彈窗格（唯讀）
  try {
    const cards = await loadCards();
    if (navSeq() !== seq) return 'stale';   // 載入卡片名單時切了頁＝這一窗不屬於眼前畫面
    if (!modalOk()) return 'stale';         // 等待期間別人接管了 #modal-root＝不可以蓋上去（r16）
    if (!cards.length) return 'nocards';       // 沒有信用卡＝呼叫端提示去新增（不開窗）
    openUploadForm(cards);
    return 'opened';
  } finally { busy.set(false); }
}

/** 帳單印的摘要。很早匯入的沒有另外存：看 bankKey 開頭那一段，最早那幾份連它都沒有，看說明開頭（「摘要・備註」）。手動記的沒有。 @param {any} t @returns {string} */
const printedSummary = (t) => t?.bankSummary ?? (t?.source === 'bank' ? asText(t.bankKey || t.note).split(/[|・]/)[0] : '');

/** 銀行那一列是刷金融卡。手動記的不算：摘要是他自己寫的字，沒有刷卡明細可以對。 @param {any} t */
export const isDebit = (t) => DEBIT_CARD_SUMMARIES.includes(printedSummary(t));

/** 帳單在銀行那一筆印的金額，退貨的是負的；讀不出來是 NaN。不看現在的：跟別人分攤的，他會改小。 @param {any} t */
const printedAmount = (t) => { const [dir, amount] = printedMove(t); return dir === 'out' ? Number(amount || NaN) : dir === 'in' ? -Number(amount || NaN) : NaN; };

/**
 * 刷金融卡的那一筆，買了什麼有沒有記在「信用卡費」頁：同一份銀行帳單帶進來、帳單印的金額一樣的刷卡明細（退貨是負的）。
 * 明細印的金額在 stmtRef 第三段，後來一樣可能改過。「〈店名〉 國外交易服務費」是匯入時跟著那一筆多記的，不是買了什麼。
 * @param {any} [t] 銀行那一筆；記新的一筆不給 @param {any[]} [rows] 全部的交易
 * @returns {boolean|null} null＝分不出來：一份帳單裡一樣金額的有好幾筆、明細卻不夠，或帳單印的讀不出來（備份壞掉才會有），明細可能是它的
 */
export function hasCardDetail(t, rows = []) {
  if (!t?.importBatch) return false;
  const amount = printedAmount(t), maybe = (/** @type {number} */ other) => other === amount || Number.isNaN(other) || Number.isNaN(amount);
  const details = rows.filter(each => each.bankBatch === t.importBatch).map(each => asText(each.stmtRef).split('|'))
    .filter(([, , , store = '']) => !store.endsWith(' 國外交易服務費')).map(([, , printed]) => Number(printed || NaN)).filter(maybe);
  const mine = details.filter(printed => printed === amount).length;
  if (mine && mine >= rows.filter(each => each.importBatch === t.importBatch && isDebit(each) && maybe(printedAmount(each))).length) return true;
  return details.length ? null : false;
}

/** 有沒有分類，跟算消費時同一個讀法（derive.js 的 pairRefunds）：大分類空著就是沒有，子分類有字也一樣。 @param {unknown} v 大分類 */
export const filed = (v) => { try { return Boolean(String(v || '').trim()); } catch { return true; } };

/**
 * 分類那一欄寫的字：大分類、子分類。沒有分類不一定是漏填：繳卡費和刷金融卡的，消費在刷卡明細裡已經算過，所以寫出它是什麼。
 * @param {any} t @returns {string[]} 真的沒有字可以寫的是空的
 */
export function cashflowCategory(t) {
  const words = [t?.category, t?.subcategory].map(asText).filter(each => each.trim());
  if (filed(t?.category)) return words;
  return isDebit(t) ? ['刷金融卡'] : t?.type === 'expense' ? ['繳信用卡費'] : words;
}

/** 分類選單裡「這是繳信用卡費」的那一項。提醒他選的那一句要寫一樣的字：他自己加的分類也可能叫「繳信用卡費」。 */
const CARD_BILL = '繳信用卡費（不算消費）';

/**
 * 分類選單裡值是空的那一項；沒有它，現在沒有分類的一打開視窗就換成選單的第一項。支出都有「繳信用卡費」。
 * 刷金融卡的，找得到刷卡明細、分不出來、或現在就沒有分類才放：找不到的，消費只記在這一筆，選了就少算。
 * @param {string} flow @param {any} [t] 正在編輯的那一筆；記新的一筆不給 @param {boolean|null} [detail] hasCardDetail @returns {{ value: string, label: string }[]}
 */
export function cashflowBlankChoice(flow, t, detail = false) {
  if (flow === 'transfer') return [];
  if (isDebit(t)) return detail !== false || !filed(t.category) ? [{ value: '', label: '刷金融卡（明細記在信用卡費頁）' }] : [];
  if (flow === 'expense') return [{ value: '', label: CARD_BILL }];
  return t?.type === flow && !filed(t.category) ? [{ value: '', label: '（不分類）' }] : [];
}

/**
 * 分類下面的提醒：空的那一項什麼時候才選，還有選了什麼會讓同一筆消費算兩次。一次性的不提醒：整筆不進消費，選什麼都不會多算、少算。
 * @param {{ flow: string, category: string, summary: string, remark: string, oneOff?: boolean }} form 視窗裡現在選的、寫的
 * @param {any} [t] 正在編輯的那一筆 @param {boolean|null} [detail] hasCardDetail
 */
export function cashflowCategoryNote({ flow, category, summary, remark, oneOff }, t, detail = false) {
  if (flow !== 'expense' || oneOff) return '';
  if (isDebit(t)) return detail ? '買了什麼記在「信用卡費」頁，再選分類會算兩次。'
    : !category ? '「信用卡費」頁找得到這一筆才選這一項（刷兩次，要有兩筆），不然這筆消費就沒算到。'
      : detail === null ? '「信用卡費」頁找得到這一筆的話，再選分類會算兩次。' : '';
  if (!category) return '這張卡的帳單有匯入才選這一項：刷卡明細已經算過消費，這裡不再算一次。';
  // 匯入的先看帳單印的摘要：視窗裡那一格他可以改
  return paysCardBill(printedSummary(t) || summary, [t?.bankNote, summary, remark].join(' ')) ? `看起來是繳信用卡費。這張卡的帳單有匯入的話，請選「${CARD_BILL}」，不然會算兩次。` : '';
}

/**
 * 同類一起改完那一句。
 * @param {{ changed: number, skipped: number, kept?: number, back?: number, unsure?: number, still?: number }} applied kept＝刷金融卡的，照有沒有刷卡明細，沒有改成這次選的；back＝那裡面原本是內轉、改回來了的；
 * unsure＝分不出有沒有刷卡明細，沒有改的；still＝那裡面還是內轉的 @param {string} category 這次選的
 */
export function cashflowAppliedText({ changed, skipped, kept, back, unsure, still }, category) {
  const left = [skipped && `${skipped} 筆方向不符`, kept && `${kept} 筆${category ? '已經有' : '沒有'}刷卡明細，沒有改成這一類${back ? `，其中 ${back} 筆從內轉改回來` : ''}`,
    unsure && `${unsure} 筆分不出有沒有刷卡明細，沒有改${still ? `，其中 ${still} 筆還是內轉，請一筆一筆改` : ''}`].filter(Boolean).join('；');
  return `分類同步 ${changed} 筆${left ? `（${left}）` : ''}`;
}

const [BLUE, TEAL, GOLD, PURPLE, ORANGE, BROWN, SLATE, OLIVE, ROSE, INDIGO] = SPEND_COLORS;
/**
 * 明細每一列前面的小圖示：照大分類挑形狀與顏色。分類名稱在旁邊那一欄，這個圖只是讓人一眼好認，
 * 所以自己加的分類不另外猜，一律用灰色收據；顏色從 theme.js 的同一組色盤取，不另外調。
 * 用 Map 查：分類名是使用者打的字，叫 toString、__proto__ 也只會落到預設（AGENTS 鐵則 3.5）。
 */
const CATEGORY_MARKS = new Map([
  ['被動', ['lucide-coins', GOLD]], ['工作', ['briefcase', FILL_GOOD]],
  ['生活', ['shopping-bag', BLUE]], ['居住', ['house', ORANGE]], ['飲食', ['utensils', BROWN]], ['交通', ['car', SLATE]],
  ['學習', ['graduation-cap', PURPLE]], ['養育', ['baby', OLIVE]], ['娛樂', ['ticket', ROSE]], ['健康', ['heart-pulse', TEAL]],
  ['保險', ['lucide-shield', INDIGO]], ['社交', ['gift', ROSE]],
]);
/** @param {any} t @returns {{ icon: string, tone: string }} */
export function cashflowCategoryMark(t) {
  if (t?.type === 'transfer') return { icon: 'arrow-left-right', tone: SPEND_REST };
  const hit = typeof t?.category === 'string' ? CATEGORY_MARKS.get(t.category) : undefined;
  return hit ? { icon: hit[0], tone: hit[1] } : { icon: 'receipt-text', tone: SPEND_REST };
}
