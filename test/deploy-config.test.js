// @ts-check
// 部署設定的考題（Codex 收官審查 #8／#12／#13）。這裡驗的是「**上線設定檔本身**」，不是程式行為——
// 因為這三個洞都不在程式裡：runtime 版本、onrender 子網域、自動部署時機，全寫在 render.yaml 與 CI。
//
// 誠實劃界：這些是**靜態考題**。它們證明得了「repo 裡寫的是對的」，證明不了
// 「Render 後台真的照這份藍圖跑」（有人手動在後台改設定就會走散）——那一題屬於 C6 部署後人工確認。
// 但**忘記改檔案**這個最常見的失誤，這裡擋得住。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_NODE_VERSION, isSupportedNodeVersion, parseNodeVersion } from '../scripts/check-node-version.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (/** @type {string} */ p) => readFileSync(join(ROOT, p), 'utf8');
/** 去掉 `#` 註解——免得考題被 render.yaml 裡「C7 要改成…」那段示範註解騙過去。 @param {string} yaml */
const uncommented = (yaml) => yaml.split('\n').map(l => l.replace(/(^|\s)#.*$/, '')).join('\n');

// ---- #8：runtime 版本只有一份真相 ------------------------------------------

test('Node 版本：`.node-version` 是唯一真相，且滿足 package.json 的 engines', () => {
  const pinned = read('.node-version').trim();
  assert.ok(parseNodeVersion(pinned),
    '`.node-version` 必須是完整的「主.次.修正」（Render 與 setup-node 都吃這個格式）');
  assert.equal(pinned, pinned.replace(/^v/, ''), '不要寫 v 前綴');
  assert.ok(isSupportedNodeVersion(pinned),
    `釘住的 Node（${pinned}）低於 package.json engines 要求的 ${MIN_NODE_VERSION}——上線會跑一顆連自己都不支援的 runtime`);
});

test('Node 版本：render.yaml **不可以**設 NODE_VERSION（它會蓋掉 .node-version，讓 CI 與部署再度走散）', () => {
  assert.doesNotMatch(uncommented(read('render.yaml')), /key:\s*NODE_VERSION/,
    'Render 的優先序是 NODE_VERSION 環境變數 > .node-version；設了它，CI 讀的 .node-version 就只是裝飾');
});

test('Node 版本：CI 必須讀 .node-version，不可以自己寫死一個數字當主關卡', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /node-version-file:\s*\.node-version/,
    '主關卡要跑「上線那一顆」，否則測過的與上線的不是同一個 runtime');
  // 前瞻 job 寫死版本是可以的，但不准低於 engines（那會測一顆我們自己都不支援的）
  for (const m of ci.matchAll(/node-version:\s*['"]?(\d+)(?:\.\d+\.\d+)?['"]?/g)) {
    const major = Number(m[1]);
    const minMajor = Number(String(MIN_NODE_VERSION).split('.')[0]);
    assert.ok(major >= minMajor,
      `CI 有一個 job 跑 Node ${major}，低於 engines 的 ${MIN_NODE_VERSION}`);
  }
});

// ---- #12：onrender 子網域（繞過 Cloudflare 的後門）--------------------------

test('render.yaml 必須**明寫** renderSubdomainPolicy（不寫＝預設開著，繞過 Cloudflare 的後門）', () => {
  assert.match(uncommented(read('render.yaml')), /renderSubdomainPolicy:\s*(enabled|disabled)/,
    '沒明寫＝onrender.com 子網域開著，任何人都能直連源站、繞過邊緣層的 DDoS／WAF／速率限制');
});

test('render.yaml：**一旦有了 custom domain，子網域就必須關掉**（單向斷言）', () => {
  const yaml = uncommented(read('render.yaml'));
  // ⚠️ 刻意只驗單向。反向（沒有 domains ⇒ 必須 enabled）會在「網域從 Render 後台加好、
  //    render.yaml 沒有 domains: 區塊」的正常情況下，強迫把 onrender 子網域**重新打開**才能讓 CI 綠
  //    ——那正好是這一題要防的事。C7 的檢查表另有一條人工確認（見 C6 操作手冊）。
  if (/^\s*domains:/m.test(yaml)) {
    assert.match(yaml, /renderSubdomainPolicy:\s*disabled/,
      '已經有 custom domain 了，onrender.com 子網域必須關掉——不然邊緣層等於白裝');
  }
});

// ---- #13：自動部署的時機 ---------------------------------------------------

test('render.yaml：用 autoDeployTrigger: checksPass，且不留已淘汰的 autoDeploy', () => {
  const yaml = uncommented(read('render.yaml'));
  assert.match(yaml, /autoDeployTrigger:\s*checksPass/,
    '`autoDeploy: true` ＝每個 commit 立刻上線，型別錯／考題紅也照上');
  assert.doesNotMatch(yaml, /autoDeploy:\s*(true|false)/,
    '兩個都寫時 autoDeployTrigger 勝出，舊欄位留著只會讓下一個人看錯');
});

test('render.yaml：SEC User-Agent 由部署環境提供，不把聯絡資訊硬寫成程式常數', () => {
  const yaml = uncommented(read('render.yaml'));
  assert.match(yaml, /-\s*key:\s*SEC_USER_AGENT\s*\n\s*sync:\s*false/,
    'SEC 自動請求要有可聯絡 User-Agent；實際值由 Render 環境設定，不可漏掉或寫死在程式');
  assert.match(read('docs/c6-deploy-and-adversarial-review-runbook.md'), /NotEasy hsiangsenjung@gmail\.com/,
    '部署手冊要留下 William 拍板的正式值，避免上線時再猜一次');
  // 產品名稱一律 `NotEasy`（不是 Noteasy／noteasy）——大小寫錯了在畫面上很醒目，
  // 而 SEC 拿這串當「這是誰的程式」的識別，寫錯等於對外自報錯名字。
  assert.doesNotMatch(read('docs/c6-deploy-and-adversarial-review-runbook.md'), /\bNoteasy\b/,
    '產品名稱是 NotEasy，不是 Noteasy');
});

test('checksPass 的前提：CI 真的在 main 的每一個 commit 都跑（有路徑過濾就會靜默不部署）', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /push:\s*\n\s*branches:\s*\[main\]/,
    'CI 必須在 push 到 main 時跑，否則 checksPass 等不到任何 check');
  assert.doesNotMatch(ci, /^\s*paths(-ignore)?:/m,
    '有路徑過濾＝某些 commit 不會有 check，checksPass 會讓它們**靜默不部署**（比壞掉更難查）');
});

