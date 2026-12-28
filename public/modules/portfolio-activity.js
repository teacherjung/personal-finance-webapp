// @ts-check
// 投資組合 IBKR 活動卡：把現金流與交易摘要格式化成 HTML，不碰 DOM、API 或頁面狀態。

import { tradeSummary } from './portfolio-calculations.js';
import { incomePeriodLabel } from './ib-income-period.js';
import { isRealDate } from './calendar-date.js';
import { dividendBasis, dividendReason } from './portfolio-dividend.js';
import { formatK, formatWan } from './portfolio-format.js';
import { FX_INFO_TITLE, FX_INFO_HTML } from './portfolio-info.js';   // 匯率說明（丙）與總覽共用同一份

/** @typedef {import('../../lib/types.js').Settings} Settings */
/** @typedef {Record<string, any>} Trade */
/** @typedef {{ escapeHtml:(value:any)=>string, viewCurrency:string, usdRate:number, usdRateSource?:'live'|'default' }} ActivityOptions */

/** 台幣換算用的美元匯率是預設值時要講（丙-2）：USD 計價不受影響。 @param {ActivityOptions} options */
function defaultUsdNoteHtml({ viewCurrency, usdRate, usdRateSource }) {
  return viewCurrency !== 'USD' && usdRateSource === 'default'
    ? `<p class="muted small" style="margin-top:8px">註：台幣換算用的美元匯率是預設值 ${usdRate}（還沒抓到即時匯率），數字會有一點誤差。</p>` : '';
}

/**
 * 交易摘要的期間＝手上成交紀錄最早到最晚的月份。不用 IB 現金流的報表期間：成交紀錄跨多次同步累積，
 * 現金流只有最近一次報表那一段，兩者期間可以不同。日期讀不到或不是真實日期的成交不參與；
 * 認日期的寫法跟合併成交用的 ibDate（後端 lib/services/security-trades.js，瀏覽器載不到）一樣，兩邊由考題比對。
 * @param {Trade[]} trades
 */
