# 每日洞察引擎（變化引擎）施工計畫

> **活文件**：建立 2026-07-18（「天天愛用」體檢之後）。施工前後的功能微調若動到相關檔案，本計畫隨之更新（見文末變更紀錄）。協作程序依 RULES.md 與 docs/project-collaboration.md，驗證與合併後驗收依 docs/development-workflow.md（早期「使用者合併」的說法已由現行 RULES A4／A5 取代）。

## 一、為什麼要做（病根一句話）

體檢結論：這個 app 很會說「**現在的狀態**」，但完全不會說「**變了什麼、有什麼新的**」——

- 13 條提醒每天長得一模一樣（看久了變壁紙，就不想開了）；
- 每日自動快照是「**覆蓋**當月那一行」，不是累積 → 系統手上永遠只有每月一個點，連「今天 vs 昨天」都算不出來；
- 報價只在按「更新報價」時抓 → 「今天的漲跌」根本沒被記錄。

使用者拍板的鉤子＝「**打開就知道最近投組變了什麼、app 又給了什麼新見解**」。本計畫就是把時間維度接上去。

## 二、設計原則（施工時隨時對照）

1. **解讀優先於價格**：餵「懂了什麼／該注意什麼」，不餵紅綠數字盯盤（把多巴胺導向健康端，呼應投資最高原則「生存優先」）。
2. **平靜日不造噪音**：沒新鮮事就大方說「今天很平靜 ✓」——安心本身是價值，不製造假緊急。
3. **報喜也報憂**：警示解除要慶祝（「✓ 已解除：本月現金流轉正」），正向回饋只出現一次、不重播。
4. **教育不建議**：訊號解讀用「規則說…」口吻＋`.info-link` 白話彈窗，不給個人化投資建議。
5. **失敗靜默降級**：報價抓不到＝持股沿用上次的價格；CAPE／實質殖利率抓不到＝12 小時內用快取，過期又抓不到就退回手動填的值，沒填就缺值；其餘照常顯示（本機優先、離線可用），絕不擋開機、絕不跳錯誤打擾。（2026-09-30 起總覽最下面「開 App 自動更新檢查」的「更新洞察」一行會在 `/insights` 這次沒回成功時標 ⚠——寫在頁面上，不跳提示；CAPE／實質殖利率抓不到而洞察照常回來時那一行仍是 ✓。）

## 三、完工後的總覽長相（文字示意）

```
┌ 總覽 ──────────────────────────────────────
│ 淨資產  1,234.5 萬     ▲今天 +0.4%  ▲本週 +2.3%
│ [走勢線]               上次開啟：3 天前
│
│ 📬 自從你上次看（7/15 以來）
│   🆕 ECY 由「常態」→「加碼」：美股便宜了一點（白話解釋）
│   🆕 台積電穿透曝險 14.2%，離 15% 上限剩 0.8%
│   ✓ 已解除：本月現金流轉正 👍
│   ▸ 持續中 3 項（收合）
│
│ [四張 KPI 卡照舊，各加 Δ 小字]
│ [資產配置] [淨資產走勢]（照舊）
└────────────────────────────────────────────
```

要點：
- 最上面一排四格（淨資產、本月淨資產變動、資產、負債）只放現在的數字，不放今天／本週／自上次的變動，也不放上次開啟時間（William 2026-12-19 要求，見文末變更紀錄；上圖是當初的構想）。
- 上圖「自從你上次看」那一塊現在分三段：最急的一件（小森森旁邊）→「投資提醒」（要核對的 ETF 比重、估值跳檔，標出上次查看後新增幾項）→「持續追蹤」（見文末 2026-12-19 的變更紀錄）。
- 新出現的標「新」、已解除的寫一行；不急的不佔位子，收在「查看全部」。
- 訊號跳檔獨立成卡（ECY 常態→加碼）＋白話解讀彈窗。
- 「平靜」只代表沒有新變化，所以不寫「一切正常」（2026-12 全盤評估實跑：逾期保單第二天起被說成一切正常）。

## 四、新建材（資料面）

