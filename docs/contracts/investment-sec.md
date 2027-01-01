# 契約：投資與 SEC（基本面／佇列護欄／曝險穿透／槓桿／代號原則／估值訊號）

> 本檔是 docs/sync-index.md「同步點清單」拆出的**領域契約**（D4b，2026-08-01）。
> **內文＝AGENTS 原文逐字照搬**（表格列解框成「改這裡／記得同步這裡」兩段；2026-08-04 籃C 起，同步點表以外的段落與清單同樣逐字、掛在同兩個標籤下）；新增的只有標題、標籤與本頁首。
> **適用檔案清單＝[README.md](README.md)「投資與 SEC」節的責任檔案清單（單一真相，本頁首不重複維護一份會走散的副本）**——命中就必讀本檔。

## SEC 官方指標挑值

**改這裡**：SEC 官方指標候選 tag 與 `selectMetric`（`lib/stock-fundamentals.js`）

**記得同步這裡**：候選 tag 的順序是**同一期間的語意優先序**，不是看到較大數字就採用。`revenue` 同期間依序採 `Revenues`（總額）→ `RevenueFromContractWithCustomerExcludingAssessedTax`（合約收入成分）→ `SalesRevenueNet`；其他一般指標沿用候選表既定順序，**不相加、不用數值大小猜總額**。先由第一個有合法資料的 tag 選定單一 unit；其後的低順位 tag 只能用同一 unit。同期不改寫；年度與季度各自補合法資料，不能因高順位 tag 只在另一種期間有舊資料，就讓 JNJ 型整條年度或 AAPL 型最新季度消失。**每個 tag 先保留完整去重歷史做重疊比對，最後輸出才裁最近五年**；不得讓第六年前的衝突證據因提早裁切而消失。兩來源若有重疊期間，一般任一期相對差異 **>0.1%** 就是實質口徑衝突（Dover／Ford 型）。唯一的進位例外須同時符合：兩值同號且至少百萬、差異不超過 1%、至少一值是百萬整數，且另一值四捨五入到同一百萬（CBRE capex 型）；這不是一般 1% 容忍。年度或季度任一軸證明衝突，就拒絕**整個**低順位 tag 的所有新舊期間，另一軸不可各自接上；只有被拒來源的缺期原本可能進入最近五年或最新單季時，才回 `TAG_OVERLAP_CONFLICT`，畫面外的舊缺期不誤報。舊洞門檻更嚴：仍須至少兩個重疊期間的 unit 與數值**完全相同**且沒有其他非完全相同的重疊，才補中間缺口（Alphabet 型），否則舊洞保留。`MIXED_TAG`、多 unit 與 YTD 警示只看最近五年＋最新單季真正輸出的來源；已被裁掉的舊 tag 不得讓 AAPL 型畫面一邊 F5 `comparable`、一邊誤報混合來源。同一申報脈絡但不同 tag 的 YTD 是兩筆不同來源，不可合併計數。每一列必須保留自己的 `taxonomy/tag` 與申報來源；metric 表頭的 `taxonomy/tag` 跟最新採用列走。實際輸出跨 tag 接力才回 `MIXED_TAG`；F5 趨勢只接受同 unit／taxonomy／tag／期間類型，CAGR 等真正跨期公式的起訖來源也必須相同。毛利率、淨利率、自由現金流等逐期公式只配對同一期間並保留完整 `inputs`，不可因**相容**的別期換 tag 把整條可重算序列刪光；最新季度來源與最新年度來源不同時，季度比率仍 fail-closed。改動必跑 CBRE 型（同期總額、capex 進位差）、Comcast 型（相容 tag 補新期）、Verizon 型（單一 tag 不變）、JNJ／AAPL 型（另一種期間軸不可消失）、Alphabet 型（完全同值證據才補舊洞）與 Dover／Ford 型（實質衝突拒接），並直接通過 `sanitizeDbForWrite`。`currentDebt` 仍由同一 `selectMetric` 入口分派到下節的逐期總額／成分安全判斷，但三個來源群內都維持整條 first-hit；`noncurrentDebt` 也維持整條近義 tag first-hit 退路，不做跨 tag 逐期接力。⚠️ **候選 tag 的名字是真是假，整個測試套件結構上分不出來**——fixture 的鍵、期望輸出的 tag 欄、契約 pin 的字串，三處都是從 production 抄來的同一份字串，寫錯名字一樣全綠，只是那顆永遠匹配不到、畫面欄位靜靜留空。2026-09-02（#546）就是這樣在 `noncurrentDebt` 躺了一顆查無此元素的 `LongTermDebtAndFinanceLeaseObligationsNoncurrent`：官方元素名是 **Capital 不是 Finance**（ASC 842 改稱 finance lease，元素名沒跟著改），而且非流動那顆**沒有 `Noncurrent` 字尾**（`LongTermDebtAndCapitalLeaseObligations` 本身就是非流動）。**新增或改動候選 tag 時，必須先向官方來源驗證那個元素名真的存在**：官方 taxonomy `https://xbrl.fasb.org/us-gaap/{年}/elts/us-gaap-{年}.xsd`（2022 起這個檔名；2021（含）以前是 `us-gaap-{年}-01-31.xsd`——邊界實測過：2021 年號檔 404、帶日期檔 200；⚠️ 屬性引號**不是每版相同**——2018 版用雙引號，其餘單引號），或 SEC frames API `https://data.sec.gov/api/xbrl/frames/us-gaap/{tag}/{unit}/CY{年}Q4I.json`（instant（存量類）用 `Q4I` 結尾、duration（流量類）去掉 `Q4I` 用 `CY{年}`；⚠️ unit 段與 Company Facts 內部寫法不同——每股是 `USD-per-shares` 不是 `USD/shares`、股數是 `shares`；要帶 `SEC_USER_AGENT`）。⚠️ frames 這一側也有對稱的劃界：**單一期間 404 ≠ 元素不存在**（非曆年制財年、該年恰好沒人申報、期間形狀選錯都會 404）——要多打幾個年度，且兩條來源是**互補**不是二選一：taxonomy 答「官方定義過沒有」、frames 答「實際有沒有人報過」，判「不存在」要兩邊都空。⚠️ **「不在最新版官方清單」不等於「不存在」**——已停用的元素會從新版清單移除，但歷史申報還有真資料（`SalesRevenueNet` 2021 起移除、歷史有數千筆，保留當低順位退路是對的）；判準要看「任一版有、或 SEC 查得到資料」。這一步**沒有任何機械閘擋著**——#546 曾嘗試做查核腳本，連三輪審查中刀後裁定撤下（複雜度不划算），驗證靠人跑上面兩個網址。

### 最新單季逐列期間

**改這裡**：SEC 最新單季逐列期間（`periods.latestQuarterBasis:'per-metric'`）

**記得同步這裡**：各指標的最新合法單季本來就可能不同期。payload 必須以 `periods.latestQuarterBasis:'per-metric'` 明示逐列判讀；不同截止日並存時保留所有合法數值並發 `QUARTER_PERIOD_MISMATCH`，F5 每列直接顯示自己的完整期間，不把整欄假裝成同一季，也不可用全域期間把合法的 Q1 現金流列清空。

## SEC currentDebt 流動債務

**改這裡**：SEC `currentDebt`（`lib/stock-fundamentals.js`）

**記得同步這裡**：**逐期間總額優先**：先採 `DebtCurrent`；缺總額才看 `ShortTermBorrowings`＋一年內長債。兩者同時存在時，先用該份申報的 XBRL filer terse／verbose label 判斷 `ShortTermBorrowings` 是「已含一年內長債」或「純短債」；label 抓不到時，只有同 accession／unit／期間／form／filed、金額非負，且 `ShortTermBorrowings` 小於一年內長債（數值關係已排除父項包含子項）才可相加，否則保守不加並警告。**任一期間只命中一種債務時原 fact 原樣保留**，不可因另一組缺席而丟期數。候選 tag 的單一真相＝`SEC_METRIC_CANDIDATES.currentDebt.currentDebtSources`，parser／label accession 掃描都從它取，production 不得另抄群組；相加列要保留 row-level `taxonomy:'derived'`／`tag`／`formula`／`inputs`／申報來源，並通過 `sanitizeDbForWrite`。改動必跑 Dover（父子重疊）、Amazon（兩種分開）、Microsoft（單一來源）三型考題與真 SEC 申報回歸；`noncurrentDebt` 不在此同步點範圍。

## SEC 單一回應資源上限

**改這裡**：`lib/parse-limits.js` 的 `MAX_SEC_RESPONSE_BYTES`

**記得同步這裡**：SEC Company Facts 會完整收 body、解碼並 `JSON.parse`，所以位元組只是記憶體成本的起點。現行上限 25MiB；#371 的隔離量測約增加 118MiB RSS，且重型名額把同時執行限制為 1，因此保留到足以容納約 5–15MiB 的正常公司資料。`lib/services/stock-fundamentals.js` 只引用該常數，並以 `SEC_MAX_RESPONSE_BYTES` 相容轉供；不得另抄數字。調整上限前必須重新量測 Render 512MiB 容器的 app 底噪、完整解析峰值與重型名額。考題＝`test/parse-limits.test.js` 固定資源預算＋`test/stock-fundamentals-api.test.js` 正式接線與禁重複宣告。

## SEC 全站佇列護欄

**改這裡**：**SEC 全站佇列護欄（2026-07-30，#335 複審 dos 條）**

