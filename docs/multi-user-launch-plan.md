# NotEasy 多人上線（階段 C）施工計畫＋威脅模型


---

## 📌 已拍板裁決速查（2026-07-29 更新；細節見各章節）

接手前先看這張表——底下正文有些段落是**歷史紀錄**，結論以這裡為準。

| # | 題目 | 裁決 | 日期 |
|---|---|---|---|
| ① | Supabase 方案 | **已升 Pro**（自帶每日備份、不會自動暫停）。Spend Cap 維持開啟 | 2026-07-29 |
| ② | 每日雲端匯出當備份 | **取消**（Pro 已涵蓋；而且原方案會把明文財務資料寫進不受 `revoke` 保護的 Storage） | 2026-07-29 |
| ③ | xlsx（SheetJS）版本來源 | **從原廠官網裝 0.20.3**（npm 上最新只到 0.18.5，原廠早已修好兩個 advisory 但不再發佈到 npm） | 2026-07-29 |
| ④ | `accounts[].accountNo` 要不要加密 | **先不加密**（裁決本身不變）。真正的暴露點「備份檔夾帶完整帳號」**已修好——#338 已於 2026-07-30 合併**（HOSTED 匯出剝除完整帳號；v1 曾自己引進「匯出→匯入洗掉所有帳號」的回歸、連審七輪才收斂，過程紀錄在該 PR）。至於「資料庫裡那一份」，等「真的有別人在用」再回頭做——加密會讓 `matchAccount` 的可見前綴比對失效，金鑰一出問題就**認不出自己的帳戶、淨資產多算**（當時是每期直接多開一個；2026-12-24 起先問，答錯才多開） | 2026-07-29 |
| ⑤ | per-user 容量配額 | **先不設上限**（William 2026-07-29 再次確認）。升 Pro 之後失敗模式從「大家一起唯讀」變成「帳單變貴」，而 Spend Cap 會先擋；目前只有 William 一個人在用，Pro 有 8GB。⚠️ **但要知道現在完全沒有這道防線**（Codex 定向複審 2026-07-29 實測）：PR #338 把帳單列匯入降到 1MB **管不到這件事**——`/api/import` 仍是 50MB 的救援入口（docs/contracts/cloud-security.md 明定，掐死它等於大備份永遠還原不回來），而還原就是「整包合併後直接落庫」。實測：一個 **2.3MB 的合法備份請求 → 落庫 8,000 筆／約 2.48MB**，完全不經過那道牆。**C7 邀真人之前必須回頭處理**：真正的防線要做在 HOSTED 寫入櫃檯（寫入後的 KV bytes 配額，超限仍允許刪除與不增加容量的寫入），並決定「配額多少／既有大帳戶怎麼辦／救援匯入豁不豁免」 | 2026-07-29 |
| ⑥ | SEC User-Agent | `NotEasy hsiangsenjung@gmail.com`——挑「一定收得到信」的，不是挑好看的（證交會聯絡不到就直接封鎖） | 2026-07-28 |
| ⑦ | 四處「只存這台電腦」文案 | **仍在等 William 審稿**（Claude 起草）。其中「伺服器啟動訊息」那一處已在 PR #344 修掉（不是 UI、不需審稿） | 待辦 |

> **狀態（2026-08-05 更新）：C0 裁決完成；C1／C2／C3／C4a／C4b／C5 已上線；C6 首次部署與對抗驗收已完成**
> （2026-07-29 William 實跑 https://noteasy-wp1j.onrender.com，九組考題 16 題全過、0 失敗，含直打真 Supabase REST 驗 RLS；紀錄見 `docs/c6-deploy-and-adversarial-review-runbook.md`）。
> **未收官的是後續項**：per-user KV 配額、Cloudflare、Render Starter、上線監控，以及 **C7（真實資料上線＋DNS）**。（npm audit 進 CI 已於 2026-09-05 收掉）
> `NOTEASY_HOSTED` 沒設＝LOCAL＝你的 Mac 現狀，這些改動一行都影響不到。
> 定稿架構（William 2026-07-27 拍板）：**Render 託管＋Supabase Auth＋GoDaddy DNS（noteasy.com.tw）＋邀請制註冊**。
> 鐵則（**2026-07-27 當時**）：本計畫階段禁止部署、禁止讀取真實 `store.db`；真實資料要等第 7 步對抗審查通過後才匯入。
> 📌 **現況（2026-08-05）**：C6 的合成資料部署與對抗驗收已完成（16/16），所以「禁止部署」已解除；
> **「禁止讀取真實 `store.db`」與「真實資料要等 C7」這兩條仍然有效**——真實資料上線屬 C7，尚未開工。
> 分工（2026-08-05 更新，現行框架見 RULES.md A 節與 docs/project-collaboration.md「本專案協作附則」）：**Claude 與 Codex 都會實作**（Codex 實作＝William 明確指派，用他的 `-codex` 常設樹）；**合併照 RULES A4、A5**（2026-09-28 起；之前是「合併的決策永遠是 William、執行永遠是審查者」）。原文「Claude 實作、Codex 每支 PR 複審後才合併」是 2026-07-27 當時的分工。

---

## 〇、一句話講清楚要做什麼

把「只在你 Mac 上跑、無帳號」的理財 app，變成「掛在 noteasy.com.tw、受邀的人各自登入、**彼此絕對看不到對方資料**」的網站——而且**你自己的本機版照常用、一行都不受影響**。

---

## 一、對 William 初步想法的專業審核（結論：方向正確，五處修訂建議）

