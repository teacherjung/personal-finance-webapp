// @ts-check
// 分頁一直開著：隔天、或隔一小時以上再回到這一頁，先更新股價，再記今天的數字，然後請目前這一頁重畫。
// 為什麼要做：畫面上的日期照現在的時間寫，股價只有打開 App 時抓。分頁開過夜，昨天的股價會配上今天的日期，
// 這時候存任何東西，舊股價算的淨資產還會記成今天的。
// 為什麼不 import app.js：考題要直接叫得到。怎麼送請求、重畫哪一頁、備份警告畫在哪，都由 app.js 給。
//
// 守不到的：分頁藏在後面時不更新，回來才做；他一直看著、沒有換頁也沒有離開過這個視窗，同一天之內不會自己再抓。

import { pickStamps, runBootSteps, withTimeout } from './boot-sequence.js';
import { dateText, toDate } from './calendar-date.js';

/** @typedef {import('./boot-sequence.js').BootReport} BootReport */
/** @typedef {import('./boot-sequence.js').BootResult} BootResult */
/** 請頁面重畫時一起給：是不是換了一天（今天也記好了才算）、有沒有訂閱的續費日往後推。 @typedef {{ newDay: boolean, rolled: boolean }} Change */
/** 正在跑的那一次：numbers＝股價與今天的數字都有結果了（arrived 跟著變 true），done＝整串跑完。 @typedef {{ newDay: boolean, arrived: boolean, numbers: Promise<void>, done: Promise<void> }} Run */

/** 隔這麼久再回來就重抓：跟伺服器「一小時內不重抓」同一個數字（lib/services/market-data.js 的 refreshQuotesIfStale），短了只會白問。 */
const STALE_MS = 60 * 60_000;
/** 沒拿到股價、或沒記成：隔這麼久再試。 */
const RETRY_MS = 10 * 60_000;
const TICK_MS = 60_000;
/** 換日後的第一次畫，最多等新的數字這麼久：一直沒有回應的那一次，不可以讓頁面停在「載入中」。 */
const DRAW_WAIT_MS = 5_000;

/** 有沒有拿到現在的股價。伺服器沒拿到就會寫原因；「一小時內抓過」（fresh）不算沒拿到。 @param {BootResult|undefined} quotes */
const gotPrices = (quotes) => quotes?.ok ? ['', 'fresh'].includes(quotes.value?.reason ?? '') : false;
const dayKey = (/** @type {Date} */ d) => d.toDateString();

/**
 * @param {{
 *   api: (path: string, opts?: any) => Promise<any>,
 *   settled: () => Promise<BootReport>,
 *   timeoutMs: number,
 *   redraw: (change: Change) => unknown,
 *   showBackup: (status: any) => void,
 * }} deps settled＝打開 App 那一串跑完；包成函式，因為 app.js 的 bootSettled 宣告在檔尾
 */
