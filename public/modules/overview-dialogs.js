// @ts-check
// 總覽（還有資產配置頁、銀行收支頁）點了會跳出的說明視窗：每一個畫面長什麼樣、拉桿與開關算出什麼。
// 設計照 Codex 做的參考包 finance-dialogs；數字一律用 /api/summary 那一份
// （lib/derive.js 的 buildSummary、lib/overview.js），這裡不另外算一套帳。試算只改畫面，不寫回帳本。
// 純字串、不碰 document（applyPatch 只動呼叫端交進來的那一塊）：開窗、返回、存檔在 overview-windows.js。
// 可支應生活（months）參考包沒有，還是 overview-info.js 那一套。

import { addUp, fraction } from './money-math.js';
import { dashboardMonthLabel, isMonthEnd } from './dashboard-forest.js';
import { LOAN_LATER, loanDay, loanNote, stockNote } from './ib-leverage.js';
import { colorOf, shares } from './overview-cards.js';

/** @typedef {import('./overview-cards.js').Deps} Deps */
/** @typedef {import('./overview-cards.js').Summary} Summary */
/** 銀行收支頁選的那段期間：日常的收入、支出，另外列的一次性。
 * @typedef {{ income: number, expense: number, net: number, dailyCount: number, oneOff: { count: number, net: number }, label: string }} Daily */
/** 拉桿一動就跟著換的元素：data-k 對到要換的字、樣式、屬性、藏不藏、哪個 class 開關。
 * @typedef {Record<string, { text?: string, hidden?: boolean, style?: Record<string, string>, attr?: Record<string, string>, toggle?: Record<string, boolean> }>} Patch */
/** hover＝滑到第幾項（null＝離開）時畫面要改的地方，names＝每一項的名字，只有資產配置有。
 * @typedef {{ title: string, icon?: string, date?: string, head?: string, html: string, live?: (state: Record<string, any>) => Patch, hover?: (i: number|null) => Patch, names?: string[] }} Screen */
/** @typedef {{ s: Summary, state: Record<string, any>, deps: Deps, own: { title?: string, daily?: Daily, notes?: [string, string][], plain?: boolean, ordered?: boolean, asks?: Summary['ownTransfers'], again?: boolean } }} Ctx */
/** @typedef {Summary['overview']['flow']} Flow */

const M = 10_000, PAGE = 4, TOP = 5;
/** 資產類別的圖示與底色。名字是使用者可以自己打的字，查表用 Object.hasOwn（鐵則 3.5）。 */
const KIND = /** @type {Record<string, [string, string]>} */ ({ 股票: ['chart-combined', 'blue'], 現金: ['lucide-wallet', 'green'], 債券: ['receipt', 'red'], 房產: ['house', 'orange'], 黃金: ['gem', 'yellow'] });
const kindOf = (/** @type {string} */ name) => Object.hasOwn(KIND, name) ? KIND[name] : ['package', 'blue'];
const CYCLE = /** @type {Record<string, [string, number]>} */ ({ monthly: ['月繳', 1], quarterly: ['季繳', 3], semiannual: ['半年繳', 6], yearly: ['年繳', 12] });
/** 圓環的顏色寫進 style：資產配置頁帶來的顏色不是 #色碼 就不用。 */
const safeColor = (/** @type {unknown} */ c, /** @type {string} */ name) => typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : colorOf(name);

/** 哪些入口用這一套視窗（其餘的還是 overview-info.js）。 */
export const DIALOGS = new Set(['assets', 'net', 'debt', 'change', 'alloc', 'cash', 'leverage', 'flow', 'daily', 'pay', 'subs', 'holdings', 'own']);

// ── 數字的寫法 ──────────────────────────────────────────────

