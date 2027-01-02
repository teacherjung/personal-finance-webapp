// @ts-check
// 從原始資料推導出「總覽」需要的數字與提醒。
// 這裡是整個網頁的大腦：把各模組的資料整合成你對財務的掌握。
import { isCardTx, isOneOff, isRewardCredit, isTwdConsumption } from '../public/modules/categories.js';
import { nameOrBlank } from '../public/modules/html-escape.js';
import { digitsOverCap, isOverCap, portfolioCaps, stockExposureByCompany } from '../public/modules/portfolio-risk.js';
import { reminderLimits } from '../public/modules/reminder-limits.js';
import { normalizePortfolioSymbol } from '../public/modules/portfolio-symbol.js';
import { ETF_COUNTRIES, companyKey, compositionOutsideTable, needsCountry } from '../public/modules/portfolio-companies.js';
import { resolveFxTable, fxFor, fxUsageTracker } from '../public/modules/fx-rates.js';   // 匯率表唯一實作（丙）
import { LOAN_LATER, ibLeverage, loanDay, loanNote } from '../public/modules/ib-leverage.js';   // 融資槓桿的算法，前後端同一份
import { accountClass, aimedClasses, aimsOf, allocationClass } from '../public/modules/accounts-model.js';   // 帳戶算在哪一類資產，前後端同一份
import { marginCallDistance } from '../public/modules/portfolio-calculations.js';   // 斷頭距離，前後端同一份
import { addUp, changeOf, monthsOf, tidy } from '../public/modules/money-math.js';   // 金額怎麼加、怎麼比，前後端同一份
import { isCardPayment, origFromStmtRef, refundPairKeyOf, refundPairKeyOfStoreKey } from './statement.js';
import { isRealDate, isRealMonth } from './schema.js';
import { etfWeightReminders, updatedWeights } from './etf-weights.js';
import { wrongMonths } from './month-records.js';
import { ownTransfers } from './own-transfers.js';
import { bankMissing, missingBills, strayCardPayments } from './bills-in.js';
import { RECORD_START } from '../public/modules/subscriptions-model.js';   // 訂閱起算地板的單一真相（走散點①修正）
/** @typedef {import('./types.js').Db} Db */
/** @typedef {import('./types.js').Subscription} Subscription */
/** @typedef {import('./types.js').Holding} Holding */
/** @typedef {import('./types.js').Reminder} Reminder */

// 負債型帳戶白名單——與 public/modules/accounts-model.js 的同名複本同步維護（前端不能 import lib/）。
// ⚠️ 新增型別要改的地方**逐一列名，刻意不寫「共幾處」**：這一族的數字漂過兩次——
//    原本寫「改其一要改兩處」，#409 r5 補成「三處」，r8 實測又發現前端還藏著第四第五份
//    （assets.js 的 isLiab 手抄清單＋帳戶表單的型別選項；後者現已收斂到 accounts-model 自動長出來）。
//    ・本檔的 LIABILITY_TYPES
//    ・public/modules/accounts-model.js 的同名 Set（前端單一真相：表單選項＋資產頁紅字都讀它）
//    ・lib/schema.js 的 FIELD_SCHEMA.accounts.type 枚舉（寫入牆；那行註解自己寫明合法值怎麼來）
//    漏掉枚舉那一處的下場：新型別在計算層都算得出負債，使用者一按儲存卻過不了櫃檯——
//    HOSTED 走 throw 模式（lib/store-pg.js）當場炸「值不合法」、根本寫不進去；
//    LOCAL 讀檔／還原走 strip 模式（lib/store.js）**默默把 type 剝掉**，帳戶變無型別 ⇒
//    正數餘額落到本檔 computeAssets 的 else 分支＝當成資產（實測：50 萬負債算成 netWorth +500000）。
// export 是給 test/exposure-sync-integrity.test.js 比對兩份成員用的：不 export 就只能各釘各的四個成員，
// 「單邊新增第五個型別」兩邊都不會紅（#409 r6 的洞，r7 補上集合比對題封死）。
// 「還有沒有第六份藏在別的檔案」不靠人記：同一支考題有一題全站掃描（自己寫了擋不住什麼）。
export const LIABILITY_TYPES = new Set(['loan', 'liability', 'mortgage', 'creditcard']);

// ETF 成分穿透（近似權重）——與 public/modules/portfolio-exposure.js 的 COMPOSITION 同步維護
/** @type {Record<string, { type: 'equity'|'bond'|'gold', regions: Record<string, number> }>} */
export const COMPOSITION = {
  CSPX: { type: 'equity', regions: { 美國: 1 } },
  VUAA: { type: 'equity', regions: { 美國: 1 } },
  VUSA: { type: 'equity', regions: { 美國: 1 } },
  SPY: { type: 'equity', regions: { 美國: 1 } },
  VOO: { type: 'equity', regions: { 美國: 1 } },
  IVV: { type: 'equity', regions: { 美國: 1 } },
  '00646': { type: 'equity', regions: { 美國: 1 } },
  QQQM: { type: 'equity', regions: { 美國: 0.947, 英國: 0.017, 荷蘭: 0.013, 加拿大: 0.011, 其他: 0.012 } },
  QQQ: { type: 'equity', regions: { 美國: 0.947, 英國: 0.017, 荷蘭: 0.013, 加拿大: 0.011, 其他: 0.012 } },
  XNAS: { type: 'equity', regions: { 美國: 0.947, 英國: 0.017, 荷蘭: 0.013, 加拿大: 0.011, 其他: 0.012 } },
  CNDX: { type: 'equity', regions: { 美國: 0.947, 英國: 0.017, 荷蘭: 0.013, 加拿大: 0.011, 其他: 0.012 } },
  SMH: { type: 'equity', regions: { 美國: 0.711, 台灣: 0.106, 荷蘭: 0.093, 韓國: 0.085, 瑞士: 0.005 } },
  VWRA: { type: 'equity', regions: { 美國: 0.629, 日本: 0.059, 英國: 0.033, 台灣: 0.031, 加拿大: 0.031, 中國: 0.023, 瑞士: 0.021, 韓國: 0.021, 法國: 0.02, 印度: 0.018, 德國: 0.018, 澳洲: 0.016, 荷蘭: 0.01, 其他: 0.07 } },
  VT: { type: 'equity', regions: { 美國: 0.624, 日本: 0.06, 台灣: 0.035, 英國: 0.031, 加拿大: 0.03, 中國: 0.026, 韓國: 0.025, 瑞士: 0.018, 法國: 0.018, 德國: 0.017, 其他: 0.116 } },
  IWDA: { type: 'equity', regions: { 美國: 0.729, 日本: 0.057, 英國: 0.035, 加拿大: 0.034, 瑞士: 0.024, 德國: 0.02, 法國: 0.02, 澳洲: 0.015, 荷蘭: 0.013, 其他: 0.053 } },
  SWDA: { type: 'equity', regions: { 美國: 0.729, 日本: 0.057, 英國: 0.035, 加拿大: 0.034, 瑞士: 0.024, 德國: 0.02, 法國: 0.02, 澳洲: 0.015, 荷蘭: 0.013, 其他: 0.053 } },
  XUSE: { type: 'equity', regions: { 日本: 0.211, 英國: 0.128, 加拿大: 0.128, 瑞士: 0.085, 法國: 0.081, 德國: 0.077, 澳洲: 0.058, 荷蘭: 0.05, 其他: 0.182 } },
  EXUS: { type: 'equity', regions: { 日本: 0.211, 英國: 0.128, 加拿大: 0.128, 瑞士: 0.085, 法國: 0.081, 德國: 0.077, 澳洲: 0.058, 荷蘭: 0.05, 其他: 0.182 } },
  VXUS: { type: 'equity', regions: { 日本: 0.161, 台灣: 0.093, 英國: 0.081, 加拿大: 0.079, 中國: 0.069, 韓國: 0.067, 瑞士: 0.048, 法國: 0.048, 德國: 0.046, 印度: 0.043, 其他: 0.265 } },
  VEA: { type: 'equity', regions: { 日本: 0.219, 英國: 0.111, 加拿大: 0.108, 韓國: 0.092, 瑞士: 0.066, 法國: 0.066, 德國: 0.062, 澳洲: 0.056, 荷蘭: 0.04, 其他: 0.18 } },
  EIMI: { type: 'equity', regions: { 台灣: 0.267, 中國: 0.189, 韓國: 0.177, 印度: 0.151, 其他: 0.216 } },
  IEMG: { type: 'equity', regions: { 台灣: 0.267, 中國: 0.189, 韓國: 0.177, 印度: 0.151, 其他: 0.216 } },
  VWO: { type: 'equity', regions: { 台灣: 0.351, 中國: 0.26, 印度: 0.16, 其他: 0.229 } },
  ICHN: { type: 'equity', regions: { 中國: 1 } },
  KWEB: { type: 'equity', regions: { 中國: 1 } },
  MCHI: { type: 'equity', regions: { 中國: 1 } },
  FLXC: { type: 'equity', regions: { 中國: 1 } },
  CSKR: { type: 'equity', regions: { 韓國: 1 } },
  EWY: { type: 'equity', regions: { 韓國: 1 } },
  SJPA: { type: 'equity', regions: { 日本: 1 } },
  VJPA: { type: 'equity', regions: { 日本: 1 } },
  EWJ: { type: 'equity', regions: { 日本: 1 } },
  '0050': { type: 'equity', regions: { 台灣: 1 } },
  '006208': { type: 'equity', regions: { 台灣: 1 } },
  GOOGL: { type: 'equity', regions: { 美國: 1 } },
  GOOG: { type: 'equity', regions: { 美國: 1 } },
  AAPL: { type: 'equity', regions: { 美國: 1 } },
  TSLA: { type: 'equity', regions: { 美國: 1 } },
  SPACEX: { type: 'equity', regions: { 美國: 1 } },
  SPCX: { type: 'equity', regions: { 美國: 1 } },
  SMSN: { type: 'equity', regions: { 韓國: 1 } },
  SGLD: { type: 'gold', regions: {} },
  GLD: { type: 'gold', regions: {} },
  IAU: { type: 'gold', regions: {} },
  '00719B': { type: 'bond', regions: {} },
  '00720B': { type: 'bond', regions: {} }
};
/** ETF/持股 → 成分（型別、區域穿透）。表上沒有的走個股名單與使用者選的國家。 @param {Holding} h */
// ⚠️ export 供考題直測（2026-08-05）：這份 COMPOSITION 與 public/modules/portfolio-exposure.js
// 的同名複本是刻意同步點，必須逐鍵完全相等——兩邊都拿得到 compOf 才比對得起來。
// 病因：夜班突變體檢把後端的 KWEB 從「中國」改成「美國」，1487 題全綠——
// 中國**軟上限**（投資原則 v1，預設 15%：超標＝提醒凍結加碼、不強制賣）就此無聲失效，
// 而投組頁照樣顯示中國曝險。
export const compOf = (h) => COMPOSITION[normalizePortfolioSymbol(h.symbol)] || compositionOutsideTable(h);

// 解析 YYYY-MM-DD 為「本地時區」的 Date：new Date('YYYY-MM-DD') 會被當 UTC，在 UTC 以西時區差一天。
/** @param {Date|string|number} d @returns {Date} */
function parseLocalDate(d) {
  if (d instanceof Date) return d;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? ''));
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(d);
}

