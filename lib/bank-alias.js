// @ts-check
// 機構名正規化（Stage 4，William 2026-08-20 排定「機構名別名對照表：台新／台新銀行／TAISHIN → 同一代碼」；純模組、零 IO）。
//
// 為什麼需要：內建範本寫「台新」、AI 路線照帳單抬頭抄（「台新國際商業銀行」「台新銀行」「Taishin Bank」）。機構名進了
// 去重鍵 `bank2|機構|…`、帳戶的開戶機構戳 `account.bank`、定存身分鍵 `cdKey` 的機構段、疑似重複的索引鍵。
// 寫法不一致的後果各自不同、都會說謊：
//   ・去重鍵不同 ⇒ 同一份帳單換一條路線重匯＝認不出重複＝**現金流翻倍**；
//   ・機構戳不同 ⇒ matchAccount 把同一顆帳戶當成「他行」而拒配 ⇒ **裂戶**（第二顆「台新 8791」）；
//   ・cdKey 機構段不同 ⇒ 每期多建一戶定存、到期歸零找不到它；
//   ・台新走 AI 路線時抄成「台新銀行」⇒ 去重鍵走 `bank2|` 新格式、與內建範本的 `bank|` 祖父格式**對不上**。
// 解法＝所有路線在入口把機構名壓成同一個短名（`canonicalBank`），既有資料靠**比對時兩邊都正規化**
// 認親（祖父條款：存好的去重鍵與機構戳一個位元組不改）。
//
// 共用品牌不代表同一法人，不能通用地剝銀行後綴或猜英文別名（#499 的兩兩不同考題）。
// 台新的祖父鍵必須壓回「台新」；合庫僅將核准的「合作金庫」「合作金庫銀行」合併，
// 以免同一帳戶因這兩種寫法而裂戶。其他機構維持去公司型態字與字元正規化的原形。
// 疑似重複提醒的寬鬆尺不作身分判定；新增銀行別名須另裁範圍。

/** 公司型態字：從不帶身分，一律剝（「台新國際商業銀行股份有限公司」「Taishin Bank Co., Ltd.」）。 */
const COMPANY_SUFFIXES = ['股份有限公司', '有限公司'];
const COMPANY_SUFFIX_EN = /(?:^|[\s,])+(co\.?,?\s*ltd\.?|ltd\.?|limited|inc\.?|corp\.?|corporation)\s*$/i;   // 前面要有空白或逗號＝整個詞才剝（「Vinc」「Bancorp」的尾巴不是公司字）
/** 銀行字樣——**只用來認台新**：剝完剛好等於台新的身分鍵才採用，其他機構不剝（剝了會撞）。 */
const BANK_SUFFIXES = ['國際商業銀行', '商業銀行', '商銀', '銀行'];
const BANK_SUFFIX_EN = /\s+(international\s+)?(commercial\s+)?bank$/i;

/** 台新的身分鍵（剝完公司字與銀行字樣後的比對形：小寫、去空白與標點）。只有這幾把。 */
const TAISHIN_KEYS = new Set(['台新', 'taishin', 'richart']);
const TAISHIN = '台新';

