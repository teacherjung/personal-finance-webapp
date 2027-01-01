# 本專案協作附則

由共同入口 [AGENTS.md](../AGENTS.md) 路由至本檔；本檔為下列內容的正本。

## 本專案協作附則（只寫本專案的值；協作規矩正本＝根目錄 `RULES.md`，這裡一律用條號指回、不複述）

> 2026-09-17（搬家第 5 步）起，本專案的協作規矩正本＝`RULES.md`（套件本文，由 `rules.json` 產生、不手改），機器登記與專案值＝`settings.json`（人讀的產物＝`PROJECT-SETTINGS.md`），範本＝`templates/`（套件產物、本專案不改也不加檔），每條規矩有哪台機器守＝`MACHINES.md`。本節只放**只有本專案才有的值**：路徑、指令列、人名與現況。技術規則依共同入口 AGENTS.md 的路由表查各份正本。

### 怎麼讀本檔（FIN-057）

RULES.md 與共用底層契約不分任務全文讀（AGENTS.md「開工前」第 1 條）；AGENTS.md 的錢的絕對邊界與鐵則不經路由。本檔：每次開工讀下表「每次開工」那一列，其餘各節**做到那一步之前讀**——不是開工判斷一次就算，每次要做那件事之前再對一次。**判不出命中哪一節＝讀全文。** 坐複審座位的一方全文讀；抓到「沒讀某節才犯的錯」，就把那一節加進每次開工那一列。

| 什麼時候讀 | 讀哪幾節 |
|---|---|
| 每次開工 | 「怎麼讀本檔」「共用檔清單」「套件檔常設指示」「工作目錄與樹」「PR、堆疊、合併」「本次分工更新」 |
| 送審、發射複審、處理審查回饋、起掃描、轉正式之前 | 「審查」「複審模型」 |
| 寫回報、更新進度摘要之前 | 「回報」 |
| 動到閘、攔截器、推送前檢查或雲端檢查設定之前 | 「自動守門的現況」 |
| 不論什麼用途，啟動 Gemini 之前；改它的設定、腳本或考題之前 | 「Gemini 自己那套程式」 |
| 不論什麼用途，啟動 Antigravity（`agy`）之前；改它的設定、腳本或考題之前 | 「Antigravity」 |
| 不論什麼用途，啟動 Grok 之前；改它的設定、腳本或考題之前 | 「Grok」 |

每次開工另讀「審查」節裡三塊：開頭「修不修＝RULES F6」那一點（含讓檢查變鬆那一句）、**審查回饋處置**、**界線表**。它們管的是「當下不會覺得自己需要查」的事：哪些題只能問 William、發問要標哪一行指派；什麼算判準、金額口徑、架構；讓檢查變鬆要先停下來。

表裡「」夾的是本檔 `###` 小節標題「（」之前的字，這個名字不可重複；每個小節都要出現在表裡、表裡的名字都要是現有的小節；第一個 `###` 之後不再開 `#`、`##` 標題（那一段會不屬於任何小節）；本檔指路寫「哪一節、哪一點」，不寫「上方第幾行」（插一行就指錯）（考題：`test/project-collaboration-routing.test.js`）。新加一節時，先決定它屬哪一列。

來源：本人 2026-12-07 裁只把本檔改成依任務讀（[⚖️](https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7486674836)）；2026-12-08 照 Fable 5.2 的建議定每次開工那一列與三塊（[⚖️](https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7510932988)）。依任務讀之後 AI 會不會漏掉該照做的規矩，沒有人量過：這是試行。

### 共用檔清單（RULES D5）

本專案的操作指路（實作者操作化；範圍、流向與分工以 RULES D5 為正本）：

- 開工列好預計修改的完整路徑後，在施工樹根跑 `node tools/kit-lock.js --touch <路徑…>`；送審前用本支實際改動的路徑再核對。退出碼的讀法與下一步見 RULES D5、`tools/kit-lock.js` 檔頭及 `templates/review-fixed-dimensions.md`「共用檔清單」。
- 同步的版本與操作見 `tools/kit-lock.js --sync` 用法；PR 說明依複審必驗清單「共用檔清單」留同步前檢查及前後清單差異。攔截器相關檔案的變動與後續驗收仍依本檔合併段、`settings.json` 的 F 級動作及 `docs/money-guard-operations.md`。

### 套件檔常設指示

