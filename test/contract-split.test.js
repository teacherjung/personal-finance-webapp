// @ts-check
// 領域契約拆分的護欄考題（2026-08-02，D4c／2c 收官；r3 依 Codex #384 r2 改成 manifest 精確比對）。
//
// ## 為什麼需要它
//
// `docs/contracts/` 的拆分做過三次，**一直沒有任何機械檢查**。
// 實測：拆分省下的篇幅兩天之內被吃回去大半——同步點索引（現於 docs/sync-index.md）的「一行索引」會慢慢長胖，
// 長到跟原本的整條規則一樣長，拆分就等於沒發生（更糟：同一條規則變成兩份，會各自漂）。
//
// ## r1／r2 連兩輪被打穿，根因是同一個
//
// **我一直在「從文字推導清單」。** 推導永遠不完整，而且被推導的那份文字**自己可以改**：
//   r1：所有斷言「從索引出發」⇒ 讓某列不再是索引，它就從受測集合消失
//   r2：改成雙向，但「是不是一條規則」仍靠文字特徵（有沒有 `**記得同步這裡**：`）
//       ⇒ **marker 與索引一起刪掉，正反兩邊同時消失，四題全綠**（Codex 實測）
//       路由那題只認 `export function`，漏 `export const`／export list／API 路徑；
//       比對還用 basename 子字串，`lib/store-rules.js` 可以冒充 `lib/services/store-rules.js`
//
// ## r3：改成**宣告**，不再推導
//
// 下面的 `MANIFEST` 是**手寫的真相**：每份契約有哪些規則、哪些責任檔。判準全部改成**精確集合相等**：
//   ・契約檔裡的標題集合 **==** `rules ∪ exempt`（多一個少一個都紅——刪 marker 沒有用）
//   ・`rules` 與 docs/sync-index.md 索引列 **雙向一一對應**（拆掉索引＝紅；索引指到不存在的規則＝紅）
//   ・README 領域小節的檔案集合 **==** `files`（精確路徑，不接受 basename 子字串）
//   ・契約內文提到的 repo 路徑 **⊆** `files`（新提到一個檔就強迫更新 manifest）
//
// 代價說清楚：manifest 是一份要手動維護的副本。但它的**每一種走樣都會紅**，
// 而且更新它是刻意的動作——這正是我們要的審批點。
// 相對地，「從文字推導」看起來不用維護，實際上是**永遠不知道自己漏了什麼**。
//
// ## 誠實劃界
//
// ⚠️ **這一段是全檔的總結，它不可以比下面各處的劃界說得更多**（Codex #384 r41 抓到我又犯一次）：
// 細部劃界都已降到「已知手法」，檔頭卻還寫著無條件的「擋得住」——**讀的人只會看到檔頭**。
//
// **完整保證**（判準與資料精確相等，沒有近似）：
//   ・拆掉索引列或 marker、索引與 manifest 對不上、領域小節漏檔或用短檔名冒充
//   ・契約標題的形式（層級／縮排／Setext／組合符／NFC／重複 anchor）
//   ・manifest／README 第一格／契約頁首三邊的領域名**精確相等**（README 的 `### <領域名>` 小節也整行精確相等）
//   ・**索引列整行＝契約算得出來的那一行**（#639 起）：第一格逐字等於該節的 `**改這裡**`，
//     第二格只有指路、label 是「契約：<領域名>・<節標題>」。索引因此不可能與契約說不同的話。
//     ⚠️ 它**不驗**契約內文本身對不對，也不驗那一行寫得好不好——只保證兩邊不會各說各話。
//   ・README 各領域小節與 `files` 都**一行一檔、依路徑排序、不重複**（2026-09-03 起）——動機是兩支 PR 同時加檔時落在不同行，
//     但**合併行為沒有考題**（相鄰插入點仍會衝突，README 已知邊界有寫）；這裡保證的只有結構——
//     「一行一檔」是**結構定義**：宣告＝行首那一個 repo 路徑 code span；檔案行與備註行的尾段只准由（…）／〔…〕群組組成；
//     小節每一行都要落在形狀白名單裡；登記區的 `###` 集合＝manifest domains、檔案形狀的行只准在合法小節（Codex #567 r1–r5 逐輪封口）。
//     ⚠️ 劃界：群組**裡**提到別的檔名（`app.js` 這類 basename）算說明、不算宣告、也不擋——README 逐字搬來的說明本來就會提到。
//
// **只擋得住「已知手法」**（是近似，不是渲染器保證）：
//   ・連結指不到、索引列掉出表格——`TABLE_BREAKERS` 是不完備列舉，
//     **不宣稱**「這一列一定渲染在 `<td>` 裡、一定可點」
//
// **完全擋不住**：①索引摘要寫得爛 ②`files` 該不該包含某個檔（那是人的判斷，
//   manifest 只保證它被明講；**它是下限，不是窮舉**——見 MANIFEST 上方）。
//
// ## #409 r6（2026-08-06）新增一道，只關掉「兩邊一起漏列」的其中一種
//
// 上面每一題比的都是「README 與 manifest **兩邊已宣告的集合**」，所以兩邊**同時**漏掉同一個檔案
// 是完全靜的——本支 PR 就是這樣漏了 `public/modules/form-options.js` 與
// `public/modules/html-escape.js`（八題全綠，Codex 該輪複審抓到）。
// 補的那一題（本檔最後一題）改用**import 關係**當機械線索：已宣告的正式程式 import 進來的本地 `.js`，
// 自己也必須被某份契約宣告，否則要明確登記進 `UNDECLARED_IMPORTED` 這份看得見的欠帳清單。
// ⚠️ 它擋得住的只有「**從已宣告的檔案切出新模組、兩邊都沒登記**」（也就是本支的漏法）；
// 沒有人 import 的新檔案（新考題、新文件）與「該歸哪個領域」仍然完全靠人。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/**
 * 讀契約／規則檔。
 *
 * ## ⚠️ 這裡**不剖析 Markdown**，改成「這些檔案不准出現會藏東西的語法」
 *
 * 前五輪我一直在實作 CommonMark 的 fenced code block 文法：
 * r7 只剝 ``` 不剝 ~~~ ／ r8 忘了 fence 前可以有 1–3 個空格 ／
 * r9 四個記號開三個收 ／ r10 `trim()` 連 NBSP 都吃掉 ／ r11 U+2028 與容器 fence ／
 * r12 四格縮排、巢狀容器、HTML block 與 fence 交錯……
 * 而 Codex r12 的結論是**這條路要嘛寫一個真正的 Markdown parser，要嘛不要走**。
 *
 * 然後我去數了一下：**這五個檔案裡，code fence 是 0 行、HTML 註解是 0 個。**
 * 我實作了五輪文法，守的是**這裡根本不存在的東西**。
 *
 * ⇒ **關門**：契約與規則檔**不准**出現 code fence 或 HTML 註解。
 * 這一刀同時解決兩個方向——沒有 fence 就藏不了標題（假綠消失），
 * 也沒有「合法的 fence 被誤判」（誤紅消失）。判準一行講得完、直接看字串，沒有需要剖析的東西。
 *
 * 代價寫清楚：這些檔案裡**放不了 fenced code 與 raw HTML**（**四格縮排的程式碼區塊也不行**——見下方 `assertHeadingForm()`：契約檔一律禁止縮排）。它們是規則文件，
 * 現在用的是行內反引號（`像這樣`），完全不受影響；真要放範例，放進 `docs/` 其他檔案再連過來。
 * @param {string} p
 */
/**
 * 剝掉 **container block 前綴**（引用 `>`、清單 `-`／`*`／`+`／`1.`），可以巢狀重複。
 *
 * ⚠️ **只看行首是同一條錯鏈的下一環**（Codex #384 r16）：
 * `> #### 月度回顧總覽卡` 在 CommonMark 裡是**真的標題**，一樣會搶走裸 anchor；
 * `> ```` 與 `> <div>` 同理繞過 fence／raw HTML 的禁令。
 * 而三份契約檔現在第 3–5 行**本來就在用 blockquote**——這不是刻意構造。
 * ⇒ 所有「這一行是不是危險語法」的判斷，一律先剝容器前綴再判。
 * @param {string} line
 */
function stripContainers(line) {
  let s = line;
  let prev;
  do {
    prev = s;
    // ⚠️ `>` 後面的空白可有可無（CommonMark 如此），但**清單記號後面一定要有空白**
    //    （Codex #384 r18 Medium）：`-## 文字`／`1.## 文字`／`**## 粗體**` 在 GitHub 上
    //    都只是普通段落，原本的 `[ \t]?` 會把它們剝成標題而**誤紅**。
    s = s.replace(/^ {0,3}(?:>[ \t]?|(?:[-*+]|\d{1,9}[.)])[ \t])/u, '');
  } while (s !== prev);
  return s;
}

