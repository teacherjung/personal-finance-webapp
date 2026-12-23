// @ts-check
// 日期的共用小工具。零依賴：後端的資料庫消毒器、前端的畫面都要能直接 import。
// 日曆判準（isRealDate）避免瀏覽器自行猜測不存在的日期。
export const isRealDate = (/** @type {any} */ v) => {
  if (typeof v !== 'string') return false;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  // 用 UTC 建構再比對，避開本地時區在月初/月底的位移（這裡只驗「這個日子存不存在」）
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
};

/** 字串轉成 Date；不是字串、或 Date 讀不出來（得到 NaN）回 null。 @param {unknown} iso */
export function toDate(iso) {
  if (typeof iso !== 'string' || !iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 本地日期：跟參考時間同一年寫「9/30」，不同年寫「2025/9/30」（上次的日期可能是好幾個月前）。 @param {Date} d @param {Date|null} ref */
export function dayOf(d, ref) {
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  return ref && ref.getFullYear() === d.getFullYear() ? md : `${d.getFullYear()}/${md}`;
}

/** 時間字串 → 本地日期「9/15」；toDate 讀不出來回 null。 @param {unknown} iso @param {Date|null} ref */
export function dateText(iso, ref) {
  const d = toDate(iso);
  return d ? dayOf(d, ref) : null;
}

/** 時間字串 → 本地「9/30 13:38」；toDate 讀不出來回 null。 @param {unknown} iso @param {Date|null} ref */
export function whenText(iso, ref) {
  const d = toDate(iso);
  return d ? `${dayOf(d, ref)} ${[d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, '0')).join(':')}` : null;
}

/** 伺服器給的日曆日字面 YYYY-MM-DD → 「9/1」或不同年時「2026/12/31」（照字面、不換時區）；讀不出來回 null。 @param {unknown} ymd @param {Date|null} ref */
export function literalDay(ymd, ref) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd ?? ''));
  if (!m) return null;
  const md = `${Number(m[2])}/${Number(m[3])}`;
  return ref && ref.getFullYear() === Number(m[1]) ? md : `${m[1]}/${md}`;
}