| # | 你的想法 | 審核 | 建議 |
|---|---|---|---|
| 1 | Render 託管 | ✅ 合理（免管機器、自動 HTTPS、部署簡單） | **區域選 Singapore**（Render 無台灣區域，新加坡對台延遲最低 ~50ms）。**Free 方案會睡眠**（15 分鐘沒人用就休眠、下次打開要等 30–60 秒冷啟動）——正式上線建議 Starter（US$7/月）；測試期用 Free 沒問題。 |
| 2 | Supabase Auth | ✅ 合理（邀請制內建、免自寫密碼系統） | **加碼建議：資料庫也用 Supabase 的 Postgres**，不要在 Render 另開一顆。理由：①Auth 與資料同一家，**RLS（資料列安全）政策可直接用 `auth.uid()`**＝資料隔離多一道資料庫層防線（app 層寫錯也擋得住）②少一份服務、少一組憑證要管③Supabase Free 有 500MB 資料庫，你的資料 <1MB，綽綽有餘。**⚠️ RLS 要成立有一個前提（Codex 複審抓到，已列裁決⑥）：一般資料讀寫必須用「使用者 JWT 的 client」，絕不可用 service_role**——service_role 天生繞過 RLS（Supabase 官方文件明載），拿它查資料＝RLS 形同虛設、隔離全靠 app 層 where。service_role 只准做邀請／admin 操作。 |
| 3 | 邀請制、關閉公開註冊 | ✅ 正確，做法也對 | 補三點：①Supabase 後台 **Enable sign ups 關閉**＋邀請走 Dashboard（初期）②**service_role key 只放 Render 環境變數**，永不進瀏覽器、永不 commit（你已寫對）③邀請信的回呼網址要在 Supabase 的 Redirect URLs 白名單登記，否則會被擋。 |
| 4 | 路由表 `/health`＝健康領域頁 | ⚠️ 撞名 | `/health` 是業界「服務健康檢查」的慣例路徑（Render 的 health check 也預設打它）。建議：**產品頁保留 `/health`（你的規劃不變），Render 健康檢查用預設 `/health`（裁決④改判：健康領域頁讓路改 `/wellness`）**——一行設定的事，但現在講清楚省得日後除錯困惑。 |
| 5 | 初期邀請從 Supabase Dashboard 寄、不急做管理後台 | ✅ 正確的減法 | 維持。日後要做管理後台時再開 C 階段的獨立支線。 |

**一個你沒問但必須先拍板的架構決策（本計畫最大的一顆）——見「三、雙模式」。**

---

## 二、威脅模型

### 資產（要保護什麼，按嚴重度排）

1. **每位使用者的完整財務資料**（交易、持股、淨值）——洩漏＝隱私災難。
2. **機密欄位**：`ib.flexToken`（IBKR 憑證）、`pdfPassword`／`taishinSecPdfPassword`（＝身分證字號）。目前**明文**存 SQLite——本機可接受（檔案不出門），**上雲前必須加密**（C5 已完工）。
3. **帳號本身**（被盜＝1+2 全失守）。
4. **服務可用性**——⚠️ **2026-07-28 William 修訂：不再是「最不重要」**。

> **可用性為什麼升級（William 定 2026-07-28）**：原本寫「個人工具，掛了重開就好」，那是**單人自用**的前提。
> 一旦開始邀請別人使用，前提就變了：①別人打不開時**不會自己去重開伺服器**，只會覺得「這個東西不能用」
> ②他們把自己的財務資料交給你保管，「要用的時候拿得到」本身就是保管責任的一部分
> ③你不會 24 小時盯著服務。
> **新排序：可用性仍在 1–3 之後（洩漏比停機嚴重，這點沒變），但不再是「可以不管」的第 4 名——
> 它是上線前要有具體對策的項目**，對策見下方「十、可用性與流量攻擊」。

### 攻擊者與攻擊面 → 對策

| 攻擊 | 途徑 | 對策（落在哪一步） |
|---|---|---|
| **跨使用者讀寫（IDOR）** | A 改 API 參數讀 B 的資料 | ①每條理財 API（`/api/*`，見 P1-1）伺服器端從 session 取 `user_id`，**絕不信任請求帶的 id** ②Postgres RLS 第二道 ③**全端對抗考題**（⚠️ **實際回 404／空清單，不是 403**——隔離在資料層，B 的列對 A 而言根本不存在，比 403 強；原文的 403 是 C0 起草時的假設，見本檔「C4b 已落地」那條）：A 的 cookie 逐一打 B 的每一個集合 API，**看不到也改不到**（步驟 4、5） |
| 未登入直接打 API | 繞過前端直接 curl | 伺服器端中介層驗 session，**前端隱藏不算防禦**（步驟 4） |
| Session 竊取 | XSS 偷 cookie／中間人 | `HttpOnly + Secure + SameSite=Lax` cookie（JS 讀不到）；HTTPS 由 Render 強制；既有的全站 `esc()` 慣例續用（步驟 3） |
| **CSRF** | 惡意網站帶著你的 cookie 發請求 | SameSite=Lax 擋掉大宗＋**變更類請求驗 `Origin` header**（雙保險；步驟 3 一起做） |
| 邀請濫用 | 猜註冊網址自行開戶 | Supabase 關閉公開註冊；`/register` 無有效邀請 token＝只顯示「需受邀」；邀請 token 由 Supabase 簽發有效期 |
| 憑證洩漏 | secret key 進了前端／git | service_role key 只在 Render env；**repo 加 secret 掃描考題**（grep 樣式牆，步驟 3）；`.env` 進 `.gitignore` |
| 暴力猜密碼 | 對 `/login` 灌請求 | Supabase Auth 內建 rate limit；Render 層不必自建（減法） |
| 惡意輸入 | 超長字串／怪型別打掛服務 | ✅ **異常輸入防線已上線（#297）**——`lib/schema.js` 的 `LEN_SHORT=200`／`LEN_LONG=20000`／`lengthErrorOf()`，考題 `test/input-guard.test.js` 覆蓋短欄、長欄、匯入與服務層入口＋既有 schema 白名單、null-proto、XSS 跳脫慣例全數續用 |
| **匯入備份覆蓋整包（Codex 複審補）** | `/api/import` 現況＝整包 `saveDb`；多人後可灌別人的／惡意 shape 的備份、或 bug 下覆蓋錯租戶 | HOSTED 匯入**永遠只寫 session user 的 namespace**、匯入檔內任何 `user_id` 一律忽略／拒絕、HOSTED 匯入剝機密欄位、壞匯入不動原資料——**C4 專門考題**（步驟 5） |
| **帳單／IB 解析器 DoS（Codex 複審補）** | 超大 PDF、畸形 XML（entity／壓縮炸彈）、極大量交易列、錯密碼重試 | 每個上傳端點限檔案大小與解析上限、同帳號速率限制、**解析失敗的錯誤訊息不得含密碼／token**——C6 測試項 |
| 資料庫誤刪／寫壞 | 程式 bug、誤操作 | ✅ **已升 Supabase Pro（2026-07-29，裁決①）＝自帶 `Daily backups` ＋7 天保留**，由資料庫層做。⚠️ 原本規劃的替代方案「每日匯出 JSON 到私有 storage」**已取消**（裁決②）——它會把明文財務資料寫進不受 `db/supabase-schema.sql` 那道 `revoke` 保護的 Storage，等於在牆邊自己開一扇門 |
| 依賴鏈 | npm 套件被下毒 | ⚠️ **「零執行時依賴僅 express＋chart.js」已不成立**（2026-08-02 校正）：`package.json` 現有 **7 項**——`express`、`chart.js`、`@supabase/ssr`、`@supabase/supabase-js`、`fast-xml-parser`、`pdfjs-dist`、`xlsx`（xlsx 還刻意從原廠官網裝 0.20.3，見裁決③）。攻擊面已經不是「極小」，**維持不加框架的紀律**更重要；新增依賴須在 PR 說明必要性 |