/** 月份鍵 YYYY-MM。日期字串直接取前 7 碼、免受時區影響。 @param {Date|string=} d @returns {string} */
export function monthKey(d = new Date()) {
  if (typeof d === 'string') { const m = /^(\d{4})-(\d{2})/.exec(d); if (m) return `${m[1]}-${m[2]}`; }
  const dt = parseLocalDate(d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

/** 距今幾天（負數＝已過期）；無日期回 Infinity。 @param {string=} dateStr @returns {number} */
function daysUntil(dateStr) {
  if (!dateStr) return Infinity;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const target = parseLocalDate(dateStr); target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function formatDateWithWeekday(dateStr) {
  const d = parseLocalDate(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr || '';
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  return `${dateStr} (${weekdays[d.getDay()]})`;
}

// 距離「每月某日」還有幾天（用於信用卡繳款日）
/** @param {number|string=} day @returns {number} */
function daysUntilDayOfMonth(day) {
  const dd = Number(day);
  if (!dd || dd < 1 || dd > 31) return Infinity;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const lastDay = (y, m) => new Date(y, m + 1, 0).getDate();   // 該月最後一天（m 可溢位，Date 自動進位年份）
  const clamped = (y, m) => new Date(y, m, Math.min(dd, lastDay(y, m)));   // 繳款日 31 在小月＝月底（銀行慣例）
  let target = clamped(today.getFullYear(), today.getMonth());
  if (target < today) target = clamped(today.getFullYear(), today.getMonth() + 1);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

/** YYYY-MM-DD（本地時區）。 @param {Date} d */
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** 今天起第 n 天是哪一天（YYYY-MM-DD，本地時區）。 @param {number} n */
export function dateInDays(n) {
  const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n);
  return isoDay(d);
}

/** 這個月的最後一天。 @param {Date=} now */
const monthEnd = (now = new Date()) => isoDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));

// 把訂閱換算成「每月平均」成本
/** @param {Subscription} sub @returns {number} */
function monthlyCost(sub) {
  const amt = Number(sub.amount || 0);
  if (sub.cycle === 'lifetime') return 0;
  if (sub.cycle === 'yearly') return amt / 12;
  if (sub.cycle === 'semiannual') return amt / 6;
  if (sub.cycle === 'quarterly') return amt / 3;
  return amt;
}

// 訂閱是否仍在使用（active 或 ending）——與前端 subscriptions.js subStatus 同口徑（同步點）。
// 停用日已過（daysUntil ≤ 0）或明確停用＝不算；用於總覽付款時程底下「固定訂閱 N 項」的項數，避免與訂閱頁打架。
/** @param {Subscription} sub @returns {boolean} */
function subActive(sub) {
  if (sub.status === 'ended' || sub.active === false) return false;
  if (sub.status === 'ending' || sub.endsOn) return daysUntil(sub.endsOn) > 0;
  return true;
}

// 某訂閱在指定月份實際應計入的攤提（與前端 subscriptions-model.js costForMonth 同口徑）：
// 停用當月的月繳不計、季/年繳按停用日天數比例。（同步點：兩處邏輯須一致，
// 由 test/subscriptions-model.test.js 前後端對照考題鎖住）
/** @param {Subscription} sub @param {string} mk 月份 YYYY-MM @returns {number} */
export function subCostForMonth(sub, mk) {   // export 供 Q4 攤提直測（自主體檢）
  if (sub.cycle === 'lifetime') return 0;
  // 缺 since 的舊資料退 RECORD_START 地板（走散點①修正，Codex 修正單＋William 照准 2026-07-24）：
  // 與前端 costForMonth 同口徑——「沒有起算資料時，不虛構 2026-06 以前的歷史費用」。
  // 現行資料零缺 since＝零現行影響；防的是未來還原舊備份＋算歷史月時兩頁數字不同。
  const since = sub.since || RECORD_START;
  if (mk < since) return 0;
  const base = monthlyCost(sub);
  const endsOn = sub.endsOn || '';
  if (!endsOn) return (sub.active === false || sub.status === 'ended') ? 0 : base;
  const endMk = endsOn.slice(0, 7);
  if (endMk < mk) return 0;
  if (sub.cycle === 'monthly') return endMk === mk ? 0 : base;
  if (endMk === mk) {
    // 停用當月按天數比例：分母用**該月實際天數**（自主體檢，使用者定 2026-07-22）——
    // 舊寫死 30 天讓 2/28 滿月停用被算成 28/30≈93%（該月都在用卻打折）。同步點：subscriptions-model.js costForMonth／公式文案。
    const [ey, em] = mk.split('-').map(Number);
    const dim = new Date(ey, em, 0).getDate();
    return base * Math.min(Number(endsOn.slice(8, 10)) || dim, dim) / dim;
  }
  return base;
}

// 匯率表＝public/modules/fx-rates.js 的唯一實作（丙：上次抓到的 → 預設值；不支援的幣別才不計入）。
/** @param {Db} db */
/**
 * 名稱、id 不直接 String()：名稱欄沒有型別規格（validateImportItem 對它不剔除），經 API 或備份可存成物件；
 * {"toString":null} 這種值 String() 會拋錯，整個 /api/summary 跟著 500、總覽讀不到。不是文字就當空字串。
 * @param {unknown} v
 */
export const textOf = (v) => typeof v === 'string' ? v : (typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
function fxRates(db) { return resolveFxTable(db.settings || {}); }
// 持股成本：優先用「均價 × 股數」，沒有均價才退回舊的總成本欄位
/** @param {Holding} h @returns {number} */
function holdingCost(h) {
  if (h.avgCost != null && h.avgCost !== '') return Number(h.avgCost) * Number(h.quantity || 0);
  return Number(h.cost || 0);
}

/** @param {Db} db */
export function computeAssets(db) {
  const rates = fxRates(db);
  const usage = fxUsageTracker();
  /** 換成台幣的每一筆，最後才一次加（addUp）：帳戶的先後不可以決定畫面上寫 10 萬還是 11 萬。 @type {number[]} */
  const owned = [], /** @type {number[]} */ owed = [];
  const aimed = aimedClasses(db.assetTargets);
  /** cls＝資產配置頁與配置提醒的分法，group＝總覽的分法：自己打的字有設目標時兩個不一樣。 @type {{ cls: string, group: string, name: string, currency: string, value: number }[]} */
  const parts = [];      // 逐項留底，給總覽往下拆（lib/overview.js）：跟合計同一趟算，才不會對不起來
  /** 算進資產、還有錢的帳戶。設定目標的視窗邊填邊算、insights.js 認換了名字的提醒，都要再分一次類：用這一份，不自己挑帳戶，少一個條件就會把沒有算進去的也當成有錢。
   *  類別和種類照原本存的給，才能用同一支 allocationClass() 分。 @type {{ class: unknown, type: unknown, value: number }[]} */
  const accounts = [];
  /** @type {[string, number][]} */
  const debts = [];
  /** @type {Record<string, number[]>} */
  const values = Object.create(null);   // 資產類別是使用者文字：class='toString' 時普通物件的 || 0 撈到原型函式、金額變字串（Codex r6#3）
  // 帳戶（現金/黃金等，各幣別換算台幣）
  for (const a of db.accounts || []) {
    const f = fxFor(rates, a.currency);
    if (Number(a.balance || 0) !== 0) usage.note(f, LIABILITY_TYPES.has(a.type || '') || Number(a.balance || 0) < 0);   // 有曝險才登記
    if (f.missing) continue;   // 不支援的幣別＝無法換算、不計入（丙③）；預設匯率的照常計入（丙②）
    const bal = tidy(Number(a.balance || 0) * f.rate);
    if (LIABILITY_TYPES.has(a.type || '') || bal < 0) {
      owed.push(Math.abs(bal));
      if (bal) debts.push([textOf(a.name), Math.abs(bal)]);
    } else {
      owned.push(bal);
      const cls = allocationClass(a, aimed), group = accountClass(a);
      (values[cls] ??= []).push(bal);
      if (bal) { parts.push({ cls, group, name: textOf(a.name), currency: f.cur, value: bal }); accounts.push({ class: a.class, type: a.type, value: bal }); }
    }
  }
  // 投資組合持股自動併入，避免手動重複記帳。
  // 股/債/金分類走 COMPOSITION（compOf，與投組頁同口徑）；表上沒有的依序看個股名單、層、使用者選的國家。
  for (const h of db.holdings || []) {
    const f = fxFor(rates, h.currency);   // 缺 currency 預設台幣（與帳戶端一致），避免台股被當美元灌 32 倍
    if (Number(h.quantity || 0) !== 0) usage.note(f);   // 零股數不算曝險
    if (f.missing) continue;   // 不支援的幣別才不計入（丙③）
    const v = tidy(Number(h.price || 0) * Number(h.quantity || 0) * f.rate);
    const type = compOf(h).type;
    const cls = type === 'bond' ? '債券' : type === 'gold' ? '黃金' : '股票';
    (values[cls] ??= []).push(v);
    if (v) parts.push({ cls, group: cls, name: [textOf(h.symbol), textOf(h.name)].filter(Boolean).join(' '), currency: f.cur, value: v });
    owned.push(v);
  }
  /** @type {Record<string, number>} */
  const byClass = Object.create(null);
  for (const cls of Object.keys(values)) byClass[cls] = addUp(values[cls]);
  return { assets: addUp(owned), liabilities: addUp(owed), netWorth: addUp([...owned, ...owed.map(each => -each)]), byClass, parts, accounts, debts, defaultFx: usage.defaultFx(), missingFx: usage.missingFx() };
}

// 帳本歸屬判準：**唯一一份住在 public/modules/categories.js（isCardTx）**，這裡轉供後端（服務層/測試
// 從 derive 拿），前端直接 import categories.js——同一份定義，沒有前後端同步點。
export { isCardTx as isCardLedger };

/** 平常的收支：標成「一次性」的不算在內，另外由 computeOneOff 列出。 @param {Db} db @param {string=} mk @returns {{month:string, income:number, expense:number, net:number}} */
export function computeCashflow(db, mk = monthKey()) { return sumFlow(db, mk, false); }

/** 同一個月裡標成「一次性」的那幾筆。 @param {Db} db @param {string=} mk @returns {{month:string, income:number, expense:number, net:number, count:number}} */
export function computeOneOff(db, mk = monthKey()) {
  const count = (db.transactions || []).filter(t => isOneOff(t) && t.date && monthKey(t.date) === mk).length;
  return { ...sumFlow(db, mk, true), count };
}

/** @param {Db} db @param {string} mk @param {boolean} oneOff 只加一次性的，還是只加平常的 */
function sumFlow(db, mk, oneOff) {
  let income = 0, expense = 0;
  for (const t of db.transactions || []) {
    if (isCardTx(t) || isOneOff(t) !== oneOff) continue;   // 信用卡消費明細帳本不進現金流（三層重構；繳卡費那筆才是現金流出）
    if (!t.date) continue;                    // 沒日期的交易不歸入任何月份（否則 monthKey() 會誤算進當月）
    if (monthKey(t.date) !== mk) continue;
    if (t.type === 'income') income += Number(t.amount || 0);
    else if (t.type === 'expense') expense += Number(t.amount || 0);   // 只算明確支出；transfer（內轉）等其他型別不計入
  }
  return { month: mk, income, expense, net: income - expense };
}

/** 到 currentMonth 為止的 limit 個月，舊的在前；月份不合法回空陣列。 @param {string=} currentMonth @param {number=} limit @returns {string[]} */
function lastMonths(currentMonth = monthKey(), limit = 12) {
  if (!isRealMonth(currentMonth)) return [];
  const match = /^(\d{4})-(\d{2})$/.exec(currentMonth);
  if (!match) return [];
  const count = Math.max(1, Math.floor(Number(limit) || 12));
  const currentOrdinal = Number(match[1]) * 12 + Number(match[2]) - 1;
  return Array.from({ length: count }, (_, index) => {
    const ordinal = currentOrdinal - count + 1 + index;
    const year = Math.floor(ordinal / 12);
    const month = ordinal - year * 12 + 1;
    return `${year}-${String(month).padStart(2, '0')}`;
  });
}

/**
 * 總覽近月現金流：逐月一律回到 computeCashflow 單一公式。
 * 只畫視窗內第一筆到最後一筆真的收入／支出（一次性的不算，只有它的月份不是平常收支的 0）；中間空月保留 0，前後沒有記帳的月份都不偽裝成零收支。
 * @param {Db} db
 * @param {string=} currentMonth
 * @param {number=} limit
 */
export function computeCashflowHistory(db, currentMonth = monthKey(), limit = 12) {
  const months = lastMonths(currentMonth, limit);
  const monthSet = new Set(months);
  let firstRecorded = '', lastRecorded = '';
  for (const t of db.transactions || []) {
    if (isCardTx(t) || isOneOff(t) || !isRealDate(t.date) || !['income', 'expense'].includes(t.type || '')) continue;
    const mk = monthKey(t.date);
    if (!monthSet.has(mk)) continue;
    if (!firstRecorded || mk < firstRecorded) firstRecorded = mk;
    if (!lastRecorded || mk > lastRecorded) lastRecorded = mk;
  }
  if (!firstRecorded) return [];
  return months.filter(mk => mk >= firstRecorded && mk <= lastRecorded).map(mk => computeCashflow(db, mk));
}

// ---- 月度回顧：消費視角（卡帳＋現金流帳）----

/**
 * 「同卡」優先用 stmtRef 第一段的卡片 id（改卡名也不會變）；
 * 非帳單交易才退回 account 名稱。沒有可證明的帳戶就不配，寧可擱置也不亂抵。
 * @param {any} t @returns {string}
 */
function consumptionAccountKey(t) {
  if (isCardTx(t) && t?.stmtRef) {
    const ref = String(t.stmtRef);
    const i = ref.indexOf('|');
    if (i > 0) return `card:${ref.slice(0, i)}`;
  }
  const account = nameOrBlank(t?.account).trim();
  return account ? `account:${account}` : '';
}

/** @param {any} t @returns {string} */
function paymentDescription(t) {
  return origFromStmtRef(t?.stmtRef) || String(t?.note || '');
}

/**
 * 退款配對（純函式，不寫 db）：每筆退款配「同卡＋同細身分＋同額＋日期較早」的最近一筆未配消費，一對一。
 * 部分退款或無法證明的退款寧可列為未對應，絕不猜測。每次用當下全庫重配 → 先匯退款、後補舊月消費會自癒。
 * ⚠️ **同步點**：月度回顧（consumptionByMonth）與信用卡費頁的消費歸屬／退款標記（/api/refund-pairs）
 * 共用這一份判準，配對規則只能改這裡——分成兩份實作就會走散（同一筆退款兩頁抵到不同月）。
 * ⚠️ 負數列分**三格**（順序不可調換）：繳款 → 回饋 → 退款候選。繳款先判＝今天被當繳款的列行為零位移；
 * 回饋（點數折抵）不是把某筆消費的錢退回來，所以不進配對池、也不抵減任何一個月的消費（使用者定 2026-08-06）。
 * @param {Db|any} db
 * @returns {{purchases: any[], pairs: Array<{purchase:any, refund:any}>, unmatchedRefunds: Array<{id:string,date:string,amount:number,account:string,storeKey:string,store:string}>, rewards: Array<{id:string,date:string,amount:number,account:string,storeKey:string,store:string}>, aside: any[]}}
 */
export function pairRefunds(db) {
  /** @type {any[]} */
  const purchases = [];
  /** @type {any[]} */
  const refunds = [];
  /** @type {any[]} */
  const rewardRows = [];

  for (const t of db?.transactions || []) {
    if (!t || t.type !== 'expense' || !isRealDate(t.date) || !isTwdConsumption(t)) continue;
    const amount = Number(t.amount);
    if (!Number.isFinite(amount) || amount === 0) continue;
    const category = String(t.category || '').trim();
    // 銀行繳卡費的分類刻意留空，卡帳舊資料可能留「繳款/退款」；兩者都不是消費。
    if (!category || category === '繳款/退款') continue;
    if (amount < 0) {
      // 三格，順序不可調換：繳款優先（既有行為零位移）→ 回饋（不是退款、不進配對池）→ 其餘才是退款候選。
      const desc = paymentDescription(t);
      // 具名調整列（isAdjustment＝AI 帳單的等式項，Grok 掃#4）不是繳款：「自動扣繳回饋金」
      // 命中繳款字樣也照樣進下面的回饋/退款分格——被 continue 掉＝消費分析當這筆抵減沒發生
      if (!t.isAdjustment && isCardPayment(desc)) continue;
      if (isRewardCredit(desc)) { rewardRows.push(t); continue; }
      refunds.push(t);
      continue;
    }
    purchases.push(t);
  }

  /** @type {Map<string, any[]>} */
  // 配對身分（Codex 複審 2026-07-26）：**不用彙總鑰匙**（加油站／停車費會讓不同店家撞成同一把、
  // 退款配到別家店的消費）。有帳單原文就用原文算細身分；沒有原文（手動記帳）時彙總鑰匙一律不可配對。
  /** @param {any} t @returns {string} */
  const refundPairIdentity = (t) => {
    const orig = origFromStmtRef(t?.stmtRef);
    return orig ? refundPairKeyOf(orig) : refundPairKeyOfStoreKey(t?.storeKey);
  };
  const candidates = new Map();
  for (const purchase of purchases) {
    const account = consumptionAccountKey(purchase);
    const storeKey = refundPairIdentity(purchase);
    if (!account || !storeKey) continue;
    const key = JSON.stringify([account, storeKey, Number(purchase.amount)]);
    const list = candidates.get(key) || [];
    list.push(purchase);
    candidates.set(key, list);
  }
  for (const list of candidates.values()) {
    list.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id || '').localeCompare(String(b.id || '')));
  }

  /** @type {Set<any>} */
  const paired = new Set();
  /** @type {Array<{purchase:any, refund:any}>} */
  const pairs = [];
  /** @type {Array<{id:string,date:string,amount:number,account:string,storeKey:string,store:string}>} */
  const unmatchedRefunds = [];
  /** 對不到的退款與回饋的原始那幾筆：要認「是不是同一筆」只能比這個，匯入的備份可以沒有 id、也可以重複。 @type {any[]} */
  const aside = [];
  refunds.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id || '').localeCompare(String(b.id || '')));
  for (const refund of refunds) {
    const account = consumptionAccountKey(refund);
    const storeKey = refundPairIdentity(refund);
    const key = account && storeKey ? JSON.stringify([account, storeKey, Math.abs(Number(refund.amount))]) : '';
    const list = key ? (candidates.get(key) || []) : [];
    let purchase = null;
    for (let i = list.length - 1; i >= 0; i--) {
      if (!paired.has(list[i]) && String(list[i].date) < String(refund.date)) { purchase = list[i]; break; }
    }
    if (purchase) {
      paired.add(purchase);
      pairs.push({ purchase, refund });
    } else {
      unmatchedRefunds.push(negativeRowSummary(refund, '未命名退款'));
      aside.push(refund);
    }
  }
  // 回饋與未對應退款**同一個形狀、同一個口徑（全庫不分月）**：兩者都是「有這筆錢、但沒有抵到任何一筆消費」，
  // 畫面並排講。⚠️ 形狀不一致過（改版時踩過）：回饋若只回選定月，畫面上那筆錢會在某些月份整個消失。
  rewardRows.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id || '').localeCompare(String(b.id || '')));
  const rewards = rewardRows.map((t) => negativeRowSummary(t, '未命名回饋'));
  return { purchases, pairs, unmatchedRefunds, rewards, aside: [...aside, ...rewardRows] };
}