function tradeSpanLabel(trades) {
  const days = trades.map(t => String(t.date ?? '').trim().replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')).filter(isRealDate).sort();
  if (!days.length) return '';
  const ym = (/** @type {string} */ d) => `${d.slice(0, 4)}/${d.slice(5, 7)}`;
  return `${ym(days[0])}–${ym(days[days.length - 1])}`;
}
/** @param {number} value @param {ActivityOptions} options */
function incomeMoney(value, { viewCurrency, usdRate }) {
  const sign = value < 0 ? '−' : '+';
  return viewCurrency === 'USD'
    ? sign + (Math.abs(value) / 1000).toFixed(2) + ' K USD'
    : sign + (Math.abs(value) * usdRate / 10000).toFixed(2) + ' 萬';
}

/** @param {number} value @param {ActivityOptions} options */
function tradeMoney(value, { viewCurrency, usdRate }) {
  const sign = value < 0 ? '−' : '+';
  return viewCurrency === 'USD'
    ? sign + formatK(Math.abs(value)) + ' K USD'
    : sign + formatWan(Math.abs(value) * usdRate) + ' 萬';
}

/**
 * IBKR 現金流（股息 vs 融資利息，依報表期間）。
 * @param {Settings} settings
 * @param {ActivityOptions} options
 */
export function incomeActivityHtml(settings, options) {
  const inc = settings.ib?.income;
  if (!inc) return '';
  const { escapeHtml: esc } = options;
  const divTotal = (inc.dividends || 0) + (inc.paymentInLieu || 0);
  const net = divTotal + (inc.withholdingTax || 0) + (inc.interestPaid || 0) + (inc.interestReceived || 0);
  const item = (label, value, cls) => `<div style="min-width:150px">
    <div class="muted" style="font-size:11.5px">${label}</div>
    <div class="${cls}" style="font-family:var(--serif);font-size:19px;font-variant-numeric:tabular-nums">${incomeMoney(value, options)}</div>
  </div>`;
  const infoBtn = (key, text) => `<button type="button" class="info-link" data-info="${key}">${text}</button>`;
  return `<div class="chart-card" style="margin-bottom:16px">
    <h3>IB 現金流 <span class="stat-sub" style="font-weight:400;margin:0">（${esc(incomePeriodLabel(inc))}）</span></h3>
    <div style="display:flex;gap:28px;flex-wrap:wrap;margin-top:12px">
      ${item(`股息（含${infoBtn('pil', '替代股息')}）`, divTotal, 'pos')}
      ${item(infoBtn('interestPaid', '融資利息'), inc.interestPaid || 0, 'neg')}
      ${item(infoBtn('interestReceived', '利息收入'), inc.interestReceived || 0, 'pos')}
      ${item('淨現金流', net, net >= 0 ? 'pos' : 'neg')}
    </div>
    ${Number(inc.estimatedNoFx) > 0 ? `<p class="muted small" style="margin-top:8px">註：${inc.estimatedNoFx} 筆${inc.estimatedCurrencies?.length ? '（' + inc.estimatedCurrencies.map(esc).join('、') + '）' : ''}非美元現金交易缺 IBKR 匯率，以設定或預設匯率估算。</p>` : ''}
    ${Number(inc.skippedNoFx) > 0 ? `<p class="muted small" style="margin-top:8px">註：${inc.skippedNoFx} 筆現金交易的幣別系統不支援、無法換算，未計入上列金額。</p>` : ''}
    ${defaultUsdNoteHtml(options)}
    ${Number(inc.skippedNoCurrency) > 0 ? `<p class="muted small" style="margin-top:8px">註：${inc.skippedNoCurrency} 筆現金交易的報表沒有幣別欄，未計入上列金額。請到 IBKR 的 Flex Query 在 Cash Transactions 勾選 Currency 欄後重新同步。</p>` : ''}
  </div>`;
}

/** 手填價格只屬於本次頁面，不放入 settings 或報表。
 * @param {Settings} settings
 * @param {{escapeHtml:(value:any)=>string,formatCurrency:(amount:number,currency:string)=>string}} options */
export function dividendActivityHtml(settings, { escapeHtml: esc, formatCurrency }) {
  const income = settings.ib?.income;
  if (!income) return '';
  const basis = dividendBasis(income);
  return `<div class="chart-card portfolio-dividend-equivalence" id="dividendEquivalence" style="margin-bottom:16px">
    <h3>報表配息等值換算</h3>
    <p class="muted small">${esc(incomePeriodLabel(income))}</p>
    ${basis.ok
      ? `<p>稅前配息合計：<b>${esc(formatCurrency(basis.gross, 'USD'))}</b>${basis.estimated ? '（含匯率估算）' : ''}</p>`
      : `<p>${esc(dividendReason(basis.reason))}</p>`}
    <form>
      <label for="dividendReferencePrice">本次參考單價（USD／單位）</label>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
        <input id="dividendReferencePrice" type="text" inputmode="decimal" autocomplete="off" aria-describedby="dividendExplanation" />
        <button class="btn btn-sm" type="submit" data-dividend-go>換算</button>
        <button class="btn btn-sm" type="button" data-dividend-clear>清空</button>
      </div>
      <p><output for="dividendReferencePrice" aria-live="polite">${esc(basis.ok ? dividendReason('price-missing') : dividendReason(basis.reason))}</output></p>
    </form>
    <div id="dividendExplanation" class="muted small">
      <p>用本報表的股息加替代股息稅前合計，除以你輸入的參考單價。替代股息是券商借出股票時代付的現金，稅務處理可能不同。這裡不扣稅、不加減利息，也沒有核算可動用現金；參考單位不是可買股數或買賣建議。</p>
      <p>畫面金額依既有格式四捨五入；換算使用記錄的未經顯示四捨五入金額，以及你本次輸入的參考單價。結果為約數。</p>
      <p>單價由你自行提供，沒有帶入市場報價。輸入與結果只留在本次頁面，重新整理或切換頁面後清空；不加入列印報表。</p>
    </div>
  </div>`;
}

// 現金流名詞說明（由頁面綁定 .info-link 開啟彈窗）。
export const INCOME_INFO = {
  fxDefault: [FX_INFO_TITLE, FX_INFO_HTML],   // 投資頁摘要卡下方「匯率從哪裡來？」（data-info="fxDefault"）
  pil: ['替代股息（Payment in Lieu）',
    '<p>當你持有的股票被券商的融資／借券機制借出時，你不會直接收到公司發的股息，而是收到一筆<b>等額的現金給付</b>來替代，這就是「替代股息」。</p><p>金額上與原本的股息相同，但<b>稅務處理可能不同</b>（例如不適用某些股利優惠稅率），報稅時要留意。</p>'],
  interestPaid: ['融資利息',
    '<p>你借入資金（融資）維持槓桿部位時，IBKR 按日計收的<b>利息成本</b>。</p><p>這是持有槓桿的固定開銷——當你的股息收入<b>蓋不過</b>融資利息時，該槓桿部位就是「負現金流」持倉，長期會侵蝕報酬。</p>'],
  interestReceived: ['利息收入',
    '<p>IBKR 對你帳戶中<b>閒置現金餘額</b>支付的利息（通常要超過一定門檻才有，且分幣別計算）。</p><p>與融資利息方向相反：這是錢放著自動產生的收入。</p>']
};

/**
 * 交易摘要：已實現損益（FIFO，來自 IBKR 成交紀錄）。
 * @param {Trade[]} trades
 * @param {Settings} settings
 * @param {ActivityOptions} options
 */
export function tradesActivityHtml(trades, settings, options) {
  if (!trades || !trades.length) return '';
  const { escapeHtml: esc } = options;
  const span = tradeSpanLabel(trades);
  const { realized, winners, losers, ibkrCurrencies, estimatedCurrencies, defaultCurrencies = [], missingCurrencies } = tradeSummary(trades, settings);
  const li = (items) => items.length
    ? items.map(([symbol, pnl]) => `<div style="display:flex;justify-content:space-between;gap:14px"><span>${esc(symbol)}</span><b class="${pnl >= 0 ? 'pos' : 'neg'}">${tradeMoney(pnl, options)}</b></div>`).join('')
    : '<span class="muted">—</span>';
  return `<div class="chart-card" style="margin-bottom:16px">
    <h3>交易摘要 ${span ? `<span class="stat-sub" style="font-weight:400;margin:0">（${esc(span)}）</span> ` : ''}<button type="button" class="btn-link btn-sm" id="tradesFull">完整交易</button></h3>
    <div style="display:flex;gap:40px;flex-wrap:wrap;margin-top:12px;align-items:flex-start">
      <div style="min-width:150px">
        <div class="muted" style="font-size:11.5px">已實現損益（FIFO）</div>
        <div class="${realized >= 0 ? 'pos' : 'neg'}" style="font-family:var(--serif);font-size:22px;font-variant-numeric:tabular-nums">${tradeMoney(realized, options)}</div>
      </div>
      <div style="min-width:180px;font-size:12.5px"><div class="muted" style="font-size:11.5px;margin-bottom:5px">已實現獲利 前十</div>${li(winners)}</div>
      <div style="min-width:180px;font-size:12.5px"><div class="muted" style="font-size:11.5px;margin-bottom:5px">已實現虧損 前十</div>${li(losers)}</div>
    </div>
    ${ibkrCurrencies.length ? `<p class="muted small" style="margin-top:10px">註解：換算匯率來自 IBKR</p>` : ''}
    ${estimatedCurrencies.length ? `<p class="muted small" style="margin-top:10px">提醒：${estimatedCurrencies.map(esc).join('、')} 有些交易沒有 IBKR 記下的成交當天匯率，先用設定裡的匯率估算，金額可能和 IBKR 有些差距。</p>` : ''}
    ${defaultCurrencies.length ? `<p class="muted small" style="margin-top:10px">提醒：${defaultCurrencies.map(esc).join('、')} 交易缺少 IBKR 匯率、也還沒抓到匯率，先用預設匯率估算（誤差通常不大）；抓到匯率後會自動改算。</p>` : ''}
    ${missingCurrencies.length ? `<p class="neg small" style="margin-top:10px">提醒：${missingCurrencies.map(esc).join('、')} 是系統不支援的幣別，無法換算，暫未計入已實現損益。</p>` : ''}
    ${defaultUsdNoteHtml(options)}
    <p class="muted small" style="margin-top:10px">期間＝每次 IBKR 同步保留下來的全部成交；上面的「IB 現金流」只算最近一次同步的報表期間，兩者期間可能不同。</p>
    <p class="muted small" style="margin-top:10px">只看已實現損益不完整，還要一起看未實現損益、股息、預扣稅和利息。</p>
  </div>`;
}