### 刻意不防（記錄在案）

- 進階 APT（有資源、有針對性的長期滲透）：超出個人專案合理投入。
- ~~DDoS／大流量攻擊~~ → **2026-07-28 William 推翻：「應該要防就要防」**。詳見下方「十、可用性與流量攻擊」——
  裡面誠實區分了「app 改程式碼防得到的」與「只有邊緣層（Cloudflare）防得到的」，不含糊帶過。

---

## 三、最大架構決策：雙模式（需 William 裁決 ①）

**你的本機版每天在用、資料在本機——它不能死，也不該被迫連網。** 建議：

**同一份程式碼、兩種模式，用環境變數切換：**

```
LOCAL 模式（預設，＝現狀）          HOSTED 模式（Render 上）
─────────────────────           ─────────────────────
無登入、監聽 127.0.0.1            Supabase Auth、邀請制
資料＝data/store.db（SQLite）      資料＝Supabase Postgres（按 user_id 隔離）
機密明文（檔案不出門）              機密加密（envelope encryption）
桌面捷徑照常                      noteasy.com.tw
```

- 好處：一份程式兩邊用，修 bug 一次生效；**本機版零改動零風險**（LOCAL 是預設，不設環境變數＝現狀）。
- 代價：資料層要抽介面（`repo.js` 櫃檯後面接兩種後端）——這正是 B1 單一櫃檯當年留下的紅利，改造面積可控。
- 替代案（不建議）：fork 成兩個 repo → 三個月後必然分岔，等於維護兩套。

## 四、資料層設計（SQLite → Postgres，按 user_id 隔離）

- **HOSTED 絕不落回 `data/store.db`**（Render 檔案系統是暫時性的，重部署即消失——Codex 複審提醒）；資料只進 Supabase Postgres。
- Postgres 表沿用現有 kv 形狀起步：`kv(user_id, key, data JSONB)`，主鍵 `(user_id, key)`——**先搬形狀、不改語意**（「搬家與修正分離」既有鐵則）。日後真有多人效能需求再正規化（現況單人 0.5MB，YAGNI）。
- **RLS 政策**：`user_id = auth.uid()` 全表強制——即使 app 層漏了 where 條件，資料庫層也回不了別人的列。
- `repo.js` 介面不變（`getDb`/`saveDb`/…）——**呼叫端（services/routes）改動面最小化**，逐支 PR 遷移。
  ⚠️ **實作沒有走「多帶 `userId` 參數」這條路**（2026-08-02 校正）：租戶身分由 `lib/tenant.js` 的 **`AsyncLocalStorage`** 承載，`getDb()`／`saveDb()` 的簽名裡沒有 `userId`。理由寫在 `tenant.js` 檔頭：模組級變數會被下一個請求覆蓋，**A 的資料會就這樣送給 B**。
- **遷移策略**：不做「線上資料搬家」。上線時 Postgres 是空的→合成資料對抗審查（第 7 步）→通過後你的真實資料用**既有匯出 JSON→匯入**流程進去（一次性、可重來、失敗就清掉重匯）。**回復方案＝本機 store.db 從頭到尾不動**，雲端版砍掉重練都不心疼。

## 五、機密加密（第 6 步）

- 方式：**envelope encryption**——`NOTEASY_MASTER_KEY`（32 bytes random，base64）放 Render 環境變數，AES-256-GCM 加密 `flexToken`／`pdfPassword`／`taishinSecPdfPassword` 後才落庫；解密只在伺服器記憶體、只在要用的當下。
- 既有的**機密投影**（`secret-fields.js`：GET 剝除＋`…Set` 布林）原樣續用——加密管 at-rest，投影管不送前端，兩道各管各的。
- 備份／匯出：HOSTED 模式匯出**不含**機密欄位（與本機版「備份必須完整」相反——雲端匯出檔會經過瀏覽器下載，風險不同，刻意不同）。錯誤訊息全鏈路不得含機密（考題掃）。
- LOCAL 模式維持明文（檔案不出門＋現有 .gitignore 保護）——**不動本機版**。

## 五之二、施工契約級決定（C0 r3＝Codex 複審 r2 的 6 個 P1，全數落為契約）

以下六條是 C2–C4 的**施工契約**——實作與這裡不符＝PR 不得合併。

**P1-1 API auth gate 的真實路徑**：現有理財 API 是 `/api/db`、`/api/transactions`、`/api/cards`…**沒有 `/api/finance/` 前綴**（r2 的 URL 表寫 `/api/finance/*` ＝一條都攔不到）。契約：**HOSTED 模式 gate「全部 `/api/*`」，白名單只放行 `/api/auth/*` 與 `/health`（機器健康檢查，裁決④）**；既有路由**不改名**（改名＝動全部前端 fetch，違反最小改動與雙模式零影響）。URL 表據此修正。

**P1-2 request-scoped 租戶狀態**：`userId` 用 **`AsyncLocalStorage`**（node:async_hooks）承載——auth middleware 驗完 session 後 `als.run({ userId }, next)`，repo 後端從 context 取。**fail-closed：HOSTED 模式下 context 缺 userId＝throw**，絕不 fallback 到任何共用資料；LOCAL 模式無 context＝現狀單人。禁止用模組級變數存 userId（跨請求汙染）。

**P1-3 RLS 寫入政策**：政策必須 **`FOR ALL`＝`USING` 與 `WITH CHECK` 兩者都是 `user_id = auth.uid()`**——只寫 USING 只擋「讀」，A 仍能 INSERT/UPDATE 出 B 的列。考題加「A 嘗試 INSERT user_id=B 的列 → 被 RLS 拒絕」。

**P1-4 session 輪替**：用 `@supabase/ssr` 的標準流程——middleware 每請求驗 access token、過期時用 refresh token 換新並**更新 cookie**（rotation）；登出＝revoke＋清 cookie。**不自寫 token 邏輯**。考題：過期 access token＋合法 refresh → 自動續；revoked refresh → 401。

