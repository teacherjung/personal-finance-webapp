// @ts-check
// 「設定」的五個提醒門檻。算提醒的後端、設定頁、總覽、資產配置與印出來的報告都從這裡拿，才不會設定說關了、別的地方還照著提醒。

/** @typedef {{ emergencyFundMonths?: number|string|null, allocationDriftPct?: number|string|null, ibIdleCashAlert?: number|string|null, fxHigh?: number|string|null, fxLow?: number|string|null }} LimitSettings */

/**
 * 沒有存過的用內建的數字。存的是 0 就是關掉那個提醒（本人裁示 https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8244207819），所以用 ??，不能用 ||；拿去比之前先看是不是大於 0。
 * 以前的設定頁收過負數，那也當成關掉：讀出來就是 0，不然每一類都會說偏離了目標，長條也會照那個負數畫。
 * @param {LimitSettings} settings
 */
export function reminderLimits(settings) {
  const from = (/** @type {number|string|null|undefined} */ saved, /** @type {number} */ usual) => Math.max(0, Number(saved ?? usual));
  return {
    emergencyFundMonths: from(settings.emergencyFundMonths, 6),
    allocationDriftPct: from(settings.allocationDriftPct, 5),
    ibIdleCashAlert: from(settings.ibIdleCashAlert, 5000),
    fxHigh: from(settings.fxHigh, 32),
    fxLow: from(settings.fxLow, 28),
  };
}

/**
 * 那一則提醒的門檻是不是關著。關掉之後不見的那一則不是處理好了，洞察不能寫「已解除」。
 * @param {string} key 提醒的 key（lib/derive.js） @param {ReturnType<typeof reminderLimits>} limits
 */
export function turnedOff(key, limits) {
  const limit = key === 'emergency-fund-low' ? limits.emergencyFundMonths
    : key.startsWith('alloc-drift-') ? limits.allocationDriftPct
      : key === 'ib-idle-cash' ? limits.ibIdleCashAlert
        : key === 'fx-usd-high' ? limits.fxHigh
          : key === 'fx-usd-low' ? limits.fxLow : 1;
  return !(limit > 0);
}
