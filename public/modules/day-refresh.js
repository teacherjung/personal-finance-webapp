// @ts-check
// 分頁一直開著：隔天、或隔一小時以上再回到這一頁，先更新股價，再記今天的數字，然後請目前這一頁重畫。
// 為什麼要做：畫面上的日期照現在的時間寫，股價只有打開 App 時抓。分頁開過夜，昨天的股價會配上今天的日期，
// 這時候存任何東西，舊股價算的淨資產還會記成今天的。
// 為什麼不 import app.js：考題要直接叫得到。怎麼送請求、重畫哪一頁、備份警告畫在哪，都由 app.js 給。
//
// 守不到的：分頁藏在後面時不更新，回來才做；他一直看著、沒有換頁也沒有離開過這個視窗，同一天之內不會自己再抓。

import { pickStamps, runBootSteps, withTimeout } from './boot-sequence.js';
import { dateText, toDate, whenText } from './calendar-date.js';

/** @typedef {import('./boot-sequence.js').BootReport} BootReport */
/** @typedef {import('./boot-sequence.js').BootResult} BootResult */
/** 請頁面重畫時一起給：是不是換了一天（今天也記好了才算）、有沒有訂閱的續費日往後推；asked＝他按了什麼才有的這一次，讀不到要說。 @typedef {{ newDay: boolean, rolled: boolean, asked?: boolean }} Change */
/** 正在跑的那一次：numbers＝股價與今天的數字都有結果了（arrived 跟著變 true），done＝整串跑完；grace＝頁面等它的那幾秒，等過一次 late 就是 true。
 * @typedef {{ newDay: boolean, arrived: boolean, late: boolean, grace?: Promise<void>, numbers: Promise<void>, done: Promise<void> }} Run */

/** 隔這麼久再回來就重抓：跟伺服器「一小時內不重抓」同一個數字（lib/services/market-data.js 的 refreshQuotesIfStale），短了只會白問。 */
const STALE_MS = 60 * 60_000;
/** 沒拿到股價、或沒記成：隔這麼久再試。 */
const RETRY_MS = 10 * 60_000;
const TICK_MS = 60_000;
/** 換日後打開頁面，最多等新的數字這麼久：一直沒有回應的那一次，不可以讓頁面停在「載入中」。 */
const DRAW_WAIT_MS = 5_000;