**P1-5 資料庫原子寫入**：kv 整包 JSONB 的 read-modify-write 在兩個並發請求下會互相蓋寫。契約：**`kv(user_id, key, data, version)`＋compare-and-swap**（`UPDATE … WHERE version = :expected`，不中＝重讀重算重試一次、再不中回 409）。C4b 的並發考題據此寫。

**P1-6 Render 監聽位址**：`server.js` 現在寫死 `app.listen(PORT, '127.0.0.1')`——Render 上會**健康檢查連不到、服務起不來**。契約：HOSTED 模式聽 `0.0.0.0`、LOCAL 維持 `127.0.0.1`（本機不對外＝原設計不動）。落在 C2 的模式開關。

### P2（驗收考題／待辦，不擋 C0 合併）
- 上傳端點逐一設檔案大小與解析上限＋同帳號速率限制（C6 對抗測試涵蓋）。
- Cookie 屬性逐項驗收：`HttpOnly`、`Secure`、`SameSite=Lax`、`Path=/`、不設 `Domain`（避免子網域外洩）。
- 伺服器 log 保存與輪替政策（Render 內建 7 天，夠用；log 不含機密＝既有考題涵蓋）。
- 依賴掃描：`npm audit` 進 CI（✅ 2026-09-05：required job 擋 high 以上、探照燈 job 全量印出；同支把 pdfjs-dist 升到修補線 6.2.108、qs 用 overrides 釘在 ^6.16.0、lock 目前 6.16.0）；新增依賴須在 PR 說明必要性（威脅模型既有）。
- 上線後監控：Render health check＋Supabase Dashboard 告警（C7 收尾清單）。

## 六、PR 切分（每支＝一個目的、Codex 複審後合併）

| 支 | 內容 | 規模 | 動真實資料？ |
|---|---|---|---|
| **C0**（本支） | 本計畫＋威脅模型 | 純文件 | 否 |
| **C1** | 公開骨架：`/` 首頁、`/login`、`/register`（無邀請＝顯示需受邀）、`/auth/confirm`、四個「準備中」頁（/wellness /career /learning /ai；裁決④）；純靜態、無 auth 邏輯 | 小 | 否 |
| **C2** | 模式開關 `NOTEASY_HOSTED`＋Supabase Auth 接線：邀請登入、session cookie（HttpOnly+Secure+SameSite）、`/api/auth/*`（login/logout/me）、CSRF Origin 驗證、secret 掃描考題 | 中 | 否 |
| **C3** | **auth gate**：`/finance` 頁與全部 `/api/*`（白名單除外，P1-1）掛身分中介層——**只宣稱「未登入 401／轉登入」，不宣稱 A/B 隔離**（Codex 複審抓到：此時資料仍是單一全域庫，宣稱隔離＝測不到的空話）。跨使用者隔離全部歸 C4 驗收 | 中 | 否 |
| **C4a** | `repo.js` **async 契約改造＋LOCAL adapter 全回歸**——現況 repo 是同步、多處 `getDb()…saveDb()` 模式，Postgres client 必然 async；先把全部呼叫端改 `await`＋LOCAL 模式 100% 回歸，才碰資料庫（Codex 複審：async 切換與 stale-overwrite 是比 import 數量更大的風險） | 大 | 否 |
| **C4b ✅**（2026-07-27） | Supabase Postgres adapter＋RLS＋並發防線（compare-and-swap 防兩請求互相覆蓋）；**跨使用者對抗考題全批**（A/B 全集合隔離、**故意漏 where 仍被 RLS 擋**、匯入綁 session user）。⚠️ **「RLS 直連」那一題移到 C6**——它要打真 Postgres 才算數，見下方「C4b 落地說明」 | 大 | 否 |
| **C5 ✅**（2026-07-27） | 機密 envelope encryption＋雲端匯出剝機密＋錯誤訊息不洩漏考題（見下方「C5 落地說明」） | 中 | 否 |
| **C6** ✅ | 合成資料部署到 Render 測試網址→**全面對抗審查**（Codex＋Claude 互攻：IDOR、session、CSRF、注入、洩漏） | 部署 | 否（合成） |
| **C7** | 審查通過→William 匯入真實資料→GoDaddy DNS 指向 Render（照 Render 顯示的 A/CNAME 設定）→HTTPS 自動 | 上線 | **是（此刻才碰）** |

- **DNS 最後才動**（你已判斷正確：Render 服務沒建立前沒有目標可指）。
- 每階段獨立可回退：C1–C5 都只是 repo 裡的程式（`NOTEASY_HOSTED` 不開＝零影響）；C6 砍掉 Render 服務即回退；C7 前一切可棄。

### C5 落地說明（2026-07-27）

**做了什麼**（一句話）：雲端資料庫裡不再存 IBKR token 與 PDF 密碼（＝身分證字號）的原文，
只存一串亂碼；解鎖的鑰匙放在 Render 的環境變數，**不在資料庫裡**。整顆資料庫被拿走也讀不到機密。

| 決定 | 落地方式 |
|---|---|
| 演算法 | **AES-256-GCM**（Node 內建，零新依賴）。GCM 自帶完整性驗證：別人改一個位元組就解不開，不會默默解出一個「看起來像 token 的垃圾」 |
| 金鑰 | `NOTEASY_MASTER_KEY`＝base64 的 32 bytes（`openssl rand -base64 32`）。進 `hostedConfig()` 的 **fail-fast 清單**——缺了或長度不對就開不起來 |
| 綁定 | AAD＝`使用者id｜欄位路徑`。同一串密文**搬不到別人的列、也搬不到別的欄位**（RLS 之外的第二道，很便宜） |
| 涵蓋欄位 | `settings.ib.flexToken`／`settings.taishinSecPdfPassword`／`cards[].pdfPassword`（＝C0 第五節點名的三個）。**單一清單在 `lib/secret-fields.js` 的 `mapSecrets`** |
| 解不開怎麼辦 | **回空字串＋警告，不炸掉**（生存優先：app 要能開、使用者重輸一次即可）。警告只講欄位路徑，**絕不含值或密文** |
| LOCAL | **維持明文**（裁決）。檔案不出門，加密只是把鑰匙跟鎖放進同一個抽屜，徒增「鑰匙掉了資料就沒了」的風險 |
| 匯出 | **兩邊刻意相反**：LOCAL 完整（缺密碼＝永久還原不回來）／HOSTED 剝除（裁決⑤：檔案會經瀏覽器下載，風險不同） |
| 匯入 | HOSTED **不採用檔案裡的機密**，改保留目前已存的值（沿用「留空＝不變更」）——否則「還原一次備份」會把 IB token 洗掉，而且使用者不會知道 |

