// @ts-check
// 支出兩層分類（分類 → 子類），單一真相來源。
// 前端記帳表單/帳單預覽用它建連動下拉；後端 statement.js 的自動分類規則、
// server.js 的舊資料轉換，其分類字串都必須對得上這裡（docs/sync-index.md 同步點）。
// 零相依純資料檔——前端 import './categories.js'、後端 import '../public/modules/categories.js' 共用同一份。
/** @type {Record<string, string[]>} 分類 → 子類清單 */
export const EXPENSE_TREE = {
  '飲食': ['超市', '買菜／食材', '餐廳', '早餐／便當', '飲料／咖啡', '聚餐', '外送', '零食'],
  '生活': ['一般必要開支', '日用品', '清潔用品', '衣服', '鞋子', '3C產品', '手機及配件', '個人用品', '所得稅', '行政規費', '其他生活雜支'],
  '居住': ['房租', '房貸', '管理費', '水費', '電費', '瓦斯費', '網路費', '家具', '家電', '居家用品', '修繕／裝潢'],
  '交通': ['油錢', '停車費', '過路費', '計程車／Uber', '大眾運輸', '汽車保養', '汽車維修', '洗車', '燃料使用費', '牌照稅', '罰單', '汽車保險'],
  '學習': ['書籍', '線上課程', '實體課程', '學習型訂閱服務', 'YouTube Premium', '文具', '辦公用品', '考試／證照費', '學習設備'],
  '娛樂': ['Netflix及影音串流', '電影', '遊戲', '音樂', '旅遊', '樂園／展覽', '聚會娛樂', '興趣用品', '非必要的「想要開支」'],
  '健康': ['看診', '醫藥', '健檢', '牙科', '健身房', '運動課程', '運動用品', '保健食品', '按摩', '復健', '美容', '美髮', '心理諮商／身心照護'],
  '工作': ['ChatGPT', 'Claude', 'Notion', 'Canva及其他工作軟體', '網站／網域／雲端服務', '印表機', '墨水／碳粉', '電腦及工作設備', '教學工具', '工作用書籍', '工作交通', '工作餐費', '廣告／行銷', '其他工作成本'],
  '養育': ['贍養費', '孩子零用錢', '孩子餐飲', '孩子衣物', '孩子學費', '補習／才藝', '醫療', '親子活動', '禮物', '其他孩子相關支出'],
  '保險': ['醫療險', '壽險', '意外險', '癌症險', '長照險', '旅遊平安險', '房屋／住宅保險', '其他個人保險'],
  '社交': ['禮物', '紅包', '婚喪喜慶', '約會', '請客', '捐款', '人情支出', '社交活動'],
  // 無法自動判斷的消費落在這裡（與「生活/其他生活雜支」區隔：那是已知的生活雜項，這是還沒判斷出來的）
  '其他': ['未分類', '手續費']   // 手續費＝銀行跨行/轉帳手續費（stage 3 銀行對帳單分箱用；使用者定 2026-07-20）
};

export const EXPENSE_PARENTS = Object.keys(EXPENSE_TREE);

// 收入兩層分類樹（金流＝收入時用；使用者定 2026-07-20 三層重構）。與支出樹完全分開、各自一棵。
// 支出的「分類/子分類」直接沿用上面的 EXPENSE_TREE（信用卡與銀行支出共用一套，統計才合得起來）。
// 內轉（金流＝transfer）無分類樹（固定 內轉出/內轉入）。
/** @type {Record<string, string[]>} 收入分類 → 子類清單 */
export const INCOME_TREE = {
  '工作': ['薪資', '鐘點', '獎金'],
  '被動': ['租金', '股息', '利息', '中獎', '投資'],
  '其他': ['其他收入']
};
export const INCOME_PARENTS = Object.keys(INCOME_TREE);
// 收入未命中時的退路（其他/其他收入）——類比支出的 DEFAULT_EXPENSE。
/** @type {[string, string]} */
export const DEFAULT_INCOME = ['其他', '其他收入'];

// 舊平面收入分類（薪資/投資/獎金/其他收入）＝三層重構前的收入 category。保留供資料搬家對照，
// 勿再新增用途——新收入一律走 INCOME_TREE。搬家（lib/store.js migrateLedgerIfNeeded）用下表把
// 舊平面分類歸進新樹；對不上的落 DEFAULT_INCOME。
/** @type {Record<string, [string, string]>} 舊收入分類 → [新分類, 新子類] */
export const LEGACY_INCOME_MAP = {
  '薪資': ['工作', '薪資'],
  '獎金': ['工作', '獎金'],
  '投資': ['被動', '投資'],
  '其他收入': ['其他', '其他收入']
};
export const INCOME_CATEGORIES = ['薪資', '投資', '獎金', '其他收入'];

/** @param {string} c 舊平面收入分類判斷（相容既有程式；新樹用 INCOME_PARENTS 判大類） */
export const isIncomeCat = (c) => INCOME_CATEGORIES.includes(c);
// 注意：子類「空字串」＝合法值（＝不分子類）。分類器可只給大類（如 地價稅→居住、OMGYES→健康），
// 表單也有「（不分子類）」選項——空子類不是資料錯誤（刻意設計，勿改成強制填子類）。
// 自動分類判斷不出來時的預設歸屬＝「其他/未分類」（讓使用者一眼看出哪些待手動確認）
/** @type {[string, string]} [分類, 子類] */
export const DEFAULT_EXPENSE = ['其他', '未分類'];