**原話正本與來源**：[AGENTS.md「William 的常設指示」](../AGENTS.md#william-的常設指示)的「套件檔無例外」保留 2026-10-15 定案那一句的日期與逐字原話（較早的 2026-10-05、10-14 三句 2026-12-24 起在歸檔區）；原來源為[套件 AGENTS.md 的固定版本](https://github.com/teacherjung/ai-collab-kit/blob/436ca9bd4277450812ceec00a509bf8cc9331f37/AGENTS.md#L65)。[無例外裁示留痕](https://github.com/teacherjung/ai-collab-kit/pull/106#issuecomment-6177109301)標明由 Claude 轉述；施工順序來源隨原話保留。

**本次操作化（不是原話）**：範圍、流向與分工依 RULES D5；本專案開工與送審操作見「共用檔清單」節。

### 工作目錄與樹（RULES D2、F1）

- **Claude 與 Codex 都在本機工作**（Codex 為本機 CLI，非雲端）——改動只存在工作目錄，`git commit` 才進歷史、`git push` 才上 GitHub。
- **一個工作目錄只服務一個角色**（Codex 提議、使用者定 2026-07-19；2026-08-02 從「寫死三個目錄」改成「寫死角色與不變量」——實測當時共有 16 棵 worktree（Codex 的實作樹在 `/private/tmp/`、每支 PR 一棵審查樹），把數量寫死等於文件一開始就是錯的，同「不寫死頁數」的道理。下表是**各角色的不變量**（角色數會長，不寫死），**實作樹＝常設兩棵（下表）、審查樹＝拋棄式每 PR 一棵**（William 2026-08-04 拍板統一「實作常設、審查拋棄」），拋棄樹的數量與清單不寫死。起因：審查當下 Claude 在同一個目錄裡 rebase／切分支十幾次，Codex 正在讀的樹在腳下移動，看到新舊混雜的程式碼）：

  | 目錄 | 角色 | 分支狀態 |
  |---|---|---|
  | `personal-finance-webapp`（主目錄） | **跑 app、放真實資料**（`data/store.db`，或樹根本機檔 `.store-file.local` 指到的倉庫外位置）、使用者的桌面捷徑指向這裡 | 永遠 `main`、永遠乾淨，只接收合併結果 |
  | `personal-finance-webapp-claude`（從主目錄算，在 `../Archive/worktrees/`） | Claude 實作目錄（預設分工 2026-12-17 起登記為 Claude 實作；也有在系統暫存區另開工作樹的） | 功能分支（`git checkout -B <branch> main`） |
  | `personal-finance-webapp-codex`（從主目錄算，在 `../Archive/worktrees/`） | **Codex 實作**（2026-08-04 轉職；原唯讀審查樹） | 功能分支（`git checkout -B codex/<分支> origin/main`） |
  | 送審產生器建立的 `tree`／`mutation`（歷史命名：`/private/tmp/codex-review-pr<N>`／`/private/tmp/claude-review-pr<N>`） | **審查與突變副本（拋棄式）**：實作者備樹；本機 CLI 複審者（如 Codex／Claude）在審查樹唯讀、突變於副本；Grok 原本透過下方正式複審入口收盒內材料、不進原樹（2026-12-16 UTC 起退役） | **detached** 釘住受審 commit；實作者備樹、審完收樹 |

  - ⚠️ **審查樹必須 detached 釘住受審 commit**（避免審查途中分支移動）。實作者用 `node tools/review-launch.js <編號> --reviewer <本輪複審者識別值> --dir <資料夾>` 建立同輪的 `tree`／`mutation` 與啟動紀錄（`review-launch.js` 備樹時會自動從實作樹或已登記主工作樹複製獨立相依副本並掛好 `node_modules` symlink，收尾 `node tools/review-launch.js --close <編號> --dir <資料夾>` 時自動先卸載兩棵樹的 symlink 本身再核對乾淨與版本後收樹；不經產生器手動備樹才需依下一條手動掛載與卸載）；各正式入口（含已退役的 Grok 正式入口）會核對這些路徑，不能用歷史角色目錄取代。
  - ⚠️⚠️ **`node_modules` 的 symlink：只准建、不准動**（2026-08-02 事故）。做法是 `ln -s "<主目錄>/node_modules" "<worktree>/node_modules"`（純 JS 相依，不必各裝一份），但**在任何 worktree 裡刪除、重裝、或 `rm -rf` 那個 symlink 的內容，動到的是主目錄本身**——使用者的 app 會立刻起不來（`Cannot find package 'express'`），而錯誤訊息完全指不到真因。實際踩過：清理暫存 worktree 時刪除動作順著 symlink 進去，主目錄的 `node_modules` 被清空。**移除 worktree 前先 `rm <worktree>/node_modules`（不帶斜線＝只刪 symlink 本身）**；分工統一（2026-08-04）：**純閱讀、不跑三關的分析不需要 node_modules、可不建**；正式審查要跑三關＝**由實作者備樹時建、收尾時 unlink，複審者不得自行建立／安裝／移除**（經 `review-launch.js` 備樹與 `--close` 收樹時由產生器代建獨立副本、收尾時自動 unlink）。三道關與 pre-push hook 都照常運作（`core.hooksPath` 是 repo 層設定，worktree 自動繼承）。
  - ⚠️⚠️ **`.gitignore` 必須寫 `node_modules`（不帶斜線）**——symlink 對 Git 不是目錄，帶斜線擋不住，`git add -A` 會把它連本機絕對路徑收進 commit（2026-07-19 實踩：symlink 進了 PR #136 且 CI 全綠——別指望三道關攔這種東西）。worktree 裡建任何 symlink 前先 `git check-ignore -v <path>` 確認擋得住。
  - ✅ **順帶補強鐵則 1**：`data/store.db`（真實餘額、IBKR flexToken、`pdfPassword`＝身分證字號）只存在主目錄（或主目錄樹根 `.store-file.local` 指到的倉庫外位置），實作與審查 worktree 的 `data/` 只有 `seed.json`、樹根也沒有 `.store-file.local`——「不要讀 store.db」從君子協定變成**樹內根本沒有那個檔＝防誤觸**。`.store-file.local`（一行絕對路徑，`start.command` 照它帶 `STORE_FILE`）只放主目錄、不可複製到其他樹：那棵樹的 `start.command` 會照它開真帳本；樹根有它時，網頁沒帶 `STORE_FILE` 或資料檔不在就拒絕啟動、不建新帳本（FIN-054），所以有它的樹跑不了考題；它的內容（本機路徑）不寫進任何公開處；它指到的資料夾裡的檔（資料庫、`-wal`／`-shm`、每日備份、舊副本）比照主目錄 `data/` 的真實資料：不進版控、非必要不讀。**要守住這一點，在 worktree 開 App 預覽一律把 `STORE_FILE` 指到這次預覽專用的暫存資料夾**（William 2026-10-15 裁「A 改做法」）：先用 `mktemp -d /private/tmp/preview-XXXXXX` 開一個新資料夾，再用 `STORE_FILE=<那個資料夾>/store.db` 啟動。不加的話，第一次開頁 App 就在那棵樹的 `data/` 從 `seed.json` 長出 `store.db`（連同 `-wal`、`-shm`）、`store.db.bak`、`store.db.pre-ledger-migration.bak`、`backups/`（2026-08-05 在 `-codex` 樹、10/11 在一棵暫存樹都實際長過）；加了，這些全都跟著放到 `STORE_FILE` 所在的資料夾。每日備份只看資料夾、不看檔名，所以每次預覽都要用自己的資料夾：幾次預覽共用同一個資料夾、只換檔名，每日備份會混在一起，分不出是哪一本的（起因：`Codex #691 r1`）。看到 worktree 的 `data/` 有 `store.db`＝有人漏加：多半是從 `seed.json` 長出的示範庫，但檔案本身證明不了（樹裡有較新的 `data/store.json`、或有人在預覽裡匯入過真實資料，內容就不是示範），所以照樣不讀、要查只比對大小、時間、雜湊，刪不刪問 William。⚠️ 這不是對「會跑指令的未信任程序」的隔離保證：worktree 只是另一個 checkout、循路徑仍摸得回主目錄——所以 Grok 一律不進樹（見本檔「Grok（本專案）」段）；Codex／Claude 的樹紀律靠角色授權＋審查制度，不是把這道防誤觸當安全牆。
  - 常設 Codex 實作樹的建立指令＝`git worktree add ../Archive/worktrees/<repo>-codex -b codex/<分支> origin/main`；先用 `git worktree list` 確認是否已有可沿用的實作樹。拋棄式審查樹的建立與移除都經上方送審產生器，保留同輪紀錄與收樹核對。
  - ⚠️⚠️ **實作＝常設樹、審查＝拋棄式樹、絕不動主目錄**（William 2026-08-04 拍板統一；起因＝同日兩次實測 Codex 桌機直接在主目錄開工——主目錄被切到功能分支、本機 `main` 一度被改名消失，使用者的 app 收不到後續合併、重啟捷徑的自動同步也靜靜跳過）。**Codex 實作＝在常設 `-codex` 樹**，開工第一步＝`git fetch origin && git checkout -B codex/<分支> origin/main`；首次實作前照上方紀律掛 node_modules symlink。**審查一律在拋棄式樹**（上表；實作者備樹，依本輪複審者採審查樹或副本；Grok 盒內材料是退役前的做法）。全程不得在主目錄 checkout、commit 或改動任何分支。William 的指派詞也會帶提醒，但**規則以本檔為準、不依賴指派詞**。
- **換手儀式**：換另一個 AI 動工之前，先把目前的改動 commit（可由完工方自行 commit；接收另一位留下的未提交改動時，先審查再 commit 並以 Co-Authored-By 標明原作者，正式複審仍依本支分工）。分了 worktree 之後兩邊可以同時工作，但**同一個 worktree 仍然只有一個 agent 動**。
- Commit 訊息用繁體中文、講清楚動機。

### PR、堆疊、合併（RULES C1、C2、D3、H1〜H6、A4、A5）

- 排隊程序依 RULES C1；PR 計數單位依 AGENTS.md「PR 上限」的本人更新；重疊就讓道＝D3（讓道留言的固定字樣：「本支讓道中、上游＝#N」／「本支放棄」——沒有機器讀它，是給人查的）。共享規則入口與索引人人都可能加字：兩支同時改到同一檔，合併第一支之後其餘必衝突，開 PR 時就要說「合併第一個之後我要 rebase 其餘的」。
- 堆疊＝RULES H2；堆疊閘＝`settings.json` gates 登記的 `tools/gates/check-stacked.js`（2026-07-10 #3/#5 被 `--delete-branch` 連帶關閉、2026-07-28 #309/#311/#312 各自合進自己的 base——兩次事故是這道閘存在的理由；本專案的合併指令帶 `--delete-branch`，所以這道閘必須是已啟用，考題釘著）。
- 合併條件與程序＝RULES A4、A5、H1〜H6；本專案「改到禁區清單」的範圍與登記＝`settings.json` 的 A5、B1 那兩列。本專案沒有另外的合併授權：`settings.json` 的 mergeAuthorization 欄 2026-09-28 隨套件第二輪拿掉，08-13 立、09-05 確認的常設授權由新 A4／A5 取代（裁示者 2026-09-26 定案；2026-09-28 裁 ④ 第 D1 題 a）。合併指令＝`node tools/merge.js <編號> --merger <按鍵那一方的識別值>`，只跑 `settings.json` gates 中已啟用的閘，要在**釘住受審版本的樹的根目錄**跑——主目錄永遠停在 main、它的登記不跟著分支走；合併指令回非零時先查那支的狀態、不重跑（在連結工作樹裡 `--delete-branch` 可能合併成功、刪遠端分支失敗、退 1），合併後確認遠端分支已刪。
- 合併後的驗收分級＝`node tools/acceptance-tier.js <編號>`、照它印的做（RULES H6；分級表＝`settings.json` 的 acceptance：路徑家族表與每一級的動作，F 工具安全設定排第一＝William 2026-09-15 搬家第 3 題 a；每條家族由 `test/acceptance-table.test.js` 釘住）。

### 自動守門的現況（RULES E2、E3、E4）

- 本機門＝`scripts/git-hooks/pre-push`：開頭把 `GIT_` 開頭的環境變數整族清掉（2026-08-09 從連結工作樹推送時 `GIT_DIR` 讓考題裡的 `git init` 把共用設定寫成 bare 的事故；病理與證據鏈＝`docs/bare-repo-incident.md`）→ `node tools/run-checks.js`（三關＝`settings.json` 的 checks，順序校對→糾察→考試；三關前後的工作樹檢查也在執行器裡：這棵樹還是不是工作樹、倉庫設定前後有沒有被改，外加本專案登記的主目錄布局與索引錨點〔`checks.mainWorktree`、`checks.indexAnchors`〕，守得到與守不到＝`MACHINES.md` E2、E3 那一列）；非零一律擋。⚠️ **這台機器的 `core.hooksPath` 寫的是主目錄的絕對路徑**：每棵工作樹推送時跑的都是主目錄那一份，主目錄要用桌面捷徑更新才拿到新版；新 clone 要自己 `git config core.hooksPath scripts/git-hooks`（相對路徑時每棵樹跑自己那一份）。
- 雲端門＝`.github/workflows/ci.yml`（同三關，草稿也跑；轉正式不重考，理由寫在該檔 `types` 上方）；協作欄位閘＝`.github/workflows/collab-fields.yml`，內容逐字等於 `templates/collab-fields-github.yml`（考題釘著）。
- 手動跑三關直接看 npm 的 exit code——`npm run lint 2>&1 | tail -1; echo $?` 回的是 tail 的退出碼（zsh 管線要查 `pipestatus`），曾因此漏掉 4 條 lint 錯誤。

### 審查（RULES F1〜F10）

- **套件的審查規定（2026-10-10 整批同步起）**：風險級別＝RULES D4 與 `node tools/risk-tier.js <編號>`；複審分級與掃描表＝RULES F2、G1 與 `PROJECT-SETTINGS.md` 第十節（掃不掃照掃描表，`node tools/risk-tier.js <編號>` 印「掃描：掃／不掃」）；送審提示＝RULES F3 與 `templates/review-request.md`，可以用 `node tools/review-launch.js <編號> --reviewer <識別值> --dir <資料夾>` 產生；送審前跑 `node tools/stale-text.js`（RULES K5）；複審者的模型、推理與怎麼起＝RULES F11 與 `settings.json` 的 reviewers（`PROJECT-SETTINGS.md` 第十一節）；快速通道＝RULES F12；擁有者通道的本專案值：William 當複審者，結論標頭的角色寫 `William`、來源字串寫 `William 本人`；AI 通道的範圍由 `settings.json` 的 `fastLane.ai` 登記，本專案維持未登記。口頭指定過的模型與推理（含 9/29、10/1 兩次）一律由設定第十一節與 C28 取代。下面兩條（怎麼起複審、送審提示詞）跟它們不一致的，以它們為準；複審必驗清單的項號以同步進來的 `templates/review-fixed-dimensions.md` 為準。
- **怎麼起複審**：一律由 `tools/review-launch.js` 照 `settings.json` 的 `reviewers` 印出指令，不手拼；人選照下方「本次分工更新」最新的本人指示與該 PR 協作欄位。審查樹由實作者備與收，複審者不得自建 worktree；diff 一律 `git diff -M origin/main...HEAD`。
- **送審提示詞＝RULES F3 與 `templates/review-request.md`**；本節仍是本專案複審必讀文件，來源字串的標準表＝`PROJECT-SETTINGS.md`。複審必驗清單「看情況查」的本專案落點：金額顯示走共用格式器（`money`／`moneyCur`／`pct`，`public/app.js`）；共用樣式住 `public/styles.css`。
- 複審者絕不讀 `data/store.db`（含 `.bak`／`-wal`／`-shm`）與 `data/store.json`，也不讀主目錄的 `.store-file.local` 與它指到的資料夾裡的任何檔（比 RULES B4 子點嚴：套件准 AI 在真實資料上唯讀驗證；本專案刻意照留，放寬先問 William；實作者標註）；缺 `node_modules`＝備樹失敗，停下回報、不自行 `npm install`；動到 money 路徑的支，送審前用隔離的 `STORE_FILE` 重現。
- 給 William 的回報＝RULES J1、J2；不主動貼審查回覆原文（他問才貼）；本專案補充見本檔「回報」節。
- 修不修＝RULES F6；停下來問 William＝RULES F8，F8 那兩個詞哪些算＝下方界線表；磨太久＝RULES F9（範本 `templates/self-review.md`）與 F10（範本 `templates/third-round-self-check.md`）。⚠️ **讓檢查變鬆要先問裁示者**（2026-12-24 起）：放寬、關掉、豁免任何一道閘、弱化會進三關／CI 的考題通過條件、或關掉重開 PR 以脫離閘的阻擋——都要先停下來，貼 `❓` 標 `裁示指派：default` 問當時的裁示者，照他裁的做、在回報寫出來；不是實作者自己能選的選項。碰到錢與禁區（B1〜B3）的照舊只問本人（`owner`）；B 節絕對邊界與 A2 唯一不變量本身不在可放寬之列（那是規矩，要改得走套件）。

**審查回饋處置（本專案的值；規矩正本＝RULES F6、F8、I1〜I3，留痕形狀的正本＝`templates/ruling-record.md`，讀它的機器＝`tools/pending-rulings.js`——開工前跑、只列不擋）**：

- **現行裁示路由（`settings.json` `rulingAssignments`，人讀產物＝`PROJECT-SETTINGS.md`）**：① **一般技術與程序裁示（`default`）**：`2026-11-16T14:27:09Z`〜`2026-11-30T16:32:54Z` 為 `Carbon`（來源 [`6919206199`](https://github.com/teacherjung/personal-finance-webapp/pull/752#issuecomment-6919206199)），`2026-11-30T16:32:54Z`〜`2026-12-23T18:11:54Z` 為 `Fable`（`Fable 5.2` 最高推理，來源 [`7284845598`](https://github.com/teacherjung/personal-finance-webapp/pull/752#issuecomment-7284845598)），`2026-12-23T18:11:54Z` 起為 `Astra`（`GPT‑6.3 Astra` 最高推理，來源 [`8003520505`](https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8003520505)），`2026-12-24T06:52:12Z` 起多管讓檢查變鬆（來源 [`8024086032`](https://github.com/teacherjung/personal-finance-webapp/pull/840#issuecomment-8024086032)）；② **只問本人的路由（`owner`，`2026-12-24T06:52:12Z` 起；來源 [`8024086032`](https://github.com/teacherjung/personal-finance-webapp/pull/840#issuecomment-8024086032)）**：錢與禁區（B1〜B3）、個人資料要不要公開（B5 的本人個人狀況也在內；判不出算不算＝算）、刪除、A5 第三種本人點頭、產品／畫面驗收、G2 疑似破口，一律只問 `William` 本人，且貼 `❓` 時**標頭下一行必須填 `裁示指派：owner`**——如此 `tools/pending-rulings.js` 機械上只採認 `William` 本人的 `⚖️`，裁示者的回覆無法將其收口。其他要裁示的（讓檢查變鬆也是）都走①。舊路由 `owner-only`（只問本人）與 `owner-delegated`（交 `Fable` 的三類）都在 `2026-12-24T06:52:12Z` 結止；更早的 `session25-technical`、`finance-backlog-20261019` 都在 `2026-11-16T14:27:09Z` 結止：這四條都只供舊留言配對，新題不得再填。`2026-11-16T14:27:09Z`〜`2026-12-08T15:12:36Z` 本人保留的題合在 `owner-reserved`、一律只問本人，該名只供那段期間的留言配對，新題不再填（⚠️ 誠實射程：仍靠發問者記得標上指派行；只問本人的那幾類漏標 `owner` 落入無指派行的 `default` 路由時，清單在機械上會把當時一般代裁形狀合規的 `⚖️` 列入已裁，閱讀清單時仍須核對「指定裁示者」欄；另 A5 待裁閘 2026-12-19 起在本專案啟用，合併指令每次都跑、本支還有沒回的題就擋下；`node tools/pending-rulings.js` 吃本機快取、只供開工看，理由見 `settings.json` A5 那一列）。
- **屬 `owner` 的題（標 `裁示指派：owner`）或未設一般代裁時，直接問 William**（桌面 session 雖有直接對話管道——2026-09-10 他講的——但留痕仍必須照下面貼到該 PR：開工時印「問了還沒回」的工具掃的是 PR 留言、看不到桌面上的對話；其他待裁依上方路由問當時的裁示者並貼留痕）。
- 問法＝RULES I1；沒有時限＝RULES I2（本專案的落點：William 2026-09-10 裁，原話逐字「a＝拿掉時限，問了就等我」，落點＝https://github.com/teacherjung/personal-finance-webapp/pull/595#issuecomment-5617637892）。
- **留痕＝照 `templates/ruling-record.md`**（貼在哪、不編輯、一題一則、原話行、網址位置、撤回條件、「他的話比我的撤回大」、待裁未結不得合併——全在範本與 RULES I1〜I3、A5，這裡不抄）。本專案的值只有三個：①**轉述者＝實際轉述的那一方**（Claude 實作的支由 Claude 轉述；Codex 實作的支由 Codex 自己問、自己貼、如實署名；Gemini 實作的支由 Gemini 如實署名）；②「❓ 網址寫在開頭那一段」的本專案落點＝William 2026-09-07 裁「a」，原話逐字「a」，落點＝https://github.com/teacherjung/personal-finance-webapp/pull/579#issuecomment-5570875993 （範本的「開頭那一段」就是它的操作化）；③七段的「要你裁示的」依當時有效指派詢問裁示者，`owner` 的題（標 `裁示指派：owner`）問 William，並附 ❓ 的網址；裁示者裁的題，在回報告訴本人並附 ⚖️ 的網址。⚠️ 切換紀錄（2026-09-17，搬家第 6 步）：舊制的 `⏳ 逾時暫定` 留言（2026-09-10 前）套件工具不認、也不再有新的；#577 那兩題的舊 ⚖️ 裁示（https://github.com/teacherjung/personal-finance-webapp/pull/578#issuecomment-5560007140 、https://github.com/teacherjung/personal-finance-webapp/pull/577#issuecomment-5560008679 ）形狀不合範本、套件工具會把那兩題列成還沒回，已照搬家第 12 題 d 重貼成一題一則的範本形狀（https://github.com/teacherjung/personal-finance-webapp/pull/577#issuecomment-5714673951 、https://github.com/teacherjung/personal-finance-webapp/pull/577#issuecomment-5714674364 ），套件讀法不放寬。

**界線表（William 2026-08-14 裁定；管 RULES F8 的「判準」「金額口徑」「架構」三個詞）**：只有「判準／金額口徑／架構」三個詞是不夠的——**「不確定就問」擋不住 AI 很有把握地分錯類**（分錯的當下不會覺得自己不確定）。所以界線寫出來：

| 詞 | **算**（停下來問 William） | **不算**（**實作者**自己判斷；⚠️ 2026-09-10 之前這一格寫死 Claude） |
|---|---|---|
| **判準** | 「什麼算什麼」的規則本身：分類判準、門檻數字、**考題的通過條件** | 把程式**修回既有契約**——那是修實作，判準本身沒動 |
| **金額口徑** | 金額怎麼算出來、怎麼呈現：元／萬、正負號、四捨五入、含不含稅。**純顯示格式也算** | 與金額無關的文案與樣式 |
| **架構** | ①**模組邊界／資料流向／欄位歸屬，任一有改就算**——新增、移動、**刪除、縮減**都在內（抽成新模組、把函式從模組 A 搬到 B、刪掉一個沒人用的模組、收掉一個 exported 邊界，全部算）②**三維之外，任何改變「程式怎麼跑」的也算**：執行方式、部署、併發、排程、快取層…③⚠️ **判不出來屬不屬於架構時，一律當作「算」** | ①②那些**都沒變**的純內部修改才不算。純搬移只是最常見的例子（同檔搬函式、同模組內拆區塊） |

⚠️ **架構那一列刻意寫成「補集＋兜底」，不是列舉**（William 2026-08-14 第二次裁定）。
   ①是他原本給的三維；②③是這次補的——因為**列舉維度也會補不完**：
   把同一套服務從單一行程改成多行程，模組邊界、資料流向、欄位歸屬**一件都沒變**，
   卻明顯改了執行架構（`Codex #457 r5` 的反例）。
   ⚠️ **③才是真正關門的那一句**：以後再冒出第四、第五種沒人想到的情況，它會自動落在
   「要問 William」那一邊，而不是被 Claude 當成可以自己決定。**取捨方向＝寧可多問，不可漏問**
   ——漏問的代價是我替他拍了他沒授權的板，多問的代價只是他多回一句。（**沒回＝等他**，沒有時限、也沒有逾時預設——見上方「審查回饋處置」；⚠️ 2026-09-10 之前這裡寫「時限內沒回＝照建議預設暫定、可翻案」。）
   ⚠️ **不要再改回「有沒有新增什麼」那種問法**：刪掉一個模組、收掉一個 exported 邊界、
   把欄位改歸屬、把一個工人變成五個工人，全都沒有「新增」任何東西，卻都是架構改動。
   （這一族 `Codex #457` 連三輪抓到：r3 判準縮成「有沒有新模組」、r4「刪除／縮減」掉在兩欄之外、
   r5 三維之外還有一整類——**列舉補不完，所以最後靠③關門**。本專案認過的病型：
   列舉繞法補不完就要關門。）
⚠️ **「純顯示格式也算」的理由**（起草時的推論，不是 William 的原話；規則本身才是他拍板的）：
   使用者是照**畫面上的數字**做決定的。
⚠️ 這張表是**下限、不是窮舉**。落在表外又說不準的，走 RULES F8 的第一種（實作者不確定就問）——列舉補不完是本專案認過的病型，所以這裡不追求窮舉，只把已知會分錯的四個灰帶釘住。

**角色分工（本專案的值；角色責任＝RULES A1〜A5；實際實作／複審／掃描人選一律依下方「本次分工更新」最新本人指派與該 PR 協作欄位為準；`settings.json` 的 `defaultDivision`〔`Claude`／`Antigravity`；2026-12-22 本人指示〕只作預設參考值，不覆蓋最新本人指派）**：

| 角色 | 主要責任 | 不負責 |
|---|---|---|
| William | 產品決定、需求優先序、畫面驗收、合併前的兩種例外（叫停、改到禁區清單的 PR 點頭，RULES A5）；**審查回饋的例外**（清單刻意不複述在這裡——見「審查回饋處置」） | 不需判斷程式實作細節；**一般的審查回饋修不修不必問他**（2026-08-14 起由**實作者**判斷；⚠️ 2026-09-10 對稱化前這裡寫死 Claude） |
| Grok | **已退役**（座位與教學線三職都是 2026-12-16 UTC 起；原話見「本次分工更新」）：正式複審、掃描、教學線三職都停，三職沒有人接。程式線原本的**唯讀顧問（個案）**本人兩句話沒有點名；它本來就要本人個案指定才用，沒有本人新的指定就不送任何材料給 Grok。退役前的接法與界線見下方「Grok（本專案）」 | 一切工作；要讓它回來承接任何工作，照「Grok（本專案）」最後一條先補角色與邊界、本人拍板 |
| Gemini | **不派工、自己那套程式已刪**（2026-12-14 UTC 本人說先不要用、2026-12-18 本人「一次刪掉」；原話見「本次分工更新」，現況見下方「Gemini 自己那套程式（已刪）」）。沿革：#730 依本人單輪授權做正式複審；2026-11-14 Codex 額度用盡期間依本人指示承接套件同步與清理實作 | 一切工作；要讓它回來先問本人。Antigravity 呼叫 Gemini 4 Neon 的掃描是另一條路，見 Antigravity 那一列 |
| Antigravity | 正式複審（2026-12-22 本人指示），用它自帶的沙箱；也可以用 `--scanner Antigravity` 指名複審後掃描，經 `--agy-exec` 隔離箱；接法與守不到的範圍見下方「Antigravity（本專案）」 | 同一支不得又審又掃；實作、提交與合併；不讀真實資料或憑證 |
| 工讀生×2（教學線，人類；2026-08-17 入列） | 教學影片的**製作與營運**：詞彙短片量產線（圖卡／配音合成／剪輯／品檢／YouTube 上架／頻道數據）＋EPxx 正片線的剪輯與上架＋生產看板（Notion 財金詞彙庫）維護（完整邊界與治理＝教學影片 repo（`../Archive/projects/teaching-videos/`，GitHub `teacherjung/teaching-videos`） 的 `AGENTS.md`「治理」節，此處不重抄——**該線 2026-08-25 已分家獨立，規矩層不在本 repo**） | 一切程式實作、正式複審與合併；**不進 repo、無 GitHub 權限**（**與本 repo 的接點一律經 `docs/learning-hub-contract.md`**——它涵蓋 EPxx 與詞彙短片兩條產線，不只詞彙牆 metadata；2026-08-25 分家後這句原本仍寫舊的窄射程，`Grok 掃 #3` 抓到）；不接觸真實財務資料（`data/store.db`）與券商帳號憑證；語音合成與分身生成有閘（判準全文＝該檔「治理」節，**此處刻意不重抄**——重抄過一次就漂成較鬆的一份，`Codex #487 r2 High②`）；分身素材僅 EPxx |
| CI | 型別、格式、考題的自動守門 | 不判斷產品是否好用、金額口徑是否符合使用者的意思 |

- **掃描發射者與轉正式**（RULES A1、G1〜G4）：`settings.json` 的 `scanner` 依本人 2026-12-22 指示登記 `Codex`（`codex exec` 唯讀沙箱）；那裡只寫名字，模型、推理強度與掃描指令看 `reviewers` 裡它那一列（本人 2026-12-24），由實作者或發審者在當版第一次有效正式通過後經官方 `tools/review-launch.js --scan` 啟動，依 G3 對帳後轉正式；無法啟動時依 G3、G4 留真實未執行原因，不以歷史網頁或 GN 提供者代跑。注意：掃描者不得同時是該支實作者或複審者（G1）。`--scanner Claude` 起的是 Claude 列的 `scanCommand`（官方 Claude Code CLI `claude -p`，本人 2026-11-29 指示登記，經 `--permission-mode dontAsk`、`--setting-sources user,project` 與唯讀白名單／禁寫黑名單限制）；用它掃時，若該支有 `Claude` 參與實作或複審，依 G1 須改派未參與該支之第三方或依 G3 如實記錄未執行。Codex 審的那一支，Codex 不能再掃：帶 `--scanner Antigravity`，起的是它那一列的 `scanCommand`（經 `--agy-exec` 隔離箱）。

### 回報（RULES J1、J2、J5）

- **套件的共通規定（2026-10-10 整批同步起；2026-10-11 第二支把本節跟它們重複的原文改成指路）**：七段版面與發出前的核對＝RULES J1 與 `templates/progress-report.md`；回報用白話＝RULES J2；進度摘要＝RULES J5；放哪、已結束的留幾天＝`settings.json` 位置表 J5 那一列。本節下面只留套件沒寫到的（本專案多加的、檔名為什麼用英文與 E6 的射程、決定的落點 `PROJECT.md`、各條的出處與沿革）；跟它們不一致的，以它們為準。
- **第八行「進度摘要」**（William 2026-09-21 裁；**同日稍早那條「語音回報檔」由他當場取消、由這一條取代**——他要改用 Codex 的語音功能唸，不要 Claude 自己做音檔）：規定本身＝RULES J1 與 J5「回報最後一行」那一點，這裡不複述。沿革：他當時裁的是**只在本專案、不進套件**；2026-10-05 他另裁改放進套件（套件 #39 留言 5995755141、落點套件 #41）。回報時那一格寫「已更新（時間）」原本是實作者的操作化（當時他沒有裁那一格要寫什麼）；2026-10-06 他答要不要附摘要連結時說「不附，且不要顯示年跟地點，單純月日時間就可以了」（現行寫法＝J5）。
- **那份摘要檔放哪、叫什麼＝實作者選的**（09-21 當時他沒有裁位置；現況見 `settings.json` 位置表 J5 那一列）：**本專案主目錄的上一層**（跟倉庫同層、**不在本專案的倉庫裡**），檔名 `progress-summary.md`。⚠️ **檔名用英文**＝照 **RULES E6**（原文：「檔名只用英文字母、數字、半形符號。」）；2026-09-22 裁示者也指出了這件事（**實作者轉述，沒有原話也沒有留痕**）。⚠️ 射程只講得到這裡：**守 E6 的那支考題**（`test/doc-naming.test.js`）掃的是 `git ls-files`，**掃不到**這份倉庫外的檔——所以這一條在這裡**靠自覺、不是機器抓得到的**。⚠️ **E6 本身沒有「只管被追蹤路徑」的限定**，不要把考題的射程讀成規則的射程（#632 r3：掃描器這樣講，實作者照收，結果把一條真的規則寫成不適用——**已更正**）。至於「它在倉庫外所以可以中文」，那是**實作者自開的例外、沒有問過他**。理由（不放進本專案倉庫）：放進來會讓每次更新都污染變更紀錄，還得動 `.gitignore` 與它的登記考題。⚠️ **刻意不寫絕對路徑**——公開倉庫不寫機器路徑（2026-09-21 為這件事退過一輪）；要用的人在對話裡問。
- **他當場裁的三件**（出處；規定本身現在照 RULES J5 的「更新」「寫什麼」「清什麼」三點與 `settings.json` 位置表 J5 那一列，這裡不複述）：①每次回報時同時更新，把回報項目與日期時間記清楚 ②只留最近七天 ③七天只刪「已經結束」的——還沒完成的工作、卡住的問題、等他裁示的事，一直留到處理完，不受七天限制。⚠️ ①的記法與②的天數後來被他改掉（2026-10-07：J5「寫什麼」的新形狀；天數見設定 J5 那一列）。
- **他轉述 Codex 的建議、並要求照做的四件**——⚠️ **效力跟他自己裁的一樣**（他說了要照做，就是要照做）；標出來源只是為了**不要把 Codex 的判斷算到他頭上**，不是說這四件比較軟。四件現在都在 RULES J5，這裡不複述：④目前全貌＝「寫什麼」那一點的全貌 ⑤完成程度與下一步＝八欄的「到哪一步」「現在誰在動」「下一步是」；⑤裡 J5 沒逐字寫的那半句照留（也是他要求照做的）：不可以只寫「等待中」卻不說在等誰 ⑥最後確認時間與證據位置＝八欄的「時間」「證據」；沿革：證據原本可以放在摘要自己的「程序附件」區，2026-10-09 起附件另放一份檔（`settings.json` 位置表 J5 那一列） ⑦更新時機＝J5「更新」那一點（原本四種，現在更多，不是只有回報時）。
- ⚠️ **結案時要把「決定」搬去永久紀錄**（2026-09-22 的一次對話提問帶出來的漏洞——**起因是實作者轉述，沒有原話、沒有留痕**；原本這裡寫的落點與理由是**實作者的操作化**，不是裁示者定的）：2026-10-11 起規定本身照 RULES J5「清什麼」那一點（落點照 I3、K6；K6 的指示檔＝AGENTS.md 常設指示），這裡不複述；下面只留本專案另外的落點與理由（仍是實作者的操作化）。本專案另外的落點：不是常設指示、但「以後別重議」的專案決定，另外寫進 `PROJECT.md` 的「重要決定（已拍板，勿重議）」（提交訊息只能是多一處，不取代 I3 的留痕）。理由：結案的那一則會縮成一行、超過保留天數（`settings.json` 位置表 J5 那一列）就刪掉——只寫在摘要裡的決定之後就不在摘要上（只剩本機小倉庫的歷史，下一個人不會去翻），會被當新問題再問一次。⚠️ **兩者不互相取代**：摘要記的是會過期的進行式，`PROJECT.md` 那一節記的是**不該過期的決定**。（`PROJECT.md` 自己的整體定位見它開頭那幾句，**本條不改寫它**。）
- **回報者的核對責任**（同一次轉述、他要求寫進來；起初寫成「Codex 的責任」，#659 起改成回報者）：規定本身＝RULES J5 最後一點，這裡不複述。
- **摘要怎麼寫**＝RULES J5 與摘要檔頭「怎麼寫」那一段（含「每則白話、不放網址與版本碼（放附件）」那一點），這裡不另寫；唸給他聽的白話化在回報那一層（RULES J2；J2 管回報、不管摘要的欄位，摘要的「動哪些檔」照 J5 寫）（2026-10-11 Fable 代裁：原本這裡「寫成給人唸的散文」那句是實作者的操作化，已被 2026-10-07 的新形狀取代，拿掉）。已結束的清理照 RULES J5「清什麼」與 `settings.json` 位置表 J5 那一列（現在 30 天），由更新者寫的時候順手清——**Claude 沒有為它做任何排程或背景程式，本倉庫裡也沒有**（⚠️ 射程只到這裡：倉庫外、這台機器上有沒有別人裝的東西，**沒有查過**）。
- ⚠️ **誠實劃界**：那份檔不在本專案的倉庫裡（在哪＝`settings.json` 位置表 J5 那一列），**本倉庫的考題、閘與 PR 的 diff 都看不到它**；哪些有檢查工具列出、哪些靠自覺，照 RULES J5 的標籤，這裡不複述。⚠️ 這不等於「不可能有人看」——**人把那份檔打開就讀得到**；但**本專案的審查流程看的是 PR 的 diff，所以走那條流程看不到它**。
- **七段的版面細節**（他 2026-08-29 立、09-01 拍板全 session 適用、09-04 親自定稿；2026-09-22 照 RULES K1 從 `CLAUDE.md` 搬來；2026-09-28 隨套件第二輪 J1 從六段改成七段；2026-10-11 第二支起改成指路）：標籤框法、順序、空行與其餘版面和發出前的核對＝RULES J1 與 `templates/progress-report.md`（標籤 2026-10-06 起改成【】、取代原本的粗體；同日起內容用清單、可以有子項目，兩句原話已歸檔），這裡不複述。範本「附件連結發出前先查」那一點的由來（案例簿不同步）：⚠️ 附件那一段的每個網址**發出去之前先查一次**，不憑印象寫編號——2026-09-21 踩過，給了他一個編出來的留言編號。「其餘細節他問才講」那一點，他的原話：「我看不懂 or 你回報的內容太多了看不完」「盡量減少給我閱讀上的負擔」。
- **第七段的標籤**（他 2026-09-27 晚上的原話：「程序的附件：回報的時候，這幾個字應該也要粗體」；2026-09-28 起那個標籤照 RULES J1 叫「附件」）：2026-10-06 起跟其餘六個一樣照範本「用【】框起來」、不加粗體，這句原話只留作出處。
- **要他裁示的直接寫在那一段底下**（2026-12-19，對話原話，Claude 轉述）：「請把要我裁示的內容直接放在【要你裁示的】下方」。寫法在 `templates/progress-report.md`（共用檔），這裡只留原話。
- **被攔截器擋下要寫進回報**（2026-12-23，對話原話，Claude 轉述）：「幫我明文規定要寫在回報裡讓我知道」（[⚖️ 留痕](https://github.com/teacherjung/ai-collab-kit/pull/183#issuecomment-7980329083)）。規定本身＝RULES J1，寫法在 `templates/progress-report.md`，這裡只留原話。
- **維持七段、寫短**（2026-12-23，對話原話，Claude 轉述，節錄）：「我目前傾向維持七段回報，只是看能不能更讓回報更精緻、簡單、重點、一目瞭然」「直接說已經合併。只有必要讓我知道的再說就好」「能夠條列盡量都條列，不要讓一個句子講太多」（[⚖️ 留痕](https://github.com/teacherjung/ai-collab-kit/pull/183#issuecomment-7981103495)）。寫法與樣子在 `templates/progress-report.md`；裁示的題目與選項前面不加清單符號，2026-10-06「全部加上bullet」那一句的這一處由它取代；怎麼對齊見範本。
- ⚠️ 空段寫「沒有」**不在**本節，它是 RULES J1 本身的規定。

### 複審模型

- **次強模型的用途**：`settings.json` 的 `reviewers.second` 供發審者依 RULES F11 選用；送審產生器只代入 `strongest`，不是 CLI 自動 fallback。

### 本次分工更新

- **待辦清單的停點：先做完 12 批｜2027-01-01（台灣時間）**：本人在對話中說（Claude 轉述）：「代辦清單你打算做完幾件就先停下來呢？小地方的以後改到附近時順手做就好。」（[⚖️ 留痕](https://github.com/teacherjung/personal-finance-webapp/pull/868#issuecomment-8281707288)）；同一晚轉來 Codex 的建議，說「如果你同意就採納」，Claude 衡量後同意，全部採納（[⚖️ 留痕](https://github.com/teacherjung/personal-finance-webapp/pull/868#issuecomment-8282105446)，全文在那裡；節錄）：「將目前已經寫好的 15 批工作，調整為優先完成以下 12 批，完成審查、合併及驗收後就先告一段落。」「另外 3 批先保留現有成果，之後有空再做。」「FIN-184 請另外列管追蹤，因為涉及還原舊備份後可能編輯或刪錯資料的風險。」「往後審查或掃描發現的新問題也比照辦理。只有涉及金額計算錯誤、資料遺失或重大安全風險的問題，才另外提出來讓我知道。」「這一階段的目標就是讓理財系統的金額正確、資料安全、日常使用穩定。做到這裡就可以先停了。」操作化（Claude 的推論，不是本人原話）：① 哪 12 批、哪 3 批、各對到哪幾條待辦，寫在 `docs/backlog-status.md` 開頭「先做完這 12 批就停」。② 12 批都合併、驗收之後停下來回報，不自己接著開下一批；先放著的 3 批、FIN-184 與其他待辦，要本人說了才開工。③ 清單裡其他的，改到附近的程式時順手做，不為了清空清單逐項開工。④ 複審、掃描的新發現：RULES F6 那六種照舊在那一支修完才合併；其他寫進清單，不另開一支，回報裡也不逐條列。
- **過期的指示搬到倉庫外的歸檔區｜2026-12-24（台灣時間）**：本人在對話中說（Claude 轉述，節錄）：「我想要所有的專案能做法一致，所以套件搬到倉庫外的歸檔區，理財能不能也搬到倉庫外的歸檔區？」看過清單後選「a）指示檔＋協作附則（建議）」（[⚖️ 留痕](https://github.com/teacherjung/ai-collab-kit/pull/187#issuecomment-8019545678)）。操作化：AGENTS.md 與本檔裡被取代、做完的指示，原文逐字搬到主目錄上一層的 `Archive/finance/evidence/`（2026-12-24 那天兩批都在 `finance-agents-retired-instructions-2026-12-24.md`：AGENTS.md 共 10 則、本檔共 19 段），註明搬走的原因與原本的版本；搬哪幾則先列給本人看，還在管事的不搬。
- **只有擁有者、裁示者兩個角色｜2026-12-24（台灣時間）**：本人在對話中說（Claude 轉述，節錄）：「個資公開、刪除：應該要問我才對」「讓檢查變鬆：改裁示者之後應該就依照設定的裁示者決定」「也就是說只有兩個角色（擁有者、裁示者）」（[⚖️ 留痕](https://github.com/teacherjung/personal-finance-webapp/pull/840#issuecomment-8024086032)）。操作化：① 只問本人的走 `owner`、其他都問裁示者（`default`），哪些題走哪一條見上方「現行裁示路由」。② 舊的 `owner-only`、`owner-delegated` 在 `2026-12-24T06:52:12Z`（那一則的建立時間）結止、只供舊留言配對；範圍變了所以照範本另立 `owner`。③ 之後換裁示者只換 `default` 那一段，讓檢查變鬆自動跟著換，這一則不用改。④ 合併指令自己會刪掉那一支已合併的遠端分支，那是「合併條件與程序」原本就有的一步（內容在主幹與 PR 裡都還在），這一則沒有改它。合併以後另外動手收的（本機分支、審查資料夾等）才照①先問本人：套件那邊 2026-10-15 准過「這一支自己開的」直接收，[那一則](https://github.com/teacherjung/ai-collab-kit/pull/105#issuecomment-6173964339)的範圍不含理財。取代 2026-12-08「本人保留題拆兩條、三類先問 Fable」（已歸檔）。
- **一般裁示改問 Astra（GPT‑6.3 Astra，最高推理）｜2026-12-23 UTC**：本人在對話中說：「需要裁示請你問 codex 的 astra 6.3最高推理。」（節錄，Claude 轉述；[⚖️ 留痕](https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8003520505)）。操作化：① `settings.json` `participants` 登記 `Astra`；`rulingAssignments` 的 `default` 由 `Fable` 那一段結止於 `2026-12-23T18:11:54Z`（那一則的建立時間），同一刻起由 `Astra` 接，舊期不回溯改配。② 哪些題只問本人、哪些問裁示者，2026-12-24 起照「只有擁有者、裁示者兩個角色」。③ 問不到 `Astra` 時停下來問本人（`templates/ruling-record.md`：「有衝突、範圍不明或裁示者失聯，依規則回到擁有者，不自己假設有答案」）。④ 怎麼起：Codex CLI 的唯讀場次，題目用檔案餵：`codex exec -m gpt-6.3-astra -c model_reasoning_effort='"max"' -c approval_policy='"never"' -s read-only --skip-git-repo-check -C <程式副本> -o <結果檔> - < <題目檔>`；不沿用掃描的場次，掃描照 `settings.json` 的 Codex 那一列。⑤ 什麼時候換人，由本人再說。
- **使用說明書｜2026-12-23**：本人在對話中說（Claude 轉述）：「另外，我突然有個新想法，我希望做一個理財網頁使用說明書。我們可以開始慢慢的建置。每當我有問題，你作說明給我的時候，就可以順便把說明納入我們的說明書，有點像遊戲使用教學。」操作化：做成理財網頁裡的一頁，另開一支。之後哪個工作階段回答了「這個數字是什麼、這裡怎麼用」這一類問題，同一次就把那段說明加進去；寫進去之前先對照程式，確認照著做得到。協作套件自己的說明書是另一回事。
- **複審改交 Antigravity｜2026-12-22**：本人在對話中說（Claude 轉述）：「目前我的Codex用量又快要用完了，之後要審查時，把複審改交給antigravity的gemini 4 neon最高推理。」同一句話裡也說這一支先別送審。操作化：之後送審的支，正式複審由 Antigravity 做（`node tools/review-launch.js <編號> --reviewer Antigravity`，Gemini 4 Neon 最高推理），取代 2026-12-20「複審改回 Codex，掃描antigravity」那則（已歸檔）。同一支不得又審又掃（`settings.json` 的 Antigravity 那一列）。同一天本人接著說（Claude 轉述）：「好，跑完幫我送審。交給antigravity 的gemini neon 最高推理，Codex掃描。」所以掃描交 Codex：`node tools/review-launch.js --scan <編號> --scanner Codex --run`。2026-12-24 起 `settings.json` 的預設分工與預設掃描者也改成這樣，不用再逐支指名。〔後話〕2026-12-25 凌晨本人說（Claude 轉述）：「如果antigravity不能複審，就幫我改送codex並且先暫停掃描。等antigravity用量恢復我會再跟你說改回來」（[⚖️ 留痕](https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8042147634)），同一天上午說：「我剛剛查了antigravity已經恢復用量，所以恢復分工（antigravity複審、codex掃描）。幫我通知所有Session或是更新指示檔」（[⚖️ 留痕](https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8053715016)）。那段時間由 Codex 退回過的那一支不換複審者（RULES F5），通過後帶 `--scanner Antigravity` 掃：掃描者不得同時是複審者（G1）。
- **複審跟雲端檢查同時開始｜2026-12-19**：本人在對話中說（Claude 轉述）：「複審跟雲端檢查同時開始」（[⚖️ 留痕](https://github.com/teacherjung/personal-finance-webapp/pull/801#issuecomment-7865269923)）。操作化：規矩寫在 RULES E3、E10 與複審必驗清單第 6 項（共用檔），這裡只留原話。推送後馬上送複審，不等雲端跑完；已經紅了先修。合併的門檻不變，兩邊都要過。
- **三家一樣等級的攔截器、新任務換座位｜2026-12-18（台灣時間）**：本人在對話中說（Claude 轉述）：「我希望三家都有一樣等級的攔截器。」「掃描用的現有箱子先留著，但不另外蓋其他箱子：我同意」「直接在接下來的新任務改成Claude實作、Antigravity複審、Codex掃描看看。」12/19 對「把攔截器合併、同步到理財、裝到這台電腦的 Antigravity」回「可以，合併並安裝」（[⚖️ 留痕](https://github.com/teacherjung/ai-collab-kit/pull/174#issuecomment-7845805504)）。操作化：
  - 新開的支照 `settings.json` 的預設：Claude 寫、Antigravity 審、Codex 掃。當時寫明是試跑，第一支用最高推理跑完後把結果回報本人（〔後話〕2026-12-19 定為續用，12-20 一度改回 Codex 審、Antigravity 掃，12-22 起又是這個分工，見「複審改交 Antigravity」那一則）；已經有人退回過的那一支不換複審者。
  - 攔截器裝在這台電腦的 Antigravity 全域設定（兩層，裝法與驗法見 docs/money-guard-operations.md 的 Antigravity 補註），已用無害測試鈕在真的 Antigravity 上驗過擋得住（[安裝紀錄](https://github.com/teacherjung/ai-collab-kit/pull/174#issuecomment-7845861996)）。坐複審席前先跑 `node tools/antigravity-guard.js --check`，要退 0。
  - 不另外蓋箱子：複審用 Antigravity 自帶的沙箱；原本的掃描隔離箱留著。
  - 要 Claude 與 Codex 對調的那一支，照「座位、額度、舊程式與驗收」那一則的「座位」辦；掃描由 Antigravity 做。
- **座位、額度、舊程式與驗收｜2026-12-18（台灣時間，12/17 晚到 12/18 凌晨）**：本人在協作套件的完整評估裡一題一題裁（對話原話，Claude 轉述；留痕見[套件 #169](https://github.com/teacherjung/ai-collab-kit/pull/169) 與套件 AGENTS.md「2026-12-18｜完整評估八題」）：
  - **座位「a（只開 Claude 和 Codex 對調）」**：平常的分工照「複審改交 Antigravity」那一則；只開 Claude 與 Codex 對調寫和審，開新的一支前由本人講一句，那一支的「實作者」「複審者」兩欄照填，`settings.json` 不用改。有人退回過的那一支不換複審者；同一家不得用兩個名字坐兩席。Codex 回來寫第一支之前，先在 Codex 那一側按一次無害測試鈕（`mcp__guard_canary__ping`），看到「在拒絕清單上」才開工。
  - **Codex 一週的額度滿了「照扣，扣到你說停」**：照常送審，到本人說停為止；只用帳號現有的，AI 不加購、不碰付款設定；照常用最強模型；連送都送不出去時照 F11（降一檔，再不行就停下來問他）。取代 2026-12-01 那則（已歸檔）。
  - **沒人坐的 Gemini、Grok 協作程式「一次刪掉」**：已刪（見「Gemini 自己那套程式（已刪）」）。本人同時交代「適用antigravity調用gemini的方式不能刪除」：`tools/review-launch.js` 的 `--agy-exec`、`scanner` 與 `reviewers` 的 Antigravity 列、它們的考題都留著。
  - **驗收「看不出差別的由 AI 代驗」**：畫面看不出差別的那一支，AI 用示範帳本照「怎麼驗收」試一遍，在那一支 PR 貼一則一般留言，第一行寫「代驗，非本人實看」，再寫試了什麼、看到什麼；不用「✅ 驗收」那個標頭（那是本人驗收才用的）。看得到畫面差別的、要用真帳本的，攢成一趟請本人看。要在主目錄或線上做動作才算數的也不在代驗範圍，照驗收分級原手續請本人做：資料庫結構（A 級）、相依套件（B 級）、啟動與部署那幾個檔（重啟、Render 重新部署）、工具安全設定（F 級）。代驗時在工作樹開 App 照上面「工作目錄與樹」把 `STORE_FILE` 指到獨立暫存資料夾，不在樹的 `data/` 長出帳本。
  - **合併前試合「只跟主線試」**（隨同步套件 `a69027c` 生效）：合併那一刻，主幹在這一支接上之後又前進，就把這一支跟最新主幹試合、跑一次三關；主幹沒前進就不重跑。不再跟別支開著的 PR 試；兩支相撞，由後合的那一支解；試合途中主幹又前進，從頭重跑（規矩 H4）。新條文合併前逐字給本人看過，他回「可以」（[⚖️ 留痕](https://github.com/teacherjung/ai-collab-kit/pull/171#issuecomment-7830319791)）。
- **流程簡化④：同步那一支分段審｜2026-12-17 UTC**：本人在協作套件的側邊工作階段聽過 Codex、Fable 的意見後裁「Fable 分段做法」（對話原話，Claude 轉述；套件 2026-12-17「流程簡化五題」那則，2026-12-24 已歸檔；Fable 定的做法見[套件留痕](https://github.com/teacherjung/ai-collab-kit/pull/164#issuecomment-7801491093)：試行期不進規矩本文，機器由套件寫、理財只接線）；掃不掃那一半照下一則「照規矩字面掃」。套件 [#168](https://github.com/teacherjung/ai-collab-kit/pull/168) 做成機器判法，本支同步進來並接線。操作化（本支）：`.github/workflows/collab-fields.yml` 照套件範本換新，多一步「共用檔走法」：改了 `kit-lock.json` 的那一支，雲端拿套件那一版的 `tools/kit-lock.js --route` 印一行——整支只有共用段＝輕量一輪；另有理財自己的檔＝分段（共用段跟套件主幹那一版逐檔相同、不逐檔審，只審理財自己的檔）；動到錢的攔截器的檔（同步固定提醒的那幾樣，加主幹那一版 `settings.json` A5 那一列「改到禁區清單」點名的——`.claude/settings.json`、`.mcp.json`、`AGENTS.md`、`docs/money-guard-operations.md` 這些理財自己的檔也算）或理財自己的 `.github/`＝一般流程；讀不全、取不到套件這類判不出的也照一般流程，證明不了（例如共用檔跟套件那一版對不上、往回同步）＝那一步紅。複審者怎麼核照套件複審必驗清單第 19 項；掃不掃照掃描表，不因分段少掃；試行到 2027-02-11（套件 README「送審、掃描、體檢工具的停損線」）。A5 那一列讀得到哪裡照 [Fable 2026-12-18 裁示](https://github.com/teacherjung/ai-collab-kit/pull/168#issuecomment-7815928385)（台北時間；UTC 是 12-17）：機器讀整條路徑、上層資料夾、讀得全的 `*` 寫法；帶 `*` 的讀不全＝判不出；只用白話描述的項目機器不讀，那一列有這種項目時複審者照一般流程。
- **同步帶進的共用檔照規矩字面掃｜2026-12-17 UTC**：本人先聽 Fable 的意見，再在對話中選「照 Fable：規矩字面（建議）」（Claude 轉述；[套件 ❓](https://github.com/teacherjung/ai-collab-kit/pull/168#issuecomment-7808836696)、[⚖️ 留痕](https://github.com/teacherjung/ai-collab-kit/pull/168#issuecomment-7808848068)；回的是「同步到理財的那一支帶進套件的合併門檻、隔離箱這類檔，理財要不要再掃一次」）。操作化（本支）：`settings.json` 的掃描表（`scanPaths`）裡共用檔那幾列照套件 `fa6308c` 的掃描表同一套分法填——門檻、隔離箱、相依、規矩、指示檔這類掃；說明、範本文字、只讀本機的工具不掃。套件「流程簡化④」（同步那一支共用檔不逐檔重審）等套件 #168 合併後的下一次同步再接，這一支照現行流程審。
- **流程簡化①②｜2026-12-17 UTC**：本人在協作套件的側邊工作階段聽過 Codex、Fable 的意見後裁：①「用 Codex 寬版」——掃描只掃高風險（照路徑表判），掃描後的修改只審差異（[⚖️ 留痕](https://github.com/teacherjung/ai-collab-kit/pull/164#issuecomment-7800609050)）；②「選 a」——快速通道（AI）加收說明文字（[⚖️ 留痕](https://github.com/teacherjung/ai-collab-kit/pull/164#issuecomment-7800611289)）（對話原話，Claude 轉述）。規矩本文 G1、F2、F12 在套件 [#167](https://github.com/teacherjung/ai-collab-kit/pull/167) 改，本支同步進來。操作化（本支）：① `settings.json` 新增掃描表（25 列：共用檔照套件那一套，理財自己的照 G1 列的類別——後端、腳本、前端與原型的程式（含 `.svg`）、契約與協作附則與指示檔路由過去的正本、部署手冊、權限與部署設定、考題與夾具掃；其餘說明文字、樣式與點陣圖不掃；沒列到的算要掃；#785 掃描後改的），`reviewTiers` 拿掉掃描欄、高的「通過後回頭改（含掃描後的修改）」從全審改只核差異（照 F2 只核差異時連受影響的流程一起核、重驗原問題，涉及權限、資料流、跨模組或影響不明的改回全審）；② 加收的是套件自己的快速通道清單，本專案的快速通道（AI）還是未設定、不受影響。

- **Grok 全面退役｜2026-12-16 UTC**：本人在對話中說「不要Grok這個座位了」（2026-12-16，Claude 轉述；[套件留痕](https://github.com/teacherjung/ai-collab-kit/pull/157#issuecomment-7777568415)），同日稍晚又說「Grok 在教學影片那邊還有三個職務也全部停掉」（台灣時間已是 12/17 凌晨，Claude 轉述；[留痕](https://github.com/teacherjung/personal-finance-webapp/pull/783#issuecomment-7799303590)）。操作化（本支 [#783](https://github.com/teacherjung/personal-finance-webapp/pull/783) 隨套件同步一起做；落地方式照 Fable 兩則裁示：[理財的 Grok 退到多深](https://github.com/teacherjung/personal-finance-webapp/pull/783#issuecomment-7799305892)、[三職停掉後誰接](https://github.com/teacherjung/personal-finance-webapp/pull/783#issuecomment-7799308070)）：① 不派 Grok 任何工作：正式複審、掃描、教學線三職都停；程式線的唯讀顧問（個案）本人沒有點名，沒有他新的指定就不送任何材料給 Grok。② `settings.json` 拿掉 reviewers 的 Grok 那一列；`defaultDivision` 兩格一起改成 Claude 實作、Codex 複審（複審是本人 11/29 的話；實作那一格是照近期實際分工填的、不是本人原話；實際人選照舊依本節最新指派與該支協作欄位）；participants 與 sources 的 Grok 留著只為認歷史留言的 Grok 身分（舊的 Grok「阻擋」閘還要認得）；套件的送審產生器指名 Grok 一律拒。③ 本專案的 Grok 腳本與考題留作 Gemini 那一族的相依：不刪、不搬、不改名、不擴充（FIN-127）。〔後話〕2026-12-18 本人「一次刪掉」，已刪。④ 教學線三職停掉之後先空著，要不要補、誰補由本人決定；教學影片 repo 那邊的規則書與範本這次不改（FIN-128）。現況見「Grok（本專案）」。
- **送審、掃描、體檢工具的停損線｜2026-12-16 UTC**：本人在協作套件設停損線（[留痕](https://github.com/teacherjung/ai-collab-kit/pull/157#issuecomment-7777567554)，試行到 2027-02-11）：送審產生器、開工體檢、隔離箱、它們的考題與座位設定這一族，試行期間不主動擴充，另開修補只收那一節列的三種，其餘記待辦。這一族是共用檔，定案全文在協作套件 README「送審、掃描、體檢工具的停損線」那一節，本專案不另抄；本專案要動它們一樣照 D5 先在套件改。2026-12-17 起掃描只用凍結的 agy 副本（本人在套件選「凍結副本」，[套件 #159](https://github.com/teacherjung/ai-collab-kit/pull/159)），做法見「Antigravity（本專案）」。
- **掃描不用 Gemini、照舊 Antigravity｜2026-12-14 UTC**：本人在對話中說「如果你說的 Gemini 是要用 API，那就先不要用。」「Gemini要加值，所以不要用，就用Antigravity的Gemini 4 Neon模型的Extra推理能力。」（對話原話，Claude 轉述；起因是 Claude 回報 #773 的 Gemini 實跑被預付額度擋下）。〔後話〕掃描 2026-12-22 起交 Codex；不用要加值的 Gemini 照舊有效。操作化：① 掃描者照舊 `Antigravity`，`settings.json` 不改：`scanner` 登記的 `gemini-4-neon-xhigh`／`xhigh`，是 agy 1.5.29 模型清單裡 Gemini 4 Neon 最高的一檔（清單分 Low、Medium、High、XHigh），沿用 12/07「Neon Extra」那次的解讀。② `Gemini` CLI 那條不再發射，也不請本人加值：12/13 在 #773 實跑時請求被回 402，錯誤訊息指向 AI Studio 的預付額度。Gemini 列與 #773 重釘的來源檔留著不刪（本人說「先不要用」）；那一列的 `launch` 本來就寫「僅在本人另行指定的 PR 使用」。〔後話〕2026-12-18 本人「一次刪掉」，那一列與來源檔都已刪。③ 待辦 FIN-064、FIN-095 移到「停線、封存或其他擁有線」，本人另有明確指示才恢復。
- **驗收推薦代選｜2026-10-18 UTC**：本人說「需要我驗收的：全部都幫我選推薦的選項，並繼續工作不要停下來問我。」（[原話留痕](https://github.com/teacherjung/personal-finance-webapp/pull/705#issuecomment-6248889808)）。操作化：產品推薦依此代選並留痕；工具可完成的驗證照程序執行，代選與自動操作不得寫成本人已實看或H6本人驗收通過。與此同則較早的Gemini複審安排，已被後來的分工取代。

- **舊指示裡的角色名稱怎麼讀**：實際分工一律照本節最新日期的本人指派與該 PR 協作欄位；AGENTS.md 的 C9 這類舊指示寫的 Claude／Codex，不覆蓋最新的指派。

- **從 AGENTS.md 常設指示搬來的留痕連結與沿革（FIN-071：共同入口有 28,000 位元組上限）**：PR 上限（2026-10-12）[6126118007](https://github.com/teacherjung/personal-finance-webapp/pull/679#issuecomment-6126118007)；C2 的〔補註〕[6041922283](https://github.com/teacherjung/personal-finance-webapp/pull/670#issuecomment-6041922283)；雲端暫停（2026-10-07）[6031880941](https://github.com/teacherjung/personal-finance-webapp/pull/668#issuecomment-6031880941)；套件檔無例外（2026-10-15）施工順序選「A（建議）」[6177110512](https://github.com/teacherjung/ai-collab-kit/pull/106#issuecomment-6177110512)；C28（2026-10-03）改寫取代的是 8/10 的「未來審查的時候，請都用Claude Fable 5 Ultracode。」。已結止、原話逐字留存的兩則也從 AGENTS.md 搬走：2026-11-16「全部裁示都交由Carbon High判斷。」（2026-11-30 改回 Fable）、2026-10-21「本輪正式複審改用 Gemini（建議）」（限 #730；原本指的「Gemini 原生單輪複審」那一節 2026-12-18 隨程式刪了，現況見「Gemini 自己那套程式（已刪）」，經過看版本歷史）。2026-12-17 為了放進 2026-12-16 UTC 兩則 Grok 退役指示，再搬走一則：2026-10-15「目前Opus用量也用完了，複審能不能先暫時改成Grok」（Grok 2026-12-16 起退役，這則已結止；原話在歸檔區）。2026-12-23 為了放進「使用說明書」那一則，再搬走一則，全文在這裡：理財優化續作（2026-10-24 UTC，Codex 轉錄）「接下來的優化你就一個接着一個做，不用解釋給我聽了。有問題直接請Sol 6.1 極高代替我裁示。所有任務都由你實做，然後 Grok 複審。暫時不要掃描。」（代裁改 Fable、實作與複審換人、掃描已恢復，整則結止；`docs/` 裡幾份舊計畫寫的 AGENTS.md「理財優化續作」就是指它）。2026-12-23 UTC 為了放進「一般裁示改問 Astra」那一則，再搬走一則：2026-11-30「照 Fable 5.2 做（選 a）」「常設代裁也從 Carbon 改回 Fable 5.2（最高推理）」（一般裁示那一半結止；原話在歸檔區）。2026-12-24（台灣時間）為了騰出位置，再搬走兩則，全文在這裡：2026-10-14 UTC「需要裁示請直接問GPT6.1 Sol」（一般裁示 2026-11-16 起改問 Carbon、2026-11-30 起改問 Fable、2026-12-23 起改問 Astra，這則結止）；C31（2026-10-02 UTC）「從現在開始可以動用後端，因為Claude那邊暫停實作了。現在由你實作。」（2026-12-18 起新開的支又由 Claude 寫，見本節「三家一樣等級的攔截器、新任務換座位」，這則結止）。
- **後端總目標與掃描｜2026-10-20 UTC（全文）**：AGENTS.md 常設指示裡那一則只留第一句，全文在這裡：「把所有後端的待辦都處理完。有問題需要裁示請問GPT 6.1 sol 極高。如果需要我驗收的都直接幫我選推薦的選項。如果在處理中遇到失敗情況，也請務必馬上開始檢討並由GPT 6.1 sol 極高決定是否立刻開新的PR處理問題，還是放進待辦之後處理。Grok掃描用量快用完了，用完之後請嘗試用Gemini掃描。」「請用最簡單的方式啟動CLI掃描，就像啟用Claude一樣，不要用太嚴格的限制導致沒有辦法掃描。」掃描那兩句講的 Grok 與 Gemini 座位之後都退役了，現行的掃描者照本節最上面幾則。

### Gemini 自己那套程式（已刪）

- 2026-12-18 本人「一次刪掉」：Gemini 原生 CLI、網頁與 API 三條接法，以及當初借用的 Grok 隔離盒程式、考題與檔名帶 gemini、grok 的計畫檔都刪了（其餘幾份只講這些程式的計畫檔 2026-12-24 搬進 docs/archive/，見 FIN-142）；`--reviewer Gemini`、`--scanner Gemini` 會被拒。要查經過或撿回，看版本歷史與 #702、#728、#730、#736、#773。參與者與來源字串那兩列留著，只為認歷史留言。
- Antigravity 呼叫 Gemini 4 Neon 的掃描是另一條路，不受影響，見下一節。

### Antigravity（本專案）

- **範圍**：2026-12-22 起是正式複審者，也留著掃描的接法（2026-12-09 到 12-18、12-20 到 12-22 是預設掃描者）。**複審**：`node tools/review-launch.js <編號> --reviewer Antigravity` 印出填好的那一行，用 agy 自帶的沙箱（考題與 git 在沙箱裡跑，只寫得到突變副本與系統暫存區，讀不到家目錄，沒有網路），結論由外殼代貼。⚠️ 沙箱連本機都連不了（2026-12-19 實測，沒有只開本機的設定）：本專案 304 個考題檔裡有 32 個要連本機伺服器，它跑不了，靠實作者的整套檢查與雲端三關；要對那幾檔做突變核對的支，由 Codex 審（Claude 寫的時候）。**掃描**：不管它是不是預設掃描者，都用 `Antigravity` 列的 `scanCommand`，經 `node tools/review-launch.js --agy-exec` 隔離箱執行。兩條指令用同一份凍結的 agy，升級時一起改。本人說的「Neon Extra」對應模型清單（`AGY_CLI_DISABLE_AUTO_UPDATE=1 agy models`）裡 Neon 的最高推理檔 `gemini-4-neon-xhigh`（清單沒有叫 Extra 的檔）；它配 `--effort max` 會直接報錯退出，所以推理登記 `xhigh`。
- **掃描跑法**：當版第一次有效正式通過後，實作者或發審者在實作樹根跑 `node tools/review-launch.js --scan <編號> --scanner Antigravity --run`，放背景、整份輸出導進檔案，不接會截斷的管線。`--run` 在 agy 跑完後接著代貼 `🔍` 掃描留言、再收樹；中途哪一步失敗就停在那一步並留下掃描樹，照它印的訊息補跑 `--scan-post` 或 `--scan-close`。有發現時依 G3 在 PR 貼對帳留言。隔離箱拒絕啟動、或 agy 碰到沒放行的動作而整輪結束時，執行器退 2、不寫結果：照 `scanner.fallback` 記錄未執行，先看執行器印的原因，不盲目重送。
- **箱子專用登入**（本人 2026-12-09 選 a，[⚖️ 7557009198](https://github.com/teacherjung/ai-collab-kit/pull/141#issuecomment-7557009198)）：箱子不用本機 agy 平常的登入（那份在鑰匙圈，箱裡不放行鑰匙圈服務），改用本人另外登入一次、存成檔案的專用登入，放在本機、跟協作套件共用一份。第一次用之前（或執行器說找不到專用登入、登入失效時），本人在終端機跑一次 `B=~/.local/share/ai-collab-kit/agy-box-home && mkdir -p "$B/work" && chmod 700 "$B" && cd "$B/work" && HOME="$B" AGY_CLI_DISABLE_AUTO_UPDATE=1 AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 agy`，在跳出的瀏覽器按同意、看到能打字的畫面後輸入 `/exit`；執行器每次只把其中的登入檔複製進箱、掃完隨箱刪。
- **用 agy 之前**（含只是查版本）：指令前一律帶 `AGY_CLI_DISABLE_AUTO_UPDATE=1`（不帶的話 agy 可能自己更新版本；帶了也不保證，見 `Antigravity` 列的 `promptOnly`）；先跑 `AGY_CLI_DISABLE_AUTO_UPDATE=1 agy mcp list`、`AGY_CLI_DISABLE_AUTO_UPDATE=1 agy plugin list`，連接器只能有無害的測試鈕 `guard_canary`、外掛要是空的（這兩個要用平常的家目錄跑，換成暫存家目錄看到的是空設定），多了任何別的連接器或外掛，照 AGENTS.md「錢的絕對邊界」第 4 條停手通報本人、不先試用。掃描只用凍結副本（本人 2026-12-16 UTC 在套件選「凍結副本」，跟協作套件共用一份）：執行器只找 `~/.local/share/ai-collab-kit/agy-pinned/<--agy-version 那一版>/agy`，不在、它或上面哪一層資料夾是符號連結、或箱內 `agy --version` 跟那一版不同都不啟動，不改用 `~/.local/bin/agy`；日常 agy 換版不影響掃描。要把掃描升到新版時，照協作套件 README「掃描」那一項先凍結新的一份、重量箱子的放行範圍，再改設定、走 PR：`Antigravity` 列的 `command`（凍結資料夾的版本與核版那一段的版本，共兩處）、`scanCommand` 的 `--agy-version`、`verified` 記的實測版本一起改。
- **擋得住與守不到的**：正本在 `settings.json` 的 `Antigravity` 列 `machine`／`promptOnly`／`verified` 與 `MACHINES.md` 那一列（共用檔），本節不重抄。箱子本身的行為由共用檔 `tests/agy-box.test.js` 守；本專案的登記（掃描指令經 `--agy-exec`、`--agy-version` 跟實測版本一致、複審指令的沙箱與放行拒絕清單逐項釘死、開工體檢認得箱子、換掃描者或停掃之後設定檢查照常過）由 `test/antigravity-scan-settings.test.js` 守。
- **錢的邊界**：這台電腦的 Antigravity 兩層都裝了（2026-12-19）：外接工具一律拒絕（`mcp(*)`），加上跟 Claude、Codex 同一支判斷的攔截器；複審那一行另帶單次設定再拒一次。掃描隔離箱用箱內家目錄，裡面只有登入檔、沒有連接器或外掛的設定，所以不經攔截器，靠單次設定拒絕。驗法、沒量到的範圍與重核條件見 docs/money-guard-operations.md 的 Antigravity 補註。
- **沿革**：2026-12-07〜12-11 是在主機上直接起 agy、以單次 `--settings` 限制（Claude 實作的支用；設定與實測見 #757、#758、#760 與本節那段期間的 git 紀錄）。那個做法守不到的幾點（允許的指令讀得到掃描樹以外、`git` 的 `--output` 寫得了檔、本機整機殘留的允許規則、拒絕清單只列 `write_file`〔FIN-069〕、開工體檢量不到 agy〔FIN-063〕）在箱子裡不適用：箱裡沒有終端、用箱內家目錄、只放行讀檔，`edit_file` 實測被擋。

### Grok（本專案）

- **⚠️ 現況：已退役**（座位與教學線三職都是 2026-12-16 UTC 起；原話與操作化見「本次分工更新」的「Grok 全面退役」）：不派 Grok 任何工作，也不起它的 CLI。它的隔離盒程式、考題與設定 2026-12-18 隨 Gemini 那套程式一起刪了（本人「一次刪掉」），退役前的接法看版本歷史；本節「主目錄禁區」與「全域段落一體適用＋先規矩後開門」照舊有效。教學影片 repo（`../Archive/projects/teaching-videos/`）的規則書、PR 範本與 EP01 腳本還寫著 Grok 的站、尚未修改，見 FIN-128。

- **用量回報**：Grok 帳號的額度、429 回應與用量細節只留本機；公開 PR 的未執行紀錄只寫概略原因，不附帳號或原始回應。
- **歷史通過的解除證據**：換版或換手要採計既成解除時，由 F7 收件者核對當時真實實跑證據並公開收據；格式與限制見 [結論閘檔頭「F7 當版核對收據 v1」](../tools/gates/check-review-verdicts.js)。缺據依閘的修法補當版通過或既有真實收據，不能用今天重跑冒充過去的 PR HEAD。
- **教學線三職：2026-12-16 UTC 起全部停掉**（本人「Grok 在教學影片那邊還有三個職務也全部停掉」，Claude 轉述對話；[留痕](https://github.com/teacherjung/personal-finance-webapp/pull/783#issuecomment-7799303590)；怎麼落地見 [Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/783#issuecomment-7799308070)）。現在不指派任何人或任何 AI 接手，要不要補、誰補由本人決定。三職各自的現況：①查核記者停：腳本的名詞、數字、案例現在沒有獨立查核這一站；既有的照舊（投資規則數字以投資領域語意為準並註明查核日期、老師審稿），但它們不等於原來那一站；寫稿的 AI 自己查資料照舊，不得因此在腳本或 PR 寫成已查核。②選題雷達停用：選題本來就是老師的工位，任何 AI 不拿別的輿情來源頂替；下面「不得產出持股輿情、行情判斷或任何進入投資決策的資訊」那句界線照留，停用不等於解除。③讀者測試員停：app 就地解釋文案定稿前現在沒有扮零基礎讀者這一站；鐵則 12（Claude 起草、本人審改）照舊；工讀生那一站照舊只測影片，它的回饋照舊餵回 app 文案（`docs/learning-hub-contract.md` 第三節）。停之前的分工如下，留作歷史：（操作面分兩處）①**查核記者**＝腳本名詞／數字／案例查核；②**選題雷達**＝每集開工時跑一次，X 輿情只回答「散戶最近在誤解什麼」供選題——**不得產出持股輿情、行情判斷或任何進入投資決策的資訊**（錢的絕對邊界規則 5 的延伸）；①②的操作面在教學影片 repo 的 `AGENTS.md`。③**讀者測試員**＝本 repo 的 app 就地解釋等文案定稿前扮零基礎讀者、回報哪句看不懂——產線在這裡；它與工讀生的讀者測試站射程不同、互不取代，見 `docs/learning-hub-contract.md` 第三節。三職都不需 repo 權限，材料由發稿者抽出來給它。
- **複審後掃的通用紀錄**（RULES G1〜G4）：第一次有效正式通過後、轉正式前，依 `settings.json` 的 `scanner` 登記經官方 `tools/review-launch.js --scan` 核對當版通過與角色分離後啟動（現行 `scanner` 登記與啟動入口見 `settings.json` 與「本次分工更新」），在 PR 說明的「### 複審後掃」與公開掃描留言對帳真實結果與來源。沒有執行時依 G3 記本場原因；掃描表判不掃的，照 `node tools/risk-tier.js <編號>` 印的那一行（照掃描表）記錄，不預填取消、無登記或額度狀態。歷史掃描紀錄保留，不以複審代替掃描。
- **主目錄禁區（隱私線，任何模式無例外）**：不得在主目錄、也不得在主目錄 `.store-file.local` 指到的資料夾裡工作——`data/store.db`（或那個資料夾裡的資料檔）有真實餘額、IB flexToken、證件號，Grok 讀到的內容會送往 xAI 伺服器。現行條款下 Grok 本來就**不進任何樹**（上一條，材料制）；本條是兜底鐵線——連「在主目錄啟動它的 CLI」都算違規。
- **全域段落一體適用＋先規矩後開門**：錢的絕對邊界、鐵則、協作唯一不變量寫明「適用所有 AI」，Grok 含在內。要讓 Grok 承接本段以外的任何工作＝先在本段補上角色與邊界、William 拍板，才開門。