// ============================================================================
// xlsx 的來源（William 2026-07-29 裁決）
// ============================================================================

test('xlsx 從原廠 CDN 裝，而且 lockfile 有 integrity 指紋（別「順手」改回 npm）', () => {
  // 為什麼不用 npm 上的：npm 最新只到 0.18.5（SheetJS 三年多沒再發佈到 npm），
  // 而那個版本有兩個 advisory——**上游早就修好了**（0.19.3／0.20.2），只是改由自家 CDN 發佈。
  // `fixAvailable: false` 是「買不到」，不是「沒修好」。
  //
  // ⚠️ 這一題防的是「有人看到 package.json 裡是網址覺得怪，順手改回 ^0.18.5」。
  //    改回去＝把兩個已修好的漏洞加回來。
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.dependencies.xlsx, /^https:\/\/cdn\.sheetjs\.com\/xlsx-\d+\.\d+\.\d+\//,
    'xlsx 必須指向 SheetJS 官方 CDN 的 tarball（見 docs/multi-user-launch-plan.md 裁決速查表③）');

  const lock = JSON.parse(read('package-lock.json'));
  const entry = Object.entries(lock.packages || {}).find(([k]) => k.endsWith('node_modules/xlsx'));
  assert.ok(entry, 'lockfile 裡找不到 xlsx');
  const [, v] = /** @type {any} */ (entry);
  assert.match(String(v.resolved), /^https:\/\/cdn\.sheetjs\.com\//, 'lockfile 的 resolved 要是 CDN 網址');
  // integrity 是這條路唯一的供應鏈保護：CDN 上的檔案被換掉 → 雜湊對不上 → npm ci 直接失敗。
  assert.match(String(v.integrity), /^sha512-/,
    'lockfile 一定要有 integrity 雜湊——沒有它，CDN 被換檔我們不會知道');
  assert.ok(/^0\.(19\.[3-9]|19\.\d\d|[2-9]\d*\.)/.test(String(v.version)),
    `xlsx 版本要 ≥ 0.19.3（兩個 advisory 的修正版），實際 ${v.version}`);
});

