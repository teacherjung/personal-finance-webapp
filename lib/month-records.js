// @ts-check
// 每月那一筆記錯的月份：找出來、照那個月最後一天的每日紀錄改正。零 IO，只看、只改交進來的那一份 db。
// 來源是 #826 以前的版本：每月那一筆當天記過一次，之後再打開 App 也不更新（按「記錄本月快照」才會），每天的紀錄則每次打開都更新，那天最後的數字因此只留在每天的紀錄裡。
// 匯入那時候的備份也會再帶進來。過去的紀錄改了就回不去，所以只在使用者看過清單、按下去時才改（lib/services/snapshot.js 的 fixMonthRecords）。

/** changes＝列給他看的那幾個數字：[名稱, 原本記的, 改成]；那個月的總資產、總負債、日期跟著一起換，畫面沒有用到，不列。 @typedef {{ month: string, date: string, changes: [string, number, number][] }} MonthFix */

const NUMBERS = ['netWorth', 'assets', 'liabilities', 'pfCost', 'pfValue'];
/** 每月的淨資產沒有四捨五入過，每天的有，所以都算到元再比；清單要送出去再送回來核對，JSON 裡沒有 NaN 與 −0，一律當 0。 @param {unknown} v */
const whole = (v) => Math.round(Number(v)) || 0;

/**
 * 淨資產或投資組合跟那個月最後一天的每日紀錄對不上的月份。這個月還在記，不算；每月那一筆比每日紀錄還晚的，不拿舊的蓋掉它。
 * @param {any} db @param {string} thisMonth YYYY-MM
 */
function mismatches(db, thisMonth) {
  /** @type {Map<string, any>} */
  const last = new Map();
  for (const day of db.dailyValues || []) {
    const month = String(day?.date ?? '').slice(0, 7);
    if (month < thisMonth && NUMBERS.every(key => Number.isFinite(day?.[key])) && !(last.get(month)?.date > day.date)) last.set(month, day);
  }
  return (db.snapshots || []).flatMap((/** @type {any} */ snap) => {
    const day = last.get(snap?.month), pf = (db.portfolioSnapshots || []).find((/** @type {any} */ row) => row?.month === snap?.month);
    if (!day || day.date < String(snap.date ?? '')) return [];
    const changes = /** @type {MonthFix['changes']} */ ([['淨資產', whole(snap.netWorth), whole(day.netWorth)],
      ...(pf ? [['投資組合市值', whole(pf.value), whole(day.pfValue)], ['投資組合投入', whole(pf.cost), whole(day.pfCost)]] : [])]).filter(([, from, to]) => from !== to);
    return changes.length ? [{ snap, pf, day, changes }] : [];
  });
}

/** 給使用者看的清單，由舊到新。 @param {any} db @param {string} thisMonth @returns {MonthFix[]} */
export function wrongMonths(db, thisMonth) {
  return mismatches(db, thisMonth).map(({ snap, day, changes }) => ({ month: snap.month, date: day.date, changes })).sort((a, b) => a.month.localeCompare(b.month));
}

/** 照清單改正。各類資產的分配只跟著原本那個總額，每天的紀錄沒有留，拿掉。 @param {any} db @param {string} thisMonth */
export function fixMonths(db, thisMonth) {
  for (const { snap, pf, day } of mismatches(db, thisMonth)) {
    delete snap.byClass;
    Object.assign(snap, { date: day.date, netWorth: day.netWorth, assets: day.assets, liabilities: day.liabilities });
    if (pf) Object.assign(pf, { cost: day.pfCost, value: day.pfValue });
  }
}
