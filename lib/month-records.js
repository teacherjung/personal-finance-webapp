// @ts-check
// 每月那一筆記錯的月份：找出來、照那個月最後一天的每日紀錄改正。零 IO，只看、只改交進來的那一份 db。
// 來源是 #826 以前的版本：每月那一筆當天記過一次，之後再打開 App 也不更新（按「記錄本月快照」才會），每天的紀錄則每次打開都更新，那天最後的數字因此只留在每天的紀錄裡。
// 匯入那時候的備份也會再帶進來。過去的紀錄改了就回不去，所以只在使用者看過清單、按下去時才改（lib/services/snapshot.js 的 fixMonthRecords）。

/** changes＝列給他看的那幾個數字：[名稱, 原本記的, 改成]；那個月的總資產、總負債、日期跟著一起換，畫面沒有用到，不列。 @typedef {{ month: string, date: string, changes: [string, number, number][] }} MonthFix */

const NUMBERS = ['netWorth', 'assets', 'liabilities', 'pfCost', 'pfValue'];
/** 每月的淨資產留著小數，每天的四捨五入到元，所以都算到元再比；清單要送出去再送回來核對，JSON 裡沒有 NaN 與 −0，一律當 0。 @param {unknown} v */
const whole = (v) => Math.round(Number(v)) || 0;

/**
 * 每個月日期最晚的那一筆，一樣晚就用後面那一筆。很舊的備份同一個月會有好幾筆，要跟走勢圖（dashboard-forest.js 的 snapshotMap）挑到同一筆，不然圖上是對的，這裡卻說記錯。
 * @param {any[]|undefined} rows @param {(row: any) => string} monthOf @returns {Map<string, any>} 鍵是 YYYY-MM
 */
function latest(rows, monthOf) {
  const found = new Map();
  for (const row of rows || []) {
    const month = row && monthOf(row);
    if (month && !(String(found.get(month)?.date ?? '') > String(row.date ?? ''))) found.set(month, row);
  }
  return found;
}
const byMonth = (/** @type {any} */ row) => row.month, byDate = (/** @type {any} */ row) => String(row.date ?? '').slice(0, 7);

/**
 * 淨資產或投資組合跟那個月最後一天的每日紀錄對不上的月份。這個月還在記，不算；每月那一筆比每日紀錄還晚的，不拿舊的蓋掉它；
 * 最後一天的數字缺了，也不退回前一天：前一天的不是那個月最後的數字。
 * @param {any} db @param {string} thisMonth YYYY-MM
 */
function mismatches(db, thisMonth) {
  const days = latest(db.dailyValues, byDate);
  const drawn = latest((db.snapshots || []).filter((/** @type {any} */ row) => Number.isFinite(row?.netWorth)), byMonth);   // 沒有數字的那一筆，圖上不畫
  return [...latest(db.snapshots, byMonth)].flatMap(([month, late]) => {
    const day = days.get(month), snap = drawn.get(month) ?? late;
    if (!(month < thisMonth) || !day || !NUMBERS.every(key => Number.isFinite(day[key])) || day.date < String(snap.date ?? '')) return [];
    /** 投資組合的圖把同一個月的每一筆都畫出來（portfolio-chart.js），不是只畫最後一筆，所以有一筆不對就算。 @param {string} key @param {number} to */
    const kept = (key, to) => (db.portfolioSnapshots || []).filter((/** @type {any} */ row) => row?.month === month).map((/** @type {any} */ row) => whole(row[key])).findLast((/** @type {number} */ n) => n !== to) ?? to;
    const value = whole(day.pfValue), cost = whole(day.pfCost);
    const changes = /** @type {MonthFix['changes']} */ ([['淨資產', whole(snap.netWorth), whole(day.netWorth)], ['投資組合市值', kept('value', value), value], ['投資組合投入', kept('cost', cost), cost]]).filter(([, from, to]) => from !== to);
    return changes.length ? [{ month, day, changes }] : [];
  });
}

/** 給使用者看的清單，由舊到新。 @param {any} db @param {string} thisMonth @returns {MonthFix[]} */
export function wrongMonths(db, thisMonth) {
  return mismatches(db, thisMonth).map(({ month, day, changes }) => ({ month, date: day.date, changes })).sort((a, b) => a.month.localeCompare(b.month));
}

/** 照清單改正，同一個月有好幾筆的每一筆都換。各類資產的分配只跟著原本那個總額，每天的紀錄沒有留，拿掉。 @param {any} db @param {string} thisMonth */
export function fixMonths(db, thisMonth) {
  for (const { month, day: { date, netWorth, assets, liabilities, pfCost, pfValue } } of mismatches(db, thisMonth)) {
    const same = (/** @type {any} */ row) => row?.month === month;
    for (const snap of db.snapshots.filter(same)) { delete snap.byClass; Object.assign(snap, { date, netWorth, assets, liabilities }); }
    for (const pf of (db.portfolioSnapshots || []).filter(same)) Object.assign(pf, { cost: pfCost, value: pfValue });
  }
}
