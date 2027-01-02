# 契約：資料與儲存（repo 櫃檯／兩顆引擎／欄位驗證／備份）

> 本檔是 AGENTS.md 拆出的**領域契約**（籃B-2，2026-08-04；路由表原名「資料層與儲存」，William 拍板改名「資料與儲存」）。
> **內文＝AGENTS.md 原文逐字照搬**，轉換僅限三類、對照表在 PR 說明：①表格列解框成「改這裡／記得同步這裡」兩段（同前三科）②鐵則 8 清單項與「驗證要求」段落同樣解框（籃B 新形態）③兩處 tag 佔位符改 {tag}、每日備份的檔名樣式反引號拆寫（契約檔禁角括號；樣式名非實檔、防路徑考題誤抓）。
> **適用檔案清單＝[README.md](README.md)「資料與儲存」節的責任檔案清單（單一真相，本頁首不重複維護一份會走散的副本）**——命中就必讀本檔。

## 資料存取單一櫃檯 B1

**改這裡**：**資料存取單一櫃檯（B1）**

**記得同步這裡**：讀寫資料一律走 `lib/repo.js`（getDb/saveDb/getCollection/addItem/updateItem/deleteItem/getSettings/updateSettings；uid/emptyDb 也由它轉供）——**除了 repo.js 自己，任何檔案都不要直接 import `lib/store.js`**。每一次存檔都會順手記下今天的淨資產（`withToday` 叫 `lib/today-record.js`，在寫檔之前；規則見[前端功能契約](frontend-features.md#淨值日線-dailyvalues)）。附帶效果要與更新同一次寫檔時用 `updateItem` 的 `beforeSave`（例：帳單交易改分類→寫學習表）；新增一筆也一樣，用 `addItem` 的 `beforeSave(db, item)`（例：新建帳戶蓋手動更新的章）；刪除一筆用 `deleteItem` 的 `beforeSave(db, gone)`（例：刪掉帳戶，他對那個帳號說過的「是」就不算數了），三者同一份「同步、只動記憶體、重跑也對」的約。未來換資料庫（B3 SQLite）只改 repo.js。

## repo 介面的新增與修改

**改這裡**：`lib/repo.js` 介面（加函式／改簽名）

**記得同步這裡**：**新函式一律 async**（C4a 契約，鐵則 8）：全部呼叫端 `await`＋handler 包 `wrapRoute`/`asyncRoute`；改完跑 `npm run typecheck`（抓「讀」的漏）＋grep 掃「寫」的 fire-and-forget（tsc 抓不到）；`test/repo-async.test.js` 的簽名鎖與 HTTP 並發考題必須仍綠。**C4b 起還要顧到兩顆引擎**：新的寫入函式要走 `mutate()`（才有 CAS 重試，也才會順手記下今天的淨資產），新的讀取函式要走 `readDb()`（才有規則同步與版本戳）；`test/hosted-store-pg.test.js` 也要仍綠

`getLocalStoreDiagnostic` 是 async 純文字定位：沿 store 的模組載入時 FILE 與呼叫時 cwd，列有效主檔及原樣 -wal／-shm／.bak 後綴；不讀帳本，故不走 readDb，也不探查備份。僅供 LOCAL 終端啟動與開庫診斷，HOSTED 拒絕；不新增路徑 API。

`checkLocalStoreBinding` 是 async 的開埠前檢查（FIN-054）：只看樹根本機檔、資料檔與旁邊已有的 -wal／-shm 的檔案系統狀態，不開 SQLite、不讀帳本，故不走 readDb；不通過時把理由印在本機終端並回傳 false。僅供 server.js 直接執行時的 LOCAL 啟動，HOSTED 拒絕。

## 驗證入櫃檯 B3

**改這裡**：**驗證入櫃檯（B3）**

**記得同步這裡**：`store.save()` 是唯一寫入口、每次寫入自動過 `schema.js sanitizeDbForWrite`——枚舉/布林非法值會直接 throw（＝寫入端程式有 bug，考試會抓到），任何新寫入路徑**結構上不可能**繞過驗證牆（七輪審查的病根根治）。新增欄位照舊補 `WRITABLE_FIELDS`/`FIELD_SCHEMA`。

IB 收入的可選 `periodBasis` 與同筆 `from`／`to` 一起驗證：封閉版本與完整真實、有序日期的判準共用 `public/modules/ib-income-period.js`。`sanitizeSettingsDeep` 與備份還原的 `sanitizeSettings` 都剝除不合格標記並回報欄名，不因此丟棄其他收入欄；既有缺標記資料保留未知。合法標記隨同筆收入匯出還原，只是恢復記錄，不代表重新向 IB 核對。一般設定 PUT 不開放 income。兩個消毒器的收入數字欄名共用，`skippedNoCurrency` 沿有限 number 判準保存；非負安全整數是換算層的資格，不收緊舊值的保存政策。直接櫃檯壞數值仍拒收，匯入仍沿原有欄位消毒與錯誤處置。行為題：`test/settings-value-kinds.test.js`、`test/settings-roundtrip.test.js`。

## 日期與月份的真實日曆判準

**改這裡**：**日期／月份走「真實日曆」判準（`isRealMonth`／`isRealDate`，Codex r3#9）**

**記得同步這裡**：`date`/`datereq`/`month`/`monthreq` 四種型別**共用同一套**，不可各寫一份。以前只驗長相（`\d{4}-\d{2}`），`2026-13`／`2026-99-99`／`2026-02-31` 全都過得了關——後果不是崩潰而是**默默算錯**（月份排序把 `2026-13` 排到 `2026-02` 後面、提醒天數、費用攤提、日線的「找最接近的既有日」全偏掉，畫面上卻一切正常）。閏年用 `Date.UTC` 建構回比對（避開本地時區在月初月底的位移）。服務層的手動輸入（`setBatchMonth`、`importRows` 的 `statementMonth`）也一律改用同一個判準。⚠️ 這是**收緊**：萬一舊資料裡真的躺著一個假日期，下次寫入會在櫃檯 throw（訊息已指出集合/索引/值）——那是刻意的，發現了就把那筆改掉，不要為了它把驗證放寬回去。

日期的 `isRealDate` 實作在零依賴 `public/modules/calendar-date.js`，schema 保留同名 export。抽出不改 Date.UTC 回比、0000–0099 年、月份或 instant 判準；瀏覽器來源期間也直接共用，不另用 Date.parse 猜日期。同一支還有寫日期的三支：`dateText`（時間，照當地日期寫成「9/15」）、`whenText`（再加上幾點幾分）與 `literalDay`（YYYY-MM-DD，照字面），開機檢查那一塊與融資槓桿的「借款是哪天同步的」「股價到哪一刻」「報表到哪天」共用。

## 必填欄位機制與跨欄不變式

**改這裡**：**必填欄位機制（`REQUIRED_FIELDS`，哪些集合、哪些欄一律以 `lib/schema.js` 的 `REQUIRED_FIELDS` 為準——本檔曾凍結一份清單、實際已漂＝改 schema 的人看不到這裡（教材句自己也不寫數字——寫了就是下一個會漂的）；`securityTrades` 的查帳合約欄全列必填，含核心金額 price/grossAmount/netSettlement）**；跨欄位不變式走 **`ROW_RULES`**（同三個強制點；清單以 schema.js 的 ROW_RULES 為準——例：securityTrades 的 buy→out／sell→in）

**記得同步這裡**：三個強制點——CRUD 新增回乾淨 400、匯入逐筆列 errors→整份 400、櫃檯 throw 模式當場 throw。**strip 模式（舊 JSON 搬家專用）對必填欄位「缺席／空值／格式錯／數字型」一律整筆濾除，不可只刪欄位**（只刪欄位會留下缺主鍵的殘骸，讓讀取端 `.slice`/`.split` 崩，Codex#12）；PUT 部分更新天然安全（合併保留舊值）。新增「不可缺的主鍵欄」時補進 `REQUIRED_FIELDS`。

還原備份時，編號（`id`）是物件、清單或是非值的，整份退回並點名是哪一筆；沒有編號、`null` 與數字的照收，數字不轉成文字（轉了會跟同號的文字編號變成同一筆，見 `lib/routes/core.js` 的 `keepableByPath`）。判準在 `validateImportItem`；自己在 `FIELD_SCHEMA` 列了 `id` 的集合照那裡的規格。不要把 `id` 補進每個集合的 `FIELD_SCHEMA`：平常存檔也驗那張表，帳本裡已經有數字編號的會整份存不進去。

## HOSTED 並行安全 CAS

**改這裡**：**HOSTED 的並行安全＝compare-and-swap（C4b，契約 P1-5）**

**記得同步這裡**：兩條寫入路徑處置不同、刻意的：**櫃檯經 `mutate` 的寫入函式**（例如 `addItem`/`updateItem`——**完整清單以 `lib/repo.js` 裡走 `mutate` 的函式為準**，重印一份在這裡就會漂）改動邏輯在櫃檯手上，撞版本時**重讀重做重寫一次**、呼叫端無感；**`getDb…saveDb` 這一對**改動邏輯在呼叫端的記憶體物件裡，櫃檯**沒有能力重算**，直接丟 **409**（`server.js` 有專屬分支回原味訊息，不走「請求格式不正確」）。假裝重試＝拿舊快照再寫一次＝把別人剛寫的吃掉，比 409 危險得多。**`saveDb` 對「沒有版本戳的整包寫入」預設 throw**，只有 `/api/import` 明寫 `{ overwrite: true, from: snapshot }` 才准（全 repo 僅此一處）。⚠️**`from` 必須是呼叫端讀資料時那一次 `getDb()` 的結果**（2026-07-29 契約，Codex 收官審查 #2）——它同時是「機密的來源」與「版本戳的來源」，兩者**必須是同一次讀取**。舊行為是「寫入前一刻自己重抓一次目前版本」＝**自己蓋章給自己看**：CAS 只保護「重抓」到「寫入」那一瞬間，而真正要保護的是「呼叫端讀資料」到「寫入」的整段。已重現：A 分頁還原備份的同時 B 分頁存了新的 IB token → CAS 照樣通過 → 新 token 被舊值蓋掉、**而且回 200 說成功**。拿不出 `from` 一律 throw（`kv_no_version`），讓「無來源版本的整包覆蓋」在櫃檯上根本不存在；`store-pg.js` 的 `currentVersions()` 已**移除**（它的存在本身就是那個 bug，原地留墓誌銘說明不要加回來）。考題 `test/hosted-import-overwrite.test.js`（各並發方各一題＋架構題釘死「只准一個入口、而且一定要帶 `from`」）。

## HOSTED 資料層與測試替身

**改這裡**：**HOSTED 資料層**（`lib/store-pg.js`／`db/supabase-schema.sql`／RLS 政策）

**記得同步這裡**：兩邊是同一份語意的兩種寫法：`kv_save` 的 CAS 規則改了，`test-doubles/fake-supabase.js` 的 `saveAs` 要同步改（否則考題全綠、正式環境壞）。政策形狀（`FOR ALL`＋`USING`＋`WITH CHECK`＋`force RLS`＋service_role 無權限）有靜態考題盯著。**改完 SQL 要到 Supabase Dashboard 重跑一次**——那是唯一的部署方式

## kv 的鍵

**改這裡**：**kv 的鍵**（`lib/store.js` 的 `KV_KEYS`／`KV_MAP_KEYS`；`emptyDb()` 加頂層欄位時）

**記得同步這裡**：三處一起：①`KV_KEYS`＋`KV_MAP_KEYS`（漏了那個鍵**永遠寫不進 db 且不報錯**）②`lib/types.js` 的 typedef ③**`db/supabase-schema.sql` 不必改**（kv 是 key/value，加鍵不用改 DDL）——但 `test/hosted-store-pg.test.js` 有「KV_KEYS 長度」的絆索會紅，那是提醒你回來讀這一列。⚠️ `lib/store-pg.js` **必須從 store.js import** 這兩個常數，不可以自己抄一份

## 本機檔案操作一律經櫃檯

**改這裡**：本機檔案操作一律經櫃檯（`backupNow`/`snapshotTo`/`dataDir`，維持同步簽名）

**記得同步這裡**：HOSTED 下 `backupNow` 回 `false`、另兩支 throw。理由不是潔癖——HOSTED 碰到它們會憑空建出一顆空的本機 SQLite，而空庫會被 `data/seed.json` 種底稿，於是「今天的備份」內容是 demo 假帳本、畫面卻顯示已備份。架構考題釘死「只有 `repo.js` 與 `store-pg.js` 能 import `store.js`」。

## 每日滾動備份

**改這裡**：每日滾動備份（階段四 A，2026-07-27 上線）

**記得同步這裡**：新的備份路徑一律走 `store.js snapshotTo(dest)`（⚠️ 它**不是**唯一一份 VACUUM→rename——`backupOnce` 與搬家函式各有自己的一份，劃界見 snapshotTo 檔頭註解；別寫「大家都共用它」）（VACUUM INTO→.tmp→原子改名；失敗丟例外＋清 .tmp）：啟動 `.bak`＝每行程一顆／操作前 `{tag}.bak`＝backupNow（**函式還在、正式操作路徑零呼叫**，見下一節的裁決）／**每日 `data/backups/` 底下的 store-YYYY-MM-DD.db＝`lib/services/backup.js dailyBackupIfDue`，留最近 30 份**（數的是有備份的日子：那一天另外存的 `-2`、`-3` 跟它算同一份，一起留、一起清；比今天晚的不清、也不算在份數裡，電腦的日期調過才會有）。開 app 時、分頁開著換了一天時，由 `POST /api/backup/daily`（日期用 snapshot.js `nowLocal()`，勿另算）觸發；上一次就是這一天備份的就跳過，那一天的檔案都被刪掉了＝補做。上一次是別天、這一天的檔案卻已經在了（電腦的日期調過），或 `lastBackupDate` 不見了（匯入過別的備份），就另外存一份（檔名加 `-2`、`-3`），原來的不動：蓋掉是拿現在的帳本換掉那一份，匯錯了也回不去；跳過的話，日期跑到前面、調回來又備份過，真的到了那一天反而沒有備份（中間沒有再備份過的分不出來，照樣跳過）。備份好了卻記不進設定的，下一次會再存一份，也是跟那一天一起清。**失敗不擋 app**：不寫 `lastBackupDate`（今天才會重試）、`backupFailStreak` 累積、前端 `backup-alert.js` 畫面警告（≥3 次升 danger；**成功與抓不到回應絕不可出警告**——誤報會讓使用者學會忽略）。清理只認 `store-YYYY-MM-DD.db` 與那一天另外存的 `-2`、`-3`，正式庫的檔名不是這個樣子；`STORE_FILE` 是連結、真檔就是這裡過期的一份時，認不出來、會清掉它（FIN-302）。先備份後清理。狀態欄位（lastBackupDate/backupFailStreak/backupLastError/backupLastErrorAt）＝**服務層擁有**（同 storeRulesHash：路由白名單擋前端寫、櫃檯放行、匯入備份被剝＝還原後當天自動重備）。**宣稱範圍（裁決）**：只防誤刪/錯誤匯入/程式寫壞，不防硬碟損壞；離開本機的備份等加密格式＋明確同意（DB 含明文 token/密碼）。考題 `test/daily-backup.test.js`（裁決五條全蓋）＋`test/backup-alert.test.js`。

**本機快照的檔案權限**（2026-10-12，交接原第 9 項）：`migrateLedgerIfNeeded`、`migrateSecTradesContractIfNeeded`、`backupOnce`、`snapshotTo` 在寫入完整帳本前，先排他建立 0600 空暫存檔，再 `VACUUM INTO`、成功後原子改名。安全建立失敗不得改走預設權限；仍按各入口的既有失敗政策保留舊目的備份及清理暫存檔。這幾個入口不核那個名字是不是帳本自己：`STORE_FILE` 是連結、真檔剛好叫備份或暫存檔的名字時，帳本會被換掉或刪掉（FIN-300）；兩份備份都沒做成時，後面的清掃照做（FIN-301）。新的每日備份目錄以 0700 建立，已有目錄不批次改權限。`test/backup-file-permissions.test.js` 以隔離 SQLite 驗寫入前與完成後權限、內容及失敗處置；它不證明首次建立 data/ 與主資料庫的權限，以及現存 DB、WAL、SHM、歷史備份、既有目錄或公開歷史已安全。權限不替代加密，也不是對同一作業系統使用者的其他程序隔離。


**新本機目錄與主檔的權限**（交接原第 9 項續作）：新資料目錄每個新建層以0700建立，主檔在SQLite前以wx排他預留0600空檔並關閉，再以正確編碼的URI mode=rw開啟；已有目錄及主檔不在啟動時chmod。建立或關閉回報失敗、競爭者EEXIST、預留或確認後移除，停止該次開庫，不以預設權限補建。預留之前先看旁邊（`strandedSide`，#869 第三輪複審；只在樹根沒有本機檔時走到，看的是開庫真的會打開的那個位置）：主檔不在或是空的（只有 1 位元組也算），卻有內容的 `-wal` 或 `-journal`，就停在安全建立失敗，不預留主檔、不放示範資料，原樣留著並在本機終端說是哪一個檔——裡面可能有只存在那裡的資料，SQLite 一開就會蓋掉或刪掉它；查不出來的也停。主檔有內容的不往下問：問不到真檔在哪裡時，帳本照樣開得了。代價：第一次建帳本做到一半被中斷，主檔還是空的、`-journal` 已經有內容的話，也會停在這裡，要人把它移走。安全建立失敗與非損毀開庫錯誤要求保留原檔與備份；只有合法數值SQLite主碼11／26（含延伸碼），或當次quick_check明確壞結果，提供下列保存優先的人工還原指引。唯讀、IO、未知、缺碼與quick_check例外／缺結果都不據此引導刪檔；失敗關閉並清空連線，下次重新驗證。Node支援範圍為 `^22.23.1 || >=24.0.0`，排除23及預發行版，既有釘版不變；本機開庫在建立檔案或開SQLite前重用 `scripts/check-node-version.js` 的支援判斷。`test/store-file-permissions.test.js` 與 `test/helpers/store-permission-case.js` 走隔離SQLite及正式櫃檯，驗真fd／第一個SQL前權限與空檔、原生WAL／SHM存在→關閉消失→重開重建及新內容保存；既有0644主檔與0755目錄模式維持。故障控制驗兩次入口未沿用失敗連線；close控制是在真正關閉後回報錯誤，不是全部作業系統關閉錯誤的證明。

**開庫定位與保存指引**：安全建立、未證損毀及明確損毀的公開 Error.message 不含本機定位或原始低階原因，適用直接轉送 message 的 JSON／NDJSON；詳細定位及原因只印本機終端，以引號、控制字元跳脫與有界文字顯示，內部 cause 保留。啟動只印設定定位，不宣稱檔案或備份已驗證。損毀人工步驟先停所有使用同資料檔的實例，確認候選備份存在且可辨識；缺席或不明先保留並停止。變更有效檔名之前，原主檔及存在 WAL／SHM 成組另存，候選備份也另存；從副本恢復且保留原候選，原組側檔移至保存位置，不與新主檔混放，再重啟驗證；失敗保留求助。存在不保證有效或最新。本指引不執行任何自動還原、移除、改名或新備份，不改其他搬家衝突流程。正式入口與保存題在 `test/store-guidance.test.js`、`test/helpers/store-guidance-case.js` 及原權限題，有限射程見[施工計畫](../local-store-guidance-plan.md)。

**權限射程**：新建與重開的考題不證明所有路徑替換時點、inode固定、同使用者程序隔離、加密、現存檔案已收緊或9/23歷史鑰匙掃描已核實。一次性現存權限操作另有私有元資料清單與留痕，不讀真資料內容或開SQLite、不改owner、不碰seed；不能以新機制通過代替它。

## 不可逆整批操作刻意沒有操作前備份

**改這裡**：**不可逆整批操作「刻意沒有」操作前備份**（William 2026-08-08 裁決）

**記得同步這裡**：**現況＝使用者觸發的不可逆整批操作前，沒有這一層備份**。`saveStoreRules`（店名規則儲存）與 `normalizeBranches`（開 app 自動整理）**直接動手**：不產生 `pre-rules`／`pre-normalize` 備份、不擋、不問；畫面只寫「儲存後沒有「復原」可以按」，不承諾任何自動還原檔。低階的 `lib/store.js` `backupNow(tag)` → `data/store.db.{tag}.bak`（VACUUM INTO＋原子替換，`lib/repo.js` 照櫃檯慣例轉供）**函式本身保留**，但**正式操作路徑零呼叫**——它沒有錯，只是沒有使用端；要接新用途之前先讀本節與 `lib/services/backup.js` 檔中的裁決註解。⚠️ **誠實劃界：這條裁決管的是「使用者按下去的整批操作」，不含開庫時的一次性 schema 搬家**——`migrateLedgerIfNeeded`（`pre-ledger-migration.bak`）與證券合約收緊（`pre-sec-contract.bak`）仍各自在動手前寫一顆（兩者都在 `lib/store.js`、各跑一次、不是使用者觸發的），別把本節讀成「repo 裡再也沒有任何 pre-* 備份」。**使用者的救援手段**（都還在）：①每日滾動備份（留最近 30 份）②自己按的「匯出備份」③啟動 `.bak`。**代價（拍板接受）**：救援粒度從「按下去的前一秒」退成「今天第一次開 app、或分頁開著換了一天」。⚠️ **想補回來之前先問 William**——`test/vault-and-backup-integrity.test.js` 有一題（⭐ 裁決｜…不得再長出「操作前自動備份」）會擋住任何順手加回的呼叫、旗標與文案承諾。**新增其他使用者觸發的不可逆整批操作時，照這條裁決辦：不要順手配一顆備份。**

〔**沿革（歷史，不是現況）**——留著是為了讓後來的人知道「那是拿掉的，不是漏掉的」：這一層原名「不可逆整批操作前的真備份 `backupNow(tag)`」（Codex r3#7），曾有兩個呼叫點＝`saveStoreRules` 的 `pre-rules` 與 `normalizeBranches` 實際套用時的 `pre-normalize`，理由是啟動備份 `.bak` 每個行程只寫一次（`backedUp` 旗標），對「一天內做了好幾次整批操作」毫無保護力。2026-08-06 之前備份失敗只 `console.warn`、照樣往下做＝畫面仍顯示「儲存成功」；2026-08-06 改成擋下＋確認（`backupBeforeIrreversible`＋`needsConfirmation:'backup_failed'`＋`proceedWithoutBackup` 旗標＋三處文案）；2026-08-08 William 讀完完整拆解後裁決**整層移除**——理由是「那層網會自己失敗，而為了誠實交代它，一個單純的操作長出兩個確認框與三處說明」。08-06 另為它做過一支 `backupSupported()`（分開「本機真失敗」與「HOSTED 本來就沒有」兩種 `false`）——那個判斷本身沒有錯，但唯一使用端隨閘門一起消失，2026-08-09 依「沒用到的程式直接刪」刪掉（Codex #422 r1 指出它是零呼叫的遺留 API）；那條判準的**理由**留在這段沿革裡，真要再做同型能力時連同使用端、契約、考題一起加回來。`*.bak` 已被 .gitignore 全域排除。〕

## 測試隔離慣例 B0

**改這裡**：**測試隔離慣例（B0）**

**記得同步這裡**：`lib/store.js` 的資料檔路徑可用 `STORE_FILE` 環境變數覆寫（測試一律指到 os 暫存目錄的 `.db` 檔、絕不碰真實 `data/`）；`server.js` `export const app`、只有直接執行才 `listen`（測試 import app 後在隨機埠自行監聽）——`test/server.test.js` 是階段 B 改建的行為安全網，改後端端點要保持它全過。

**樹根本機檔 `.store-file.local`（FIN-054，Fable 2026-12-06 裁）**：程式不讀它的內容、不照它開檔，它只讓那棵樹變嚴格。樹根有這個檔時（只有真的不存在才算沒有：讀不到、是資料夾、是斷掉的連結都算有），沒帶 `STORE_FILE`、或資料檔不存在（系統照那個位置走不到檔的都這樣說：連結太長、層數太多或繞圈的也算，不等於檔真的不在）／所在的資料夾進不去（理由說是資料夾的權限，不說成找不到，FIN-083；資料檔自己是連結時，印它指到的位置）／不是一般檔／是空的或只有 1 位元組／讀寫權限不對（要能讀也要能寫，FIN-061；旁邊已有的 `-wal`、`-shm` 也核，照解開符號連結後的真檔旁邊找，確認不在才略過，FIN-084；那兩個還要是一般檔：自己是連結的（連到好好的檔也算）、資料夾、具名管線，SQLite 都打不開，說它不是一般檔案、是什麼，不說成權限；資料夾能不能寫不在這一道）／說不準是沒有還是權限（讀取出錯、磁碟唯讀這類：不猜，也不叫人去查權限；公開訊息說無法開啟，是哪一個檔、怎麼了、系統給的原因印在本機終端）：`server.js` 直接執行時在開始監聽前退非零；`open()` 拒絕，不建資料夾、不預留空檔。開讀寫連線、設 WAL 與建表之前，先另開一條唯讀連線（URI `mode=ro`）確認它是這個網頁的帳本（`kv` 表有 key、data 兩欄，而且有設定那一列），核完關掉，不是就拒絕——這取代了 `migrateIfNeeded` 在沒有設定列時搬入 store.json 或灌 seed 的兩條路（晚到那裡時已經對不是帳本的檔寫過 WAL 標頭與空表）；讀寫連線開好後，在同一條連線上再核一次。用唯讀是因為讀寫連線一開，SQLite 就會替外來檔回滾旁邊沒收尾的 `-journal`、關檔時把 `-wal` 併回主檔（FIN-068，Fable 2026-12-12 裁 a）：確認之前不改、不刪主檔與原本就在的 `-wal`、`-journal`，也不新增其他檔。例外只有 SQLite 的協調檔：以 WAL 方式讀這個檔時會重建 `-shm`，旁邊沒有時會新建 `-shm` 與 0 位元組的 `-wal` 並留著；兩者不帶資料，本程式不自己清（別的程式可能正開著同一個檔）。旁邊有沒收尾的 `-journal`（延伸碼 776）時拒絕、不回滾、不動任何檔，這時分不出是不是帳本：公開訊息說是日誌、叫人不要刪除、改名或只移走它，本機終端多印日誌的位置（`STORE_FILE` 是連結時，印真檔旁邊那一個，FIN-082；沒查到底的就說查不出來、只查到哪裡，不拿半路的位置拼一個出來，人會照著去保留一個不存在的檔）。空檔與只有 1 位元組的主檔在任何 SQLite 開檔之前就拒絕（主檔是空的時，連唯讀連線開檔都會刪掉旁邊的 `-wal`；SQLite 把只有 1 位元組的主檔也當成空檔，FIN-068 r1 在 macOS 量過）。射程：唯讀確認與正式開檔是兩次開檔，中間不固定檔案身分，換過檔時靠讀寫連線上那次再核，在切 WAL、建表之前拒絕；不比 `-shm` 的內容與時間戳；只在本機檔案系統上量過。公開訊息不帶位置，位置只印在本機終端；兩個入口印的都在一行裡、讀得回原本的檔：網頁那邊一律加引號、換行寫成代號（超過 2,048 個字的截短，寫明「已截短」），雙擊那邊只有名字裡有看不見的字、最後是空白，或空白連著兩格以上時才這樣寫（看資料檔的那一步自己壞掉時，照設定寫的那一行印）。照原樣印換行的話，那一行可能剛好是旁邊另一個檔。刻意沒有關掉這道檢查的環境變數，所以在有這個檔的樹（主目錄）跑考題會被拒；考題在工作樹跑。HOSTED 不經這道檢查。資料檔的狀況由 `lib/store-file-check.js` 一支判（純檔案系統、不開 SQLite），給人雙擊的 start.command 在 npm 之前問的也是它，兩邊只各自說話：改判法時只改那一支，不要在 shell 另寫一份。start.command 把位置從標準輸入原樣交給它，不當參數：不是 UTF-8 的位元組當參數到它手上時已經換成 U+FFFD（�），查的是另一個檔名；殼層讀到的那一串不是 UTF-8 就不啟動，說是設定檔的字讀不懂（中間有空字元時，Mac 的殼層只讀到它前面，檢查的、打開的都是前面那一段，後面的沒有看；正式版也這樣）。網頁收到的 `STORE_FILE` 也已經換過、分不出來，所以這一道只在雙擊那邊（#869 第六輪複審）。連結指到的檔名不是 UTF-8 時（Linux、HFS+ 放得下這種檔名，Mac 平常的 APFS 放不下），兩邊一樣：自己一段一段走的那一支停在那個連結，算查不出來，不去看換過字的那個名字；旁邊的 `-wal`、`-shm` 照系統給的位元組往下查，要印出來時寫成 file: 網址（#869 掃描）。設定直接寫「連到別處的資料夾/../帳本」時，檔案系統走到的位置跟開庫打開的位置是兩個檔：開庫用的 file: URI 會先把 `..` 消掉（`storeLocation`），檔案系統是走進去之後才退回來。兩個位置的主檔都要過上面的檢查，不要求是同一個檔；有一個沒過就停，說的、印的都是沒過的那一個（印它真正的位置，不印寫的那一串：人把 `..` 消掉，會查到另一個檔去。真正的位置要再問一次系統，理由對它成立才印，不成立就照寫的印：寫得太長、連結層數太多時系統走不到，自己一段一段走卻走得到，那裡可能是一個好好的帳本，不可以說它找不到）。都過了就開 `..` 消掉之後的那一個，`-wal`、`-shm` 與沒收尾的日誌也只看它旁邊。寫進磁碟的位置照正式版、不跟著換（[Astra 裁示](https://github.com/teacherjung/personal-finance-webapp/pull/869#issuecomment-8290356115) a）：建檔、啟動備份、操作前備份、搬家前備份、舊 JSON 的來源都用寫的那一串，備份因此放在檔案系統走到的那一個旁邊，內容是打開的那一個；每日備份的資料夾用 `join` 組，會先消掉 `..`。這種寫法下，本機終端「候選備份：」那一行指不到啟動備份（FIN-194）。連結自己指到的位置裡的 `..` 照檔案系統的走法（走進目錄連結之後才處理，跟 SQLite 一樣）；每一段都問系統走不走得過去（一般檔後面的 `..`、最後多打的斜線也算），走不到底時印卡住的地方，不當成真檔的位置用。考題 `test/store-binding.test.js`（每題自己複製一份來源到暫存資料夾）、`test/store-file-check.test.js`（直接問那一支，真檔的位置跟照正式開法開庫時 SQLite 自己說的比）；start.command 那一邊由 `test/start-store-file.test.js` 守。
