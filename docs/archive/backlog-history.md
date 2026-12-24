# 待辦沿革歸檔（2026-12-09 從 PROJECT.md 搬出）

> 📦 **歸檔（2026-12-09，FIN-057 後半，[#765](https://github.com/teacherjung/personal-finance-webapp/pull/765)）**：`PROJECT.md`「待辦」節裡的收件、交付沿革與觸發條件，從主幹 `1333ca6c` 的那一節搬來（那一節開頭的兩點指路留在 `PROJECT.md`、改寫過），之後不再更新。
> **未結事項的現況看[理財未結事項清單](../backlog-status.md)**（FIN 編號），新的待辦也加在那裡；下方對照表寫每一條現在去哪看。
> 為什麼搬：待辦原本有兩個入口（`PROJECT.md` 那一節與 FIN 清單），現況要兩邊對；搬來之後只剩 FIN 清單一個入口。做法照 Fable 5.2 的建議，留痕在 [#765](https://github.com/teacherjung/personal-finance-webapp/pull/765)。
> 搬家只做兩種改動，其餘照原文：①連結目標改成從本檔出發的相對路徑（`docs/x.md` 改成 `../x.md`），連結文字不變；②「編號 1」那一行只留標題，其餘文字依本人 2026-12-09 的決定不搬（不宜公開；原文只在 Git 紀錄），在原處標明。
> 原文裡的「本檔」指搬家前的 `PROJECT.md`；「本節」「下節」「下方」「上列」「下列」指那時 `PROJECT.md`「待辦」節裡的位置；「本輪」「本次」「本支」指寫下那一句時的那一輪、那一次、那一支 PR。「承接」「尚待程序」「未分配」等字是當時的紀錄，現況以 FIN 清單為準。搬家不解除既有的停止與本人保留事項（搬家前那一節的原話：「既有停止與本人保留事項不因整理解除」）。

> 2026-12-18 起，下文連到的 `docs/gemini-*`、`docs/grok-*`、`docs/codex-grok-roles-plan.md` 已隨 Gemini、Grok 協作程式一起刪除，要看請翻版本歷史。
> 下文連到的 `docs/portfolio-reconciliation-plan.md`、`docs/subscriptions-record-preservation-plan.md` 已隨那兩個功能一起刪除（[#790](https://github.com/teacherjung/personal-finance-webapp/pull/790)），要看也請翻版本歷史。
> 2026-12-24 起，`runner-source-output-plan.md`、`fixture-lifecycle-plan.md`、`lifecycle-failure-evidence-plan.md` 也搬進本資料夾，下文的連結跟著改。

## 對照表

搬來的每一條（第一層的「- 」條目 88 條，加上「編號 1〜5」）各佔一列，順序照原文。「原條」欄是認條用的短名：有粗體標題的照抄標題，其餘是搬家時依原文開頭起的短名。「已交付」寫的是合併的 PR；同一列另寫 FIN 的，是那支沒做完、還留著的部分。

| 原本在哪一段 | 原條 | 現在去哪看 |
|---|---|---|
| 本輪範圍 | 本輪範圍（2026-10-20 更新）與底下四個子點 | 那一輪的範圍與本人原話照留在下方原文。子點「後端前提清單」裡有對應 FIN 的：銀行真實版型／帳戶身分＝FIN-026〜FIN-030；逐月逐檔股息與期末部位＝FIN-023、FIN-024；靜態加密／異地保存＝FIN-052；舊 archive／attributes 與 GIT 環境＝FIN-040〜FIN-042；完整執行身分＝FIN-008；平台量測＝FIN-043；原生安裝未驗項＝FIN-045。子點「掃描承接」的上游修復與原生專案入口已隨 #731、#736 合併 |
| 既有相依安全通報 | GHSA-6pq8-jhm2-2vcw｜qs 安全修補 | FIN-001 |
| 既有相依安全通報 | GHSA-g3hv-75wg-m249｜開發相依 minimatch 通報 | FIN-051 |
| 提供掃描的核實與分流 | GS-B01｜市場查詢的錯誤傳遞與參數防護 | 已交付：#728 |
| 提供掃描的核實與分流 | GS-D04｜驗證程序的失敗內因保存 | 已交付：#730（原文寫明診斷保存不表示原殘留根因已查明） |
| 提供掃描的核實與分流 | GS-F01｜投資資料的原型鍵與分層查表防護 | 已交付：#741 |
| 提供掃描的核實與分流 | GS-F02｜幣別文字進入 HTML 前補跳脫 | 已交付：#741 |
| 提供掃描的核實與分流 | GS-F03｜訂閱成本明細容忍缺名稱 | 已交付：#740 |
| 提供掃描的核實與分流 | GS-F04｜設定與資產等頁的晚到回應不要干擾新頁／新窗 | 資產配置目標、證券匯入紀錄、設定管理入口與刪除、收支分類保存、內轉分類保存已交付（#738、#742〜#746）；信用卡批次管理＝FIN-003，設定體檢入口＝FIN-004，店名規則保存＝FIN-034 |
| 提供掃描的核實與分流 | GS-F05｜信用卡預覽的關窗、重解析與重複送出保護 | 已交付：#739 |
| 提供掃描的核實與分流 | GS-D01｜前端排序鍵防禦候選 | FIN-005 |
| 提供掃描的核實與分流 | Gemini 角色與計數直接回歸補證 | 已交付：#734、#735 |
| 提供掃描的核實與分流 | Gemini 條件式原生掃描接線 | 程式已隨 #736 合併；啟用與實際掃描照協作附則「Gemini 條件式原生掃描」 |
| 提供掃描的核實與分流 | GS-D02｜後端保費週期標籤防禦候選 | FIN-006 |
| 提供掃描的核實與分流 | GS-D03｜開發環境維護／整理 | FIN-007 |
| 提供掃描的核實與分流 | 不重複列修：原報告 2 的共用 modal-shell | 不列：原文寫明已不符合核對基準 |
| 提供掃描的核實與分流 | 不重複列修：原報告 6 的銀行批次管理 | 不列：同上 |
| 提供掃描的核實與分流 | 不重複列修：favicon 與已刪驗收腳本等例子 | 不列：原文寫明以既有完成紀錄為準、不依舊掃描重新開工 |
| 既有待辦與交付沿革 | 銀行單筆刪除後讀取恢復 | 已交付：#704、#706；外部寫入＝FIN-016 |
| 既有待辦與交付沿革 | GN-01｜Gemini 原生事件容許契約 | FIN-036 |
| 既有待辦與交付沿革 | GN-02｜Gemini 準備入口直接自動考題 | 已交付：#701 |
| 既有待辦與交付沿革 | GN-03｜Gemini 正式入口錯誤分類 | FIN-037 |
| 既有待辦與交付沿革 | 網站小圖示請求回 404 | 已交付：#717 |
| 既有待辦與交付沿革 | 銀行收支桌機明細伸縮 | 已交付：#710 |
| 既有待辦與交付沿革 | 銀行收支與信用卡九位數金額 | 已交付：#710 |
| 既有待辦與交付沿革 | 銀行收支連續切換年月 | 已交付：#711 |
| 既有待辦與交付沿革 | 信用卡費讀取失敗的回復考題 | 已交付：#710；手機 M10＝FIN-038 |
| 既有待辦與交付沿革 | 信用卡費手機隱藏狀態考題 | FIN-038 |
| 既有待辦與交付沿革 | 信用卡費桌機現金流說明 | FIN-020 |
| 既有待辦與交付沿革 | 編號 1：匯入 2025 年更早月份的信用卡帳單 | FIN-021 |
| 既有待辦與交付沿革 | 編號 2：教學影片 | 學習專區與詞彙牆實作＝FIN-022；兩條「事件觸發」的跨線責任是常設責任，正本＝`docs/learning-hub-contract.md` 第三節 |
| 既有待辦與交付沿革 | 編號 3：證券交易 S4 對帳洞察 | FIN-023 |
| 既有待辦與交付沿革 | 編號 4：D5 第二批 | FIN-024 |
| 既有待辦與交付沿革 | 編號 5：電子發票載具 API 即時預算系統 | FIN-025 |
| 既有待辦與交付沿革 | （原生掃描接線） | 上游修復與專案入口已隨 #731、#736 合併；啟用與實際掃描照協作附則「Gemini 條件式原生掃描」 |
| 既有待辦與交付沿革 | （常設指示落點，#692 r1 發現 3） | 已交付：#692；入口位元組上限的現況＝FIN-071 |
| 既有待辦與交付沿革 | （長期驗收指路，#692 r1 發現 4） | 已交付：#716；Claude 實機與平台直接量測的未量項＝FIN-045、FIN-043 |
| 既有待辦與交付沿革 | （裁示對象說明，#690 r1 發現 2） | 已交付：#692 |
| 既有待辦與交付沿革 | （掃描工具，#673 掃描第 2 題前半）輸出上限 | 已交付：#720 |
| 既有待辦與交付沿革 | （掃描工具，#675 r1）建盒的屬性與過濾器 | FIN-040 |
| 既有待辦與交付沿革 | （掃描工具考題，#675 r2）子行程收到的 `GIT_*` | FIN-041 |
| 既有待辦與交付沿革 | （掃描工具，#675 r4）建盒順序 | 已交付：#692（F6④限定修法） |
| 既有待辦與交付沿革 | （掃描工具，#675 複審後掃第 3 題）受掃倉庫標籤 | 已交付：#692 |
| 既有待辦與交付沿革 | （掃描工具，#675 複審後掃第 3 題）掃描程式 sha256 | 有限磁碟來源帳已交付（#720）；完整執行身分＝FIN-008 |
| 既有待辦與交付沿革 | （掃描工具，#675 複審後掃反駁審查順帶）`-diff` 屬性 | FIN-042 |
| 既有待辦與交付沿革 | （掃描工具群組清理） | 已交付：#692（原文寫明是有限重查修法，未證實原 EPERM 根因或消除全部場景） |
| 既有待辦與交付沿革 | （合庫解析考題，#678 r1 發現 1） | 已交付：#714；版型與外部前提＝FIN-026〜FIN-030 |
| 既有待辦與交付沿革 | （合庫多頁版型，#678 r1 發現 2） | FIN-026 |
| 既有待辦與交付沿革 | 本機資料定位與保存指引 | 已交付：#712 |
| 既有待辦與交付沿革 | （合庫內轉分類，#678 r1 發現 6） | FIN-027 |
| 既有待辦與交付沿革 | （合庫拒收覆蓋，#678 r2 發現 1、r3 發現 5） | 已交付：#714；版型與外部前提＝FIN-026〜FIN-030 |
| 既有待辦與交付沿革 | （合庫其他存款種類，#678 r2 發現 3） | FIN-028 |
| 既有待辦與交付沿革 | （合庫備註行距，#678 掃描發現 5） | FIN-029 |
| 既有待辦與交付沿革 | （合庫名稱範圍，#678 r3 發現 4） | FIN-030 |
| 既有待辦與交付沿革 | （來源複製隔離，#718 計畫版 CI 失敗） | 已交付：#719；它提到的註解待辦＝FIN-009 |
| 既有待辦與交付沿革 | （型別射程註解，#719 r1 發現 1） | FIN-009 |
| 既有待辦與交付沿革 | （生命週期斷言指路，#718 r1 發現 1） | FIN-010 |
| 既有待辦與交付沿革 | （暫存覆蓋，#683 r1 發現 1） | 已交付：#718 |
| 既有待辦與交付沿革 | （暫存觀察器射程，#683 掃描發現 3） | FIN-011 |
| 既有待辦與交付沿革 | （暫存回報解析，#683 r2 發現） | 已交付：#718 |
| 既有待辦與交付沿革 | （暫存整組跳過，#683 r3 發現 2） | FIN-012 |
| 既有待辦與交付沿革 | （複審模型說明，#687 掃描第 2 項） | 已交付：#692；那條界線現在寫在協作附則「複審模型」節「次強模型的用途」那一點 |
| 既有待辦與交付沿革 | （模型驗證日期，#687 掃描第 4 項） | 已交付：#692 |
| 既有待辦與交付沿革 | （CI 版本靜態覆蓋，#688 r1 第 2 項及掃描） | FIN-013 |
| 既有待辦與交付沿革 | （銀行收支重試焦點，#689 r1 第 3 項） | 已交付：#703 |
| 既有待辦與交付沿革 | （銀行收支正常寫入的重讀提示，#689 Opus r5 第 1 項） | 已交付：#723 |
| 既有待辦與交付沿革 | （Codex 平台直接量測，2026-10-14 工具登記續項） | FIN-043 |
| 文件整理收件 | 匯入服務拆分候選（#729） | FIN-014 |
| 文件整理收件 | AI 解析文案審改狀態核對（#729） | FIN-031 |
| 交接工程待辦 | 交接原第 1 項：銀行收支手機讀屏順序 | FIN-039 |
| 交接工程待辦 | 交接原第 2 項：換頁後彈窗關閉的回焦 | 已交付：#694；全 UI7 驗收＝FIN-033 |
| 交接工程待辦 | 交接原第 3 項：彈窗焦點外框只在鍵盤操作時顯示 | FIN-032 |
| 交接工程待辦 | 交接原第 5 項：銀行收支未用樣式 | FIN-015 |
| 交接工程待辦 | 交接原第 6 項後續：匯入確認後的讀取失敗 | 已交付：#700、#703、#704、#706；跨視窗與外部寫入＝FIN-016 |
| 交接工程待辦 | 交接原第 24 項：訂閱列操作後的焦點與保存 | 已交付：#699、#709、#713、#724、#725；其餘列操作與完整並行＝FIN-017 |
| 交接工程待辦 | 交接原第 7 項：UI 驗收矩陣的鍵盤證據 | 已交付：#695；UI7 與原生驗收未驗部分＝FIN-033 |
| 交接工程待辦 | 交接原第 8 項：過期 storeRulesHash | FIN-044 |
| 交接工程待辦 | 交接原第 9 項：資料夾檔案權限 | 新快照與首次建立的機制已交付（#681、#688）；歷史證據未核實＝FIN-018 |
| 交接工程待辦 | 交接原第 10 項：Codex 工具完整名精確登記 | 精確登記已隨 #692 合併；Claude 側補裝與實機驗收＝FIN-045；平台直接量測＝FIN-043 |
| 交接工程待辦 | 交接原第 11 項：雲端版寫入撞版本的提示 | FIN-046 |
| 交接工程待辦 | 交接原第 25 項：service_role 等價寫法 | FIN-047 |
| 交接工程待辦 | 交接原第 26 項：overwrite 第二入口 | FIN-048 |
| 交接工程待辦 | 交接原第 27 項：考題留在系統暫存區的資料夾 | 已交付：#683 |
| 交接工程待辦 | 交接原第 12 項：忽略清單位置 | 已交付：#684；「正式產名或探針位置改變時，同步核 `test/ignore-positions.test.js` 與登記」＝FIN-072（12/09 補登） |
| 交接工程待辦 | 交接原第 13 項：結論聯集閘考題的條號比對 | 已交付：#686 |
| 交接工程待辦 | 交接原第 14 項：錢邊界考題的機制重述 | 已交付：#692（範圍照貼在 #689 的 Sol 代裁）；「探針原因或量測射程改變時，同步核對註解與完整性題」＝FIN-073（12/09 補登） |
| 交接工程待辦 | 交接原第 15 項：升版說明與成功訊息 | 已交付：#685 |
| 交接工程待辦 | 交接原第 16 項：升版考題 | 已交付：#685 |
| 交接工程待辦 | 交接原第 17 項：Grok 放行表對新版 CLI 重測 | FIN-049 |
| 交接工程待辦 | 交接原第 18 項：掃描配方公開「模型」欄 | 限定欄位已交付（#696）；跨次有限資訊通道＝FIN-074（12/09 補登） |
| 交接工程待辦 | 交接原第 19 項：掃描腳本檔頭升版沿革 | FIN-050 |
| 交接工程待辦 | 交接原第 22 項：Grok 帳號用量只留本機 | 已交付：#692 |
| 交接工程待辦 | 交接原第 23 項：驗收 E 級名單的已刪名稱 | 已交付：#697；Claude 待補驗收＝FIN-045，平台直接量測＝FIN-043 |

## 原文

- **本輪範圍（2026-10-20 更新）**：本人要求完成所有後端待辦；[總目標原話](https://github.com/teacherjung/personal-finance-webapp/pull/728#issuecomment-6297608626)與[簡單 CLI 補充](https://github.com/teacherjung/personal-finance-webapp/pull/728#issuecomment-6297698527)逐字正本在 AGENTS.md。依[實際 Sol 範圍裁示](https://github.com/teacherjung/personal-finance-webapp/pull/728#issuecomment-6297844896)，市場階段交付後先修 GS-D04，再有限核對 GS-D02；既有有限保存交付不重開，未驗的外部寫入／完整並行不冒稱全部安全。前端隨使用需求處理，手機與 HOSTED 保持停止；缺來源、本人判斷或其他擁有線的項目保留前提，不為清單歸零捏造修法。
  - **掃描承接**：本人新的條件式 CLI 切換授權及原話保留。依[簡化裁示](https://github.com/teacherjung/personal-finance-webapp/pull/728#issuecomment-6297846120)與[上游承接補正](https://github.com/teacherjung/personal-finance-webapp/pull/728#issuecomment-6298038910)，採最小必要入口；具體上游前言受理缺陷已觸發[同步前停止條件](https://github.com/teacherjung/personal-finance-webapp/pull/730#issuecomment-6298590535)，上游修復與理財同步已由套件 #121、理財 #731 完成，原生專案入口由 #736 承接。後續責任集中在下方「原生掃描接線」條；正式 Grok 複審不計作掃描。
  - **後端前提清單**：銀行真實版型／帳戶身分、逐月逐檔股息與期末部位等缺來源項等待可靠輸入；靜態加密／異地保存屬未定架構，不自動新增服務；套件共用 D1 長輸出缺口由套件擁有線處理，理財以檔案輸出保存完整結果。舊 archive／attributes 與 GIT 環境缺口須在重用相關舊路徑前修，新的入口依實際材料接法核對；完整執行身分、平台量測及原生安裝未驗項保留，不能由磁碟帳或考題代替。各項作用路徑、觸發與明示停止的 LOCAL PDF 等界線見上列完整裁示，完成條件是逐項有處置或具體前提，不宣稱技術債歸零。
  - **較早後台優先指示（原話保留，範圍由新目標更新）**：本人：「我想問一下待辦清單裏面的東西，能不能之後我邊使用理財網頁、邊提出修改的時候，再慢慢邊完成？只有後台的修正先完成就好。」[原話](https://github.com/teacherjung/personal-finance-webapp/pull/725#issuecomment-6285303047)。較早 10/18 的分工原話及來源完整保留於[協作附則](../project-collaboration.md#本次分工更新)，不改寫其當時效力；[入口三行整理裁示](https://github.com/teacherjung/personal-finance-webapp/pull/728#issuecomment-6298037415)。
  - 入口背景移錄（舊紀錄，非本輪重測）：⚠️ **實測代價**：#417 的 r7–r13 七輪退回全屬這一族；事後窮舉稽核 311 句現況斷言、**58 句站不住**（19%）。；沙盒落點沿革：舊的第二個落點 `test/cross-pr-merge.test.js` 2026-09-18 第 7 步隨舊閘退役。

### 既有相依安全通報（CI 核對）

- **GHSA-6pq8-jhm2-2vcw｜qs 安全修補**：由 [#749](https://github.com/teacherjung/personal-finance-webapp/pull/749)承接，override 精確固定公告修補版 `6.16.1`，鎖檔僅更新該套件。範圍及有限新舊產物驗證見[計畫](../qs-security-patch-plan.md)；當版 CI、Grok 正式複審及全部合併閘未完成前不記交付。本機相依仍為舊版，沒有安裝或重啟；B 級安裝與本人核心流程另留，不以 CI 代替。原來源與有限可達性查證見 [#748 技術裁示](https://github.com/teacherjung/personal-finance-webapp/pull/748#issuecomment-6514104671)；不將其誤寫為全部相依不可利用。

- **GHSA-g3hv-75wg-m249｜開發相依 minimatch 通報**：本輪舊鎖檔 audit 已含同一通報，並非 qs 修補新增；完整稽核退出 1，high／critical 為 0。位置為 `package.json`、`package-lock.json` 及 ESLint／config-array 相依鏈。限定核對的消費者仍採 10.x，未找到可直接採用的相容窄修補，不強制跨到公告修補版 11.0.1，也不將通報當已修。值得續作：上游提供適用修補、消費者正式支援已修補版、取得本案不可信 glob 且啟用 optimizationLevel >= 2 的可達反例，或必要檢查受阻。依 [Sol 分流](https://github.com/teacherjung/personal-finance-webapp/pull/749#issuecomment-6625377121)另項列管；[官方公告](https://github.com/advisories/GHSA-g3hv-75wg-m249)與 [ESLint 固定版相依](https://raw.githubusercontent.com/eslint/eslint/v10.14.0/package.json)。未完成當日所有版本的窮舉，不宣稱產品或完整供應鏈安全。

### 提供掃描的核實與分流（2026-10-20）

使用者提供的 Gemini 文字未附受掃版本；以下核對基準為 `0a52f82cbdc3e902839ebf260735511a31faed5a`。[#727](https://github.com/teacherjung/personal-finance-webapp/pull/727) 僅登記待辦，未修產品程式；後續承接狀態列在各項。該次分流未重啟掃描、手機或 HOSTED；後續掃描依上列新條件承接。來源逐項對帳見 [#727](https://github.com/teacherjung/personal-finance-webapp/pull/727)，分類依 [Sol 完整諮詢](https://github.com/teacherjung/personal-finance-webapp/pull/727#issuecomment-6293758167)。

#### 後端：優先處理

- **GS-B01｜市場查詢的錯誤傳遞與參數防護**（原報告 1，已重現）：[#728](https://github.com/teacherjung/personal-finance-webapp/pull/728) 已合併，[有限交付](https://github.com/teacherjung/personal-finance-webapp/pull/728#issuecomment-6297822391)保留實際 App 未驗界線。報價 query 僅接受缺省、字串 CSV 或單層字串陣列，異常形狀在服務前回 400；quotes／cape／realyield 透過既有 asyncRoute 交全域中介。隔離真 HTTP 已驗參數拒收、受控 async reject 後的下一次正常請求、真服務的成功／null／manual 退路與合成帳本保存；auto／insights 的既有 200 降級另有回歸題。落點與證據見[計畫](../market-query-errors-plan.md)；合併核收依該支 PR，工具驗證不等於本人實際重啟或實際核心流程驗收。

- **GS-D04｜驗證程序的失敗內因保存**（#728 基線附帶，非 Gemini 原報告）：由 [#730](https://github.com/teacherjung/personal-finance-webapp/pull/730) 承接。原完整推送的殘留內因未保存，後續成功不代表根因排除；新總目標依 [Sol 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/728#issuecomment-6297844896)立即補診斷，不等同型再發生。落點：`test/scan-fixture-cleanup.test.js`、`test/helpers/lifecycle-failure-evidence.js`；保留既有 reporter、拒收與清理判準，私有有界證據與公開提示分開。範圍及核收條件見[計畫](lifecycle-failure-evidence-plan.md)；正式驗證、複審與交付以該支當版收據為準。 先前 Grok 正式複審未完成；本人已[同意本輪改 Gemini](https://github.com/teacherjung/personal-finance-webapp/pull/730#issuecomment-6308077455)，依[Sol 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/730#issuecomment-6308173885)同支補原生接線。正式新 HEAD 全審、檢查及合併以該支紀錄為準，未用靜態掃描冒充通過。診斷保存不表示原殘留根因已查明。 本人另授權同支修復審查接線、設定核查及證據對帳後再交 Gemini；草稿保留至有效通過。舊輪不追認，工程責任、驗證及人工核收見[修復計畫](../gemini-review-repair-plan.md)。

#### 前端：隨使用需求處理

這裡包含程式防護與資料呈現，並非都屬於外觀微調；依本人前端延後指示保留。若後續證據證明正常資料路徑可造成安全或資料損失，須提出證據再討論提前，不以檔案在前端就認定無害。

- **GS-F01｜投資資料的原型鍵與分層查表防護**（原報告 3，函式層已重現）：異常幣別可污染共用原型；異常分層可讓加總變成字串、持股在主表及列印報表漏列。落點：`public/modules/portfolio-exposure.js` 的 fxExposure、`public/modules/portfolio-state.js`、`public/modules/portfolio-tables.js`、`public/modules/portfolio-report.js`。觸發：處理投資頁資料防護或實際遇到舊資料異常時；當版 schema 枚舉／匯入純驗證拒收本次異常 currency／layer，本次未跑該 HTTP 鏈，未證正常操作可植入，也未查真實資料。
- **GS-F02｜幣別文字進入 HTML 前補跳脫**（原報告 4，輸出層已重現）：主表、願望清單與列印報表把原始幣別接進 HTML；無事件的合成標記仍原樣保留。落點：`public/modules/portfolio-tables.js` 的價格輸出、`public/modules/portfolio-report.js` 的 fmtPrice0。觸發：處理投資頁文字安全防護時；這是已證輸出防線缺口，不是已證正常輸入可利用的攻擊，也未執行惡意腳本。
- **GS-F03｜訂閱成本明細容忍缺名稱**（原報告 5，已重現）：缺 name 的合成訂閱通過 pickWritable／validateImportItem 純驗證（未跑 HTTP 落庫），同額比較時 costDetailRows 的 localeCompare 丟錯。落點：`public/modules/subscriptions-model.js`、`public/modules/subscriptions.js` 成本明細入口、`public/modules/subscriptions-report.js` 報表呼叫端及對應考題。觸發：使用成本明細遇錯或安排該頁穩定性修正時；優先補呈現容錯，不自行改成名稱必填、刪舊列或更動攤提公式。
- **GS-F04｜設定與資產等頁的晚到回應不要干擾新頁／新窗**（原報告 2、6 的剩餘呼叫端）：原碼確認部分保存後無換頁核對而重繪，或讀取完成才開窗。落點：`public/modules/assets.js` 的 openTargets、`public/modules/settings.js` 分類／內轉保存與管理按鈕／體檢入口、`public/modules/settings-store-rules.js` 保存回呼、`public/modules/transactions-import.js` 的 openBatchManager、`public/modules/securities.js` 的 openSecBatches。觸發：使用出現換頁被拉回、關窗後再冒窗或新輸入被蓋時，按具體入口補延遲回應測試再修；這批未逐一完成行為重現，不宣稱全站皆壞。共用 shell 與銀行批次入口不列在此。
- **GS-F05｜信用卡預覽的關窗、重解析與重複送出保護**（原報告 2、6，合成編排已重現）：等待匯入時兩次觸發送出會送兩次請求；舊完成回呼可清掉替代視窗；改卡重解析後即使已取消仍可重開預覽。落點：`public/modules/transactions-import.js` 的 openStatementPreview、doImport、previewCard onchange。觸發：處理信用卡匯入體驗或資料保存問題時，先補整條 LOCAL 流程測試再修；目前證據是原碼加合成依賴，非原生瀏覽器／真 HTTP 全流程。後端已有 stmtRef 去重，兩次請求不等於已證重複落帳。

#### 需先查證或討論

- **GS-D01｜前端排序鍵防禦候選**（原報告 3）：`public/modules/tx-sort.js` 的 SORTERS 查表會讀原型，但呼叫頁面的排序鍵由固定表頭提供。落點：該模組、`public/modules/transactions.js`、`public/modules/cashflow.js`。觸發：取得正常操作可達的反例，或下次修改共用排序時再評估；不列成已證使用者可觸發的急件。
- **Gemini 角色與計數直接回歸補證**：[#735](https://github.com/teacherjung/personal-finance-webapp/pull/735) 將既有 `parseReply` 的模型角色與計數核對列為直接單元題，合法輸出與反例均不經完整入口的後段證據對帳；單一守衛突變、正式複審與交付以該支收據為準。#730 樹外自核與 #734 證據核收修復的歷史界線保留，不擴張模型資格或本人單次例外。
- **Gemini 條件式原生掃描接線**：由 [#736](https://github.com/teacherjung/personal-finance-webapp/pull/736)依已裁 [施工計畫](../gemini-native-scan-plan.md)承接官方掃描生命週期、四種讀檔搜尋工具與具名用途證據。Codex 實作、Grok 正式複審；Gemini 只任第三方掃描者。正式核收、真掃描與交付看承接 PR 當版紀錄，沒有完成接線不宣稱已啟用。

- **GS-D02｜後端保費週期標籤防禦候選**（原報告 3 延伸）：**正式 LOCAL HTTP 邊界核對完成，防禦候選未觸發**。在主幹 `38c268cf8ff4c94e3c3d8f49292b25886ff0861a` 以合成資料走正式新增／修改／匯入與 summary，45 個結果場、130 次請求；合法與缺省週期標籤符合預期，所列非法值回 400，拒收前後資料投影相同。[完整有限核對](https://github.com/teacherjung/personal-finance-webapp/pull/730#issuecomment-6298865670)；沒有修改 cycleLabel／schema，也未讀真資料或證明所有歷史輸入安全。落點：`lib/derive.js` 的 cycleLabel、`lib/schema.js` 與提醒考題。觸發：取得正常操作可達或可信舊資料的反例時再裁最小修補；不為候選清零新增純重構。
- **GS-D03｜開發環境維護／整理**（原報告附帶清單）：分支、工作樹、暫存與 stash 的舊數量不是產品錯誤，也不能直接作刪除依據。落點：本機環境，盤點入口 `tools/tidy-list.js`（套件檔只使用、不改）。觸發：有整理需求時重新唯讀盤點、核對持有人／未提交成果／證據保留及現有整理工作線，再依既有授權辦理；本次不刪除，不把舊數量寫成現況。

#### 不重複列修

- 原報告 2 的「共用 modal-shell 舊 close 直接清新窗」已不符合核對基準：現行有 DOM 身分守衛，對應新窗未存輸入保存題通過。
- 原報告 6 的「銀行批次管理晚回沒有守衛」已不符合核對基準：現行有頁面、彈窗與開啟序號檢查，初開慢 GET 不接管新窗的題通過。
- 報告沿用的 favicon 與已刪驗收腳本等例子，以本檔既有完成紀錄為準，不依舊掃描重新開工。

### 既有待辦與交付沿革

- **銀行單筆刪除後讀取恢復**：[#704](https://github.com/teacherjung/personal-finance-webapp/pull/704) 已合併，接續原4／6的單筆殘項，兩態提示及同 id 防重已由本人定案，模組內確認／讀取分離依實際Sol裁示；接法、證據與未涵蓋範圍見[計畫](../cashflow-delete-recovery-plan.md)。限定交付及[本人驗收轉述](https://github.com/teacherjung/personal-finance-webapp/pull/704#issuecomment-6247846492)已留痕；批次殘項由[#706](https://github.com/teacherjung/personal-finance-webapp/pull/706)已合併，依[雙域恢復計畫](../cashflow-batch-delete-recovery-plan.md)接續，產品推薦按本人授權代選，未冒稱本人實看；外部寫入仍另留。

10/18 本人曾結束 Gemini 工作線（[原話](https://github.com/teacherjung/personal-finance-webapp/pull/702#issuecomment-6249335559)）；下列 GN 是舊方案沿革。新掃描授權與接法依本輪範圍，不再把這段停止史當永久拒絕；未使用的舊事件協議不因此全部重啟。預設 Codex 實作、Grok 正式複審及其資料保護維持；#730 另依[本人單輪授權](https://github.com/teacherjung/personal-finance-webapp/pull/730#issuecomment-6308077455)改 Gemini 正式複審，原生接法見協作附則。實際掃描是否執行另依當次紀錄。

- **GN-01｜Gemini 原生事件容許契約**（#693 r1 待辦 1）：核定並驗證初始化工具宣告、permission mode 與 checkpoint 的容許契約；宣告清單不等於工具已執行。落點：`scripts/gemini-native-protocol.js` 的初始化與步驟驗證。原定觸發為正式接上原生CLI；本人取消後停止，不排自動續作。— **Gemini線已由本人停止，保留未啟用沿革**
- **GN-02｜Gemini 準備入口直接自動考題**（#693 r1 待辦 2）：#701 補 `prepareNativeScan` 的直接行為題，覆蓋來源重核、提供者乾淨狀態及文字 diff 拒收；三項對應防線突變均使本題失敗。落點：`test/gemini-native-runner.test.js` 的 GN-02 題；該版證據與核收以 [#701](https://github.com/teacherjung/personal-finance-webapp/pull/701) 的正式複審及合併紀錄為準，不以合成收據代替自動題。— **限定接線與直接回歸保護已隨 #701 合併**，見 [Grok r2 通過](https://github.com/teacherjung/personal-finance-webapp/pull/701#issuecomment-6238441417)及[當時收官](https://github.com/teacherjung/personal-finance-webapp/pull/701#issuecomment-6239647407)。當時實際掃描未完成，後續 Gemini 工作線依本人指示取消，不因歷史合併恢復啟用。
- **GN-03｜Gemini 正式入口錯誤分類**（#693 r1 待辦 3）：讓正式入口依錯誤種類回報，避免把其他失敗印成認證政策未准。落點：`scripts/gemini-native-runner.js` 的命令列 catch。原定觸發為正式入口開始可執行；本人取消後停止，不排自動續作。— **Gemini線已由本人停止，保留未啟用沿革**

- **網站小圖示請求回 404**：本支在 LOCAL 精確 `/favicon.ico` 入口供應既有品牌派生的小型 ICO，並處理送檔失敗的固定 JSON 與表徵標頭；HTTP、模式及原生證據見 [#717](https://github.com/teacherjung/personal-finance-webapp/pull/717)。圖像解碼／請求成功與頁籤採用分開記錄，未量部分不宣稱完成；只處理此條請求，不以過濾錯誤宣稱全站無錯誤。正式複審與交付核收依該支紀錄。

- **銀行收支桌機明細伸縮**：[#710](https://github.com/teacherjung/personal-finance-webapp/pull/710) 接續調整主頁明細，欄寬隨容器與固定比例伸縮，移除桌機最小寬度造成的橫向捲動；範圍與實際尺寸證據見[計畫](../credit-description-layout-plan.md)。匯入預覽及手機排列不在此項。
- **銀行收支與信用卡九位數金額**：[#710](https://github.com/teacherjung/personal-finance-webapp/pull/710) 的桌機金額欄改為 22% 並保持完整數字一行；有限 IAB 尺寸、長文字、跨月及操作欄證據見[計畫](../credit-description-layout-plan.md)，不擴為任意位數或所有瀏覽器已驗。
- **銀行收支連續切換年月**：[#711](https://github.com/teacherjung/personal-finance-webapp/pull/711) 接續修正前次讀取未完成時的舊閉包配對，年月事件讀同組當下值，保留原月份回退、失敗恢復與晚回覆保護；兩順序與有限接線／回退證據見[計畫](../cashflow-period-selection-plan.md)。正式核收以該支紀錄為準，不把另一組接線對照算成手機版面驗收。
- **信用卡費讀取失敗的回復考題**：[#710](https://github.com/teacherjung/personal-finance-webapp/pull/710) 在 `test/ledger-split-behavior.test.js` 補上切年失敗後再排序、新月份成功後失敗再成功、較新失敗後舊失敗不插提示的獨立行為題；承接 #676 複審 M1／M2／M9，正式突變及審查見該支紀錄。手機 M10 維持下列停止線。
- **信用卡費手機隱藏狀態考題**：`test/ledger-split-behavior.test.js` 與 `public/styles.css` 的手機月份選單回退及基礎隱藏規則仍缺回歸保護（#676 複審突變 M10 存活）；桌機版面定案、開始處理手機版面或修改這些規則時再補，不提前改手機畫面。
- **信用卡費桌機現金流說明**：`public/modules/transactions.js` 的桌機副標依指定文案不再就地說明信用卡費不計入現金流；若 William 後續要求此頁保留概念說明，再設計獨立說明入口。

1. **匯入 2025 年更早月份的信用卡帳單**〔這一行其餘的文字依本人 2026-12-09 的決定不搬進歸檔：不宜公開；原文只在 Git 紀錄。現況見 FIN-021〕
2. **教學影片**：**2026-08-25 分家獨立**——整條線（分工、兩條產線、治理、EPxx 腳本）移至 教學影片 repo（`../teaching-videos/`，GitHub `teacherjung/teaching-videos`），進度追蹤改在那邊。本 repo 這側**常態的工作**有兩件：①與 app 的交付契約＝`docs/learning-hub-contract.md`（含學習專區 v0 規格）②學習專區／詞彙牆的實作本身（尚未開工，詞彙短片累積 50–100 支後才排）。
   ⚠️ **另有兩條「事件觸發」的跨線責任，不在上面兩件裡、也沒有隨分家搬走**——完整內容＝**契約第三節**：把工讀生讀者測試的「看不懂的句子」餵回 app 就地解釋文案；**改了投資上限數字時**回頭改兩處所有尚未發布的腳本（EPxx 在影片 repo、詞彙短片在 Notion）。
   ⚠️ 原本這裡寫「**只剩**兩件事」＝排他語，會讓讀本檔的人合理判斷其餘責任都搬走了（`Codex #514 r7 中①`）。這一族（**列舉／排他語把後加的規則排除在外**）在影片線那份規則書上已連續三輪中刀，本支又犯一次——**寫「只有這幾件」之前，先問後面還有沒有別的**
   — ①的維護＝**Claude／Codex**；②的實作＝**Codex**（本 repo 的前端＋DB 施工）。
   ⚠️ **工讀生不在這兩件的負責人裡**：他們不進 repo、無 GitHub 權限（見 `docs/project-collaboration.md` 角色表），人也在影片 repo 那條線上。分家改寫時這行只修正了「人在哪」，卻把實作留在他們名下（`Grok 掃 #7`）。
3. 證券交易 S4 對帳洞察 — **Codex 施工**：[手動單筆參考數量首版](../portfolio-reconciliation-plan.md)見 [#722](https://github.com/teacherjung/personal-finance-webapp/pull/722)；台新自動期末持股、可靠帳戶與同口徑部位日期仍待來源，不以手動差額結清原目標。
4. D5 第二批：[#721 單報表配息參考換算](https://github.com/teacherjung/personal-finance-webapp/pull/721)已合併，原生驗收未完成；範圍與未完成邊界見[施工計畫](../dividend-equivalence-plan.md)及[交付紀錄](https://github.com/teacherjung/personal-finance-webapp/pull/721#issuecomment-6280355038)。月別／逐檔配息與投組對大盤比較仍缺對應來源，有限換算不結清原 D5。
5. （遠期）電子發票載具 API 即時預算系統（財政部 API，需申請；見「重要決定」） — **未分配**

工具與流程的待辦（不排優先序；開工印待辦 `tools/backlog-touch.js` 只讀 `- ` 開頭的條目；每條＝一句話／放在哪裡／什麼情況下值得做）：

- （原生掃描接線）上游前言受理修復 [套件 #121](https://github.com/teacherjung/ai-collab-kit/pull/121)與[理財 #731](https://github.com/teacherjung/personal-finance-webapp/pull/731)已合併；專案入口、用途證據及驗證由 [#736](https://github.com/teacherjung/personal-finance-webapp/pull/736)承接，完成與否依當版正式複審、真掃描及交付紀錄。舊停止與恢復條件、原件和有限核對保留；不把上游同步、預檢或正式複審當作已完成掃描。

**#692 合併界線**：下列標記隨 #692 合併的文字與限定修法，依[本人單次免再複審指示](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6210098773)合併；最終版本未取得有效 Grok 通過。較早 [Grok r1](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6209127404)的需修改結論、原完整檢查失敗、未證根因與未結量測依原紀錄保留，不能據此推成以後免審。

- （常設指示落點，#692 r1 發現 3；後續新增指示已觸發）「套件檔無例外」的日期與原話按當棵必讀附則逐字歸回 `AGENTS.md` 常設指示；附則保留來源及操作指路／`AGENTS.md`「William 的常設指示」、`docs/project-collaboration.md`「套件檔常設指示」／再新增或調整常設指示時，核對原話落點及入口位元組上限，不刪實質規範／**已隨 [#692](https://github.com/teacherjung/personal-finance-webapp/pull/692) 合併，依本節的 #692 合併界線保留驗證射程**；766f726 的正常完整檢查為 4572 題、4564 通過、7 略過、1 失敗，唯一失敗為鐵則12沿革精簡與逐字考題不一致；已恢復原文、不改考題判準，後續完整重驗另記。依「本次待辦觸發裁示（2026-10-16）」。
- （長期驗收指路，#692 r1 發現 4，屬實·進待辦）當時 F 級動作與兩側安裝手續指向「本次安裝與平台量測的界線（2026-10-14）」，通用完成條件與該次量測裁示混在同節，未來沿用時可能不易區分／`settings.json` 的 F 級 action、其產物 `PROJECT-SETTINGS.md` 與 `docs/money-guard-operations.md` 的兩側手續及該節／下次修改安裝驗收流程或下一支需沿用 F 級動作時，將通用完成條件另設不帶日期的小標，專屬裁示與未量缺項保留原處，再同步更新來源設定、產物與指路；本次未觀測到後續誤用 — **本輪已承接。[本支](https://github.com/teacherjung/personal-finance-webapp/pull/716)提供 F 級通用完成條件與日期專屬紀錄的分離整理，範圍含來源設定、人讀產物、兩側指路及有限文件考題；本題文件交付、A5 本人同意、正式合併及適用 H6 驗收狀態，見本支 PR 當版收據。本條不表示程序已完成，也不表示歷史 Claude 實機或直接平台未量項已補齊。**

- （裁示對象說明，#690 r1 發現 2；本次窄範圍已確認）當時 Session 的 25 項工程及必要前置之技術裁示由實際 Sol 承接，本人點頭、產品／畫面驗收、隱私公開與錢邊界保留事項不代決；歷史引文不改／`docs/project-collaboration.md`「審查回饋處置」與 `AGENTS.md` 常設原話／委任範圍再變或再修改詢問說明時，核對原來源及本人保留事項／**該次窄說明已隨 [#692](https://github.com/teacherjung/personal-finance-webapp/pull/692) 合併，依本節的 #692 合併界線保留驗證射程**；依「本次待辦觸發裁示（2026-10-16）」，不擴為永久或跨專案委任。

- （掃描工具，2026-10-11 #673 掃描第 2 題前半）歷史問題：輸出上限按字串長度計，訊息卻寫 bytes，跨線段整段收下；原觸發為下一支動到收輸出段／`scripts/grok-scan.js` 的輸出收集器／**本輪由 [#720](https://github.com/teacherjung/personal-finance-webapp/pull/720) 承接**，範圍見[施工計畫](runner-source-output-plan.md)：兩通道各按 UTF‑16 碼元計量、跨線段在接入前拒收；共用 sticky 旗標保留，任一超限即整輪拒收並排空後續資料。正式核收、合併交付與適用驗收尚待當版程序及收據，不據此恢復掃描；[K5 補正裁示](https://github.com/teacherjung/personal-finance-webapp/pull/720#issuecomment-6277506973)。
- （掃描工具，2026-10-11 #675 r1；複審後掃第 4 題補全）建盒子時 `git archive` 會照屬性檔挑過濾器（smudge）並執行本機 git 設定裡定義的程式，沒有旗標關得掉（diff 那一半 #675 已關）；屬性來源不只受審版本的 `.gitattributes`，還有全域（core.attributesFile、$XDG_CONFIG_HOME/git/attributes、~/.config/git/attributes）、系統層、$GIT_DIR/info/attributes；export-ignore、export-subst 不需要過濾器定義，也會讓盒子跟受審版本不一致（少檔或改字）／`scripts/grok-scan.js` 建盒那一段（可能的做法：改用 ls-tree＋cat-file 逐檔寫出、不經過濾與屬性）／這台機器裝了 git-lfs 或任何自訂過濾器、或本機任一層出現屬性檔時，或下一支動到建盒那一段時 — **已到、部分處理**：正式複審採 ls-tree＋cat-file 的 blob 路徑；未擴大的舊 scan archive 改造另支優先，須在下一次採用該舊建盒工作之前處理各層屬性造成的漏檔／改字及盒外過濾器執行風險。未實測本機 filter，不判安全或整條完成；依「本次待辦觸發裁示（2026-10-16）」
- （掃描工具考題，2026-10-11 #675 r2 Codex 測試待辦）當時掃描那一族考題只驗 git 呼叫的答案與原始碼形狀，沒有直接觀測子行程收到的 `GIT_*`／`test/grok-scan-flow-repo.test.js`、`test/helpers/grok-scan-flow-fixtures.js`／下次變更 Git 呼叫或抽換環境清理方式時 — **已到、部分處理**：新 formal 題已有真 wrapper 直接觀察；隨 #692 合併的 previousHead 的 round.diff 及原始遠端標籤呼叫有直接環境行為題與列名退化突變通過；已隨 [#692](https://github.com/teacherjung/personal-finance-webapp/pull/692) 合併，依本節的 #692 合併界線保留驗證射程。舊 scan archive 的直接覆蓋與建盒改造另支，在下次採用該舊路徑前一起處理；依「本次待辦觸發裁示（2026-10-16）」
- （掃描工具，2026-10-11 #675 r4 換做法後的對抗審查，主幹原本就有）歷史建盒順序：版本釘（`grok --version`，盒內第一次跑程式）先跑、之後父程序才往盒子裡寫 src.tar、解開原始碼、複製 node_modules，盒內程式若在那之前先放好捷徑，父程序的寫入會跟著走；之後的檢查抓不到／`scripts/grok-scan.js` 建盒那一段（可能的做法：原始碼與 node_modules 都備好、檢查完，再跑任何沙箱內的程式；或版本釘的程序群組先收掉）／下一支動到建盒順序或版本釘時；另外 `under()` 把 realpath(src) 也當成盒內，src 本身若被換成指到盒外的捷徑會被當成盒內（複審後掃第 2 題）。觸發要那支釘了雜湊的 grok 自己在 --version 時作怪（受審內容那時還沒解進盒子） — **F6④限定修法已隨 [#692](https://github.com/teacherjung/personal-finance-webapp/pull/692) 合併，依本節的 #692 合併界線保留驗證射程**：已將完整材料、相依及可信 canary 父寫移到首次未信任 CLI 前；formal 與 scan 的自有盒外標記保存題通過，退回舊排序時實際 assertion 紅，還原綠。完整父寫表已核；不據此認證全機探針或任意背景程序安全；依「本次待辦觸發裁示（2026-10-16）」
- （掃描工具，2026-10-11 #675 複審後掃第 3 題）歷史取值路徑：配方聲明與 launch.json 的「受掃倉庫」取自 `git remote get-url origin`，會被本機或全域 git 設定的 url.*.insteadOf 改寫成另一個 owner/name；只是紀錄、不是閘，內容的身分以 base..head 版本碼為準／`scripts/grok-scan.js` 算 repoLabel 那一段（可能的做法：讀未改寫的 remote.origin.url，並在說明寫明標籤由操作者的設定決定）／下一支動到紀錄欄位時 — **限定修法已隨 [#692](https://github.com/teacherjung/personal-finance-webapp/pull/692) 合併，依本節的 #692 合併界線保留驗證射程**：改讀未重寫的 remote.origin.url、保留原封閉 owner/name 解析與操作者標籤射程；合成 insteadOf 正控及兩用途配方／launch 行為題、Git 實收環境與有效突變已通過，不將遠端設定升為可信身分閘；依「本次待辦觸發裁示（2026-10-16）」
- （掃描工具，2026-10-11 #675 複審後掃第 3 題）「掃描程式 sha256」是建盒前的 git 檢查之後再讀一次磁碟算的，不是已載入的那份，也不含同一輪會執行的其他檔（lib/git-env.js、轉送器 scripts/grok-relay.js 是之後才從磁碟起的）／`scripts/grok-scan.js` 算 scanScriptSha 那一段（可能的做法：載入時就算，並把載入的本機模組與實際起的轉送器各記一個雜湊，像沙箱設定檔的 profileSha256）／下一支動到紀錄欄位或轉送器時 — **本輪承接有限磁碟來源帳**：本支以[施工計畫](runner-source-output-plan.md)列明 provider／runner 的固定來源、列名套件入口、實際 relay 與觀測階段，正式驗證及交付以[本支 PR](https://github.com/teacherjung/personal-finance-webapp/pull/720)收據為準。這不證已載入映像、所有間接相依、每次 profile 讀取映像或中途未替換；載入身分若被用作安全判定、載入方式／來源範圍再變，或有限帳出現漏替換反例，再裁受控載入架構。原「本次待辦觸發裁示（2026-10-16）」沿革保留。
- （掃描工具，2026-10-11 #675 複審後掃反駁審查順帶）受審版本或本機屬性檔寫 `-diff`（例如 `* -diff`）時，材料那段 `git diff --no-ext-diff --no-textconv` 會把檔案都印成「Binary files … differ」，送給 Grok 的 diff 等於被遮掉；不執行程式、不外洩，但材料不實／`scripts/grok-scan.js` 組材料那一段（可能的做法：加 --text，同時處理真正的二進位檔別把位元組灌進材料）／要掃的倉庫出現 .gitattributes 或本機任一層屬性檔時 — **外部屬性條件仍缺完整證據，未判安全或已修**；當版材料若被屬性遮蔽，須先修材料再正式複審；否則保留原條件，依「本次待辦觸發裁示（2026-10-16）」另續，不另造全域診斷或直接套 --text。
- （掃描工具群組清理，2026-10-11 #675 推送前鉤子紅一次；2026-10-16 #692 完整重推再紅，條件已到）背景 writer 考題的歷史全測失敗與單獨三次通過照留；本次堆疊核到正式 `scripts/grok-scan.js` 的 `killGroupAndWait` 在 SIGKILL 後查 signal0 回 EPERM，尚未執行考題後段 ps 觀察器。本次原樣單題通過不撤銷完整閘失敗；群組編號重用只是未驗假說，未證根因／helper 與 `test/grok-scan-process-group.test.js` 直接序列題；依 [GPT‑6.1 Sol 方案 A 技術裁示](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6202634036)，只在 SIGKILL 成功後 signal0 EPERM 時於原 200 次等待預算內最多三次重查，仍須 ESRCH 才繼續，保留原背景 writer／收尾失敗防線／**修法提交 58953ba45a16f3b98c0e87617ee4ef34f8b5a19a 的正常完整檢查已通過（4569 題、4562 通過、7 略過、0 失敗）；有限重查修法已隨 [#692](https://github.com/teacherjung/personal-finance-webapp/pull/692) 合併，依本節的 #692 合併界線保留驗證射程；未證實原 EPERM 根因或消除全部場景**

- （合庫解析考題，#678 r1 發現 1）當時「摘要為網銀轉帳」「種類為綜合存款」缺專屬拒收反例，移除限制仍全綠的歷史觀測保留；本輪依委任提前由 #714 補每題正式解析正控與單一條件拒收、各自撤保護的有效突變並合併交付，見 [#714 正式結論](https://github.com/teacherjung/personal-finance-webapp/pull/714#issuecomment-6261670909)與[合併收官](https://github.com/teacherjung/personal-finance-webapp/pull/714#issuecomment-6261785240)／`test/tcb-transfer-statement.test.js` 與 `lib/bank-statement.js`／未來改這兩道限制仍須同步維護拒收題；本次沒有放寬摘要、種類或其他真實版型 — **指定缺題已交付，版型與外部前提另留**
- （合庫多頁版型，#678 r1 發現 2）合成探針的頁尾、續頁表頭前頁首、每頁重印基準日會整份拒收；銀行真實多頁是否這樣排尚未量過／`lib/bank-statement.js` 合庫解析與 `docs/tcb-transfer-statement-plan.md`／第一份實際多頁合庫帳單被拒收時，先核版型、再決定校準範圍 — **未分配**
- **本機資料定位與保存指引**：[#712](https://github.com/teacherjung/personal-finance-webapp/pull/712) 承接 #691 的實測待辦，依實際 Sol 裁示修正 STORE_FILE 定位、JSON／NDJSON 公開錯誤與人工保存順序；LOCAL 側欄只顯示通用 SQLite 描述，保留靜態協定及 HOSTED 原內容。範圍、合成證據與生命週期限制見[計畫](../local-store-guidance-plan.md)；正式複審及合併核收以該支紀錄為準，不冒稱真實備份已可還原。
- （合庫內轉分類，#678 r1 發現 6）收款遮罩露六碼與本人帳戶末四碼不相認，轉給自己可能先列支出，需在預覽核對／`lib/services/bank-import.js` 的 `noteAccountSuffixes`、`ownSuffixSet` 與 `classifyBankTx`／每月多筆本人跨行轉帳都要手改時，提出具體比對方案給 William 裁示；不可逕自放寬本人帳戶判準 — **未分配**

- （合庫拒收覆蓋，#678 r2 發現 1、r3 發現 5）當時金額上限、基準日唯一、重複轉帳區、額外表頭、跨頁缺表頭及結尾後四種證據缺專屬反例；本輪依委任提前由 #714 補獨立正控／拒收與有效突變並合併交付，見 [#714 正式結論](https://github.com/teacherjung/personal-finance-webapp/pull/714#issuecomment-6261670909)與[合併收官](https://github.com/teacherjung/personal-finance-webapp/pull/714#issuecomment-6261785240)。金額含概要正負與交易正值邊界；結尾後已知表頭、民國日期、遮罩帳號、網銀摘要各自驗拒收／`test/tcb-transfer-statement.test.js` 與 `lib/bank-statement.js`／未來改限制仍須同步維護對應題；不結清真實多頁、分類、其他存款、備註行距或別名前提 — **指定缺題已交付，版型與外部前提另留**
- （合庫其他存款種類，#678 r2 發現 3）台幣概要含非綜合存款列時整份拒收／`lib/bank-statement.js` 與 `docs/tcb-transfer-statement-plan.md`／首次遇到此類帳單需匯入時，先請 William 決定跳過該種類或分開列管 — **未分配**
- （合庫備註行距，#678 掃描發現 5）合成的 14 點列距與跨 12 點備註會讓備註靠近下一筆；尚無銀行版型佐證其歸屬／`lib/bank-statement.js` 與 `test/tcb-transfer-statement.test.js`／取得實際密排或多行備註版型時，以可公開合成案例核對行距與歸位限制 — **未分配**

- （合庫名稱範圍，#678 r3 發現 4）合庫正式全名、英文名、簡稱「合庫」及中間帶空白的寫法不在已核准別名中，遇到此類機構戳可能另建帳戶；三碼本人證據門檻也用同一把身分尺認合庫，這些寫法會沿用主幹的短末碼判斷，裁別名時須一併檢查分類影響（#678 r4 發現 1）／`lib/bank-alias.js`、`lib/services/bank-import.js`、`test/bank-alias.test.js` 與 `test/tcb-transfer-statement.test.js`／首次出現這類機構戳時，核對法人同一性並請 William 裁示是否增列；本支不增列名稱 — **未分配**

- （來源複製隔離，#718 計畫版 CI 失敗）store-guidance 的來源遞迴複製遇到共享瞬時目錄消失，來源支持與 PDF 架構 lint 探針交錯的風險，尚未證實唯一根因／`test/store-guidance.test.js` 與 `test/pdf-isolate.test.js`／依 [Sol 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/718#issuecomment-6272464670)由 [#719](https://github.com/teacherjung/personal-finance-webapp/pull/719) 承接指定 producer 的記憶體 lint 與有限寫入觀察，範圍見[計畫](../test-source-isolation-plan.md)；指定修法已隨 #719 合併並完成[交付核對](https://github.com/teacherjung/personal-finance-webapp/pull/719#issuecomment-6277038479)。盒內測試限制及非阻塞註解待辦各自留痕，不把舊 CI 的唯一根因寫成已證實。

- （型別射程註解，#719 r1 發現 1）trackedJs 的註解仍把 PDF 接縫題建立隨機探針列為現況例子，該題已改用記憶體 lint／`test/ts-check-coverage.test.js` 的 trackedJs 註解／下次修改該註解或題目，或此例實際誤導診斷時，移除 PDF 現況例子或明標歷史，保留仍正確的 xlsx 例子與追蹤檔判準；依 [Sol 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/719#issuecomment-6276849387)不另開純註解 PR，本支只歸位待辦 — **屬實・進待辦**

- （生命週期斷言指路，#718 r1 發現 1）`verifyLifecycle` 的 `failureTarget`、`later.observerRestored` 與 contained 私有父根的兩則 `assert.throws` 缺少自訂修法指路；判斷本身未被證明失效／`test/scan-fixture-cleanup.test.js`／下次實際修改這些斷言、或需依其失敗輸出排障時，依 [Sol 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/718#issuecomment-6275029271)只補核對位置與重跑命令，不改判斷、不另開純訊息 PR — **屬實・進待辦**

- （暫存覆蓋，#683 r1 發現 1）當時生命週期考題未納入 grok-scan-flow-repo 與 grok-scan-flow-redaction；後續建立及收尾改動已觸發補覆蓋／`test/scan-fixture-cleanup.test.js`、`test/grok-scan-flow-repo.test.js` 與 `test/grok-scan-flow-redaction.test.js`／本輪由 [#718](https://github.com/teacherjung/personal-finance-webapp/pull/718) 承接兩檔的實際建立根、正常與指定故障場及有效突變，範圍見[計畫](fixture-lifecycle-plan.md)；正式複審及合併核收以該支紀錄為準，不預先結清。
- （暫存觀察器射程，#683 掃描發現 3）直接建立視界仍限本行程 mkdtempSync／`test/helpers/temp-root-lifecycle-observer.js`、`test/scan-fixture-cleanup.test.js` 及受影響考題／[#718](https://github.com/teacherjung/personal-finance-webapp/pull/718) 只承接已知 contained 子程序的私有父根、實際執行及內外空目錄反控，不聲稱直接觀察 child 每次建立。非同步 mkdtemp、mkdir 自建獨立根或 child 在既有父根外另建根時，再對實際路徑擴觀察與有效突變；這些條件仍保留。
- （暫存回報解析，#683 r2 發現）當時子行程 stdout 空白會先在 JSON.parse 報 SyntaxError，未到缺摘要斷言；原行為仍擋下、不構成假綠／`test/scan-fixture-cleanup.test.js`／本輪 [#718](https://github.com/teacherjung/personal-finance-webapp/pull/718) 同目的補空行過濾與缺摘要明確拒收，非空壞 JSON 仍拒收；正式核收以該支紀錄為準。
- （暫存整組跳過，#683 r3 發現 2）整個 describe 帶 skip 時，回報器把 suite 的跳過也收進明細，與官方個別題數不合而往安全方向紅；[原探針及處置](https://github.com/teacherjung/personal-finance-webapp/pull/683#issuecomment-6132842497)／`test/helpers/temp-root-lifecycle-reporter.js`、`test/scan-fixture-cleanup.test.js`／FILES 任一支開始使用 describe 時，帶事件 details.type 並區分 suite 明細，補真行為與有效突變 — **未分配**

- （複審模型說明，#687 掃描第 2 項；本次說明修改已觸發）`second` 供發審者依 F11 選用；產生器只代入 `strongest`，不是 CLI 自動 fallback／`docs/project-collaboration.md`「複審模型」及設定模型表的操作說明／下次修改複審降檔說明時，維持角色選用與 CLI 能力的界線／**該次一行說明已隨 [#692](https://github.com/teacherjung/personal-finance-webapp/pull/692) 合併，依本節的 #692 合併界線保留驗證射程；該次未改模型資格與命令**；依「本次待辦觸發裁示（2026-10-16）」。本人原 Opus 耗盡改 Fable 的決定留作沿革，暫用 Grok 仍依本人新指示。
- （模型驗證日期，#687 掃描第 4 項；本次登記變更已觸發）Claude `reviewers.verified` 已補實際 UTC 2026-10-15 的 CLI 版本核對日期與射程；該收據只核 `claude --version` 回 `2.1.300 (Claude Code)`、未啟模型，不表示本次已驗 Opus 模型或通道／`settings.json` 及官方產生的 `PROJECT-SETTINGS.md`／下次修改複審模型登記時，分開核對 CLI 日期與各輪實際模型證據／**該次日期文字已隨 [#692](https://github.com/teacherjung/personal-finance-webapp/pull/692) 合併，依本節的 #692 合併界線保留驗證射程**；依「本次待辦觸發裁示（2026-10-16）」，原發現見 [#687](https://github.com/teacherjung/personal-finance-webapp/pull/687)。

- （CI版本靜態覆蓋，#688 r1第2項及掃描）前瞻Node考題只驗主版下限，沒有排除不支援的23／`test/deploy-config.test.js`／雲端復工或調整CI前瞻版本時，改用既有支援判斷並補有效反例；現行CI的22.23.1與26均在支援範圍，本支不修改部署工作 — **未分配**

- （銀行收支重試焦點，#689 r1 第 3 項）當時鍵盤啟動「重新讀取」後，成功與失敗重繪都移除了原按鈕，jsdom 實測焦點回到 body／`public/modules/cashflow.js`、`test/cashflow-reload.test.js`／已由 [#703](https://github.com/teacherjung/personal-finance-webapp/pull/703) 合併，依[本人定案與施工計畫](../cashflow-retry-focus-plan.md)處理重試鈕／成功標題候選及接管取消；[本人驗收轉述](https://github.com/teacherjung/personal-finance-webapp/pull/703#issuecomment-6246732038)只涵蓋該支重試回焦，不擴為全站鍵盤
- （銀行收支正常寫入的重讀提示，#689 Opus r5 第 1 項）同頁 PUT／POST 成功後自動重讀期間，待更新提示與「重新讀取」可按外觀仍有改善空間／`public/modules/cashflow.js` 的寫入成功與頁內重讀狀態／由 [#723](https://github.com/teacherjung/personal-finance-webapp/pull/723) 承接現有重試鈕的停用狀態同步；已合併，當版正式複審、合併與本機交接見[收尾紀錄](https://github.com/teacherjung/personal-finance-webapp/pull/723#issuecomment-6283196702)；推薦代選不冒稱本人實看。此次不改提示文字、DOM 重建、焦點策略或後端寫入，不代表全部銀行操作或原生驗收完成。來源：[複審待辦](https://github.com/teacherjung/personal-finance-webapp/pull/689#issuecomment-6162553093)。

- （Codex 平台直接量測，2026-10-14 工具登記續項）平台命令 shell、HOME／PATH、shell 選項、匯入函式、預載環境鍵、啟動哨兵及 runtime build 尚無直接收據；依 [GPT‑6.1 Sol 平台量測 A 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/689#issuecomment-6171974004)，本次不新增旁觀 hook 或診斷 wrapper，未量狀態保留／`docs/money-guard-operations.md` 的平台量測界線、實際客戶端與全域接線環境／平台版本或啟動方式變動、出現相反證據，或另行準備出具體隔離量測方案時續作；信任、指紋、canary 與考題 shell 不代替直接量測，前案第③項不標完成 — **未完成，另排**

### 文件整理收件（2026-10-23）

來源：[文件收件 #729](https://github.com/teacherjung/personal-finance-webapp/issues/729)。本節只歸位候選與核對待辦，不啟動兩項實作；優先序與前端、手機、HOSTED 等前提依本檔當版指示保留。

- **匯入服務拆分候選**（#729）：重新評估銀行與信用卡匯入服務的循環依賴及職責拆分／位置：`lib/services/bank-import.js`、`lib/services/statement-import.js`／觸發：有具體維護需求、且現行必要後台修正完成後，再核當版契約與架構裁示決定是否承接；不直接照舊規格的「今天開工」執行。來源：倉庫外 `Archive/finance-documents-20261021/bank-statement-import-split-spec.md`；收件時觀察到互相 import 及規格新模組未存在，屬歷史觀察，實作前須重核 — **候選，未啟動實作**。
- **AI 解析文案審改狀態核對**（#729）：核對舊審稿仍需本人審改的句子是否已由後續回饋結清／位置：`public/modules/ai-consent.js`、`public/modules/ai-key-settings.js`、`docs/parser-generalization-plan.md` 及相關考題／觸發：下次調整 AI 同意告知、設定說明或本人提出文案意見時，先比對 #449、#450、#474 與本人留痕，只承接仍未結的句子，不把舊稿整份套回畫面。來源：倉庫外 `Archive/finance-documents-20261021/ai-copy-review.md`；功能及部分文案已有後續合併，全部本人審改是否完成仍待核對 — **核對待辦，未確認結清**。

### 交接工程待辦（文件精簡續作時歸位）

來源：2026-10-08 與 10-10 的倉庫外交接清單；本輪只歸位，未重新重現各項缺陷、未批准擴大施工。各條保留原號、值得做的時機、位置、代價與來源記號，開工前再查當時主幹；手機與雲端項目仍依 AGENTS.md 常設指示暫停。原第 20 項的檢查名稱已於本輪唯讀核對後補正；原第 21 項的決定已歸入下節。

- （交接原第 1 項）銀行收支手機摘要的讀屏順序跟看到的順序統一｜值得做：William 啟動手機整體設計時（C32）｜放：銀行收支手機版面｜代價：改一次版面結構（S005） — **未分配**
- （交接原第 2 項）換頁或同頁重畫移除入口後，共用彈窗關閉須回到目前頁面標題，沒有可用標題才回目前導航；舊關窗與舊回焦回呼不得干擾新窗｜值得做：整理全站鍵盤與彈窗焦點時獨立修正｜放：彈窗外殼、前端契約鍵盤段、彈窗考題｜代價：程式、回歸與突變、真瀏覽器、本人 E10 定案及正式複審 — **[#694](https://github.com/teacherjung/personal-finance-webapp/pull/694) 已合併，該支範圍的[本人驗收](https://github.com/teacherjung/personal-finance-webapp/pull/694#issuecomment-6221756272)通過（Codex 逐字轉述）**（S006、S199）。不延伸為全頁流程、跨瀏覽器或全 UI7 已驗收。
- （交接原第 3 項）彈窗焦點外框改成只在鍵盤操作時顯示（滑鼠開窗不顯示）｜值得做：William 確認滑鼠開窗不要外框（他已說橘框多餘）、且能補跨瀏覽器驗證時｜放：彈窗樣式、前端契約鍵盤段、考題｜代價：一支小 PR（S198；#648 r5 進待辦那條） — **未分配**
- （交接原第 5 項）原列三段未用樣式的整組刪除前提已被固定版可見箭頭推翻：`.cashflow-summary-head span` 命中兩個年月箭頭；兩條 `.cashflow-stat p` 僅本次桌機DOM未命中，不能推廣到所有狀態與手機｜值得做：下次整理銀行收支樣式、其他工作線預約解除後重核｜放：全站樣式檔的銀行收支段｜代價：逐條核實再決定是否刪除，不照舊估計整組刪（S010；#656歷史照留） — **反例與射程見[階段證據](../engineering-stage-evidence.md#原5整組刪除前提不成立)，本支未改CSS**
- （交接原第 6 項後續）匯入已確認後的 GET 失敗與同頁 `router()` 清空後讀取失敗，兩條缺口已由 [#700](https://github.com/teacherjung/personal-finance-webapp/pull/700) 合併處理：模組內只保留同次進頁的成功工作區，四態提示與唯讀重試分開寫入確認及讀取結果，原預覽續行不得接管新窗；不改共用 router、後端或樣式。本人四態定案、技術裁示、回歸、突變及隔離瀏覽器射程見[第二階段計畫](../cashflow-recovery-phase2-plan.md)；不把候選或 jsdom 當全部瀏覽器已驗。歷史 [#689 第一階段範圍修訂](https://github.com/teacherjung/personal-finance-webapp/pull/689#issuecomment-6148552512)及[當時反例](../engineering-stage-evidence.md#原6後續與原24仍未修的反例)保留，不追認為當時已修。**後續對帳**：原#700範圍不含刪除；單筆刪除由[#704](https://github.com/teacherjung/personal-finance-webapp/pull/704)、批次刪除由[#706](https://github.com/teacherjung/personal-finance-webapp/pull/706)各自合併交付，重試回焦由[#703](https://github.com/teacherjung/personal-finance-webapp/pull/703)合併交付；跨視窗與外部寫入另案，原第6項不整項結清。
- （交接原第 24 項）訂閱列圖示操作後失焦的第一階段已隨 [#699](https://github.com/teacherjung/personal-finance-webapp/pull/699) 合併：限定「考慮停用」標記鈕，依穩定身分回同筆標記鈕、同列編輯，再退「訂閱與近期扣款」標題；移焦、換頁、新窗或較新呈現接管則不搶回，失敗／空白不另新增焦點落點。[本人定案](https://github.com/teacherjung/personal-finance-webapp/pull/699#issuecomment-6234279922)、技術界線、真DOM與原生瀏覽器射程見[施工計畫](../subscriptions-row-focus-plan.md)。原生Enter的歷史未修反例仍見[階段證據](../engineering-stage-evidence.md#原6後續與原24仍未修的反例)，不追認當時已修；**刪除已由 [#709](https://github.com/teacherjung/personal-finance-webapp/pull/709) 合併**，合併後[工具代驗](https://github.com/teacherjung/personal-finance-webapp/pull/709#issuecomment-6254839462)不冒稱本人實看，含晚回覆呈現順序的必要前置；[實際技術裁示](https://github.com/teacherjung/personal-finance-webapp/pull/709#issuecomment-6254213190)與[計畫](../subscriptions-delete-focus-plan.md)分開記錄實作及驗證。三欄保存修復已由 [#713](https://github.com/teacherjung/personal-finance-webapp/pull/713) 合併，見[專項合成寫入／回讀代驗](https://github.com/teacherjung/personal-finance-webapp/pull/713#issuecomment-6260906024)；表單晚成功接管新呈現的限定修復由 [#724](https://github.com/teacherjung/personal-finance-webapp/pull/724) 依[計畫](../subscriptions-form-confirmation-plan.md)承接：分開成功事實與呈現資格，以獨立重讀入口確認；正式結果依該 PR 當版收據。記帳入口由 [#725](https://github.com/teacherjung/personal-finance-webapp/pull/725) 依[保存驗證計畫](../subscriptions-record-preservation-plan.md)補取消、單次成功、明確失敗與晚回覆保存考題，不改產品；正式結果依該 PR 當版收據。本項不代表全表單儲存、完整並行一致性或其他列操作完成，原24不整項結清。
- （交接原第 7 項）UI 驗收矩陣的鍵盤證據與 UI7 射程已由 [#695](https://github.com/teacherjung/personal-finance-webapp/pull/695) 文件補正合併，E 級不需操作 App 驗收；[收官](https://github.com/teacherjung/personal-finance-webapp/pull/695#issuecomment-6223067399)與[當版矩陣](../ui-acceptance-matrix.md)分列證據。未經實際原生鍵盤操作驗到的原生選單仍列未驗，DOM／腳本觸發事件不能替代；#694 單項驗收不擴為全 UI7，原生選單、跨瀏覽器與列印／手機仍依矩陣保留（S081、S200）。 歷史單一選單／短鍵盤樣本照留；後續新增 IAB 與 Chrome 兩產品的有限選單、五組 Tab、路由與個股頁籤證據，詳[來源及限制](../engineering-stage-evidence.md#原7後續兩產品有限樣本)。舊 IAB 不能整包推到新主幹，Chrome 版本／CSS viewport／console 未量；UI7 未收官，不稱跨引擎或本人驗收。手機及 HOSTED 依本人停線。
- （交接原第 8 項）匯入時把過期 `storeRulesHash` 寫回、該做的整理被跳過：#649 r2 的原樣服務／假 Postgres 交錯是真缺陷，**未修、證據限 HOSTED，依雲端停線保留**；有限 LOCAL 正式 HTTP 探針未重現，不代表普遍安全。依[實際 Sol 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/649#issuecomment-6254437465)，信用卡單筆意圖所需的同檔變更不恢復 CAS／跨寫入排序修補；若取得原樣 LOCAL 新反例再窄裁（S090）。
- （交接原第 9 項）data/ 資料夾的檔權限收緊要有機制維持：9/23 收成只有本人可讀，10/07 量到 26 檔只剩 15 檔，新產生的備份回到預設｜值得做：現在｜放：四條既有快照路徑在寫入前建立 0600 暫存檔、新每日備份目錄 0700，行為契約與考題見資料與儲存契約「本機快照的檔案權限」｜代價：一支備份權限 PR（S106、S187、S112） — **新快照機制＝[#681](https://github.com/teacherjung/personal-finance-webapp/pull/681)**。範圍由 William 本次授權的 GPT-6.1 Sol 代裁（[留痕](https://github.com/teacherjung/personal-finance-webapp/pull/679#issuecomment-6125172022)，不是 William 本人原話）。首次建立資料目錄及主檔的機制接由 [#688](https://github.com/teacherjung/personal-finance-webapp/pull/688) 處理，範圍與驗證見[施工計畫](../store-private-creation-plan.md)。現存檔案的一次性元資料操作另有倉庫外私有前後清單與逐項留痕；本檔不替真實檔案狀態背書。**仍未核實**：9/23「公開版本紀錄掃過、鑰匙沒進過公開倉庫」的原始證據；新機制與現存操作分開核，歷史證據仍未核實。
- （交接原第 10 項）Codex 工具完整名精確登記已隨 [#692](https://github.com/teacherjung/personal-finance-webapp/pull/692) 合併；Codex 的 #692 固定版本已由本人信任，指定無害 canary 拒絕及已授權非金融放行面通過，見[公開收據](https://github.com/teacherjung/personal-finance-webapp/pull/692#issuecomment-6218676521)。Claude 依本人指示等額度恢復後補原安裝／實機驗收，**整項未結清**（S157）；不表示350個工具均已實呼。平台直接環境量測與其他未量缺項另留，名字證據、金融禁令及完成條件見[錢的機械層手續](../money-guard-operations.md)。
- （交接原第 11 項）雲端版寫入撞到版本時前端靜默吞掉，使用者不知道沒存進去（9/29 稽核：資料本身安全、無遺失）｜值得做：回頭做線上版時（10/07 常設指示：雲端版先暫停）｜放：前端寫入的錯誤處理｜代價：盤點 33 個寫入點（S161） — **未分配**
- （交接原第 25 項）雲端版考題「資料層不得偷偷用 service_role」只抓得到字面寫法，9/26 協作-工讀生稽核的「已證實撐不住」表記為「service_role 的等價寫法」｜值得做：雲端版復工時（10/07 常設指示「目前雲端版都先暫停作業」）｜放：test/hosted-store-pg.test.js 第 260 行那題｜代價：一題考題（Fable 10/10 代裁加的） — **未分配**
- （交接原第 26 項）雲端版考題「overwrite: true 全 repo 只准出現在 /api/import、一定要帶 from」只抓同一行的字面呼叫，同一張表記為「overwrite: true 的第二入口」｜值得做：雲端版復工時（同上）｜放：test/hosted-import-overwrite.test.js 第 209 行那題｜代價：一題考題（Fable 10/10 代裁加的） — **未分配**
- （交接原第 27 項）考題在系統暫存區留下資料夾沒收：10/10 量到理財 test/audit-grok-scan.test.js 的 autopsy- 一萬一千多個、test/grok-scan-flow-*.test.js 的 grok-home-、outside-、out- 各數百到一千多個（套件那邊的同一件事記在套件待辦，套件 #73）｜值得做：下一支動到那幾支考題時順手改成用完收掉｜放：「考題與工具」｜代價：每支考題加收尾（套件 #73 的整理清單不列這種，名字不像審查樹） — **機制修正＝[#683](https://github.com/teacherjung/personal-finance-webapp/pull/683)**：audit 登記自有根並在安全斷言後恢復權限；流程考題沿用 keep 收尾。實際建立結果與正常／考題失敗／finally 前初始化故障的生命週期考題見 test/scan-fixture-cleanup.test.js；不清歷史殘骸、不改正式掃描證據保留。範圍由本次授權的 GPT-6.1 Sol 代裁（[留痕](https://github.com/teacherjung/personal-finance-webapp/pull/679#issuecomment-6126118521)，不是 William 本人原話）。
- （交接原第 12 項）忽略清單位置的限定整理已隨 [#684](https://github.com/teacherjung/personal-finance-webapp/pull/684) 合併；根目錄、PDF 探針目錄及正式升版產名的邊界見 `docs/ignore-positions-plan.md`，三份登記與生成檔同支改。大小寫依 Git 實際設定匹配，不宣稱跨模式嚴格小寫；不清歷史殘骸。值得再做：正式產名或探針位置改變時，同步核 `test/ignore-positions.test.js` 與登記（S044、S045、S246） — **Codex 實作，當時 [Claude r3 通過](https://github.com/teacherjung/personal-finance-webapp/pull/684#issuecomment-6135024505)，已合併**
- （交接原第 13 項）當時結論聯集閘的考題比對條號太鬆：用「含有 F5」比對，F50 也會過｜值得做：下次動那支考題時｜放：`test/review-verdicts.test.js` 的 `/F5/` 條號比對｜代價：改兩行（S028、S212） — **限定考題修正已隨 [#686](https://github.com/teacherjung/personal-finance-webapp/pull/686) 合併，見當時 [Claude r1 通過](https://github.com/teacherjung/personal-finance-webapp/pull/686#issuecomment-6137081456)**。完整引用依 [GPT-6.1 Sol／xhigh 代裁](https://github.com/teacherjung/personal-finance-webapp/pull/679#issuecomment-6131127069) 補強（William 本次目標授權，非本人原話）；範圍及驗證見[施工計畫](../review-reference-test-plan.md)，僅本專案登記文字考題，不改正式放行閘。
- （交接原第 14 項）兩處錢邊界考題的通用機制重述由本次工具登記變更整理，探針原因與限制保留，判準改指共同正本；範圍依 [GPT‑6.1 Sol 技術代裁](https://github.com/teacherjung/personal-finance-webapp/pull/689#issuecomment-6171743877)，非 William 本人原話｜放：`test/helpers/money-family-probes.js`、`test/money-boundary.test.js` 的指定探針註解與 helper 完整性雜湊｜值得再做：探針原因或量測射程改變時，同步核對註解與完整性題（S211）。
- （交接原第 15 項）升版說明與成功訊息的射程已隨 [#685](https://github.com/teacherjung/personal-finance-webapp/pull/685) 合併，日期另受 SAFE_DATE 限制，不把工具退出碼當成正式考卷通過；範圍由本次 [GPT-6.1 Sol 代裁](https://github.com/teacherjung/personal-finance-webapp/pull/679#issuecomment-6131536923) 核定，非 William 本人原話。 ｜值得做：下次動它時順手｜放：scripts/grok-bump.js｜代價（交接估計）：改兩句（S046、S221） — **限定交付已合併，見當時 [Claude r2 通過](https://github.com/teacherjung/personal-finance-webapp/pull/685#issuecomment-6136310851)**
- （交接原第 16 項）限定升版考題已隨 [#685](https://github.com/teacherjung/personal-finance-webapp/pull/685) 合併：指定目標短寫入與完整位元組、真 rename 後的四個最終 pin 比較、公開 assertLine 的直接守衛；其餘未獨立覆蓋的防禦條件保留劃界，不新增正式接縫或匯出。範圍由本次 [GPT-6.1 Sol 代裁](https://github.com/teacherjung/personal-finance-webapp/pull/679#issuecomment-6131536923) 核定，非 William 本人原話。 ｜值得做：下次動升版考題時｜放：升版考題｜代價（交接估計）：改兩題寫法、約六題新題（S047、S222、S048） — **限定交付已合併，見當時 [Claude r2 通過](https://github.com/teacherjung/personal-finance-webapp/pull/685#issuecomment-6136310851)**
- （交接原第 17 項）Grok 放行表沒對新版 CLI 重測過，要先有能錄下真實請求的代理｜值得做：下次 Grok 升版或放行表誤擋時｜放：掃描工具與考題｜代價：一支小工具、真掃一次（S051、S226） — **未分配**
- （交接原第 18 項）掃描配方公開「模型」欄的限定投影收窄已由 [#696](https://github.com/teacherjung/personal-finance-webapp/pull/696) 合併，見[正式收官](https://github.com/teacherjung/personal-finance-webapp/pull/696#issuecomment-6224356512)。該版四個已登記名稱時，單次配方模型欄列舉值域由64收為31；64組真流程及三種有效突變另有實跑證據。**限定欄位專項完成**（S229）；指定值、完整已知觀測集合與模型資格留痕保留，跨次有限資訊通道仍在，不是外洩量測或整份輸出零風險證明。後續專項時機照原記錄：掃描外送範圍擴大或配方改版時。
- （交接原第 19 項）掃描腳本檔頭的升版沿革補 10/03 新版相容修正那筆（兩支腳本帶日期）｜值得做：下次升版時｜放：`scripts/grok-scan.js`、`scripts/grok-relay.js` 檔頭｜代價：幾分鐘（S155） — **未分配**
- （交接原第 22 項）Grok 帳號用量狀況（429 等）只留本機，PR 只寫未執行加概略原因；本專案條款已隨 [#692](https://github.com/teacherjung/personal-finance-webapp/pull/692) 合併，落點見[合併版協作附則](https://github.com/teacherjung/personal-finance-webapp/blob/2aa7ba4a40204e5b45602906032e9a54a6c28ccd/docs/project-collaboration.md)「Grok（本專案）」用量回報段（S084）。本項記條款交付，不替每次執行背書。
- （交接原第 23 項）根目錄驗收 E 級腳本名單的八個已刪名稱清理、守表題及產物同步見[本項PR](https://github.com/teacherjung/personal-finance-webapp/pull/697)；原刪除祖先、當版不存在與歷史分級前置按[技術裁示](https://github.com/teacherjung/personal-finance-webapp/pull/695#issuecomment-6223320263)及[原收官補核](https://github.com/teacherjung/personal-finance-webapp/pull/695#issuecomment-6223320933)對帳，不追認歷史未做操作。保留整支 F 分級，沒有新增安裝差異的判定須核當版禁區投影、固定輸入與接線來源；#692 Claude 待補驗收另留。本項限定清理（S023）已[真正收官](https://github.com/teacherjung/personal-finance-webapp/pull/697#issuecomment-6225245094)：合併後F＋E、沒有新增安裝差異；不結清Claude原待補或平台直接量測。
