// @ts-check
// 把「現在的淨資產與投資組合」記成今天、這個月的紀錄。資料存取櫃檯（repo.js）每次存檔前都會叫它，跟要存的東西同一次寫進去：
// 一天最後留下來的，才會是當天最後一次變動之後的數字，不是第一次打開 App 時的。
// 兩條線差在多久留一筆，別把覆蓋規則搞混：
//   日線（dailyValues，D0）＝一天一行，同日覆寫、跨日累積（差異引擎 D3 的原料）
//   月快照（snapshots／portfolioSnapshots）＝一個月一行，同月覆蓋（長期趨勢用）
// 只改交進來的那一份 db，不碰資料庫：雲端撞版本時櫃檯會整段重跑，重跑一次也要對。
import { isDeepStrictEqual } from 'node:util';
import { computeAssets, computeIb } from './derive.js';
import { resolveFxTable } from '../public/modules/fx-rates.js';   // 匯率表唯一實作（丙）

/**
 * 本地「現在」只擷取一次，同一次流程共用（Codex r3#8）：
 * 每呼叫一次就重讀時鐘的話，跨午夜那一瞬間會拿到不同日期，讓「判斷該不該寫」與
 * 「實際寫哪一天」對不上（判斷時還是 19 號、寫入時已是 20 號）。
 * @returns {{date: string, month: string}} 本地日 YYYY-MM-DD 與月份 YYYY-MM（toISOString 是 UTC，台灣早上 8 點前會差一天）
 */
export function nowLocal() {
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { date, month: date.slice(0, 7) };
}

/**
 * 時鐘倒退保護（Codex r3#8）：電腦時間被調回過去（手動改、時區設錯、虛擬機還原）時，
 * 「同日覆寫／同月覆蓋」會拿**舊資料蓋掉更新的歷史**——已記錄好的 07-20 快照，
 * 在時鐘變成 07-19 時會被整個換掉，而那是純歷史、補不回來。
 * 判準：現在的日期比「資料庫裡最新的一天」還早 → 不寫。
 * @param {any} db @param {string} today
 * @returns {string} 空字串＝可以寫；非空＝資料庫裡最新的那一天（不該寫的理由）
 */
export function clockWentBackwards(db, today) {
  const maxOf = (/** @type {any[]} */ list) => (list || []).reduce((m, /** @type {any} */ r) =>
    (r?.date && String(r.date) > m ? String(r.date) : m), '');
  const latest = [maxOf(db.dailyValues), maxOf(db.snapshots)].sort().pop() || '';
  return (latest && today < latest) ? latest : '';
}

/** 存進去再讀出來會長怎樣。 @param {any} value */
const asStored = (value) => JSON.parse(JSON.stringify(value));

/**
 * 日線把支援的外幣匯率一起留底（Codex r3#10）：只存 usdTwd 的話，日後看到淨值變動，
 * 也分不出是資產漲了、還是英鎊／日圓匯率動了——那正是 D3 要解讀的事。更早的列缺值是 0 或 null，讀的人當「缺」。
 * @param {any} db @param {{date: string, month: string}} [now]
 * @returns {{ back: string, changed: boolean, daily: import('./types.js').DailyValue|null, snap: any }}
 *   back 非空＝時鐘倒退（資料庫裡最新的那一天）；changed＝記的跟原本不同；沒有記成時 daily 是 null、snap 是這個月原本那一筆
 */
export function recordToday(db, now = nowLocal()) {
  const back = clockWentBackwards(db, now.date);
  const { netWorth, assets, liabilities, byClass } = computeAssets(db), { totalCost, totalValue } = computeIb(db);
  if (back || ![netWorth, assets, liabilities, totalCost, totalValue].every(Number.isFinite)) {
    return { back, changed: false, daily: null, snap: (db.snapshots || []).find((/** @type {any} */ row) => row.month === now.month) || null };
  }
  const { rates } = resolveFxTable(db.settings || {}), pfCost = Math.round(totalCost), pfValue = Math.round(totalValue);
  const daily = { date: now.date, netWorth: Math.round(netWorth), assets: Math.round(assets), liabilities: Math.round(liabilities),
    pfCost, pfValue, usdTwd: rates.USD, gbpTwd: rates.GBP, jpyTwd: rates.JPY };
  const snap = { month: now.month, date: now.date, netWorth, assets, liabilities, byClass };
  let changed = false;
  for (const [name, by, row] of /** @type {[string, string, any][]} */ ([['dailyValues', 'date', daily], ['snapshots', 'month', snap],
    ['portfolioSnapshots', 'month', { month: now.month, cost: pfCost, value: pfValue }]])) {
    /** @type {any[]} */
    const rows = db[name] || [], same = (/** @type {any} */ each) => each[by] === row[by];
    changed ||= !isDeepStrictEqual(rows.filter(same), [asStored(row)]);   // 不比欄位的先後：雲端的 jsonb 不保留；有重複的也算不同，不然下面清掉的不會存回去
    db[name] = [...rows.filter(each => !same(each)), row].sort((a, b) => a[by].localeCompare(b[by]));
  }
  return { back, changed, daily, snap };
}