**加密與投影是兩道，缺一不可**：只有投影＝資料庫外流就全裸；只有加密＝前端仍拿得到明文。
考題 `test/hosted-secrets.test.js`（**2026-07-27 當時 15 題**）兩道都驗，並掃「錯誤訊息全鏈路不得含機密值」〔現值請跑 `node --test test/hosted-secrets.test.js`——本檔不抄即時數字；該檔後續已擴充匯出/匯入來回、跨租戶疊加、HOSTED 1MB 正式接線等〕。

**📌 留給 William 的一個裁決**：`accounts[].accountNo`（完整帳號，PII；docs/contracts/cloud-security.md 已把它與 pdfPassword 同級、
GET 一律剝除）**目前沒有加密**——C0 第五節只點名三個欄位，我照著做、沒有自作主張擴大範圍。
要加就在 `lib/secret-fields.js` 的 `mapSecrets` 補一段。

⚠️ **2026-07-28 更正，裁決前必讀**：原本這裡寫「技術上加進去沒有障礙、功能不受影響」——**那句是錯的**，
實測不成立。銀行對帳單比對不是「只比末四碼」：`lib/services/bank-import.js` 的 `matchAccount` 同時要求
帳單遮罩的**可見前綴**相符（`900100****3301` 的前綴＝`900100`）。因此：
- 「雲端只存遮罩帳號 `****3301`」這條路走不通——分不出是不是同一個帳戶，那個帳戶的**餘額不再更新**
  （2026-07-28 實測的是當時的行為：`created:1`，多開一個重複帳戶；正常應為 `updated:1`）。
- 金鑰壞掉時 accountNo 在記憶體裡會是空字串，匯入就得重新問「是不是同一個」（2026-12-24 起），答錯就多開一個
  重複帳戶、**淨資產多算**；還會讓 `ownSuffixSet`（同檔）少掉沒有匯過交易的那些帳號末碼，
  **把自己帳戶之間的內轉判成收入寫進帳本**——這是可以持續數週都沒人發現的那種錯。

所以真正的選項是「連 `matchAccount` 與 `ownSuffixSet` 兩條路一起處理」，不是「補一段 `mapSecrets`」。
在裁決之前，`lib/store-pg.js` 的密文寫回保護只涵蓋 `mapSecrets` 目前列的那三個欄位。

**⚠️ 尚未做（誠實劃界）**：
- **金鑰輪替**沒有實作。換 `NOTEASY_MASTER_KEY` ＝舊密文全部解不開（會變成「未設定」、使用者重輸一次）。
  真要無痛輪替得存 key id 並支援雙鑰過渡——現在使用者少、重輸兩個欄位比較划算，**刻意不做**。
  ⚠️ **2026-07-28**：上面這句在 C6 止血之前是**假的**——舊密文不是「解不開」而是會被**永久毀掉**
  （`saveKv` 每次重寫全部 `KV_KEYS`，空字串會在使用者下一次隨手記帳時蓋掉密文，換回正確金鑰也救不回來，
  已實測）。現在 `lib/store-pg.js` 會把解不開的欄位寫回原密文，這句話才真正成立。
  也就是說：**金鑰貼錯了還有救**（改回正確的值即可），但仍然沒有雙鑰過渡。
- 加密的是**欄位**不是整個資料庫。交易明細、持股、餘額在雲端資料庫裡仍是可讀的 JSONB
  （靠 RLS 與 Supabase 的存取控制保護）。C0 威脅模型的資產排序就是這樣定的：
  機密欄位（第 2 位）加密，完整財務資料（第 1 位）靠隔離——**要連財務資料都加密就得放棄伺服器端計算**，
  那是完全不同的架構，不在階段 C 範圍。

### C4b 落地說明（2026-07-27）

**做了什麼**（一句話）：櫃檯後面從「一顆本機 SQLite」變成「兩顆引擎」——你的 Mac 照舊，雲端換成
Supabase Postgres 的 `kv(user_id, key, data, version)`，每個人的資料在資料庫層就分家。

| 契約 | 落地方式 |
|---|---|
| P1-2 request-scoped 租戶 | `lib/tenant.js`（AsyncLocalStorage）；`authGate` 驗完身分後 `runWithTenant(…, next)` 包住整條鏈。沒有 context＝throw（fail-closed），不存在「退回共用帳本」的路徑 |
| P1-3 RLS 寫入政策 | `db/supabase-schema.sql`：`for all` ＋ `using` ＋ `with check` 兩者都是 `user_id = auth.uid()`，另加 `force row level security`。**app 端一條 where 都不下**——隔離不依賴「記得加條件」 |
| P1-5 原子寫入 | `kv_save` plpgsql 函式（單一交易＝全有或全無）＋逐 key 版本比對。櫃檯自己的五支寫入函式撞版本會**重讀重做重試一次**；`getDb…saveDb` 這一對無法重算→**409**（原味訊息，不是「請求格式不正確」） |
| 裁決⑥ service_role | SQL 直接 `revoke all … from service_role`（它有 BYPASSRLS，但沒有資料表權限就進不來）；程式端只用使用者 JWT 的 client，考題掃「有沒有讀 service-role 環境變數」 |
| 對抗考題 1（A/B 全集合隔離） | `test/hosted-store-pg.test.js`：該檔 `READ_ENDPOINTS` **目前明列的**讀取端點 × 兩個方向逐條列舉（⚠️ 靜態清單、非從路由推導；2026-08-05 覆核**已發現**漏 `GET /api/statement/learned/orphans` 與 `GET /api/insights`——**未逐一窮舉、缺口數量無從宣稱**；補齊與「路由清冊對帳」護欄列入夜班稽核第四批）；再逐集合拿對方的 id 做 PUT／DELETE，驗「對方一筆都不能少」 |
| 對抗考題 9（匯入綁 session user） | 匯入檔裡塞 `user_id: B` → 只寫進自己的 namespace、B 一個位元組沒變；壞匯入原資料一筆不動 |

**順手修掉的兩個「本機永遠不會發作」的 bug**（不是順手改功能，是 HOSTED 下會真的出事）：
1. **店名規則跨租戶污染**：規則本來存在模組級單例，多人下 A 的規則會被 B 的讀取洗掉；更糟的是規則指紋
   會被寫進 `settings.storeRulesHash`＝**污染被持久化**。改成 per-request 槽（LOCAL 行為完全不變）。
