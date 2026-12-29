// @ts-check
// 總覽的「消費回顧」：報表月份的總消費、跟別的月份比、日常淨現金流、近 6 個月長條、消費分類，與底下兩格說明。
// 數字全部來自 GET /api/monthly-review（lib/derive.js 的 buildMonthlyReview），這裡只相減、平均、排版，不重算消費、退款與現金流。
// 不碰 API：要換報表月份、要開說明視窗，都交給呼叫端。esc、money、wan、icon 由呼叫端注入（鐵則 2）。

import { big, ring, signed } from './overview-cards.js';
import { axisTicks } from './overview-trends.js';
import { literalDay, toDate } from './calendar-date.js';
import { SPEND_COLORS, SPEND_REST } from './theme.js';

/** @typedef {import('./overview-cards.js').Deps} Deps */
/** @typedef {{ name: string, amount: number, pct: number, subcategories?: { name: string, amount: number, pct: number }[] }} Category */
/** @typedef {{ month?: string, compare?: string, pick?: string, all?: boolean, open?: string, about?: boolean }} Kept 使用者選了什麼；呼叫端留著同一份，重畫之後還停在那裡 */

export const MONTHLY_REVIEW_INFO = Object.freeze({
  settled: {
    title: '為什麼沒有「本月」？',
    html: '<p>刷卡消費要等帳單來了才看得到，所以不放本月。</p><p>信用卡帳單常在月中截止，<b>後半個月刷的要等下一期帳單</b>。還沒等到的月份畫成斜線：金額可能再變多，先不拿來比，也不算進月均。</p><p>不用了的卡，從「卡片追蹤」刪掉，就不會再等它的帳單；同一份帳單還有別張在用的，先別刪。</p>',
  },
  lens: {
    title: '「消費」和「現金流支出」差在哪？',
    html: '<p><b>消費</b>＝你買了多少東西，不管刷卡或現金，但不含繳卡費那一筆。</p><p><b>現金流支出</b>＝銀行帳戶這個月實際流出多少，含繳卡費、不含刷卡明細。</p><p>同一件事從兩個角度看，數字本來就可能不同。每張卡的帳單都匯齊時，兩個都對：想知道「錢花在哪」看消費；想知道「這個月現金夠不夠」看現金流。</p>',
  },
  minus: {
    title: '淨現金流是負的，代表亂花嗎？',
    html: '<p><b>淨現金流是負的</b>＝這個月從帳戶流出的錢比流入的多。其中很可能包含上個月的卡費，不一定代表這個月亂花。想看這個月花在哪，請看上面的消費分類。</p>',
  },
  refund: {
    title: '退款是怎麼算的？',
    html: '<p>退款會自動尋找對應的消費，把錢退回<b>當初購買的月份</b>，這樣每個月的花費才準。</p><p>如果找不到對應消費，例如舊帳單還沒匯入，就先不計入，免得某個月憑空多一筆退款、看起來像多賺錢。補匯原消費月份的帳單後，它會自動歸位。</p>',
  },
  cashback: {
    title: '回饋是什麼？為什麼不算進消費？',
    html: '<p>用信用卡點數折抵帳單的那幾筆，帳單上印成負數，看起來很像退款——但它不是「把某一筆消費的錢退還給你」，而是<b>拿點數去折掉帳單金額</b>。</p><p>所以它不會回頭抵減任何一個月的花費（那會讓那個月看起來變便宜，其實你當初真的花了那些錢），而是單獨列在這裡讓你知道<b>目前記錄裡總共折抵了多少</b>（不分月份）。</p><p>另外，它確實會讓你之後要繳的卡費變少，所以「緊急預備金可以撐幾個月」那個提醒仍然把它算進去。</p>',
  },
});

const SHOWN = 6;   // 圖上幾個月
/**
 * 他換月份、總覽在後面重畫，兩邊各問各的，回來的先後不一定。誰算數只在這裡決定，畫面不自己比。
 * 規則只有一條：每次問都編號，號碼小的不可以蓋掉、也不可以取消號碼大的。讀不到也算問過一次：比它早問的那一份可能已經舊了。
 * @typedef {{ no: number, month: string|undefined }} Turn 第幾次問、問哪個月（undefined＝預設的月份）
 */