**記得同步這裡**：`lib/services/stock-fundamentals.js`：`SEC_QUEUE_MAX_DEPTH=16`（排隊中＋執行中；滿了**立即 503「請稍後再試」**＝back-pressure 第三種身分，私有 Symbol、不記 lastError、不走內部 500）＋`SEC_REFRESH_BUDGET_MS=60s`（單次 refresh 全管線總時限，含排隊等待＋整條 SEC 請求管線（必要請求＋label 補抓——**只有後者**設上限，見 `currentDebtLabelAccessions` 的 slice；必要請求幾發以 `fetchOfficialFundamentals` 為準）＋重試；輪到自己時預算耗盡＝不再發出、branded `sec_timeout` 記入 lastError——可歸因 SEC 慢、使用者要看得到原因）。**兩種模式都套**（保護行程可用性，判準同解析器資源上限，與速率限制的「只 HOSTED」不同）。考題＝`test/stock-fundamentals-api.test.js` 的佇列考題電池（「佇列」各題、題數以檔內為準）。⚠️⚠️ **硬期限只能在「還沒開始執行」時 race**（r3 血淚）：一旦開始執行就必須交給 AbortController，因為 race 掉外層會讓 `fetchSecResource` 的 finally 清掉 per-fetch abort timer ⇒ **body 再也沒人取消、永不結束 ⇒ `secQueueDepth -= 1` 永不執行 ⇒ 名額永久洩漏、佇列慢性死亡**。（r2 版無條件 race 就是這個病，比它要修的原病更嚴重。）⚠️ **預算的誠實範圍＝SEC 網路管線**（排隊＋請求＋重試），**不含**期限後仍會跑完的本機解析與快取寫入——不是「HTTP 回應的絕對上限」。⚠️ **殘餘邊界**：若 `fetchImpl` 完全忽略 AbortSignal 就會永久掛住占名額；正式 `globalThis.fetch` 遵守 signal，故不另設防（要不要連壞掉的 fetch 實作都硬回應＝產品決定，未做）。⚠️ **收斂冗餘守門的配套（血淚兩條）**：①行為完全重疊的兩道並存會讓任一道被誤刪時考題都不出聲（實測各自單拆全綠、同拆才紅）→ 收斂成一道；②但收斂之後，**每個「傳期限給那唯一守門」的呼叫點都變成單點失效**，必須逐點各補一題（Codex 逐點突變才找出 submissions 是唯一漏網）。③參數標成**必填 `number`** 而非 optional——少寫參數會被 arity 擋，但**傳 `undefined` 連 typecheck 都過**。⚠️ 期限守門只留一道（最靠近發送點、每次 retry 都經過的那道）——行為重疊的兩道並存會讓任一道被誤刪時考題都不出聲（實測各自單拆都全綠、同拆才紅）。⚠️ 三條在 r2 才補齊的語意：①**深度必須涵蓋到 body 讀完**（headers 到了不等於資源釋放——連線與記憶體還占用中，所以 `readResponse` 留在佇列 fn 內）②**排隊等待者要有硬期限**（只在輪頭檢查的話，深度 16×每支 10 秒＝尾端 150 秒才知道逾時，「最多 60 秒」是假話；用可清除計時器 race，底下任務照常輪到並在 finally 釋放名額）③**pacing sleep 之後的那次檢查已經收斂掉了**（原本寫「sleep 後要再驗一次」，後來實測它與 `fetchSecResource` 的「發出前再驗剩餘預算」**行為完全重疊**——兩道並存時任一道被誤刪都不會有考題出聲：M6／M7 各自單獨拆掉全綠、M8 同時拆才紅）。**現行唯一守門在最靠近實際發送點、且每次 retry 都會經過的那一道**；要釘的不是「有幾道」，而是**每個呼叫點都必須把 deadline 傳給那唯一一道**（見上面「收斂冗餘守門的配套」）。⚠️ 一次 refresh 的多個請求**一律序列**（佇列本來就序列化執行，`Promise.all` 零收益卻佔兩個名額＝自己把自己擠成 503）。⚠️ 掛住的假 fetch 考題收尾要 finally＋收集**全部** resolver——單一變數會被蓋掉、懸掛請求讓 server.close 永遠等不到（實際踩過）

## 重型工作名額（heavy admission）與 SEC 的關係

**改這裡**：`lib/heavy-admission.js`（`HEAVY_ADMISSION_MAX_INFLIGHT`／`HEAVY_ROUTES`／`withHeavySlot`）

**記得同步這裡**：`lib/services/stock-fundamentals.js` 取名額那一行，以及上面那條「SEC 全站佇列護欄」。

⚠️ **看 SEC 的排隊語意時，`SEC_QUEUE_MAX_DEPTH` 已經不是唯一的那道門**（#371，2026-08-02）——
SEC refresh 在進 `throughSecQueue` **之前**還要先過共用的重型名額。只讀 #361 的契約會漏掉這個外層。

**兩層的分工（取捨不同，別互相照抄）**：

| | HTTP 入場管制（`heavyAdmission`） | 服務層名額（`withHeavySlot`） |
|---|---|---|
| 滿了怎麼辦 | **立刻 503**（fail-fast） | **排隊等**（有上限） |
| 為什麼 | 等待的人**手上握著一條還沒收完的連線**，讓它等＝一邊佔記憶體一邊排隊，正是這一層要防的事 | 等待**不花記憶體**：SEC 在等的時候手上沒有大緩衝區，貴的是抓下來之後整包 `JSON.parse` 那一刻 |
| 用在哪 | `HEAVY_ROUTES`＝上傳路由（`STATEMENT_FILE_POST_ROUTES`）＋列匯入（`STATEMENT_ROWS_POST_ROUTES`）＋`/api/import`＋`/api/ib/sync` | SEC 官方基本面 refresh（**刻意不掛 HTTP 層**——它有 `refreshInFlight` 去重，掛上去會連「不花錢的第二個」也擋掉） |

⚠️ **上限要數「執行中＋排隊中」，不是只數排隊中**（Codex #371 r5 血淚）：
`withHeavySlot` 的 `{ group: 'sec-refresh', maxInGroup: opts.maxQueueDepth }` 用的是 `groupInUse` 計數。
只數排隊中的話，**第一個 refresh 是執行中、不在隊伍裡**，`maxQueueDepth=1` 時第二個照樣排得進去；
預設值下更明顯：1 個執行中＋16 個排隊中＝**17**，比 #361 寫下的上限多一個。

⚠️ **等名額的計時器不可以 `unref()`**（正式環境那顆 Node 22.23.1 的 CI 抓到，本機 Node 26 全綠）：
unref 之後撐不住事件迴圈，迴圈一跑乾就是
「Promise resolution is still pending but the event loop has already resolved」——
考題被整批取消，而在正式環境代表**那個逾時可能永遠不會觸發**。
等待中的請求是**真的在進行的工作**，本來就該讓行程活著。
（⚠️ 反方向的同一件事在 `lib/pdf-isolate-child.js`：那裡**刻意**用計時器撐住子行程，
因為安靜退出會讓父行程只看到「沒有 stdout」。兩處要一起看。
⚠️ 2026-08-29 更正：那個計時器原本寫的理由是「pdfjs 卡死在解壓」，**不成立**——
已知的卡住是 `parse-limits.js` 取消串流沒帶理由造成的，已在源頭修掉；
計時器留著是**保險**（防未知），有考題釘住的是父行程那側的歸類：安靜退出／提早死一律 500。）

⚠️ **拿名額之前要先確認連線還活著**（獨立複核抓到的 High）：`authGate` 排在入場管制之前，
裡面有一段真的網路往返（`supabase.auth.getUser()`）。客戶端在那段期間斷線的話，
`res` 的 `'close'` 早就燒掉了，之後掛的 listener 一輩子不會觸發＝**名額有借無還**，
而 `inFlight` 不分租戶，一次洩漏就讓全站重型功能永久 503 直到重啟。

**誠實邊界（已知、未修）**：①名額涵蓋整段「上傳傳輸時間」而非只有解析時間，
一條滴水式連線可壓住名額到 request timeout（270 秒）②`/api/cards/:id/statement/import`
在 HOSTED 是 1MB、零檔案位元組，卻被當成重型工作③計數是行程內的，多實例部署會乘以實例數。

考題：`test/heavy-admission.test.js`＋`test/stock-fundamentals-api.test.js` 的「重型名額｜」各題。

## 新增 ETF 持股

**改這裡**：新增 ETF 持股

**記得同步這裡**：
- `COMPOSITION` 國家表（前端 `portfolio-exposure.js` 與後端 `lib/derive.js` 兩份）＋前端的 `COMPOSITION_AS_OF`（比重是哪一天的，說明視窗會顯示）。
- `COMPANY_WEIGHTS`（前十大公司近似權重，持股公司 Top 20 用）；帶進新公司時，`portfolio-companies.js` 的 `COMPANY_REGION` 也要有它。**例外（刻意）**：「美國以外」的世界型 ETF 不列（成分極分散，僅做區域穿透）。
- `lib/services/ib-sync.js` 的 `DEFAULT_LAYER`。
- 帶進新國家時，`portfolio-companies.js` 的 `ETF_COUNTRIES`（畫面據此標「穿透／直接持有」）與 `COUNTRIES`。
- 直接持有的單一公司不加在這裡，加在 `portfolio-companies.js`。

**比重怎麼填**：抄基金、指數公司或資料網站公布的數字，不憑印象。佔那一檔 5% 以上的國家都要寫；不到 5% 的，中國一定寫，表上別檔也拆得出來的國家也寫，其餘併進「其他」。資料網站依註冊地歸類時（中國公司掛在香港、愛爾蘭、新加坡名下），改依公司主要做生意的國家。來源沒有單獨列的國家不自己估，留在「其他」：`VT`、`VXUS` 的來源只列前十國；那斯達克 100 的來源沒有單列中國，裡面的中國公司因此不計入中國上限。

**會自動更新的代號**（`lib/etf-weights.js` 的 `TARGETS`）：內建表照填，當起點與退路；日後資料日比較新的那份贏，見下一節。

**持股曝險怎麼列**：哪些國家單獨一行由 `portfolio-exposure.js` 的 `showsRegionAlone()` 決定，頁面卡片、列印報表與紀律檢查共用。收進「其他」的國家照樣受國家上限管：上限看的是 `regionMap`（每一國都在），不是畫面上的列。

## ETF 國家比重自動更新

**改這裡**：`lib/etf-weights.js`（怎麼算、換不換，零 IO）、`lib/services/etf-weights.js`（向 SEC 抓檔、存檔）、`lib/routes/etf-weights.js`

