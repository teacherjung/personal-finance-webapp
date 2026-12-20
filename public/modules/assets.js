// @ts-check
import { api, view, byId, wan, money, moneyCur, pct, esc, openForm, openInfo, confirmDelete, toast, modalSizeClass, bindBackdropClose, bindModalAccessibility, currentRouteSeq, claimModalRoot, watchModalRoot } from '../app.js';
import { ASSET_CLASSES, AXIS, PALETTE, SPEND_COLORS, SPEND_REST, TRACK } from './theme.js';
import { big, ring } from './overview-cards.js';
import { pairRing } from './overview-windows.js';
import { icon } from './icons.js';
import { rebalancePlan } from './rebalance.js';
// 型別選項、幣別選項與「算不算負債」一律走 accounts-model（#409 r8）：本檔原本各自手抄一份，
// 型別選項漏了 liability／creditcard（合法值選不到 ⇒ 打開那種帳戶按儲存就靜靜變 cash，
// 50 萬負債變 50 萬資產），負債判準漏了 creditcard（信用卡帳戶被畫成藍標籤、餘額不標紅）。
// 這些手抄清單零考題看著；理由、後果與「新增型別還要改哪裡」全寫在 accounts-model.js 檔頭。
import { accountTypeOptions, isLiabilityAccount, ACCOUNT_CURRENCIES, balanceAsOfNote } from './accounts-model.js';
let chart;
const ASSET_CLASS_DISPLAY_ORDER = Object.freeze(['股票', '債券', '現金', '黃金']);

/** @param {any[]} rows */
function orderAllocationRows(rows) {
  const rank = name => {
    const index = ASSET_CLASS_DISPLAY_ORDER.indexOf(name);
    return index === -1 ? ASSET_CLASS_DISPLAY_ORDER.length : index;
  };
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => rank(a.row.class) - rank(b.row.class) || a.index - b.index)
    .map(({ row }) => row);
}

/** 五類資產跟總覽同一個顏色；自己打的類別依序用後面幾色。 @param {string[]} names @returns {(name: string) => string} */
function classColors(names) {
  const known = new Map(ASSET_CLASSES.map(([name, color]) => [String(name), String(color)])), own = names.filter(name => !known.has(name));
  return name => known.get(name) ?? SPEND_COLORS.slice(6)[own.indexOf(name)] ?? SPEND_REST;
}

const SCOPE_HTML = '股票與債券由「投資組合」的持股自動換算併入；銀行與現金請到「<a href="#bank">銀行帳戶</a>」管理。黃金、房產、保單現值、其他資產與負債則在本頁維護。';

/** 寬螢幕的圓環與清單；手機照舊是 drawPie 畫的那一張（C32）。 @param {Record<string, number>} byClass @param {(name: string) => string} colorOf */
function distributionHtml(byClass, colorOf) {
  const parts = orderAllocationRows(Object.keys(byClass).map(name => ({ class: name, value: byClass[name] }))).filter(each => each.value > 0), total = parts.reduce((n, each) => n + each.value, 0);
  if (!parts.length) return '<p class="ov-empty">尚無資產資料。</p>';
  return `<div class="ov-alloc-body">${ring(parts.map((each, i) => ({ name: String(i), value: each.value, color: colorOf(each.class) })), total, { r: 62, w: 17, gap: parts.length > 1 ? 2 : 0 }, `<span>總資產</span><b>${wan(total).replace(' 萬', '')}</b><span>萬元</span>`)}
            <ul>${parts.map((each, i) => `<li data-c="${i}" style="--c:${colorOf(each.class)}"><i></i><b>${esc(each.class)}</b><span>${wan(each.value)}</span><span>${pct(each.value / total * 100)}</span></li>`).join('')}</ul></div>`;
}

