// @ts-check
// 隱藏金額模式（功能候選 1-14）：一鍵把畫面上的金額換成「••••」，在外面開 app 不怕旁人看到。
//
// ⚠️ 零 import（跟 theme.js 同型）：app.js 的格式器與各頁的局部格式器在檔案頂層就會用到它，
//    經 app.js 轉手會踩循環 import 的 TDZ（鐵則 2）。
// ⚠️ 只遮「金額」：餘額、市值、成本、損益、收支、股數（股數乘價格就是市值）。
//    百分比、日期、筆數、市場報價（單價）不遮——它們不洩漏你有多少錢，遮掉反而看不懂畫面。
// ⚠️ 正負號一起遮：「−」本身就說出「這是負債／虧損」。
// ⚠️ 這只是畫面遮罩：資料、匯出檔、輸入框裡的值都照舊（要改金額的人本來就要看到它）。
// 開關記在瀏覽器的 localStorage（不進資料庫、不跟帳本走），重開 app 照上次的狀態。

export const AMOUNT_MASK = '••••';
const STORAGE_KEY = 'pf_hideAmounts';

/** @returns {boolean} */
function readStored() {
  try { return globalThis.localStorage?.getItem(STORAGE_KEY) === '1'; }
  catch { return false; }   // 無痕視窗／被封鎖的儲存區：當作沒開
}

let hidden = readStored();

/** 目前是不是隱藏金額模式。 @returns {boolean} */
export const amountsHidden = () => hidden;

/**
 * 切換隱藏金額模式並記住。回傳切換後的狀態。
 * 寫不進 localStorage 時照樣切換（這一次有效，重開才忘記）。
 * @param {boolean} next
 * @returns {boolean}
 */
export function setAmountsHidden(next) {
  hidden = !!next;
  try {
    if (hidden) globalThis.localStorage?.setItem(STORAGE_KEY, '1');
    else globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch { /* 存不進去：只影響下次開啟 */ }
  return hidden;
}

/**
 * 格式器的出口：隱藏時回「••••」（有單位就留單位，看得出是元、萬還是 USD），否則原樣。
 * @param {string} text 原本要顯示的字
 * @param {string=} unit 例 '元'、'萬'、'USD'；不給就只回遮罩
 * @returns {string}
 */
export function maskAmount(text, unit) {
  if (!hidden) return text;
  return unit ? `${AMOUNT_MASK} ${unit}` : AMOUNT_MASK;
}

/**
 * 給 Chart.js 的全域外掛：隱藏時把「數值軸」（linear／logarithmic）的刻度字清空。
 * 各圖的刻度格式器各寫各的（萬、K、元），在這裡一次收，以後新增的圖也自動遮。
 * 長條高低、折線走勢照畫——形狀不洩漏金額，遮了就看不懂圖。
 * 掛在 Chart.defaults 的數值軸 afterTickToLabelConversion（Chart.js v4 在把刻度轉成字之後叫它）。
 * @param {any} Chart 全域 Chart（vendor/chart.js）；沒有就什麼都不做
 */
export function installChartAmountMask(Chart) {
  const scales = Chart?.defaults?.scales;
  if (!scales) return;
  for (const type of ['linear', 'logarithmic']) {
    if (!scales[type]) continue;
    scales[type].afterTickToLabelConversion = (/** @type {any} */ scale) => {
      if (!hidden || !Array.isArray(scale?.ticks)) return;
      for (const tick of scale.ticks) tick.label = '';
    };
  }
}
