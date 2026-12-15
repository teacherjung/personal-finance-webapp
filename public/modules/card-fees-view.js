// @ts-check
// 帳單費用點名（功能候選 6-6）的純呈現層：零 DOM 存取、零 API。
// 哪一筆算費用、算哪一類、可不可避免，照後端 `lib/card-fees.js` 給的結果（GET /api/card-fees、匯入回應的 fees、
// 預覽列的 feeAvoidable），這裡不另寫一份判斷：各入口各自判，同一筆就會在不同畫面講不同的話。
// 卡片頁的筆數與合計是後端算好的；匯入完成窗只拿到明細，筆數與合計在 importFeesHtml 裡就地加。
// 金額一律經呼叫端傳進來的 money()（app.js 的統一格式器）：全站的金額格式只有那一份；本檔被 cards.js、
// transactions-import.js 匯入，直接 import app.js 會撞循環 import（鐵則 2）。
// ⚠️ 文案由 Claude 起草、William 審改；改字要連 `test/card-fees.test.js` 的文案題一起改。

/** @typedef {{ esc: (s: any) => string, money: (n: number) => string }} Fmt */

/** 卡片頁最多列幾筆明細；其餘只講「還有 N 筆」。 */
export const FEE_LIST_LIMIT = 6;

export const CARD_FEES_INFO = {
  title: '哪些算「帳單費用」？',
  html: `
  <p><strong>就是付給銀行、但沒有買到任何東西的錢。</strong>程式從你匯入的信用卡帳單裡，挑出這幾種：</p>
  <ul>
    <li><strong>循環利息</strong>：上期沒有繳清全額，剩下的錢被計息。</li>
    <li><strong>違約金</strong>（也寫作滯納金、逾期手續費）：過了繳款期限才繳，或繳不到最低應繳。</li>
    <li><strong>其他利息</strong>：帳單上有「利息」兩個字、但沒有寫「循環」的，例如分期利息、預借現金利息。這類利息不一定是晚繳造成的，所以不標紅色。帳單只寫「利息」的也放在這裡——程式分不出它是哪一種，請對照帳單。</li>
    <li><strong>國外手續費</strong>：在國外或外幣網站刷卡，銀行另外收的那 1.5% 左右。</li>
    <li><strong>年費</strong>：卡片每年收一次的費用。</li>
    <li><strong>其他手續費</strong>：帳單上其他寫著「手續費」的項目。帳單上有「提前」兩個字的違約金（例如分期還沒繳完就提前還清時收的「提前清償違約金」）也放在這裡——那不是晚繳造成的，所以不標紅色。</li>
  </ul>
  <p>前兩種（<strong>循環利息、違約金</strong>）標成紅色，因為只要每期準時繳清全額，就不會發生。</p>
  <p><strong>簽帳金融卡只看一種</strong>：金融卡帳單上「國外交易服務費」那一欄有金額的，會列成國外手續費。帳單上印了外幣金額的那幾筆，程式目前還讀不出它的服務費，所以不會列出來。</p>
  <p><strong>為什麼總覽的分類裡看不到它們？</strong>國外手續費會跟著它所屬的那筆消費歸類（例如買機票的手續費算在「交通」），
  所以光看分類找不到它。這裡是照<strong>帳單上的原文</strong>挑出來的，跟分類無關。</p>
  <p><strong>時間範圍</strong>：從今天往前算 12 個月，看的是帳單上的消費日。銀行退回來的費用（帶負號）會抵掉，合計是實際被收走的錢。</p>
  <p>⚠️ 程式只認得上面那些常見寫法。如果你的銀行用了別的說法，那一筆會被漏掉，或被放到不對的種類——看到了，告訴我們那家銀行的寫法就能補上。</p>
`,
};

/**
 * 卡片頁的費用點名區塊。
 * @param {any} summary GET /api/card-fees 的結果；null＝讀取失敗
 * @param {Fmt} fmt
 */