/** @param {() => boolean} [canCommit] 儲存接續另須核對彈窗生命週期；一般路由只用重繪世代。 */
export async function renderAssets(canCommit = () => true) {
  const seq = currentRouteSeq();
  const [db, alloc] = await Promise.all([api('/db'), api('/summary')]);
  if (seq !== currentRouteSeq()) return;   // 期間切走了頁就別動 DOM/圖表（Codex r10#6）
  if (!canCommit()) return;
  const accounts = db.accounts || [];
  const nonCash = accounts.filter(x => (x.type || 'cash') !== 'cash');   // 銀行/現金帳戶獨立到「銀行帳戶」頁（使用者定 2026-07-21）
  const a = alloc.allocation;
  if (chart) { chart.destroy(); chart = null; }
  const rows = orderAllocationRows(a.rows).filter(r => r.value > 0 || r.targetPct > 0), colorOf = classColors([...new Set([...Object.keys(alloc.byClass), ...rows.map(r => r.class)])]);

  view().innerHTML = `
    <div class="assets-page ov">
      <div class="page-head assets-head">
        <div><h1>資產配置</h1><p>看清資產放在哪裡，再判斷是否需要調整<button type="button" class="info-link" id="assetScope">數字從哪裡來？</button></p></div>
        <div class="page-actions"><button class="btn-ghost" id="rebalBtn">${icon('repeat', 16)}再平衡計算</button><button class="btn-ghost" id="editTargets">${icon('settings', 16)}設定目標配置</button><button class="btn" id="addAcc">${icon('plus', 16)}新增帳戶</button></div>
      </div>

      <aside class="assets-scope-note" aria-label="資產配置資料口徑">
        <strong>資料口徑</strong>
        <p>${SCOPE_HTML}</p>
      </aside>

      <div class="ov-board">
      <section class="asset-kpi-frame" aria-label="資產摘要">
        <div class="asset-kpi"><span>總資產</span><strong class="pos">${big(wan(alloc.assets))}</strong></div>
        <div class="asset-kpi"><span>總負債</span><strong class="neg">${big(wan(alloc.liabilities))}</strong></div>
        <div class="asset-kpi"><span>淨資產 <small>（含現金）</small></span><strong>${big(wan(alloc.netWorth))}</strong></div>
      </section>

      <section class="assets-layout">
        <article class="asset-panel asset-chart-panel">
          <div class="assets-panel-head"><div><span class="assets-eyebrow">配置概況</span><h2>${icon('pie', 20)}資產分布</h2></div><span class="assets-panel-note">含現金</span></div>
          <div class="chart-box asset-chart-box"><canvas id="pie"></canvas></div>
          <div class="ov-alloc assets-ring">${distributionHtml(alloc.byClass, colorOf)}</div>
        </article>
        <article class="asset-panel asset-target-panel">
          <div class="assets-panel-head"><div><span class="assets-eyebrow">配置檢查</span><h2>${icon('scale', 20)}實際配置 vs 目標</h2></div><span class="assets-panel-note">偏離門檻 ${db.settings.allocationDriftPct || 5}%</span></div>
          <div class="asset-allocation-list" style="--track:${TRACK}">
            ${rows.map(r => {
          const off = Math.abs(r.diff) >= (db.settings.allocationDriftPct || 5);
          const fromPf = ['股票', '債券'].includes(r.class);
          return `<div class="asset-allocation-row" style="--c:${colorOf(r.class)}">
            <div class="asset-allocation-head">
              <div class="asset-allocation-name"><strong>${esc(r.class)}</strong>${fromPf ? `<a href="#ib" class="drill-link" title="此數字由投資組合的持股自動換算，點此看明細">投資組合 →</a>` : ''}</div>
              <div class="asset-allocation-values"><strong>${r.actualPct.toFixed(1)}%</strong><span>目標 ${r.targetPct}%</span>${off ? `<span class="tag amber">偏離 ${r.diff > 0 ? '+' : '−'}${Math.abs(r.diff).toFixed(1)}%</span>` : ''}</div>
            </div>
            <div class="asset-allocation-track">
              <span class="asset-allocation-fill" style="--allocation-width:${Math.min(r.actualPct, 100)}%"></span>
              <span class="asset-allocation-target" style="--allocation-target:${Math.min(r.targetPct, 100)}%" title="目標比例"></span>
            </div>
          </div>`;
        }).join('') || '<p class="empty">尚未設定目標配置。</p>'}
          </div>
          <p class="asset-target-legend"><span></span>深色直線表示目標比例</p>
        </article>
      </section>

      <section class="assets-details">
        <div class="assets-details-head"><div><span class="assets-eyebrow">帳戶明細</span><h2>${icon('files', 20)}其他資產與負債</h2></div><p>證券投資、房產與負債等；銀行帳戶見「<a href="#bank">銀行帳戶</a>」</p></div>
        <div class="tbl-wrap">
          <table class="assets-account-table"><thead><tr><th>帳戶</th><th>類別</th><th>資產類別</th><th class="num">餘額</th><th></th></tr></thead>
          <tbody>${nonCash.map(accRow).join('') || `<tr><td colspan="5" class="empty">尚無非現金帳戶。銀行/現金帳戶請到「銀行帳戶」頁。</td></tr>`}</tbody></table>
        </div>
      </section>
      </div>
    </div>
  `;

  drawPie(alloc.byClass);
  pairRing(view());
  byId('assetScope').onclick = () => {
    openInfo('數字從哪裡來？', `<p class="assets-scope-text">${SCOPE_HTML}</p>`, { size: 'sm' });
    const root = byId('modal-root');
    root.querySelector('.info-body a').onclick = () => root.querySelector('[data-close]').click();   // 換頁不會自己關窗
  };
  byId('addAcc').onclick = () => openAccForm();
  byId('editTargets').onclick = () => openTargets(db.assetTargets || []);
  byId('rebalBtn').onclick = () => openRebalance(a.rows);
  view().querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openAccForm(accounts.find(x => x.id === b.dataset.edit)));
  view().querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const x = accounts.find(y => y.id === b.dataset.del);
    confirmDelete(x.name, () => api('/accounts/' + x.id, { method: 'DELETE' }));
  });
}

