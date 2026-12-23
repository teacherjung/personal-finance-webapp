// @ts-check
// 現價是什麼時候寫進來的（`holdings.priceAt`）。IBKR 同步拿它跟報表那天比（lib/services/ib-sync.js）：比報表新就不讓報表蓋回去。
// 「更新報價」按鈕與編輯持股都走通用的存檔路由，在這裡蓋；開 App 自動抓的在 lib/services/market-data.js 蓋。

/**
 * 在 `updateItem`／`addItem` 的 beforeSave 裡呼叫（lib/routes/crud.js）：同步、只動記憶體裡這一筆。
 * 數字真的變了才蓋：編輯表單整份送出，改名字時 `price` 也會跟著送來，那不是一個新的股價。
 * @param {any} item 這次要寫的那一筆（就地改）
 * @param {any} [prev] 更新前的那一筆。新建時沒有；這次只送了現價（「更新報價」）也不要給：剛抓到的價跟原來一樣，也是新的
 */
export function stampPrice(item, prev) {
  if (Number(item?.price) > 0 && Number(prev?.price) !== Number(item.price)) item.priceAt = new Date().toISOString();
}