/**
 * 負數列的畫面摘要（未對應退款與回饋共用一份，免得兩邊欄位漂）。金額一律取絕對值＝畫面講「有多少錢」。
 * @param {any} t @param {string} fallbackName @returns {{id:string,date:string,amount:number,account:string,storeKey:string,store:string}}
 */
function negativeRowSummary(t, fallbackName) {
  return {
    id: String(t.id || ''), date: String(t.date), amount: Math.abs(Number(t.amount)),
    account: nameOrBlank(t.account), storeKey: String(t.storeKey || ''),
    store: String(t.note || t.storeKey || fallbackName),
  };
}

/**
 * 兩帳聯集的「消費視角」純計算積木：消費算在消費當月，配對成功的退款回頭抵減**該消費的月份**。
 * 配對本身見 `pairRefunds`（同步點）。
 * @param {Db|any} db
 * @returns {{byMonth: Record<string, Record<string, {total:number, subs:Record<string, number>}>>, unmatchedRefunds: Array<{id:string,date:string,amount:number,account:string,storeKey:string,store:string}>, rewards: Array<{id:string,date:string,amount:number,account:string,storeKey:string,store:string}>, aside: any[]}}
 */
export function consumptionByMonth(db) {
  /** @type {Record<string, Record<string, {total:number, subs:Record<string, number>}>>} */
  const byMonth = Object.create(null);
  const { purchases, pairs, unmatchedRefunds, rewards, aside } = pairRefunds(db);

  /** @param {any} t @param {number} delta */
  const add = (t, delta) => {
    const mk = monthKey(t.date);
    const category = String(t.category || '').trim();
    const subcategory = String(t.subcategory || '').trim() || '（未分子類）';
    const cats = byMonth[mk] || (byMonth[mk] = Object.create(null));
    const row = cats[category] || (cats[category] = { total: 0, subs: Object.create(null) });
    row.total = Math.max(0, row.total + delta);
    row.subs[subcategory] = Math.max(0, (row.subs[subcategory] || 0) + delta);
  };
  // 一次性的整筆不進消費。配成一對的兩筆，只要有一筆是一次性就不抵：
  // 標了消費，退款再抵會扣到同分類其他筆的錢；標了退款，它就跟現金流一樣不算在平常裡
  for (const purchase of purchases) if (!isOneOff(purchase)) add(purchase, Number(purchase.amount));
  // 抵減順序＝pairRefunds 的配對順序（退款日→id），與拆分前逐字相同：add 有 Math.max(0,…) 夾底，順序會影響結果
  for (const { purchase, refund } of pairs) if (!isOneOff(purchase) && !isOneOff(refund)) add(purchase, -Math.abs(Number(refund.amount)));

  return { byMonth, unmatchedRefunds, rewards, aside };
}

