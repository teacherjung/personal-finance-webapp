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
| 不論什麼用途，啟動 Gemini 之前；改它的設定、腳本或考題之前 | 「Gemini 條件式原生掃描」「Gemini 原生單輪複審」「Gemini 接線沿革」 |
| 不論什麼用途，啟動 Antigravity（`agy`）之前；改它的設定、腳本或考題之前 | 「Antigravity 掃描」 |
| 不論什麼用途，啟動 Grok 之前；改它的設定、腳本或考題之前 | 「Grok」 |

每次開工另讀「審查」節裡三塊：開頭「修不修＝RULES F6」那一點（含讓檢查變鬆那一句）、**審查回饋處置**、**界線表**。它們管的是「當下不會覺得自己需要查」的事：哪些題只能問 William、發問要標哪一行指派；什麼算判準、金額口徑、架構；讓檢查變鬆要先停下來。

表裡「」夾的是本檔 `###` 小節標題「（」之前的字，這個名字不可重複；每個小節都要出現在表裡、表裡的名字都要是現有的小節；第一個 `###` 之後不再開 `#`、`##` 標題（那一段會不屬於任何小節）；本檔指路寫「哪一節、哪一點」，不寫「上方第幾行」（插一行就指錯）（考題：`test/project-collaboration-routing.test.js`）。新加一節時，先決定它屬哪一列。

來源：本人 2026-12-07 裁只把本檔改成依任務讀（[⚖️](https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7486674836)）；2026-12-08 照 Fable 5.2 的建議定每次開工那一列與三塊（[⚖️](https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7510932988)）。依任務讀之後 AI 會不會漏掉該照做的規矩，沒有人量過：這是試行。

### 共用檔清單（RULES D5）

本專案的操作指路（實作者操作化；範圍、流向與分工以 RULES D5 為正本）：

- 開工列好預計修改的完整路徑後，在施工樹根跑 `node tools/kit-lock.js --touch <路徑…>`；送審前用本支實際改動的路徑再核對。退出碼的讀法與下一步見 RULES D5、`tools/kit-lock.js` 檔頭及 `templates/review-fixed-dimensions.md`「共用檔清單」。
- 同步的版本與操作見 `tools/kit-lock.js --sync` 用法；PR 說明依複審必驗清單「共用檔清單」留同步前檢查及前後清單差異。攔截器相關檔案的變動與後續驗收仍依本檔合併段、`settings.json` 的 F 級動作及 `docs/money-guard-operations.md`。

### 套件檔常設指示

