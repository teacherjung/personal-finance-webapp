// @ts-check
// ETF 國家比重有新資料、但差太多沒有自動換上時：總覽那張卡，與按「核對資料」開的視窗內容。
// 純字串、零 DOM；數字由後端給（lib/etf-weights.js 的 EtfCheck），這裡只排版。

/** @typedef {import('../../lib/etf-weights.js').EtfCheck} EtfCheck */

const tenths = (/** @type {number} */ weight) => Math.round(weight * 1000);
const percent = (/** @type {number} */ weight) => `${(tenths(weight) / 10).toFixed(1)}%`;
const slashed = (/** @type {string} */ date) => date.replaceAll('-', '/');
/** 用進位後的兩個數字相減，才會跟畫面上看到的對得起來。 @param {number} now @param {number} next */
const points = (now, next) => {
  const gap = tenths(next) - tenths(now);
  return `${gap > 0 ? '+' : gap < 0 ? '−' : ''}${(Math.abs(gap) / 10).toFixed(1)}`;
};
/** 差距本身不大、是因為「差一半以上」才停下來的（中國），要講出這個原因。 @param {number} now @param {number} next */
const halved = (now, next) => Math.abs(tenths(next) - tenths(now)) > 80 ? '' : next > now ? '，變成原本的兩倍以上' : '，少了一半以上';

/** 總覽那張卡。 @param {EtfCheck} check @param {{ esc: (value: any) => string, icon: (name: string, size?: number) => string }} deps */
export function etfCheckCardHtml({ symbol, gap, asOf }, { esc, icon }) {
  return `<article class="etfck">
      <div class="etfck-head"><h3>${esc(symbol)}<span>${esc(gap.country)}比重</span></h3><span class="etfck-tag">待確認</span><p>資料日期 <b>${esc(slashed(asOf))}</b></p></div>
      <div class="etfck-body">
        <dl>
          <div><dt>目前採用</dt><dd>${percent(gap.now)}</dd></div>
          <div><dt>新資料（未套用）</dt><dd>${percent(gap.next)}</dd></div>
          <div class="etfck-gap"><dt>差異</dt><dd>${points(gap.now, gap.next)} <small>個百分點</small></dd></div>
        </dl>
        <button type="button" class="btn-ghost" data-etf-check="${esc(symbol)}" aria-label="核對 ${esc(symbol)} 的新資料">核對資料${icon('arrow-right', 16)}</button>
      </div>
    </article>`;
}

/** 「核對資料」視窗的內容（含兩顆決定的按鈕）。 @param {EtfCheck} check @param {{ esc: (value: any) => string }} deps */
export function etfCheckBodyHtml({ symbol, from, asOf, nowAsOf, gap, rows, url }, { esc }) {
  const list = rows.map(({ country, now, next }) => `<tr${country === gap.country ? ' class="etfck-most"' : ''}><td>${esc(country)}</td><td class="num">${percent(now)}</td><td class="num">${percent(next)}</td><td class="num">${points(now, next)}</td></tr>`).join('');
  const proxy = from ? `；${esc(symbol)} 沒有自己的申報，用追蹤同一個指數的 ${esc(from)} 代替` : '';
  return `<div class="info-body">
      <p><b>為什麼沒有自動換</b>：${esc(gap.country)}${gap.next > gap.now ? '多' : '少'}了 ${points(gap.now, gap.next).slice(1)} 個百分點${halved(gap.now, gap.next)}。ETF 一季通常不會變這麼多，可能是市場真的變了，也可能是網頁把公司算錯國家，所以先問你。</p>
      <table class="etfck-table"><thead><tr><th>國家</th><th class="num">目前採用<small>${esc(slashed(nowAsOf))}</small></th><th class="num">新資料<small>${esc(slashed(asOf))}</small></th><th class="num">差幾個百分點</th></tr></thead><tbody>${list}</tbody></table>
      <p><b>怎麼核對</b>：打開基金公司的網站，找 ${esc(symbol)} 的國家比重，看哪一欄比較接近。新資料是從<a class="etfck-source" href="${esc(url)}" target="_blank" rel="noopener noreferrer">美國證管會（SEC）的基金申報</a>算出來的${proxy}。</p>
      <p><b>改用新資料</b>：國家曝險和國家上限的提醒，改用新的比重算。<br><b>維持原本</b>：照現在的比重算，這則提醒收起來，等下一季的資料再比一次。</p>
    </div>
    <div class="form-actions"><button type="button" class="btn-ghost" data-etf-use="false">維持原本</button><button type="button" class="btn" data-etf-use="true">改用新資料</button></div>`;
}
