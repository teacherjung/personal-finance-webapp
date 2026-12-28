// @ts-check
// 總覽「付款時程」卡片的純呈現層（說明視窗在 overview-dialogs.js 的 pay）：只接 /api/summary 的 upcomingPayments（lib/derive.js
// computeUpcomingPayments 算好的結果），整理成 HTML。不碰 DOM／API，也不重算哪些項目要收、合計多少——
// 收錄判準與合計的單一真相在後端，前端再算一次就會跟提醒牆、訂閱頁講不同的話。
// 依賴（esc、money）由呼叫端注入：本檔被 dashboard.js 匯入，若直接 import app.js 會撞循環 import（鐵則 2）。

import { icon } from './icons.js';
import { big, head, term } from './overview-cards.js';

const KIND = Object.freeze({
  card: { label: '卡費', fee: '' },
  insurance: { label: '保費', fee: '保費' },
  subscription: { label: '訂閱', fee: '訂閱費' },
});

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** YYYY-MM-DD → 「12/18（五）」；用本地時區拆，避免 new Date('YYYY-MM-DD') 被當 UTC 差一天。不是真的日子就照原文。 @param {string} iso
 *  @param {string} [today] 講已經過了的日子時給：不同年的寫成「2025/12/18（四）」，不然過了一年多的看不出是哪一年 */
export function upcomingDateLabel(iso, today) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  if (d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3]) return String(iso);
  const year = today && !today.startsWith(m[1]) ? m[1] + '/' : '';
  return `${year}${m[2]}/${m[3]}（${WEEKDAYS[d.getDay()]}）`;
}

/** @param {number} days */
export function upcomingDaysLabel(days) {
  if (days === 0) return '今天';
  if (days === 1) return '明天';
  return `${days} 天後`;
}

/**
 * 標題：最近要付的是什麼；英文名字前後留空格。卡費只講哪一天是繳款日：帳本裡沒有「這期繳了沒」，寫「要繳」的話，已經繳掉的人會以為沒繳成。
 * @param {any[]} items 已照日期排好；卡費和別的要分開給，兩種的說法不一樣
 */
export function upcomingHeadline(items) {
  const next = items[0], day = upcomingDaysLabel(Number(next.days)), sameDay = items.filter(it => it.date === next.date).length;
  const many = sameDay > 1 ? `等 ${sameDay} 筆` : '', fee = Object.hasOwn(KIND, next.kind) ? KIND[next.kind].fee : '', card = next.kind === 'card';
  const name = String(next.name || '（未命名）'), spaced = `${/^[!-~]/.test(name) ? ' ' : ''}${name}${/[!-~]$/.test(name) && (card || fee) ? ' ' : ''}`;
  return card ? `${day}是${spaced}${many}的繳款日` : `${day}要繳${spaced}${fee}${many}`;
}

/** 底下那一列：固定訂閱幾項（點了看是哪幾項）、每月合計（點了換成年化）。原本下面那排「每月固定訂閱」不看資料一律放，
    這一列接手之後也不看項數、不看金額正負（0 項、合計是負的都照放），才不會有哪一種資料狀態把數字弄丟。
    兩個金額都先畫好、由 aria-pressed 決定顯示哪一個：切換時不用重算，也不會跟後端的合計講不同的數字。
    @param {{count:number, monthly:number, yearly:number}|undefined} subs @param {(n:number)=>string} money */
const subsFoot = (subs, money) => subs ? `<div class="ov-foot">${term('subs', `固定訂閱 <b>${subs.count}</b> 項`)}<button type="button" class="ov-cycle" aria-pressed="false" data-cycle title="點一下切換每月或年化"><span class="m">每月 <b>${big(money(subs.monthly))}</b></span><span class="y">年化 <b>${big(money(subs.yearly))}</b></span>${icon('repeat', 17)}</button></div>` : '';

/**
 * @param {any} data /api/summary 的 upcomingPayments
 * @param {{esc:(s:any)=>string, money:(n:number)=>string}} fmt
 * @param {{count:number, monthly:number, yearly:number}} [subs] /api/summary 的 subscriptions
 * @returns {string}
 */
export function upcomingPaymentsHtml(data, { esc, money }, subs) {
  const items = Array.isArray(data?.items) ? data.items : [], title = head('calendar', term('pay', '付款時程'), icon);
  if (!items.length) return `<div class="ov-line">${title}</div><p class="ov-empty">未來 ${Number(data?.horizonDays) || 30} 天沒有登記的卡費、續費或保費。</p>${subsFoot(subs, money)}`;
  const unknown = Number(data?.unknownAmountCount) || 0;
  const rows = items.map((it, i) => {
    const known = Object.hasOwn(KIND, it.kind);
    // 同一天的第二筆起不再寫天數與日期、也不畫點：時間軸上一天只有一個點（後端已照日期排好，同一天必定相鄰）
    const same = i > 0 && it.date === items[i - 1].date;
    const date = same ? '' : esc(upcomingDateLabel(it.date)).replace(/（.）$/, '<i>$&</i>');
    const none = it.kind === 'card' && it.amount != null && Number(it.amount) === 0;   // 照帳單講，不寫「不用繳」：只讀得到一個應繳金額，外幣分開列的卡，那一格可能還有要繳的
    const cells = `<span class="ov-days">${same ? '' : esc(upcomingDaysLabel(Number(it.days)))}</span><span class="ov-date">${date}</span><em${known ? ` class="upc-k-${it.kind}"` : ''}>${known ? KIND[it.kind].label : '其他'}</em><b>${esc(it.name || '（未命名）')}</b><span class="ov-amt${none ? ' none' : ''}">${it.amount == null ? '' : none ? '帳單應繳 0 元' : money(Number(it.amount))}</span>`;
    // 認不得的種類沒有對應的編輯窗，照樣列出來、但不做成按鈕；卡費沒有金額時那一格放連結，連結不能包在按鈕裡，所以疊在按鈕外面
    const cls = [it.date === items[0].date ? 'next' : '', same ? 'same' : ''].filter(Boolean).join(' ');
    return `<li${cls ? ` class="${cls}"` : ''}>${known
      ? `<button type="button" class="ov-pay" data-upc-kind="${it.kind}" data-upc-id="${esc(String(it.id ?? ''))}" title="點一下編輯">${cells}</button>`
      : `<div class="ov-pay">${cells}</div>`}${it.amount == null ? `<a href="#transactions">${icon('receipt', 17)}查看帳單</a>` : ''}</li>`;
  }).join('');
  return `<div class="ov-line">${title}<span class="ov-count">共 ${items.length} 筆</span></div>
    <p class="ov-known">已知金額 <b>${big(money(Number(data?.total) || 0))}</b>${unknown ? `<span>另有 ${unknown} 筆卡費待確認</span>` : ''}</p>
    <ul>${rows}</ul>${subsFoot(subs, money)}`;
}