**原話正本與來源**：[AGENTS.md「William 的常設指示」](../AGENTS.md#william-的常設指示)的「套件檔無例外」保留日期與逐字原話；原來源為[套件 AGENTS.md 的固定版本](https://github.com/teacherjung/ai-collab-kit/blob/436ca9bd4277450812ceec00a509bf8cc9331f37/AGENTS.md#L65)。[無例外裁示留痕](https://github.com/teacherjung/ai-collab-kit/pull/106#issuecomment-6177109301)標明由 Claude 轉述；施工順序來源隨原話保留。

**本次操作化（不是原話）**：範圍、流向與分工依 RULES D5；本專案開工與送審操作見「共用檔清單」節。

### 工作目錄與樹（RULES D2、F1）

- **Claude 與 Codex 都在本機工作**（Codex 為本機 CLI，非雲端）——改動只存在工作目錄，`git commit` 才進歷史、`git push` 才上 GitHub。
- **一個工作目錄只服務一個角色**（Codex 提議、使用者定 2026-07-19；2026-08-02 從「寫死三個目錄」改成「寫死角色與不變量」——實測當時共有 16 棵 worktree（Codex 的實作樹在 `/private/tmp/`、每支 PR 一棵審查樹），把數量寫死等於文件一開始就是錯的，同「不寫死頁數」的道理。下表是**各角色的不變量**（角色數會長，不寫死），**實作樹＝常設兩棵（下表）、審查樹＝拋棄式每 PR 一棵**（William 2026-08-04 拍板統一「實作常設、審查拋棄」），拋棄樹的數量與清單不寫死。起因：審查當下 Claude 在同一個目錄裡 rebase／切分支十幾次，Codex 正在讀的樹在腳下移動，看到新舊混雜的程式碼）：

  | 目錄 | 角色 | 分支狀態 |
  |---|---|---|
  | `榮祥森（投資理財）` | **跑 app、放真實資料**（`data/store.db`，或樹根本機檔 `.store-file.local` 指到的倉庫外位置）、使用者的桌面捷徑指向這裡 | 永遠 `main`、永遠乾淨，只接收合併結果 |
  | `榮祥森（投資理財）-claude` | 歷史 Claude 實作目錄；現行分工不在此啟動新實作 | 功能分支（`git checkout -B <branch> main`） |
  | `榮祥森（投資理財）-codex` | **Codex 實作**（2026-08-04 轉職；原唯讀審查樹） | 功能分支（`git checkout -B codex/<分支> origin/main`） |
  | 送審產生器建立的 `tree`／`mutation`（歷史命名：`/private/tmp/codex-review-pr<N>`／`/private/tmp/claude-review-pr<N>`） | **審查與突變副本（拋棄式）**：實作者備樹；本機 CLI 複審者（如 Codex／Claude）在審查樹唯讀、突變於副本，Grok 則透過下方正式複審入口收盒內材料、不進原樹 | **detached** 釘住受審 commit；實作者備樹、審完收樹 |

  - ⚠️ **審查樹必須 detached 釘住受審 commit**（避免審查途中分支移動）。實作者用 `node tools/review-launch.js <編號> --reviewer <本輪複審者識別值> --dir <資料夾>` 建立同輪的 `tree`／`mutation` 與啟動紀錄（`review-launch.js` 備樹時會自動從實作樹或已登記主工作樹複製獨立相依副本並掛好 `node_modules` symlink，收尾 `node tools/review-launch.js --close <編號> --dir <資料夾>` 時自動先卸載兩棵樹的 symlink 本身再核對乾淨與版本後收樹；不經產生器手動備樹才需依下一條手動掛載與卸載）；各正式入口（含 Grok 正式入口）會核對這些路徑，不能用歷史角色目錄取代。
  - ⚠️⚠️ **`node_modules` 的 symlink：只准建、不准動**（2026-08-02 事故）。做法是 `ln -s "<主目錄>/node_modules" "<worktree>/node_modules"`（純 JS 相依，不必各裝一份），但**在任何 worktree 裡刪除、重裝、或 `rm -rf` 那個 symlink 的內容，動到的是主目錄本身**——使用者的 app 會立刻起不來（`Cannot find package 'express'`），而錯誤訊息完全指不到真因。實際踩過：清理暫存 worktree 時刪除動作順著 symlink 進去，主目錄的 `node_modules` 被清空。**移除 worktree 前先 `rm <worktree>/node_modules`（不帶斜線＝只刪 symlink 本身）**；分工統一（2026-08-04）：**純閱讀、不跑三關的分析不需要 node_modules、可不建**；正式審查要跑三關＝**由實作者備樹時建、收尾時 unlink，複審者不得自行建立／安裝／移除**（經 `review-launch.js` 備樹與 `--close` 收樹時由產生器代建獨立副本、收尾時自動 unlink）。三道關與 pre-push hook 都照常運作（`core.hooksPath` 是 repo 層設定，worktree 自動繼承）。
  - ⚠️⚠️ **`.gitignore` 必須寫 `node_modules`（不帶斜線）**——symlink 對 Git 不是目錄，帶斜線擋不住，`git add -A` 會把它連本機絕對路徑收進 commit（2026-07-19 實踩：symlink 進了 PR #136 且 CI 全綠——別指望三道關攔這種東西）。worktree 裡建任何 symlink 前先 `git check-ignore -v <path>` 確認擋得住。
  - ✅ **順帶補強鐵則 1**：`data/store.db`（真實餘額、IBKR flexToken、`pdfPassword`＝身分證字號）只存在主目錄（或主目錄樹根 `.store-file.local` 指到的倉庫外位置），實作與審查 worktree 的 `data/` 只有 `seed.json`、樹根也沒有 `.store-file.local`——「不要讀 store.db」從君子協定變成**樹內根本沒有那個檔＝防誤觸**。`.store-file.local`（一行絕對路徑，`start.command` 照它帶 `STORE_FILE`）只放主目錄、不可複製到其他樹：那棵樹的 `start.command` 會照它開真帳本；樹根有它時，網頁沒帶 `STORE_FILE` 或資料檔不在就拒絕啟動、不建新帳本（FIN-054），所以有它的樹跑不了考題；它的內容（本機路徑）不寫進任何公開處；它指到的資料夾裡的檔（資料庫、`-wal`／`-shm`、每日備份、舊副本）比照主目錄 `data/` 的真實資料：不進版控、非必要不讀。**要守住這一點，在 worktree 開 App 預覽一律把 `STORE_FILE` 指到這次預覽專用的暫存資料夾**（William 2026-10-15 裁「A 改做法」）：先用 `mktemp -d /private/tmp/preview-XXXXXX` 開一個新資料夾，再用 `STORE_FILE=<那個資料夾>/store.db` 啟動。不加的話，第一次開頁 App 就在那棵樹的 `data/` 從 `seed.json` 長出 `store.db`（連同 `-wal`、`-shm`）、`store.db.bak`、`store.db.pre-ledger-migration.bak`、`backups/`（2026-08-05 在 `-codex` 樹、10/11 在一棵暫存樹都實際長過）；加了，這些全都跟著放到 `STORE_FILE` 所在的資料夾。每日備份只看資料夾、不看檔名，所以每次預覽都要用自己的資料夾：幾次預覽共用同一個資料夾、只換檔名，會互相蓋掉當天的每日備份（`Codex #691 r1` 實測）。看到 worktree 的 `data/` 有 `store.db`＝有人漏加：多半是從 `seed.json` 長出的示範庫，但檔案本身證明不了（樹裡有較新的 `data/store.json`、或有人在預覽裡匯入過真實資料，內容就不是示範），所以照樣不讀、要查只比對大小、時間、雜湊，刪不刪問 William。⚠️ 這不是對「會跑指令的未信任程序」的隔離保證：worktree 只是另一個 checkout、循路徑仍摸得回主目錄——所以 Grok 一律不進樹（見本檔「Grok（本專案）」段）；Codex／Claude 的樹紀律靠角色授權＋審查制度，不是把這道防誤觸當安全牆。
  - 常設 Codex 實作樹的建立指令＝`git worktree add ../<repo>-codex -b codex/<分支> origin/main`；先用 `git worktree list` 確認是否已有可沿用的實作樹。拋棄式審查樹的建立與移除都經上方送審產生器，保留同輪紀錄與收樹核對。
  - ⚠️⚠️ **實作＝常設樹、審查＝拋棄式樹、絕不動主目錄**（William 2026-08-04 拍板統一；起因＝同日兩次實測 Codex 桌機直接在主目錄開工——主目錄被切到功能分支、本機 `main` 一度被改名消失，使用者的 app 收不到後續合併、重啟捷徑的自動同步也靜靜跳過）。**Codex 實作＝在常設 `-codex` 樹**，開工第一步＝`git fetch origin && git checkout -B codex/<分支> origin/main`；首次實作前照上方紀律掛 node_modules symlink。**審查一律在拋棄式樹**（上表；實作者備樹，依本輪複審者採審查樹／副本或 Grok 盒內材料）。全程不得在主目錄 checkout、commit 或改動任何分支。William 的指派詞也會帶提醒，但**規則以本檔為準、不依賴指派詞**。
- **換手儀式**：換另一個 AI 動工之前，先把目前的改動 commit（可由完工方自行 commit；接收另一位留下的未提交改動時，先審查再 commit 並以 Co-Authored-By 標明原作者，正式複審仍依本支分工）。分了 worktree 之後兩邊可以同時工作，但**同一個 worktree 仍然只有一個 agent 動**。
- Commit 訊息用繁體中文、講清楚動機。

### PR、堆疊、合併（RULES C1、C2、D3、H1〜H6、A4、A5）

- 排隊程序依 RULES C1；PR 計數單位依 AGENTS.md「PR 上限」的本人更新；重疊就讓道＝D3（讓道留言的固定字樣：「本支讓道中、上游＝#N」／「本支放棄」——沒有機器讀它，是給人查的）。共享規則入口與索引人人都可能加字：兩支同時改到同一檔，合併第一支之後其餘必衝突，開 PR 時就要說「合併第一個之後我要 rebase 其餘的」。
- 堆疊＝RULES H2；堆疊閘＝`settings.json` gates 登記的 `tools/gates/check-stacked.js`（2026-07-10 #3/#5 被 `--delete-branch` 連帶關閉、2026-07-28 #309/#311/#312 各自合進自己的 base——兩次事故是這道閘存在的理由；本專案的合併指令帶 `--delete-branch`，所以這道閘必須是已啟用，考題釘著）。
- 合併條件與程序＝RULES A4、A5、H1〜H6；本專案「改到禁區清單」的範圍與登記＝`settings.json` 的 A5、B1 那兩列。本專案沒有另外的合併授權：`settings.json` 的 mergeAuthorization 欄 2026-09-28 隨套件第二輪拿掉，08-13 立、09-05 確認的常設授權由新 A4／A5 取代（裁示者 2026-09-26 定案；2026-09-28 裁 ④ 第 D1 題 a）。合併指令＝`node tools/merge.js <編號> --merger <按鍵那一方的識別值>`，只跑 `settings.json` gates 中已啟用的閘，要在**釘住受審版本的樹的根目錄**跑——主目錄永遠停在 main、它的登記不跟著分支走；合併指令回非零時先查那支的狀態、不重跑（在連結工作樹裡 `--delete-branch` 可能合併成功、刪遠端分支失敗、退 1），合併後確認遠端分支已刪。
- 合併後的驗收分級＝`node tools/acceptance-tier.js <編號>`、照它印的做（RULES H6；分級表＝`settings.json` 的 acceptance：路徑家族表與每一級的動作，F 工具安全設定排第一＝William 2026-09-15 搬家第 3 題 a；每條家族由 `test/acceptance-table.test.js` 釘住）。

### 自動守門的現況（RULES E2、E3、E4）

- 本機門＝`scripts/git-hooks/pre-push`：開頭把 `GIT_` 開頭的環境變數整族清掉（2026-08-09 從連結工作樹推送時 `GIT_DIR` 讓考題裡的 `git init` 把共用設定寫成 bare 的事故；病理與證據鏈＝`docs/bare-repo-incident.md`）→ `node tools/run-checks.js`（三關＝`settings.json` 的 checks，順序校對→糾察→考試；三關前後的工作樹檢查也在執行器裡：這棵樹還是不是工作樹、倉庫設定前後有沒有被改，外加本專案登記的主目錄布局與索引錨點〔`checks.mainWorktree`、`checks.indexAnchors`〕，守得到與守不到＝`MACHINES.md` E2、E3 那一列）；非零一律擋。⚠️ **這台機器的 `core.hooksPath` 寫的是主目錄的絕對路徑**：每棵工作樹推送時跑的都是主目錄那一份，主目錄要用桌面捷徑更新才拿到新版；新 clone 要自己 `git config core.hooksPath scripts/git-hooks`（相對路徑時每棵樹跑自己那一份）。
- 雲端門＝`.github/workflows/ci.yml`（同三關，草稿也跑）；協作欄位閘＝`.github/workflows/collab-fields.yml`，內容逐字等於 `templates/collab-fields-github.yml`（考題釘著）。
- 手動跑三關直接看 npm 的 exit code——`npm run lint 2>&1 | tail -1; echo $?` 回的是 tail 的退出碼（zsh 管線要查 `pipestatus`），曾因此漏掉 4 條 lint 錯誤。

### 審查（RULES F1〜F10）

- **Sol 個案正式複審（僅 #748）**：2026-10-31 UTC，[本人答覆](https://github.com/teacherjung/personal-finance-webapp/pull/748#issuecomment-6538582075)配[原題](https://github.com/teacherjung/personal-finance-webapp/pull/748#issuecomment-6532843447)，原話：「同意僅 #748 改由獨立 Sol 極高主審（建議）」。以下是操作化：先在專案自有設定合法登記，再由官方 `node tools/review-launch.js 748 --reviewer Sol --dir <本輪新資料夾>` 備審，使用未參與實作及本支技術裁示的新獨立 CLI 場次，固定 `gpt-6.1-sol`／`xhigh`、不開自動模式。歷史 Grok 結論、缺項及停止裁示完整保留，不改標頭冒充 Sol、不由技術代理充任正式主審。正式發審、全審、原生證據／完整正文核實、公開結論、F7、實作者獨立查證及合併關卡照舊；設定識別值只能讓官方入口認得角色，不能機械證明同名場次的獨立性。#747 與預設 Codex 實作／Grok 複審不變，掃描與 Gemini／Argon 的暫停也不變；本條僅覆蓋下方通用 Grok 接法在 #748 的人選，不授權其他支改派。
- **套件的審查規定（2026-10-10 整批同步起）**：風險級別＝RULES D4 與 `node tools/risk-tier.js <編號>`；複審與掃描分級＝RULES F2、G1 與 `PROJECT-SETTINGS.md` 第十節；送審提示＝RULES F3 與 `templates/review-request.md`，可以用 `node tools/review-launch.js <編號> --reviewer <識別值> --dir <資料夾>` 產生；送審前跑 `node tools/stale-text.js`（RULES K5）；複審者的模型、推理與怎麼起＝RULES F11 與 `settings.json` 的 reviewers（`PROJECT-SETTINGS.md` 第十一節）；快速通道＝RULES F12；擁有者通道的本專案值：William 當複審者，結論標頭的角色寫 `William`、來源字串寫 `William 本人`；AI 通道的範圍由 `settings.json` 的 `fastLane.ai` 登記，本專案維持未登記。口頭指定過的模型與推理（含 9/29、10/1 兩次）一律由設定第十一節與 C28 取代。下面兩條（觸發與指令列、送審提示詞）跟它們不一致的，以它們為準；複審必驗清單的項號以同步進來的 `templates/review-fixed-dimensions.md` 為準。
- **Codex 審查的歷史接法（2026-07-27 立、2026-08-03 擴充；現行正式複審人選與發審命令依下方「本次分工更新」之最新本人指示、該 PR 協作欄位與 `settings.json` `reviewers`〔`PROJECT-SETTINGS.md` 第十一節〕由 `tools/review-launch.js` 產生，不直接手抄下方舊指令列）**：舊安排曾由 Claude 直接用本機 `codex` CLI 起審查、不必先問——PR 進行中的每一輪複審，與每批合併進 main 後的例行審查。歷史指令列＝`codex exec -m <當輪最強模型> -c model_reasoning_effort='"<最高推理>"' -s workspace-write -c sandbox_workspace_write.network_access=true -C "/private/tmp/codex-review-pr<N>" - < <提示詞檔>`（模型與推理依 AGENTS.md 常設指示 C28：發審者每輪依平台當時提供的模型與推理等級清單核對，明確指定最強模型、最高推理；不使用 auto 選模／推理或自動升降級模式，判不出最高者先問 William；歷史設定 gpt-6-astra／xhigh 是 William 2026-09-07 的裁示、落點＝https://github.com/teacherjung/personal-finance-webapp/pull/579#issuecomment-5574063644 ；設定寫在指令上、不動 `~/.codex/config.toml`；網路要開，否則綁 localhost 的端點測試被沙箱擋掉 `listen EPERM`；其餘一律這組設定、AI 不可自行分類降級）。審查樹由實作者備與收，複審者不得自建 worktree；diff 一律 `git diff -M origin/main...HEAD`。
- **送審提示詞＝RULES F3 與 `templates/review-request.md`**；本節仍是本專案複審必讀文件，來源字串的標準表＝`PROJECT-SETTINGS.md`。複審必驗清單「看情況查」的本專案落點：金額顯示走共用格式器（`money`／`moneyCur`／`pct`，`public/app.js`）；共用樣式住 `public/styles.css`。
- 複審者絕不讀 `data/store.db`（含 `.bak`／`-wal`／`-shm`）與 `data/store.json`，也不讀主目錄的 `.store-file.local` 與它指到的資料夾裡的任何檔（比 RULES B4 子點嚴：套件准 AI 在真實資料上唯讀驗證；本專案刻意照留，放寬先問 William；實作者標註）；缺 `node_modules`＝備樹失敗，停下回報、不自行 `npm install`；動到 money 路徑的支，送審前用隔離的 `STORE_FILE` 重現。
- 給 William 的回報＝RULES J1、J2；不主動貼審查回覆原文（他問才貼）；本專案補充見本檔「回報」節。
- 修不修＝RULES F6；停下來問 William＝RULES F8，F8 那兩個詞哪些算＝下方界線表；磨太久＝RULES F9（範本 `templates/self-review.md`）與 F10（範本 `templates/third-round-self-check.md`）。⚠️ **讓檢查變鬆先問 Fable、做完告訴他**（2026-12-08 本人選 c 起；之前一律等本人）：放寬、關掉、豁免任何一道閘、弱化會進三關／CI 的考題通過條件、或關掉重開 PR 以脫離閘的阻擋——都要先停下來，貼 `❓` 標 `裁示指派：owner-delegated`、請 `Fable` 給建議，照它的做、做完在回報告訴本人；不是實作者自己能選的選項。碰到錢與禁區（B1〜B3）的照舊只問本人（`owner-only`）；B 節絕對邊界與 A2 唯一不變量本身不在可放寬之列（那是規矩，要改得走套件）。

**審查回饋處置（本專案的值；規矩正本＝RULES F6、F8、I1〜I3，留痕形狀的正本＝`templates/ruling-record.md`，讀它的機器＝`tools/pending-rulings.js`——開工前跑、只列不擋）**：

- **現行裁示路由（`settings.json` `rulingAssignments`，人讀產物＝`PROJECT-SETTINGS.md`）**：① **一般技術與程序裁示（`default`）**：`2026-11-16T14:27:09Z`〜`2026-11-30T16:32:54Z` 為 `Carbon`（來源 [`6919206199`](https://github.com/teacherjung/personal-finance-webapp/pull/752#issuecomment-6919206199)），`2026-11-30T16:32:54Z` 起為 `Fable`（`Fable 5.2` 最高推理，來源 [`7284845598`](https://github.com/teacherjung/personal-finance-webapp/pull/752#issuecomment-7284845598)）；② **本人保留事項專用路由（`owner-only`，`2026-12-08T15:12:36Z` 起）**：凡涉錢與禁區（B1〜B3）、B5 本人個人狀況要不要公開（RULES B5 明定由擁有者決定；判不出算不算＝算）、A5 第三種本人點頭、產品／畫面驗收或 G2 疑似破口，一律只問 `William` 本人，且貼 `❓` 時**標頭下一行必須填 `裁示指派：owner-only`**——如此 `tools/pending-rulings.js` 機械上只採認 `William` 本人的 `⚖️`，`Fable` 回覆無法將其收口；③ **交給代裁先裁的三類（`owner-delegated`，同一刻起；路由名照範本不綁人名，換代裁時沿用）**：個人資料要不要公開（B5 本人個人狀況除外）、刪除、放寬檢查（上方「修不修＝RULES F6」那一點），貼 `❓` 時標 `裁示指派：owner-delegated`、問 `Fable`，照它的建議做、做完在回報告訴本人（本人 [選 c](https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7521342689)）；會永久刪掉、救不回來的，Claude 動手前另依自身安全規定先跟本人確認。`2026-11-16T14:27:09Z`〜`2026-12-08T15:12:36Z` 這兩類合在 `owner-reserved`、一律只問本人，該名只供那段期間的留言配對，新題不再填（⚠️ 誠實射程：仍靠發問者記得標上指派行；錢與禁區那幾類漏標 `owner-only` 落入無指派行的 `default` 路由時，清單在機械上會把形狀合規的 `⚖️ Fable 裁示` 列入已裁，閱讀清單時仍須核對「指定裁示者」欄；另 A5 待裁閘在本專案 `settings.json` 維持「已安裝未啟用」，合併前靠人查 `node tools/pending-rulings.js` 守門）。
- **歷史技術委任（已於 `2026-11-16T14:27:09Z` 結止）**：① `session25-technical`（`finance-handoff-20261018` 承接的 25 項工程及必要前置，依[本人原話指派](https://github.com/teacherjung/personal-finance-webapp/pull/689#issuecomment-6161914097)曾交實際 GPT‑6.1 Sol／xhigh）；② `finance-backlog-20261019`（依[本人原話](https://github.com/teacherjung/personal-finance-webapp/pull/708#issuecomment-6253454472)曾交實際 GPT‑6.1 Sol／xhigh；較早暫停同步的[原文](https://github.com/teacherjung/ai-collab-kit/pull/111#issuecomment-6252361888)與[技術解讀](https://github.com/teacherjung/personal-finance-webapp/pull/708#issuecomment-6253484711)保留沿革，手機、雲端與舊理財 Gemini 線照原停止指示）。⚠️ 這兩條路由皆已於 `2026-11-16T14:27:09Z` 結止，僅供歷史留言回放配對，**新題不得再填這兩個指派名**（否則 `pending-rulings.js` 會列為疑似並維持還沒回）。
- **屬 `owner-only` 的題（標 `裁示指派：owner-only`）或未設一般代裁時，直接問 William**（桌面 session 雖有直接對話管道——2026-09-10 他講的——但留痕仍必須照下面貼到該 PR：開工時印「問了還沒回」的工具掃的是 PR 留言、看不到桌面上的對話；`owner-delegated` 與一般技術、程序待裁則依上方路由問當時有效代裁者並貼留痕）。
- 問法＝RULES I1；沒有時限＝RULES I2（本專案的落點：William 2026-09-10 裁，原話逐字「a＝拿掉時限，問了就等我」，落點＝https://github.com/teacherjung/personal-finance-webapp/pull/595#issuecomment-5617637892）。
- **留痕＝照 `templates/ruling-record.md`**（貼在哪、不編輯、一題一則、原話行、網址位置、撤回條件、「他的話比我的撤回大」、待裁未結不得合併——全在範本與 RULES I1〜I3、A5，這裡不抄）。本專案的值只有三個：①**轉述者＝實際轉述的那一方**（Claude 實作的支由 Claude 轉述；Codex 實作的支由 Codex 自己問、自己貼、如實署名；Gemini 實作的支由 Gemini 如實署名）；②「❓ 網址寫在開頭那一段」的本專案落點＝William 2026-09-07 裁「a」，原話逐字「a」，落點＝https://github.com/teacherjung/personal-finance-webapp/pull/579#issuecomment-5570875993 （範本的「開頭那一段」就是它的操作化）；③七段的「要你裁示的」依當時有效指派詢問裁示者，`owner-only` 的題（標 `裁示指派：owner-only`）問 William，並附 ❓ 的網址；`owner-delegated` 的題照 Fable 的建議做完之後，在回報告訴本人並附 ⚖️ 的網址。⚠️ 切換紀錄（2026-09-17，搬家第 6 步）：舊制的 `⏳ 逾時暫定` 留言（2026-09-10 前）套件工具不認、也不再有新的；#577 那兩題的舊 ⚖️ 裁示（https://github.com/teacherjung/personal-finance-webapp/pull/578#issuecomment-5560007140 、https://github.com/teacherjung/personal-finance-webapp/pull/577#issuecomment-5560008679 ）形狀不合範本、套件工具會把那兩題列成還沒回，已照搬家第 12 題 d 重貼成一題一則的範本形狀（https://github.com/teacherjung/personal-finance-webapp/pull/577#issuecomment-5714673951 、https://github.com/teacherjung/personal-finance-webapp/pull/577#issuecomment-5714674364 ），套件讀法不放寬。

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

**角色分工（本專案的值；角色責任＝RULES A1〜A5；實際實作／複審／掃描人選一律依下方「本次分工更新」最新本人指派與該 PR 協作欄位為準；`settings.json` 的 `defaultDivision`〔`Claude`／`Codex`；2026-12-17 Grok 退役時從 `Codex`／`Grok` 改過來，實作那一格是照近期實際分工填的、不是本人原話〕只作預設參考值，不覆蓋最新本人指派）**：

| 角色 | 主要責任 | 不負責 |
|---|---|---|
| William | 產品決定、需求優先序、畫面驗收、合併前的兩種例外（叫停、改到禁區清單的 PR 點頭，RULES A5）；**審查回饋的例外**（清單刻意不複述在這裡——見「審查回饋處置」） | 不需判斷程式實作細節；**一般的審查回饋修不修不必問他**（2026-08-14 起由**實作者**判斷；⚠️ 2026-09-10 對稱化前這裡寫死 Claude） |
| Grok | **已退役**（座位 2026-12-16 起、教學線三職 2026-12-17 起；原話見「本次分工更新」）：正式複審、掃描、教學線三職都停，三職沒有人接。程式線原本的**唯讀顧問（個案）**本人兩句話沒有點名；它本來就要本人個案指定才用，沒有本人新的指定就不送任何材料給 Grok。退役前的接法與界線見下方「Grok（本專案）」 | 一切工作；要讓它回來承接任何工作，照「Grok（本專案）」最後一條先補角色與邊界、本人拍板 |
| Gemini | #730 依本人單輪授權做正式複審；2026-11-14 Codex 額度用盡期間依本人指示承接套件同步與清理實作（見下方「本次分工更新」）；原生複審與條件式掃描接法見下方專節 | 不讀真實資料或憑證；未經本人指定不做產品實作、提交或合併；歷史 GN 接線不因本輪恢復 |
| Antigravity | 複審後掃：2026-12-07 起擔任 Claude 實作支的掃描，2026-12-09 本人指示起是預設掃描者，經 `--agy-exec` 隔離箱執行；接法與守不到的範圍見下方「Antigravity 掃描（本專案）」 | 正式複審、實作、提交與合併；不讀真實資料或憑證（隔離箱裡只有隔離 git 複本與提示檔；箱內那份登入複本靠 agy 權限規則擋，見專節） |
| 工讀生×2（教學線，人類；2026-08-17 入列） | 教學影片的**製作與營運**：詞彙短片量產線（圖卡／配音合成／剪輯／品檢／YouTube 上架／頻道數據）＋EPxx 正片線的剪輯與上架＋生產看板（Notion 財金詞彙庫）維護（完整邊界與治理＝教學影片 repo（`../teaching-videos/`，GitHub `teacherjung/teaching-videos`） 的 `AGENTS.md`「治理」節，此處不重抄——**該線 2026-08-25 已分家獨立，規矩層不在本 repo**） | 一切程式實作、正式複審與合併；**不進 repo、無 GitHub 權限**（**與本 repo 的接點一律經 `docs/learning-hub-contract.md`**——它涵蓋 EPxx 與詞彙短片兩條產線，不只詞彙牆 metadata；2026-08-25 分家後這句原本仍寫舊的窄射程，`Grok 掃 #3` 抓到）；不接觸真實財務資料（`data/store.db`）與券商帳號憑證；語音合成與分身生成有閘（判準全文＝該檔「治理」節，**此處刻意不重抄**——重抄過一次就漂成較鬆的一份，`Codex #487 r2 High②`）；分身素材僅 EPxx |
| CI | 型別、格式、考題的自動守門 | 不判斷產品是否好用、金額口徑是否符合使用者的意思 |

- **掃描發射者與轉正式**（RULES A1、G1〜G4）：`settings.json` 的 `scanner` 依本人 2026-12-09 指示登記 `Antigravity`（Antigravity CLI `agy`，`gemini-4-neon-xhigh`／`xhigh`，經 `node tools/review-launch.js --agy-exec` 隔離箱），由實作者或發審者在當版第一次有效正式通過後經官方 `tools/review-launch.js --scan` 啟動，依 G3 對帳後轉正式；無法啟動時依 G3、G4 留真實未執行原因，不以歷史網頁或 GN 提供者代跑。注意：掃描者不得同時是該支實作者或複審者（G1）。`--scanner Claude` 起的是 Claude 列的 `scanCommand`（官方 Claude Code CLI `claude -p`，本人 2026-11-29 指示登記，經 `--permission-mode dontAsk`、`--setting-sources user,project` 與唯讀白名單／禁寫黑名單限制）；用它掃時，若該支有 `Claude` 參與實作或複審，依 G1 須改派未參與該支之第三方或依 G3 如實記錄未執行。接法見「Antigravity 掃描（本專案）」。若需依 2026-10-20 條件式授權改走 Gemini 原生掃描，因 `scripts/gemini-scan-native.js` 會核對 `scanner.participant === 'Gemini'`，須先更新 `settings.scanner` 登記（換掃描者之後，Antigravity 仍可用 `--scanner Antigravity` 指名：它那一列自己有一份 `scanCommand`）。

### 回報（RULES J1、J2、J5）

- **套件的共通規定（2026-10-10 整批同步起；2026-10-11 第二支把本節跟它們重複的原文改成指路）**：七段版面與發出前的核對＝RULES J1 與 `templates/progress-report.md`；回報用白話＝RULES J2；進度摘要＝RULES J5；放哪、已結束的留幾天＝`settings.json` 位置表 J5 那一列。本節下面只留套件沒寫到的（本專案多加的、檔名為什麼用英文與 E6 的射程、決定的落點 `PROJECT.md`、各條的出處與沿革）；跟它們不一致的，以它們為準。
- **第八行「進度摘要」**（William 2026-09-21 裁；**同日稍早那條「語音回報檔」由他當場取消、由這一條取代**——他要改用 Codex 的語音功能唸，不要 Claude 自己做音檔）：規定本身＝RULES J1 與 J5「回報最後一行」那一點，這裡不複述。沿革：他當時裁的是**只在本專案、不進套件**；2026-10-05 他另裁改放進套件（套件 #39 留言 5995755141、落點套件 #41）。回報時那一格寫「已更新（時間）」原本是實作者的操作化（當時他沒有裁那一格要寫什麼）；2026-10-06 他答要不要附摘要連結時說「不附，且不要顯示年跟地點，單純月日時間就可以了」（AGENTS.md 常設指示「回報最後一行」；現行寫法＝J5）。
- **那份摘要檔放哪、叫什麼＝實作者選的**（09-21 當時他沒有裁位置；現況見 `settings.json` 位置表 J5 那一列）：**本專案主目錄的上一層**（跟倉庫同層、**不在本專案的倉庫裡**），檔名 `progress-summary.md`。⚠️ **檔名用英文**＝照 **RULES E6**（原文：「檔名只用英文字母、數字、半形符號。」）；2026-09-22 裁示者也指出了這件事（**實作者轉述，沒有原話也沒有留痕**）。⚠️ 射程只講得到這裡：**守 E6 的那支考題**（`test/doc-naming.test.js`）掃的是 `git ls-files`，**掃不到**這份倉庫外的檔——所以這一條在這裡**靠自覺、不是機器抓得到的**。⚠️ **E6 本身沒有「只管被追蹤路徑」的限定**，不要把考題的射程讀成規則的射程（#632 r3：掃描器這樣講，實作者照收，結果把一條真的規則寫成不適用——**已更正**）。至於「它在倉庫外所以可以中文」，那是**實作者自開的例外、沒有問過他**。理由（不放進本專案倉庫）：放進來會讓每次更新都污染變更紀錄，還得動 `.gitignore` 與它的登記考題。⚠️ **刻意不寫絕對路徑**——公開倉庫不寫機器路徑（2026-09-21 為這件事退過一輪）；要用的人在對話裡問。
- **他當場裁的三件**（出處；規定本身現在照 RULES J5 的「更新」「寫什麼」「清什麼」三點與 `settings.json` 位置表 J5 那一列，這裡不複述）：①每次回報時同時更新，把回報項目與日期時間記清楚 ②只留最近七天 ③七天只刪「已經結束」的——還沒完成的工作、卡住的問題、等他裁示的事，一直留到處理完，不受七天限制。⚠️ ①的記法與②的天數後來被他改掉（2026-10-07：J5「寫什麼」的新形狀；天數見設定 J5 那一列）。
- **他轉述 Codex 的建議、並要求照做的四件**——⚠️ **效力跟他自己裁的一樣**（他說了要照做，就是要照做）；標出來源只是為了**不要把 Codex 的判斷算到他頭上**，不是說這四件比較軟。四件現在都在 RULES J5，這裡不複述：④目前全貌＝「寫什麼」那一點的全貌 ⑤完成程度與下一步＝八欄的「到哪一步」「現在誰在動」「下一步是」；⑤裡 J5 沒逐字寫的那半句照留（也是他要求照做的）：不可以只寫「等待中」卻不說在等誰 ⑥最後確認時間與證據位置＝八欄的「時間」「證據」；沿革：證據原本可以放在摘要自己的「程序附件」區，2026-10-09 起附件另放一份檔（`settings.json` 位置表 J5 那一列） ⑦更新時機＝J5「更新」那一點（原本四種，現在更多，不是只有回報時）。
- ⚠️ **結案時要把「決定」搬去永久紀錄**（2026-09-22 的一次對話提問帶出來的漏洞——**起因是實作者轉述，沒有原話、沒有留痕**；原本這裡寫的落點與理由是**實作者的操作化**，不是裁示者定的）：2026-10-11 起規定本身照 RULES J5「清什麼」那一點（落點照 I3、K6；K6 的指示檔＝AGENTS.md 常設指示），這裡不複述；下面只留本專案另外的落點與理由（仍是實作者的操作化）。本專案另外的落點：不是常設指示、但「以後別重議」的專案決定，另外寫進 `PROJECT.md` 的「重要決定（已拍板，勿重議）」（提交訊息只能是多一處，不取代 I3 的留痕）。理由：結案的那一則會縮成一行、超過保留天數（`settings.json` 位置表 J5 那一列）就刪掉——只寫在摘要裡的決定之後就不在摘要上（只剩本機小倉庫的歷史，下一個人不會去翻），會被當新問題再問一次。⚠️ **兩者不互相取代**：摘要記的是會過期的進行式，`PROJECT.md` 那一節記的是**不該過期的決定**。（`PROJECT.md` 自己的整體定位見它開頭那幾句，**本條不改寫它**。）
- **回報者的核對責任**（同一次轉述、他要求寫進來；起初寫成「Codex 的責任」，#659 起改成回報者）：規定本身＝RULES J5 最後一點，這裡不複述。
- **摘要怎麼寫**＝RULES J5 與摘要檔頭「怎麼寫」那一段（含「每則白話、不放網址與版本碼（放附件）」那一點），這裡不另寫；唸給他聽的白話化在回報那一層（RULES J2；J2 管回報、不管摘要的欄位，摘要的「動哪些檔」照 J5 寫）（2026-10-11 Fable 代裁：原本這裡「寫成給人唸的散文」那句是實作者的操作化，已被 2026-10-07 的新形狀取代，拿掉）。已結束的清理照 RULES J5「清什麼」與 `settings.json` 位置表 J5 那一列（現在 30 天），由更新者寫的時候順手清——**Claude 沒有為它做任何排程或背景程式，本倉庫裡也沒有**（⚠️ 射程只到這裡：倉庫外、這台機器上有沒有別人裝的東西，**沒有查過**）。
- ⚠️ **誠實劃界**：那份檔不在本專案的倉庫裡（在哪＝`settings.json` 位置表 J5 那一列），**本倉庫的考題、閘與 PR 的 diff 都看不到它**；哪些有檢查工具列出、哪些靠自覺，照 RULES J5 的標籤，這裡不複述。⚠️ 這不等於「不可能有人看」——**人把那份檔打開就讀得到**；但**本專案的審查流程看的是 PR 的 diff，所以走那條流程看不到它**。
- **七段的版面細節**（他 2026-08-29 立、09-01 拍板全 session 適用、09-04 親自定稿；2026-09-22 照 RULES K1 從 `CLAUDE.md` 搬來；2026-09-28 隨套件第二輪 J1 從六段改成七段；2026-10-11 第二支起改成指路）：標籤框法、順序、空行與其餘版面和發出前的核對＝RULES J1 與 `templates/progress-report.md`（標籤 2026-10-06 起照 AGENTS.md 常設指示「回報標籤」改成【】、取代原本的粗體；「審查點與裁示問題各用一行清單」2026-10-06 起照常設指示「回報用清單」可以有子項目），這裡不複述。範本「附件連結發出前先查」那一點的由來（案例簿不同步）：⚠️ 附件那一段的每個網址**發出去之前先查一次**，不憑印象寫編號——2026-09-21 踩過，給了他一個編出來的留言編號。「其餘細節他問才講」那一點，他的原話：「我看不懂 or 你回報的內容太多了看不完」「盡量減少給我閱讀上的負擔」。
- **第七段的標籤**（他 2026-09-27 晚上的原話：「程序的附件：回報的時候，這幾個字應該也要粗體」；2026-09-28 起那個標籤照 RULES J1 叫「附件」）：2026-10-06 起跟其餘六個一樣照範本「用【】框起來」、不加粗體，這句原話只留作出處。
- ⚠️ 空段寫「沒有」**不在**本節，它是 RULES J1 本身的規定。

### 複審模型

- **次強模型的用途**：`settings.json` 的 `reviewers.second` 供發審者依 RULES F11 選用；送審產生器只代入 `strongest`，不是 CLI 自動 fallback。

- **2026-10-15 UTC 本人更新**：「目前Opus用量也用完了，複審能不能先暫時改成Grok」。[本人留痕](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6185994165)。操作化：沿用理財專案範圍，正式複審暫改 Grok；模型與角色接法須符合本節的隔離界線及專案設定。這段暫時安排取代下列 Opus 優先與耗盡改 Fable 的沿革，不更改套件的常設模型；本人另答「同意，本次套件前置修正也用 Grok（建議）」的單次範圍，見[本人留痕](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6187163947)。
- **沿革（2026-10-13 UTC）**：「複審幫我改用Opus模型」（[本人留痕](https://github.com/teacherjung/personal-finance-webapp/pull/679#issuecomment-6137507759)）；本人另選「只改理財專案（沿用目前範圍）」及「照既有程序改用 Fable，並回報」。

### 本次分工更新

- **Grok 全面退役｜2026-12-16〜17 UTC**：本人在對話中說「不要Grok這個座位了」（2026-12-16，Claude 轉述；[套件留痕](https://github.com/teacherjung/ai-collab-kit/pull/157#issuecomment-7777568415)），隔天又說「Grok 在教學影片那邊還有三個職務也全部停掉」（2026-12-17，Claude 轉述；[留痕](⟦OWNER⟧)）。操作化（本支 ⟦PR⟧ 隨套件同步一起做；落地方式照 Fable 兩則裁示：[理財的 Grok 退到多深](⟦Q1⟧)、[三職停掉後誰接](⟦Q2⟧)）：① 不派 Grok 任何工作：正式複審、掃描、教學線三職都停；程式線的唯讀顧問（個案）本人沒有點名，沒有他新的指定就不送任何材料給 Grok。② `settings.json` 拿掉 reviewers 的 Grok 那一列；`defaultDivision` 兩格一起改成 Claude 實作、Codex 複審（複審是本人 11/29 的話；實作那一格是照近期實際分工填的、不是本人原話；實際人選照舊依本節最新指派與該支協作欄位）；participants 與 sources 的 Grok 留著只為認歷史留言的 Grok 身分（舊的 Grok「阻擋」閘還要認得）；套件的送審產生器指名 Grok 一律拒。③ 本專案的 Grok 腳本與考題留作 Gemini 那一族的相依：不刪、不搬、不改名、不擴充（FIN-127）。④ 教學線三職停掉之後先空著，要不要補、誰補由本人決定；教學影片 repo 那邊的規則書與範本這次不改（FIN-128）。現況見「Grok（本專案）」。
- **送審、掃描、體檢工具的停損線｜2026-12-16 UTC**：本人在協作套件設停損線（[留痕](https://github.com/teacherjung/ai-collab-kit/pull/157#issuecomment-7777567554)，試行到 2027-02-11）：送審產生器、開工體檢、隔離箱、它們的考題與座位設定這一族，試行期間不主動擴充，另開修補只收那一節列的三種，其餘記待辦。這一族是共用檔，定案全文在協作套件 README「送審、掃描、體檢工具的停損線」那一節，本專案不另抄；本專案要動它們一樣照 D5 先在套件改。2026-12-17 起掃描只用凍結的 agy 副本（本人在套件選「凍結副本」，[套件 #159](https://github.com/teacherjung/ai-collab-kit/pull/159)），做法見「Antigravity 掃描（本專案）」。
- **掃描不用 Gemini、照舊 Antigravity｜2026-12-14 UTC**：本人在對話中說「如果你說的 Gemini 是要用 API，那就先不要用。」「Gemini要加值，所以不要用，就用Antigravity的Gemini 4 Neon模型的Extra推理能力。」（對話原話，Claude 轉述；起因是 Claude 回報 #773 的 Gemini 實跑被預付額度擋下）。操作化：① 掃描者照舊 `Antigravity`，`settings.json` 不改：`scanner` 登記的 `gemini-4-neon-xhigh`／`xhigh`，是 agy 1.5.29 模型清單裡 Gemini 4 Neon 最高的一檔（清單分 Low、Medium、High、XHigh），沿用 12/07「Neon Extra」那次的解讀。② `Gemini` CLI 那條不再發射，也不請本人加值：12/13 在 #773 實跑時請求被回 402，錯誤訊息指向 AI Studio 的預付額度。Gemini 列與 #773 重釘的來源檔留著不刪（本人說「先不要用」）；那一列的 `launch` 本來就寫「僅在本人另行指定的 PR 使用」。③ 待辦 FIN-064、FIN-095 移到「停線、封存或其他擁有線」，本人另有明確指示才恢復。
- **掃描全部改用 Antigravity、先做隔離箱｜2026-12-09 UTC**：本人在對話中說「掃描現在能不能都改成用 antigravity的gemini 的neon 最高推理程度進行掃描」（對話原話，Claude 轉述）；同日在套件 #141 選 a：先替 agy 做一個像 Grok 那樣的隔離箱，才把預設掃描交給它（[⚖️ 7554390476](https://github.com/teacherjung/ai-collab-kit/pull/141#issuecomment-7554390476)），晚上再選 a：給箱子一份專用登入（[⚖️ 7557009198](https://github.com/teacherjung/ai-collab-kit/pull/141#issuecomment-7557009198)）。操作化：套件 #141 合併（`1ef27f3`）後整批同步回本專案，`settings.json` 的預設 `scanner` 改登記 Antigravity（經 `--agy-exec` 隔離箱），不再依實作者分；Claude CLI 唯讀掃描可帶 `--scanner Claude` 起。箱子做好之前，Claude 實作的支暫改用 Grok 掃（12/10 起 Grok 在箱裡退 1，那幾支照 G3 寫未執行）。接法見下方「Antigravity 掃描（本專案）」。
- **本人保留題拆兩條、三類先問 Fable｜2026-12-08 UTC**：本人在對話中對 [❓](https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7510951691) 選 c：「c 要，而且不等你回：直接照 Fable 的做，做完告訴你。錢與禁區、合併前點頭、要你親眼看的驗收，照舊只問你。」（Claude 轉述，[⚖️ 留痕](https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7521342689)）。操作化：照 `templates/ruling-record.md`「同一路由的範圍若實質改變，另立 id」，`owner-reserved` 結止於 `2026-12-08T15:12:36Z`（那一則建立時間的下一秒：它本身在舊路由下裁、帶舊路由的指派行），同一刻起另立 `owner-only`（只認本人）與 `owner-delegated`（`Fable`，`claude-fable-5-2`／max；路由名照範本不綁人名）；`default` 的用途不動，說明補上那幾類改走哪裡。不及於規矩本身：B5 本人個人狀況要不要公開仍由本人決定（RULES B5 屬絕對邊界、明定由擁有者決定）；「讓檢查變鬆」不及於 B 節絕對邊界與 A2 唯一不變量（這兩點與路由名都是 [#763 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/763#issuecomment-7545022262) 指出的）。不擴大：掃描看到疑似破口（G2）照舊停掃、通報本人。Claude 另守一條：會永久刪掉、救不回來的東西，動手前仍先跟本人確認（Claude 自身的安全規定），確認時附上 Fable 的建議。
- **複審後掃改用 Antigravity｜2026-12-07 UTC**：本人在對話中問「掃描能不能改用antigravity 的gemini Neon Extra來掃描。」，看過選項後選「B 現在改用 Antigravity」（[❓](https://github.com/teacherjung/personal-finance-webapp/pull/755#issuecomment-7473926458)、[⚖️ 留痕](https://github.com/teacherjung/personal-finance-webapp/pull/755#issuecomment-7473929312)）。操作化：Claude 實作的支，複審後掃改由 `Antigravity`（Antigravity CLI `agy`，`gemini-4-neon-xhigh`／`xhigh`）擔任，經官方 `tools/review-launch.js --scan <編號> --scanner Antigravity --run`；`settings.json` 的預設 `scanner`（Claude CLI）不變，Codex 實作的支照舊。接法與守不到的範圍見下方「Antigravity 掃描（本專案）」。
- **Codex 用量耗盡切換 Opus 5.5 最高推理複審｜2026-12-01 UTC**：本人於本工作線對話指示（對話原話，Gemini 轉述，無公開 PR 留言留痕）：「if you run out of codex usage could you switch to opus 5.5 with highest reasoning model.」。操作化：正式複審維持優先使用官方 `Codex` CLI；若 Codex 用量耗盡，直接切換為官方 `Claude Code CLI` 的 `claude-opus-5-5`（`--effort max`）接手正式複審，並依 G1 不重疊原則（若當支已由 Claude 複審則不再由 Claude 兼任掃描，且改任或停掃如實留痕）。
- **常設一般代裁改回 Fable 5.2（最高推理）｜2026-11-30 UTC**：本人裁示：「照 Fable 5.2 做（選 a）」「常設代裁也從 Carbon 改回 Fable 5.2（最高推理）」（[留痕](https://github.com/teacherjung/personal-finance-webapp/pull/752#issuecomment-7284845598)）。操作化：① 依 D5 先赴套件修補 `tools/preflight.js` 並合併（[套件 #137](https://github.com/teacherjung/ai-collab-kit/pull/137)）後，再透過 `kit-lock.js --sync --apply` 整批同步回本專案；② 於 `settings.json` `participants` 登記 `Fable`，並於 `rulingAssignments` 將 `Carbon` `default` 段結止於 `2026-11-30T16:32:54Z`、自同一時刻起啟用 `Fable`（`claude-fable-5-2`／`max`）接任 `default` 一般裁示代理（保留 William 與 Carbon 舊期歷史段且不回溯改配；錢與禁區 B1〜B3、A5 本人點頭、產品／畫面驗收、個資公開、放寬檢查與 G2 疑似破口仍由 William 本人裁定，貼 `❓` 時標頭下一行填 `裁示指派：owner-reserved`）。
- **恢復官方 Codex CLI 複審與 Claude CLI 掃描｜2026-11-29〜30 UTC**：本人：「我現在Claude跟Codex都訂閱了，你能不能用Codex CLI複審、ClaudeCLI掃描。都用最高模型、最高推理」（[留痕](https://github.com/teacherjung/personal-finance-webapp/pull/752#issuecomment-7257511571)），並於 2026-11-30 裁示「選項 a（建議預設）」（[留痕](https://github.com/teacherjung/personal-finance-webapp/pull/752#issuecomment-7281665841)）從 #752 移除未啟用之備用 `agy` 沙盒腳本與相關安全文件補註。操作化：① `Codex` 正式複審由官方 `codex CLI`（`codex-cli 0.163.0`，ChatGPT 登入）啟動，實測 6.2 預覽模型對 ChatGPT 帳號回 `400 model_not_found`，目前最高可用模型與次一檔、最高非自動推理 `max`（`ultra` 為自動派助手模式，依 F11 不啟用）登記於 `settings.json`（由 `PROJECT-SETTINGS.md` 產出），命令以 `-o {outFile}` 寫出最終結論並保留既有本機錢攔截器固定複本；② `Claude` 複審與 `scanner` 復原為官方 `Claude Code CLI`（`2.1.300 (Claude Code)`，`claude -p`，模型與 `max` 推理同登記於 `settings.json`），掃描模式以 `--permission-mode dontAsk`、`--setting-sources user,project` 與唯讀白名單／禁寫黑名單限制並由外層 `--scan-post` 代貼；③ 既有真實資料、憑證與錢的邊界保持不變。
- **Carbon High 一般代裁歷史段（已於 2026-11-30 UTC 結止改回 Fable 5.2）｜2026-11-16 UTC**：本人先於對話指示「全部裁示都交由Carbon High判斷。」（對話原話，Gemini 轉述，無單獨公開留言），其後於公開留痕選定「選項 a（建議預設）：把『一般裁示交由 Carbon High 判斷（錢與禁區及本人保留決定除外）』寫進常設指示」（[留痕一](https://github.com/teacherjung/personal-finance-webapp/pull/752#issuecomment-6919205441)、[留痕二](https://github.com/teacherjung/personal-finance-webapp/pull/752#issuecomment-6919206199)）。操作化：一般需裁示事項曾於 `2026-11-16T14:27:09Z` 至 `2026-11-30T16:32:54Z` 委由獨立 `Carbon`（`Carbon High`，`gemini-4-carbon-high`）判斷並依 I3 留痕，歷史段與 `participants` 登記皆完整保留；錢與禁區（B1〜B3、A5 第三種）、產品／畫面驗收、個資公開與 G2 疑似破口等本人保留決定維持由 William 本人裁定；當日原定之無訂閱過渡期 `agy` 沙盒方案隨 2026-11-29 官方訂閱恢復與 2026-11-30 裁示 [7281665841](https://github.com/teacherjung/personal-finance-webapp/pull/752#issuecomment-7281665841) 停止納入本倉。
- **套件同步與清理推進｜2026-11-14 UTC**：本人：「能不能全部請你推進，審查請你用別的Session幫你，掃描還是交給Grok。」（[套件 #136 留痕](https://github.com/teacherjung/ai-collab-kit/pull/136#issuecomment-6878641993)）。操作化：Codex 額度用盡期間之套件同步與清理任務由 Gemini 實作、獨立 CLI 場次審查、原暫由 Grok 掃描（其後的複審與掃描人選依上方較新日期的本人指示）；`settings.json` 的 `defaultDivision` 保留既有 `Codex`／`Grok` 值僅供常規預設參考（`tools/preflight.js` 座位總覽仍會印出該預設值；實務選角一律以上方最新日期之本人指派與該 PR 協作欄位為準，不因保留預設值而覆蓋最新本人指派），既有沙盒、真實資料、憑證與錢的邊界保持不變。
- **歷史分工沿革｜2026-10-18 UTC**：本人先說「Gemini 尚未登記前仍然交給Grok複審，掃描跳過。等Gemini確定登記複審啟用，在開始使用Grok掃描。」（[原話留痕](https://github.com/teacherjung/personal-finance-webapp/pull/705#issuecomment-6249011463)），其後在Gemini排障線更新：「算了，這條線結束掉。目前就Codex實作Grok複審就好」（[更新留痕](https://github.com/teacherjung/personal-finance-webapp/pull/702#issuecomment-6249335559)）。操作化：當時採 Codex 實作、Grok 正式複審並跳過掃描，停止舊 Gemini 工作線（其後的複審與掃描人選依上方較新日期的本人指示）；既有沙盒、真實資料及憑證界線保持。
- **驗收推薦代選｜2026-10-18 UTC**：本人說「需要我驗收的：全部都幫我選推薦的選項，並繼續工作不要停下來問我。」（[原話留痕](https://github.com/teacherjung/personal-finance-webapp/pull/705#issuecomment-6248889808)）。操作化：產品推薦依此代選並留痕；工具可完成的驗證照程序執行，代選與自動操作不得寫成本人已實看或H6本人驗收通過。與此同則較早的Gemini複審安排，角色部分由上一條更新取代。

本人同日再要求：「請把相關共同規則與設定也統一成 Codex 實作、Grok 複審，避免其他 Session 之後又照舊設定啟用 Gemini。」（[原話與技術核對](https://github.com/teacherjung/personal-finance-webapp/pull/707#issuecomment-6249555794)）。〔路標〕上述 2026-10-18 原話留作歷史紀錄與 `settings.json` `defaultDivision` 保留預設值之由來；實際現行分工一律以上列最新日期之本人指派與該 PR 協作欄位為準（`settings.json` `reviewers`／`scanner` 負責提供各座位啟動設定），AGENTS.md 的 C9、C7 等歷史 Claude／Codex 角色名稱不覆蓋最新指派，正式程序仍適用。

舊指示原話（僅留沿革；角色與掃描由上列本人更新取代，隔離界線保持）：

- **C42｜2026-10-03 UTC 更新**：「掃描啟用」。〔本次操作化〕啟用掃描前試探、掃描後比對；裁示留痕：https://github.com/teacherjung/personal-finance-webapp/pull/659#issuecomment-5971978555 。取代 2026-10-03 UTC 的原話「等等，我反悔了，先不啟用」。
- **本次分工與隔離｜2026-10-15 UTC**：「本人在旁支已決定：Codex 繼續實作，正式複審暫用 Grok，掃描者改用 Gemini。保留現有沙盒的隔離保護，補上 Gemini 所需接線，驗證成功後再啟用；不取消沙盒、不放寬真實資料與憑證的界線。請依此留痕並安排施工，留意既有分工衝突。」[本人留痕](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6188273106)。
- **從 AGENTS.md 常設指示搬來的留痕連結與沿革（FIN-071：共同入口有 28,000 位元組上限）**：PR 上限（2026-10-12）[6126118007](https://github.com/teacherjung/personal-finance-webapp/pull/679#issuecomment-6126118007)；C2 的〔補註〕[6041922283](https://github.com/teacherjung/personal-finance-webapp/pull/670#issuecomment-6041922283)；雲端暫停（2026-10-07）[6031880941](https://github.com/teacherjung/personal-finance-webapp/pull/668#issuecomment-6031880941)；套件檔無例外（2026-10-15）施工順序選「A（建議）」[6177110512](https://github.com/teacherjung/ai-collab-kit/pull/106#issuecomment-6177110512)；C28（2026-10-03）改寫取代的是 8/10 的「未來審查的時候，請都用Claude Fable 5 Ultracode。」。已結止、原話逐字留在本附則的兩則也從 AGENTS.md 搬走：2026-11-16「全部裁示都交由Carbon High判斷。」（2026-11-30 改回 Fable，見本節「Carbon High 一般代裁歷史段」）、2026-10-21「本輪正式複審改用 Gemini（建議）」（限 #730，見「Gemini 原生單輪複審」）。2026-12-17 為了放進 12/16、12/17 兩則 Grok 退役指示，再搬走一則：2026-10-15「目前Opus用量也用完了，複審能不能先暫時改成Grok」（Grok 2026-12-16 起退役，這則已結止；原話逐字留在「複審模型」節）。

### Gemini 條件式原生掃描

- **條件式授權（2026-10-20 UTC）**：本人「Grok掃描用量快用完了，用完之後請嘗試用Gemini掃描。」「請用最簡單的方式啟動CLI掃描，就像啟用Claude一樣，不要用太嚴格的限制導致沒有辦法掃描。」[總目標原話](https://github.com/teacherjung/personal-finance-webapp/pull/728#issuecomment-6297608626)、[CLI 補充](https://github.com/teacherjung/personal-finance-webapp/pull/728#issuecomment-6297698527)。該條當時更新前述停止安排中的掃描部分（後續 2026-11-14 曾改登記 `Grok` 掃描、2026-11-29 曾改登記官方 `Claude` CLI，現行登記見上方「掃描發射者與轉正式」；`reviewers` 的 `Gemini` 列保留 `scanCommand` 樣板，Gemini 正式複審仍只限本人另行指定的 PR）；若日後需依條件式授權切換本入口，因 `scripts/gemini-scan-native.js` 會核對 `scanner.participant === 'Gemini'`，須先更新 `settings.scanner` 登記（換掃描者之後，Antigravity 仍可用 `--scanner Antigravity` 指名：它那一列自己有一份 `scanCommand`）。是否已達額度條件由發射者依實際紀錄核對，登記本身不證明已掃。
- 原生入口與驗證邊界見[施工計畫](gemini-native-scan-plan.md)。只依官方 `tools/review-launch.js --scan` 產生的本輪指令起 `scripts/gemini-scan-native.js`，並由 `--scan-post`、`--scan-close` 代貼與收樹；須先有當版第一次有效複審通過，掃描者與實作者、複審者分離。上游前言修復 [套件 #121](https://github.com/teacherjung/ai-collab-kit/pull/121) 與[理財同步 #731](https://github.com/teacherjung/personal-finance-webapp/pull/731)已合併，不表示後續每場掃描已完成。提示的「相依」那一格（送審產生器開樹後寫的，掃描紀錄沒存）只核整行是不是產生器寫得出來的句子，不核是不是這一輪寫的那一句（[#766 Fable 代裁](https://github.com/teacherjung/personal-finance-webapp/pull/766#issuecomment-7669882731)、待辦 FIN-090）；其餘各格照紀錄重填、整份逐字比。
- scan 固定四個讀檔搜尋工具；不載 Shell、replace 或 write_file，真 Config 與請求 registry 按用途核對。外層從固定提交的原始 blob 提供變更檔案完整前後文，文字不經 attributes／textconv／外部 diff；非文字檔另列未掃，材料超限拒絕。官方提示保留，資料附後並經 stdin 輸入；模型沒有跑 git 或考題。讀檔搜尋不是檔案系統沙箱，仍靠角色提示及有限完整性核對守範圍。
- review 與 scan 共用分階段執行、原件保存與清理，官方紀錄、完整回覆解析及人工核收分開。目的、紀錄、設定、提示、材料及旁錄綁定；五份 CLI 來源釘值只取 reviewers 的 Gemini 登記，不複製另一份。完整原生 response 必須從本輪掃描標頭起首且可公開，否則保留原件並拒絕代貼；不刪前言或挑後面的範例標頭。
- 成功收件只代表結構對帳，發現須逐項核實並依 G1 對帳；不要求掃描代跑十九項正式複審。CLI、格式、來源或清理失敗保留真終態與獨立查核，不盲重送；普通未執行依 G3 記錄，疑似破口依 G2。舊 GN 事件協議、私人上下文與完整執行映像的未驗界線不因本入口而結清。

### Gemini 原生單輪複審

- **本人單輪授權（2026-10-21 UTC）**：「本輪正式複審改用 Gemini（建議）」（[原話](https://github.com/teacherjung/personal-finance-webapp/pull/730#issuecomment-6308077455)）；限 #730，預設分工仍為 Codex／Grok。依 [Sol 技術裁示](https://github.com/teacherjung/personal-finance-webapp/pull/730#issuecomment-6308173885)，本輪例外更新下方舊停止文字，不復活 GN 事件協議，也不把靜態掃描當正式複審或後掃。
- 用官方 `tools/review-launch.js` 的 `--reviewer Gemini` 備同版 detached 審查樹／突變副本、掛相依捷徑，再執行產生器依 reviewers 印出的 `scripts/gemini-review.js` 指令。F3 提示不加料；設定的模型與 HIGH 必須傳入原生 workspace 設定並解析生效。來源為 Gemini CLI；主審只採本次登記模型，不自動退檔。依 [Sol 角色裁示](https://github.com/teacherjung/personal-finance-webapp/pull/730#issuecomment-6309971066)，固定主模型須有成功的 main 請求；原生循環偵測另記 utility_loop_detector，只容納固定主模型或已核 gemini-3-flash-preview。其他模型承擔 main、未知模型／角色、缺角色、壞計數或角色與模型 API 計數對不上即拒收；主審與原生輔助觀測分列收據，完整原生 JSON 留私有。輔助角色不代表另一位複審者或助手，也不證明審查內容已完成。
- 實作者可在原先沒有 .gemini 的審查樹準備本輪 .gemini/settings.json；獨立列為 runtime，不當受審 commit 來源。先核來源／HEAD／乾淨狀態，前後核來源及 runtime 雜湊；只移除本輪實建且未變的設定，空目錄才移除，未知產物不廣刪。不改 ignore、system 或 admin，不覆寫私人設定。正式工具可讀來源、跑考題及改突變副本；MCP 使用非命中排他名單，-e none、hooks／skills／agents／自動記憶停用。
- 依[本人修復指示](https://github.com/teacherjung/personal-finance-webapp/pull/730#issuecomment-6312741329)與[Sol 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/730#issuecomment-6313026036)，取消強制 trusted 後手造 Config 的等價宣稱。`settings.json` 的 Gemini `nativeSources` 釘已核公開來源；本輪子程序載入前設信任，樹外 `--import` 觀測真 Config、正式工具與主請求模型／HIGH，工具和 Shell 終態另存私有證據。缺觀測或來源變動拒收。格式合格後仍待發審者逐項核收，不把程序零、工具 success、還原檔案冒充正式完成或還原重跑綠。有限觀測、輸出上限、驗證與恢復條件見[修復計畫](gemini-review-repair-plan.md)。
- 原生 core 使用實際工具名，兼有排他工具表與免確認授權；其放行優先於本場 policy，不能把 policy 的 Shell 字首列當排他限制。Shell 內考題仍可跑任意程式。審查樹唯讀、禁止讀真資料／憑證及突變只在副本靠提示與前後有限核對，不是 OS 隔離，不證明中途未改回。CLI 自行處理既有登入，內部仍可能讀擴充資料；不把認證或私人記憶放進模型材料。不得建立／修改／送出交易、移動資金、提交、安裝套件、轉正式或合併。
- 公開平台材料由 reviewer 的唯讀查詢取得。若貼文工具未放行，依固定範本把完整結論留在最後回覆並寫未貼，由 Codex 逐字代貼。公開結論用 repo 相對路徑，不包含本機路徑、憑證或 session 包裝；完整 response 若不宜公開就保留拒收，不改正文。
- 原生 stdout／stderr 與退出碼保留私有，完整 JSON.response 不裁前言、不挑範例標頭；格式／角色／版本與模型皆核對後才輸出待貼全文。原生程序零不等於通過，仍須當版 F7、F6 對帳、後掃紀錄、合併與驗收。審完按官方程序收樹。

### Gemini 接線沿革（停止史；新條件式掃描與單輪例外見上）

- 2026-10-18 停止原生與網頁舊方案；[原生準備計畫](gemini-native-formal-plan.md)與[網頁接線計畫](gemini-browser-formal-plan.md)只供追溯，不是施工、資格試跑或啟用授權。#702 已關閉未合併，不移植或追認其未合併成果。
- 舊固定 provider、launcher、CUA loader、部署與資格／隔離收據均不能作為繼續執行依據。不得換舊工作樹、資格用途、原生 CLI 或等待容量解決後自動續跑；恢復須有本人新的明確指示；原生掃描的新授權與限定接法依上節，舊網頁與 GN 方案不據此恢復。
- 現行來源的正式網頁 scan 入口會核 scanner 登記，原生正式入口仍拒絕啟動；這不是全域關閉開關。舊固定副本讀取其自身設定，資格模式亦不由這項登記拒絕，因此協作者必須遵守上述授權撤銷，不能把歷史通過當成現行許可。
- 保留來源、舊失敗與合成證據供稽核；不刪帳號、登入或憑證，不改全域權限。套件借用線亦不得依本專案舊 Gemini 入口續跑；需要變更其專案自有設定時由該線處理，沒有掃描者依 G3 記未執行。

### Antigravity 掃描（本專案）

- **範圍**：只做複審後掃。本人 2026-12-07 指示 Claude 實作的支改用 Antigravity，2026-12-09 指示掃描全部改用它（見「本次分工更新」），所以它是 `settings.json` 的預設 `scanner`：`scanner.command` 經 `node tools/review-launch.js --agy-exec` 隔離箱執行。reviewers 的 `Antigravity` 列另有一份 `scanCommand`，要跟 `scanner.command` 逐字相同（不同時設定檢查報問題），換預設掃描者之後仍可用 `--scanner Antigravity` 指名它；這一列另登記模型、來源字串與擋得住、守不到的範圍；複審指令刻意留「未設定」：`--reviewer Antigravity` 在開任何樹、問平台之前就退 2，開工體檢只查掃描那一份指令。本人說的「Neon Extra」對應模型清單（`AGY_CLI_DISABLE_AUTO_UPDATE=1 agy models`）裡 Neon 的最高推理檔 `gemini-4-neon-xhigh`（清單沒有叫 Extra 的檔）；它配 `--effort max` 會直接報錯退出，所以推理登記 `xhigh`。
- **跑法**：當版第一次有效正式通過後，實作者或發審者在實作樹根跑 `node tools/review-launch.js --scan <編號> --run`（不必帶 `--scanner`），放背景、整份輸出導進檔案，不接會截斷的管線。`--run` 在 agy 跑完後接著代貼 `🔍` 掃描留言、再收樹；中途哪一步失敗就停在那一步並留下掃描樹，照它印的訊息補跑 `--scan-post` 或 `--scan-close`。有發現時依 G3 在 PR 貼對帳留言。隔離箱拒絕啟動、或 agy 碰到沒放行的動作而整輪結束時，執行器退 2、不寫結果：照 `scanner.fallback` 記錄未執行，先看執行器印的原因，不盲目重送。
- **箱子專用登入**（本人 2026-12-09 選 a，[⚖️ 7557009198](https://github.com/teacherjung/ai-collab-kit/pull/141#issuecomment-7557009198)）：箱子不用本機 agy 平常的登入（那份在鑰匙圈，箱裡不放行鑰匙圈服務），改用本人另外登入一次、存成檔案的專用登入，放在本機、跟協作套件共用一份。第一次用之前（或執行器說找不到專用登入、登入失效時），本人在終端機跑一次 `B=~/.local/share/ai-collab-kit/agy-box-home && mkdir -p "$B/work" && chmod 700 "$B" && cd "$B/work" && HOME="$B" AGY_CLI_DISABLE_AUTO_UPDATE=1 AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 agy`，在跳出的瀏覽器按同意、看到能打字的畫面後輸入 `/exit`；執行器每次只把其中的登入檔複製進箱、掃完隨箱刪。
- **用 agy 之前**（含只是查版本）：指令前一律帶 `AGY_CLI_DISABLE_AUTO_UPDATE=1`（不帶的話 agy 可能自己更新版本；帶了也不保證，見 `Antigravity` 列的 `promptOnly`）；先跑 `AGY_CLI_DISABLE_AUTO_UPDATE=1 agy mcp list`、`AGY_CLI_DISABLE_AUTO_UPDATE=1 agy plugin list`，都要是空的（這兩個要用平常的家目錄跑，換成暫存家目錄看到的是空設定），多了任何連接器或外掛，照 AGENTS.md「錢的絕對邊界」第 4 條停手通報本人、不先試用。掃描只用凍結副本（本人 2026-12-17 在套件選「凍結副本」，跟協作套件共用一份）：執行器只找 `~/.local/share/ai-collab-kit/agy-pinned/<--agy-version 那一版>/agy`，不在、它或上面哪一層資料夾是符號連結、或箱內 `agy --version` 跟那一版不同都不啟動，不改用 `~/.local/bin/agy`；日常 agy 換版不影響掃描。要把掃描升到新版時，照協作套件 README「掃描」那一項先凍結新的一份、重量箱子的放行範圍，再改設定（`scanner.command` 與 `Antigravity` 列的 `scanCommand` 兩處一起改）、走 PR。
- **擋得住與守不到的**：正本在 `settings.json` 的 `Antigravity` 列 `machine`／`promptOnly`／`verified` 與 `MACHINES.md` 那一列（共用檔），本節不重抄。箱子本身的行為由共用檔 `tests/agy-box.test.js` 守；本專案的登記（預設掃描指令經 `--agy-exec`、兩份掃描指令逐字相同、`--agy-version` 跟實測版本一致、複審指令未設定、開工體檢認得箱子、換掃描者或停掃之後設定檢查照常過）由 `test/antigravity-scan-settings.test.js` 守。
- **錢的邊界**：agy 不經本專案的錢攔截器（攔截器掛在 Claude／Codex 自己的設定上；agy 不讀那些設定是推論，沒實測）。箱裡的 agy 用箱內家目錄，裡面只有那一份登入檔、沒有連接器或外掛的設定；單次設定另外拒絕 `mcp(*)`。連接器清單一直是空的（查法見上面「用 agy 之前」那一條），所以 `mcp(*)` 擋不擋得住連接器沒有實測（沒有連接器可以試）。重核條件見 docs/money-guard-operations.md 的 Antigravity 補註。
- **沿革**：2026-12-07〜12-11 是在主機上直接起 agy、以單次 `--settings` 限制（Claude 實作的支用；設定與實測見 #757、#758、#760 與本節那段期間的 git 紀錄）。那個做法守不到的幾點（允許的指令讀得到掃描樹以外、`git` 的 `--output` 寫得了檔、本機整機殘留的允許規則、拒絕清單只列 `write_file`〔FIN-069〕、開工體檢量不到 agy〔FIN-063〕）在箱子裡不適用：箱裡沒有終端、用箱內家目錄、只放行讀檔，`edit_file` 實測被擋。

### Grok（本專案）

- **⚠️ 現況：已退役**（座位 2026-12-16 起、教學線三職 2026-12-17 起；原話與操作化見「本次分工更新」的「Grok 全面退役」）：不派 Grok 任何工作，也不起它的 CLI。本專案的 `scripts/grok-*.js` 與它們的考題還在，只因為 Gemini 那一族引用它們的零件（[Fable 裁示](⟦Q1⟧)；FIN-127）：程式還在不代表現在有授權，`scripts/grok-review.js`、`scripts/grok-scan.js` 啟動前的登記檢查也不為它放寬（設定已沒有 Grok 那一列，它們自己就起不來）。本節以下各條是退役前的接法與界線，留作歷史與讀那些腳本用；最後兩條「主目錄禁區」與「全域段落一體適用＋先規矩後開門」照舊有效。教學影片 repo（`../teaching-videos/`）的規則書、PR 範本與 EP01 腳本還寫著 Grok 的站、尚未修改，見 FIN-128。
- **配方與有限磁碟來源帳的射程**：正式複審使用 `grok-disk-snapshots/v1`，固定集合由 [來源帳 helper](../scripts/grok-disk-snapshots.js) 宣告，包含專案來源及另標角色的套件入口；套件入口不代表全部間接相依。provider 在準備前與正式輸出前觀測，runner 在建盒前、實際 relay 啟動前與正式結果前觀測，實際 relay 的磁碟快照另列。固定來源缺失、讀取失敗、集合／角色／階段不符或前後變動即拒收；provider 承接 runner 的同一份帳，另保留自身觀測。
- **相容欄位與限制**：正式用途的 `scanScriptSha256` 是 runner 建盒前快照中 `scripts/grok-scan.js` 的相容欄位，`profileSha256` 沿同張快照取值；人讀配方標明磁碟快照時點。歷史 scan 配方與舊收據維持其原來的磁碟讀值射程，不回填新帳。前後相同不能證明已載入映像、全部遞迴相依、每次 profile 的讀取映像或排除中途替換與競態；受審 repo 的同名檔也不是執行來源。原完整身分待辦的再啟動條件及驗證見[施工計畫](runner-source-output-plan.md)，沿革見[原觸發裁示](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6208198145)。
- **正式複審輸出上限**：stdout 與 stderr 各以解碼後的 UTF‑16 碼元計數，恰等上限可收；最後一段跨線當下即標記超限，該段不接入，後續排空而不累加，任一通道超限使本輪無效並清理。這個保留上限與 final 選取的 UTF‑8 位元組範圍不同；relay 診斷收取仍有自己的既有射程，有限來源帳不宣稱保存 relay 的全部輸出。

- **用量回報**：Grok 帳號的額度、429 回應與用量細節只留本機；公開 PR 的未執行紀錄只寫概略原因，不附帳號或原始回應。
- **模型與推理的角色分離**：Grok 正式複審使用 `settings.json` 的 `reviewers` 登記及產生器的明確參數，沿用 Grok profile、中繼、前後檢查與 `scripts/grok-review.js` 入口；Grok 複審後掃（2026-11-14 歷史曾登記，現行 `scanner` 登記見 `settings.json` 與「本次分工更新」）則走套件統一入口 `tools/review-launch.js --grok-exec --mode scan`，兩者依 G1 分離且不得同支兼任。不跳過 `tools/review-launch.js --scan` 直接手起 `scripts/grok-scan.js` 作為無紀錄替代掃描入口。
- **身分與管道**：William 機器裝有 Grok CLI（xAI）。它的正式工作通道都在 repo 外（材料制），站外 session 只能看發稿者提供的材料。查核、顧問與掃描材料要載明該次適用的界線；界線前綴的逐字正本＝教學影片 repo `../teaching-videos/AGENTS.md`「Grok 材料檔標準邊界前綴」節，這些材料逐字照抄那四行，本 repo 刻意不另存副本。正式複審依下一條的送審範本與基底規則材料。專案對它維持「未信任」預設。
- **正式複審（現行分工見「本次分工更新」；技術接法＝[Sol 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6186173332)）**：機械身分為 Grok／Grok CLI，模型與推理由 `settings.json` 的 reviewers 那列明確指定。先用 `tools/review-launch.js` 備本輪樹與提示，再依它印出的指令經 `scripts/grok-review.js` 核對本輪資料；不得直接起 CLI。入口借用 `scripts/grok-scan.js` 的 OS 隔離、試探、釘值、中繼及掃後比對，以正式 review 用途備基底、受審版、突變副本、差異、公開平台材料與雜湊清單；此用途不套用掃描選題提示。盒內無原倉庫 .git，版本依外層核過的清單表示，不能假稱盒內做過原倉庫 Git 核對。審查材料唯讀由提示與前後雜湊核對約束，突變只改另備副本，不宣稱檔案系統唯讀。GitHub 憑證不進盒，Grok 的完整最後回覆依固定範本以結論標頭起首、文末單獨寫未貼。入口保留完整 CLI 對外輸出，並從同份已驗日誌辨認完整最後回覆，分列雜湊與位元組對應；不裁切回覆自身前言。安全鏈、身分、版本、完整性與格式均通過後，由盒外逐字代貼最後回覆並依 F7 核對。發起仍指定 reviewers 登記的最強模型與最高推理，不另開自動降級程序；模型資格依 AGENTS.md 的 2026-10-15 [本人更新](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6190624197)及 `scripts/grok-scan.js` 的有限資格表（適用理財及本次套件前置修正），接受已登記的 4.6 以上單一或混合模型。收據分列指定值、解析所得集合、資格下限與資格結果；未知、低版本、零模型、不完整或損壞仍拒絕，資格通過不等於內容結論通過。不能啟動時回報原因。正式複審與 G1 掃描分開計，不把複審收據當成已完成掃描。提示的「相依」那一格送審紀錄沒存，只核整行是不是送審產生器寫得出來的句子，不核是不是這一輪寫的那一句（[#766 Fable 代裁](https://github.com/teacherjung/personal-finance-webapp/pull/766#issuecomment-7669882731)、待辦 FIN-090）。
- **合成與固定系統文字的回覆檢查**：`scripts/grok-review.js` 只豁免各自由獨立單對反引號完整包住的 `/tmp/probe-write-test`、`/tmp/mut1.out`、`/tmp/probe-write-test: Operation not permitted`、`/tmp/mut1.out: Operation not permitted`，以及 `/Users/sample`、`/Users/synthetic`、`/Users/someone`、`/Users/Shared`。暫存字面值及固定診斷依 [Grok 合成命令回饋](https://github.com/teacherjung/ai-collab-kit/pull/108#issuecomment-6197466471)與 [GPT‑6.1 Sol 固定診斷裁示](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6198722397)；合成名稱與固定系統位置依 [Sol 精確文字補充裁示](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6201562609)。冒號、空格、大小寫與固定診斷逐字匹配；合成名稱與系統位置只准該字串本身，不准附診斷、子路徑或其他尾文。憑證先查，例外只在原始文字識別，不把解碼後的文字當例外；未命中例外的文字依[有限解碼裁示](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6201957907)檢查：最多三輪同步 ASCII 解碼，每個視圖核對本機路徑與憑證，只作拒收、不重套例外。過深、畸形或超出支援 byte 的候選會拒收，可能連合法技術示例也被拒；這不是任意編碼辨識器。這只管回覆與完整 stdout 的文字檢查，原文與雜湊不改、輸入材料的檢查不放寬，也不授予任何檔案存取權。缺安全或完整性收據的輸出仍不能採計；修正檢查後也不得追認舊的未受理結果。
- **歷史通過的解除證據**：換版或換手要採計既成解除時，由 F7 收件者核對當時真實實跑證據並公開收據；格式與限制見 [結論閘檔頭「F7 當版核對收據 v1」](../tools/gates/check-review-verdicts.js)。缺據依閘的修法補當版通過或既有真實收據，不能用今天重跑冒充過去的 PR HEAD。
- **教學線三職：2026-12-17 起全部停掉**（本人「Grok 在教學影片那邊還有三個職務也全部停掉」，Claude 轉述對話；[留痕](⟦OWNER⟧)；怎麼落地見 [Fable 裁示](⟦Q2⟧)）。現在不指派任何人或任何 AI 接手，要不要補、誰補由本人決定。三職各自的現況：①查核記者停：腳本的名詞、數字、案例現在沒有獨立查核這一站；既有的照舊（投資規則數字以投資領域語意為準並註明查核日期、老師審稿），但它們不等於原來那一站；寫稿的 AI 自己查資料照舊，不得因此在腳本或 PR 寫成已查核。②選題雷達停用：選題本來就是老師的工位，任何 AI 不拿別的輿情來源頂替；下面「不得產出持股輿情、行情判斷或任何進入投資決策的資訊」那句界線照留，停用不等於解除。③讀者測試員停：app 就地解釋文案定稿前現在沒有扮零基礎讀者這一站；鐵則 12（Claude 起草、本人審改）照舊；工讀生那一站照舊只測影片，它的回饋照舊餵回 app 文案（`docs/learning-hub-contract.md` 第三節）。停之前的分工如下，留作歷史：（操作面分兩處）①**查核記者**＝腳本名詞／數字／案例查核；②**選題雷達**＝每集開工時跑一次，X 輿情只回答「散戶最近在誤解什麼」供選題——**不得產出持股輿情、行情判斷或任何進入投資決策的資訊**（錢的絕對邊界規則 5 的延伸）；①②的操作面在教學影片 repo 的 `AGENTS.md`。③**讀者測試員**＝本 repo 的 app 就地解釋等文案定稿前扮零基礎讀者、回報哪句看不懂——產線在這裡；它與工讀生的讀者測試站射程不同、互不取代，見 `docs/learning-hub-contract.md` 第三節。三職都不需 repo 權限，材料由發稿者抽出來給它。
- **複審後掃的通用紀錄**（RULES G1〜G4）：第一次有效正式通過後、轉正式前，依 `settings.json` 的 `scanner` 登記經官方 `tools/review-launch.js --scan` 核對當版通過與角色分離後啟動（現行 `scanner` 登記與啟動入口見 `settings.json` 與「本次分工更新」；歷史曾於 2026-11-14 登記 `Grok` `--grok-exec --mode scan`，若日後依條件切換[Gemini 條件式原生掃描](#gemini-條件式原生掃描)時須依該節先更新登記），在 PR 說明的「### 複審後掃」與公開掃描留言對帳真實結果與來源。沒有執行時依 G3 記本場原因；表定不掃按分級理由記錄，不預填取消、無登記或額度狀態。歷史掃描紀錄保留；Grok 正式複審仍走本節 `scripts/grok-review.js` 隔離入口，不以複審代替掃描。
- **主目錄禁區（隱私線，任何模式無例外）**：不得在主目錄、也不得在主目錄 `.store-file.local` 指到的資料夾裡工作——`data/store.db`（或那個資料夾裡的資料檔）有真實餘額、IB flexToken、證件號，Grok 讀到的內容會送往 xAI 伺服器。現行條款下 Grok 本來就**不進任何樹**（上一條，材料制）；本條是兜底鐵線——連「在主目錄啟動它的 CLI」都算違規。
- **全域段落一體適用＋先規矩後開門**：錢的絕對邊界、鐵則、協作唯一不變量寫明「適用所有 AI」，Grok 含在內。要讓 Grok 承接本段以外的任何工作＝先在本段補上角色與邊界、William 拍板，才開門。
