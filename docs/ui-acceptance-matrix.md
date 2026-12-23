# 全站 UI 驗收表

> 盤點基準：2026-09-03，`origin/main` 為 `de0c134`。正式頁面清單以 `public/app.js` 的 `ROUTES` 為準。
>
> 現行停止線：手機與 HOSTED 依本人指示暫停；下方手機要求保留為將來恢復後的驗收範圍，不是立即施工指令。推薦代選及工具代驗不冒稱本人實看。
>
> 本表刻意分開「已有畫面」、「已有驗證」與「William 已驗收」。自動考題可以證明結構、接線或響應式規則仍在，不能代替人對畫面是否舒服、清楚與好看的判斷。

## 狀態定義

| 狀態 | 意義 |
|---|---|
| 已驗收 | William 已確認目前設計可保留，且有相稱的自動或瀏覽器驗證。 |
| 有基礎 | 已有實作與部分驗證，但尚未完成本表要求的整頁驗收。 |
| 待整理 | 功能存在，但尚未完成該階段的集中 UI 整理。 |
| 待決定 | 需要 William 決定產品方向或是否需要這項能力。 |
| 已退回 | 現行設計已被 William 明確否決；即使程式與考題存在，也不能算完成。 |
| 不適用 | 該頁沒有這項使用情境；需在備註說明理由。 |

## 全站驗收門檻

一頁只有在下列適用項目都完成後，才可在「目前結論」標成「已驗收」。

| 面向 | 驗收方式 |
|---|---|
| 視覺語言 | 背景維持暖米色；理財中心錢幣橘用於邊線、底線、排序、focus 與選取文字；綠色只用於主要動作與正向財務語意。 |
| 元件一致性 | 按鈕有圓角；卡片邊線、陰影、間距與標題層級一致；圖示與文字不擠壓、不重疊。 |
| 桌機 | 以 1280×900 實際操作主要流程；內容不被截斷，表格、圖表與動作列保持清楚。 |
| 手機 | 以 390×844 實際操作主要流程；頁面本身沒有水平溢出，需要寬度的表格只在自己的容器內捲動。 |
| 狀態 | 載入、首次空白、篩選後空白、錯誤、成功與必要引導各自可辨識；錯誤可重試，成功不被晚到的舊畫面覆蓋。 |
| 鍵盤 | Tab 順序合理、focus 清楚；按鈕與連結可用 Enter／Space 操作；彈窗可關閉且焦點不迷失。自動化未能操作的原生選單內部另列未驗；DOM／腳本結果與程式觸發的事件，不能用來宣稱原生鍵盤流程已驗。 |
| 列印 | 只有確定有列印需求的頁面才驗；A4 不重疊、不截字，畫面按鈕不進列印內容。沒有需求時標「待決定」或「不適用」，不可假裝全站都完成。 |
| 回歸 | 正式路由逐頁重新載入，瀏覽器 console error 為 0；既有操作入口、數字格式與資料口徑不因外觀調整而改變。 |

## UI 主線階段

本表的 UI4–UI7 是後續重新拆分的驗收主線；`prototype/forest-ui-lab/ART-DIRECTION.md` 的 UI0–UI6 是較早的原型施工分段，兩套編號不可互換。