/** @param {Date} now @returns {string[]} */
function settledMonthKeys(now) {
  const keys = [];
  for (let i = 6; i >= 1; i--) keys.push(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  return keys;
}

/**
 * 最近過完的那個月，收入減支出是多少。不看還沒過完的這個月：月初先付房租、薪水還沒進來會虛驚；過了月底才匯對帳單的，又永遠等不到。
 * waiting＝平常都有匯銀行對帳單、那個月現在沒有：帳上只有自己記的那幾筆，差多少不是真的（跟消費回顧說的同一個答案）。
 * @param {Db} db
 */
export function lastMonthFlow(db) {
  const months = settledMonthKeys(new Date()), month = months[months.length - 1];
  return { month, net: computeCashflow(db, month).net, waiting: bankMissing(db, months).includes(month) };
}

/**
 * 月度回顧 API 的純資料形狀：前六個過完的月份（不含本月）、選定月分類與現金流。帳單到齊了沒看 lib/bills-in.js。
 * @param {Db|any} db @param {string=} requestedMonth @param {Date=} now
 */
export function buildMonthlyReview(db, requestedMonth = '', now = new Date()) {
  const consumption = consumptionByMonth(db);
  const candidates = settledMonthKeys(now);
  const seen = new Set(), usual = new Set();   // usual＝有平常收支的月份；只有一次性的月份列得出來、但不能當成「花了 0 元」拿去平均
  for (const t of db?.transactions || []) {
    if (!t || !isRealDate(t.date) || !isTwdConsumption(t) || !['income', 'expense'].includes(t.type)) continue;
    const mk = monthKey(t.date);
    if (candidates.includes(mk)) seen.add(mk);
    if (!isOneOff(t)) usual.add(mk);
  }
  // 記帳開始前的月份不補 0 假資料；開始後的中間空檔則保留、標成無資料。
  const firstSeen = candidates.findIndex(mk => seen.has(mk));
  const visibleKeys = firstSeen < 0 ? [] : candidates.slice(firstSeen), lacking = missingBills(db, visibleKeys, monthKey(now));
  const months = visibleKeys.map(mk => {
    const cats = consumption.byMonth[mk] || Object.create(null);
    const total = Object.values(cats).reduce((sum, row) => sum + Number(row.total || 0), 0);
    return { month: mk, total, hasData: seen.has(mk), lacking: lacking.get(mk) ?? null, onlyOneOff: seen.has(mk) && !usual.has(mk) };
  });
  // 預設先看最近一個真的有消費、帳單也到齊的月份；都沒到齊才看最近有消費的。
  // 使用者明確點選的月份仍照原樣尊重，即使該月為空。
  const spent = [...months].reverse().filter(row => Number(row.total) > 0), latestWithConsumption = (spent.find(row => !row.lacking) ?? spent[0])?.month;
  const selectedMonth = visibleKeys.includes(requestedMonth) ? requestedMonth : (latestWithConsumption || visibleKeys.at(-1) || null);
  const selectedCats = selectedMonth ? (consumption.byMonth[selectedMonth] || Object.create(null)) : Object.create(null);
  const selectedTotal = Object.values(selectedCats).reduce((sum, row) => sum + Number(row.total || 0), 0);
  const categories = Object.entries(selectedCats)
    .filter(([, row]) => Number(row.total) > 0)
    .map(([name, row]) => ({
      name, amount: Number(row.total), pct: selectedTotal > 0 ? Number(row.total) / selectedTotal * 100 : 0,
      subcategories: Object.entries(row.subs || Object.create(null))
        .filter(([, amount]) => Number(amount) > 0)
        .map(([subName, amount]) => ({ name: subName, amount: Number(amount), pct: Number(row.total) > 0 ? Number(amount) / Number(row.total) * 100 : 0 }))
        .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'zh-Hant')),
    }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'zh-Hant'));
  const baseCashflow = selectedMonth ? computeCashflow(db, selectedMonth) : { month: '', income: 0, expense: 0, net: 0 };
  // 銀行那本這個月有幾筆（rows，內轉與一次性也算）、其中幾筆是日常收支（daily，跟 computeCashflow 加總的是同一批）
  const rows = (db?.transactions || []).filter(t => t?.date && !isCardTx(t) && monthKey(t.date) === selectedMonth), daily = rows.filter(t => !isOneOff(t) && ['income', 'expense'].includes(t.type));
  const cashflow = { ...baseCashflow, rows: rows.length, daily: daily.length, overdraft: baseCashflow.net < 0, overdraftAmount: Math.max(0, -baseCashflow.net) };
  const unmatchedTotal = consumption.unmatchedRefunds.reduce((sum, row) => sum + row.amount, 0);
  const rewardTotal = consumption.rewards.reduce((sum, row) => sum + row.amount, 0);
  // 沒算進消費的共幾筆：對不到的退款也可能被標成一次性，那一筆兩邊都列，合計只算一次
  const oneOff = computeOneOff(db, selectedMonth || ''), stray = strayCardPayments(db, selectedMonth || '', monthKey(now)), both = consumption.aside.filter(t => isOneOff(t) && monthKey(t.date) === selectedMonth).length;
  return {
    months, selectedMonth,
    selected: { total: selectedTotal, categories, cashflow, oneOff, stray },
    excluded: { count: stray.count + oneOff.count + consumption.unmatchedRefunds.length + consumption.rewards.length - both, both },
    unmatchedRefunds: { count: consumption.unmatchedRefunds.length, total: unmatchedTotal, items: consumption.unmatchedRefunds },
    // ⚠️ 與 unmatchedRefunds 同為**全庫不分月**：選定月只涵蓋近六個月，回饋若跟著選定月走，
    //    落在窗口外的回饋會在畫面上完全看不見——而它同時已經被移出未對應退款清單＝那筆錢憑空消失。
    rewards: { count: consumption.rewards.length, total: rewardTotal, items: consumption.rewards },
  };
}

/**
 * 手上的現金：活存、定存、券商裡還沒投資的現金，外幣換成台幣（本人 2026-12-19 改成連外幣一起算，先前只算台幣）。
 * 就是總覽資產配置「現金」那一類裡面的帳戶，從 computeAssets() 拿，不自己再挑一次，同一頁的兩個「現金」才會是同一個數字：
 * 類別填「黃金」的存摺不算，登記在資產配置頁、類別填「現金」的要算；餘額是負的與負債不算，那是借款；換不了匯率的幣別也不算。
 * @param {Db} db @returns {{total:number, twd:number, accounts:{name:string, currency:string, value:number}[]}}
 */
export function cashOnHand(db) {
  const accounts = computeAssets(db).parts.filter(part => part.group === '現金').map(({ name, currency, value }) => ({ name, currency, value }));
  const sum = (/** @type {typeof accounts} */ list) => addUp(list.map(a => a.value));
  return { total: sum(accounts), twd: sum(accounts.filter(a => a.currency === 'TWD')), accounts };
}

// 過去幾個月的平均支出（給緊急預備金計算用）。窗口＝6 個月（使用者定 2026-07-20）。只算「有現金流資料的月份」（下面 counted 判斷）＝
// 影響分析點名的保險：只記了卡帳、銀行帳單還沒匯的「半記錄月」不會被當成零支出月拉低平均。
/** @param {Db} db @param {number=} months @returns {number} */
export function avgMonthlyExpense(db, months = 6) {
  const now = new Date();
  const keys = [];
  for (let i = 1; i <= months; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push(monthKey(d));
  }
  let total = 0, counted = 0;
  for (const k of keys) {
    const cf = computeCashflow(db, k);
    // 有任何平常收支的月份才算（含真正零支出月；只有一次性的月份不算，免得被當成零支出拉低平均）；完全沒資料的月份（開始記帳前）才略過
    if (cf.income > 0 || cf.expense > 0) { total += cf.expense; counted++; }
  }
  // 沒有歷史資料時，退而求其次用訂閱+本月支出估
  if (counted === 0) {
    // 與總覽「本月固定訂閱」同口徑（subCostForMonth：已停用/停用當月月繳/超期都計 0），避免把已停用訂閱算進緊急預備金
    const nowMk = monthKey();
    const subs = (db.subscriptions || []).reduce((s, x) => s + subCostForMonth(x, nowMk), 0);
    return Math.max(computeCashflow(db).expense, subs);
  }
  return total / counted;
}

// 過去六個月「信用卡帳本」平均淨消費（緊急預備金過渡期保險用；只算有卡消費的月份，比照 avgMonthlyExpense）。
// 三層重構 stage1→3 空窗期：真實支出多在 card 帳本、還沒經銀行對帳單的繳卡費進現金流——用它偵測「現金流
// 支出基礎是否低估了真實花費」。銀行對帳單匯入後這條保險自然失效（cashflow 支出會追上）。
// 退款保留負數、刻意抵減消費：安全網要比較實際淨花費；若改用毛額，退款後仍會長期高估並反覆誤報。
/** @param {Db} db @param {number=} months @returns {number} */
function avgMonthlyCardExpense(db, months = 6) {
  const now = new Date();
  let total = 0, counted = 0;
  for (let i = 1; i <= months; i++) {
    const mk = monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1));
    let exp = 0;
    for (const t of db.transactions || []) {
      if (!isCardTx(t) || t.type !== 'expense') continue;
      if (!t.date || monthKey(t.date) !== mk) continue;
      exp += Number(t.amount || 0);
    }
    if (exp > 0) { total += exp; counted++; }
  }
  return counted ? total / counted : 0;
}

/** @param {number[]} values @returns {number|null} */
function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** @param {string} mk @returns {number} */
function monthOrdinal(mk) {
  const [year, month] = mk.split('-').map(Number);
  return year * 12 + month - 1;
}

/**
 * 淨值目標的兩種到達速度。兩把尺刻意分開：
 * - savingsSpeed：最近六個已結束月的現金流結餘中位數，只反映收入－支出。
 * - netWorthSpeed：月快照變化中位數，包含市場、匯率與帳戶更新。
 * 兩者都至少要三個月份；速度不為正時不硬算負月數或 Infinity。
 * @param {Db} db
 * @param {Date=} now
 * @returns {null|{
 *   target:number,current:number,gap:number,progressPct:number,reached:boolean,
 *   savingsSpeed:number|null,netWorthSpeed:number|null,
 *   monthsSavings:number|null,monthsNetWorth:number|null,
 *   savingsSamples:number,netWorthSamples:number,insufficient:boolean
 * }}
 */
