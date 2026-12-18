#!/usr/bin/env node
// 禁區攔截器的 Antigravity 側（規矩 B1；擁有者 2026-12-18：「我希望三家都有一樣等級的攔截器」）。只印、只查，不寫任何檔。
//
// 判斷只有一份＝tools/forbidden-tools.js；清單讀 Claude 側釘指紋那一份固定複本（tools/guard-copy.js --claude 補的），
// 所以 Claude、Codex 兩側不必重抽、不必重按信任。那一行指令的文字只有一份＝templates/hook-antigravity-global.json。
//
// 為什麼要兩層（2026-12-18 在 agy 1.5.32 用無害的測試鈕量的；官方文件 https://antigravity.google/docs/hooks 也這樣寫）：
//   ①鉤子：家目錄 .gemini/config/hooks.json。Antigravity 的鉤子自己出錯＝**放行**（退非零、逾時、印壞 JSON），
//     跟 Claude、Codex 的「退 2＝擋」相反。所以那一行不管哪裡壞都印拒絕、退 0；只有逾時救不了（量過：逾時真的放行）。
//   ②靜態拒絕：家目錄 .gemini/antigravity-cli/settings.json 的 permissions.deny 有 "mcp(*)"。量過：鉤子逾時它照樣擋、
//     帶 --dangerously-skip-permissions 也擋。兩層都在時，看到的是①的理由——所以測試鈕驗得到①有沒有在跑。
//     ②擋全部連接器：現在 Antigravity 一個連接器都沒接。哪天真的要接，先照 B3 問擁有者，再改這一層。
//   量過擋得住的：一般呼叫、預先載入的工具名（mcp_<連接器>_<工具>）、它自己開的子代理、--dangerously-skip-permissions；1.6.0 的一般呼叫。
//   它用 sh -c 起那一行（不是登入 shell）。hooks.json 最外層混進一個不是鉤子組的鍵（例如把範本的說明鍵一起貼進去）＝整份不生效、
//   測試鈕按得到（量過）——所以 --check 要整份跟 --line 印的相同，不准夾帶別的鍵。
// 連接器名、工具名在 Antigravity 是分開的兩欄，接成一個名字才交給共用的判斷：頭尾是底線或夾著連續底線的一律先拒絕，
// 不然陌生連接器可以把「登記過的連接器＋唯讀工具名」塞進工具名來混（#174 掃描第 1 條）。
//
// 用法：
//   node tools/antigravity-guard.js --line    印出要放進 .gemini/config/hooks.json 的內容（讀這棵樹的四個檔算指紋；清單沒填＝退 2）
//   node tools/antigravity-guard.js --check   查這台機器裝好了沒：退 0＝兩層都在、而且真的跑那一行擋下測試鈕；退 1＝沒裝好、或這棵樹的清單讀不出來（列出原因）
//
// 裝的順序（改的是家目錄的安全設定：擁有者點頭才裝）：
//   ⓪禁區清單上要先有測試鈕、這台機器要先有那一份複本（tools/guard-copy.js 檔頭「Claude 側釘指紋裝法」①）。
//   ①跑 --line，存成 .gemini/config/hooks.json；那個檔已經有別的鉤子＝先停下來問擁有者（別組寫壞會讓整份失效）。
//   ②.gemini/antigravity-cli/settings.json 的 permissions.deny 加上 "mcp(*)"（其他鍵不動）。
//   ③跑 --check。④登記測試鈕（templates/canary-install.md）、在 Antigravity 裡叫它，看到理由含「在拒絕清單上」才算數。
//   禁區清單或那四個檔改了：補新複本之後重做①③④；沒重做＝照舊複本判，--check 在清單填好的專案裡會紅。
//
// 守不到的：
//   ・①逾時而②又被拿掉。②只管 Antigravity CLI；桌面 App 與 IDE 讀①、不讀②那個檔（App 有沒有真的跑①沒量）。
//   ・外掛或專案資料夾帶進來的別的鉤子改寫參數（官方文件的 overwrite）：先後沒量，靠②。
//   ・不經連接器的路：自己開瀏覽器、下終端機指令。三家的攔截器都只管連接器工具。
//   ・掃描箱（tools/review-launch.js --agy-exec）換了家目錄，讀不到①②；箱子自己每次帶 mcp(*) 拒絕。
//   ・家目錄那兩個檔被改掉沒有機器盯著，只有跑 --check 的那一刻看得到。鉤子環境被塞變數的限制跟 Claude 側那一行相同。
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const { COPY_FILES, treeFingerprint, Refusal } = require('./guard-copy.js');

