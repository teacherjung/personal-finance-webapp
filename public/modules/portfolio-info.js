// @ts-check
// 投資頁說明彈窗：只把已算好的數字與規則排成 HTML，不碰 DOM、API 或頁面狀態。

import { LOAN_LATER } from './ib-leverage.js';

/**
 * @param {{ total:number, equity:number, bond:number, gold:number }} values
 * @param {{ formatMoney:(value:number)=>string }} formatters
 */
export function totalValueInfoHtml(values, formatters) {
  const { total, equity, bond, gold } = values;
  const money = formatters.formatMoney;
  return `
    <p><b>總市值 ＝ 股票市值 + 債券市值 + 黃金市值</b></p>
    <p style="font-family:var(--serif);font-size:20px;margin-top:10px">${money(total)} ＝ 股票 ${money(equity)} + 債券 ${money(bond)} + 黃金 ${money(gold)}</p>
    <p class="muted small" style="margin-top:10px">這裡只計算投資持股市值，不包含現金，也不扣除融資。</p>
  `;
}

/** 匯率說明（丙）：總覽的「為什麼？」與投資頁的「匯率從哪裡來？」共用同一份文案（文案由 William 審改）。 */
export const FX_INFO_TITLE = '匯率從哪裡來、預設值是什麼';
export const FX_INFO_HTML = `<p>匯率的來源依序是：<b>Yahoo 報價</b> → 抓不到就走<b>備援匯率 API</b>（兩個）→ 都抓不到就沿用<b>上次抓到的匯率</b> → 從來沒抓到過才用<b>預設值</b>（美元 31、英鎊 41、日圓 0.2）。開 app 時會自動抓一次（超過一小時才抓），網頁一直開著的話，隔天、或隔一小時以上再回來也會抓，「投資組合」頁的「更新報價」可再抓（十分鐘內會沿用剛抓到的值）。</p>
<p>用預設值算出來的數字會有一點誤差，但匯率通常波動不大，先算進去比把整筆藏起來好——頁面會標出「有幾筆用的是預設匯率」，讓你知道哪些數字還在等即時匯率。</p>
<p>只有<b>系統不支援的幣別</b>（表單裡選不到的）才真的算不出來：那幾筆不會計入，頁面會分開標示，請把它改成支援的幣別。</p>`;

/**
 * 持股曝險的說明：怎麼拆、哪些國家會單獨列、比重是哪一天的。
 * @param {{ symbol:string, note:string, split:string, asOf:string, fromSec?:boolean }[]} splits 手上持有的 ETF
 * @param {number} minPct 單獨列一行的門檻（%）
 * @param {{ escapeHtml:(value:any)=>string, checkedAt?:string|null }} options checkedAt＝上次向 SEC 查成功的時間
 */
export function regionInfoHtml(splits, minPct, { escapeHtml: esc, checkedAt }) {
  const checked = new Date(checkedAt || NaN);
  const checkedText = Number.isFinite(checked.getTime()) ? `上次查是 ${checked.getMonth() + 1}/${checked.getDate()}。` : '';
  const list = splits.map(({ symbol, note, split, asOf, fromSec }) => {
    const source = `（${esc(asOf.replaceAll('-', '/'))} 的資料${fromSec ? '，自動更新' : ''}）`;
    return `<li><b>${esc(symbol)}</b>${note ? `（${esc(note)}）` : ''}：${esc(split)}${asOf ? `<span class="muted">${source}</span>` : ''}</li>`;
  }).join('');
  return `
    <p><b>這張圖在看什麼</b>：你的股票錢，實際壓在哪些國家。直接買的公司算在它的國家；ETF 裡有好幾國的公司，就照比重拆開。例如一檔 10 萬的 ETF，裡面 20% 是日本公司，就算 2 萬在日本。</p>
    <p><b>哪些國家有自己的一行</b>：佔股票部位 ${minPct}% 以上的；中國有自己的上限，再少也會列。其餘放在「其他」，滑鼠移到它的長條有顏色的部分，看得到是哪些國家。</p>
    <p><b>數字會差一點，是正常的</b>：比重抄自基金或指數公布的資料，每天會小幅變動，這裡不會跟著天天變。</p>
    <p><b>比重怎麼更新</b>：VT、VWO、EIMI、IWDA、XUSE、XNAS 這類 ETF，網頁每週查一次美國證管會（SEC）公開的基金持股，有比較新的就自動換上。基金每季公布一次，而且大約晚兩個月，所以日期看起來會比較舊。跟原本差太多時不會自己換，會先在總覽提醒你。${checkedText}</p>
    ${list ? `<p><b>你手上的 ETF 怎麼拆</b></p><ul>${list}</ul>` : ''}`;
}

/**
 * @param {{ stock:number, equity:number, country:number, china:number, lev:number, maint:number }} caps
 */
export function disciplineInfoHtml(caps) {
  return `
    <p><b>口徑</b>：所有上限以「<b>% 淨資產</b>」衡量（不是投組市值——有融資時淨資產較小，規則自動更嚴格）。國家曝險採<b>穿透</b>計算：ETF 內含成分（如 EIMI 裡的中國、台灣）都拆進對應國家一起計，直接持有的公司算在它的國家。ETF 裡比重小的國家沒有拆出來，放在「其他」、不設上限；<b>還沒選國家的持股沒算進去</b>，下方會點名。</p>
    <p><b>單一個股</b>：系統認得的公司（例如台積電）放哪一層都算；認不得的公司，層要選「個股」才算。系統認得是同一家公司的兩個代號（例如 GOOG 和 GOOGL），合起來算；認不得的，各算各的。</p>
    <p><b>軟上限</b>：超標＝<b>凍結加碼</b>（禁止再買進），但不強制賣出，讓部位隨時間自然稀釋。在「編輯持股」把凍結中的標的加碼時，會跳出確認提醒。</p>
    <p><b>怎麼看圖</b>：黑色刻度＝上限位置；長條＝目前部位，<span style="color:var(--pos)">綠色</span>＝上限內、<span style="color:var(--neg)">紅色</span>＝超出上限的部分。</p>
    <p><b>目前上限</b>：單一個股 ${caps.stock}%・股票總曝險 ${caps.equity}%・單一國家 ${caps.country}%（中國 ${caps.china}%）・IB 融資槓桿 ${caps.lev}x（<b>任何時期適用</b>；估值訊號期加碼只用新資金與現金，不舉新債）。美國與拆不出國家的部分不設國家上限。到「設定 → 投資原則」即可調整。</p>
    <p><b>斷頭距離</b>：市場跌時借款不會跟著縮水，跌到「淨值 ÷ 持倉」低於 IB 維持保證金率（${caps.maint}%，設定頁可調）的那一刻，IB 會<b>即時自動強制平倉，不打電話、無寬限期</b>。這個數字＝從現在起市場還能跌多少。股票照最近一次抓到的股價算，借款是上次「IBKR 同步」的金額；${LOAN_LATER}它是假設全部持倉維持率一致的近似值；IB 在危機時會調高維持率（2020 年 3 月發生過），所以旁邊附了壓力情境。最高指導原則：<b>要一個在所有環境都活著的系統，而不是在多數環境賺更多的系統</b>。</p>`;
}