2. **`dismissHealthItem` 在讀改寫中間夾了一次 `getDb()`**：LOCAL 是同步 SQLite 所以看不出來，HOSTED 是
   真的網路往返＝打開交錯窗口（違反鐵則 8③）。改成把已讀出的 db 傳進 `runHealthCheck(db)`。

**⚠️ 誠實劃界（別把 C4b 讀成比它更強的東西）**
- ✅ 已證明：**我們的程式**在正確的資料庫語意下不洩漏、不互蓋——隔離不靠 app 記得加 where、
  寫入衝突不會靜默吃掉別人的資料、匯入偽造不了別人的 user_id。
- ~~❌ **尚未證明**~~ → ✅ **已於 C6 證明（2026-07-29）**：第 5 題「拿 A 的 JWT 直打 Supabase REST 讀 B 的列」已對**真** Supabase 執行並通過（紀錄見 C6 手冊驗收表）。以下是當時的狀態說明：「Supabase 上的 RLS 政策真的寫對了」尚待驗證，考題用的是行為模擬的假 Postgres
  （`test-doubles/fake-supabase.js`），只有靜態考題盯住 SQL 的政策形狀。
  **原第七節第 5 題「拿 A 的 JWT 直打 Supabase REST 讀 B 的列」必須在 C6 對真資料庫執行**——
  那是這條防線唯一算數的驗收。
- ❌ **不在 C4b 範圍**（各自有歸屬，記錄在案以免以為做過了）：
  - `GET /api/export` 在 HOSTED 仍回**完整含機密**的備份（裁決⑤說雲端匯出不含機密）→ **C5**。
  - 機密欄位 at-rest 仍是明文 → **C5**（envelope encryption）。
  - ~~`installJsonBodyParsers` 掛在 `authGate` **之前**，未登入者能讓伺服器先解析 50MB body 才拿到 401~~ ✅ **已修（#314）**：`server.js` 現在先 `app.use(authGate)`（192）才 `installJsonBodyParsers(app)`（208），檔內註解明寫「大件 parser 一定要掛在 authGate 之後」；實測 10 個未登入 × 45MB 從 OOM 變成全部 401。本節下方「已修」列有實測數字
    （記憶體/CPU DoS 面）。修法要動 LOCAL 的中介層順序，且 `test/request-limits.test.js:41`
    釘著「/api/import 可還原超過 1MB 的完整備份」——**屬於要 William 拍板的契約點，刻意不在 C4b 順手改**。
  - HOSTED 下打不存在的 `/api/xxx` 會拿到 **401 而不是 404**（gate 判 `/api/` 前綴、不判路由存在）。
    這是 gate 的既有語意，寫 C6 對抗考題時要記得，別把 typo 的 401 誤讀成「牆有效」。
  - 多實例部署時 `uid()`（`Date.now()+行程內計數器`）理論上可能撞號——Render 目前單實例，
    要開多實例前必須先換 id 產生器。

## 七、跨使用者對抗考題（驗收底線，C3/C4/C6 分批落地）

1. ✅**C4b 已落地**：A 的 cookie 逐一打考題明列的集合 API（GET/POST/PUT/DELETE）→ **看不到也改不到**（⚠️ 清單是靜態的、非從路由推導——見上方已知缺口），
   **逐集合列舉、不抽樣**。⚠️ 實際碼是 **404／空清單**而不是 403——因為隔離發生在資料層（RLS），
   B 的列對 A 而言「根本不存在」，這比 403 更強（403 等於承認那筆資料存在）。原文寫 403 是 C0 起草時的
   假設，實作後修正為此。
2. 無 cookie 打全部 `/api/*`（白名單除外）→ 401；`/finance` 頁 → 轉登入。（C3 已落地）
3. 偽造／過期 session cookie → 401（不是 500）。
4. 跨站 POST（無 Origin／異 Origin）→ 拒絕。（C2 已落地）
5. RLS 直連測試：拿 A 的 JWT 直打 Supabase REST 讀 B 的列 → 空結果。
   ⚠️ **這題只有真 Postgres 算數＝C6 執行**（C4b 的假 Postgres 證不了政策本身寫對，只用靜態考題
   盯住政策形狀）。C4b 另補了一題可測的等價命題：**正式碼一條 `where user_id` 都不下，隔離仍成立**。
6. 錯誤訊息全鏈路 grep：不含 flexToken／pdfPassword 值、不含伺服器路徑。
7. 邀請 token 重放／過期 → 拒絕。
8. **機密投影逐寫入端驗收（Codex 複審補）**：`GET/POST/PUT /api/cards`、`/api/settings`、`/api/db`、`/api/export`、IB sync 回報、帳單匯入錯誤——HOSTED 全部只准出現 `…Set` 布林、絕無明文機密（本 repo 踩過 POST/PUT 回應洩漏的前例）。
9. **HOSTED 匯入防線（Codex 複審補）**：匯入只寫 session user namespace、檔內 `user_id` 忽略／拒絕、匯入不得帶入明文機密、壞匯入原資料一筆不動。
10. 解析器 DoS（⚠️ **腳本目前只做一部分**）：已驗＝超大 JSON 送 `/api/import`、三個 PDF 預覽端點送畸形內容 → 明確拒絕不掛服務、錯誤訊息無機密。**待補**＝超大 PDF、IB 畸形 XML、極大量交易列（純函式層有 `test/parse-limits.test.js` 系列考題，但**對真部署的對抗腳本還沒涵蓋**）。

## 十、可用性與流量攻擊（William 定 2026-07-28：「應該要防就要防」）

### 先講一句實話：**app 的程式碼擋不住真正的 DDoS**

大流量攻擊是在「你的程式跑起來之前」就把頻寬與連線塞爆的。不管我在 `server.js` 裡寫什麼，
封包已經到了 Render 的機器上、已經佔用了它的連線數。**這件事只有「在你的服務前面再擺一層」才擋得住。**

所以下面刻意分成三層，各自寫清楚「防得到什麼、防不到什麼」——不含糊帶過。

### 第一層：app 自己擋得住的（我可以直接做）