function accRow(x) {
  const liab = isLiabilityAccount(x);
  const cur = x.currency || 'TWD';
  return `<tr>
    <td>${esc(x.name)}</td>
    <td><span class="tag asset-account-type${liab ? ' amber' : ''}">${esc(typeLabel(x.type))}</span></td>
    <td class="muted">${esc(x.class || '—')}</td>
    <td class="num ${liab ? 'neg' : ''}">${moneyCur(x.balance, cur)}</td>
    <td><div class="row-actions"><button class="btn-link btn-sm" data-edit="${esc(x.id)}" title="編輯">${icon('edit', 15)}</button><button class="btn-danger btn-sm" data-del="${esc(x.id)}" title="刪除">${icon('trash', 15)}</button></div></td>
  </tr>`;
}
function typeLabel(t) { return (accountTypeOptions().find(a => a.value === t) || {}).label || t; }

function drawPie(byClass) {
  const ctx = byId('pie');
  const labels = Object.keys(byClass);
  if (!labels.length) { ctx.parentElement.innerHTML = '<p class="empty">尚無資產資料。</p>'; return; }
  chart = new Chart(ctx, {
    type: 'doughnut',
    data: { labels, datasets: [{ data: labels.map(l => byClass[l]), backgroundColor: PALETTE, borderColor: '#ffffff', borderWidth: 2 }] },
    options: { responsive: true, maintainAspectRatio: false, cutout: '62%',
      plugins: { legend: { position: window.matchMedia('(max-width: 700px)').matches ? 'bottom' : 'right', labels: { color: AXIS, boxWidth: 12, padding: 12 } },
        tooltip: { callbacks: { label: (c) => ` ${c.label}: ${money(c.parsed)} (${pct(c.parsed / c.dataset.data.reduce((x, y) => x + y, 0) * 100)})` } } } }
  });
}