**記得同步這裡**：
- **資料**：SEC 的基金申報 N-PORT，每季一份、資料日之後約兩個月公開，逐檔有幣別、註冊國、佔比。資料日看 `repPdDate`（`repPdEnd` 是會計年度末）。開 App 時由 `public/app.js` 的開機序列叫一次；查成功後隔 7 天再查，沒成功隔 1 天。**只在本機模式跑**，雲端照用內建表。
- **哪個代號用哪一檔**＝`TARGETS`；沒有自己申報的歐洲掛牌 ETF，用追蹤同一個指數的美國基金。加代號前先抓一份算，跟已知數字對得上才加。`SMH`（同代號有兩檔）與 `VWRA`（沒有同指數的美國基金）不在裡面。
- **一檔股票算哪一國**＝`countryRule()`：不能照註冊國加總，中國公司多半註冊在開曼。先認中國公司（`MCHI` 全部＋`VWO` 的港幣、人民幣股票，比 ISIN 或 LEI），再看只有一國在用的幣別，再依美元、歐元、港幣分別處理。所以 `MCHI`、`VWO`、`VT` 三份缺一就不算。
- **三個來源**＝`currentWeights()`：擁有者自己匯入的（`files`，要有匯入入口才會有東西）、內建表、SEC（`weights`）。資料日新的那份贏；同一天照這個順序。
- **換不換**＝`applyFilings()`：資料日要比現在用的新。股票合計不在 98〜100.5%、有一國差超過 8 個百分點、或中國差一半以上（兩邊都不到 1% 不看），就不換、記進 `blocked`。因為申報不完整而算不出來的（沒有 `regions`），認國家要用的三檔（`NEEDED`）有新申報時要一起重算，不然會卡到它自己的下一季。門檻只用幾份真申報量過，不是統計出來的。
- **誰決定**：由後端決定一次。`buildSummary` 的 `etfWeights.updated` 帶著換過的那幾檔與來源，投資組合頁交給 `portfolio-exposure.js` 的 `useUpdatedWeights()`；國家上限的提醒在 `lib/derive.js` 讀同一支 `updatedWeights()`。前十大公司的比重不跟著換。
- **沒換成要看得到**：被擋下、或滿 14 天查不到，變成總覽的提醒（`etfWeightReminders()`，只提手上有的）。背景做的事沒有人在等結果，不寫出來就沒人知道。
- **差太多的由擁有者決定**：那一份的比重留在 `blocked` 的 `regions`，提醒帶 `etfCheck`，總覽在「投資提醒」畫一張卡（`public/modules/etf-weight-check.js`），決定前不算進「持續追蹤」。視窗裡先選「保留目前比重」或「套用參考值」再確認，兩個都走 `decideBlocked()`；「稍後處理」什麼都不送，要帶資料日——畫面開著時又更新過就回 409，不會套到沒看過的那一份。保留目前的記成 `kept`，下一份新申報重新比；已經決定過的再送也回 409（另一個分頁可能還開著舊視窗）。股票合計不對的算不出比重，沒有卡、也不能改用。視窗裡「官方資料」的連結在 `OFFICIAL_PAGES`，只放確認過真的是那一檔的頁面，沒確認過就不放；網頁不會去讀它們。
- **聯絡信箱**：SEC 要求請求帶聯絡方式，只從環境變數 `SEC_USER_AGENT` 讀，不寫進程式、帳本或紀錄；請求不跟轉址。
- 帳本的頂層鍵 `etfWeights` 要在 `lib/store.js` 的 `KV_KEYS` 與 `KV_MAP_KEYS`、`lib/schema.js` 的清理、`lib/types.js` 都有。

考題：`test/etf-weights.test.js`、總覽的卡與視窗 `test/etf-check-ui.test.js`。守不到：SEC 改了申報的格式（會讀不出來、滿 14 天提醒），門檻合不合適。

## 台幣掛牌美債 ETF 清單

**改這裡**：`portfolio-exposure.js` `fxExposure` 寫死的台幣掛牌美債 ETF 清單（00719B/00720B）

**記得同步這裡**：新增同類 ETF 時要補進清單

## IB 槓桿與斷頭距離

**改這裡**：IB 槓桿＋斷頭距離公式（借款照報表，股票跟著最近一次抓到的股價；報表沒有可用的淨值那一段才自算）

**記得同步這裡**：股票、借款、淨值、槓桿只有一份算法＝`public/modules/ib-leverage.js ibLeverage()`，後端 `lib/derive.js computeLeverage()`（規則 7、buildSummary、總覽往下拆的明細都用它，summary 有 `ib.leverage/loan/mcDist/hasLoan`）與前端 `portfolio-model.js buildPortfolioModel()` 都呼叫它。斷頭距離前後端各一份：`computeLeverage()` 的 `mcDist` ↔ `portfolio-calculations.js marginCallDistance()`，兩份要一致。⚠️**mcDist 語意（Codex r11#3）**：100＝「無借款」專用值；**有借款但持股歸零**（已遭平倉/淨值轉負、比貼線更慘）＝回 **0**——前端 `marginCallDistance` 同情境回 null→顯示 0%，兩端口徑一致。別把兩種情境都塞 100（/api/summary 會把最危險講成最安全；test/codex-r11.test.js 鎖住）

- **借款**＝報表的負現金（`settings.ib.lastEquity.cash`），同步時才會換。**股票**＝同一份報表的股票總額，加上每一檔從報表的收盤價到現在的漲跌：報表的股數 × 現價 − 同步那天記下的市值，兩邊都用現在的匯率換成台幣。
- **報表的金額是用帳戶的基準幣別寫的**：總額、借款、起點都是。`lastEquity.currency` 記是哪一種，換成台幣用它的匯率；沒有這一欄（用舊版程式同步的）當成美元。報表沒寫是哪一種（沒勾 Account Information）時，換算匯率剛好是 1 的那一檔就是用它計價的；有匯率、卻沒有一檔是 1，記成 `UNKNOWN`；連匯率都沒有，當成美元。系統換算不了的（歐元、`UNKNOWN`…），總額與借款照美元換：金額不準，但股票與借款錯得一樣多，倍數還是報表那天的。這時總額不是真的台幣，起點照記、但不拿來算，也不拿持股表的加總來比大小。
- **可用的淨值那一段**＝`lastEquity` 在，而且股票總額大於 0 或現金是負的（全部被平倉、只剩欠款也要算數）。沒有的話（`stockBy` 是 `table`），股票加總持股表裡 IBKR 的那幾檔，借款用 IBKR 現金帳戶的負餘額。
- **不可以直接加總持股表**：出清或被強制平倉的那一檔，要使用者按「移除」才會離開持股表，加進去槓桿會偏低、該警告的不警告；系統不支援的幣別又只有報表總額裡才有。
- **起點**＝`lastEquity.positions`，每檔 `{symbol, quantity, value}`。`syncIb` 每次整份重寫，只收報表有給市價的那幾檔，而且用**報表自己的收盤價與匯率**（`fxRateToBase`）算。不用持股表上的現價：那個可能比報表新，拿它當起點，報表之後已經跌掉的那一段會不見；報表沒給價的，那個價又跟報表不是同一天。報表沒附匯率才用帳本上的：帳本上的可能是好幾天前的，接著抓到新匯率時，報表總額已經算進去的那一段匯率變動會再加一次。算不出市值的那幾列（沒給市價、幣別不支援、沒寫幣別），代號記在 `lastEquity.unmarked`：持股表上不一定有它們，畫面要點名只能靠這一份。起點、名單、幣別這三欄壞了各丟各的，股票總額與借款留著。
- **沒有起點**（`stockBy` 是 `old`／`unpriced`／`empty`：用舊版程式同步的、報表上沒有一檔算得出市值、報表上已經沒有股票）：持股表加總跟報表總額取小的那個；持股表上一檔都沒有就用報表總額。
- **同步與抓報價都不可以拿比較舊的股價蓋掉比較新的**：蓋回去的話，已經跌掉的那一段會不見、警告跟著消失。`holdings.priceAt` 記現價是哪一刻的，只由後端寫：抓到的報價記它自己的成交時間（Yahoo 的 `regularMarketTime`；沒附、或在未來就記抓到的那一刻），手填的記填的那一刻，報表寫進來的沒有。比新舊看 UTC 的日子：
  - 報表通常是前一個交易日的收盤價。同步時，現價是報表那天之後的就留著；同一天、比較舊、或比不出來（沒有 `priceAt`、`priceAt` 在未來、報表讀不出日期、幣別換了）就照報表寫、把 `priceAt` 拿掉。報表是哪一天看淨值那一段；沒有那一段、或沒寫日期，看報表涵蓋到哪一天。記進 `lastEquity.date` 的也是這一天，抓報價那一端才比得出來。
  - 某個代號的報價停住（停牌、改了代號）時反過來：報價比報表那天舊，現價卻是報表那天或之後的（報表寫的、手填的），就不寫；報表沒給這一檔市價、現價也沒有 `priceAt` 的，不知道是哪一天的，照報價寫。自動抓的與「更新報價」按鈕都走 `lib/services/price-time.js takeQuote`；按鈕只送現價回來，由同一支的 `stampQuote` 換成後端自己最近抓到的那一筆：送回來之前，別的分頁可能又觸發了一次，或把幣別改掉了（報價的幣別跟持股對不上就不寫，兩條路都用 `sameMoney` 判斷）。沒寫進去的，存檔的回應多帶 `quoteRefused`，按鈕的提示才不會把它算成已更新。報價的快取因此放在這一支：存檔路由要用它，而存檔路由不可以連到會上網的模組。
  - 兩個分頁同時在抓時，先送出去的那一次可能比較晚回來，或早就回來了、卻要等同一批最慢的那一檔、或後面的批：快取只留成交時間最新的那一筆，`getQuotes` 交出去的也照快取。備援管道的匯率沒有成交時間，不拿來比。
  - 換了代號、幣別或報價代號而現價沒動（包括同步時報表換了幣別、卻沒給市價）：那是原來那一檔的價，`priceAt` 拿掉。編輯表單的現價沒動就不送（`portfolio-forms.js holdingSubmission`）：表單開著的時候背景可能已經抓到新的。