| 建材 | 形狀 | 寫入口（擁有者） | 驗證（櫃檯） |
|---|---|---|---|
| `dailyValues` 日線集合 | `{date(YYYY-MM-DD 必填), netWorth, assets, liabilities, pfValue, pfCost, usdTwd}`，每本地日一行：**當日覆寫、跨日累積**（與月快照的「同月覆蓋」不同！） | 每一次存檔與開 app 時（`lib/today-record.js`） | `READONLY_COLLECTIONS`＋`FIELD_SCHEMA`＋`REQUIRED_FIELDS: ['date']`（沿用 month 必填機制，strip 整筆濾除） |
| `insightState` 書籤物件 | `{lastSeenAt, prevSeenAt, netWorth, pfValue, reminderKeys[], tiers{us,china,japan,korea,taiwan}, usdTwd}` | GET /api/insights 服務層（讀取即更新書籤） | 仿 `learnedCategories` 加專屬 sanitizer 接進 `sanitizeDbForWrite` |
| 提醒穩定鑰匙 | 每條 reminder 多 `key` 欄（規則代號＋實體 id/代號，如 `conc-TSMC`、`card-due-{id}`；**不可**用訊息文字或陣列索引——文字含金額會變、索引會漂移） | `derive.js computeReminders` | 考題鎖住「同狀態兩次計算 key 相同」 |
| 訊號分檔共用模組 | `public/modules/signal-tiers.js` 純函式（前後端共用，仿 `categories.js` 前例）——把 portfolio.js 的 tier 門檻搬出來成**單一真相** | 前端 portfolio.js＋後端 insights 服務 import 同一份 | 既有「估值訊號門檻三處一致」同步點收斂成一份（AGENTS.md 同步更新） |
| 市場資料服務化 | `routes/market.js` 的抓取＋快取抽到 `lib/services/market-data.js`，路由變薄殼；後端服務可自呼（不必繞 HTTP） | — | 測試用 fetch 注入（仿 ib-sync `fetchImpl` 前例） |
| `settings.quotesLastAt` | 報價上次更新時間（ISO 字串；server-owned，仿 `ib.lastSync` 前例，不進前端白名單） | 報價更新流程 | `sanitizeSettingsDeep` 驗字串 |

## 五、施工順序（一步一 PR）

| 步 | 內容 | 動到哪些檔 | 驗收 | 大小 | 重啟 |
|---|---|---|---|---|---|
| **D0 日線收集** ✅ | `dailyValues` 集合；開 app 的 auto 流程順手 upsert 今日一行（GET 端點隨 READONLY_COLLECTIONS 自動生效） | `lib/services/snapshot.js`、`lib/schema.js`、`lib/store.js emptyDb`、`lib/types.js`、`data/seed.json`、test | 同日重開只一行；跨日累積不覆蓋；缺/壞 date 進不了櫃檯 | 小 | 要 |
| **D1 報價自動更新** ✅ | 市場資料服務化；開 app 時報價若 >1 小時舊 → 背景自動更新持股報價＋匯率（失敗靜默用舊價）；寫 `settings.quotesLastAt` | `lib/routes/market.js`→`lib/services/market-data.js`、auto 流程、`lib/schema.js`、test（fetch 注入） | 注入假報價→日線行反映新價；抓失敗→照舊價、不擋開機 | 中 | 要 |
| **D2 提醒配鑰匙** ✅ | 每條提醒加穩定 `key`（純加欄，UI 不變） | `lib/derive.js`、test | key 穩定、含實體識別；既有測試全過 | 小 | 要 |
| **D3 書籤＋差異引擎** ✅ | `insightState`；`lib/services/insights.js`（自上次 Δ／固定窗 Δ／🆕／✓已解除／跳檔／平靜判定）；`GET /api/insights`；`signal-tiers.js` 共用模組（portfolio.js 改 import）；後端自呼 market-data 算 ECY tier | 上述＋schema sanitizer＋types＋test（新增/解除/跳檔/首次/平靜五情境） | 隔離 DB 考題全過；真資料**唯讀**驗證（只看計數／布林） | **大** | 要（合併後建議 Codex 審一輪） |
| **D4 總覽新聞牆** ✅ | 總覽改版：動態三段區、Δ chips、跳檔卡＋白話彈窗、平靜行、KPI Δ 小字 | `public/modules/dashboard.js`、`public/styles.css` | 8 頁 reload 零 console error；瀏覽器唯讀實測＋截圖 | 中 | 不用（純前端） |

