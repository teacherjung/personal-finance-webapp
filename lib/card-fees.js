// @ts-check
// 帳單費用點名（功能候選 6-6）：信用卡帳單裡的循環利息、其他利息、違約金、國外手續費、年費、其他手續費，
// 加上金融卡帳單「國外交易服務費」那一欄另記的那一筆（見 txFeeKind）——
// 這些是「付給銀行、沒買到東西」的錢，匯入時與卡片頁都要大聲點出來。
//
// 判準只看**帳單原文**（stmtRef 第 4 段起，與 origFromStmtRef 同口徑），不看分類：
// 國外交易服務費會繼承它所屬那筆消費的分類（statement.js finalize），所以分類欄看不出它是費用。
// 原文讀不到（手動記帳、舊資料）才退回顯示名 note。
// ⚠️ 只認得下面這幾種寫法；銀行換了說法就會漏，畫面上的說明要誠實講這一點（鐵則 12）。
import { origFromStmtRef, isServiceFee } from './statement.js';
import { textOf } from './derive.js';
import { isCardTx } from '../public/modules/categories.js';

/** @typedef {'late'|'interest'|'otherInterest'|'foreign'|'annual'|'other'} FeeKind */

/**
 * 費用種類（順序＝比對優先序，也是同金額時的顯示順序）。
 * avoidable＝準時繳清就不會發生的那兩種，畫面用紅色、講得最大聲；畫面上的紅色與「準時繳清」那幾句只讀這一欄。
 * 原文有「提前」的違約金不走這張表，由 feeKindOf 直接歸其他手續費（理由見那一行）。
 * 利息分兩類（Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7742824329）：原文「循環」後面緊接「利息」或「息」（中間只許夾「信用」）才算循環利息；
 * 其餘有「利息」的（分期利息、預借現金利息、只寫「利息」）歸其他利息——分期利息照契約逐期收，準時繳清也不會消失，
 * 不能承諾它可避免。只寫「利息」的多半其實是循環利息，這裡刻意往安靜那一邊錯（說明窗照實講分不出來）。
 * @type {{ kind: FeeKind, label: string, avoidable: boolean, re: RegExp }[]}
 */
export const FEE_KINDS = [
  { kind: 'late', label: '違約金', avoidable: true, re: /違約金|滯納金|逾期(?:手續)?費|延滯(?:手續)?費/ },
  { kind: 'interest', label: '循環利息', avoidable: true, re: /循環(?:信用)?利?息/ },
  { kind: 'otherInterest', label: '其他利息', avoidable: false, re: /利息/ },
  { kind: 'foreign', label: '國外手續費', avoidable: false, re: /(?:國外|海外|外幣|跨國|境外)(?:交易)?(?:服務|手續)費/ },
  { kind: 'annual', label: '年費', avoidable: false, re: /年費/ },
  { kind: 'other', label: '其他手續費', avoidable: false, re: /手續費/ },
];

// 不是費用、但會被上面的字撞到的寫法：「免年費」「首年免」這類是權益說明。
// 只對「不是負數」的列套用（Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7742822966）：帳本裡沒有 0 元的列（匯入端略過），
// 負數列是銀行把錢退回來、不會是權益說明——「減免年費 −1,800」要照年費算、把合計抵掉；
// 套了排除規則它就變成「不是費用」，合計多算、還被當成第一次見到的店。正數列沒量過，維持原樣。
const NOT_FEE = /免年費|首年免|年費(?:優惠|權益)/;

/**
 * 一段帳單文字是哪一種費用；不是費用回 null。
 * ⚠️ 呼叫端要把那一列的金額一起傳進來：漏傳不會報錯，負數的「減免年費」會靜靜被當成不是費用。
 * @param {unknown} text
 * @param {unknown} [amount] 這一列的金額（帳本存的那個數，退回的是負數）；小於 0 才不套排除規則
 * @returns {FeeKind|null}
 */
export function feeKindOf(text, amount) {
  const s = textOf(text).trim();
  if (!s) return null;
  if (!(Number(amount) < 0) && NOT_FEE.test(s)) return null;
  // 原文同時有「提前」和「違約金」＝提前清償這一類（分期還沒繳完就提前還清時收的），跟晚繳相反，不能套「準時繳清
  // 就不會有」：直接歸其他手續費，照樣點名、算進合計（Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7746137685）。
  // 只看兩個字樣同時出現：不列舉動詞、不管先後、不看正負。不可寫成「違約金那一條遇到提前就跳過」——「提前清償滯納金」
  // 這類會從費用裡掉出去；也不可只排除不接手：其他手續費只認「手續費」，那一列會變成不是費用、還被當成第一次見到的店。
  // 沒寫「提前」、也不是晚繳造成的其他違約金沒量過，照違約金算（待辦 FIN-107）。
  if (/提前/.test(s) && /違約金/.test(s)) return 'other';
  for (const k of FEE_KINDS) if (k.re.test(s)) return k.kind;
  return null;
}