/** @param {any=} acc @param {{defaultType?:string, onDone?:()=>any}=} opts 新增預設類型／存檔後重繪哪一頁（銀行帳戶頁共用此表單） */
function openAccForm(acc, opts = {}) {
  const done = opts.onDone || renderAssets;
  openForm({
    title: acc ? '編輯帳戶' : '新增帳戶',
    fields: [
      { key: 'name', label: '帳戶名稱', type: 'text', required: true, placeholder: '例：台新銀行 活存' },
      { key: 'type', label: '帳戶類型', type: 'select', options: accountTypeOptions() },
      { key: 'currency', label: '幣別', type: 'select', options: ACCOUNT_CURRENCIES },
      { key: 'class', label: '資產類別（用於配置圓餅圖）', type: 'text', placeholder: '例：現金、黃金', full: true },
      { key: 'balance', label: '目前餘額（原幣，負債請填負數）', type: 'number', required: true },
      // 完整帳號不投影到瀏覽器，GET 只回是否已設定與末四碼；供銀行對帳單匯入辨識帳戶。
      { key: 'accountNo', label: '完整帳號（選填，用於辨識對帳單）', type: 'text', full: true,
        placeholder: acc?.accountNoSet ? `已設定（末四碼 ${acc.accountNoLast4 || '****'}），留空＝不變更` : '例：9001001234 53301（銀行對帳單匯入時用來對到這個帳戶）' },
      ...(acc?.accountNoSet ? [{ key: 'clearAccountNo', label: '清除已存的帳號（改回未設定）', type: 'checkbox', full: true }] : []),
    ],
    values: acc || { currency: 'TWD', ...(opts.defaultType ? { type: opts.defaultType } : {}) },
    onSubmit: async (data) => {
      const { clearAccountNo, ...body } = data;
      // 勾「清除」→ 送空字串清空；否則留空＝不變更（PUT 部分合併保留舊帳號，同 pdfPassword 慣例）
      if (acc && clearAccountNo) body.accountNo = '';
      else if (acc && (body.accountNo == null || body.accountNo === '')) delete body.accountNo;
      if (acc) await api('/accounts/' + acc.id, { method: 'PUT', body });
      else await api('/accounts', { method: 'POST', body });
      toast('已儲存'); done();
    }
  });
}

// ---- 銀行帳戶頁（獨立自資產配置，使用者定 2026-07-21）：只列現金/銀行帳戶（type:'cash'），管理餘額＋對帳單末碼。----
// 配置圓餅圖與淨資產仍含現金（在資產配置頁）；這裡只是把「銀行帳戶的管理」搬出來獨立一頁。
function bankAccountSummary(accounts) {
  return {
    accountCount: accounts.length,
    suffixCount: accounts.filter(x => x.accountNoSet || x.accountNoLast4).length,
    currencies: [...new Set(accounts.map(x => x.currency || 'TWD'))],
  };
}

function bankAccountNoticeHtml(message) {
  if (!message) return '';
  return `<div class="bank-account-notice" role="status" aria-live="polite">
    <span>${icon('check', 17)}</span><strong>${esc(message)}</strong>
  </div>`;
}

function bankAccountLoadErrorHtml(message) {
  return `<div class="bank-accounts-page">
    <div class="page-head bank-accounts-head">
      <div><h1>銀行帳戶</h1><p>管理現金帳戶、原幣餘額與對帳單辨識資訊</p></div>
    </div>
    <section class="bank-account-error" role="alert" aria-labelledby="bankAccountErrorTitle">
      <span class="bank-error-icon">${icon('alert', 28)}</span>
      <div class="bank-error-copy">
        <span>載入未完成</span>
        <h2 id="bankAccountErrorTitle">銀行帳戶暫時載入失敗</h2>
        <p>這次是讀取失敗。若你剛完成新增、修改或刪除，該操作可能已經成功；請先重新載入確認。</p>
      </div>
      <button class="btn-ghost" id="retryBankAccounts">${icon('refresh', 16)}重新載入</button>
      <details><summary>查看錯誤訊息</summary><code>${esc(message || '無法連線')}</code></details>
    </section>
  </div>`;
}

let bankAccountNotice = '';

function rerenderBankAccountsAfterSave(seq, message) {
  if (seq !== currentRouteSeq()) return;
  bankAccountNotice = message;
  return renderBankAccounts();
}