- **同步之後接著再抓一次股價**：按鈕那一端是 `portfolio-ib-sync.js syncIbThenQuotes`（投資組合頁與證券頁共用）；`refreshQuotesIfStale` 看到上次同步比上次抓報價晚，就不算「一小時內抓過」；上次抓的時間在未來（電腦的時鐘曾經快過頭）也不算。同步不可以清掉 `settings.quotesLastAt`：接著要是抓不到，研究頁與開機檢查還要說得出現在的價是哪天抓的。抓不到不可以講成同步失敗。
- **股價一檔都沒回來，不算抓過**：`refreshQuotesIfStale` 只抓到匯率、該抓的股價一檔都沒有時，匯率照存，但不寫 `settings.quotesLastAt`，回 `reason:'no-prices'`。寫了的話，一小時內不會再試，畫面還會說更新了。幣別不符、比報表舊而沒有採用的，現在算有回來（照裁示不可以說成更新了，還沒做：FIN-165）；個別幾檔沒回來照樣記時間，不然一檔壞代號會讓每次開 App 都全抓一遍。考題 `test/market-data.test.js`。
- **畫面與提醒要寫明借款是哪天同步的**（`loanDay`）；沒有借款、或改照帳戶餘額算的時候沒有那一天，就不寫。照報表算、只是帳本沒記到同步時間的，寫「上次同步」，不可以說成照帳戶餘額算。說明還要寫報表到哪天（`loanNote`）、當天還的款要等隔天的報表（`LOAN_LATER`），以及股票是怎麼算的（`stockNote`，兩頁共用同一句）：股價到哪一刻、休市時是收盤價；沒有起點的時候要說漲了不會跟、該怎麼辦。
- **提醒跟著使用者訂的上限走**（`lib/derive.js` 規則 7 的 `ib-leverage`）：超過 `settings.levCapPct` 就列，上限訂得比 1.1 倍低也一樣；剛好等於上限不算超過。沒超過的，1.1 倍起才列。等級：斷頭距離不到 40% 是危險，不然超過上限是警告、沒超過是通知。總覽那一格的紅色小字看的是這則提醒。
- **股價沒有跟上的那幾檔要點名**，三種說法不同：`behind`＝有報價代號，卻還沒抓到報表那天以後的價、或成交時間比最新的那一檔早超過一個星期（各國休市的日子不同，差幾天是正常的；前一種也可能是那一國正好放假，那句話要講）；`uncoded`＝沒有報價代號，股價不會自己動；`unmarked`＝停在報表那天的值：報表上算不出市值的那幾檔，加上持股表上找不到（刪掉、改了代號）或現價是空白的。
- **已知限制**：兩次同步之間拆股或合股，股數還是舊的、股價已經是新的，要等報表列出新股數的那次同步才會對；報表沒給市價或幣別不支援的那幾檔停在報表那天的值；借款不是基準幣別時，停在報表那天換算出來的金額，不跟匯率；基準幣別不是美元的帳戶，只有這一節照它換算，股息、融資利息、已實現損益還是當成美元；手填的股價打錯了槓桿也跟著錯，要到下一次抓到報表那天以後的股價、或報表比它新的那次同步才會換掉；改了報價代號，要再抓一次股價才會換成新代號的；報表把同一檔拆成好幾列時只認最後一列（持股表的股數也是）；報表沒給市價的那一檔，現價是更早的報表寫的話，停住的報價蓋得掉它；報表沒有淨值那一段時，抓報價那一端不知道報表是哪一天的，擋不住停住的報價；程式重新啟動之後快取是空的，Yahoo 要是回了比網頁上那個價更早的成交，擋不住。

考題：`test/ib-leverage.test.js`、`test/price-time.test.js`；提醒的門檻在 `test/derive-reminders.test.js`。

## 投資代號與原則上限

**改這裡**：投資代號與投資原則上限／凍結加碼

**記得同步這裡**：代號身分單一真相＝`portfolio-symbol.js normalizePortfolioSymbol()`（trim＋大寫），持股寫入、ETF 穿透、QQQM／CSPX 佔比、研究卡、前後端個股上限都必須走它；同代號多筆持股必須彙總，紀律顯示、前端 `portfolioFreeze()` 與後端 `derive.computeReminders()` 不能各看單列。上限預設單一真相＝`portfolio-risk.js portfolioCaps()`；明確設定 0 代表零容忍，不可用 `||` 改回預設。編輯持股若把代號／資產身分改成已凍結標的，即使股數沒增加也要警告；**例外**＝代號與層沒變、股數沒增加、只是從空的第一次補上國家（那是分類，不是加碼）。個股上限的凍結只管存檔後仍算個股的那一筆（例如把 ETF 改回正確的層就不攔）；同代號的另一家公司各看各的凍結。

**什麼算個股**＝`portfolio-companies.js isSingleCompany()`：層是 `stock`，**或**代號是登記過的單一公司（放在哪一層都算）。紀律顯示、凍結名單、後端提醒、研究頁的部位與占比都讀它；分層表、持股表分組與研究頁入口仍只看使用者存的層。

**國家怎麼來**（依序）：ETF 成分表 `COMPOSITION` → 個股名單 `portfolio-companies.js knownCompany()`（代號＋買賣幣別都對得上才算）→ 使用者選的 `holdings.country` → 都沒有就落在「其他」並由 `needsCountry()` 點名「還沒選國家」。
- 名單優先於使用者填的值，而且編輯窗不給改，所以**寧缺勿錯**：新增前先核對真實掛牌代號與幣別；中國公司清單有考題釘住。
- 「其他」＝多國 ETF 與拆不出來的部分，不設國家上限；國家不在選項上的存「名單外國家」，照單一國家上限管，兩者不可共用一個值。香港自成一國，不併入中國。
- 「還沒選國家」的提醒整體只有一條（key `holding-no-country`）：預設資訊級，合計超過單一國家與中國上限取小者時升成警告。
- 存檔時只有股票類、而且系統認不得的代號才留國家，其餘清成空白；新增或換代號時國家留空，沿用同代號同幣別那一筆選過的，否則分批買的第二筆會躲過那一國的上限。
- 同代號、幣別對不上名單的是另一家公司：彙總、凍結、Top 20、點名（畫面、提醒、列印報表）、研究頁入口與持股／現價選取一律用 `companyKey()`／`rowsOfCompany()` 分開，不可只比代號；都不在名單上的同代號分不出來，照舊合併。研究內容、研究卡片、官方財報與交易紀錄仍一個代號一份（FIN-130）。
- 國家選項 `COUNTRIES` 是表單、`lib/schema.js` 枚舉與計算的同一份。
- 已知限制：同一家公司的兩個代號（兩種股別、本國股加 ADR）上限分開算、前 20 大合併算。

## 估值訊號門檻檔位

**改這裡**：估值訊號門檻／檔位（**程式單一真相＝`public/modules/signal-tiers.js`**，D3 抽出）

**記得同步這裡**：純模組（`regionTier`/`taiwanTier`/`ecyOf`/`computeSignalTiers`/`TIER_LABELS`/`US_RATIO`/`TIER_RANGE_TEXT`），前端 `portfolio.js` 估值儀表與後端 `lib/services/insights.js` 跳檔**都 import 這一份**（後端 import `public/modules` 的前例＝categories.js）。改門檻只改這個檔：判斷式與給人看的 `TIER_RANGE_TEXT` 要一起改（`test/signal-tiers.test.js` 拿文字跟判斷式逐值對）；說明窗 `portfolio-valuation.js SIGNALS_INFO_HTML` 與儀表都讀那份文字，不另抄數字。**白話文件要跟著對齊**：投資原則規則書（memory）。`portfolio.js` 只保留檔位**顏色**（presentation），label 取自 `TIER_LABELS`。

## 市場資料查詢 HTTP 邊界

**改這裡**：`lib/routes/market.js` 的 quotes／cape／realyield 查詢

**記得同步這裡**：`GET /api/quotes` 依 Express 解析後的 symbols 形狀收缺省、字串 CSV 或單層字串陣列；逐字串拆逗號、trim、移除空項，保留順序。物件、混合／巢狀陣列及其他非字串元素在呼叫服務前回 400 `{error:'請求格式不正確'}`，不可先把物件轉字串；陣列空槽也不可跳過當合法。不加代號字元白名單或改大小寫，去重與數量上限仍由 `lib/services/market-data.js` 負責：一個請求只問前 `QUOTE_GROUP` 個代號（`public/modules/portfolio-quotes.js`），後面的不問、回應裡也沒有它們，所以代號可能超過的呼叫端要用同一支的 `quoteGroups` 分批送。開 app 的自動抓價不經這條路由，在服務裡用同一個大小分批，匯率與每一檔持股都問。三個 GET 的未預期例外走既有 asyncRoute 與 `server.js` 全域錯誤中介，不吞成成功或無資料；這不增加全域錯誤訊息遮罩。報價 null、CAPE／實質利率的 manual fallback，以及 auto／insights 各自的 200 降級口徑保持。正式 HTTP、服務實收參數、拒收前零服務呼叫、例外後存活及合成帳本保存由 `test/market-routes.test.js`、`test/helpers/market-routes-case.js` 驗證；射程與有效突變見[施工計畫](../market-query-errors-plan.md)。

## settings-signals

**改這裡**：`settings.signals`（美股自動、區域四市場每月手動）

**記得同步這裡**：只在投組頁「更新區域數值」表單編輯；美股 ECY＝`/api/cape`＋`/api/realyield`（FRED DFII10）自動算，不手動

## 投資頁前端模組分工

**改這裡**：投資頁前端模組（`portfolio-*.js` 家族的座位表、工作流、停止線與格式單一真相）