**D5（D0–D4 之外的擴充）**：配息解讀、大盤基準比較（需加基準資料）、目標追蹤（「照這速度離目標 N 個月」）。[#721](https://github.com/teacherjung/personal-finance-webapp/pull/721) 先做[單報表配息參考換算](dividend-equivalence-plan.md)：依完整報表期間，以股息加替代股息的稅前合計除以手填 USD 單價，顯示中性的參考單位。這不表示「本月多買幾股」，也不完成月別／逐檔事件或投組對大盤比較。

## 六、邊界情境（先想好，別等 Codex 抓）

- **首次執行沒書籤**：全部提醒當「持續中」、不標 🆕（避免假新鮮感洪水）；「自上次」不顯示，只顯示固定窗（今天／本週）。
- **同日第二次開**：🆕 已被上次讀取吸收 → 顯示平靜行＋固定窗照常。誠實，不造假新鮮。
- **報價抓不到／離線**：用舊價寫日線（原則 5），畫面照常，角落標報價時間。
- **舊資料沒日線**：本週／本月 Δ 找「最接近的既有日」比；資料不足就不顯示該窗（不硬算）。
- **平靜判定**：無 🆕、無 ✓、無跳檔、且 |今日 Δ| 低於門檻（初值 0.3%，施工時可調）→ 平靜行。
- **dailyValues 大小**：一天一行、永久保留（一年 365 行，SQLite 毫無壓力）；未來要壓縮再議。
- **還原 D0 之前的備份會清空日線**（自審 r3）：`/api/import` 是「整包取代」語意，舊備份沒有 `dailyValues` 這個鍵 → 還原後只剩還原那一下記的今天。與 `snapshots`/`portfolioSnapshots` 同款行為，但日線是**純歷史、過去的日子補不回來**（月淨值點使用者還能自己推，日線不行）。等 D3/D4 讓日線在畫面上看得見之後，匯入的確認對話框要加一句提醒。
- **書籤更新時機**：`GET /api/insights` 被讀取＝視為「看過了」，當下更新書籤。只有總覽會呼叫它。

## 七、之後再說（明確不在本計畫）

- **關著也主動推播**（常駐排程＋macOS 通知／每日信件／選單列）＝獨立基建案，等 D0–D4 驗證「開 app 就有料」的習慣先成立。
- 教學功能線（依 2026-07-14 路線：功能齊備後導入）。

## 八、變更紀錄

- 2026-07-18　建立 v1（「天天愛用」體檢之後；使用者指示：先做功能微調、計畫隨變化滾動更新）。
- 2026-12-27　分頁一直開著、換了一天時，洞察再抓一次（等股價與今天的數字更新完）：跟隔天重新整理一樣。同一天裡重畫照舊不再抓，書籤才不會把剛冒出來的 🆕 吃掉。
- 2026-12-19　總覽的提醒區依 William 給的四張圖重做：最急的一件獨立放最上面；ETF 國家比重有新資料但沒有自動換上的畫成一張卡，看過之後縮成一行；其餘在「持續追蹤」，超過投資上限的合成一列；「查看全部」「N 件要注意」開同一種明細視窗（繳費與到期、投資上限、其他）。「今天市場平靜，一切正常」那一行拿掉。資產配置移到提醒區下面、改成一條橫的：提醒區需要整排的寬度才不會折成好幾行。
- 2026-12-19　拿掉淨資產旁的 Δ chips（今天／本週／自上次）。William 原話：「總攬的『淨資產』只要顯示淨資產的數字…就好了」。同日他再要求資產、負債各自一格、「移除上次開啟」、有要注意的事才變成按鈕跳窗說明；投組 KPI 的「自上次」經他同意一起拿掉。後端照舊算：今天的變動仍用來判斷「平靜」。
- 2026-09-30　總覽最下面新增「開 App 自動更新檢查」區塊（格式出處＝#653 留言 5905965930），其中「更新洞察」一行讀同一次 `/insights` 抓取的結果；原則 5 補一句。
- 2026-07-22　**D4 完工**（總覽新聞牆，純前端）。hero Δ chips（今天/本週/自上次）＋「上次開啟 N 天前」；動態三段（🆕→✓已解除→持續中收合）＋跳檔卡白話彈窗＋平靜行；投組 KPI 加「自上次 Δ」小字。當前提醒以 summary 為準（含 detail）、insights key 集合分新/持續，insights 失敗整段退回舊「需要處理」。**實作重點差異**：`/insights` **一次 app-open 只抓一次（快取 Promise）**——開機自動流程（snapshot/auto…）資料變動會重繪總覽，每次重抓會讓第二次抓把剛冒出的 🆕 秒吸收（合成資料瀏覽器實測抓到），故快取整份、書籤只更新一次；重整頁面才重抓。**合成資料唯讀實測**：news wall（🆕×6/✓/🔀）、Δ chips、上次開啟、KPI Δ、跳檔白話彈窗全正確、零 console error（用 finance-test 啟動設定指向 /tmp 合成 store，不碰真實資料、不污染真實書籤）。**每日洞察引擎 D0–D4 全數完工。**
- 2026-07-22　**D3 完工**（純後端＋前端 signal-tiers 抽出，無新可見 UI，D4 才接畫面）。實作與計畫的重點：①`insightState` 書籤存**提醒輕量快照 `{key,title,module,level}`** 而非只存 `reminderKeys[]`——「✓ 已解除」要顯示「解除了什麼」，只有 key 給不出人看得懂的字（計畫原文只寫 keys，這裡務實加 title）。②`signal-tiers.js` 純模組抽出（前端 portfolio.js＋後端 insights.js 共用；估值檔位門檻收斂成一份，AGENTS.md 同步點更新）。③後端自呼 `getCape`/`getRealYield` 算 ECY 跳檔，失敗靜默 null。④read-await-write：先 await 報價、再 getDb→算→saveDb。⑤**踩到 store 坑**：頂層 map 型鍵要同時進 `KV_KEYS`＋`KV_MAP_KEYS`，漏了 save 靜默不寫（已補註解警告）。16 考題（signal-tiers 門檻 6＋差異引擎五情境/固定窗/自上次/同日二開/sanitizer 10）。**真資料唯讀驗證留待 D4**（D3 無畫面）。
- 2026-07-22　**D2 完工**。19 條提醒都配了穩定 `key`（規則代號＋實體 id/代號）：singleton 用規則代號（cashflow-negative／emergency-fund-low／emergency-fund-optimistic／conc-equity-total／ib-underwater／ib-leverage／ib-idle-cash／fx-usd-high／fx-usd-low）；per-entity 用實體 id 或穩定代號（alloc-drift-{class}／sub-ending|charge|charge-overdue-{id}／card-due-{id}／ins-pay|pay-overdue|ending-{id}／conc-stock-{symbol}／conc-country-{region}）。同一底層狀況跨次計算 key 相同（不含金額/百分比，標題才含），同次互異——差異引擎（D3）就靠這個判 🆕/✓/持續中。純加欄、UI 不變；`Reminder` typedef＋`Insurance` typedef（補 id）同步。考題在 `test/derive-reminders.test.js`（穩定/互異/含實體識別/不隨數字變動）。
- 2026-07-19　**D0 完工**。實作與計畫的兩點差異（都往更保守走）：①`takeSnapshotIfDue` **先寫日線再判月快照**——月快照同日跳過時日線仍要更新（同日資產有變動就跟得上），計畫原文「順手 upsert」沒說清楚這點；②`date` 用新型別 **`datereq`**（`monthreq` 的日級雙胞胎）而非寬鬆的 `date`，因為 `date` 允許空字串、對主鍵欄來說空值也是壞資料。回傳值多一個 `daily` 欄（D3/D4 之後會用）。