export function reviewTurns() {
  let asked = 0;
  /** 畫面上的那一份；讀不到是 null。 @type {Turn & { review: any }} */
  let shown = { no: 0, month: undefined, review: null };
  /** 他選了、還在等的那一次。 @type {Turn|null} */
  let going = null;
  return {
    shown: () => shown,
    waiting: () => going !== null,
    /** 他選了一個月份。 @param {string} month @returns {Turn} */
    pick(month) { return going = { no: ++asked, month }; },
    /** 他選的那次回來了；null＝讀不到，畫面留在原本的月份。回 false＝已經有比較晚問的，這一份不用。 @param {Turn} turn @param {any} review */
    picked(turn, review) {
      if (turn !== going) return false;
      going = null;
      if (review) shown = { ...turn, review };
      return true;
    },
    /** 總覽要重畫：他正在換月份的話，問的是他要的那個月。 @returns {Turn} */
    redraw: () => ({ no: ++asked, month: (going ?? shown).month }),
    /** 重畫要的資料到了。他在這之後又換的月份不受影響，繼續等。 @param {Turn} turn @param {any} review */
    redrawn(turn, review) {
      if (turn.no > shown.no) shown = { ...turn, review };
      if (going && turn.no > going.no) going = null;
    },
  };
}

/** 往後推幾個月。 @param {string} month @param {number} n */
const shift = (month, n) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + n, 1)).toISOString().slice(0, 7);
const daysIn = (/** @type {string} */ month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
const plain = (/** @type {number} */ n) => Math.round(n).toLocaleString('en-US');
const tenths = (/** @type {number} */ n) => (n / 10000).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });   // 幾萬，一位小數

/** @param {string} month @param {boolean=} withYear */
export function monthlyReviewMonthLabel(month, withYear = false) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return String(month || '');
  return withYear ? `${m[1]} 年 ${Number(m[2])} 月` : `${Number(m[2])} 月`;
}

/** 整數百分比；有花但不到 1% 的不寫成 0%。 @param {number} n */
export const shareText = (n) => n > 0 && n < 1 ? '<1%' : `${Math.round(n)}%`;

/**
 * 畫面要用的數字。amount 是 null＝那個月還沒有資料，或只有一次性收支，跟「有平常的收支、花了 0 元」分開。
 * @param {any} review
 */
export function reviewModel(review) {
  /** @type {any[]} */
  const known = review.months, rowOf = new Map(known.map(row => [row.month, row])), last = String(known[known.length - 1].month);
  const months = Array.from({ length: SHOWN }, (_, i) => {
    const month = shift(last, i - SHOWN + 1), row = rowOf.get(month);
    const amount = /** @type {number|null} */ (row?.hasData && !row.onlyOneOff ? Number(row.total) || 0 : null);
    return { month, amount, lacking: amount === null ? null : row.lacking ?? null };   // lacking＝帳單還沒到齊，金額可能再變多
  });
  const blank = (/** @type {string} */ month) => rowOf.get(month)?.onlyOneOff ? '沒有平常收支' : '還沒有資料';
  const at = months.findIndex(each => each.month === review.selectedMonth), { amount: total, lacking } = months[at];
  // 先跟上個月比；上個月沒有花費紀錄就再往前找，前面都沒有才往後找
  const near = [...months.keys()].filter(i => i !== at && months[i].amount !== null && !months[i].lacking).sort((a, b) => Number(a > at) - Number(b > at) || Math.abs(a - at) - Math.abs(b - at));
  const base = total === null || lacking ? -1 : near.find(i => Number(months[i].amount) > 0) ?? near[0] ?? -1;
  /** @type {Category[]} */
  const categories = review.selected?.categories ?? [];
  const head = categories.length > SHOWN ? categories.slice(0, SHOWN - 1) : categories, rest = categories.slice(head.length);   // 剛好六類就全列，不寫「其餘 1 類」
  // key 只給「重畫後還停在同一類」用：有人真的把分類取名叫「其餘 2 類」，用名字認會認錯
  const groups = head.map(({ name, amount, pct }, i) => ({ key: `=${name}`, name, amount, pct, color: SPEND_COLORS[i] }));
  const add = (/** @type {Category[]} */ list, /** @type {'amount'|'pct'} */ key) => list.reduce((n, each) => n + each[key], 0);
  if (rest.length) groups.push({ key: 'rest', name: `其餘 ${rest.length} 類`, amount: add(rest, 'amount'), pct: add(rest, 'pct'), color: SPEND_REST });
  const onlyOneOff = months.filter(({ month }) => rowOf.get(month)?.onlyOneOff).map(({ month }) => monthlyReviewMonthLabel(month));
  const { income = 0, expense = 0, net = 0, rows = 1, daily: usual = 1 } = review.selected?.cashflow ?? {}, full = months.filter(each => !each.lacking);
  return {
    months, at, total, base, categories, groups, onlyOneOff, blank, lacking, rows,
    daily: total === null ? null : total / daysIn(months[at].month),
    mean: months.every(each => each.amount !== null) && full.length >= 3 ? full.reduce((n, each) => n + Number(each.amount), 0) / full.length : null,
    top: categories.length > 3 ? { name: '前三類', pct: add(categories.slice(0, 3), 'pct') } : { name: '全部', pct: 100 },
    flow: total === null || !usual ? null : { income, expense, net, gap: expense - total },
  };
}
/** @typedef {ReturnType<typeof reviewModel>} Model */