const ROOT = path.join(__dirname, '..');
const TEMPLATE_REL = 'templates/hook-antigravity-global.json';
/** hooks.json 裡這一組的名字。 */
const HOOK_NAME = 'forbidden-guard';
const HOOKS_REL = path.join('.gemini', 'config', 'hooks.json');
const CLI_SETTINGS_REL = path.join('.gemini', 'antigravity-cli', 'settings.json');
const STATIC_DENY = 'mcp(*)';
/** 測試鈕（tools/canary-server.js）在 Antigravity 的輸入長相。 */
const CANARY_CALL = { toolCall: { name: 'call_mcp_tool', args: { ServerName: 'guard_canary', ToolName: 'ping', Arguments: {} } } };
const FP_IN_COMMAND = /^fp='([0-9a-f]{64})';/u;

/** 範本換好佔位：回要放進 hooks.json 的整份內容。讀不到、形狀不對、佔位不是剛好各一個＝範本壞了，丟 Refusal。 */
function hooksDoc(fp, root = ROOT) {
  let guard;
  let hook;
  try {
    guard = JSON.parse(fs.readFileSync(path.join(root, TEMPLATE_REL), 'utf8'))[HOOK_NAME];
    hook = guard.PreToolUse[0].hooks[0];
    hook.command.split('');
  } catch (e) { throw new Refusal(`範本 ${TEMPLATE_REL} 讀不到或形狀不對（${e.code || e.name}）`); }
  for (const [ph, value] of [['{files}', COPY_FILES.join(' ')], ['{fingerprint}', fp]]) {
    if (hook.command.split(ph).length !== 2) throw new Refusal(`範本的指令裡「${ph}」不是剛好一個`);
    hook.command = hook.command.replace(ph, () => value);
  }
  return { [HOOK_NAME]: guard };
}

/** 照 Antigravity 的起法（經 sh）跑那一行一次；回它印的決定。退非零或印的不是 JSON＝Antigravity 會放行，所以回 null。 */
function decision(command, call, { home, env = process.env }) {
  const r = spawnSync('/bin/sh', ['-c', command], { cwd: os.tmpdir(), env: { ...env, HOME: home }, input: typeof call === 'string' ? call : JSON.stringify(call), encoding: 'utf8' });
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
}

/** 讀一份 JSON 物件；不在、讀不到、不是物件＝回說明字串。只回給下面兩個查法用，內容不印出來。 */
function readObject(file) {
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return e.code === 'ENOENT' ? '不在' : `讀不到或不是合法的 JSON（${e.code || '格式'}）`; }
  return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : '最外層不是一個物件';
}

