// @ts-check
// 總覽「未來 30 天要付的錢」卡片的純呈現層：只接 /api/summary 的 upcomingPayments（lib/derive.js
// computeUpcomingPayments 算好的結果），整理成 HTML。不碰 DOM／API，也不重算哪些項目要收、合計多少——
// 收錄判準與合計的單一真相在後端，前端再算一次就會跟提醒牆、訂閱頁講不同的話。
// 依賴（esc、money）由呼叫端注入：本檔被 dashboard.js 匯入，若直接 import app.js 會撞循環 import（鐵則 2）。

import { icon } from './icons.js';

export const UPCOMING_INFO = Object.freeze({
  title: '這條時間軸怎麼算？',
  html: '<p>這裡把接下來 30 天內<b>要從你口袋流出去的固定款項</b>排成一條：信用卡繳款日、訂閱續費日、保費繳費日。</p>'
    + '<p>日期都來自你在各頁填的資料：卡片的「繳款日」、訂閱的「下次續費日」、保單的「下次繳費日」。資料沒填，這裡就不會出現。</p>'
    + '<p>點一下那一列，就能直接改那張卡、那筆訂閱或那張保單。</p>'
    + '<p>每張卡、每筆訂閱、每張保單，這裡都只列<b>最近的下一次</b>：同一項在 30 天內如果會付兩次（例如今天剛好要付，下個月那一次也落在 30 天內），後面那一次不會先列出來，上面的合計和「另有幾筆卡費」也只算列出來的這幾筆。</p>'
    + '<p><b>卡費的金額</b>：要先在「信用卡費」頁上傳那一期的帳單，而且帳單上印的<b>繳款截止日</b>跟卡片的「繳款日」是<b>同一天</b>，這裡才會顯示帳單上的<b>本期應繳總金額</b>。'
    + '日期對不上、或帳單讀不到截止日或應繳金額，就寫「金額看帳單」：每家銀行帳單跟繳款日的對應方式不一樣，用猜的可能把上一期的金額掛到這一期。'
    + '上面的合計只加有金額的項目；寫「金額看帳單」的卡費不在合計裡。</p>'
    + '<p>已經過了日期還沒更新的，不會畫在這裡：訂閱的續費日、逾期 60 天內的保費，會在「小森森提醒」裡提醒你；保費逾期超過 60 天就不再提醒，請到「保險追蹤」頁核對。</p>',
});

const KIND = Object.freeze({
  card: { label: '卡費' },
  insurance: { label: '保費' },
  subscription: { label: '訂閱' },
});

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** YYYY-MM-DD → 「12/18（四）」；用本地時區拆，避免 new Date('YYYY-MM-DD') 被當 UTC 差一天。 @param {string} iso */
export function upcomingDateLabel(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return `${Number(m[2])}/${Number(m[3])}（${WEEKDAYS[d.getDay()]}）`;
}

/** @param {number} days */
export function upcomingDaysLabel(days) {
  if (days === 0) return '今天';
  if (days === 1) return '明天';
  return `${days} 天後`;
}

/**
 * @param {any} data /api/summary 的 upcomingPayments
 * @param {{esc:(s:any)=>string, money:(n:number)=>string}} fmt
 * @returns {string}
 */
export function upcomingPaymentsHtml(data, { esc, money }) {
  const items = Array.isArray(data?.items) ? data.items : [];
  const horizon = Number(data?.horizonDays) || 30;
  const head = `<div class="upc-head">
      <div><span>接下來要付的錢</span><h2>未來 ${horizon} 天付款時間軸</h2></div>
      <button type="button" class="info-link" id="upcomingInfo">怎麼算的？</button>
    </div>`;
  if (!items.length) {
    return `${head}<p class="upc-empty">未來 ${horizon} 天內沒有登記的卡費、續費或保費。</p>`;
  }

  const unknown = Number(data?.unknownAmountCount) || 0;
  const totalText = `已知金額合計 <b>${money(Number(data?.total) || 0)}</b>${unknown ? `<span class="upc-total-note">另有 ${unknown} 筆卡費請看帳單</span>` : ''}`;

  /** @type {{date:string, days:number, rows:any[]}[]} */
  const groups = [];
  for (const it of items) {
    const last = groups.at(-1);
    if (last && last.date === it.date) last.rows.push(it);
    else groups.push({ date: String(it.date), days: Number(it.days), rows: [it] });
  }

  const groupHtml = groups.map(g => {
    const rows = g.rows.map(it => {
      const known = Object.hasOwn(KIND, it.kind);
      const amount = it.amount == null
        ? '<span class="upc-amt unknown">金額看帳單</span>'
        : `<span class="upc-amt">${money(Number(it.amount))}</span>`;
      const body = `<span class="upc-kind">${known ? KIND[it.kind].label : '其他'}</span>
          <span class="upc-name">${esc(it.name || '（未命名）')}</span>
          ${amount}`;
      // 認不得的種類沒有對應的編輯窗，照樣列出來、但不做成按鈕
      return known
        ? `<li><button type="button" class="upc-row" data-upc-kind="${it.kind}" data-upc-id="${esc(String(it.id ?? ''))}" title="點一下編輯">${body}${icon('edit', 14)}</button></li>`
        : `<li><div class="upc-row">${body}</div></li>`;
    }).join('');
    return `<div class="upc-day${g.days <= 3 ? ' soon' : ''}">
        <div class="upc-when"><b>${esc(upcomingDaysLabel(g.days))}</b><span>${esc(upcomingDateLabel(g.date))}</span></div>
        <ul class="upc-list">${rows}</ul>
      </div>`;
  }).join('');

  return `${head}<p class="upc-total">${totalText}</p><div class="upc-days">${groupHtml}</div>`;
}