export async function renderBankAccounts() {
  const seq = currentRouteSeq();
  const notice = bankAccountNotice;
  bankAccountNotice = '';
  let db;
  try {
    db = await api('/db');
  } catch (error) {
    if (seq !== currentRouteSeq()) return;
    view().innerHTML = bankAccountLoadErrorHtml(error instanceof Error ? error.message : '無法連線');
    byId('retryBankAccounts').onclick = () => renderBankAccounts();
    return;
  }
  if (seq !== currentRouteSeq()) return;
  const accounts = (db.accounts || []).filter(x => (x.type || 'cash') === 'cash');
  const summary = bankAccountSummary(accounts);
  view().innerHTML = `
    <div class="bank-accounts-page">
      <div class="page-head bank-accounts-head">
        <div><h1>銀行帳戶</h1><p>管理現金帳戶、原幣餘額與對帳單辨識資訊</p></div>
        <div class="page-actions">
          <a class="btn-ghost" href="#cashflow">${icon('upload', 16)}匯入對帳單</a>
          <button class="btn" id="addBankAcc">${icon('plus', 16)}新增銀行帳戶</button>
        </div>
      </div>

      ${bankAccountNoticeHtml(notice)}

      <section class="bank-account-summary" aria-label="銀行帳戶摘要">
        <div class="bank-account-kpi"><span>帳戶數</span><strong>${summary.accountCount} 個</strong></div>
        <div class="bank-account-kpi"><span>已設定帳號末碼</span><strong>${summary.suffixCount} 個</strong></div>
        <div class="bank-account-kpi"><span>使用幣別</span><strong>${summary.currencies.length ? summary.currencies.map(esc).join('、') : '尚無'}</strong></div>
      </section>

      <aside class="bank-privacy-note" aria-label="帳號隱私說明">
        <span class="bank-privacy-icon">${icon('shield', 18)}</span>
        <div><strong>帳號只顯示末四碼</strong><p>完整帳號只用於辨識銀行對帳單；編輯帳戶時留空，原本設定不會被清除。</p></div>
      </aside>

      <section class="bank-account-details">
        <div class="bank-account-section-head">
          <div><span>帳戶明細</span><h2>現金與銀行存款</h2></div>
          <p>餘額依各帳戶原幣顯示，不跨幣別加總<button type="button" class="info-link bank-asof-info" id="balanceAsOfInfo">餘額下面的日期是什麼？</button></p>
        </div>
        ${accounts.length ? `<div class="tbl-wrap bank-account-table-wrap">
          <table class="bank-acc-tbl bank-account-table"><thead><tr><th>銀行帳戶</th><th>帳戶末四碼</th><th>幣別</th><th class="num">餘額</th><th aria-label="動作"></th></tr></thead>
          <tbody>${accounts.map(a => bankAccRow(a)).join('')}</tbody></table>
        </div>` : `<div class="bank-account-empty">
          <span class="bank-empty-icon">${icon('bank', 28)}</span>
          <div><strong>尚無銀行帳戶</strong><p>先新增一個銀行帳戶，或由銀行收支匯入對帳單建立。</p></div>
          <div class="bank-empty-actions">
            <button class="btn" id="addBankAccEmpty">${icon('plus', 16)}新增第一個帳戶</button>
            <a class="btn-ghost" href="#cashflow">${icon('upload', 16)}匯入對帳單</a>
          </div>
        </div>`}
      </section>
    </div>
  `;
  byId('addBankAcc').onclick = () => openAccForm(null, {
    defaultType: 'cash', onDone: () => rerenderBankAccountsAfterSave(seq, '銀行帳戶已新增')
  });
  byId('balanceAsOfInfo').onclick = openBalanceAsOfInfo;   // 說明按鈕在 section head，帳戶數為 0 時照樣在（同 addBankAcc，不做 null 檢查）
  const emptyAdd = byId('addBankAccEmpty');
  if (emptyAdd) emptyAdd.onclick = () => openAccForm(null, {
    defaultType: 'cash', onDone: () => rerenderBankAccountsAfterSave(seq, '銀行帳戶已新增')
  });
  view().querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openAccForm(accounts.find(x => x.id === b.dataset.edit), {
    onDone: () => rerenderBankAccountsAfterSave(seq, '銀行帳戶資料已更新')
  }));
  view().querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const x = accounts.find(y => y.id === b.dataset.del);
    confirmDelete(x.name, () => api('/accounts/' + x.id, { method: 'DELETE' }));   // confirmDelete 內建 router() 重繪目前頁（銀行帳戶）
  });
}
// 就地解釋（使用者鐵則）：這個日期不看說明就會被當成「餘額正確到這天」，那是**錯的**——
// 日期之後錢照樣會進出。文案本身的誠實由 `balanceAsOfNote` 的措辭撐住，這個窗補的是「為什麼」與「之後匯入對帳單會怎樣」。
function openBalanceAsOfInfo() {
  openInfo('餘額下面的日期是什麼？', `
    <p>那行小字是：<strong>這個帳戶的餘額最後一次是哪一天、從哪裡更新的</strong>。</p>
    <p>「由『對帳單』更新（日期）」＝最後一次是匯入銀行對帳單，括號裡是那份帳單算到的那一天。「由『手動』更新（日期）」＝最後一次是你在帳戶表單自己填餘額（新建帳戶也算），括號裡是填的那一天；只改名字不算。</p>
    <p>它<strong>不是</strong>「餘額今天一定是對的」：那天之後錢照樣會進出。</p>
    <p>之後匯入對帳單時，<strong>只有帳單的日期比這行的日期新</strong>，才會用帳單的數字蓋掉；同一天或比較舊的帳單不會動它，所以你手動填的數字不會被舊帳單蓋回去。</p>
    <p>寫著「未由對帳單更新過」的帳戶，代表 app 不知道這個餘額是哪一天的：可能是很早以前手動建立、之後沒再改過餘額的，也可能是那份帳單上讀不到「現值參考日」（讀不到時 app 寧可不更新餘額，也不拿不知新舊的數字去蓋掉你的）。</p>
    <p>寫著「由『IB同步』更新（日期）」的是<strong>券商同步來的現金帳戶</strong>（IBKR 不出這種對帳單，所以它們沒有對帳單可以匯）。括號裡是<strong>IB 同步真的拿到這個帳戶現金數字的那一天</strong>。</p>
    <p>如果那次同步沒拿到現金報表（IBKR 沒給、或幣別不支援），app 會保留原本的餘額，<strong>日期也停在上次真的更新的那天</strong>，不會因為又同步了一次就往前走。你自己在帳戶表單改過它的餘額，那行會變成「由『手動』更新」，等下次同步真的拿到數字再換回來。寫著「IB 現金帳戶（尚無更新日期）」的，代表 app 還沒記到它哪天由同步更新過；要等哪一次 IB 同步<strong>拿到它的現金數字</strong>才會出現日期，沒拿到現金報表的那幾次仍會寫這句。</p>
    <p>怎麼用它判斷：<strong>日期離今天越遠，這個餘額越可能已經跟實際數字對不上。</strong>對帳單類的帳戶，想更新就到「銀行收支」頁匯入一份最新的對帳單，或在帳戶表單直接改餘額；<strong>IB 那幾個則是再跑一次 IB 同步</strong>（叫它們去匯對帳單是白跑一趟）。</p>
  `, { size: 'md' });
}

