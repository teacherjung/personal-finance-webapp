// @ts-check
// 每日維護（B2 服務層）：打開 App 時、分頁一直開著時的更新（day-refresh.js）、使用者按「記錄本月快照」時，記下今天的數字。
// 怎麼記在 lib/today-record.js；其他時候由資料存取櫃檯（repo.js）在每次存檔時順手記。
import { isDeepStrictEqual } from 'node:util';
import { getDb, recordNow, saveDb } from '../repo.js';
import { fixMonths, wrongMonths } from '../month-records.js';
import { clockWentBackwards, nowLocal } from '../today-record.js';
import { rollDueSubscriptions } from './subscriptions.js';   // 開 app 的每日維護：續費日過期自動推到下一期（2026-07-26）

export { nowLocal };

/**
 * 「上次真的對齊／整理」要記的時間（依據＝#653 留言 5905965930「開始記錄」）：時鐘倒退時（判準＝clockWentBackwards）回 null＝不記——
 * 記下去會把較新的正確時間蓋成錯誤的那一刻，時鐘調回來之後畫面還會一直停在錯的日期（#653 r4 #1 實測）。
 * 只管要不要記時間；資料本身的修正照做。訂閱推進不用它：倒退時整段每日維護已經不跑。
 * @param {any} db 剛讀出來、準備寫回的那一份
 * @returns {string|null}
 */
export function trustedNowIso(db) {
  return clockWentBackwards(db, nowLocal().date) ? null : new Date().toISOString();
}

/**
 * 手動「記錄本月快照」（側欄的按鈕）。
 * 沒記成時**明確擋下並說明**（不是安靜略過，也不可以回報記好了）：使用者按鈕的本意是「記錄現在」，
 * 不是「刪掉更新的歷史」——這種情況要讓他看見，才有機會去修系統時間、或那個不對的數字。
 */
export async function takeSnapshot() {
  const now = nowLocal(), { back, daily, snap } = await recordNow(now);
  if (!daily) {
    throw Object.assign(new Error(back
      ? `電腦目前的日期（${now.date}）比已經記錄的最新資料（${back}）還早。為了不覆蓋更新的歷史紀錄，這次沒有記錄。請先確認系統時間是否正確。`
      : '算出來的淨資產不是正常的數字，這次沒有記錄。請檢查帳戶餘額和持股的數字。'),
    { status: 400 });
  }
  return snap;
}

/**
 * 開 App 時、分頁一直開著時的更新都叫這一支（1-1）：記下今天的數字，再把過期的訂閱續費日推到下一期。
 * @returns {Promise<{recorded: boolean, snap: any, daily: import('../types.js').DailyValue|null, skipped?: string,
 *          subsRolled?: {id:string,name:string,from:string,to:string}[]}>} subsRolled＝這次自動推進的訂閱續費日
 *          recorded＝這次記的跟原本不同（前端拿它當重繪條件之一；2026-09-30 起開機不跳提示）
 */
export async function takeSnapshotIfDue() {
  const now = nowLocal(), { back, changed, daily, snap } = await recordNow(now);
  // 自動流程遇到時鐘倒退＝安靜略過（開 app 不該跳錯誤打擾；console 有警告可查）
  if (back) {
    console.warn(`[snapshot] 現在的日期（${now.date}）比資料庫裡最新的一天（${back}）還早，本次自動快照與日線全部略過——` +
      '電腦時間可能不正確；硬寫會拿舊資料蓋掉更新的歷史紀錄，而那補不回來。');
    return { recorded: false, snap, daily: null, skipped: back };
  }
  // 訂閱續費日自動推進（使用者定 2026-07-26）：掛在同一個「開 app 每日維護」入口，**每次開 app 都要檢查**
  // （過期一天也該立刻歸位），沒有要推就不寫檔。時鐘倒退時上面已整段 return，這裡自然也不會跑（同一道護欄）。
  const { rolled } = await rollDueSubscriptions(now.date);
  return { recorded: changed, snap, daily, subsRolled: rolled };
}

/** 照清單改正以前記錯的月份。伺服器自己重算一次：跟他看過的那一張不一樣（中間匯入過備份、別的分頁改過了）就不改，請他重看。 @param {unknown} seen 他看過的清單 */
export async function fixMonthRecords(seen) {
  const db = await getDb(), { month } = nowLocal(), list = wrongMonths(db, month);
  if (!list.length || !isDeepStrictEqual(list, seen)) throw Object.assign(new Error('清單跟剛才看到的不一樣了，這次沒有改。請重新整理頁面，再看一次清單。'), { status: 409 });
  fixMonths(db, month);
  await saveDb(db);
  return { fixed: list.length };
}