/** 去掉分段符（去重鍵用 `|` 分段，同 bankRefBase／normalizeAiBank）、NFKC、壓空白、臺→台。 @param {string} raw */
function baseForm(raw) {
  return String(raw || '').normalize('NFKC').replace(/\|/g, '').replace(/\s+/g, ' ').trim().replace(/臺/g, '台');
}
/** 比對形：去空白與常見標點（含英文縮寫裡的點）、小寫。 @param {string} s */
function lookupKey(s) { return s.replace(/[\s,，、.()（）\-_/／]/g, '').toLowerCase(); }
/** 純拉丁字母名摺疊成大寫當比對形（同一家的「HSBC」「hsbc」不可被當兩家）。 @param {string} s */
function foldLatin(s) { return /^[A-Za-z0-9 .&'-]+$/.test(s) ? s.toUpperCase() : s; }

/** 剝公司型態字（中英、重複到剝不動）。 @param {string} s */
function stripCompany(s) {
  let out = s;
  for (let again = true; again;) {
    again = false;
    for (const suf of COMPANY_SUFFIXES) if (out.endsWith(suf)) { out = out.slice(0, -suf.length).trim(); again = true; break; }
    if (!again) { const t = out.replace(COMPANY_SUFFIX_EN, '').trim(); if (t && t !== out) { out = t; again = true; } }
  }
  return out || s;
}

/** 剝一層銀行字樣；剝不動回原字串。 @param {string} s */
function stripBankOnce(s) {
  for (const suf of BANK_SUFFIXES) if (s.endsWith(suf)) return s.slice(0, -suf.length).trim();
  return s.replace(BANK_SUFFIX_EN, '').trim();
}

/**
 * 機構名 → 正規短名。空輸入回 ''（呼叫端自己決定缺席語意，這裡不補預設）。
 * ①基本形 ②剝公司型態字 ③合庫兩個核准名稱用「合作金庫」 ④逐層剝銀行字樣只認台新；其餘回②的形
 * （純拉丁字母名摺疊成大寫）。所以「台新證券」→「台新證券」（證券不是銀行字樣）、「玉山商業銀行」→「玉山商業銀行」
 * （不剝：玉山不是台新）、「銀行」→「銀行」（它不是任何一家，但也不可回空讓呼叫端以為缺席）。
 * @param {string} raw @returns {string}
 */
export function canonicalBank(raw) {
  const base = baseForm(raw);
  if (!base || base.length > 100) return base;   // 沒有這麼長的銀行名。改過的備份放得進來，下面一層一層剝的時間是字數的平方，總覽又每一筆都算（own-transfers.js）
  const legal = stripCompany(base);
  if (legal === '合作金庫' || legal === '合作金庫銀行') return '合作金庫';
  let core = legal;
  for (;;) {
    if (TAISHIN_KEYS.has(lookupKey(core))) return TAISHIN;
    const next = stripBankOnce(core);
    if (next === core || !next) break;
    core = next;
  }
  return foldLatin(legal);
}

/** 兩個機構名是不是同一家（兩邊都正規化後相等）。空字串與任何名字都**不**同家——缺席的語意由呼叫端決定。
 * @param {string} a @param {string} b */
export function sameBank(a, b) {
  const ca = canonicalBank(a), cb = canonicalBank(b);
  return ca !== '' && ca === cb;
}

/** 去重鍵的**比對形**（祖父條款的核心）：存好的去重鍵一個位元組不改，比對時把機構段壓成正規短名——
 * 正規短名是台新就改寫成 `bank|` 舊格式（內建範本一直都這樣拼），否則 `bank2|正規短名|…`。
 * 只在 `existing` 集合的建立端過一次；舊格式 `bank|…` 與不認得的形狀原樣回。
 * @param {string} ref */
export function canonRef(ref) {
  const s = String(ref || '');
  if (!s.startsWith('bank2|')) return s;
  const i = s.indexOf('|', 6);
  if (i < 0) return s;
  const inst = canonicalBank(s.slice(6, i));
  const rest = s.slice(i + 1);
  // 台新改寫成 `bank|` 只在帳號段**真的是遮罩帳號**（含星號）時做：`bank|純末碼|…` 是更早的末碼祖父鍵
  // （bankRefLegacy）的命名空間，`bank2|台新|3301|…` 這種帳號段沒星號的列改寫過去會冒充它、把同末碼不同前綴的
  // 真交易吞成重複（Codex #499 r1#2）。內建範本的台新列帳號段一律帶星號（含沒遮罩時自己補的 `x****末碼`）；
  // AI 路線「帳單本來就沒遮」的台新完整帳號由 bankRefBase 寫成 `bank2|台新|完整號|…`，這裡**不改寫**（沒星號）＝
  // 來源可判（`bank|純數字|…` 永遠是祖父末碼鍵）。
  // ⚠️ 這裡只管鍵的改寫形；匯入端另外會拿 bankRefLegacy（純末碼祖父鍵）去查舊列，那一查對完整號帳單照樣做——
  // 取捨寫在契約「帳號遮罩的判準」(d)。
  const j = rest.indexOf('|');
  const acct = j < 0 ? rest : rest.slice(0, j);
  return (inst === TAISHIN && /[*＊]/.test(acct)) ? `bank|${rest}` : `bank2|${inst}|${rest}`;
}

/** 定存身分鍵 `機構|末碼|幣別|起迄日|金額|#序` 的**比對形**：只把第一段（機構）壓成正規短名，其餘原樣。
 * 與 canonRef 同一個祖父條款：存好的 cdKey 不改，比對時兩邊都過這裡。 @param {string} key */
export function canonCdKey(key) {
  const s = String(key || '');
  const i = s.indexOf('|');
  if (i < 0) return s;
  return `${canonicalBank(s.slice(0, i)) || s.slice(0, i)}|${s.slice(i + 1)}`;
}

/** **疑似重複提醒**用的寬鬆比對鍵（只給 bank-import.js 的 similarTxIndex／similarKey；**不碰身分**）：
 * 先過 canonicalBank，再套機構維度之前那把既有的啟發式（去公司型態字、剝結尾的「（國際）（商業）銀行」、小寫）——
 * 「台中銀行」「台中商業銀行」在這裡算同一家，在身分那把尺上仍是兩個短名。提醒猜錯的代價只是多問使用者一句
 * （預設勾跳過、可取消），不動錢；身分猜錯的代價是蓋餘額、吞交易。兩把尺刻意不同。 @param {string} bank */
export function looseBankKey(bank) {
  return canonicalBank(bank).toLowerCase()
    .replace(/股份有限公司|有限公司/g, '')
    .replace(/(國際)?(商業)?銀行$/, '')
    .trim();
}

// ---------- 從存好的銀行交易讀回帳單印的字 ----------
// 放在這裡：匯入服務與 lib/own-transfers.js 都要用，後者零 IO，不能匯入會讀資料庫的檔。

/** 從備註抓出「對方遮罩帳號」全碼（含前綴，如 288810****3047、806-00204127****1206）當穩定身分。 @param {string} note */
export function counterpartyAcct(note) {
  const m = String(note || '').match(/\d[\d-]*\*{2,}\d+/);
  return m ? m[0] : '';
}

/** 銀行收支學習鑰匙。有對方帳號＝摘要｜#帳號（最穩）；無帳號＝摘要｜備註描述文字（去掉帳號殘跡）；
 * 兩者皆無（光禿摘要如「轉帳存入」）＝空字串（太籠統、不學，避免亂套用）。 @param {string} summary @param {string} note */
export function bankKeyOf(summary, note) {
  const s = String(summary || '').replace(/\s+/g, ' ').trim();
  const acct = counterpartyAcct(note);
  if (acct) return `${s}|#${acct}`;
  const desc = String(note || '').replace(/\d[\d-]*\*{2,}\d+/g, '').replace(/\s+/g, ' ').trim();
  return desc ? `${s}|${desc}` : '';
}

/** 這筆銀行交易的**帳單原文**（摘要／備註）＋機構。兩條來源、優先序固定：
 * ①**存下來的原文欄**（`bankSummary`/`bankNote`＝保存解析結果；部分解析路徑會整理空白）；
 * ②沒有那兩欄（兩欄留底之前匯入的列）⇒ 從去重鍵 `bankRef` 反解。②是**反解、不是原文**，兩種寫法會還原錯：
 *   ・**摘要**自己含 `|` ⇒ 切點錯位：摘要只取到第一個 `|` 之前，剩下的整段被歸給備註。
 *   ・**備註**以 `#數字` 結尾 ⇒ 被當成批內出現序剝掉。（備註**中間**含 `|` 反而沒事：摘要之後的段落會整段接回來。）
 *   這兩種就是要另存兩欄的理由（考題＝test/bank-raw-text.test.js 題名含「摘要自己含」與「#數字」那幾題）。
 * ⚠️ **舊資料不回填**（使用者定）：原文只有帳單知道，回填等於拿反解結果冒充原文，比誠實反解更糟。
 * 機構**一律讀 bankRef**（`bank2|機構|…`＝第 2 段；舊格式 `bank|…` 只出自台新匯入）＝兩條路同一套判準。
 * @param {any} t @returns {{summary:string, note:string, bank:string, ok:boolean}} ok=false＝兩條路都拿不到 */
export function bankRawText(t) {
  const parts = String(t.bankRef || '').split('|');
  const isB2 = parts[0] === 'bank2';
  const bank = isB2 ? canonicalBank(String(parts[1] || '')) : '台新';   // 機構段過正規短名（Stage 4）：舊列抄成「台新銀行」的，顯示層（812- 前綴、轉入到）才跟新列一致
  // 「有原文」＝**兩欄都在、都是字串**。為什麼這樣定：
  //   ・空字串算「在」：備註欄空白是常態，用 truthy 判會把「摘要有、備註空」整筆丟回②（考題：題名含「備註空白」）。
  //   ・`null` 不算「在」：`FIELD_SCHEMA` 的 'str' 全站接受 null＝清空語意，外部備份／手改可能帶 null 進來；
  //     這裡當成沒有原文而退回②反解——**退化、不編造**（②本來就是沒原文欄的列走的路）。不為兩個留底欄改
  //     動全站 'str' 語意（考題：題名含「原文欄是 null」）。
  //   ・**只剩一欄**也不算：半份不是原文（匯入端永遠兩欄一起寫，缺一欄＝外部改壞），退回②比拿半份充數誠實
  //     （考題：題名含「只剩一欄」）。
  if (typeof t.bankSummary === 'string' && typeof t.bankNote === 'string') {
    return { summary: t.bankSummary, note: t.bankNote, bank, ok: true };
  }
  if ((parts[0] === 'bank' && parts.length >= 8) || (isB2 && parts.length >= 9)) {
    const note = parts.slice(isB2 ? 8 : 7).join('|').replace(/#\d+$/, '');   // note 可能含 '|'：摘要後全取回；末尾 #N＝出現序，非原文
    return { summary: parts[isB2 ? 7 : 6], note, bank, ok: true };
  }
  return { summary: '', note: '', bank, ok: false };
}

/** 從 bankRef（台新 `bank|遮罩帳號|日期|方向|金額|…`；他行 `bank2|機構|遮罩帳號|日期|方向|…`——P1a 雙格式，
 * 見 services/bank-import.js 的 bankRefBase；尾可能綴 `#N`）取原始金流方向；取不到回 null。bankRef 是匯入當下寫死的去重鍵、
 * **不隨使用者改分類而變**＝比 type/子類可靠（帳號/日期不含 `|`，方向依格式固定在第 4／第 5 段）。 @param {any} ref */
export function bankDirFromRef(ref) {
  const parts = String(ref || '').split('|');
  const d = parts[0] === 'bank2' ? parts[4] : parts[3];
  return (d === 'in' || d === 'out') ? d : null;
}
