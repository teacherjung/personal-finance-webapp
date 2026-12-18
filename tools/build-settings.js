#!/usr/bin/env node
// 從 settings.json 產生 PROJECT-SETTINGS.md。**那份說明是產物、不要手改。**
//
// 為什麼也做成產物：每一支機器都要讀專案設定。如果值只寫在那份 Markdown 裡，機器就得去解讀
// 表格；如果兩邊各存一份，就會漂——這份套件的案例簿裡，「同一條規矩寫在六個地方各漏一項」
// 是有代價的實例。所以值只有一份（settings.json），人讀的那份由它產生，考題比逐字元相同。
//
// 契約與字面編碼沿用 build-rules.js 那一套（所有 ASCII 標點一律跳脫，語法只能由範本提供）；
// ⚠️ 代價照實說：這份說明裡的字因此是純文字，不能用粗體或反引號之類的排版。
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { literal } = require('./build-rules.js');
// 平台介面的動作清單正本在 tools/platform.js，這裡只照它排版——不另抄一份會漂的名單
const { OPERATIONS } = require('./platform.js');

const { read, dataFile } = require('./settings-data.js');

const root = path.join(__dirname, '..');
const outFile = path.join(root, 'PROJECT-SETTINGS.md');

const LINE_BREAK = /[\n\r\u0085\u2028\u2029\v\f]/u;
const hasNul = (s) => String(s).includes('\u0000');
const STATES = ['未移植', '已安裝未啟用', '已啟用'];
// 風險級別只有這三種、從重到輕（規矩 D4 定的，不是專案的值）
const RISK_TIERS = ['高', '中', '低'];
const SCAN_CHOICES = ['掃', '不掃'];
const BINARY_EXT_RE = /^\.[A-Za-z0-9][A-Za-z0-9._+-]*$/u;

function customBinaryExtensions(data) {
  if (!data || typeof data !== 'object' || !Object.hasOwn(data, 'binaryExtensions')) return [];
  if (!Array.isArray(data.binaryExtensions)) {
    throw new Error('二進位副檔名設定（binaryExtensions）：必須是字串陣列（例如 [".bmp"]）');
  }
  return data.binaryExtensions.map((ext, i) => {
    if (typeof ext !== 'string' || ext.trim() !== ext || !BINARY_EXT_RE.test(ext)) {
      throw new Error(`二進位副檔名設定（binaryExtensions[${i}]）：必須是以「.」開頭的半形副檔名（例如 .bmp）`);
    }
    return ext.toLowerCase();
  });
}

function plain(value, what, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') throw new Error(`${what} 不是字串`);
  if (!allowEmpty && value.trim() === '') throw new Error(`${what} 是空的`);
  if (LINE_BREAK.test(value)) throw new Error(`${what} 裡有換行：它會跑出自己該待的位置`);
  if (hasNul(value)) throw new Error(`${what} 裡有空字元`);
  return literal(value);
}

/**
 * 一條指令（argv 陣列）排成說明書裡的一行。含空白、引號、反斜線、換行或空字串的那一格用 JSON 字串寫，
 * 換行就變成看得見的 \n——說明書那一格不能真的換行，但指令本身可以（搬家修正 r1 B1：合併範本的 --body
 * 要兩行，原本整條 join 起來送進「不准換行」的欄位，照套件倉庫的 README 抄完設定產生器就停在那裡）。
 * 只是顯示：執行用的永遠是 settings.json 裡的陣列本身。
 */