/** 這台機器裝好了沒。回問題清單（空＝裝好了）；範本壞了丟 Refusal。treeFp＝這棵樹四個檔的指紋；null＝清單沒填，只核裝上的那一組自己。 */
function installProblems({ home = os.homedir(), root = ROOT, treeFp = null, env } = {}) {
  const problems = [];
  const hooks = readObject(path.join(home, HOOKS_REL));
  const guard = typeof hooks === 'string' ? null : hooks[HOOK_NAME];
  if (!guard) {
    problems.push(`第一層（鉤子）沒裝：~/${HOOKS_REL} ${typeof hooks === 'string' ? hooks : `沒有 ${HOOK_NAME}`}`);
  } else {
    const command = guard.PreToolUse?.[0]?.hooks?.[0]?.command;
    const fp = typeof command === 'string' ? (FP_IN_COMMAND.exec(command) || [])[1] : null;
    if (!fp || !isDeepStrictEqual(hooks, hooksDoc(fp, root))) {
      problems.push(`第一層（鉤子）跟這一版範本不是整份相同（夾帶別的鍵也算：寫壞的鍵會讓整份不生效）：重跑 node tools/antigravity-guard.js --line、整份換掉，不要手改`);
    } else {
      if (treeFp && treeFp !== fp) problems.push('第一層（鉤子）釘的是別份清單：這棵樹的禁區清單或攔截器改過了，補新複本再重印那一行');
      const d = decision(command, CANARY_CALL, { home, env });
      if (!d || d.decision !== 'deny' || !/在拒絕清單上/u.test(d.reason || '')) {
        problems.push(`第一層（鉤子）沒有照清單擋下測試鈕：${d ? (d.reason || JSON.stringify(d)) : '那一行退非零或印的不是 JSON（Antigravity 會放行）'}`);
      }
    }
  }
  const cli = readObject(path.join(home, CLI_SETTINGS_REL));
  const deny = typeof cli === 'string' ? null : cli.permissions?.deny;
  if (!Array.isArray(deny) || !deny.includes(STATIC_DENY)) {
    problems.push(`第二層（靜態拒絕）沒裝：~/${CLI_SETTINGS_REL} ${typeof cli === 'string' ? cli : `的 permissions.deny 沒有 "${STATIC_DENY}"`}`);
  }
  return problems;
}

/** 只有「四個檔都讀得到、清單明確還是未設定」的專案（例如套件倉庫自己）才免核新舊；缺檔、設定壞掉、整塊不見都不算。 */
function listUnset(root) {
  try {
    const texts = new Map(COPY_FILES.map((rel) => [rel, fs.readFileSync(path.join(root, rel), 'utf8')]));
    return JSON.parse(texts.get('settings.json')).forbidden.name === '未設定';
  } catch { return false; }
}

function main(argv = process.argv.slice(2), { root = ROOT, home = os.homedir(), out = process.stdout, err = process.stderr } = {}) {
  const [mode, ...rest] = argv;
  if (rest.length || (mode !== '--line' && mode !== '--check')) {
    err.write('用法：node tools/antigravity-guard.js --line｜--check\n');
    return 2;
  }
  let treeFp = null;
  let unreadable = '';
  let problems;
  try {
    try { treeFp = treeFingerprint(root); } catch (e) {
      if (mode === '--line' || !(e instanceof Refusal)) throw e;
      if (!listUnset(root)) unreadable = e.message;
    }
    if (mode === '--line') {
      out.write(`${JSON.stringify(hooksDoc(treeFp, root), null, 2)}\n`);
      err.write(`指紋：${treeFp}。放進 ~/${HOOKS_REL}；第二層與驗收的順序見本檔檔頭。這支什麼都沒寫。\n`);
      return 0;
    }
    problems = installProblems({ home, root, treeFp });
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    err.write(`拒絕：${e.message}\n`);
    return mode === '--line' ? 2 : 1;
  }
  if (unreadable) problems.push(`核不了裝上的是不是這個專案現在的清單：${unreadable}`);
  if (problems.length) { err.write(`Antigravity 的禁區攔截器沒裝好：\n${problems.map((p) => `・${p}\n`).join('')}`); return 1; }
  out.write(`Antigravity 的禁區攔截器：兩層都在，那一行照清單擋下測試鈕${treeFp ? '，清單跟這棵樹一致' : '（這個專案沒填禁區清單，沒核是不是最新）'}。\n`);
  return 0;
}

if (require.main === module) process.exit(main());

module.exports = { TEMPLATE_REL, HOOK_NAME, HOOKS_REL, CLI_SETTINGS_REL, STATIC_DENY, CANARY_CALL, hooksDoc, decision, installProblems, main };