/** @param {FeeKind} kind */
const kindMeta = (kind) => /** @type {(typeof FEE_KINDS)[number]} */ (FEE_KINDS.find(k => k.kind === kind));

// 說明、卡名、id 在帳本裡都可能是物件（經 API 存進去，或從改過的備份收進來）；{"toString":null} 這種值直接轉字串會拋錯，整塊就讀不到，
// 匯入也會在點名那一步整批失敗。所以本檔讀交易的文字一律先過 textOf（不是文字也不是數字，就當空字串）。
/** 帳單原文；讀不到才退回顯示名。 @param {any} t */
const feeText = (t) => origFromStmtRef(textOf(t.stmtRef)) || textOf(t.note);

/**
 * 一筆交易是不是帳單費用（只看卡片帳本；簽帳金融卡明細只認另記的國外交易服務費）。
 * @param {any} t
 * @returns {FeeKind|null}
 */
export function txFeeKind(t) {
  if (!isCardTx(t)) return null;
  const text = feeText(t);
  // 帶 bankBatch＝銀行對帳單連帶記的簽帳金融卡明細：只認程式從「國外交易服務費」那一欄另記的那一筆，
  // 其餘（一般刷卡消費）一律不是費用（Fable 裁示 https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7749657183）。
  // 為什麼不照字樣：主筆是整筆消費，店名帶到「違約金」「年費」這類字時，下面的字樣會把整筆消費當成費用、還標紅講
  // 「準時繳清就不會有」——簽帳金融卡直接扣帳戶，沒有準時繳清這回事。為什麼不能只對服務費那一筆照字樣：那一筆的原文是
  // 「〈店名〉 國外交易服務費」，店名的字會先被前面幾類攔走，帶「免年費」時還會整筆不被點名。為什麼不能一律不算：
  // 那是銀行從卡收走的錢，跟著所屬消費歸類、分類裡看不出來，正是這個功能要點名的；排除掉，卡片頁會寫「沒有被收」。
  // 這一條建立在「帶 bankBatch 的主筆都是對得上帳戶刷卡消費／刷卡退貨的消費列」上（bank-import.js 的配對）；
  // 別的來源也蓋這個記號時要回來重看。不看金額正負：退回的服務費照樣歸國外手續費、把合計抵掉。
  if (t.bankBatch) return isServiceFee(text) ? 'foreign' : null;
  return feeKindOf(text, t.amount);
}

/**
 * 給畫面用的一筆費用。
 * @param {any} t @param {FeeKind} kind
 */
function feeItem(t, kind) {
  const m = kindMeta(kind);
  return {
    id: textOf(t.id),
    date: textOf(t.date),
    card: textOf(t.account),
    name: textOf(t.note) || feeText(t) || m.label,
    kind, kindLabel: m.label, avoidable: m.avoidable,
    amount: Number(t.amount) || 0,
  };
}

/** 同一年同月同日往前推一年（2/29 → 前一年 2/28）。 @param {string} ymd */
function oneYearBefore(ymd) {
  const [y, mo, d] = ymd.split('-').map(Number);
  const last = new Date(y - 1, mo, 0).getDate();
  return `${y - 1}-${String(mo).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/**
 * 卡片頁的費用點名：最近 12 個月（today 往前一年、不含那一天）卡片帳本裡的費用。
 * 退回的費用（負數）照實抵掉——合計是「實際被收走多少」。
 * @param {any[]} transactions
 * @param {string} today YYYY-MM-DD（本地日曆日）
 */
export function summarizeCardFees(transactions, today) {
  const since = oneYearBefore(today);
  /** @type {ReturnType<typeof feeItem>[]} */
  const items = [];
  for (const t of Array.isArray(transactions) ? transactions : []) {
    const kind = txFeeKind(t);
    if (!kind) continue;
    const date = textOf(t.date);
    if (!(date > since && date <= today)) continue;
    items.push(feeItem(t, kind));
  }
  items.sort((a, b) => b.date.localeCompare(a.date) || Math.abs(b.amount) - Math.abs(a.amount));
  const kinds = FEE_KINDS.map(k => {
    const mine = items.filter(i => i.kind === k.kind);
    return { kind: k.kind, label: k.label, avoidable: k.avoidable, count: mine.length, amount: sum(mine) };
  }).filter(k => k.count > 0);
  return {
    since, until: today,
    count: items.length,
    total: sum(items),
    avoidableTotal: sum(items.filter(i => i.avoidable)),
    kinds,
    items,
  };
}

/**
 * 匯入完成那一刻要點名的費用（剛寫進去的那幾筆）。
 * @param {any[]} written 這次寫入的交易
 */
export function feesInImport(written) {
  const items = [];
  for (const t of Array.isArray(written) ? written : []) {
    const kind = txFeeKind(t);
    if (kind) items.push(feeItem(t, kind));
  }
  return items;
}

/** 金額加總（整數元以下四捨五入到分，避免 0.1+0.2）。 @param {{amount:number}[]} list */
function sum(list) {
  return Math.round(list.reduce((s, i) => s + i.amount, 0) * 100) / 100;
}