export function computeGoalTracking(db, now = new Date()) {
  const rawTarget = db.settings?.netWorthTarget;
  if (typeof rawTarget !== 'number' || !Number.isFinite(rawTarget) || rawTarget <= 0) return null;

  const target = rawTarget;
  const current = computeAssets(db).netWorth;
  const gap = Math.max(0, target - current);
  const reached = current >= target;
  const progressPct = Math.max(0, Math.min(100, current / target * 100));
  const candidateMonths = settledMonthKeys(now);
  const candidateSet = new Set(candidateMonths);

  // 只把真的有收入／支出列的月份當樣本；信用卡消費帳本、內轉與一次性都不算現金結餘。
  const cashflowMonths = new Set();
  for (const t of db.transactions || []) {
    if (isCardTx(t) || isOneOff(t) || !isRealDate(t.date) || !['income', 'expense'].includes(t.type || '')) continue;
    const mk = monthKey(t.date);
    if (candidateSet.has(mk)) cashflowMonths.add(mk);
  }
  const savingsValues = candidateMonths
    .filter(mk => cashflowMonths.has(mk))
    .map(mk => computeCashflow(db, mk).net);
  const savingsSamples = savingsValues.length;
  const rawSavingsSpeed = savingsSamples >= 3 ? median(savingsValues) : null;
  const savingsSpeed = rawSavingsSpeed != null && rawSavingsSpeed > 0 ? rawSavingsSpeed : null;

  // 正常流程同月只有一筆快照；若舊備份意外重複，保留日期較新的那筆，避免同月自己互減。
  /** @type {Map<string, {month:string,date?:string,netWorth:number}>} */
  const snapshotsByMonth = new Map();
  for (const snap of db.snapshots || []) {
    if (!snap || !isRealMonth(snap.month) || !candidateSet.has(snap.month)
      || typeof snap.netWorth !== 'number' || !Number.isFinite(snap.netWorth)) continue;
    const old = snapshotsByMonth.get(snap.month);
    if (!old || String(snap.date || '') >= String(old.date || '')) {
      snapshotsByMonth.set(snap.month, { month: snap.month, date: snap.date, netWorth: snap.netWorth });
    }
  }
  const snapshots = [...snapshotsByMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  const netWorthSamples = snapshots.length;
  const netWorthChanges = [];
  for (let i = 1; i < snapshots.length; i++) {
    const monthGap = monthOrdinal(snapshots[i].month) - monthOrdinal(snapshots[i - 1].month);
    // 直接減，淨資產沒動過也會剩一點點正的尾數，寫成幾兆個月以後才到
    if (monthGap > 0) netWorthChanges.push(changeOf(snapshots[i].netWorth, snapshots[i - 1].netWorth) / monthGap);
  }
  const rawNetWorthSpeed = netWorthSamples >= 3 ? median(netWorthChanges) : null;
  const netWorthSpeed = rawNetWorthSpeed != null && rawNetWorthSpeed > 0 ? rawNetWorthSpeed : null;

  return {
    target, current, gap, progressPct, reached,
    savingsSpeed, netWorthSpeed,
    monthsSavings: reached ? 0 : (savingsSpeed != null ? gap / savingsSpeed : null),
    monthsNetWorth: reached ? 0 : (netWorthSpeed != null ? gap / netWorthSpeed : null),
    savingsSamples, netWorthSamples,
    insufficient: savingsSamples < 3 && netWorthSamples < 3,
  };
}

// 未來付款時間軸（功能候選 1-4）：把卡費繳款日、訂閱續費、保費繳費排成一條。
// ⚠️ 收錄判準刻意跟提醒規則（computeReminders 第 4、4b、5 段）與訂閱頁續費時間線（subscriptions.js
//    timelinePoints＋subStatus）同口徑：即將停用、已停用、終身的訂閱不續費；只收 credit 卡。口徑一分岔，
//    同一筆在總覽時間軸、提醒牆與訂閱頁會講不同的話。
// ⚠️ 只收「今天起、horizon 天內」：已過期的續費／保費由提醒牆出聲（那邊有 warn／danger 分級，見 computeReminders 第 4、5 段），
//    這裡再畫一次會把同一件事講兩遍、而且時間軸畫不出負的天數。卡費過了繳款日就是下一期，兩邊都不再提。前端說明窗照這個寫。
// ⚠️ 卡費金額只認「帳單自己印的繳款截止日」：卡片的下一個繳款日剛好等於某份已匯入帳單的 stmtDueDate，
//    才掛上那份帳單印的應繳金額（stmtDue）。不拿帳單期別（stmtMonth）去推它對哪一個繳款日——各銀行結帳／繳款
//    跨月的方式不同，推錯會把上一期的應繳金額掛到下一期的繳款日上。對不上、帳單讀不到截止日或應繳金額、
//    同一張卡同一個截止日讀到兩個不同的應繳金額，都照舊給 null（查看帳單）；寧可不給，也不給一個可能錯的數字。
//    哪張卡＝stmtRef 第一段的卡片 id（同 consumptionAccountKey：改卡名不會斷）。合計只加得到有金額的項目，
//    前端要照 unknownAmountCount 就地說明。
// ⚠️ 金額是 null 的只有卡費：訂閱、保單沒填金額照訂閱頁（subscriptions.js timelinePoints 的 Number(s.amount || 0)）
//    與保險頁（insurance.js 年繳合計的 Number(policy.premium || 0)）當 0。給 null 會讓前端把它寫成「查看帳單」、
//    算進「金額待確認」——那是卡費專用的說法，訂閱和保單沒有帳單可看。
// ⚠️ 每一項（每張卡、每筆訂閱、每張保單）只列下一次：窗口內同一項的再下一次不列、不進合計與筆數
//    （Fable 裁示：https://github.com/teacherjung/personal-finance-webapp/pull/776#issuecomment-7744984190）。
//    為什麼不往後推：訂閱、保單的帳本只存「下一次」那一個日期，保單那一欄是手填的、不會自己往後走
//    （computeReminders 第 5 段），往後推等於替使用者猜；只推卡片，同一條時間軸上三種款項就有兩套規則。
//    刻意接受的代價：今天到第 horizon 天之間同一項若有兩次，後面那一次要等前一次的日期過了才列。
//    horizon 加長，這個代價會變大，加長前先重裁（契約「未來付款時間軸」）。
/**
 * 一筆明細帶著哪份帳單的應繳金額：{ 卡片 id（stmtRef 第一段）, 帳單印的截止日, 金額 }，讀不到回 null。
 * 時間軸、匯入與整批改卡記 stmtDueAlt（lib/services/statement-import.js）共用這一份判法：被丟掉的明細「算不算
 * 證據」就等於「留在帳上的話時間軸讀不讀得到」（Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7795739881）。
 * 只認是真日子的截止日、存成數字的應繳金額：不是這兩種的值（舊備份、手改的資料）不拿來組 key 或換算——
 * {"toString":null} 這種物件一轉字串或數字就拋錯，整個 /api/summary 跟著 500（同 textOf）。
 * 截止日要是真日子：匯入與改卡也靠它找「同卡同截止日」的明細，空字串（schema 的 date 型別認它是「未設」，備份還原
 * 帶得進來）彼此相等，會把那張卡所有沒有截止日的明細都記上 stmtDueAlt（Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7805787839 1.2）。
 * isRealDate 自己先擋非字串，不另驗型別。
 * 負數（溢繳、退款後的更正版）也算一個金額：先丟掉的話，同卡同日的「舊的正數＋更正後的負數」會只剩舊的那個、
 * 被當成唯一金額掛上去（Codex #781 r1#3）；要不要顯示由時間軸配對時決定。
 * stmtDueAlt（同卡同截止日另一份帳單的不同金額，只有匯入與改卡寫）只在 stmtDue 讀得到時才算：只有它的明細
 * 算讀不到，不然「另一個金額」會被當成唯一金額。
 * @param {any} t
 * @returns {{cardId: string, dueDate: string, amounts: number[]} | null}
 */
export function billDueOf(t) {
  if (!isCardTx(t) || t?.source !== 'stmt' || !isRealDate(t?.stmtDueDate)) return null;
  const ref = typeof t.stmtRef === 'string' ? t.stmtRef : '';
  const i = ref.indexOf('|');
  const due = typeof t.stmtDue === 'number' ? t.stmtDue : NaN;
  if (i <= 0 || !Number.isFinite(due)) return null;   // 讀不到應繳金額＝這份帳單不提供金額
  const amounts = [due];
  if (typeof t.stmtDueAlt === 'number' && Number.isFinite(t.stmtDueAlt)) amounts.push(t.stmtDueAlt);   // 不轉型
  return { cardId: ref.slice(0, i), dueDate: t.stmtDueDate, amounts };
}

// now 由呼叫端帶入（預設現在），讓考題能固定「今天」，不受跨月與時區影響。
/**
 * @param {Db} db @param {Date=} now @param {number=} horizon
 * @returns {{horizonDays:number, items:{kind:'card'|'subscription'|'insurance', id:string, name:string, date:string, days:number, amount:number|null}[], total:number, unknownAmountCount:number}}
 *   amount 只有 kind 為 card 時可能是 null（沒有對得上的帳單）；unknownAmountCount 因此是「查看帳單」的卡費筆數。
 */
export function computeUpcomingPayments(db, now = new Date(), horizon = 30) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysTo = (/** @type {Date} */ d) => Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - today.getTime()) / 86400000);
  /** @type {{kind:'card'|'subscription'|'insurance', id:string, name:string, date:string, days:number, amount:number|null}[]} */
  const items = [];
  const inWindow = (/** @type {number} */ d) => Number.isFinite(d) && d >= 0 && d <= horizon;

  for (const sub of db.subscriptions || []) {
    if (sub.status === 'ended' || sub.active === false || sub.status === 'ending' || sub.endsOn) continue;
    const date = sub.nextCharge;
    if (sub.cycle === 'lifetime' || !date || !isRealDate(date)) continue;
    const d = daysTo(parseLocalDate(date));
    if (!inWindow(d)) continue;
    const amount = Number(sub.amount || 0);
    items.push({ kind: 'subscription', id: textOf(sub.id), name: textOf(sub.name), date, days: d,
      amount: Number.isFinite(amount) ? amount : 0 });
  }

  /** @type {Map<string, Set<number>>} 「卡片 id|帳單印的截止日」→ 讀到的應繳金額（Map：key 含使用者資料，不用普通物件） */
  const billDue = new Map();
  for (const t of db.transactions || []) {
    const b = billDueOf(t);
    if (!b) continue;
    const key = `${b.cardId}|${b.dueDate}`;
    const set = billDue.get(key) || new Set();
    for (const a of b.amounts) set.add(a);
    billDue.set(key, set);
  }

  for (const c of db.cards || []) {
    if ((c.type || 'credit') !== 'credit') continue;
    const dd = Number(c.dueDay);
    if (!Number.isInteger(dd) || dd < 1 || dd > 31) continue;
    // 繳款日 31 在小月＝月底（銀行慣例；與 daysUntilDayOfMonth 同口徑）
    const clamped = (/** @type {number} */ y, /** @type {number} */ m) => new Date(y, m, Math.min(dd, new Date(y, m + 1, 0).getDate()));
    let target = clamped(today.getFullYear(), today.getMonth());
    if (target < today) target = clamped(today.getFullYear(), today.getMonth() + 1);
    const d = daysTo(target);
    if (!inWindow(d)) continue;
    const dues = billDue.get(`${textOf(c.id)}|${isoDay(target)}`);
    items.push({ kind: 'card', id: textOf(c.id), name: textOf(c.name), date: isoDay(target), days: d,
      amount: dues && dues.size === 1 && [...dues][0] >= 0 ? [...dues][0] : null });
  }

  for (const p of db.insurance || []) {
    const date = p.nextPayment;
    if (!date || !isRealDate(date)) continue;
    const d = daysTo(parseLocalDate(date));
    if (!inWindow(d)) continue;
    const amount = Number(p.premium || 0);
    items.push({ kind: 'insurance', id: textOf(p.id), name: textOf(p.policyName), date, days: d,
      amount: Number.isFinite(amount) ? amount : 0 });
  }

  const KIND_ORDER = { card: 0, insurance: 1, subscription: 2 };
  items.sort((a, b) => a.days - b.days || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name, 'zh-Hant'));
  const total = items.reduce((sum, it) => sum + (it.amount ?? 0), 0);
  const unknownAmountCount = items.filter(it => it.amount == null).length;
  return { horizonDays: horizon, items, total, unknownAmountCount };
}

