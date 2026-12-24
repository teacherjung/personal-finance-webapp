// @ts-check
// 個人理財中心 — 前端主程式
import { makeNdjsonParser, reduceFrames, TRUNCATED } from './modules/ndjson-stream.js';   // 串流協議解讀（純模組＝可直測）
import { runBootSteps, withTimeout, pickStamps, BOOT_REQUEST_TIMEOUT_MS } from './modules/boot-sequence.js';   // 開機自動更新依序跑＋等待上限（純模組＝可直測）
import { createDayRefresh } from './modules/day-refresh.js';   // 分頁一直開著：隔天或隔一小時以上再回來，再更新一次股價與今天的數字
import { renderDashboard } from './modules/dashboard.js';
import { renderCashflow } from './modules/cashflow.js';
import { renderTransactions } from './modules/transactions.js';
import { renderAssets, renderBankAccounts } from './modules/assets.js';
import { renderPortfolio } from './modules/portfolio.js';
import { renderSecurities } from './modules/securities.js';
import { renderSubscriptions } from './modules/subscriptions.js';
import { renderCards } from './modules/cards.js';
import { renderInsurance } from './modules/insurance.js';
import { redrawFxRate, renderSettings } from './modules/settings.js';
import { renderManual } from './modules/manual.js';
import { createStockResearchPage } from './modules/stock-research-page.js';
import { hydrateIcons, icon } from './modules/icons.js';
import { watchSelects } from './modules/select-arrow.js';   // 單選下拉都包上圖示箭頭（之後新加的也包）
import { paintBackupAlert } from './modules/backup-alert.js';
import { findMarked, holdPage, markOf, watchTyping } from './modules/hold-place.js';   // 背景重畫前記住焦點與打到一半的字，畫完放回去
import { toastMs } from './modules/toast-timing.js';   // 提示停留時間＝照長度給（零依賴純模組，考題撐得住）
import { asText, esc, nameOrBlank } from './modules/html-escape.js';
import { makeModalOwnership } from './modules/modal-ownership.js';   // #modal-root 世代擁有權（純邏輯，r6）
import { selectOptionsHtml } from './modules/form-options.js';

// ---------- 共用工具 ----------
const $ = (sel, root = document) => root.querySelector(sel);
export const view = () => $('#view');
// 取 id 元素（頁面自己渲染的、一定存在）。回傳 any：這個 codebase 以 innerHTML 樣板為主，
// 元素層級逐處標型別是噪音；DOM 正確性靠「10 頁 reload 無錯」驗證，型別檢查主力放在資料邏輯。
/** @param {string} id @returns {any} */
export const byId = (id) => document.getElementById(id);

/** 程式關掉了、連線斷了：瀏覽器給的是一句英文，每一家還不一樣，全站的提示都會把它接在「儲存失敗：」這類字後面，所以換成這一句。句尾不加句號：有的提示後面還接著話。 */
export const OFFLINE = '連不到理財中心，請看看它是不是關掉了';
/** 還是丟 TypeError：有的視窗靠它分「伺服器說沒做成」跟「沒有收到回應、可能已經做好了」。 @returns {never} */
const offline = () => { throw new TypeError(OFFLINE); };

/** 呼叫後端 API（自動帶 JSON）。 @param {string} path 例 '/transactions' @param {{method?:string, body?:any}=} opts @returns {Promise<any>} */
/**
 * 串流版 api（2026-08-18 上傳進度）：POST 一發、回應是 NDJSON——中途的 `{t:'stage'}` 逐行交給
 * `onStage`，最後一行 `{t:'done',r}` 回傳 r、`{t:'error',…}` 丟 Error。
 * ⚠️ **契約與 api() 完全一致**：成功回 parsed JSON、失敗丟 Error 且 **code 是自有屬性**
 *（下游 `e.code === 'pdf_password'`、`Object.hasOwn(err,'code')` 都靠這個）——串流化不得偷換這條。
 * ⚠️ 進度是附屬品：`onStage` 自己爆掉不可影響結果（包 try）。
 * @param {string} path @param {any} body @param {(f:any)=>void} onStage
 */