/** 一萬以下寫元、以上寫萬（萬照總覽卡片的 wan），單位字縮小。 @param {number} n @param {Deps} deps */
const sized = (n, { wan, money }) => (Math.abs(n) < M ? money(n) : wan(n)).replace(/ ([萬元])$/, ' <small>$1</small>');
/** 同上，不縮小：表格與明細用。 @param {number} n @param {Deps} deps */
const flat = (n, { wan, money }) => Math.abs(n) < M ? money(n) : wan(n);
/** 剛好整萬寫萬，不然寫到元：試算還款的金額。千分位與負號都照 money，理由同下面的 bare。 @param {number} n @param {Deps['money']} money */
const exact = (n, money) => { const r = Math.round(n); return r && r % M === 0 ? money(r / M).replace(/ 元$/, ' 萬') : money(n); };
const plus = (/** @type {number} */ n, /** @type {string} */ text) => `${n > 0 ? '+' : ''}${text}`;
const tone = (/** @type {number} */ n) => n > 0 ? 'fd-pos' : n < 0 ? 'fd-neg' : '';
const monthDay = (/** @type {string} */ date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
/** 全站的金額寫法（app.js 的 money：四捨五入、千分位、負號用 −）去掉「元」，單位另外縮小或接在別的字後面。
 * 自己再寫一套千分位，全站改格式時這幾處會悄悄跟別處不一樣。 @param {number} n @param {Deps} deps */
const bare = (n, { money }) => money(n).replace(/ 元$/, '');

/** 整數百分比；有一點點但四捨五入成 0 寫 <1%，還差一點才滿寫 >99%。 @param {number} n @param {number} total */
export function percentText(n, total) {
  if (!(total > 0)) return '—';
  const v = Math.round(100 * n / total);
  return n > 0 && v === 0 ? '<1%' : n < total && v === 100 ? '>99%' : `${v}%`;
}

// ── 試算 ───────────────────────────────────────────────────

/** 還款拉桿一格多少錢：越大一格越大，最後一格剛好落在上限（不到一萬的零頭也還得到）。 @param {number} most */
export function paymentRange(most) {
  const top = Math.max(0, most), step = top >= 1_000_000 ? M : top >= 100_000 ? 1000 : top >= M ? 100 : 1;
  return { steps: Math.ceil(top / step), step, at: (/** @type {number} */ i) => Math.min(Math.max(0, i) * step, top) };
}
/** 還得了多少：欠的錢，最多到手上的現金。 @param {Summary} s */
const payable = (s) => Math.min(Math.max(0, s.overview.cash.total), s.liabilities);
/** 帳本的數字換了，拉桿停在哪一格要跟著換：照原來那個金額算，拉到底的還是在底。 @param {number} pay 第幾格 @param {Summary} was @param {Summary} now */
export function samePayment(pay, was, now) {
  const before = paymentRange(payable(was)), after = paymentRange(payable(now));
  return pay >= before.steps ? after.steps : Math.min(Math.round(before.at(pay) / after.step), after.steps);
}

/** 用現金還掉 paid：資產、負債一起變少，淨資產不變。還款後資產是零或淨資產是負的，比例沒有意義，回 null。
 * @param {{ assets: number, debt: number }} now @param {number} paid */
export function repay({ assets, debt }, paid) {
  const after = addUp([assets, -paid]), rest = addUp([debt, -paid]), net = addUp([after, -rest]), share = after > 0 && net >= 0 ? rest / after : null;
  let debtText = '—', netText = '—';
  if (share !== null) {
    const p = Math.round(share * 100);
    debtText = rest > 0 && p === 0 ? '<1%' : net > 0 && p === 100 ? '>99%' : `${p}%`;
    netText = rest > 0 && p === 0 ? '>99%' : net > 0 && p === 100 ? '<1%' : `${100 - p}%`;
  }
  return { assets: after, debt: rest, net, paid, share, debtText, netText };
}

/** 股價跌 drop%、借款不變時的槓桿；threshold＝跌多少剛好碰到上限（0＝現在就到了、null＝跌光也碰不到）。
 * 都用整數相除：跌 0% 的要跟現在的槓桿是同一個數字，剛好碰到上限的也才認得出來。
 * @param {{ market: number, equity: number, cap: number }} account @param {number} drop */
export function stress({ market, equity, cap }, drop) {
  const own = [[equity, 100], [market, drop, -1]];   // 跌了以後剩下的自有資金，乘 100
  const before = equity > 0 && market > 0 ? fraction([[market]], [[equity]]) : null;
  const ratio = market > 0 && fraction(own, [[1]]) > 0 ? fraction([[market, 100], [market, drop, -1]], own) : null;
  const threshold = before === null ? null : cap <= before ? 0 : equity >= market ? null : fraction([[cap, equity, 100], [market, -100]], [[market, cap], [market, -1]]);
  const state = ratio === null ? 'missing' : ratio === cap ? 'near' : ratio > cap ? 'over' : 'under';
  return { before, ratio, threshold, state };
}

/** 前月的日常收支，套上還沒存的「日常／一次性」草稿。從後端算好的合計出發，只加減改到的那幾筆，
 * 沒改的時候跟總覽卡片是同一個數字。退款是負的支出，照原本的方向加減。
 * @param {Flow} flow @param {Map<string, boolean>} [draft] id → 改成一次性嗎 */
export function flowTotals(flow, draft = new Map()) {
  let { income, expense } = flow, onceCount = flow.oneOff.count, onceNet = flow.oneOff.net, dailyCount = 0;
  for (const item of flow.items) {
    const now = draft.has(item.id) ? draft.get(item.id) : item.oneOff;
    if (!now) dailyCount += 1;
    if (now === item.oneOff) continue;
    const into = now ? 1 : -1, signedAmount = item.type === 'income' ? item.amount : -item.amount;
    if (item.type === 'income') income -= into * item.amount; else expense -= into * item.amount;
    onceCount += into; onceNet += into * signedAmount;
  }
  return { income, expense, net: income - expense, onceCount, onceNet, dailyCount };
}

/** 真的要送出去的改動：只有跟帳本現在不一樣的那幾筆，帶著原本是什麼，存之前拿來核對有沒有被別人改過。
 * @param {Flow} flow @param {Map<string, boolean>} draft */
export const changeSetOf = (flow, draft) => flow.items.filter(item => draft.has(item.id) && draft.get(item.id) !== item.oneOff)
  .map(item => ({ id: item.id, from: item.oneOff, to: /** @type {boolean} */ (draft.get(item.id)) }));

/** 圓環上點到哪一段：fraction＝從十二點鐘順時鐘轉了幾分之幾。 @param {number[]} values @param {number} fraction */
export function segmentAt(values, fraction) {
  let left = (((fraction % 1) + 1) % 1) * values.reduce((a, b) => a + b, 0);
  for (let i = 0; i < values.length; i++) { if (left < values[i]) return i; left -= values[i]; }
  return values.length - 1;
}

/** 把 Patch 套到畫面上；key 是本檔自己定的，不是使用者的字。 @param {ParentNode} root @param {Patch} patch */
export function applyPatch(root, patch) {
  for (const [key, change] of Object.entries(patch)) {
    for (const el of /** @type {HTMLElement[]} */ ([...root.querySelectorAll(`[data-k="${key}"]`)])) {
      if (change.text !== undefined) el.textContent = change.text;
      if (change.hidden !== undefined) el.hidden = change.hidden;
      for (const [name, value] of Object.entries(change.style ?? {})) el.style.setProperty(name, value);
      for (const [name, value] of Object.entries(change.attr ?? {})) el.setAttribute(name, value);
      for (const [name, on] of Object.entries(change.toggle ?? {})) el.classList.toggle(name, on);
    }
  }
}

// ── 共用的幾塊 ─────────────────────────────────────────────

/** 大數字、一句話，右邊一張插圖（public/assets/dialog-名稱.webp）。插圖只是裝飾，alt 留空。
 * @param {string} art @param {string} value 已經組好、使用者的字都跳脫過 @param {string} lead @param {string} [cls] @param {boolean} [long] */
function hero(art, value, lead, cls = '', long = false) {
  // 大數字用 div：底下那句的 .fd-hero p 會蓋掉正負的顏色與間距（參考包也是 div）
  const text = `<div><div class="fd-amount${cls ? ` ${cls}` : ''}" data-long="${long}">${value}</div><p>${lead}</p></div>`;
  if (!art) return `<div class="fd-hero fd-basic">${text}</div>`;
  const slot = art === 'cash' ? ' fd-wallet' : art === 'leverage' ? ' fd-balance' : '';
  return `<div class="fd-hero${slot ? '' : ' fd-summary'}">${text}<div class="fd-art${slot} fd-${art}-art" aria-hidden="true"><img src="assets/dialog-${art}.webp" alt="" draggable="false"></div></div>`;
}
/** 底下的名詞解釋。 @param {[string, string][]} pairs @param {string} [cls] */
const defs = (pairs, cls = '') => `<div class="fd-defs${cls ? ` ${cls}` : ''}">${pairs.map(([term, text]) => `<div><b>${term}</b><span>${text}</span></div>`).join('')}</div>`;
const note = (/** @type {string} */ html) => `<p class="fd-note">${html}</p>`;
const empty = (/** @type {string} */ text) => `<p class="fd-empty" role="status">${text}</p>`;
/** 圓角方塊裡一個圖示。 @param {string} name @param {string} hue @param {Deps['icon']} icon */
const glyph = (name, hue, icon) => `<span class="fd-glyph fd-${hue}-bg" aria-hidden="true">${icon(name, 19)}</span>`;
/** 換到同一個視窗裡的另一個畫面，按返回回到這顆。 @param {string} to @param {string} text @param {Deps['icon']} icon */
const jump = (to, text, icon) => `<button type="button" class="fd-jump" data-act="go" data-go="${to}" data-focus="go-${to}">${text}${icon('arrow-right', 18)}</button>`;
const figure = (/** @type {string} */ name, /** @type {string} */ value) => `<div><span>${name}</span><strong>${value}</strong></div>`;
/** 拉桿：外面那層的 --progress 是填色到哪裡。 @param {string} name @param {number} max @param {number} value @param {string} ends @param {string} [extra] */
const slider = (name, max, value, ends, extra = '') => `<div class="fd-slider" data-k="${name}-track"${extra}><input type="range" id="fd-${name}" name="${name}" min="0" max="${max}" step="1" value="${value}" data-k="${name}-input"${max ? '' : ' disabled'}>${ends}</div>`;
/** 拉到幾分之幾。 @param {number} fraction */
const progress = (fraction) => ({ '--progress': `${(Math.min(1, Math.max(0, fraction)) * 100).toFixed(2)}%` });

// ── 各個畫面 ───────────────────────────────────────────────

/** 依金額由大到小（一樣多照原本的順序），沒有金額的排最後。資產配置頁帶來的是自己的分法與顏色。 @param {Summary} s */
function classList(s, own) {
  /** @type {{ name: string, value: number, inside: [string, number][], color?: string, text?: string }[]} */
  const classes = s.overview.classes;
  // 總覽的資產配置由大排到小，視窗跟著；別頁（資產配置頁）有自己的排法，照它給的順序，視窗才跟它的卡片一致
  const order = own.ordered ? [...classes] : [...classes].sort((a, b) => Math.max(0, b.value) - Math.max(0, a.value));
  return order.map(each => ({ ...each, color: safeColor(each.color, each.name) }));
}

/** @type {Record<string, (ctx: Ctx) => Screen>} */
const SCREENS = {
  assets: ({ s, deps, own }) => {
    const { esc, icon } = deps, loaned = s.overview.broker.loan > 0, groups = classList(s, own).filter(each => each.value > 0);
    /** @type {Record<string, string>} */
    const about = { 股票: loaned ? '含用借款買入的股票' : '', 現金: '銀行、券商和手邊的現金' };
    const rows = groups.map(each => {
      const [name, hue] = kindOf(each.name), sub = Object.hasOwn(about, each.name) ? about[each.name] : '';
      return `<div class="fd-source">${glyph(name, hue, icon)}<div><b>${esc(each.name)}</b>${sub ? `<small>${sub}</small>` : ''}</div><strong>${sized(each.value, deps)}</strong></div>`;
    }).join('');
    return { title: '總資產', icon: 'pie', html: hero('assets', sized(s.assets, deps), '名下所有資產的台幣總值，還沒扣掉負債。')
      + (s.assets > 0 ? `<div class="fd-rowlist">${rows}</div>` : empty('目前沒有已登記的資產。'))
      + `<div class="fd-footer"><span>借款列在負債，不重複加進資產。</span>${jump('alloc', '查看資產配置', icon)}</div>` };
  },

  net: ({ s, state, deps }) => {
    const { money } = deps, { assets, liabilities: debt, netWorth } = s;
    const most = payable(s), range = paymentRange(most), ends = `<div class="fd-line fd-extremes"><span>0 元</span><span>${!(debt > 0) ? '無負債' : most === debt ? `還清 ${exact(debt, money)}` : `可用現金 ${exact(most, money)}`}</span></div>`;
    const row = (/** @type {string} */ name, /** @type {number} */ now, /** @type {string} */ key) => `<tr><th scope="row">${name}</th><td title="${money(now)}">${flat(now, deps)}</td><td data-k="${key}"></td></tr>`;
    return { title: '淨資產', icon: 'scale',
      html: hero('net', sized(netWorth, deps), '總資產扣掉所有負債後，剩下的就是淨資產。', netWorth < 0 ? 'fd-neg' : '')
        + `<div class="fd-relation"><div class="fd-stack" role="img" data-k="graph"><span class="fd-bar-net" data-k="net-bar"></span><span class="fd-bar-debt" data-k="debt-bar"></span></div>
          <div class="fd-line fd-keyline" data-k="legend"><span><i class="fd-dot fd-dot-net"></i>淨資產 <span data-k="net-share"></span></span><span><i class="fd-dot fd-dot-debt"></i>負債 <span data-k="debt-share"></span></span></div><p class="fd-note" data-k="unavailable" hidden></p></div>`
        + `<div class="fd-trial fd-net-trial"><div class="fd-line fd-caption"><label for="fd-pay">試算還款金額</label><output for="fd-pay" data-k="paid"></output></div>${slider('pay', range.steps, Number(state.pay ?? 0), ends)}
          <table class="fd-matrix" aria-label="還款前後金額"><thead><tr><th scope="col">項目</th><th scope="col">現在</th><th scope="col">還款後</th></tr></thead>
          <tbody>${row('總資產', assets, 'assets-after')}${row('負債', debt, 'debt-after')}${row('淨資產', netWorth, 'net-after')}</tbody></table></div>`
        + note('<b>只還本金，淨資產不變。</b>現金與負債同時減少，利息和手續費另計。'),
      live: ({ pay = 0 }) => {
        const x = repay({ assets, debt }, range.at(Number(pay))), shown = x.share !== null, words = `淨資產 ${x.netText}，負債 ${x.debtText}`;
        /** @type {Patch} */
        const patch = { paid: { text: exact(x.paid, money) }, graph: { hidden: !shown, attr: { 'aria-label': `${x.paid ? '還款後' : '目前'}${words}` } }, legend: { hidden: !shown },
          unavailable: { hidden: shown, text: x.assets <= 0 ? '總資產為零，無法計算占比。' : '負債高於總資產，請看下方金額。' },
          'net-bar': { hidden: !(x.net > 0), style: { width: `${(100 - 100 * (x.share ?? 0)).toFixed(3)}%` } }, 'debt-bar': { hidden: !(x.debt > 0), style: { width: `${(100 * (x.share ?? 0)).toFixed(3)}%` } },
          'net-share': { text: x.netText }, 'debt-share': { text: x.debtText },
          'pay-track': { style: progress(range.steps ? Number(pay) / range.steps : 0) },
          'pay-input': { attr: { 'aria-valuetext': `還款 ${exact(x.paid, money)}，剩餘負債 ${exact(x.debt, money)}${shown ? `，${words}` : ''}` } } };
        for (const [key, value] of /** @type {[string, number][]} */ ([['assets-after', x.assets], ['debt-after', x.debt], ['net-after', x.net]])) patch[key] = { text: flat(value, deps), attr: { title: money(value) } };
        return patch;
      } };
  },

  debt: ({ s, deps }) => {
    const { esc, icon } = deps, debts = s.overview.debts, one = debts.length === 1;
    const lead = !debts.length ? '目前沒有已登記的負債。' : debts.every(([, , broker]) => broker) ? '目前的負債全部來自券商借款。' : `目前有 ${debts.length} 筆尚未償還的負債。`;
    return { title: '總負債', icon: 'credit-card',
      html: hero('debt', sized(s.liabilities, deps), lead)
        + debts.map(([name, value, broker]) => `<div class="fd-source${one ? ' fd-source-quiet' : ''}">${glyph('landmark', 'orange', icon)}<div><b>${esc(name || '（未命名）')}</b>${broker ? '<small>券商借款</small>' : ''}</div>${one ? '' : `<strong>${sized(value, deps)}</strong>`}</div>`).join('')
        + defs([['計入負債', '房貸、其他貸款、券商借款及帳戶負餘額。'], ['未繳卡費', '登記為「信用卡未繳餘額」後才會列入。']]) };
  },

  change: ({ s, deps }) => {
    const { icon } = deps, { amount, current, previous, currentMonth } = s.change, date = dashboardMonthLabel(currentMonth);
    const wrong = s.monthFixes?.length ? `<div class="fd-footer"><span>有 ${s.monthFixes.length} 個月記的不是那個月最後的數字。</span>${jump('fixes', '看清單', icon)}</div>` : '';
    if (amount === null || !current || !previous) return { title: '本月淨資產變動', icon: 'trending', date, html: empty('缺少上個月的快照，暫時無法比較。') + wrong };
    const long = (/** @type {string} */ day) => ` ${monthDay(day).replace('/', ' 月 ')} 日`;
    const from = previous.date ?? '', monthEnd = isMonthEnd(from), today = current.date ?? '';   // 月底沒開 App 的話，比的是更早的那一天：照實寫日期，不可以叫它上月底
    const rate = previous.netWorth > 0 && amount ? Math.abs(amount / previous.netWorth * 100) : null;
    const lead = `截至${long(today)}，淨資產比${monthEnd ? '上月底' : from ? long(from) : '上個月最後一次紀錄'}${amount === 0 ? '持平' : amount > 0 ? '增加' : '減少'}${rate === null ? '' : rate < .05 ? '不到 0.1%' : `約 ${rate.toFixed(1)}%`}。`;
    return { title: '本月淨資產變動', icon: 'trending', date,
      html: hero('', plus(amount, sized(amount, deps)), lead, tone(amount))
        + `<div class="fd-dates">${figure(`${from && `${monthDay(from)} · `}${monthEnd ? '上月底' : '上月最後一次紀錄'}`, sized(previous.netWorth, deps))}${icon('arrow-right', 21)}${figure(`${monthDay(today)} · 現在`, sized(current.netWorth, deps))}</div>`
        + defs([['變動來源', '收入、支出、股價和匯率都會影響淨資產，不能把增加的金額全算成投資獲利。'], ['償還本金', '現金和負債同時減少，淨資產不變。']]) + wrong };
  },

  fixes: ({ s, state, deps }) => {
    const { esc, money, wan } = deps, list = s.monthFixes ?? [], busy = Boolean(state.busy);
    const seen = (/** @type {number} */ n) => Math.sign(n) * Number(wan(n).replace(/[^\d.]/g, ''));   // 寫成萬的話，畫面上看到的那個數字
    // 要改的數字一個一列；同一個月的第二個起不重寫月份
    const rows = list.flatMap(({ month, date, changes }) => changes.map(([name, from, to], i) => {
      const head = i ? name : `${monthDay(date)} ${name}`, by = to - from;
      // 三個數字都滿一萬，寫成萬之後相減也還對得上，才寫萬；不然整列寫到元（700 萬 → 701 萬，其實只差 700 元）：按下去沒有復原，不可以讓他猜哪個才對
      const cell = [from, to, by].every(n => Math.abs(n) >= M) && Math.abs(seen(to) - seen(from) - seen(by)) < .05 ? wan : money;
      return `<tr${i ? '' : ' class="fd-month"'}><th scope="row">${i ? '' : `<b>${esc(dashboardMonthLabel(month))}</b> `}<small>${head}</small></th>`
        + `<td title="${money(from)}">${cell(from)}</td><td title="${money(to)}">${cell(to)}</td><td class="${tone(by)}" title="${money(by)}">${plus(by, cell(by))}</td></tr>`;
    }));
    return { title: '以前記錯的月份',
      html: `<p>App 每個月留一筆數字，給走勢圖和「本月淨資產變動」用。以前的版本，當天<b>記過一次</b>，後來數字再變也不會自己更新。下面這幾個月，記到的是比較早的數字。</p>`
        + `<table class="fd-pf-data fd-fixes-table" aria-label="記錯的月份、原本記的與改成的數字"><thead><tr><th scope="col">月份</th><th scope="col">原本記的</th><th scope="col">改成</th><th scope="col">差多少</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
        + note('改了以後，用到這幾個月的走勢圖和數字會跟著變。帳戶、持股和每天的紀錄都不會動。<b>改了沒有「復原」可以按。</b>')
        + `<p class="fd-error" role="alert"${state.alert ? '' : ' hidden'}>${state.alert ? esc(state.alert) : ''}</p>`
        + `<div class="fd-end"><button type="button" class="fd-text" data-act="back" data-focus="cancel"${busy ? ' disabled' : ''}>先不改</button><button type="button" class="fd-confirm" data-act="fix-months" data-focus="fix"${busy || !list.length ? ' disabled' : ''}>${busy ? '改正中…' : '照清單改正'}</button></div>` };
  },

  alloc: ({ s, state, deps, own }) => {
    const { esc, icon } = deps, total = s.assets, list = classList(s, own), active = list.filter(each => each.value > 0);
    const part = total > 0 ? shares(list.map(each => Math.max(0, each.value)), total) : [];
    const share = (/** @type {typeof list[number]} */ each, /** @type {number} */ i) => each.text ?? (each.value > 0 && part[i] === 0 ? '<1%' : `${part[i]}%`);
    const picked = active.find(each => each.name === state.pick), [num, unit] = flat(total, deps).split(' ');
    // 滑到一類時其他類淡掉，跟總覽卡片的 .fade 同一個濃度（overview.css 的 opacity .28）；圓環是一張漸層，淡掉＝顏色混進底色
    const bandsFor = (/** @type {number|null} */ focus) => {
      let start = 0;
      return active.map((each, i) => {
        const from = start; start += 100 * each.value / total;
        const gap = active.length === 1 ? 0 : Math.min(.45, (start - from) / 5);
        const color = focus === null || focus === i ? each.color : `color-mix(in srgb, ${each.color} 28%, var(--fd-paper))`;
        return `${color} ${from.toFixed(3)}% ${(start - gap).toFixed(3)}%, var(--fd-paper) ${(start - gap).toFixed(3)}% ${start.toFixed(3)}%`;
      });
    };
    const bands = bandsFor(null);
    const wheel = `<div class="fd-wheel" role="img" data-act="wheel" data-values="${active.map(each => each.value).join(',')}" aria-label="總資產 ${num} ${unit}。${active.map(each => `${esc(each.name)} ${share(each, list.indexOf(each))}`).join('，')}"${bands.length ? ` style="background:conic-gradient(${bands.join(',')})"` : ''} data-k="wheel"><div><span data-k="wheel-name">總資產</span><strong data-k="wheel-num">${num}</strong><span data-k="wheel-unit">${unit}</span></div></div>`;
    const rows = list.map((each, i) => each.value > 0
      ? `<button type="button" class="fd-allocrow" data-act="pick" data-pick="${active.indexOf(each)}" data-focus="pick-${active.indexOf(each)}" data-k="row-${active.indexOf(each)}" aria-controls="fd-mix-detail" aria-expanded="${each === picked}"><span><i class="fd-dot" style="background:${each.color}"></i>${esc(each.name)}</span><span>${flat(each.value, deps)}</span><b>${share(each, i)}</b>${icon('chevron-down', 14)}</button>`
      : `<div class="fd-allocrow fd-none"><span>${esc(each.name)}</span><span>—</span><span>—</span><span></span></div>`).join('');
    const stock = picked?.name === '股票' && s.ib?.count > 0 ? `<div class="fd-footer fd-stock-foot"><span>投資組合列出所有持股，也含債券型、黃金型 ETF。</span>${jump('holdings', '查看投資組合', icon)}</div>` : '';
    const detail = picked ? `<div class="fd-detailhead">${esc(picked.name)}明細</div>${picked.inside.map(([name, value]) => `<div class="fd-line"><span>${esc(name || '（未命名）')}</span><b>${flat(value, deps)}</b></div>`).join('')}${stock}` : '';
    return { title: own.title || '資產配置', icon: 'pie',
      html: `<div class="fd-allocation">${wheel}<div class="fd-legend"><div class="fd-allocrow fd-small"><span>類別</span><span>金額</span><span>占比</span><span></span></div>${rows}</div></div>`
        + `<div class="fd-detail" id="fd-mix-detail" aria-live="polite"${picked ? '' : ' hidden'}>${detail}</div>`
        + defs([['占比怎麼算', '這裡用總資產計算。投資組合頁的紀律檢查用淨資產計算，有負債時比重會較高。'], ['ETF 分類', '依投資內容歸類，例如債券型 ETF 算在債券。']]),
      names: active.map(each => each.name),   // 記得的是哪一類、不是第幾項：換成新的數字後，金額變了順序也會變
      hover: i => {
        const each = i === null ? undefined : active[i], [n, u] = each ? flat(each.value, deps).split(' ') : [num, unit];
        /** @type {Patch} */
        const patch = { 'wheel-name': { text: each ? each.name : '總資產' }, 'wheel-num': { text: n }, 'wheel-unit': { text: u ?? '' } };
        if (bands.length) patch.wheel = { style: { background: `conic-gradient(${bandsFor(each ? i : null).join(',')})` } };
        active.forEach((_, k) => { patch[`row-${k}`] = { toggle: { 'fd-fade': Boolean(each) && k !== i } }; });
        return patch;
      } };
  },

  cash: ({ s, state, deps }) => {
    const { esc, icon } = deps, { cash } = s.overview;
    const group = (/** @type {'local'|'foreign'} */ key, /** @type {string} */ name, /** @type {string} */ symbol, /** @type {string} */ hue) => {
      const items = cash.accounts.filter(each => (each.currency === 'TWD') === (key === 'local')), open = Boolean(state[key]) && items.length > 0;
      return `<button type="button" class="fd-source fd-expand" data-act="open" data-open="${key}" data-focus="open-${key}" aria-controls="fd-${key}-detail" aria-expanded="${open}"${items.length ? '' : ' disabled'}>${glyph(symbol, hue, icon)}<span>${name}</span><strong>${sized(addUp(items.map(each => each.value)), deps)}</strong>${icon('chevron-down', 18)}</button>
        <div class="fd-detail" id="fd-${key}-detail"${open ? '' : ' hidden'}><div class="fd-detailhead">${key === 'local' ? '帳戶明細' : '帳戶明細 · 已折合台幣'}</div>${items.map(each => `<div class="fd-line"><span>${esc(each.name || '（未命名）')}${key === 'foreign' ? ` <small>${esc(each.currency)}</small>` : ''}</span><b>${flat(each.value, deps)}</b></div>`).join('')}</div>`;
    };
    return { title: '現金餘額', icon: 'lucide-wallet',
      html: hero('cash', sized(cash.total, deps), '銀行、券商和手邊的現金，已換算成台幣。')
        + `<div class="fd-rowlist">${group('local', '台幣現金', 'banknote', 'green')}${group('foreign', '外幣折合台幣', 'arrow-left-right', 'blue')}</div>`
        + note('總額以未取整的金額加總。券商帳戶裡的負餘額列入負債。黃金存摺的資產類別填「黃金」，就不算在這裡；家裡的現金填「現金」，就算在這裡。') };
  },

  leverage: ({ s, state, deps }) => {
    const { icon, esc } = deps, { value: market, loan, basis } = s.overview.broker, equity = addUp([market, -loan]), cap = Number(state.cap ?? s.overview.broker.cap);
    const base = stress({ market, equity, cap }, 0), day = loan > 0 ? loanDay(basis) : null, date = `IBKR 帳戶${day ? `・借款 ${day} 同步` : ''}`;
    if (base.before === null) return { title: '融資槓桿', icon: 'seesaw', date, html: empty('目前沒有股票市值，或自有資金不足，無法計算槓桿。') };
    const limit = base.threshold, marked = limit !== null && limit > 0 && limit <= 50, at = marked ? limit / 50 : 0;
    const mark = limit === 0 ? '目前已達或超過上限' : !marked ? '跌 50% 仍低於上限' : `約跌 ${limit < 10 ? limit.toFixed(1) : Math.round(limit)}% 達上限`;
    const form = `<form class="fd-setlimit" id="fd-setlimit" data-act="cap"${state.setting ? '' : ' hidden'}><div class="fd-formline"><label for="fd-cap">試算上限</label><input type="number" id="fd-cap" min="1" max="10" step=".01" required inputmode="decimal" value="${cap.toFixed(2)}" data-focus="cap">
      <div class="fd-actions"><button type="button" class="fd-text" data-act="limit" data-focus="cap-cancel">取消</button><button type="submit" class="fd-confirm">套用試算</button></div></div><span class="fd-small">只用於本次試算，不會更改你的設定。</span></form>`;
    return { title: '融資槓桿', icon: 'seesaw', date,
      html: hero('leverage', `${base.before.toFixed(2)}<span class="fd-times">×</span>`, `每 100 元自有資金，約持有 ${bare(base.before * 100, deps)} 元股票。`)
        + `<div class="fd-figures fd-lev-figures">${figure('股票市值', sized(market, deps))}${figure('自有資金', sized(equity, deps))}<button type="button" class="fd-limit" data-act="limit" data-focus="limit" aria-controls="fd-setlimit" aria-expanded="${Boolean(state.setting)}"><span>自訂上限 ${icon('pencil', 15)}</span><strong class="${cap >= base.before ? 'fd-pos' : 'fd-neg'}">${cap.toFixed(2)}×</strong></button></div>`
        + form
        + `<div class="fd-trial fd-market"><div class="fd-line fd-caption"><label for="fd-drop">假設股價下跌</label><output for="fd-drop" data-k="drop"></output></div>
          ${slider('drop', 50, Number(state.drop ?? 20), `<div class="fd-line fd-extremes"><span>0%</span><b class="fd-breakpoint">${mark}</b><span>50%</span></div>`, ` data-mark="${marked}" style="--break:calc(${(100 * at).toFixed(2)}% + ${(11 - 22 * at).toFixed(2)}px)"`)}
          <div class="fd-outcome" data-k="outcome" aria-live="polite" aria-atomic="true"><div><span>試算槓桿</span><strong data-k="ratio"></strong></div><b data-k="verdict"></b></div></div>`
        + (loan > 0 ? defs([['股票市值', stockNote(basis, esc)], ['借款', `${loanNote(basis)}${basis.stockBy === 'table' ? '' : LOAN_LATER}`]], 'fd-flow-defs') : '')
        + note('假設借款不變。這裡只比較你設定的上限，不預測強制平倉。'),
      live: ({ drop = 20 }) => {
        const x = stress({ market, equity, cap }, Number(drop)), digits = x.ratio !== null && x.state !== 'near' && Number(x.ratio.toFixed(2)) === cap ? 3 : 2;
        const text = x.ratio === null ? '—' : `${x.ratio.toFixed(digits)}×`, status = { under: '低於自訂上限', near: '達到自訂上限', over: '高於自訂上限', missing: '自有資金已不足' }[x.state];
        return { drop: { text: `${drop}%` }, ratio: { text }, verdict: { text: status }, outcome: { attr: { 'data-state': x.state } },
          'drop-track': { style: progress(Number(drop) / 50) }, 'drop-input': { attr: { 'aria-valuetext': `股價下跌 ${drop}%，試算槓桿 ${text}，${status}` } } };
      } };
  },

  flow: ({ s, state, deps }) => {
    const { icon } = deps, { flow } = s.overview, date = dashboardMonthLabel(flow.month);
    // 標成一次性的不在上面的數字裡，不說它算在裡面
    const asked = new Set((s.ownTransfers ?? []).flatMap(q => q.rows.map(row => row.id))), mixed = flow.items.filter(item => asked.has(item.id) && !item.oneOff).length;
    if (!flow.items.length) return { title: '前月現金流', icon: 'in-out', date, html: empty(`${date}還沒有銀行收支紀錄。匯入那個月的銀行對帳單，這裡就會有數字。`) };
    return { title: '前月現金流', icon: 'in-out', date,
      html: flowBody(flowTotals(flow), deps)
        + (mixed ? `<div class="fd-footer"><span>有 ${mixed} 筆可能是在你登記的帳戶之間轉的，現在算在裡面。</span>${jump('own', '看清單', icon)}</div>` : '')
        + defs([['為什麼看前月', '本月還沒結束，帳單可能還沒到齊。'], ['怎麼計算', '卡費在銀行扣款時才算支出。自己的帳戶互轉不計入；沒登記帳號的帳戶多半認不出來，會算進去。']], 'fd-flow-defs')
        + `<div class="fd-end">${state.saved ? `<span class="fd-small" role="status">${state.saved}</span>` : ''}<button type="button" class="fd-confirm" data-act="go" data-go="edit" data-focus="go-edit">${icon('sliders', 18)}調整收支分類</button></div>` };
  },

  // 對方帳號的最後幾碼跟他登記的帳戶一樣、匯入時卻沒認出來的（lib/own-transfers.js）：是不是同一個，由他選。
  own: ({ s, state, deps, own }) => {
    const { esc, money } = deps, picks = /** @type {Map<string, boolean>} */ (state.picks ?? new Map()), busy = Boolean(state.busy);
    const questions = (own.asks ?? s.ownTransfers ?? []).map(({ acct, names, rows, kept }, n) => {
      const option = (/** @type {boolean} */ same, /** @type {string} */ title, /** @type {string} */ about) => `<label class="bk-pick"><input type="radio" name="own${n}" value="${same}" data-acct="${esc(acct)}"${picks.get(acct) === same ? ' checked' : ''}><span><b>${title}</b><span>${about}</span></span></label>`;
      const lines = rows.map(row => {
        const amount = row.out ? -row.amount : row.amount;
        return `<li><span>${esc(row.date.replaceAll('-', '/'))}</span><span>${esc(row.summary || '（沒有摘要）')}<small>${esc(row.account)}</small>${row.kind ? `<small class="in">${esc(row.kind)}</small>` : ''}</span><b class="${row.moved ? 'in' : tone(amount)}">${plus(amount, money(amount))}</b></li>`;
      }).join('');
      const moved = rows.filter(row => row.moved).length, left = rows.length - moved;
      return `<fieldset class="bk-ask"${busy ? ' disabled' : ''}><legend>對方帳號 ${esc(acct)}，${names.length ? `就是你登記的「${names.map(esc).join('」或「')}」` : '是你自己的帳戶'}嗎？</legend><ul class="fd-ownrows">${lines}</ul>${kept ? `<p class="fd-small">同一個帳號另外 ${kept} 筆已經分過類別，不動。</p>` : ''}
        <div class="bk-picks">${option(true, '是，同一個帳戶', !left ? '照舊算內轉，以後匯入的也是。' : moved ? `其他 ${left} 筆也改成內轉，以後匯入的也是。` : `這 ${left} 筆改成內轉，以後匯入的也是。`)}${option(false, '不是，剛好像', moved ? `${moved} 筆「內轉」改回支出或收入，不再問。` : '照舊算支出或收入，不再問。')}</div></fieldset>`;
    }).join('');
    return { title: '這是你登記的帳戶嗎？', icon: 'bank',
      html: note(own.again ? '你剛改的那一筆，跟你之前的回答不一樣，所以<b>其餘的再問你一次</b>。'
        : '對方帳號的最後幾碼，跟你登記的帳戶一樣，也可能只是剛好像，所以請你選。匯入時沒認出來的，<b>現在算成支出或收入</b>。')
        + questions
        + defs([['改了以後', '那幾個月的收支和「可支應生活」會跟著變，帳戶餘額不會動。'], ['選錯了', '到「銀行收支」找其中一筆，按「編輯」改過來，其餘的會再問你一次。算成內轉的，要先按「內轉」才看得到。']])
        + `<p class="fd-error" role="alert"${state.alert ? '' : ' hidden'}>${state.alert ? esc(state.alert) : ''}</p>`
        + `<div class="fd-end"><button type="button" class="fd-text" data-act="back" data-focus="cancel"${busy ? ' disabled' : ''}>${own.again ? '先不改' : '之後再說'}</button><button type="button" class="fd-confirm" data-act="own-save" data-focus="own-save"${busy || !picks.size ? ' disabled' : ''}>${busy ? '儲存中…' : '儲存答案'}</button></div>` };
  },

  daily: ({ own, deps }) => {
    const daily = own.daily;
    if (!daily) return { title: '日常淨現金流', icon: 'in-out', html: empty('目前沒有可用資料。') };
    const body = daily.dailyCount || daily.oneOff.count ? flowBody({ income: daily.income, expense: daily.expense, net: daily.net, onceCount: daily.oneOff.count, onceNet: daily.oneOff.net, dailyCount: daily.dailyCount }, deps) : empty(`${daily.label}還沒有銀行收支紀錄。`);
    return { title: '日常淨現金流', icon: 'in-out', date: daily.label,
      html: body + defs(own.notes ?? [['卡費', '銀行扣款時才算支出，刷卡當天不重複計算。'], ['帳戶互轉', '自己的帳戶之間轉錢，不算收入或支出。內轉總額只計可辨識的轉出款。']]) };
  },

  edit: ({ s, state, deps }) => {
    const { esc, money, icon } = deps, { flow } = s.overview, draft = /** @type {Map<string, boolean>} */ (state.draft), base = flowTotals(flow).net, now = flowTotals(flow, draft).net;
    const count = changeSetOf(flow, draft).length, busy = Boolean(state.busy);
    const incoming = state.income ?? flow.items.some(each => each.type === 'income'), chosen = flow.items.filter(each => (each.type === 'income') === incoming);
    const pages = Math.max(1, Math.ceil(chosen.length / PAGE)), page = Math.min(Math.max(0, Number(state.page || 0)), pages - 1);
    const tab = (/** @type {boolean} */ side, /** @type {string} */ name) => `<button type="button" data-act="tab" data-side="${side}" data-focus="tab-${side}" aria-pressed="${side === incoming}">${name} ${flow.items.filter(each => (each.type === 'income') === side).length} 筆</button>`;
    const rows = chosen.slice(page * PAGE, (page + 1) * PAGE).map((each, i) => {
      const once = draft.has(each.id) ? draft.get(each.id) : each.oneOff, signedAmount = each.type === 'income' ? each.amount : -each.amount;
      const choice = (/** @type {boolean} */ kind, /** @type {string} */ name) => `<button type="button" data-act="choice" data-id="${esc(each.id)}" data-once="${kind}" data-focus="c${i}-${kind}" aria-pressed="${once === kind}">${name}</button>`;
      return `<div class="fd-editrow"><div class="fd-tx"><span>${esc(each.name)}${each.odd ? ' <em>比平常大很多</em>' : ''}</span><b class="${tone(signedAmount)}">${plus(signedAmount, money(signedAmount))}</b></div>
        <div class="fd-changebuttons" role="group" aria-label="${esc(each.name)} ${plus(signedAmount, money(signedAmount))}">${choice(false, '日常')}${choice(true, '一次性')}</div></div>`;
    }).join('');
    const pager = (/** @type {number} */ dir) => `<button type="button" data-act="page" data-dir="${dir}" data-focus="page${dir}"${page + dir < 0 || page + dir >= pages ? ' disabled' : ''}>${dir < 0 ? `${icon('chevron-left', 16)}上一頁` : `下一頁${icon('chevron-right', 16)}`}</button>`;
    return { title: '調整收支分類', date: dashboardMonthLabel(flow.month),
      html: `<fieldset class="fd-edit-fields"${busy ? ' disabled' : ''}>
        <div class="fd-draft"><div><span>調整後的日常淨額</span><strong class="${tone(now)}" aria-live="polite">${plus(now, money(now))}</strong></div><span>${count ? `調整 ${count} 筆 · ${now === base ? '淨額不變' : `淨額 ${plus(now - base, money(now - base))}`}` : '尚未調整'}</span></div>
        <div class="fd-switch" role="group" aria-label="交易方向">${tab(true, '收入')}${tab(false, '支出')}</div>
        <div class="fd-line fd-editbar"><span>交易明細</span><span>只有「日常」計入淨額</span></div>
        <div class="fd-items">${rows || empty('這個月沒有這類交易。')}</div>
        <div class="fd-line fd-paging"${pages < 2 ? ' hidden' : ''}>${pager(-1)}<span aria-live="polite">${page + 1} / ${pages} 頁</span>${pager(1)}</div>
        <p class="fd-error" role="alert"${state.alert ? '' : ' hidden'}>${state.alert ? esc(state.alert) : ''}</p>
        <div class="fd-end"><button type="button" class="fd-text" data-act="back" data-focus="cancel">取消</button><button type="button" class="fd-confirm" data-act="save" data-focus="save"${count ? '' : ' disabled'}>${busy ? '儲存中…' : '儲存分類'}</button></div>
      </fieldset>` };
  },

  pay: ({ s, deps }) => {
    // 訂閱視窗只列定期扣款的（買斷沒有續費日）：只有買斷時點進去什麼都沒有，這一列就不做成按鈕
    const { icon } = deps, days = s.upcomingPayments?.horizonDays ?? 30, subs = (s.subscriptions?.items ?? []).some(each => each.cycle !== 'lifetime');
    const sub = `${icon('refresh-cw', 18)}<b>訂閱</b><span>下次續費日${subs ? icon('chevron-right', 16) : ''}</span>`;
    return { title: '付款時程', icon: 'calendar',
      html: `<div class="fd-hero fd-basic"><div><div class="fd-period">未來 <strong>${days}</strong> 天</div><p>每張卡、每筆訂閱和每張保單，只列最近一次付款。</p></div></div>`
        + `<div class="fd-schedule-list"><div>${icon('credit-card', 18)}<b>信用卡</b><span>卡片繳款日</span></div>${subs ? `<button type="button" class="fd-to-sub" data-act="go" data-go="subs" data-focus="go-subs">${sub}</button>` : `<div>${sub}</div>`}<div>${icon('shield-check', 18)}<b>保險</b><span>下次繳費日</span></div></div>`
        + defs([['沒看到項目', '未填日期就不會列出。要改日期，點付款時程裡的那一筆。'], ['卡費沒金額', '需有當期帳單，且帳單截止日與卡片繳款日相同，才會計入已知金額。'],
          ['卡費繳了沒', '這裡不知道。繳款日以前都會列著，也算進已知金額；過了那天，就換成下一期。'],
          ['保費過期', '「小森森提醒」會一直提醒，直到你更新下次繳費日。'], ['訂閱過期', '自動換成下一次。']]) };
  },

  subs: ({ s, state, deps }) => {
    const { esc, icon } = deps, all = s.subscriptions, items = all.items.filter(each => each.cycle !== 'lifetime'), annual = Boolean(state.year);
    // 項數跟總覽卡片同一個數（還在用的，買斷也算），清單卻只列定期扣款的、又多列這個月停用還攤到錢的：
    // 兩邊差在哪要寫出來，不然「共 2 項」底下只有 1 列會像算錯（鐵則 12）。買斷每月攤 0 元，清單裡有它就一定還在用
    const lifetime = all.items.length - items.length, stopped = Math.max(0, items.length - (all.count - lifetime));
    if (!items.length) return { title: '固定訂閱', icon: 'repeat', html: hero('subscriptions', '0 <small>元／月</small>', lifetime ? `目前沒有定期扣款的訂閱，只有 ${lifetime} 項買斷。` : '目前沒有固定訂閱。') };
    const choose = (/** @type {boolean} */ side, /** @type {string} */ long, /** @type {string} */ short) => `<button type="button" data-act="year" data-year="${side}" data-focus="year-${side}" aria-label="${long}" aria-pressed="${side === annual}"><span class="fd-long-key">${long}</span><span class="fd-short-key">${short}</span></button>`;
    const total = annual ? all.yearly : all.monthly, monthTotal = items.reduce((sum, each) => sum + Math.max(0, each.monthly), 0);
    // 這個月才停用、還沒開始的，月均跟平常不一樣：不說的話會把正常的數字當成算錯（鐵則 12）
    const edge = [items.some(each => each.note === 'ending' && each.cycle === 'monthly') ? '月繳的，停用那個月不算。' : '',
      items.some(each => each.note === 'ending' && each.cycle !== 'monthly') ? '年繳、季繳這類，停用那個月只算停用前的天數。' : '',
      items.some(each => each.note === 'later') ? '還沒開始的，這個月不算。' : ''].join('');
    // 月均、全年兩種看法列的是同一份清單，項數跟清單差在哪兩邊都要寫
    const without = lifetime ? `不含 ${lifetime} 項買斷。` : '不含買斷項目。', uncounted = stopped && all.count ? `已停用的 ${stopped} 項不算進項數。` : '';
    const rows = items.map(each => {
      const known = Object.hasOwn(CYCLE, each.cycle), [cycle, months] = known ? CYCLE[each.cycle] : [esc(each.cycle), 0], value = annual ? each.monthly * 12 : each.monthly;
      const why = each.note === 'ending' ? '這個月停用' : each.note === 'later' ? '還沒開始' : '';
      // 週期查不到（匯入的怪字、空的）照寫原字與金額；空的不留前導空白
      const sub = [[cycle, months !== (annual ? 12 : 1) ? `${bare(each.amount, deps)} 元` : ''].filter(Boolean).join(' '), why].filter(Boolean).join('・');
      return `<tr><th scope="row"><div class="fd-service">${glyph('repeat', 'green', icon)}<div><b>${esc(each.name || '（未命名）')}</b><small>${sub}</small></div></div></th>
        <td><div class="fd-shareline"><span class="fd-meter" aria-hidden="true"><span style="width:${(monthTotal > 0 ? 100 * Math.max(0, each.monthly) / monthTotal : 0).toFixed(2)}%"></span></span><span>${percentText(Math.max(0, each.monthly), monthTotal)}</span></div></td>
        <td>${Number.isInteger(Math.round(value * 100) / 100) ? '' : '<span class="fd-about">約 </span>'}<span>${bare(value, deps)}</span><small> 元</small></td></tr>`;
    }).join('');
    return { title: '固定訂閱', icon: 'repeat',
      head: `<div class="fd-switch fd-sub-switch" role="group" aria-label="費用顯示方式">${choose(false, '每月平均', '月均')}${choose(true, '全年合計', '全年')}</div>`,
      html: hero('subscriptions', `${bare(total, deps)} <small>元<span class="fd-cost-unit">${annual ? '／年' : '／月'}</span></small>`, all.count ? `共 ${all.count} 項訂閱，${annual ? `平均每月約 ${bare(all.monthly, deps)}` : `全年合計 ${bare(all.yearly, deps)}`} 元。` : '目前沒有使用中的訂閱，下面是這個月停用、還攤到錢的。', '', total >= 100_000)
        + `<table class="fd-fees" aria-label="訂閱費用與占比"><colgroup><col><col class="fd-percent-col"><col class="fd-total-col"></colgroup><thead><tr><th scope="col">訂閱項目</th><th scope="col">占比</th><th scope="col">${annual ? '全年費用' : '月均費用'}</th></tr></thead><tbody>${rows}</tbody></table>`
        + `<div class="fd-footer fd-sub-footer"><p>${annual ? `以目前費率估算一整年的費用，${without}${uncounted}` : `季繳、半年繳和年繳都按月分攤，${without}${edge}${uncounted}`}</p>${jump('tracking', '查看訂閱追蹤', icon)}</div>` };
  },

  tracking: ({ s, deps }) => {
    // 追蹤看的是往後每個月扣多少：這個月才停用、還沒開始的都不列，平均每月也只算列出來的
    const { esc, icon } = deps, items = s.subscriptions.items.filter(each => each.cycle !== 'lifetime' && !each.note);
    const regular = items.filter(each => each.cycle === 'monthly').reduce((sum, each) => sum + each.amount, 0), periodic = items.filter(each => each.cycle !== 'monthly');
    const single = periodic.length === 1 ? periodic[0] : null, name = (/** @type {typeof items[number]} */ each) => esc(each.name || '（未命名）');
    const order = [...Object.keys(CYCLE), ...new Set(items.map(each => each.cycle).filter(cycle => !Object.hasOwn(CYCLE, cycle)))];
    const groups = order.map(cycle => {
      const inside = items.filter(each => each.cycle === cycle);
      return inside.length ? `<div><div class="fd-billing-title">${Object.hasOwn(CYCLE, cycle) ? CYCLE[cycle][0] : esc(cycle || '其他')} · ${inside.length} 項</div>${inside.map(each => `<div class="fd-line fd-billing-row"><div class="fd-service">${glyph('repeat', 'green', icon)}<div><b>${name(each)}</b></div></div><strong>${bare(each.amount, deps)} 元</strong></div>`).join('')}</div>` : '';
    }).join('');
    return { title: '訂閱追蹤',
      html: `<div class="fd-figures fd-billing-compare">${figure(single ? '一般月份' : '每月固定扣款', `${bare(regular, deps)} 元`)}${single ? figure(`${name(single)} 續約月`, `${bare(regular + single.amount, deps)} 元`) : figure('平均每月', `${bare(items.reduce((sum, each) => sum + each.monthly, 0), deps)} 元`)}</div>`
        + `<div class="fd-tracking-list">${groups || empty('目前沒有固定訂閱。')}</div>`
        + note(single ? `依目前費率估算，${name(single)} 的費用只在續約當月計入。` : '月均費用已分攤各期費用，實際扣款依各項續費日而定。') };
  },

  holdings: ({ s, deps }) => {
    const { icon } = deps, { list, total, count, top3, top5 } = holdingList(s);
    if (!count) return { title: '投資組合', icon: 'chart-line', html: hero('portfolio', '0 <small>元</small>', '目前沒有持股。') };
    const shown = [...list.slice(0, TOP).map(each => ({ ...each, group: false })), ...(count > TOP ? [{ symbol: `其餘 ${count - TOP} 檔`, name: '', value: addUp([total, -top5]), group: true }] : [])];
    const max = Math.max(1, ...shown.map(each => each.value));
    const rows = shown.map(each => `<tr${each.group ? ' class="fd-pf-group"' : ''}>${position(each, deps)}<td><div class="fd-pf-weight"><span class="fd-pf-track" aria-hidden="true"><i style="width:${(100 * Math.max(0, each.value) / max).toFixed(2)}%"></i></span><span>${percentText(each.value, total)}</span></div></td><td>${sized(each.value, deps)}</td></tr>`).join('');
    return { title: '投資組合', icon: 'chart-line',
      html: hero('portfolio', sized(total, deps), `共 ${count} 檔${count >= 3 && total > 0 ? `，前 3 檔合計占 <b class="fd-top-share">${percentText(top3, total)}</b>` : ''}。`)
        + `<table class="fd-fees fd-holdings" aria-label="依市值排列，顯示前五大持股及其餘合計"><colgroup><col><col class="fd-pf-share-col"><col class="fd-pf-value-col"></colgroup><thead><tr><th scope="col">投資標的</th><th scope="col">占比</th><th scope="col">市值</th></tr></thead><tbody>${rows}</tbody></table>`
        + `<div class="fd-footer fd-sub-footer"><p>占比以投資組合的總市值計算。</p>${jump('detail', '查看持股明細', icon)}</div>` };
  },

  detail: ({ s, deps }) => {
    const { icon } = deps, { list, total, count, top3, top5 } = holdingList(s);
    let running = 0;
    const rows = list.map(each => {
      running = addUp([running, each.value]);
      const ratio = total > 0 ? 100 * each.value / total : 0;
      return `<tr>${position({ ...each, group: false }, deps)}<td>${flat(each.value, deps)}</td><td>${!(total > 0) ? '—' : ratio > 0 && ratio < .05 ? '<0.1%' : `${ratio.toFixed(1)}%`}</td><td>${percentText(running, total)}</td></tr>`;
    }).join('');
    const figures = [...(count > 3 ? [figure('前 3 檔', flat(top3, deps))] : []), ...(count > TOP ? [figure('前 5 檔', flat(top5, deps))] : []), figure(`全部 ${count} 檔`, flat(total, deps))];
    return { title: '持股明細',
      html: `<div class="fd-figures fd-pf-figures" style="grid-template-columns:repeat(${figures.length},minmax(0,1fr))">${figures.join('')}</div>`
        + (count ? `<table class="fd-pf-data" aria-label="持股明細與累計占比"><colgroup><col><col class="fd-pf-money"><col class="fd-pf-single"><col class="fd-pf-sum"></colgroup><thead><tr><th scope="col">投資標的</th><th scope="col">市值</th><th scope="col">占比</th><th scope="col">累計占比</th></tr></thead><tbody>${rows}</tbody></table>` : empty('目前沒有持股。'))
        + `<div class="fd-pf-help"><details data-help><summary>市值和占比怎麼算？${icon('chevron-down', 16)}</summary>${defs([['市值', '股價乘以股數。外幣部位按設定匯率換算成台幣。'], ['占比', '單檔市值除以投資組合總市值。'], ['累計占比', '從第一檔加到這一檔，合計占整個組合的比例。市值與占比分別四捨五入，數字可能略有差異。']])}</details></div>` };
  },
};

/** 前月與日常共用：淨額、收入支出兩條、另外列的一次性。 @param {ReturnType<typeof flowTotals>} t @param {Deps} deps */
function flowBody({ income, expense, net, onceCount, onceNet, dailyCount }, { money }) {
  const scale = Math.max(income, expense, 1), large = scale >= 1_000_000;
  const pair = (/** @type {string} */ key, /** @type {string} */ name, /** @type {number} */ n) => `<div class="fd-pair"><span>${name}</span><div aria-hidden="true"><div class="fd-${key}" style="width:${(100 * Math.max(0, n) / scale).toFixed(2)}%"></div></div><b>${money(n)}</b></div>`;
  return hero('', `${plus(net, money(net)).replace(/ 元$/, ' <small>元</small>')}`, caption(income, expense, dailyCount), tone(net), Math.abs(net) >= 1_000_000)
    + `<div class="fd-pairs" data-large="${large}">${pair('income', '收入', income)}${pair('expense', '支出', expense)}</div>`
    + (onceCount > 0 ? `<div class="fd-excluded"><span>未計入的一次性收支 · ${onceCount} 筆</span><b>${plus(onceNet, money(onceNet))}</b></div>` : '');
}

/** 淨額底下那一句。收入、支出是加總：退款比花的多會是負的，一收一退也可能剛好是 0，所以「有沒有交易」另外看筆數。
 * @param {number} income @param {number} expense @param {number} count 列入日常的筆數 */
function caption(income, expense, count) {
  if (!count) return '目前沒有列入日常收支的交易。';
  if (!income && !expense) return '這個月的日常交易互相抵銷，收入和支出都是 0。';
  if (expense < 0) return '這個月的退款比日常支出還多。';
  if (income < 0) return '這個月退回的錢比日常收入還多。';
  if (income === expense) return '這個月日常收支剛好相抵。';
  if (!income) return '這個月沒有列入日常的收入。';
  if (!expense) return '這個月沒有列入日常的支出。';
  if (income > expense) return '扣除日常支出後，還有結餘。';
  const pct = 100 * income / expense;
  return `日常收入可支付 ${pct < 1 ? '不到 1' : pct >= 99.5 ? '超過 99' : Math.round(pct)}% 的支出。`;
}

/** 持股照市值由大到小；前 3、前 5 用原始市值加，不拿四捨五入過的回算。跟總市值用同一種加法，不然只有三檔的時候，前 3 檔會寫成 >99%。 @param {Summary} s */
function holdingList(s) {
  const list = [...(s.ib?.items ?? [])].sort((a, b) => b.value - a.value), top = (/** @type {number} */ n) => addUp(list.slice(0, n).map(each => each.value));
  return { list, total: Number(s.ib?.totalValue || 0), count: Number(s.ib?.count || 0), top3: top(3), top5: top(TOP) };
}
/** 代號、名字；「其餘幾檔」那列只有一行粗字。 @param {{ symbol: string, name: string, group: boolean }} each @param {Deps} deps */
const position = ({ symbol, name, group }, { esc }) => `<th scope="row">${group ? `<b>${esc(symbol)}</b>` : `<div class="fd-identity"><b>${esc(symbol)}</b><small>${name && name !== symbol ? esc(name) : ''}</small></div>`}</th>`;

/** 某一個畫面。沒有這個畫面回 null（名字查表用 Object.hasOwn，`toString` 撈不到原型上的函式）。
 * @param {string} key @param {Summary} s @param {Record<string, any>} state @param {Deps} deps @param {Ctx['own']} [own] @returns {Screen|null} */
export function dialogScreen(key, s, state, deps, own = {}) {
  return Object.hasOwn(SCREENS, key) ? SCREENS[key]({ s, state, deps, own }) : null;
}