/** @param {Db} db @returns {Reminder[]} */
function computeReminders(db) {
  /** @type {Reminder[]} */
  const out = [];
  const s = db.settings || {};
  const riskCaps = portfolioCaps(s), limits = reminderLimits(s);

  // 0) 匯率（丙）：用了預設匯率＝照常計入、只提示（info；誤差通常不大）；不支援的幣別＝無法換算、不計入（warn，
  //    其中有負債時 danger：負債被低估、淨值可能被高估）。兩者都要讓人看見，不是默默算。
  const { defaultFx, missingFx } = computeAssets(db);
  if (defaultFx.length) {
    const n = defaultFx.reduce((sum, m) => sum + m.count, 0);
    const list = defaultFx.map(m => `${m.currency} ${m.rate}`).join('、');
    out.push({ key: 'fx-default', level: 'info', module: '投資',
      title: `有 ${n} 筆外幣部位用的是預設匯率（${list}）`,
      detail: '還沒抓到即時匯率：開 app 會自動抓（Yahoo，抓不到再走備援 API），「投資組合」頁的「更新報價」可再試（十分鐘內會沿用剛抓到的值）。匯率波動通常不大，先用預設值算的誤差可接受。' });
  }
  if (missingFx.length) {
    const n = missingFx.reduce((sum, m) => sum + m.count, 0);
    const liab = missingFx.reduce((sum, m) => sum + m.liabilities, 0);
    const curs = missingFx.map(m => m.currency).join('、');
    out.push(liab > 0
      ? { key: 'fx-missing', level: 'danger', module: '投資',
        title: `有 ${n} 筆部位的幣別（${curs}）系統不支援、無法換算，其中 ${liab} 筆是負債：負債被低估、淨值可能被高估`,
        detail: '看不見的負債最危險。請把該帳戶／持股改成系統支援的幣別（TWD／USD／GBP／JPY）。' }
      : { key: 'fx-missing', level: 'warn', module: '投資',
        title: `有 ${n} 筆部位的幣別（${curs}）系統不支援、無法換算，未計入淨值`,
        detail: '請把該帳戶／持股改成系統支援的幣別（TWD／USD／GBP／JPY）。' });
  }

  // 可能是跟他登記的另一個帳戶之間轉的錢，還算成支出或收入。放在 cashflow-negative、emergency-fund-low 前面（同樣等級的照加進去的順序排）：那兩則可能就是因為它才出現。
  const maybeOwn = ownTransfers(db).reduce((count, q) => count + q.rows.filter(row => !row.moved).length, 0);
  if (maybeOwn) out.push({ key: 'own-transfers', level: 'warn', module: '收支', title: `有 ${maybeOwn} 筆錢，可能是在你登記的帳戶之間轉的`,
    detail: '現在算成支出或收入；如果是，那幾個月的收支就不準。到「銀行收支」按「看清單」，選是不是同一個帳戶。' });

  // 1) 收支：最近過完的那個月，支出比收入多；對帳單還沒匯的先不提醒。key 帶月份：換了月是另一件事，要當成新的。
  const flow = lastMonthFlow(db);
  if (Math.round(-flow.net) > 0 && !flow.waiting) {
    out.push({ key: `cashflow-negative-${flow.month}`, level: 'warn', module: '收支', month: flow.month, title: `${Number(flow.month.slice(5))} 月支出比收入多 ${fmt(-flow.net)}`,
      detail: '看看錢花在哪。整修房子這種支出，標成「一次性」就不算進來。', until: monthEnd() });
  }

  // 2) 緊急預備金不足：分子＝所有現金（cashOnHand），分母＝過去六個月平常支出的平均。
  const { netWorth } = computeAssets(db);
  const cash = cashOnHand(db).total;
  const avgExp = avgMonthlyExpense(db);
  if (avgExp > 0) {
    const months = monthsOf(cash, avgExp);   // 總覽的卡片與說明視窗也拿它跟目標比：卡片說夠了，這裡不可以說不足
    const target = limits.emergencyFundMonths;   // 打 0 就不提醒：現金只加正的餘額，月數不會比 0 少
    if (months < target) {
      out.push({ key: 'emergency-fund-low', level: months < target / 2 ? 'danger' : 'warn', module: '收支',
        title: '緊急預備金不足',
        detail: `目前所有現金（含外幣）約可支撐 ${months.toFixed(1)} 個月，低於目標 ${target} 個月。`, until: monthEnd() });   // 平均的是過去六個月：換了月，不匯入新的也會自己變少
    }
  }
  // ⚠️ 過渡期安全網保險（三層重構 stage1→3 空窗，生存優先）：現金流帳本的支出基礎，若低於「信用卡帳本」
  // 近幾個月的平均消費，代表刷卡消費的現金流出還沒經銀行對帳單（繳卡費）進到現金流——此時可撐月數會被高估。
  // 對抗審查抓到：支出全刷卡、只匯了卡帳還沒匯銀行帳單時，緊急預備金提醒會無聲關閉；生存優先＝安全網不可無聲，
  // 明確出聲告知「這個月數偏樂觀、原因、怎麼補」。銀行對帳單匯入後繳卡費進現金流，avgExp 追上 cardAvg，此提醒自動消失。
  const cardAvg = avgMonthlyCardExpense(db);
  if (cardAvg > 0 && cardAvg > avgExp) {
    out.push({ key: 'emergency-fund-optimistic', level: 'warn', module: '收支', title: '緊急預備金月數可能被高估',
      detail: `目前支出多來自信用卡帳單（近月平均約 ${fmt(cardAvg)}），這些消費要等銀行對帳單匯入、「繳卡費」進到現金流後才會計入「可撐幾個月」。在那之前，緊急預備金的月數會偏樂觀，別完全照它放心。`, until: monthEnd() });
  }

  // 3) 資產配置偏離目標；沒設目標、或還沒有資產，就沒有東西可以比，資產配置頁這時也不比
  const drift = computeAllocation(db);
  for (const row of drift.comparable ? drift.rows : []) {
    if (limits.allocationDriftPct > 0 && Math.abs(row.diff) >= limits.allocationDriftPct) {
      out.push({ key: `alloc-drift-${row.class}`, level: 'info', module: '資產配置',
        title: `${row.class} 偏離目標 ${row.diff > 0 ? '+' : ''}${row.diff.toFixed(1)}%`,
        detail: `實際 ${row.actualPct.toFixed(1)}% vs 目標 ${row.targetPct}%，可考慮再平衡。` });
    }
  }

  // 4) 訂閱：即將停用 / 續費（7 天內）
  for (const sub of db.subscriptions || []) {
    if (!subActive(sub)) continue;   // 與訂閱頁/項數同口徑：status:'ended' 或停用日已過都不提醒
    if (sub.cycle === 'lifetime') continue;
    const id = textOf(sub.id), name = textOf(sub.name);
    const endDays = daysUntil(sub.endsOn);
    if (endDays >= 0 && endDays <= 7) {
      out.push({ key: `sub-ending-${id}`, level: 'info', module: '訂閱',
        title: `「${name}」將於一週內停用`,
        detail: `「停用日」為 ${formatDateWithWeekday(sub.endsOn)}`,
        due: { kind: 'subscription', what: 'end', name, date: String(sub.endsOn), days: endDays },
        until: [dateInDays(endDays - 1), ...(sub.expiryDate ? [String(sub.expiryDate)] : [])].sort()[0] });   // 停用日當天就不算在用了（subActive），所以前一天是最後一天；「訂閱停用日」更早的話，過了那一天訂閱追蹤頁就把它改成已停用（autoExpire）
    }

    // 即將停用的訂閱不會再續費（停用時 nextCharge 被設成＝endsOn），跳過續費提醒避免重複
    const chargeDays = daysUntil(sub.nextCharge);
    if (chargeDays >= 0 && chargeDays <= 7 && sub.status !== 'ending' && !sub.endsOn) {
      out.push({ key: `sub-charge-${id}`, level: 'info', module: '訂閱',
        title: `「${name}」將於一週內續費`,
        detail: `「續費日」為 ${formatDateWithWeekday(sub.nextCharge)}`,
        due: { kind: 'subscription', what: 'pay', name, date: String(sub.nextCharge), days: chargeDays },
        until: sub.expiryDate ? dateInDays(-1) : String(sub.nextCharge) });   // 填了「訂閱停用日」的，一打開訂閱追蹤頁就可能被改成即將停用（autoExpire），這一則跟著不見：那不是他處理好的
    } else if (chargeDays < 0 && sub.status !== 'ending' && !sub.endsOn && sub.nextCharge) {
      // 續費日已過、nextCharge 未更新（自主體檢）：多半已扣款但日期沒推——提醒使用者更新到下一期。
      // ⚠️ 2026-07-26 拿掉「只提醒 30 天內」的下限（使用者要求補漏洞）：原本過期超過 30 天就完全不提，
      // 那筆訂閱同時從續費時間線（只畫未來 30 天）與提醒牆消失＝**愈久沒處理愈安靜**，剛好相反。
      // 正常情況已由 rollDueSubscriptions 自動推走；還會落到這裡的是「推不動」的（續費日填成一百年前），
      // 那更該一直看得到。
      // ⚠️ key **與「即將續費」同一把 `sub-charge-{id}`**（D3 自審#1）：這兩段是同一筆訂閱的同一個顧慮升級
      //（將至→已過），互斥分支。若各給一把 key，跨日從「將至」變「已過」時差異引擎會把它當「✓已解除＋🆕新出現」，
      // 對一個仍在惡化的顧慮謊報成「已解決 👍」。同 key＝差異引擎判為「持續中」（比照 card-due 的 info→warn 同 key）。
      out.push({ key: `sub-charge-${id}`, level: 'warn', module: '訂閱',
        title: `「${name}」續費日已過 ${-chargeDays} 天`,
        detail: `原續費日 ${formatDateWithWeekday(sub.nextCharge)}。多半已自動扣款，請到「訂閱追蹤」頁把「下次續費日」更新到下一期。`,
        due: { kind: 'subscription', what: 'pay', name, date: String(sub.nextCharge), days: chargeDays },
        until: String(sub.nextCharge) });   // App 自己會推到下一期（rollDueSubscriptions）：那不是他處理好的
    }
  }

  // 4b) 信用卡：繳款日將至（7 天內）。帳本裡沒有「這期繳了沒」，所以只講哪一天是繳款日，不說他要繳。
  // 帳單讀到應繳 0 元的那一期也列：那個 0 可能是從說明的小字讀來的（FIN-254），照它不提醒，真的要繳的那一期就沒有聲音了。
  for (const c of db.cards || []) {
    if ((c.type || 'credit') !== 'credit' || !c.dueDay) continue;
    const d = daysUntilDayOfMonth(c.dueDay);
    if (d <= 7) {
      const name = textOf(c.name), date = dateInDays(d);
      out.push({ key: `card-due-${textOf(c.id)}`, level: d <= 3 ? 'warn' : 'info', module: '卡片',
        title: `${name} ${d === 0 ? '今天' : d + ' 天後'}是繳款日`,
        detail: `每月 ${c.dueDay} 日為繳款日${c.statementDay ? `（結帳日 ${c.statementDay} 日）` : ''}。`,
        due: { kind: 'card', what: 'pay', name, date, days: d, ...(Number(c.statementDay) ? { statementDay: Number(c.statementDay) } : {}) }, until: date });
    }
  }

  // 5) 保險：繳費將至（30 天內）＋**已過期未更新**（自主體檢，使用者定 2026-07-22）：
  // nextPayment 是手動欄位、系統不會自動往後推，繳費日一過提醒就無聲消失——最需要提醒的「漏繳」反而零訊號。
  // 過了就一直提醒到他改日期、清空日期或刪掉那張保單：設一個「過了幾天就不提」的界線，就會變成愈久沒處理愈安靜，跟保險追蹤頁講的也不一樣。
  for (const p of db.insurance || []) {
    const id = textOf(p.id), name = textOf(p.policyName);
    const d = daysUntil(p.nextPayment);
    if (d >= 0 && d <= 30) {
      out.push({ key: `ins-pay-${id}`, level: d <= 7 ? 'warn' : 'info', module: '保險',
        title: `${name} ${d === 0 ? '今天' : d + ' 天後'}繳費`,
        detail: `保費 ${fmt(p.premium)} / ${cycleLabel(p.premiumCycle)}，被保險人 ${textOf(p.insured) || '—'}`,
        due: { kind: 'insurance', what: 'pay', name, date: String(p.nextPayment), days: d } });
    } else if (d < 0) {
      // key **與「即將繳費」同一把 `ins-pay-{id}`**（D3 自審#1，生存級）：同一張保單的繳費顧慮升級（將至→已過）＝
      // 同一件事，互斥分支。分兩把 key 會讓「保險漏繳 danger」在跨日升級當下被謊報成「✓已解除 👍」——生存優先絕不可。
      out.push({ key: `ins-pay-${id}`, level: 'danger', module: '保險',
        title: `${name} 繳費日已過 ${-d} 天`,
        detail: `原繳費日 ${formatDateWithWeekday(p.nextPayment)}。若已繳，請到「保險追蹤」頁把「下次繳費日」更新到下一期，不用再繳的就清空；若漏繳請盡快處理。`,
        due: { kind: 'insurance', what: 'pay', name, date: String(p.nextPayment), days: d } });
    }
    // 保單保障即將停用。停用以後也一直提醒（同一把 key）：保障沒了，不可以隔天就安靜下來
    const de = daysUntil(p.endDate);
    if (de <= 90) {
      out.push({ key: `ins-ending-${id}`, level: 'warn', module: '保險', title: `${name} 保障${de < 0 ? '已' : '即將'}停用`,
        detail: de < 0 ? `${p.endDate} 停用（已過 ${-de} 天）。若已續保，請到「保險追蹤」頁更新保障迄日；不續保，請刪掉這張保單。` : `${p.endDate} 停用（約 ${de} 天後）。`,
        due: { kind: 'insurance', what: 'end', name, date: String(p.endDate), days: de } });
    }
  }

  // 6) 投資原則 v1：口徑一律「% 淨資產」、區域穿透計算、軟上限（超標＝凍結加碼，不強制賣）
  const ib = computeIb(db);
  if (netWorth > 0) {   // 只看分母。有放空時持股總值可以是負的，個股照樣可能超標
    const pctNw = (v) => v / netWorth * 100;
    // 標題裡「幾 %（超過哪一條上限）」那一段。只超過一點點時會跟上限印成同一個數字，要寫「剛超過」才看得懂為什麼凍結。
    const overText = (v, limitName, cap) => {
      const shown = pctNw(v).toFixed(digitsOverCap(pctNw(v), cap));
      return `${shown}%（${Number(shown) > cap ? '超過' : '剛超過'}${limitName} ${cap}%，凍結加碼）`;
    };
    // 6a) 單一個股 ≤ ibConcentrationPct（預設 5%）——**按公司彙總**（D2 自審）：同一家可能拆成多筆手動持股/多券商，
    //     或拆成兩個代號，per-position 判會①漏掉「3%+3%>5%」的拆單逃過上限（生存級守門破洞）②同一家兩筆都
    //     超標時產生撞 key 的重複提醒。彙總才是「單一個股上限」的正確語意，也讓 conc-stock-{公司的 id} 這唯一
    //     不靠 uid 的 per-entity key 在一次計算內必唯一。
    const stockCap = riskCaps.stock;
    //     「什麼算個股、哪些代號是同一家」與前端凍結名單讀同一支 stockExposureByCompany（不在這裡另寫一份判斷）。
    for (const { id, name, value: mv } of stockExposureByCompany(ib.positions.map(p => ({ ...p, valueTwd: p.marketValue })))) {
      if (isOverCap(mv, netWorth, stockCap)) {
        out.push({ key: `conc-stock-${id}`, level: 'warn', module: '投資',
          title: `${name} ${overText(mv, '個股上限', stockCap)}`,
          detail: '佔淨資產比例超出單一個股上限（軟上限）：禁止加碼，讓部位自然稀釋。',
          limit: { scope: 'stock', name, pct: pctNw(mv), cap: stockCap } });
      }
    }
    // 6b) 股票總曝險 ≤ equityCapPct（預設 90%，＝動態股債比 90:10 的天花板）
    const eqCap = riskCaps.equity;
    const eqTotal = addUp(ib.positions.filter(p => compOf(p).type === 'equity').map(p => p.marketValue));
    if (isOverCap(eqTotal, netWorth, eqCap)) {
      out.push({ key: 'conc-equity-total', level: 'warn', module: '投資',
        title: `股票總曝險 ${overText(eqTotal, '上限', eqCap)}`,
        detail: '股票合計佔淨資產超出天花板（軟上限）：僅重壓訊號期才允許接近此上限。',
        limit: { scope: 'total', name: '股票總曝險', pct: pctNw(eqTotal), cap: eqCap } });
    }
    // 6c) 各國曝險（穿透，美國與「其他」不設限）≤ countryCapPct（預設 15%）；中國可獨立設 chinaCapPct
    const cCap = riskCaps.country;
    const capFor = (rg) => rg === '中國' ? riskCaps.china : cCap;
    /** @type {Record<string, number>} */
    const region = {};
    const updated = updatedWeights(db.etfWeights);
    for (const p of ib.positions) {
      const c = compOf(p);
      if (c.type !== 'equity') continue;
      const symbol = normalizePortfolioSymbol(p.symbol);
      for (const [rg, w] of Object.entries(Object.hasOwn(updated, symbol) ? updated[symbol].regions : c.regions)) region[rg] = (region[rg] || 0) + p.marketValue * w;
    }
    for (const [rg, v] of Object.entries(region)) {
      if (rg === '美國' || rg === '其他') continue;
      if (isOverCap(v, netWorth, capFor(rg))) {
        out.push({ key: `conc-country-${rg}`, level: 'warn', module: '投資',
          title: `${rg} ${overText(v, '國家上限', capFor(rg))}`,
          detail: `${rg}曝險（${ETF_COUNTRIES.includes(rg) ? '穿透含 ETF 成分' : '只算直接持有的'}）佔淨資產超出單一國家上限（軟上限）：禁止加碼。`,
          limit: { scope: 'country', name: rg, pct: pctNw(v), cap: capFor(rg), throughEtf: ETF_COUNTRIES.includes(rg) } });
      }
    }
    // 6d) 還沒選國家的持股：不在國家上限裡，所以上面沒有提醒不代表沒超標。合計已經大到「若全是同一國就超標」時升成警告。
    const unclassified = ib.positions.filter(p => p.marketValue > 0 && needsCountry(p, COMPOSITION));
    if (unclassified.length) {
      const symbols = [...new Set(unclassified.map(companyKey))];   // 同一檔拆兩筆只算一檔
      const worth = addUp(unclassified.map(p => p.marketValue));
      out.push({ key: 'holding-no-country', level: isOverCap(worth, netWorth, Math.min(riskCaps.country, riskCaps.china)) ? 'warn' : 'info', module: '投資',
        title: `有 ${symbols.length} 檔持股還沒選國家（佔淨資產 ${pctNw(worth).toFixed(1)}%），沒算進國家上限`,
        detail: `到「投資組合」的「紀律檢查」，按一下代號就能選國家：${symbols.join('、')}。` });
    }
  }
  // 6e) ETF 國家比重的自動更新被擋下或一直查不到（換成功不提醒）
  for (const reminder of etfWeightReminders(db.etfWeights, ib.positions.filter(p => p.marketValue > 0).map(p => p.symbol), new Date())) {
    out.push({ ...reminder, level: 'info', module: '投資' });
  }

  // 7) IB 融資槓桿（computeLeverage 單一真相；上限任何時期一體適用——生存優先原則）
  const ratesLev = fxRates(db);
  const { leverage: lev, loan, mcDist, maintPct, basis } = computeLeverage(db), loanFrom = loanDay(basis);
  if (loan > 0 && !Number.isFinite(lev)) {
    // 淨值 ≤ 0（借款超過總市值）：比斷頭更慘的狀態，不能讓標題印出「Infinityx」（自主體檢）
    out.push({ key: 'ib-underwater', level: 'danger', module: '投資', title: 'IB 淨值已為負（借款已超過持股市值）',
      detail: `帳戶可能已被強制平倉或即將被強平。請立即登入 IBKR 確認狀態。${loanFrom ? `借款是 ${loanFrom} 同步的。` : ''}` });
  } else if (loan > 0 && lev > 1) {
    const levCap = riskCaps.lev, over = lev > levCap, near = mcDist < 40;
    // 1.1 倍只用來略過「借很少、沒超過上限、離強平線也遠」的通知。上限與維持率都是使用者自己訂的，
    // 訂得緊的時候，借很少也會超過上限、或離強平線很近，照樣要列。
    if (over || near || lev >= 1.1) {
      // 倍數只印兩位小數：只超過一點點時會跟上限印成同一個數字，要寫「剛超過」才看得懂為什麼是紅的。
      const overWord = Number(lev.toFixed(2)) > levCap ? '超過上限' : '剛超過上限';
      const inc = db.settings?.ib?.income;
      const intTxt = inc && inc.interestPaid ? `最近一次 IBKR 報表期間的融資利息 ${fmt(Math.abs(inc.interestPaid) * ratesLev.rates.USD)}。` : '';
      out.push({ key: 'ib-leverage', level: near ? 'danger' : over ? 'warn' : 'info', module: '投資',
        title: over
          ? `IB 融資槓桿 ${lev.toFixed(2)}x（${overWord} ${levCap}x，停借新錢）`
          : `IB 融資槓桿 ${lev.toFixed(2)}x（借款 ${fmt(loan)}）`,
        detail: (over
          ? `依投資原則（上限任何時期適用，訊號期加碼只用新資金）：新資金優先償還融資，直到回到 ${levCap}x 內。`
          : '使用融資中：波動會被放大。')
          + (mcDist > 0 ? `斷頭距離約 ${mcDist.toFixed(0)}%（市場再跌這麼多會觸及 IB 強平線，維持率 ${maintPct}%）。` : `已經低於 IB 強平線（維持率 ${maintPct}%），隨時會被自動強制賣出，請馬上登入 IBKR 確認。`)
          + (basis.stockBy === 'table' ? '' : `借款是 ${loanNote(basis)}${LOAN_LATER}`) + intTxt });
    }
  }

  // 7b) IB 閒置現金：正餘額（未投入）合計超過門檻 → 提醒安排投入
  const idleCap = limits.ibIdleCashAlert;
  const idleUsd = (db.accounts || []).filter(a => a.ibCashCur && Number(a.balance) > 0)
    .reduce((sum, a) => { const f = fxFor(ratesLev, a.currency || 'USD'); return f.missing ? sum : sum + Number(a.balance) * f.rate; }, 0) / ratesLev.rates.USD;
  if (idleCap > 0 && idleUsd >= idleCap) {
    out.push({ key: 'ib-idle-cash', level: 'info', module: '投資',
      title: `IB 閒置現金約 ${Math.round(idleUsd).toLocaleString('en-US')} USD`,
      detail: `超過提醒門檻 ${idleCap.toLocaleString('en-US')} USD：閒置資金可依估值訊號與紀律安排投入。` });
  }

  // 8) 匯率：美元/台幣進入分批換匯區間
  const usdTwd = ratesLev.rates.USD;   // 沿用規則 7 已算好的匯率表
  // 預設值不是市場匯率（Grok #556）：沒抓到美元匯率時拿預設值去比換匯門檻，會在預設值落在門檻附近時假報「已達高點／低點」——只有抓到的才判換匯區間
  const usdIsLive = ratesLev.sources.USD === 'live';
  const { fxHigh, fxLow } = limits;
  if (!usdIsLive) { /* 用預設值＝不判換匯區間（fx-default 提醒會另外講） */ } else if (fxHigh > 0 && usdTwd >= fxHigh) {
    out.push({ key: 'fx-usd-high', level: 'info', module: '匯率', title: `美元/台幣 ${usdTwd} 已達 ${fxHigh} 以上`,
      detail: '進入「美元→台幣」分批區：可考慮把部分美元分 2–3 批換回台幣，而非一次全換。' });
  } else if (usdTwd <= fxLow) {
    out.push({ key: 'fx-usd-low', level: 'info', module: '匯率', title: `美元/台幣 ${usdTwd} 已到 ${fxLow} 以下`,
      detail: '進入「台幣→美元」分批區：可考慮分批換美元，補足海外投資的銀彈。' });
  }

  // 🎉 淨值目標達成（使用者 2026-07-23 拍板：達標要在新聞牆報喜一次——推翻 P1 原「只在目標卡顯示」的決定）。
  // 穩定 key `goal-reached`＝D2 規約：首次達標→標「新」報喜一次、之後收進「查看全部」不重播。level=info＝不算進
  // 「要注意」的件數（好消息不是待辦）。跌回目標下、調高、清除目標時這一則會不見，差異引擎不把它寫成「已解除」
  // （lib/services/insights.js 的 settled）：還差多少看淨值目標那一塊。
  const goal = computeGoalTracking(db);
  if (goal?.reached) {
    out.push({ key: 'goal-reached', level: 'info', module: '目標', title: '🎉 已達成淨值目標',
      detail: `目前淨資產 ${fmt(goal.current)}，已達成你設定的目標 ${fmt(goal.target)}。可以到「設定」訂下一個目標。` });
  }

  const order = { danger: 0, warn: 1, info: 2 };
  out.sort((a, b) => order[a.level] - order[b.level]);
  return out;
}