| 階段 | 判定 | 依據與未完成事項 |
|---|---|---|
| UI4 個股研究工作面 | 有基礎，未收官 | 個股研究、SEC 基本面與共用工作頁籤已上線；`docs/stock-research-page-plan.md` 仍將 F6 端到端收官列為未完成。 |
| UI5 其餘管理頁面逐頁整理 | 部分完成 | 資產配置、銀行帳戶、卡片、保險、訂閱與證券交易已有集中整理；設定頁沒有對應的 UI5 收官紀錄，訂閱同日續費的現行設計已退回。 |
| UI6 空白、錯誤、成功與引導狀態 | 部分完成 | 銀行帳戶、卡片、保險、訂閱與證券交易已有專項狀態考題；其他頁面只有零散空白或錯誤退路，尚未完成同一把尺的逐頁驗收。 |
| UI7 手機、鍵盤、列印與全站收尾 | 未收官 | 多頁已有手機規則、全站已有 focus 樣式，投資組合與訂閱已有列印報表。[#648 部分代驗](https://github.com/teacherjung/personal-finance-webapp/pull/648#issuecomment-6096109637)驗了導覽及信用卡上傳、訂閱新增彈窗；[#694 本人驗收](https://github.com/teacherjung/personal-finance-webapp/pull/694#issuecomment-6221756272)只涵蓋該支關窗焦點回復。歷史 IAB 短樣本見[原有限證據](engineering-stage-evidence.md#原7有限桌機與原生操作)，後續 IAB／Chrome 各有指定選單、五組 Tab、路由與個股頁籤的[有限樣本](engineering-stage-evidence.md#原7後續兩產品有限樣本)。受測來源與條件不同，不能當跨引擎或完整跨瀏覽器通過；其餘原生選單、動態狀態、完整主要流程及列印範圍仍待核。手機與 HOSTED 停線，UI7 不提升為已驗收。 |

## 逐頁驗收矩陣

「證據」只表示目前已有可查材料，不表示視覺已由 William 驗收。

| 頁面 | 路由 | 主畫面 | UI6 狀態 | 手機 | 鍵盤 | 列印 | 目前結論 | 下一個驗收點 |
|---|---|---|---|---|---|---|---|---|
| 總覽 | `#dashboard` | 有基礎 | 有零資料與局部載入失敗退路，未做全狀態專項 | 有共用響應式規則，待實機複驗 | 待全站驗收 | 待決定 | 有基礎 | 重跑桌機／手機整頁截圖，確認動態訊息舞台、KPI、兩張圖與提醒牆層級。 |
| 銀行收支 | `#cashflow` | 有基礎 | [#700](https://github.com/teacherjung/personal-finance-webapp/pull/700)處理同次進頁舊列表與四態唯讀重試；固定版[歷史反例](engineering-stage-evidence.md#原6後續與原24仍未修的反例)保留，不作現行未修斷言；單筆刪除由[#704](https://github.com/teacherjung/personal-finance-webapp/pull/704)依[計畫](cashflow-delete-recovery-plan.md)補兩態提示與同id防重；批次刪除由[#706](https://github.com/teacherjung/personal-finance-webapp/pull/706)依[計畫](cashflow-batch-delete-recovery-plan.md)接續兩域恢復，外部寫入及完整狀態組仍待核 | 有專項窄畫面規則，待實機複驗 | 重試回焦由[#703](https://github.com/teacherjung/personal-finance-webapp/pull/703)專項處理，依[計畫](cashflow-retry-focus-plan.md)區分原生／真DOM及合併後本人驗收；其餘完整鍵盤與跨瀏覽器仍未結清 | 待決定 | 有基礎 | 驗收頁首、月份／明細篩選與表格；「日常帳本」方向尚未定案，不納入施工。 |
| 信用卡費 | `#transactions` | 有基礎 | 有空白引導；載入、錯誤與成功尚未形成專項狀態組 | 有寬／窄桌機與長金額規則，待手機實測 | 待全站驗收 | 待決定 | 有基礎 | 與銀行收支用同一把尺驗收頁首、月份區與明細表。 |
| 資產配置 | `#assets` | 有基礎 | 有空配置與無資產引導；讀取失敗僅有全站通用退路，未做完整專項 | 有桌機雙欄、中間寬度與手機單欄規則 | 待全站驗收 | 待決定 | 有基礎 | 驗收摘要、實際配置 vs 目標、帳戶明細及所有彈窗。 |
| 銀行帳戶 | `#bank` | 有基礎 | 載入、成功、錯誤、空白、重試與兩種入口已有專項 | 有專項單欄與操作排列規則 | 待全站驗收 | 待決定 | 有基礎 | 做目前版本的桌機／手機視覺複驗，確認長名稱、末四碼與多幣別。 |
| 投資組合 | `#ib` | 有基礎 | 有持股空白引導，其他狀態未形成完整專項 | 有表格內捲動與部分手機規則，待整頁實測 | 待全站驗收 | 已有 A4 報表，待複驗 | 有基礎 | 驗收摘要、持股表、曝險、研究入口、各種彈窗與列印。 |
| 證券交易 | `#securities` | 有基礎 | 載入、成功、錯誤、首次空白、篩選空白與重試已有專項 | 有專項單欄與表格內捲動規則 | 待全站驗收 | 待決定 | 有基礎 | 做目前版本的桌機／手機主要流程複驗。 |
| 訂閱追蹤 | `#subscriptions` | 有基礎 | 載入、成功、錯誤、空白、重試與歷史退路已有專項 | 有桌機、平板與手機規則 | 標記鈕回焦由 [#699](https://github.com/teacherjung/personal-finance-webapp/pull/699) 專項處理；原生Enter後焦點BODY為固定版 `6186384` 的[歷史反例](engineering-stage-evidence.md#原6後續與原24仍未修的反例)；刪除與晚回覆處理由 [#709](https://github.com/teacherjung/personal-finance-webapp/pull/709) 合併，已有 [Grok 通過](https://github.com/teacherjung/personal-finance-webapp/pull/709#issuecomment-6254740255)及[工具代驗](https://github.com/teacherjung/personal-finance-webapp/pull/709#issuecomment-6254839462)；三欄保存由 [#713](https://github.com/teacherjung/personal-finance-webapp/pull/713#issuecomment-6260906024) 合併並專項代驗。全表單儲存、記帳與其餘鍵盤仍未結清 | 已有 A4 報表，但受時間線重設計影響 | 有基礎；同日時間線已退回 | 先做新的同日續費 mockup，William 選定後再替換；不可繼續擴充 #542 的群組卡方向。 |
| 卡片追蹤 | `#cards` | 有基礎 | 載入、成功、錯誤、兩種空白入口與重試已有專項 | 有雙欄轉單欄規則 | 待全站驗收 | 待決定 | 有基礎 | 做目前版本的桌機／手機視覺複驗，涵蓋長卡名、到期與隱私提示。 |
| 保險追蹤 | `#insurance` | 有基礎 | 載入、成功、錯誤、空白引導與重試已有專項 | 有雙欄、單欄與摘要重排規則 | 待全站驗收 | 待決定 | 有基礎 | 做目前版本的桌機／手機視覺複驗，涵蓋長保障文字與續期提示。 |
| 設定 | `#settings` | 待整理 | 各功能有自己的空白與提示，沒有整頁狀態盤點 | 主要依賴共用表單規則，待完整實測 | 待全站驗收 | 待決定 | 待整理 | 先整理資訊架構與區塊優先序，再決定是否拆頁或保留單頁。 |
| 使用說明書 | `#manual` | 有基礎 | 不讀帳本，沒有載入、錯誤、空白狀態；「帶我去…」等不到那一頁的資料時會說一聲 | 只疊成一欄，未另外設計（C32） | 翻頁、拉桿、照亮後的焦點與 Esc 有考題，待全站驗收 | 待決定 | 有基礎 | 每加一則就看一次：圖上的標籤、「帶我去…」指的地方。 |
| 個股研究 | `#stock`（需帶 `symbol`） | 有基礎 | 有研究、指標、估值、交易等局部空白狀態，待端到端收官 | 共用頁籤可收合，頁面有專項窄畫面規則 | 頁籤已有連結語意與 focus；兩產品指定六頁籤的原生啟動、重載與返回見[有限樣本](engineering-stage-evidence.md#原7後續兩產品有限樣本)，完整焦點回復及表單流程待驗 | 待決定 | 有基礎 | F6 保留空研究、長文字、表單、完整焦點回復及端到端缺口；已有指定代號六頁籤／重載／返回的有限證據，外部即時資料未驗成，手機停線。 |

## 現有證據索引

固定版桌機、原生操作、歷史反例與私有摘要雜湊集中於[工程階段證據盤點](engineering-stage-evidence.md)，各次來源與限制分列；不提高各頁驗收狀態。五組表單只驗指定選單、Tab 循環及 Escape 回入口，沒有提交；#713 的保存寫入是另份專項證據。

| 範圍 | UI 主線已合併紀錄 | 直接考題或程式落點 |
|---|---|---|
| 共用外殼與色票 | #372、#386、#416 | `test/sidebar-background-ui.test.js`、`test/forest-palette-ui.test.js`、`public/styles.css` |
| 總覽 | #375、#389、#390 | `test/dashboard-forest.test.js` |
| 銀行收支 | #377、#394、#469 | `test/cashflow-forest-ui.test.js` |
| 信用卡費 | #378、#508 | `test/transactions-forest-ui.test.js` |
| 資產配置 | #421 | `test/assets-page-ui.test.js` |
| 銀行帳戶 | #424、#429、#454、#779 | `test/bank-accounts-forest-ui.test.js`、`test/bank-accounts-states-ui.test.js`、`test/bank-accounts-asof-ui.test.js`、`test/manual-balance-date.test.js` |
| 投資組合 | #383 | `test/portfolio-forest-ui.test.js`、`public/modules/portfolio-report.js` |
| 證券交易 | #428、#434 | `test/securities-forest-ui.test.js`、`test/securities-states-ui.test.js` |
| 訂閱追蹤 | #427、#432、#542 | `test/subscriptions-forest-ui.test.js`、`test/subscriptions-states-ui.test.js`、`test/subscription-timeline-ui.test.js`、`public/modules/subscriptions-report.js` |
| 卡片追蹤 | #425、#430 | `test/cards-forest-ui.test.js`、`test/cards-states-ui.test.js` |
| 保險追蹤 | #426、#431 | `test/insurance-forest-ui.test.js`、`test/insurance-states-ui.test.js` |
| 設定 | 尚無集中 UI5 PR | `public/modules/settings.js`、`public/styles.css` |
| 使用說明書 | 新頁（2026-12） | `test/manual.test.js`、`test/manual-ui.test.js` |
| 個股研究 | #341、#400、#415 | `test/stock-research-forest-ui.test.js`、`test/workspace-tabs.test.js`、`public/workspace-tabs.css` |

## 待決策與停止線

1. **訂閱同日續費**：#542 已合併進 `main`，但 William 於 2026-09-03 明確退回這個設計。下一步只能先做替代 mockup；未選定前不改正式頁面，也不把 #542 的考題當成產品驗收。
2. **銀行收支的日常帳本**：仍在考慮中。收入、支出與淨現金流的月儀表預計放總覽、本月支出暫緩，這些都尚未形成可施工規格。
3. **列印範圍**：投資組合與訂閱已有報表，其餘頁面是否需要列印尚未裁決。UI7 不可用「已有共用列印外殼」冒充全站列印完成。
4. **設定頁資訊架構**：需要先決定保留單頁、分段導覽或拆成多頁；在此之前可做內容盤點，不直接改版。

## 建議優先順序

1. 訂閱時間線先回到 mockup 階段，選定替代方案後再動正式頁面。
2. 桌機逐頁依尚缺的主要流程與狀態補驗；已有固定版樣本先核適用來源，不重複當成未驗。390×844 手機範圍保留，依本人停線暫不執行。
3. 完成設定頁的 UI5 資訊架構整理。
4. 依缺口補完總覽、銀行收支、信用卡費、資產配置、投資組合與個股研究的 UI6 狀態。
5. 依 UI7 有限證據補尚缺的桌機鍵盤與主要流程；手機待本人恢復，列印適用頁面仍須定案。

## 更新方式

- UI 實作合併不等於自動改成「已驗收」；需同時留下驗證證據與 William 對目前畫面的確認。
- 現行設計被退回時，直接標「已退回」，不要因已有大量程式或考題而保留完成標記。
- 新增正式路由時，需在本表增加一列；移除路由時一併移除，不保留幽靈頁面。
- 本表是進度視圖，不取代 `AGENTS.md` 路由的 UI 慣例、領域契約或 PR 協作規則。
