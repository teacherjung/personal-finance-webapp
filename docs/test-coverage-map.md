# 測試覆蓋率地圖

> 目的：找出「重要財務邏輯有沒有考題」，不是追求漂亮的總百分比。
> 沿革：Codex 建立（2026-07-22 基準）→ 系統優化階段三全面更新（2026-07-24，三路查證＋缺口獵捕）。

帳單格式的合成輸入、手寫答案、重跑方式與驗證限制，見[既有帳單格式回歸基準](statement-format-baseline.md)。

合庫電子化轉帳由 `test/tcb-transfer-statement.test.js` 覆蓋正式 PDF 抽字、座標分欄／分行、拒收、隔離庫預覽唯讀／套用／重匯與舊值保存；範圍與限制見[合庫施工計畫](tcb-transfer-statement-plan.md)。合成多筆跨頁不是銀行全版型驗證，亦未替缺逐筆餘額的帳單補造驗算依據。

## 怎麼執行

```bash
npm run test:coverage
```

這個命令使用 Node 內建的 coverage，不新增套件。它會先跑完整測試，再列出被測試載入之檔案的行、分支與函式覆蓋率。

## 怎麼讀報告

- 報告只包含測試過程中**曾被載入**的檔案。沒有出現在表內的前端頁面，不能解讀成已完整覆蓋。
- 全庫百分比適合觀察突然大幅退步，不適合當合併門檻；新增幾行說明或載入另一個大檔都可能改變數字。
- 財務 App 的優先順序是：金額公式、資料搬家與備份、整批原子寫入、機密欄位投影、外部帳單與券商資料解析。
- coverage 輸出裡的 `[schema] 剝欄位`、store 搬家衝突錯誤堆疊等訊息是**守門考題故意餵壞資料的迴聲**，不是測試失敗（以「fail 0」為準）。

## 2026-07-24 地圖（當時 791 題全綠；行 97%／分支 84%）

> ⚠️ **這張地圖的基準是 2026-07-24，已經過期**（2026-08-05 覆核）。之後大批考題落地
> （C4b 租戶隔離／C5 機密加密／auth gate／速率限制／解析器上限與行程隔離／異常輸入防線／
> 原型污染／個股研究 P1–P5＋F1–F5／錢的絕對邊界…），**題數已遠超當時**（現值請跑 `npm test`——本檔不抄即時值，抄進來的數字自己會漂），
> 而**這張整體地圖與其百分比自那天起未曾全面重建**（個別 PR 有跑過局部 coverage——
> 例如 #330 記了 `lib/stock-fundamentals.js` 的行／分支數字——但沒有回頭更新本表）
> ——下面的百分比不可當現況引用。
> 題數與百分比刻意不再逐一抄進本檔正文（抄進來的數字自己會漂）：題數以 `npm test` 為準、
> 覆蓋率要重跑才有數字。下表的「風險區域」判斷仍有參考價值，但**新成立的區域尚未納入**
> （HOSTED 租戶隔離、機密 envelope、auth gate、速率限制、資源上限與行程隔離、異常輸入防線、
> 原型污染、錢的絕對邊界機械層…），要看完整現況請以 repo 的 `test/` 與各契約為準。