function read(p) {
  const raw = readFileSync(join(ROOT, p), 'utf8').replace(/\r\n?/g, '\n');
  const fence = raw.split('\n').findIndex((l) => /^\s*(?:```|~~~)/.test(stripContainers(l)));
  assert.equal(fence, -1,
    `${p}:${fence + 1} 出現 code fence。\n`
    + '⚠️ 契約與規則檔**不准**用 code fence——沒關的 fence 會把後面整份文件吞成程式碼\n'
    + '   （標題與 anchor 全部消失），而要正確判斷它有沒有關，等於要實作半個 Markdown 剖析器\n'
    + '   （2026-08-03 實際走了五輪才認清）。行內的 `反引號` 不受限制；\n'
    + '   整段程式碼範例請放到 docs/ 其他檔案再連過來。');
  // ⚠️ **raw HTML block 也會吞掉標題**（Codex #384 r13）：`<pre>` `<div>` `<script>` `<table>`
  //    `<![CDATA[` `<? ?>` …CommonMark 有六類入口，把一整節包起來，GitHub 就不產生那個標題。
  //    Codex 給的完整性宣告：**「不改 `##` 那一行、只靠前後文吞掉它」的手段，就是 fence 與 raw HTML**。
  //    當時那五個檔案量到**行首 HTML 是 0 行** ⇒ 一起關門，不要再逐類補。
  //    ⚠️ 這裡判的是**行首**。契約檔另有更嚴的一刀（連行「中」的 `<` 都不准，見 assertHeadingForm）——
  //    RULE_DOCUMENTS 裡的共同入口與搬出文件刻意不吃那一刀：原 AGENTS.md 合法地在行中寫 `<路徑>`／`<N>` 這種角括號佔位（切換日前還寫著結論標頭
  //    `🤖 <角色>｜來源：…` 的格式範例，那個範例現在住 templates/verdict-header.md），
  //    當時 AGENTS.md 的 anchor 零消費者、索引列是考題直接讀原始文字；本次沿用該界線到搬出文件，不宣稱所有新路標都沒有 anchor 消費者。
  //    （r21 我把嚴格版裝在這裡，當場擋掉 #385 那段範例——兩支各自全綠、試合併才紅。
  //      跟 r15 同一個錯：**門裝到不承重的地方，就只剩下誤擋**。）
  const html = raw.split('\n').findIndex((l) => /^\s*</.test(stripContainers(l)));
  // ⚠️ **同步點路由表本身承重（現於 docs/sync-index.md）**（Codex #384 r23 High③）：
  //    它的標題 anchor 沒有消費者，但那張表就是索引本身。Codex 在表前後加了行「中」的
  //    `<details>`，GitHub 把整張表收進預設摺疊區——**人看不到、而考題照讀 raw 行，7/7 全綠**。
  //
  //    ⚠️ **這裡刻意不剝 code span**（Codex #384 r25 的反例）：跳脫的反引號 `` \` ``
  //    不構成 code span，但任何「先剝 code span 再判斷」的前處理都會被它騙過去——
  //    r24 的版本就是這樣讓 `<details>` 溜進去的。所以判準直接看原始文字。
  //
  //    代價：共同入口與搬出文件只擋**會把內容藏起來**的那兩個行中元素，不是通用的 raw HTML 禁令。
  //    理由是它合法地用角括號當佔位（`<編號>`、`<N>`、`<受審commit>`），
  //    也曾引用外部語法（XBRL／IB Flex／Notion 的標籤，切換日前的舊文），把那些改掉是失真。**這條界線寫在這裡，不要以為它擋得更多。**
  const hider = raw.split('\n').findIndex((l) => /<\/?(?:details|summary)\b/iu.test(l));
  assert.equal(hider, -1,
    `${p}:${hider + 1} 出現 \`<details>\` 或 \`<summary>\`。\n`
    + '⚠️ 它們會把包住的內容（包括同步點路由表）摺成預設收合——**人看不到，而考題照讀原始文字**。\n'
    + '   規則書不可以有「預設看不見」的區塊。要收合請改成連到另一份文件。\n'
    + '   （這道檢查刻意不管反引號：跳脫的反引號不構成 code span，任何前處理都會被它騙過。）');
  assert.equal(html, -1,
    `${p}:${html + 1} 出現行首 raw HTML。\n`
    + '⚠️ `<pre>`／`<div>` 這類 block 會把包住的內容整段吞掉，而畫面上看不出來。要排版請用 Markdown。');
  assert.ok(!raw.includes('<!--') && !raw.includes('-->'),
    `${p} 出現 HTML 註解。\n`
    + '⚠️ 同上：註解會讓內容在畫面上消失而考題看不見，而「有沒有閉合」同樣要剖析器才能算準。\n'
    + '   要記東西就直接寫在文件裡——**看不見的註記本來就不該存在於規則書**。');
  return raw;
}

/**
 * **標題只准一種寫法**（Codex #384 r14）。
 *
 * anchor 是 GitHub 依**每一個標題**產生的，而我原本只掃 `##` 與 `###`。
 * Codex 在正式的 `## 月度回顧總覽卡` 前面加一個**同名 `####`**（另試 Setext 標題）：
 * 七題全綠，但 GitHub 把裸 anchor 給了先出現的 `####`，正式那節變成 `…-1`
 * ⇒ **同步點索引連結默默指到錯的一節**，畫面上完全看不出來。
 *
 * 這是同一個錯的第八次：我又在列舉（「標題就是 `##` 和 `###`」）。
 * CommonMark 的標題其實只有兩種（ATX `#`×1–6、Setext 底線），列舉是封閉的——
 * 但要正確對齊 GitHub 的 anchor 演算法，還得處理縮排、tab、收尾井字號、重複序號…
 * ⇒ **關門**：第 1 行一個 `# `，其餘一律行首 `## ` 或 `### `，其他標題形式一概拒絕。
 *
 * ## 這道門只裝在**契約檔**上，不裝在 AGENTS.md
 *
 * 因為承重的只有契約檔的 anchor：docs/sync-index.md 的每一條契約索引都連進契約檔的某一節，
 * 而**指進 AGENTS.md 某一節的連結是 0 條**——它的標題被誰搶走 anchor 都不會有人踩到。
 * 我 r15 原本連 AGENTS.md 一起關，結果當場誤擋了 #385 裡一個完全正當的 `#### 兩條規則`
 * （兩支 PR 各自全綠、合起來才紅）。**護欄裝在不承重的地方，就只剩下誤擋。**
 *
 * 代價說清楚：**契約檔**只能用兩層標題，而且不能用 Setext。
 * 它們現在本來就是這樣（H1×1＋H2／H3，零縮排、零 Setext）⇒ **這道門零改寫**。
 * ⚠️ 七個以上 `#` 開頭的行**會通過**（`####### 文字`）。那是對的：CommonMark 本來就不把它
 * 當標題，GitHub 也不會給它 anchor。（這裡原本寫「照樣拒絕」，與實作不符——Codex #384 r41。）
 * @param {string} p @param {string} raw
 */
function assertHeadingForm(p, raw) {
  const lines = raw.split('\n');
  // ⚠️ **不需要縮排就能藏東西的三族**（Codex #384 r20 High②）：
  //    ①link/footnote reference definition：`[x]: # (一大段隱形文字)`、`[^n]: 隱形文字`
  //      ⚠️ **兩種不一樣**（r3 #2、r4 #3 兩次點名，兩次都拿 GitHub API 實測）：
  //      link definition（`[x]: …`）GitHub **一個字都不顯示**；
  //      **footnote definition（`[^n]: …`）在被引用時會渲染出一個可見的註腳區**——那時它不是隱形的。
  //      ⚠️ **條件是「被引用」**（r5 #2 量到）：`有註腳[^n]` ＋ `[^n]: 可見註腳` ⇒ 有註腳區；
  //      **只有定義、沒有人引用** ⇒ 輸出是空的。所以這一族的正確說法是
  //      「**可能**藏進畫面看不到的東西」，不是「一定看得到」也不是「一定看不到」。
  //      這裡**統一禁用**，理由是「**可能**藏進畫面看不到的東西」，不是「一定看不到」。
  //      ⚠️ 原本的理由是「灌大內文、讓『索引摘要必須比內文短』那道比例檢查失效」——
  //      **那道比例門已於 #639 刪除**（索引改成整行由契約產出）。這一族現在擋的是
  //      **契約自己被塞進畫面看不見的東西**（隱形文字、假 anchor、零寬字元），
  //      那仍然是「契約說的跟畫面顯示的不一樣」。
  //    ②行**中**的 raw HTML：`可見文字 <a id="假anchor"></a><details>藏起來</details>`
  //      ——原本只擋行首 `<`。
  //    ③零寬與方向控制字元：畫面上不存在，原始碼卻有。
  //    三族的共同點是「**原始碼寫的跟畫面顯示的不一樣**」⇒ 一律禁止。
  //    ⚠️ 不要寫成「原始碼有、畫面沒有」——那對 footnote definition 不成立（它有畫面）。
  //    ⚠️ #639 前的理由是「長度算得到、會撐大比例門的分母」——**那道門已刪**；
  //    現在的理由是**契約說的跟畫面顯示的不一樣**（也讓表外副本題的逐字比對兩邊不是同一種文字）。
  //    ⚠️ 要剝容器（r23 High①）：`> [guard-padding]: # (…)` 的行首是 `>`，原本的行首判斷看不到。
  const refDef = lines.findIndex((l) => /^\[[^\]]+\]:/u.test(stripContainers(l)));
  assert.equal(refDef, -1,
    `${p}:${refDef + 1} 出現 link／footnote reference definition。\n`
    + '⚠️ 它**可能**在 GitHub 上完全不顯示：link definition 不顯示；註腳定義**被引用時**會渲染出註腳區、\n'
    + '   **沒被引用就不顯示**（#639 掃描與 r5 兩次實測）。所以這裡**統一禁用**：\n'
    + '   契約不可以「寫了一堆、畫面上不是那樣」。\n'
    + '   契約檔請直接寫行內連結。');
  // ⚠️ HTML entity 也算「畫面看不見、長度算得到」（Codex #384 r37）：
  //    `&ZeroWidthSpace;` 在原始碼是 18 個字元、在畫面上是 0 個 ⇒ 同一族「原始碼有、畫面沒有」。
  const entity = raw.split('\n').findIndex((l) => /&(?:[a-zA-Z][0-9a-zA-Z]{1,30}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});/u.test(l));
  assert.equal(entity, -1,
    `${p}:${entity + 1} 出現 HTML entity。\n`
    + '⚠️ 它在原始碼佔位、在畫面上可能什麼都不是——契約說的跟畫面顯示的不一樣。直接寫字元本身。');
  const invisible = raw.split('\n').findIndex((l) => /[\u200b-\u200f\u2028\u2029\ufeff\u00ad]/u.test(l));
  assert.equal(invisible, -1,
    `${p}:${invisible + 1} 出現零寬／不可見字元。\n`
    + '⚠️ 畫面上不存在、原始碼裡卻有——契約可以藏東西，而且沒有人看得出來。');
  // ⚠️ **契約檔一個 `<` 都不准**（Codex #384 r25 給了具體反例之後的收束）。
  //
  //    r24 我用「正確的 GFM code span 判準」放行反引號裡的 `<`，並宣稱誤差方向是「寧可誤紅」。
  //    **那個宣稱是錯的，Codex 用兩個反例證明了誤放**：
  //      ①開三個反引號、關兩個 ⇒ 正規式會回溯，把前兩個當開頭、第三個當內容，整段 HTML 被剝掉
  //      ②**跳脫的反引號** `` \` `` ⇒ GFM 根本不算 code span，GitHub 建立真的 `<details>`。
  //        它把這個放在 AGENTS 同步點表前後，**整張表被摺起來，而護欄 7/7 全綠**。
  //
  //    我原本不想全面禁止，理由是 `sub-charge-<id>` 是全 repo 一致的慣例、只改契約檔會製造兩種寫法。
  //    ⇒ 解法不是保留漏洞，是**把慣例一起換掉**：全 repo 的 `<xxx>` 佔位符統一成 `{xxx}`
  //      （23 處，純註解／JSDoc／測試訊息／文件，逐字元驗過只有括號種類變動）。
  //    **這是第九次得到同一個結論：不要自己實作 Markdown 文法的一部分。**
  const anyLt = lines.findIndex((l) => l.includes('<'));
  assert.equal(anyLt, -1,
    `${p}:${anyLt + 1} 出現 \`<\`。\n`
    + '⚠️ 契約檔**一個 `<` 都不准**（連行內反引號裡的也不行）——`<a id>` 會多長一個 anchor、\n'
    + '   `<details>` 會把整段摺起來，而「這個 `<` 在不在 code span 裡」需要真正的 GFM parser 才判得準\n'
    + '   （跳脫的反引號、開關長度不等，兩種都被實測繞過）。\n'
    + '   佔位符請用 `{id}` 這種寫法（全 repo 慣例）；要角括號請寫成文字。');
  // ⚠️ **第 1 行必須是 H1，這要無條件斷言**（Codex #384 r16）：
  //    原本只寫「是標題就必須合規」，於是把第 1 行的 `# ` 刪掉會讓它變成普通文字
  //    ⇒ `atxish` 是 false ⇒ 整條判斷跳過 ⇒ **七題全綠**。
  //    「不合規」與「根本不存在」是兩件事，兩件都要擋。
  assert.ok(/^# \S/u.test(lines[0]) && !/[ \t]#+[ \t]*$/u.test(lines[0]),
    `${p}:1 不是合規的 H1 標題：${JSON.stringify(lines[0])}\n`
    + '⚠️ 契約檔的第 1 行必須是 `# 檔名標題`，而且**不可以有收尾井字號**（`# 標題 #`）。\n'
    + '   H1 消失 → 後面第一個 `##` 遞補成 outline 頂層；\n'
    + '   收尾井字號 → GitHub 算出的 anchor 是「標題」、這裡算的是「標題-」，兩邊對不上（Codex r18）。');
  lines.forEach((rawLine, i) => {
    // ⚠️ **契約檔不准有任何行首縮排**——這一刀關掉整個「容器續行」家族（Codex #384 r18 High①）。
    //
    //    r17 我用逐行剝容器前綴處理 `> ####`，Codex 立刻示範**續行**版本繞過去：
    //      - 外層
    //          > #### 月度回顧總覽卡        ← 四格縮排在清單裡，GitHub 渲染成真的 h4
    //    它同時涵蓋四格續行的 `####`／Tab 巢狀／清單內 Setext／`    > ```(fence)`／`    > <div>`。
    //    而 Codex 的判斷是對的：**這需要前文狀態，逐行剝字首分辨不了**——
    //    也就是又走回「要嘛寫一個真正的 Markdown parser，要嘛不要走」那條路（fence 那次走了五輪）。
    //
    //    然後我去數了：**這三份契約檔的縮排行是 0。** 又一次要去支撐不存在的東西。
    //    而上面每一種逃法**都需要縮排**（清單續行、巢狀容器、四格區塊都是靠縮排成立的）
    //    ⇒ 禁止縮排 ＝ 整個家族一次關完，而且判準一行講得完、直接看字串。
    //
    //    代價寫清楚：契約檔**不能用巢狀清單、不能用四格縮排的程式碼區塊**。
    //    （AGENTS.md 不受此限——它的 anchor 零消費者，見上面的範圍說明。）
    // ⚠️ 要看**剝掉容器之後**的縮排，不是原始行首（Codex #384 r20 High①）：
    //    `>     #### 標題` 的原始行首是 `>`，過得了「行首零縮排」，剝完才露出四格。
    assert.doesNotMatch(stripContainers(rawLine), /^[ \t]+\S/u,
      `${p}:${i + 1} 剝掉引用／清單記號之後仍有縮排：${JSON.stringify(rawLine)}\n`
      + '⚠️ 契約檔**不准縮排**。縮排會建立 container block 的續行，而續行裡的 `####`／`> ####`／\n'
      + '   fence／raw HTML 全都逃得過逐行檢查（要正確判斷得實作半個 Markdown 剖析器）。\n'
      + '   這三份檔案本來就是零縮排 ⇒ 一次關掉整個家族。巢狀清單請改寫成平的。');
    // ⚠️ 容器裡的標題**也是標題**（`> #### X` 渲染成真的 h4、一樣搶 anchor），
    //    但它**不是**合規寫法——所以偵測用剝過的、判合規用原始的。
    //    只剝完之後就當合規會留下新洞：`- ## 月度回顧總覽卡` 剝完長得跟正式標題一模一樣。
    const stripped = stripContainers(rawLine);
    const inContainer = stripped !== rawLine;
    const atxish = /^ {0,3}#{1,6}(?:[ \t]|#*[ \t]*$)/.test(stripped);
    const canonical = !inContainer && (i === 0
      ? /^# \S/.test(rawLine)
      : /^#{2,3} \S/.test(rawLine) && !/[ \t]#+[ \t]*$/.test(rawLine));
    assert.ok(!atxish || canonical,
      `${p}:${i + 1} 的標題不是允許的寫法：${JSON.stringify(rawLine)}\n`
      + '⚠️ 只准兩種：**第 1 行**一個 `# 標題`，其餘一律**行首**（不縮排、不在引用或清單裡）`## ` 或 `### `。\n'
      + '   被擋掉的都是會產生 anchor、卻不在考題掃描範圍裡的形式——\n'
      + '   `####`／縮排 1–3 格／`#` 後面接 tab／收尾井字號 `## 標題 ##`／第二個 `# `／\n'
      + '   以及容器裡的標題（`> #### X`、`- ## X`）。\n'
      + '   它們會**搶走**正式標題的 anchor（正式那節被改成 `…-1`），索引連結就指到別的地方。');
    // ⚠️ Setext 只能剝**引用**，不能剝清單記號——`---` 本身就由 `-` 組成，
    //    用剝清單的規則會把它整條吃光，這道檢查就永遠不會觸發（差點自己製造一個假綠）。
    const quoted = (/** @type {string} */ l) => l.replace(/^(?: {0,3}>[ \t]?)+/u, '');
    const under = quoted(rawLine);
    const prev = i > 0 ? quoted(lines[i - 1]).trim() : '';
    const setext = /^ {0,3}(?:=+|-+)[ \t]*$/.test(under) && prev !== '';
    assert.ok(!setext,
      `${p}:${i + 1} 出現 Setext 標題底線：${JSON.stringify(rawLine)}\n`
      + `⚠️ 上一行「${prev.slice(0, 30)}」會因此變成標題並取得 anchor，\n`
      + '   而畫面上它看起來只是一段文字加一條線。標題請一律寫成 `## `／`### `。');
  });
}

/**
 * 索引行的硬上限。
 * ⚠️ #639 之後索引整行由契約產出，所以這一條擋的不再是「有人把摘要寫太長」，
 *    而是「契約那一節的 `**改這裡**` 那一行寫太長」——要縮就去縮契約。
 */
const MAX_INDEX_LEN = 600;
/**
 * 把一段 Markdown 正規化成**畫面上看得到的文字**（回傳的是文字，不是字數）。
 *
 * ⚠️ **現在誰在用**：只有「表外副本題」（#639 起；`visibleLen()` 與比例門已刪）。
 *
 * ⚠️ 當初存在的理由（歷史）：拿原始碼長度當分母會被「正常維護」灌大（Codex #384 r35）——
 * 契約裡加一個 `[來源](https://…很長…)`，畫面只多兩個字，原始碼卻多幾十個字元，
 * 於是「摘要要比內文短 40%」這道門就被撐開，索引可以貼回整段可見內文。
 * ⇒ **對已支援的簡單形式**近似成：連結只算 label、圖片整個不算、強調記號與表格框不算。
 *   （緊接著這句就是它在哪些情形**不成立**——先講能力再講界線，兩句要一起讀。）
 * ⚠️ **誠實劃界（Codex #384 r37 逐條打掉我上一版的宣稱）**：
 *   ・**不是**「連結只算 label」——巢狀超過一層括號的目的地仍會有殘留被算成可見文字。
 *   ・**不是**「擋得住所有用不可見原始碼混進來的手法」——例如契約 body 裡的 HTML entity
 *     （`&ZeroWidthSpace;`）在這裡算成 18 個字，在畫面上是 0 個。
 *   ・**不是**「行內 code 只算內容」——`|_*~` 這些字元在 code 裡也會被一起刪掉。
 * 它能說的只有：**已知的幾種「原始碼有、畫面沒有」的東西會被剝掉**。要更準就得接真正的 Markdown 渲染器。
 * ⚠️ #639 之前這個「近似」承的是**比例門的分母**；那道門已刪，現在它承的是**表外副本題的比對基準**
 *   ——剝不乾淨的後果從「分母被撐大」變成「逐字比對的兩邊不是同一種文字」。
 * @param {string} md
 */
/** 「畫面看得到的字」正規化（#639 起只剩**表外副本題**在用；比例門與 `visibleLen()` 已刪）。 @param {string} md */
function visibleText(md) {
  return String(md)
    // ⚠️ 目的地可以含**平衡括號**（`…/report(section)?utm=…` 是正常網址，Codex #384 r37）：
    //    只吃到第一個 `)` 的話，後面的查詢參數會被當成可見文字（當年是撐大分母；
    //    現在是讓表外副本題把網址參數當成契約內文的一部分去比對）。
    .replace(/!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)/gu, '')       // 圖片：整個不算
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/gu, '$1')    // 連結：只算 label
    .replace(/\[([^\]]*)\]\[[^\]]*\]/gu, '$1')     // reference-style 同上
    .replace(/^\[[^\]]+\]:.*$/gmu, '')               // reference definition：不顯示
    .replace(/[`*_~|]/gu, '')                        // 記號與表格框
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u00ad]/gu, '')
    .replace(/\u034f/gu, '')   // CGJ 單獨處理：放進字元類別會踩到 no-misleading-character-class
    .replace(/\s+/gu, ' ')
    .trim();
}
/** @param {string} md */

const BODY_LABEL = '**記得同步這裡**：';
/** 契約每一節的「改這裡」標籤——**索引列的第一格由它決定**（#639 起）。 */
const TRIGGER_LABEL = '**改這裡**：';

/** repo 路徑的機械抽取正規式（README 小節的檔案行與契約內文共用同一支；認得到什麼、認不到什麼見 README 雲端與安全小節的備註）。 */
const REPO_PATH = /(?:lib|public-site|public|test-doubles|test|data|db|\.github\/workflows)\/[A-Za-z0-9_./-]+\.[a-z]+|scripts\/check-node-version\.js|server\.js|package(?:-lock)?\.json/;
/** @param {string} text */
function mentionedPaths(text) {
  return new Set([...text.matchAll(new RegExp('`(' + REPO_PATH.source + ')`', 'g'))].map(x => x[1]));
}
/**
 * README 小節裡「一行一檔」的合法寫法：`- \`<完整路徑>\`` 開頭，**而且整行只准這一個 repo 路徑 code span**——
 * 後面只能接括號說明／〔標籤〕，裡面不得再出現 \`另一個路徑\`（Codex #567 r2 High①：沒有行尾錨、又只擷取第一個 match，
 * `- \`data/seed.json\`、\`server.js\`` 畫面像一行宣告兩檔、考題只計第一檔）。備註行（`- 〔…`）裡順口提到的路徑仍不算宣告。
 */
const FILE_LINE_HEAD = new RegExp(`^- \`(${REPO_PATH.source})\`(.*)$`);
const SECOND_PATH = new RegExp(`\`(?:${REPO_PATH.source})\``);
/**
 * 檔案行的尾段（第一個路徑 code span 之後）**只准由 `（…）` 與 `〔…〕` 群組組成**（可巢狀；群組之間只准空白）。
 * 理由（Codex #567 r4）：只擋「符合 REPO_PATH 的第二個 code span」擋不住行尾裸寫 `server.js`、或第二個
 * `\`AGENTS.md\``（不在 REPO_PATH 形狀裡）——畫面上一行仍像兩個檔案。群組結構把「說明／標籤」與「第二個宣告」
 * 用位置分開：群組**裡**提到別的檔名是說明（README 現有說明本來就會提到 `app.js` 這類 basename），群組**外**
 * 除了空白什麼都不准。誠實劃界：群組裡的檔名提及不算宣告、也不擋——宣告永遠只有行首那一個 code span。
 * @param {string} tail
 */
function tailIsGroupsOnly(tail) {
  const CLOSE = /** @type {Record<string, string>} */ ({ '（': '）', '〔': '〕' });
  /** @type {string[]} */ const stack = [];
  for (const ch of tail) {
    if (stack.length === 0) {
      if (/\s/u.test(ch)) continue;
      if (!(ch in CLOSE)) return false;
      stack.push(CLOSE[ch]);
    } else if (ch in CLOSE) stack.push(CLOSE[ch]);
    else if (ch === stack[stack.length - 1]) stack.pop();
  }
  return stack.length === 0;
}
const FILE_LINE = {
  /** @param {string} l */ test: (l) => { const m = FILE_LINE_HEAD.exec(l); return !!m && !SECOND_PATH.test(m[2]) && tailIsGroupsOnly(m[2]); },
  /** @param {string} l */ exec: (l) => { const m = FILE_LINE_HEAD.exec(l); return m && !SECOND_PATH.test(m[2]) && tailIsGroupsOnly(m[2]) ? m : null; },
};

/**
 * 契約頁首的**完整**宣告形狀（Codex #567 r2 High②：只找「「X」節的責任檔案清單」這個片語，整行換成
 * 「這不是本檔的適用檔案宣告，只是名詞例句：…」、連 README 連結一起拿掉，照樣綠）。
 * 判準＝**整行錨定**：引言區裡剛好一行長成 `> **適用檔案清單＝[README.md](README.md)「<領域名>」節的責任檔案清單`
 * 開頭；片語本身在整檔也只准出現這一次。回傳領域名，不合法就 assert。
 * @param {string} text 契約檔全文 @param {string} file 只用來寫錯誤訊息
 */
function headerDeclaration(text, file) {
  const firstH2 = text.search(/^## /mu);
  const headerZone = firstH2 < 0 ? text : text.slice(0, firstH2);
  const phrase = /「([^」]+)」節的責任檔案清單/gu;
  assert.equal([...text.matchAll(phrase)].length, 1,
    `${file} 裡「「X」節的責任檔案清單」必須整檔剛好出現 1 次（多一次＝內文誘餌）。`);
  const anchored = headerZone.split('\n').filter((l) => /^> \*\*適用檔案清單＝\[README\.md\]\(README\.md\)「[^」]+」節的責任檔案清單/u.test(l));
  assert.equal(anchored.length, 1,
    `${file} 的引言區必須剛好有一行以 \`> **適用檔案清單＝[README.md](README.md)「<領域名>」節的責任檔案清單\` 開頭（實得 ${anchored.length} 行）。\n`
    + '⚠️ 片語出現在別的句子裡不算宣告（Codex #567 r2：名詞例句照樣綠）。');
  return /「([^」]+)」節的責任檔案清單/u.exec(anchored[0])?.[1] ?? '';
}

/** 小節裡「備註」的合法寫法：`- 〔…` 開頭（不屬於任何單一檔案的句子逐字收在這裡；順口提到的路徑不算宣告）。 */
const NOTE_LINE_HEAD = /^- (〔.*)$/;
/** 備註行＝`- ` 之後**整段**是閉合的群組序列（Codex #567 r5：只看字首 `- 〔`，`- 〔說明〕 \`server.js\`` 把路徑放在群組外照樣綠——與檔案行尾段同一根因，同一把尺）。 */
const NOTE_LINE = { /** @param {string} l */ test: (l) => { const m = NOTE_LINE_HEAD.exec(l); return !!m && tailIsGroupsOnly(m[1]); } };
/** 小節裡「備註」的標題行。 */
const NOTE_HEAD = /^備註（[^）]*）：$/;
/** 小節第一個非空行必須是這個形狀：`契約：[x.md](x.md)`（兩邊同一個檔名）。 */
const CONTRACT_LINE = /^契約：\[([^\]]+\.md)\]\(\1\)$/;

/**
 * README 某個領域的小節（`### <領域名>` 那一行到下一個 `##`／`###` 標題之前）。
 * **剛好一個**（0＝那個領域的責任檔案沒人會被導到；2 以上＝讀的人照到哪一節是碰運氣——
 * 與路由列「剛好一列」同一個理由，Codex #384 r5）。
 *
 * ⚠️ **fail-closed 的形狀白名單（Codex #567 r1 High②／③）**：r1 版「到下一個任何層級標題為止」＋「只認 `- \`路徑\``」
 *    有兩個盲區——①小節裡插一個 `#### 額外宣告` 就把後面的宣告切出小節，②`* \`路徑\``／縮排的 `- \`路徑\``／
 *    全形反引號 這些「畫面上像宣告、考題卻不計」的寫法都靜靜綠。⇒ 小節裡**每一行**只准是下列形狀之一：
 *    空行／`契約：[x.md](x.md)`（且必須是第一個非空行、整節剛好一次）／`備註（…）：`／`- \`完整路徑\``…／`- 〔…`。
 *    其餘一律紅——**看起來像宣告卻不是合法宣告**的行（任何 `#` 開頭、任何其他清單記號、縮排、全形反引號）因此一律紅，不會靜靜不計。
 * @param {string} readme @param {string} domain
 */
function domainSection(readme, domain) {
  const lines = readme.split('\n');
  const heads = lines.map((l, i) => (l === `### ${domain}` ? i : -1)).filter((i) => i >= 0);
  assert.equal(heads.length, 1,
    `docs/contracts/README.md 的「### ${domain}」小節出現 ${heads.length} 次（必須剛好 1 次；標題要**整行剛好**是這串字，不接受後綴）。`);
  const rest = lines.slice(heads[0] + 1);
  const end = rest.findIndex((l) => /^#{2,3}\s/.test(l));
  const section = end < 0 ? rest : rest.slice(0, end);
  const firstText = section.find((l) => l.trim() !== '');
  assert.ok(firstText !== undefined && CONTRACT_LINE.test(firstText),
    `README「${domain}」小節的第一個非空行必須是 \`契約：[x.md](x.md)\`，實得：「${String(firstText).slice(0, 60)}」`);
  assert.equal(section.filter((l) => /^契約：/.test(l)).length, 1,
    `README「${domain}」小節的 \`契約：\` 行必須剛好一行（多一行＝誘餌：第一行指錯、後面補一行對的照樣綠）。`);
  for (const l of section) {
    if (l.trim() === '' || CONTRACT_LINE.test(l) || NOTE_HEAD.test(l) || FILE_LINE.test(l) || NOTE_LINE.test(l)) continue;
    assert.fail('README「' + domain + '」小節有一行不是合法形狀（空行／契約：／備註（…）：／「- `完整路徑`」／「- 〔…」）：\n  「' + l.slice(0, 80) + '」\n'
      + '⚠️ 這是 fail-closed：任何看起來像宣告、卻不是「- `完整路徑`」的行（#### 標題、* 清單、縮排、全形反引號、一行塞第二個路徑 code span）都在這裡紅；沒有這道白名單，它們會靜靜不計。');
  }
  return section;
}

/** 該領域小節宣告的檔案（照檔案裡的順序，不去重——排序題要看得到重複）。 @param {string} readme @param {string} domain */
function sectionFiles(readme, domain) {
  return domainSection(readme, domain).map((l) => FILE_LINE.exec(l)?.[1]).filter((p) => p !== undefined);
}

/**
 * **宣告的真相**（不是從文字推導的）。
 * - `rules`：每一條規則的標題原文。**每一條都必須有一列 docs/sync-index.md 索引指過來。**
 * - `exempt`：確定不是獨立規則的小節，必須逐一寫理由。
 * - `files`：這個領域**宣告的**責任檔清單（README 該領域小節必須剛好是這一組）。
 *   ⚠️ **它是下限，不是窮舉**（Codex #384 r29 逼出來的誠實劃界）：
 *   這道護欄只能驗「已宣告的集合彼此一致」，**驗不出人漏宣告了哪些檔案**。
 *   r27 我照 Codex 的清單補了 21 支、它 r29 又找到 64 支，而且明講「我撤回 r27 的判斷，那次抽查範圍不足」。
 *   ⇒ 繼續補下去不會收斂，而**在文件上宣稱「窮舉」是一句它證明不了的話**——
 *   那正是這支 PR 存在的理由（規則書寫了做不到的保證，讀者照著信）。
 *   真正的窮舉要另拆 PR 用別的方法做（例如從 import 圖反查）。
 */
const MANIFEST = {
  'docs/contracts/shared-foundation.md': {
    /** 三邊（manifest／README 第一格／契約頁首）都要精確對這個名字。 */
    domain: '共用底層',
    rules: [
      '請求旗標一律嚴格',
      '異常輸入防線',
      'COMPOSITION 穿透表的兩份複本',
      'LIABILITY_TYPES 的三份複本',
      'IB 同步 DEFAULT_LAYER 新增代號',
      'settings 新增欄位',
      '集合新增欄位（表單加新欄）',
      '跨 await 的寫入安全',
    ],
    exempt: [],
    /** ⚠️ 這一份的**觸發方式跟前五份不同**：README 硬規則③要求「不分領域一律讀」。
     *  下面這份 files 照實登記。⚠️ **不要寫「一律」**：既有抽取式只認「副檔名後緊接反引號」的寫法，
     *  像 `lib/store.js emptyDb()` 這種一格塞路徑＋識別字的就抽不到（#633 r1 抓到兩個、複審後掃又抓到第三個）；
     *  15 題綠**不能**證明沒有漏登記，只能證明抽得到的那些都登記了。
     *  它的作用是**額外**的路徑路由，不是取代硬規則③。 */
    files: [
      'data/seed.json',
      'lib/derive.js',
      'lib/schema.js',
      'lib/services/ib-sync.js',
      'lib/services/market-data.js',
      'lib/store-rules.js',
      'lib/store.js',
      'lib/types.js',
      'public/modules/accounts-model.js',
      'public/modules/form-options.js',
      'public/modules/portfolio-companies.js',
      'public/modules/portfolio-exposure.js',
      'test/exposure-sync-integrity.test.js',
      'test/input-guard.test.js',
      'test/request-flags.test.js',
      'test/server.test.js',
    ],
  },
  'docs/contracts/cloud-security.md': {
    /** 三邊（manifest／README 第一格／契約頁首）都要精確對這個名字。 */
    domain: '雲端與安全',
    rules: [
      '機密投影與匯出的兩種模式',
      '匯出前告知的模式分流',
      '雙模式與帳號系統',
      '機密欄位與 mapSecrets',
      '只剝不加密的 PII mapBackupOnlyPii',
      '機密加密與解不開的寫回保護',
      '解析器資源上限與行程隔離',
      '速率限制',
      '租戶隔離與請求範圍狀態',
      '部署設定與版號單一真相',
    ],
    exempt: [],
    files: [
      'data/seed.json',
      'db/supabase-schema.sql',
      'lib/assets/local-favicon.ico',
      'lib/bank-statement.js',
      'lib/crypto-secrets.js',
      'lib/hosted.js',
      'lib/http-body.js',
      'lib/ib.js',
      'lib/parse-limits.js',
      'lib/pdf-isolate-child.js',
      'lib/pdf-isolate.js',
      'lib/rate-limit.js',
      'lib/routes/auth.js',
      'lib/routes/core.js',
      'lib/routes/crud.js',
      'lib/secret-fields.js',
      'lib/services/auth.js',
      'lib/statement.js',
      'lib/store-pg.js',
      'lib/store-rules.js',
      'lib/taishin-securities.js',
      'lib/tenant.js',
      'package-lock.json',
      'public/modules/ai-consent.js',   // P1b-2
      'public/modules/ai-key-settings.js',   // P1b-2
      'public/modules/assets.js',
      'public/modules/backup-export.js',
      'public/modules/cards.js',
      'public/modules/cashflow-model.js',
      'public/modules/cashflow.js',
      'public/modules/settings.js',
      'public/modules/toast-timing.js',
      'public/modules/transactions-import.js',   // P0.5：信用卡上傳密碼窗＝/api/mode 第三個消費者
      'server.js',
      'test-doubles/fake-supabase.js',
      'test/agents-entry.test.js',
      'test/ai-consent.test.js',   // P1b-2
      'test/ai-key-settings.test.js',   // P1b-2
      'test/backup-export.test.js',
      'test/cashflow-bank-upload.test.js',
      'test/deploy-config.test.js',
      'test/hosted-auth.test.js',
      'test/hosted-secret-writeback.test.js',
      'test/hosted-secrets.test.js',
      'test/hosted-store-pg.test.js',
      'test/ib-parser-money.test.js',
      'test/parse-limits.test.js',
      'test/pdf-isolate.test.js',
      'test/pdf-limits-wiring.test.js',
      'test/rate-limit.test.js',
      'test/server.test.js',
      'test/xlsx-isolate.test.js',
    ],
  },
  'docs/contracts/data-storage.md': {
    /** 三邊（manifest／README 第一格／契約頁首）都要精確對這個名字。 */
    domain: '資料與儲存',
    rules: [
      '資料存取單一櫃檯 B1',
      'repo 介面的新增與修改',
      '驗證入櫃檯 B3',
      '日期與月份的真實日曆判準',
      '必填欄位機制與跨欄不變式',
      'HOSTED 並行安全 CAS',
      'HOSTED 資料層與測試替身',
      'kv 的鍵',
      '本機檔案操作一律經櫃檯',
      '每日滾動備份',
      '不可逆整批操作刻意沒有操作前備份',
      '測試隔離慣例 B0',
    ],
    exempt: [],
    files: [
      'data/seed.json',
      'db/supabase-schema.sql',
      'lib/repo.js',
      'lib/routes/core.js',
      'lib/schema.js',
      'lib/services/backup.js',
      'lib/services/snapshot.js',
      'lib/services/statement-import.js',
      'lib/services/store-rules.js',
      'lib/store-file-check.js',
      'lib/store-pg.js',
      'lib/store-rules.js',
      'lib/store.js',
      'lib/today-record.js',
      'lib/types.js',
      'public/modules/backup-alert.js',
      'public/modules/calendar-date.js',
      'public/modules/ib-income-period.js',
      'scripts/check-node-version.js',
      'server.js',
      'test-doubles/fake-supabase.js',
      'test/backup-alert.test.js',
      'test/backup-file-permissions.test.js',
      'test/daily-backup.test.js',
      'test/helpers/backup-permission-case.js',
      'test/helpers/store-guidance-case.js',
      'test/helpers/store-permission-case.js',
      'test/hosted-import-overwrite.test.js',
      'test/hosted-store-pg.test.js',
      'test/repo-async.test.js',
      'test/server.test.js',
      'test/settings-roundtrip.test.js',
      'test/settings-value-kinds.test.js',
      'test/start-store-file.test.js',
      'test/store-binding.test.js',
      'test/store-file-check.test.js',
      'test/store-file-permissions.test.js',
      'test/store-guidance.test.js',
      'test/vault-and-backup-integrity.test.js',
    ],
  },
  'docs/contracts/frontend-features.md': {
    /** 三邊（manifest／README 第一格／契約頁首）都要精確對這個名字。 */
    domain: '前端功能',
    rules: [
      'LOCAL HTML 資料指引',
      '月度回顧總覽卡',
      '總覽上半部與說明視窗',
      '總覽的兩張走勢圖',
      '使用說明書',
      '資產配置頁',
      '未來付款時間軸',
      '訂閱續費日自動推進',
      '訂閱本月攤提',
      '訂閱狀態',
      '訂閱表單可空資訊與保存',
      '訂閱表單成功後確認與呈現順序',
      'YYYY-MM-DD 日期解析',
      '提醒門檻',
      '每日洞察引擎書籤 insightState',
      'async render 與路由序號 guard',
      '淨值目標與到達速度',
      '時鐘倒退保護',
      '淨值日線 dailyValues',
      '分頁一直開著時自己更新',
      '共用彈窗契約',
      '圖表色與 CSS 狀態色',
    ],
    exempt: [],
    files: [
      'data/seed.json',
      'lib/derive.js',
      'lib/local-index.js',
      'lib/month-records.js',
      'lib/overview.js',
      'lib/repo.js',
      'lib/routes/core.js',
      'lib/routes/crud.js',
      'lib/routes/market.js',
      'lib/schema.js',
      'lib/services/insights.js',
      'lib/services/market-data.js',
      'lib/services/snapshot.js',
      'lib/services/subscriptions.js',
      'lib/store.js',
      'lib/today-record.js',
      'lib/types.js',
      'public/app.js',
      'public/index.html',
      'public/manual.css',
      'public/modules/accounts-model.js',
      'public/modules/assets-cards.js',
      'public/modules/assets.js',
      'public/modules/backup-export.js',
      'public/modules/boot-sequence.js',
      'public/modules/cards.js',
      'public/modules/cashflow-model.js',
      'public/modules/cashflow.js',
      'public/modules/dashboard-forest.js',
      'public/modules/dashboard.js',
      'public/modules/day-refresh.js',
      'public/modules/form-options.js',
      'public/modules/goal-tracking.js',
      'public/modules/history.js',
      'public/modules/hold-place.js',
      'public/modules/html-escape.js',
      'public/modules/insurance.js',
      'public/modules/manual-entries.js',
      'public/modules/manual.js',
      'public/modules/modal-ownership.js',
      'public/modules/modal-shell.js',
      'public/modules/money-math.js',
      'public/modules/monthly-review-card.js',
      'public/modules/overview-cards.js',
      'public/modules/overview-dialogs.js',
      'public/modules/overview-info.js',
      'public/modules/overview-trends.js',
      'public/modules/overview-windows.js',
      'public/modules/portfolio-report.js',
      'public/modules/portfolio.js',
      'public/modules/rebalance.js',
      'public/modules/reminder-board.js',
      'public/modules/reminder-limits.js',
      'public/modules/securities.js',
      'public/modules/select-arrow.js',
      'public/modules/settings-store-rules.js',
      'public/modules/settings.js',
      'public/modules/spotlight.js',
      'public/modules/subscriptions-model.js',
      'public/modules/subscriptions.js',
      'public/modules/theme.js',
      'public/modules/toast-timing.js',
      'public/modules/transactions-import.js',
      'public/modules/transactions.js',
      'public/modules/upcoming-payments.js',
      'public/overview-dialogs.css',
      'public/overview.css',
      'public/styles.css',
      'server.js',
      'test/ai-consent.test.js',
      'test/assets-page-ui.test.js',
      'test/boot-sequence.test.js',
      'test/cashflow-ledger-view.test.js',
      'test/cashflow-reload.test.js',
      'test/daily-numbers-ui.test.js',
      'test/daily-values.test.js',
      'test/day-refresh-ui.test.js',
      'test/day-refresh.test.js',
      'test/derive-reminders.test.js',
      'test/form-number-step.test.js',
      'test/goal-tracking-ui.test.js',
      'test/goal-tracking.test.js',
      'test/helpers/local-index-case.js',
      'test/helpers/subscriptions-form-case.js',
      'test/hold-place.test.js',
      'test/hosted-auth.test.js',
      'test/insights.test.js',
      'test/local-index.test.js',
      'test/manual-ui.test.js',
      'test/manual.test.js',
      'test/modal-ownership.test.js',
      'test/month-records.test.js',
      'test/monthly-review-card.test.js',
      'test/overview-trends.test.js',
      'test/overview-ui.test.js',
      'test/overview.test.js',
      'test/portfolio-remote-actions.test.js',
      'test/portfolio-report.test.js',
      'test/reminder-board.test.js',
      'test/reminder-limits.test.js',
      'test/securities-states-ui.test.js',
      'test/select-arrow.test.js',
      'test/server.test.js',
      'test/settings-stale-redraw.test.js',
      'test/snapshot-safety.test.js',
      'test/subscriptions-form-preservation.test.js',
      'test/subscriptions-model.test.js',
      'test/subscriptions-row-focus.test.js',
      'test/today-record.test.js',
      'test/upcoming-edit-ui.test.js',
      'test/upcoming-payments.test.js',
    ],
  },
  'docs/contracts/income-expense.md': {
    /** 三邊（manifest／README 第一格／契約頁首）都要精確對這個名字。 */
    domain: '收支記帳與匯入',
    rules: [
      'PDF 逐列抽取器',
      '信用卡負數交易的繳款與退款判斷',
      '月度回顧的消費口徑與退款配對',
      '信用卡帳單到齊了沒',
      '繳信用卡費不算消費',
      '信用卡費頁的兩種口徑',
      '銀行收支真學習的方向與內轉子分類',
      '同類同店一起改是單一原子指令',
      '停車費顯示包裝的觸發',
      '帳戶顯示名 denormalized 到交易',
      '支出分類兩層與使用者自訂',
      'CATEGORY_RULES 關鍵字順序',
      '帳單多銀行與多格式解析',
      '顯示標記 applyDisplayLabels',
      '使用者自訂店名規則 storeRules',
      '規則入櫃檯',
      '規則指紋 storeRulesHash',
      '店名規則的 API 與 UI',
      '帳單上傳免選卡自動歸卡',
      '帳單匯入批次與事後整批改卡片',
      '帳單自動學習店名與分類',
      '店家消費檔案',
      '銀行對帳單解析與分箱',
      '帳戶完整帳號與餘額匯入',
      '跟自己登記的帳戶之間轉的錢',
      '帳單原文取法 origFromStmtRef',
      '帳單費用點名',
      '帳單原文摘要與備註分兩欄留底',
      '銀行收支可編輯摘要與備註',
      '一次性收支不進平常收支的統計',
      '機構名正規化與祖父比對形',
      '匯入對帳閘',
      '匯入密碼池',
      'AI 解析路線 P1b',
      '配方快取 P2',
    ],
    exempt: [],
    files: [
      'data/seed.json',
      'lib/ai-budget.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'lib/ai-confirm-ticket.js',   // P1b-1 AI 解析引擎（2026-08-12，★3 拍板＝Anthropic）
      'lib/ai-parse-card.js',
      'lib/ai-parse.js',   // P1b-1 AI 解析引擎（2026-08-12，★3 拍板＝Anthropic）
      'lib/ai-transport.js',   // P1b-1 AI 解析引擎（2026-08-12，★3 拍板＝Anthropic）
      'lib/bank-alias.js',   // Stage 4：機構名正規化（台新與合庫限定別名＋祖父比對形）
      'lib/bank-statement.js',
      'lib/bills-in.js',   // 那個月的帳單到齊了沒
      'lib/card-fees.js',   // 帳單費用點名（功能候選 6-6）
      'lib/card-identity.js',
      'lib/derive.js',
      'lib/own-transfers.js',   // 跟自己登記的帳戶之間轉的錢，匯入時沒認出來的
      'lib/parse-recipe-card.js',
      'lib/parse-recipe.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'lib/pdf-isolate.js',
      'lib/progress-stages.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'lib/recipe-birth.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'lib/repo.js',
      'lib/routes/core.js',
      'lib/routes/crud.js',
      'lib/routes/route-helpers.js',   // P0.5 匯入密碼池
      'lib/routes/statement.js',
      'lib/schema.js',
      'lib/secret-fields.js',
      'lib/services/account-questions.js',   // 匯入時，認不出來的帳戶先問（擁有者 2026-12-24 選 a）
      'lib/services/bank-import.js',
      'lib/services/cashflow-text.js',
      'lib/services/categories.js',
      'lib/services/health-check.js',
      'lib/services/ib-sync.js',   // IB 現金帳戶那行小字的資料來源（報表決定了餘額時寫 balanceAsOf 與來源 ib）
      'lib/services/learning.js',
      'lib/services/manual-balance.js',   // 帳戶表單改餘額蓋手動章（William 2026-12-16 選 a）
      'lib/services/statement-import.js',
      'lib/services/store-rules.js',
      'lib/statement-password-policy.js',   // P0.5 匯入密碼池
      'lib/statement-reconcile.js',   // P0 匯入對帳閘（2026-08-11）
      'lib/statement.js',
      'lib/store-rules.js',
      'lib/store.js',
      'lib/taishin-securities.js',
      'lib/types.js',
      'public/app.js',
      'public/modules/accounts-model.js',
      'public/modules/ai-consent.js',   // P1b-2 前端（2026-08-12）
      'public/modules/ai-key-settings.js',   // P1b-2 前端（2026-08-12）
      'public/modules/assets.js',
      'public/modules/bank-account-plan.js',   // 匯入先問帳戶：答完之後每一列會怎樣
      'public/modules/bank-account-questions.js',   // 匯入預覽的「先確認帳戶」
      'public/modules/card-fees-view.js',   // 帳單費用點名（功能候選 6-6）
      'public/modules/card-issuers.js',   // 發卡行可選清單（2026-08-28）
      'public/modules/card-last-four.js',
      'public/modules/cards.js',   // 發卡行下拉的接線與文案（多領域命中：前端／雲端也點名它）
      'public/modules/cashflow-model.js',   // P0.5 匯入密碼池
      'public/modules/cashflow.js',
      'public/modules/categories.js',
      'public/modules/form-options.js',   // #409 補宣告
      'public/modules/html-escape.js',   // 帳戶名、卡名拿去比對與抄進明細（FIN-203）
      'public/modules/ndjson-stream.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'public/modules/parse-recipes-ui.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'public/modules/progress-text.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'public/modules/recipe-birth-text.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'public/modules/reconcile-summary.js',   // P0 前端子項
      'public/modules/refund-attribution.js',
      'public/modules/settings-store-rules.js',
      'public/modules/settings.js',
      'public/modules/transactions-import.js',
      'public/modules/transactions.js',
      'test/ai-account-mask.test.js',   // P1b-1 AI 解析引擎（2026-08-12，★3 拍板＝Anthropic）
      'test/ai-budget.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'test/ai-card-pipeline.test.js',
      'test/ai-consent.test.js',   // P1b-2 前端（2026-08-12）
      'test/ai-dual-read.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'test/ai-gate-interception.test.js',   // P1b-3 攔截率：故障注入量閘的條件攔截率，與計畫 §八 互扣
      'test/ai-key-settings.test.js',   // P1b-2 前端（2026-08-12）
      'test/ai-parse-card.test.js',
      'test/ai-parse.test.js',   // P1b-1 AI 解析引擎（2026-08-12，★3 拍板＝Anthropic）
      'test/ai-pipeline-interception.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'test/ai-time-deposit.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'test/bank-account-questions.test.js',   // 匯入先問帳戶
      'test/bank-accounts-asof-ui.test.js',   // #454：餘額旁小字的整族護欄（r13 待辦補登記）
      'test/bank-alias.test.js',   // Stage 4：機構名正規化（台新與合庫限定別名＋祖父比對形）
      'test/bank-preview-layout.test.js',   // #455：預覽窗「說明區在最下面」的排版考題（跑真樣板驗順序）
      'test/bank-raw-text.test.js',   // Stage 2：帳單原文兩欄留底（存下來／讀原文欄／舊資料不回填）
      'test/bank-statement.test.js',
      'test/bills-in.test.js',   // 那個月的帳單到齊了沒
      'test/card-due-date.test.js',   // 帳單印的繳款截止日（總覽付款時間軸的卡費金額）
      'test/card-fees.test.js',   // 帳單費用點名（功能候選 6-6）
      'test/card-identity.test.js',
      'test/card-issuers.test.js',   // 發卡行可選清單（2026-08-28）
      'test/card-last-four.test.js',
      'test/cashflow-bank-upload.test.js',   // 疑似重複的收支行為＋預覽文案（與雲端多重命中）
      'test/cashflow-forest-ui.test.js',
      'test/cashflow-ledger-view.test.js',
      'test/cashflow-text-rules.test.js',
      'test/cd-split.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'test/codex-r10.test.js',
      'test/debit-card-ledger-http.test.js',   // Stage 5b：兩本帳互為條件的單筆 DELETE 守門（走正式 HTTP）
      'test/debit-card-ledger.test.js',   // Stage 5b：簽帳金融卡明細一份帳單兩種明細（A 區→卡片帳本、D 區刷卡列留空）
      'test/helpers/build-pdf.js',
      'test/ib-cash-freshness.test.js',   // #454 r1：用真的 syncIb 釘住那句文案的前提
      'test/ledger-split-behavior.test.js',   // 批四 4A：兩頁分堆的行為考題（jsdom 載整張路由圖）
      'test/manual-balance-date.test.js',   // 手動章：蓋章與之後匯入對帳單誰算數
      'test/multi-currency-account.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'test/note-naming.test.js',   // 預覽與收支明細統一「摘要與備註」，顯示值與帳單原文分開
      'test/one-off.test.js',
      'test/own-transfers.test.js',   // 跟自己登記的帳戶之間轉的錢：找得出來、問過才改、答過就記得
      'test/parse-recipe-card.test.js',
      'test/parse-recipe-store.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'test/parse-recipe.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'test/parse-recipes-http.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'test/recipe-birth.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'test/recipe-gen.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
      'test/reconcile-summary.test.js',   // P0 前端子項
      'test/refund-attribution.test.js',
      'test/refund-pairing-aggregate.test.js',
      'test/reminder-thresholds.test.js',   // 回饋（點數折抵）＝負數列第三格
      'test/server.test.js',
      'test/skip-similar-import.test.js',   // 跳過疑似重複（William 2026-08-14）：勾選＝同判準跳過＋嚴格布林三層
      'test/statement-password-pool.test.js',   // P0.5 匯入密碼池
      'test/statement-pipeline.test.js',
      'test/statement-reconcile.test.js',   // P0 匯入對帳閘（2026-08-11）
      'test/statement.test.js',
      'test/store-rules.test.js',
      'test/taishin-debit-card.test.js',   // Stage 5a：A 區刷卡消費明細的讀出與對照
      'test/taishin-debit.test.js',
      'test/tcb-transfer-statement.test.js',
      'test/upload-progress.test.js',   // P2-1 配方快取（2026-08-15，格式 A 拍板）
    ],
  },
  'docs/contracts/investment-sec.md': {
    /** 三邊（manifest／README 第一格／契約頁首）都要精確對這個名字。 */
    domain: '投資與 SEC',
    rules: [
      'SEC 官方指標挑值',
      'SEC currentDebt 流動債務',
      '最新單季逐列期間',
      'SEC 單一回應資源上限',
      'SEC 全站佇列護欄',
      '重型工作名額（heavy admission）與 SEC 的關係',
      '新增 ETF 持股',
      'ETF 國家比重自動更新',
      '台幣掛牌美債 ETF 清單',
      'IB 槓桿與斷頭距離',
      '投資代號與原則上限',
      '估值訊號門檻檔位',
      '市場資料查詢 HTTP 邊界',
      'settings-signals',
      '投資頁前端模組分工',
      'IB 現金幣別歸零',
      '多幣別損益',
      'XIRR 資金加權年化',
      'securityTrades 欄位所有權與去重',
      '投資哲學',
    ],
    exempt: [],
    files: [
      'lib/derive.js',
      'lib/etf-weights.js',
      'lib/heavy-admission.js',
      'lib/http-body.js',
      'lib/ib.js',
      'lib/parse-limits.js',
      'lib/pdf-isolate-child.js',
      'lib/philosophy.js',
      'lib/routes/auth.js',
      'lib/routes/core.js',
      'lib/routes/crud.js',
      'lib/routes/etf-weights.js',
      'lib/routes/market.js',
      'lib/routes/philosophy.js',
      'lib/routes/securities.js',
      'lib/schema.js',
      'lib/secret-fields.js',
      'lib/services/etf-weights.js',
      'lib/services/ib-sync.js',
      'lib/services/insights.js',
      'lib/services/market-data.js',
      'lib/services/price-time.js',
      'lib/services/securities-import.js',
      'lib/services/security-trades.js',
      'lib/services/stock-fundamentals.js',
      'lib/stock-fundamentals.js',
      'lib/store.js',
      'lib/taishin-securities.js',
      'lib/types.js',
      'public/app.js',
      'public/modules/accounts-model.js',   // #409 補宣告
      'public/modules/categories.js',
      'public/modules/etf-weight-check.js',
      'public/modules/fx-rates.js',   // 匯率表唯一實作（丙；前後端共用）
      'public/modules/ib-income-period.js',
      'public/modules/ib-leverage.js',
      'public/modules/investment-philosophy.js',
      'public/modules/money-math.js',
      'public/modules/philosophy-actions.js',
      'public/modules/portfolio-activity.js',
      'public/modules/portfolio-calculations.js',
      'public/modules/portfolio-chart.js',
      'public/modules/portfolio-companies.js',
      'public/modules/portfolio-details.js',
      'public/modules/portfolio-dividend-actions.js',
      'public/modules/portfolio-dividend.js',
      'public/modules/portfolio-editors.js',
      'public/modules/portfolio-exposure.js',
      'public/modules/portfolio-format.js',
      'public/modules/portfolio-forms.js',
      'public/modules/portfolio-ib-sync.js',
      'public/modules/portfolio-info-actions.js',
      'public/modules/portfolio-info.js',
      'public/modules/portfolio-model.js',
      'public/modules/portfolio-overview.js',
      'public/modules/portfolio-quotes.js',
      'public/modules/portfolio-remote-actions.js',
      'public/modules/portfolio-report.js',
      'public/modules/portfolio-research-actions.js',
      'public/modules/portfolio-research.js',
      'public/modules/portfolio-risk.js',
      'public/modules/portfolio-state.js',
      'public/modules/portfolio-symbol.js',
      'public/modules/portfolio-tables.js',
      'public/modules/portfolio-valuation-actions.js',
      'public/modules/portfolio-valuation.js',
      'public/modules/portfolio-visuals.js',
      'public/modules/portfolio.js',
      'public/modules/securities-view.js',
      'public/modules/securities.js',
      'public/modules/signal-tiers.js',
      'public/modules/stock-research-fundamentals.js',
      'public/modules/stock-research-method.js',
      'public/modules/stock-research-model.js',
      'public/modules/stock-research-page.js',
      'public/modules/stock-research-score.js',
      'public/modules/stock-research-view.js',
      'server.js',
      'test/codex-r11.test.js',
      'test/derive-reminders.test.js',
      'test/derive.test.js',
      'test/etf-check-ui.test.js',
      'test/etf-weights.test.js',
      'test/fx-sentinel.test.js',
      'test/heavy-admission.test.js',
      'test/helpers/market-routes-case.js',
      'test/ib-cash-freshness.test.js',
      'test/ib-leverage.test.js',
      'test/ib-parser-money.test.js',
      'test/ib-sync-integrity.test.js',
      'test/ib-trades-history.test.js',
      'test/insights.test.js',
      'test/market-data.test.js',
      'test/market-routes.test.js',
      'test/parse-limits.test.js',
      'test/philosophy.test.js',
      'test/portfolio-activity.test.js',
      'test/portfolio-calculations.test.js',
      'test/portfolio-chart.test.js',
      'test/portfolio-companies.test.js',
      'test/portfolio-details.test.js',
      'test/portfolio-dividend-actions.test.js',
      'test/portfolio-dividend.test.js',
      'test/portfolio-editors.test.js',
      'test/portfolio-exposure.test.js',
      'test/portfolio-format.test.js',
      'test/portfolio-forms.test.js',
      'test/portfolio-ib-sync.test.js',
      'test/portfolio-info-actions.test.js',
      'test/portfolio-info.test.js',
      'test/portfolio-model.test.js',
      'test/portfolio-overview.test.js',
      'test/portfolio-quotes.test.js',
      'test/portfolio-remote-actions.test.js',
      'test/portfolio-report.test.js',
      'test/portfolio-research-actions.test.js',
      'test/portfolio-research.test.js',
      'test/portfolio-risk.test.js',
      'test/portfolio-state.test.js',
      'test/portfolio-tables.test.js',
      'test/portfolio-valuation-actions.test.js',
      'test/portfolio-valuation.test.js',
      'test/portfolio-visuals.test.js',
      'test/price-time.test.js',
      'test/securities-contract.test.js',
      'test/securities-import.test.js',
      'test/securities-migration.test.js',
      'test/securities-preview-projection.test.js',
      'test/securities-sync.test.js',
      'test/securities-ui.test.js',
      'test/security-trades.test.js',
      'test/server.test.js',
      'test/signal-tiers.test.js',
      'test/stock-fundamentals-api.test.js',
      'test/stock-fundamentals.test.js',
      'test/stock-research-fundamentals.test.js',
      'test/stock-research-method.test.js',
      'test/stock-research-model.test.js',
      'test/stock-research-page.test.js',
      'test/stock-research-score.test.js',
      'test/stock-research-view.test.js',
      'test/taishin-securities.test.js',
    ],
  },
};


/** `exempt` 每一條的理由——寫在這裡，免得有人把不想維護的規則丟進去。 */
// ⚠️ **現在是空的，這是刻意的**（Codex #384 r3 High）：
//    我原本把「最新單季逐列期間」列進豁免，理由是「它在 AGENTS 對應的是 blockquote 不是表格列」。
//    Codex 實測把那條 blockquote 整條刪掉——**六題全綠**。豁免＝那條規則沒有任何人守。
//    正確的修法是把 AGENTS 那條 blockquote 改成正式的索引列，讓它跟其他規則走同一條路。
//    ⇒ **豁免名單保持空的**。要加一條進來，就要先說服自己「這條規則不需要被守」。
const EXEMPT_REASON = {};

/** GitHub 的 anchor 規則：小寫、去標點、空白轉 `-`。 @param {string} h */
function slug(h) {
  return [...h.toLowerCase()]
    .filter((c) => /[\p{L}\p{N}]/u.test(c) || c === ' ' || c === '-' || c === '_')
    .join('')
    .replace(/ /g, '-');
}

/**
 * 會**中斷 GFM 表格**的區塊起始。
 *
 * ⚠️ 這張表是拿 GitHub 自己的 `/markdown` API **一種一種試出來的**，不是照文法推的
 * （r30 我照文法推，把「普通文字行」也當成會中斷，當場誤紅 29 條真實索引——
 * 實測結果是普通文字與兩格縮排的續行**不會**中斷，GFM 把它們渲染成單格列）。
 *
 * ⚠️ **誠實劃界（Codex #384 r37 指出我上一版把界線寫得比能力寬）**：
 * 這是一份**列舉**，而列舉不會完備。所以這道檢查能說的只有
 * 「**沒有踩到這幾種已知的中斷寫法**」，**不是**「這一列一定渲染在 `<td>` 裡」。
 * 每一條都有 GitHub `/markdown` 實測與突變；清單以外的寫法它看不到。
 */
const TABLE_BREAKERS = [
  [/^\s*$/u, '空行'],
  [/^ {0,3}#{1,6}[ \t]/u, 'ATX 標題'],
  [/^ {0,3}[-*+][ \t]/u, '清單'],
  [/^ {0,3}\d{1,9}[.)][ \t]/u, '編號清單'],
  [/^ {0,3}>/u, '引用'],
  // ⚠️ 分隔線的記號之間可以有空白（`_ _ _` 是合法的——Codex #384 r37）
  [/^ {0,3}(?:-[ \t]*){3,}$|^ {0,3}(?:\*[ \t]*){3,}$|^ {0,3}(?:_[ \t]*){3,}$/u, '分隔線'],
  [/^ {0,3}={2,}[ \t]*$/u, 'Setext 底線'],
  [/^(?: {4,}|\t)\S/u, '四格縮排（程式碼區塊）'],
];

// 原 AGENTS 的承重檢查隨全部搬出內容移動，避免只剩入口與索引受到檢查。
const RULE_DOCUMENTS = ['AGENTS.md', 'docs/project-overview.md', 'docs/development-workflow.md', 'docs/money-guard-operations.md', 'docs/ui-conventions.md', 'docs/investment-semantics.md', 'docs/field-ownership.md', 'docs/project-collaboration.md', 'docs/sync-index.md'];

// 同步點表的表頭與分隔線：題名關鍵字「整節的形狀」與「只准有這一張同步點表」兩題共用這一份，不各寫各的。
const SYNC_TABLE_HEADER = '| 改這裡 | 記得同步這裡 |';
const SYNC_TABLE_SEPARATOR = '|---|---|';

const LINK_RE = /\[契約：[^\]]+\]\((?:\.\/)?((?:(?:docs\/)?contracts\/)?[^)#]+\.md)#([^)]+)\)/;

/**
 * docs/sync-index.md 裡所有「指向契約檔」的同步點列。
 *
 * ## ⚠️ 索引列是一份**封閉契約**，不是「看起來像表格列就算」（Codex #384 r29）
 *
 * r27 我只擋了 raw HTML（`<`）。Codex 立刻用三個**不含 `<`** 的突變全部繞過（7/7 綠）：
 *   ①第一格規則名稱**清空** ⇒ 畫面上那一格是空的，考題照樣通過
 *   ②連結寫成 `\[契約：前端功能](...)`（跳脫方括號）⇒ regex 仍命中，但 GitHub 只顯示字面文字、**點不了**
 *   ③在索引列**前面插一個空行** ⇒ GitHub 把它移出表格、渲染成帶直線的普通段落，護欄仍通過
 * 同根的變體還有：把連結包進 code span／圖片、四格縮排、零寬與方向控制字元。
 *
 * ⇒ **不逐個補洞**（那條路今晚證明過走不通）。改成驗一份封閉的形狀契約，
 * **每一條都拿 GitHub 自己的 `/markdown` API 校準過**（照文法推會錯——見下方前一行那條）：
 *   ・零縮排，且**前一行不可以是空行**（縮排會變 code block、空行會讓它掉出表格）
 *   ・**剛好兩格**（`|` 要跳脫成 `\|`）——多一格的話 GitHub 直接丟掉，連結整個消失
 *   ・契約連結必須是**第二格的最後一個東西**，而且前一個字元不是反引號
 *     （包進 code span 就只渲染成 `<code>`，不是連結）
 *   ・第一格**擋掉已知的「看起來有字、畫面上卻空」手法**：空連結 `[](x)`、圖片、
 *     HTML entity、列舉到的隱形字元。**不是**「保證有可見文字」——那要接渲染器。
 *   ・整列不准 `<`
 * ⚠️ **它守的是形狀，不是「所有繞法」**：能說的只有「**沒有踩到下列已知的失真寫法**」，
 * **不是**「這一列在畫面上一定是可點的索引」（那要接渲染器才證得了），也證明不了「摘要寫得對」。第一格刻意**不要求等於 manifest 的規則名**——
 * 真實索引列合法地含行內 code（`SEC 官方指標候選 tag／\`selectMetric\``），
 * 規格要對得上現況才有用。
 */
function indexRows() {
  const lines = read('docs/sync-index.md').split('\n');
  // 從每一條表頭分隔線開始逐行追「表格還活著嗎」：breaker 讓它死，新的分隔線讓它復活。
  const liveTableRows = new Set();
  let live = false;
  lines.forEach((l, n) => {
    if (/^ {0,3}\|[ :|-]*-{3,}[ :|-]*\|?\s*$/u.test(l)) { live = true; return; }
    if (!live) return;
    if (TABLE_BREAKERS.some(([re2]) => re2.test(l))) { live = false; return; }
    if (l.startsWith('|')) liveTableRows.add(n);
  });
  const rows = [];
  lines.forEach((line, i) => {
    if (!LINK_RE.test(line)) return;
    const where = `docs/sync-index.md:${i + 1}`;
    const shown = line.trim().slice(0, 70);
    assert.ok(line.startsWith('|'),
      `${where} 的索引列沒有從行首的 \`|\` 開始：${shown}…\n`
      + '⚠️ 縮排會讓 GitHub 把它移出表格（四格縮排更會變成程式碼區塊）。');
    // ①這一列必須落在**還活著的表格**裡。
    //    ⚠️ **表格狀態不是「前一行的狀態」**（Codex #384 r37）：先插一個清單、再接一行普通續文，
    //    前一行看起來無害，但表格早在更前面就斷了——**普通續文不會讓它重新接回**。
    //    ⇒ 從表頭分隔線開始逐行追狀態：遇到 breaker 就死，遇到新的分隔線才復活。
    //    ⚠️ breaker 那張表是拿 GitHub `/markdown` 一種一種試出來的，不是照文法推的
    //    （r30 我照文法推，把「普通文字行」也當成會中斷，當場誤紅 29 條真實索引）。
    assert.ok(liveTableRows.has(i),
      `${where} 的索引列**不在活著的表格裡**：${shown}…\n`
      + '⚠️ 表格一斷，後面的索引列會變成 `<p>`／`<li>`／blockquote——畫面上不再是索引，\n'
      + '   而考題照樣讀得到 ⇒ 索引形同虛設。表格中間要寫說明，請放到表格外面。');
    // ②不准 raw HTML 與隱形字元
    assert.ok(!line.includes('<'),
      `${where} 的索引列出現 \`<\`：${shown}…\n`
      + '⚠️ raw HTML 可以讓整格在畫面上變成空的（`<video>` 實測過），而考題照樣讀得到。');
    assert.doesNotMatch(line, /\u034f/u,
      `${where} 的索引列出現 U+034F CGJ（Codex #384 r43 實測：一格只放它，畫面上是空的）：${shown}…`);
    assert.doesNotMatch(line, /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u2028\u2029\ufeff\u00ad]/u,
      `${where} 的索引列出現零寬／方向控制字元：${shown}…`);
    // ⚠️ **剛好兩格**（Codex #384 r31）：多一格 GitHub 直接丟掉，連結整個消失。
    //    實測：本分支（與 `main`）就有一列因為兩個未跳脫的 `|` 變成四格，
    //    GitHub renderer 對它回 **0 個 `<a>`**——那條契約連結一直是點不到的。
    //    要在儲存格裡寫直線，請跳脫成 `\\|`。
    // 用私用區字元當「跳脫過的直線」的佔位符（`\\u0000` 會踩到 lint 的 no-control-regex）
    const cells = line.replace(/\\\|/gu, '\uE000').split('|');
    assert.equal(cells.length, 4,
      `${where} 的索引列不是剛好兩格（實得 ${cells.length - 2} 格）：${shown}…\n`
      + '⚠️ 同步點表是兩欄，多出來的格 GitHub 會直接丟掉——**連結會整個消失**。\n'
      + '   儲存格裡的直線請跳脫成 `\\|`。');
    // ③第一格：擋掉已知的「看起來有字、畫面上卻空」手法（方括號／entity／隱形字元／全是記號）。
    //    ⚠️ **行內 code 是放行的**——真實索引列合法地用它（`…／\`selectMetric\``）。
    const first = (cells[1] || '').trim();
    assert.ok(first, `${where} 的索引列第一格是空的：${shown}…\n`
      + '⚠️ 畫面上那一格會是空的，而考題照樣通過（Codex #384 r29 實測）。');
    // ⚠️ Codex 建議「第一格只准純文字」，但實際的索引列合法地含行內 code
    //    （`SEC 官方指標候選 tag／\`selectMetric\`` 這種）——**規格要對得上現況才有用**。
    //    真正會讓一格「看起來有東西、畫面上卻沒有」的是**圖片**（alt 空就整格消失）。
    //    判準因此改成：剝掉純記號之後**還要剩下東西**，而且不准方括號語法。
    // ⚠️ 「有可見文字」要驗**渲染後**看得見的東西，不是原始碼非空（Codex #384 r31）：
    //    `[](https://x)` 渲染成空的 `<a></a>`、`&#x200B;` 渲染成只有零寬字元的 `<td>`——
    //    兩個原始碼都非空，畫面上都是空的。
    //    ⚠️ **直接禁止方括號**，不要只擋 `](`（Codex #384 r33）：
    //    reference-style 的 `[][blank]` 一樣渲染成空的 `<a></a>`，但它沒有 `](` ⇒ 前一版全綠。
    //    索引列的第一格現在**沒有任何方括號** ⇒ 這一刀零誤紅。
    assert.doesNotMatch(first, /[[\]]/u,
      `${where} 的索引列第一格含方括號（連結或圖片語法）：${first}\n`
      + '⚠️ 空連結（inline `[](x)` 或 reference-style `[][ref]`）與空 alt 的圖片\n'
      + '   在畫面上什麼都不顯示，而考題照樣讀得到原始文字。第一格請用文字（行內 code 可以）。');
    assert.doesNotMatch(first, /&[#a-zA-Z][0-9a-zA-Z]*;/u,
      `${where} 的索引列第一格含 HTML entity：${first}\n`
      + '⚠️ `&#x200B;` 這種 entity 渲染出來是隱形的，而原始碼看起來非空。');
    assert.ok(first.replace(/[`*_~\s]/gu, ''),
      `${where} 的索引列第一格剝掉記號之後什麼都不剩：${first}`);
    // ④第二格結尾必須是**沒被跳脫、沒被包起來**的契約連結
    const m2 = /** @type {RegExpExecArray} */ (LINK_RE.exec(line));
    const at = line.indexOf(m2[0]);
    assert.notEqual(line[at - 1], '!',
      `${where} 的契約連結是**圖片**（前面有驚嘆號）：${shown}…\n`
      + '⚠️ GitHub 會渲染成圖片，不是前往契約的連結。');
    assert.notEqual(line[at - 1], '\\',
      `${where} 的契約連結被反斜線跳脫了：${shown}…\n`
      + '⚠️ GitHub 只會顯示字面文字，**點不了** ⇒ 索引指不到契約（Codex #384 r29 實測）。');
    // ⚠️ **連結必須是第二格的最後一個東西**（Codex #384 r31）。
    //    這一條同時關掉兩種「連結還在、畫面上卻不是連結」的手法，而且不必數反引號奇偶
    //    （r30 的奇偶判準守不住多重反引號，Codex 用 `` `` 包連結就繞過去了）：
    //      ・包進 code span ⇒ 收尾的反引號會跑到連結後面 ⇒ 連結不是最後一個 ⇒ 紅
    //      ・藏到第三格 ⇒ 上面的「剛好兩格」已經先擋掉
    // ⚠️ **連結 label 只准 `契約：<領域名>・<節標題>`**（Codex #384 r35 立、#639 擴一格）：
    //    把整段契約原文塞進 label（`[契約：整段原文](…)`）畫面上完整顯示，
    //    而舊的摘要計算會把整個連結剝掉 ⇒ 索引長回原文而護欄全綠。
    //    #639 起 label 多了「・<節標題>」那一段——**它不是手寫的**：
    //    下面那一題（索引列整行由契約決定）會把整行逐字比對回契約，
    //    所以節標題塞不進別的東西。這裡只擋形狀，讓錯誤訊息停在近處。
    //    ⚠️ 這一條**只擋形狀，不擋內容**——內容由那一題負責。
    assert.match(m2[0], /^\[契約：[^\][()。，、；：！？\n]{1,12}・[^\][()\n]{1,40}\]\(/u,
      `${where} 的契約連結 label 不是 \`契約：<領域名>・<節標題>\` 的形式：${m2[0].slice(0, 70)}…\n`
      + '⚠️ label 是畫面上唯一顯示的文字——把內文塞進去，索引就長回原文了。\n'
      + '   節標題請**逐字**照契約那一節的標題，不要自己寫。');
    const cell2 = (cells[2] || '').replace(/\uE000/gu, '\\|').trimEnd();
    assert.ok(cell2.endsWith(m2[0]),
      `${where} 的契約連結不是第二格的最後一個東西：…${cell2.slice(-60)}\n`
      + '⚠️ 連結後面還有東西時，最常見的原因是它被包進了 code span（`` `[契約：…](…)` ``）——\n'
      + '   那只會渲染成 `<code>`，**不是連結**，索引就指不到契約。');
    rows.push({ line, file: normalize(m2[1].startsWith('contracts/') ? `docs/${m2[1]}` : m2[1]), anchor: m2[2] });
  });
  return rows;
}

/** 契約檔裡的每一個標題段落（`##` 與 `###` 都算）。 @param {string} file */
function sectionsOf(file) {
  const md = read(file);
  assertHeadingForm(file, md);   // 只有契約檔的 anchor 承重 ⇒ 標題形式的門只裝在這裡
  const heads = [...md.matchAll(/^#{2,3} .+$/gm)];
  return heads.map((h, i) => {
    const start = /** @type {number} */ (h.index);
    const end = i + 1 < heads.length ? /** @type {number} */ (heads[i + 1].index) : md.length;
    const text = md.slice(start, end);
    const bs = text.indexOf(BODY_LABEL);
    return {
      title: h[0].replace(/^#+\s*/, ''),
      anchor: slug(h[0].replace(/^#+\s*/, '')),
      // 位移用**字串長度**算，不要手寫數字（r1 就是寫死 9、實際 11）
      body: bs < 0 ? '' : text.slice(bs + BODY_LABEL.length),
      // 「改這裡」＝**行首**那個標籤、到換行為止，而且**整節剛好一條**（#639；Grok 複審後掃抓到）。
      //
      // ⚠️ 原本用 `text.indexOf(TRIGGER_LABEL)` 取第一次出現、不管在不在行首、也不管有幾條。
      //    掃描器實測兩種打法，兩種都讓「索引與契約說不同的話」而整卷仍 16/16 綠：
      //      改法 A：同一節再加第二條 `**改這裡**：`——`indexOf` 只看第一條，第二條完全隱形。
      //      改法 B：在真的那一條**前面**插「先寫一句 **改這裡**：假的觸發詞」——它不在行首，
      //              但 `indexOf` 照樣抓到，於是索引可以照抄那句假的。
      //    ⇒ 判準改成：**只認行首**、而且**數量必須剛好 1**；不是 1 就回空字串，
      //      由用它的那一題 fail-closed（「沒有那一行 ⇒ 索引列的第一格就無從產出」）。
      trigger: (() => {
        const hits = [...text.matchAll(/^\*\*改這裡\*\*：(.*)$/gmu)];
        return hits.length === 1 ? hits[0][1].trim() : '';
      })(),
      /** 行首的「改這裡」有幾條——用它把「0 條」與「2 條以上」分開報，錯誤訊息才講得清楚。 */
      triggerCount: [...text.matchAll(/^\*\*改這裡\*\*：/gmu)].length,
    };
  });
}

const sorted = (/** @type {string[]} */ a) => [...a].sort();

test('拆分護欄｜manifest 必須涵蓋每一份契約（新拆一個領域就要在這裡登記）', () => {
  const onDisk = readdirSync(join(ROOT, 'docs/contracts'))
    .filter((f) => f.endsWith('.md') && f !== 'README.md')
    .map((f) => `docs/contracts/${f}`);
  assert.deepEqual(sorted(onDisk), sorted(Object.keys(MANIFEST)),
    'docs/contracts/ 底下的契約檔與 MANIFEST 的登記不一致。\n'
    + '⚠️ manifest 是宣告的真相——新拆一份契約就要在這裡登記，刪掉也要一起刪。\n'
    + '（r2 的假綠之一：契約檔整份刪掉，考題因為「從現有檔案反查」而完全不出聲。）');
  for (const e of Object.values(MANIFEST).flatMap((m) => m.exempt)) {
    assert.ok(EXEMPT_REASON[e], `exempt 的「${e}」沒有寫理由——豁免必須有名有姓，不然它就是後門`);
  }
});

test('拆分護欄｜契約標題不得含連結／圖片／HTML／entity／組合符，且 anchor 不可重複', () => {
  // ⚠️ 兩個 anchor 層的缺口（Codex #384 r13）：
  //   ①**重複標題**：GitHub 會給第二個 anchor 加序號，而我的 slug() 兩個算出來一樣
  //     ⇒ 兩列索引都導到第一節，第二條規則實際上沒有人指得到。
  //   ②**標題含連結／圖片／HTML entity／raw HTML**：GitHub 按**渲染後的文字**算 anchor，
  //     我的 slug() 按原始語法算 ⇒ 兩邊會不一樣，連結默默失效。
  //   兩個都用「禁止」關掉，比追著 GitHub 的 anchor 演算法跑實在。
  for (const file of Object.keys(MANIFEST)) {
    // ⚠️ **H1 也要算進來**（Codex #384 r14 的同一個範圍缺口）：檔名那一行也產生 anchor，
    //    它要是跟某節同名，裸 anchor 會被它搶走、那一節變成 `…-1`。
    const h1 = read(file).split('\n')[0].replace(/^#\s*/, '');
    const titles = [h1, ...sectionsOf(file).map((s) => s.title)];
    for (const t of titles) {
      assert.ok(!/[[\]<>&]/.test(t),
        `${file} 的標題「${t}」含有連結／HTML／entity 語法。\n`
        + '⚠️ GitHub 依**渲染後的文字**算 anchor，這裡依原始語法算——兩邊會不一樣，連結默默失效。\n'
        + '   契約標題請用文字，不要放連結／圖片／HTML／entity。');
    }
    // ⚠️ **標題不可含組合符，而且必須是 NFC 正規化形式**（Codex #384 r35）：
    //    自製的 `slug()` 只留 `\p{L}\p{N}`，會把 combining mark 丟掉；
    //    GitHub 的 anchor **會保留**它 ⇒ 兩邊算出來不一樣，索引默默指到舊 anchor。
    //    這不是刻意構造——複製貼上人名／外文（`á` 的分解式 `a`+U+0301）就會自然發生。
    //    ⇒ 不追著 GitHub 的 anchor 演算法跑，改成**關掉這個字元類別**（現況零改寫）。
    for (const t of titles) {
      assert.doesNotMatch(t, /\p{M}/u,
        `${file} 的標題「${t}」含 Unicode 組合符（分解式）。\n`
        + '⚠️ GitHub 算 anchor 時保留它、這裡的 slug() 會丟掉 ⇒ 索引連結默默指到別的地方。\n'
        + '   請改用預組合字元（NFC）。');
      assert.equal(t, t.normalize('NFC'),
        `${file} 的標題「${t}」不是 NFC 正規化形式——同上，兩邊 anchor 會算不一樣。`);
    }
    const anchors = titles.map((t) => slug(t));
    const dup = anchors.filter((a, i) => anchors.indexOf(a) !== i);
    assert.deepEqual(dup, [],
      `${file} 有重複的 anchor：${dup.join('、')}\n`
      + '⚠️ GitHub 會給第二個加序號，而這裡兩個算出來一樣 ⇒ 兩列索引都導到第一節。');
  }
});

test('拆分護欄｜契約裡的標題集合＝manifest 的 rules＋exempt（刪 marker 沒有用）', () => {
  // ⚠️ r2 的假綠：「是不是一條規則」原本靠「有沒有 `**記得同步這裡**：`」判斷，
  //    把 marker 與索引**一起**刪掉，正反兩邊同時消失、四題全綠（Codex 實測）。
  //    現在判準與文字特徵無關：**標題集合必須剛好等於宣告的清單**。
  for (const [file, m] of Object.entries(MANIFEST)) {
    const titles = sectionsOf(file).map((s) => s.title);
    assert.deepEqual(sorted(titles), sorted([...m.rules, ...m.exempt]),
      `${file} 的標題集合與 manifest 不符。\n`
      + '⚠️ 新增一條規則就要登記進 rules；刪掉一條就要一起刪。\n'
      + '   確定不是獨立規則的小節請放進 exempt **並在 EXEMPT_REASON 寫理由**。');
  }
});

test('拆分護欄｜rules 與 docs/sync-index.md 索引列**雙向**一一對應', () => {
  const rows = indexRows();
  for (const [file, m] of Object.entries(MANIFEST)) {
    const declared = m.rules.map((r) => slug(r));
    // ⚠️ 用**排序後的陣列**比對，不是 Set（Codex #384 r7）：
    //    Set 會把「同一條規則出現兩列索引」吃掉，而重複列正是真實的維護手滑
    //    （複製一列改一改忘了刪原本那列），讀的人照到哪一列是碰運氣。
    const pointed = rows.filter((r) => r.file === normalize(file)).map((r) => r.anchor);
    assert.deepEqual(sorted(pointed), sorted(declared),
      `${file} 的索引列與 manifest 的 rules 不是一一對應。\n`
      + `  同步點索引指過來的：${sorted(pointed).join('、') || '（無）'}\n`
      + `  manifest 宣告的：${sorted(declared).join('、')}\n`
      + '⚠️ 少一個＝那條規則變成孤兒（改到相關檔案的人不會被導過去）；\n'
      + '   多一個＝索引指到不存在的段落（連結會落在檔頭）。');
  }
});

test('⭐ 拆分護欄｜索引列**整行由契約決定**（第一格＝改這裡、第二格只有指路，兩格都不准手寫）', () => {
  // ## 這一題取代了什麼（#639）
  //
  // 原本這裡守的是「摘要要比契約內文短 40%」——那是**妥協**：索引可以留一段人寫的濃縮，
  // 只要不要長到接近整段。實際狀況是 **88 列裡有 78 列真的留了摘要**，而量過之後
  // **沒有一段是契約內文的逐字複本**——它們是**人寫的第二份**，會各自漂。
  //
  // 比例門擋得住「長回整段」，擋不住「短短一句但講錯」。所以判準換成**逐字相等**：
  //   第一格 ＝ 契約那一節的 `**改這裡**` 那一行（逐字）
  //   第二格 ＝ 只有指路，連結文字是「契約：<領域>・<節標題>」
  // 兩格都從契約算得出來 ⇒ **索引不可能與契約說不同的話**。
  //
  // ⚠️ **代價寫明**：索引因此**大多不再告訴你「要注意什麼」**——那些話回到契約的「記得同步這裡」。
  //    ⚠️ **不是全部**：有些節的 `**改這裡**` 本身就帶著注意事項，那一部分仍留在索引第一格
  //    （Grok 複審後掃 #639 指出我原本寫「那句話只在契約裡」太滿）。
  //    換到的是「索引說的每一個字都來自契約」。裁示者 2026-09-23 選這一邊。
  //
  // ⚠️ 這一題**不驗**契約內文本身對不對，也不驗 `**改這裡**` 那一行寫得好不好——
  //    它只保證**兩邊不會各說各話**。
  for (const { line, file, anchor } of indexRows()) {
    const s = sectionsOf(file).find((x) => x.anchor === anchor);
    assert.ok(s, `${file} 找不到 anchor \`#${anchor}\` 的段落 ⇒ 上一題應該已經紅；這裡不放行`);
    assert.ok(s.body, `${file}#${anchor} 的段落沒有「${BODY_LABEL}」——契約被掏空了？`);
    assert.ok(s.trigger,
      `${file}#${anchor} 這一節**行首的**「${TRIGGER_LABEL}」有 ${s.triggerCount} 條（要剛好 1 條）⇒ 索引列的第一格無從產出。\n`
      + '⚠️ 0 條：那一節沒有這個標籤，或它沒有寫在行首（縮排、前面還有字都不算）。\n'
      + '⚠️ 2 條以上：不敢猜要拿哪一條當索引——**多出來的那條會完全隱形**，'
      + '契約可以說一套、索引寫另一套而考題全綠（Grok 複審後掃 #639 實測）。');
    const domain = MANIFEST[file].domain;
    const expected = `| ${s.trigger} | ——完整契約 → [契約：${domain}・${s.title}](${file.replace(/^docs\//, '')}#${anchor}) |`;
    assert.equal(line, expected,
      '索引列與契約對不上。**索引不准手寫**——整行由契約決定。\n'
      + '把下面這一行**逐字**貼回 docs/sync-index.md 取代那一列：\n'
      + expected + '\n'
      + `（來源：${file} 的「${s.title}」那一節）`);
    assert.ok(line.length <= MAX_INDEX_LEN,
      `索引行 ${line.length} 字元，超過上限 ${MAX_INDEX_LEN}。\n`
      + `⚠️ 索引已經是產出的 ⇒ 要縮就去縮 ${file} 那一節的「${TRIGGER_LABEL}」那一行。\n`
      + `實得：${line.slice(0, 120)}…`);
  }
});

test('⭐ 拆分護欄｜同步點清單那一節**整節的形狀**是固定的（不必懂 GFM，只要比對）', () => {
  // ## 這一題取代了什麼（#639 r6 的 F10 結論）
  //
  // 前三輪我一直在問「**這一行是不是 GFM 眼中的表格列**」——那要懂 GFM 怎麼解析，而我不懂：
  //   r4：表格列**不必以 `|` 開頭**，一行純文字也會變成一列
  //   r5：表格**裡面**的 `|---|---|` 不是表頭分隔線，是普通資料列
  //   r6：分隔線**也不必以 `|` 開頭**（`--- | ---` 合法）⇒ 整張表不會「活」起來
  // 三輪都是同一句話：「我沒想到 GFM 還能這樣寫」。**那是在重做一個 Markdown 剖析器**
  //（本倉庫 2026-08-03 結過：「要嘛真 parser 要嘛不走」；跑步機那條說「第二輪就該停」）。
  //
  // ⇒ **把問題反過來問**：不問「這一行是不是表格列」，改問「**這一節每一行是不是我預期的那一行**」。
  //   那一節的形狀本來就是固定的：說明文字 → 表頭 → 分隔線 → N 列索引（連續）→ 空行或節尾。
  //
  // ⚠️ **代價（刻意收緊，完整列出）**：那一節的職責就是那張索引表，所以——
  //   ・表頭與分隔線**一字不能改**（要改就得同時改這一題）
  //   ・**不能有第二張表**；前言與表後的散文**都不准出現 `|`**（行內程式碼、跳脫寫法裡的也算）
  //   ・N 列索引之間不准穿插空行、小標或說明
  //   ・表後面要接東西就得先空一行，而且那一行要**完全空**
  //   逐字固定的是「表頭＋分隔線＋N 列索引＋之後那一行」；前言與空行之後的散文**不在逐字射程內**
  //   ——這一句是射程，不是保證（#639 r7 F10 第③題）。
  // ⚠️ **但散文受的限制不只「不准含 `|`」**（#639 r8 #2 補）：下面抽索引列用的是 `LINK_RE`，
  //    所以**任何一行只要命中 `LINK_RE` 就會被抽進索引列**——把一個現有的契約連結寫進
  //    「參見 …」那種前言（就算完全不含 `|`），或寫進真空行之後的散文，都會讓下面①的
  //    連續 N 行比對對不上而轉紅。**不要把那兩塊當成「只要別打直線就自由」。**
  //    ⚠️ 實測（#639 r8 處置時自己跑的，帶對照組）：那兩發各讓 **4 題**一起紅（13 pass／4 fail）
  //    ——本題加上另外三題用到索引抽取的；同位置放**不含連結**的普通散文兩發都 17 pass ⇒
  //    紅的原因是連結，不是「多了一行」。
  //    ⚠️ **射程只到 inline 連結**（#640 r1 #2 抓到、我自己重驗）：`LINK_RE` 是行內 `[…](…)` 的形狀，
  //    **reference-style 的 `[契約：X][ref]`＋另一行 `[ref]: 目的地` 抓不到**（實測 17 pass、全綠）。
  //    所以這裡不可以寫成「任何契約連結」——**只有命中 `LINK_RE` 的那種**。
  // ⚠️ **不加 Markdown 剖析器、不加相依套件**——那正是上面說的「重做別人做好的東西」。
  const lines = read('docs/sync-index.md').split('\n');
  const start = lines.findIndex((l) => /^## .*同步點清單/u.test(l));
  assert.ok(start >= 0, 'docs/sync-index.md 找不到「同步點清單」那一節的標題 ⇒ 這一題自己壞了');
  let end = lines.findIndex((l, i) => i > start && /^## /u.test(l));
  if (end < 0) end = lines.length;
  const sec = lines.slice(start, end);

  // **表頭與分隔線自己也是固定形狀的一部分**——逐字釘死，不猜（#639 r7 補）。
  // r7 打法：在真表頭前面插「同步規則」（不含 `|`）、`|---|`、`|--- 手寫的相反規則 |` 三行，
  // 88 列索引一字不動。舊寫法把 `|---|` 當成表頭、把那條手寫規則當成分隔線豁免掉 ⇒ 三句全綠；
  // 而 GitHub 實際渲染成「表頭一欄＋89 個資料列」：手寫規則看得見，88 個契約連結全部不再渲染。
  const HEADER = SYNC_TABLE_HEADER;
  const SEPARATOR = SYNC_TABLE_SEPARATOR;
  const hi = sec.indexOf(HEADER);
  assert.ok(hi > 0,
    `那一節裡找不到**逐字**等於下面這一行的表頭：\n${HEADER}\n`
    + '⇒ 表頭不准改；真要改，先改本檔的 SYNC_TABLE_HEADER。');
  assert.equal(sec[hi + 1], SEPARATOR,
    `表頭（第 ${start + hi + 1} 行）的下一行必須**逐字**等於 ${JSON.stringify(SEPARATOR)}，`
    + `實得：${JSON.stringify(sec[hi + 1])}\n`
    + '⚠️ 這兩行是整節唯一兩個「含 `|` 但不是索引列」的豁免位置 ⇒ 不釘死就等於開一道後門。');

  const 索引列 = sec.filter((l) => LINK_RE.test(l));
  assert.ok(索引列.length >= 50, `那一節只找到 ${索引列.length} 列索引——抽取式壞了？`);

  // ①分隔線之後**連續**就是那 N 列索引：中間插進任何一行（含不帶 `|` 的純文字）都會對不上。
  // ⚠️ **它不檢查順序**——兩邊都是從同一節抽出來的，把某一列搬到別的位置仍然相等（實測仍綠）。
  //    那 N 列的排法是人排的、沒有獨立來源可比；而重排**不會讓索引說出跟契約不同的話**
  //    （每一列仍然逐字等於它自己那一節），所以這裡不擋它。
  const 實得 = sec.slice(hi + 2, hi + 2 + 索引列.length);
  assert.deepEqual(實得, 索引列,
    '同步點表的索引列**不是緊接在分隔線後面的連續 N 行** ⇒ 中間被插了東西。\n'
    + '⚠️ 插進去的那一行即使不含 `|`，GFM 照樣會把它渲染成表格的一列（第一格有字、第二格空）。');

  // ②第 N+1 行必須是空行或節尾
  const 之後 = sec[hi + 2 + 索引列.length];
  // ⚠️ 用 `=== ''` 不用 `.trim() === ''`：`trim()` 會把全形空白 U+3000、NBSP 也當成空的，
  //    但 GFM **不當**它們是空行 ⇒ 表格還活著，下一行純文字照樣變成一列（#639 r7 第 2 條實測）。
  //    這裡不去列舉「哪些字元算空白」（那又是在重做 GFM）——直接要求**完全空**。
  // ⚠️ **兩種紅法的原因不一樣，訊息不可以一概而論**（#639 r8 #1）：
  //    ・U+3000／NBSP ⇒ 表格**真的還活著**，後面那句話會被渲染成表格的一列（實測）。
  //    ・半形空白或 Tab ⇒ GFM 仍算空行、**表格會正常收尾**，後文渲染在表外的 `<p>`（審查者實測）。
  //      這種紅是**這裡的固定格式要求**擋的，不是渲染出錯——訊息裡不可以說成「表格還活著」。
  assert.ok(之後 === undefined || 之後 === '',
    `索引列之後那一行（第 ${start + hi + 2 + 索引列.length + 1} 行）不符合這裡要求的**完全空**：${JSON.stringify(之後)}\n`
    + '⚠️ 全形空白 U+3000 與 NBSP 會讓表格繼續活著、把後面那句話變成表格的一列；\n'
    + '   半形空白或 Tab 則表格會正常收尾，純粹是**這裡的格式要求**（本題不分辨哪些字元算空白）。\n'
    + '   要接著寫東西請先空一行——連一個空白都不要留。');

  // ③那一節其他任何一行都不准含 `|`（表頭與分隔線除外）
  const 多的 = sec
    .map((l, i) => ({ l, i }))
    .filter(({ i }) => i !== hi && i !== hi + 1 && (i < hi + 2 || i >= hi + 2 + 索引列.length))
    .filter(({ l }) => l.includes('|'))
    .map(({ l, i }) => `docs/sync-index.md:${start + i + 1}：${l.trim().slice(0, 60)}…`);
  assert.deepEqual(多的, [],
    '同步點清單那一節裡，索引表之外還有含 `|` 的行 ⇒ 那可能是第二張表或一列手寫規則，\n'
    + '**完全不受「整行由契約決定」那一題檢查**（#639 r4〜r6 實測四種打法）。\n'
    + `${多的.join('\n')}`);
});

test('⭐ 拆分護欄｜整份規則書只准有這一張同步點表（另開小節、續節、別的標題底下都算）', () => {
  // ## 為什麼有這一題
  //
  // 題名關鍵字「整節的形狀」那一題只看同步點清單那一節（從那個 `##` 到下一個 `## `）。
  // 打法是 #639 r4 第 2 條找到的：另開 `## 同步點清單（續）`、照抄表頭與分隔線，續表裡放一列
  // 沒帶契約連結的手寫規則。2026-10-07 把同樣的文件改法（`mutate.sh` 的 CA、CJ 兩條）配上加這一題
  // 之前的考題重跑，那一題與題名關鍵字「整行由契約決定」那一題都是綠的。
  // 裁示者 2026-10-07 裁 a，原話逐字：「補上這個洞：整份 AGENTS.md 只准有這一張同步點表，連另開小節塞進去的也算。」
  // ❓（2026-09-24 問）與 ⚖️ 貼在 #667；下面的範圍與判準是實作者的操作化，不是原話。
  //
  // ## 範圍為什麼是 RULE_DOCUMENTS
  //
  // 裁示原話寫「整份 AGENTS.md」，問的時候同步點表還住在 AGENTS.md；
  // #659 把它與其餘內容搬進 RULE_DOCUMENTS 那幾份，本檔的承重檢查照那一份清單跟著搬。
  //
  // ## 判準：不判斷「這一行是不是表格」，改問「那張表以外，有沒有長表格要用的東西」
  //
  // 理由同題名關鍵字「整節的形狀」那一題：判斷 GFM 表格等於重做剖析器。
  //   ・docs/sync-index.md（同步點表住的那一份）：表以外任何一行都不准有 `|`、`<`，
  //     也不准有「帶冒號的分隔線」：去掉行首的空白、引用記號 `>`、清單記號（不論縮排幾格、包幾層），
  //     再去掉所有空白之後，只剩 `-` 與 `:`、而且兩種都有的行。
  //     ⚠️ 第三樣是 GitHub `/markdown` 實測出來的（2026-10-07）：「甲／`:---:`／乙」三行
  //     渲染成一欄的表，**一個 `|` 都沒有**；分隔線換成 `:--` 也是表；換成 `---` 則是標題加段落。
  //     ⚠️ 剝前綴刻意不借 `stripContainers()`：它照 CommonMark 只認行首 0〜3 格空白的容器記號，
  //     清單續行裡縮排四格或 Tab 的引用（`    > :---:`）會原樣留下而漏掉，GitHub 照樣畫成表（#667 r1）。
  //     代價是程式碼區塊裡同形的一行也會被擋。
  //   ・其他幾份（合法地有別的表格）：不准出現同步點表的表頭字樣「改這裡」「記得同步這裡」，
  //     也不准出現索引列專用的連結寫法 `[契約：`。比對前先去掉 `*`、`_`、`~`、反引號與空白，
  //     所以把字拆成粗體（`改**這**裡`）也認得出來。docs/sync-index.md 表以外的行也套這兩樣。
  //
  // ## 擋不住什麼
  //   ・其他幾份檔裡，表頭用別的字、也沒帶 `[契約：` 的表：那幾份本來就有別的表，這裡分不出哪一張算同步點表。
  //   ・把表頭字樣用上面那幾個記號以外的方式拆開（例如 HTML entity、零寬字元）。
  //   ・docs/sync-index.md 裡不靠 `|`、`<`、帶冒號的分隔線也長得出表格的寫法：本題只實測過上面那幾種，不宣稱窮舉。
  //   ・RULE_DOCUMENTS 以外的檔（契約、契約的 README、計畫文件）。
  const lines = read('docs/sync-index.md').split('\n');
  const hi = lines.indexOf(SYNC_TABLE_HEADER);
  assert.ok(hi >= 0 && lines[hi + 1] === SYNC_TABLE_SEPARATOR,
    'docs/sync-index.md 找不到逐字的同步點表表頭＋分隔線 ⇒ 這一題劃不出「那一張表」，不放行：\n'
    + `${SYNC_TABLE_HEADER}\n${SYNC_TABLE_SEPARATOR}`);
  // 那一張表＝表頭、分隔線、緊接著的連續索引列；列與列之間插了什麼由「整節的形狀」那一題擋。
  let end = hi + 2;
  while (end < lines.length && LINK_RE.test(lines[end])) end += 1;

  /** @param {string} s */
  const 去記號 = (s) => s.replace(/[*_~`\s]/gu, '');
  /** @type {string[]} */
  const 多的 = [];
  for (const file of RULE_DOCUMENTS) {
    const isIndex = file === 'docs/sync-index.md';
    const ls = isIndex ? lines : read(file).split('\n');
    ls.forEach((line, i) => {
      if (isIndex && i >= hi && i < end) return;
      /** @type {string[]} */
      const why = [];
      const flat = 去記號(line);
      if (flat.includes('改這裡') || flat.includes('記得同步這裡')) why.push('同步點表的表頭字樣');
      if (flat.includes('[契約：')) why.push('索引列專用的連結寫法 `[契約：`');
      if (isIndex) {
        if (line.includes('|')) why.push('直線 `|`');
        if (line.includes('<')) why.push('`<`');
        const bare = line.replace(/^(?:\s|>|[*+-](?=\s)|\d{1,9}[.)](?=\s))*/u, '').replace(/\s/gu, '');
        if (/^[:-]+$/u.test(bare) && bare.includes(':') && bare.includes('-')) why.push('帶冒號的分隔線（不用 `|` 也會長出表格）');
      }
      if (why.length) 多的.push(`${file}:${i + 1}（${why.join('、')}）：${line.trim().slice(0, 60)}`);
    });
  }
  assert.deepEqual(多的, [],
    `整份規則書（RULE_DOCUMENTS）只准有一張同步點表＝docs/sync-index.md 第 ${hi + 1}〜${end} 行那一張。\n`
    + '下面這幾行在那張表以外，卻用了同步點表才會用的寫法（裁示者 2026-10-07 裁 a，原話與留痕見 #667）：\n'
    + `${多的.join('\n')}\n`
    + '怎麼修：\n'
    + '  ・要加一條同步點 ⇒ 在對應的契約加一節、登記進本檔的 MANIFEST，再在那一張表裡加一列連到那一節；\n'
    + '    連結指對那一節、其餘內容對不上時，題名關鍵字「整行由契約決定」那一題會印出該貼的那一行。\n'
    + '  ・只是要寫說明 ⇒ docs/sync-index.md 表以外別用 `|`、`<` 與帶冒號的分隔線；\n'
    + '    每一份都別用「改這裡」「記得同步這裡」與 `[契約：` 這種同步點表專用的寫法，改用一般說法或一般連結。\n'
    + '  ・真的需要第二張同步點表 ⇒ 那是裁示者裁掉的事，先問他，不要改這一題。');
});

test('⭐ 拆分護欄｜用名字指到同步點清單的句子，那個名字必須真的在表上（#639）', () => {
  // ## 為什麼有這一題
  //
  // `AGENTS.md` 與其搬出的領域文件用**名字**指路：「索引見同步點清單「X」列」。
  // 它們指的是索引列的第一格或契約那一節的標題——**而那兩個都會改**。
  // #639 把索引整行改成由契約產出時，「本機檔案操作經櫃檯」那一句當場指不到
  //（新的名字多了「一律」兩個字）。**指路寫的是位置、不是內容，所以內容的 grep 抓不到它。**
  //
  // ⚠️ **射程（兩層，都要講）**：
  //   ①**抽取式只認緊接的寫法** `同步點清單「X」`。中間夾空白（`同步點清單 「X」`）
  //     或換行寫，這一題就**抽不到那一句**（審查者 r1 #2 實測：改成夾空白，16/16 仍全綠）。
  //     **不宣稱**偵測得到所有自然語言指路；要那個得寫半個 Markdown／中文剖析器，不划算。
  //     `refs.length >= 5` 是**數量絆線**，不是「抽取式整個壞掉」才紅：現有九句，
  //     **漏抽四句仍綠、漏抽五句才紅**——它不保證逐句都被抽到（審查者 r2 #1 實測）。
  //   ③**比對口徑是子字串**：拿抽到的名字對「第一格的 Markdown 原文」與「連結 label 裡的節標題」
  //     做 `includes()`，不是可見文字的完整相等。所以 `同步點清單「機密」`、甚至
  //     `同步點清單「**」`（只對上粗體記號）都會過——**沒有名叫「**」的規則**（同上實測）。
  //   ②抽到之後**只驗名字在表上找得到**，**不驗**它指的是不是**對的**那一列
  //     （同名兩列、或指到語意不符的那一列，這一題都看不出來）。
  const md = RULE_DOCUMENTS.map(read).join('\n');
  const rows = indexRows();
  const 可指的 = new Set();
  for (const { line } of rows) {
    const cells = line.replace(/\\\|/gu, '\uE000').split('|');
    可指的.add((cells[1] || '').trim());                                    // 第一格
    const t2 = /\[契約：[^・\]]+・([^\]]+)\]/u.exec(line);
    if (t2) 可指的.add(t2[1].trim());                                       // 連結 label 裡的節標題
  }
  const refs = [...md.matchAll(/同步點清單「([^」]+)」/gu)].map((m) => m[1]);
  assert.ok(refs.length >= 5, `只找到 ${refs.length} 句「同步點清單「X」」——抽取式壞了？`);
  const 指不到 = [...new Set(refs)].filter((r) => ![...可指的].some((c) => c.includes(r)));
  assert.deepEqual(指不到, [],
    '這幾個名字在同步點清單上找不到 ⇒ 共同入口或搬出文件裡那句指路是**死路標**。\n'
    + '⚠️ 索引列的第一格與節標題都由契約決定（上一題），所以**要改的是指路那句話**，不是索引。\n'
    + `指不到：${指不到.join('、')}`);
});

test('拆分護欄｜README 領域小節的檔案集合＝manifest 的 files（精確路徑，不接受冒充）', () => {
  // ⚠️ r2 的假綠：原本用 basename 子字串比對，`lib/store-rules.js` 可以替
  //    缺掉的 `lib/services/store-rules.js` 冒充過關。現在只認**完整路徑**的精確集合相等。
  const readme = read('docs/contracts/README.md');
  // ⚠️ 判準用**解析後的連結目標**，不是原始字串（Codex #384 r6 High）：
  //    `|前端功能…|`（合法的無空格表格列）與 `[frontend-features.md](./frontend-features.md)`（等價相對路徑）
  //    都繞得過「以 `| ` 開頭」＋「含 `(檔名)`」這種字面比對，於是矛盾的重複列照樣過關。
  const rows = readme.split('\n').filter((l) => l.trim().startsWith('|') && /\.md\)/.test(l));
  // ⚠️ 連結要**相對該檔所在目錄解析**，不能只比 basename（Codex #384 r7）：
  //    把 README 的 `(frontend-features.md)` 寫成 `(docs/contracts/frontend-features.md)`
  //    ——那是從 AGENTS 複製路徑到子目錄 README 的真實手滑——實際會連到
  //    `docs/contracts/docs/contracts/…`（不存在），只比 basename 卻看不出來。
  /** @param {string} l */
  const targetsOf = (l) => [...l.matchAll(/\]\(([^)#]+\.md)(?:#[^)]*)?\)/g)]
    .map((m) => normalize(join('docs/contracts', m[1])));
  for (const [file, m] of Object.entries(MANIFEST)) {
    const base = /** @type {string} */ (file.split('/').pop());
    // ⚠️ **剛好一列**（Codex #384 r5 High）：原本用 `rows.find()` 只驗第一列，
    //    於是在正確列後面再加一條「同一份契約、沒有任何責任檔」的矛盾路由，六題照樣全綠。
    //    路由表有兩列指向同一份契約時，讀的人會照到哪一列是碰運氣。
    //    2026-09-03 改成一行一檔之後，路由列只剩「領域／範圍／契約檔」三格、責任檔案搬進
    //    `### <領域名>` 小節——「剛好一列」照守（它是三邊判準的那一邊），檔案集合改從小節抽。
    const matched = rows.filter((r) => targetsOf(r).includes(normalize(file)));
    assert.equal(matched.length, 1,
      `${file} 在 README 路由表對應到 ${matched.length} 列（必須剛好 1 列）。\n`
      + '0 列＝那個領域的規則沒人會被導到；2 列以上＝讀的人照到哪一列是碰運氣。');
    const listed = sectionFiles(readme, m.domain);
    assert.deepEqual(sorted([...new Set(listed)]), sorted(m.files),
      `${base} 的 README「${m.domain}」小節與 manifest 的 files 不一致。\n`
      + '⚠️ README 硬規則①：已拆領域的檔案清單＝**宣告的責任集合**（下限，不是窮舉）。\n'
      + `  小節有、manifest 沒有：${listed.filter((f) => !m.files.includes(f)).join('、') || '（無）'}\n`
      + `  manifest 有、小節沒有：${m.files.filter((f) => !listed.includes(f)).join('、') || '（無）'}`);
    for (const f of m.files) {
      assert.ok(existsSync(join(ROOT, f)), `${base} 的 files 列了不存在的檔案 ${f}`);
    }
  }
});


test('⭐ 小節切法自己要先會動：合法的收；#### 標題、* 清單、縮排、全形反引號、契約行誘餌都要丟例外', () => {
  const ok = ['### 甲', '', '契約：[a.md](a.md)', '', '- `lib/x.js`（說明）', '- `test/y.test.js`', '', '備註（不屬於單一檔案的句子）：', '- 〔順口一提 `lib/not-declared.js` 不算宣告〕', '', '### 乙', '契約：[b.md](b.md)'].join('\n');
  assert.deepEqual(sectionFiles(ok, '甲'), ['lib/x.js', 'test/y.test.js'], '合法小節要收，備註句裡的路徑不算宣告。');
  const nested = ['### 甲', '契約：[a.md](a.md)', '- `lib/x.js`（`esc` 的實作本體，`app.js` 原樣 re-export）〔#409 補宣告（彈窗下拉（通用））〕 〔第二個標籤〕', '### 乙', '契約：[b.md](b.md)'].join('\n');
  assert.deepEqual(sectionFiles(nested, '甲'), ['lib/x.js'], '尾段由巢狀群組組成、群組裡提到 basename，是合法說明。');
  const bad = {
    '#### 四級標題把宣告切出小節': ['### 甲', '契約：[a.md](a.md)', '#### 額外宣告', '- `lib/x.js`'],
    '* 清單記號': ['### 甲', '契約：[a.md](a.md)', '* `lib/x.js`'],
    '縮排的清單': ['### 甲', '契約：[a.md](a.md)', '  - `lib/x.js`'],
    '全形反引號': ['### 甲', '契約：[a.md](a.md)', '- ｀lib/x.js｀'],
    '契約行不是第一個非空行': ['### 甲', '- `lib/x.js`', '契約：[a.md](a.md)'],
    '兩行契約（第一行指錯、第二行誘餌）': ['### 甲', '契約：[b.md](b.md)', '契約：[a.md](a.md)', '- `lib/x.js`'],
    '契約行兩邊檔名不同': ['### 甲', '契約：[a.md](b.md)', '- `lib/x.js`'],
    '普通內文行（既不是宣告也不是備註）': ['### 甲', '契約：[a.md](a.md)', '這一行看起來像說明 `lib/x.js`'],
    '一行塞兩個路徑 code span（Codex r2）': ['### 甲', '契約：[a.md](a.md)', '- `lib/x.js`、`server.js`（一行宣告兩檔）'],
    '括號說明裡再藏一個路徑 code span': ['### 甲', '契約：[a.md](a.md)', '- `lib/x.js`（另見 `lib/y.js`）'],
    '行尾裸寫第二個檔名（Codex r4）': ['### 甲', '契約：[a.md](a.md)', '- `lib/x.js` server.js'],
    '第二個 code span 不在 REPO_PATH 形狀裡（Codex r4）': ['### 甲', '契約：[a.md](a.md)', '- `lib/x.js` `AGENTS.md`'],
    '群組之間夾了說明文字': ['### 甲', '契約：[a.md](a.md)', '- `lib/x.js`（說明）順帶一句〔標籤〕'],
    '括號沒閉合': ['### 甲', '契約：[a.md](a.md)', '- `lib/x.js`（說明'],
    '備註行的群組外放路徑（Codex r5）': ['### 甲', '契約：[a.md](a.md)', '- `lib/x.js`', '- 〔補充說明〕 `server.js`'],
    '備註行的群組沒閉合': ['### 甲', '契約：[a.md](a.md)', '- `lib/x.js`', '- 〔補充說明'],
  };
  for (const [name, lines] of Object.entries(bad)) {
    assert.throws(() => sectionFiles([...lines, '### 乙', '契約：[b.md](b.md)'].join('\n'), '甲'), `「${name}」應該要紅。`);
  }
});

test('⭐ 頁首宣告判準自己要先會動：整行錨定的收；名詞例句、拿掉 README 連結、片語出現兩次都要丟例外', () => {
  const good = '# 契約：甲\n\n> 本檔是契約。\n> **適用檔案清單＝[README.md](README.md)「甲」節的責任檔案清單（單一真相）**——命中就必讀本檔。\n\n## 第一條\n內文。\n';
  assert.equal(headerDeclaration(good, 'fixture'), '甲', '合法頁首要回傳領域名。');
  const bad = {
    '名詞例句（Codex r2）': good.replace(/^> \*\*適用檔案清單＝.*$/mu, '> 這不是本檔的適用檔案宣告，只是名詞例句：「甲」節的責任檔案清單。'),
    '拿掉 README 連結': good.replace('[README.md](README.md)', 'README'),
    '片語在內文再出現一次': good + '\n順帶一提「甲」節的責任檔案清單。\n',
    '宣告掉到第一個 ## 之後': good.replace('> **適用檔案清單', '> 引言\n\n## 第零條\n> **適用檔案清單'),
    '不是引用行（沒有 > ）': good.replace('> **適用檔案清單', '**適用檔案清單'),
  };
  for (const [name, text] of Object.entries(bad)) assert.throws(() => headerDeclaration(text, 'fixture'), `「${name}」應該要紅。`);
});

/**
 * 登記區的拓樸（Codex #567 r5）：只驗五個已知小節，等於沒封住「小節之外」——在兩個合法小節之間加 `### 額外責任`
 * 再放一行檔案、或把檔案行放在第一個合法 `###` 之前，五題照樣綠。⇒ 兩條封口：①登記區（`## 各領域的責任檔案` 起）
 * 裡的 `### ` 標題集合**精確等於** manifest 的 domains；②整份 README 裡任何**檔案形狀**的行（清單記號＋路徑 code span）
 * 都必須落在其中一個合法小節裡。純函式，可探針。
 * @param {string} readme @param {string[]} domains
 */
function registryTopology(readme, domains) {
  const lines = readme.split('\n');
  const start = lines.findIndex((l) => /^## 各領域的責任檔案/u.test(l));
  assert.ok(start >= 0, 'README 找不到「## 各領域的責任檔案」登記區標題。');
  const h3 = lines.slice(start + 1).filter((l) => l.startsWith('### ')).map((l) => l.slice(4));
  assert.deepEqual(sorted(h3), sorted(domains),
    `登記區的 ### 標題集合必須精確等於 manifest 的 domains。\n  多出來的：${h3.filter((d) => !domains.includes(d)).join('、') || '（無）'}\n  缺少的：${domains.filter((d) => !h3.includes(d)).join('、') || '（無）'}`);
  const fileShaped = new RegExp(`^\\s*[-*+]\\s*\`(?:${REPO_PATH.source})\``, 'u');
  let current = /** @type {string | null} */ (null);
  lines.forEach((l, i) => {
    if (l.startsWith('### ')) current = l.slice(4);
    else if (/^#{1,2}\s/u.test(l)) current = null;
    if (fileShaped.test(l) && (current === null || !domains.includes(current))) {
      assert.fail(`README 第 ${i + 1} 行是檔案形狀的行，卻不在任何合法小節裡（所在：${current ?? '（小節之外）'}）：「${l.slice(0, 80)}」`);
    }
  });
}

test('⭐ 登記區拓樸自己要先會動：### 集合＝domains 才收；多一個小節、少一個小節、小節外的檔案行都要丟例外', () => {
  const base = ['# 路由表', '', '## 各領域的責任檔案（一行一檔）', '', '### 甲', '契約：[a.md](a.md)', '- `lib/x.js`', '', '### 乙', '契約：[b.md](b.md)', '- `test/y.test.js`'];
  assert.doesNotThrow(() => registryTopology(base.join('\n'), ['甲', '乙']));
  const bad = {
    '多一個未知小節（Codex r5）': [...base.slice(0, 8), '### 額外責任', '- `server.js`', '', ...base.slice(8)],
    '少一個小節': base.slice(0, 8),
    '第一個合法 ### 之前就有檔案行（Codex r5）': [...base.slice(0, 4), '- `server.js`', ...base.slice(4)],
    '## 之下（小節外）的檔案行': [...base, '', '## 附錄', '* `lib/z.js`'],
  };
  for (const [name, lines] of Object.entries(bad)) assert.throws(() => registryTopology(lines.join('\n'), ['甲', '乙']), `「${name}」應該要紅。`);
});

test('⭐ 拆分護欄｜README 登記區拓樸：### 集合＝manifest domains，檔案形狀的行都在合法小節裡', () => {
  registryTopology(read('docs/contracts/README.md'), Object.values(MANIFEST).map((m) => m.domain));
});

test('⭐ 拆分護欄｜README 各領域小節與 manifest 的 files 都要依路徑排序、不重複（一行一檔的理由就是這個）', () => {
  // 2026-09-03（流程體檢）：以前整個領域的責任檔案擠在路由表**同一格**，兩支 PR 各加一個檔案
  //    就撞在同一行 → 被迫 rebase → head 變 → 複審結論閘失效、重拿一張「通過」。
  //    一行一檔只解決「落在不同行」；**沒有排序**的話兩支都往清單尾巴加，還是同一個 hunk。
  //    所以排序是這一題真正守的東西：比較方式＝JS 字串的 `<`（與 `sorted()` 用的預設 `sort()` 同序）。
  // ⚠️ 只驗「清單內的順序」；兩支 PR 加的檔案剛好相鄰時 git 仍會報衝突，這一題擋不了那種。
  const readme = read('docs/contracts/README.md');
  for (const [file, m] of Object.entries(MANIFEST)) {
    /** @type {[string, string[]][]} */
    const both = [[`README「${m.domain}」小節`, sectionFiles(readme, m.domain)], [`${file} 的 manifest files`, m.files]];
    for (const [name, arr] of both) {
      const dup = arr.filter((p, i) => arr.indexOf(p) !== i);
      assert.deepEqual(dup, [], `${name} 有重複：${dup.join('、')}`);
      const bad = arr.findIndex((p, i) => i > 0 && !(arr[i - 1] < p));
      assert.equal(bad, -1, bad < 0 ? '' : `${name} 沒有依路徑排序：「${arr[bad - 1]}」後面接著「${arr[bad]}」。\n`
        + '請照 JS 字串順序（`[...files].sort()`）排好——這正是兩支 PR 同時加檔不撞行的前提。');
    }
  }
});

test('⭐ 拆分護欄｜契約頁首必須精確指向**自己**的 README 節（三邊的第三邊）', () => {
  // ⚠️ Codex #384 r35 ④：manifest ↔ README 的集合相等一直有守，但**契約檔這第三邊沒人驗**。
  //    它把「前端功能」契約的頁首改成「適用檔案清單＝README『投資與 SEC』列」，7/7 全綠——
  //    也就是三份契約可以互相指錯，而三邊一致的承諾其實只成立兩邊。
  const readme = read('docs/contracts/README.md');
  const rows = readme.split('\n').filter((l) => l.startsWith('|'));
  for (const file of Object.keys(MANIFEST)) {
    const base = file.replace('docs/contracts/', '');
    // 2026-09-03 起責任檔案住在 README 的 `### <領域名>` 小節，頁首字樣從「路由表「X」列」改成「「X」節的責任檔案清單」。
    // ⚠️ 釘位＋唯一（Codex #567 r1 High③）：r1 版用未錨定正規式掃全文——把真頁首改成普通引用句、內文順帶出現
    //    「「前端功能」節的責任檔案清單」照樣綠。⇒ 只在**引言區**（第一個 `## ` 之前）找，而且整檔剛好一次。
    //    r2 再收：片語不夠，要**整行錨定**的宣告形狀（headerDeclaration，純函式、有探針題）。
    const declared = [null, headerDeclaration(read(file), file)];
    const row = rows.find((l) => l.includes(`](${base})`));
    assert.ok(row, `README 路由表沒有指向 ${base} 的那一列`);
    // 小節自己也要指回同一份契約（否則「### 前端功能」底下寫著 `契約：[investment-sec.md]` 三邊照樣綠）。
    const section = domainSection(readme, MANIFEST[file].domain);
    // domainSection 已保證第一個非空行是 `契約：[x](x)` 且整節剛好一行；這裡驗它指的是**這一份**。
    assert.ok(section.includes(`契約：[${base}](${base})`),
      `README「${MANIFEST[file].domain}」小節少了 \`契約：[${base}](${base})\` 這一行（小節與路由列要指向同一份契約）。`);
    // ⚠️ **精確相等，不是 startsWith**（Codex #384 r37）：把頁首「前端功能」改成「前端」
    //    照樣過——**題目寫「精確」而實作是前綴比對**，那本身就是一句不誠實的話。
    //    canonical 名稱宣告在 manifest，三邊都精確對它。
    const domain = (row.split('|')[1] || '').trim();
    assert.equal(declared[1], MANIFEST[file].domain,
      `${file} 頁首宣告的領域名「${declared[1]}」不等於 manifest 宣告的「${MANIFEST[file].domain}」。`);
    // ⚠️ **精確相等，連括號補充都不放行**（Codex #384 r39）：
    //    上一版允許 `canonical（…）`，於是 `前端功能（完全不同的領域）` 照樣過——
    //    **題名與註解寫「精確」，實作卻是受限制的前綴比對**，那又是一句不誠實的話。
    //    ⇒ README 第一格只留 canonical 名稱，範圍說明搬到第二格開頭（本輪一起改）。
    assert.equal(domain, MANIFEST[file].domain,
      `README 指向 ${base} 的那一列第一格是「${domain.slice(0, 30)}」，`
      + `但 manifest 宣告的領域名是「${MANIFEST[file].domain}」。\n`
      + '⚠️ 三邊（manifest／README 第一格／契約頁首）要對**同一個字串**，不接受任何後綴。\n'
      + '   範圍說明請寫在第二格。');
  }
});

test('拆分護欄｜契約內文提到的 repo 路徑，都要在 files 裡（提到新檔就強迫更新 manifest）', () => {
  for (const [file, m] of Object.entries(MANIFEST)) {
    const mentioned = mentionedPaths(read(file));
    const missing = [...mentioned].filter((f) => !m.files.includes(f));
    assert.deepEqual(missing, [],
      `${file} 的內文點名了這些檔案，但 manifest 的 files 沒有：\n  ${missing.join('\n  ')}\n`
      + '⚠️ 這是**下限**不是上限：契約用函式名或 API 路徑點到的檔案考題看不出來，\n'
      + '   那些仍然要靠人加進 files（Codex #384 r1／r2 兩輪各抓到一批）。');
  }
});

test('契約路徑抽取｜精確收版本檢查器，錯拼、偽副檔名與第二路徑仍拒絕', () => {
  const file = 'scripts/check-node-version.js';
  const section = line => ['### 甲', '契約：[a.md](a.md)', line].join('\n');
  assert.deepEqual(sectionFiles(section('- `' + file + '`'), '甲'), [file]);
  assert.deepEqual([...mentionedPaths('共用入口為 `' + file + '`。')], [file]);
  for (const invalid of ['scripts/check-node-versoin.js', 'scripts/check-node-version.jsx', 'scripts/check-node-version.js.bak', 'other/scripts/check-node-version.js']) {
    assert.throws(() => sectionFiles(section('- `' + invalid + '`'), '甲'));
    assert.deepEqual([...mentionedPaths('`' + invalid + '`')], []);
  }
  for (const line of ['* `' + file + '`', '  - `' + file + '`', '- `' + file + '` server.js', '- `lib/x.js`（`' + file + '`）', '- `' + file + '`、`lib/x.js`']) {
    assert.throws(() => sectionFiles(section(line), '甲'), line);
  }
});

/**
 * 去註解掃描器（堆疊式；字串／樣板字串／樣板插值裡的 `//` 不算註解）。
 *
 * 演算法與 `test/hosted-auth.test.js`、`test/form-options.test.js` 那兩支同源——本 repo 的考題
 * **不共用 helper 檔**（`test/` 底下任何 .js 都會被 `node --test` 當考題跑），所以這裡是刻意的區域副本。
 * 為什麼下面那題需要它：AGENTS.md 鐵則 9 的硬規則「掃原始碼的形狀考題**要先去掉註解**」，而本 repo 的註解
 * 極常**逐字引用舊程式碼**（`// 原本寫 from './modules/xxx.js'`）——不去註解就會掃到不存在的 import。
 * @param {string} src
 */
function stripComments(src) {
  let out = ''; let prev = '';
  /** @type {string[]} */ const stack = ['code'];
  /** @type {number[]} */ const interp = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i]; const n = src[i + 1];
    const st = stack[stack.length - 1];
    if (st === 'code' || st === 'interp') {
      if (c === '/' && n === '/' && prev !== '\\') { stack.push('line'); prev = ''; i++; continue; }
      if (c === '/' && n === '*' && prev !== '\\') { stack.push('block'); prev = ''; i++; continue; }
      if (c === '\'') stack.push('s1');
      else if (c === '"') stack.push('s2');
      else if (c === '`') stack.push('tpl');
      else if (st === 'interp') {
        if (c === '{') interp[interp.length - 1]++;
        else if (c === '}') {
          if (interp[interp.length - 1] === 0) { stack.pop(); interp.pop(); out += c; prev = c; continue; }
          interp[interp.length - 1]--;
        }
      }
      out += c; prev = c;
    } else if (st === 'line') {
      if (c === '\n') { stack.pop(); out += c; prev = ''; }
    } else if (st === 'block') {
      if (c === '*' && n === '/') { stack.pop(); i++; prev = ''; }
      else if (c === '\n') out += c;
    } else if (st === 'tpl') {
      out += c;
      if (c === '\\') { out += n ?? ''; i++; prev = ''; continue; }
      if (c === '`') stack.pop();
      else if (c === '$' && n === '{') { stack.push('interp'); interp.push(0); out += n; i++; }
      prev = c;
    } else {   // s1 / s2
      out += c;
      if (c === '\\') { out += n ?? ''; i++; prev = ''; continue; }
      if ((st === 's1' && c === '\'') || (st === 's2' && c === '"')) stack.pop();
      else if (c === '\n') stack.pop();   // 一般字串不跨行＝未終結防呆
      prev = c;
    }
  }
  return out;
}

/**
 * **已經被某個宣告過的正式程式 import 進來，但自己還沒有進任何契約 `files` 的模組**——存量清單。
 *
 * 這不是豁免名單，是**今天的欠帳**：每一項都代表「某份契約的責任集合裡有一個檔案靠它幹活，
 * 而讀那份契約的人不會被導到它」。清單裡的東西可以慢慢還（挑一個歸進某個領域，同時改 README 該領域小節
 * 與 manifest，然後從這裡刪掉）；**不可以默默變長**——變長就是又發生一次「兩邊一起漏列」。
 *
 * ⚠️ 為什麼不是「一次全部歸戶」：這批檔案該落在哪個領域是**人的判斷**（`icons.js`
 * 被十幾個頁面模組共用、`safe-map.js` 是後端共用底層），逐一決定要一支專門的 PR；
 * #409 是「彈窗下拉不可靜靜改資料」那一支，把整批檔案的歸屬順手決定掉會讓真正的改動看不見。
 * ⚠️ `theme.js` 原本也列在這段舉例裡，**#638 已經把它歸進前端功能**（那一支搬的正是
 * 「圖表色與 CSS 狀態色」那條規則，`theme.js` 就是它的承重點）——**還一筆就要從這段說明裡拿掉一筆**，
 * 否則這段會一直拿已經還掉的帳當「為什麼不還」的理由。
 */
const UNDECLARED_IMPORTED = [
  'lib/is-main.js',                          // ← server.js（「被直接執行還是被 import」判斷）
  'lib/routes/ib.js',                        // ← server.js（IB 端點掛載；投資契約點名的是 services/ib-sync.js）
  // lib/routes/route-helpers.js＝P0.5 轉正（錯誤 code 通道入收支契約「匯入密碼池」節）——欠帳清單只出不進
  'lib/routes/stock-fundamentals.js',        // ← server.js（SEC 端點掛載）
  'lib/safe-map.js',                         // ← 七個後端檔（原型污染安全的 Map 包裝＝安全承重件）
  'public/modules/file-util.js',             // ← cashflow.js／securities.js／transactions-import.js
  'public/modules/icons.js',                 // ← app.js ＋十七個頁面模組（共用圖示）
  'public/modules/month-select.js',          // ← cashflow.js／transactions.js
  'public/modules/settings-store-table.js',  // ← settings.js
  'public/modules/subscriptions-report.js',  // ← subscriptions.js
  'public/modules/tx-sort.js',               // ← settings.js／cashflow.js／securities.js／transactions.js
  'public/modules/workspace-tabs.js',        // ← stock-research-view.js（#415 森林頁籤引入；歸屬待定，合併 main 時入帳 2026-08-06）
];

test('⭐ 拆分護欄｜宣告過的正式程式 import 進來的模組，自己也要被宣告（關掉「兩邊一起漏列」的盲區）', () => {
  // ## 這一題補的是 #409 r6（2026-08-06）Codex 指出的盲區
  //
  // 上面那兩題（README 領域小節 == manifest 的 files、契約內文提到的路徑 ⊆ files）比的都是
  // **兩邊已經宣告的集合**。所以「README 與 manifest **一起**漏掉同一個檔案」是完全靜的——
  // 而本支 PR 就是這樣漏的：`public/modules/form-options.js` 與 `public/modules/html-escape.js`
  // 從 `public/app.js` 裡切出來、`app.js`／`settings.js`／`cashflow.js`／`transactions.js`
  // 都改成 import 它們，而兩邊都沒有登記 ⇒ 八題全綠。
  //
  // ## 判準：**import 關係是機械可查的責任傳遞**
  //
  // 某個檔案已經被宣告成某個領域的責任檔，它 import 進來的本地模組就承載著同一份責任
  //（把一段承重邏輯搬進新檔案＝最常見的走樣路徑，r6 的漏法就是它）。所以：
  //   「被宣告過的正式程式 import 進來的 `.js`」 **⊆** 「被宣告過的檔案 ∪ 上面那份存量清單」
  // 而且是**精確相等**（不是單向）：某一項被歸進契約、或那個 import 被拿掉時，
  // 清單必須跟著縮——否則欠帳清單自己會爛掉（列著早就還完的債）。
  //
  // ## ⚠️ 誠實劃界：它關掉的是**這一種**漏法，不是「漏宣告」這件事本身
  //
  // 擋得住：**從已宣告的檔案長出一個新模組而兩邊都沒登記**（本支的漏法、也是最常見的一種）。
  // 擋不住：
  //   ・**完全新增、沒有人 import 的東西**——新的 route 檔（只由 `server.js` 掛載算 import，
  //     但新的考題檔、新的文件、新的 seed 欄位不算）。
  //   ・**該不該屬於某個領域**：那是人的判斷，這一題只保證「它至少被某份契約明講過」。
  //   ・動態拼出來的路徑（`import('./modules/' + name + '.js')`）——判準看的是字面字串。
  //   ・來源刻意只收**正式程式**（`lib/`／`public/`／`server.js`）：考題 import 的東西不一定是
  //     那個領域的承重件（測試常為了組 fixture 去 import 共用的顏色表），把它們算進來只會製造噪音。
  const declaredFiles = new Set(Object.values(MANIFEST).flatMap((m) => m.files));
  const sources = [...declaredFiles]
    .filter((f) => f.endsWith('.js') && !f.startsWith('test/') && !f.startsWith('test-doubles/'));
  // 反面①：來源集合要真的有東西（manifest 若被掏空，下面整圈會「什麼都沒掃卻通過」）。
  assert.ok(sources.length >= 40,
    `受掃的正式程式只有 ${sources.length} 個（manifest 宣告的 .js），這個數字太小＝掃描範圍壞了`);
  // 反面②：**去註解器與 import 正規式的自檢，餵考題自己控制的 fixture**（不押正式程式的寫法細節）。
  //   ⚠️ 上一版（r6）把這道自檢釘在「`public/app.js` 必須逐字含 `from './modules/form-options.js'`」，
  //      **連引號樣式一起釘死** ⇒ 只把那一行的單引號改成雙引號（純風格、行為零差異、本 repo 的 eslint
  //      也沒有 quotes 規則）就轉紅，而訊息說「剝離器把正式程式吃掉了」＝**歸因完全錯**，
  //      下一個人會跑去 debug stripComments。（#409 r7（2026-08-06）Codex 實測。）
  //      fixture 是考題自己控制的字串，正式程式怎麼重構都不會製造假紅。
  //   ⚠️ fixture 兩種引號都放，而且**與下面那圈共用同一份正規式**：AGENTS.md 鐵則 9「掃原始碼的形狀
  //      考題要先去掉註解、**不可只認得一種寫法**」——r6 這一題自己就只認得單引號（Codex 實測的繞法：
  //      在已宣告的 `settings.js` 頂端用**雙引號** import 一個未宣告的新模組 → 九題全綠，
  //      同一顆突變改成單引號才紅）。這道 fixture 就是那個盲區的看門狗：漏掉任一種寫法就轉紅。
  //   ⚠️ 不可以改回「逐檔斷言至少有一個 import」——`lib/hosted.js` 這種純設定檔真的零 import（實測誤紅）。
  const importRe = () => /(?:\bfrom|\bimport)\s*\(?\s*(['"])(\.[^'"]+)\1/g;
  const probe = [
    '// import { 假貨 } from \'./ghost-line.js\';',
    '/* import { 假貨 } from "./ghost-block.js"; */',
    'import { a } from \'./single-quoted.js\';',
    'import { b } from "./double-quoted.js";',
    'const lazyA = () => import(\'./dyn-single.js\');',
    'const lazyB = () => import("./dyn-double.js");',
  ].join('\n');
  assert.deepEqual([...stripComments(probe).matchAll(importRe())].map((m) => m[2]),
    ['./single-quoted.js', './double-quoted.js', './dyn-single.js', './dyn-double.js'],
    '去註解器或 import 正規式壞了：註解裡的假 import 要被吃掉，而 import 的四種寫法'
    + '（靜態／動態 × 單引號／雙引號）都要認得——漏掉哪一種，那一種就是本題的盲區（改個引號就靜靜放行）');
  /** @type {Map<string, string[]>} 未宣告的模組 → 誰 import 它 */
  const undeclared = new Map();
  let edges = 0;
  for (const f of sources) {
    const src = stripComments(readFileSync(join(ROOT, f), 'utf8'));
    for (const m of src.matchAll(importRe())) {
      const target = normalize(join(dirname(f), m[2]));
      if (!target.endsWith('.js') || !existsSync(join(ROOT, target))) continue;
      edges++;
      if (declaredFiles.has(target)) continue;
      if (!undeclared.has(target)) undeclared.set(target, []);
      /** @type {string[]} */ (undeclared.get(target)).push(f);
    }
  }
  // 反面③：正規式要真的解析到 import（regex 寫壞時 edges 會是 0 而斷言照樣「通過」）。
  assert.ok(edges >= 100, `只解析到 ${edges} 條本地 import——這個 repo 遠不止這麼少，正規式壞了`);
  for (const f of UNDECLARED_IMPORTED) {
    assert.ok(existsSync(join(ROOT, f)), `存量清單列了不存在的檔案 ${f}——檔案刪掉／改名了就從清單刪掉`);
  }
  const detail = [...undeclared].map(([f, who]) => `  ${f}  ← ${who.join('、')}`).join('\n');
  assert.deepEqual(sorted([...undeclared.keys()]), sorted(UNDECLARED_IMPORTED),
    '「已宣告的正式程式 import 進來、自己卻沒被任何契約宣告」的集合變了。\n'
    + `實得：\n${detail || '  （空）'}\n`
    + '⚠️ **變多**＝又發生一次「README 與 manifest 一起漏列」（那正是這一題存在的理由）：\n'
    + '   請把新模組加進某份契約的 files **並同步 README 該領域小節**；真的還不決定歸屬，\n'
    + '   就把它明確寫進 UNDECLARED_IMPORTED（那是刻意的、看得見的欠帳，不是沉默）。\n'
    + '⚠️ **變少**＝有一筆欠帳還完了（或那個 import 被拿掉）：請把它從 UNDECLARED_IMPORTED 刪掉，\n'
    + '   否則清單會開始說謊。');
});

// 索引列那一題（#639 起）只管**表格裡帶契約連結的列**：它要求整行逐字等於契約算出來的那一行。
// 表格**外面**貼一段契約全文照樣是第二份副本、拆分等於沒發生——這題掃的就是那一塊以外的可見文字。
// 索引列＝「表格列（以 | 開頭）且帶契約連結」，與 indexRows() 的認法一致；表外一行就算掛了契約連結也不是索引列。
// 判準＝任何連續 W 字的逐字副本一定被抓（共同入口與搬出文件建 W-gram 集合、契約內文逐字滑動）；W 要高過合法的重疊
// （函式名清單那種；設門檻時量到 57 字，2026-09-04）。
test('共同入口與搬出文件的索引列以外不得出現契約內文的長段逐字副本（拆分不可被「表外貼全文」繞過）', () => {
  const W = 60;
  const hay = visibleText(RULE_DOCUMENTS.map(read).join('\n').split('\n').filter((l) => !(l.startsWith('|') && LINK_RE.test(l))).join('\n'));
  const grams = new Set();
  for (let i = 0; i + W <= hay.length; i++) grams.add(hay.slice(i, i + W));
  for (const file of Object.keys(MANIFEST)) {
    for (const s of sectionsOf(file)) {
      const body = visibleText(s.body);
      for (let i = 0; i + W <= body.length; i++) {
        const gram = body.slice(i, i + W);
        assert.ok(!grams.has(gram),
          `${file}#${s.anchor} 的內文有連續 ${W} 字逐字出現在共同入口或搬出文件的索引列以外：「${gram}」\n`
          + '⚠️ 索引列本身由題名關鍵字「整行由契約決定」那一題守著\n'
          + `   （外加 ${MAX_INDEX_LEN} 的硬上限——那是**整列原始碼**的 UTF-16 長度，不是畫面可見字數），\n`
          + '   但表格**外面**貼一段全文不在那一題的射程內——那就是第二份副本，拆分等於沒發生。');
      }
    }
  }
});