function bankAccRow(x) {
  const cur = x.currency || 'TWD';
  const neg = Number(x.balance) < 0;
  const suffix = x.accountNoLast4 ? `•••• ${esc(x.accountNoLast4)}` : '<span class="bank-account-unset">尚未設定</span>';
  const asOf = balanceAsOfNote(x);
  return `<tr>
    <td class="bank-account-name-cell"><div class="bank-account-name"><span class="bank-account-mark">${icon('bank', 17)}</span><span><strong>${esc(x.name)}</strong>${x.class && x.class !== '現金' ? `<small>${esc(x.class)}</small>` : ''}</span></div></td>
    <td data-label="帳戶末四碼"><span class="bank-account-suffix">${suffix}</span></td>
    <td data-label="幣別"><span class="bank-currency-tag">${esc(cur)}</span></td>
    <td data-label="餘額" class="num ${neg ? 'neg' : ''}">${moneyCur(x.balance, cur)}<small class="bank-balance-asof${asOf.has ? '' : ' bank-balance-asof-none'}">${esc(asOf.text)}</small></td>
    <td class="bank-account-actions"><div class="row-actions"><button class="btn-link btn-sm" data-edit="${esc(x.id)}" title="編輯" aria-label="編輯 ${esc(x.name)}">${icon('edit', 15)}</button><button class="btn-danger btn-sm" data-del="${esc(x.id)}" title="刪除" aria-label="刪除 ${esc(x.name)}">${icon('trash', 15)}</button></div></td>
  </tr>`;
}