/** @param {Db} db */
function computeAllocation(db) {
  const { byClass, assets, parts, accounts } = computeAssets(db), aims = aimsOf(db.assetTargets);
  const classes = new Set([...Object.keys(byClass), ...aims.keys()]);
  const rows = [];
  for (const c of classes) {
    const val = byClass[c] || 0;
    const actualPct = assets > 0 ? (val / assets) * 100 : 0;
    const targetPct = aims.get(c) || 0;
    if (!val && !(targetPct > 0)) continue;   // 資產配置頁不列這一類，提醒就不可以叫人去看它：舊帳本可能留著一個負的目標
    const inside = parts.filter(part => part.cls === c).map(part => /** @type {[string, number]} */ ([part.name, part.value])).sort((a, b) => b[1] - a[1]);   // 這一類裡面有什麼，給資產配置頁的說明視窗往下拆
    rows.push({ class: c, value: val, actualPct, targetPct, diff: actualPct - targetPct, inside });
  }
  rows.sort((a, b) => b.value - a.value);
  return { rows, total: assets, accounts, comparable: assets > 0 && rows.some(row => row.targetPct > 0) };
}

// 投資組合：從 holdings（核心/債券/衛星/個股/投機）計算，各幣別換算成台幣
/** @param {Db} db */
export function computeIb(db) {
  const rates = fxRates(db);
  const usage = fxUsageTracker();
  const positions = (db.holdings || []).map(h => {
    const f = fxFor(rates, h.currency);   // 缺 currency 預設台幣（與帳戶端一致），避免台股被當美元灌 32 倍
    if (Number(h.quantity || 0) !== 0) usage.note(f);   // 零股數不算曝險
    const fx = f.missing ? 0 : f.rate;    // 不支援的幣別＝市值／成本記 0 並帶 fxMissing（自然不進總數；丙③）；預設匯率照算（丙②）
    const marketValue = tidy(Number(h.price || 0) * Number(h.quantity || 0) * fx), costBasis = tidy(holdingCost(h) * fx);
    return { ...h, marketValue, costBasis, unrealizedPnl: addUp([marketValue, -costBasis]), weight: 0, pnlPct: 0, fxMissing: f.missing, fxSource: f.source };
  });
  const totalMv = addUp(positions.map(p => p.marketValue)), totalCost = addUp(positions.map(p => p.costBasis));
  for (const p of positions) {
    p.weight = totalMv > 0 ? (p.marketValue / totalMv) * 100 : 0;
    p.pnlPct = p.costBasis ? (p.unrealizedPnl / Math.abs(p.costBasis)) * 100 : 0;
  }
  positions.sort((a, b) => b.marketValue - a.marketValue);
  return {
    positions, totalValue: totalMv,
    totalCost, totalPnl: addUp([totalMv, -totalCost]),
    defaultFx: usage.defaultFx(), missingFx: usage.missingFx()
  };
}

