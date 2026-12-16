// @ts-check
// 手動改餘額時蓋手動章（畫面寫「由「手動」更新（那天）」；William 2026-12-16 選 a）：帳戶表單新建或改了餘額的那一刻，
// 把 `balanceAsOf` 設成那天（當地日曆日）、`balanceSource` 設成 'manual'。
// 為什麼共用 `balanceAsOf`、不另開一個日期欄：銀行對帳單匯入本來就用它判斷「較新才覆蓋、相等或較舊都不覆蓋」
//（lib/services/bank-import.js applyBalancesToDb／maturedCdAccounts／previewBalancesForDb）。手動那天放進同一欄，
// 選 a 的規則「對帳單比手動那天新才蓋掉」就自動成立，不必在匯入端另寫一套比較。
import { nowLocal } from './snapshot.js';

/** 餘額欄讀成數字；沒填（null／空字串／省略）回 NaN。 @param {any} v */
const amount = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
/** @param {any} acc */
const currencyOf = (acc) => String(acc?.currency || 'TWD');

/**
 * 在 `updateItem`／`addItem` 的 beforeSave 裡呼叫（lib/routes/crud.js）：同步、只動記憶體裡這一筆（C4b 重跑也對）。
 * 只有餘額數字或幣別真的變了才蓋章：表單整份送出，改名字時 `balance` 也會跟著送來，只看「有沒有帶」會把改名當成更新餘額。
 * 幣別也算：同一個數字換了幣別就是另一筆錢，舊的對帳單日期留著會把它講成帳單來的（#779 掃描第 2 條）。幣別缺席當台幣比，
 *   舊資料沒有 currency、表單補送 'TWD' 不算改。
 * 沒有數字（null、空字串、省略）不蓋，原本的日期留著：`Number(null)` 是 0，直接比會把「沒填」當成填了 0（#779 掃描第 1 條）。
 *   帳戶表單的餘額欄必填（public/app.js 送出前擋空白），送得出 null 的是 API 與整份匯入。
 * IB 現金帳戶也蓋：手填的數字比上次同步新，那行要講成手動的；下次同步真的拿到現金報表時，
 *   lib/services/ib-sync.js 會把日期與來源換回 IB（William 2026-12-17）。
 * 日子一律是電腦當下的當地日，不拿資料庫裡最新的快照日墊底：那一天可能是時鐘調快時記下的未來日，墊上去會把較新的對帳單
 *   一直當成較舊而跳過（#779 r1#1 實測：快轉留下快照→校時→手動改餘額）。快照日證明不了真實日期不比它早。
 * 刻意接受：手動那天可能比原本的日期早（原本的日期若是讀錯的未來參考日），照樣寫手動那天——手填的數字就是那天的數字。
 * 守不到：電腦時鐘不準時，蓋的就是電腦說的那天——調快會讓到那天以前的對帳單都被跳過；調慢會讓比真實手動日舊的
 *   對帳單蓋掉手填的數字。兩個方向都沒有判準可抓。
 * @param {any} item 這次要寫的那一筆（就地改）
 * @param {any} [prev] 更新前的那一筆；新建時沒有
 */
export function stampManualBalance(item, prev) {
  if (!item) return;
  const next = amount(item.balance);
  if (!Number.isFinite(next)) return;
  if (prev && amount(prev.balance) === next && currencyOf(prev) === currencyOf(item)) return;
  item.balanceAsOf = nowLocal().date;
  item.balanceSource = 'manual';
}
