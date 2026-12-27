// @ts-check
// 投資遠端操作：IBKR 同步與 Yahoo 報價更新的按鈕、寫入與回報順序。

import { icon } from './icons.js';
import { ibSyncFeedback, syncIbThenQuotes } from './portfolio-ib-sync.js';
import { portfolioQuoteSymbols, portfolioQuoteWritePlan, quoteGroups } from './portfolio-quotes.js';

/** 兩顆按鈕：平常寫什麼、正在跑的時候寫什麼。 */
const BUTTONS = {
  ibSync: { idle: () => icon('download', 16) + 'IBKR 同步', busy: 'IBKR 同步中…（有時要等一分鐘左右）' },
  refreshQuotes: { idle: () => icon('refresh', 16) + '更新報價', busy: '更新中…' },
};
/** 正在跑的那幾顆。跑到一半頁面可能重畫，按鈕換成新的一顆：記在這一頁外面，新的那一顆才知道要停用，不然他會再按一次、同時送出兩份。 @type {Set<string>} */
const running = new Set();

/**
 * priced＝拿到新的股價了，有幾檔沒更新到：總覽日期旁邊的「報價 ○/○」不用再寫。getElement＝現在畫面上的那一顆。
 * rerender＝重畫這一頁；elsewhere＝跑完時他在別頁，換他正在看的那一頁：不換的話，提示說更新好了，總覽上還是舊的總資產。
 * @param {{
 *   api: (path:string, options?:any) => Promise<any>,
 *   getElement: (id:string) => any,
 *   toast: (message:string, error?:boolean) => void,
 *   priced: (skipped: number) => void,
 *   rerender: () => any,
 *   elsewhere: () => any,
 *   getRouteSeq: () => number,
 *   today: () => string,
 *   formatOriginalMoney: (amount:number, currency:string) => string,
 *   confirmMissing: (message:string) => boolean
 * }} deps
 */
export function createPortfolioRemoteActions(deps) {
  /** 照有沒有在跑，寫好畫面上的那一顆；重畫到一半、畫面上沒有就寫按的那一顆。 @param {keyof typeof BUTTONS} id @param {any} [pressed] */
  function show(id, pressed) {
    const btn = deps.getElement(id) ?? pressed;
    if (!btn) return;
    btn.disabled = running.has(id);
    if (btn.disabled) btn.textContent = BUTTONS[id].busy;
    else btn.innerHTML = BUTTONS[id].idle();
  }
  /** 每次畫好這一頁都叫。 */
  function paint() { for (const id of /** @type {(keyof typeof BUTTONS)[]} */ (Object.keys(BUTTONS))) if (running.has(id)) show(id); }
  /** 跑完了。這一頁還在畫面上（跑到一半離開又回來的也是）就重畫；沒跑成就把按鈕放回來。 @param {keyof typeof BUTTONS} id @param {any} btn @param {number} seqAtStart @param {boolean} ok */
  function finish(id, btn, seqAtStart, ok) {
    running.delete(id);
    if (!ok) show(id, btn);
    else if (seqAtStart === deps.getRouteSeq() || deps.getElement(id)) deps.rerender();
    else deps.elsewhere();
  }

  /** @param {any} btn */
  async function syncIb(btn) {
    if (running.has('ibSync')) return;
    const seqAtStart = deps.getRouteSeq();
    let ok = false;
    running.add('ibSync');
    show('ibSync', btn);
    try {
      const result = await syncIbThenQuotes(deps.api);
      if (!result.quotes.reason) deps.priced(result.quotes.skipped);
      for (const feedback of ibSyncFeedback(result, deps.formatOriginalMoney)) {
        deps.toast(feedback.message, feedback.error);
      }
      if (result.missing && result.missing.length) {
        const names = result.missing.map((holding) => holding.symbol).join('、');
        const message = `這些持股在 IBKR 報表中已找不到（可能已出清）：\n\n${names}\n\n要從投資組合移除嗎？`;
        if (deps.confirmMissing(message)) {
          for (const holding of result.missing) {
            await deps.api('/holdings/' + holding.id, { method: 'DELETE' });
          }
          deps.toast(`已移除 ${result.missing.length} 檔已出清持股`);
        }
      }
      ok = true;
    } catch (error) {
      deps.toast('IBKR 同步失敗：' + error.message, true);
    } finally { finish('ibSync', btn, seqAtStart, ok); }
  }

  /**
   * @param {any} btn
   * @param {any[]} holdings
   * @param {any[]} watchlist
   */
  async function refreshQuotes(btn, holdings, watchlist) {
    if (running.has('refreshQuotes')) return;
    const seqAtStart = deps.getRouteSeq();
    const symbols = portfolioQuoteSymbols(holdings, watchlist);
    if (!symbols.length) return deps.toast('沒有可更新的報價代號', true);
    let ok = false;
    running.add('refreshQuotes');
    show('refreshQuotes', btn);
    try {
      // 代號多就分批問，全部拿到才開始寫：邊問邊寫的話，後面那一批問不到時，提示說更新失敗，前面的卻已經換掉
      const quotes = Object.create(null);   // 鍵是使用者填的代號（AGENTS 鐵則 3.5）
      for (const group of quoteGroups(symbols)) Object.assign(quotes, await deps.api('/quotes?symbols=' + encodeURIComponent(group.join(','))));
      const plan = portfolioQuoteWritePlan(holdings, watchlist, quotes);
      if (plan.saveFx) await deps.api('/settings', { method: 'PUT', body: plan.fxBody });
      let refused = 0;   // 後端沒寫進去的：抓到的比報表舊，或別的分頁剛換了幣別（lib/services/price-time.js stampQuote）
      for (const write of plan.holdingWrites) {
        if ((await deps.api('/holdings/' + write.id, { method: 'PUT', body: write.body })).quoteRefused) refused++;
      }
      for (const write of plan.watchWrites) {
        await deps.api('/watchlist/' + write.id, { method: 'PUT', body: { ...write.body, lastAt: deps.today() } });
      }
      const fxText = !plan.fxFailed.length ? '與匯率'
        : plan.fxFailed.length === 3 ? '，匯率沒有抓到' : `，部分匯率沒有抓到（${plan.fxFailed.join('、')}）`;
      const skipped = plan.skippedHoldings + refused;
      if (plan.updatedHoldings > refused) deps.priced(plan.skippedHoldings);   // 比報表舊而沒寫進去的不算漏抓，跟自動抓的那一次一樣：那一國休市就是這樣
      deps.toast(`已更新 ${plan.updatedHoldings - refused} 檔報價${fxText}${skipped ? `，${skipped} 檔略過（無資料、幣別不符，或抓到的比報表舊）` : ''}`);
      ok = true;
    } catch (error) {
      deps.toast('更新失敗：' + error.message, true);
    } finally { finish('refreshQuotes', btn, seqAtStart, ok); }
  }

  return { refreshQuotes, syncIb, paint };
}