/**
 * 帳本歸屬判準（三層重構 stage 1，使用者定 2026-07-20）——**唯一一份**，前後端共用（後端經 lib/derive.js 轉供）。
 * 'card'＝信用卡消費明細帳本：分析/查帳用，**不進現金流**（那些消費的現金流出＝日後銀行帳本的「繳卡費」，
 * 兩邊都算＝重複）。判準用「排除法」：明確標 card、或還沒搬家的舊卡匯入（缺 ledger 但 source:'stmt'）
 * 才算 card；其餘（含缺 ledger 的舊手動列）一律當 cashflow——遷移期/還原舊備份不掉帳。
 * @param {any} t @returns {boolean}
 */
export const isCardTx = (t) => t?.ledger === 'card' || (t?.ledger == null && t?.source === 'stmt');

/**
 * 使用者標成「一次性」的銀行收支（賣大東西、整修房子）：平常收支的統計都要跳過，另外列出。
 * 信用卡明細不認這個標記：銀行帳上只有一整筆卡費，拆不出其中哪一筆是一次性的。
 * @param {any} t
 */
export const isOneOff = (t) => t?.oneOff === true && !isCardTx(t) && (t?.type === 'income' || t?.type === 'expense');

/** 台幣的一筆；沒標幣別的就是台幣。標了外幣的不進消費，也不拿來對信用卡帳單：數字一樣，不是同一筆錢。幣別轉不成文字的（備份檔裡壞掉的）不算台幣。 @param {any} t @returns {boolean} */
export const isTwdConsumption = (t) => { try { return !t?.currency || String(t.currency).toUpperCase() === 'TWD'; } catch { return false; } };

/** 簽帳金融卡買東西、退貨，銀行明細那一列印的摘要。 */
export const DEBIT_CARD_SUMMARIES = ['刷卡消費', '刷卡退貨'];

/** 刷卡買東西和退貨，各家銀行在摘要印的字。整格一模一樣才算：只看有沒有「消費」兩個字，轉到「消費帳戶」的錢也會被當成買東西。 */
export const CARD_SPENDING = [...DEBIT_CARD_SUMMARIES, '金融卡消費', '簽帳卡扣款', '行動支付消費'];

/**
 * 銀行扣的這一筆看起來是不是繳信用卡費：匯入照它分，編輯視窗照它提醒。繳卡費的不給分類：消費在刷卡明細裡已經算過，再分類就算兩次。
 * 摘要整格是 CARD_SPENDING 那幾種的不算，備註是店名。其餘寫「卡費」「信用卡款」的都算；只寫「信用卡」「○○卡款」的，看得出是別的東西就不算，那幾種的備註也可能有這幾個字。
 * 存好以後不看字：沒有分類的支出就是繳卡費（刷金融卡的除外）。相容字（看起來一樣、編碼不同）先換成正規字再比。
 * @param {string} summary 帳單印的摘要 @param {string} note 其他的字
 */
export function paysCardBill(summary, note) {
  const [printed, text] = [`${summary}`, `${summary} ${note}`].map(each => each.normalize('NFKC'));
  if (CARD_SPENDING.includes(printed)) return false;
  if (/卡費|信用卡款/.test(text)) return true;
  if (/提款|手續/.test(printed) || /房屋貸款|房貸|養育|贍養|年費/.test(text)) return false;
  return /信用卡|(?<!金融|簽帳)卡款/.test(text);
}

/**
 * 帳單上「點數／紅利折抵」的字樣（使用者定 2026-08-06：折抵不是退款，是第三種身分「回饋」）。
 * 住在這個分類資料檔、而不是與同族 isCardPayment 為鄰的 lib/statement.js，理由是**前端 import 不到 lib/**，
 * 而卡片明細的徽章與後端的彙總必須是同一把尺——判準分兩份就會走散（同一列兩個畫面兩個名字）。
 * 字樣是**資料不是規則**：新寫法往下加一行就好，判準本體不動，也沒有正則要維護。
 * ⚠️ 只收「帳單上證明過的寫法」——比照 isCardPayment 的教訓（不用寬泛的「繳款」兩字，免得誤擋真退貨）。
 *    這兩個字樣都出自同一份台新帳單原文「折帳單_信用卡點數折抵消費」（William 2026-08-06 提供）。
 * ⚠️ 加字樣時 test/reward-credit.test.js 的字面清單斷言會轉紅——刻意的，逼加字樣的人一起想「會不會誤中」。
 * @type {readonly string[]}
 */
export const REWARD_CREDIT_WORDS = Object.freeze(['折帳單', '點數折抵']);

/**
 * 這段帳單說明是不是「回饋」（點數折抵帳單）。**唯一一份**，前後端共用（後端經 lib/derive.js 轉供）。
 * 吃字串不吃整筆交易＝與同族判準（isCardPayment／isServiceFee）同慣例，取原文的責任留在呼叫端。
 * ⚠️ **呼叫端必須自己先確定那是一筆負數的卡片帳本列**：使用者的銀行帳本裡有「現金轉入・消費回饋」
 *    這種**正數**進帳（真的錢進帳戶、本來就該算收入），字面一樣含「回饋」二字。判準刻意不自己擋，
 *    因為它只判字串；擋的責任在呼叫端的正負分流（lib/derive.js 的 amount < 0 分支）與徽章的負數條件。
 * @param {string} desc @returns {boolean}
 */
export const isRewardCredit = (desc) => { const s = String(desc || ''); return REWARD_CREDIT_WORDS.some((w) => s.includes(w)); };
