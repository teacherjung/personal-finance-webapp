# 理財未結事項現況（2026-11-04）

**#750 初盤未結 52 項**（[初盤PR](https://github.com/teacherjung/personal-finance-webapp/pull/750)）。初始盤點基準為 [#748][pr748] 合併後主幹 `484e92b1dd83b8e943562433e609d0997cfda78a`，對照 [PROJECT.md][p750] 及近期 PR 的明確交付與待辦。**初盤 50＋新 minimatch 1＋獨立覆核補回原保存前提 1＝52**：優先工作（含待交付）**2**、條件候選／技術未驗 **18**、欠來源／產品決定／功能前提 **15**、停線／封存／其他擁有線 **17**。

下列分類及數目為 #750 初盤快照；後續完成須核對各項承接支的正式合併及適用核收紀錄，不把初盤數當作即時未結數。

一束以可追溯的目的與完成條件計算，重複記載只算一次；GS-F04 依未交付入口拆分。52 包含候選與未驗責任，不能稱為 52 個已證缺陷或 52 支已准開工的 PR。**功能候選清單的 124 列是不同集合，不與此處相加。**

#747 繼續封存，#737 保持關閉與原稿保全；手機、HOSTED、Gemini／Argon、掃描及他線停止安排保持，不因本表恢復。真帳本／憑證、交易與資金工具、受限私有原件及原圖／完整 Console 的用途授權，依共同入口與既有個案界線辦理。技術裁示交實際 GPT-6.1 Sol／xhigh（11/04 快照；之後的一般裁示人選依 `settings.json` 的 rulingAssignments）；未完成的正式審查、本人保留事項與合併／驗收條件不因整理清單解除。

## 優先工作（2；含待交付）

- **FIN-001｜qs 安全通報修補的本機交付**。位置：package.json 的 qs override、package-lock.json 與既有本機更新入口。新鎖檔的 CI 安裝與實際檢查、Grok r1、F7 及第2趟完整合併閘已通過，#749 已合併。首次因仍為草稿被拒的紀錄與 Sol 程序續裁保留。B級本機安裝、重啟及核心流程仍須依實際操作分開核收；既有不重裝限制不由技術代理解除，安裝同意與實際結果見[本次本人題](https://github.com/teacherjung/personal-finance-webapp/pull/749#issuecomment-6626768319)。未完成的本機交付保留未結，不將遠端合併寫成本機已生效。來源：[#749][pr749]；[既有優先裁示][qs-sol]。