/** 報表月份跟第 i 個月比。 @param {Model} model @param {number} i */
export function compareTo({ months, total }, i) {
  const base = Number(months[i].amount), delta = Number(total) - base, name = monthlyReviewMonthLabel(months[i].month);
  return { name, base, delta, title: delta ? `比 ${name}${delta > 0 ? '多' : '少'}花` : `跟 ${name}一樣`, pct: base > 0 ? Math.abs(delta) / base * 100 : null };
}

/** 還缺哪些帳單：每張卡的刷卡明細算到哪一天，或缺哪一期。 @param {NonNullable<Model['lacking']>} lacking @param {string} month 看的是哪個月 @param {Deps['esc']} esc */
export function lackingText({ cards, bank }, month, esc) {
  // 跟看的那個月不同年就寫年份：一年沒匯的「算到 11/5」，看起來會像只差半個月
  const each = cards.map((/** @type {any} */ c) => `${esc(c.name)}${c.lost ? `缺 ${monthlyReviewMonthLabel(c.lost)}那期` : `算到 ${literalDay(c.until, toDate(`${month}-15`))}`}`);
  return [...each, ...(bank ? ['還沒有銀行的日常收支'] : [])].join('、');
}

/** 比較那一欄選單以下的部分。 @param {Model} model @param {number} i @param {Deps} deps */
export function compareHtml(model, i, { esc, money, icon }) {
  const { month } = model.months[model.at];
  if (i < 0) return `<p class="ov-v mid">—</p><p class="ov-sub">${model.total === null ? `這個月${model.blank(month)}` : model.lacking ? lackingText(model.lacking, month, esc) : '沒有別的月份可以比'}</p>`;
  const { name, base, delta, pct } = compareTo(model, i), more = delta > 0;
  return `<p class="ov-v mid${delta ? more ? ' neg' : ' pos' : ''}">${big(money(Math.abs(delta)))}${delta ? `<em${more ? '' : ' class="down"'}>${pct === null ? '—' : `${icon('trending', 18)}${esc(shareText(pct))}`}</em>` : ''}</p>
    <p class="ov-sub">${name}消費 ${money(base)}</p>`;
}