| 項目 | 防得到什麼 | 狀態 |
|---|---|---|
| **大件 body parser 移到身分牆之後** | 未登入者無法讓伺服器先吞 50MB。實測：10 個未登入請求 × 45MB 從「行程 OOM 死亡」變成「全部 401、記憶體 +8MB」 | ✅ 已修 |
| **登入端點速率限制**（同 IP） | 暴力猜密碼；連續打登入把行程拖垮。20 次／5 分鐘 | ✅ 已修 |
| **上傳／解析端點速率限制**（同帳號） | 已登入者反覆丟大 PDF 把 CPU 佔滿（**多人化才成立的攻擊面**：以前只有你自己會這樣做）。30 次／5 分鐘 | ✅ 已修 |
| **對外連線端點速率限制**（同帳號） | 猛打 `/api/ib/sync`（6 次／5 分）與 `/api/quotes`（60 次／5 分）＝**拿我們的伺服器去打 IBKR 與 Yahoo**，可能害使用者的 Flex Query 被對方限流甚至停用 | ✅ 已修 |
| **計數器自己的記憶體上限** | `sweep` 每個窗口最多跑一次，兩次之間攻擊者高速換 IP 可以塞進幾百萬個鍵——「防資源耗盡」自己成了資源耗盡的來源。每顆計數器 `maxKeys` 10000＋O(1) 淘汰 | ✅ 已修 |
| **解析器資源上限**（PDF 頁數 200／文字節點 30 萬／**XML 12MB**／IB 列數 5 萬） | 壓縮炸彈、畸形 XML、極大量列。**檔案小不代表解析便宜**——200KB 的 PDF 可以有幾萬頁 | ✅ 已修（⚠️ **XML 是 12MB 不是 40MB**——2026-07-28 從 40 降到 12，因為 **40MB 正是實測會讓行程 OOM 死掉的線**：12MB→峰值 254MB、24MB→387MB、40MB→死。單一真相＝`lib/parse-limits.js` 的 `MAX_IB_XML_CHARS`） |
| **慢速連線（slowloris）逾時** | 宣告很大的 Content-Length 卻只滴幾個位元組，把連線佔住。HOSTED 收緊成 header 20s／請求 **270s**／keep-alive 10s（Node 預設 60s／300s／5s）。⚠️ requestTimeout 是「收完整個 request 的總時間」不是 idle——舊值 120s 配 50MB 上限＝隱形要求 437KB/s，實測 300KB/s 的上傳在 120 秒被切斷、只收到 36MB，**正當的大備份還原被誤殺**。新值由「50MB ÷ 最慢可接受上傳速度 200KiB/s」除出來。slowloris 的本體是 header，由 20s 那條擋著 | ✅ 已修 |
| **IB 那條路的三個洞** | ①`res.text()` 把任意大小的回應整包吃進記憶體，上限檢查跑得太晚 ②列數等 `parse()` 展開成物件才數，而且**完全沒數 `OpenPosition`**（20 萬筆持倉暢行無阻）③列數每份 statement 各自檢查，10 份 × 各 3 萬筆＝總量 30 萬筆全部放行 | ✅ 已修 |
| **PDF 抽取器的資源洩漏** | 上限一 throw 就跳過 `task.destroy()`，pdfjs 的 worker 留著不放——「防資源耗盡」的路自己在漏資源，而且**只有被攻擊時才會發生** | ✅ 已修 |
| PDF 壓縮炸彈 | 單頁、1000 個文字節點、解壓後 500MB 的 PDF——頁數牆與節點牆**都摸不到它** | ✅ **已修**（2026-08-02 校正：這一列原本寫「刻意不做、`streamTextContent` 零收益 640MB vs 640MB」——**那個結論是錯的，程式早就做了**）。兩層：①`readPageTextCapped` 用 `streamTextContent()` **邊收邊數、超標當場 `cancel()`**（`lib/parse-limits.js`，兩種模式都套）②HOSTED 走**行程級隔離**（`lib/pdf-isolate.js`，#350／#373）。⚠️ 「零收益」那句話 `lib/parse-limits.js` 的註解自己就標明是錯的——別再照它把 `streamTextContent` 拿掉。考題 `test/parse-limits.test.js`＋`test/pdf-isolate.test.js` |

> Supabase Auth 本身有內建登入速率限制，所以「暴力猜密碼」已有一層；上面那條是**保護我們自己的行程**。

### 第二層：只有邊緣層擋得到的（需要 William 決定）

**建議：GoDaddy 的 DNS 改指向 Cloudflare（免費方案），開 proxy。**

- 防得到：L3/L4 容量型攻擊、殭屍網路、惡意 bot、邊緣層速率限制、快取靜態資源
- 代價：DNS 要交給 Cloudflare 代管（**GoDaddy 仍是網域註冊商，只是換 nameserver**）；多一層要學的後台
- 免費方案就夠：Cloudflare 的免費 DDoS 防護沒有流量上限
- ⚠️ **要在 C7 指 DNS 之前決定**——先指到 Render 再搬一次是白做工

### 第三層：掛掉之後多快能回來

| 項目 | 現況 | 建議 |
|---|---|---|
| 行程掛掉自動重啟 | Render 內建（health check 失敗會重啟） | 維持 |
| **Free 方案 15 分鐘睡眠** | 睡醒要 30–60 秒 | **上線前升 Starter（US$7/月）**——裁決③本來就這樣寫 |
| ~~Supabase 一週無活動暫停專案~~ | ✅ **已解**——Pro 的 `No project pausing` | 不必做每日喚醒（裁決①） |
| 資料庫備份 | ✅ **Pro 自帶 `Daily backups` ＋7 天保留** | 不必自寫每日雲端匯出（裁決②，理由見威脅模型「資料庫誤刪／寫壞」那一列） |

### 三題已裁決（William 2026-07-28 授權 Claude 代決）

| # | 決定 | 理由 |
|---|---|---|
| 1 | **Cloudflare：用，免費方案，在 C7 指 DNS 之前就搬** | $0、DDoS 防護不計流量，而且**順便把 Render 的原始 IP 藏起來**（不然攻擊者可以繞過任何邊緣層直接打機器）。先指到 Render 之後再搬＝白做一次 DNS 切換與等待生效 |
| 2 | **Render：C6 用 Free，C7 真實資料上線前升 Starter（US$7/月）** | C6 是合成資料的測試場，睡眠與冷啟動無所謂——**而且 Free 的 512MB 記憶體正好是解析器與 DoS 考題最誠實的測試環境**。真實資料上線後「打開要等 60 秒」會直接毀掉使用體驗 |
| 3 | ~~**Supabase：先不升 Pro**~~ → **已升 Pro（William 2026-07-29）** | 見下方 |