- **FIN-002｜設定管理入口開窗取得所有權後同步拋錯的直接行為題**。位置：test/settings-manager-open-error.test.js 與 test/helpers/settings-manager-open-error-case.js。承接：[本支 #751](https://github.com/teacherjung/personal-finance-webapp/pull/751)。完成條件：本支正式合併，並完成實際分級要求的核收；達成前仍列未結。實際交付狀態與證據見承接支結案紀錄。只結清六入口指定同步例外及原錯誤前綴的缺題；原 HTTP 全卷與產品程式保持，合成 fetch／DOM 不當作 HTTP、真帳本保存或原生瀏覽器證據。原 HTTP 補題候選不套用，有限能力證據與續作範圍見 [Sol 續作裁示](https://github.com/teacherjung/personal-finance-webapp/pull/750#issuecomment-6628398035)，記帳依 [完成判準裁示](https://github.com/teacherjung/personal-finance-webapp/pull/750#issuecomment-6629221656)。來源：[#743 採納待辦][pr743]。

## 條件候選與技術未驗（18）

- **FIN-003｜信用卡批次管理晚回應與續行保護**。位置：public/modules/transactions-import.js 的 openBatchManager。先以完整 LOCAL 正常／晚回應案例核具體缺口，再裁最小修法；原生及正式複審不得以 HTTP／DOM 替代。本入口不是 #737，也不是 #739 預覽／完成窗已交付範圍。 來源：[GS-F04][p]；[#739 範圍排除][pr739]。

- **FIN-004｜設定體檢入口晚回應保護**。位置：public/modules/settings.js 體檢入口。逐入口完成行為重現後才裁修法；不把 GS-F04 原碼觀察寫成全站已證故障。 來源：[GS-F04][p]；[#743 明列排除][pr743]。

- **FIN-005｜前端排序鍵自有屬性防禦**。位置：public/modules/tx-sort.js、transactions.js、cashflow.js。取得正常操作可達反例，或下次修改共用排序時再評估；固定表頭提供的現有鍵不能推成已證攻擊可達。 來源：[GS-D01][p]。 **12/24 結案**：共用排序改成先查自有鍵，查不到的欄名（含 `__proto__`、`toString`）一律照日期排；補一題，改回舊寫法就紅。

- **FIN-006｜保費週期標籤防禦候選**。位置：lib/derive.js、lib/schema.js、提醒考題。既有有限 LOCAL HTTP 核對完成、防禦候選未觸發；取得正常操作或可信舊資料反例再裁，不為清零純重構。 來源：[GS-D02][p]。 **12/24 結案（不改）**：又試了五種不在清單裡的繳費週期（weekly、toString、空白、null、數字 7），新增保單、還原備份、直接存檔三條路都拒收，沒有找到反例。

- **FIN-007｜本機分支、工作樹、暫存與 stash 整理**。位置：tools/tidy-list.js 的使用端、本機環境。先唯讀列清單，核持有人、未提交成果、保留證據及其他整理線；舊數量不作刪除依據，受限證據目錄不可遞迴掃描。 來源：[GS-D03][p]。

- **FIN-008｜完整執行身分與來源記帳的未驗界線**。位置：scripts/grok-scan.js、scripts/grok-relay.js、lib/git-env.js、provider。有限磁碟來源帳已交付；若載入身分成為安全判定、載入架構／範圍改變或有漏替換反例，再裁受控載入架構。不能把有限帳說成完整映像保證。 來源：[掃描來源帳原條][p]；[#720][pr720]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-009｜型別射程註解的過時 PDF 例子**。位置：test/ts-check-coverage.test.js 的 trackedJs 註解。下次修改該註解／題目或實際誤導診斷時移除例子或標歷史；保留正確追蹤檔判準。既有裁示不另開純註解 PR。 來源：[型別射程註解待辦][p]；[#719][pr719]。 **12/24 結案**：xlsx 與 PDF 兩個例子都改寫成 9/11 當時的經過（探針已不寫進 lib/，見 FIN-072）。只認追蹤中的檔案，照舊。

- **FIN-010｜生命週期舊斷言的修法指路**。位置：test/scan-fixture-cleanup.test.js。下次實改指定斷言或依其失敗輸出排障時，只補核對位置與重跑指路；不改判斷、不另開純訊息 PR。 來源：[生命週期斷言指路待辦][p]；[#718][pr718]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-011｜暫存觀察器擴及新的建立方式**。位置：test/helpers/temp-root-lifecycle-observer.js、相關生命週期題。新增 async mkdtemp、mkdir 自建獨立根，或 child 在既有 contained 父根外另建根時，才對實際路徑擴觀察及有效反控；既有有限 contained 交付不重開。 來源：[暫存觀察器射程][p]；[#718][pr718]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-012｜reporter 區分整個 suite 的 skip**。位置：test/helpers/temp-root-lifecycle-reporter.js、scan-fixture-cleanup.test.js。FILES 任一受觀察考題開始用 describe 時，帶 details.type 並分 suite／個別題，補真行為及反控；現有缺口向安全方向拒收，不是已證假綠。 來源：[暫存整組跳過待辦][p]；[#683][pr683]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-013｜CI 支援版本判斷的直接反例**。位置：test/deploy-config.test.js。調整 CI 前瞻版本或 HOSTED 復工時，採既有支援判斷補不支援版本反例；現行支援版本不能當作已修此題。 來源：[CI 版本靜態覆蓋待辦][p]。 **12/24 結案**：反例放在 test/runtime-version.test.js「雲端檢查用的 Node 版本都在支援範圍裡」，用既有的支援判斷核對 ci.yml 每個 `node-version` 與 .node-version；ci.yml 的 26 改成 23 會紅。

- **FIN-014｜銀行與信用卡匯入服務拆分候選**。位置：lib/services/bank-import.js、lib/services/statement-import.js。有具體維護需求且必要後台修正完成，再核當版循環與職責、交 Sol 裁架構；不照舊規格的時態直接施工。 來源：[#729 收件][issue729]；[#732][pr732]；[共同待辦][p]。

- **FIN-015｜銀行收支樣式逐條重核**。位置：public/styles.css 的銀行收支段。下次整理該頁樣式且他線預約解除後，逐條核實再決定；原整組刪除前提已被可見箭頭反例推翻，不照舊估計刪除。 來源：[交接原5][p]；[既有階段證據][stage]。 **12/24 結案**：逐條重核過：public/styles.css 與 public/overview.css 裡這一頁的類別，每一個在 public/ 都找得到使用處，沒有可刪的。

- **FIN-016｜銀行收支跨視窗與外部寫入的一致性未驗範圍**。位置：public/modules/cashflow.js 及相關讀寫接縫。先界定具體使用路徑與反例，再裁最小承接；#700/#703/#704/#706 已有有限交付，不以未驗泛稱重開整批。此項是保留責任，不是已證所有外部寫入皆壞。 來源：[交接原6後續][p]。

- **FIN-017｜訂閱其他列操作與完整並行一致性的未驗範圍**。位置：public/modules/subscriptions.js 及相關入口。先界定仍未涵蓋的具體入口與保存／回焦目標再承接；標記、刪除、三欄保存、表單晚成功及記帳保存的有限交付不重做，不承諾完整並行已驗。 來源：[交接原24][p]；[#724][pr724]；[#725][pr725]。

- **FIN-018｜歷史公開倉庫憑證檢查的原證據未核實**。位置：交接原9的歷史查核紀錄。取得可核原始證據才判定該歷史主張；快照機制與現存元資料操作不代替原證據，不讀真帳本／憑證，不藉本項恢復掃描。 來源：[交接原9][p]。

- **FIN-019｜證券重畫中舊匯入紀錄按鈕的可按狀態**。位置：public/modules/securities.js 的 showLoading:false 重畫。實際重畫 GET 久候或下次處理入口狀態時修；已證是看似可按但入口拒收的體驗落差，不是已證重複刪除或資料遺失。 來源：[#742 r1#2／r2採納待辦][pr742]。 **12/24 結案**：頁內重畫還在等資料時按「匯入紀錄」，原本沒有反應；現在照常開窗，資料到了窗還在。網址已經換到別頁、或畫面上已經是新的按鈕時，舊按鈕照舊不收。

- **FIN-051｜minimatch 既有相依安全通報**。位置：package-lock.json 的開發相依 minimatch 10.2.5；ESLint／config-array 消費者。公告列受影響版本 <11.0.1、修補版 11.0.1，GitHub Advisory Database 於 2026-10-30 收錄／複核。原鎖 ESLint 10.7 與 config-array 0.23.5 皆宣告 ^10.2.4；本輪核官方 ESLint 10.14 仍宣告 ^10.2.6，config-array 仍為 ^10.2.4，未找到可採的相容窄修補，不強制跨主版 override。已查消費者呼叫所見選項為 dot:true／flipNegate，未指定 optimizationLevel（預設 1）；未證產品 HTTP 可利用，不能推為全部安全。上游提供適用修補、消費者正式支援已修補版、取得本案不可信 glob 且啟用 optimizationLevel >= 2 的可達反例，或必要檢查受阻時立即重裁。基線 audit 的 minimatch 五項相依列屬同一通報；qs 候選移除 qs 通報後，本通報仍在，未結清。**12/09 補記**：`npm audit` 另列同一個套件的 [GHSA-c859-jr93-m5j4][minimatch-ghsa-2]（`minimatch.escape()` 的輸出跟原本的字面對不上，中度）；npm 印的受影響範圍是 >=7.4.0 <=11.0.7，上面寫的修補版 11.0.1 也在這個範圍裡。用 grep 在 eslint 的 lib 與 @eslint/config-array 的 dist 找不到 `minimatch.escape` 的呼叫（只查這兩處、只查這種寫法）。重裁的條件跟上面相同。 來源：[GitHub 公告][minimatch-ghsa]；[ESLint v10.14.0][eslint-package]；[config-array][config-array-package]；[#749 查核紀錄][pr749]。

## 欠來源、產品決定或功能前提（15）

- **FIN-020｜信用卡費現金流概念說明入口**。位置：public/modules/transactions.js。本人後續要求此頁保留概念說明時，再設計獨立入口；不自行恢復已依指定文案移除的副標。 來源：[信用卡費桌機現金流說明條][p]。

- **FIN-021｜更早月份信用卡原始帳單匯入**。位置：原始帳單來源與匯入功能。缺原始帳單；由本人提供或自行使用既有功能後再核範圍。此稿不複製私人情境、帳務數字或店家。 來源：[PROJECT 編號1][p]。

- **FIN-022｜學習專區與詞彙牆實作**。位置：docs/learning-hub-contract.md、未啟動前端／資料實作。詞彙短片累積達既定前提後才排；影片製作產線屬獨立專案，本線不接管或催辦；但[交付契約][learning]第三節的兩項跨線責任仍由本專案承接，不以短片累積為前提：讀者測試的「看不懂的句子」要餵回本專案的就地解釋文案；本專案正本的投資規則數字（個股 5%／單一國家 15%／槓桿 1.3 倍等）改變時，須依影片線規則檢查並修改所有尚未發布的 EPxx 正片 scripts/ 與 Notion 詞彙短片腳本。 來源：[PROJECT 編號2][p]；[交付契約][learning]。

- **FIN-023｜S4 自動期末部位對帳**。位置：投資組合對帳功能、台新期末來源。取得可靠帳戶、期末持股及同口徑部位日期後再裁；#722 手動單筆參考首版不結清自動目標（那一版 2026-12-18 拿掉，見 PROJECT.md「參考數量比對已拿掉」）。 來源：[PROJECT 編號3][p]；[#722][pr722]。

- **FIN-024｜D5 月別／逐檔股息與投組對大盤目標**。位置：配息參考功能、對應來源與期間。先補可靠對應來源與比較口徑再裁；#721 單報表有限換算已交付，原生驗收未完成；不以有限換算結清原 D5。 來源：[PROJECT 編號4][p]；[#721][pr721]。

- **FIN-025｜電子發票 API 即時預算**。位置：未定遠期服務與申請。先有 API 申請及產品規格；不因整頓待辦自行新增第三方服務、訂閱或付費設定。 來源：[PROJECT 編號5][p]；[重要決定][project]。

- **FIN-026｜合庫實際多頁版型**。位置：lib/bank-statement.js、docs/tcb-transfer-statement-plan.md。首次實際多頁帳單被拒時先核版型，再裁校準範圍；合成版型反例不當作銀行真版面已證。 來源：[#678 r1#2][pr678]；[共同待辦][p]。

- **FIN-027｜合庫本人內轉身分判定**。位置：lib/services/bank-import.js 的末碼與分類。實際反覆手改時先提出具體比對方案，交本人保留事項裁示；不可自行放寬本人帳戶判準。 來源：[#678 r1#6][pr678]；[共同待辦][p]。

- **FIN-028｜合庫其他存款種類**。位置：lib/bank-statement.js、docs/tcb-transfer-statement-plan.md。首次需匯入該類帳單時，由本人選擇跳過該種類或分開列管，再施工。 來源：[#678 r2#3][pr678]；[共同待辦][p]。

- **FIN-029｜合庫密排／多行備註歸屬**。位置：lib/bank-statement.js、test/tcb-transfer-statement.test.js。取得實際版型佐證後，以可公開合成案例核對行距及歸位限制；不讀或保存真實帳單作任意掃描。 來源：[#678 掃描#5][pr678]；[共同待辦][p]。

- **FIN-030｜合庫名稱別名與分類接縫**。位置：lib/bank-alias.js、lib/services/bank-import.js、test/bank-alias.test.js、test/tcb-transfer-statement.test.js（後兩檔照原條「合庫名稱範圍」補全）。首次出現實際機構戳時核法人同一性，再請本人決定是否增列；同時核短末碼分類，不逕擴名稱。 來源：[#678 r3#4／r4#1][pr678]；[共同待辦][p]。

- **FIN-031｜AI 解析舊文案本人審改是否結清**。位置：public/modules/ai-consent.js、public/modules/ai-key-settings.js、docs/parser-generalization-plan.md。下次調整告知／設定說明或本人提出意見時，比對 #449/#450/#474 及本人後續留痕，只承接仍未結句子，不整份套回舊稿。 來源：[#729 收件][issue729]；[#732][pr732]；[共同待辦][p]。

- **FIN-032｜彈窗焦點外框僅鍵盤操作顯示**。位置：彈窗樣式、前端契約、相關考題。先有本人外觀範圍定案與可完成跨瀏覽器驗證，再獨立處理；不混入後端修補。2026-12-20 本人定案：視窗一律不畫外框（原話見 docs/ui-conventions.md「色彩分工」），跟總覽小改同一支交付，合併後結案。 來源：[交接原3／#648 待辦][p]。

- **FIN-033｜UI7 與整體原生驗收未驗部分**。位置：docs/ui-acceptance-matrix.md。保留原生選單、跨瀏覽器、列印及手機未驗；#694 個案與有限樣本不能推為全 UI7 完成。手機仍停，其他原生操作需有效授權與可核證據。 來源：[交接原7][p]；[#695][pr695]；[既有階段證據][stage]。

- **FIN-052｜本機加密備份／異地保存的架構與同意前提**。位置：docs/archive/backlog-history.md「本輪範圍」那一點的後端前提清單（原在 PROJECT.md「待辦」節）、docs/system-optimization-plan.md 的本機滾動備份段。靜態加密／異地保存屬未定架構；iCloud／外接碟自動備份維持暫緩，須先有「加密備份格式＋明確使用者同意」。待具體架構經技術裁示及本人明確同意後，才評估對應實作與驗證。本項補回既有前提，不新增施工授權；現有 LOCAL 明文取捨不列為缺陷，不承諾改資料庫加密，也不新增服務。 來源：[共同保存前提][backup-project]；[加密格式與同意前提][backup-plan]。**12/06 補記**：一次性的手動複本不屬 App 的自動備份功能，不改變本項的架構與同意前提，也不解除暫緩。

## 12/03 盤查新增（7；FIN-053〜057 依 Fable 裁示排序）

本人 12/03 看完 Claude 的唯讀盤查，選「交給你指定的技術代裁排優先順序、記進待辦。等第 752、753 兩支合併後再開工」，12/06 說「好，開始 ③」。FIN-053〜057 依下列順序施工（[Fable 裁示][r754-order]）；標「本人保留」的依共同入口只由本人裁，不交一般代裁。下列數字是 12/06 在本機量到的。

- **FIN-053｜真實資料搬出主目錄後，文件、啟動檔與「不准讀」的範圍對齊**。位置：docs/project-collaboration.md 的工作樹表、「順帶補強鐵則 1」段、「審查」節的複審者不讀真實資料那一點、「主目錄禁區（隱私線）」那一點；AGENTS.md 鐵則 1；start.command。啟動器可以用 `STORE_FILE` 把真實資料指到倉庫外；上述文字仍只點名主目錄 `data/` 底下的檔，start.command 也沒有設 `STORE_FILE`，在主目錄雙擊它會開到示範帳本，還會在主目錄 `data/` 長出新的資料庫與備份檔。完成條件：文字改成現況；「不准讀」改成跟著 `STORE_FILE` 指到的資料夾走、主目錄禁區照舊（只收緊、不放寬；Fable 認為這可能屬本人保留的疑似破口，已另向本人通報）；依 [FIN-054 做法裁示][r754-054] 引進主目錄樹根的本機檔 `.store-file.local`（一行絕對路徑、不進版控：`.gitignore` 明列只比對樹根，連同 settings.json 的 ignoreLists、不准藏考題的允許清單與重產的 PROJECT-SETTINGS.md 同一支登記），start.command 讀它用 `STORE_FILE` 帶入、這個檔不存在時照現行行為；倉庫裡不寫真實資料的絕對路徑（公開倉庫）。settings.json 驗收動作寫的桌面捷徑名「重啟理財網頁.command」若與實際捷徑名不符，施工時跟本人核對後一併對齊。在本人機器建這個檔、改桌面捷徑讀它，交付時另問本人。**12/07 施工**：[#755][pr755] 做文件、忽略登記、start.command 與考題；剩在本人機器主目錄建 `.store-file.local`、把桌面捷徑改成讀它（交付時問本人）。 來源：[#754][pr754]。

- **FIN-055｜fast-xml-parser 兩則安全通報（一則低度、一則中度）**。位置：package.json、package-lock.json、lib/ib.js。12/06 `npm audit --omit=dev` 列 [GHSA-474x-hrwr-fgx4][fxp-a] 與 [GHSA-7cfw-w2rf-f3jc][fxp-b]（前者低度、後者中度；npm 把這個套件整體標為中度）；現裝 5.10.1，npm 上最新 5.12.1。正式程式只有 lib/ib.js 用 `XMLParser` 的 `parse`，正式程式裡沒找到 `XMLValidator` 與 `stopNodes` 設定，取報表那條在解析前另有大小、列數、元素數上限；既有解析考題 test/ib-parser-money.test.js 也用到 `XMLParser` 與 `XMLValidator`；兩則通報是否觸及這個用法沒量。CI 的 audit 只擋 high 以上，所以雲端不會因此紅。完成條件：升版、鎖檔只動這個套件與它自己的相依、IB Flex 解析相關考題全過；合併後本機生效另行核收（比照 FIN-001）。**12/07 施工**：[#756][pr756] 升到 5.12.1、鎖檔只動它與五個相依，補一題餵真 XML 走解析器的考題（test/ib-parser-money.test.js 題名含「真 XML 經解析器」）；剩合併後的本機生效（桌面捷徑 pull 到動 package*.json 的版本時重裝，比照 FIN-001 核收）。 來源：[#754][pr754]。

- **FIN-054｜資料檔不在時不要自動開示範帳本**。位置：lib/store.js 的 open、migrateIfNeeded 與「兩邊都改過」的衝突指引。資料檔不存在時，程式會自動建資料夾與空資料庫並灌入 `seed.json`（同路徑有舊 `store.json` 則改匯入它），不報錯；在主目錄沒設 `STORE_FILE` 就啟動，會在主目錄 `data/` 長出新的資料庫。衝突指引把路徑寫成 `data/` 底下（含刪檔指示），資料在倉庫外時會指錯地方。限制：預覽與送審重現的既有手續靠「`STORE_FILE` 指到新的空資料夾、從 seed 長出資料庫」，改法不能打壞它。做法已裁（[FIN-054 做法裁示][r754-054]）：樹根有 `.store-file.local`（FIN-053 引進）時，沒帶 `STORE_FILE` 就拒絕啟動、資料檔不在也拒絕、永不建新帳本；沒有這個檔的樹行為不變。落點：開始監聽前先檢查並退非零、`open()` 在這種樹不建資料夾不預留空檔、`migrateIfNeeded` 沒有設定列的兩條路（搬入 store.json、灌 seed）在這種樹改成拒絕；不開能關掉這道檢查的環境變數。對外訊息不帶絕對路徑（只印在本機終端）；衝突指引的路徑、②的重搬手續與「刪除」改成先成組另存。完成條件含本人實機驗收。**12/07 施工**：[#759][pr759] 做程式、考題與文件；剩本人實機驗收（要先在主目錄建 `.store-file.local`，和 FIN-053 一起做）。 來源：[#754][pr754]。

- **FIN-056｜待裁清單工具一次抓全部留言，網路不穩就整支失敗（套件檔）**。位置：tools/pending-rulings.js（套件檔：依 RULES D5 先在協作套件改、合併後整批同步回來，本專案不直接改）。這支是開工必跑的檢查，每次重抓整個專案的留言（12/06 跑完一次：415 支變更、4,217 則留言）；12/03 網路丟包時連兩次退 2。完成條件：套件端改成可增量或可重試並同步回來，丟包時能跑完；沒抓全仍要回非零並說明哪一段沒抓到（不能變成放寬開工檢查）。**12/11 施工**：套件 #140 合併後由 [#766][pr766] 整批同步回來，並在 `settings.json` 登記 `platform.operations.allCommentsPage`；同日實跑 `node tools/pending-rulings.js` 一頁一頁抓完 427 支變更、4,306 則留言，約 45 秒、退 0。丟包時只重問那一頁、試滿還失敗退非零並說是第幾頁，由套件考題（tests/pending-rulings.test.js、tests/platform.test.js）以合成的失敗頁守，沒有實際斷線重量。 來源：[#754][pr754]。

- **FIN-057｜開工必讀份量與待辦入口精簡（方向屬本人保留）**。位置：AGENTS.md「開工前」、RULES.md（套件產物）、docs/contracts/shared-foundation.md、docs/project-collaboration.md；待辦入口＝PROJECT.md「待辦」與本檔。開工規定不分任務全文讀三份文件，12/06 版本以 Unicode 字元數（含空白與標點）量到 RULES.md 約 9,500、shared-foundation.md 約 5,800、project-collaboration.md 約 33,700，加上 AGENTS.md 約 14,400；待辦則有 PROJECT.md 的沿革段與本檔兩個入口。把「不分任務全文讀」改成依路由等於放寬開工必讀，方向先問本人；涉及 RULES.md 的部分走套件。 來源：[#754][pr754]。**12/09**：前半＝[#764][pr764] 已合併（協作附則依任務讀）；後半＝[#765][pr765]（待辦只留本檔一個入口，PROJECT.md 舊段搬到[待辦沿革歸檔][p]）。

- **FIN-058｜整理用完的分支、工作樹與暫存審查樹（本人保留：刪除要本人點頭）**。位置：本機環境；盤點入口 `node tools/tidy-list.js`。12/06 列出：已合併或上游已刪的分支 5、沒人用的工作樹 5、暫存資料夾超過 1 天沒改的舊審查樹 253、stash 0。這支工具只列不刪，規定「要刪任何一樣，先列給擁有者看、他點頭再另外動手」。不碰主目錄與它的 node_modules。本人 12/07 選排進這一輪（[本人裁示][r754-owner]）：輪到時先列清單給本人看，點頭才動手。**12/08 施工**：照本人 12/07 裁示（[⚖️][r754-058]）刪完「建議刪」那組（1 個分支、2 筆工作樹登記、242 個暫存資料夾），其餘不動；本機環境，沒有 PR。之後 `node tools/tidy-list.js` 再列出新的，照同一規矩先列給本人看、點頭才動手。 來源：[#754][pr754]。

- **FIN-059｜App 內建工具的連接器要不要登記成不碰錢（本人保留：改禁區清單）**。位置：settings.json 的 forbidden 清單與固定複本重裝手續。12/05 Claude 側固定複本補裝後，沒登記的連接器照預設拒絕（裁示者 2026-09-26）一律被擋，例如 App 的工作清單 `mcp__ccd_turn__update_plan`。登記會放寬清單，屬本人保留與 A5；不登記則維持被擋，錢的邊界不受影響。本人 12/07 選排進這一輪（[本人裁示][r754-owner]）：輪到時先列出要登記的工具名與用途給本人看，點頭才改清單（走 PR）。 來源：[#754][pr754]。**12/07 本人選 c**（[❓ 原題](https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7486441347) → [⚖️ 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7486671948)）：只逐支登記 `mcp__ccd_turn__update_plan`，`claude-artifacts`、`easel`、日曆連接器維持擋住。施工那一支改 `forbidden.allowedTools` 並重印 `.claude/settings.json` 釘指紋那一行；合併前要本人點頭，合併後換兩側固定複本、按測試鈕（Codex 側要本人貼上並按信任），核完「通用安裝驗收完成條件」才算裝好。紀錄見[錢的機械層手續](money-guard-operations.md)「2026-12-07 工作清單工具的個別登記」段。

## 12/07 掃描與施工新增（9）

#755〜#757、#759、#760 的複審後掃與 #755 掃描人選的查核留下的。都不急、各自另開一支做；FIN-063、FIN-067 是套件檔。

**施工順序**（本人 12/12 選「① a」交給代裁排；[Fable 裁示][r766-order]，涵蓋本節到「12/11 掃描新增」還開著的各條）：FIN-066 與 FIN-065 合成一支 → FIN-068 → FIN-061 → FIN-060 → 套件 FIN-076 連同 FIN-063 後半一支 → 套件 FIN-075 一支 → 套件 FIN-067 一支 → 整批同步回理財一支；FIN-064、FIN-062、FIN-070 等條件成立再做，FIN-064 排在 FIN-076 同步回來之後；擁有者決定換掃描者或停掃時，FIN-076 那一支提前到最前面並先單獨同步。12/12 另一則 [Fable 代裁][r147-timing] 在套件段最前面（FIN-076 那一支之前）加一支：開工體檢與「Grok 有界子程序」兩類計時考題只動時間窗的修正，跟其他套件改動一起整批同步；改「狀態不明就拒收」判讀的那一支量完另問（兩條都記在套件的 `BACKLOG.md`）。12/12 [#769][pr769] 推送被「Grok 有界子程序」第一題擋一次：只紅在巢狀那一輪，包整份考卷的兩題只印內層題名，內層訊息沒核到，照 [Fable 代裁][r769-flake] 重推；計時考題修正那一支要一併讓這兩題印出內層失敗訊息，並把這次的紀錄與更正補進套件那一條。12/13 改判讀的那一支（乙支）量完另問，[Fable 代裁][r147-yi]選 a 微調：排在套件 FIN-067 那一支之後、整批同步回理財之前，在套件 [#152][kit152] 做完；它屬「讓檢查變鬆」（本人 12/08 選 c：先問 Fable、照做、做完告訴本人）。整批同步前用理財的 ESLint 查要同步的套件檔，3 個檔 4 處不合，先在套件 [#153][kit153] 窄修。

- **FIN-060｜start.command 把 STORE_FILE 只帶給 npm start**。位置：start.command 讀 `.store-file.local` 那一段之後的 `export STORE_FILE`。現在驗完就匯出，缺 `node_modules` 時觸發的 `npm install`（含相依套件的安裝腳本）與開瀏覽器的子行程都會收到指向倉庫外真實資料的路徑。不影響開到哪一本帳本。完成條件：驗證仍在安裝之前、拒絕時仍不跑安裝；路徑只在 `npm start` 那一行帶進去；考題斷言安裝那次收不到 `STORE_FILE`。**12/13 施工**：[#771][pr771] 拿掉 `export STORE_FILE`，位置只在 `npm start` 那一行帶進去（`STORE_FILE="$STORE_PATH" npm start`）；有本機檔時呼叫端帶進來的 `STORE_FILE` 也拿掉，開頭先 `unset STORE_PATH`。考題：假 npm 與假 open 逐次記下看到的 `STORE_FILE`、`STORE_PATH`，斷言安裝與開瀏覽器都收不到、啟動那次只收到檔裡的位置；新題核呼叫端帶著這兩個變數時的行為。掃描後（[#771 掃描第 3 條][r771-scan]）補一題日常啟動（先建好 `node_modules`、不跑安裝），斷言有本機檔時開瀏覽器也收不到位置。射程：沒有本機檔時，呼叫端自己帶的 `STORE_FILE` 照舊傳給安裝與開瀏覽器，跟主幹相同（→ FIN-086）。 來源：[#755 掃描第 2 條][r755-scan]、[對帳][r755-g3]。

- **FIN-061｜資料檔讀寫權限不對時，啟動前不擋**。位置：start.command 的資料檔檢查、lib/store.js 的 `open()`。資料檔權限被設成不可讀或唯讀時，啟動器照常啟動，到第一次開資料庫才回 500（不會開成示範帳本）。完成條件：啟動前就拒絕並說明（位置只印在本機終端）；不放寬既有檢查。**12/12 施工**：[#770][pr770] 啟動檔在「資料檔在、不是空的」之後加一道「只有 1 位元組也不行」（[#769 掃描第 4 條][r769-scan]；只看檔案資訊、不讀檔，排在權限那一道之前，跟網頁同序，[#770 掃描第 1 條][r770-scan]），再加一道「要能讀也要能寫」；網頁開始監聽前的檢查與經櫃檯開庫加同一道權限檢查，權限拒絕的結尾不叫人換個方式啟動，改成請查看位置與權限、交給協作者檢查。只核資料檔本身，資料夾能不能寫不在這一道。考題：`test/start-store-file.test.js`（唯讀、只能寫、讀不到三種，1 位元組，與 1 位元組又讀不到）、`test/store-binding.test.js`（同三種權限，與 1 位元組又讀不到）；啟動檔的權限與 1 位元組拒絕、網頁的權限拒絕，都補核本機終端有印出位置（[#770 掃描第 3 條][r770-scan]）；`startServer()` 改等 `close`（[#769 掃描第 2 條][r769-scan]）。 來源：[#755 掃描第 3 條][r755-scan]、[對帳][r755-g3]。

- **FIN-062｜Grok 入盒禁帶清單與 B4 說明補 `.store-file.local`**。位置：scripts/grok-scan.js 的兩份入盒禁帶清單（正式複審快照、掃描建盒後檢查）、settings.json 的 B4 那一列（重產 PROJECT-SETTINGS.md）。這個檔已被 `.gitignore` 擋住、也有不准藏檔的考題，只有強制提交才會進盒。完成條件：兩份清單與 B4 都列入、考題釘住；Grok 恢復使用前做。 來源：[#755 掃描第 4 條][r755-scan]、[對帳][r755-g3]。 **12/18 結案**：盒子的程式已刪，兩份入盒清單跟著不在了，沒有東西可以補。settings.json 的 B4 那一列只在括號裡補寫「AGENTS.md 鐵則那一條沒列這個檔」，是說明文字、沒有另外補考題釘住；這個檔照舊由 `.gitignore` 與不准藏檔的考題擋。

- **FIN-063｜座位體檢認得只掃不審的座位（套件檔）**。位置：tools/preflight.js、tools/review-launch.js（套件檔：依 RULES D5 先在協作套件改、合併後整批同步回來，本專案不直接改）。座位體檢只看 reviewers 各列的 `command`、不看 `scanCommand`：Antigravity 列會顯示「執行檔 node 就緒」、試點火必紅，量不到 agy 有沒有裝好；誤用 `--reviewer Antigravity` 會先開審查樹才退 2。完成條件：體檢認得 `scanCommand`；只掃不審的座位不開審查樹。**12/11 施工**：套件 #141 合併後由 [#766][pr766] 同步回來，Antigravity 列的複審指令改「未設定」＝只做掃描的座位：開工體檢認得隔離箱並查箱子專用登入、點火只跑掃描那一份；`--reviewer Antigravity` 在開樹、問平台之前就退 2（test/antigravity-scan-settings.test.js 用本專案的真設定核）。完成條件前半「體檢認得 `scanCommand`」沒做到：體檢認得的是預設掃描者的 `scanner.command`，`tools/preflight.js` 不讀任何一列的 `scanCommand`，Claude、Gemini、Grok 的掃描入口都不在體檢與點火裡；所以本項還開著，只剩這一半（[#766 掃描第 3 條][r766-scan]）。**12/13 施工**：後半在套件 [#149][kit149] 做，由 [#772][pr772] 同步回來：開工體檢與點火也收各列自己的 `scanCommand`（角色多一個「掃描候選」），跟預設掃描者同指令、同模型、同推理、同來源字串的那一份不重跑；Grok 那一列經 `--grok-exec` 的掃描入口，掃描者是別人或停掃時體檢照樣驗它的憑證。 來源：[#757 掃描第 3 條][r757-scan]、[對帳][r757-g3]。

- **FIN-065｜IB 送出請求那一步，解析前沒有元素數上限**。位置：lib/ib.js 的 `sendRequest`。取報表那一步在 `parser.parse` 前有大小、列數、元素數三道上限；送出請求那一步只有兩步共用的位元組上限。回應來自 IBKR 的網址。完成條件：這一步也在解析前檢查元素數（或給更窄的大小上限），考題經 `fetchFlex` 釘住。**12/12 施工**：[#768][pr768] 與 FIN-066 同一支：`sendRequest` 解析前呼叫 `assertXmlElementLimit`（取報表那一步同一道牆、同一個上限）；考題「整條路｜第一步（送出請求）的回應也在解析前數元素」經 `fetchFlex` 釘住，數元素拿掉或搬到解析之後都會紅。 來源：[#756 掃描第 2 條][r756-scan]、[對帳][r756-g3]。

- **FIN-066｜IB 回應的查詢碼被讀成數字**。位置：lib/ib.js 的 `XMLParser` 設定、`sendRequest` 取 `ReferenceCode` 那一行。`<FlexStatementResponse>` 裡的標籤文字會被解析器轉成數字：12/07 在 5.10.1 與 5.12.1 都量到 `<ReferenceCode>0123</ReferenceCode>` 讀成 `123`，而這個值直接拿去組取報表的網址（同檔的 `ErrorCode` 已因同一原因先轉字串再比對）。IBKR 實際會不會發帶前導零的查詢碼沒查。完成條件：這幾個欄位保持原字串，考題用帶前導零的查詢碼經 `fetchFlex` 斷言送出的網址。**12/12 施工**：[#768][pr768] 第一步的回應改用另一個解析器（`parseTagValue: false`），標籤文字保留原字串；取報表那一步不換解析器。考題「IB 第一步｜查詢碼保留原字串」用 `0123`、`0x1A`、22 位數字經 `fetchFlex` 斷言第二步送出的 `q=`，改回共用解析器時三種各自都會紅。IBKR 實際會不會發這幾種碼仍沒查。 來源：[#756 掃描第 3 條][r756-scan]、[對帳][r756-g3]。

- **FIN-067｜升級相依的變更，複審樹與掃描樹用的是舊版相依（套件檔）**。位置：tools/review-launch.js 備樹時複製 `node_modules` 那一段（套件檔：依 RULES D5 先在協作套件改）。備樹複製的是發射端現有的 `node_modules`，不是照受審版本的鎖檔安裝；動到 package.json、package-lock.json 的變更，複審者跑的考題與掃描者讀的原始碼都是舊版（#756 的掃描回報它讀到 5.10.1）。新版的實跑證據只剩實作者的樹外安裝與雲端工作。完成條件：鎖檔和發射端不同時，照受審版本的鎖檔另裝一份（不跑安裝腳本），或至少在提示與結論標明相依是舊版。**12/13 施工**：套件 [#151][kit151] 做了後一半，由 [#772][pr772] 同步回來：送審與掃描提示多一格「相依」，比受審版本與複製來源那棵樹的 `package-lock.json`（只比位元組），不同時開頭標 ⚠️；結論範本要求那一格標了 ⚠️ 時寫明考題跑的是複製來源那一份相依。前一半（照受審版本的鎖檔另裝一份）記在套件的 `BACKLOG.md`。 來源：[#756 對帳][r756-g3]。

- **FIN-068｜有本機檔時，帳本探測用讀寫連線開外來的 SQLite 檔**。位置：lib/store.js 的 `open()` 帳本探測。有 `.store-file.local` 時，資料檔先以 `mode=rw` 開、再核是不是這個網頁的帳本；`STORE_FILE` 若指到別的 SQLite 檔、而它帶著沒收尾的 `-journal` 或 `-wal`，開檔與關閉時 SQLite 的復原或 checkpoint 會改到那個檔的位元組。考題裡不是帳本的夾具都是乾淨關閉的，沒測到這個邊界。完成條件：探測改用唯讀連線（唯讀遇到熱日誌時的錯誤要分清楚），考題用帶熱日誌的夾具斷言位元組不變。 12/12 [Fable 裁示][r766-order] 的提醒：考題另要一題「自己的帳本帶著沒收尾的 WAL，照常啟動、讀到最後存的那一筆」（答覆量到 `server.js` 與 `lib/` 找不到結束時關庫的處理）；唯讀連線讀 WAL 模式的檔仍可能在旁邊新建 `-shm`、`-wal`（答覆依 SQLite 文件，沒實測），「位元組不變」算不算這兩個檔屬判準，輪到時先問。**12/12 施工**：[#769][pr769] 有本機檔時先另開唯讀連線核帳本、核完關掉，讀寫連線開好後再核一次；旁邊有沒收尾的 `-journal`（延伸碼 776）時另給拒絕訊息（叫人不要刪除日誌、終端多印日誌位置）。「位元組不變」照 [Fable 12/12 裁 a][r767-068]：主檔與原本就在的 `-wal`、`-journal` 不改不刪，WAL 讀檔新建或重建的 `-shm` 與 0 位元組 `-wal` 寫進契約當例外。考題 `test/store-binding.test.js` 補七題（熱日誌、WAL 沒收尾、正常關閉的 WAL 三種外來檔，空檔旁帶 `-wal`、只有 1 位元組的主檔旁帶 `-wal`（Codex r1 抓到：SQLite 把 1 位元組的主檔當成空檔、開檔就刪旁邊的 `-wal`，改成開 SQLite 之前就拒絕），自己的帳本帶沒收尾的 WAL、表與設定列只在 `-wal` 裡的新帳本），探測改回讀寫或加 `immutable` 都會紅。 來源：[#759 掃描第 2 條][r759-scan]。
- **FIN-069｜Antigravity 單次設定的拒絕清單只列 `write_file` 一種寫檔工具**。位置：settings.json reviewers 的 `Antigravity` 列 `scanCommand`。拒絕清單用 `write_file(/)` 擋寫檔工具，沒列 `edit_file` 這類其他寫檔工具；agy 這一版有沒有這類工具、本機整機允許規則放不放行，沒量。完成條件：先量 agy 這一版的寫檔類工具，有就補進拒絕清單，考題核拒絕清單涵蓋量到的每一種。**12/11 施工**：[#766][pr766] 改用隔離箱後，主機上的單次設定（含這張拒絕清單）連同 `scanCommand` 一起拿掉。箱裡的 agy 只放行讀隔離樹與提示檔，`write_file`、`edit_file` 12/11 實測被 agy 擋（記在 `settings.json` Antigravity 列的 `verified`）。 來源：[#760 掃描第 2 條][r760-scan]。

## 12/09 掃描新增（2）

- **FIN-070｜裁示路由結止後，還開著或誤標舊路由名的 ❓ 撤回不了（套件檔）**。位置：tools/pending-rulings.js 的撤回配對、tools/ruling-assignments.js 的路由有效期（套件檔：依 RULES D5 先在協作套件改）。路由結止後，切點前提出還沒收口、或切點後誤標舊路由名的 ❓：12/09 用合成留言量到，帶舊指派行、改填新路由、不填指派行的 `🚫 撤回` 都收不掉（對照：路由有效期內同路由撤回收得掉），只剩本人裁示收得掉。12/09 待裁清單還沒回 0 則，沒有題卡住。完成條件：已結止路由的題有一條明確的撤回通道，考題用合成留言斷言。值得做的時候：出現一則收不掉的舊路由題時。 來源：[#763 掃描第 4 條][r763-scan]。
- **FIN-071｜`AGENTS.md` 只剩 1 位元組**。位置：`AGENTS.md`（上限 28,000 位元組，`test/agents-entry.test.js`、`tests/agents-entry.test.js` 守著）。#764 之後是 27,999 位元組，下一支要在 `AGENTS.md` 加字（例如掃描預設改 Antigravity、新的常設指示）會被上限考題當場擋下，不會靜靜超過。做法候選：把常設指示裡較長的連結或沿革搬到協作附則，`AGENTS.md` 只留路標。值得做的時候：下一支要在 `AGENTS.md` 加字之前。**12/11 施工**：[#766][pr766] 把四個留痕連結、C28 取代的 8/10 舊句、兩則已結止的常設指示（2026-11-16 Carbon、2026-10-21 限 #730）搬到協作附則（原話逐字留在那裡），再加 12/09 那一行：27,999 → 27,509 位元組。下一次再不夠時照同一做法。 來源：[#764 掃描第 6 條][r764-scan]。

## 12/09 待辦沿革歸檔補登（3）

FIN-057 後半把 `PROJECT.md`「待辦」節搬到[待辦沿革歸檔][p]時逐條對 FIN 編號。下列三條是已交付、但當時寫著「什麼情況下還要再做」的部分，原本只寫在那一節，補登在這裡。

- **FIN-072｜正式產名或探針位置改變時，同步核忽略清單考題與登記**。位置：test/ignore-positions.test.js；三份登記與生成檔見 docs/ignore-positions-plan.md。忽略清單位置的限定整理已隨 [#684][pr684] 合併。正式產名或探針位置改變時，同步核 test/ignore-positions.test.js 與登記。 來源：[交接原12][p]。 **12/24 結案**：等的那件事已經發生：PDF 考題不再往 lib/、public/ 放探針，那兩行樣式沒有東西可配。xlsx 護欄那題這次也改成不寫檔（給 ESLint 文字與假路徑），四行一起從 .gitignore 與三份登記拿掉。
- **FIN-073｜錢邊界考題探針的原因或量測射程改變時同步核註解**。位置：test/helpers/money-family-probes.js、test/money-boundary.test.js 的指定探針註解與 helper 完整性雜湊。通用機制的重述已改指共同正本（[#692][pr692]）。探針原因或量測射程改變時，同步核對註解與完整性題。 來源：[交接原14][p]。
- **FIN-074｜掃描配方公開欄位的跨次有限資訊通道**。位置：scripts/grok-scan.js 的配方模型欄投影、docs/grok-model-projection-plan.md。單次配方模型欄的值域收窄已隨 [#696][pr696] 合併；跨次的有限資訊通道仍在，那一支也不是外洩量測或整份輸出零風險的證明。掃描外送範圍擴大或配方改版時，再做專項。 來源：[交接原18][p]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

## 12/11 掃描新增（2）

- **FIN-075｜送審產生器與待裁閘抓全專案留言仍是一次抓完（套件檔）**。位置：tools/review-launch.js 每次正式備審算相關裁示那一段、tools/gates/check-pending-rulings.js（`settings.json` 登記已安裝未啟用）（套件檔：依 RULES D5 先在協作套件改、合併後整批同步回來，本專案不直接改）。FIN-056 只把開工必跑的 tools/pending-rulings.js 換成登記了就一頁一頁抓；這兩處仍呼叫一次抓完的 `allComments`，網路丟包時整條指令失敗。完成條件：兩處也改成登記了 `platform.operations.allCommentsPage` 就一頁一頁抓、丟包只重問那一頁；沒抓全仍退非零並說是第幾頁。值得做的時候：備審因為抓留言失敗而退出時。**12/13 施工**：套件 [#150][kit150]，由 [#772][pr772] 同步回來：待裁閘與送審產生器改從同一個入口問，登記了 `allCommentsPage` 就一頁一頁問、丟包只重問那一頁，沒抓全照舊退 2 並帶上第幾頁；本專案 FIN-056 起已登記 `allCommentsPage`。 來源：[#766 掃描第 4 條][r766-scan]。
- **FIN-076｜只掃不審的座位要靠「現在是預設掃描者」才認得（套件檔）**。位置：tools/review-launch.js 的 `isScanOnlyReviewer`，以及用它的設定樣板檢查、開工體檢、`--scanner`（套件檔：依 RULES D5 先在協作套件改、合併後整批同步回來，本專案不直接改）。`Antigravity` 列的複審指令是「未設定」、也沒有 `scanCommand`，只有它是預設掃描者時才算只掃不審。把 `scanner.participant` 改成別人或把 `scanner.tool` 設成「無」，設定樣板檢查就報「`Antigravity` 的 command 還沒填」（12/11 用本專案設定在記憶體裡改這兩種寫法量過），守本專案設定的那一題（`tests/review-launch.test.js` 斷言訊息「本倉庫 settings.json 的樣板」）會紅；掃描報告另指出開工體檢與 `--scanner Antigravity` 也會受影響，這兩項沒量。會擋下來、不會靜靜放過。完成條件：只掃不審的座位不靠「現在是不是預設掃描者」認，換掃描者或停掃之後設定檢查與體檢照常過；要改設定格式的話，開工前先問裁示。值得做的時候：要換掃描者或停掃之前。**12/13 施工**：套件 [#149][kit149]（判法先問過裁示，[Fable 代裁選 a][r149-ruling]），由 [#772][pr772] 同步回來：複審指令留「未設定」、這一列自己的 `scanCommand` 有填，就算只做掃描，不看是不是預設掃描者；`settings.json` 的 `Antigravity` 列補一份 `scanCommand`（腳本從 `scanner.command` 照抄），預設掃描者那一列自己填了 `scanCommand` 時要跟 `scanner.command` 逐字相同、不同就報；`test/antigravity-scan-settings.test.js` 加一題在記憶體裡把真設定換成 Claude 掃描、或用兩種寫法停掃，設定檢查都沒有問題、停掃後指名 Antigravity 照舊拒絕。 來源：[#766 掃描第 2 條][r766-scan]。

## 12/12 裁示新增（1）

- **FIN-077｜IB 取報表那一步照第一步回應給的網址送出 token，沒核主機或協定**。位置：lib/ib.js 的 `sendRequest`（回傳第一步回應裡的 `Url`，沒有才用預設網址）與 `getStatement`（把 token 接在那個網址後面送出）。第一步回應來自 IBKR 的加密連線，答覆推論風險低；現有考題的假回應給的是別的主機（例如 `https://x/GetStatement`），加主機檢查時那些考題要跟著改。完成條件：先確認 IBKR 實際會回哪些主機與協定（查官方文件，或由本人在自己的機器上看；AI 不讀真實憑證與真實回應），再定判準，考題經 `fetchFlex` 用帶別的主機的假回應，斷言 token 不會送出。不併進 FIN-066 那一支。 來源：[Fable 裁示第 8 點][r766-order]。

## 12/12 掃描新增（2）

- **FIN-078｜IB 兩步的 `<FlexStatementResponse>` 讀法還有縫：取報表那一步的錯誤碼被轉成數字、第一步子標籤帶屬性會變物件**。位置：lib/ib.js 的 `getStatement`（讀 `r.ErrorCode` 那一段）、`responseParser` 與 `sendRequest`；考題在 test/ib-sync-integrity.test.js、test/ib-parser-money.test.js。取報表那一步收到的 `<FlexStatementResponse>` 仍經共用解析器：`<ErrorCode>0</ErrorCode>` 讀成數字 0，走重試、約 45 秒後才報逾時；`01019`、`0x3FB`、`1019.0` 都讀成 1019，落進「還在產生中」的重試白名單。第一步的 `responseParser` 沿用 `ignoreAttributes: false`，`<ReferenceCode type="x">0123</ReferenceCode>` 讀成物件，之後會組成 `q=[object Object]`（兩者 12/12 用 5.12.1 實測）。都是主幹原本就有的行為；IBKR 實際會不會回這幾種形狀沒查。同支一併整理考題：test/ib-parser-money.test.js「本題不守」那句還用「標籤文字會被轉成數字」講第一步；「整條路｜第一步（送出請求）的回應也在解析前數元素」的對照斷言用預設選項的解析器，不是 `responseParser` 那組；第一步的考題沒核 `ErrorCode` 與帶屬性的子標籤。完成條件：取報表那一步的錯誤碼保持原字串，考題餵 `0`、`01019` 經 `fetchFlex` 斷言立刻失敗、不重試；第一步不讀屬性或核對取到的是字串，考題餵帶屬性的子標籤；那句註解與對照斷言照上面改。換掉取報表那一步的解析器設定會碰到整份報表共用的設定，照 [Fable 12/12 第 3 點][r766-order] 另開一支。值得做的時機：下次動 IB 解析或錯誤處理時，或真的看到 IB 回非四位數的錯誤碼時。 來源：[#768 掃描第 1、2、4 條][r768-scan]、[對帳][r768-g3]、[#768 Codex 第 1 輪][r768-r1]。
- **FIN-079｜元素數上限只數英文字母或底線開頭的標籤**。位置：lib/parse-limits.js 的 `countXmlElements`；講這道牆的文字在 lib/parse-limits.js 檔頭與函式註解、lib/ib.js 取報表那一步的註解、docs/contracts/cloud-security.md 的 `MAX_IB_XML_ELEMENTS` 那條。`countXmlElements` 只數 `<` 後面接英文字母或底線的位置，`<é/>`、`<:/>` 解析器照樣當成元素（12/12 用 5.12.1 實測：11 個元素只數到 3 個），兩步的元素數上限都能這樣繞過（12 MiB 約可塞 250 萬個 `<é/>`）；那幾處「數元素總數、與標籤名無關」的文字因此說多了。第一步沿用「把期間縮短」那句錯誤訊息（#768 刻意沿用位元組上限的同一句），對第一步不適用。回應只來自 IBKR 的網址（取報表那一步是第一步回的網址，見 FIN-077）。完成條件：`countXmlElements` 認標籤開頭的方式跟解析器一致，考題餵非英文字母開頭的標籤經 `fetchFlex` 斷言被擋；同支改那幾處文字，並給第一步一句自己的錯誤訊息。值得做的時機：下次動 lib/parse-limits.js 或 IB 解析時。 來源：[#768 掃描第 3 條][r768-scan]、[對帳][r768-g3]。

## 12/12 #769 複審與掃描新增（3）

- **FIN-080｜有本機檔時，讀寫連線上那次再核帳本沒有行為題**。位置：lib/store.js 的 `open()`（讀寫連線開好後的 `if (bound) assertLedger(db);`）、test/store-binding.test.js。唯讀確認與正式開檔是兩次開檔，中間檔案被換成不是帳本的檔時，靠讀寫連線上那次再核在切 WAL、建表之前拒絕；拿掉那一行，`test/store-binding.test.js` 照樣全綠（#769 兩輪突變都存活，說明、註解與契約已寫明）。完成條件：補一題能在兩次開檔之間換檔的隔離行為題，拿掉再核就紅。值得做的時機：下次改這條開庫路徑時，或有可靠的換檔測試接縫時。 來源：[#769 Codex 第 2 輪][r769-r2]。 **12/24 結案**：補一題，在唯讀確認與正式開檔中間把資料檔換成不是帳本的檔，斷言在切 WAL、建表之前就拒絕，換進來的檔位元組不變；拿掉讀寫連線上那次再核，這一題就紅。開庫的程式沒有改，只刪掉註解與契約裡「沒有考題咬得住」那兩句。
- **FIN-081｜唯讀確認「只認完整延伸碼 776」沒有反向考題**。位置：lib/store.js 的 `assertLedgerReadOnly`（熱日誌分流）、test/store-binding.test.js。熱日誌只在延伸碼剛好是 776 時走日誌那一則拒絕，其他唯讀延伸碼照原本的分類；把判斷改成只看主碼 8，`store-binding`、`store-file-permissions`、`store-guidance`、`start-store-file` 四支照樣全綠（12/12 實測 79 題），因為沒有一題經唯讀確認造出 776 以外的唯讀延伸碼。完成條件：補一題造出其他唯讀延伸碼的合成夾具（能穩定造出哪一種要先量），斷言照原本的分類拒絕、訊息裡沒有日誌那一句；突變改成只看主碼 8 要紅。值得做的時機：下次改唯讀確認的錯誤分流時，或找到能穩定造出其他唯讀延伸碼的夾具時。 來源：[#769 掃描第 1 條][r769-scan]、[對帳][r769-g3]。 **12/24 結案**：找到能穩定造出另一種唯讀延伸碼的夾具：檔是正常關閉的 WAL 模式、資料夾不能寫，唯讀開檔回 1544（macOS 上 Node 26.0.0 與 24.16.0 各量 20 次都是）。補一題用它斷言照「本機資料庫無法開啟」拒絕、訊息裡沒有日誌；把判斷改成只看主碼 8，這一題就紅。開庫的程式沒有改。
- **FIN-082｜`STORE_FILE` 是符號連結時，熱日誌拒絕印的日誌位置指不到真正的 `-journal`**。位置：lib/store.js 的 `hotJournalRefusal`（日誌那一行）、test/store-binding.test.js。SQLite 從符號連結開檔時，`-journal` 在連結解開後的真檔旁邊（12/12 合成檔實測：開連結回 776、日誌在真檔旁）；這裡照 `resolve(FILE) + '-journal'` 印的是連結那一側，指到別的資料夾或別的檔名時那個檔不存在。拒絕照常、主檔與日誌都不動。完成條件：日誌那一行改印 SQLite 實際找的位置（要多一次檔案系統查詢，跟本機終端定位目前不查檔的寫法不同，施工時一併決定），考題用符號連結的夾具斷言印出的位置真的有那個檔。值得做的時機：要讓 `STORE_FILE` 指到符號連結時，或下次改熱日誌拒絕、本機終端定位時。 來源：[#769 掃描第 3 條][r769-scan]、[對帳][r769-g3]。

## 12/12 #770 掃描與複審新增（3）

- **FIN-083｜資料檔所在的資料夾少了進入權限時，兩道檢查都說成找不到，網頁還叫人換個方式啟動**。位置：lib/store.js 的 `bindingProblem`（`statSync` 那一道的 catch）、start.command（`-f`／`-s` 那一道）。資料夾沒有進入權限（例如 0600）時，網頁的 `statSync` 拿到 EACCES，照「不存在或讀不到」拒絕並沿用「請用桌面捷徑…啟動」那一句；照做之後啟動檔的 `-f` 也不成立，印「找不到 .store-file.local 指的資料檔，或它是空的」（12/12 合成資料夾實測：`-f` 不成立、`statSync` 回 EACCES）。拒絕照常、檔案不動，只是理由與下一步說不清楚；#770 之前就是這樣。完成條件：分得出「資料夾進不去」與「檔不在」，兩道都說是資料夾權限、網頁那則不叫人換個方式啟動；兩邊各補一題行為題。值得做的時機：下次改這兩道檢查的文案時，或真的遇到搬資料夾後權限跑掉時。 來源：[#770 掃描第 2 條][r770-scan]。
- **FIN-084｜主檔旁已有的 `-wal`／`-shm` 權限不對時，兩道檢查都放行，第一次存檔才失敗**。位置：lib/store.js 的 `bindingProblem`（讀寫權限那一道）、start.command（讀寫權限那一道）、docs/contracts/data-storage.md 的拒絕清單。FIN-061 的兩道權限檢查只看主檔；旁邊已有的 `-wal` 或 `-shm` 是唯讀時（例如還原或搬移檔組後權限不一致），網頁照常開始監聽、開得起來也讀得到，第一次寫入才失敗（12/12 合成 WAL 檔組實測：`-wal` 或 `-shm` 設成 0400 時開檔與讀取成功，寫入回 SQLite 錯誤碼 8）。契約與註解寫「只核資料檔本身」，沒點名側檔。完成條件：兩道檢查一併核已存在的 `-wal`／`-shm` 要能讀能寫（不存在不算錯），兩邊各補行為題與突變；或決定不核，就在契約與註解的劃界寫明側檔不在這一道。值得做的時機：側檔有機會跟主檔權限不同時（例如還原備份），或下次動這兩道權限檢查時。 來源：[#770 掃描第 4 條][r770-scan]。
- **FIN-085｜`find` 本身故障時，啟動檔會略過 1 位元組那一道、照常跑 npm**。位置：start.command 的 1 位元組那一道（`find -L … -prune -size 1c`）。`find` 退出非零而且沒有輸出時，那一道的條件成立，啟動檔照常往下跑（缺 `node_modules` 時連 `npm install` 也跑）；網頁開始監聽前的 1 位元組拒絕照常。Codex 在 #770 第 2 輪用故障注入實測過，判定不算主幹保護退化。完成條件：接住 `find` 的退出碼，故障時在 npm 之前停下並說清楚；補一題隔離的故障注入題。值得做的時機：再調整啟動檔外部指令失敗處理時。 來源：[#770 Codex 第 2 輪清單第 3 項][r770-r2]。

## 12/13 #771 掃描新增（3）

- **FIN-086｜沒有本機檔時，呼叫端自己帶的 `STORE_FILE` 照舊傳給安裝與開瀏覽器**。位置：start.command（`unset STORE_FILE` 只在讀 `.store-file.local` 那一段裡）、test/start-store-file.test.js。FIN-060 收窄的是本機檔指的位置；樹根沒有 `.store-file.local`、呼叫端環境帶著 `STORE_FILE` 叫 start.command 時，缺 `node_modules` 觸發的 `npm install`（含相依套件的安裝腳本）與開瀏覽器的子行程都收得到它，跟主幹相同。12/13 讀桌面捷徑：它自己跑 `npm start`，不經 start.command。完成條件：沒有本機檔時也先把呼叫端的 `STORE_FILE` 收進不匯出的變數再拿掉，只在 `npm start` 那一行帶回去（空字串與沒帶的差別照 lib/store.js 的 `Boolean(process.env.STORE_FILE)` 口徑決定）；考題斷言安裝與開瀏覽器收不到。值得做的時機：有腳本或捷徑要帶著 `STORE_FILE` 叫 start.command 時。 來源：[#771 掃描第 1 條][r771-scan]。 **12/24 結案**：沒有本機檔時，呼叫端自己帶的 `STORE_FILE` 也只帶給 `npm start`，安裝與開瀏覽器收不到；帶空字串當作沒帶，跟 lib/store.js 的判法一樣。考題把第一次啟動與日常啟動各走一次。
- **FIN-087｜呼叫端匯出的 `SHELLOPTS` 含 `allexport` 時，`unset STORE_PATH` 擋不住位置被傳給安裝與開瀏覽器**。位置：start.command 開頭的 `unset STORE_PATH`。bash 啟動時照環境裡的 `SHELLOPTS` 打開 `allexport`，之後每一次賦值都自動匯出，先 `unset` 也沒用（12/13 本機 bash 3.2 實測：環境帶 `SHELLOPTS=allexport` 時 `unset X; X=1` 之後子行程看得到 `X`，不帶時看不到）；讀進來的本機檔位置就會傳給 `npm install` 與開瀏覽器。要呼叫端自己把 `SHELLOPTS` 匯出、而且含 `allexport` 才會發生。完成條件：開頭加 `set +a`，補一題帶 `SHELLOPTS=allexport` 的行為題與突變；或決定不擋，就在註解劃界寫明呼叫端的殼層設定不在射程。值得做的時機：要從會開 `allexport` 的自動化腳本叫 start.command 時，或下次改啟動檔的環境清理時。 來源：[#771 掃描第 2 條][r771-scan]。 **12/24 結案**：start.command 開頭加 `set +a`，呼叫端的殼層開著自動匯出時，安裝與開瀏覽器也收不到位置。補一題帶 `SHELLOPTS=allexport` 的行為題，拿掉 `set +a` 就紅。
- **FIN-088｜start.command 考題的兩個小縫：夾具沒清宿主環境的 `STORE_PATH`、第一次啟動的無本機檔情境沒斷言開瀏覽器**。位置：test/start-store-file.test.js 的 `makeEntry`（`run()` 只在沒指定時刪 `STORE_FILE`）、題名含「呼叫端帶著 STORE_FILE 與同名的 STORE_PATH」那一題的無本機檔那半。宿主環境帶著 `STORE_PATH` 時，沒指定它的題目會繼承到；啟動檔開頭會清掉，所以現在不影響結果，拿掉那一行做突變時紅的題數會跟著宿主環境變（12/13 實測：拿掉那一行時，宿主沒帶 `STORE_PATH` 紅 2 題、帶著紅 5 題；不拿掉時兩種都全過）。無本機檔那半只斷言 npm 看到的，沒斷言 `u.opened`（日常啟動那一題有斷言）。完成條件：`run()` 沒指定時也刪 `STORE_PATH`；那半補 `u.opened` 斷言。值得做的時機：下次改這支考題檔時。 來源：[#771 掃描第 3 條][r771-scan]。 **12/24 結案**：`run()` 沒指定時也刪 `STORE_PATH`，拿掉啟動檔的 `unset STORE_PATH` 時，宿主有沒有帶著它都紅 2 題（原本沒帶紅 2 題、帶著紅 5 題）；沒有本機檔那半補了開瀏覽器的斷言，第一次啟動又沒有本機檔時不開瀏覽器會紅（原本不會）。

## 12/13 整批同步新增（6）

- **FIN-089｜Grok 掃描收尾時探到 `EPERM` 的判法，理財自己那一份跟套件不同**。位置：scripts/grok-scan.js 的 `killGroupAndWait`。套件 [#152][kit152] 把 `runGrokChild` 與 `runProbeCommand` 收尾時的 `EPERM` 改成「這一刻不明，在原本的收尾期限內照原本的間隔再探，探到 `ESRCH` 才算清空」（[Fable 代裁][r147-yi]）；理財自己的 `killGroupAndWait`（10/16 Sol 裁：最多重查三次、每次 50 毫秒，送 SIGKILL 回 `EPERM` 仍當場拒收）沒跟著改，兩邊判法不同。量到的是套件那兩處的殭屍暫態（12/12 量測記在套件 `BACKLOG.md`「Grok 有界子程序」那一條）；理財這一份在機器很忙時會不會因此誤拒，沒量。完成條件：判法跟套件一致，或寫明為什麼不同；改判法屬「讓檢查變鬆」，動手前照 owner-delegated 先問。值得做的時候：Grok 掃描在收尾時被判失敗、或要再用 Grok 正式掃描之前。 來源：[#772][pr772]（套件 #152 同步時登記）。 **2026-12-17 補**：Grok 座位已退役，但 `killGroupAndWait` 也是 Gemini 那一族在用的零件（FIN-127）。[#783](https://github.com/teacherjung/personal-finance-webapp/pull/783) 那天理財自己的考題兩場各紅一次，都是它送訊號拿到 `EPERM` 當場判失敗（`test/grok-scan-flow-review.test.js`、`test/gemini-native-transport.test.js`，單獨重跑都綠；第二場擋下一次推送）；這一條的判法差異就是原因之一。停損線試行期間照 FIN-127 不主動修，再擋一次推送或合併就先把 Gemini 那一族留不留列給本人。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-090｜提示「相依」那一格，Grok 正式複審與 Gemini 原生掃描只核形狀**。位置：scripts/grok-review.js 的 `depsSentenceOk` 與兩處呼叫（`prepareReview`、scripts/gemini-scan-native.js 重填比對那一段）；套件 tools/review-launch.js 寫 `launch.json`、`scan.json` 的兩處（套件檔：依 RULES D5 先在協作套件改）；另 scripts/gemini-review.js（Gemini 原生單輪複審）本來只核身分、版本、路徑那幾格，這一格跟級別、範圍、相關裁示等格子一樣沒核，裁示列為範圍外（[#772 掃描第 3 條][s772]）。這一格由送審產生器開樹後照實際做的寫，兩份紀錄都沒存，所以這兩支只核它整行是不是產生器寫得出來的句子，沒核是不是這一輪產生器真的寫的那一句（[Fable 代裁][r766-deps]，屬讓檢查變鬆）。完成條件：套件把這一格存進兩份紀錄（建議一併匯出「是不是產生器寫得出來的句子」的判斷）；理財加上「提示這一格等於紀錄這一格」的比對，自己抄的句子清單換成套件的判斷；形狀判斷不拿掉（紀錄那一格沒有別的東西可以交叉核對，只比相等的話，紀錄寫什麼提示就收什麼）；Gemini 原生單輪複審要不要也用同一個判斷核這一格，做這一條時一併決定（核了是變嚴，不必再問）。值得做的時候：套件下一次動到 `describeDeps` 的句子或寫紀錄那一段時一起做；或這兩條路有一條重新變成常用的複審或掃描入口之後（重新啟用不必先等它）。 來源：[#772][pr772]（整批同步時登記）。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-091｜Grok 正式複審時，盒內提示的「相依」那一句講的是盒外的審查樹**。位置：scripts/grok-review.js 把提示換成盒內說法的那一段（`converted`）、scripts/grok-scan.js 把 node_modules 複製進盒的那一段。盒子裡的 node_modules 是入口另外從發射端那棵樹（紀錄的 `root`）複製的，不是送審產生器替審查樹備的那一份；審查樹自己就有 node_modules（「沒有複製：…沿用它」那一句）時，那一句對盒子不成立（12/13 讀程式看到的，沒實跑）。完成條件：盒內提示的那一格照盒內實際的相依寫（像路徑那幾格一樣由入口換掉），或寫明那一句講的是盒外的審查樹。值得做的時候：要再用 Grok 正式複審之前。 來源：[#772][pr772]（[Fable 代裁][r766-deps]第 3 點第二條）。 **2026-12-17 不做了**：Grok 座位 2026-12-16 起退役（本人「不要Grok這個座位了」），Grok 正式複審不會再跑；`scripts/grok-review.js` 留著只當 Gemini 那一族的相依（[Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/783#issuecomment-7799305892)；FIN-127）。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-092｜送審產生器的隔離子程序（Grok、Antigravity）收尾，探到 `EPERM` 之後有三個邊界判不好（套件檔）**。位置：tools/review-launch.js 的 `runBoxChild` 收尾那一段（套件 #161 從 `runGrokChild` 改名；`finish` 裡的 `signalIfAlive` 與迴圈；現在只剩 Antigravity 的 `runAgyExec` 經它起子程序，Grok 的 `runGrokExec` 套件 #162 拆掉了，12/13 依 [#772 r2][r772-r2] 更正：原先只寫了 Grok；套件檔：依 RULES D5 先在協作套件改，套件 `BACKLOG.md`「Grok 有界子程序」那一條等下一支套件 PR 順手補一行）。套件 #152 把收尾時探到 `EPERM` 改成「這一刻不明、下一輪再探」，留下三個邊界（12/13 讀程式核實，沒實跑）：①一開始一直探到 `EPERM`、快到期限才探到活著時，送 SIGKILL 的時刻排在期限之後，來不及升級就判失敗；②期限前最後一圈送出 SIGTERM 或 SIGKILL 之後就離開迴圈、不再探，群組其實已清空也判成沒清空（不需要先探到 `EPERM`）；③送 SIGTERM 或 SIGKILL 回 `EPERM` 之後不再補送。三個都是往「判失敗」那一邊錯，不會把還活著的判成已清空，也不比主幹差（主幹探到 `EPERM` 當場判失敗）；開工體檢那一支（tools/preflight.js 的 `runProbeCommand`，套件 #158 拿掉了，下面的對照是它還在時讀的）SIGKILL 每圈補送、快到期限提早升級、迴圈外再補送並重探，沒有①②；③裡 SIGTERM 那一半它也有（送之前先記進 `termSentPids`，回 `EPERM` 也不補送），靠之後每圈的 SIGKILL 收（12/14 依[套件 #154 掃描第 4 條][s154]更正：原本寫「沒有這三個問題」）。完成條件：三個邊界各有考題（先紅後綠），判法跟開工體檢那一支一致，或寫明為什麼不同。值得做的時候：Grok 或 Antigravity 的掃描、Grok 正式複審在收尾時被判失敗之後；或套件下一次動到這一段時。 來源：[#772 掃描第 1 條][s772]。

- **FIN-093｜停掃的兩種寫法，設定樣板檢查只對一種放寬（套件檔）**。位置：tools/review-launch.js 的 `templateProblems` 最後檢查 `scanner` 各欄那一段（套件檔：依 RULES D5 先在協作套件改）。`scanner.participant` 填「無」、但 `scanner.tool` 沒填「無」又留著 `scanner.command` 時，送審產生器與開工體檢都當成停掃，這一段卻照常檢查 `scanner` 各欄：別的欄位清掉了就報「還沒填」。考題裡「participant 填無」的寫法把其他欄位都填「未設定」，碰不到這一種（12/13 讀程式核實，沒實跑）。往「多報錯」那一邊錯，不會漏擋。完成條件：兩種停掃寫法在這一段一樣對待，考題補「participant 填無、留著指令、清掉其他欄位」那一格。值得做的時候：本人要停掃之前；或套件下一次動到停掃判斷時。 來源：[#772 掃描第 2 條][s772]。

- **FIN-094｜Grok 正式複審核相關裁示時，仍一次抓完全專案留言**。位置：scripts/grok-review.js 的 `prepareReview`（`ask('allComments', …)` 那一行）。套件 #150（FIN-075）之後，待裁清單、待裁閘、送審產生器都改經 `platform.askAllComments` 一頁一頁抓、丟包只重抓那一頁；理財自己的這一支沒跟著改，網路不穩時整次準備會失敗（12/13 讀程式核實，沒實跑；Grok 正式複審目前沒在用）。完成條件：改經 `askAllComments`，考題比照套件那幾處（某一頁暫時斷線只重抓那一頁、重試用完照舊拒收）。值得做的時候：要再用 Grok 正式複審之前。 來源：[#772 掃描第 4 條][s772]。 **2026-12-17 不做了**：Grok 座位 2026-12-16 起退役（本人「不要Grok這個座位了」），Grok 正式複審不會再跑；`scripts/grok-review.js` 留著只當 Gemini 那一族的相依（[Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/783#issuecomment-7799305892)；FIN-127）。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

## 12/14 #775 掃描新增（3）

- **FIN-096｜agy 版本一致那一題只核「agy 版本號（」出現在 verified 任何位置**。位置：test/antigravity-scan-settings.test.js 題名含「--agy-version 跟 Antigravity 列 verified 記的實測版本一致」那一題（套件 kit-only/antigravity-scan-settings.test.js 同一題同寫法）。#775 起 verified 依時間累積多版（12/14 那段在前、12/11 那段在後），這一題只斷言「agy <釘的版本>（」出現在任何位置：把 `--agy-version` 退回 1.5.29 仍過（那一版 12/11 量過；本機裝的是別版時，箱子核到版本號不同會拒絕啟動），之後若有句子寫到「agy X.Y.Z（」但不是實測，也會被當成實測紀錄（讀程式核實，沒實跑）。完成條件：改成斷言 verified 開頭那一段的版本（`^\d{4}-\d{2}-\d{2} 在本機 agy (\d+\.\d+\.\d+)（`）等於 `--agy-version`，補突變（釘值改成後段的舊版要紅）；套件那一題另在套件改。值得做的時機：下次重釘 agy 版本或改 verified 的寫法時。 來源：[#775 掃描第 5 條][r775-scan]。 **2026-12-17 補**：[#783](https://github.com/teacherjung/personal-finance-webapp/pull/783) 把 `--agy-version` 重釘成 1.5.32，條件到了；這一題考的是掃描座位的設定，屬停損線那一族（試行到 2027-02-11），照停損線不主動修、記在這裡；停損線到期後下一次重釘時做（[#783 掃描第 2 條](https://github.com/teacherjung/personal-finance-webapp/pull/783#issuecomment-7800776763)）。
- **FIN-097｜隔離箱核 agy 版本只看版本號、拒絕清單只寫 /private 開頭的箱子路徑（套件檔）**。位置：tools/review-launch.js 的 `agyVersionInBox`（取 `agy --version` 輸出裡第一個「主.次.修」）與 `runAgyExec` 組單次 `--settings` 拒絕清單那一段（箱內 home、bin、tmp 只寫解開符號連結後 `/private/var/…` 那一種）（套件檔：依 RULES D5 先在協作套件改）。同一個版本號換了執行檔、或版本號帶後綴（例如 1.5.30-beta.1）都會被當成登記的那一版（讀程式核實，沒實跑；已寫進 `Antigravity` 列 `promptOnly`）。拒絕清單少了拿掉 /private 的寫法：12/14 在 1.5.30 量過那種寫法也被拒絕規則擋下，但那是 agy 自己的行為，換版要重量。完成條件：核版本改成比對整個版本字串（或另核執行檔雜湊並登記），拒絕清單把 `/var/…` 那一種也寫進去（比照 `/etc` 與 `/private/etc`），各補考題。值得做的時機：agy 出了帶後綴的版本，或下次改隔離箱的版本檢查或拒絕清單時。 來源：[#775 掃描第 3、4 條][r775-scan]。
- **FIN-098｜agy 自己換版的來源沒查清楚**。位置：本機的 agy（`~/.local/bin/agy`）；docs/project-collaboration.md「用 agy 之前」那一項。12/14 12:58 帶著 `AGY_CLI_DISABLE_AUTO_UPDATE=1`、用平常的家目錄跑 `agy models` 的同一分鐘，執行檔被換成 1.5.30，是誰換的沒查。掃描前那兩個查核（`agy mcp list`、`agy plugin list`）也要在箱外用平常的家目錄跑，同樣可能碰上；換成暫存家目錄看到的是空設定，查了等於沒查。換了版本號，箱子核到不同就不啟動，代價是重量之前的掃描都記「未執行」（版本號相同的情況見 FIN-097）；〔後話〕2026-12-17 起掃描只用凍結副本（套件 #159，本專案 #783 同步），日常 agy 換版不再讓掃描停擺，剩下的是「查核用平常的家目錄跑時會不會被換版」。套件那邊同一件記在套件 BACKLOG（[套件 #154 掃描第 3 條][s154]）。完成條件：查出換版的來源（agy 自己的紀錄在 `~/.gemini` 底下，含帳號 email，讀之前先想好怎麼濾），找得到關掉的方法就寫進「用 agy 之前」。值得做的時機：agy 下一次又自己換版時。 來源：[#775 掃描第 4 條][r775-scan]。

## 12/15 #776 自審新增（1）

- **FIN-099｜提醒牆把訂閱、保單、卡片名稱直接放進字串，名稱存成物件時總覽整頁讀不到**。位置：lib/derive.js 的 `computeReminders`（訂閱「將於一週內續費」等句的 `「${sub.name}」`，保單、卡片同型）。名稱欄沒有型別規格，經 API 或備份可存成 `{"toString":null}` 這種物件，放進樣板字串會拋錯，`/api/summary` 回 500。12/15 用合成資料量到：主幹上續費在 3 天後就會壞、10 天後不會（提醒只看 7 天內）；#776 的時間軸那一段已改成不是文字就當空字串，提醒牆這一段沒動。完成條件：提醒牆用到的使用者文字欄都先轉成安全文字，加一題用 `JSON.parse` 造的物件名稱考題。值得做的時機：下一支動到 `computeReminders` 的 PR。 來源：#776 送審前自審。 **12/24 結案**：文字欄存成轉不成文字的物件時，總覽照樣打得開，沒有名稱的寫「（未命名）」。原本用假資料一欄一欄試，有九個欄位會讓總覽讀不到：訂閱、卡片、保單的名稱與編號、被保險人、帳戶與配置目標的資產類別。考題在 test/derive-reminders.test.js、test/overview.test.js。

## 12/16 #776 掃描與裁示新增（5）

- **FIN-102｜付款時間軸每一項只列下一次，同一項在 30 天內的第二次不列（已裁維持）**。位置：lib/derive.js 的 `computeUpcomingPayments`；要改就連 public/modules/subscriptions.js 的 `timelinePoints`、說明窗（public/modules/upcoming-payments.js 的 `UPCOMING_INFO`）與契約「未來付款時間軸」一起看。12/16 Fable 在 `01d2ff8` 量到：每一個繳款日（或月繳的訂閱）一年裡平年 7 天、閏年 6 天會碰上，後面那一次都落在第 28〜30 天；卡費沒有金額，那幾天只是「另有幾筆卡費」少 1，月繳的訂閱合計少一期。訂閱那一半要往後推，有現成的推進函式（public/modules/subscriptions-model.js 的 `rolledNextCharge`）；保單的下次繳費日是手填的，沒有推進機制。完成條件：先重新裁示，再照裁示改計算、說明窗、契約與考題。值得做的時機：本人說想照這張卡估「這 30 天要準備多少錢」；或要把 30 天拉長；或卡費開始帶金額。 來源：[#776 掃描第 1 條][r776-scan]、[Fable 裁示][r776-fable]。
- **FIN-103｜付款時間軸三個判斷沒有獨立考題**。位置：lib/derive.js 的 `computeUpcomingPayments`：卡片那段的 `dd < 1`（繳款日留空存成 null 時 `Number(null)` 是 0，靠這一道擋）、訂閱那段的 `sub.status === 'ending'`（只帶「即將停用」狀態、沒填停用日的訂閱）、排序第三鍵 `localeCompare`（同一天同一類兩筆照名稱排）；考題在 test/upcoming-payments.test.js。12/16 在樹外複本量到：三個各自拿掉，該檔考題都照樣全過；拿掉 `dd < 1` 時，繳款日留空的卡會冒出一筆月底的繳款日（現版不列）。完成條件：各加一筆本題專屬資料（繳款日 null 與 0、只帶即將停用狀態的訂閱、同一天同一類兩筆名稱反序），拿掉那一個判斷要紅。值得做的時機：下一支動到 `computeUpcomingPayments` 或這支考題的 PR。 來源：[#776 掃描第 2、3 條][r776-scan]、[#776 Codex r2 第 1 條][r776-r2]。 **12/24 結案**：三個判斷各補了專屬資料（繳款日 null 與 0、只帶「即將停用」沒填停用日、同一天同一類的兩筆），各自拿掉都會紅。程式沒有改。
- **FIN-104｜總覽頁接上時間軸與「怎麼算的？」說明鈕那兩行沒有考題**。位置：public/modules/dashboard.js 插入 `upcomingPaymentsHtml(...)` 那一行與呼叫 `wireUpcomingInfo()` 那一行；test/upcoming-payments.test.js 只測純函式與樣式檔。拿掉任一行，時間軸不見或說明鈕點了沒反應（鐵則 12）；掃描讀程式說考題不會紅，全卷沒跑過。完成條件：比照 test/monthly-review-card.test.js 對 dashboard.js 的接線題補一題，拿掉任一行要紅。值得做的時機：下一支動到 dashboard.js 的 PR。 來源：[#776 掃描第 4 條][r776-scan]。 **12/19 結案**：test/daily-numbers-ui.test.js「付款時程接在畫面上」那一題守住這兩行，拿掉任一行會紅。
- **FIN-105｜時間軸「怎麼算的？」滑過不會變色（畫面，等本人決定）**。位置：public/styles.css 的 `.upc-head > .info-link`：它設了顏色，權重跟 `.info-link:hover` 一樣、又排在後面，把滑過變色蓋掉；別處說明鈕補回滑過變色的寫法見同檔 `.sec-info-row .info-link:hover`。完成條件：本人看過要不要跟其他說明鈕一致；要的話補一行 `.upc-head > .info-link:hover`。值得做的時機：本人驗收 #776 畫面時。 來源：[#776 掃描第 5 條][r776-scan]。 **12/19 結案**：時間軸改成表格後，說明鈕改叫「計算方式」、不再自己設顏色，滑過跟別處一樣會變色；新排版本人看過同意。
- **FIN-106｜時間軸遇到形狀不對的資料：多長出 class、寫出不存在的日期、整頁讀不到**。位置：public/modules/upcoming-payments.js 的 `upcomingPaymentsHtml`（列的 class 用原始 kind，含空白會多長出一個 class）與 `upcomingDateLabel`（只看形狀、不驗真實日期，`2026-02-30` 寫成「2/30（一）」）；lib/derive.js 的 `computeUpcomingPayments` 讀訂閱、保單日期時多包的 `String(...)`（日期欄是 `{"toString":null}` 這種物件會拋錯，`/api/summary` 讀不到）。12/16 用合成資料量到三件都會發生。正式路徑：kind 由後端給三種之一；日期欄經 CRUD 有日期欄規格（lib/schema.js），備份還原等其他寫入路沒逐一核。完成條件：class 用收斂後的種類、日期標籤先驗真實日期、拿掉多包的 `String`，各補一題。值得做的時機：處理 FIN-099 時（同族：使用者資料不是文字時整頁壞），或下一支動到這兩個檔的 PR。 來源：[#776 掃描第 6 條][r776-scan]。 **12/19 部分完成**：前兩件隨「點一列直接編輯」做掉：認不得的種類不再進 class、不存在的日期照原文寫；剩 lib/derive.js 的 `String(...)` 那一件。 **12/24 結案**：剩下那一件也做了：時間軸讀訂閱、保單的日期時不再先包 `String(...)`，不是文字的日期那一筆不收、也不拋錯，補了考題。

## 12/16 #777 裁示與掃描新增（10）

- **FIN-100｜帳單只印「利息」的循環利息，會落在「其他利息」、少一個紅色警告**。位置：lib/card-fees.js 的 `FEE_KINDS` 循環利息那一條。照裁示刻意往安靜那一邊錯：原文分不出是哪一種，就不承諾「準時繳清就不會有」，說明窗照實講分不出來。同型：退回的利息原文沒寫「循環」（例如「利息減免」退的其實是循環利息），會抵在其他利息那一類，「可避免」那個數字不會跟著降。完成條件：拿到某家銀行真的只印「利息」的帳單，確認那一列是哪一種，再決定那家要不要另外認。值得做的時機：看到某家銀行真的這樣印時。 來源：[#777 Fable 裁示（利息分兩類）](https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7742824329)。

- **FIN-101｜費用合計是 0 或負數、或有退回的可避免費用時，卡片頁與匯入完成窗的字樣與紅框不順**。位置：public/modules/card-fees-view.js 的 `cardFeesPanelHtml` 標題句與 `importFeesHtml` 第一行。年費在 12 個月窗口外、退回的那筆在窗口內時，卡片頁寫「銀行從你的卡收走 −1,800 元」；同一期先收後退時寫「收走 0 元」「這期帳單有 2 筆費用，共 0 元」。Fable 核裁示時用合成資料量到；「年費減免」這種寫法在 #777 修正之前就會走到。紅框也一樣（[#777 掃描第 1 條][r777-scan]，讀程式核的）：匯入完成窗只要有一筆是循環利息或違約金就掛紅框、講「下期準時繳清就不會再出現」，連銀行退回的負數也算；卡片頁看可避免的淨額，大於 0 才掛紅框——窗口外的違約金在窗口內退回、本期又有循環利息時，淨額變負、紅框和那句警語消失，下方的紅色標籤還在。改字與紅框屬畫面，要本人決定。完成條件：本人選好合計是 0 或負數、或有退回時要怎麼寫、紅框看什麼，照改並補考題。值得做的時機：本人驗收 #777 時一起看。 來源：[#777 Fable 裁示（退回的年費）](https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7742822966)。

- **FIN-107｜不是晚繳造成、原文也沒寫「提前」的違約金，會被當成逾期違約金標紅**。位置：lib/card-fees.js 的 `feeKindOf`（「提前」那一行）與 `FEE_KINDS` 違約金那一條。照裁示只把原文同時有「提前」和「違約金」的分到其他手續費；別的名目沒量過、照違約金算（紅色、算進可避免）。同型：提前清償的費用如果印成「處理費」，現在完全不會被點名；「提早」之類同義寫法沒加。另一個同型（[Fable 裁示（簽帳金融卡）][r777-fable-debit] 量到）：信用卡帳單上一般消費的店名帶到費用字樣（合成例子「合成違約金代收」），整筆會被當成費用；這是「照原文字樣挑」本來就有的限制。完成條件：拿到真帳單上有這種列時，照那家的印法決定加哪個字樣或要不要另開一類，補考題；動判準前先重新裁示。值得做的時機：拿到印著這種列的真帳單時。 來源：[#777 Codex r3 第 1 條][r777-r3]、[Fable 裁示][r777-fable-r3]。

- **FIN-108｜費用點名遇到文字欄不是文字的資料會讀不到**。位置：lib/card-fees.js 的 `feeItem`（`String(t.account)` 等）與 `feeKindOf` 退回顯示名那一段。交易的 account、note、id 與卡片名稱沒有型別規格，經 API 或備份可存成 `{"toString":null}` 這種物件；12/16 用合成資料量到 `summarizeCardFees` 會拋錯，`GET /api/card-fees` 因此回 500（卡片頁那一格顯示讀不到、卡片照常）。掃描另說卡片名稱是這種物件時，匯入含費用的帳單會在點名那一步失敗（讀程式核的，沒跑）。同族：FIN-099、FIN-106。完成條件：用到的使用者文字欄都先轉成安全文字，補一題用 `JSON.parse` 造的物件。值得做的時機：處理 FIN-099 時一起做，或下一支動到 lib/card-fees.js 的 PR。 來源：[#777 掃描第 3 條][r777-scan]。 **12/24 結案**：費用點名讀交易的文字欄一律先過 `textOf`，讀不出來的那一格留空，補 `{"toString":null}` 這種物件的考題。匯入與整批改卡寫進明細、回給畫面的卡名也先過它：掃描找到卡名在預覽之後才變成這種物件時，帳單匯進去了、完成窗卻開不出來。

- **FIN-109｜匯入預覽對繳款列也貼費用標籤**。位置：lib/services/statement-import.js 的 `stmtDupFlag`（每一列都跑 `feeKindOf`）與 public/modules/transactions-import.js 的預覽列。繳款列（`isCardPayment`）不能勾、不會匯入，但原文若同時帶費用字樣，預覽會同時貼「繳款」與「費用・…」，完成窗與卡片頁都不會有它（讀程式核的，沒跑；沒有真帳單印過這種列的證據）。完成條件：繳款列不掛費用標記，補一題。值得做的時機：拿到真帳單上有這種列，或下一支動到 `stmtDupFlag` 的 PR。 來源：[#777 掃描第 4 條][r777-scan]。

- **FIN-110｜費用點名自己判斷「是不是卡片帳本」，沒用共用的 `isCardTx`**。位置：lib/card-fees.js 的 `txFeeKind`（只看 `ledger === 'card'`）；共用判準在 public/modules/categories.js 的 `isCardTx`（也收沒有 ledger、source 是 stmt 的舊列）。本機開庫時會把舊列補上 ledger，本機沒差；雲端版（暫停中）沒有這一步。12/16 用合成資料量到沒有 ledger 的舊帳單列不算進合計。完成條件：改用 `isCardTx`（簽帳金融卡那一條接在它後面），補一題舊列。值得做的時機：雲端版恢復時，或下一支動到 `txFeeKind` 的 PR。 來源：[#777 掃描第 5 條][r777-scan]。 **12/24 結案**：改用 `isCardTx`，簽帳金融卡那一條接在它後面；補一題舊列。

- **FIN-111｜費用點名缺三種考題**。位置：test/card-fees.test.js、lib/routes/statement.js、public/modules/transactions-import.js。`GET /api/card-fees` 沒有經真 HTTP 的題（本機回實際資料、雲端 401 與租戶隔離）；匯入窗預覽與完成窗的接線沒有題；test/card-fees.test.js 幾題在題內重設 `STORE_FILE`，但 lib/store.js 只在第一次載入時讀它，後面的設定沒有作用（那幾題不開庫，所以不影響結果）。後果：路由漏 await（鐵則 8①）或傳錯參數，現有考題攔不住（掃描讀程式核的）。完成條件：補一題真 HTTP、一題匯入窗接線，`STORE_FILE` 改在檔頭設一次。值得做的時機：下一支動到這幾個檔的 PR。 來源：[#777 掃描第 6 條][r777-scan]。 **12/24 施工**：本機的部分做完：補一題經真伺服器的 `GET /api/card-fees`、一題匯入窗接線，`STORE_FILE` 改在檔頭設一次。還剩雲端的 401 與租戶隔離，等雲端版恢復時補。

- **FIN-112｜銀行對帳單匯入完成時，不點名簽帳金融卡的國外交易服務費（只有卡片頁會列）**。位置：lib/services/bank-import.js 的 `importDebitCardLedgerToDb`（沒用 `importRowsToDb` 回的 `fees`）與 public/modules/cashflow-model.js 的 `bankCardLedgerDoneText`。那份 `fees` 是蓋 `bankBatch` 之前照字樣算的，要用得蓋完重算；完成畫面的字要本人看。完成條件：蓋完 `bankBatch` 後重算、完成畫面點名，補考題。值得做的時機：本人的金融卡帳單真的出現不是 0 的服務費，或本人說想在匯入當下看到。 來源：[Fable 裁示（簽帳金融卡）][r777-fable-debit]。

- **FIN-113｜金融卡帳單上印了外幣欄位的列讀不出服務費，不會另立一筆**。位置：lib/bank-statement.js 的 `parseTaishinDebitCardRows`（中間多於一格時不猜）。消費分析與費用點名都看不到那筆服務費；說明窗照實講「讀不出」。完成條件：照真帳單的印法讀出服務費，補考題，並把說明窗「讀不出」那句拿掉（契約有寫要一起改）。值得做的時機：拿到真的有外幣消費的金融卡帳單、量到那一列怎麼印。 來源：[Fable 裁示（簽帳金融卡）][r777-fable-debit]。

- **FIN-114｜費用合計的小數四捨五入沒有考題**。位置：lib/card-fees.js 的 `sum`（卡片頁合計）與 public/modules/card-fees-view.js 的 `importFeesHtml`（匯入完成窗合計），兩處都四捨五入到分；test/card-fees.test.js。拿掉卡片頁那一處的四捨五入，考題照樣全綠（[#777 Codex r5][r777-r5] 清單第 1 項；r4 也交過，那時漏記）。現版 Codex 實量 `0.1 + 0.2` 合計得 `0.3`，沒有使用者受害。完成條件：兩處各補一題小數合計，拿掉四捨五入要紅。值得做的時機：下次修改費用加總。 **12/24 結案**：卡片頁與匯入完成窗各有一處四捨五入，補一題小數合計，拿掉哪一處都會紅。

## 12/16 #778 複審與掃描新增（4）

- **FIN-115｜前十考題的成交正負對稱、合計是 0，分不出已實現損益總額有沒有被前十截斷**。位置：test/portfolio-calculations.test.js 的「交易摘要獲利、虧損各列前十」那題（「不受名單長度影響」那條斷言）。把總額改成只加前十名，這題照樣綠（[#778 Codex r3][r778-r3] 觀察 1）。值得做：下次動已實現損益合計或排名資料流時；補一組被排除名次淨額不是 0 的資料，確認同一個突變會紅。 **12/24 結案**：考題裡的虧損改成比獲利大，合計是 -1,200。把合計改成只加前十名會算成 -1,000，這題就紅；改之前的考題碰到同一個改壞照樣綠。

- **FIN-116｜「完整交易」彈窗照原字串排序，八碼與 ISO 日期混在一起時順序錯**。位置：public/modules/portfolio-details.js 的 `tradesModalHtml`（`localeCompare` 直接比原字串）。成交紀錄跨次累積，IBKR Flex 的日期格式若在兩次同步之間改過，同一年的八碼日期會排在 ISO 日期前面；金額不受影響。值得做：Flex 日期格式改過、或下次動這個彈窗時；日期先換成同一種寫法再比。來源：[#778 掃描][r778-scan] 第 2 條。

- **FIN-117｜交易摘要標題的期間自己剝連字號認日期，跟合併用的 `ibDate` 寫法不一樣**。位置：public/modules/portfolio-activity.js 的 `tradeSpanLabel`。連字號在怪位置的字串（例如 2026-0115）會被當成日期，前後帶空白的合法日期反而漏掉；IBKR 不會給這兩種寫法。值得做：成交日期的來源不只 IBKR、或要把前後端的日期解析收成一份時。來源：[#778 掃描][r778-scan] 第 3 條。 **12/24 結案**：標題認日期的寫法改成跟 `ibDate` 一樣：前後帶空白的認得，連字號在怪位置的不當成日期。兩邊還是各寫一份（瀏覽器載不到後端那支），由一題拿同一張日期表比兩邊。

- **FIN-118｜A4 報表的「交易摘要」沒印成交期間，也沒有活動卡那句「兩者期間可能不同」**。位置：public/modules/portfolio-report.js 的 `buildPortfolioReport`（交易摘要那一節）。成交跨次累積後，印出來的已實現損益緊接在只標最近一次報表期間的「IBKR 現金流」下面，讀的人可能當成同一段；數字本身沒錯。改畫面要先給 William 看。值得做：William 開始列印 A4 報表、或下次動 A4 報表時。來源：[#778 掃描][r778-scan] 第 4 條。

## 12/17 William 回報時一併查到（1）

- **FIN-122｜表單裡有給 `step` 的數字欄，原本的值比 step 更細時，改成別的值會被瀏覽器擋下**。位置：public/modules/portfolio-forms.js 給了 `step: '0.01'`／`'0.1'` 的 11 個欄位（含持股的「購買均價」「現價」、觀察清單的「目標買價」、估值與換匯門檻）。瀏覽器從欄位原本的值起算 step：例如原值 187.3412、step 0.01 時，改成 190.5 會被擋、表單送不出去。沒給 step 的數字欄由 `public/app.js` 的 `openForm` 預設寫 any，不在這條；這幾欄沒一起改，因為 step 也決定上下箭頭一次跳多少。原值會不會真的比 step 細（例如 IB 同步進來的均價）沒量過。值得做：有人回報、或要整理持股與觀察清單表單時；修法方向：改成 any，或開窗時把原值修整到 step 的格點上。來源：William 12/17 回報銀行帳戶餘額改不成 0 時一併查到（「你能不能幫我排進代辦修正錯誤」）。

## 12/17 個股算進國家上限時新增（4）

- **FIN-129｜同一家公司有兩個代號時，個股上限分開算**。位置：public/modules/portfolio-risk.js 的 `stockExposureBySymbol`（以代號彙總）、public/modules/portfolio-companies.js。兩種股別（GOOG／GOOGL）或本國股加 ADR 各占 4% 時不會提醒，前 20 大則合併算。完成條件：改成以公司彙總，前後端、凍結名單與研究頁同一口徑，並補考題。值得做：有人同時持有同一家公司的兩個代號時。

- **FIN-130｜兩家公司撞同一個代號時，研究內容、研究卡片、官方財報與交易紀錄仍只認代號**。位置：lib/schema.js 的 `researchSymbolExists`（一個代號一份研究）、public/modules/portfolio-research.js 的 `researchHoldings`（兩家都在個股層時併成一張卡）、lib/routes/stock-fundamentals.js、public/modules/stock-research-view.js 的 `stockResearchTrades`。例：倫敦的 COST 研究頁會讀到美國 Costco 的官方財報。持股、占比、現價與上限已照幣別分開。完成條件：研究、財報與交易也帶幣別，或撞名的那一家不顯示官方財報。值得做：有人把撞名的那一家放進個股層時。來源：[#784 Codex r1](https://github.com/teacherjung/personal-finance-webapp/pull/784#issuecomment-7804853726) 修正時盤到的同族。

- **FIN-131｜IB 同步只用代號找持股，兩家公司撞同一個代號時會互相蓋掉**。位置：lib/services/ib-sync.js 的持股比對迴圈與 `missing`。同一份報表裡有同代號、不同幣別的兩家時，後一列會蓋掉前一列的股數、價格、均價與幣別，前一家就從淨資產與上限裡消失；庫裡原本手填的那一家被蓋掉後，使用者選過的國家還留著，會算到錯的國家；賣掉其中一家也不會列進「可能已出清」。完成條件：兩檔都留著、各記各的，舊持股沒記幣別或記錯時不會重複建立，並補考題。原本寫「代號加幣別一起比對」，12/23 量到不夠：同幣別也會撞（美國與倫敦的 SMH 都用美元報價），手動輸入的持股代號跟報表一樣時也會被蓋掉；要怎麼認出是哪一檔，題目在 [#824](https://github.com/teacherjung/personal-finance-webapp/pull/824#issuecomment-7999295751)。值得做：本人 12/23 已選要修。來源：[#784 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/784#issuecomment-7807184557) 第 2 條。

- **FIN-132｜同一檔沒加碼、只改層或更正國家，仍會問「凍結加碼」**。位置：public/modules/portfolio-forms.js 的 `holdingSubmission`（`identityChanged` 一個開關同時管個股、國家、股票總曝險三條）。例：把 ETF 從個股改回衛星時，若股票總曝險已超標就會跳確認；按確定照樣存得進去，數字不受影響。完成條件：先裁「同一檔、股數沒增加時，原本就算在那條上限裡的要不要再問」（會動到 test/portfolio-forms.test.js「改進個股層仍要重新檢查」那題的預期），再改。值得做：總曝險或某國超標期間要整理一批持股的層時。來源：[#784 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/784#issuecomment-7807184557) 第 3 條。

## 12/18 登記（1）

- **FIN-133｜statement-pipeline 的架構題自己遞迴列檔**。位置：test/statement-pipeline.test.js「架構題｜會把交易明細拿掉的地方寫死」用 `readdirSync` 遞迴列 lib 的 .js；docs/contracts/cloud-security.md「修法兩層」那一段要求架構掃描題的檔案清單一律用 `git ls-files --cached --others --exclude-standard`（經 `lib/git-env.js` 的 `gitEnv()`）。後果是推論、沒有重現：lib 內若有被 Git 忽略的副本，可能假紅。完成條件：改用契約那種列法，題目範圍不變。值得做：擴大掃描根、增加忽略目錄，或本機真的假紅時。來源：[#781 Codex r7](https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7809112744)（P3、非阻擋）。 **12/24 結案**：改用契約那種列法（`libFiles()`），題目範圍不變。假紅這次重現了：lib/ 裡放一個被 Git 忽略的副本，改之前會紅、改之後不會。

## 12/18 #786 掃描新增（5）

- **FIN-134｜更新報價時，「要不要存匯率」和「哪個幣別沒抓到」是兩個判準**。位置：public/modules/portfolio-quotes.js 的 `saveFx` 與 `fxFailed`。英鎊或日圓的報價物件在、但四捨五入後無效時，畫面說匯率沒抓到，卻仍送出一次匯率儲存；送出去的是畫面上原本的值，別的分頁或背景更新若剛存了較新的匯率，會被蓋回舊值（函式層重現過，瀏覽器的實際時序沒量）。完成條件：`saveFx` 跟 `fxFailed` 用同一個判準，補「報價物件在、數值無效」的考題。值得做：下次改報價寫入時。來源：[#786 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/786#issuecomment-7818295870) 第 1 條。 **12/23 結案**：跟 FIN-141 同一支。存不存改看這次有沒有任何一種有效的匯率，跟點名沒抓到的用同一份結果；三種匯率各自有沒有抓到的八種組合在 test/portfolio-quotes.test.js。

- **FIN-135｜編輯卡費存檔後的「以後會自動歸到」，在後端不學或不套用的另外三種情況仍會出現**。位置：public/modules/transactions.js 的存檔提示、lib/services/learning.js 的 `learnFromStmtEdit` 與 `applyLearned`。三種：消費說明改成含「國外交易服務費」；帳單原文是服務費、被自訂店名規則改了名；店名落在保留字。完成條件：後端回報這次有沒有學，前端照回報講；不在前端再抄一份判斷式。值得做：下次動這條提示或學習規則時。來源：[#786 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/786#issuecomment-7818295870) 第 2 條。

- **FIN-136｜選卡窗的機構名與末四碼跳脫了兩次**。位置：public/modules/transactions-import.js 的 `openCardChoice`（public/app.js 的 `openForm` 已經會跳脫欄位標籤）。名稱含 `&`、引號或角括號時，畫面印出跳脫碼；沒有少跳脫。完成條件：標籤交給外殼跳脫一次，補含特殊字元的考題。值得做：下次動選卡窗時。來源：[#786 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/786#issuecomment-7818295870) 第 3 條。

- **FIN-137｜槓桿不到 1.1 倍時，斷頭距離太近不會提醒**。位置：lib/derive.js 規則 7 的 `ib-leverage`（門檻 `over || lev >= 1.1`，`mcDist < 40` 才升成危險）；總覽的融資槓桿格靠這則提醒寫紅字。只有維持率設到約 85% 以上才會遇到：1.07 倍、維持率 90% 時，斷頭距離剩 34.6%，提醒清單沒有這一條；預設維持率 25% 遇不到。完成條件：先裁不到 1.1 倍時，斷頭距離多近要提醒，再改並補考題。值得做：維持率要設得很高時，或下次調整融資提醒條件時。來源：[#786 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/786#issuecomment-7818295870) 第 4 條。**12/23 前半做完**：原本連「上限訂在 1.1 倍以下、已經超過了」也不提醒，本人回「要改。」，改成超過上限就提醒（融資槓桿那一支）。

- **FIN-138｜認不得的 Excel 卡片帳單也會走到「改請 AI 讀」**。位置：lib/services/statement-import.js 的 `previewAuto` 與 `aiCardRoute`、public/modules/transactions-import.js 的上傳流程。最後以 PDF 讀取或鑰匙的錯誤收場，蓋掉原本的「認不得這份帳單」；不會寫進帳本，也到不了模型。完成條件：先看檔案種類再決定要不要問 AI，Excel 保留原本的訊息，補考題。值得做：下次動卡片匯入時。來源：[#786 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/786#issuecomment-7818295870) 第 5 條。

## 12/18 轉正式不重考時新增（2）

- **FIN-139｜雲端兩個 job 沒有設時間上限**。位置：.github/workflows/ci.yml 的 `deploy-runtime` 與 `dev-machine`（套件範本 templates/ci-github.yml 有 `timeout-minutes`）。某一場卡住時要等到平台預設的上限才結束。必過的 `deploy-runtime` 卡住時，合併指令等不到會不放行，不會誤放；`dev-machine` 不是必過檢查，卡住不擋合併。完成條件：兩個 job 各加 `timeout-minutes`，值要高過量到的最長一場並留餘裕，補一題釘住。值得做：真的遇到卡住不結束的場次時。來源：實作者依 12/17 全盤評估登記（評估報告不在倉庫裡，沒有公開連結）；登記它的那一支只做轉正式不重考，沒有一起做。 **12/24 結案**：照[裁示](https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8005534315)兩場都訂 30 分鐘。量了 12/19 到 12/23 的 120 場：必過的那一場最長 14.7 分，不擋部署的那一場最長 22.7 分。考題只收整數 30。
- **FIN-140｜ci.yml 沒寫「本機試合」跟雲端那一場差在哪**。位置：.github/workflows/ci.yml 的 `types` 上方那段、
  docs/github-branch-protection-setup.md 講 `ready_for_review` 不訂的那一句。現象：主幹前進時接手的跨PR試合併閘在開發機上跑，
  系統與 Node 版本跟雲端必過的那一場不同，也不跑依賴安全通報；這個差別只寫在那一支的 PR 說明，檔案裡沒有。
  值得做的時候：下次有人改那段註解，或真的發生「合併前都綠、合進主幹那一場才紅」。
  完成條件：那段註解補一句劃界，只寫量得到的差別，不寫「以前轉正式那一場會考到最新主幹」（查過場次紀錄，多數沒有）。
  來源：登記它的那一支的掃描第 3 條。 **12/24 結案**：ci.yml 的 `types` 上方補一行：作業系統與 Node 版本跟著開發機走，也不跑依賴安全通報；設定說明那一句指過去。

## 12/18 日常數字不誤導時新增（3）

- **FIN-141｜投資組合「更新報價」會把沒抓到的英鎊、日圓舊值寫回**。位置：public/modules/portfolio-quotes.js 的 `portfolioQuoteWritePlan`（`fxTwd` 先複製畫面上那份設定再蓋上抓到的）與投資組合頁的呼叫點。某一種沒抓到時，送出的 `fxTwd` 仍帶開頁時的舊值；別的分頁在這中間存了新值，會被蓋回舊的。設定頁的「立即更新」已改成只送抓到的幣別。完成條件：投資組合頁也只送抓到的幣別，補一題「中間有別處存新值、按完仍在」。值得做：下次動投資組合報價更新時。來源：[#790 r1](https://github.com/teacherjung/personal-finance-webapp/pull/790#issuecomment-7835793223) 第 2 條。 **12/23 結案**：`portfolioQuoteWritePlan` 不再收畫面上的設定，只放這次抓到的幣別，設定頁「立即更新」用同一份。整頁考題的設定那一條走真的後端：頁面開著的時候別處存了新的英鎊，按完仍在（test/portfolio-page.test.js）。
- **FIN-143｜設定頁較早發出的整頁重畫晚回來，會把剛存好的格子畫回舊值，再按儲存就寫回去**。位置：public/modules/settings.js 的 `renderSettings`（讀取序號只擋更晚發出的讀取，不擋讀取期間有別的寫入）與各卡的儲存。某一格存好之前發出的重畫在存好之後才回來，那格顯示舊值；之後再按同一張卡的儲存，舊值會寫回存檔（Fable 實跑：預備金月數、換匯區間上緣都重現）。匯率那一行已在 #790 用「存好時記下回應與讀取序號」處理，同一張卡另外三格與其他卡沒有。完成條件：`PUT /settings` 本來就回整份設定，照同一個判準整頁套用，補各卡「重畫先發出、儲存先回來」的考題。值得做：下次動設定頁的儲存或重畫，或有人回報設定自己變回去。來源：[#790 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/790#issuecomment-7839934259) 待辦甲。 **12/23 結案**：重畫讀資料的途中，同一個瀏覽器分頁有設定存檔（不分哪一頁送出）還沒有結果或剛有結果，就等它有結果、把設定重讀一次才畫；登記在全站共用的 `api`，只認存設定與清除記住的帳單密碼，每次存檔最多等到送出後 5 秒（Chromium 自己把讀取排在存檔後面的時間不算在內）。#790 那份匯率專用的記錄一併收掉。原完成條件「照同一個判準整頁套用」照字面做會出新的錯，[#820 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/820#issuecomment-7974308635)改成等存檔、重讀。同一支另修掃描找到的一種：較晚那次重畫已經畫上去之後，較早那次的讀取才失敗，不再把畫面換成「載入失敗」（[#820 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/820#issuecomment-7983158400)）。考題在 test/settings-stale-redraw.test.js；剩下的情形見 FIN-144，重畫讀取失敗的見 FIN-163。
- **FIN-144｜設定頁開著時，別處改了同一格，畫面不會跟著變，這時按儲存會把畫面上的舊值寫回存檔**。位置：public/modules/settings.js 的 `renderSettings`（打開或重畫時才讀設定）與各卡的儲存；規則在 docs/contracts/frontend-features.md「設定頁的存檔與整頁重畫」。別處指三種：別的瀏覽器分頁或裝置；離開的那一頁在切過來之後才送出的存檔（投資組合頁更新報價：抓完報價才寫匯率，public/modules/portfolio-remote-actions.js，只影響匯率那一行、不會寫回）；經其他端點順帶改到設定的寫入（匯入時記住密碼、IB 同步、行情更新、AI 用量、分類樹、店名規則、體檢；哪些會被設定頁的卡寫回，動工時逐張查）。同一個瀏覽器分頁送出、送出後超過 5 秒才有結果的存檔也一樣：晚到的結果不補畫（匯率那一行、清除密碼、AI 解析鑰匙例外：人還在設定頁時會自己換）。12/23 在樹外副本重現：別處把預備金存成 17，這一頁還顯示 6，不改字按儲存，存檔變回 6。另有「存檔已寫入但回應沒回來」那一次：匯率那一行、記住的帳單密碼組數、三張密碼類的卡的提示字與清除勾選框，要重新打開設定頁才會對，按儲存不會寫回舊值。還有畫面沒換掉時舊按鈕能按（[#820 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/820#issuecomment-7975945095)）：有一次設定存檔單獨很慢時，規則窗存好一條 → 畫面還沒換就再開（看不到剛存的）→ 再存，先存的不見，提示照樣是「規則已儲存」。真瀏覽器（Chromium）重現：存設定在伺服器前扣 6 秒，#820 之前與之後都掉；全部清除密碼扣 4 秒，#820 之前不掉、之後掉（最長到那次存檔送出後 5 秒）。Safari 的核心（WebKit）不排隊：存設定慢的那一種，也是 #820 之前不掉、之後掉。本機存設定只要 1〜10 毫秒、伺服器照順序處理，手按不到。根本修法：規則窗改成打開時重讀（照 `bindManagerEntry`，一行，樹外原型兩種都不掉；要一句新的讀取失敗提示）；這屬於店名規則那條線（FIN-034，封存中），要本人明確指示才動，雲端恢復製作前要再提一次。同類較輕：店名編輯窗帶舊名字與分類；「查看／清理」（沒對到記錄的學習規則）帶舊清單，一次只刪一條、刪完自己重讀。兩次重畫都沒畫（12/23 自審，[#820 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/820#issuecomment-7983157213)）：某一次設定存檔單獨很慢 → 規則窗存好一條，或按全部清除密碼（它的重畫在等）→ 存好支出分類（取代前一次）→ 在別格打字（照既有規則這次不畫）→ 存檔有結果後舊畫面還在，留到下一次整頁重畫。慢的是存設定時，#820 之前在 Chromium 也一樣；讀設定不排隊時（關掉快取的 Chromium 量到；WebKit 平常就不排隊，這一種沒有在 WebKit 上量）是 #820 之前不會、之後會。修法分兩半：掉規則那一半，規則窗改成打開時重讀就不掉（做法同前面「畫面沒換掉時舊按鈕能按」那一段；樹外副本量過，舊畫面還在、兩條都留著）；舊畫面那一半，要讓有條件的重畫自己不畫時把畫面交還給被它取代的那一次，那會洗掉它本來要保住的沒存的字，較早那次讀到的分類也是存分類之前的、得整頁重讀，動工前先問本人。分類窗開著時背景換過畫面（12/23 自審；[#820 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/820#issuecomment-7985335203)＝已知界線）：某一張卡的設定存檔單獨很慢 → 改好一家店的店名（它的重畫在等）→ 打開支出分類窗 → 存檔有結果，背景在窗開著時換好 → 改分類名、儲存 → 照既有規則不重畫，店名表格留舊分類 → 編輯那一列、不改就存，那家店的記錄被寫回舊分類，分類樹裡已經沒有它，伺服器照收。平常的 Chromium，#820 之前之後一樣；讀設定不排隊時（關掉快取的 Chromium 量到，沒有在 WebKit 上量），這一串是 #820 之前不會、之後會。慢的換成全部清除密碼（存好後自己會重畫）、清除還沒有結果就打開分類窗，不管排不排隊，#820 之前之後都會。根在「背景換過畫面，存好分類就不再重讀整頁」那條規則。修法：背景換過、但畫面上沒有沒存的字時，存好分類照樣重畫一次；要連同契約「支出與收入分類的保存」那一句與考題「分類保存｜expense/background」「分類保存｜income/background」一起改，內轉那一份是同一個接縫，也有自己的一題（樹外副本試過：表格會更新，這三題轉紅）。單張與單日上限打到一半、整頁剛好被重畫直接換掉（跟「兩次重畫都沒畫」同一則裁示）：Chromium 在換掉的當下替它送出存檔，存檔是打的新數字、換上來的那一格還是舊數字（#820 之前就有，不會寫回舊值；先經過「載入中」的那種重畫不會）。兩個做法：①畫完發現換畫面那一行送出了存檔，就再重畫一次（樹外副本在 Chromium 量過，畫面與存檔都是新數字；換掉時不替它送出的瀏覽器照舊洗掉，打字的下場不變）；②動手畫之前先讓那一格失去焦點，有送出就再等一次（樹外副本試過可行），但換掉時不替它送出的瀏覽器（是哪幾個沒有量），打到一半的字會從洗掉變成存起來，這是操作方式，要先問本人。兩個都是在等待之外再加一段，動工前先請裁示者定。完成條件：回應沒回來的，失敗時照同檔 `aiDualRead` 的做法重讀核對，補考題；別處寫入與超過 5 秒的，動工時先定做法，會改到使用者看得到的字或操作方式的先問本人。值得做：有人回報「按了說失敗、重開卻變了」或「設定自己變回去」。來源：[#790 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/790#issuecomment-7839934259) 待辦乙。

## 12/19 滑過明細只認填色時新增（1）

- **FIN-145｜長條沒有填色的列，滑鼠打不開明細**。位置：public/modules/portfolio-visuals.js 的 `capBar`、`barFill`；public/styles.css 的 `.tip-row:has(.tip-fill:hover)`。三種列有明細、沒有填色：紀律檢查淨額是負的（放空）；幣別、國家正負相抵成零；IB 淨值不是正的、槓桿上限又設成 0。只剩鍵盤停在那一列看得到。這是照本人 12/19 的要求來的：「能不能滑鼠只有滑到有填色的長條才顯示，滑鼠滑到文字、空白、長條沒有填色的地方，都不要跳出。」完成條件：先問本人這幾種列要怎麼打開，再照做並補題。值得做的時機：帳本開始有放空部位，或本人看到有一列滑不出明細。 來源：[#794 掃描第 1 條](https://github.com/teacherjung/personal-finance-webapp/pull/794#issuecomment-7851194937)。

## 12/19 總覽上半部改版時新增（1）

- **FIN-146｜洞察後端還在算畫面已經不顯示的數字**。位置：lib/services/insights.js 的 `computeWindows`（本週那一窗）、`sinceLast`、`prevSeenAt`、`calm`，與書籤 `insightState` 裡對應的 `netWorth`、`pfValue`、`prevSeenAt`（lib/schema.js、lib/types.js）。總覽拿掉今天／本週／自上次與上次開啟之後，「今天」那一窗只用來算 `calm`；提醒區重做時平靜那一行也拿掉，`calm` 就沒有畫面在讀了。留著不影響數字，只是多算、多存。完成條件：確認沒有別的讀取端後，連同 test/insights.test.js 對應的題一起拿掉；書籤欄位要照資料與儲存契約處理舊資料。值得做的時機：下一支動到 lib/services/insights.js 的 PR。 來源：總覽上半部改版（2026-12-19）。 **12/24 暫留**（[裁示 c](https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8008053660)）：沒有量到拿掉的好處，拿掉書籤那三個欄位卻會失去日線補不回來的數字。書籤裡的 `usdTwd` 也沒有程式在讀，要刪時一起問。真的要刪，先請 Fable 裁，動手前要本人點頭；test/vault-and-backup-integrity.test.js 對非法匯率的那幾題要留著。

## 12/19 ETF 比重自動更新時新增（2）

- **FIN-147｜SEC 沒有資料的 ETF，提醒本人丟檔案進來更新比重（本人說先暫停）**。位置：lib/etf-weights.js 的 `currentWeights`（`files` 那一格的順序與考題已有，還沒有匯入入口，所以永遠是空的）。範圍：SMH、VWRA 這類自動更新沒有涵蓋的；隔一段時間在總覽提醒、本人在網頁丟基金公司的檔、列新舊差異、確認了才換。做法已由 Fable 裁過（同一支 PR 的裁示留言）。完成條件：照那份裁示做完，並先跟本人各要一個樣本檔認格式。值得做的時機：本人說繼續。 來源：本人 2026-12-19 在對話中（Claude 轉述）：「合併後先暫停繼續做「提醒我丟 ETF 檔案」那一支」。

- **FIN-148｜總覽重畫的三處小尾巴**。位置：public/modules/dashboard.js 的 `redrawOverview`、`renderDashboard`；test/etf-check-ui.test.js、test/upcoming-edit-ui.test.js、test/boot-sequence.test.js。①考題都從 `#dashboard` 開始，網址沒有 `#` 那一種沒有考題（程式本身有處理）。②重畫到一半離開總覽、沒有再回來時，`redrawOverview` 仍回報「畫完了」；現在兩個呼叫端都不受影響。③註解與題名還寫開機「五步」「五個請求」，實際已經多一步。完成條件：補①的考題、②改成離開就回報沒畫完、③改掉數字。值得做的時機：下次改總覽時順手。 來源：[#800 Antigravity r5](https://github.com/teacherjung/personal-finance-webapp/pull/800#issuecomment-7865016246)（附記，不擋合併）。 **12/24 結案**：①補了網址沒有 `#` 的考題；②重畫到一半離開總覽，改成回報沒有畫上去（讀到了、讀不到、還在等伺服器記下今天，三種都有考題）；③註解與題名不再寫開機有幾步。

## 12/19 投資哲學掃描時新增（1）

- **FIN-149｜備份裡的編號（`id`）不是文字時，別的清單也會讓那一頁打不開**。位置：lib/schema.js 的 `validateImportItem`、`FIELD_SCHEMA`（只有 `parseRecipes` 與 `philosophy` 列了 `id`，其他照原樣收）。手改過或壞掉的備份才會遇到；平常匯出的備份，編號都是文字。完成條件：先確認舊備份裡有沒有數字編號（有的話要能還原），再決定是整份退回點名、還是轉成文字，並補題。值得做的時機：下次改還原備份時順手。 來源：[#801 Codex 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/801#issuecomment-7865975766) 第 2 條的同一類。

## 12/20 側邊欄放大、總覽樣式改成共用時新增（3）

- **FIN-150｜視窗寬而矮時，側欄最底一行小字會被切到**。位置：public/styles.css 的 `.sidebar`、`.sidebar-foot`、`.foot-note`。視窗寬約 1365 以上、高 733 以下時，「SQLite 資料庫」那一行的下緣超出畫面（2026-12-20 實測 1440×720 下緣 729、1497×720 下緣 733），「記錄本月快照」按鈕完整。完成條件：這種視窗也看得到整行，或決定矮視窗不顯示它。值得做的時機：本人平常用的視窗真的看到被切，或側欄再加一個選單項目時。 來源：[#807 Antigravity r1](https://github.com/teacherjung/personal-finance-webapp/pull/807#issuecomment-7872537866) 第 3 條。

- **FIN-151｜攔截器複本那題考題的註解少寫 `.gemini`**。位置：test/codex-global-hook.test.js 的 `withCopy` 裡那句「複本不可放在家目錄 .codex／.claude 底下」。只有註解過時，檢查本身不受影響。值得做的時機：下次動到這個考題檔時順手。 來源：[#805](https://github.com/teacherjung/personal-finance-webapp/pull/805) 複審對帳 R1-1（那一支寫明待辦檔由下一支帶進來）。

- **FIN-152｜投資組合頁「上限」那一欄沒有變成灰字**。位置：public/styles.css 的 `.cap-row .rv-sep`、`.cap-row .rv-cap`。兩條都讀 `var(--muted)`，這個變數沒有定義，所以那兩格照外層的深色字顯示；同一檔的 `.muted` 用的是 `--text-dim`。只影響字的深淺，數字沒有錯。完成條件：改讀有定義的變數，並給擁有者看過。值得做的時機：投資組合頁照總覽更新時一起改。 來源：[#808](https://github.com/teacherjung/personal-finance-webapp/pull/808) 修 Antigravity r1 時查到，主幹原本就有。

## 12/21 銀行收支頁複審與掃描新增（5）

- **FIN-153｜銀行收支頁只有圖示的按鈕，圖示偏左 3px**。位置：public/overview.css 的「銀行收支頁」段（`.cf-step`、`.cf-info`、`.cf-more`、`.cf-pager button`、`.cf-cell > .ic`、`.cf-quiet`）；原因是 public/styles.css 的共用 `button .ic { margin-right: 6px }`，這幾顆沒有歸零。2026-12-21 在 1440 寬量到月份前後箭頭的圖示左邊留 3、右邊留 9，`.cf-quiet` 的圖文間距疊成 12。完成條件：這幾顆的圖示置中、圖文間距回到 6，並給擁有者看過。值得做的時機：下一支動銀行收支頁樣式時，或擁有者驗收時看到。 來源：[#813 Antigravity 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/813#issuecomment-7909860703) 第 3 點。 **12/21 已修、等擁有者看過**：擁有者選現在修（[裁示](https://github.com/teacherjung/personal-finance-webapp/pull/815#issuecomment-7913489024)）；[#815](https://github.com/teacherjung/personal-finance-webapp/pull/815) 把這幾處的圖示右邊距設 0，收入／支出圓圈裡的圖示同一個原因一起修；900px 以下照舊（C32）。

- **FIN-154｜銀行收支頁明細在窄於 760px 的容器裡，兩側被切掉一點**。位置：public/overview.css 的 `@container (max-width: 760px)`：`.cf-led` 的左右內距改成 12px，`.cf-scope` 與 `.cf-led .tbl-wrap` 的負邊距仍是 `calc(-22 * var(--u))`；同一斷點的 `.c-act` 欄比「⋯」窄。完成條件：表格兩側不被切、「⋯」放得進那一欄。值得做的時機：手機版面一起設計時（C32）。 來源：[#813 Antigravity 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/813#issuecomment-7909860703) 第 4 點。

- **FIN-155｜「清除篩選」在日常收支時仍重新讀一次資料**。位置：public/modules/cashflow.js 的 `bindLedger` 裡 `#cfBack`。範圍已是日常收支、只篩了帳戶或搜尋時，清掉這兩格可以只在本機重畫；現在會重讀五支資料、整頁重畫，讀取失敗時要手動清空搜尋框。完成條件：日常收支下的清除不重新讀，有考題守。值得做的時機：下次改明細的篩選時。 來源：[#813 Antigravity 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/813#issuecomment-7909860703) 第 5 點。 **12/24 結案**：範圍是日常收支時，「清除篩選」只清空帳戶與搜尋、用手上的資料重畫，讀取失敗時也清得掉；其他範圍的「回到日常收支」照舊重新讀。同一支修好「⋯」：剛好按在三個點上時，那一列會展開又立刻收起來，改看事件走過的路。兩件都有考題，改回舊寫法就紅。

- **FIN-156｜日常收入淨額為負時，主卡小字寫「收入可支應 -50% 的支出」**。位置：public/modules/cashflow-model.js 的 `cashflowCoverageText`。參考包同樣寫法；要一個月的日常收入加起來是負的才會出現。完成條件：收入不大於 0 時換一個說法並有考題，文字給擁有者看過。值得做的時機：真的出現這種月份，或下次改主卡文字時。 來源：[#813 Antigravity 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/813#issuecomment-7909860703) 第 6 點第 2 項。

- **FIN-157｜收支契約同一段的欄位清單還寫「摘要＋備註」**。位置：docs/contracts/income-expense.md 寫「摘要與備註」的那一段：「預覽表固定五欄」與「不設說明跳窗」兩處。完成條件：描述現行欄名的地方統一成「摘要與備註」，歷史原話照舊。值得做的時機：下次改這段契約時。 來源：[#813 Codex r2](https://github.com/teacherjung/personal-finance-webapp/pull/813#issuecomment-7909515995)、[#813 Antigravity 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/813#issuecomment-7909860703) 第 6 點第 3 項。 **12/24 結案**：那一段的兩處都改成「摘要與備註」；引用擁有者原話的地方不動。

- **FIN-158｜桌機共用下拉箭頭的兩個前提沒有考題守：`appearance: none` 與只在 `forced-colors: none` 生效**。位置：public/styles.css 共用下拉箭頭那段 `@media (min-width: 901px) and (forced-colors: none)`；考題在 test/shared-style.test.js 題名關鍵字「桌機的下拉箭頭」。主幹原本就沒守：拿掉 `appearance: none` 會同時出現原生箭頭與畫的箭頭；拿掉 `forced-colors: none` 的條件，強制色彩模式下漸層被清掉、原生箭頭又被藏起來，下拉沒有箭頭。完成條件：兩處各有一題，拿掉就轉紅。值得做的時機：下次改共用下拉箭頭那段時。 來源：[#815 Antigravity 掃描](https://github.com/teacherjung/personal-finance-webapp/pull/815#issuecomment-7914331795) 第 2 點第 1、2 項。 **12/21 結案**：下拉箭頭改成圖示（`public/modules/select-arrow.js` 包的 `.sel`），`appearance: none` 有題守（test/shared-style.test.js 題名關鍵字「下拉箭頭：電腦版每個單選下拉」）；不再用漸層畫，強制色彩模式也就不必另設條件。

## 12/23 融資槓桿跟著股價走時新增（4）

- **FIN-164｜IBKR 報表沒有「持倉」那一段時，同步會把每一檔 IBKR 持股都列成「可能已出清」，還問要不要移除**。位置：lib/services/ib-sync.js 的 `missing`（只看報表列出的代號，沒分「報表說沒有」跟「報表沒附這一段」）。用假資料跑過：報表的持倉是空的、其他段正常，兩檔持股都列進去，同步照樣回報成功；這時按了確定就會把持股全刪掉。完成條件：報表沒附持倉那一段時不列可能已出清，改提示去 Flex 設定補勾，並補考題。值得做：下次動同步時。來源：融資槓桿那一支的自審，沒有真報表可以對。

- **FIN-165｜自動抓價時股價一檔都沒抓到、只抓到匯率，也會記成「抓過了」，一小時內不再試**。位置：lib/services/market-data.js 的 `refreshQuotesIfStale` 寫 `quotesLastAt` 那一行。用假資料跑過：Yahoo 沒回、匯率備援有回，五分鐘後股價來源恢復，重開網頁仍不會再抓，要等滿一小時或手動按「更新報價」。完成條件：該抓的股價一檔都沒抓到時不記時間（個別幾檔壞代號照舊要記，不然每次開都全抓一遍），同一支的說明註解與 public/modules/boot-sequence.js 講「一小時內抓過」那句一起改，並補考題。值得做：下次動自動抓價時。來源：同上。

- **FIN-166｜IBKR 報表把同一檔拆成好幾列時，持股數只剩最後一列的**。位置：lib/ib.js 讀 `OpenPosition` 那個迴圈（沒有看 `levelOfDetail`，彙總列與逐批列混在一起）、lib/services/ib-sync.js 逐列寫回 `quantity`。用假資料跑過：同一檔一列 99 股、一列 1 股，同步後持股表變成 1 股，融資槓桿也只跟著那 1 股的漲跌走。完成條件：同代號同幣別有彙總列（SUMMARY）就不收逐批列（LOT），沒有才把各列股數加總、均價照股數加權，並補考題。值得做：在持股表看到股數不對時；Flex 只勾 Summary 就不會遇到。來源：同上。

- **FIN-167｜融資槓桿剛好在上限邊上時，同樣顯示 1.30，有時紅有時不紅**。位置：public/modules/dashboard-forest.js 的 `leverageNote`、lib/derive.js 融資提醒的標題、public/modules/portfolio.js 紀律檢查那一列。實際 1.2999 倍不紅、1.3003 倍寫「超過上限，停借新錢」，畫面上兩個都印成 1.30。判紅是對的，只是看不出為什麼。完成條件：四捨五入後等於上限、實際已超過時，寫「剛超過上限，停借新錢」。值得做：想改這句文案時順手。來源：同上。

## 12/22 總覽跳窗複審新增（3）

- **FIN-159｜總覽跳窗「還清」的整萬金額沒走全站的金額格式器**。位置：public/modules/overview-dialogs.js 的 `exact()`，還清金額剛好整萬時直接用 `toLocaleString('en-US')` 拼「萬」；test/overview.test.js 題名關鍵字「跳窗裡的金額都走全站的格式器」沒涵蓋淨資產視窗的整萬情境。現在的輸出跟全站一樣，只有全站改千分位寫法時這裡才會不同。完成條件：整萬那一支也走 `deps.money`，考題補淨資產視窗的整萬情境。值得做的時機：下次動到總覽跳窗的金額寫法時。 來源：[#817 Antigravity r5](https://github.com/teacherjung/personal-finance-webapp/pull/817#issuecomment-7955581774) 發現 1。 **12/24 結案**：剛好整萬的還款金額也走全站的格式器，考題補了淨資產試算的整萬情境。畫面上的字沒有變。

- **FIN-160｜現金視窗展開明細的帳戶名稱跳脫沒有專屬考題**。位置：public/modules/overview-dialogs.js 現金視窗展開明細那一列（帳戶名稱與幣別都有 `esc()`）；test/overview.test.js、test/overview-ui.test.js 沒有放 HTML 標籤名稱的斷言，拿掉那一處跳脫考題照綠。正式碼有跳脫，審查者實測沒有被插入程式碼。完成條件：補一題含標籤的帳戶名稱，拿掉跳脫會紅。值得做的時機：下次動到現金視窗或那兩支考題檔時。 來源：[#817 Antigravity r5](https://github.com/teacherjung/personal-finance-webapp/pull/817#issuecomment-7955581774) 發現 2。 **12/24 結案**：補了一題含標籤的帳戶名稱與幣別，拿掉任一個跳脫都會紅；原本拿掉照過。

- **FIN-161｜總覽說明視窗的檔頭註解還說銀行收支頁用 `openPlainInfo`**。位置：public/modules/overview-info.js 檔頭。銀行收支頁的說明已改開總覽的日常收支視窗，呼叫端只剩資產配置頁。只有註解過時，行為不受影響。完成條件：註解只提資產配置頁。值得做的時機：下次動到這個檔時順手。 來源：[#817 Antigravity r5](https://github.com/teacherjung/personal-finance-webapp/pull/817#issuecomment-7955581774) 發現 3。 **12/24 結案**：檔頭註解只留資產配置頁。

## 12/23 設定頁存檔裁示與複審新增（3）

- **FIN-162｜IB 的 Token 與證券對帳單密碼存好之後，畫面還是沒設定的樣子**。位置：public/modules/settings.js 的 `saveIb`、`saveTaishinSecPw`。存成功後提示字仍是沒設定、清除勾選框沒出現、剛打的字還留在格子裡，要重新打開設定頁才對；AI 解析鑰匙那張卡存好會自己重畫，沒有這個情形。再按一次送的是同一個值，不會寫回舊值；格子是密碼型，不是外洩。完成條件：存好後提示字與清除勾選框照存檔，補考題。值得做：下次動這兩張卡，或有人回報存好了卻還顯示沒設定。 來源：[#820 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/820#issuecomment-7974308635) 第 5 節。
- **FIN-163｜設定頁存好之後的重畫讀取失敗時，畫面停在「載入中…」或停在舊的，提示不對或沒有提示**。兩種：①清除密碼或存 AI 解析鑰匙慢的時候按「記錄本月快照」，路由那次重畫正在等，存檔的處理函式自己再發的重畫把它取代後又讀取失敗，畫面停在「載入中…」，要換頁再回來；這時跳的是「清除失敗：…」「儲存失敗：…」，其實已經清掉或存好（不按快照、只是重畫讀取失敗時也這樣跳，#820 之前就有）。②存店名規則（public/modules/settings-store-rules.js）、改店名與還原店名（public/modules/settings.js 的店名編輯窗）之後的重畫沒有接錯誤，讀取失敗時畫面停在舊的、沒有提示；這時再開規則窗、或同一列店名再存，會把剛存的蓋回去（#820 之前就有，#820 多了重讀失敗那一種）。完成條件：①畫面要落在設定頁或載入失敗，提示不可以說清除或儲存失敗；②三處接住錯誤、跳提示；新的字先給本人看；各補考題。值得做：下次動設定頁的重畫，或有人回報停在載入中。 來源：[#820 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/820#issuecomment-7975945095) 乙 4。
- **FIN-168｜明寫 GET 或 HEAD 去讀設定的請求，會被當成一次設定存檔**。位置：public/app.js 的 `api` 與 `SETTINGS_WRITES`：只看路徑與有沒有寫方法，沒有比是哪一種方法。`public/` 沒有任何一處這樣寫；真的寫了，設定頁會多等、多讀，寫在設定頁自己的重讀上會一直重讀、畫不出來，不會寫錯存檔。完成條件：路徑跟方法一起比，補一題「明寫 GET 不登記」。值得做：下次動那張表，或有人要明寫 GET 讀設定時。 來源：[#820 Antigravity r1](https://github.com/teacherjung/personal-finance-webapp/pull/820#issuecomment-7980067715) 發現 1。 **12/24 結案**：原本只看路徑和有沒有寫方法，明寫 GET 或 HEAD 去讀設定也算一次存檔；現在方法跟路徑一起比，只有存設定與全部清除記住的帳單密碼才算。

## 12/23 更新報價匯率那一支新增（3）

- **FIN-169｜三支考題的伺服器聽全部網卡，兩份考卷同時跑時，請求可能打到別人的伺服器**。位置：test/parse-recipe-store.test.js（重複 id 那一題）、test/etf-weights.test.js、test/philosophy.test.js 的 `listen(0)`；其他考題寫 `listen(0, '127.0.0.1')`。在 macOS 量過：別人只聽 127.0.0.1 的那個埠號，`listen(0)` 照樣會拿到同一個，兩邊都開得起來，打 127.0.0.1 的請求到先開的別人那裡；寫 `listen(0, '127.0.0.1')` 時，系統會跳過別人占住的號碼。照這個先後擺好，第一支會得到 404。12/23 兩份考卷同時跑時它出現過一次 404，重跑就沒有；那一次是不是這個原因，沒有當場抓到。完成條件：三處都改成只聽 127.0.0.1。值得做：下次動這三支，或又出現一次查不出原因的 404。 來源：#822 施工時跑考題看到，機制在這一支量的。 **12/24 結案**：三處都只聽 127.0.0.1，寫法由 test/test-hygiene.test.js 守。只加位址不夠：埠號要等它開始聽才問得到，test/etf-weights.test.js、test/philosophy.test.js 多等這一步。
- **FIN-170｜持股加願望清單的報價代號滿 38 個，按「更新報價」就會說匯率沒抓到**。位置：public/modules/portfolio-quotes.js 的 `portfolioQuoteSymbols`（匯率代號排最後）、lib/services/market-data.js 的 `getQuotes`（只取前 40 個）。代號太多時，先被切掉的是匯率：30 檔持股加 7 檔願望清單三種都抓得到，加 8 檔少日圓，41 檔加 3 檔三種都沒有。匯率真的不會更新，其實來源是好的；這支之前就這樣。開網頁時的自動抓價把匯率排最前面、設定頁「立即更新」只抓匯率，都沒有這個情形。完成條件：先決定超過 40 個時怎麼辦（分批問，或匯率排最前面、被切掉的那幾檔也要在提示裡講），補「30 檔加 8 檔」的考題。值得做：代號快到 38 個時，或看到匯率每次都沒抓到。 來源：這一支送審前的自我審查。 **12/24 結案**：照 [Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/824#issuecomment-7996992894)改成分批問，一批最多 40 個，全部拿到才開始寫；不到 38 個時，送出去的請求跟原本一樣。這一條原本漏講兩件，一起修好：開網頁時的自動抓價，從第 38 檔持股起也會漏掉；按「更新報價」時，第 41 個代號起按幾次都不會問到。沒量過：一次問 Yahoo 超過 40 個，它會不會擋；被擋的照舊留著原來的價，持股會算進略過，願望清單沒有提示。
- **FIN-171｜別處刪掉一檔持股之後，開著的投資組合頁按「更新報價」會停在那一檔**。位置：public/modules/portfolio-remote-actions.js 的 `refreshQuotes` 逐檔寫回持股的迴圈。後端找不到那一檔就整個停下：前面的已經存了、後面的沒更新，畫面沒有重畫，提示是英文的「更新失敗：not found」；再按也一樣，換頁再回來才好。這支之前就這樣；寫願望清單的迴圈也一樣（兩邊都量過）。完成條件：找不到的那一檔算進略過、繼續寫下一檔，其他錯誤照舊停下來；補一題。值得做：下次動更新報價的寫入，或有人遇到時。 來源：同上。

## 12/24 報價分批那一支新增（2）

- **FIN-172｜分批抓價合併幾批答案的那張表，換成普通物件時沒有考題會紅**。位置：public/modules/portfolio-remote-actions.js 的 `refreshQuotes`（合併用 `Object.create(null)`）、test/portfolio-remote-actions.test.js。報價代號是使用者填的字，叫 `__proto__` 這類名字時，普通物件會丟掉或讀到不該讀的東西；正式碼寫對了，只是沒有考題守。完成條件：補一題用這類代號走完兩批，換成 `{}` 會紅。值得做：下次動到這支考題檔時。 來源：[#828 Antigravity r1](https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8001531720) 發現 1。
- **FIN-173｜持股很多、Yahoo 又很慢時，開網頁的自動抓價超過 30 秒的等待上限，價格存好了，這一頁要換頁才看得到**。位置：public/app.js 開機序列的報價那一步、public/modules/boot-sequence.js 的 `BOOT_REQUEST_TIMEOUT_MS`、lib/services/market-data.js 的 `refreshQuotesIfStale`。存進去的價是新的，沒有寫錯或漏寫；總覽最下面的檢查區會寫「這次等超過 30 秒沒有回應」。要 198 檔以上、每一筆又都拖到快 6 秒才會發生；三種想過的修法都會帶出別的問題，寫在對帳那一則。完成條件：先決定要晚到再重畫、後端先收，還是放寬上限，再補考題。值得做：有報價代號的持股接近 200 檔，或檢查區出現那一句時。 來源：[#828 掃描對帳](https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8001880497)。

## 12/24 投資活動與證券頁小修新增（1）

- **FIN-179｜IBKR 同步把不到半分錢的現價與均價存成 0**。位置：lib/services/ib-sync.js 的 `r2`。用假報表跑過：現價、均價都是 0.004 的一檔，同步後兩個都存成 0。抓報價那條路（lib/services/price-time.js 的 `takeQuote`）會照原樣留著，註解寫著捨成 0 會被當成沒有現價。值得做：持有這種便宜股、或下次動同步寫入時；照 `takeQuote` 的捨法。來源：FIN-115、117 那一支的自審。

## 12/24 啟動檔那一支新增（1）

- **FIN-183｜存檔時資料檔被別的程式佔著，網頁收到英文原句「database is locked」**。位置：server.js 的統一錯誤處理（沒有 status 的錯誤照回 `err.message`）、lib/store.js 的存檔。12/24 用假帳本量過：網頁開著、另一條連線正在寫同一個檔時存一筆，回 500 `{"error":"database is locked"}`，那一筆沒有存進去；沒看畫面實際怎麼顯示。完成條件：存檔失敗時說中文，講清楚這一筆沒存進去、可以怎麼做，原句只印在本機終端；考題用另一條連線佔著寫入。值得做的時機：下次改存檔的錯誤處理時，或本人真的看到這句時。 來源：FIN-084 施工時的檢查。

## 12/17 Grok 退役新增（2）

- **FIN-127｜理財的 Grok 腳本與考題座位已退，只剩當 Gemini 那一族的相依**。位置：scripts 底下 grok 開頭的各檔與 audit-grok-scan.js、test 底下 grok 開頭的各題與它們的夾具，以及引用它們的 gemini 各檔、test/ignore-positions.test.js（引用 grok-bump.js）；另有設定的風險表與忽略清單、驗收表考題、package.json 的 `grok:bump`。要清就把共用函式搬到中性名稱、刪 Grok 專用部分，或連 Gemini 那一族整族一起退；這一支（[#783](https://github.com/teacherjung/personal-finance-webapp/pull/783)）照 [Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/783#issuecomment-7799305892)不刪、不搬、不改名、不擴充，停損線試行期間也不主動修補。值得做的時候：本人決定 Gemini 那一族也退役（整族一次刪，不必搬函式）；為了別的理由本來就要改這些檔；它們的考題在不同場正式執行裡第二次擋住推送或合併（那時先把「Gemini 那一族留不留」列給本人，不為它另開重構）；停損線 2027-02-11 到期檢討時還沒動，就把 Gemini 那一族留不留列給本人。 來源：[Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/783#issuecomment-7799305892)。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-128｜教學影片 repo 還寫著 Grok 的三職與查核站**。位置：教學影片 repo（`../teaching-videos/`）的 AGENTS.md（分工表、兩條生產線、看板狀態、材料前綴）、PR 範本、EP01 腳本；本 repo 對應 docs/project-collaboration.md「Grok（本專案）」與 docs/learning-hub-contract.md 第三節。三職 2026-12-16 UTC 停了、目前沒有人接；本人決定要不要補、誰補之後一次改完，含看板「待查核」那一格與工讀生手冊要不要動。那一支照那個 repo 自己的最小程序走（寫的人不能按合併鍵），不在停損線施作裡做。值得做的時候：本人回答之後；或任何人要動教學影片線之前（寫腳本、排批、改那份規則書），那一支開工前先問本人。 來源：[Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/783#issuecomment-7799308070)。

## 12/24 總覽這一批新增（4）

- **FIN-203｜備份裡的名稱存成物件時照收，那一頁之後整頁打不開**。位置：lib/schema.js（名稱欄沒有型別規格）、public/modules/html-escape.js 的 `esc()`（轉不成文字就拋錯）。在真的網頁上用假資料量過：訂閱、卡片、保單、銀行帳戶、持股的名稱存成 `{"toString":null}`，還原都成功，之後訂閱追蹤、卡片追蹤、保險追蹤、銀行帳戶、投資組合都寫「載入失敗」；總覽已經修好（FIN-099）。手改過或壞掉的備份才會遇到。完成條件：這種名稱還原時退回點名，或那幾頁照樣打得開；補考題。值得做：下次改還原備份時。 來源：FIN-099 那一支量到。
- **FIN-204｜銀行帳戶沒填「資產類別」，資產配置頁會多出一類，名字是英文 cash**。位置：lib/derive.js 的 `computeAssets`（沒填就用帳戶種類的英文代號）；新增銀行帳戶的視窗（public/modules/assets.js 的 `openAccForm`）沒有先填好，也不提醒。在真的網頁上用假資料量過：原本有現金 8 萬、目標現金 100%，按「新增銀行帳戶」填名稱與 2 萬、不動類別那一格就存：資產配置頁寫「現金 80%」「cash 20%」，提醒寫「現金 偏離目標 -20.0%」「cash 偏離目標 +20.0%」；總覽照種類算成現金 100%，是對的。平常就會遇到。[裁示 a](https://github.com/teacherjung/personal-finance-webapp/pull/828#issuecomment-8009634158)：沒填的照種類歸類、兩頁用同一份，視窗先填好「現金」，自己填的名稱一律保留；畫面會變，做好等本人看過才送審。 來源：FIN-099 那一支量到。
- **FIN-205｜程式關掉時，存檔失敗的提示寫英文 Failed to fetch**。位置：public/app.js 的 `request`（瀏覽器給的那句原樣往外丟，全站的提示都接它）。在訂閱追蹤頁量過：把程式停掉再拖一列，提示是「儲存失敗：Failed to fetch」；其他頁是讀程式推的。完成條件：換成看得懂的話，新的字先給本人看；補考題。值得做：下次動全站提示的字時。 來源：FIN-017 那一支量到。
- **FIN-214｜總覽重畫那一步的回傳值，少一題從用它的地方量起**。位置：public/modules/dashboard.js 的 `redrawOverview`。離開總覽時，`renderDashboard` 回「沒有畫成」有考題；`redrawOverview` 把它原樣往外傳這一行，改回舊寫法考題照樣全綠。現在讀它的只有存檔後把游標放回原位那一處，離開總覽時本來就沒有游標可放，所以看不出差別。完成條件：從用它的地方補一題，不要為了考題把它匯出。值得做：有新的地方要靠它的回傳值時。 來源：#835 第一輪複審。

## 12/24 帳單費用點名那一支新增（1）

- **FIN-207｜匯入與整批改卡兩處，正常卡名的回應沒有考題**。位置：test/card-fees.test.js、test/statement-pipeline.test.js。「卡名讀不出來就留空白」已有考題；正常的卡名照原樣回，`importRowsToDb` 與 `reassignBatch` 這兩處沒有一行斷言。值得做：下次動到這兩支考題檔時，各補一行（例如回應的 `cardName` 是「台新」）。來源：[#832 複審](https://github.com/teacherjung/personal-finance-webapp/pull/832#issuecomment-8011138106)。

## 12/16 #779 掃描新增（2）

- **FIN-119｜雲端版手動改餘額蓋的是伺服器那天，不是台灣那天**。位置：lib/services/manual-balance.js 的 `stampManualBalance`（`nowLocal().date`）、render.yaml（沒設 `TZ`）。HOSTED 伺服器在 UTC，台灣早上八點以前手動改餘額會蓋成前一天，同一天稍後匯入參考日是當天的對帳單會蓋掉手填的數字。同一個病還有 lib/derive.js `computeReminders` 裡的 `loanDay(basis)`：提醒裡「借款是 11/20 同步的」照伺服器的時區算，早上八點以前同步會少一天（畫面上的照瀏覽器時區，不受影響）；以及總覽「本月淨資產變動」的說明視窗，月份照伺服器、日期照瀏覽器，兩邊不在同一天時會寫成「2026 年 12 月…截至 1 月 1 日」（public/modules/dashboard.js 的 `withThisMonth` 那一行）。本機版不受影響。值得做：雲端版恢復施工時；日子改由瀏覽器送當地日、或伺服器照使用者時區算。來源：[#779 掃描][r779-scan] 第 3 條。

- **FIN-120｜先新增帳戶暫填餘額、再匯入較舊的對帳單，餘額會被跳過**。位置：lib/services/manual-balance.js（新建也蓋手動章）、public/modules/assets.js 銀行帳戶頁空狀態的引導句。照 William 12/16 選 a，新建帳戶也算手動那天，所以參考日不比今天新的對帳單會在預覽標「跳過」；畫面看得到，但沒有清掉那個日期的按鈕，只能手動填對的數字。值得做：William 遇到這種情況、或下次動帳戶新增表單時；做法（例如餘額空白不蓋章的引導）要先給 William 看。來源：[#779 掃描][r779-scan] 第 4 條。

## 12/24 設定頁這一批新增（4）

- **FIN-208｜「沒對到記錄的學習規則」那個窗，刪一條之後會自己跳出來，也會把刪好的說成刪除失敗**。位置：public/modules/settings.js 的 `openOrphanLearned`：刪好之後重讀清單、重開窗，沒有先看窗還在不在、人還在不在設定頁；重讀跟刪除接在同一個 catch。12/24 用假網頁量過，主幹就這樣：還沒有結果就關窗，窗又跳出來；離開設定頁也會在別的頁上跳出來；重讀失敗時先說「已刪除」，接著說「刪除失敗：…」。每一種都只刪了一次。完成條件：寫入後與重讀後各查一次窗與頁還在不在；重讀失敗說畫面更新失敗；補考題。值得做：下次動這個窗時。 來源：FIN-004 那一支找同型時量到。
- **FIN-209｜還原店名時，一併清除同品牌規則沒做成，會說成還原失敗，表格也不更新**。位置：public/modules/settings.js 店名編輯窗的「還原自動判斷」：兩次寫入接在同一個 catch，第二次失敗就不重畫。12/24 用假網頁量過，主幹就這樣：先說「已還原 1 筆」，接著說「還原失敗：…」，整頁沒有重畫。完成條件：第二次沒做成另外說，第一次做好了就照樣重畫；新的字先給本人看；補考題。值得做：下次動店名編輯窗時。 來源：FIN-163 那一支看到。
- **FIN-210｜體檢窗裡處理完，設定頁那張卡還寫著原來的件數**。位置：public/modules/settings.js 的 `openHealthCheck` 只重讀、重開自己的窗，不動後面那張卡。12/24 用假網頁量過，主幹就這樣：兩件都沒了，關掉窗，卡上還是「2 件待確認」；重新打開設定頁才變成「目前乾淨」。完成條件：處理完那張卡的件數跟著換，不重畫整頁；補考題。值得做：下次動體檢窗，或更新設定頁的樣子時。 來源：FIN-004 那一支看到。
- **FIN-212｜設定頁自己打 0 或負數：存的、算的、說的對不起來**。位置：public/modules/settings.js 的四張數字卡；lib/schema.js 的 `sanitizeSettings`；lib/derive.js 的提醒。①預備金月數、偏離提醒、閒置現金存成 0 之後，格子寫 0，算的時候當成沒設，用 6 個月、5%、5,000 美元（讀程式；閒置現金另外量過，3,017 美元的提醒不見了）。②換匯區間打 0 或負數，後端不收，畫面照樣說已儲存（打 0 那一種在真的網頁量過）。③其他上限打負數照收（在真的網頁把槓桿打成 −1，就存成 −1）。完成條件：先問本人打 0 是要關掉提醒還是打錯，再定要擋哪些；新的字先給本人看；補考題。值得做：本人想關掉某個提醒，或有人回報打了 0 沒有用時。 來源：設定頁數字格逐格量時看到。

## 12/17 #780 複審新增（1）

- **FIN-121｜`lib/schema.js` 帳戶欄位的尾註把餘額來源只列 statement／manual，同一行的枚舉已經有 ib**。位置：lib/schema.js 的 `FIELD_SCHEMA.accounts`（`balanceSource` 那一行的尾註）。維護的人讀註解會漏掉 IB 同步寫的來源；驗證、同步與畫面都照枚舉走，結果沒錯。值得做：下次動這個欄位的驗證或說明時，把尾註改成跟枚舉一致或拿掉重述。來源：[#780 r2 複審第 1 條](https://github.com/teacherjung/personal-finance-webapp/pull/780#issuecomment-7782592355)。

## 12/17 #781 裁示新增（4）

- **FIN-123｜讀繳款截止日的白名單有幾種寫明不保證的情況**。位置：lib/statement.js 的 `extractDueDate`（判準註解）、docs/contracts/income-expense.md 的繳款截止日那段。①期別字寫在別行、整段都是下一期的資訊，而全文讀不到這一期的完整結帳日：會被當成這一期（目前量到讀不到完整結帳日的寫法：結帳日印成年月日，例如 `帳單結帳日：115年10月04日`，西元年、民國字、`結帳日 ` 開頭、年月日之間有空白等變形也是，前文的結帳日欄認年月日、天數檢查這條不認；全形數字；別的標籤名如 `帳單截止日`；不是真日子；結帳日印在開頭 1500 字之後；整行都是下一期又沒有期別字，例如 `結帳日：115/11/04 繳款截止日：115/11/20` 單獨出現）；②「本期／本次」更前面的字不看；③日期後面不在圓括號裡的字不看：別種括號（`【下期】`、`［下期］`、`「下期」` 等）、隔著別的字（`115/11/20 下期`、`115/11/20 止（下期）`）、零寬空白後面的括號；④標籤與日期之間超過 20 字或巢狀的括號不成一處，等於沒看到（日期後面的括號太長、巢狀、沒收尾或有第二段，照[掃描後的 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7805787839)算認不出）；⑤沒校準過的版面一律讀不到（截止日前面同一行有別的欄位、結帳日欄前面有別的字；截止日被折成兩行，或日期中間用了不換行空白之類不常見的空白字元；日期後面的括號不是恰好一段白名單說明，例如超過 20 字的假日順延說明、「（五）（遇假日順延）」、括號折到下一行）；前文的結帳日欄不驗日期真假，旁邊欄位的數字去掉空白後會黏進去（`結帳日：115/10/4 5 繳款截止日：115/10/20` 收 10/20，收下的是標籤後面自己的日期）。值得做：真實帳單的匯入紀錄「繳款截止日」顯示「—」時，帶那一行的長相回來補白名單；匯入紀錄顯示的截止日跟帳單印的不一樣時，帶那一行和結帳日那一行的長相回來；①真的發生時，下一步收緊是「讀不到完整結帳日就不收」（會改掉幾十條既有期待值，少讀多少沒量過）。來源：[Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7793888714)、[掃描後的 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7805787839)。

- **FIN-124｜帳單期別把「下期帳單結帳日：115/11/04」「下期 結帳日：…」當成這一期的結帳日**。位置：lib/statement.js 的 `CLOSING_DATE_RES`（`extractStatementMonth` ①與截止日的結帳日天數檢查共用）。主要的後果是繳款截止日讀不到（天數檢查擋下），付款時程那張卡只剩「查看帳單」；用內建範本讀的帳單，帳單年月也標成下一期，印的是「上期…結帳日」就早標一期。原本這裡寫截止日不會讀錯，12/23 量到不成立：在一種自己拼出來的版面，截止日讀成下一期的日期（[量測與裁示](https://github.com/teacherjung/personal-finance-webapp/pull/824#issuecomment-7996992894)；沒有證據顯示有銀行這樣印）。「下次結帳日」已經擋。同一副讀法的年、月、日之間也容許換行：`帳單結帳日：115/` 換行 `11/04 活動` 得到期別 2026-11（[Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7795739881)第三節量到）。要動先問：它改的是帳單期別的判準，而且收緊後截止日的天數檢查會少擋。值得做：真的有帳單表頭印「下期…結帳日」、帳單年月被標錯時；或真實帳單的期別被標錯、那一行是日期被折行時。同一副讀法不認年月日：期別靠別的寫法讀到、完整結帳日讀不到時，截止日的天數檢查不做（FIN-123 ①）；[掃描後的 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7805787839)第 3 節量過只給截止日多認年月日的結帳日：既有考題的輸入 0 個改變，但讀結帳日的規則會分成兩份，所以做這條時讓同一副讀法認年月日，期別與天數檢查一起受益。來源：[Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7793888714)答覆第五節第 1 點（主幹原有，不是本支造成）。

- **FIN-125｜更正版帳單的應繳金額：帳單層級摘要、沒勾任何列也送出、衝突時畫面提示**。位置：public/modules/transactions-import.js 的 `doImport`（沒勾任何列時只跳「沒有勾選任何項目」、不送請求）、lib/services/statement-import.js 的 `importRowsToDb`（伺服器已接得住空的列清單，回 `ok:true, imported:0`）。現在只有使用者手動勾「已存在」的列再匯入，才會在既有明細記下 `stmtDueAlt`、時間軸改寫「查看帳單」；照預設按法不會留記號，畫面也不說明為什麼變成「查看帳單」。整批改卡撞重複時也會記（[Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7795739881)）：照預設按法就走得到（匯入完成窗的「改到其他卡片」），改卡完成的提示照舊只說幾筆重複已略過，不說明時間軸為什麼變成「查看帳單」。不守的（前端功能契約「未來付款時間軸」界線①〜⑦）：使用者自己拿掉的、卡上沒地方記的、讀不到截止日或應繳金額的、記號跟著明細被改到別張卡多出一次「查看帳單」、手改資料的怪形狀。做法候選：帳單層級摘要（一份帳單一筆紀錄，選項 a）、沒勾任何列也把摘要送到伺服器、衝突時給提示、改卡時先問。值得做：William 實際遇到更正版或重讀金額不同而時間軸沒反應，或想在畫面看到原因時（畫面流程屬畫面驗收）；或複審再抓到同族、而且要再加寫入條件或寫入口才守得住時，照裁示改做帳單層級摘要（會有新畫面，要他驗收）。整批改卡記 `stmtDueAlt` 的次數是被丟掉的筆數乘帳上筆數：[掃描後的 Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7805787839) 4.3 用原型量到 2,000 筆乘 20,000 筆約 12 秒，一般大小是幾十到一百多毫秒；同一組截止日與金額只記一次可降到幾毫秒，做帳單層級摘要時一起消掉。來源：[Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7793888046)。

- **FIN-126｜考題在系統暫存區留下 `*.db.pre-ledger-migration.bak`**。位置：test/statement-pipeline.test.js、test/ai-card-pipeline.test.js 收尾的清理清單（只列空字串、`.bak`、`-wal`、`-shm`、`.json` 幾種尾碼）。考題建的測試資料庫跑過帳本遷移時會多一份這種備份，清理清單沒有它，留在系統暫存區越積越多（12/17 Fable 只看檔名數到兩千多個，沒有開檔）。不影響考題結果，主幹原有。值得做：下次動到這兩支考題的收尾、或系統暫存區占空間時。來源：[Fable 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/781#issuecomment-7795739881)第五節第 1 點。 **12/24 結案**：留下東西的比這裡寫的多，把改到的 65 支逐支跑過：改之前 52 支留這種備份、4 支留整個暫存資料夾，改之後都沒有。寫法由 test/test-hygiene.test.js 守；以前留下的沒有去刪。

## 12/18 刪 Gemini、Grok 協作程式時新增（1）

- **FIN-142｜只講已刪程式的幾份計畫檔還留在 docs/**。位置：docs/runner-source-output-plan.md、docs/fixture-lifecycle-plan.md、docs/lifecycle-failure-evidence-plan.md、docs/test-temp-cleanup-plan.md（四份講的 Grok 複審與掃描腳本、暫存生命週期考題與夾具都在 2026-12-18 刪了），以及 docs/kit-review-sync-plan.md（套件同步與已刪腳本混在一起）。2026-12-18 刪的是檔名帶 gemini、grok 的計畫檔，這幾份檔名不帶、沒有一起刪。它們是當時施工的紀錄，沒有現行流程照著它們做。值得做的時候：下次整理 docs/ 的計畫檔，或有人照這幾份找不到程式。完成條件：決定搬進 docs/archive/ 或刪掉（刪檔照常設指示先問），連到它們的 docs/archive/backlog-history.md 一起改。來源：[#791 掃描第 3 條](https://github.com/teacherjung/personal-finance-webapp/pull/791#issuecomment-7838424719)。

## 12/24 考題收乾淨那一支新增（2）

- **FIN-180｜架構題向 git 要檔案清單的兩個旗標，拿掉也不會紅**。位置：test/statement-pipeline.test.js 的 `libFiles()`（`--exclude-standard`、`core.quotePath=false`）。兩個都有用：放一個被忽略的檔、一個中文檔名量過。但平常的樹上沒有這種檔，拿掉其中一個考題照樣全綠。不能往 `lib/` 放誘餌，會撞到同時在跑的考題。完成條件：在另外開的沙盒倉庫放那兩種檔，拿掉旗標要紅。值得做的時機：下次改到列檔案那一支。 來源：[#830 複審](https://github.com/teacherjung/personal-finance-webapp/pull/830#issuecomment-8007662854) 第 3 條。

- **FIN-181｜考題檔載入途中就失敗時，暫存資料夾不會收**。位置：用 `after()` 收暫存資料夾的考題（例如 test/philosophy.test.js）。12/24 量過：檔案最外層就拋錯時，Node 不跑 `after()`，登記得再早也一樣；改用 `process.on('exit')` 收得到。每失敗一次多留一個資料夾，平常考題全綠時不會發生。值得做的時機：系統暫存區又堆起來，而且多半是這種時。 來源：[#830 複審](https://github.com/teacherjung/personal-finance-webapp/pull/830#issuecomment-8007662854) 第 3 條。

## 停線、封存或其他擁有線（19）

- **FIN-034｜店名規則預覽與保存保護**。位置：原 #747 分支、程式、測試與既有證據；主幹對應入口＝public/modules/settings-store-rules.js 保存回呼（GS-F04 原落點）。繼續封存、不補驗、不重開、不另 PR 繞過正式阻擋。全部成果保留；只有本人新的明確指示才能重議，且仍須原生核收及正式放行。同一個保存入口的另一個重現記在 FIN-144，只是指路。 來源：[#747 結案][close747]。

- **FIN-035｜Argon High 正式複審接線**。位置：原 #737 分支的 docs/gemini-argon-review-plan.md（主幹未收錄此檔）。維持關閉、停工、停掃；目前只有授權與施工計畫，正式入口未實作。原定等 #747 合併才重開的條件未成；由本人另定時點。本束不含信用卡 openBatchManager。 來源：[#737][pr737]；[#747 結案交代][close747]。

- **FIN-036｜舊 Gemini 初始化與事件容許契約**。位置：scripts/gemini-native-protocol.js。舊方案已停，不因新待辦指派或新掃描入口而自動恢復；需本人新的明確恢復指示及當版裁示。 來源：[GN-01][p]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-037｜舊 Gemini 正式入口錯誤分類**。位置：scripts/gemini-native-runner.js catch。舊方案停線與未啟用沿革保留；不另起通道或補探針來結清。 來源：[GN-03][p]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-038｜信用卡手機隱藏狀態回歸**。位置：test/ledger-split-behavior.test.js、public/styles.css。手機停止；桌機定案並正式啟動手機整體設計，或改到該規則時才補，不提前調手機畫面。 來源：[手機 M10 待辦][p]。

- **FIN-039｜銀行收支手機讀屏順序**。位置：銀行收支手機版面。依 C32 等本人啟動手機整體設計時處理。 來源：[交接原1][p]。

- **FIN-040｜舊 scan archive 建盒改造**。位置：scripts/grok-scan.js 舊 scan 路徑。掃描停止；下次採用舊建盒工作前須先處理各層 attributes、漏檔／改字及盒外 filter 風險。formal blob 路徑已有限處理，不混稱整條完成。 來源：[#675 r1／共同待辦][p]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-041｜舊 scan 的 Git 子行程實收環境覆蓋**。位置：test/grok-scan-flow-repo.test.js、test/helpers/grok-scan-flow-fixtures.js。掃描停止；與舊 archive 改造同次補直接環境觀察與有效退化反控。formal／previousHead／標籤的有限交付不重做。 來源：[#675 r2／共同待辦][p]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-042｜外部 attributes 遮蔽 diff 的證據與材料修正**。位置：scripts/grok-scan.js 組材料段。掃描停止；若實際當版材料被屬性遮蔽，須先修材料再正式複審。缺完整外部證據不判安全，不逕加 --text 或新增全域診斷。 來源：[#675 掃描反駁／共同待辦][p]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-043｜Codex 平台直接環境量測**。位置：docs/money-guard-operations.md、實際客戶端與全域接線環境。平台／啟動方式變動、反證或已備具體隔離方案才續；不自行新增旁觀 hook 或診斷 wrapper，考題 shell／canary 不替代直接量測。 來源：[平台量測待辦][p]；[既有 Sol A 裁示][platform-sol]。

- **FIN-044｜HOSTED 過期 storeRulesHash 覆寫**。位置：HOSTED 匯入／CAS 路徑。HOSTED 停線；原樣反例限 HOSTED，LOCAL 有限探針未重現。若有新的原樣 LOCAL 反例再窄裁，不藉同檔其他工作恢復 CAS 修補。 來源：[交接原8][p]；[#649][pr649]。

- **FIN-045｜Claude 固定複本安裝與實機驗收**。位置：錢的機械層兩側安裝手續。由原擁有線依本人指示補安裝／實機驗收；Codex 那側通過不結清 Claude 未驗。不自行改全域設定、信任或安全接線。 來源：[交接原10][p]；[#692][pr692]。**12/05 已做**：本人說「好，先補裝 ②」，Claude 在這台機器用 `node tools/guard-copy.js --claude` 從主幹 `d1744474` 補裝（自我試跑過），同一場叫無害測試鈕，拒絕理由含「在拒絕清單上」、沒有 pong。只量到這一台；連接器登記的後續見 FIN-059。

- **FIN-046｜HOSTED 寫入版本衝突的使用者提示**。位置：前端寫入錯誤處理。HOSTED 復工時盤點實際寫入點再修；不提前改雲端。 來源：[交接原11][p]。

- **FIN-047｜service_role 等價寫法的考題保護**。位置：test/hosted-store-pg.test.js。HOSTED 復工時補等價反例與有效反控；不能只靠字面形狀題。 來源：[交接原25][p]。

- **FIN-048｜overwrite 第二入口等價寫法的考題保護**。位置：test/hosted-import-overwrite.test.js。HOSTED 復工時補等價反例與有效反控；不提前開雲端修補。 來源：[交接原26][p]。

- **FIN-049｜Grok 放行表對新版 CLI 的真請求核實**。位置：掃描工具、真請求觀測與考題。掃描停止；下次 Grok 升版或放行表實際誤擋時才裁具體方案，不因本稿啟真掃描。 來源：[交接原17][p]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-050｜Grok 腳本升版沿革補記**。位置：scripts/grok-scan.js、scripts/grok-relay.js 檔頭。下次真正升版時順手補日期沿革；不另開純註解 PR，也不因本稿啟動升版或掃描。 來源：[交接原19][p]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-064｜Gemini 後備掃描還沒實跑成（版本已重釘；本人 12/14 說先不用）**。位置：settings.json Gemini 列的 `nativeSources`、scripts/gemini-review-evidence.js、scripts/gemini-auth.js（釘 `@google/gemini-cli` 的版本與五個來源檔的雜湊）。12/07 本機 gemini 是 0.65.0，五個釘住的檔名四個已不存在、剩下那個雜湊不同（靜態比對，沒實跑）；在這之前 Gemini 不能當後備掃描者。完成條件：重釘到現版並重核來源檔，或改成不綁特定版本的做法（前半 [#773][pr773] 已做：重釘到 0.65.0）；另實跑一次掃描（還沒做成，見下面「12/13 實跑」）。 12/12 [Fable 裁示][r766-order]：排在 FIN-076 同步回來之後——完成條件要實跑一次掃描，得先把 `scanner` 改登記成 Gemini；`settings.json` 的 `scanner` 寫著 Antigravity 以外要不要改用別的掃描者「尚未經本人授權」，改之前先問本人。**12/13 施工**：本人選 a（[裁示留痕][r772-fin064]：開一支 PR 把 Gemini 重釘到本機現在的版本、正式掃一次，掃完掃描者照舊是 Antigravity）。[#773][pr773] 照角色重釘五個來源檔（入口、主程式、設定載入、核心、relaunch），`scripts/gemini-auth.js` 的公開 client 釘跟著換到 0.65.0；舊版五檔用本機 npm 快取裡的 0.64.0 安裝包核過雜湊與舊釘值相同（沒下載），再逐檔比對新舊（靜態、沒執行）：觀察器掛的方法與讀的 Config 欄位逐字相同。掃描入口 `scripts/gemini-scan-native.js` 只認登記成預設的掃描者，所以實跑前把 `scanner` 暫時登記成 Gemini，掃完在同一支改回 Antigravity。**12/13 實跑**：掃 #773 的 `2ccaadb`，送出請求前的核對都過（五個釘值對得上本機 0.65.0；旁錄看到登記的模型、HIGH、只載四支唯讀工具、沒接 MCP），請求被 Gemini API 回 402（`RESOURCE_EXHAUSTED`，預付額度用完）、沒有回覆，掃描沒做成。回應之後的路徑（輸出的統計、角色格式、證據對帳）與原生單輪複審的工具、Shell 路徑，0.65.0 都還沒走過；實跑成功那一次才算核到掃描這一半（[#773 掃描第 4 條][r773-scan]）。設定載入那一檔與認證協定 12/13 也比過新舊，`verified` 那一句沒寫，結果記在 #773 的掃描對帳；下次改 Gemini 列的 `verified` 時一併寫進去。加值是錢的事，只問本人；本人 12/14 選 c（[裁示留痕][r773-c]）：#773 改用 Antigravity 掃、暫時登記在 #773 撤回，Gemini 實跑留待以後。**12/14 停線**：本人在對話中說不用 Gemini（要加值），掃描照舊用 Antigravity 的 Gemini 4 Neon（原話與操作化見[協作附則「本次分工更新」][collab-1214]）；不再發射 Gemini、不請本人加值，只有本人新的明確指示才恢復。值得做的時候：本人明確恢復 Gemini、也決定加值之後；到時本機 CLI 若又換版，先照 #773 的做法重釘，實跑也一樣要暫時把 `scanner` 登記成 Gemini、掃完撤回。 來源：[#755 掃描人選裁示][r755-scanner]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

- **FIN-095｜Gemini 換版重釘靠人工核對：三處釘值沒有考題互相核對，核查的三道檢查沒有反向考題**。位置：settings.json Gemini 列的 `nativeSources`；scripts/gemini-review-evidence.js 的 `prepareNativeObserver`（檔名清單比對、版本斷言、預載器從第 4 個檔匯入）；scripts/gemini-auth.js 的 `PUBLIC_CLIENT_SOURCE_PIN` 與 `readPublicClient`；test/gemini-review-evidence.test.js 題名「靜態來源核查綁真入口、設定與預載器，漂移不放行且不執行 CLI」那一題。三處各寫一份同版本的值；考題裡用到 Gemini 列 `nativeSources` 的都自建合成設定，認證考題只跟自己寫死的值比。12/14 在樹外副本量過（細節在 #773 的掃描對帳）：把設定的 Gemini 列換回 0.64.0 的釘值，提到設定或 gemini 的 54 支考題沒有多紅；拿掉檔名清單比對、拿掉版本斷言、預載器改從第 3 個檔匯入，三種各自跑呼叫它的兩支考題都不紅，主幹也一樣。照程式讀，換版時漏改其中一處會在送出請求前停下（「原生來源集合不同」「原生來源已移動」、版本斷言、`GEMINI_AUTH_CLIENT_SOURCE`），不會帶著沒核過的檔跑（沒實跑）；缺的是之後有人拿掉或改錯這幾道檢查時，考題攔不到。抽公開 client 的四行錨點，考題只用合成字串；對真裝的 0.65.0 是 12/14 用唯讀探針量的（命中 1 次）。完成條件：加一題讀倉庫的 `settings.json`，核三處的檔名、順序、版本與核心檔雜湊一致；三道檢查各補反向考題（錯版本、錯檔名集合、預載器匯入的不是第 4 個檔），補不了的那一項就把題名收窄到考題真的守的範圍。**12/14 停線**：本人說先不用 Gemini（見 FIN-064），所以不會重釘。值得做的時候：本人恢復 Gemini、要重釘之前（跟 FIN-064 一起回來），或要改這三處其中一處時。 來源：[#773 掃描第 1〜3 條][r773-scan]。 **12/18 結案**：本人裁「一次刪掉」，這一條講的程式已刪。

已交付對帳：GS-B01 由 [#728][pr728]、GS-D04 由 [#730][pr730]、Gemini 核收與角色直接回歸由 [#734][pr734]／[#735][pr735] 交付；[#736][pr736] 的新掃描入口程式已合併，不能再列成尚未實作，啟用與實際掃描另按停止安排。

GS-F01／F02 已由 [#741][pr741]、F03 由 [#740][pr740]、F05 由 [#739][pr739] 交付。GS-F04 的資產目標、證券批次、設定管理初載／刪除／分類／內轉保存已由 [#738][pr738]、[#742][pr742]、[#743][pr743]、[#744][pr744]、[#745][pr745]、[#746][pr746] 分別交付；信用卡批次、設定體檢與店名規則分別留 FIN-003、FIN-004、FIN-034。#737 是 Argon 正式複審接線，與 FIN-003 不重複。

桌機欄寬、年月切換、本機保存指引與 TCB 指定拒收題由 [#710][pr710]／[#711][pr711]／[#712][pr712]／[#714][pr714] 交付；F 級文件、favicon、暫存指定覆蓋、記憶體 lint、有限來源帳與輸出超限由 [#716][pr716]／[#717][pr717]／[#718][pr718]／[#719][pr719]／[#720][pr720] 交付。訂閱確認／記帳保存與銀行舊表單未改欄位保存由 [#724][pr724]／[#725][pr725]／[#726][pr726] 交付。這些有限交付不結清來源、原生、並行、平台、歷史根因或其他明列未驗責任；[#721][pr721]／[#722][pr722] 的有限首版不結清 FIN-023／FIN-024 全目標。

以上以實際 merged 狀態及各支限定範圍對帳；PROJECT.md 舊「待辦」節的「承接／尚待程序」文字（2026-12-09 起在[待辦沿革歸檔][p]）作收件與交付沿革閱讀。既有未驗邊界不得推成已證故障，也不得升為已完成。#749 尚未交付的現況列於 FIN-001。

[p]: archive/backlog-history.md
[collab-1214]: project-collaboration.md#本次分工更新
[p750]: https://github.com/teacherjung/personal-finance-webapp/blob/484e92b1dd83b8e943562433e609d0997cfda78a/PROJECT.md
[project]: ../PROJECT.md
[qs-sol]: https://github.com/teacherjung/personal-finance-webapp/pull/748#issuecomment-6514104671
[platform-sol]: https://github.com/teacherjung/personal-finance-webapp/pull/689#issuecomment-6171974004
[close747]: https://github.com/teacherjung/personal-finance-webapp/pull/747#issuecomment-6620889615
[stage]: engineering-stage-evidence.md
[learning]: learning-hub-contract.md
[issue729]: https://github.com/teacherjung/personal-finance-webapp/issues/729
[pr649]: https://github.com/teacherjung/personal-finance-webapp/pull/649
[pr678]: https://github.com/teacherjung/personal-finance-webapp/pull/678
[pr683]: https://github.com/teacherjung/personal-finance-webapp/pull/683
[pr692]: https://github.com/teacherjung/personal-finance-webapp/pull/692
[pr695]: https://github.com/teacherjung/personal-finance-webapp/pull/695
[pr710]: https://github.com/teacherjung/personal-finance-webapp/pull/710
[pr711]: https://github.com/teacherjung/personal-finance-webapp/pull/711
[pr712]: https://github.com/teacherjung/personal-finance-webapp/pull/712
[pr714]: https://github.com/teacherjung/personal-finance-webapp/pull/714
[pr716]: https://github.com/teacherjung/personal-finance-webapp/pull/716
[pr717]: https://github.com/teacherjung/personal-finance-webapp/pull/717
[pr718]: https://github.com/teacherjung/personal-finance-webapp/pull/718
[pr719]: https://github.com/teacherjung/personal-finance-webapp/pull/719
[pr720]: https://github.com/teacherjung/personal-finance-webapp/pull/720
[pr721]: https://github.com/teacherjung/personal-finance-webapp/pull/721
[pr722]: https://github.com/teacherjung/personal-finance-webapp/pull/722
[pr724]: https://github.com/teacherjung/personal-finance-webapp/pull/724
[pr725]: https://github.com/teacherjung/personal-finance-webapp/pull/725
[pr726]: https://github.com/teacherjung/personal-finance-webapp/pull/726
[pr728]: https://github.com/teacherjung/personal-finance-webapp/pull/728
[pr730]: https://github.com/teacherjung/personal-finance-webapp/pull/730
[pr732]: https://github.com/teacherjung/personal-finance-webapp/pull/732
[pr734]: https://github.com/teacherjung/personal-finance-webapp/pull/734
[pr735]: https://github.com/teacherjung/personal-finance-webapp/pull/735
[pr736]: https://github.com/teacherjung/personal-finance-webapp/pull/736
[pr737]: https://github.com/teacherjung/personal-finance-webapp/pull/737
[pr738]: https://github.com/teacherjung/personal-finance-webapp/pull/738
[pr739]: https://github.com/teacherjung/personal-finance-webapp/pull/739
[pr740]: https://github.com/teacherjung/personal-finance-webapp/pull/740
[pr741]: https://github.com/teacherjung/personal-finance-webapp/pull/741
[pr742]: https://github.com/teacherjung/personal-finance-webapp/pull/742
[pr743]: https://github.com/teacherjung/personal-finance-webapp/pull/743
[pr744]: https://github.com/teacherjung/personal-finance-webapp/pull/744
[pr745]: https://github.com/teacherjung/personal-finance-webapp/pull/745
[pr746]: https://github.com/teacherjung/personal-finance-webapp/pull/746
[pr748]: https://github.com/teacherjung/personal-finance-webapp/pull/748
[minimatch-ghsa]: https://github.com/advisories/GHSA-g3hv-75wg-m249
[pr684]: https://github.com/teacherjung/personal-finance-webapp/pull/684
[pr696]: https://github.com/teacherjung/personal-finance-webapp/pull/696
[pr764]: https://github.com/teacherjung/personal-finance-webapp/pull/764
[pr765]: https://github.com/teacherjung/personal-finance-webapp/pull/765
[minimatch-ghsa-2]: https://github.com/advisories/GHSA-c859-jr93-m5j4
[pr749]: https://github.com/teacherjung/personal-finance-webapp/pull/749
[eslint-package]: https://raw.githubusercontent.com/eslint/eslint/v10.14.0/package.json
[config-array-package]: https://raw.githubusercontent.com/eslint/rewrite/main/packages/config-array/package.json
[backup-project]: archive/backlog-history.md
[backup-plan]: system-optimization-plan.md
[fxp-a]: https://github.com/advisories/GHSA-474x-hrwr-fgx4
[fxp-b]: https://github.com/advisories/GHSA-7cfw-w2rf-f3jc
[pr754]: https://github.com/teacherjung/personal-finance-webapp/pull/754
[pr755]: https://github.com/teacherjung/personal-finance-webapp/pull/755
[pr756]: https://github.com/teacherjung/personal-finance-webapp/pull/756
[pr759]: https://github.com/teacherjung/personal-finance-webapp/pull/759
[pr766]: https://github.com/teacherjung/personal-finance-webapp/pull/766
[pr768]: https://github.com/teacherjung/personal-finance-webapp/pull/768
[pr769]: https://github.com/teacherjung/personal-finance-webapp/pull/769
[pr770]: https://github.com/teacherjung/personal-finance-webapp/pull/770
[pr771]: https://github.com/teacherjung/personal-finance-webapp/pull/771
[r755-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/755#issuecomment-7477189789
[r755-g3]: https://github.com/teacherjung/personal-finance-webapp/pull/755#issuecomment-7477493318
[r757-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/757#issuecomment-7475501379
[r757-g3]: https://github.com/teacherjung/personal-finance-webapp/pull/757#issuecomment-7475957999
[r755-scanner]: https://github.com/teacherjung/personal-finance-webapp/pull/755#issuecomment-7462229479
[r756-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/756#issuecomment-7481576352
[r756-g3]: https://github.com/teacherjung/personal-finance-webapp/pull/756#issuecomment-7482042650
[r759-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/759#issuecomment-7484137052
[r760-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/760#issuecomment-7490128031
[r763-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/763#issuecomment-7545022262
[r764-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/764#issuecomment-7548098919
[r766-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/766#issuecomment-7624969461
[r766-order]: https://github.com/teacherjung/personal-finance-webapp/pull/766#issuecomment-7649404067
[r754-order]: https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7460504967
[r754-054]: https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7460737185
[r754-owner]: https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7461130084
[r754-058]: https://github.com/teacherjung/personal-finance-webapp/pull/754#issuecomment-7486671101
[r147-timing]: https://github.com/teacherjung/ai-collab-kit/pull/147#issuecomment-7650631236
[r768-r1]: https://github.com/teacherjung/personal-finance-webapp/pull/768#issuecomment-7650493517
[r768-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/768#issuecomment-7650624399
[r768-g3]: https://github.com/teacherjung/personal-finance-webapp/pull/768#issuecomment-7650672653
[r767-068]: https://github.com/teacherjung/personal-finance-webapp/pull/767#issuecomment-7651154302
[r769-flake]: https://github.com/teacherjung/personal-finance-webapp/pull/769#issuecomment-7651744176
[r769-r2]: https://github.com/teacherjung/personal-finance-webapp/pull/769#issuecomment-7652655758
[r769-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/769#issuecomment-7652903860
[r769-g3]: https://github.com/teacherjung/personal-finance-webapp/pull/769#issuecomment-7652968451
[r770-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/770#issuecomment-7653889643
[r770-r2]: https://github.com/teacherjung/personal-finance-webapp/pull/770#issuecomment-7654626313
[r771-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/771#issuecomment-7655902012
[pr772]: https://github.com/teacherjung/personal-finance-webapp/pull/772
[kit149]: https://github.com/teacherjung/ai-collab-kit/pull/149
[kit150]: https://github.com/teacherjung/ai-collab-kit/pull/150
[kit151]: https://github.com/teacherjung/ai-collab-kit/pull/151
[kit152]: https://github.com/teacherjung/ai-collab-kit/pull/152
[kit153]: https://github.com/teacherjung/ai-collab-kit/pull/153
[r149-ruling]: https://github.com/teacherjung/ai-collab-kit/pull/149#issuecomment-7658990429
[r147-yi]: https://github.com/teacherjung/ai-collab-kit/pull/147#issuecomment-7665607953
[r766-deps]: https://github.com/teacherjung/personal-finance-webapp/pull/766#issuecomment-7669882731
[s772]: https://github.com/teacherjung/personal-finance-webapp/pull/772#issuecomment-7670590831
[r772-r2]: https://github.com/teacherjung/personal-finance-webapp/pull/772#issuecomment-7670999988
[r772-fin064]: https://github.com/teacherjung/personal-finance-webapp/pull/772#issuecomment-7674054843
[r773-c]: https://github.com/teacherjung/personal-finance-webapp/pull/773#issuecomment-7677204337
[pr773]: https://github.com/teacherjung/personal-finance-webapp/pull/773
[r773-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/773#issuecomment-7677760148
[s154]: https://github.com/teacherjung/ai-collab-kit/pull/154#issuecomment-7690270197
[r775-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/775#issuecomment-7690657930
[r776-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/776#issuecomment-7744433848
[r776-fable]: https://github.com/teacherjung/personal-finance-webapp/pull/776#issuecomment-7744984190
[r776-r2]: https://github.com/teacherjung/personal-finance-webapp/pull/776#issuecomment-7743816320
[r777-r3]: https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7745415975
[r777-fable-r3]: https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7746137685
[r777-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7748917613
[r777-fable-debit]: https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7749657183
[r777-r5]: https://github.com/teacherjung/personal-finance-webapp/pull/777#issuecomment-7750555469
[r778-r3]: https://github.com/teacherjung/personal-finance-webapp/pull/778#issuecomment-7767457214
[r778-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/778#issuecomment-7767790026
[r779-scan]: https://github.com/teacherjung/personal-finance-webapp/pull/779#issuecomment-7776668065