/** @param {Model} model @param {Deps} deps */
function chartHtml({ months, at, base, mean, onlyOneOff, blank }, { esc, money }) {
  const values = months.map(each => each.amount ?? 0), inWan = Math.max(...values) >= 10000;
  const ticks = axisTicks(values), top = ticks[ticks.length - 1], report = monthlyReviewMonthLabel(months[at].month);
  const tick = (/** @type {number} */ n) => inWan && n ? `${(n / 10000).toLocaleString('en-US', { maximumFractionDigits: 4 })} 萬` : n.toLocaleString('en-US');
  const bars = months.map(({ month, amount, lacking }, i) => {
    const name = monthlyReviewMonthLabel(month), on = i === at, can = base >= 0 && amount !== null && !lacking;   // 沒有可以比的，長條就只是看的
    const said = amount === null ? `${name}${blank(month)}` : `${name}消費 ${esc(money(amount))}${lacking ? '，帳單還沒到齊' : ''}${!can ? '' : on ? '，回到原本的比較' : `，跟 ${report}比較`}`;
    return `<button type="button" class="ov-rv-bar${amount === null ? ' none' : lacking ? ' part' : ''}${on ? ' on' : ''}" ${can ? `data-bar="${i}"` : 'disabled'}${on ? ' aria-current="date"' : can ? ' aria-pressed="false"' : ''} style="--h:${((amount ?? 0) / top).toFixed(4)}" aria-label="${said}"><i><b>${amount === null ? '—' : inWan ? tenths(amount) : plain(amount)}</b></i><span>${name.replace(' ', '')}</span></button>`;
  }).join('');
  const part = months.filter(each => each.lacking).map(({ month }) => monthlyReviewMonthLabel(month));
  const why = (part.length ? `${part.join('、')}帳單還沒到齊（斜線），先不拿來比、不算月均。` : '') + (months.filter(each => each.amount === null).length > onlyOneOff.length ? '「—」是那個月還沒有資料，不是沒花錢。補匯帳單後會自動更新。' : '') + (onlyOneOff.length ? `${onlyOneOff.join('、')}只有一次性收支，不拿來比較，也不算月均。` : '');
  return `<div class="ov-line"><h3>近 ${SHOWN} 個月消費</h3><span class="ov-note">${mean === null ? `${months.every(each => each.amount !== null) ? '到齊的不到 3 個月' : `未滿 ${SHOWN} 個月`}，先不算月均` : `月均約 ${inWan ? `${tenths(mean)} 萬` : money(mean)}`}</span></div>
      <div class="ov-rv-plot" style="--gut:${Math.max(...ticks.map(n => tick(n).length)) * .6 + .9}em" role="group" aria-label="每個月的消費${base < 0 ? '' : '，點一個月就跟它比'}">
        <div class="ov-rv-grid" aria-hidden="true">${ticks.map(n => `<i style="--y:${n / top}"><span>${tick(n)}</span></i>`).join('')}</div>
        <div class="ov-rv-bars">${bars}</div>
      </div>
      ${why ? `<p class="ov-rv-gap">${why}</p>` : ''}`;
}

/** @param {Model} model @param {Deps} deps */
function categoriesHtml({ categories, groups, top }, { esc, money, icon }) {
  if (!categories.length) return '<div class="ov-line"><h3>消費分類</h3></div><p class="ov-empty">這個月尚無可分類的消費。</p>';
  const half = Math.max(SHOWN - 1, Math.ceil(categories.length / 2));
  const table = (/** @type {number} */ from) => `<table><thead><tr><th scope="col">類別</th><th scope="col">金額（元）</th><th scope="col">占比</th></tr></thead><tbody>${categories.slice(from, from + half).map(({ name, amount, pct }, i) => `<tr style="--c:${SPEND_COLORS[from + i] ?? SPEND_REST}"><td><button type="button" class="ov-term" data-cat="${from + i}"><i></i><span>${esc(name)}</span></button></td><td>${plain(amount)}</td><td>${esc(shareText(pct))}</td></tr>`).join('')}</tbody></table>`;
  return `<div class="ov-line"><h3>消費分類</h3><button type="button" class="ov-rv-more" data-rv="all" aria-expanded="false" aria-controls="rvAll"><span>全部 ${categories.length} 類</span>${icon('chevron-right', 16)}</button></div>
      <div class="ov-rv-split">
        ${ring(groups.map(({ amount, color }, i) => ({ name: String(i), value: amount, color })), groups.reduce((n, each) => n + each.amount, 0), { r: 52, w: 20, gap: 1.6 }, `<button type="button" class="ov-rv-core" data-rv="core" aria-label="回到${top.name}"><span></span><b></b></button>`)}
        <div class="ov-rv-rows" role="group" aria-label="選一類看占比">${groups.map(({ name, amount, pct, color }, i) => `<button type="button" data-g="${i}" style="--c:${color}" aria-pressed="false"><i></i><b>${esc(name)}</b><span>${money(amount)}</span><span>${esc(shareText(pct))}</span></button>`).join('')}</div>
      </div>
      <div class="ov-rv-all" id="rvAll" hidden><div>${table(0)}${categories.length > half ? table(half) : ''}</div><p>點類別看細項。占比各自四捨五入，加起來可能不是剛好 100%。</p></div>`;
}

