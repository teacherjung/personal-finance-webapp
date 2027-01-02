// @ts-check
// 金額怎麼加、怎麼減、怎麼除、怎麼跟上限與月數比。電腦算小數會留下尾數，而且跟著先後順序變；剛好在四捨五入、上限或整數的邊上時，差那一點點，
// 同一筆現金就會一個地方寫 10 萬、另一個地方寫 11 萬，剛好 5% 說成超過 5%，能撐 6 個月寫成 5 個月。
// 所以每一筆先取六位小數，當成「幾個百萬分之一元」的整數去算，最後才換回元。整數用 BigInt：一般的數字位數不夠，金額大的時候尾數會回來。
// 存進帳本、交給畫面的還是一般的數字：大約 85 億元以上裝不下第六位小數，那麼大的金額，差百萬分之一元就比不出來了。
// 純函式、零依賴；放在前端這一側，是因為 `lib/` 讀得到 `public/`、反過來不行。

/** 照印出來的十進位，拆成整數與小數有幾位（12.5 → 125、1）。不拿電腦裡存的值：5.1 存的是 5.0999…，剛好 5.1% 會被當成超過。 @param {number} n @returns {[bigint, bigint]} */
function digits(n) {
  const [shown, power = '0'] = String(n).split('e'), [whole, tail = ''] = shown.split('.'), places = tail.length - Number(power);
  return places < 0 ? [BigInt(whole + tail) * 10n ** BigInt(-places), 0n] : [BigInt(whole + tail), BigInt(places)];
}

/** 整數相除，四捨五入；剛好一半的往遠離零的那邊，多半分跟少半分才會差一樣多。 @param {bigint} top @param {bigint} bottom 要大於 0 @returns {bigint} */
const divide = (top, bottom) => top < 0n ? -divide(-top, bottom) : (top + bottom / 2n) / bottom;

/** 取到第六位：是幾個百萬分之一元。 @param {[bigint, bigint]} each */
const millionths = ([all, places]) => divide(all * 1000000n, 10n ** places);

/** 這筆錢是幾個百萬分之一元。 @param {number} n */
const units = n => millionths(digits(n));

/** 幾項加起來，每一項是幾個數字相乘，一位都不捨；回整數，與小數有幾位。 @param {number[][]} terms @returns {[bigint, bigint]} */
function exact(terms) {
  const parts = terms.map(term => term.map(digits).reduce(([a, p], [b, q]) => [a * b, p + q])), most = parts.reduce((max, [, places]) => places > max ? places : max, 0n);
  return [parts.reduce((sum, [all, places]) => sum + all * 10n ** (most - places), 0n), most];
}

/** 帳本裡可能有壞掉的數字（NaN、無限大），換不成整數，硬換會讓整頁讀不到：碰到了就照一般的算，壞掉的結果照舊往外傳。 @param {number[]} numbers */
const sound = (...numbers) => numbers.every(Number.isFinite);
const plain = (/** @type {number[][]} */ terms) => terms.reduce((sum, term) => sum + term.reduce((a, b) => a * b), 0);

/** 把金額加起來：每一筆先取六位再加，先加後加都是同一個數字。要加的一次給齊：加好一筆換回一般的數字、再拿去加下一筆，合計很大時會丟掉尾數。 @param {number[]} values */
export const addUp = values => sound(...values) ? Number(`${values.reduce((sum, value) => sum + units(value), 0n)}e-6`) : values.reduce((sum, value) => sum + value, 0);

/** 一筆金額取六位小數。美元記到分、匯率四位小數，乘起來剛好六位，金額不變；匯率或股數的小數更多的，差不到百萬分之一元。
 * 不取到分：每一筆都差不到半分，加起來跟以前存的紀錄可能差一分，沒動過也寫成有變動；剛好等於上限的也可能說成超過。 @param {number} n */
export const tidy = n => addUp([n]);

