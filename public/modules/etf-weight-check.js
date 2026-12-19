// @ts-check
// ETF 國家比重有新資料、但差太多沒有自動換上時：總覽那張卡，與按「核對資料」開的視窗內容。
// 純字串、零 DOM；數字由後端給（lib/etf-weights.js 的 EtfCheck），這裡只排版。

/** @typedef {import('../../lib/etf-weights.js').EtfCheck} EtfCheck */
/** @typedef {{ esc: (value: any) => string, icon: (name: string, size?: number) => string }} Deps */

const tenths = (/** @type {number} */ weight) => Math.round(weight * 1000);
const percent = (/** @type {number} */ weight) => `${(tenths(weight) / 10).toFixed(1)}%`;
const slashed = (/** @type {string} */ date) => date.replaceAll('-', '/');
/** 用進位後的兩個數字相減，才會跟畫面上看到的對得起來。 @param {number} now @param {number} next */
const points = (now, next) => {
  const gap = tenths(next) - tenths(now);
  return `${gap > 0 ? '+' : gap < 0 ? '−' : ''}${(Math.abs(gap) / 10).toFixed(1)}`;
};
/** 差距本身不大、是因為「差一半以上」才停下來的（中國），要講出這個原因。 @param {number} now @param {number} next */
const halved = (now, next) => Math.abs(tenths(next) - tenths(now)) > 80 ? '' : next > now ? '，變成兩倍以上' : '，少了一半以上';

/** 基金公司自己的頁面，給他對照用；網頁不會去讀它們。沒有確認過的代號不列，視窗就少一個連結。 @type {Record<string, string>} */
export const OFFICIAL_PAGES = {
  EIMI: 'https://www.ishares.com/uk/individual/en/products/264659', IEMG: 'https://www.ishares.com/us/products/244050/ishares-core-msci-emerging-markets-etf',
  IWDA: 'https://www.ishares.com/ch/individual/en/products/251882/ishares-msci-world-ucits-etf-acc-fund', SWDA: 'https://www.ishares.com/ch/individual/en/products/251882/ishares-msci-world-ucits-etf-acc-fund',
  XUSE: 'https://www.ishares.com/uk/individual/en/products/340748/ishares-msci-world-ex-usa-ucits-etf', CNDX: 'https://www.ishares.com/uk/individual/en/products/253741/ishares-nasdaq-100-ucits-etf',
  VT: 'https://fund-docs.vanguard.com/F3141.pdf', VXUS: 'https://fund-docs.vanguard.com/F3369.pdf', VEA: 'https://fund-docs.vanguard.com/F0936.pdf', VWO: 'https://fund-docs.vanguard.com/F0964.pdf',
  QQQM: 'https://www.invesco.com/us/en/financial-products/etfs/invesco-nasdaq-100-etf.html', QQQ: 'https://www.invesco.com/qqq-etf/en/about.html'
};

/** 新的那一組叫什麼：借別檔基金的申報來算，就寫那一檔的名字。 @param {EtfCheck} check */
const newName = (check) => `${check.from || 'SEC'} 參考值`;

/** 總覽那張卡：剛出現時把日期攤開，看過之後縮成一行。 @param {EtfCheck} check @param {boolean} isNew @param {Deps} deps */
export function etfCheckCardHtml(check, isNew, { esc, icon }) {
  const { symbol, gap, asOf, nowAsOf } = check;
  const when = (/** @type {string} */ date) => isNew ? `<small>${esc(slashed(date))}</small>` : '';
  return `<article class="rb-card etfck${isNew ? ' is-new' : ''}">
      <div class="etfck-head"><h4>${esc(symbol)} ${esc(gap.country)}比重</h4><span class="rb-pill warn">待確認</span>${isNew ? '<p>參考值尚未套用</p>' : ''}</div>
      <dl>
        <div><dt>目前採用</dt><dd>${percent(gap.now)}</dd>${when(nowAsOf)}</div>
        <div><dt>${esc(newName(check))}</dt><dd>${percent(gap.next)}</dd>${when(asOf)}</div>
        <div class="etfck-gap"><dt>差異</dt><dd>${points(gap.now, gap.next)} <em>個百分點</em></dd></div>
      </dl>
      <button type="button" class="btn-ghost rb-go" data-etf-check="${esc(symbol)}" aria-label="核對 ${esc(symbol)} 的資料">核對資料${icon('arrow-right', 16)}</button>
    </article>`;
}

/** 參考值怎麼來的。 @param {EtfCheck} check @param {(value: any) => string} esc */
function sourceText({ symbol, from, withoutUs }, esc) {
  if (!from) return `參考值由 ${esc(symbol)} 向美國證管會（SEC）申報的持股估算`;
  return `${esc(symbol)} 沒有向美國證管會（SEC）申報，${withoutUs ? `參考值是拿 ${esc(from)} 申報的持股，扣掉美國再估算` : `參考值由追蹤同一個指數的 ${esc(from)} 申報的持股估算`}`;
}

/** 「核對資料」視窗的內容。 @param {EtfCheck} check @param {Deps} deps */
export function etfCheckBodyHtml(check, { esc, icon }) {
  const { symbol, from, asOf, nowAsOf, gap, rows, url } = check, name = esc(newName(check));
  const official = Object.hasOwn(OFFICIAL_PAGES, symbol) ? OFFICIAL_PAGES[symbol] : '';
  const link = (/** @type {string} */ href, /** @type {string} */ label) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}${icon('arrow-up-right', 15)}</a>`;
  const list = rows.map(({ country, now, next }) => `<tr${country === gap.country ? ' class="is-most"' : ''}><td>${esc(country)}</td><td class="num">${percent(now)}</td><td class="num">${percent(next)}</td><td class="num">${points(now, next)}</td></tr>`).join('');
  const choice = (/** @type {boolean} */ use, /** @type {string} */ title, /** @type {string} */ note) =>
    `<label class="etfck-choice"><input type="radio" name="etfUse" value="${use}"><span><b>${title}</b>${note}</span></label>`;
  return `<div class="rb-note">${icon('info', 22)}<div><b>${esc(gap.country)}比重相差 ${points(gap.now, gap.next).slice(1)} 個百分點${halved(gap.now, gap.next)}</b>
        <p>${sourceText(check, esc)}。差這麼多可能是市場變了，也可能是算錯，所以沒有自動換上。請先核對 ${esc(symbol)} 官方公布的比重與日期。</p></div></div>
      <table class="rb-table"><thead><tr><th>國家／地區</th><th class="num">目前採用<small>${esc(slashed(nowAsOf))}</small></th><th class="num">${name}<small>${esc(slashed(asOf))}</small></th><th class="num">差異（百分點）</th></tr></thead><tbody>${list}</tbody></table>
      <p class="etfck-sources"><span>核對來源</span>${official ? link(official, `${esc(symbol)} 官方資料`) : ''}${link(url, `${esc(from || symbol)} 的 SEC 申報`)}</p>
      <div class="etfck-choices" role="radiogroup" aria-label="要用哪一組比重">
        ${choice(false, '保留目前比重', '收起這則提醒，下季再比對。')}
        ${choice(true, `套用 ${name}`, '用整組比重重算國家曝險與上限提醒。')}
      </div>
      <div class="etfck-foot"><button type="button" class="btn-ghost" data-etf-later>${icon('clock', 17)}稍後處理</button><span>保留提醒，不變更目前比重。</span><button type="button" class="btn" data-etf-confirm disabled>確認選擇</button></div>`;
}