/** 底下左邊那一格：銀行支出跟消費差多少。消費還會再變多的月份，差額也是假的。 @param {Model} model @param {Deps} deps */
function gapHtml({ flow, total, lacking }, { money, icon }) {
  if (!flow) return { button: '', panel: '' };
  if (lacking) return { button: `<p>${icon('scale', 18)}<span>帳單到齊後，再比支出和消費</span></p>`, panel: '' };
  const { expense, gap, net } = flow;
  return {
    button: `<button type="button" data-rv="gap" aria-expanded="false" aria-controls="rvGap">${icon('scale', 18)}<span>${gap ? `支出比消費${gap > 0 ? '多' : '少'} <b>${money(Math.abs(gap))}</b>` : '支出和消費一樣多'}</span>${icon('chevron-down', 18)}</button>`,
    panel: `<div class="ov-rv-help" id="rvGap" hidden>
        <dl class="ov-rv-sum"><div><dt>現金流支出</dt><dd>${money(expense)}</dd></div><div><dt>消費分類合計</dt><dd>${money(Number(total))}</dd></div><div><dt>差額</dt><dd>${money(Math.abs(gap))}</dd></div></dl>
        ${MONTHLY_REVIEW_INFO.lens.html}<p>差額是哪幾筆造成的，要拿銀行收支跟刷卡明細逐筆對才知道。</p>${net < 0 ? MONTHLY_REVIEW_INFO.minus.html : ''}</div>`,
  };
}

/** 底下右邊那一格：沒算進消費的。退款與回饋是所有月份的，一次性是報表月份的（lib/derive.js 的 buildMonthlyReview）。 @param {any} review @param {Deps} deps */
function omittedHtml(review, { money, icon }) {
  const { unmatchedRefunds: refund = { count: 0, total: 0 }, rewards = { count: 0, total: 0 } } = review, once = review.selected?.oneOff ?? { count: 0, income: 0, expense: 0 }, stray = review.selected?.stray ?? { count: 0, total: 0 };
  const { excluded = { count: refund.count + rewards.count + once.count, both: 0 } } = review;   // 後端還是更新前開著的那一個時沒有這一格
  if (!excluded.count) return { button: `<p>${icon('files', 18)}<span>沒有未計入消費的項目</span></p>`, panel: '' };
  const row = (/** @type {string} */ name, /** @type {number} */ count, /** @type {string} */ text, info = '') => count ? `<div><b>${name}</b><strong>${count} 筆</strong><p>${text}${info ? ` <button type="button" class="info-link" data-info="${info}">逐筆查看</button>` : ''}</p></div>` : '';
  return {
    button: `<button type="button" data-rv="omit" aria-expanded="false" aria-controls="rvOmit">${icon('files', 18)}<span>未計入消費 <b>${excluded.count} 筆</b></span>${stray.count ? `<em>${money(stray.total)}卡費找不到明細</em>` : refund.count ? `<em>${refund.count} 筆退款待核對</em>` : ''}${icon('chevron-down', 18)}</button>`,
    panel: `<div class="ov-rv-help ov-rv-omit" id="rvOmit" hidden>
        ${row('缺明細的卡費', stray.count, `${monthlyReviewMonthLabel(review.selectedMonth)}共繳了 ${money(stray.total)}，對不到帳單：可能是有卡片還沒匯帳單，總消費會少算；也可能只是提早繳、分次繳。`)}
        ${row('未配對退款', refund.count, `所有月份共 ${money(refund.total)}，找不到對應的消費，先不扣。`, 'refund')}
        ${row('一次性收支', once.count, `${monthlyReviewMonthLabel(review.selectedMonth)}收入 ${money(once.income)}、支出 ${money(once.expense)}，不算進消費與日常現金流。`)}
        ${row('點數回饋', rewards.count, `所有月份共 ${money(rewards.total)}，是點數折抵帳單，不列入消費。`, 'cashback')}
        ${excluded.both ? `<p>有 ${excluded.both} 筆同時在兩類裡，上面的總筆數只算一次。</p>` : ''}</div>`,
  };
}

const shell = (/** @type {Deps['icon']} */ icon, /** @type {string} */ label, /** @type {string} */ when, /** @type {string} */ body) => `<div class="ov-board"><section class="ov-card ov-rv" aria-label="${label}">
    <div class="ov-line ov-rv-head"><h2 class="ov-h">${icon('receipt', 21)}消費回顧</h2>${when}</div>${body}
  </section></div>`;