function argvText(argv) {
  return argv.map((a) => (typeof a === 'string' && a !== '' && !/[\s"'\\]/u.test(a) ? a : JSON.stringify(a))).join(' ');
}

function build(data) {
  customBinaryExtensions(data);
  const out = [
    '# 專案設定（每個使用這套架構的專案填一份；規矩本文與機器都從這裡取值）',
    '',
    '這是產物：值住在 settings.json，改完跑 node tools/build-settings.js。搬進專案後把每個「未設定」填掉；沒填的欄位＝那條規矩的機器退化成靠自覺。「填了設定」和「機器已啟用」是兩件事，最後一節逐支登記。',
    '',
    '本檔裡的指令是**展示**：一格一格用空白隔開，含空白、引號、反斜線或換行的那一格用 JSON 字串寫（例如換行寫成 \\n）。不要把展示文字直接貼進終端機跑——那樣 \\n 會變成字面的反斜線加 n；執行一律用 settings.json 裡的陣列、經工具入口。',
    '',
    '## 一、參與者識別值',
    '',
    'PR說明的「實作者」「複審者」兩欄、結論標頭與自評的角色格，填的是這裡的識別值，不是職稱。參與者可以登記三個以上：多一位就在下表多加一列（例如第三個 AI）。',
    '',
    `值域：${plain(data.identityDomain, '識別值值域')}`,
    '',
    '| 參與者 | 識別值 | 貼文帳號 |',
    '|---|---|---|',
  ];
  for (const p of data.participants) {
    out.push(`| ${plain(p.role, '參與者角色')} | ${plain(p.id, '識別值')} | ${plain(p.account, '貼文帳號')} |`);
  }
  out.push('', `貼文帳號資格：${plain(data.accountRule, '貼文帳號資格')}`, '');
  // 分工設定（A1）只排版、沒有機器讀它；要在這裡明寫——產生器不認得的欄位不會自己出現在說明書裡
  const division = data.defaultDivision || {};
  out.push(`分工設定（規矩 A1；裁示者沒有逐支指定時，PR說明的「實作者」「複審者」兩欄照這個填）：實作者＝${plain(division.implementer, '分工設定的實作者')}；複審者＝${plain(division.reviewer, '分工設定的複審者')}`, '');
  // 擁有者另登一欄、不從參與者的角色字樣去猜：裁示者可以由擁有者指定給別人（A1），快速通道（擁有者）（F12）的複審者卻一定是擁有者
  const owner = data.owner === undefined ? '未設定' : data.owner;
  if (typeof owner === 'string' && owner.trim() !== '未設定' && !(data.participants || []).some((p) => p && typeof p.id === 'string' && p.id.trim() === owner.trim())) {
    throw new Error(`擁有者「${owner}」不是上表登記的識別值`);
  }
  out.push(`擁有者（規矩 A1；快速通道（擁有者）由他當複審者，F12，結論閘認他的「通過」不要求固定小標）：${plain(owner, '擁有者識別值')}`, '');
  const assignments = require('./ruling-assignments.js').assignmentsOf(data);
  if (Object.hasOwn(data, 'rulingAssignments')) {
    out.push('### 裁示者指派（A1）', '', `預設選取模式：${assignments.some((a) => a.id === 'default') ? '明確時間表' : '舊設定相容模式'}。`, '', '指定範圍內交由該裁示者判斷；本人保留事項仍依規則。範圍語意與來源真偽由實作者及複審核對，工具只核登記、留痕路由與時間。標準留痕見 templates/ruling-record.md。', '');
    out.push('default 是全專案預設路由；其餘識別值只供明列範圍。依裁示建立時間選有效期，default 無有效期時回擁有者。未登記 default 時相容舊參與者角色的唯一裁示者；沒有則回擁有者，有多位則算不出來。換人保留舊期，不覆寫歷史。', '', '| 路由 | 裁示者 | 範圍 | 開始（含） | 結束（不含） | 指派來源 |', '|---|---|---|---|---|---|');
    for (const a of assignments) out.push(`| ${plain(a.id, '路由')} | ${plain(a.decider, '裁示者')} | ${plain(a.scope, '範圍')} | ${plain(a.from === null ? '舊制起點未載明' : a.from, '開始')} | ${plain(a.until === null ? '未結束' : a.until, '結束')} | ${plain(a.source, '來源')} |`);
    out.push('');
    if (!assignments.length) out.push('無另行登記的範圍指派。', '');
  }
  out.push('## 二、來源字串標準表（結論標頭的來源欄；寫作義務：跨輪次一字不改、不含會變的東西）', '');
  out.push('| 審查工具或工作階段 | 逐字來源字串 |', '|---|---|');
  for (const s of data.sources) {
    out.push(`| ${plain(s.tool, '審查工具')} | ${plain(s.string, '來源字串')} |`);
  }
  out.push('', '## 三、清單與正本的位置', '');
  out.push('| 項目 | 規矩 | 位置 |', '|---|---|---|');
  for (const l of data.locations) {
    out.push(`| ${plain(l.item, '項目')} | ${plain(l.rules, '規矩條號')} | ${plain(l.where, '位置')} |`);
  }
  const backlog = data.backlog || {};
  out.push('', `待辦清單（開工印待辦 tools/backlog-touch.js 讀它；規矩 F6）：${plain(backlog.file === undefined ? '未設定' : backlog.file, '待辦檔')} 的「${plain(backlog.section === undefined ? '未設定' : backlog.section, '待辦那一節的標題')}」那一節`);
  const downstream = (data.downstream && Array.isArray(data.downstream.projects)) ? data.downstream.projects : [];
  out.push('', `使用這個套件的專案（下游落後 tools/downstream-lag.js 讀它、開工時手動跑、只列不擋；只有套件倉庫要填，使用專案留空）：${downstream.length ? '' : '（沒有登記）'}`);
  for (const p of downstream) {
    const v = p.versionWithoutLock && p.versionWithoutLock !== '未設定' ? `；還沒裝 kit-lock.json 時用的版本 ${plain(p.versionWithoutLock, '下游版本碼')}（出處：${plain(p.versionWithoutLockFrom || '沒寫', '下游版本出處')}）` : '';
    out.push(`- ${plain(p.name, '下游名稱')}：${plain(p.repo, '下游倉庫')} 的 ${plain(p.branch, '下游分支')}${v}`);
  }
  out.push('', `主幹分支名（原閘寫死 main，規矩 H2、H3、H4）：${plain(data.mainBranch, '主幹分支名')}`, '');
  const sc = data.scanner || {};
  const scParticipant = sc.participant === undefined ? '未設定' : sc.participant;
  if (typeof scParticipant === 'string' && scParticipant.trim() !== '未設定' && scParticipant.trim() !== '無'
    && !(data.participants || []).some((p) => p && typeof p.id === 'string' && p.id.trim() === scParticipant.trim())) {
    throw new Error(`掃描者識別值「${scParticipant}」不是第一節登記的識別值`);
  }
  out.push('## 四、掃描發射者（規矩 A1、G1、G4）', '');
  out.push(`- 掃描者識別值：${plain(scParticipant, '掃描者識別值')}；怎麼起：${plain(sc.tool, '掃描者')}（沒有掃描者＝掃描表判要掃的那幾支，掃描紀錄寫「未執行：本專案無掃描者」，由下面指定的那一方記錄並轉正式；判不掃的照規矩 G1）`);
  out.push(`- 誰指派、登記在哪：${plain(sc.assignedBy, '掃描發射者的指派方式')}`);
  out.push(`- 兩方都起得了時：${plain(sc.tieBreak, '平手規則')}`);
  out.push(`- 沒有合格者時，誰記錄未執行、誰轉正式：${plain(sc.fallback, '無合格者時的替代')}`);
  out.push(`- 掃描用的最強模型（規矩 G1；換新模型只改這裡）：${plain(sc.strongest === undefined ? '未設定' : sc.strongest, '掃描的最強模型')}；最高推理：${plain(sc.maxEffort === undefined ? '未設定' : sc.maxEffort, '掃描的最高推理')}`);
  out.push(`- 掃描留言標頭的來源字串：${plain(sc.source === undefined ? '未設定' : sc.source, '掃描的來源字串')}；啟動指令樣板（tools/review-launch.js --scan 替換記號後印出）：${plain(sc.command === undefined ? '未設定' : sc.command, '掃描啟動指令樣板')}`);
  out.push('', '## 五、平台介面（規矩 E5、H1；閘要問平台的每一件事都走這裡）', '');
  out.push('套件只定「問什麼」與「答案長什麼樣」，每個動作填一條指令，指令要把答案印成約定形狀的 JSON。翻譯是這個專案的事，套件不碰任何平台的語彙。沒登記的動作被問到時一律不放行，不會回一個空答案假裝問過了。', '');
  out.push(`平台：${plain((data.platform && data.platform.name) || '未設定', '平台名稱')}；倉庫身分（指令裡的 {project}）：${plain((data.platform && data.platform.project) || '未設定', '倉庫身分')}；問平台前要清掉的選倉環境變數：${plain((data.platform && Array.isArray(data.platform.clearEnv) && data.platform.clearEnv.length) ? data.platform.clearEnv.join('、') : '（無）', '選倉環境變數')}`, '');
  out.push('| 動作 | 要問什麼 | 登記的指令 |', '|---|---|---|');
  const ops = (data.platform && data.platform.operations) || {};
  const unknown = Object.keys(ops).filter((k) => !(k in OPERATIONS));
  if (unknown.length) throw new Error(`平台介面登記了套件沒有定義的動作：${unknown.join('、')}`);
  for (const [name, op] of Object.entries(OPERATIONS)) {
    const cmd = Array.isArray(ops[name]) && ops[name].length ? argvText(ops[name]) : '未設定';
    out.push(`| ${plain(name, '動作名稱')} | ${plain(op.what, '動作說明')} | ${plain(cmd, `動作 ${name} 的指令`)} |`);
  }
  out.push('', '## 六、三關（規矩 E2、E3、H4；跨PR試合併閘在臨時工作資料夾（樹）裡跑的就是這幾條）', '');
  const checks = data.checks || {};
  const prep = Array.isArray(checks.prepareWorktree) ? checks.prepareWorktree : [];
  const cmds = Array.isArray(checks.commands) ? checks.commands : [];
  out.push(`- 臨時工作資料夾（樹）的準備指令（在新開的那一份裡跑一次，例如安裝相依；沒有就填「無」）：${plain(prep.length && prep[0] !== '未設定' ? argvText(prep) : (prep[0] || '未設定'), '臨時樹準備指令')}`);
  out.push('- 三關指令（依序跑、任一非零＝紅；每一條要自己保證執行環境跟合併後的工作資料夾（樹）一致——套件驗不到這件事）：');
  cmds.forEach((cmd, i) => {
    const argv = Array.isArray(cmd) ? cmd : [String(cmd)];
    out.push(`  ${i + 1}. ${plain(argvText(argv), `第 ${i + 1} 條三關指令`)}`);
  });
  // 兩個選填登記只排版、不驗值域（三關執行器跑的時候才驗，寫錯＝退 2）
  const mainWt = checks.mainWorktree === undefined ? '未設定' : checks.mainWorktree;
  const anchors = checks.indexAnchors === undefined ? ['未設定'] : checks.indexAnchors;
  out.push(`- 主目錄布局（只有三關執行器看；填「一般工作樹」＝從連結工作樹跑三關時，前後各問一次主目錄有沒有被判成裸倉庫、打不打得開；未設定＝不問）：${plain(mainWt, '主目錄布局')}`);
  out.push(`- 索引錨點（只有三關執行器看；填一串從根目錄算起的檔案路徑＝每一個都要在跑三關那棵樹的索引裡，前後各驗一次；未設定＝不驗）：${plain(Array.isArray(anchors) ? anchors.join('、') : anchors, '索引錨點')}`);
  out.push('', '## 七、禁區（規矩 B1；攔截器的判斷讀這裡，程式裡不寫任何禁區的名字）', '');
  const fb = data.forbidden || {};
  const joinList = (xs) => (Array.isArray(xs) && xs.length ? xs.join('、') : '（空）');
  out.push(`- 禁區叫什麼：${plain(fb.name || '未設定', '禁區名稱')}（未設定＝攔截器一律拒絕）`);
  out.push(`- 會動到禁區的連接器（servers；登記方式與判斷見「兩張樣式表」）：${plain(joinList(fb.servers), '禁區連接器')}`);
  out.push(`- 不會動到禁區的連接器（safeServers；登記方式與判斷見「兩張樣式表」）：${plain(joinList(fb.safeServers), '不碰禁區的連接器')}`);
  out.push(`- 個別准用的完整工具名（allowedTools；登記方式與判斷見「兩張樣式表」）：${plain(joinList(fb.allowedTools), '個別工具名')}`);
  out.push(`- 碰禁區連接器上准用的工具（allowlist；分工見「兩張樣式表」）：${plain(joinList(fb.allowlist), '唯讀名單')}`);
  out.push(`- 逐字拒絕的工具名：${plain(joinList(fb.deny), '拒絕清單')}`);
  out.push(`- 家族網的動詞：${plain(joinList(fb.verbs), '動詞')}；名詞：${plain(joinList(fb.nouns), '名詞')}；唯讀前綴（豁免到哪一道、代價與射程＝「兩張樣式表」，正本＝\`docs/money-guard-two-pattern-tables.md\`，本檔不重述）：${plain(joinList(fb.readPrefixes), '唯讀前綴')}\n- 兩張樣式表的條數：額外樣式 ${fb.patterns ? fb.patterns.length : 0} 條、patternsReadSafe ${fb.patternsReadSafe ? fb.patternsReadSafe.length : 0} 條（分工＝見「兩張樣式表」）`);
  out.push(`- 額外樣式（patterns）：${plain(joinList(fb.patterns), '額外樣式')}`);
  out.push(`- 額外樣式（patternsReadSafe）：${plain(joinList(fb.patternsReadSafe), 'patternsReadSafe')}`);
  out.push('', '## 八、合併後驗收分級（規矩 H6；分級工具讀這裡，只算不擋）', '');
  const acc = data.acceptance || {};
  out.push('| 級別（從最重到最輕） | 動作 |', '|---|---|');
  for (const t of (acc.tiers || [])) out.push(`| ${plain(t.id, '級別')} | ${plain(t.action, '動作')} |`);
  out.push('', '| 路徑家族（正規式） | 級別 |', '|---|---|');
  for (const f of (acc.families || [])) out.push(`| ${plain(f.pattern, '路徑家族')} | ${plain(f.tier, '家族的級別')} |`);
  out.push('', `沒列到的路徑一律當：${plain(acc.unknownTier || '未設定', '未知路徑的級別')}`, '');
  // 風險表跟第八節是兩張表、方向不同：同一個檔對合併後驗收可能最輕、對合併前的風險卻是高（例如工具）
  out.push('## 九、風險分級（規矩 D4；合併前算，跟第八節合併後的驗收是兩張不同的表）', '');
  const risk = data.risk || {};
  out.push('| 路徑家族（正規式） | 風險級別 |', '|---|---|');
  for (const f of (risk.families || [{ pattern: '未設定', tier: '未設定' }])) {
    if (f.tier !== '未設定' && !RISK_TIERS.includes(f.tier)) throw new Error(`風險表的路徑家族「${f.pattern}」標成「${f.tier}」，不在 ${RISK_TIERS.join('／')} 裡`);
    out.push(`| ${plain(f.pattern, '風險表的路徑家族')} | ${plain(f.tier, '風險表的級別')} |`);
  }
  out.push('', '沒列到的路徑算高（規矩 D4：判不出＝高）。', '');
  out.push('升級條件（內容碰到任一條，整支就算高）：', '');
  for (const r of (risk.raise || ['未設定'])) out.push(`- ${plain(r, '升級條件')}`);
  out.push('', '## 十、複審分級與掃描表（規矩 F2、G1；複審者的模型與推理見第十一節、掃描者的見第四節）', '');
  const tiers = data.reviewTiers || {};
  const strayTiers = Object.keys(tiers).filter((k) => !RISK_TIERS.includes(k));
  if (strayTiers.length) throw new Error(`複審分級表有不認得的級別：${strayTiers.join('、')}（只准 ${RISK_TIERS.join('／')}）`);
  out.push('| 風險級別 | 全審 | 只核差異 | 通過後照 F6 回頭改的那一輪（含掃描後的修改） |', '|---|---|---|---|');
  for (const t of RISK_TIERS) {
    const row = tiers[t] || {};
    const cell = (k, what) => plain(row[k] || '未設定', `${t}風險的${what}`);
    out.push(`| ${t} | ${cell('full', '全審')} | ${cell('diffOnly', '只核差異')} | ${cell('afterPassFix', '通過後那一輪')} |`);
  }
  // 掃不掃照路徑表判（G1；擁有者 2026-12-17「用 Codex 寬版」），跟風險級別是兩張表：一個檔對上幾列取「掃」，沒列到的算要掃
  out.push('', '掃描表（規矩 G1；一個路徑對上幾列，有一列是「掃」就掃；沒列到的路徑算要掃；整張是「未設定」＝沒登記，每支都掃）：', '');
  out.push('| 路徑家族（正規式） | 掃不掃 | 為什麼 |', '|---|---|---|');
  const scanFamilies = data.scanPaths === undefined ? [{ pattern: '未設定', scan: '未設定', why: '未設定' }] : (data.scanPaths || {}).families;
  // 空表跟壞表同一種：分級腳本讀到會當壞表、全部算要掃，這裡先擋下來，不印一張沒有列的表
  // 沒登記就填一筆「未設定」：整段拿掉雖然分級腳本照樣當沒登記（算要掃），設定形狀那一題會擋（#167 掃描第 3 條）
  if (!Array.isArray(scanFamilies) || !scanFamilies.length) throw new Error('掃描表（scanPaths.families）要是不空的陣列；還沒登記就留空白範本那一筆「未設定」');
  const unsetRows = scanFamilies.filter((f) => f && typeof f === 'object' && (f.pattern === '未設定' || f.scan === '未設定')).length;
  if (unsetRows && unsetRows < scanFamilies.length) throw new Error('掃描表有幾筆還是「未設定」、其餘填了：要嘛整張填好，要嘛整張留「未設定」');
  for (const f of scanFamilies) {
    if (!f || typeof f !== 'object') throw new Error('掃描表有一筆不是物件');
    if (f.pattern !== '未設定') {
      if (typeof f.pattern !== 'string' || !f.pattern.startsWith('^')) throw new Error(`掃描表有一筆樣式沒以 ^ 開頭：${JSON.stringify(f.pattern)}`);
      try { new RegExp(f.pattern, 'u'); } catch { throw new Error(`掃描表有一筆不是合法正規式：${f.pattern}`); }
    }
    if (!SCAN_CHOICES.includes(f.scan) && f.scan !== '未設定') throw new Error(`掃描表的路徑家族「${f.pattern}」標成「${f.scan}」，只准 ${SCAN_CHOICES.join('／')}`);
    out.push(`| ${plain(f.pattern, '掃描表的路徑家族')} | ${plain(f.scan, '掃描表的掃不掃')} | ${plain(f.why || '未設定', '掃描表的為什麼')} |`);
  }
  // 快速通道（AI）收哪些檔（F12）：分級腳本照這三張判；任一張含「未設定」＝專案沒登記、不走
  const lane = (data.fastLane || {}).ai || {};
  out.push('', '快速通道（AI）收的檔（規矩 F12；分級腳本照這三張判，有一張是「未設定」＝不走；不掃描、複審者第 1 輪起只核差異）：', '');
  const laneList = (key, what) => {
    const list = lane[key] === undefined ? ['未設定'] : lane[key];   // 沒登記＝不走（跟上面幾張表一樣，沒填就印「未設定」）
    if (!Array.isArray(list)) throw new Error(`快速通道（AI）的 ${key} 不是陣列`);
    for (const pattern of list) {
      if (pattern !== '未設定' && (typeof pattern !== 'string' || !pattern.startsWith('^'))) throw new Error(`快速通道（AI）的 ${key} 有一筆樣式沒以 ^ 開頭：${JSON.stringify(pattern)}`);
      if (pattern !== '未設定') { try { new RegExp(pattern, 'u'); } catch { throw new Error(`快速通道（AI）的 ${key} 有一筆不是合法正規式：${pattern}`); } }
    }
    out.push(`- ${what}：${list.length ? list.map((x) => plain(x, `快速通道（AI）的 ${key}`)).join('、') : '（沒有）'}`);
  };
  laneList('files', '整檔改什麼都收（正規式）');
  laneList('commentOnly', '只改註解才收（正規式；只認 // 開頭的整行註解，不收帶 @ 或工具指示的）');
  laneList('never', '一律不收（正規式；先比這一張）');
  out.push('', '## 十一、複審者的模型與怎麼起（規矩 F1、F11；每個 AI 一列，換新模型改這裡——有釘值題的專案連釘值題一起改，套件倉庫自己的是 kit-only/settings-pin.test.js）', '');
  const reviewers = data.reviewers || [{}];
  const ids = (data.participants || []).map((p) => p.id);
  for (const r of reviewers) {
    if (r.participant && r.participant !== '未設定' && !ids.includes(r.participant)) throw new Error(`複審者「${r.participant}」不是第一節登記的識別值`);
  }
  const rv = (r, k, what, opts) => plain(r[k] === undefined ? '未設定' : r[k], `複審者「${r.participant || '未設定'}」的${what}`, opts);
  out.push('| 複審者 | 最強模型 | 次強模型（額度用完才用） | 最高推理 | 不開的自動模式 |', '|---|---|---|---|---|');
  for (const r of reviewers) out.push(`| ${rv(r, 'participant', '識別值')} | ${rv(r, 'strongest', '最強模型')} | ${rv(r, 'second', '次強模型')} | ${rv(r, 'maxEffort', '最高推理')} | ${rv(r, 'autoMode', '自動模式')} |`);
  out.push('', '| 複審者 | 怎麼起（含放行哪些考題指令） | 機器擋得住的 | 只靠提示的、已知缺口 | 驗過的日期 |', '|---|---|---|---|---|');
  for (const r of reviewers) out.push(`| ${rv(r, 'participant', '識別值')} | ${rv(r, 'launch', '啟動方式')} | ${rv(r, 'machine', '機器擋得住的')} | ${rv(r, 'promptOnly', '只靠提示的')} | ${rv(r, 'verified', '驗過的日期', { allowEmpty: true })} |`);
  // 送審產生器（tools/review-launch.js）讀這兩格與下面那一塊；記號的意思跟著它的檔頭，這裡只排版
  out.push('', '| 複審者 | 結論標頭的來源字串 | 啟動指令樣板（送審產生器替換記號後印出） |', '|---|---|---|');
  for (const r of reviewers) out.push(`| ${rv(r, 'participant', '識別值')} | ${rv(r, 'source', '來源字串')} | ${rv(r, 'command', '啟動指令樣板')} |`);
  // 有自己掃描指令的列另印一張：換預設掃描者之後，指名那一位掃描時用的就是這一份，人讀的這一頁也要看得到
  const scanRows = reviewers.filter((r) => r.scanCommand !== undefined && r.scanCommand !== '未設定');
  if (scanRows.length) {
    out.push('', '| 複審者 | 它當掃描者時的啟動指令樣板（--scanner 指名它時用；是預設掃描者時跟 scanner 那一份逐字相同） |', '|---|---|');
    for (const r of scanRows) out.push(`| ${rv(r, 'participant', '識別值')} | ${rv(r, 'scanCommand', '掃描指令樣板')} |`);
  }
  const rl = data.reviewLaunch || {};
  const rlv = (k, what) => plain(rl[k] === undefined ? '未設定' : rl[k], `送審產生器的${what}`);
  out.push('', `送審產生器另外要的：PR 網址樣板 ${rlv('changeLink', 'PR 網址樣板')}；留言網址樣板 ${rlv('commentLink', '留言網址樣板')}；`
    + `複審者貼結論的指令 ${rlv('postComment', '貼結論的指令')}；在突變副本裡跑考題 ${rlv('copyTest', '副本跑考題指令')}`);
  out.push('');
  out.push('## 十二、忽略清單登記（規矩 B4、E7；考題比對每一份的生效樣式）', '');
  for (const l of (data.ignoreLists || [])) out.push(`- ${plain(l.file, '忽略檔')}：${plain(joinList(l.patterns), '忽略樣式')}`);
  out.push('', '## 十三、合併步驟登記（規矩 H1；合併指令照這個順序跑，任一道紅就停）', '');
  out.push('| 順序 | 閘 | 規矩 | 指令 | 狀態 |', '|---|---|---|---|---|');
  (data.gates || []).forEach((gate, i) => {
    if (!STATES.includes(gate.state)) throw new Error(`閘「${gate.name}」的狀態「${gate.state}」不在 ${STATES.join('／')} 裡`);
    const cmd = argvText([gate.command, ...(gate.args || [])]);
    out.push(
      `| ${i + 1} | ${plain(gate.name, '閘名稱')} | ${plain(gate.rules, '閘對應的規矩')} | ${plain(cmd, '閘的指令')} | ${plain(gate.state, '閘的狀態')} |`,
    );
  });
  const merge = data.mergeCommand || {};
  const mergeCmd = argvText([merge.command, ...(merge.args || [])]);
  out.push('', `全綠之後執行的合併指令：${plain(mergeCmd, '合併指令')}`, '');
  out.push('合併指令認得的記號：{change}（PR編號）、{sha}（按鍵前核過的版本）、{project}（platform.project）、'
    + '{reviewer}（PR說明「複審者」欄那一位）、{merger}（跑 node tools/merge.js <編號> --merger <識別值> 自報的那一位）。'
    + '帶上 {reviewer}／{merger} 合併紀錄才留得下誰複審、誰按合併鍵（H5）；帶上 {sha} 平台才會替你擋最後一刻被推上來的新版本。認不得的記號＝不放行。', '');
  out.push('⚠️ 沒有任何一道閘登記成「已啟用」時，合併指令不放行：一支什麼都沒檢查就按合併鍵的指令比沒有更危險。', '');
  out.push('## 十四、機器啟用狀態（逐支登記；「已啟用」以外的一律當靠自覺）', '');
  out.push('| 機器 | 規矩 | 狀態 | 驗過的日期 |', '|---|---|---|---|');
  for (const m of data.machines) {
    if (!STATES.includes(m.state)) throw new Error(`機器「${m.name}」的狀態「${m.state}」不在 ${STATES.join('／')} 裡`);
    out.push(
      `| ${plain(m.name, '機器名稱')} | ${plain(m.rules, '機器對應的規矩')} | ${plain(m.state, '啟用狀態')} | ${plain(m.verified, '驗過的日期', { allowEmpty: true })} |`,
    );
  }
  out.push('');
  return out.join('\n');
}

if (require.main === module) {
  const data = read();
  fs.writeFileSync(outFile, build(data), 'utf8');
  process.stdout.write(`寫好 PROJECT-SETTINGS.md：${data.machines.length} 支機器\n`);
}

module.exports = { build, read, dataFile, outFile, STATES, RISK_TIERS, SCAN_CHOICES, customBinaryExtensions };
