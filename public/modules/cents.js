// @ts-check
// 錢的小數尾數。換算匯率、一筆一筆加、除以每月支出，最後幾位小數會跟著先後順序變；剛好在四捨五入或整數的邊上時，
// 差那一點點，同一筆現金就會一個地方寫 10 萬、另一個地方寫 11 萬，能撐 6 個月寫成 5 個月。
// 純函式、零依賴；放在前端這一側，是因為 `lib/` 讀得到 `public/`、反過來不行。

/** 記到分。加 0 是為了不留下 −0。 @param {number} n */
export const cents = n => Math.round(n * 100) / 100 + 0;

/** 把金額加起來：每一筆先記到分，每加一次再記一次，先加後加才會是同一個數字。 @param {number[]} values */
export const addUp = values => values.reduce((sum, value) => cents(sum + cents(value)), 0);

/** 這些錢，照每個月花這麼多，能撐幾個月。剛好整除的，除出來可能是 5.999999999999999，所以小數第九位以後的收掉。 @param {number} money @param {number} monthly 要大於 0 */
export const monthsOf = (money, monthly) => Math.round(money / monthly * 1e9) / 1e9;