test('CI 對草稿也要跑：ci.yml 生效行不准出現 draft（2026-08-29 半鬆綁）', () => {
  const ci = read('.github/workflows/ci.yml');
  // ⚠️ 只掃**生效的設定**，不掃註解——註解裡寫「draft」是在講歷史與理由，不是條件。
  //    行尾註解也要剝（Grok #526 掃到：只丟「整行 # 開頭」的話，把真 types 改掉、
  //    舊列表當行尾備註留著＝types 斷言命中的是註解＝假綠）——沿用同檔的 uncommented()。
  const active = uncommented(ci).split('\n').filter((l) => l.trim() !== '');
  // ⚠️ 掃「任何生效行」而不是只掃 `if:` 行（2026-08-29 預審抓到的洞）：YAML 多行寫法
  //    （`if: >-` 換行接條件）會讓「if: 與 draft 同一行」的判準靜靜漏抓——被拆掉的那條
  //    原本就 70+ 字元，日後折行加回來剛好繞過。改成整行掃，折行、env 間接引用都逃不掉。
  const hits = active.filter((l) => /draft/i.test(l));
  assert.deepEqual(hits, [],
    'ci.yml 的生效設定又出現 draft（草稿跳過？）——省錢的理由已隨 repo 公開消失，而「草稿不考」'
      + '的代價實測過：本機三關全在 macOS，Linux 才壞的東西要到轉 ready 才現形、每修一條'
      + '重拿一張「通過」＝燒審查輪。真有正當理由要在設定裡寫 draft 的話，改這題時必須連'
      + ' RULES E3（草稿也跑）、docs/project-collaboration.md「本專案協作附則」的「自動守門的現況」與 docs/github-branch-protection-setup.md 一起改'
      + '——別留兩種相反答案並存。');
  // ⚠️ 本題的身分＝**防「不小心加回去」的絆線，不是防惡意 YAML 的安全閘**（Codex #526
  //    r1 中①→r2 中① 兩輪釐清出來的劃界）：安全不變量「能合併的 head 一定跑過真考卷」
  //    住在 tools/gates/check-checks-really-ran.js（RULES H3；settings.json gates 登記的真考卷閘）——就算有人把跳過加回來，合併頭仍要有真 success
  //    才合得了；本題丟的只是「草稿期的早期訊號」（ready_for_review 沒訂，跳過加回來的那一版轉正式也不會有新場次，只會卡在真考卷閘），
  //    是流程品質、不是安全。對手是「未來在成本壓力下順手加回 if 的自己人」，不是 YAML
  //    寫法高手——所以用正則收攏**常見拼法**（`if:`／`if :`／`"if":`／`'if':`，r2 抓到
  //    後兩種），不引入 YAML 解析器去追殺 flow-map、explicit-key、跳脫鍵這些沒人會
  //    不小心寫出來的形狀（列舉補不完；為非安全絆線加相依不成比例）。
  //    本檔兩個 job（required 的上線 Node＋探照燈 dev-machine）必須無條件執行；日後真需要條件（如 step 級 if: failure()）＝
  //    有意識地連同本題、ci.yml 註解、RULES E3 與 docs/project-collaboration.md 附則「自動守門的現況」一起改。
  //    間接層（composite action／reusable workflow）同樣掃不到——靠審查（`uses:` 本地
  //    路徑＝訊號）。
  // 清單項寫法也收（Grok #526 低）：step 級 if 常寫成 `- if: …`（dash 後才是鍵）。
  const conds = active.filter((l) => /^\s*(?:-\s*)?["']?if["']?[^\S\n]*:/.test(l));
  assert.deepEqual(conds, [],
    'ci.yml 出現 if: 條件——本檔兩個 job（required 的「上線用的 Node」＋探照燈 dev-machine，與其步驟）必須無條件執行，否則「草稿也照跑」'
      + '只是註解宣稱。2026-08-15〜08-29 的草稿跳過正是一條 job 級 if；等價寫法'
      + '（event_name/action 判斷）不含 draft 字也一樣跳過草稿場次。真有正當理由加條件，'
      + '請連本題、ci.yml 註解、RULES E3 與 docs/project-collaboration.md 附則「自動守門的現況」一起改。');
  // 「草稿也跑」的前提是 pull_request 事件本身有訂閱（opened/synchronize 對草稿也會發）。
  // types 列表變動＝這個前提可能被抽走，要人來看；少了 reopened，關掉重開就不會補考。
  // ⚠️ 只對**生效行**斷言（預審抓到）：掃全文的話，types 行被改掉、而某條註解引用舊字面
  //    （本 repo 註解慣常逐字引用退役設定，ci.yml 檔頭就有一例）＝斷言靜靜通過。
  // 連「掛在誰底下」一起比，而且連縮排一起比（只去行尾空白）：把 pull_request: 改成別的事件或刪掉、把 types 退成跟它同一層、
  // 把這兩行搬到 on: 以外的鍵底下，types 這一行的字面一個字都沒變，PR 卻不再照這份清單觸發。
  // 判法是區塊寫法的縮排：types 的上一個生效行要是比它淺一層的 pull_request:，再往上第一個頂格的鍵要是 on:。
  // 不解析 YAML：流式寫法（on: { pull_request: … }）、引號鍵、Tab 縮排這題認不得，會紅，不會靜靜放過。
  const typesWithParents = active.flatMap((l, i) => (/^\s*types\s*:/.test(l)
    ? [[(active.slice(0, i).reverse().find((x) => /^\S/.test(x)) || '').trimEnd(), (active[i - 1] || '').trimEnd(), l.trimEnd()]]
    : []));
  assert.deepEqual(typesWithParents, [['on:', '  pull_request:', '    types: [opened, synchronize, reopened]']],
    'pull_request 的 types 變了——草稿期照跑靠 opened／synchronize，關掉重開的補考靠 reopened；'
      + 'types 只能有這一行、照這個寫法與縮排、緊接在 on: 底下的 pull_request: 底下（換成多行清單或流式寫法這題認不得，會紅）。'
      + '去哪改：.github/workflows/ci.yml 的 on.pull_request.types；改完重跑：node --test test/deploy-config.test.js');
});

test('轉正式不重考：ci.yml 的生效行不可出現 ready_for_review', () => {
  // 只掃生效行：註解裡提到這個字是在講理由，不是訂閱。
  // 身分同題名關鍵字「CI 對草稿也要跑」那一題＝防順手加回去的絆線，只認字面：用 YAML 跳脫字元拼出同一個事件名、
  // 或訂在間接層，這題認不得；反過來，步驟名稱裡寫到這串字也會紅。
  // 本題不守「不訂之後由誰接手」：兩道閘有沒有登記成會跑，由題名關鍵字「接手的閘在 settings.json 登記為已啟用」守；
  // 閘自己判得對不對，由 tests/check-cross-merge.test.js 與 tests/check-checks-really-ran.test.js 守。
  const active = uncommented(read('.github/workflows/ci.yml')).split('\n');
  assert.deepEqual(active.filter((l) => /ready_for_review/.test(l)), [],
    'ci.yml 的生效行出現 ready_for_review——轉正式那一刻版本沒變，訂了它，合併前要多等一場整卷。'
      + '真要訂回來，連 ci.yml 的 types 上方那段、docs/github-branch-protection-setup.md、'
      + 'docs/project-collaboration.md 附則「自動守門的現況」與同檔「CI 對草稿也要跑」的 types 斷言一起改；'
      + '改完重跑：node --test test/deploy-config.test.js');
});

// 為什麼要釘登記：tools/merge.js 只跑 settings.json 裡登記成「已啟用」的閘，登記還在但改成別的狀態，
// 合併指令只印一行提醒就略過。ci.yml 不訂 ready_for_review 的理由（types 上方那段）是這兩道閘會跑。
const TAKEOVER_GATES = ['tools/gates/check-cross-merge.js', 'tools/gates/check-checks-really-ran.js'];
/** 接手的閘登記有沒有問題；沒問題回空陣列。 @param {{ gates?: unknown }} settings */
function takeoverGateProblems(settings) {
  /** @type {Array<{ args?: unknown, state?: unknown }>} */
  const gates = Array.isArray(settings.gates) ? settings.gates : [];
  return TAKEOVER_GATES.flatMap((file) => {
    const hit = gates.filter((g) => Array.isArray(g.args) && g.args.includes(file));
    if (hit.length !== 1) return [`${file} 在 gates 要恰好登記一筆（現在 ${hit.length} 筆）`];
    return hit[0].state === '已啟用' ? [] : [`${file} 登記成「${String(hit[0].state)}」`];
  });
}

test('轉正式不重考的前提：接手的閘在 settings.json 登記為已啟用', () => {
  // 本題只守登記；閘在某一支上實際有沒有被跑到，要看那一次合併指令的輸出。
  assert.deepEqual(takeoverGateProblems(JSON.parse(read('settings.json'))), [],
    'ci.yml 不訂 ready_for_review 靠這兩道閘接手——停用或拿掉其中一道，就要把 ready_for_review 訂回來'
      + '（連同檔「轉正式不重考」與「CI 對草稿也要跑」一起改）。'
      + '去哪改：settings.json 的 gates，改完跑 node tools/build-settings.js；重跑：node --test test/deploy-config.test.js');
});

test('對照：接手的閘任一道改成未啟用或拿掉，同一個判斷要報問題', () => {
  // 餵改過的物件給同一個判斷（RULES E8）：證明上一句斷言綁的是「已啟用」這個值與「恰好一筆」，不是恆真。
  const settings = JSON.parse(read('settings.json'));
  for (const file of TAKEOVER_GATES) {
    const off = structuredClone(settings);
    off.gates.find((/** @type {{ args?: string[] }} */ g) => Array.isArray(g.args) && g.args.includes(file)).state = '已安裝未啟用';
    assert.deepEqual(takeoverGateProblems(off), [`${file} 登記成「已安裝未啟用」`], `${file} 停用了，判斷卻沒報`);
    const gone = structuredClone(settings);
    gone.gates = gone.gates.filter((/** @type {{ args?: string[] }} */ g) => !(Array.isArray(g.args) && g.args.includes(file)));
    assert.deepEqual(takeoverGateProblems(gone), [`${file} 在 gates 要恰好登記一筆（現在 0 筆）`], `${file} 拿掉了，判斷卻沒報`);
  }
});

// ---- 搬家第 4 步（2026-09-17）：三關改由協作套件的執行器跑；原本沒有任何題釘「換掉之後 audit 與探照燈還在」 ----

/**
 * 取 ci.yml 裡某個 job 的整段（從 `  <name>:` 到下一個兩格縮排的 job 鍵為止）。
 * ⚠️ 只看 job 是不夠的（Codex #610 r1 T1）：從整份 yml 收 `run:` 只證明指令「出現在某個 job」，
 * 把執行器或 audit 搬去 continue-on-error 的探照燈 job，整份 yml 仍有那一行＝考題照樣綠。
 * 必過的是 deploy-runtime（分支保護點名的那個 job 名），所以下面幾題只在它的段落裡找。
 * @param {string} yaml @param {string} name
 */
const jobBlock = (yaml, name) => {
  const at = yaml.indexOf(`\n  ${name}:`);
  assert.ok(at !== -1, `ci.yml 少了 ${name} 那個 job`);
  const rest = yaml.slice(at + 1);
  const next = rest.slice(1).search(/\n {2}[A-Za-z][\w-]*:/);
  return next === -1 ? rest : rest.slice(0, next + 1);
};
/** 一個 yml 段落裡的 `run:` 生效行，照出現順序；`- run: …` 與 `- name: …`＋換行 `run: …` 兩種寫法都算（先剝掉清單項的 `- `）。 @param {string} yaml */
const runLines = (yaml) => yaml.split('\n')
  .map((l) => l.replace(/^\s*-\s*/, '').trim()).filter((l) => l.startsWith('run:'));

test('CI：上線用的 Node 那個 job（deploy-runtime）的三關由套件執行器跑（node tools/run-checks.js），不再各抄一遍', () => {
  const yaml = uncommented(read('.github/workflows/ci.yml'));
  const deploy = runLines(jobBlock(yaml, 'deploy-runtime'));
  assert.ok(deploy.some((l) => /^run:\s*node tools\/run-checks\.js$/.test(l)),
    'deploy-runtime（必過的那個 job）的生效行裡沒有 `run: node tools/run-checks.js`——三關命令的正本只有一份（settings.json 的 checks），雲端要呼叫執行器、不自己抄；'
      + '搬去 dev-machine 也不算（那個 job continue-on-error，紅了不擋部署）');
  // Grok #610 複審後掃 1：搬去探照燈 job 會擋，但在 deploy-runtime 自己（job 級或三關那一步）加 continue-on-error 效果一樣——
  // 三關紅了 GitHub 照報成功、必過檢查照樣綠。舊路的三個獨立步驟也一樣沒人釘；換執行器後正本只剩一份，這裡順手釘住。
  assert.doesNotMatch(jobBlock(yaml, 'deploy-runtime'), /continue-on-error/,
    'deploy-runtime 段落裡出現 continue-on-error——必過的 job（或它的三關那一步）不可以「紅了照過」，否則分支保護點名的檢查只是裝飾');
  const copies = runLines(yaml).filter((l) => /^run:\s*npm (run (typecheck|lint)|test)$/.test(l));
  // dev-machine 那個 job 刻意自己跑 npm test（它是最新版 Node 的探照燈、不走登記），所以這裡只准剩它那一行
  assert.deepEqual(copies, ['run: npm test'],
    'ci.yml 生效行裡三關又被各抄一遍（typecheck／lint／test 直接寫在 yml）——那會跟 settings.json 的登記漂開');
});

test('CI：換成套件執行器之後，依賴安全通報（npm audit，high 以上才擋）那一步還在 deploy-runtime、而且排在三關前面', () => {
  const deploy = runLines(jobBlock(uncommented(read('.github/workflows/ci.yml')), 'deploy-runtime'));
  const audit = deploy.findIndex((l) => /^run:\s*npm audit --audit-level=high$/.test(l));
  const checks = deploy.findIndex((l) => /^run:\s*node tools\/run-checks\.js$/.test(l));
  assert.ok(audit !== -1,
    'deploy-runtime 的生效行裡少了 `npm audit --audit-level=high`——套件的三關範本沒有這一道，換執行器時漏搬不會有任何東西變紅（套件 README 第 5 步點名的坑）；'
      + '搬去 dev-machine 也不算（那個 job 只印不擋）');
  assert.ok(checks !== -1 && audit < checks,
    'deploy-runtime 裡 audit 要排在三關（node tools/run-checks.js）前面——先擋掉 high 以上的依賴通報，再花一分半跑考卷');
  // 2026-09-20（William 裁 a）：這個 job 的 npm 要先換成釘住的那一顆。理由是量到的——Node 22.23.1 隨附的 npm 10.9.8
  // 在 bulk 那一次失敗時會退回 /-/npm/v1/security/audits/quick，而那條管道正在退役、回 400 就讓這一步紅
  // （#624 r1 那一場的日誌）。npm 11 的 audit-report.js 沒有 quick 那一段。拿掉這一步不會有任何別的題紅，所以釘在這裡。
  // ⚠️ 釘死一顆、不收浮動寫法（複審後掃第 2 條）：`npm@11`／`npm@latest` 之下，某一顆 11.x 把判定改寬，
  //    這個倉庫一個字都不用改、考題全綠、擋會靜靜變鬆。審計器跟上線的 Node 同一個規矩＝版本釘死在檔案裡。
  const PIN = /^run:\s*npm i -g npm@(\d+\.\d+\.\d+)$/;
  const upgrade = deploy.findIndex((l) => PIN.test(l));
  assert.ok(upgrade !== -1,
    'deploy-runtime 的生效行裡少了 `npm i -g npm@<釘死的版本>`——少了它，這個 job 用的是 Node 22 隨附的 npm 10.9.8，'
      + 'bulk 一失敗就會退回正在退役的 quick 端點、整步紅；版本也不可以寫成 npm@11 或 npm@latest 這種浮動的'
      + '（那等於審計器換版本沒有人看過，判定變寬時沒有任何東西會紅）。修法不是把 audit 改成忽略失敗');
  const pinned = PIN.exec(deploy[upgrade])[1];
  assert.ok(upgrade < audit,
    '換 npm 那一步要排在 npm audit 前面（也在 npm ci 前面），不然那兩步用的還是舊的 npm');
  const install = deploy.findIndex((l) => /^run:\s*npm ci$/.test(l));
  assert.ok(install !== -1 && upgrade < install,
    '換 npm 那一步也要排在 `npm ci` 前面——npm ci 自己也會做一次依賴通報，排在後面的話那一次仍走舊的 npm');
  // 複審後掃第 3 條：上一步退 0 不代表 PATH 上的 npm 真的換掉了（裝到別的 global prefix 時當步仍綠）。
  // 那一句 test 是這支修法在雲端唯一的執行期證據，而且它比對的版本要跟裝的那一顆逐字相同。
  const verify = deploy.findIndex((l) => /^run:\s*test "\$\(npm -v\)" = "(\d+\.\d+\.\d+)"$/.test(l));
  assert.ok(verify !== -1,
    'deploy-runtime 少了「確認 PATH 上的 npm 真的換成釘住的那一顆」那一步（`test "$(npm -v)" = "<版本>"`）——'
      + '沒有它，npm 裝到別的目錄時整個 job 照樣綠，而 audit 用的還是會退回舊管道的那一顆');
  assert.equal(/^run:\s*test "\$\(npm -v\)" = "(\d+\.\d+\.\d+)"$/.exec(deploy[verify])[1], pinned,
    `確認那一步比對的版本（${/"(\d+\.\d+\.\d+)"$/.exec(deploy[verify])[1]}）跟裝的那一顆（${pinned}）不一樣——`
      + '兩處只改一處時，這個 job 會在確認那一步紅，但紅的原因會被誤讀成「npm 沒換成功」');
  assert.ok(upgrade < verify && verify < install,
    '確認那一步要緊接在換 npm 之後、而且仍在 `npm ci` 前面（先確認換好了，再讓後面幾步去用它）');
});

test('CI：dev-machine 探照燈 job 還在、而且仍是 continue-on-error（不擋部署）', () => {
  // 只看 dev-machine 自己的段落（Grok #610 複審後掃 2：切到檔尾的話，後面任何一個 job 的四格 continue-on-error 都能替它過關）
  const job = jobBlock(uncommented(read('.github/workflows/ci.yml')), 'dev-machine');
  assert.match(job, /^ {4}continue-on-error: true$/m, 'dev-machine 的 job 級 continue-on-error: true 不見了——它是探照燈不是門，紅了不該封住部署');
});

// Grok #610 複審後掃 3：正本收成一份之後，沒有任何題釘「這一份仍是校對→糾察→考試」——舊路把三行寫死在鉤子與 yml，
// 改掉任一行實跑 pre-push 的序列題就紅；新路只要 checks.commands 被改成一支立刻成功的指令，執行器退 0、鉤子與雲端都放行。
// 套件的執行器考題自己劃界「守不到三關命令本身對不對」（tests/run-checks.test.js 檔頭），所以由使用專案這裡釘。
test('三關登記：settings.json 的 checks.commands 仍是 校對（typecheck）→糾察（lint）→考試（test）三道、順序不變', () => {
  const { checks } = JSON.parse(read('settings.json'));
  assert.deepEqual(checks.commands, [['npm', 'run', 'typecheck'], ['npm', 'run', 'lint'], ['npm', 'test']],
    'checks.commands 變了——它是本機推送前鉤子與雲端上線 job 共用的唯一正本，少一道或換順序＝兩邊同時少跑；真要改，連本題與 docs/project-collaboration.md「本專案協作附則」的「自動守門的現況」那段一起改');
});