// 再平衡計算器（3-13）：唯讀試算、不改任何資料。預設「只買不賣」（符合投資原則：加碼只用新資金）。
function openRebalance(allocRows) {
  const root = byId('modal-root');
  const returnFocusTo = document.activeElement;
  let buyOnly = true;
  const owns = claimModalRoot();   // r7：接管 modal-root＝蓋新章，任何在途的 openForm(async) 就失去擁有權、不會回來清掉這個窗
  root.innerHTML = `<div class="modal-bg"><div class="${modalSizeClass('md')}">
    <div class="modal-head"><h2>再平衡計算器</h2><button class="x-close">×</button></div>
    <div class="modal-body">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
        <button type="button" class="btn btn-sm" id="modeBuy">只買不賣</button>
        <button type="button" class="btn-ghost btn-sm" id="modeBoth">允許買賣</button>
        <span id="cashWrap" style="display:flex;gap:6px;align-items:center;margin-left:auto">
          <label class="muted" style="font-size:12px">新資金（台幣）</label>
          <input id="rebCash" type="number" step="1000" min="0" placeholder="例：50000" style="width:120px" />
        </span>
      </div>
      <div id="rebOut"></div>
      <p class="muted" style="font-size:11px;margin-top:10px">「只買不賣」＝新資金優先補低配類別（符合「加碼只用新資金、不舉新債」原則）；「允許買賣」＝恢復目標配置的完整買賣清單。此為試算，<b>不會改動任何資料</b>；目標％依比例自動正規化。</p>
    </div></div></div>`;
  const close = () => { root.innerHTML = ''; owns.release(); };   // r9：關窗即撤銷擁有權（有主才撤）
  root.querySelector('.x-close').onclick = close;
  bindBackdropClose(root, close);
  bindModalAccessibility(root, close, returnFocusTo);
  const render = () => {
    const cash = Number(/** @type {any} */ (byId('rebCash')).value || 0);
    const plan = rebalancePlan(allocRows, { buyOnly, cash });
    byId('modeBuy').className = buyOnly ? 'btn btn-sm' : 'btn-ghost btn-sm';
    byId('modeBoth').className = buyOnly ? 'btn-ghost btn-sm' : 'btn btn-sm';
    byId('cashWrap').style.display = buyOnly ? 'flex' : 'none';
    if (!plan.rows.length) { byId('rebOut').innerHTML = '<p class="empty">尚未設定目標配置（先按「設定目標配置」）。</p>'; return; }
    const need = buyOnly && !(cash > 0);
    byId('rebOut').innerHTML = `
      <div class="tbl-wrap"><table>
        <thead><tr><th>類別</th><th class="num">目前</th><th class="num">目標</th><th class="num">${buyOnly ? '建議加碼' : '動作'}</th><th class="num">調整後</th></tr></thead>
        <tbody>${plan.rows.map(r => {
          const act = need ? '<span class="muted">—</span>'
            : Math.abs(r.delta) < 1 ? '<span class="muted">—</span>'
            : r.delta > 0 ? `<b class="pos">買 ${money(r.delta)}</b>`
            : `<b class="neg">賣 ${money(-r.delta)}</b>`;
          return `<tr>
            <td>${esc(r.class)}</td>
            <td class="num">${money(r.value)}<br><span class="muted" style="font-size:11px">${r.currentPct.toFixed(1)}%</span></td>
            <td class="num">${r.targetPctNorm.toFixed(1)}%</td>
            <td class="num">${act}</td>
            <td class="num muted">${need ? '—' : r.afterPct.toFixed(1) + '%'}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
      ${need ? '<p class="hint" style="margin-top:8px">輸入這次要投入的新資金金額，就會算出各類別建議加碼多少。</p>' : ''}
      ${plan.excluded.length ? `<p class="muted" style="font-size:11px;margin-top:8px">未設目標、不參與計算：${plan.excluded.map(esc).join('、')}</p>` : ''}`;
  };
  byId('modeBuy').onclick = () => { buyOnly = true; render(); };
  byId('modeBoth').onclick = () => { buyOnly = false; render(); };
  byId('rebCash').oninput = render;
  render();
}

function openTargets(targets) {
  const root = byId('modal-root');
  const originalHash = location.hash;
  const returnFocusTo = document.activeElement;
  const owns = claimModalRoot();   // r7：同 openRebalance，接管 modal-root＝作廢在途的 openForm(async)
  const rows = () => targets.map((t, i) => `<div class="form-grid" style="margin-bottom:8px" data-i="${i}">
    <input data-k="class" value="${esc(t.class || '')}" placeholder="類別 (例：股票)" />
    <div style="display:flex;gap:8px"><input data-k="targetPct" type="number" value="${esc(t.targetPct ?? '')}" placeholder="目標 %" />
    <button type="button" class="btn-danger btn-sm" data-rm="${i}" title="刪除">${icon('trash', 15)}</button></div>
  </div>`).join('');
  root.innerHTML = `<div class="modal-bg"><div class="${modalSizeClass('md')}">
    <div class="modal-head"><h2>設定目標資產配置</h2><button class="x-close">×</button></div>
    <div class="modal-body"><div id="tRows">${rows()}</div>
      <button type="button" class="btn-ghost btn-sm" id="addRow">${icon('plus', 15)}新增類別</button>
      <div class="form-actions"><button class="btn-ghost" data-cancel>取消</button><button class="btn" id="saveT">儲存</button></div>
    </div></div></div>`;
  const dialog = root.querySelector('.modal');
  const isCurrent = () => owns() && root.querySelector('.modal') === dialog && location.hash === originalHash;
  const close = () => {
    // 手動關窗不以換頁作廢；但舊回呼不能清掉接管 root 的新窗。
    if (root.querySelector('.modal') !== dialog) return;
    root.innerHTML = ''; owns.release();
  };
  const collect = () => [...root.querySelectorAll('#tRows [data-i]')].map(r => ({
    class: r.querySelector('[data-k="class"]').value,
    targetPct: Number(r.querySelector('[data-k="targetPct"]').value || 0)
  })).filter(x => x.class);
  root.querySelector('.x-close').onclick = close;
  root.querySelector('[data-cancel]').onclick = close;
  bindModalAccessibility(root, close, returnFocusTo);
  root.querySelector('#addRow').onclick = () => { targets = collect(); targets.push({ class: '', targetPct: 0 }); root.querySelector('#tRows').innerHTML = rows(); bind(); };
  function bind() { root.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { targets = collect(); targets.splice(Number(b.dataset.rm), 1); root.querySelector('#tRows').innerHTML = rows(); bind(); }); }
  bind();
  let saveSeq = 0;
  /** @param {() => boolean} canCommit */
  const refresh = async canCommit => {
    const seq = currentRouteSeq();
    try { await renderAssets(canCommit); }
    catch (err) {
      // 重讀錯誤不能冒充保存失敗，也不能在換頁或新操作之後冒出提示。
      if (seq === currentRouteSeq() && canCommit()) toast('畫面更新失敗：' + (/** @type {any} */ (err).message || ''), true);
    }
  };
  const saveBtn = /** @type {HTMLButtonElement} */ (root.querySelector('#saveT'));
  saveBtn.onclick = async () => {
    if (saveBtn.disabled || !isCurrent()) return;
    saveBtn.disabled = true;
    const seq = ++saveSeq;
    const stillCurrent = () => seq === saveSeq && isCurrent();
    const next = collect();
    try {
      // 原子整批取代（護欄 G1）：一次呼叫、後端單次寫檔——不再 GET→逐筆 DELETE→逐筆 POST（中途失敗會半刪半建救不回）
      await api('/assetTargets/replace', { method: 'POST', body: { targets: next } });
    } catch (err) {
      if (!stillCurrent()) return;
      saveBtn.disabled = false;
      toast('儲存目標配置時發生錯誤：' + (/** @type {any} */ (err).message || ''), true);
      await refresh(stillCurrent);
      return;
    }
    if (!stillCurrent()) return;
    toast('目標配置已更新'); close();
    // 成功關窗後以觀察戳接棒；即使新窗已開過又關掉，也不能讓舊重讀接管。
    const unchanged = watchModalRoot();
    await refresh(() => seq === saveSeq && unchanged() && location.hash === originalHash);
  };
}