/** 幾項加起來，每一項是幾個數字相乘，中途一位都不捨，最後才取六位小數。外幣要先加減再換成台幣時用：先各自取六位的話，差的那一點會被匯率放大。 @param {number[][]} terms */
export const amountOf = terms => sound(...terms.flat()) ? Number(`${millionths(exact(terms))}e-6`) : plain(terms);

/** 兩串相除，分子、分母的寫法跟 amountOf() 一樣；回最接近的那個數字，拿去跟門檻比，大於、等於、小於都不會說錯。
 * 直接除的話，剛好 1.1 倍的可能變成 1.0999999999999999，差一點點不到的又可能變成剛好 1.1。
 * 所以答案落在打得出來的數字（15 位以內，門檻都是這一種）上時，再用整數核對一次：不是剛好的，往它該在的那一邊讓開一格。 @param {number[][]} top @param {number[][]} bottom */
export function fraction(top, bottom) {
  if (!sound(...top.flat(), ...bottom.flat())) return plain(top) / plain(bottom);
  const [a, p] = exact(top), [b, q] = exact(bottom), sign = b < 0n ? -1n : 1n, over = sign * a * 10n ** q, under = sign * b * 10n ** p;
  if (!under) return Number(over) / 0;   // 整數除以 0 會讓整頁讀不到；照一般的算，是無限大
  const shift = String(under).length + 40, near = Number(`${over * 10n ** BigInt(shift) / under}e-${shift}`);   // 多除 40 位，換回一般的數字時才會是最接近的那一個
  if (!Number.isFinite(near) || Number(near.toPrecision(15)) !== near) return near;   // 大到一般的數字裝不下的是無限大，換不成整數
  const [all, places] = digits(near), off = over * 10n ** places - all * under;   // 大於 0＝真正的答案比 near 大
  return off ? near + (off > 0n ? 1 : -1) * Math.abs(near) * Number.EPSILON : near;
}

/** 兩個日子的淨資產差多少：先相減，再取到分。以前存的紀錄帶著算出來的尾數，差不到半分的不是變動，不可以寫「+0.0 萬」。 @param {number} now @param {number} was */
export const changeOf = (now, was) => sound(now, was) ? Number(`${divide(units(now) - units(was), 10000n)}e-2`) : now - was;

/** `part` 有沒有超過 `whole` 的 `pct`%；剛好等於不算，多一分就算。不先除成百分比：剛好 5% 的，除出來可能是 5.000000000000001%。 @param {number} part @param {number} whole 要大於 0 @param {number} pct */
export function overPct(part, whole, pct) {
  if (!sound(part, whole, pct)) return part / whole * 100 > pct;
  const [all, places] = digits(pct);
  return units(part) * 100n * 10n ** places > units(whole) * all;
}

/** 這些錢，照每個月花這麼多，最多夠付幾個月，到小數第九位；滿幾個月、有沒有到目標，都拿這個數字去比。
 * 夠不夠，比的是「這幾個月總共要多少錢」跟手上的錢，兩邊都取六位小數：直接除的話，剛好 6 個月的會變成 5.999999999999999，四捨五入又會把還差一點點的補成滿 6 個月。
 * 比總共的錢，是因為每月平均可能除不盡：三個月花 10 萬，手上 20 萬就是 6 個月。手上沒有錢就是 0 個月。 @param {number} money @param {number} monthly */
export function monthsOf(money, monthly) {
  if (!sound(money, monthly) || !(monthly > 0 && money > 0)) return money / monthly;
  const [all, places] = digits(monthly), whole = 10n ** (places + 9n), have = units(money) * whole, half = whole / 2n - 1n, part = have / 1000000n;
  // 最大的 m，讓 divide(m × 每月, 10⁹) 不超過手上的錢；四捨五入後還等於手上的錢的，也算夠。
  // 這樣多放寬了半個百萬分之一元：手上只有一點點、每月也只花一點點時，它抵得上好幾個月，所以最多放寬手上的錢的百萬分之一
  return Number(`${(have + (part < half ? part : half)) / (all * 1000000n)}e-9`);
}