// IB 融資槓桿與斷頭距離（股票與借款怎麼算＝public/modules/ib-leverage.js，投資組合頁也用那一份）。
/** @param {Db} db */
export function computeLeverage(db) {
  const s = db.settings || {};
  const { stock: ibValue, loan, leverage, basis } = ibLeverage(s, db.holdings || [], db.accounts || [], fxRates(db));
  const hasLoan = loan > 0;
  const maintPct = portfolioCaps(s).maint;
  // 斷頭距離語意（Codex r11#3）：100 是「無借款＝最安全」專用值；「有借款但持股歸零」是比貼線更慘的
  // 狀態（已遭平倉/淨值轉負），必須回 0——兩種情境共用 100 的話，/api/summary 會把最危險講成最安全。
  const mcDist = hasLoan ? marginCallDistance(ibValue, loan, maintPct) ?? 0 : 100;
  return { leverage, loan, ibValue, mcDist, maintPct, hasLoan, basis };
}

/** @param {Db} db 從 data/store.json 載入的整個資料庫 */
export function buildSummary(db) {
  const assets = computeAssets(db);
  const cashflow = computeCashflow(db);
  const cashflowHistory = computeCashflowHistory(db);
  const goalTrack = computeGoalTracking(db);
  const reminders = computeReminders(db);
  const allocation = computeAllocation(db);
  const ib = computeIb(db);
  const lev = computeLeverage(db);
  // 本月固定訂閱：與訂閱頁同口徑（停用當月的月繳不計），避免總覽與訂閱頁數字打架
  const nowMk = monthKey();
  const subsMonthly = (db.subscriptions || []).reduce((s, x) => s + subCostForMonth(x, nowMk), 0);
  return {
    netWorth: assets.netWorth, assets: assets.assets, liabilities: assets.liabilities,
    defaultFx: assets.defaultFx,   // 用了預設匯率的筆數（丙②）：總覽就地標註用
    missingFx: assets.missingFx,   // 不支援的幣別、未計入的筆數（丙③）
    byClass: assets.byClass, cashflow, cashflowHistory, // 數整個 12 個月，不是數走勢有畫出來的那幾個月：頭尾只有一次性的月份不會畫，筆數還是要講
    oneOffCount: lastMonths().reduce((n, month) => n + computeOneOff(db, month).count, 0), goalTrack, reminders, allocation,
    // computeIb 已換算為台幣；leverage 為 IB 融資槓桿（無融資時為 1）
    // leverage=Infinity（淨值≤0）經 res.json 會變 null、前端 Number(null)=0 顯示成「0.00x」——
    // 最危險的狀態被畫成幾乎無槓桿（自主體檢）。序列化前轉明確訊號：equityWiped 旗標＋null。
    // items：總覽「投資組合 N 檔」點開的清單；跟 count 同一份 positions，檔數才對得起來
    ib: { totalValue: ib.totalValue, totalPnl: ib.totalPnl, count: ib.positions.length,
      items: ib.positions.map(p => ({ symbol: textOf(p.symbol), name: textOf(p.name), value: p.marketValue })),
      leverage: Number.isFinite(lev.leverage) ? lev.leverage : null,
      equityWiped: lev.hasLoan && !Number.isFinite(lev.leverage),
      loan: lev.loan, mcDist: lev.mcDist, hasLoan: lev.hasLoan },
    // items：總覽「固定訂閱 N 項」點開的清單。合計 monthly 連這個月才停用、停用前幾天還攤到錢的也算進去（金額存成負的也照算），
    // 所以清單也要列它們，不然合計跟清單加起來對不上；項數 count 照舊只算還在用的。
    // 這個月的錢跟平常每月不一樣的（這個月停用、還沒開始）用 note 標出原因，畫面才不會像是除錯了
    subscriptions: { monthly: subsMonthly, yearly: subsMonthly * 12,
      count: (db.subscriptions || []).filter(subActive).length,
      items: (db.subscriptions || []).filter(x => subActive(x) || subCostForMonth(x, nowMk) !== 0)
        .map(x => ({ name: textOf(x.name), amount: Number(x.amount) || 0, cycle: textOf(x.cycle), monthly: subCostForMonth(x, nowMk), full: monthlyCost(x),
          note: !subActive(x) || String(x.endsOn || '').startsWith(nowMk) ? 'ending' : (x.since || '') > nowMk ? 'later' : '' })).sort((a, b) => b.monthly - a.monthly) },
    insuranceCount: (db.insurance || []).length,
    upcomingPayments: computeUpcomingPayments(db),
    // 自動更新換過的 ETF 比重：投資組合頁拿這一份蓋掉內建表，前後端才不會各挑各的
    etfWeights: { updated: updatedWeights(db.etfWeights), checkedAt: db.etfWeights?.checkedAt || null },
    snapshots: db.snapshots || [], monthFixes: wrongMonths(db, nowMk), ownTransfers: ownTransfers(db)
  };
}

// 明細金額：整數 + 千分位 +「元」後綴（與前端 app.js money() 一致；負號用 U+2212）
function fmt(n) { const v = Number(n || 0); return (v < 0 ? '−' : '') + Math.round(Math.abs(v)).toLocaleString('en-US') + ' 元'; }
function cycleLabel(c) {
  return { monthly: '月', quarterly: '季', semiannual: '半年', yearly: '年', single: '躉繳' }[c] || c || '—';
}