export function createDayRefresh({ api, settled, timeoutMs, redraw, showBackup }) {
  /** 最近一次更新的結果，總覽最下面那一塊照它寫。 @type {BootReport|null} */
  let report = null;
  /** 上一次是哪一天的、幾點開始的、有沒有拿到股價；null＝打開 App 那一串還沒跑完，它自己就在更新。 @type {{ day: string, at: number, ok: boolean }|null} */
  let last = null;
  /** @type {Run|null} */
  let run = null;
  let old = false;       // 畫面上的股價不是現在的
  let byHand = '';       // 他自己按「更新報價」或同步、拿到股價的時間：伺服器只記自動抓的那一次，後來又抓不到時，會寫成更早的那一天
  let turn = 0;          // 分頁開著、換過幾次日
  /** 在等新數字的那幾次畫，各自說得出自己還算不算數。 @type {Set<() => boolean>} */
  const waiting = new Set();
  /** @type {(report: BootReport) => void} */
  let tell = () => {};

  /** @param {string} path @param {any} [opts] */
  const call = (path, opts) => withTimeout(api(path, opts), timeoutMs);

  /** @param {boolean} newDay */
  function start(newDay) {
    const at = new Date(), before = /** @type {NonNullable<typeof last>} */ (last);
    // 記今天的數字排在股價後面：反過來就是拿舊股價記成今天的
    const steps = runBootSteps([
      { key: 'quotes', run: () => call('/quotes/refresh-auto', { method: 'POST' }) },
      { key: 'snapshot', run: () => call('/snapshot/auto', { method: 'POST' }) },
    ]);
    /** @type {Run} */
    const mine = run = { newDay, arrived: false, numbers: Promise.resolve(), done: Promise.resolve() };
    mine.numbers = steps.then(({ quotes, snapshot }) => {
      const ok = gotPrices(quotes), got = snapshot.ok ? snapshot.value : null, rolled = got?.subsRolled?.length > 0, began = newDay && snapshot.ok;
      last = { day: snapshot.ok ? dayKey(at) : before.day, at: at.getTime(), ok };   // 沒記成就不算過了這一天：下次畫、下次回來再試
      old = !ok;
      mine.arrived = true;
      if (began) turn++;
      if ([...waiting].some(still => still())) return;   // 有一次畫正在等：放它去畫，不用再畫一遍
      // 拿到股價就重畫，伺服器說一小時內抓過也一樣：可能是另一個分頁抓的，這一頁還是舊的
      if (newDay || ok || rolled || got?.recorded || ok !== before.ok) redraw({ newDay: began, rolled });
    });
    mine.done = mine.numbers.then(async () => {
      const { quotes, snapshot } = await steps;
      if (newDay && snapshot.ok) await call('/backup/daily', { method: 'POST' }).then(showBackup).catch(() => {});   // 連不上不算備份壞了
      let stamps = pickStamps(null);
      try { stamps = pickStamps(await call('/settings')); } catch { /* 讀不到就不寫時間 */ }
      report = { at: at.toISOString(), results: { ...report?.results, quotes, snapshot }, stamps };   // 沒有重做的那幾項，留著打開 App 那一次的結果
      tell(report);
    }).finally(() => { run = null; });   // 整串跑完才收：上面請頁面重畫時，頁面又會來問要不要等；那時就收掉的話，今天一直記不成會一次接一次停不下來
  }

  /** 該更新就更新一次。 @param {boolean} moved 他剛換頁、或剛回到這個分頁 @param {boolean} [online] 網路剛通：不用等到該再試的時候 */
  function check(moved, online = false) {
    if (!last || run) return;
    const newDay = last.day !== dayKey(new Date()), age = Math.abs(Date.now() - last.at);   // 電腦的時鐘往回調過的話是負的
    const again = online || age >= RETRY_MS;
    if (newDay ? moved || again : last.ok ? moved && age >= STALE_MS : again) start(newDay);
  }

  return {
    /** @returns {BootReport|null} */
    get report() { return report; },
    /** 分頁開著、換過幾次日；洞察一天看一次，靠它知道要不要再抓。 */
    get turn() { return turn; },
    /** 正在更新就等它跑完。 @returns {Promise<void>} */
    get done() { return run?.done ?? Promise.resolve(); },
    /** 每更新完一次就叫一次。 @param {(report: BootReport) => void} fn */
    onReport(fn) { tell = fn; },

    /**
     * 頁面畫之前叫：換日後的第一次畫要等新的數字，不然會先閃一下昨天的股價配今天的日期。
     * 不用等就回 undefined，不回空的 Promise：多等一輪，重畫跟換月份誰先問會顛倒。
     * @param {() => boolean} still 這一次畫還算不算數（等的時候可能換頁、或又重畫了）
     * @returns {Promise<void>|undefined}
     */
    wait(still) {
      if (!run && last && last.day !== dayKey(new Date())) start(true);
      if (!run?.newDay || run.arrived) return undefined;
      waiting.add(still);
      return withTimeout(run.numbers, DRAW_WAIT_MS).catch(() => {}).finally(() => { waiting.delete(still); });
    },

    /** 「記錄本月快照」先叫它：該更新的先更新完，記下的才是現在的股價。不用等就回 undefined。 @returns {Promise<void>|undefined} */
    latest() {
      check(true);
      return run && !run.arrived ? run.numbers : undefined;
    },

    /** 他自己按「更新報價」或同步，拿到新的股價了。 */
    priced() { byHand = new Date().toISOString(); },

    /** 股價不是今天的，就寫在日期旁邊的那幾個字；不用寫是空的。 */
    note() {
      const now = new Date(), at = [report?.stamps.quotesLastAt ?? '', byHand].sort()[1], day = toDate(at);   // 比較晚的那一個
      if (!old && (!run || run.arrived)) return '';
      if (!day) return '報價沒更新';
      return dayKey(day) === dayKey(now) ? '' : `報價 ${dateText(at, now)}`;
    },

    /**
     * 開始看他什麼時候回來。要在 router 掛好 hashchange 之後叫：換頁先畫，才輪到這裡。
     * @param {Window} win @param {Document} doc
     */
    watch(win, doc) {
      const seen = () => doc.visibilityState !== 'hidden', back = () => { if (seen()) check(true); };
      for (const name of ['hashchange', 'focus', 'pageshow']) win.addEventListener(name, back);
      doc.addEventListener('visibilitychange', back);
      win.addEventListener('online', () => { if (seen()) check(true, true); });
      let ticked = Date.now();
      const timer = setInterval(() => {
        const slept = Date.now() - ticked > 5 * TICK_MS;   // 電腦睡過：醒來時不一定有上面那幾個事件，當成他剛回來
        ticked = Date.now();
        if (seen()) check(slept);
      }, TICK_MS);
      /** @type {any} */ (timer).unref?.();   // 只有考題跑的 Node 有：不要讓它撐著行程不結束
      Promise.resolve().then(settled).then((first) => {
        const at = toDate(first.at) ?? new Date();
        report = first;
        last = { day: dayKey(at), at: at.getTime(), ok: gotPrices(first.results.quotes) };
        old = !last.ok;
        if (old) redraw({ newDay: false, rolled: false });   // 打開 App 那一次就沒拿到：日期旁邊要寫是哪一天的股價
      });
    },
  };
}