| 風險區域 | 主要程式 | 現有安全網 | 判斷 |
|---|---|---|---|
| 淨資產、訂閱攤提、提醒、槓桿 | `lib/derive.js`（月度回顧與目標追蹤也住這裡，另列於下） | 單元測試與邊界考題；行覆蓋約 99% | 強 |
| SQLite 搬家、備份、交易寫入 | `lib/store.js`、`lib/repo.js` | 搬家衝突 fail-closed、必填驗證、交易 rollback、備份回歸；`test/securities-migration.test.js`（合約收緊一次性清掃的子行程端到端）、`test/snapshot-safety.test.js` | 強；錯誤處理支線（分支 59%）不追百分比 |
| 整批修改不得半套 | `lib/routes/crud.js`、服務層 worker | G3 原子寫入與失敗回滾考題（`test/guardrail-g3-atomic.test.js`） | 強 |
| API 機密欄位投影 | `lib/secret-fields.js` | 一般 GET 遮蔽、備份匯出保留的整合測試；證券機密（taishinSecPdfPassword／sourceAccountId／sourceRef）另有 `test/securities-import.test.js`＋`test/securities-preview-projection.test.js`；行覆蓋 100% | 強 |
| 信用卡／銀行帳單解析與分箱 | `lib/statement.js`、`lib/bank-statement.js`、三套 import service（statement-import／bank-import／securities-import） | 合成帳單、方向、去重、學習與分類回歸；`test/bank-import-batches.test.js`、`test/bank-learning.test.js`（45 題）、方向退路中線判向（階段三 H1）、對卡判定含同末四碼候選（階段三 M4）、端到端管線 `test/statement-pipeline.test.js`、認不出來的帳戶先問 `test/bank-account-questions.test.js` | 強；pdfjs 抽字層見「誠實缺口」 |
| 台新證券 PDF 解析 | `lib/taishin-securities.js` | `test/taishin-securities.test.js`（21 題：band 分欄、兩列記錄、彙總核對、表頭拆字合併、fail-closed 三擋——真實 03–06 對帳單校準過的合成回歸） | 強 |
| 證券交易正規化與去重 | `lib/services/security-trades.js`（reconcileFingerprintRows） | `test/security-trades.test.js`（19 題，內容比對＋計數對帳）、`test/securities-contract.test.js`（schema 合約） | 強 |
| 證券匯入、IB 雙寫與備份牆 | `lib/services/securities-import.js`、`lib/services/ib-sync.js`、`lib/store.js` 升級清掃 | `test/securities-import.test.js`（14 題：fail-closed／冪等／整批刪／備份牆／「securityTrades 不進現金流」不變式）、`test/securities-sync.test.js`（upsert 永不刪、⊆ 一致性、分原因跳過） | 強 |
| IBKR Flex 現金流換匯與收益 | `lib/ib.js`、`lib/services/ib-sync.js` | 合成 Flex 報表鎖住持倉、期末現金、多幣別現金流、成交損益、缺匯率略過；fxToBase 換算比與 income 寫回（階段三 M3，`test/ib-fx-income.test.js`） | 中強；真實網路重試不列入單元覆蓋目標（`lib/routes/market.js` 報價 proxy 同此政策） |
| 月度回顧＋退款配對抵減 | `lib/derive.js buildMonthlyReview`、`lib/bills-in.js`、`lib/services/statement-import.js` | `test/monthly-review*.test.js`（跨月抵回、部分退款不亂抵、一對一、先退後補自癒、HTTP 端點、呈現層）、`test/bills-in.test.js`（帳單到齊了沒）；總覽「消費回顧」的操作在 `test/overview-ui.test.js` | 強 |
| 目標追蹤 | `lib/derive.js computeGoalTracking`、`public/modules/goal-tracking.js` | `test/goal-tracking.test.js`（隔離端到端）＋UI 考題 | 強 |
| 每日洞察引擎（差異引擎／書籤） | `lib/services/insights.js`、`lib/schema.js sanitizeInsightState` | `test/insights.test.js`（16 題）；行覆蓋 100% | 強 |
| 快照與自動整理 | `lib/today-record.js`、`lib/month-records.js`、`lib/services/snapshot.js`、`normalizeIfRulesChanged` | `test/today-record.test.js`（每一種存檔都記、月底那天記最後的數字、記不成照樣存）、`test/month-records.test.js`（以前記錯的月份：列得出來、看過才改、清單不一樣就不改）、`test/snapshot-safety.test.js`（跨 await 不整包蓋回、時鐘倒退——月快照＋日線兩道（階段三 H2）、三匯率留痕）、`test/auto-normalize-gate.test.js` | 強 |
| 訂閱攤提前後端一致 | `public/modules/subscriptions-model.js` ↔ `lib/derive.js subCostForMonth` | `test/subscriptions-model.test.js`（**前後端對照考題**＋schema 邊界題；走散點 2026-07-24 結案 #264） | 強 |
| 請求大小分流 | `lib/http-body.js` | `test/request-limits.test.js`（大檔放行／一般 1MB 擋／備份還原 50MB） | 中強；真正風險＝新增大檔路由忘進分流表（考題抓不到，靠 docs/sync-index.md 同步點） |
| 店名規則資料化 | `lib/store-rules.js`＋`lib/services/store-rules.js` | `test/store-rules.test.js` | 強 |
| 前端純函式層 | `securities-view`／`goal-tracking`／`subscriptions-model`／`month-select`／`monthly-review-card`／`portfolio-*`（27 模組幾乎全數 100% 行覆蓋） | 各自的 UI 考題直測（esc/fmt 注入式） | 強 |
| 前端 DOM 接線層 | `dashboard`／`transactions`／`settings`／`securities`／`subscriptions` 等頁面模組 | **不在 node coverage 內**——靠隔離瀏覽器工作流驗證（隔離 DB＋合成資料＋fetch 樁；涉及畫面的 PR 必做） | 刻意分工：純函式抽出直測、接線層瀏覽器驗證 |

## 誠實缺口（已知、有記錄，非疏漏）

1. **PDF 抽字層的覆蓋邊界**：`statement.js extractLines`／`bank-statement.js extractBankLines`／`taishin-securities.js extractSecuritiesLines` 刻意各自對應帳單型態。合庫 `test/tcb-transfer-statement.test.js` 已以合成 PDF 走正式抽字入口，不能再概稱所有解析題只從合成座標列進場。其他版型與證券 async 包裝須逐路徑核對；本次未全面盤點，也不以合庫題推定 pdfjs 升級對其他版型皆有保障。
2. **匯入落盤接線的覆蓋邊界**：合庫 `applyBankStatement` 已有合成 PDF 經預覽／套用、repo 讀回、重匯及拒收後舊值保存的服務層題，見 `test/tcb-transfer-statement.test.js`。其他銀行分支與證券 `importTaishinPdf` 的解析至落盤接線須逐路徑核對；本次未全面盤點，不據合庫推定整族已覆蓋，也不將證券薄殼標為已完成。
3. **證券兩個 POST 路由殼**（import／batch-delete）缺的是**成功路徑**的 HTTP 煙霧測（服務層有完整直測；失敗與防線路徑已有 HTTP 級考題打到 `/api/securities/import`——大檔分流 `test/request-limits.test.js`、未登入 401 `test/hosted-auth.test.js`、名額 back-pressure `test/heavy-admission.test.js`）；漏的是「成功時路由接線」一類錯，價值中等。

## 維護規則

1. 改到金額、日期、幣別、方向或分類口徑，必須補一條能重現錯誤的考題。
2. 改到整批更新，至少考「成功全寫」與「中途失敗全不寫」。
3. 改到資料搬家或匯入，使用暫存 `STORE_FILE`，考舊格式、壞格式與衝突情境。
4. 改到 API 回傳，確認一般讀取不外洩機密，備份還原仍可完整往返。
5. 每次大型重構後重跑本命令，更新本表的判斷與真正缺口；不因單一百分比下降就補低價值考題。**明確不追的低分支率清單**：store.js（錯誤處理）、secret-fields.js（遮蔽 fallback）、monthly-review-card.js／portfolio-report.js（呈現支線）、server.js（開機接線）。