**記得同步這裡**：投資組合的**零 DOM／零 API 純模組層**分成 `modules/portfolio-calculations.js`（匯率表、持股成本、槓桿距離、交易損益換匯、XIRR 現金流組裝與求解）、`modules/portfolio-exposure.js`（資產型別、ETF 區域／公司穿透、幣別底層曝險）、`modules/portfolio-companies.js`（個股名單、公司的國家、什麼算單一公司、國家選項；後端 `lib/derive.js`／`lib/schema.js` 讀同一份）、`modules/portfolio-model.js`（把持股、帳戶與 IB 官方摘要組成頁面共用的台幣金額模型；融資槓桿那一段在 `modules/ib-leverage.js`，後端也用）、`modules/portfolio-state.js`（把金額模型整理成分層金額、QQQM 核心佔比、投資上限／凍結名單與 XIRR 頁面狀態）、`modules/portfolio-risk.js`（前後端共用的投資上限預設＋前端凍結加碼名單）、`modules/portfolio-report.js`（把已算好的投資資料整理成 A4 列印 HTML）、`modules/portfolio-details.js`（把已算好的成本、資產、交易資料排序成彈窗 HTML；格式器由頁面注入，維持 NT／US 雙計價）、`modules/portfolio-activity.js`（IB 現金流、交易摘要與匯率來源說明；只接資料＋目前計價，不碰頁面狀態）、`modules/portfolio-visuals.js`（紀律檢查、幣別／區域／公司曝險、分層配置與持股圓環；只接已算資料與格式器，不碰 DOM/API）、`modules/portfolio-valuation.js`（把 `signal-tiers.js` 算出的五市場檔位、CAPE 分位／規則帶與列印摘要排成 HTML；API、DOM、表單仍由頁面負責，門檻單一真相仍在 `signal-tiers.js`）、`modules/portfolio-tables.js`（把持股分層排序、價格／損益／佔比與願望清單狀態排成主表 HTML；排序狀態、localStorage 與事件仍由頁面負責）、`modules/portfolio-research.js`（把個股論點、指標、風險、最近檢查點與研究表單規格排成 HTML／資料；API 寫入與事件仍由頁面負責）、`modules/portfolio-overview.js`（把頁首、總覽卡、估值占位卡與 XIRR 摘要排成 HTML；金額格式、API、圖表與事件仍由頁面負責）、`modules/portfolio-chart.js`（把投入／市值月序列、NT／US 換算與 Chart.js 設定整理成純資料）、`modules/portfolio-quotes.js`（把 Yahoo 報價代號、一批最多幾個（後端也用）、匯率精度、幣別護欄與逐筆寫回計畫整理成純資料；API 與真正寫入仍由頁面負責）、`modules/portfolio-forms.js`（把持股／願望清單／估值表單規格、持股成本整理與凍結加碼原因整理成純資料；確認、API 與提示仍由頁面負責）與 `modules/portfolio-ib-sync.js`（把同步成功摘要與現金資料異常旗標翻成使用者回報；同檔的 `syncIbThenQuotes` 不屬於這一層，它用頁面注入的 API 先同步、再抓股價；寫入與已出清確認仍由頁面負責）。**個股研究頁（Codex P1–P5）另成一組**：`modules/stock-research-model.js`（持股／研究模型、空狀態分型、占比與上限組裝）、`modules/stock-research-score.js`（五構面評分：0 分是合法評分、五項未評完不算總分、同日歷史去重）、`modules/stock-research-view.js`（純呈現層＋就地解釋 `STOCK_RESEARCH_INFO`；交易一律**原幣呈現、不跨幣別加總**）、`modules/stock-research-page.js`（DOM／API／事件接線）。**入口只有兩個、且只給 `layer:'stock'`**（P5）：投資主表的代號（`portfolio-tables.js`）與研究摘要卡的「詳細研究」（`portfolio-research.js`），都用 `normalizePortfolioSymbol` 正規化＋`encodeURIComponent` 組 `#stock?symbol=`、`target=_blank`＋`rel=noopener`；ETF／債券／衛星與店名欄維持純文字。⚠️ 路由要吃得下 query（`router()` 的 `.split('?')[0]`）；⚠️ 新分頁會**獨立重跑一次開機序列**（報價／快照／店名整理／訂閱續費日推進）＝既定裁決，伺服器端都有時間閘或冪等保護（`docs/stock-research-page-plan.md` §九）；改這些公式、成分表、頁面狀態、報表、明細、活動卡、視覺、估值、主表、研究卡、摘要、圖表、報價、表單或同步回報口徑要在對應檔補固定輸入輸出考題，不要把邏輯塞回 `portfolio.js` 的畫面流程。

  - **投資代號身分＝`modules/portfolio-symbol.js`**：只做 trim＋大寫，屬零 DOM／零 API 純規則；持股寫入、ETF 穿透、QQQM／CSPX 佔比、研究卡與前後端個股上限直接共用，避免空白／大小寫讓同一標的被拆成不同身分。
  - **投資編輯工作流＝`modules/portfolio-editors.js`**：持股／願望清單的表單開啟、凍結加碼確認、POST／PUT、成功提示與重畫集中在這裡；頁面注入 API、彈窗、確認與重畫工具，模組不直接 import `app.js`。改寫入順序或入口時要用假 API 補工作流考題，並維持凍結名單在「按下儲存」時才重讀。
  - **投資遠端操作工作流＝`modules/portfolio-remote-actions.js`**：IBKR 同步、可能已出清持股確認、Yahoo 報價與匯率逐筆寫回、按鈕狀態、成功／失敗提示與切頁序號防護集中在這裡；頁面注入 API、日期、提示與重畫工具，模組不直接 import `app.js`。匯率只送這次抓到的幣別（挑哪幾種、要不要送都在 `modules/portfolio-quotes.js`，設定頁「立即更新」共用），沒抓到的不可拿畫面上的值補上。報價代號多時分批問，全部回來才開始寫：有一批的請求失敗就一筆都不寫、說更新失敗；來源沒給價的代號不算失敗，其他照寫。改遠端操作時要用假 API 鎖住寫入順序、拒絕刪除、錯誤復原，以及「切頁後不重畫舊頁」。
  - **投資估值操作工作流＝`modules/portfolio-valuation-actions.js`**：CAPE／實質利率載入、五市場訊號與休眠匯率入口、三個設定表單、成功提示與重畫集中在這裡；頁面注入 API、DOM 查找、彈窗與格式工具，模組不直接 import `app.js`。改外部估值載入或設定寫回時要用假 API／假 DOM 鎖住雙來源讀取、失敗退路、表單 payload 與按鈕綁定。
  - **投資說明互動＝`modules/portfolio-info-actions.js`**：總市值、成本、股票／債券／現金／黃金、IB 活動、XIRR 與紀律檢查的唯讀彈窗入口集中在這裡；頁面注入 DOM、彈窗與格式工具，模組不直接 import `app.js`。改彈窗標題、尺寸或內容入口時要用假 DOM 鎖住每個按鈕的對應關係。
  - **投資研究互動＝`modules/portfolio-research-actions.js`**：研究新增／編輯、檢查點新增、POST／PUT、成功提示與重畫集中在這裡；頁面注入 API、DOM、表單、日期與提示工具，模組不直接 import `app.js`。檢查點是整份清單一起存的（`saveCheckpoint`，個股研究頁的「新增檢查點」也走它）：存之前先讀現在那一份、接在後面；接在頁面讀過的那一份後面，會蓋掉讀過之後才記的。改研究寫入時要用假 API 鎖住既有／新研究分流、payload、空白檢查點與失敗退路。
  - **投資頁拆分停止線**：`portfolio.js` 刻意保留開機資料載入（Promise.all 那一批）、頁面模型／狀態協調、主 HTML 組裝、計價與排序狀態、持股／願望清單刪除綁定、圖表生命週期、各控制器啟動與 A4 報表列印。這些是頁面協調者的合理責任；**不要只為縮短行數繼續拆分**。往後只有責任真正變複雜、能形成獨立契約與考題時才新增模組。
  - **投資顯示格式單一真相＝`modules/portfolio-format.js`**：K／萬／百分比、NT／US 雙計價與 U+2212 負號都由這個零依賴純模組提供；`portfolio.js`、活動卡、A4 報表與折線圖共用。新增投資金額顯示時直接 import，不要另抄 `kNum`／`wanNum`／`fmtPct`；改格式時補固定數字考題並檢查四個使用端。總市值與紀律檢查的說明 HTML 存放在零依賴 `modules/portfolio-info.js`，頁面只接 `openInfo` 事件。休眠中的美元／台幣匯率儀表 HTML 存放在 `portfolio-valuation.js` 的 `fxGaugeHtml`，目前不插入頁面；要恢復時只在 `portfolio.js` 接 DOM 與表單事件，不把 HTML 搬回主流程。

  - **配息參考換算**：`public/modules/ib-income-period.js` 管完整日期與保存的來源資格，`public/modules/portfolio-dividend.js` 管稅前配息合計、品質、手填 USD 單價與 G÷P；`public/modules/portfolio-dividend-actions.js` 管本輪收入快照及輸入事件，頁面注入節點查找與 isCurrentRender，舊頁或換代節點不寫回。活動卡負責 HTML；金額 G 由 portfolio 注入既有 moneyCur，以 USD 顯示，不重抄 K／萬格式。參考單位不是金額，以「約」及 U+2212 負號顯示，不取整成下單股數；計算不用格式化金額。整塊新 panel 預設隱藏，僅 screen 且寬度至少901px顯示，不加手機輸入或列印臨時結果。對應考題為 `test/portfolio-dividend.test.js`、`test/portfolio-dividend-actions.test.js` 與活動卡／報表題；合成 DOM／CSS 題不代表原生排版或跨瀏覽器驗收。

## IB 現金幣別歸零

**改這裡**：**IB 現金幣別歸零**（Codex r4#3）

