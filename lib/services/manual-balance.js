// @ts-check
// 手動改餘額時蓋「手動更新至 那天」的章（William 2026-12-16 選 a）：帳戶表單新建或改了餘額的那一刻，
// 把 `balanceAsOf` 設成那天（當地日曆日）、`balanceSource` 設成 'manual'。
// 為什麼共用 `balanceAsOf`、不另開一個日期欄：銀行對帳單匯入本來就用它判斷「較新才覆蓋、相等或較舊都不覆蓋」
//（lib/services/bank-import.js applyBalancesToDb／maturedCdAccounts／previewBalancesForDb）。手動那天放進同一欄，
// 選 a 的規則「對帳單比手動那天新才蓋掉」就自動成立，不必在匯入端另寫一套比較。
import { trustedLocalDay } from './snapshot.js';

/**
 * 給 `updateItem`／`addItem` 的 beforeSave 用：同步、只動記憶體裡這一筆（C4b 重跑也對）。
 * 只有餘額數字真的變了才蓋章：表單整份送出，改名字時 `balance` 也會跟著送來，只看「有沒有帶」會把改名當成更新餘額。
 * IB 現金帳戶不蓋：它的餘額由 IB 同步覆寫，那行小字講的是上次同步時間（public/modules/accounts-model.js balanceAsOfNote）。
 * 日子用 trustedLocalDay：時鐘倒退時退回資料庫裡最新的一天，照樣蓋成手動——不蓋的話，舊的「對帳單更新至」會留在手填的數字旁邊。
 * 刻意接受：手動那天可能比原本的日期早（原本的日期若是讀錯的未來參考日），照樣寫手動那天——手填的數字就是那天的數字。
 * 守不到：電腦時鐘調快時蓋出未來的日子，到那天以前的對帳單都會被當成較舊而跳過（時鐘調快沒有判準可抓）。
 * @param {any} db 剛讀出來、準備寫回的那一份
 * @param {any} item 這次要寫的那一筆（就地改）
 * @param {any} [prev] 更新前的那一筆；新建時沒有
 */
export function stampManualBalance(db, item, prev) {
  if (!item || item.ibCashCur) return;
  const next = Number(item.balance);
  if (!Number.isFinite(next)) return;
  if (prev && Number(prev.balance) === next) return;
  item.balanceAsOf = trustedLocalDay(db);
  item.balanceSource = 'manual';
}