### ⚠️ 第 3 題已經被實際行動取代（2026-07-29 更新，下面整段保留當歷史）

**William 在 C6 部署當天直接升了 Supabase Pro（US$25/月）。** 觸發條件比預期早到，
理由不是「有別人開始記帳」，而是他評估之後決定不要帶著這個風險走。**這一段的結論全部改寫：**

| 原本規劃 | 現在 |
|---|---|
| 每日喚醒（解自動暫停） | **不用做**——Pro 的 `No project pausing` 直接解掉 |
| 每日雲端匯出（當備份） | **不用做**——Pro 自帶 `Daily backups` ＋ 7 天保留，**由資料庫層做，比我們自己寫匯出安全**  |
| 匯出失敗要出聲 | 隨上面一起取消 |

而且原本那個「每日雲端匯出」的方案**本來就有問題**（2026-07-28 對抗查核抓到）：
它會把每個人的完整財務資料以**明文 JSON** 寫進 Supabase Storage，含完整 accountNo，
而 `db/supabase-schema.sql` 的 `revoke` 只涵蓋 `public.kv`、**不涵蓋 Storage**——
等於在剛築好的牆旁邊自己開一扇門。**幸好沒做。**

📌 **升 Pro 之後要顧的新東西**：**Spend Cap 一定要維持開啟**
（Organization → Billing → Cost Control）。Supabase 的歡迎信會鼓勵你關掉它以便「繼續擴張」——
**不要關**。開著＝超量時服務受限；關掉＝超量時直接扣錢。
在我們還沒有 per-user 容量配額之前（見「⑩ kv 配額」），關掉等於「有人猛塞資料就是刷你的卡」。

📌 **這也改變了「⑩ per-user 容量配額」的性質**：失敗模式從「Free 的 500MB 滿了→**所有人一起唯讀**」
變成「超過 Pro 的額度→**帳單變貴**（但 Spend Cap 會先擋下來）」。嚴重性降一級，
所以那一項**延到 C7 真實使用者上線前**再處理，不擋 C6。

---

**（以下為 2026-07-29 之前的原始判斷，保留當紀錄）**

**第 3 題的理由與觸發條件（這題最需要講清楚）**

Pro 是 US$25/月，是 Render 的 3.5 倍，換到的是「7 天 PITR 備份＋不會自動暫停」。現在不值得，因為：

- **你的真實資料在你的 Mac 上**（`data/store.db` ＋ 每日滾動備份保留 30 天）。雲端那份是**副本**。
  雲端整個消失，你從 Mac 重新匯入就好——這正是 C0 寫的「回復方案＝本機 store.db 從頭到尾不動」。
- 「一週無活動自動暫停」用每日活動就解掉，不必花錢。

⚠️ **但這個理由有一個明確的失效點，寫下來免得忘記**：

> **第一個「不是 William」的使用者真的開始記帳的那一刻，這個理由就不成立了**——
> 他的資料在雲端**沒有本機副本**，Free 方案的「無自動備份」就從「可接受的取捨」變成
> 「幫別人保管資料卻沒有備份」。**那一刻立刻升 Pro**，不要等出事。

配套（都可以做在程式裡，不必花錢）：
1. **每日喚醒＋每日雲端匯出**：排程每天打一次會查資料庫的端點（同時解掉自動暫停），並把每位使用者的資料匯出存檔。
   ⚠️ C5 之後**雲端匯出不含機密**，所以那份備份還原後要重輸 IB token 與 PDF 密碼各一次——這是刻意的。
2. 匯出失敗要**出聲**（比照本機每日備份的 `backupFailStreak`：靜默失敗的備份比沒有備份更危險）。

**（歷史紀錄到此結束。以下回到現況。）**

---

### 施工狀態

- 第一層：**全部完工** ✅ body parser 移到牆後／速率限制（登入按 IP、上傳解析按帳號）／解析器資源上限／slowloris 逾時
- 第二層：Cloudflare ⬜（C7 之前，William 操作）
- 第三層：Render Starter ⬜（C7 之前）／~~Supabase 每日喚醒＋匯出~~ ✅ **不用做了**（已升 Pro，裁決①②）

## 八、成本估算（月）

| 項目 | 方案 | 費用 |
|---|---|---|
| Render Web Service | 測試期 Free（會睡眠）→ 上線 Starter | US$0 → US$7 |
| Supabase（Auth＋Postgres） | **Pro**（8GB；`Daily backups` ＋7 天保留、不會自動暫停）——**2026-07-29 已升，裁決①**。⚠️ Spend Cap 維持開啟 | **US$25** |
| 網域 noteasy.com.tw | 已註冊（GoDaddy 續費另計） | — |
| **合計** | | **現在 US$25／月 → 上線後 US$32／月** |

## 九、裁決結果（William 2026-07-27 拍板，逐題選擇題確認）

| # | 問題 | 裁決 |
|---|---|---|
| ① | 雙模式同一份程式碼（LOCAL 預設不動） | ✅ 採納 |
| ② | 資料庫用 Supabase Postgres | ✅ 採納 |
| ③ | Render Singapore＋正式上線升 Starter（US$7/月） | ✅ 採納 |
| ④ | `/health` 給誰用 | **⚠️ 推翻建議**：`/health`＝機器健康檢查（業界慣例原樣、Render 預設不用改）；**健康領域頁改 `/wellness`**（William 選定，涵蓋運動/飲食/睡眠/心理）。原 `/healthz` 方案作廢。 |
| ⑤ | 雲端匯出檔不含機密欄位（本機備份維持完整） | ✅ 採納（William 確認過「不含機密仍可正常還原、只需重輸 PDF 密碼與 IB 憑證各一次」後拍板） |
| ⑥ | **HOSTED 一般資料讀寫一律用使用者 JWT client、service_role 只准邀請／admin——不可退讓條件** | ✅ 採納 |

---

*C0 由 Claude 起草＋**Codex 複審 r1 全數吸收**（3 高：C3/C4 誠實劃界、匯入攻擊面、service_role 繞 RLS；4 中：repo async 拆 C4a/C4b、解析器 DoS、Supabase Free 備份事實修正、機密投影逐端點考題；1 低：HOSTED 不落地＋pause 風險）（2026-07-27，William 出門授權自動化期間）；經 William 裁決＋Codex 複審後，C1 才動工。本檔為階段 C 唯一施工真相；AGENTS.md 路由的技術正本在各支 PR 落地時同步。*