export function cardFeesPanelHtml(summary, { esc, money }) {
  const infoBtn = '<button type="button" class="info-link" id="cardFeesInfo">哪些算費用？</button>';
  if (!summary) {
    return `<section class="card-fees card-fees-muted" aria-label="帳單費用點名">
      <p>帳單費用點名暫時讀不到（卡片資料不受影響），重新整理頁面再試一次。</p>
    </section>`;
  }
  if (!summary.count) {
    return `<section class="card-fees card-fees-clean" aria-label="帳單費用點名">
      <div class="card-fees-head"><div><span>帳單費用點名</span>
        <h2>最近 12 個月，沒有被收利息、違約金或手續費</h2></div>${infoBtn}</div>
      <p class="card-fees-sub">只看已匯入的信用卡帳單，和金融卡帳單上讀得到的國外交易服務費。之後匯入的帳單裡出現費用，會在這裡點名。</p>
    </section>`;
  }
  const loud = summary.avoidableTotal > 0;
  const chips = summary.kinds.map((/** @type {any} */ k) => `<li class="card-fee-chip${k.avoidable ? ' is-avoidable' : ''}">
      <span>${esc(k.label)}</span><strong>${money(k.amount)}</strong><em>${k.count} 筆</em></li>`).join('');
  const rows = summary.items.slice(0, FEE_LIST_LIMIT).map((/** @type {any} */ i) => `<tr>
      <td class="nowrap">${esc(i.date)}</td>
      <td>${esc(i.card)}</td>
      <td>${esc(i.name)}</td>
      <td><span class="tag ${i.avoidable ? 'red' : 'amber'}">${esc(i.kindLabel)}</span></td>
      <td class="num">${money(i.amount)}</td></tr>`).join('');
  const more = summary.items.length - FEE_LIST_LIMIT;
  return `<section class="card-fees${loud ? ' card-fees-loud' : ''}" aria-label="帳單費用點名">
    <div class="card-fees-head"><div><span>帳單費用點名</span>
      <h2>最近 12 個月，銀行從你的卡收走 ${money(summary.total)}</h2></div>${infoBtn}</div>
    ${loud ? `<p class="card-fees-warn">其中 <strong>${money(summary.avoidableTotal)}</strong> 是循環利息或違約金——每期準時繳清全額，就不會有這筆錢。</p>` : ''}
    <ul class="card-fee-chips">${chips}</ul>
    <div class="tbl-wrap"><table class="card-fees-table">
      <thead><tr><th>消費日</th><th>卡片</th><th>帳單上的說明</th><th>種類</th><th class="num">金額</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    ${more > 0 ? `<p class="card-fees-sub">還有 ${more} 筆較早的費用沒有列出（合計已算進去）。</p>` : ''}
  </section>`;
}

/**
 * 匯入預覽那一列的費用標籤。紅不紅只看後端給的 feeAvoidable（判準檔的設定），不在這裡用種類名稱另判。
 * @param {any} row 預覽列 @param {Pick<Fmt, 'esc'>} fmt
 */
export function previewFeeTagHtml(row, { esc }) {
  if (!row?.feeLabel) return '';
  return ` <span class="tag ${row.feeAvoidable === true ? 'red' : 'amber'}">費用・${esc(row.feeLabel)}</span>`;
}

/** 卡片頁先畫卡片、費用那一格先放這個；回來後整格換成 cardFeesPanelHtml。 */
export function cardFeesLoadingHtml() {
  return `<section class="card-fees card-fees-muted" id="cardFeesSlot" aria-label="帳單費用點名" aria-busy="true">
      <p>正在讀取帳單費用…</p>
    </section>`;
}

/**
 * 匯入完成窗：這期帳單裡的費用。沒有就回空字串。
 * @param {any[]} fees 匯入回應的 fees
 * @param {Fmt} fmt
 */
export function importFeesHtml(fees, { esc, money }) {
  const list = Array.isArray(fees) ? fees : [];
  if (!list.length) return '';
  const total = Math.round(list.reduce((s, f) => s + (Number(f.amount) || 0), 0) * 100) / 100;
  const loud = list.some(f => f.avoidable);
  const lines = list.slice(0, 8).map(f => `<li><span class="tag ${f.avoidable ? 'red' : 'amber'}">${esc(f.kindLabel)}</span>
      ${esc(f.name)}<b>${money(f.amount)}</b></li>`).join('');
  return `<div class="import-fees${loud ? ' is-loud' : ''}" role="status">
    <strong>這期帳單有 ${list.length} 筆費用，共 ${money(total)}</strong>
    <ul>${lines}</ul>
    ${list.length > 8 ? `<p>還有 ${list.length - 8} 筆沒有列在這裡，上面的合計已經算進去。</p>` : ''}
    ${loud ? '<p>循環利息、違約金是沒有繳清全額或晚繳才會有的錢，下期準時繳清就不會再出現。</p>' : ''}
  </div>`;
}
