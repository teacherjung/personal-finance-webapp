// @ts-check
// 投資說明互動：集中交易、資產、XIRR 與紀律說明彈窗的按鈕綁定。

import {
  assetAccountDetailHtml,
  assetGoldDetailHtml,
  assetHoldingDetailHtml,
  costDetailHtml,
  tradesModalHtml
} from './portfolio-details.js';
import { INCOME_INFO } from './portfolio-activity.js';
import { XIRR_INFO_HTML } from './portfolio-overview.js';
import { REGION_MIN_PCT, heldEtfSplits } from './portfolio-exposure.js';
import { disciplineInfoHtml, regionInfoHtml, totalValueInfoHtml } from './portfolio-info.js';

/**
 * @param {{
 *   getElement: (id:string) => any,
 *   getAll: (selector:string) => any,
 *   openInfo: (title:string, html:string, options?:any) => any,
 *   follow: (box:any, html:(data:any) => string) => void,
 *   escapeHtml: (value:any) => string,
 *   formatMoney: (value:number) => string
 * }} deps follow＝視窗開著時後面那一頁換成新的數字，裡面這一塊（openInfo 回傳的）用同一個做法再寫一次
 */
export function createPortfolioInfoActions(deps) {
  /** @param {any} data */
  function bind(data) {
    deps.getAll('.info-link[data-info]').forEach((button) => {
      button.onclick = () => {
        const info = INCOME_INFO[button.dataset.info];
        if (info) deps.openInfo(info[0], info[1]);
      };
    });

    /** 按了開一個視窗，裡面寫的是這一頁的數字。 @param {string} id @param {string} title @param {(data:any) => string} html @param {any} [options] */
    const wire = (id, title, html, options) => {
      const button = deps.getElement(id);
      if (button) button.onclick = () => deps.follow(deps.openInfo(title, html(data), options), html);
    };
    wire('tradesFull', '完整交易明細', d => tradesModalHtml(d.ibTrades, { escapeHtml: deps.escapeHtml }), { size: 'xl' });
    wire('totalValueInfo', '總市值', d => totalValueInfoHtml({ total: d.total, equity: d.equityValue, bond: d.bondValue, gold: d.goldValue }, { formatMoney: deps.formatMoney }), { size: 'md' });
    wire('totalCostInfo', '成本', d => costDetailHtml(d.rows, d.totalCost, detailFormatters()), { size: 'sm' });
    wire('assetStockInfo', '股票', d => assetHoldingDetailHtml('股票', d.stockRows, d.equityValue, d.allBase, detailFormatters()), { size: 'sm' });
    wire('assetBondInfo', '債券', d => assetHoldingDetailHtml('債券', d.bondRows, d.bondValue, d.allBase, detailFormatters()), { size: 'sm' });
    wire('assetCashInfo', '現金', d => assetAccountDetailHtml('現金', d.cashAccounts, d.cashValue, detailFormatters()), { size: 'sm' });
    wire('assetGoldInfo', '黃金', d => assetGoldDetailHtml(d.goldRows, d.goldAccounts, d.goldAll, d.allBase, detailFormatters()), { size: 'sm' });
    wire('regionInfo', '持股曝險', d => regionInfoHtml(heldEtfSplits(d.rows), REGION_MIN_PCT, { ...deps, checkedAt: d.etfWeightsCheckedAt }), { size: 'md' });
    wire('disciplineInfo', '紀律檢查', d => disciplineInfoHtml(d.caps));
    const xirr = deps.getElement('xirrInfo');
    if (xirr) xirr.onclick = () => deps.openInfo('年化報酬（XIRR）', XIRR_INFO_HTML, { size: 'md' });
  }

  const detailFormatters = () => ({ escapeHtml: deps.escapeHtml, formatMoney: deps.formatMoney });
  return { bind };
}
