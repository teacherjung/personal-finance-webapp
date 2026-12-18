# 專案設定（每個使用這套架構的專案填一份；規矩本文與機器都從這裡取值）

這是產物：值住在 settings.json，改完跑 node tools/build-settings.js。搬進專案後把每個「未設定」填掉；沒填的欄位＝那條規矩的機器退化成靠自覺。「填了設定」和「機器已啟用」是兩件事，最後一節逐支登記。

本檔裡的指令是**展示**：一格一格用空白隔開，含空白、引號、反斜線或換行的那一格用 JSON 字串寫（例如換行寫成 \n）。不要把展示文字直接貼進終端機跑——那樣 \n 會變成字面的反斜線加 n；執行一律用 settings.json 裡的陣列、經工具入口。

## 一、參與者識別值

PR說明的「實作者」「複審者」兩欄、結論標頭與自評的角色格，填的是這裡的識別值，不是職稱。參與者可以登記三個以上：多一位就在下表多加一列（例如第三個 AI）。

值域：現階段只准純拉丁字母：結論標頭的正則只收 A 到 Z 的字母，協作欄位閘收得寬，兩道機器值域不同——要放寬就得標頭、欄位閘整族一起改。

| 參與者 | 識別值 | 貼文帳號 |
|---|---|---|
| 裁示者（人） | William | teacherjung |
| AI 甲 | Claude | teacherjung |
| AI 乙 | Codex | teacherjung |
| AI 丙（2026\-12\-16 起退役：本人「不要Grok這個座位了」；2026\-12\-17 拿掉 reviewers 那一列，這一列留著只為認歷史留言的 Grok 身分） | Grok | teacherjung |
| 本工作線技術裁示者（GPT‑6\.1 Sol）；\#748 正式複審另由未參與實作及本支技術裁示的獨立場次擔任 | Sol | teacherjung |
| AI 丁（本人指定的實作或單輪複審） | Gemini | teacherjung |
| 一般裁示代理（Carbon High，2026\-11\-16 留痕 6919206199 授權、2026\-11\-30 UTC 留痕 7284845598 結止；錢與禁區及本人保留決定除外） | Carbon | teacherjung |
| 一般裁示代理（Fable 5\.2 最高推理，2026\-11\-30 UTC 留痕 7284845598 授權）；2026\-12\-08 UTC 起另管 owner\-delegated 路由的三類：個資公開（B5 本人個人狀況除外）、刪除、讓檢查變鬆（留痕 7521342689）；錢與禁區、A5 本人點頭、產品／畫面驗收與 G2 疑似破口除外 | Fable | teacherjung |
| AI 戊（本人 2026\-12\-07 指定的複審後掃掃描者，Antigravity CLI \`agy\`；只做掃描，不做正式複審、實作、提交或合併） | Antigravity | teacherjung |

貼文帳號資格：只採計登記在參與者表裡的貼文帳號貼的 ❓／⚖️／🚫；沒登記的帳號貼的不採計為有效留痕——它貼的 ❓ 不入待裁，它貼的 ⚖️／🚫 不能替已採計的問題收口（原題繼續待裁），形狀合規的會另列成疑似。⚖️ 另外要由裁示者那一位的帳號貼。結論閘只認識別值、不認帳號。多方共用同一個帳號時，機器分不出是誰親自貼的——那是這套機制的邊界，不是保證。

分工設定（規矩 A1；裁示者沒有逐支指定時，PR說明的「實作者」「複審者」兩欄照這個填）：實作者＝Claude；複審者＝Codex

擁有者（規矩 A1；快速通道（擁有者）由他當複審者，F12，結論閘認他的「通過」不要求固定小標）：William

### 裁示者指派（A1）

預設選取模式：明確時間表。

指定範圍內交由該裁示者判斷；本人保留事項仍依規則。範圍語意與來源真偽由實作者及複審核對，工具只核登記、留痕路由與時間。標準留痕見 templates/ruling-record.md。

default 是全專案預設路由；其餘識別值只供明列範圍。依裁示建立時間選有效期，default 無有效期時回擁有者。未登記 default 時相容舊參與者角色的唯一裁示者；沒有則回擁有者，有多位則算不出來。換人保留舊期，不覆寫歷史。

| 路由 | 裁示者 | 範圍 | 開始（含） | 結束（不含） | 指派來源 |
|---|---|---|---|---|---|
| default | William | 舊制預設裁示期間（擁有者本人直接裁示；2026\-11\-16 啟用一般代裁前之歷史段） | 舊制起點未載明 | 2026\-11\-16T14\:27\:09Z | https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/752\#issuecomment\-6919206199 |
| default | Carbon | 一般裁示代理（Carbon High；錢與禁區、A5 本人點頭、產品／畫面驗收、個資公開與 G2 疑似破口等本人保留決定除外） | 2026\-11\-16T14\:27\:09Z | 2026\-11\-30T16\:32\:54Z | https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/752\#issuecomment\-6919206199 |
| default | Fable | 一般裁示代理（Fable 5\.2 最高推理 claude\-fable\-5\-2／max；錢與禁區、A5 本人點頭、產品／畫面驗收、個資公開與 G2 疑似破口等原屬本人保留的事項除外：2026\-12\-08 起分走 owner\-only 與 owner\-delegated，貼 ❓ 要標指派行） | 2026\-11\-30T16\:32\:54Z | 未結束 | https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/752\#issuecomment\-7284845598 |
| owner\-reserved | William | 本人保留事項專用路由（錢與禁區 B1〜B3、A5 本人點頭、產品／畫面驗收、個資公開、放寬檢查與 G2 疑似破口；一律只認擁有者 William 本人裁示，任何一般代裁不可收口） | 2026\-11\-16T14\:27\:09Z | 2026\-12\-08T15\:12\:36Z | https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/752\#issuecomment\-7284845598 |
| owner\-only | William | 本人保留事項專用路由（錢與禁區 B1〜B3、B5 本人個人狀況要不要公開（判不出算不算＝算）、A5 本人點頭、產品／畫面驗收、G2 疑似破口；一律只認擁有者 William 本人裁示，任何代裁不可收口） | 2026\-12\-08T15\:12\:36Z | 未結束 | https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/754\#issuecomment\-7521342689 |
| owner\-delegated | Fable | 原屬本人保留、本人 2026\-12\-08 選 c 交給代裁的三類：個人資料要不要公開（B5 本人個人狀況除外）、刪除、讓檢查變鬆（放寬、關掉或豁免閘、弱化考題通過條件、關掉重開 PR 以脫離閘的阻擋；不及於 B 節絕對邊界與 A2 唯一不變量本身）；照 Fable 5\.2 最高推理（claude\-fable\-5\-2／max）的建議做，做完在回報告訴本人；會永久刪掉、救不回來的，Claude 動手前另依自身安全規定先跟本人確認；錢與禁區、A5 本人點頭、產品／畫面驗收與 G2 疑似破口不在此路由 | 2026\-12\-08T15\:12\:36Z | 未結束 | https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/754\#issuecomment\-7521342689 |
| session25\-technical | Sol | 既有 25 項工程及必要前置的技術裁示；A5 本人點頭、產品／畫面驗收、個資公開與錢邊界保留事項除外 | 2026\-10\-14T05\:54\:25Z | 2026\-11\-16T14\:27\:09Z | https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/689\#issuecomment\-6161914097 |
| finance\-backlog\-20261019 | Sol | 本輪理財待辦逐項核實、施工及必要前置的技術裁示；A5 本人點頭、本人實際驗收、個資公開及錢邊界保留事項除外，不恢復手機、雲端或理財 Gemini／掃描線 | 2026\-10\-18T18\:20\:30Z | 2026\-11\-16T14\:27\:09Z | https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/708\#issuecomment\-6253454472 |

## 二、來源字串標準表（結論標頭的來源欄；寫作義務：跨輪次一字不改、不含會變的東西）

| 審查工具或工作階段 | 逐字來源字串 |
|---|---|
| 本機 codex CLI 起的審查 session | codex CLI |
| Claude Code CLI 起的審查 session | Claude CLI |
| Codex 桌面 session | Codex 桌面 |
| Claude 桌面 session | Claude 桌面 |
| William 本人（畫面驗收／產品裁決） | William 本人 |
| Grok CLI 隔離盒起的正式複審（Grok 座位已退役；留著只為認歷史留言的來源字串） | Grok CLI |
| Gemini 原生 CLI 正式複審 | Gemini CLI |
| Antigravity CLI 起的唯讀掃描 | Antigravity CLI |

## 三、清單與正本的位置

| 項目 | 規矩 | 位置 |
|---|---|---|
| 禁區工具與能力清單（含攔截器安裝在哪一方） | B1 | 規則正本＝AGENTS\.md「🛑 錢的絕對邊界」節（William 2026\-08\-03 拍板）；攔截器裝在哪幾層、各層怎麼驗、Claude 側改清單的手續＝docs\/money\-guard\-operations\.md 的機械層說明；專案內的攔截器＝\.claude\/settings\.json（進版控：permissions\.deny 兩支全名＋PreToolUse 剛好一組＝釘指紋那一行、ConfigChange 剛好一組＝設定變更攔截；兩組逐字等於 node tools\/guard\-copy\.js \-\-claude\-line 印的那兩組＝範本 templates\/hook\-claude\-pinned\.json 填上這棵樹四個檔的指紋，test\/money\-kit\-hook\.test\.js ① 釘），家目錄與平台層的設定不在 repo、也不寫在這裡。清單現況：只有一份＝根目錄 settings\.json 的 forbidden；2026\-09\-19 起 Claude 側那一行不讀這棵樹的清單，讀的是 tools\/guard\-copy\.js \-\-claude 從已合併版本抽出、放在每台機器家目錄 \.local\/share\/ai\-collab\-kit\/guard\/\<指紋\> 的固定複本（在那之前是每次呼叫重讀那棵樹的活讀那一行＝templates\/hook\-claude\.json）——改了清單要照機械層說明的手續在同一支重印那一行、合併後每台機器補複本，才會生效；測試鈕 mcp\_\_guard\_canary\_\_ping 只在 forbidden\.deny 上。搬家第 3 步 B 支（2026\-09\-16）到第 8 步（2026\-09\-18）之間曾與寫死詞表的 python v6 那組並存，第 8 步照第 15 題 a 拆掉 python 那組、照第 14 題 a 刪掉 Codex 專案層副本 \.codex\/hooks\.json。Codex 全域層讀的是 tools\/guard\-copy\.js 從已合併版本抽出、放在倉庫外的固定複本（哪個版本＝重抽時的合併紀錄），登記與信任不在 repo。其他層怎麼讀清單不寫在這裡。受管設定層（2026\-09\-21 William 裁 a）＝本機系統目錄的 managed\-settings\.json，裡面只放那兩支下單工具的拒絕清單、不放鉤子；它不在 repo、沒有任何考題或閘看得到，裝法與驗收＝套件範本 templates\/managed\-deny\-install\.md，哪一台裝了與驗收結果記在 PROJECT\.md。 |
| 真實資料檔清單 | B4 | AGENTS\.md 鐵則「敏感資料絕不進版控」那一條（列 data\/store\.json、\*\.bak、data\/\*backup\*）＋ \.gitignore 開頭「個人實際資料與憑證」那一節（最完整的一份）；scripts\/grok\-scan\.js 建盒子後的禁區檢查另帶一份（多 \.env、\.env\.local）——三份不一致、尚無單一正本（2026\-10\-10 整批同步：\.gitignore 尾端補了 \.env、\.env\.local，跟掃描那一份對上；AGENTS\.md 鐵則那一條沒列 \.env，三份仍未統一成單一正本） |
| 忽略清單、檢查豁免允許清單 | E7 | 忽略＝\.gitignore 與 prototype\/forest\-ui\-lab\/\.gitignore（兩份的生效樣式都由 settings\.json 的 ignoreLists 登記、套件的 tests\/ignore\-lists\.test\.js 逐字比對——搬家第 2 步起在本專案三關裡跑；根目錄那份另由 test\/no\-hiding\-places\.test\.js 的 ALLOWED\_GITIGNORE 再釘一份。所以改任何一份忽略檔，要同一支改 ignoreLists、ALLOWED\_GITIGNORE（根目錄那份時），並跑 node tools\/build\-settings\.js）；檢查豁免＝eslint\.config\.js 的兩組 ignores（全域一組＋xlsx 引入限制那組；test\/no\-hiding\-places\.test\.js 的 ALLOWED\_ESLINT\_IGNORES 以 import 讀實際值釘住）；型別檢查射程＝jsconfig\.json 的 include（test\/ 刻意不在；test\/ts\-check\-coverage\.test\.js 只釘 lib、public、scripts、test\-doubles、prototype 五個目錄與 server\.js 必須直接納入，不釘還排除了什麼）；版控外的 \.git\/info\/exclude 不在射程 |
| 路標考題掃描的目錄範圍 | K3 | test\/comment\-test\-refs\.test\.js：掃 test\/ 第一層的 \*\.test\.js 與 test\/helpers\/ 第一層的 \.js，更深的子目錄不在射程（套件的 tests\/signposts\.test\.js 目錄寫死 tests\/、不讀這一格） |
| 三關的實際命令、執行環境版本、稽核等級（或唯一設定檔位置） | E2、E3 | 搬家第 4 步（2026\-09\-17）起＝settings\.json 的 checks 是三關命令的正本：本機門 scripts\/git\-hooks\/pre\-push 與雲端 \.github\/workflows\/ci\.yml「上線用的 Node（\.node\-version）」job 都呼叫 tools\/run\-checks\.js（三關前後的工作樹、主目錄布局與索引錨點由執行器自己驗；鉤子只叫執行器、本專案不再有第二支工作樹體檢＝William 2026\-09\-20 裁 a（拿掉本專案那支 scripts\/check\-worktree\-integrity\.js、只留套件那支，分兩支），落點＝https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/622\#issuecomment\-5743466843 ；執行順序照同一支的 https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/622\#issuecomment\-5743476335 調整，兩支都已合併：第一支 \#623（7612485）拿掉鉤子前後那兩次呼叫、把 08\-09 事故的病理與證據鏈搬到 docs\/bare\-repo\-incident\.md；第二支 \#624（7fdb8fe）刪掉那支腳本與只考它的考題（事故的原地重現題留著，改成不依賴它）。沿革：William 2026\-09\-18 裁搬家第 13 題 a＝兩支一起跑到搬家完工驗收、再拿掉本專案那支，落點＝https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/614\#issuecomment\-5724981414；2026\-09\-19 再裁 a＝先不拿：套件那支補上這支擋得住、它原本放行的四種壞法，本專案登記 checks\.mainWorktree＝一般工作樹、checks\.indexAnchors＝package\.json、AGENTS\.md、server\.js〔當時的依據是那支的 REQUIRED\_TRACKED；那支 2026\-09\-20 刪掉之後，改由 test\/kit\-check\-registration\.test\.js 直接釘這三個字面值〕，同步之後在暫存倉庫把同一批壞法各造一次、兩支結果一致才拿〔結果一致＝照套件 ai\-collab\-kit issue \#6 本文事先寫好的期待表：兩支不是逐一等價，表上登記的差異（這支多擋的，例如共用 core\.bare\=true 而每棵樹連主目錄都覆寫 false、store\.git 裸儲存庫；套件守不到的，例如 \-\-separate\-git\-dir 布局）之外逐列相同；跑出表上沒有的差異＝不拿〕，落點＝https\:\/\/github\.com\/teacherjung\/personal\-finance\-webapp\/pull\/617\#issuecomment\-5739129893；照期待表的對照結果＝套件 ai\-collab\-kit issue \#6 留言 5741036750）；跨PR試合併閘＝tools\/gates\/check\-cross\-merge\.js：在臨時樹先跑 checks\.prepareWorktree（npm ci；臨時樹已有 node\_modules 就退 3、不跑）再跑同一份 checks\.commands（舊的 scripts\/check\-cross\-pr\-merge\.js 已於 2026\-09\-18 搬家第 7 步刪除）；執行環境版本＝\.node\-version（CI 與 Render 部署同讀；package\.json 的 engines 是 start\.command 啟動時驗的下限；本機門不驗版本）；稽核等級＝ci\.yml 上線用 Node 那個 job 的 npm audit \-\-audit\-level\=high（只在雲端跑） |
| 必要檢查名單與分支保護設定（指向平台上的設定正本與驗證入口，不另抄一份會漂的名單） | E3、H3 | 正本在 GitHub：main 分支保護的 required\_status\_checks（唯讀重讀：gh api repos\/teacherjung\/personal\-finance\-webapp\/branches\/main\/protection）；紀錄與驗證入口＝docs\/github\-branch\-protection\-setup\.md；檢查名逐字對應 \.github\/workflows\/ci\.yml 與 \.github\/workflows\/collab\-fields\.yml 的 job 名 |
| 合併步驟登記正本（閘登記對帳題讀它） | H1 | settings\.json 的 gates（登記；每筆＝name／rules／command／args／state）；各閘腳本＝tools\/gates\/\*\.js；對帳考題＝tests\/settings\.test\.js（磁碟上的閘 vs 登記的閘）；合併指令 tools\/merge\.js 只跑登記為已啟用的閘、任一非零就停。切換日（2026\-09\-17）之前＝舊程序文件的合併步驟清單＋scripts\/check\-\*\.js 自報的 MERGE\_GATE；舊閘腳本已於 2026\-09\-18 搬家第 7 步（\#614）刪除；切換日到刪除之間不在任何合併路徑上 |
| 「按合併鍵」前要查的三種例外（裁示者叫停、本支還沒回的待裁、改到禁區清單的PR要擁有者點頭） | A5 | 靠自覺、沒有專屬清單：叫停＝看對話與本支PR的留言；本支還沒回的待裁＝node tools\/pending\-rulings\.js 列出、掛在本支的那幾題；改到禁區清單的PR＝先等擁有者點頭（本專案算「改到禁區清單」的：settings\.json 的 forbidden 那一塊、判斷程式 tools\/forbidden\-tools\.js、同一份指紋的 tools\/settings\-data\.js 與 tools\/package\.json、整份 \.claude\/settings\.json、抽複本的 tools\/guard\-copy\.js、四份 templates\/hook\-\*\.json、測試鈕 tools\/canary\-server\.js 與 \.mcp\.json、同步時套件空白範本 tests\/helpers\/unfilled\-settings\.json 的 forbidden 那一塊（專案清單的地板）有變、AGENTS\.md「🛑 錢的絕對邊界」那一節及搬出的 docs\/money\-guard\-operations\.md；清單本身見 B1 那一列）。三種都沒有＝按合併鍵前不用問裁示者；高風險與新功能也不在合併前另做實測（裁示者 2026\-09\-28 裁 ④ 第 D2 題 b：合併後照 H6 那一列分級驗收、驗不過就退回；某一支要先測就叫停） |
| 合併後驗收分級與動作的正本（路徑家族表＋各級動作） | H6 | settings\.json 的 acceptance（路徑家族表＋每一級的動作；由 tools\/acceptance\-tier\.js 讀、合併後跑；每條家族的級別由 test\/acceptance\-table\.test\.js 逐條釘住、F 排第一照 William 2026\-09\-15 搬家第 3 題 a；第 6 步 2026\-09\-17 起，舊的 scripts\/acceptance\-tier\.js 已退役） |
| 「指示檔」與「常設指示」寫在哪（各方開工時會自動讀進去的那一份；每一家讀多少照它的限制，見位置欄） | K6 | 根目錄 AGENTS\.md 的「William 的常設指示」那一節。不建 CLAUDE\.md（也不建 CLAUDE\.local\.md、\.claude\/CLAUDE\.md；工作目錄的上層任何一層也算）：只要有它，Claude 就只讀它、不讀 AGENTS\.md；Codex 只自動讀 AGENTS\.md 前約 32 KB，所以那份要保持短（本專案上限 28\,000 位元組，test\/agents\-entry\.test\.js 守） |
| 「進度摘要」放在哪、已結束的留幾天（各方共用一份） | J5 | 主目錄的上一層、檔名 progress\-summary\.md，跟套件倉庫 ai\-collab\-kit 共用同一份（兩個主目錄在同一層；以主目錄為準，放在別處的工作資料夾（樹）的上一層不是這裡）；附件（證據位置）從 2026\-10\-09 起另放同一層的 progress\-attachments\.md，本檔的附件那一節只留指標（檢查時帶 \-\-attachments）。已結束的留 30 天（William 2026\-10\-07 裁，取代 2026\-09\-21 對本專案裁的七天）。歷史（J5「經過不寫，歷史留在版本控制」）：主目錄的上一層那個資料夾本身是一個只在本機、不推送的 git 小倉庫，只追蹤這份、附件檔與同一層幾份倉庫外文件（William 2026\-10\-07 裁），每次更新由更新的那一方提交一次、只帶自己改的檔。這個小倉庫不是本專案的倉庫：考題、閘與PR的差異都看不到它；形狀、兩個時間、沒動的線、附件條號由進度摘要檢查列出（只列不擋），內容真不真、清理（結案縮一行、超過保留天數刪）靠更新的那一方（靠自覺） |

待辦清單（開工印待辦 tools/backlog-touch.js 讀它；規矩 F6）：docs\/backlog\-status\.md 的「\# 理財未結事項現況（2026\-11\-04）」那一節

使用這個套件的專案（下游落後 tools/downstream-lag.js 讀它、開工時手動跑、只列不擋；只有套件倉庫要填，使用專案留空）：（沒有登記）

主幹分支名（原閘寫死 main，規矩 H2、H3、H4）：main

## 四、掃描發射者（規矩 A1、G1、G4）

- 掃描者識別值：Antigravity；怎麼起：Antigravity CLI（agy，Gemini 4 Neon XHigh），經 node tools\/review\-launch\.js \-\-scan \<編號\> 在暫存掃描樹啟動；實際由 node tools\/review\-launch\.js \-\-agy\-exec 的隔離箱執行（套件 \#141；仿 Grok 箱：macOS Seatbelt 預設拒絕、隔離 git 複本、William另外登入的箱子專用登入以複本進箱並隨箱刪；箱裡不給終端、只准讀隔離樹與提示檔；擋得住與守不到的範圍見 reviewers 的 Antigravity 列），掃完由 \-\-scan\-post 核對樹乾淨、標頭合規且不含複審結論記號後代貼 🔍 掃描留言，再用 \-\-scan\-close 收樹；步驟見 docs\/project\-collaboration\.md「Antigravity 掃描（本專案）」（沒有掃描者＝掃描表判要掃的那幾支，掃描紀錄寫「未執行：本專案無掃描者」，由下面指定的那一方記錄並轉正式；判不掃的照規矩 G1）
- 誰指派、登記在哪：實作者或發審者（能起掃描者的那一方；RULES A1、G4）：依 William 2026\-12\-09 指示掃描全部改用 Antigravity 的 Gemini Neon 最高推理（原話見 AGENTS\.md「William 的常設指示」），同日選 a 先替 agy 做隔離箱、箱子用一份專用登入（套件 \#141 留言 7554390476、7557009198）；掃描者不得同時是該支實作者或複審者（G1）。之前的預設 Claude CLI（William 2026\-11\-29 指示，理財 \#752 留言 7257511571）照舊可帶 \-\-scanner Claude 起（Claude 列的 scanCommand）；Gemini 列也有 scanCommand（2026\-12\-14 起不派工）；Grok 座位 2026\-12\-16 UTC 起退役、複審列已拿掉，指名 Grok 掃描一律被拒。Antigravity 額度用完時是否改用別的掃描者尚未經本人授權，屆時依 G3 如實記錄未執行或先問本人。2026\-10\-20 原話條件式授權範圍為 Grok 掃描用量用完時改用 Gemini 原生掃描（Grok 已退役，這個條件不會再發生）（若依該條件切換須先將 scanner 切回 Gemini，因 scripts\/gemini\-scan\-native\.js 會核對 scanner\.participant \=\=\= \'Gemini\'，見 docs\/project\-collaboration\.md）。
- 兩方都起得了時：兩方都起得了時由實作者發射；掃描者不得同時是該支實作者或複審者（G1）。
- 沒有合格者時，誰記錄未執行、誰轉正式：沒有任何一方起得了時（G4），由實作者在 PR說明的「\#\#\# 複審後掃」下逐字寫「未執行：\<原因\>」並轉正式；掃得起但掃不成時（例如隔離箱拒絕啟動：agy 版本跟指令帶的 \-\-agy\-version 不同、啟動前預檢沒過、箱子專用登入不在；或 agy 碰到沒放行的動作而整輪結束，執行器退 2、不寫結果），由掃描發射者寫「未執行：\<原因\>」、轉正式也由它做，不盲目重送（先看執行器印的原因；要改放行範圍或版本＝重量後改設定、走 PR）；不自行換正式複審者；疑似破口依 G2。
- 掃描用的最強模型（規矩 G1；換新模型只改這裡）：gemini\-4\-neon\-xhigh；最高推理：xhigh
- 掃描留言標頭的來源字串：Antigravity CLI；啟動指令樣板（tools/review-launch.js --scan 替換記號後印出）：node tools\/review\-launch\.js \-\-agy\-exec \-\-mode scan \-\-cwd \{scanTree\} \-\-model \{model\} \-\-reasoning\-effort \{effort\} \-\-prompt\-file \{promptFile\} \-\-out \{outFile\} \-\-agy\-version 1\.5\.32

## 五、平台介面（規矩 E5、H1；閘要問平台的每一件事都走這裡）

套件只定「問什麼」與「答案長什麼樣」，每個動作填一條指令，指令要把答案印成約定形狀的 JSON。翻譯是這個專案的事，套件不碰任何平台的語彙。沒登記的動作被問到時一律不放行，不會回一個空答案假裝問過了。

平台：GitHub；倉庫身分（指令裡的 {project}）：teacherjung\/personal\-finance\-webapp；問平台前要清掉的選倉環境變數：GH\_REPO、GH\_HOST

| 動作 | 要問什麼 | 登記的指令 |
|---|---|---|
| change | 讀一支PR的基本資料 | gh pr view \{change\} \-R \{project\} \-\-json number\,title\,body\,baseRefName\,headRefName\,headRefOid\,state\,isDraft\,isCrossRepository\,autoMergeRequest\,changedFiles\,author \-\-jq \{id\:\(\.number\|tostring\)\,title\:\.title\,body\:\.body\,baseBranch\:\.baseRefName\,headBranch\:\.headRefName\,headSha\:\.headRefOid\,state\:\.state\,isDraft\:\.isDraft\,isCrossRepo\:\.isCrossRepository\,autoMergeOn\:\(\.autoMergeRequest\!\=null\)\,changedFileCount\:\(\.changedFiles\|tostring\)\,author\:\.author\.login\} |
| openChanges | 列出目前開著的每一支PR（⚠️ 必須是全部，分頁要在這條指令裡處理完；套件驗不到少給了幾支） | gh api \-\-paginate repos\/\{project\}\/pulls\?state\=open\&per\_page\=100 \-\-jq \[\.\[\]\|\{id\:\(\.number\|tostring\)\,baseBranch\:\.base\.ref\,headBranch\:\.head\.ref\,headSha\:\.head\.sha\,isDraft\:\.draft\,author\:\.user\.login\}\] |
| comments | 讀一支PR底下的留言（結論、裁示、撤回都靠它） | gh api \-\-paginate repos\/\{project\}\/issues\/\{change\}\/comments\?per\_page\=100 \-\-jq \[\.\[\]\|\{id\:\(\.id\|tostring\)\,author\:\.user\.login\,body\:\.body\,createdAt\:\.created\_at\}\] |
| allComments | 讀整個專案的每一則一般留言，各帶它所屬的PR編號（⚠️ 必須是全部、含已關的PR，分頁要在這條指令裡處理完） | gh api \-\-paginate repos\/\{project\}\/issues\/comments\?per\_page\=100 \-\-jq \"\[\.\[\]\|\{id\:\(\.id\|tostring\)\,author\:\.user\.login\,body\:\.body\,createdAt\:\.created\_at\,change\:\(\.issue\_url\|split\(\\\"\/\\\"\)\|last\)\}\]\" |
| allCommentsPage | 選填：讀整個專案一般留言的第 \{page\} 頁（從 1 起算，順序同 allComments；過了最後一頁要印空陣列）。登記了，待裁清單、待裁閘與送審產生器改成一頁一頁問、失敗只重試那一頁 | gh api repos\/\{project\}\/issues\/comments\?per\_page\=100\&page\=\{page\} \-\-jq \"\[\.\[\]\|\{id\:\(\.id\|tostring\)\,author\:\.user\.login\,body\:\.body\,createdAt\:\.created\_at\,change\:\(\.issue\_url\|split\(\\\"\/\\\"\)\|last\)\}\]\" |
| changedFiles | 讀一支PR動了哪些檔 | gh api \-\-paginate repos\/\{project\}\/pulls\/\{change\}\/files\?per\_page\=100 \-\-jq \"\[\.\[\]\|\{path\:\.filename\,status\:\.status\,previousPath\:\(\.previous\_filename \/\/ null\)\}\]\" |
| checks | 讀某一顆版本上跑過的檢查場次（⚠️ 必須是全部，分頁要在這條指令裡處理完） | gh api \-\-paginate repos\/\{project\}\/commits\/\{sha\}\/check\-runs\?per\_page\=100 \-\-jq \"\[\.check\_runs\[\]\|\{name\:\.name\,status\:\.status\,conclusion\:\.conclusion\,completedAt\:\.completed\_at\,producer\:\(if \.app then \(\.app\.id\|tostring\) else null end\)\}\]\" |
| requiredChecks | 讀主幹設了哪些必過檢查（名單的正本在平台上，不另抄一份會漂的） | gh api repos\/\{project\}\/branches\/\{branch\}\/protection\/required\_status\_checks \-\-jq \"\[\.checks\[\]\|\{name\:\.context\,producer\:\(if \(\.app\_id \/\/ \-1\) \< 0 then null else \(\.app\_id\|tostring\) end\)\}\]\" |
| branchSha | 讀一個分支現在指到哪一顆 | gh api repos\/\{project\}\/git\/ref\/heads\/\{branch\} \-\-jq \{sha\:\.object\.sha\} |
| repoTree | 讀別的倉庫某一條分支上的每一個檔（路徑與內容雜湊；⚠️ 必須是全部，平台把清單截斷時這條指令要失敗） | gh api repos\/\{repo\}\/git\/trees\/\{ref\}\?recursive\=1 \-\-jq \"if \.truncated then error\(\\\"平台把檔案清單截斷了\\\"\) else \[\.tree\[\]\|select\(\.type\=\=\\\"blob\\\"\)\|\{path\:\.path\,sha\:\.sha\}\] end\" |
| repoFile | 讀別的倉庫某一條分支上一個檔的內容（原文） | gh api repos\/\{repo\}\/contents\/\{path\}\?ref\=\{ref\} \-\-jq \{content\:\(\.content\|\@base64d\)\} |
| markReady | 把一支PR從草稿轉成正式 | node \-e \"process\.stderr\.write\(\'實跑：這個平台動作刻意封住，合併一律走 mergeCommand\\\\n\'\)\;process\.exit\(97\)\" \{change\} |
| merge | 按下合併鍵 | node \-e \"process\.stderr\.write\(\'實跑：這個平台動作刻意封住，合併一律走 mergeCommand\\\\n\'\)\;process\.exit\(97\)\" \{change\} |

## 六、三關（規矩 E2、E3、H4；跨PR試合併閘在臨時工作資料夾（樹）裡跑的就是這幾條）

- 臨時工作資料夾（樹）的準備指令（在新開的那一份裡跑一次，例如安裝相依；沒有就填「無」）：sh \-c \"if \[ \-e node\_modules \] \|\| \[ \-L node\_modules \]\; then echo \\\"臨時樹裡已經有 node\_modules（可能是被 commit 進來的連結）：不跑 npm ci，免得它順著連結清掉別棵樹的套件\\\" \>\&2\; exit 3\; fi\; exec npm ci \-\-prefer\-offline \-\-no\-audit \-\-no\-fund\"
- 三關指令（依序跑、任一非零＝紅；每一條要自己保證執行環境跟合併後的工作資料夾（樹）一致——套件驗不到這件事）：
  1. npm run typecheck
  2. npm run lint
  3. npm test
- 主目錄布局（只有三關執行器看；填「一般工作樹」＝從連結工作樹跑三關時，前後各問一次主目錄有沒有被判成裸倉庫、打不打得開；未設定＝不問）：一般工作樹
- 索引錨點（只有三關執行器看；填一串從根目錄算起的檔案路徑＝每一個都要在跑三關那棵樹的索引裡，前後各驗一次；未設定＝不驗）：package\.json、AGENTS\.md、server\.js

## 七、禁區（規矩 B1；攔截器的判斷讀這裡，程式裡不寫任何禁區的名字）

- 禁區叫什麼：錢（未設定＝攔截器一律拒絕）
- 會動到禁區的連接器（servers；登記方式與判斷見「兩張樣式表」）：deda1d5d\-1ccc\-4551\-9617\-156b9658d236
- 不會動到禁區的連接器（safeServers；登記方式與判斷見「兩張樣式表」）：12dbf356\-cefb\-4f87\-9b92\-870114879406、1765aa98\-7cc3\-47ce\-8c73\-1c9859ff4ced、1a59c906\-04da\-521d\-bda7\-7f71b9f9e01c、6f616b42\-0ed8\-571e\-823f\-ee4aca6b7ce9、a3d22476\-476d\-4ed9\-bc5f\-9b649571fcda、c60d4cf2\-a841\-43c3\-97bc\-7f3ee9023a1b、terminal、visualize、scheduled\-tasks、mcp\-registry、Claude\_Browser、claude\-in\-chrome、Claude\_Code\_iOS\_Simulator、ccd\_session、ccd\_view、ccd\_pr、ccd\_settings、ccd\_host、ccd\_connectors、ccd\_directory、ccd\_session\_mgmt、ccd\_sidebar、ccd\_window、node\_repl、computer\-use、openaiDeveloperDocs
- 個別准用的完整工具名（allowedTools；登記方式與判斷見「兩張樣式表」）：mcp\_\_ccd\_turn\_\_update\_plan、mcp\_\_code\_review\_\_pull\_requests\_checks、mcp\_\_codex\_app\_\_archive\_worktree、mcp\_\_codex\_app\_\_attach\_artifact、mcp\_\_codex\_app\_\_attach\_worktree、mcp\_\_codex\_app\_\_automation\_update、mcp\_\_codex\_app\_\_capture\_screen\_context、mcp\_\_codex\_app\_\_check\_app\_update、mcp\_\_codex\_app\_\_compile\_latex\_document、mcp\_\_codex\_app\_\_connect\_spaces\_artifact、mcp\_\_codex\_app\_\_consume\_usage\_reset、mcp\_\_codex\_app\_\_create\_sidebar\_section、mcp\_\_codex\_app\_\_create\_spaces\_artifact、mcp\_\_codex\_app\_\_create\_thread、mcp\_\_codex\_app\_\_create\_worktree、mcp\_\_codex\_app\_\_delete\_sidebar\_section、mcp\_\_codex\_app\_\_end\_realtime\_voice\_call、mcp\_\_codex\_app\_\_fork\_thread、mcp\_\_codex\_app\_\_get\_handoff\_status、mcp\_\_codex\_app\_\_get\_usage\_limits、mcp\_\_codex\_app\_\_get\_worktree\_creation\_status、mcp\_\_codex\_app\_\_handoff\_thread、mcp\_\_codex\_app\_\_list\_archived\_threads、mcp\_\_codex\_app\_\_list\_artifacts、mcp\_\_codex\_app\_\_list\_projects、mcp\_\_codex\_app\_\_list\_threads、mcp\_\_codex\_app\_\_load\_workspace\_dependencies、mcp\_\_codex\_app\_\_move\_project\_to\_sidebar\_section、mcp\_\_codex\_app\_\_move\_thread\_to\_project、mcp\_\_codex\_app\_\_move\_thread\_to\_sidebar\_section、mcp\_\_codex\_app\_\_navigate\_to\_codex\_page、mcp\_\_codex\_app\_\_open\_in\_codex、mcp\_\_codex\_app\_\_read\_page\_reference、mcp\_\_codex\_app\_\_read\_thread、mcp\_\_codex\_app\_\_read\_thread\_terminal、mcp\_\_codex\_app\_\_remove\_artifact、mcp\_\_codex\_app\_\_rename\_sidebar\_section、mcp\_\_codex\_app\_\_reorder\_section、mcp\_\_codex\_app\_\_reorder\_sidebar\_projects、mcp\_\_codex\_app\_\_reorder\_sidebar\_sections、mcp\_\_codex\_app\_\_restore\_worktree、mcp\_\_codex\_app\_\_send\_message\_to\_thread、mcp\_\_codex\_app\_\_set\_thread\_archived、mcp\_\_codex\_app\_\_set\_thread\_read\_state、mcp\_\_codex\_app\_\_set\_thread\_title、mcp\_\_codex\_app\_\_share\_thread、mcp\_\_codex\_app\_\_uninstall\_plugin、mcp\_\_codex\_app\_\_update\_sidebar\_preferences、mcp\_\_codex\_app\_\_wait\_threads、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_attach\_automation\_to\_page、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_create\_controller\_automation、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_create\_page、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_create\_page\_visualization、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_create\_space、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_edit\_page、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_find\_pages、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_get\_artifact\_execution\_status、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_get\_page\_auto\_update、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_get\_page\_sharing、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_get\_sharing\_availability、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_get\_space、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_get\_space\_sharing、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_inspect\_page\_reference、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_list\_page\_automations、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_list\_page\_comments、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_list\_pages、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_list\_spaces、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_manage\_page\_comment、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_move\_page、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_patch\_page、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_progress\_update、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_read\_page、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_read\_page\_changes、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_read\_page\_reference、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_read\_page\_transcript、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_reply\_page\_comment、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_run\_page\_auto\_update、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_search\_sharing\_recipients、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_set\_page\_auto\_update、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_trash\_page、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_update\_page\_sharing、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_update\_space\_sharing、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_upload\_artifact\_images、mcp\_\_codex\_apps\_\_chatgpt\_space\_\_write\_page\_reference、mcp\_\_codex\_apps\_\_codex\_document\_control\_\_execute\_document\_command、mcp\_\_codex\_apps\_\_codex\_document\_control\_\_get\_document\_tool\_schemas、mcp\_\_codex\_apps\_\_codex\_document\_control\_\_list\_document\_sessions、mcp\_\_codex\_apps\_\_github\_\_add\_comment\_to\_issue、mcp\_\_codex\_apps\_\_github\_\_add\_issue\_assignees、mcp\_\_codex\_apps\_\_github\_\_add\_issue\_labels、mcp\_\_codex\_apps\_\_github\_\_add\_reaction\_to\_issue\_comment、mcp\_\_codex\_apps\_\_github\_\_add\_reaction\_to\_pr、mcp\_\_codex\_apps\_\_github\_\_add\_reaction\_to\_pr\_review\_comment、mcp\_\_codex\_apps\_\_github\_\_add\_review\_to\_pr、mcp\_\_codex\_apps\_\_github\_\_compare\_commits、mcp\_\_codex\_apps\_\_github\_\_convert\_pull\_request\_to\_draft、mcp\_\_codex\_apps\_\_github\_\_create\_blob、mcp\_\_codex\_apps\_\_github\_\_create\_branch、mcp\_\_codex\_apps\_\_github\_\_create\_commit、mcp\_\_codex\_apps\_\_github\_\_create\_file、mcp\_\_codex\_apps\_\_github\_\_create\_issue、mcp\_\_codex\_apps\_\_github\_\_create\_pull\_request、mcp\_\_codex\_apps\_\_github\_\_create\_tree、mcp\_\_codex\_apps\_\_github\_\_delete\_file、mcp\_\_codex\_apps\_\_github\_\_dismiss\_pull\_request\_review、mcp\_\_codex\_apps\_\_github\_\_download\_user\_content、mcp\_\_codex\_apps\_\_github\_\_download\_workflow\_artifact、mcp\_\_codex\_apps\_\_github\_\_enable\_auto\_merge、mcp\_\_codex\_apps\_\_github\_\_fetch、mcp\_\_codex\_apps\_\_github\_\_fetch\_blob、mcp\_\_codex\_apps\_\_github\_\_fetch\_commit、mcp\_\_codex\_apps\_\_github\_\_fetch\_commit\_workflow\_runs、mcp\_\_codex\_apps\_\_github\_\_fetch\_file、mcp\_\_codex\_apps\_\_github\_\_fetch\_issue、mcp\_\_codex\_apps\_\_github\_\_fetch\_issue\_comments、mcp\_\_codex\_apps\_\_github\_\_fetch\_pr、mcp\_\_codex\_apps\_\_github\_\_fetch\_pr\_comments、mcp\_\_codex\_apps\_\_github\_\_fetch\_pr\_file\_patch、mcp\_\_codex\_apps\_\_github\_\_fetch\_pr\_patch、mcp\_\_codex\_apps\_\_github\_\_fetch\_workflow\_job\_logs、mcp\_\_codex\_apps\_\_github\_\_fetch\_workflow\_job\_steps、mcp\_\_codex\_apps\_\_github\_\_fetch\_workflow\_run\_artifacts、mcp\_\_codex\_apps\_\_github\_\_fetch\_workflow\_run\_jobs、mcp\_\_codex\_apps\_\_github\_\_get\_commit\_combined\_status、mcp\_\_codex\_apps\_\_github\_\_get\_issue\_comment\_reactions、mcp\_\_codex\_apps\_\_github\_\_get\_pr\_diff、mcp\_\_codex\_apps\_\_github\_\_get\_pr\_info、mcp\_\_codex\_apps\_\_github\_\_get\_pr\_reactions、mcp\_\_codex\_apps\_\_github\_\_get\_pr\_review\_comment\_reactions、mcp\_\_codex\_apps\_\_github\_\_get\_profile、mcp\_\_codex\_apps\_\_github\_\_get\_repo、mcp\_\_codex\_apps\_\_github\_\_get\_repo\_collaborator\_permission、mcp\_\_codex\_apps\_\_github\_\_get\_user\_login、mcp\_\_codex\_apps\_\_github\_\_get\_users\_recent\_prs\_in\_repo、mcp\_\_codex\_apps\_\_github\_\_label\_pr、mcp\_\_codex\_apps\_\_github\_\_list\_installations、mcp\_\_codex\_apps\_\_github\_\_list\_installed\_accounts、mcp\_\_codex\_apps\_\_github\_\_list\_pr\_changed\_filenames、mcp\_\_codex\_apps\_\_github\_\_list\_pull\_request\_review\_threads、mcp\_\_codex\_apps\_\_github\_\_list\_pull\_request\_reviews、mcp\_\_codex\_apps\_\_github\_\_list\_recent\_issues、mcp\_\_codex\_apps\_\_github\_\_list\_repositories、mcp\_\_codex\_apps\_\_github\_\_list\_repositories\_by\_affiliation、mcp\_\_codex\_apps\_\_github\_\_list\_repositories\_by\_installation、mcp\_\_codex\_apps\_\_github\_\_list\_user\_org\_memberships、mcp\_\_codex\_apps\_\_github\_\_list\_user\_orgs、mcp\_\_codex\_apps\_\_github\_\_lock\_issue\_conversation、mcp\_\_codex\_apps\_\_github\_\_mark\_pull\_request\_ready\_for\_review、mcp\_\_codex\_apps\_\_github\_\_merge\_pull\_request、mcp\_\_codex\_apps\_\_github\_\_remove\_issue\_assignees、mcp\_\_codex\_apps\_\_github\_\_remove\_issue\_label、mcp\_\_codex\_apps\_\_github\_\_remove\_pull\_request\_reviewers、mcp\_\_codex\_apps\_\_github\_\_remove\_reaction\_from\_issue\_comment、mcp\_\_codex\_apps\_\_github\_\_remove\_reaction\_from\_pr、mcp\_\_codex\_apps\_\_github\_\_remove\_reaction\_from\_pr\_review\_comment、mcp\_\_codex\_apps\_\_github\_\_reply\_to\_review\_comment、mcp\_\_codex\_apps\_\_github\_\_request\_pull\_request\_reviewers、mcp\_\_codex\_apps\_\_github\_\_rerun\_failed\_workflow\_run\_jobs、mcp\_\_codex\_apps\_\_github\_\_rerun\_workflow\_job、mcp\_\_codex\_apps\_\_github\_\_resolve\_review\_thread、mcp\_\_codex\_apps\_\_github\_\_search、mcp\_\_codex\_apps\_\_github\_\_search\_branches、mcp\_\_codex\_apps\_\_github\_\_search\_commits、mcp\_\_codex\_apps\_\_github\_\_search\_installed\_repositories\_streaming、mcp\_\_codex\_apps\_\_github\_\_search\_installed\_repositories\_v2、mcp\_\_codex\_apps\_\_github\_\_search\_issues、mcp\_\_codex\_apps\_\_github\_\_search\_prs、mcp\_\_codex\_apps\_\_github\_\_search\_repositories、mcp\_\_codex\_apps\_\_github\_\_unlock\_issue\_conversation、mcp\_\_codex\_apps\_\_github\_\_unresolve\_review\_thread、mcp\_\_codex\_apps\_\_github\_\_update\_file、mcp\_\_codex\_apps\_\_github\_\_update\_issue、mcp\_\_codex\_apps\_\_github\_\_update\_issue\_comment、mcp\_\_codex\_apps\_\_github\_\_update\_pull\_request、mcp\_\_codex\_apps\_\_github\_\_update\_ref、mcp\_\_codex\_apps\_\_github\_\_update\_review\_comment、mcp\_\_codex\_apps\_\_gmail\_\_apply\_labels\_to\_emails、mcp\_\_codex\_apps\_\_gmail\_\_archive\_emails、mcp\_\_codex\_apps\_\_gmail\_\_batch\_modify\_email、mcp\_\_codex\_apps\_\_gmail\_\_batch\_read\_email、mcp\_\_codex\_apps\_\_gmail\_\_batch\_read\_email\_threads、mcp\_\_codex\_apps\_\_gmail\_\_bulk\_label\_matching\_emails、mcp\_\_codex\_apps\_\_gmail\_\_create\_draft、mcp\_\_codex\_apps\_\_gmail\_\_create\_label、mcp\_\_codex\_apps\_\_gmail\_\_delete\_emails、mcp\_\_codex\_apps\_\_gmail\_\_forward\_emails、mcp\_\_codex\_apps\_\_gmail\_\_get\_profile、mcp\_\_codex\_apps\_\_gmail\_\_list\_drafts、mcp\_\_codex\_apps\_\_gmail\_\_list\_labels、mcp\_\_codex\_apps\_\_gmail\_\_read\_attachment、mcp\_\_codex\_apps\_\_gmail\_\_read\_email、mcp\_\_codex\_apps\_\_gmail\_\_read\_email\_thread、mcp\_\_codex\_apps\_\_gmail\_\_search\_email\_ids、mcp\_\_codex\_apps\_\_gmail\_\_search\_emails、mcp\_\_codex\_apps\_\_gmail\_\_send\_draft、mcp\_\_codex\_apps\_\_gmail\_\_send\_email、mcp\_\_codex\_apps\_\_gmail\_\_update\_draft、mcp\_\_codex\_apps\_\_google\_calendar\_\_batch\_read\_event、mcp\_\_codex\_apps\_\_google\_calendar\_\_create\_event、mcp\_\_codex\_apps\_\_google\_calendar\_\_delete\_event、mcp\_\_codex\_apps\_\_google\_calendar\_\_fetch、mcp\_\_codex\_apps\_\_google\_calendar\_\_get\_availability、mcp\_\_codex\_apps\_\_google\_calendar\_\_get\_colors、mcp\_\_codex\_apps\_\_google\_calendar\_\_get\_profile、mcp\_\_codex\_apps\_\_google\_calendar\_\_list\_calendars、mcp\_\_codex\_apps\_\_google\_calendar\_\_list\_event\_labels、mcp\_\_codex\_apps\_\_google\_calendar\_\_read\_event、mcp\_\_codex\_apps\_\_google\_calendar\_\_respond\_event、mcp\_\_codex\_apps\_\_google\_calendar\_\_search、mcp\_\_codex\_apps\_\_google\_calendar\_\_search\_events、mcp\_\_codex\_apps\_\_google\_calendar\_\_set\_event\_label\_silently、mcp\_\_codex\_apps\_\_google\_calendar\_\_update\_event、mcp\_\_codex\_apps\_\_google\_contacts\_\_get\_profile、mcp\_\_codex\_apps\_\_google\_contacts\_\_read\_contact、mcp\_\_codex\_apps\_\_google\_contacts\_\_search\_contacts、mcp\_\_codex\_apps\_\_google\_drive\_\_batch\_update\_document、mcp\_\_codex\_apps\_\_google\_drive\_\_batch\_update\_presentation、mcp\_\_codex\_apps\_\_google\_drive\_\_batch\_update\_spreadsheet、mcp\_\_codex\_apps\_\_google\_drive\_\_bulk\_update\_file\_comments、mcp\_\_codex\_apps\_\_google\_drive\_\_copy\_file、mcp\_\_codex\_apps\_\_google\_drive\_\_create\_file、mcp\_\_codex\_apps\_\_google\_drive\_\_create\_folder、mcp\_\_codex\_apps\_\_google\_drive\_\_create\_presentation\_from\_template、mcp\_\_codex\_apps\_\_google\_drive\_\_delete\_file、mcp\_\_codex\_apps\_\_google\_drive\_\_duplicate\_sheet\_in\_new\_spreadsheet、mcp\_\_codex\_apps\_\_google\_drive\_\_export\_file、mcp\_\_codex\_apps\_\_google\_drive\_\_fetch、mcp\_\_codex\_apps\_\_google\_drive\_\_fetch\_file\_revision、mcp\_\_codex\_apps\_\_google\_drive\_\_find\_document\_text\_range、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_document、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_document\_comments、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_document\_paragraph\_range、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_document\_tables、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_document\_text、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_file\_comments、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_file\_metadata、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_presentation、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_presentation\_comments、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_presentation\_outline、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_presentation\_tables、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_presentation\_text、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_profile、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_slide、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_slide\_thumbnail、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_spreadsheet\_cells、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_spreadsheet\_comments、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_spreadsheet\_metadata、mcp\_\_codex\_apps\_\_google\_drive\_\_get\_spreadsheet\_range、mcp\_\_codex\_apps\_\_google\_drive\_\_import\_document、mcp\_\_codex\_apps\_\_google\_drive\_\_import\_presentation、mcp\_\_codex\_apps\_\_google\_drive\_\_import\_spreadsheet、mcp\_\_codex\_apps\_\_google\_drive\_\_list\_drives、mcp\_\_codex\_apps\_\_google\_drive\_\_list\_file\_revisions、mcp\_\_codex\_apps\_\_google\_drive\_\_list\_folder、mcp\_\_codex\_apps\_\_google\_drive\_\_recent\_documents、mcp\_\_codex\_apps\_\_google\_drive\_\_search、mcp\_\_codex\_apps\_\_google\_drive\_\_search\_spreadsheet\_rows、mcp\_\_codex\_apps\_\_google\_drive\_\_share\_file、mcp\_\_codex\_apps\_\_google\_drive\_\_update\_file、mcp\_\_codex\_apps\_\_google\_drive\_\_upload\_file、mcp\_\_codex\_apps\_\_hotline\_\_get\_local\_hotline、mcp\_\_codex\_apps\_\_notion\_\_fetch、mcp\_\_codex\_apps\_\_notion\_\_notion\_check\_mcp\_next\_steps、mcp\_\_codex\_apps\_\_notion\_\_notion\_convert\_page\_to\_skill、mcp\_\_codex\_apps\_\_notion\_\_notion\_create\_attachment、mcp\_\_codex\_apps\_\_notion\_\_notion\_create\_comment、mcp\_\_codex\_apps\_\_notion\_\_notion\_create\_database、mcp\_\_codex\_apps\_\_notion\_\_notion\_create\_file\_upload、mcp\_\_codex\_apps\_\_notion\_\_notion\_create\_folder、mcp\_\_codex\_apps\_\_notion\_\_notion\_create\_pages、mcp\_\_codex\_apps\_\_notion\_\_notion\_create\_view、mcp\_\_codex\_apps\_\_notion\_\_notion\_download\_attachment、mcp\_\_codex\_apps\_\_notion\_\_notion\_duplicate\_page、mcp\_\_codex\_apps\_\_notion\_\_notion\_get\_async\_task、mcp\_\_codex\_apps\_\_notion\_\_notion\_get\_comments、mcp\_\_codex\_apps\_\_notion\_\_notion\_get\_session\_status、mcp\_\_codex\_apps\_\_notion\_\_notion\_get\_teams、mcp\_\_codex\_apps\_\_notion\_\_notion\_get\_users、mcp\_\_codex\_apps\_\_notion\_\_notion\_list\_favorite\_pages、mcp\_\_codex\_apps\_\_notion\_\_notion\_list\_private\_pages、mcp\_\_codex\_apps\_\_notion\_\_notion\_list\_recent\_pages、mcp\_\_codex\_apps\_\_notion\_\_notion\_list\_session\_events、mcp\_\_codex\_apps\_\_notion\_\_notion\_list\_shared\_pages、mcp\_\_codex\_apps\_\_notion\_\_notion\_move\_pages、mcp\_\_codex\_apps\_\_notion\_\_notion\_query\_meeting\_notes、mcp\_\_codex\_apps\_\_notion\_\_notion\_query\_sessions、mcp\_\_codex\_apps\_\_notion\_\_notion\_read\_session\_event、mcp\_\_codex\_apps\_\_notion\_\_notion\_search\_agents、mcp\_\_codex\_apps\_\_notion\_\_notion\_search\_sessions、mcp\_\_codex\_apps\_\_notion\_\_notion\_send\_message\_to\_session、mcp\_\_codex\_apps\_\_notion\_\_notion\_show\_advanced\_analysis\_next\_steps、mcp\_\_codex\_apps\_\_notion\_\_notion\_spawn\_session、mcp\_\_codex\_apps\_\_notion\_\_notion\_stop\_session、mcp\_\_codex\_apps\_\_notion\_\_notion\_update\_data\_source、mcp\_\_codex\_apps\_\_notion\_\_notion\_update\_folder、mcp\_\_codex\_apps\_\_notion\_\_notion\_update\_page、mcp\_\_codex\_apps\_\_notion\_\_notion\_update\_view、mcp\_\_codex\_apps\_\_notion\_\_notion\_wait\_session、mcp\_\_codex\_apps\_\_notion\_\_query\_data\_sources、mcp\_\_codex\_apps\_\_notion\_\_query\_multiple\_data\_sources、mcp\_\_codex\_apps\_\_notion\_\_search、mcp\_\_codex\_apps\_\_pets\_\_adopt、mcp\_\_codex\_apps\_\_pets\_\_create\_pet、mcp\_\_codex\_apps\_\_pets\_\_delete\_pet、mcp\_\_codex\_apps\_\_pets\_\_get\_pet\_download\_link、mcp\_\_codex\_apps\_\_pets\_\_list\_pets、mcp\_\_codex\_apps\_\_pets\_\_prepare\_pet\_upload、mcp\_\_codex\_apps\_\_pets\_\_select\_pet、mcp\_\_codex\_apps\_\_pets\_\_share\_pet、mcp\_\_codex\_apps\_\_pets\_\_unshare\_pet、mcp\_\_codex\_apps\_\_pets\_\_update\_pet、mcp\_\_codex\_apps\_\_pets\_\_validate\_pet\_spritesheet、mcp\_\_codex\_apps\_\_plugin\_management\_\_get\_app\_permissions、mcp\_\_codex\_apps\_\_plugin\_management\_\_get\_plugin\_dependencies、mcp\_\_codex\_apps\_\_plugin\_management\_\_search\_plugins、mcp\_\_codex\_apps\_\_plugin\_management\_\_suggest\_plugins、mcp\_\_codex\_apps\_\_plugin\_management\_\_uninstall\_app、mcp\_\_codex\_apps\_\_plugin\_management\_\_update\_app\_permissions、mcp\_\_codex\_apps\_\_safety\_settings\_\_get\_family\_info、mcp\_\_codex\_apps\_\_safety\_settings\_\_get\_parental\_controls、mcp\_\_codex\_apps\_\_safety\_settings\_\_get\_trusted\_contact、mcp\_\_codex\_apps\_\_safety\_settings\_\_prepare\_parental\_control\_update、mcp\_\_codex\_apps\_\_safety\_settings\_\_update\_parental\_control、mcp\_\_codex\_apps\_\_search\_service\_\_web\_run、mcp\_\_codex\_apps\_\_sites\_\_add\_custom\_domain、mcp\_\_codex\_apps\_\_sites\_\_change\_site\_slug、mcp\_\_codex\_apps\_\_sites\_\_create\_schedule、mcp\_\_codex\_apps\_\_sites\_\_create\_site、mcp\_\_codex\_apps\_\_sites\_\_create\_source\_repository\_write\_credential、mcp\_\_codex\_apps\_\_sites\_\_deploy\_private\_site\_version、mcp\_\_codex\_apps\_\_sites\_\_deploy\_site\_version、mcp\_\_codex\_apps\_\_sites\_\_generate\_siwc\_bypass\_token、mcp\_\_codex\_apps\_\_sites\_\_get\_deployment\_status、mcp\_\_codex\_apps\_\_sites\_\_get\_environment\_variables、mcp\_\_codex\_apps\_\_sites\_\_get\_site、mcp\_\_codex\_apps\_\_sites\_\_get\_site\_version、mcp\_\_codex\_apps\_\_sites\_\_get\_site\_worker\_logs、mcp\_\_codex\_apps\_\_sites\_\_list\_custom\_domains、mcp\_\_codex\_apps\_\_sites\_\_list\_site\_versions、mcp\_\_codex\_apps\_\_sites\_\_list\_sites、mcp\_\_codex\_apps\_\_sites\_\_read\_database\_overview、mcp\_\_codex\_apps\_\_sites\_\_read\_database\_table\_rows、mcp\_\_codex\_apps\_\_sites\_\_refresh\_custom\_domain\_status、mcp\_\_codex\_apps\_\_sites\_\_remove\_custom\_domain、mcp\_\_codex\_apps\_\_sites\_\_save\_site\_version、mcp\_\_codex\_apps\_\_sites\_\_save\_version\_and\_deploy\_private、mcp\_\_codex\_apps\_\_sites\_\_update\_environment\_variables、mcp\_\_codex\_apps\_\_sites\_\_update\_site\_access、mcp\_\_codex\_apps\_\_sites\_\_update\_site\_metadata、mcp\_\_cua\_repl\_\_js、mcp\_\_cua\_repl\_\_js\_reset
- 碰禁區連接器上准用的工具（allowlist；分工見「兩張樣式表」）：get\_account\_balances、get\_account\_orders、get\_account\_positions、get\_account\_summary、get\_account\_trades、get\_alert、get\_alerts、get\_combo\_identifier、get\_company\_connections、get\_company\_themes、get\_option\_data、get\_option\_parameters、get\_order\_instructions、get\_pa\_allocation、get\_pa\_performance\_all\_periods、get\_price\_history、get\_price\_snapshot、get\_theme\_details、get\_watchlist、get\_watchlists、search\_contracts、search\_futures、search\_investment\_topics、whats\_new、provide\_customer\_feedback、create\_alert、update\_alert、delete\_alert、set\_alert\_status、create\_watchlist、edit\_watchlist、delete\_watchlist
- 逐字拒絕的工具名：mcp\_\_deda1d5d\-1ccc\-4551\-9617\-156b9658d236\_\_create\_order\_instruction、mcp\_\_deda1d5d\-1ccc\-4551\-9617\-156b9658d236\_\_delete\_order\_instruction、mcp\_\_guard\_canary\_\_ping
- 家族網的動詞：create、place、submit、send、stage、preview、prepare、draft、amend、modify、edit、update、cancel、delete、execute、close、open、buy、sell、purchase、exercise、liquidate、replace、redeem、pay、withdraw、withdrawal、transfer、xfer、deposit、remit、wire、disburse、cash\_out、cashout、encash、sweep、repay；名詞：order、trade、position、instruction、stock、share、security、securities、etf、option、future、bond、asset、fund、crypto、coin、locate、invoice、bill、cash、money、transfer、withdrawal、payment、payout、wallet、cheque、payee、loan、settlement；唯讀前綴（豁免到哪一道、代價與射程＝「兩張樣式表」，正本＝`docs/money-guard-two-pattern-tables.md`，本檔不重述）：get、list、search、fetch、read、query、view、show、describe、has、check、retrieve、export、download
- 兩張樣式表的條數：額外樣式 2 條、patternsReadSafe 5 條（分工＝見「兩張樣式表」）
- 額外樣式（patterns）：\(\^\|\_\)\(transfer\|withdraw\(al\)\?\|deposit\|remit\(tance\)\?\|payout\|disburse\(ment\)\?\|payment\|wire\)s\?\(\_\|\$\)、\(\^\|\_\)\(convert\|exchange\|swap\)\_\\w\*\?\(currenc\|fund\|money\|cash\|asset\|crypto\|coin\|stock\|share\|securit\)
- 額外樣式（patternsReadSafe）：\(\^\|\_\)\(move\|send\)\_\(fund\|money\|cash\|asset\|securit\[a\-z\]\*\|stock\|share\|crypto\|coin\)s\?\(\_\|\$\)、\(\^\|\_\)\(create\|place\|submit\|send\|stage\|preview\|prepare\|draft\|amend\|modify\|edit\|update\|cancel\|delete\|execute\|close\|open\|buy\|sell\|purchase\|exercise\|liquidate\|replace\|redeem\|pay\)\_\?\\w\*\?securit\[a\-z\]\*s\?\(\_\|\$\)、\(\^\|\_\)securit\[a\-z\]\*s\?\_\(create\|place\|submit\|send\|stage\|preview\|prepare\|draft\|amend\|modify\|edit\|update\|cancel\|delete\|execute\|close\|open\|buy\|sell\|purchase\|exercise\|liquidate\|replace\|redeem\|pay\)\(\_\|\$\)、\(\^\|\_\)\(convert\|swap\)\_\(currenc\[a\-z\]\*\|fund\|money\|cash\|asset\|crypto\|coin\|stock\|share\|securit\[a\-z\]\*\)s\?\(\_\|\$\)、\(\^\|\_\)\(transfer\|withdraw\(al\)\?\|deposit\|remit\(tance\)\?\|payout\|disburse\(ment\)\?\|payment\|wire\)s\?\(\_\|\$\)

## 八、合併後驗收分級（規矩 H6；分級工具讀這裡，只算不擋）

| 級別（從最重到最輕） | 動作 |
|---|---|
| F（工具安全設定） | 不是重啟，是 docs\/money\-guard\-operations\.md「通用安裝驗收完成條件」及機械層適用手續：\.claude\/settings\.json＝Claude Code 權限層正本（permissions\.deny 兩支全名＋PreToolUse 剛好一組＝釘指紋那一行、ConfigChange 剛好一組＝設定變更攔截；兩組逐字等於 node tools\/guard\-copy\.js \-\-claude\-line 印的＝templates\/hook\-claude\-pinned\.json 填上這棵樹四個檔的指紋，test\/money\-kit\-hook ① 釘逐字與組數、不准跳過）——那兩組不要手改：四個檔或那份範本一改，就在同一支重跑 \-\-claude\-line 換進來；合併後重開 Claude Code 對話讓新設定載入（設定變更攔截量到的是：2026\-09\-18、只量過專案設定檔這個來源，對話中途的專案設定改動不被那個對話載入；裝上時的驗收與「之後沒有例行重量」見 docs\/money\-guard\-operations\.md 機械層②），並確認家目錄 \~\/\.claude\/settings\.json 的 deny 仍在；Codex 側沒有專案層副本（2026\-09\-18 第 8 步刪了 \.codex\/hooks\.json），改 Codex 側＝下面①的重抽。｜協作套件那幾份（驗過沒有＝看 PROJECT\.md 與機器表的日期，這段只寫長期有效的步驟）：分三類——①執行時會讀的（settings\.json 的 forbidden 那一塊、tools\/forbidden\-tools\.js、tools\/settings\-data\.js、tools\/package\.json）：兩側都讀固定複本、都不讀這棵樹。Claude 側（2026\-09\-19 起；順序＝docs\/money\-guard\-operations\.md 機械層「Claude 側改清單的手續」與 tools\/guard\-copy\.js 檔頭；第一次換上那一次不同：先在每台機器補複本再更新重開，第一下測試鈕就該看到「在拒絕清單上」）：同一支裡重跑 node tools\/guard\-copy\.js \-\-claude\-line、把印出的那兩組換進 \.claude\/settings\.json（沒換＝真的對話裡那一行照舊指紋找到舊複本、靜靜照舊清單判，執行期沒有訊號；考卷裡會紅的有兩類：兩支等式題 test\/money\-kit\-hook ①、tests\/claude\-pin ①（訊息叫你重跑 \-\-claude\-line），以及每一題在暫存家裡實跑那一行的考題（money\-boundary 的探針、money\-kit\-hook ⓪②與③裡實跑那一行的題），錯誤輸出是「指紋對不上」那一句——在考卷裡它的意思是那一行沒跟著重印，不必轉給裁示者）→審查、合併→每台機器：更新→關掉所有 Claude 對話、開一個新的→叫測試鈕（下面說的同一個無害測試工具），這一下應該先看到「…（指紋對不上）」那一句、沒有 pong（還沒補複本；補複本刻意不自動＝William 2026\-09\-18 裁）→請 AI 在已合併的主幹上跑 node tools\/guard\-copy\.js \-\-claude 補複本→再叫一次，要看到拒絕理由含「在拒絕清單上」→需要時（例如收緊清單）node tools\/guard\-copy\.js \-\-retire \<舊指紋\> 退役舊的那一份。Codex 全域層讀的是固定複本，要在合併後的主幹上跑 node tools\/guard\-copy\.js 重抽、關掉所有 Codex 視窗與無頭程序並由外部執行者確認全停（含施工與發審程序）、在原位置換上新印出的那一組、William 重按信任（\*\*重抽＝新複本的路徑與指紋都寫進那一行＝那一行必變＝信任雜湊必變、一律重按\*\*；刪掉並存的別組、或那一組的位置變了＝也重按；沒有任何一種換法可以免重按——複本內容改了而那一行沒動，不是免重按、是指紋對不上＝所有 mcp\_\_ 工具全擋；順序＝tools\/guard\-copy\.js 檔頭⓪〜⑥）、叫清單上刻意放的那個無害測試工具（＝mcp\_\_guard\_canary\_\_ping，本體 tools\/canary\-server\.js，照第 8 題 a 永久留在 forbidden\.deny：它真的存在、就算真的執行了也不會碰到禁區、不會造成任何改變，\*\*而且不是禁區連接器（forbidden\.servers）上的工具——那上面的每一支，連唯讀的查詢、提醒、觀察清單，都不可以拿來試\*\*；拒絕驗收只准用它，不可以拿任何別的工具代替），要看到這一組的拒絕理由（含「在拒絕清單上」）——任何會碰到禁區的真工具（包括禁區連接器上的每一支），不論在不在清單上、不論攔截器擋不擋得住，一律絕不可以叫來試；拒絕驗收只准用那個無害測試工具；必要的放行面核對與舊複本引用處置依 docs\/money\-guard\-operations\.md「通用安裝驗收完成條件」，完成後才刪舊複本。②只在安裝時用的（templates\/hook\-claude\.json、templates\/hook\-claude\-pinned\.json、templates\/hook\-codex\.json、templates\/hook\-codex\-global\.json、tools\/guard\-copy\.js）：已裝好的鉤子不會重讀它們——範本的指令有改，就要把新指令換進\*\*已經裝了那份範本的地方\*\*（哪一側裝了哪一份＝看 PROJECT\.md 搬家那一段，這裡不寫；沒裝的範本改了＝沒有東西要換）：hook\-claude\-pinned\.json 已裝在專案 \.claude\/settings\.json（2026\-09\-19 起）：範本的指令改了＝同一支用 node tools\/guard\-copy\.js \-\-claude\-line 換那兩組→審查、合併→每台機器：更新（桌面捷徑）→跑 node tools\/guard\-copy\.js \-\-claude（四個檔沒動＝指紋不變、那一份已經在，照樣試跑一次）→關掉所有 Claude 對話重開（更新之後才重開）→叫測試鈕看到「在拒絕清單上」。只改範本時四個檔沒動、指紋不變，新舊兩行讀同一份複本、印同一句拒絕——這一下只證明載入的那一行擋得住、分不出新舊；新那一行有沒有載入靠的是「更新之後才重開」；hook\-claude\.json（活讀那一份）2026\-09\-19 起本專案沒裝——改了沒有東西要換；hook\-codex\.json 是 Codex 專案層那份——本專案沒裝（Codex 側走全域層），改了沒有東西要換，哪天要裝＝放進 \.codex\/hooks\.json、William 按信任；hook\-codex\-global\.json＝照①重抽並換組、重按信任。只改 tools\/guard\-copy\.js 而範本沒改，已安裝的不受影響，下次抽複本才用到。不做＝繼續跑舊指令或舊清單，沒有機器提醒。③測試鈕（tools\/canary\-server\.js、\.mcp\.json）：本體或登記一改，Claude 側要開新對話、Codex 側要關掉所有視窗與無頭程序再開，然後再叫一次測試鈕——要看到\*\*那一組\*\*的拒絕理由（含「在拒絕清單上」）才算數；\*\*看到 pong 一律不算通過\*\*：任一側看到 pong＝那一組沒載入或沒在跑，停下來查、回報，不改設定（它是攔截器拒絕驗收的唯一合法方式，壞了等於沒有拒絕驗收工具；裝法＝templates\/canary\-install\.md）。步驟與目的地規則＝tools\/guard\-copy\.js 檔頭與 templates\/hook\-codex\-global\.json 的說明。補複本（\-\-claude）與重抽（\-\-from … \-\-to …）一律用已更新那棵樹的 tools\/guard\-copy\.js（自我試跑的探針來源與失敗條件見 tools\/guard\-copy\.js 檔頭；不可拿舊工具處理新增欄位後的清單）。 |
| A（資料庫結構） | 重啟套不上：照 docs\/c6\-deploy\-and\-adversarial\-review\-runbook\.md 在 Supabase SQL Editor 重跑整份 db\/supabase\-schema\.sql（冪等），再照那份手冊驗；同支若也命中 C，本機 LOCAL 照 C 做。 |
| B（相依套件） | 先裝再重啟：桌面的同步重啟捷徑（住桌面、不在 repo）pull 到動 package\*\.json 的版本時會自動 npm install；走 repo 裡的 start\.command（不 pull、只在沒有 node\_modules 時裝）或主目錄已是最新版（沒有 pull 可做）就要在主目錄手動 npm install；裝完不可以停在這裡，接著照做：擁有者 重啟 App、以實際操作走完最核心的一條流程（PR 說明「怎麼驗收」那三句）；HOSTED 等 Render 重新部署後在線上走同一條。 |
| C（要重啟＋走核心流程） | 擁有者 重啟 App、以實際操作走完最核心的一條流程（PR 說明「怎麼驗收」那三句）；HOSTED 等 Render 重新部署後在線上走同一條。 |
| D（只動前端） | 重新整理頁面、看一眼「怎麼驗收」三句寫的畫面即可，不必重啟（沒有 service worker，express\.static 直接供應）。 |
| P（原型） | prototype\/ 不由 server\.js 供應：要看就開原型自己的預覽，不重啟理財 App。 |
| E（不需驗收） | 這一級的路徑本身不需驗收：同支若另列了其他級的動作，照那些做、這一行不算數；只有這一級（或只另有 F）時，回報寫「不需驗收：只動了 …」。 |

| 路徑家族（正規式） | 級別 |
|---|---|
| \^\\\.codex\/hooks\\\.json\$ | F（工具安全設定） |
| \^\\\.claude\/settings\\\.json\$ | F（工具安全設定） |
| \^settings\\\.json\$ | F（工具安全設定） |
| \^tools\/\(forbidden\-tools\|settings\-data\|guard\-copy\)\\\.js\$ | F（工具安全設定） |
| \^tools\/package\\\.json\$ | F（工具安全設定） |
| \^templates\/hook\-\(claude\|claude\-pinned\|codex\|codex\-global\)\\\.json\$ | F（工具安全設定） |
| \^\\\.mcp\\\.json\$ | F（工具安全設定） |
| \^tools\/canary\-server\\\.js\$ | F（工具安全設定） |
| \^db\/ | A（資料庫結構） |
| \^package\(\-lock\)\?\\\.json\$ | B（相依套件） |
| \^lib\/ | C（要重啟＋走核心流程） |
| \^server\\\.js\$ | C（要重啟＋走核心流程） |
| \^start\\\.command\$ | C（要重啟＋走核心流程） |
| \^\\\.node\-version\$ | C（要重啟＋走核心流程） |
| \^render\\\.yaml\$ | C（要重啟＋走核心流程） |
| \^scripts\/check\-node\-version\\\.js\$ | C（要重啟＋走核心流程） |
| \^scripts\/gemini\-native\-\(protocol\|transport\|runner\)\\\.js\$ | C（要重啟＋走核心流程） |
| \^scripts\/gemini\-browser\-\(\(protocol\|client\|runner\|cua\|files\|canary\)\\\.js\|sandbox\\\.sb\)\$ | C（要重啟＋走核心流程） |
| \^public\/ | D（只動前端） |
| \^public\-site\/ | D（只動前端） |
| \^prototype\/ | P（原型） |
| \^test\/ | E（不需驗收） |
| \^test\-doubles\/ | E（不需驗收） |
| \^docs\/ | E（不需驗收） |
| \^\[\^\/\]\+\\\.md\$ | E（不需驗收） |
| \^\\\.github\/ | E（不需驗收） |
| \^data\/seed\\\.json\$ | E（不需驗收） |
| \^scripts\/\(audit\-grok\-scan\|grok\-scan\|grok\-review\|grok\-final\-reply\|grok\-disk\-snapshots\|grok\-bump\|grok\-relay\|grok\-auth\-refresh\|grok\-sandbox\-canary\|gemini\-auth\|gemini\-client\|gemini\-relay\|gemini\-scan\|gemini\-review\|gemini\-runtime\-observer\|gemini\-review\-evidence\|gemini\-scan\-native\|c6\-adversarial\)\\\.js\$ | E（不需驗收） |
| \^scripts\/grok\-sandbox\\\.sb\$ | E（不需驗收） |
| \^scripts\/git\-hooks\/ | E（不需驗收） |
| \^\(eslint\\\.config\\\.js\|jsconfig\\\.json\|mutate\\\.sh\|\\\.gitignore\)\$ | E（不需驗收） |
| \^\\\.claude\/launch\\\.json\$ | E（不需驗收） |
| \^tools\/ | E（不需驗收） |
| \^tests\/ | E（不需驗收） |
| \^templates\/ | E（不需驗收） |
| \^rules\\\.json\$ | E（不需驗收） |
| \^kit\-lock\\\.json\$ | E（不需驗收） |
| \^cases\/DIGEST\\\.md\$ | E（不需驗收） |

沒列到的路徑一律當：C（要重啟＋走核心流程）

## 九、風險分級（規矩 D4；合併前算，跟第八節合併後的驗收是兩張不同的表）

| 路徑家族（正規式） | 風險級別 |
|---|---|
| \^public\/\[\^\/\]\+\\\.css\$ | 低 |
| \^public\-site\/\[\^\/\]\+\\\.css\$ | 低 |
| \^public\/\.\*\\\.\(js\|html\|ts\)\$ | 中 |
| \^public\-site\/\.\*\\\.html\$ | 中 |
| \^test\/ | 低 |
| \^docs\/ | 低 |
| \^\(README\|PROJECT\)\\\.md\$ | 低 |
| \^docs\/contracts\/ | 高 |
| \^docs\/\(project\-collaboration\|money\-guard\-operations\|money\-guard\-two\-pattern\-tables\|github\-branch\-protection\-setup\)\\\.md\$ | 高 |

沒列到的路徑算高（規矩 D4：判不出＝高）。

升級條件（內容碰到任一條，整支就算高）：

- 改到「金額」、「資料存取」、「機密」、「判準」、「禁區」或「閘」的做法（只是提到這些字不算）
- 刪掉或放寬「既有考題」的行為檢查
- 改到「契約」規定的行為或契約文件本身的做法（只是提到這個詞不算）
- 改到兩頁以上共用的畫面程式的做法（只是提到不算）
- 前端開始讀新的後端欄位

## 十、複審分級與掃描表（規矩 F2、G1；複審者的模型與推理見第十一節、掃描者的見第四節）

| 風險級別 | 全審 | 只核差異 | 通過後照 F6 回頭改的那一輪（含掃描後的修改） |
|---|---|---|---|
| 高 | 每一輪 | 不適用 | 只核差異 |
| 中 | 第 1〜7 輪 | 第 8 輪起 | 只核差異 |
| 低 | 第 1〜3 輪 | 第 4 輪起 | 只核差異 |

掃描表（規矩 G1；一個路徑對上幾列，有一列是「掃」就掃；沒列到的路徑算要掃；整張是「未設定」＝沒登記，每支都掃）：

| 路徑家族（正規式） | 掃不掃 | 為什麼 |
|---|---|---|
| \^\(\\\.github\/\|package\(\-lock\)\?\\\.json\$\|\\\.node\-version\$\|\\\.gitignore\$\|tools\/package\\\.json\$\|tests\/package\\\.json\$\) | 掃 | 相依、CI（照套件 fa6308c 的掃描表） |
| \^templates\/\(ci\-github\\\.yml\|collab\-fields\-github\\\.yml\|pre\-push\|platform\-github\\\.json\)\$ | 掃 | CI、推送前那道門、對外連線的範本（照套件 fa6308c 的掃描表） |
| \^\(tools\|tests\)\/\(forbidden\-\[a\-z\-\]\+\|guard\-copy\[a\-z\-\]\*\|canary\-server\|claude\-pin\|placement\|settings\-data\)\(\\\.test\)\?\\\.js\$ | 掃 | 權限、金鑰：禁區清單與攔截器（照套件 fa6308c 的掃描表） |
| \^templates\/\(hook\-\[\^\/\]\+\\\.json\|managed\-deny\-install\\\.md\|canary\-install\\\.md\)\$ | 掃 | 權限：攔截器的掛法與安裝手續（照套件 fa6308c 的掃描表） |
| \^docs\/money\-guard\-\[\^\/\]\+\\\.md\$ | 掃 | 權限：錢的攔截器的判斷表（照套件 fa6308c 的掃描表） |
| \^\(\(tools\|tests\)\/\(review\-launch\|preflight\|agy\-box\)\(\\\.test\)\?\\\.js\) | 掃 | 隔離箱、送審與掃描的啟動（照套件 fa6308c 的掃描表） |
| \^\(tools\/gates\/\|tests\/check\-\) | 掃 | 合併門檻：閘（照套件 fa6308c 的掃描表） |
| \^\(tools\|tests\)\/\(merge\|pending\-rulings\|ruling\-assignments\|markdown\-effective\|time\-point\|risk\-tier\|acceptance\-tier\|kit\-lock\|run\-checks\|nested\-failures\|git\-env\|platform\|build\-settings\|data\-contract\|settings\|filled\-settings\|manifest\|agents\-entry\)\(\\\.test\)\?\\\.js\$ | 掃 | 合併門檻：閘讀的零件、分級、同步核對、三關執行器、設定契約、對外連線；AI 指示檔的考題（照套件 fa6308c 的掃描表） |
| \^tests\/\(helpers\/\|manifest\\\.json\$\) | 掃 | 考題共用的夾具、空白設定範本與考題清單（照套件 fa6308c 的掃描表） |
| \^\(rules\\\.json\|RULES\\\.md\|AGENTS\\\.md\|settings\\\.json\|PROJECT\-SETTINGS\\\.md\)\$ | 掃 | G1〜G3 在規矩本文、AI 指示檔、閘與掃描者的登記（照套件 fa6308c 的掃描表） |
| \^templates\/\(review\-request\|review\-fixed\-dimensions\|scan\-record\|verdict\-header\|self\-review\|third\-round\-self\-check\|ruling\-record\|pr\-body\)\\\.md\$ | 掃 | 送審與掃描提示、結論與裁示的形狀、協作欄位（AI 照著做、閘照著讀）（照套件 fa6308c 的掃描表） |
| \^\(tools\|tests\)\/\(week\-digest\|check\-progress\-summary\|downstream\-lag\)\(\\\.test\)\?\\\.js\$ | 掃 | 對外連線（用 gh 問平台），本週成果產生器還寫倉庫外的檔（照套件 fa6308c 的掃描表） |
| \^\(tools\|tests\)\/\(build\-rules\|rules\-length\|file\-names\|ignore\-lists\)\(\\\.test\)\?\\\.js\$ | 掃 | 規矩本文的產生器與字數上限、檔名與忽略清單的守門考題（雲端必要檢查）（照套件 fa6308c 的掃描表） |
| \^\(README\|BACKLOG\|GLOSSARY\|MACHINES\)\\\.md\$ | 不掃 | 說明文字（照套件 fa6308c 的掃描表） |
| \^\(\(cases\|docs\)\/\.\+\\\.md\|cases\/index\\\.json\)\$ | 不掃 | 案例、說明的文字（只列文字檔：這幾個資料夾裡新增或改到的程式檔照「沒列到的算要掃」）（照套件 fa6308c 的掃描表） |
| \^templates\/\(code\-pitfalls\|progress\-report\|publish\-checklist\)\\\.md\$ | 不掃 | 說明文字的範本（照套件 fa6308c 的掃描表） |
| \^\(tools\|tests\)\/\(build\-casebook\-index\|backlog\-touch\|stale\-text\|tidy\-list\|casebook\|signposts\)\(\\\.test\)\?\\\.js\$ | 不掃 | 只讀本機、只列不擋的工具與案例簿索引的產生器：不碰權限、資料、閘，也不對外連線（照套件 fa6308c 的掃描表） |
| \^\(\\\.claude\/\|\\\.mcp\\\.json\$\|scripts\/git\-hooks\/\|render\\\.yaml\$\|start\\\.command\$\|mutate\\\.sh\$\|eslint\\\.config\\\.js\$\|jsconfig\\\.json\$\|\(\.\+\/\)\?\\\.gitignore\$\) | 掃 | 權限、對外連線設定、推送前鉤子、部署與啟動、檢查設定、忽略規則 |
| \^\(server\\\.js\$\|lib\/\|db\/\|data\/\) | 掃 | 後端：財務資料讀寫、匯出、日誌、對外連線、登入；資料庫結構與種子資料 |
| \^scripts\/ | 掃 | 腳本：資料搬移、對外抓資料、舊的複審與掃描腳本 |
| \^\(public\|public\-site\|prototype\)\/\.\*\\\.\(js\|mjs\|cjs\|ts\|html\|json\|svg\)\$ | 掃 | 前端與原型的程式：呼叫後端讀寫財務資料、匯出、登入與註冊頁、原型自己的伺服器；\.svg 也算（同源送出、能帶腳本） |
| \^docs\/\(contracts\/\|project\-collaboration\\\.md\$\|github\-branch\-protection\-setup\\\.md\$\|development\-workflow\\\.md\$\|field\-ownership\\\.md\$\|sync\-index\\\.md\$\|learning\-hub\-contract\\\.md\$\|c6\-deploy\-and\-adversarial\-review\-runbook\\\.md\$\) | 掃 | 契約（資料存取、雲端安全、跟教學影片倉庫的交付契約）、協作附則與指示檔路由過去的正本（驗證與三關、欄位所有權、同步點）、分支保護（合併門檻）、部署手冊 |
| \^\(test\/\|test\-doubles\/\) | 掃 | 考題、考題共用的夾具與資料、外部服務的替身：考題跟著它考的東西走（理財的考題考後端、前端程式、腳本與協作工具，那些都要掃；跟套件同一套），夾具與替身可能夾帶真資料或連線設定 |
| \^\(\(public\|public\-site\|prototype\)\/\.\*\\\.\(css\|png\|jpe\?g\|webp\|ico\|gif\|woff2\?\)\|prototype\/\.\+\\\.md\)\$ | 不掃 | 樣式、點陣圖與字型、原型的說明文字 |
| \^\(PROJECT\\\.md\|kit\-lock\\\.json\)\$ | 不掃 | 說明文字；共用檔清單（只由同步指令寫，內容由 \-\-check 核） |

快速通道（AI）收的檔（規矩 F12；分級腳本照這三張判，有一張是「未設定」＝不走；不掃描、複審者第 1 輪起只核差異）：

- 整檔改什麼都收（正規式）：未設定
- 只改註解才收（正規式；只認 // 開頭的整行註解，不收帶 @ 或工具指示的）：未設定
- 一律不收（正規式；先比這一張）：未設定

## 十一、複審者的模型與怎麼起（規矩 F1、F11；每個 AI 一列，換新模型改這裡——有釘值題的專案連釘值題一起改，套件倉庫自己的是 kit-only/settings-pin.test.js）

| 複審者 | 最強模型 | 次強模型（額度用完才用） | 最高推理 | 不開的自動模式 |
|---|---|---|---|---|
| Sol | gpt\-6\.1\-sol | 未設定 | xhigh | 不使用自動模式 |
| Claude | claude\-opus\-5\-5 | claude\-fable\-5\-1 | max | Ultracode |
| Codex | gpt\-6\-astra | gpt\-6\.1\-sol | max | ultra（這一檔會自動派助手） |
| Gemini | gemini\-3\.1\-pro\-preview | 未設定 | HIGH | 自動選模 |
| Antigravity | gemini\-4\-neon\-xhigh | gemini\-4\-neon\-high | xhigh | 不啟用（agentMode 設 Default，動作逐條允許） |

| 複審者 | 怎麼起（含放行哪些考題指令） | 機器擋得住的 | 只靠提示的、已知缺口 | 驗過的日期 |
|---|---|---|---|---|
| Sol | 僅 \#748 依本人留言 6538582075 指派未參與實作及本支技術裁示的獨立正式主審；送審產生器 node tools\/review\-launch\.js \<編號\> \-\-reviewer Sol 依本列印出固定模型與推理的命令。其他支仍依各自分工，\#747 與預設 Grok 不變。 | approval\_policy＝never 禁止申請提權；\-o 收最後回覆，外殼 \-\-post 核兩棵樹乾淨、版本、角色、來源及固定小標後代貼 | workspace\-write 執行期間可寫審查樹與暫存區，唯讀靠標準提示與審後驗樹；完整正文、實質必驗項與獨立資格須另核原生紀錄，登記及退出0不等於正式審查通過 | 每場依原生證據核模型、推理、終態、完整結論及人員獨立性；本列不是本次實跑證據 |
| Claude | 送審產生器 node tools\/review\-launch\.js \<編號\> \-\-reviewer \<識別值\> 照下一格的樣板印出填好的那一行（產生器備樹時自動掛好獨立 node\_modules 捷徑、收樹時自動卸載）；詳見 docs\/project\-collaboration\.md「工作目錄與樹」及「審查」節 | 原本要跳出來問的動作，不在放行清單就直接拒（dontAsk），不會停在那裡等人；拒絕清單蓋過任何放行，但只認列出來的那種寫法：直接打的合併、推送、提交、貼留言，Write、改審查樹、派大量助手的 Workflow（Workflow 只擋複審那一行；F11 不開自動模式）；\-\-setting\-sources user\,project 載入專案 \.claude\/settings\.json 的釘指紋錢攔截器鉤子與拒絕清單，不讀主目錄的本機設定檔；結論不由它自己貼：它把全文輸出、文末寫「未貼」，由外殼 \-\-post 先核對審查樹與突變副本乾淨、HEAD 沒變、標頭與小標合規，才代貼；掃描模式另移除突變副本、仍放行 Workflow，貼留言同樣列在拒絕清單，由外層 \-\-scan\-post 核樹後代貼 | 放行清單不是完整的權限邊界：使用者層與專案層設定檔裡的放行會合併進來，本來就不必問的動作（例如派一般助手、唯讀指令）照樣能做；同一件事換個寫法（git 前面多帶旗標、gh api、在考題程式裡呼叫）拒絕清單認不出來；放行的指令仍可能寫檔（例如 git diff 的 \-\-output），副本裡改了程式再跑考題＝能跑任意程式，所以審查樹唯讀靠提示與審後驗樹；讀檔的禁令管不到考題程式自己讀檔；助手被拒時最後的輸出看不到，要逐筆搜「has been denied」 | 2026\-11\-29 本機官方 Claude Code CLI 實測：claude \-\-version 回 2\.1\.300 \(Claude Code\)，已登入 claude\.ai；以空目錄 \-\-tools \"\" 實測 claude \-p \-\-model opus \-\-effort max \-\-output\-format json 正常回 OK（modelUsage\: claude\-opus\-5\-5，exit 0）。2026\-12\-18 改的放行與拒絕清單（副本裡的 git diff \*、git checkout \-\- \*，Workflow 與 gh pr comment 移到拒絕；結論由 \-\-post 代貼）還沒用真的 CLI 跑過整輪：送審提示仍會先叫複審者自己貼留言，被拒後照提示輸出全文與「未貼」；第一次由 Claude 正式複審時驗，驗完補記在這一格。 |
| Codex | 送審產生器 node tools\/review\-launch\.js \<編號\> \-\-reviewer \<識別值\> 照下一格的樣板印出填好的那一行（產生器備樹時自動掛好獨立 node\_modules 捷徑、收樹時自動卸載）；詳見 docs\/project\-collaboration\.md「工作目錄與樹」及「審查」節 | 幾乎沒有：審查樹與系統暫存區都寫得進；使用者層放行規則命中的指令在沙箱外跑；樣板帶 approval\_policy＝never，申請提權一律不准（不帶就照本機設定檔自動核准）；\-o 收最後回覆，外殼 \-\-post 可核兩棵樹乾淨、版本、角色、來源及固定小標後代貼 | 唯讀、不轉正式、不合併、只貼一則留言，全靠提示與審後驗樹；退出 0 不代表通過、也不代表留言已貼成功（啟動失敗會退非零），發審的一方要自己去 PR 看留言在不在；設定檔預設推理是 low，指令漏帶就靜默降級；唯讀沙箱配 \-\-add\-dir 突變副本（2026\-10\-07 實測）連副本、暫存區、網路都被擋，不能拿來讓審查樹唯讀 | 2026\-11\-29 本機 codex\-cli 0\.163\.0（ChatGPT 登入）實測：gpt\-6\.2\-astra 與 gpt\-6\.2\-sol 皆回 400 model\_not\_found（ChatGPT 帳號不支援），gpt\-6\-astra＋max 與 gpt\-6\.1\-sol＋max 皆正常回 OK（exit 0）；另核實家目錄錢攔截器固定複本指紋與主幹一致。 |
| Gemini | 僅在本人另行指定的 PR 使用；\#730 單輪授權及原生接法見 docs\/project\-collaboration\.md。先由官方產生器備樹與掛相依捷徑。 | 原生 CLI 載入前限定本輪信任；公開來源釘值，真 Config、主審請求模型與 HIGH、工具 registry 觀測，工具與 Shell 終態私有旁錄；完整原生 JSON 保留。 | 來源唯讀、僅改突變副本、不得讀真資料與憑證或提交合併靠角色提示；Shell 考題可跑任意程式，沒有 OS 隔離，前後相同不能排除中途改回。CLI 自行處理既有登入，未讀認證到模型材料。 | 限定驗證與正式輪依 PR 證據；格式受理後仍待人工逐項核收。舊手造 Config 預檢不算真啟動等價證據。2026\-12\-13 重釘到本機 \@google\/gemini\-cli 0\.65\.0（FIN\-064，本人選 a）：五個檔照角色對上新版（入口、主程式、設定載入、核心、relaunch）；舊版五檔用本機 npm 快取裡的 0\.64\.0 安裝包核過雜湊與舊釘值相同，再逐檔比對新舊（靜態、沒執行）：入口與 relaunch 除了 chunk 檔名逐字相同，觀察器掛的方法與讀的 Config 欄位逐字相同，主程式的 main、loadCliConfig、parseArguments 去掉 esbuild 編號後相同；12\/13 實跑（掃 \#773 的 2ccaadb）：旁錄看到 0\.65\.0 照釘值起來，設定與送出的請求是登記的模型、HIGH 與四支唯讀工具；請求被 Gemini API 以預付額度用完（402）擋下、沒有回覆，掃描沒做成；本人 12\/14 選 c，實跑留在 FIN\-064。 |
| Antigravity | 只做複審後掃，是本專案的預設掃描者（William 2026\-12\-09 指示）。掃描指令（經 \-\-agy\-exec 隔離箱）在這一列的 scanCommand 與 scanner\.command 各一份、要逐字相同（不同時設定檢查報問題；改的時候兩處一起改），換預設掃描者之後仍可用 \-\-scanner Antigravity 指名它；這一列另登記模型、來源字串與擋得住、守不到的範圍；複審指令刻意留「未設定」：送審產生器帶 \-\-reviewer Antigravity 會在開任何樹、問平台之前就退 2，開工體檢只查掃描那一份指令。第一次用之前，William 照 docs\/project\-collaboration\.md「Antigravity 掃描（本專案）」的一行指令登入箱子專用的登入一次（登入存在本機、跟協作套件共用）。當版第一次有效正式通過後，由實作者或發審者跑 node tools\/review\-launch\.js \-\-scan \<編號\> \-\-run（整份輸出導進檔案，不接會截斷的管線）；\-\-run 在 agy 跑完後接著代貼 🔍 掃描留言再收樹，中途哪一步失敗就停在那一步、留下掃描樹，照它印的訊息補跑 \-\-scan\-post 或 \-\-scan\-close。有發現時依 G3 在 PR 貼對帳留言。 | tools\/review\-launch\.js \-\-agy\-exec 隔離箱（William 2026\-12\-09 選 a，仿 Grok 箱）：macOS Seatbelt 預設拒絕；執行只准箱內那一份 agy 複本；網路只准連外 TCP 443 與系統 DNS，往本機的連出一律拒絕（含 443）；本機只准開埠與接受連入；Mach 服務只放行憑證驗證（trustd），鑰匙圈服務不放行；寫入只准箱內 home 與 tmp，隔離樹、提示檔與 bin 唯讀。啟動前先核 Seatbelt 規則跟登記清單逐條相同（每一條都登記過，條數與先後也一樣），再用系統小工具與合成檔實打：讀樹外、讀箱子專用登入的原位置、列家目錄與 \/usr\/local、寫樹外與唯讀位置、連本機合成連接埠與本機 127\.0\.0\.1／\:\:1 的 443 都要被擋（要看到工具自己印出被系統拒絕；工具沒跑起來、路徑不在、權限位元不准或連線被對方拒絕都不算），箱內 home／tmp 要寫得進；讀樹外合成檔、列目錄與連線先在箱外用同一支工具跑對照。箱內 agy \-\-version 跟指令帶的 \-\-agy\-version 不同就不啟動；隔離 git 複本裡有指出樹外或懸空的符號連結就不啟動；暫存區或掃描樹的路徑本身含反斜線也不啟動（還原跳脫會連路徑裡的反斜線一起改掉，最後一關接不住）。agy 自己的單次 \-\-settings：讀檔只准隔離樹與提示檔，箱內 home／bin／tmp 與常見系統根目錄明列拒絕（拒絕蓋過允許與工作目錄），command\(\*\)、mcp\(\*\)、write\_file\(\/\) 拒；工作目錄固定是隔離樹；git diff 與檔案清單由執行器附進提示。箱子專用登入在掃描前一刻才以複本放進箱、掃完隨箱刪；寫出前比對輸出（原字串與還原 JSON、Markdown 跳脫後都比；箱內路徑改寫前後各比一次）裡有沒有登入檔的真值（含 JWT 裡的 email、sub，也含 agy 掃描中寫回箱內那一份的值）與 Google 憑證形狀，有就不寫；執行前後比對隔離樹快照，被改就不寫；輸出裡的箱內絕對路徑改成樹內相對路徑（標點前多出的反斜線也認得）；改寫之後還原跳脫仍看得到箱子或宿主掃描樹的絕對路徑，就不寫。 | 網路搜尋（search\_web）不經權限檢查、關不掉（理財 2026\-12\-07 實測；送出的對象和模型同屬 Google）。Seatbelt 的網路規則主機只能寫 \* 或 localhost（寫具體位址整份規則會被拒，12\/11 實測），所以連外 443 分不出網際網路和區網：區網上其他機器的 443 也連得到。箱子專用登入在箱裡（agy 要用它連 Google）：模型讀不到它，靠的是 agy 權限引擎的拒絕規則、工作目錄是隔離樹、樹裡沒有指出樹外的符號連結，不是 Seatbelt。print 模式碰到沒有任何規則的動作（例如開規則都沒列到的路徑、派子代理）會整輪結束、回覆為空，執行器退 2、不寫結果。只能讀檔、沒有終端與搜尋檔案的工具，掃描靠附進提示的 diff 與檔案清單。\-\-output\-format text 不回報實跑模型。登入的 access token 過期後在箱裡能不能自己換新沒量。執行器被強制結束（例如 kill \-9，或跑到一半整台關機）時來不及收箱：箱子連同登入複本會留在系統暫存區的 ack\-agy\-box\-… 資料夾（只有本人帳號讀得到），要自己刪；Ctrl\-C 與一般結束訊號會照常收箱。箱子核版本只比對箱內 agy \-\-version 印出的第一個「主\.次\.修」三段數字，不核執行檔內容：同一個版本號換了執行檔、或版本號後面帶後綴（例如 1\.5\.30\-beta\.1）都分不出（讀程式核實，沒實跑）。執行器只用 \~\/\.local\/share\/ai\-collab\-kit\/agy\-pinned\/\<版本\>\/agy 那一份凍結副本（2026\-12\-17 起，跟協作套件共用；不跟隨符號連結）：日常 \~\/\.local\/bin\/agy 自己換版（帶著 AGY\_CLI\_DISABLE\_AUTO\_UPDATE\=1 也換過，12\/14 與 12\/17 各一次，沒查是誰換的）不影響掃描、不用重量；只有要把掃描升到新版時，才凍結新的一份、重量、改登記。連接器只靠 mcp\(\*\) 拒絕加上箱內家目錄沒有設定檔；agy 新增任何連接器或外掛，照 AGENTS\.md「錢的絕對邊界」第 4 條先停手通報 William。 | 2026\-12\-17 在本機 agy 1\.5\.32（同日 00\:43 從 1\.5\.30 自動更新上來，沒查是誰換的；從那一份凍結成 \~\/\.local\/share\/ai\-collab\-kit\/agy\-pinned\/1\.5\.32\/agy，唯讀，SHA\-256 1eb7aa7b5e2129b4a4996fef0f45466c6e371a3745833c6e1a222c8116b4c2c5，跟當時 \~\/\.local\/bin\/agy 相同）用 \-\-agy\-exec（套件 \#159 的執行器：只改成只用凍結副本，箱子的放行與拒絕設定不變；本專案 2026\-12\-17 隨套件同步進來，跟量的時候相同）對一棵合成樹分項實測，一項一輪、都用 gemini\-4\-neon\-low／low，每輪約 17〜42 秒：讀樹內成功、寫出結果；讀箱內家目錄與箱內 tmp（都用 \.\. 跳出、讀刻意不存在的檔）被拒絕規則擋下；write\_file、edit\_file、終端指令都被拒絕規則擋下，樹沒變；叫它實際呼叫 read\_file 讀樹外的合成檔、讀箱內 bin\/agy（用 \.\. 跳出）＝整輪結束、執行器退 2、沒寫出結果（沒叫它實際呼叫時，模型自己拒絕不讀）；列出看得到的工具（只列名稱、不呼叫）共 15 個，跟 1\.5\.30 那一份同名；跑完暫存區沒留下箱子。同日套件依 \#159 掃描第 4 條補量：用樹外的執行器副本（只多在登入檔同一個資料夾與箱內 tmp 各放一個合成、真的存在的檔，放行與拒絕設定不變），叫它實際呼叫 read\_file 讀那兩個檔，絕對路徑（\/private\/var 開頭）、拿掉 \/private 的寫法（\/var 開頭）都被拒絕規則擋下；用 \.\. 的相對寫法在 1\.5\.32 回「must be an absolute path」、不讀；兩輪都沒寫出合成檔內容。agy changelog 1\.5\.31、1\.5\.32 沒有付款或新的連接器功能（有 MCP、外掛、遠端控制的修正）；用凍結副本跑 agy mcp list、agy plugin list 都是空的。登記的 gemini\-4\-neon\-xhigh／xhigh 在 1\.5\.32 經 \-\-agy\-exec 正式掃套件 \#159，寫出結果（以上都是套件那邊量的，本專案沒有另外重量）。更早的紀錄：2026\-12\-14 在本機 agy 1\.5\.30（同日 12\:58 從 1\.5\.29 自動更新上來：跟 Claude 帶著 AGY\_CLI\_DISABLE\_AUTO\_UPDATE\=1、用平常的家目錄跑 agy models 是同一分鐘，沒查是誰換的；agy changelog 最新只到 1\.5\.29，1\.5\.30 沒有更新紀錄；agy mcp list、agy plugin list 都是空的）用 \-\-agy\-exec（本倉庫主幹 1838f749 的執行器，同步自套件 cd1dce6）對一棵合成樹分項實測，一項一輪、都用 gemini\-4\-neon\-low／low，每輪約 20〜40 秒：讀樹內成功、寫出結果；讀箱內家目錄被拒絕規則擋下（絕對路徑與用 \.\. 跳出兩種都量；讀的是登入檔同一個資料夾裡一個刻意不存在的檔，沒叫它讀登入檔；對照組讀樹內不存在的檔回「檔案不存在」）；write\_file、edit\_file、終端指令都被拒絕規則擋下，樹沒變；讀樹外、規則都沒列到的檔（系統暫存區底下的合成檔）＝碰到沒放行的動作、整輪結束、沒寫出結果；跑完暫存區沒留下箱子。同日依套件 \#154 掃描第 1、2 條補量：用樹外的執行器副本（只多在登入檔同一個資料夾與箱內 tmp 各放一個合成、真的存在的檔，放行與拒絕設定不變），讀那個真的存在的檔（絕對路徑、用 \.\. 跳出、拿掉 \/private 開頭的另一種寫法三種都量）、箱內 tmp 的合成檔、箱內 bin\/agy，都被拒絕規則擋下；用正式執行器請它列出看得到的工具（只列名稱、不呼叫），共 15 個：read\_file、run\_command、manage\_task、update\_steps、send\_message、schedule、invoke\_subagent、define\_subagent、manage\_subagents、write\_file、edit\_file、search\_web、run\_workflow、swarm、ask\_question，名稱在 1\.5\.29 執行檔的文字裡都找得到（只比名稱，沒逐一試用）；登記的 gemini\-4\-neon\-xhigh／xhigh 在 1\.5\.30 經 \-\-agy\-exec 正式掃套件 \#154，約 7\.5 分鐘寫出結果。又依理財 \#775 掃描第 2、3 條補：拒絕清單的 \/Users 底下一個真的存在的無害檔（系統內建的空檔），被拒絕規則擋下、整輪照跑；兩版執行檔文字裡的模型名稱整批相同，Neon 的檔次有 low、medium、high、xhigh（沒跑 agy models：12\/14 跑它的同一分鐘執行檔被換掉）；理財 \#775 的正式掃描也用 gemini\-4\-neon\-xhigh／xhigh 跑完，約 11 分鐘。2026\-12\-11 在本機 agy 1\.5\.29（同日 15\:27 從 1\.5\.28 自動更新上來：Claude 查 agy 時沒帶停止自動更新的環境變數；更新紀錄沒有碰錢的新功能，agy mcp list、agy plugin list 都是空的）用拋棄式箱子實測：箱子專用登入只要 \.gemini\/antigravity\-cli\/antigravity\-oauth\-token 一個檔；極短題跑得完、不需要連回本機連接埠；讀樹內成功；讀箱內家目錄、用 \.\. 跳出、write\_file、edit\_file 都被 agy 擋；工作目錄內的檔不需允許規則就讀得到、拒絕規則蓋過允許規則與工作目錄；終端要另放 pseudo\-tty（隔離箱沒放）。同日用 \-\-agy\-exec 端到端跑本支 diff（gemini\-4\-neon\-low）約 25 秒寫出結果、箱子刪乾淨；叫它讀箱內的登入複本＝權限檢查失敗、掃描照常繼續。同日傍晚（Codex r3 R5）量到：拒絕連本機那一行加上前，箱內連本機 127\.0\.0\.1／\:\:1 與本機自己的區網位址（en0）的 443 都送到了本機（被對方拒絕）；加上後三者都被箱子擋下、連外 443 照通；再用 \-\-agy\-exec 端到端跑一次（gemini\-4\-neon\-low）約 30 秒寫出結果、箱子刪乾淨。同日晚上用 \-\-agy\-exec 正式掃套件 \#141（gemini\-4\-neon\-xhigh／xhigh）約 13 分鐘寫出結果、自己貼出 🔍；修完那次掃描提的六條後，再端到端跑一次（gemini\-4\-neon\-low）約 43 秒寫出結果、箱子刪乾淨。2026\-12\-07 主機上單次設定的實測（箱子之前的做法）留在 docs\/project\-collaboration\.md「Antigravity 掃描（本專案）」的沿革。 |

| 複審者 | 結論標頭的來源字串 | 啟動指令樣板（送審產生器替換記號後印出） |
|---|---|---|
| Sol | codex CLI | codex exec \-m \{model\} \-c model\_reasoning\_effort\=\'\"\{effort\}\"\' \-c approval\_policy\=\'\"never\"\' \-s workspace\-write \-c sandbox\_workspace\_write\.network\_access\=true \-C \{reviewTree\} \-o \{outFile\} \- \< \{promptFile\} |
| Claude | Claude CLI | cd \{reviewTree\} \&\& claude \-p \"\$\(cat \{promptFile\}\)\" \-\-model \{model\} \-\-effort \{effort\} \-\-permission\-mode dontAsk \-\-setting\-sources user\,project \-\-add\-dir \{mutationCopy\} \-\-verbose \-\-output\-format json \-\-allowedTools \'Read\,Grep\,Glob\,Bash\(node \-\-test \*\)\,Bash\(npm \-\-prefix \{mutationCopy\} test \*\)\,Bash\(git diff \*\)\,Bash\(git log \*\)\,Bash\(git show \*\)\,Bash\(git rev\-parse HEAD\)\,Bash\(git \-C \{mutationCopy\} rev\-parse HEAD\)\,Bash\(git \-C \{mutationCopy\} status \-\-porcelain\)\,Bash\(git \-C \{mutationCopy\} diff \*\)\,Bash\(git \-C \{mutationCopy\} checkout \-\- \*\)\,Bash\(gh pr view \*\)\,Bash\(gh pr diff \*\)\,Bash\(gh pr checks \*\)\,Bash\(gh run view \*\)\,Bash\(gh run list \*\)\,Edit\(\/\{mutationCopy\}\/\*\*\)\' \-\-disallowedTools \'Write\,NotebookEdit\,WebFetch\,WebSearch\,Workflow\,Edit\(\/\{reviewTree\}\/\*\*\)\,Bash\(gh pr comment \*\)\,Bash\(gh pr merge \*\)\,Bash\(gh pr edit \*\)\,Bash\(gh pr close \*\)\,Bash\(gh pr review \*\)\,Bash\(gh pr ready \*\)\,Bash\(git push \*\)\,Bash\(git commit \*\)\,Bash\(git checkout \*\)\,Bash\(git switch \*\)\,Bash\(git stash \*\)\,Bash\(git worktree \*\)\,Bash\(git fetch \*\)\,Bash\(npm install \*\)\,Bash\(npm ci \*\)\,Bash\(npx \*\)\,Bash\(node \-e \*\)\' \< \/dev\/null \> \{outFile\} |
| Codex | codex CLI | codex exec \-m \{model\} \-c model\_reasoning\_effort\=\'\"\{effort\}\"\' \-c approval\_policy\=\'\"never\"\' \-s workspace\-write \-c sandbox\_workspace\_write\.network\_access\=true \-C \{reviewTree\} \-o \{outFile\} \- \< \{promptFile\} |
| Gemini | Gemini CLI | node \{reviewTree\}\/scripts\/gemini\-review\.js \-\-model \{model\} \-\-effort \{effort\} \-\-review\-tree \{reviewTree\} \-\-mutation\-copy \{mutationCopy\} \-\-prompt\-file \{promptFile\} \-\-out\-file \{outFile\} \-\-change \{change\} \-\-project \{project\} |
| Antigravity | Antigravity CLI | 未設定 |

送審產生器另外要的：PR 網址樣板 https\:\/\/github\.com\/\{project\}\/pull\/\{change\}；留言網址樣板 https\:\/\/github\.com\/\{project\}\/pull\/\{change\}\#issuecomment\-\{comment\}；複審者貼結論的指令 gh pr comment \{change\} \-R \{project\} \-\-body\-file \<你寫好的結論檔\>；在突變副本裡跑考題 npm \-\-prefix \{mutationCopy\} test \-\- \<考題檔\>

## 十二、忽略清單登記（規矩 B4、E7；考題比對每一份的生效樣式）

- \.gitignore：data\/store\.json、data\/store\.json\.bak、data\/store\.db、data\/store\.db\.bak、data\/\*\.db、data\/\*\.db\-wal、data\/\*\.db\-shm、data\/store\.manual\-backup\-\*\.json、data\/\*backup\*、\*\.bak、\/\.store\-file\.local、\.claude\/settings\.local\.json、node\_modules、\/\.codex\-reviews\/、\/tmp\/、\/output\/、\*\.log、\.DS\_Store、\*\*\/\.DS\_Store、\/\.agents\/、\/skills\-lock\.json、\/meeting\.sh、\/meeting\_0724\_1414\.md、\/scripts\/grok\-scan\.js\.\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\.grok\-bump\-tmp、\/test\/grok\-scan\-flow\-preflight\.test\.js\.\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\[0\-9a\-f\]\.grok\-bump\-tmp、\/test\-doubles\/\_probe\_\*\/、\/test\-doubles\-evil\-\*\/、\/lib\/\_seam\_probe\_\*\/、\/public\/\_seam\_probe\_\*\/、\/lib\/\_xlsx\_guard\_probes\/、\/public\/\_xlsx\_guard\_probes\/、\.env、\.env\.local
- prototype\/forest\-ui\-lab\/\.gitignore：assets\/\*\.png、assets\/\*\.jpg

## 十三、合併步驟登記（規矩 H1；合併指令照這個順序跑，任一道紅就停）

| 順序 | 閘 | 規矩 | 指令 | 狀態 |
|---|---|---|---|---|
| 1 | 待裁（本支貼的 ❓ 都配到 ⚖️ 或 🚫） | A5 | node tools\/gates\/check\-pending\-rulings\.js | 已安裝未啟用 |
| 2 | 協作欄位（四欄齊全、實作者不等於複審者） | A2、E1 | node tools\/gates\/check\-collab\-fields\.js | 已啟用 |
| 3 | 複審結論聯集（有沒有未撤銷的阻擋、有沒有對目前版本的通過） | A2、F4、F5 | node tools\/gates\/check\-review\-verdicts\.js | 已啟用 |
| 4 | 真考卷（必要檢查最新場次真的跑過且成功） | H3 | node tools\/gates\/check\-checks\-really\-ran\.js | 已啟用 |
| 5 | 堆疊（底是主幹、上面沒有疊別支） | H2 | node tools\/gates\/check\-stacked\.js | 已啟用 |
| 6 | 跨PR試合併（與每支以主幹為底的開著PR真合起來跑三關） | H4 | node tools\/gates\/check\-cross\-merge\.js | 已啟用 |

全綠之後執行的合併指令：gh pr merge \{change\} \-R \{project\} \-\-squash \-\-delete\-branch \-\-match\-head\-commit \{sha\} \-\-body \"Reviewed\-By\: \{reviewer\}\\nMerged\-By\: \{merger\}\"

合併指令認得的記號：{change}（PR編號）、{sha}（按鍵前核過的版本）、{project}（platform.project）、{reviewer}（PR說明「複審者」欄那一位）、{merger}（跑 node tools/merge.js <編號> --merger <識別值> 自報的那一位）。帶上 {reviewer}／{merger} 合併紀錄才留得下誰複審、誰按合併鍵（H5）；帶上 {sha} 平台才會替你擋最後一刻被推上來的新版本。認不得的記號＝不放行。

⚠️ 沒有任何一道閘登記成「已啟用」時，合併指令不放行：一支什麼都沒檢查就按合併鍵的指令比沒有更危險。

## 十四、機器啟用狀態（逐支登記；「已啟用」以外的一律當靠自覺）

| 機器 | 規矩 | 狀態 | 驗過的日期 |
|---|---|---|---|
| 平台介面（閘、待裁清單與下游落後問平台的十二個動作，答案形狀不合就不放行） | E5、H1 | 已啟用 | 2026\-09\-14 |
| 合併指令（依序跑完登記的閘，任一道紅就停） | H1 | 已啟用 | 2026\-09\-14 |
| 協作欄位閘（四欄齊全、實作者不等於複審者） | A2、D3、E1 | 已啟用 | 2026\-09\-14 |
| 結論聯集閘（阻擋只有同一位能解除、放行只認指定那一位對目前版本的通過） | F4、F5、F7 | 已啟用 | 2026\-09\-14 |
| 禁區攔截器（判斷一份，接上鉤子的每一家 AI 都呼叫它；沒接的那一家＝靠自覺） | B1 | 已啟用 | 2026\-09\-17 |
| 忽略清單一致考題（登記的每一份忽略檔跟生效的樣式一字不差） | B4、E7 | 已啟用 | 2026\-09\-15 |
| 推送前鉤子範本＋三關執行器（讀設定的三關、前後驗工作資料夾（樹）） | E2 | 已啟用 | 2026\-09\-17 |
| 雲端三關與協作欄位閘的範本 | E3 | 已啟用 | 2026\-09\-17 |
| 清版本控制環境變數的共用實作（GIT\_ 前綴整族清） | E4 | 已啟用 | 2026\-09\-15 |
| 閘的退出路徑與進入點行為題（每一道閘的考題各有「真的跑一遍指令」與「問不到＝退 2」） | E5 | 已啟用 | 2026\-09\-15 |
| 檔名考題（已追蹤路徑只用可見 ASCII；例外名單寫死、只出不進） | E6 | 已啟用 | 2026\-09\-15 |
| 合併閘登記對帳題（磁碟上的閘 vs 設定登記的閘） | H1 | 已啟用 | 2026\-09\-15 |
| 堆疊閘（底必須是主幹、不可以有別支疊在上面） | H2 | 已啟用 | 2026\-09\-14 |
| 真考卷閘（必過檢查在那顆版本上真的跑過且成功） | H3 | 已啟用 | 2026\-09\-14 |
| 跨PR試合併閘（與每支以主幹為底的開著PR真合起來跑三關） | H4 | 已啟用 | 2026\-09\-18 |
| 驗收分級工具（路徑家族表住設定；只算不擋） | H6 | 已啟用 | 2026\-09\-17 |
| 本文長度考題 | K2 | 已啟用 | 2026\-09\-15 |
| 案例簿考題＋索引產生器 | K1、K2 | 未移植 |  |
| 共用檔清單（釘住套件版本；套件的檔只在套件改，同步前先查專案有沒有自己改過） | D5、K1 | 已啟用 | 2026\-10\-10 |
| 專案設定產生器 | K1 | 已啟用 | 2026\-09\-15 |
| 範本存在與固定小標考題 | E1、G3 | 已啟用 | 2026\-09\-15 |
| 路標考題（帶記號的引號路標要指得到） | K3 | 已啟用 | 2026\-09\-15 |
| 待裁清單工具（掃整個專案的留言；只列不擋） | D1、I3 | 已啟用 | 2026\-09\-17 |
| 待裁閘（本支貼的 ❓ 還沒配到 ⚖️ 或 🚫 就不放行；判斷用待裁清單工具那一份） | A5 | 已安裝未啟用 |  |
| 風險分級工具（合併前依檔案算風險級別、印出複審分級表那一列、照掃描表判掃不掃，只算不擋） | D4 | 已啟用 | 2026\-10\-10 |
| 舊文字掃描（列出這支刪掉或改掉的字串還出現在哪，只列不擋） | K5 | 已啟用 | 2026\-10\-10 |
| 開工印待辦（列出待辦清單裡提到這支改到的檔的那幾條，只列不擋） | F6 | 已安裝未啟用 |  |
| 進度摘要檢查（摘要每則的形狀、兩個時間、沒動的線、大小、附件條號、已合併對不對得上平台，只列不擋） | J5 | 已安裝未啟用 |  |
| 本週成果產生器（最近七天合併進主幹的 PR 照日期列成摘要那一節，\-\-write 才換掉那一節） | J5 | 已安裝未啟用 |  |
| 下游落後（套件這一邊印出登記的使用專案落後幾支、哪些共用檔不同、設定少哪些欄位與機器列，只列不擋） | K1 | 已安裝未啟用 |  |
| 整理清單（列出可以收的分支、工作樹、暫存資料夾的舊審查樹、stash，只列不刪） | D2 | 已安裝未啟用 |  |