/** 有沒有拿到現在的股價。伺服器沒拿到就會寫原因；「一小時內抓過」（fresh）不算沒拿到。 @param {BootResult|undefined} quotes */
const gotPrices = (quotes) => quotes?.ok ? ['', 'fresh'].includes(quotes.value?.reason ?? '') : false;
/** 「一小時內抓過」：畫面上的不算舊，可是這一次沒有重抓，也沒說上一次漏了幾檔。 @param {BootResult|undefined} quotes */
const isFresh = (quotes) => quotes?.ok === true && quotes.value?.reason === 'fresh';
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
  /** 上一次是哪一天的、幾點開始的（他自己按了沒拿到，就是那個時候）、滿一小時從幾點算起（from）、是不是拿到股價也記好了；null＝打開 App 那一串還沒跑完，它自己就在更新。 @type {{ day: string, at: number, from: number, ok: boolean }|null} */
  let last = null;
  /** @type {Run|null} */
  let run = null;
  let old = false;       // 畫面上的股價不是現在的
  /** 最近一次拿股價的結果，自動的、他自己按的都算：最下面那一塊照它寫。 @type {BootResult|undefined} */
  let fetched;
  /** 那一次是幾點有結果的：比它晚的才換掉它。自動的沒拿到、不知道幾點的是空的，誰都可以換。 @type {string} */
  let when = '';
  /** 最近一次拿到是幾點，不知道是空的；後來又沒拿到就留著。他自己按「更新報價」的那一次伺服器不記，不留著的話，後來抓不到時會寫成更早的那一天。 @type {string} */
  let gotAt = '';
  let turn = 0;          // 分頁開著、換過幾次日
  let online = false;    // 網路剛通，還沒為了它再試過
  let seen = () => true;
  /** 在等新數字的那幾次畫，各自說得出自己還算不算數。 @type {Set<() => boolean>} */
  const waiting = new Set();
  /** @type {(report: BootReport) => void} */
  let tell = () => {};

  /** @param {string} path @param {any} [opts] */
  const call = (path, opts) => withTimeout(api(path, opts), timeoutMs);
  /** 股價是什麼時候的：伺服器記的跟這個分頁拿到的，比較晚的那一個。 @param {string|null|undefined} stamp */
  const later = (stamp) => [stamp ?? '', gotAt].sort()[1];
  /** @param {BootResult|undefined} quotes @param {string} at 幾點有結果的，寫法同 when @param {string} [got] 股價寫成幾點的 */
  const take = (quotes, at, got = at) => { fetched = quotes; old = !gotPrices(quotes); when = at; if (!old) gotAt = got; };
  /**
   * 自動的那一次有結果了；他自己按的比它晚有結果，就照他按的。它沒拿到、或不知道幾點拿到的，在它開始之後按的都算比它晚：不然最下面那一塊一面寫抓不到，一面寫他剛才按的時間。
   * @param {BootResult|undefined} quotes @param {string} started 它幾點開始 @param {string} heard 它幾點拿到的，不知道是空的 @param {string} [got] 股價寫成幾點的
   */
  const answered = (quotes, started, heard, got = heard) => {
    const at = gotPrices(quotes) ? heard : '';
    if (when <= (at || started)) take(quotes, at, got);
    else if (at && got > gotAt) gotAt = got;   // 他後來按的沒拿到：畫面上的還是這一次的股價
  };
  /** 滿一小時從幾點算起：真的去抓的就是那一次；說一小時內抓過的，是伺服器記的那個時間。從問它的那一刻算，快兩小時前的股價還會當成新的。沒讀到就下次再問。 @param {BootResult|undefined} quotes @param {Date} at @param {string|null} stamp */
  const since = (quotes, at, stamp) => isFresh(quotes) ? toDate(stamp)?.getTime() ?? at.getTime() - STALE_MS : at.getTime();
  /** @param {BootReport} r @returns {BootReport} */
  const told = (r) => ({ ...r, results: { ...r.results, quotes: /** @type {BootResult} */ (fetched) }, stamps: { ...r.stamps, quotesLastAt: later(r.stamps.quotesLastAt) || null } });

  /** 股價不是現在的，就寫是哪一天的；不用寫是空的。 @param {boolean} [exact] 連幾點一起寫，今天稍早的也寫 */
  function note(exact = false) {
    const now = new Date(), at = later(report?.stamps.quotesLastAt), day = toDate(at);
    if (!old && (!run || run.arrived)) return '';
    if (!day) return '報價沒更新';
    if (exact) return `報價 ${whenText(at, now)}`;
    return dayKey(day) === dayKey(now) ? '' : `報價 ${dateText(at, now)}`;
  }

  /** @param {boolean} newDay */
  function start(newDay) {
    const at = new Date(), now = at.toISOString(), before = /** @type {NonNullable<typeof last>} */ (last), wasOld = old;
    let got = '';
    online = false;
    if (when > now) when = now;   // 電腦的時鐘往回調過：照原來的時間比，這一次沒拿到會當成比較早的，不說、也不再試
    // 記今天的數字排在股價後面：反過來就是拿舊股價記成今天的
    const steps = runBootSteps([
      { key: 'quotes', run: async () => { const quotes = await call('/quotes/refresh-auto', { method: 'POST' }); got = new Date().toISOString(); return quotes; } },
      { key: 'snapshot', run: () => call('/snapshot/auto', { method: 'POST' }) },
    ]);
    /** @type {Run} */
    const mine = run = { newDay, arrived: false, late: false, numbers: Promise.resolve(), done: Promise.resolve() };
    mine.numbers = steps.then(({ quotes, snapshot }) => {
      const today = snapshot.ok ? snapshot.value : null, rolled = today?.subsRolled?.length > 0, began = newDay && snapshot.ok;
      const fresh = isFresh(quotes);
      if (fresh) old &&= when !== '';   // 是哪一次抓的，要等讀到伺服器記的時間才知道：他自己按過、沒拿到的先留著，那一次可能在他按之前
      else answered(quotes, now, got);
      last = { day: snapshot.ok ? dayKey(at) : before.day, at: at.getTime(), from: since(quotes, at, null), ok: !old && snapshot.ok };   // 沒記成就不算過了這一天：下次畫、下次回來再試
      mine.arrived = true;
      if (began) turn++;
      if ([...waiting].some(still => still())) return;   // 有一次畫正在等：放它去畫，不用再畫一遍
      // 拿到股價就重畫，伺服器說一小時內抓過也一樣：可能是另一個分頁抓的，這一頁還是舊的。
      // 只抓到匯率（refreshed）也要：伺服器存匯率的時候就把今天記好了，下一步會回「沒有要記的」，光看 recorded 會漏掉
      if (newDay || fresh || !wasOld || rolled || today?.recorded || (quotes.ok && quotes.value?.refreshed)) redraw({ newDay: began, rolled });
    });
    mine.done = mine.numbers.then(async () => {
      const { quotes, snapshot } = await steps;
      if (newDay && snapshot.ok) await call('/backup/daily', { method: 'POST' }).then(showBackup).catch(() => {});   // 連不上不算備份壞了
      let stamps = pickStamps(null);
      try { stamps = pickStamps(await call('/settings')); } catch { /* 讀不到：股價的時間照這個分頁收到的，別的不寫 */ }
      const said = note(), stamp = stamps.quotesLastAt ?? '', hourAgo = new Date(at.getTime() - STALE_MS).toISOString();
      // 「一小時內抓過」的可能就是手上這一次、或比他剛才按的還早，也可能是別的分頁後來抓的：比手上的晚才換掉。都換的話，剛寫了有幾檔沒更新到、或他剛按過沒拿到，再問一次就變成都正常
      if (isFresh(quotes)) {
        if ((stamp || hourAgo) > when) take(quotes, stamp);
        Object.assign(/** @type {NonNullable<typeof last>} */ (last), { from: since(quotes, at, stamp), ok: !old && snapshot.ok });
      }
      // 沒有重做的那幾項，留著打開 App 那一次的結果，也記住那是哪一天的
      report = told({ at: now, openedAt: report?.openedAt ?? report?.at, results: { ...report?.results, quotes, snapshot }, stamps });
      tell(report);
      if (note() !== said) redraw({ newDay: false, rolled: false });   // 別的分頁抓過股價的話，讀到伺服器記的時間才知道日期旁邊該寫哪一天
    }).finally(() => { run = null; retry(); });   // 整串跑完才收：上面請頁面重畫時，頁面又會來問要不要等；那時就收掉的話，今天一直記不成會一次接一次停不下來
  }

  /** 該更新就更新一次。 @param {boolean} moved 他剛換頁、或剛回到這個分頁 @param {boolean} [asked] 他按了要最新股價的那一顆：剛試過沒拿到也再試 */
  function check(moved, asked = false) {
    if (!last || run) return;
    const newDay = last.day !== dayKey(new Date()), ago = (/** @type {number} */ then) => Math.abs(Date.now() - then);   // 電腦的時鐘往回調過的話是負的
    const again = asked || online || ago(last.at) >= RETRY_MS;   // 網路剛通：不用等到該再試的時候
    if (newDay ? moved || again : last.ok && !old ? moved && ago(last.from) >= STALE_MS : again) start(newDay);
    else online = false;   // 現在不缺什麼，網路剛通這件事就算用掉了：留著的話，之後他按了沒拿到，會不等十分鐘就再試
  }

  /** 網路剛通：沒拿到的馬上再試；更新到一半才通的，那一次多半已經失敗了，跑完再試。分頁藏著就等他回來。 */
  const retry = () => { if (online && seen()) check(false); };

  return {
    /** @returns {BootReport|null} */
    get report() { return report; },
    /** 分頁開著、換過幾次日；洞察靠它知道該不該再看一次（同一天看過的不再看，見 dashboard.js 的 fetchInsightsOnce）。 */
    get turn() { return turn; },
    /** 正在更新就等它跑完。 @returns {Promise<void>} */
    get done() { return run?.done ?? Promise.resolve(); },
    /** 每更新完一次就叫一次。 @param {(report: BootReport) => void} fn */
    onReport(fn) { tell = fn; },

    /**
     * 總資產旁邊寫著日期的頁（總覽、資產配置）畫之前叫：換日後第一次畫要等新的數字，不然會先閃一下昨天的股價配今天的日期。
     * 不用等就回 undefined，不回空的 Promise：多等一輪，重畫跟換月份誰先問會顛倒。
     * 幾次畫共用同一段等待：每換一頁都重新等的話，抓股價卡住的那個早上，每一頁都要看好幾秒的「載入中」。
     * @param {() => boolean} still 這一次畫還算不算數（等的時候可能換頁、或又重畫了）
     * @param {boolean} [inPlace] 舊的那一頁還在畫面上：不等，新的數字到了會再畫一次。剛存好的東西晚出現，他再打開表單會拿到存之前的值，一存就蓋回去
     * @returns {Promise<void>|undefined}
     */
    wait(still, inPlace = false) {
      if (!run && last && last.day !== dayKey(new Date())) start(true);
      const mine = run;
      if (inPlace || !mine?.newDay || mine.arrived || mine.late) return undefined;
      waiting.add(still);
      mine.grace ??= withTimeout(mine.numbers, DRAW_WAIT_MS).catch(() => {}).then(() => { mine.late = true; });
      return mine.grace.finally(() => { waiting.delete(still); });
    },

    /** 「記錄本月快照」先叫它：該更新的先更新完，記下的才是現在的股價。剛剛沒拿到、只剩最後幾步還在跑的，跑完再試一次。不用等就回 undefined。 @returns {Promise<void>|undefined} */
    latest() {
      check(true, true);
      if (!run?.arrived) return run?.numbers;
      return old ? run.done.then(() => { check(true, true); return run?.numbers; }) : undefined;
    },

    /**
     * 他自己按「更新報價」或同步，股價有結果了；沒拿到的也要說。最下面那一塊要跟著換，不然還停在更早那一次，跟上面的日期也對不起來。
     * @param {{ reason?: string, skipped?: number }} quotes 跟 /quotes/refresh-auto 回的同一個樣子：沒拿到的有 reason，skipped 是有幾檔持股這次沒更新到。「一小時內抓過」不是他這一次抓的，不算
     */
    priced(quotes) {
      /** @type {BootResult} */
      const result = { ok: true, value: { refreshed: !quotes.reason, ...quotes } };
      if (isFresh(result)) return;
      const said = note();
      take(result, new Date().toISOString());
      if (old && last) last.at = Date.now();   // 沒拿到的隔十分鐘再試，從這一次算起
      if (report) tell(report = told(report));
      if (old && note() !== said) redraw({ newDay: false, rolled: false });   // 過了半夜才按、沒拿到，他已經走到總覽：日期旁邊也要寫是哪一天的股價。拿到的，跑完就會請頁面重畫
    },
    /** 他按的更新跑完了：把他正在看的那一頁換成新的數字，他可能已經去了別頁。 */
    redraw() { redraw({ newDay: false, rolled: false, asked: true }); },

    note,

    /**
     * 開始看他什麼時候回來。要在 router 掛好 hashchange 之後叫：換頁先畫，才輪到這裡。
     * @param {Window} win @param {Document} doc
     */
    watch(win, doc) {
      seen = () => doc.visibilityState !== 'hidden';
      const back = () => { if (seen()) check(true); };
      for (const name of ['hashchange', 'focus', 'pageshow']) win.addEventListener(name, back);
      doc.addEventListener('visibilitychange', back);
      win.addEventListener('online', () => { online = true; retry(); });
      let ticked = Date.now();
      const timer = setInterval(() => {
        const slept = Date.now() - ticked > 5 * TICK_MS;   // 電腦睡過：醒來時不一定有上面那幾個事件，當成他剛回來
        ticked = Date.now();
        if (seen()) check(slept);
      }, TICK_MS);
      /** @type {any} */ (timer).unref?.();   // 只有考題跑的 Node 有：不要讓它撐著行程不結束
      Promise.resolve().then(settled).then((first) => {
        const said = note(), at = toDate(first.at) ?? new Date(), { quotes } = first.results, stamp = first.stamps.quotesLastAt ?? '';
        // 比誰晚，照收到回應的時間：伺服器記的是它開始抓的時間，他在它抓的時候按了、沒拿到，會變成比它晚，明明抓到了還寫著抓不到
        answered(quotes, first.at, isFresh(quotes) ? stamp : first.quotesAt ?? '', later(stamp));
        report = told(first);
        if (fetched !== quotes) tell(report);   // 他中間自己按了：那一塊已經照打開 App 的結果畫好，要換成他按的
        last = { day: dayKey(at), at: at.getTime(), from: since(quotes, at, stamp), ok: !old && first.results.snapshot?.ok === true };
        if (note() !== said) redraw({ newDay: false, rolled: false });   // 打開 App 那一次就沒拿到：日期旁邊要寫是哪一天的股價。他中間按過、沒拿到，寫了「沒更新」，這一次有拿到就要拿掉
        retry();
      });
    },
  };
}