**記得同步這裡**：**IB 現金幣別歸零**（Codex r4#3）：`syncIb` 對「這次報表沒出現、但過去由 IB 同步建立的現金幣別帳戶」歸零——否則某幣別現金提光後、下次報表不再列它，帳上永久殘留舊餘額、淨資產無聲虛增（實測 USD 1000 提光後仍算 32000 TWD）。⚠️**只在 Cash Report「確實有各幣別明細列」時歸零**（Codex r5#2 收緊，原判準＝區塊存在）：兩種「沒資料」都不可當「現金為 0」——①整個區塊缺失（Flex 漏勾/查詢失敗）→ 保留舊值＋回報 `cashReportMissing`；②區塊在、只有 `BASE_SUMMARY` 彙總列——**這也是合法報表**（Codex r6#1：基準幣別總額本來就住在彙總列，一律當「沒資料」會讓這種設定的現金永遠不更新、首次同步連帳戶都建不出來）→ 基準幣別判定得了（`AccountInformation.currency`）且彙總金額有效＝以「基準幣別彙總現金」**原子取代**全部 IB 現金（其他幣別現金帳戶歸零防重複計算）＋回報 `cashFromSummary`；判定不了＝保留舊值＋回報 `cashDetailMissing`（請在 Flex 勾 Account Information）。⚠️**多 statement 報表整包 400 拒絕**（Codex r6#2；r7#3 訊息分流）：`statementCount>1` 時持倉可能混疊/重複列出、現金與官方淨值只剩最後一份的值——在寫入任何東西之前拒絕；訊息依**去重帳戶數 `accountCount`** 分流（>1＝「多帳戶，請一個 Query 一個帳戶」；=1＝「多份報表（Model-by-Model bundle 之類），請改單一整體報表」——節點數≠帳戶數，話說對使用者才修得對地方）。兩種都拒＝刻意 fail-closed（bundle 的持倉可能整體＋分模型重複列出）。⚠️**回來的不是一份完整的報表，也整次停下、什麼都不存**（Flex Query 的格式設成 CSV、空白、一般網頁、空的報表殼、只有帳戶編號而沒有任何一個資料區段、斷在半路、標籤沒有成對收好、同一個區段出現兩次、區段或裡面的列放錯地方；`lib/ib.js getStatement`）。標籤要在解析之前先整份驗過：中間少一個結束標籤，後面的持股與成交會被讀成前一段的內容，只看結尾看不出來。標籤成對也不保證讀得到：`parseStatement` 會讀的每一段（有列的那幾段，加上寫著金額是哪一種錢的帳戶資料）和裡面的列，文字裡寫了幾個，就要在該在的地方讀得到幾個，少一個就停（寫在註解裡的也算寫了，刻意多算）；它多讀一種，`lib/ib.js` 的 `SECTIONS` 要跟著多列一種，考題會去問它讀了哪些（一段只認得一種列；要有某個值才會去讀的，問不出來）。字寫成編號的（XML 的字元參照，例如寫第 49 號字代表 1），兩步的回應都只還原一次再讀，CDATA 裡的是字面；認得出是哪一檔、哪一筆的那幾格例外，寫成編號的整次停下（理由見本檔「securityTrades 欄位所有權與去重」）；前後的空白要等還原完、分成幾段寫的也接好了，才去掉，中間的留著；XML 不准的字（寫成編號的、直接寫在裡面的都算）、認不得的名稱、沒寫完的、不是完整 UTF-8 的（`lib/parse-limits.js` 的 `readCappedText`），不猜，當成看不懂就停。持股、成交、現金交易的數字：千分位的逗號在解析報表時就拿掉（`lib/ib.js` 的 `readAttributes`），後面每一個讀的人拿到的都一樣，不要各自再處理；只動 `COMMAS` 列的那些寫數字的欄位，成交編號差一個逗號的是兩筆；沒填的（空白、`-`、`--`、`N/A`）算 0，查帳那一份（`securityTrades`）不算 0，照沒填的規矩走；寫了別的、讀不成數字的，整次停下，不可以算成 0，只有查帳那一份用得到的錢也一樣，那一列後面會不會略過（零股、沒寫幣別、換不成美元）也一樣；多讀一格數字，`NUMBERS` 要跟著多列一格。匯率、各幣別現金和官方淨值讀不出來時，照各自那一條的規矩退回去。空的資料區段不算這種，那是「這一段沒有東西」；區段的名字只寫在屬性上，不算有那一段。第一步說成功、卻沒有剛好一個查詢碼的（一個英文字母或數字都沒有，也算沒有），停在第一步，不拿不對的碼去取報表；有給、但不能用的，第一步分不出來，原樣送出去，畫面照 IBKR 在第二步回的原因寫。往下走會讀成一份什麼都沒有、或少了後半截的報表，同步照樣算成功，官方淨值清掉、沒讀到的 IBKR 持股都被問要不要移除。考題＝`test/ib-sync-integrity.test.js`「IB 第二步｜回來的不是報表…」「IB 第二步｜報表斷在半路…」「IB 第一步｜回來的連狀態回應都不是…」「IB 第一步｜說成功時給的查詢碼…」「IB 狀態回應｜字寫成編號的…」「IB 同步｜數字、幣別、種類寫成編號的…」「IB 同步｜認得出是哪一檔、哪一筆的那幾格…」。⚠️**彙總入帳的回報語意**（Codex r7#2）：折疊歸零記 `cashCollapsed`（≠`cashZeroed` 的「提領/轉走」語意，前端說不同的話）；基準幣別判定得出但不支援（EUR…）＝`cashBaseUnsupported`；基準幣別齊全、彙總列卻沒有可用金額（Ending Cash 欄缺）＝`cashSummaryMissing`（Codex r8#1）——三者都≠「缺 Account Information」的 `cashDetailMissing`，**病因要各自說對，使用者才修得對地方**。`lib/ib.js parseStatement` 回 `hasCashReport`/`hasCashDetail`/`cashDetailIncomplete`/`baseCurrency`/`baseSummaryCash`/`statementCount`/`accountCount` 供判斷。⚠️**現金金額欄嚴格取值**（Codex r9#1，高）：只認期末欄（`endingCash`→`endingSettledCash`），空字串/null/非數字一律視為「沒有金額」（`Number('')` 是 0——把空白當零會直接清空真實現金）；**絕不拿 `startingCash`（期初）冒充目前現金**；金額讀不到的幣別列、看不出是哪一種錢的那一列＝`cashDetailIncomplete`（讀得到的照更新、讀不到的沿用舊值；明細一種都認不得、可是彙總列有金額的不算，照只有彙總列那條路走），**歸零「沒出現的幣別」需要明細完整（`hasCashDetail && !cashDetailIncomplete`）才允許**（已 export 供考題直測——旗標語意屬「中間那棒」，兩端測了中間沒測會漏）。**前端 portfolio.js 同步完成後必須把 `cashReportMissing`/`cashDetailMissing`/`cashFromSummary`(+`cashCollapsed`)/`cashBaseUnsupported`/`cashSummaryMissing`/`cashDetailIncomplete`/`cashZeroed` 都 toast 出來**（Codex r5#7：後端只寫 server console、前端無條件報「同步完成」＝使用者不知道淨值裡的 IB 現金是過期的）；新增同型欄位時前端提示要一起接，別只加後端。⚠️**現金帳戶的更新日**（William 2026-12-17）：上面每一條真的決定了某個 IB 現金帳戶餘額的路（幣別明細、明細完整的歸零、彙總入帳與折疊歸零）同時寫 `balanceAsOf`＝當地那天、`balanceSource: 'ib'`；保留舊值的路（`cashReportMissing`／`cashDetailIncomplete` 沒讀到的幣別／`cashBaseUnsupported`／`cashSummaryMissing`／`cashDetailMissing`）不寫。銀行帳戶頁那行字讀它（收支契約 `balanceAsOf` 那段）；考題＝`test/ib-cash-freshness.test.js`。

## 多幣別損益

**改這裡**：**多幣別損益**（缺幣別與缺匯率是兩種病）

**記得同步這裡**：**資產換算（帳戶餘額／持股市值→台幣）**：**資產換算**（淨資產／持股市值／槓桿／日線／洞察書籤）的匯率表**唯一實作**＝`public/modules/fx-rates.js`（`resolveFxTable`／`fxFor`／`fxUsageTracker`；後端 `lib/derive.js`、日線寫入口（見 frontend-features 契約）與前端 `portfolio-calculations.js`／`portfolio-model.js`、前後端共用的 `ib-leverage.js` 都 import 同一份；結構考題釘住這幾處 import）。**每一處換算都必須吃到設定裡的匯率**：哨兵行為題 `test/fx-sentinel.test.js` 餵兩組哨兵（落在每個預設值的上方 12345／23456／34567 與下方 2.5／3.75／0.125，`Math.max`／`Math.min` 夾制兩組至少一組會紅），那支檔頭列的每一處換算，逐點突變都會紅（William 2026-09-04 裁示：主網是行為題，結構題只當第二道網、不再為新形狀加輪）。交易損益／XIRR 的 `tradePnlBase` 與 IB 現金流的 `ib-sync fxToBase` 也走同一份匯率表（丙-2）：沒抓到＝預設值估算並標「用預設匯率」，只有不支援的幣別才 missing；換匯區間提醒（fx-usd-high／low）只看抓到的美元匯率、預設值不觸發。**「丙」口徑（William 2026-09-04 裁，取代 09-03 的「乙」）：不管哪種外幣都同一條規則**——①先用上次抓到的匯率（`settings.usdTwd`／`settings.fxTwd`）②沒有才用預設值 `FX_DEFAULT_TWD`（USD 31／GBP 41／JPY 0.2；匯率波動通常不大、誤差可接受）、**部位照常計入**、累計 `defaultFx: [{currency, count, rate}]` 讓總覽與投資頁標「有幾筆用預設匯率」（提醒 `fx-default`＝info）③只有**不支援的幣別**（表上沒有、也沒有預設）才無法換算＝不計入、累計 `missingFx: [{currency, count, liabilities}]`（提醒 `fx-missing`：有負債＝danger「負債被低估、淨值可能被高估」，否則 warn）。零餘額／零股數不算曝險、不登記。缺 `currency` 仍預設 TWD；這裡沒有任何 `|| 1`。**降低缺匯率的機率＝多管道**：`lib/services/market-data.js getQuotes()` 的匯率代號 Yahoo 抓不到時依序退到 `open.er-api.com` → currency-api（jsDelivr CDN），開 app 自動抓（>1 小時）＋分頁一直開著、隔天或隔一小時以上再回來時抓＋按完「IBKR 同步」接著抓＋「投資組合」頁的「更新報價」；全部失敗＝沿用上次的值（`reason:'no-data'`），**永遠不讓 app 因缺匯率停擺**。種子與 `emptyDb()` 不預填匯率（預設值住在常數）。日線 `usdTwd`／`gbpTwd`／`jpyTwd` 記**實際採用**的匯率（上次抓到的或預設值）。考題＝`test/derive.test.js`（丙）＋`test/fx-sentinel.test.js`（哨兵匯率）；備援管道的考題在 market-data 那份考卷。

**記得同步這裡**：**多幣別損益**：換算優先序＝IBKR `pnlBase` → `fxRateToBase`（**必須是正數**）→ USD 直通 → 設定匯率估算（需標註）→ **預設匯率估算（丙-2，William 2026-09-04 裁；交易摘要另標 `defaultCurrencies`，IB 現金流不分設定與預設、只計 `estimatedNoFx` 並在文字講「設定或預設」）**→ 只有**不支援的幣別**才不計入（需標註）。匯率表＝`public/modules/fx-rates.js` 同一份（`tradePnlBase` 與 `ib-sync fxToBase` 都走它），與資產換算不再兩種話。不可把非 USD 金額默默當 USD 加總。⚠️ **「缺幣別」與「缺匯率」是兩種病，處置不同（2026-07-28 全域政策，勿再退回）**：換算優先序（`pnlBase` → 正的 `fxRateToBase` → USD 直通 → 設定或預設估算 → 只有不支援的幣別不計入）講的是**缺匯率**；**缺幣別一律不猜**——`|| 'USD'` 這種寫法在本 repo 曾長出四份（`ib.js` 現金交易與成交紀錄、`ib-sync.js` 新持股、前端 `portfolio-calculations.js`），後果是 Flex Query 少勾一個 Currency 欄，GBP 100 的股息就被當成 USD 100 加總（少算 27%）且畫面零註記。正確處置＝**有「正的」`fxRateToBase` 就照算（那條與幣別無關）；否則跳過＋分開計數回報**（`income.skippedNoCurrency`／`syncIb` 的 `skippedNoCurrency`），新持股缺幣別**不入庫**（猜錯幣別＝市值/淨資產/上限全錯）；既有持股保住原幣別、數量價格照常更新。**「幣別不支援」與「報表沒給幣別」的訊息必須分開講**，使用者才修得到對的地方。考題＝`test/ib-parser-money.test.js`＋`test/securities-sync.test.js`。**交易損益**（交易摘要＋XIRR）共用 `portfolio-calculations.js tradePnlBase()`，兩處口徑必須一致（否則 XIRR 漏估外幣賣出、年化偏低）。**現金流**（IB 股息/利息）在 `lib/ib.js parseStatement()` 解析時就套同一優先序（`lib/services/ib-sync.js` 依 settings 傳入估算器 `fxToBase`），估算/略過筆數存 `income.estimatedNoFx`/`skippedNoFx`＋幣別，前端與 PDF 都要註記。 ⚠️ **`fxRateToBase` 是 0／負數＝報表壞值，不是匯率（2026-09-02 補；夜班稽核 #407 當時記錄在案的缺口）**：`Number.isFinite(0)` 是 true，照乘會讓 GBP 100 的股息變 0 元、負數還會把收入變成支出，而 `count` 照加＝畫面標「已計入」、`skippedNoFx` 是 0（一個字都不提）——**比少一筆更難察覺**。判準＝**壞值視同「沒有報表匯率」**：依序試 USD 直通、設定或預設匯率估算，只有不支援的幣別才不計入並回報；成交列把**壞掉的 `fxRateToBase` 正規化成 `null`**（與空字串同路），`pnlBase` 則**依同一組具名分支決定**——USD 走直通、保留原損益；**非 USD 且沒有合法報表匯率時才是 `null`**（前端 `tradePnlBase()` 收到 `null` 後依其具名分支處理：USD 直通／設定或預設匯率估算／只有不支援的幣別才歸 `missing` 並標註）。⚠️ 承重的那句是「**不可把 0 存進 `pnlBase`**」：前端 `tradePnlBase()` 先看 `pnlBase != null`、才看 `fxRateToBase > 0`；後端若把 0 存進 `pnlBase`，前端的 `fxRateToBase > 0` 分支就不會被評估，所以判準必須在後端。**不要把本規則讀成「壞 fx 一律 null」**——那會反過來打掉 USD 退路（反面斷言釘在 `test/ib-sync-integrity.test.js`：壞 fx 的 USD 成交 `pnlBase` 必須仍是原損益）。估算分支的 `est > 0` 本來就是同一個判準。考題＝`test/ib-sync-integrity.test.js`。