/** 整張卡；選到哪裡由 mountReview 填。 @param {any} review @param {Deps} deps */
export function monthlyReviewCardHtml(review, deps) {
  const { money, icon } = deps;
  const why = `<button type="button" class="ov-rv-why" data-rv="about" aria-expanded="false" aria-controls="rvAbout" aria-label="${MONTHLY_REVIEW_INFO.settled.title}">${icon('info', 18)}</button>`;
  const about = (/** @type {string} */ first) => `<div class="ov-rv-help" id="rvAbout" hidden>${first}${MONTHLY_REVIEW_INFO.settled.html}</div>`;
  if (!review) return shell(icon, '消費回顧', '', '<p class="ov-empty">消費回顧暫時無法載入，其他總覽資料仍可正常使用。</p>');
  if (!review.months?.length || !review.selectedMonth) return shell(icon, '消費回顧', why, `${about('')}<p class="ov-empty">還沒有可以回顧的月份。匯入帳單或開始記帳後，這裡會顯示近六個月。</p>`);

  const model = reviewModel(review), { months, at, total, daily, flow, base, lacking, rows } = model, name = monthlyReviewMonthLabel(months[at].month), last = months[SHOWN - 1].month, blank = `這個月${model.blank(months[at].month)}`;
  const gap = gapHtml(model, deps), omitted = omittedHtml(review, deps);
  const pickMonth = `<select data-rv="month" aria-label="選擇要回顧的月份">${review.months.map((/** @type {any} */ row) => `<option value="${row.month}"${row.month === review.selectedMonth ? ' selected' : ''}>${monthlyReviewMonthLabel(row.month, true)}${!row.hasData ? '（還沒有資料）' : row.lacking && !row.onlyOneOff ? '（還沒到齊）' : ''}</option>`).join('')}</select>`;
  return shell(icon, `${monthlyReviewMonthLabel(months[at].month, true)}消費回顧`, `<div class="ov-rv-when">${pickMonth}${why}</div>`, `
    ${about(`<p>${monthlyReviewMonthLabel(shift(last, 1))}還沒過完，所以最新只到 ${monthlyReviewMonthLabel(last)}。</p>`)}
    <div class="ov-rv-top">
      <div><p class="ov-lab">${name}總消費</p><p class="ov-v mid">${total === null ? '—' : big(money(total))}</p><p class="ov-sub">${lacking ? '帳單還沒到齊，金額可能再變多' : daily === null ? blank : `平均每天 ${money(daily)}`}</p></div>
      <div>${base < 0 ? '<p class="ov-lab">跟別的月份比</p>' : `<select class="ov-lab" data-rv="compare" aria-label="選擇要跟 ${name}比的月份">${[...months.keys()].reverse().map(i => i === at || months[i].amount === null || months[i].lacking ? '' : `<option value="${i}">${compareTo(model, i).title}</option>`).join('')}</select>`}<div class="ov-rv-diff">${compareHtml(model, base, deps)}</div></div>
      <div><p class="ov-lab">日常淨現金流</p>${flow ? `<p class="ov-v mid${flow.net ? flow.net < 0 ? ' neg' : ' pos' : ''}">${big(signed(flow.net, money))}</p><p class="ov-sub"><span>收入 ${money(flow.income)}</span><span>支出 ${money(flow.expense)}</span></p>` : `<p class="ov-v mid">—</p><p class="ov-sub">${total === null ? blank : rows ? '這個月無日常收支' : '這個月還沒有銀行收支紀錄'}</p>`}</div>
    </div>
    <div class="ov-rv-mid"><div>${chartHtml(model, deps)}</div><div>${categoriesHtml(model, deps)}</div></div>
    <div class="ov-rv-foot">${gap.button || '<p></p>'}${omitted.button}${gap.panel}${omitted.panel}</div>
    <p class="ov-trend-said" aria-live="polite"></p>`);
}