export async function apiStream(path, body, onStage) {
  const res = await fetch('/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(offline);
  if (!res.ok || !res.body) {   // 串流端點正常一律 200；非 200＝連 frame 都沒開始（限速/入場管制/413…）＝照 api() 的老路解讀
    let msg = res.statusText, code;
    try { const b = await res.json(); msg = b.error || msg; code = b.code; } catch { /* 非 JSON */ }
    throw Object.assign(new Error(msg), code ? { code: String(code) } : {});
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const parser = makeNdjsonParser();
  /** @type {any} */ let out = null;
  for (;;) {
    const { value, done: end } = await reader.read().catch(() => ({ value: undefined, done: true }));   // 讀到一半斷掉，跟沒有收到最後一行是同一件事
    if (end) break;
    out = reduceFrames(parser.push(dec.decode(value, { stream: true })), onStage) || out;
  }
  out = reduceFrames(parser.end(), onStage) || out;
  const final = out || TRUNCATED;
  if (final.ok) return final.result;
  throw Object.assign(new Error(final.error), final.code ? { code: String(final.code) } : {});
}

/** 設定頁整頁重畫會等的寫入，方法跟路徑一起寫：明寫 GET 去讀設定的不是存檔，算進來設定頁會等自己的重讀、畫不出來。伺服器順帶改到設定的端點不在這裡（待辦 FIN-144）。 */
const SETTINGS_WRITES = ['PUT /settings', 'POST /statement/password/clear'];
/** 每一次設定存檔，最多讓設定頁等到它送出後這麼久（毫秒）：一直沒有結果的那一次，不可以讓設定頁停在「載入中」。Chromium 讓讀設定排在存檔後面的時間另外算。 */
const SAVE_WAIT_MS = 5_000;
/**
 * 這個瀏覽器分頁送出的設定存檔：onWay＝還在路上、要等的；ended＝有結果的累計次數。失敗也算有結果：可能已經寫進去，只是回應沒回來。
 * 設定頁整頁重畫靠它知道讀的途中有沒有存檔：沒有等，剛存好的格子會被畫回舊值，不改字再按一次儲存又寫回存檔（FIN-143）。
 * 記在這裡、不靠各個按鈕自己登記：別頁也會改設定頁看得到的格子，例如資產配置頁的提醒門檻。
 */
export const settingsSaves = { onWay: /** @type {Set<Promise<void>>} */ (new Set()), ended: 0 };

/** @param {string} path @param {any} [opts] @returns {Promise<any>} */
export function api(path, opts = {}) {
  const job = request(path, opts);
  const method = String(opts.method).toUpperCase();   // 寫 put、post 的，瀏覽器照樣送出 PUT、POST：不先轉大寫就會漏登記
  if (!SETTINGS_WRITES.includes(`${method} ${path}`)) return job;
  let end = () => {};
  /** @type {Promise<void>} */
  const wait = new Promise((resolve) => {
    const timer = setTimeout(resolve, SAVE_WAIT_MS);
    end = () => { clearTimeout(timer); settingsSaves.ended++; resolve(undefined); };
  }).then(() => { settingsSaves.onWay.delete(wait); });
  settingsSaves.onWay.add(wait);
  return job.finally(end);   // 交回的是另一個 Promise：在 job 上掛了處理又把 job 交回去，呼叫端忘了接的失敗就不會再冒出來
}

/** @param {string} path @param {any} opts */
async function request(path, opts) {
  const res = await fetch('/api' + path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  }).catch(offline);
  if (!res.ok) {
    let msg = res.statusText, code, answered = false;
    try { const b = await res.json(); msg = b.error || msg; code = b.code; answered = Boolean(b.error); } catch {}
    // code＝後端的機器判準（P0.5 起，如 'pdf_password'）：呼叫端據它決定行為，不 regex 訊息字面
    // answered＝後端自己回話說不行。錯誤上沒有它＝斷線、或回來的東西看不懂：送出去的改動說不定已經寫了，要接著做別的事之前得先弄清楚
    throw Object.assign(new Error(msg), answered ? { answered } : {}, code ? { code: String(code) } : {});
  }
  return res.status === 204 ? null : res.json();
}

// ---------- 金額格式（全站統一：卡片大數字用「萬」、明細用「元」）----------
// 負號一律 U+2212「−」；正號由呼叫端視情況加 ASCII「+」。
const withSign = (n, body) => { const v = Number(n || 0); return (v < 0 ? '−' : '') + body(Math.abs(v)); };
// 明細金額：整數 + 千分位 +「元」後綴（1,234,567 元）
/** @param {number|string|null|undefined} n */
export const money = (n) => withSign(n, v => Math.round(v).toLocaleString('en-US') + ' 元');
// 明細原幣：非台幣顯示原幣後綴（2,500 USD、5.4 USD）；<10 保留一位小數
/** @param {number|string|null|undefined} n @param {string=} cur */
export const moneyCur = (n, cur) => (!cur || cur === 'TWD') ? money(n)
  : withSign(n, v => (v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString('en-US')) + ' ' + cur);
// 統計卡片大數字：以「萬」為單位（≥10 萬取整、<10 萬一位小數），不加「元」（2,134 萬、6.5 萬）
/** @param {number|string|null|undefined} n */
export const wan = (n) => withSign(n, v => { const w = v / 10000; return (w >= 10 ? Math.round(w).toLocaleString('en-US') : w.toFixed(1)) + ' 萬'; });
/** @param {number|string|null|undefined} n */
export const pct = (n) => (Number(n || 0)).toFixed(1) + '%';
// 插入 innerHTML 前必過（XSS 鐵則）。實作搬到零依賴的 `modules/html-escape.js`——
// 純模組（form-options.js…）也要用同一份，而它們 import 不進 app.js（本檔頂層碰 document／localStorage）。
// 這裡原樣 re-export：全站 `import { esc } from '../app.js'` 一行都不用改。
export { esc };

// ---------- 日期工具（全站共用）----------
// 解析 YYYY-MM-DD 為「本地時區」的 Date：new Date('YYYY-MM-DD') 會被當 UTC，在 UTC 以西時區差一天。
export const parseLocalDate = (d) => {
  if (d instanceof Date) return d;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? ''));
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(d);
};
// 幾天後（負數＝已過期）；無日期回 Infinity
export const daysUntil = (d) => { if (!d) return Infinity; const t = parseLocalDate(d); t.setHours(0, 0, 0, 0); const n = new Date(); n.setHours(0, 0, 0, 0); return Math.round((t.getTime() - n.getTime()) / 86400000); };
// 月份鍵 YYYY-MM（可帶日期字串，預設本月）；日期字串直接取前 7 碼，免受時區影響
export function monthKey(d) { if (typeof d === 'string') { const m = /^(\d{4})-(\d{2})/.exec(d); if (m) return `${m[1]}-${m[2]}`; } const t = d ? parseLocalDate(d) : new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`; }
// 今天 YYYY-MM-DD
export const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// stmtRef（卡id|消費日|金額|原始說明）取回帳單原文：與後端 origFromStmtRef 同口徑——**剝掉去重序號 |#N**
// （同帳單同店同額的第 2+ 筆才有；Codex r10#5：漏剝會把「星巴克|#2」當原文，改名/分組/tooltip 全對不上）。
// 前端 import 不到 lib/，故此處複製一份（改 stmtRef 格式要連動這裡＋後端 origFromStmtRef，docs/sync-index.md 同步點）。
export function stmtOrig(stmtRef) {
  const parts = String(stmtRef || '').split('|');
  if (parts.length >= 5 && /^#\d+$/.test(parts[parts.length - 1])) parts.pop();   // 末段 #N＝序號，剝掉
  return parts.length >= 4 ? parts.slice(3).join('|').trim() : '';   // 原文可能含「|」→ 第 3 個分隔後全取
}

// 圖表色（CHART/PALETTE/AXIS/GRID）定義在零依賴的 modules/theme.js，各模組直接 import——
// 不從 app.js 轉手：模組在檔案頂層就取用色票，經由 app.js 會踩循環 import 的 TDZ。

/**
 * 右下角提示訊息。
 *
 * ⚠️⚠️ **停留時間照訊息長度給**（r1 審查者實測抓到，2026-08-06 改）：原本固定 3.2 秒，
 *    ⚠️ **2026-08-08 訂正**：以下描述的是**縮短之前**的匯出文案（William 兩輪縮短後已是一行、
 *    12–18 字，且「把這句話整句告訴我」那個指令整句拿掉了）。這一段留作沿革；**機制的價值不變**
 *    ——停留時間照字數給（成功那句尾巴掛長檔名時仍可能偏長），而「短句 3.2 秒夠」是縮短後的下限。
 *    而長訊息（匯出失敗那幾句是 40–100 字上下）在 3.2 秒內根本讀不完——「會出聲」那個保證
 *    整個押在使用者讀得到，卻被投遞機制否決。短句的時間**沒有變**（下限仍是 3.2 秒），
 *    算法在零依賴的 `modules/toast-timing.js`（考題撐得住的地方；app.js 在 node 裡 import 不進來）。
 * ⚠️ 滑鼠停在上面就**不會消失**：長訊息要讓他讀完，而且要能選字複製——匯出失敗的文案叫他
 *    「把這句話整句告訴我」，那個指令得做得到才算數。
 * ⚠️ 誠實劃界：訊息消失之後**沒有任何地方可以回看**（這個 app 沒有提示紀錄本）。
 *    要事後查得到的東西，不可以只靠 toast 講。
 * @param {string} msg @param {boolean=} isErr 紅色錯誤樣式
 */
export function toast(msg, isErr = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (isErr ? ' err' : '');
  t.textContent = msg;
  $('#toast-root').appendChild(t);
  const ms = toastMs(msg);
  let timer = setTimeout(() => t.remove(), ms);
  t.addEventListener('mouseenter', () => clearTimeout(timer));            // 讀到一半不要被抽走
  t.addEventListener('mouseleave', () => { timer = setTimeout(() => t.remove(), ms); });
  // 讀完了想立刻收掉就點一下。⚠️ **正在選字時不收**：他為了複製而按下滑鼠，訊息就消失＝白做。
  t.addEventListener('click', () => {
    if ((window.getSelection()?.toString() || '') !== '') return;
    clearTimeout(timer); t.remove();
  });
}

const MODAL_SIZES = new Set(['sm', 'md', 'lg', 'xl']);
export function modalSizeClass(size = 'sm') {
  const safeSize = MODAL_SIZES.has(size) ? size : 'sm';
  return `modal modal-${safeSize}`;
}

/** 彈窗表單的一個欄位。
 * @typedef {Object} FormField
 * @property {string} key
 * @property {string} label
 * @property {string} [type]        'text'(預設)|'number'|'date'|'select'|'textarea'|'checkbox'|'file'
 * @property {Array<string|{value:string, label:string}>} [options]  select 專用
 * @property {boolean} [full]       佔滿整列
 * @property {boolean} [required]
 * @property {string} [placeholder]
 * @property {string} [note]        欄位下方的小字（純文字，會跳脫）
 * @property {string} [step]        number 專用；沒給時 openForm 寫 any（小數也收），只收整數的欄位要給 '1'
 * @property {*} [default]
 */
/**
 * 點背景關閉彈窗：只有「按下」與「放開」都落在背景上才關。
 * 不能只看 click 的 e.target——瀏覽器把 click 算在「按下處與放開處的共同祖先」上，
 * 所以在彈窗內選取文字、滑鼠拖到彈窗外才放開時，click 會落在 .modal-bg 而誤關（使用者回報的 bug）。
 * @param {Element} root 內含 .modal-bg 的容器 @param {() => void} close
 */
export function bindBackdropClose(root, close) {
  const bg = root.querySelector('.modal-bg');
  if (!bg) return;
  let downOnBg = false, upOnBg = false;
  bg.addEventListener('mousedown', (e) => { downOnBg = e.target === bg; });
  bg.addEventListener('mouseup', (e) => { upOnBg = e.target === bg; });
  bg.addEventListener('click', () => { if (downOnBg && upOnBg) close(); });
}

let modalTitleSeq = 0;
const MODAL_FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** @type {WeakMap<Element, Element>} */
const modalReturnFocus = new WeakMap();
/** @type {WeakMap<Element, symbol>} */
const modalFocusOwner = new WeakMap();
/** @type {WeakMap<Element, () => void>} */
const modalReturnWatch = new WeakMap();
/**
 * 補齊共用彈窗的 dialog 語意與鍵盤焦點管理；關閉方式仍由各彈窗自己的 close/onBack 決定。
 * @param {Element} root 內含 .modal 的共用根節點
 * @param {() => void} fallbackClose 找不到 × 時，Esc 沿用的既有關閉／返回行為
 * @param {Element|null} returnFocusTo 開窗前的焦點；只有關窗後 root 真的空了才歸還
 * @param {string} closeLabel × 的動作名稱；預設是關閉，返回型彈窗要明確傳入返回語意
 */
export function bindModalAccessibility(root, fallbackClose, returnFocusTo = document.activeElement, closeLabel = '關閉') {
  const dialog = /** @type {HTMLElement|null} */ (root.querySelector('.modal'));
  if (!dialog) return;
  modalReturnWatch.get(root)?.();
  // 窗開著的時候後面那一頁重畫過，按的那一顆就換成了新的一顆：靠它身上的記號認回來，不然焦點會掉到頁首
  const nowOf = (/** @type {Element|null|undefined} */ el) => el && !el.isConnected ? findMarked(view(), markOf(el)) : el;
  const returnTarget = nowOf(modalReturnFocus.get(root)) ?? returnFocusTo;
  if (returnTarget) modalReturnFocus.set(root, returnTarget);
  const focusOwner = Symbol();
  modalFocusOwner.set(root, focusOwner);
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.tabIndex = -1;

  const title = /** @type {HTMLElement|null} */ (dialog.querySelector('.modal-head h2'));
  if (title) {
    if (!title.id) title.id = `modal-title-${++modalTitleSeq}`;
    dialog.setAttribute('aria-labelledby', title.id);
  } else {
    dialog.setAttribute('aria-label', '對話框');
  }
  const xClose = /** @type {HTMLButtonElement|null} */ (dialog.querySelector('.x-close'));
  if (xClose) { xClose.type = 'button'; xClose.setAttribute('aria-label', closeLabel); }

  const isVisible = (/** @type {Element} */ el) => {
    for (let node = /** @type {Element|null} */ (el); node && node !== dialog; node = node.parentElement) {
      if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  };
  const focusables = () => [...dialog.querySelectorAll(MODAL_FOCUSABLE)].filter(isVisible);
  const firstVisible = (/** @type {string} */ selector) => [...dialog.querySelectorAll(selector)].find(isVisible);
  const onKeydown = (/** @type {KeyboardEvent} */ event) => {
    if (!dialog.isConnected || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      if (event.isComposing || event.keyCode === 229) return;
      event.preventDefault(); event.stopPropagation();
      const currentClose = /** @type {HTMLElement|null} */ (dialog.querySelector('.x-close'));
      if (currentClose && typeof currentClose.click === 'function') currentClose.click();
      else fallbackClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusables();
    if (!items.length) { event.preventDefault(); dialog.focus(); return; }
    const first = /** @type {HTMLElement} */ (items[0]);
    const last = /** @type {HTMLElement} */ (items[items.length - 1]);
    const outside = document.activeElement === dialog || !dialog.contains(document.activeElement);
    if (event.shiftKey && (document.activeElement === first || outside)) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || outside)) {
      event.preventDefault(); first.focus();
    }
  };
  // 掛在 document 才接得回意外落到遮罩後方的焦點；只在這顆 dialog 仍連著時處理。
  document.addEventListener('keydown', onKeydown);

  // 接管中的焦點交給新窗；只有真的關空才嘗試歸還或退回目前頁面。
  const observer = new MutationObserver(() => {
    if (dialog.isConnected) return;
    observer.disconnect(); document.removeEventListener('keydown', onKeydown);
    if (root.querySelector('.modal')) return;
    const target = /** @type {HTMLElement|null} */ (nowOf(modalReturnFocus.get(root) || returnTarget) ?? null);
    queueMicrotask(() => {
      // 新窗可能已開過又關空；只看 root 是否為空無法辨認過期的回焦工作。
      if (modalFocusOwner.get(root) !== focusOwner || root.querySelector('.modal')) return;
      modalReturnFocus.delete(root);
      const usable = (/** @type {Element|null} */ el) => !!el?.isConnected
        && el !== document.body && el !== document.documentElement
        && !el.matches(':disabled') && !el.closest('[inert]') && isVisible(el);
      const hasChosenFocus = () => {
        const active = document.activeElement;
        return active !== document.body && active !== document.documentElement && usable(active);
      };
      if (hasChosenFocus()) return;
      const returnNav = currentNavSeq();
      const returnHash = location.hash;
      const ownsFocusWork = () => root.isConnected && modalFocusOwner.get(root) === focusOwner
        && currentNavSeq() === returnNav && location.hash === returnHash && !root.querySelector('.modal');
      let releaseReturnTab = () => {};

      const focus = (/** @type {HTMLElement|null} */ el, temporaryTabIndex = false) => {
        if (!ownsFocusWork() || !usable(el) || typeof el?.focus !== 'function') return false;
        const addedTabIndex = temporaryTabIndex && !el.hasAttribute('tabindex');
        if (addedTabIndex) el.setAttribute('tabindex', '-1');
        /** @type {MutationObserver|null} */
        let tabObserver = null;
        const cleanup = () => {
          tabObserver?.disconnect();
          el.removeEventListener('blur', cleanup);
          if (addedTabIndex && el.getAttribute('tabindex') === '-1') el.removeAttribute('tabindex');
        };
        el.focus({ preventScroll: true });
        // focus 事件能同步開新窗、換頁或交出焦點；回來後不可沿用呼叫前的判斷。
        if (!ownsFocusWork() || document.activeElement !== el) { cleanup(); return false; }
        if (addedTabIndex) {
          el.addEventListener('blur', cleanup, { once: true });
          // 移除聚焦節點不保證發出 blur；只還原本次屬性，不在這裡移動焦點。
          tabObserver = new MutationObserver(() => { if (!el.isConnected) cleanup(); });
          tabObserver.observe(document.body, { childList: true, subtree: true });
        }
        releaseReturnTab = cleanup;
        return true;
      };
      const focusPage = () => {
        if (!ownsFocusWork() || hasChosenFocus()) return null;
        const heading = /** @type {HTMLElement|null} */ ([...document.querySelectorAll('#view h1')].find(usable) || null);
        if (focus(heading, true)) return heading;
        if (!ownsFocusWork() || hasChosenFocus()) return null;
        const nav = /** @type {HTMLElement|null} */ (document.querySelector('#nav [aria-current="page"]'));
        return focus(nav) ? nav : null;
      };
      const restored = focus(target) ? target : focusPage();
      if (!restored || !ownsFocusWork() || document.activeElement !== restored) { releaseReturnTab(); return; }

      // 儲存可以先關窗、稍後才重畫；只補償這次自動回焦目標的一次移除，不連鎖追焦。
      const releaseWatchedTab = releaseReturnTab;
      const stopWatching = () => {
        afterRedraw.disconnect();
        if (!restored.isConnected || document.activeElement !== restored) releaseWatchedTab();
        for (const type of ['pointerdown', 'keydown', 'touchstart', 'wheel', 'focusin']) {
          document.removeEventListener(type, onActivity, true);
        }
        window.removeEventListener('hashchange', stopWatching);
        window.removeEventListener('blur', stopWatching);
        window.removeEventListener('pagehide', stopWatching);
        document.removeEventListener('visibilitychange', onVisibility);
        restored.removeEventListener('blur', onReturnBlur);
        if (modalReturnWatch.get(root) === stopWatching) modalReturnWatch.delete(root);
      };
      const onActivity = (/** @type {Event} */ event) => {
        if (event.type !== 'focusin' || event.target !== restored) stopWatching();
      };
      const onVisibility = () => { if (document.hidden) stopWatching(); };
      const onReturnBlur = () => {
        // 移除可能先發 blur；等同步修改完成才分類，同回合的主動 blur＋移除亦按移除處理。
        queueMicrotask(() => {
          if (modalReturnWatch.get(root) !== stopWatching || !ownsFocusWork()) { stopWatching(); return; }
          if (restored.isConnected && document.activeElement !== restored) stopWatching();
        });
      };
      const afterRedraw = new MutationObserver(() => {
        if (modalReturnWatch.get(root) !== stopWatching || !ownsFocusWork()) {
          stopWatching(); return;
        }
        if (restored.isConnected) return;
        stopWatching();
        const current = document.activeElement;
        if (current !== document.body && current !== document.documentElement && usable(current)) return;
        focusPage();
      });
      modalReturnWatch.set(root, stopWatching);
      afterRedraw.observe(document.body, { childList: true, subtree: true });
      for (const type of ['pointerdown', 'keydown', 'touchstart', 'wheel', 'focusin']) {
        document.addEventListener(type, onActivity, true);
      }
      window.addEventListener('hashchange', stopWatching);
      window.addEventListener('blur', stopWatching);
      window.addEventListener('pagehide', stopWatching);
      document.addEventListener('visibilitychange', onVisibility);
      restored.addEventListener('blur', onReturnBlur);
    });
  });
  observer.observe(root, { childList: true });

  queueMicrotask(() => {
    if (!dialog.isConnected) return;
    // 初始焦點只認開窗者明說的目標；不要從控制項種類或 DOM 順序猜語意。
    // 預覽窗的勾選框／確認鈕可能改資料，猜錯後一個空白鍵或 Enter 就會誤觸。
    const initial = /** @type {HTMLElement} */ (
      firstVisible('[autofocus]')
      || firstVisible('[data-modal-initial]')
      || dialog
    );
    initial.focus({ preventScroll: true });
  });
}

// #modal-root 是全站表單/彈窗共用的一格（r6→r9）。表單 onSubmit 有 await，回來時可能已換頁或開了新彈窗——
// 舊的成功 continuation 若無條件 close() 會清掉**後開的**彈窗、毀掉未存輸入；舊的失敗會報過期錯誤。
// 世代擁有權的**純邏輯**在 modal-ownership.js（可測）；這裡只把它接到 #modal-root 的 dataset 與換頁序號。
// ⚠️ 吃的是 currentNavSeq（**換頁**世代）不是 currentRouteSeq（重繪世代）——r7 接錯那個，開機報價更新
//    這種同頁背景重繪就把擁有權撤掉，害存檔成功卻不關窗、儲存鈕永遠灰。兩個序號的分工見下面路由段。
// readNav 用箭頭包一層（不是直接傳 currentNavSeq）＝避開 TDZ：currentNavSeq 在本行之後才宣告，
// 直接引用會在載入時就求值而炸；包一層的話識別名只在 owns() 執行（runtime）時才解析。
const _claimModalRoot = makeModalOwnership({
  readGen: () => Number($('#modal-root')?.dataset.modalGen || 0),
  writeGen: (g) => { const r = $('#modal-root'); if (r) r.dataset.modalGen = String(g); },
  readNav: () => currentNavSeq(),
});
/**
 * 宣告接管 #modal-root（蓋新世代章＋記住當下換頁世代）。**所有直接開窗點都要 claim**。
 * 回傳 `owns()`＝這一份是否仍擁有它；`owns.release()`＝關窗時撤銷（有主才撤，不會洗掉後開那個窗的章）。
 */
export function claimModalRoot() { return _claimModalRoot(); }
/**
 * **唯讀**觀察 #modal-root（不蓋章、不搶擁有權）：回傳「從現在起沒有別人接管/撤銷這一格，也沒換頁」。
 * 開窗**之前**還有 await 的地方要用它（先問 /api/mode 再開密碼窗）——等待期間使用者可能關掉眼前的窗、
 * 改開別的窗，晚回來的那一窗不可以蓋掉它。⚠️ 不可改用 claimModalRoot()：那會把當下那個窗的擁有權搶走。
 */
export function watchModalRoot() { return _claimModalRoot.watch(); }

// 通用彈窗表單。
/** 通用表單彈窗。
 * P1b-2 新增三個可選參數（既有五個呼叫形狀一字不動）：
 * - `bodyHtml`＝表單欄位**之前**的說明段落。⚠️ 語意同 `openInfo`＝**受信任的作者內容、不 esc**；
 *   呼叫端若要插使用者資料（檔名之類），自己在來源模組 `esc()`（P1b-2 的 `aiConsentBodyHtml` 就是）。
 * - `submitLabel`＝送出鈕文字（走 `esc`）。用途：確認型彈窗的鈕不該寫「儲存」。
 * - `busyLabel`＝送出處理中的鈕文字（要等好幾秒的表單才給；失敗解鎖時自動換回 `submitLabel`）。
 * - `onlyChanged`＝送出時只交出改過的格子：要存的跟 `values` 裡的一樣，`out` 裡就沒有那個鍵。編輯用：整張都送的話，開著的時候別處更新過的會被蓋回舊的。
 *   跟帳本裡的比，不跟窗上顯示的比：存壞了、缺了的那一格，窗上看到的已經是好的，按儲存就要補回去。
 * ⚠️ 刻意**不加 `onCancel`**：取消/×/背景三條路都走 `close()`＝撤銷擁有權（r20），
 *   要在取消後留下訊息就得在**開窗之前**先 toast。（⚠️ 別再拿 `runAiFallback` 當這個做法的例子——
 *   它 2026-08-12 起**刻意連 toast 都不發**了，理由見 ai-consent.js 那支的檔頭。） */
/** @param {{title:string, fields:FormField[], values?:Record<string,any>, onSubmit:(out:Record<string,any>, ctx?:{owns:any, setProgress?:(t:string)=>void})=>any, onMount?:(root:HTMLElement)=>void, size?:string, bodyHtml?:string, submitLabel?:string, busyLabel?:string, onlyChanged?:boolean}} cfg */
export function openForm({ title, fields, values = {}, onSubmit, onMount, size = 'md', bodyHtml = '', submitLabel = '儲存', busyLabel = '', onlyChanged = false }) {
  const root = $('#modal-root');
  const returnFocusTo = document.activeElement;
  const owns = claimModalRoot();   // r6：async onSubmit 回來時只在仍擁有 modal-root 才 close/toast（切頁或開新窗都作廢）
  /** 這個窗送過、說不定已經存進去的格子。 @type {Set<string>} */ const sent = new Set();
  const fieldHtml = fields.map(f => {
    const v = values[f.key] ?? f.default ?? '';
    const typed = nameOrBlank(v);   // 打字的格子：存成物件的留空白。填成「[object Object]」的話，只改別的欄位按儲存，也會把這幾個字寫進帳本
    const id = 'f_' + f.key;
    let input;
    if (f.type === 'select') {
      // 選項一律由 modules/form-options.js 產（**不要在這裡再抄一份**）：它負責「忘給 options 時顯示空下拉、
      // 不整頁掛掉」，也負責「現在的值不在選項裡時保留它」——沒有那道保留，瀏覽器會自動選第一項，
      // 使用者只改別的欄位按儲存就會把這欄靜靜改掉（帳戶型別踩過：50 萬負債變 50 萬資產）。
      input = `<select id="${id}" data-modal-initial>${selectOptionsHtml(f.options, v)}</select>`;
    } else if (f.type === 'textarea') {
      input = `<textarea id="${id}" data-modal-initial rows="2" placeholder="${esc(f.placeholder || '')}">${esc(typed)}</textarea>`;
    } else if (f.type === 'checkbox') {
      // ⚠️ 這個自製下拉**刻意不套用 form-options.js 的「保留現值」機制**，理由是它沒有那個病
      //（#409 逐條查證，不是憑印象）：①它的值域只有是／否兩項，而送出時 `val = raw === 'true'`
      // 只會產生布林，所以**不存在「現在的值不在選項裡」的狀態**；②多數使用點
      //（transactions／cashflow／settings 的 applyAll、cards 的 clearPdfPassword、assets 的 clearAccountNo）
      // 是**不落資料庫的旗標**，`values` 不帶值；會存起來的（收支的 oneOff）也只有 true 算「是」。
      // 預設「否」（自主體檢，高）：只有明確 v===true 才選「是」——否則新表單的 applyAll（同時套用整店分類）
      // 會預設勾選，編輯單筆就默默整店改分類＋種品牌學習。opt-in 型旗標寧可預設關。
      input = `<select id="${id}" data-modal-initial><option value="true" ${v === true ? 'selected' : ''}>是</option><option value="false" ${v !== true ? 'selected' : ''}>否</option></select>`;
    } else {
      // 數字欄沒給 step 時寫 any：瀏覽器把沒寫的 step 當成 1，而且從欄位原本的值起算——原值是 x.37 時
      // 只收 …、-0.63、0.37、1.37…，把餘額改成 0 會被瀏覽器擋下、表單送不出去（William 12/17 在銀行帳戶頁碰到）。
      // 有給 step 的欄位照它給的值：那幾欄在原值比 step 更細時一樣會擋，記在待辦 FIN-122。
      const step = f.step || (f.type === 'number' ? 'any' : '');
      input = `<input id="${id}" data-modal-initial type="${f.type || 'text'}" value="${esc(typed)}" placeholder="${esc(f.placeholder || '')}" ${step ? `step="${step}"` : ''} />`;
    }
    return `<div class="${f.full ? 'full' : ''}"><label>${esc(f.label)}${f.required ? ' *' : ''}</label>${input}${f.note ? `<p class="field-note">${esc(f.note)}</p>` : ''}</div>`;
  }).join('');

  root.innerHTML = `<div class="modal-bg"><div class="${modalSizeClass(size)}">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="x-close">×</button></div>
    <div class="modal-body">${bodyHtml ? `<div class="info-body">${bodyHtml}</div>` : ''}<form id="modalForm"><div class="form-grid">${fieldHtml}</div>
      <p id="form-progress" class="muted" style="margin:10px 0 0;font-size:12px;line-height:1.7" hidden></p>
      <div class="form-actions"><button type="button" class="btn-ghost" data-cancel>取消</button>
      <button type="submit" class="btn">${esc(submitLabel)}</button></div></form></div>
  </div></div>`;

  // 兩種關窗要分開（r20）：使用者按 ×／取消／背景＝**撤銷**（之後不准再彈下一窗，他剛把它關掉的）；
  // 送出成功後的自動關窗＝**交棒**（onSubmit 排的下一窗仍該開）。兩者都撤銷擁有權，差別只在交接授權。
  const close = () => { root.innerHTML = ''; owns.release(); };                       // 使用者撤銷
  const closeAfterSubmit = () => { root.innerHTML = ''; owns.release({ handoff: true }); };   // 送出成功＝交棒
  root.querySelector('.x-close').onclick = close;
  root.querySelector('[data-cancel]').onclick = close;
  bindBackdropClose(root, close);
  bindModalAccessibility(root, close, returnFocusTo);
  root.querySelector('#modalForm').onsubmit = async (e) => {
    e.preventDefault();
    const submitBtn = /** @type {HTMLButtonElement|null} */ (root.querySelector('#modalForm button[type="submit"], #modalForm .btn'));
    if (submitBtn?.disabled) return;                       // 已在送出中（防雙擊建兩筆，自主體檢）
    const out = {};
    for (const f of fields) {
      const raw = root.querySelector('#f_' + f.key).value;
      // required 真的驗（自主體檢：以前只畫星號，金額留空可送出寫進 amount=null）
      if (f.required && String(raw).trim() === '') { toast(`「${f.label}」不能空白`, true); return; }
      let val = raw;
      if (f.type === 'number') val = raw === '' ? null : Number(raw);
      if (f.type === 'checkbox') val = raw === 'true';
      if (onlyChanged && !sent.has(f.key) && (val ?? '') === (values[f.key] ?? (f.type === 'checkbox' ? false : ''))) continue;   // 帳本裡沒有的勾選就是沒勾
      out[f.key] = val;
    }
    const first = Object.keys(out).filter(key => !sent.has(key));
    for (const key of first) sent.add(key);   // 沒收到回音的那一次可能已經存進去了：他改回原來的再按一次，照樣要送
    if (submitBtn) submitBtn.disabled = true;
    // busyLabel（2026-08-12）：送出要等好幾秒的表單（AI 解析實測 5–6 秒），只把鈕變灰看起來像當掉——
    // 把文字換成「處理中…」讓使用者知道還在跑。失敗解鎖時要換回來（見下方 catch）。
    if (submitBtn && busyLabel) submitBtn.textContent = busyLabel;
    // 進度插槽（2026-08-18）：長工作的表單可以逐行更新「後端現在在做什麼」。
    // ⚠️ 只有**真的收到後端推的階段**才會有字（見 apiStream）——這裡不放任何時間驅動的假動畫。
    const progressEl = /** @type {HTMLElement|null} */ (root.querySelector('#form-progress'));
    if (progressEl) { progressEl.textContent = ''; progressEl.hidden = true; }
    // r6：onSubmit 有 await，回來時只在**仍擁有 modal-root** 時才動 UI——切頁或期間開了新彈窗＝
    //   舊 continuation 不可 close（會清掉後開的彈窗）也不可報過期錯誤。owns() false＝這一格已不是我們的。
    // 第二個參數＝這張表單自己的擁有權把手：onSubmit 若要「送出後再開下一窗」，用 ctx.owns.handoff()
    // 判斷那一格有沒有被別人接管（r18）。既有呼叫端只收一個參數，不受影響。
    /** 給 onSubmit 用的進度筆：收到一句就寫一句（空字串＝沿用上一句，見 progress-text）。 */
    const setProgress = (/** @type {string} */ text) => {
      if (!progressEl || !owns() || !text) return;
      progressEl.textContent = text; progressEl.hidden = false;
    };
    try { await onSubmit(out, { owns, setProgress }); if (owns()) closeAfterSubmit(); }
    catch (err) { if (owns()) { if (submitBtn) { submitBtn.disabled = false; if (busyLabel) submitBtn.textContent = submitLabel; } if (progressEl) { progressEl.textContent = ''; progressEl.hidden = true; } toast(err.message, true); }   // 失敗才解鎖重試（鈕字換回、進度清掉）；成功已 close
      if (err.name === 'Error') for (const key of first) sent.delete(key); }   // 伺服器說不收的（api 丟的 Error；連線斷掉是 TypeError），這一次沒有存進去
  };
  if (onMount) onMount(root);
}

// 純說明彈窗（無表單）。bodyHtml 為受信任的作者內容（不 esc）。
/** @param {string} title @param {string} bodyHtml @param {{size?:string, actionsHtml?:string}=} opts @returns {HTMLElement} 放內容的那一塊：後面那一頁換成新的數字時，裡面的要跟著換 */
/** 資訊窗。`opts.actionsHtml`（2026-08-12）＝底部動作列要多放的按鈕 HTML，插在「了解」**右邊**
 * （主要動作在最右＝一般慣例；William 指定）。受信任的作者內容、不 esc。
 * ⚠️ 給了 actionsHtml 才會套 `.sticky-actions`＝動作列**貼在窗底不隨內容捲走**（r1#5：只把按鈕搬到
 * 動作列還不夠，`.modal` 是 max-height:90vh + overflow-y:auto，長預覽仍要捲到最底才按得到）。 */
export function openInfo(title, bodyHtml, opts = {}) {
  const root = $('#modal-root');
  const returnFocusTo = document.activeElement;
  const owns = claimModalRoot();   // r6：接管 modal-root＝蓋新世代章，任何舊表單的 async close 就作廢（不會清掉這個資訊窗）
  root.innerHTML = `<div class="modal-bg"><div class="${modalSizeClass(opts.size || 'sm')}">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="x-close">×</button></div>
    <div class="modal-body"><div class="info-body">${bodyHtml}</div>
      <div class="form-actions${opts.actionsHtml ? ' sticky-actions' : ''}"><button type="button" class="btn" data-close>了解</button>${opts.actionsHtml || ''}</div></div>
  </div></div>`;
  const close = () => { root.innerHTML = ''; owns.release(); };   // r9：同 openForm，關窗即撤銷擁有權（有主才撤）
  root.querySelector('.x-close').onclick = close;
  root.querySelector('[data-close]').onclick = close;
  bindBackdropClose(root, close);
  bindModalAccessibility(root, close, returnFocusTo);
  return root.querySelector('.info-body');
}

// ---------- 列印報表共用外殼（訂閱/投組報表） ----------
// A4 預覽視窗的共通 CSS（預覽列、紙張、封面列、列印媒體規則）；各報表把自己的內容 CSS 接在後面
const PRINT_SHELL_CSS = `
      @page { size: A4; margin: 14mm; }
      * { box-sizing: border-box; }
      body { margin: 0; color: #2f2b27; background: #ebe6dc; font-family: -apple-system, BlinkMacSystemFont, "Noto Sans TC", "PingFang TC", sans-serif; font-size: 12px; }
      .preview-bar { position: sticky; top: 0; z-index: 2; display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 12px 20px; background: rgba(47,43,39,.92); color: #fff; box-shadow: 0 8px 24px rgba(47,43,39,.18); }
      .preview-bar strong { font-size: 14px; }
      .preview-bar span { color: rgba(255,255,255,.72); font-size: 12px; margin-left: 8px; }
      .preview-bar button { border: 1px solid rgba(255,255,255,.28); background: #fff; color: #2f2b27; border-radius: 8px; padding: 8px 13px; font: inherit; cursor: pointer; }
      .preview-shell { min-height: 100vh; padding: 24px 18px 42px; }
      .paper { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 14mm; background: #fff; box-shadow: 0 18px 60px rgba(47,43,39,.24); }
      .cover { display: flex; justify-content: space-between; gap: 20px; align-items: flex-end; border-bottom: 2px solid #2f2b27; padding-bottom: 16px; margin-bottom: 16px; }
      .muted { color: #8a887f; }
      @media (max-width: 900px) { .paper { width: 100%; min-height: auto; } .preview-shell { padding: 14px; } }
      @media print {
        body { background: #fff; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
        .preview-bar { display: none; }
        .preview-shell { padding: 0; }
        .paper { width: auto; min-height: auto; margin: 0; padding: 0; box-shadow: none; }
      }`;

// 開啟列印預覽視窗（popup 被擋時提示）；bodyHtml 需含 .preview-bar 與 .paper 內容
/** @param {string} title @param {string} extraCss @param {string} bodyHtml */
export function openPrintWindow(title, extraCss, bodyHtml) {
  const win = window.open('', '_blank');
  if (!win) return toast('瀏覽器阻擋了列印視窗，請允許彈出視窗後再試一次。', true);
  win.document.open();
  win.document.write(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>${PRINT_SHELL_CSS}
${extraCss}
    </style></head><body>${bodyHtml}</body></html>`);
  win.document.close();
}

/** 確認後執行刪除並重繪。 @param {string} name @param {() => any} fn */
export async function confirmDelete(name, fn) {
  if (!window.confirm(`確定要刪除「${asText(name)}」嗎？此動作無法復原。`)) return;
  try { await fn(); toast('已刪除'); router(); }
  catch (e) { toast(e.message, true); }
}

// ---------- 路由 ----------
// ⚠️ 這裡有**兩個**序號，回答的是兩個不同問題——混用會出事（r9 用兩個真實 bug 換來的教訓）：
//   routeSeq＝**重繪世代**：router() 每跑一次就前進（含同一頁的重繪）。用途是「我這次算完的東西
//     還該不該寫進 #view」——同頁重繪也讓舊的寫入作廢，所以**每次都前進才是對的**。
//   navSeq ＝**換頁世代**：只有**使用者眼前的完整 hash**（含 `?symbol=`／`?tab=` 這類 query）變了
//     才前進。用途是「使用者還在同一頁嗎」——彈窗擁有權、匯入流程的 onPage、清除帳單密碼都問這個。
//     ⚠️ 鑰匙不是「去掉 query 的 route」：個股研究頁的身分本來就含 query，只比 route 的話「換一支股票」
//     不算換頁（r10 抓到）。用完整 hash 反而更單純——背景重繪不會動到網址，所以照樣不前進。
// 為什麼要分家：router() 的呼叫點裡**只有 hashchange 是真的換頁**（刻意不寫死有幾個——鐵則 10）；
// 開機報價更新、自動快照、帳戶改名對齊、店名規則整理、刪除後重繪都會在**同一頁**呼叫 router()。拿 routeSeq 當「換頁」用，
// 這些背景重繪就會被誤判成切頁，而 router() 根本不碰 #modal-root（彈窗還在畫面上）：
//   ①彈窗擁有權被誤撤 → 存檔成功卻不關窗、儲存鈕永遠卡在灰色（r7 我自己種的）。
//   ②匯入流程 onPage 變 false → 密碼窗**靜靜不開**，使用者上傳完什麼都沒發生（P0.5 自己的頭號功能）。
let routeSeq = 0;
export const currentRouteSeq = () => routeSeq;   // 重繪世代：長流程（ibSync/refreshQuotes）寫 DOM 前的自主體檢
let navSeq = 0;
let lastNavKey = /** @type {string|null} */ (null);
export const currentNavSeq = () => navSeq;   // 換頁世代：只有真的換頁才前進（彈窗擁有權／匯入 onPage 用這個）
/** 說明書翻頁會自己改網址（記得看到第幾步），那不是換頁：認下新的網址，下一次背景重畫才不會被當成換頁。 */
export const keepNav = () => { lastNavKey = location.hash; };
const renderStockResearch = createStockResearchPage({
  api,
  getView: view,
  getHash: () => location.hash,
  getRouteSeq: currentRouteSeq,
  getViewCurrency: () => {
    try { return localStorage.getItem('pf_viewCur') || 'TWD'; }
    catch { return 'TWD'; }
  },
  esc,
  openForm,
  openInfo,
  toast,
  today: todayStr
});

const ROUTES = {
  dashboard: renderDashboard,
  cashflow: renderCashflow,
  transactions: renderTransactions,
  assets: renderAssets,
  bank: renderBankAccounts,
  ib: renderPortfolio,
  securities: renderSecurities,
  subscriptions: renderSubscriptions,
  cards: renderCards,
  insurance: renderInsurance,
  settings: renderSettings,
  manual: renderManual,
  stock: renderStockResearch
};

export async function router() {
  const seq = ++routeSeq;   // 序號防護：快速切頁時，舊頁的 async fn 完成後不可覆蓋新頁面（同頁重繪也算）
  const route = location.hash.replace(/^#/, '').split('?')[0] || 'dashboard';
  // 換頁世代只在**使用者眼前的網址變了**才前進：鑰匙用完整 hash，不是去掉 query 的 route。
  //   r10 訂正：個股研究頁的身分本來就含 query（`#stock?symbol=AAPL&tab=…`），只比 route 的話，
  //   從 AAPL 上一頁跳到 GOOGL 不算換頁，AAPL 表單的舊 continuation 會在 GOOGL 畫面上關窗／報錯。
  //   用完整 hash 反而更單純：背景重繪不會動到網址，所以同頁重繪照樣不前進（原本要防的事沒破）。
  const navKey = location.hash;
  const navChanged = navKey !== lastNavKey;
  if (navChanged) { lastNavKey = navKey; navSeq++; }
  document.body.classList.toggle('stock-research-route', route === 'stock');
  /** @type {HTMLElement|null} */ let activeNav = null;
  document.querySelectorAll('#nav a').forEach((/** @type {HTMLElement} */ a) => {
    const active = a.dataset.route === route;
    a.classList.toggle('active', active);
    if (active) { a.setAttribute('aria-current', 'page'); activeNav = a; }
    else a.removeAttribute('aria-current');
  });
  // 只在真的換頁時露出目前項目；同頁資料重畫不可搶走使用者手動捲到別處的位置。
  if (navChanged) keepActiveNavVisible(activeNav);
  // 說明書不讀帳本，背景更新完不用重畫：一重畫，拉到一半的拉桿會斷掉，焦點也會掉回頁首
  if (!navChanged && route === 'manual' && view().querySelector('.mn')) return;
  const fn = Object.hasOwn(ROUTES, route) ? ROUTES[route] : renderDashboard;   // hasOwn（Codex r7#4）：#toString 這種網址會撈到原型函式、頁面卡在「載入中」
  view().innerHTML = '<div class="loading">載入中…</div>';
  try { await fn(); }
  catch (e) { if (seq === routeSeq) view().innerHTML = `<div class="hint">載入失敗：${esc(e.message)}</div>`; }
  if (seq !== routeSeq) return;   // 期間又切了頁＝這次結果已過期，不覆蓋新頁面
  hydrateIcons(view());
}

/** 手機導覽是水平捲動列；直達深層頁面時把目前項目露出，桌機無溢位時不動。 @param {HTMLElement|null} activeNav */
function keepActiveNavVisible(activeNav) {
  const nav = /** @type {HTMLElement|null} */ ($('#nav'));
  if (!nav || !activeNav) return;
  requestAnimationFrame(() => {
    const maxScroll = nav.scrollWidth - nav.clientWidth;
    if (maxScroll <= 0) return;
    const navRect = nav.getBoundingClientRect(), itemRect = activeNav.getBoundingClientRect();
    const leftEdge = navRect.left + 6, rightEdge = navRect.right - 34;
    let next = nav.scrollLeft;
    if (itemRect.left < leftEdge) next += itemRect.left - leftEdge;
    else if (itemRect.right > rightEdge) next += itemRect.right - rightEdge;
    next = Math.max(0, Math.min(maxScroll, next));
    if (Math.abs(next - nav.scrollLeft) > 1) nav.scrollTo({ left: next, behavior: 'auto' });
  });
}
window.addEventListener('hashchange', router);

/**
 * 背景更新完，把他正在看的這一頁換成新的數字，焦點與打到一半的字留著。
 * 不走 router()：重繪世代一前進，之前開著的表單存好之後就不會重畫它那一頁。
 * 只換會跟著股價、匯率或日期變的頁，別頁重畫只會打斷他。設定頁只換匯率那一行：別的格子他可能正填到一半。
 * @param {import('./modules/day-refresh.js').Change} change
 */
async function redrawPage({ newDay, rolled, asked = false }) {
  const route = location.hash.replace(/^#/, '').split('?')[0] || 'dashboard', seq = routeSeq;
  let back = () => {};
  const beforeDraw = () => { back = holdPage(view()); };   // 每一頁都到換掉的前一刻才叫：讀的那段時間他還在捲、還在按，也可能已經換頁了
  try {
    if (route === 'dashboard') await renderDashboard(beforeDraw, true);
    else if (route === 'assets') await renderAssets(undefined, beforeDraw);
    else if (route === 'ib') await renderPortfolio(beforeDraw);
    else if (route === 'stock') await renderStockResearch(beforeDraw);
    else if (route === 'settings') await redrawFxRate().catch((e) => { if (byId('usdTwdNow')) throw e; });   // 只換一行。整頁還在載入就沒有那一行，輪不到這裡說
    else if (newDay || (rolled && route === 'subscriptions')) {   // 這三頁不看股價，只有「還有幾天」跟續費日會變
      if (route === 'subscriptions') await renderSubscriptions({ showLoading: false, beforeDraw });
      else if (route === 'cards') await renderCards(beforeDraw);
      else if (route === 'insurance') await renderInsurance(beforeDraw);
    }
  } catch (e) {   // 讀不到就當作沒有這一次：舊的那一頁、正在載入的、他剛存好還在讀的都照舊（訂閱、卡片、保險自己換成帶「重新載入」的說明）。他按了什麼才有的那一次要說，已經走了就不用
    if (asked && seq === routeSeq) toast('畫面更新失敗：' + /** @type {any} */ (e).message, true);
  }
  back();
}
/** 分頁一直開著時，什麼時候要再更新一次。頁面第一次畫就會問它，要宣告在下面第一次 router() 之前。 */
export const dayRefresh = createDayRefresh({
  api, timeoutMs: BOOT_REQUEST_TIMEOUT_MS, redraw: redrawPage,
  settled: () => bootSettled,
  showBackup: (status) => paintBackupAlert(byId('backup-alert'), status, esc, icon),
});

$('#snapshotBtn').addEventListener('click', async () => {
  const button = byId('snapshotBtn'), prices = dayRefresh.latest();
  button.disabled = true;
  try {
    if (prices) { toast('先抓最新的股價，抓好就記錄。'); await prices; }
    await api('/snapshot', { method: 'POST' });
    if (dayRefresh.note(true)) await dayRefresh.done;   // 沒抓到新的：別的分頁可能抓過，更新的最後一步才會讀到伺服器記的是幾點
    const late = dayRefresh.note(true);   // 抓不到新的股價照樣記，但要說是什麼時候的
    toast(`已記錄本月淨資產快照 📸${late && `（${late}）`}`);
    // 他可能開著表單、字打到一半：換數字就好，不要整頁重來。停在讀不到的樣子的沒有字可以留，整頁再讀一次
    if (view().querySelector('.hint, [role="alert"]')) router(); else redrawPage({ newDay: false, rolled: false, asked: true });
  } catch (e) { toast(e.message, true); }
  finally { button.disabled = false; }
});

hydrateIcons(document);
watchSelects(document.body);
watchTyping(document);
router();
dayRefresh.watch(window, document);   // 要在上面 router 掛好 hashchange 之後：換頁先畫，才輪到它看該不該更新

// 開機序列落定信號（每日洞察引擎 D3/D4，Codex r14#1/#2）：開機自動更新每一步都結束才 resolve，帶著各步結果。
// **洞察引擎要在這之後才抓 /insights**——否則會用開機前的舊淨值/舊日線算差異，跟重繪後的總覽對不上（#2）；
// 而且抓 /insights 要等外部估值 API（最長各 8 秒），若擋在總覽首屏會卡「載入中」（#1）。故：總覽先用 /summary
// 即時出畫面，洞察與「開 App 自動更新檢查」區塊在 bootSettled 之後非阻塞地補上。**finally 保證即使開機流程出錯也會 resolve**（不會永遠卡住）。
/** @type {(report: import('./modules/boot-sequence.js').BootReport) => void} */
let _bootResolve = () => {};
/** @type {Promise<import('./modules/boot-sequence.js').BootReport>} */
export const bootSettled = new Promise(res => { _bootResolve = res; });

// 開機自動更新（裁示者 2026-09-29 裁「乙」，#649 留言 5893103735；2026-09-30 再裁兩則，#651 留言 5903711899、5903712093）：
// 一步一步跑（同時送出在雲端模式會互撞 409）、某一步出錯不擋後面、每次向伺服器要東西最多等 BOOT_REQUEST_TIMEOUT_MS。
// **不跳提示**：各步結果交給 bootSettled，由總覽最下面的「開 App 自動更新檢查」區塊寫出來（文字與畫法在 modules/boot-sequence.js）。
// 唯一例外＝店名整理**問過使用者之後**回他一句（他剛按下不可逆的那一步）。
// bootSettled 在每一步都結束後才落定——洞察等它，才不會跟後面幾步搶同一次寫入（#651 複審後掃）。
(async () => {
  const at = new Date().toISOString();
  /** @param {string} path @param {any} [opts] */
  const bootApi = (path, opts) => withTimeout(api(path, opts), BOOT_REQUEST_TIMEOUT_MS);
  let refreshed = false, quotesAt = '';
  /** @type {Record<string, import('./modules/boot-sequence.js').BootResult>} */
  let results = {};
  let stamps = pickStamps(null);
  try {
    results = await runBootSteps([
      // 1-1：開 app 自動刷新報價（D1）＋記下今天的數字。順序：先刷報價（>1 小時舊才抓；外部報價抓不到時伺服器回「沒更新」、
      // 不算失敗、照用舊價），記下的才是新價。記的跟原本不同或報價有更新才刷新目前頁面。
      { key: 'quotes', run: async () => {
        const q = await bootApi('/quotes/refresh-auto', { method: 'POST' });
        quotesAt = new Date().toISOString();
        refreshed = !!(q && q.refreshed);
        // ↑ 用 q.refreshed（不是 q.updated）：只更新匯率、沒動持股價時 updated 為 0，但外幣持股的台幣估值仍變了、要重繪
        return q;
      } },
      { key: 'snapshot', run: async () => {
        try {
          const r = await bootApi('/snapshot/auto', { method: 'POST' });
          // 續費日自動推進（Codex 複審 2026-07-26）：資料庫已經改了，畫面也要跟上——
          // 今天的數字沒變、報價也還新鮮時，前兩個條件都不成立，訂閱頁會停在舊日期直到切頁。
          const rolled = Array.isArray(r?.subsRolled) ? r.subsRolled.length : 0;
          if ((r && r.recorded) || refreshed || rolled) router();   // 今天的數字有變／報價更新／續費日推進 → 重繪反映最新
          return r;
        } catch (e) { if (refreshed) router(); throw e; }   // 快照失敗時報價仍可能更新過 → 照樣重繪
      } },
      // 每日滾動備份（階段四 A）：開 app 檢查今天備份過沒有，沒有就備一份、留最近 30 份。**不列進總覽的狀態區塊**：
      // 它有自己的專屬警告（backup-alert.js；後端吞例外、把失敗寫進狀態，畫面明顯警告、連續失敗提高強度——裁決 2026-07-24），
      // 而且雲端模式根本不做備份，列進去就等於暗示有備份（test/vault-and-backup-integrity.test.js 那一題擋這個）。
      // 抓不到回應（伺服器沒開/網路錯/等太久）＝**不警告**：分不出是備份壞了還是連不上，硬報會變狼來了。
      // 放進同一條隊＝畫警告框時出錯也只算這一步，不擋後面的（#651 複審後掃）。
      { key: 'backup', run: async () => {
        let status = null;
        try { status = await bootApi('/backup/daily', { method: 'POST' }); }
        catch { /* 連不上就當沒這回事，下次開 app 再說 */ }
        paintBackupAlert(document.getElementById('backup-alert'), status, esc, icon);
      } },
      // 開 app 自動對齊帳戶名（使用者定 2026-07-21「改一次、處處同步」）：修「帳戶改名後、既有交易顯示名沒跟上」的舊資料。
      // 零操作、有變動才重繪（帳戶儲存時的 beforeSave 也會對齊）。
      { key: 'accounts', run: async () => {
        const r = await bootApi('/accounts/reconcile-names', { method: 'POST' });
        if (r?.changed) router();
        return r;
      } },
      // 店名規則更新後自動整理（使用者定 2026-07-19）：規則住在程式碼裡，以前要「合併→重啟→**記得手動按整理**」，
      // 少一步就沒生效（使用者實際踩過）。改成開 app 自動比對規則指紋，同一版只跑一次。
      // 回傳 outcome 給總覽的狀態區塊：unchanged／applied／declined（使用者按取消）／blocked／unknown。
      { key: 'storeNames', run: async () => {
        // 會動到「學過的分類/自訂名」＝不可逆，先問過再套用：平時無感自動跑，
        // 只有這種會覆蓋心血的情況才停下來確認——呼應「平靜日不造噪音，有事才出聲」。
        // ⚠️ 迴圈而不是單次 if：後端的 needsConfirmation 是**單一個 truthy 旗標**（形狀與理由見
        // lib/services/statement-import.js 的 normalizeIfRulesChanged），這裡照著它的通則接——
        // 認得的原因問完再送一次，不認得的回 unknown（總覽寫出來），不會靜靜掉進「沒事發生」。
        // ⚠️ 不要在這裡接「備份沒存成也要繼續」那一類確認：不可逆操作前的自動備份是本專案刻意不做的
        // （理由見 lib/services/backup.js 的設計註解），test/vault-and-backup-integrity.test.js
        // 的〈裁決〉那一題釘著這條路不得認那種旗標。
        /** @type {{force?: boolean}} */
        const answers = {};
        let r = await bootApi('/statement/normalize-auto', { method: 'POST' });
        for (let asked = 0; r?.needsConfirmation && asked < 3; asked++) {
          if (r.needsConfirmation === true) {
            const cf = r.learnedConflicts || [], nc = r.learnedNameChanges || [];
            // 真實總數：明細只截 50 筆，計數必須用 Total——否則會把截斷後的筆數冒充成完整總數
            const total = (r.learnedConflictTotal ?? cf.length) + (r.learnedNameChangeTotal ?? nc.length);
            const lines = [
              ...cf.slice(0, 4).map((/** @type {any} */ c) => `・「${c.key}」的設定：留下 ${c.kept}，捨棄 ${c.dropped}`),
              ...nc.slice(0, 4).map((/** @type {any} */ c) => `・你取的店名「${c.before}」→ ${c.after || '清除'}`)];
            const ok = confirm('店名規則有更新，套用後會蓋掉以下你教過／取過的東西（刪掉規則也救不回來）：\n\n'
              + lines.join('\n') + `\n\n共 ${total} 項。要現在套用嗎？（選取消可稍後到設定頁處理）`);
            if (!ok) return { outcome: 'declined' };
            answers.force = true;
          } else {
            // 不認得的原因＝前後端版本走散。**不替使用者猜、也不安靜跳過**：什麼都沒做要寫出來；問過他就當場回話。
            if (answers.force) toast('店名規則這次沒有套用（伺服器回了一個目前看不懂的狀況），資料沒有變動', true);
            return { outcome: 'unknown' };
          }
          try { r = await bootApi('/statement/normalize-auto', { method: 'POST', body: answers }); }
          catch (e) {   // 他剛按了確定：出錯或逾時也要回話；逾時時伺服器可能還在做，所以不說「沒有套用」（#651 r4 #1）
            toast('店名規則這次出了問題，不確定有沒有套用', true);
            throw e;
          }
        }
        if (r?.needsConfirmation) {   // 只有連問三次都確認了還被擋才會到這裡＝一定問過他
          toast('店名規則這次沒有套用（確認過了仍被擋下），資料沒有變動', true);
          return { outcome: 'blocked' };
        }
        if (!r?.ran) {   // ran:false 又沒要確認＝規則指紋已經對上（例如別的分頁剛套用過）
          if (answers.force) toast('店名規則已經是最新的，這次不用套用');
          return { outcome: 'unchanged', forced: !!answers.force };
        }
        const bits = [r.changed && `${r.changed} 筆說明`, r.keyChanged && `${r.keyChanged} 筆店家身分`,
          r.learnedRemapped && `${r.learnedRemapped} 筆學過的設定改掛到新的店家身分`,
          r.learnedNamesFixed && `${r.learnedNamesFixed} 筆學過的舊名`].filter(Boolean);
        // ⚠️ 問過使用者就**一定要回話**（他剛按下的是不可逆的那一步）：
        // 只有學習表衝突、沒有其他變動時 bits 是空的，靜靜結束會讓剛按下「確定」的人不知道到底做了沒。
        if (answers.force) toast(bits.length ? `店名規則已更新，自動整理了 ${bits.join('、')} ✨` : '店名規則已更新並套用 ✨');
        // ↑ 問過他之後的每一條結束路徑都要回話：成功（這裡）、出錯或逾時、已是最新、看不懂、確認後仍被擋
        if (bits.length || answers.force) router();
        return { outcome: 'applied', bits, forced: !!answers.force };
      } },
      // 查 ETF 國家比重有沒有新資料：伺服器自己決定該不該查、在背景做，這裡不等結果，所以**不列進總覽的狀態區塊**；
      // 查不到或沒換上會變成總覽的提醒（lib/etf-weights.js 的 etfWeightReminders）。
      { key: 'etfWeights', run: () => bootApi('/etf-weights/refresh-auto', { method: 'POST' }) },
    ]);
    // 狀態區塊要的四個時間（報價時間＋上次真的推進／對齊／整理；都是伺服器擁有的欄位，各步驟不回傳）；讀不到就不寫時間。
    try { stamps = pickStamps(await bootApi('/settings')); } catch { /* 讀不到就不寫時間 */ }
  } finally {
    _bootResolve({ at, quotesAt, results, stamps });
  }
})();