**單報表配息參考口徑**：同步服務只在當次 `statementCount === 1` 且原 Flex 八碼起訖為真實有序日期時，隨當次收入產生 `periodBasis: 'ib-flex-single-statement-v1'`；多 statement 仍整包拒收，新期間無效不繼承舊資格。只有有限數字的 dividends＋paymentInLieu 進入 G，不含扣稅、利息、other，不以缺欄補零。count、skippedNoFx、skippedNoCurrency、estimatedNoFx 須各自存在且為非負安全整數；已知略過不換算，估算則明示。P 是本次手填完整十進位有限正數，固定 USD／單位；不選證券、不抓行情、不持久保存。缺來源資格、非法日期、合計或除法溢位，以及非零 G 除以正 P 下溢成零時均不出 Y；真零及可表示的極小非零值不另加門檻。畫面就地解釋稅前合計與顯示四捨五入、替代股息、沖回及未核算可動用現金。活動卡與列印使用完整起訖，舊紀錄缺資格須標未核對，不能簡寫成完整月份。本功能不宣稱月別、逐檔股息或稅後可購股數。

## XIRR 資金加權年化

**改這裡**：**XIRR（資金加權年化，台幣）**

**記得同步這裡**：**XIRR（資金加權年化，台幣）**：現金流＝第一筆月快照市值（流出）＋各月快照投入增量（流出）＋IB 賣出已實現損益逐筆按成交日（`tradePnlBase`×usdTwd，流入，與交易摘要同口徑、含設定或預設匯率估算（旗標只在有賣出真的進了現金流時才點；美元匯率本身是預設值時，進了現金流的每一筆都算估算））＋今日市值（流入）。**賣出只用 Δcost 會漏掉已實現損益，必須用 ibTrades 修正**；用估算時 header 標「含匯率估算」。不含股息利息；台股手動賣出未納入；快照未滿 60 天不顯示；|年化|>500% 視為資料異常。實作在 `portfolio-calculations.js portfolioXirr()/xirrRate()`（僅此一份）。**ibTrades 跨次同步的合併**（William 2026-12-16 選「從現在起不丟舊交易」）：`lib/services/ib-sync.js mergeIbTrades()`——報表期間內以新報表為準；新成交日期跑出期間外時只換那一天，不把範圍拉長到那一天（拉長會清掉中間整段舊歷史）；範圍外的舊成交保留，所以交易摘要與 XIRR 讀到的是歷次同步累積的成交，不只最近一份報表的一年；日後補匯較早期間的報表也走同一條、只換那一段。期間只讀得到一端時，範圍＝那一端與新成交日期的最早到最晚；起日晚於迄日的期間不算，只看新成交日期。日期只認八碼與 ISO（與 securityTrades 的 `ibDate` 同一把尺）；期間與成交日全都讀不到時沒有範圍可比，有新成交就整包換成新報表（與改版前同），不可接在舊的後面——否則同一份報表每同步一次就多一份、損益加倍。範圍外留下的舊成交若缺 IBKR 匯率，下次同步補不到，所以交易摘要的估算提醒不承諾「下次同步會改用 IBKR 匯率」。交易摘要標題的期間跟著成交紀錄最早到最晚的月份（`portfolio-activity.js`；認日期的寫法跟 `ibDate` 一樣，改一邊要改另一邊），不借 IB 現金流的報表期間；獲利、虧損各列前十（`TRADE_SUMMARY_TOP`，活動卡與 A4 報表共用）。考題＝`test/ib-trades-history.test.js`＋`test/portfolio-activity.test.js`、`test/portfolio-calculations.test.js`、`test/portfolio-report.test.js` 的「前十」與期間題。快照資料曾含 seed 示範殘留（2026-07-10 已清），**判斷 XIRR 異常先懷疑快照資料**。

## securityTrades 欄位所有權與去重

**改這裡**：`securityTrades`（READONLY，前端只 GET）

**記得同步這裡**：**IB 同步雙寫**（ib-sync：upsert by sourceRef、**永不刪**；與 ibTrades 鏡像同次 saveDb＝原子；一致性＝「同步窗內 ⊆」非相等）＋**台新對帳單匯入**（securities-import：預覽 fail-closed→確認；台新批次可整批刪、IB 批次不可）。sourceRef＝identifier-first 去重鍵（IB：**帳戶指紋＋**transactionID→tradeID→ibExecID→指紋（Codex S2r1#4：IB 未承諾 ID 跨帳戶唯一）；台新：多維指紋**不含對帳單年月**）；IB 缺幣別/核心金額**不猜不入庫**（分原因跳過＋前端指路 Flex 欄位）；`projectSecurityTrade` 剝 sourceAccountId/sourceRef（export 除外）；**指紋類跨批身分＝內容比對＋計數對帳 `reconcileFingerprintRows`（批內序不可當跨批身分——視窗位移覆寫/補印漏記，S2 自審雙 HIGH）**，指紋列入庫不可變、官方列更新＝整列取代；帳戶只存**指紋+遮罩 label**、絕不落原文；金額原幣、netSettlement 絕對值+cashDirection。幣別牆比照持倉/現金（不支援幣別跳過+回報），**手續費幣別 commissionCurrency 也過牆**（Codex S3r2#1，高：漏驗會走到櫃檯枚舉 throw、炸掉整次原子同步——持股/現金全失敗）；核心金額 **price/grossAmount/netSettlement 必填**＋跨欄不變式 **buy→out／sell→in**（`ROW_RULES`：櫃檯 throw/strip＋匯入逐筆 400，Codex S3r2#4——單欄各自合法、合起來會把買進顯示成收錢）。`settings.taishinSecPdfPassword`＝證券 PDF 密碼（使用者 2026-07-23 拍板存本機；機密投影剝除+Set 布林、備份保留）

