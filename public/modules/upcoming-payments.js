// @ts-check
// 總覽「付款時程」卡片的純呈現層（說明視窗在 overview-info.js 的 pay）：只接 /api/summary 的 upcomingPayments（lib/derive.js
// computeUpcomingPayments 算好的結果），整理成 HTML。不碰 DOM／API，也不重算哪些項目要收、合計多少——
// 收錄判準與合計的單一真相在後端，前端再算一次就會跟提醒牆、訂閱頁講不同的話。
// 依賴（esc、money）由呼叫端注入：本檔被 dashboard.js 匯入，若直接 import app.js 會撞循環 import（鐵則 2）。

import { icon } from './icons.js';
import { big, head, term } from './overview-cards.js';

const KIND = Object.freeze({
  card: { label: '卡費', fee: '卡費' },
  insurance: { label: '保費', fee: '保費' },
  subscription: { label: '訂閱', fee: '訂閱費' },
});

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** YYYY-MM-DD → 「12/18（五）」；用本地時區拆，避免 new Date('YYYY-MM-DD') 被當 UTC 差一天。不是真的日子就照原文。 @param {string} iso */
export function upcomingDateLabel(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  if (d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3]) return String(iso);
  return `${m[2]}/${m[3]}（${WEEKDAYS[d.getDay()]}）`;
}

/** @param {number} days */
export function upcomingDaysLabel(days) {
  if (days === 0) return '今天';
  if (days === 1) return '明天';
  return `${days} 天後`;
}

/** 標題：最近要付的是什麼。「富邦卡」這種名字不重複寫成「富邦卡卡費」；英文名字前後留空格。 @param {any[]} items 已照日期排好 */
export function upcomingHeadline(items) {
  const next = items[0];
  const name = String(next.name || '（未命名）');
  const fee = Object.hasOwn(KIND, next.kind) ? KIND[next.kind].fee : '';
  const what = `${/^[!-~]/.test(name) ? ' ' : ''}${name}${/[!-~]$/.test(name) && fee ? ' ' : ''}${name.endsWith('卡') && fee === '卡費' ? '費' : fee}`;
  const sameDay = items.filter(it => it.date === next.date).length;
  return `${upcomingDaysLabel(Number(next.days))}要繳${what}${sameDay > 1 ? `等 ${sameDay} 筆` : ''}`;
}

/**
 * @param {any} data /api/summary 的 upcomingPayments
 * @param {{esc:(s:any)=>string, money:(n:number)=>string}} fmt
 * @returns {string}
 */
export function upcomingPaymentsHtml(data, { esc, money }) {
  const items = Array.isArray(data?.items) ? data.items : [], title = head('calendar', term('pay', '付款時程'), icon);
  if (!items.length) return `<div class="ov-line">${title}</div><p class="ov-empty">未來 ${Number(data?.horizonDays) || 30} 天沒有登記的卡費、續費或保費。</p>`;
  const unknown = Number(data?.unknownAmountCount) || 0;
  const rows = items.map((it) => {
    const known = Object.hasOwn(KIND, it.kind);
    const date = esc(upcomingDateLabel(it.date)).replace(/（.）$/, '<i>$&</i>');
    const cells = `<span class="ov-days">${esc(upcomingDaysLabel(Number(it.days)))}</span><span class="ov-date">${date}</span><em${known ? ` class="upc-k-${it.kind}"` : ''}>${known ? KIND[it.kind].label : '其他'}</em><b>${esc(it.name || '（未命名）')}</b><span class="ov-amt">${it.amount == null ? '' : money(Number(it.amount))}</span>`;
    // 認不得的種類沒有對應的編輯窗，照樣列出來、但不做成按鈕；卡費沒有金額時那一格放連結，連結不能包在按鈕裡，所以疊在按鈕外面
    return `<li${it.date === items[0].date ? ' class="next"' : ''}>${known
      ? `<button type="button" class="ov-pay" data-upc-kind="${it.kind}" data-upc-id="${esc(String(it.id ?? ''))}" title="點一下編輯">${cells}</button>`
      : `<div class="ov-pay">${cells}</div>`}${it.amount == null ? `<a href="#transactions">${icon('receipt', 17)}查看帳單</a>` : ''}</li>`;
  }).join('');
  return `<div class="ov-line">${title}<span class="ov-count">共 ${items.length} 筆</span></div>
    <p class="ov-known">已知金額 <b>${big(money(Number(data?.total) || 0))}</b>${unknown ? `<span>另有 ${unknown} 筆卡費待確認</span>` : ''}</p>
    <ul>${rows}</ul>`;
}