/** @param {string} intro @param {string[]} heads @param {string[][]} rows 已經 esc 過；最後一欄靠右 */
const listHtml = (intro, heads, rows) => `${intro}${rows.length ? `<div class="table-wrap"><table class="summary-table"><thead><tr>${heads.map((each, i) => `<th${i > 1 ? ' class="num"' : ''}>${each}</th>`).join('')}</tr></thead><tbody>${rows.map(cells => `<tr>${cells.map((each, i) => `<td${i > 1 ? ' class="num"' : ''}>${each}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}`;
/** @param {any} list @param {Pick<Deps, 'esc'|'money'>} deps */
const moneyRows = (list, { esc, money }) => (list?.items ?? []).map((/** @type {any} */ row) => [esc(row.date), esc(row.store), money(row.amount)]);
/** @param {any} review @param {Pick<Deps, 'esc'|'money'>} deps */
export const rewardInfoHtml = (review, deps) => listHtml(MONTHLY_REVIEW_INFO.cashback.html, ['折抵日', '帳單說明', '金額'], moneyRows(review?.rewards, deps));
/** @param {any} review @param {Pick<Deps, 'esc'|'money'>} deps */
export const unmatchedRefundInfoHtml = (review, deps) => listHtml(MONTHLY_REVIEW_INFO.refund.html, ['退款日', '店家', '金額'], moneyRows(review?.unmatchedRefunds, deps));
/** 一類裡面的細項。 @param {Category} category @param {Pick<Deps, 'esc'|'money'>} deps */
export function categoryInfoHtml({ amount, pct, subcategories = [] }, { esc, money }) {
  return `<p>共 ${money(amount)}，占這個月消費的 ${esc(shareText(pct))}。</p><div class="table-wrap"><table class="summary-table"><thead><tr><th>細項</th><th class="num">金額</th><th class="num">占這一類</th></tr></thead><tbody>${subcategories.map(sub => `<tr><td>${esc(sub.name)}</td><td class="num">${money(sub.amount)}</td><td class="num">${esc(shareText(sub.pct))}</td></tr>`).join('')}</tbody></table></div>`;
}

/**
 * 接上操作：滑過只是暫看，點了或用選單選了才固定；換比較的月份只動那一欄，總消費、分類與現金流不動。
 * @param {HTMLElement} root @param {any} review @param {Deps} deps @param {Kept} kept
 * @param {{ onMonth: (month: string) => void, openInfo: (title: string, html: string, opts?: { size?: string }) => void }} actions
 */
export function mountReview(root, review, deps, kept, { onMonth, openInfo }) {
  const find = (/** @type {string} */ sel) => /** @type {any} */ (root.querySelector(sel)), all = (/** @type {string} */ sel) => /** @type {HTMLElement[]} */ ([...root.querySelectorAll(sel)]);
  const flap = (/** @type {string} */ key, /** @type {string} */ id) => ({ key, button: find(`[data-rv="${key}"]`), panel: find(`#${id}`) });
  const turn = (/** @type {ReturnType<typeof flap>} */ { button, panel }, /** @type {boolean} */ open) => {
    if (!open && panel.contains(root.ownerDocument.activeElement)) button.focus();   // 正停在要收起來的那一塊裡：焦點先移回開關，才不會掉到頁面最上面
    button.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
  };
  const about = flap('about', 'rvAbout'), lower = [flap('gap', 'rvGap'), flap('omit', 'rvOmit')].filter(each => each.button);
  const openAbout = (/** @type {boolean} */ open) => { kept.about = open; turn(about, open); };
  if (about.button) {
    about.button.onclick = () => openAbout(about.panel.hidden);
    openAbout(Boolean(kept.about));
  }
  const openLower = (/** @type {string|undefined} */ key) => { kept.open = key; for (const each of lower) turn(each, each.key === key); };
  for (const { key, button, panel } of lower) button.onclick = () => openLower(panel.hidden ? key : undefined);
  openLower(kept.open);
  for (const el of all('[data-info]')) el.onclick = () => {
    const refund = el.dataset.info === 'refund';
    openInfo(MONTHLY_REVIEW_INFO[refund ? 'refund' : 'cashback'].title, (refund ? unmatchedRefundInfoHtml : rewardInfoHtml)(review, deps), { size: 'md' });
  };
  let closeTable = () => {};   // 有可以分類的消費才有東西要收
  root.onkeydown = e => {
    if (e.key !== 'Escape') return;
    if (about.button) openAbout(false);
    openLower(undefined);
    closeTable();
  };
  if (!find('.ov-rv-top')) return;   // 沒有資料，或讀不到

  const model = reviewModel(review), { months, at, groups, categories, top } = model, report = monthlyReviewMonthLabel(months[at].month), said = find('.ov-trend-said');
  find('[data-rv="month"]').onchange = (/** @type {any} */ e) => onMonth(e.target.value);

  const menu = find('[data-rv="compare"]'), bars = all('[data-bar]');
  if (menu) {
    const kepts = months.findIndex((each, i) => i !== at && each.amount !== null && !each.lacking && each.month === kept.compare);
    let pinned = kepts < 0 ? model.base : kepts, shown = -1;
    const show = (/** @type {number} */ i) => {
      if (i === shown) return;
      shown = i;
      menu.value = String(i);
      find('.ov-rv-diff').innerHTML = compareHtml(model, i, deps);
      for (const bar of bars) bar.classList.toggle('base', Number(bar.dataset.bar) === i);
    };
    const pin = (/** @type {number} */ i) => {
      pinned = i === at ? model.base : i;   // 點報表月份自己＝回到原本的比較
      kept.compare = i === at ? undefined : months[i].month;
      show(pinned);
      for (const bar of bars) if (Number(bar.dataset.bar) !== at) bar.setAttribute('aria-pressed', String(Number(bar.dataset.bar) === pinned));
      const { title, delta } = compareTo(model, pinned);
      said.textContent = `${report}${title}${delta ? ` ${deps.money(Math.abs(delta))}` : ''}`;   // 滑過時不唸，固定了才唸
    };
    menu.onchange = () => pin(Number(menu.value));
    for (const bar of bars) {
      const i = Number(bar.dataset.bar);
      bar.onclick = () => pin(i);
      bar.onpointerenter = (/** @type {PointerEvent} */ e) => { if (e.pointerType === 'mouse') show(i === at ? pinned : i); };
    }
    find('.ov-rv-bars').onpointerleave = () => show(pinned);
    show(pinned);
    for (const bar of bars) if (Number(bar.dataset.bar) === pinned) bar.setAttribute('aria-pressed', 'true');
  }

  const more = flap('all', 'rvAll');
  if (!more.button) return;   // 這個月沒有可分類的消費
  const rows = all('[data-g]'), arcs = all('[data-c]'), core = find('.ov-rv-core'), split = find('.ov-rv-split');
  let picked = groups.findIndex(each => each.key === kept.pick);
  const light = (/** @type {number} */ i) => {
    const { name, pct } = i < 0 ? top : groups[i];
    core.querySelector('span').textContent = name;
    core.querySelector('b').textContent = shareText(pct);
    core.style.setProperty('--c', i < 0 ? '' : groups[i].color);
    for (const arc of arcs) arc.classList.toggle('fade', i >= 0 && Number(arc.dataset.c) !== i);
    for (const row of rows) row.classList.toggle('on', Number(row.dataset.g) === i);
  };
  const pick = (/** @type {number} */ i) => {
    picked = i === picked ? -1 : i;   // 再點同一類就放開
    kept.pick = groups[picked]?.key;
    for (const row of rows) row.setAttribute('aria-pressed', String(Number(row.dataset.g) === picked));
    light(picked);
    const { name, pct } = picked < 0 ? top : groups[picked];
    said.textContent = `${name}占 ${shareText(pct)}`;
  };
  for (const part of [...rows, ...arcs]) {
    const i = Number(part.dataset.g ?? part.dataset.c);
    part.onclick = () => pick(i);
    part.onpointerenter = (/** @type {PointerEvent} */ e) => { if (e.pointerType === 'mouse') light(i); };
    part.onpointerleave = () => light(picked);
  }
  core.onclick = () => pick(-1);
  for (const row of rows) row.setAttribute('aria-pressed', String(Number(row.dataset.g) === picked));
  light(picked);

  const openAll = (/** @type {boolean} */ open) => {
    kept.all = open;
    turn(more, open);
    split.hidden = open;
    more.button.querySelector('span').textContent = open ? '回到圖表' : `全部 ${categories.length} 類`;
  };
  more.button.onclick = () => openAll(more.panel.hidden);
  openAll(Boolean(kept.all));
  for (const el of all('[data-cat]')) el.onclick = () => { const category = categories[Number(el.dataset.cat)]; openInfo(`${category.name}：${report}的細項`, categoryInfoHtml(category, deps), { size: 'sm' }); };

  closeTable = () => {
    openAll(false);
    if (picked >= 0) pick(-1);
  };
}