**靠哪幾格認是哪一檔、哪一筆**：持股靠代號；成交靠帳戶、代號、三種成交編號（`lib/ib.js` 的 `IDS`；拿來認帳的多一格，那裡要跟著多一格）。#854 以前，這幾格寫成編號的（XML 的字元參照，例如把 CSPX 的 X 寫成第 88 號字）是原樣存進帳本的，帳上看不出當時是字面還是編號。還原再比、照舊存、換掉帳上的，三種都量得到會讓同一筆多一份、或蓋掉別的一筆的混法，所以不猜：
  - 這幾格寫成編號的、寫成那一列裡面的子標籤的，整份不收，帳本不動；零股、後面會略過的列也一樣。字面就長那樣的（報表把那個 & 另外寫成名稱）照樣收。
  - 別的格子寫成編號、數字有千分位逗號的，#854 以前那一列會略過，現在收得進來（下面叫「多收的」）。持股存進去之前先跟帳上比（`lib/services/ib-sync.js` 的 `cannotTell`）。同一檔持股、同一種現金在同一份裡列了好幾次、寫的又不一樣，其中有一格是以前讀不懂的，看不出該聽哪一列，也整份停下，不管照哪一種順序列（`lib/ib.js` 的 `writtenTwice`）；零股、不支援的幣別那一列本來就略過，不算；每一格都直接寫的照以前那樣，後一列算數（FIN-166）。成交由 `lib/services/trade-match.js` 先算好哪幾筆加、哪幾筆換、哪幾列先不收（`planTrades`），再照著寫（`writeTrades`）。帳上和報表都沒有多收的、沒有一格以前讀成別的、帳上也沒有照多收的那一列更正過的，就照 #854 以前那樣記。
  - 多收的那一筆成交，帳上記著 `readLate`：#854 以前的程式不會有它。到以前就收得進來的列用同一個鍵、足夠的份數再出現才拿掉；沒有編號的，這次列出來了、可是以前會拿它去抵別筆的，還是留著。原本就收得進來的，後來一次更正寫了逗號，不算多收；這一格出現以前就在帳上的，不回頭猜。只有同步寫它；頁面拿不到，備份帶得走。
  - 加哪幾筆、換哪幾筆，照「沒有多收過」那樣算：拿掉有記號的、照 `readOld` 換回去，就是 #854 以前會有的那幾筆。沒有官方編號的靠內容認：先照現在讀的配，配不到的才照以前那樣按數量抵。
  - `readOld` 記的是以前的程式會停在什麼內容，只記跟現在不一樣的那幾格。有兩種：①沒有官方編號的，以前收得進來、只是讀成別的（成交額讀不到 `tradeMoney`、改拿 `proceeds`，手續費、稅有逗號讀成沒有，名稱照編號的字面，交割日寫成編號讀成沒有）。不這樣記，帳上更早存的那一筆對不上，會變成它多一份、指紋一樣的另一筆不見。有官方編號的靠鍵認，這一種不用記。②有官方編號的，照多收的那一列更正過：以前會停在更正前。只准記 `lib/schema.js` 的 `oldCellsOf` 說的那幾格：沒有官方編號的，鍵就是內容，鍵裡面的格子不准記；認帳的鍵、帳戶、記號都不准。
  - 一列可能帶著好幾種官方編號。認帳只用排在最前面的那一種，別種記在 `otherIds`：一種留一個，這次寫了的換上去，沒寫的留著；同一份把同一筆拆成兩列、各寫一種的，合起來；同一種寫了兩個的，那一種不記。它只用來比，不拿來合併、取代哪一筆。
  - 牽涉到多收的，這次新加的每一筆都要跟「那裡」的別筆分得清：同一個帳戶、同一檔（代號的字面就像編號寫法的，兩種讀法都算）、同一天、同一個方向。分得清的是：有一種編號兩筆都有、號碼不同（認帳的是不是同一種都可以，別種編號也比）；或兩筆都確實列在這次的報表裡、內容也不同（兩筆都是以前就收得進來的，內容一樣也照收：以前就是各記一筆）。會略過的那一列不算列出來；指紋一樣、內容不一樣、只靠數量抵得掉的也不算。分不清，是因為說不定是同一筆換了編號、更正過、或已經取消。
  - 有一種編號號碼不同，這幾種還是分不清：①這次在那裡還列了一筆沒有編號的，它說不定就是帳上有編號的那一筆。②別種編號跟別筆的一樣，或 ibExecID 只差最後一個點後面那一段——那是 [IBKR 說的](https://interactivebrokers.github.io/tws-api/executions_commissions.html)更正，代號不一樣也算：更正的說不定就是代號。那一筆這次也列出來了、在別天、在別的方向，都算；要照編號更正帳上那一筆的也要比：認帳的編號指向一筆、別種編號指向另一筆，不可以照前一種蓋掉；連日期、代號或方向都換了的，還要跟換過去的「那裡」比內容，一樣就算分不清。③這一列是多收的，那裡沒有列出來的那一筆又少記了它帶著的某一種編號（#854 以前存的只留一種）：那一種沒有得比，說不定就是它換了別種的號碼。
  - 帳上更早存的、連帳戶指紋都沒有的那幾筆，靠編號和內容比。照編號換了內容、而那個編號的字面就像編號寫法的，也當成新加的：帳上原來那一筆說不定是別的成交。
  - 另外六種也算分不清：①同一個官方編號，這一份裡寫了兩種內容、或兩個不一樣的別種編號（這個編號有直接寫的，內容就照直接寫的；沒有的話，跟帳上一模一樣的那一列留著，先不收別的）。②多收的那一列照官方編號換上去，會清掉帳上的手續費、稅或手續費的幣別，因為報表沒寫那一格（明寫 0、明寫別的，照換）。別格沒寫的照整列換，跟直接寫的一樣。③帳上多收的那一筆沒有編號，這次有一列跟它一模一樣，可是那裡有另一筆沒有列出來，又多了一筆以前就收得進來的：一模一樣的那一列，說不定是另一筆更正成這樣。④照多收的那一列更正過的那一筆，這次沒有照它認帳的編號列出來，卻有一列的內容跟更正前一樣：說不定又改回去了。以前的程式停在更正前，剛好是對的，不可以悄悄按數量抵掉。這次另外有一列沒有編號、跟更正後一模一樣，也不能證明它沒有改回去：那一列說不定是另一筆。⑤沒有編號的，有一格以前讀成別的：照現在讀的配、照以前讀的配，要加的不是同一列，帳上又有這次對不上的。⑥沒有編號的，兩列只差交易所、或手續費的幣別（以前比內容不看這兩格），以前會加的是另外那一列。
  - 取消列（`BUY (Ca.)`）不收，也不猜它取消哪一筆。那一天那一檔有取消列的（買賣別看不懂的、數量寫 0 或沒有寫的也算），多收的那一列要新加、要照編號更正帳上的，都先不收；帳上本來就有、原樣再列一次的照常認得。
  - 明說取消、有編號的，編號記在 `settings.ib.cancelledIds`（帳戶指紋、哪一種、幾號；ibExecID 另外記一個不看最後一段的）：原來那一筆說不定比取消列晚到，或下一份只剩它。之後同一個帳戶、同一種、同一號的多收的那一列先不收；別號的、沒有編號的不受影響。買賣別空白的不記：報表沒勾那一欄的話，每一筆都是空白。先收了、後來才有取消列的，帳上那一筆還在（[裁示](https://github.com/teacherjung/personal-finance-webapp/pull/854#issuecomment-8264679393)准予，FIN-277）。只有同步寫它；頁面拿不到，備份帶得走。
  - 分不清的，這一份裡多收的那幾列先不收，其餘照收（[裁示](https://github.com/teacherjung/personal-finance-webapp/pull/854#issuecomment-8261133995)）：那幾列就像 #854 以前那樣略過，帳上原來的不動；拿掉以後從原來的帳再算一次，到都分得清為止（跟帳上那一筆內容一樣、只多帶了一種編號的那一列，別列先拿掉還分不清才拿，不然帳上那一筆會變成沒有列出來）；一筆牽動一筆，算到 `ROUNDS` 說的次數還沒完，那一份裡多收的就全部先不收。一列算一次，記在 `secSkippedReasons.unsure`，算進畫面說的「未納入查帳集合」的筆數。帳上本來就有一模一樣的不算，只是多勾了一種編號的也不算；帳上的一筆只抵報表的一列，所以沒有編號的列得比帳上多，多的也要說。帳沒有變的話，同一份再送一次說的也一樣；上一次先不收的，這一次認得出來了會收，那時就說沒有少收。畫面還沒有這個原因的字（FIN-276）。`ibTrades` 每一列都在。
  - 沒有哪一列可以先不收的，整份停下、一次都不存檔：這次的以前就收得進來，讓它分不清的是帳上多收的那一筆、照多收的那一列更正過的那一筆，或以前讀成別的那一筆。刪掉或換掉已經入帳的成交，要先問本人。
  - 代價：真的是兩個帳戶而編號剛好一樣，兩筆內容剛好一樣而編號的種類不同，報表只列出那一天的一部分，也會先不收或停下；那幾筆還在報表的期間裡，就每次都這樣。帳上有多收的之後，在 IBKR 換勾編號、跟帳上記著的沒有一種一樣的也是（FIN-274）。每一列都沒有編號的報表最常碰到：多收的那一筆更正過以後，同一天再多一筆以前就收得進來的，就會停。
  - 守不到，同一筆會多一份（FIN-269）：①帳上存的是編號寫法，下一份每一格都直接寫。②兩份以前都收得進來，只是換了一種編號，或 ibExecID 只換了最後那一段（更正）。這兩種 #854 以前也一樣。③帳上的帳戶是編號寫法，多收的那一列更正過金額、又沒有一樣的編號。④多收的那一列連日期、方向或代號都更正過，又沒有同一種編號可以對（換了種類，或有一邊沒有編號）；每一格都直接寫的，#854 以前也一樣多一份。⑤更正的時候編號也換了號碼，帳上記著的跟報表寫的沒有一種一樣（[裁示](https://github.com/teacherjung/personal-finance-webapp/pull/854#issuecomment-8264679654)准予）；換過又換回去的也是，一種只留最近寫的那一個。⑥同一份裡更正前、更正後各列一列，沒有一樣的編號、也沒有取消列：看起來跟兩筆成交一樣，各記一筆。
  - 沒有編號、指紋一樣的兩筆，先前那一筆的手續費以前讀成沒有：這次兩筆都直接寫，以前把先列的那一筆當成它，現在照手續費認得出是哪一筆。之後其中一筆換成有編號的再來，以前、現在都會多一份，多的不一定是同一筆（FIN-269）。
  - 每一格都直接寫、沒有編號的那一筆，後來更正過金額、或換成有編號的再來：以前、現在都留著兩份。以前要是同時漏了那一天的另一筆（有千分位逗號），兩個錯剛好抵掉，筆數看起來對；現在漏的那一筆有了，就看得出多一份（FIN-269）。
  - 守不到，帳上停在更正過的那一版（FIN-269）：更正過、後來又改回去，改回去的那一列是多收的，又沒有寫它認帳的編號、或那一天那一檔有取消列：先不收、照實說（[裁示](https://github.com/teacherjung/personal-finance-webapp/pull/854#issuecomment-8261133995)准予）。
  - 考題＝`test/trade-match.test.js`（兩筆成交、兩份報表的每一種寫法都走一遍；更正過又改回去的走三份），`test/securities-sync.test.js`「IB 同步｜同一天、同一檔、同一個方向…」「IB 同步｜一份接一份來…」，`test/ib-sync-integrity.test.js`「IB 同步｜認得出是哪一檔、哪一筆的那幾格…」「IB 同步｜#854 以前會略過、現在讀得懂的列…」「IB 同步｜同一檔持股、同一種現金，同一份裡列了兩次…」「IB 同步｜現在才讀得懂的那一筆成交…」「IB 同步｜報表說取消過的成交…」「IB 同步｜一筆帶著好幾種成交編號…」，`test/securities-import.test.js`「IBKR 同步記的 `readLate`、`readOld`、`otherIds`…」「IBKR 同步記的取消過的編號…」。

## 投資哲學

**改這裡**：`lib/philosophy.js`（一則的形狀）、`lib/routes/philosophy.js`（寫入口）、`public/modules/investment-philosophy.js`（怎麼畫）、`public/modules/philosophy-actions.js`（按鈕與存檔）

**記得同步這裡**：
- 一個主題一則，`versions` 裡新的在前：日期、看法必填，理由、做法、長期目標、這次為什麼改可以不填。多一格時，`lib/philosophy.js` 的 `TEXTS`、前端的 `PARTS` 與表單三處都要加；漏了 `TEXTS`，存檔時那一格會不見。
- **舊的想法要留著**：前端只送這一版，以前的由後端從帳本接上。`seen` 是開視窗時看到的那一則的指紋（`philosophyMark`，前後端同一支），跟帳本對不上就回 409、不存；不這樣，一個忘了重新整理的視窗會蓋掉別的版本。只送指紋、不送整則：長文存幾版就會超過請求大小上限。
- **長度只擋新寫的**（主題 200 字、其他每格 20,000 字）；還原備份與寫進帳本不擋。
- `id` 必填、要是文字；備份裡不是的話整份退回並點名，不這樣整個投資組合頁會打不開。
- 存好只重讀 `/api/philosophy`、重畫 `#philosophyBlock`，不重載整頁。讀清單都走 `readPhilosophy`、畫的是它讀到最新的那一份：整頁還在載入時存了一則，先發的那一份晚回來不會蓋掉。
- 擁有者寫的內容是個人看法，不進示範資料、考題、PR 與留言。

考題：`test/philosophy.test.js`。守不到：真瀏覽器的排版、雲端模式。
