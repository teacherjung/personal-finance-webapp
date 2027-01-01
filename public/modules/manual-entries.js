// @ts-check
// 使用說明書的內容：一則＝一個被問過的問題，一步講一件事。要加一則，在 ENTRIES 加一個物件就好，畫面在 manual.js。
// 純字串、零 DOM。範例圖的儀表、超過上限的那行小字，直接叫總覽在用的函式（gauge、leverageNote）；
// 卡片其他的字、「持續追蹤」那幾條、設定與跳窗那兩格、記錯的月份那張清單、銀行收支的頁首是照抄的，那幾處改了樣子要回來改。
// 引用畫面上的字用「」：考題會去程式裡找那幾個字（test/manual.test.js），別處也有同樣的字時，改了名字它看不出來。
// 所以叫他去按、去看的那幾樣，要再加進 test/manual-ui.test.js 的清單：會打開那一頁，看是不是真的在那裡。
// 寫法：一句一件事、三十個字上下；有例外就寫出來，不要讓人放心得太早（例如哪一種股票的股價不會自己更新）。

import { gauge } from './overview-cards.js';
import { leverageNote } from './dashboard-forest.js';
import { LOAN_LATER } from './ib-leverage.js';
import { ASSET_CLASSES, FILL_BAD, FILL_GOOD, SPEND_REST } from './theme.js';

/** @typedef {{ icon: (name: string, size?: number) => string }} Deps */
/** 可以拉的那一條。 @typedef {{ label: string, min: number, max: number, step: number, start: number, unit: (v: number) => string }} Pull */
/** 「帶我去…」：按鈕上的字、開哪一頁（lastMonth＝打開上個月，他在那一頁留著的篩選也放掉：要他找某一筆的時候用）、指哪一個東西（選擇器）、指到時說什麼。照亮的時候那個東西按不到，要他按的話，要說先關掉說明。 @typedef {{ label: string, page: string, lastMonth?: boolean, spot: string, say: string }} Go */
/** @typedef {{ title: string, say: (v: number) => string[], show: (v: number, deps: Deps) => string, pull?: Pull, go?: Go }} Step */
/** @typedef {{ id: string, page: string, icon: string, ask: string, steps: Step[] }} Entry */

const STOCK = /** @type {string} */ (ASSET_CLASSES.find(([name]) => name === '股票')?.[1]);
/** 範例的自己的錢，萬。 */
const OWN = 100;
/** 範例的上限：沒改過設定的人就是這個數字。 */
export const SAMPLE_CAP = 1.3;
const wan = (/** @type {number} */ n) => `${Number(n.toFixed(1))} 萬`;
const times = (/** @type {number} */ n) => n.toFixed(2);

/** 「以前記錯的月份」那一則從頭到尾是同一個例子，萬：11/27 早上先記下的、當天後來又多的、12 月現在的。 */
const FIRST = 70, MORE = 7, NOW = 87;

/** 「支出比收入多」那一則從頭到尾是同一個例子，萬：薪水每個月 5 日進來；12 月的支出裡有一筆整修房子；1 月的房租月初就付，到月底一共花多少。 */
const PAY = 10, DEC = 17, HOUSE = 8, RENT = 2.7, JAN = 10.7;
/** 1 月第幾天，已經花了多少：房租之後，一天比一天多。 @param {number} day */
const spentBy = (day) => Number((day <= 3 ? RENT : RENT + (JAN - RENT) * (day - 3) / 28).toFixed(1));

/**
 * 一條長條：一段一段接起來，寬度照 scale 萬算。不到 7% 的那一段放不下字，就不寫：只看得到半個字，比沒有字還難懂。數字在底下那一行，滑鼠移過去也看得到。
 * @param {string} name @param {[string, number, string][]} parts [名字, 萬, 顏色] @param {number} scale
 */
const strip = (name, parts, scale) => {
  const pieces = parts.filter(([, value]) => value > 0).map(([label, value, color], i) => {
    const share = value / scale, words = share < .07 ? '' : `<b>${label}</b><em>${wan(value)}</em>`;
    return `<i title="${label} ${wan(value)}" style="width:calc(${(share * 100).toFixed(2)}%${i ? ' + 2px' : ''});background:${color}">${words}</i>`;
  });
  return `<div class="mn-strip"><span>${name}</span><div>${pieces.join('')}</div></div>`;
};

/** 借多少、買多少股票：上面是錢從哪來，下面是買到多少股票。 @param {number} own @param {number} loan @param {string} sum 底下那行算式 */
const money = (own, loan, sum) => `<div class="mn-strips">${strip('錢', [['自己的', own, FILL_GOOD], ['借的', loan, FILL_BAD]], 150)}${strip('股票', [['買到的股票', own + loan, STOCK]], 150)}</div><p class="mn-sum">${sum}</p>`;

/** 圖上的標籤：把圖裡的一小塊框起來，拉一條線出來，寫它是什麼。藍＝說明，紅＝提醒，灰＝沒事。 @typedef {['blue'|'red'|'gray', string]} Note */
/** @param {string} part 要框的那一塊（HTML） @param {Note} [note] 沒給就不框 */
const point = (part, note) => note ? `<span class="mn-part ${note[0]}">${part}<strong>${note[1]}</strong></span>` : part;

/**
 * 總覽「融資槓桿」那一格的樣子。超過上限時的小字跟總覽用同一個函式。
 * @param {number} lev @param {number} cap @param {Deps} deps @param {{ big?: Note, line?: Note, cap?: Note }} notes 標在哪裡：大數字、下面的小字、儀表右邊的上限
 */
const tile = (lev, cap, { icon }, notes) => {
  const over = lev > cap, tone = over ? ' neg' : '';
  return `<div class="ov-card mn-tile"><div><h4 class="ov-h">${icon('seesaw', 21)}融資槓桿</h4><p class="ov-v mid${tone}">${point(`${times(lev)}×`, notes.big)}</p><p class="ov-sub${tone}">${point(over ? leverageNote([sampleReminder(lev, cap)], 0) : '借款是 12/17 同步的', notes.line)}</p></div><div class="mn-gauge">${gauge(lev, cap)}${point('', notes.cap)}</div></div>`;
};

/** 「持續追蹤」清單裡的那一條；字跟後端 lib/derive.js 產生的一樣，由考題對照。 @param {number} lev @param {number} cap */
export const sampleReminder = (lev, cap) => ({ key: 'ib-leverage', level: lev > cap ? 'warn' : 'info', title: `IB 融資槓桿 ${times(lev)}x（${lev > cap ? `超過上限 ${cap}x，停借新錢` : `借款 ${Math.round((lev - 1) * OWN * 10000).toLocaleString('en-US')} 元`}）` });

/** 「持續追蹤」清單裡，講 12 月多花的那一條；字跟後端 lib/derive.js 產生的一樣，由考題對照。 */
export const SAMPLE_OVERSPEND = { level: 'warn', title: `12 月支出比收入多 ${((DEC - PAY) * 10000).toLocaleString('en-US')} 元`, detail: '看看錢花在哪。整修房子這種支出，標成「一次性」就不算進來。' };

/** 一個月的收支，和提醒講不講這個月。「過完了」「第 3 天」是圖自己寫的，不是畫面上的標籤：類別把 mn-day 放最前面，找照抄的標籤時才分得開。 @param {string} name @param {string} tag 過到哪了 @param {number} income @param {number} expense @param {boolean} told @param {string} why */
const monthCard = (name, tag, income, expense, told, why) => `<figure><div class="ov-card mn-source"><h4>${name} <span class="mn-day tag">${tag}</span></h4><p>${expense > income ? '多花' : '還剩'} <b class="${expense > income ? 'neg' : 'pos'}">${wan(Math.abs(income - expense))}</b></p><small>${income ? `收入 ${wan(income)}` : '薪水還沒進來'}，支出 ${wan(expense)}</small></div><figcaption><b class="${told ? 'yes">✓' : 'no">×'}</b>${why}</figcaption></figure>`;

/** @type {Entry[]} */
export const ENTRIES = [
  {
    id: 'leverage-card', page: '總覽', icon: 'dashboard', ask: '「融資槓桿」這一格怎麼看？',
    steps: [
      {
        title: '這一格告訴你三件事',
        show: (_, deps) => `<div class="mn-marked big">${tile(1.27, SAMPLE_CAP, deps, { big: ['blue', '現在幾倍'], line: ['blue', '借款是哪天更新的'], cap: ['blue', '上限：你自己訂的'] })}</div>`,
        say: () => [`指針越靠右，離上限 ${times(SAMPLE_CAP)} 越近。`, '最左邊的 1.00 是一毛都沒借，那時會寫「無融資」。', '點總覽的這一格，還能試算股價跌了會變幾倍。'],
        go: { label: '帶我去看那一格', page: 'dashboard', spot: '.ov-hit:has([data-ov="leverage"])', say: '就是這一格。先按「知道了」，再點它，就能試算股價跌了會變幾倍。' },
      },
      {
        title: '幾倍：股票是自己的錢的幾倍',
        pull: { label: '拉拉看：借多少', min: 0, max: 50, step: 1, start: 27, unit: v => `${v} 萬` },
        show: v => money(OWN, v, `股票 ${OWN + v} 萬 ÷ 自己的 ${OWN} 萬 ＝ <b>${times((OWN + v) / OWN)} 倍</b>`),
        say: v => [v ? `自己的錢 ${OWN} 萬，再借 ${v} 萬，買到 ${OWN + v} 萬的股票。` : '一毛都沒借，就是 1 倍。', '借越多，倍數越高，賺賠都會變大。', '只算 IBKR 帳戶：別家的股票、銀行存款、房貸都不算。'],
      },
    ],
  },
  {
    id: 'leverage-limit', page: '總覽', icon: 'dashboard', ask: '「上限」是什麼？什麼時候會提醒我？',
    steps: [
      {
        title: '「上限」是你自己訂的警戒線',
        pull: { label: '拉拉看：上限訂多少', min: 1, max: 1.7, step: 0.05, start: SAMPLE_CAP, unit: v => `${times(v)} 倍` },
        show: (v, deps) => `<div class="mn-marked">${tile(1.07, v, deps, { cap: ['blue', v === SAMPLE_CAP ? '上限：你自己訂的' : `上限改成 ${times(v)}`], ...(1.07 > v && { line: ['red', '這行變成紅字'] }) })}</div>`,
        say: v => [v > 1 ? `上限 ${times(v)} 倍：自己的錢每 ${OWN} 萬，最多借 ${Math.round((v - 1) * OWN)} 萬。` : '上限 1 倍：一毛都不借。',
          1.07 > v ? '現在 1.07 倍，超過了：這一格變紅，也會提醒你。' : '現在 1.07 倍。把上限往左拉到 1.05，會變紅。', `沒改過的話，上限是 ${times(SAMPLE_CAP)} 倍。`],
      },
      {
        title: '超過上限，總覽會出現兩個提醒',
        pull: { label: '拉拉看：現在幾倍', min: 1.1, max: 1.5, step: 0.01, start: 1.35, unit: v => `${times(v)} 倍` },
        show: (v, deps) => {
          const over = v > SAMPLE_CAP, row = sampleReminder(v, SAMPLE_CAP);
          return `<div class="mn-two mn-marked">${tile(v, SAMPLE_CAP, deps, { line: over ? ['red', '提醒 1：這行變成紅字'] : ['gray', '沒超過：這行不變紅'] })}
            <div class="ov-card mn-list"><h4 class="ov-h">${deps.icon('notice', 20)}持續追蹤</h4><p>${point(`<span class="rb-pill ${row.level}">${over ? '要注意' : '參考'}</span><b>${row.title}</b>`, over ? ['red', '提醒 2：清單上標著「要注意」'] : ['gray', '沒超過：只是「參考」'])}</p></div></div>`;
        },
        say: v => v > SAMPLE_CAP ? ['只要有借錢，不管上限訂多低，超過就會提醒。', '清單在「小森森提醒」那張卡：按「持續追蹤」就會打開。', '這是在提醒你，網頁不會動到你的錢。']
          : v === SAMPLE_CAP ? ['剛好等於上限，不算超過。', `畫面只寫兩位小數：寫 ${times(SAMPLE_CAP)} 卻變紅，是多了一點點。`, '再往右拉一格看看。'] : ['還沒超過，兩邊都不會變紅。', `再往右拉，過了 ${times(SAMPLE_CAP)} 看看。`],
        go: { label: '帶我去看小森森', page: 'dashboard', spot: '.ov-guide', say: '清單在這張卡：先按「知道了」，再按「持續追蹤」。沒看到「持續追蹤」，就是現在沒有要追蹤的。' },
      },
      {
        title: '想改上限，到「設定」改',
        show: (_, { icon }) => `<div class="mn-two">
            <figure><div class="ov-card mn-field"><h4>投資原則</h4><div><span>融資槓桿上限</span><b>1.3</b></div><i class="btn" aria-hidden="true">儲存投資原則</i></div><figcaption><b class="yes">✓</b>設定頁：真的會改</figcaption></figure>
            <figure><div class="ov-card mn-field"><h4>融資槓桿</h4><div class="try"><span>自訂上限 ${icon('pencil', 15)}</span><b>1.30×</b></div></div><figcaption><b class="no">×</b>總覽跳出來的視窗：只是試算</figcaption></figure></div>`,
        say: () => ['在「設定」的「投資原則」裡改，要按「儲存投資原則」才算數。', '點總覽的「融資槓桿」會跳出視窗，那裡的鉛筆只是試算，不會存。'],
        go: { label: '帶我去設定改', page: 'settings', spot: 'div:has(> #levCapPct)', say: '在這一格改。改完，按這張卡右下角的「儲存投資原則」。' },
      },
    ],
  },
  {
    id: 'leverage-price', page: '總覽', icon: 'dashboard', ask: '股價跌了，融資槓桿為什麼也會變？',
    steps: [
      {
        title: '股票會縮水，借的錢不會',
        pull: { label: '拉拉看：股價跌多少', min: 0, max: 30, step: 5, start: 0, unit: v => `${v}%` },
        show: v => {
          const stock = 127 * (1 - v / 100), own = stock - 27, lev = stock / own;
          return `<div class="mn-strips">${strip('股票', [[v ? '現在值（原本 127 萬）' : '現在值', stock, STOCK]], 130)}${strip('拆開看', [[v ? '自己的（原本 100 萬）' : '自己的', own, FILL_GOOD], [v ? '借的（沒變）' : '借的', 27, FILL_BAD]], 130)}</div>
            <p class="mn-sum">股票 ${wan(stock)} ÷ 自己的 ${wan(own)} ＝ <b class="${lev > SAMPLE_CAP ? 'neg' : ''}">${times(lev)} 倍</b>${lev > SAMPLE_CAP ? '<small>超過 1.30 了</small>' : ''}</p>`;
        },
        say: v => v ? ['股票跌了，借的還是 27 萬，少掉的全是自己的錢。', '沒有多借一毛錢，倍數也會自己變高。'] : ['股票 127 萬，裡面有 27 萬是借的。', '往右拉，看股價跌的時候誰變短。'],
      },
      {
        title: '兩個數字，更新的時間不一樣',
        show: (_, { icon }) => `<div class="mn-two">
            <div class="ov-card mn-source"><h4 class="ov-h">${icon('chart-line', 20)}股價</h4><p>打開網頁時自己抓</p><small>一小時內抓過就不再抓；按同步會再抓一次</small></div>
            <div class="ov-card mn-source"><h4 class="ov-h">${icon('landmark', 20)}借了多少</h4><p>按「IBKR 同步」才更新</p><small>IBKR 的報表只到前一個交易日</small></div></div>`,
        say: () => ['先按一次「IBKR 同步」，之後股票跌了，倍數會自己跟著變。', '網頁一直開著的話，隔天、或隔一小時以上再回來，也會自己再抓。', LOAN_LATER],
      },
      {
        title: '有一種股票，股價不會自己更新',
        show: (_, { icon }) => `<div class="mn-two">
            <div class="ov-card mn-source"><h4 class="ov-h">${icon('trending', 20)}A 公司</h4><p>股價自己更新</p><small>報價代號填對了</small></div>
            <div class="ov-card mn-source"><h4 class="ov-h">${icon('trending', 20)}B 公司<span class="tag">手動</span></h4><p>股價停著不動</p><small>沒填報價代號：跌了，槓桿看不出來</small></div></div>`,
        say: () => ['「投資組合」裡標著「手動」的就是；「IBKR 同步」帶進來的新股票也是。', '按它的鉛筆填「Yahoo 報價代號」，「儲存」後再按「更新報價」。', '按完看一眼：股價不對，或右下角說「略過」，就檢查代號。'],
        go: { label: '帶我去看持股明細', page: 'ib', spot: '.portfolio-holdings-head', say: '往下看這張表：IBKR 的股票，代號旁邊寫著「手動」的，就要填。' },
      },
      {
        title: '小字上的日期，是在說借款',
        show: (_, deps) => `<div class="mn-marked big">${tile(1.27, SAMPLE_CAP, deps, { line: ['blue', '說的是借款，不是股價'] })}</div>`,
        say: () => ['這一天是你按同步的日子，不是股價的日子。', '借款照那一次的報表，通常只到前一個交易日。', LOAN_LATER],
        go: { label: '帶我去看同步按鈕', page: 'ib', spot: '#ibSync', say: '同步是這一顆：拿 IBKR 的報表，再抓一次最近的股價。不會下單，也不會動到錢。要同步就先按「知道了」，再按它。' },
      },
    ],
  },
  {
    id: 'wrong-months', page: '總覽', icon: 'dashboard', ask: '「以前記錯的月份」是什麼意思？',
    steps: [
      {
        title: '每個月，App 會留一筆淨資產',
        show: () => `<div class="mn-strips">${strip('10 月', [['那個月最後的數字', 67, FILL_GOOD]], 92)}${strip('11 月', [['那個月最後的數字', FIRST + MORE, FILL_GOOD]], 92)}${strip('12 月', [['現在', NOW, FILL_GOOD]], 92)}</div><p class="mn-sum">現在 ${NOW} 萬 − 上個月 ${FIRST + MORE} 萬 ＝ <b>+${NOW - FIRST - MORE} 萬</b></p>`,
        say: () => ['留的是那個月最後的數字。整個月都沒打開 App，就沒有那一筆。', '「淨資產走勢」看很多個月時，一個月一點，畫的就是它。', '「本月淨資產變動」，就是現在減掉上個月那一筆。'],
      },
      {
        title: '以前的版本，當天記過一次就不會自己更新',
        pull: { label: '拉拉看：記下以後，當天又多了多少', min: 0, max: 20, step: 1, start: MORE, unit: v => `${v} 萬` },
        show: v => `<div class="mn-strips">${strip('實際', [['早上的', FIRST, FILL_GOOD], ['多的', v, STOCK]], 92)}${strip('記到的', [['早上的', FIRST, FILL_GOOD]], 92)}</div><p class="mn-sum">11 月記到 ${FIRST} 萬，實際 ${FIRST + v} 萬${v ? `<small>少記了 ${v} 萬</small>` : ''}</p>`,
        say: v => v ? [`11/27 早上打開 App，11 月先記下 ${FIRST} 萬。`, `下午又多了 ${v} 萬，11 月那一筆沒有跟著改，就記錯了。`, '現在的版本每次存檔都會更新，不會再這樣。'] : ['當天後來沒有再變，記到的就是對的。', '往右拉，看 11 月那一筆有沒有跟著變。'],
      },
      {
        title: '上個月記錯，這個月的變動也跟著錯',
        show: () => `<div class="mn-two">
            <figure><div class="ov-card mn-source"><h4>上個月記到 ${FIRST} 萬</h4><p>${NOW} − ${FIRST} ＝ <b class="neg">+${NOW - FIRST} 萬</b></p><small>多算了 ${MORE} 萬</small></div><figcaption><b class="no">×</b>記錯的時候</figcaption></figure>
            <figure><div class="ov-card mn-source"><h4>上個月改成 ${FIRST + MORE} 萬</h4><p>${NOW} − ${FIRST + MORE} ＝ <b class="pos">+${NOW - FIRST - MORE} 萬</b></p><small>實際多了這些</small></div><figcaption><b class="yes">✓</b>改正以後</figcaption></figure></div>`,
        say: () => [`上個月少記 ${MORE} 萬，「本月淨資產變動」就多算 ${MORE} 萬。`, '「淨資產走勢」上，11 月那一點也會畫得太低。', '你現在的淨資產沒有錯，錯的是以前留下來的那一筆。'],
      },
      {
        title: '先看清單，按了才會改',
        show: () => `<div class="ov-card mn-fix"><h4>以前記錯的月份</h4><table><thead><tr><th>月份</th><th>原本記的</th><th>改成</th><th>差多少</th></tr></thead>
            <tbody><tr><th><b>2026 年 11 月</b> <small>11/27 淨資產</small></th><td>${FIRST} 萬</td><td>${FIRST + MORE} 萬</td><td>+${MORE.toFixed(1)} 萬</td></tr></tbody></table><div><span>先不改</span> <i class="btn" aria-hidden="true">照清單改正</i></div></div>`,
        say: () => ['點「本月淨資產變動」，有記錯的月份才會出現「看清單」。', '對的數字來自每天的紀錄。2026 年 7 月以前還沒有，看不出對錯。', '按「照清單改正」才會改，改了不能復原。帳戶、持股不會動。'],
        go: { label: '帶我去看那一格', page: 'dashboard', spot: '.ov-hit:has([data-ov="change"])', say: '就是這一格。先按「知道了」，再點它。有記錯的月份，視窗最下面才會出現「看清單」。' },
      },
    ],
  },
  {
    id: 'month-reminder', page: '總覽', icon: 'dashboard', ask: '提醒「支出比收入多」，講的是哪個月？',
    steps: [
      {
        title: '講的是上一個過完的月份',
        pull: { label: '拉拉看：今天是哪一天', min: 1, max: 35, step: 1, start: 3, unit: v => v > 31 ? `2 月 ${v - 31} 日` : `1 月 ${v} 日` },
        show: v => `<div class="mn-two">${monthCard('12 月', '過完了', PAY, DEC, v <= 31, v > 31 ? '換下一個月了' : '提醒講這個月')}${monthCard('1 月', v > 31 ? '過完了' : `第 ${v} 天`, v < 5 ? 0 : PAY, spentBy(Math.min(v, 31)), v > 31, v > 31 ? '提醒講這個月' : '還沒過完，先不講')}</div>`,
        say: v => [...v > 31 ? ['1 月過完了：從 2 月 1 日起，換成講 1 月。', '平常都有匯入對帳單的話，要等 1 月的也匯入才會講。']
          : ['1 月的數字每天在變，過完才準。', '所以整個 1 月，提醒講的都是 12 月。'], '比的是「銀行收支」：刷信用卡買的，算在扣卡費的那個月。'],
      },
      {
        title: '按提醒右邊的按鈕，直接打開那個月',
        show: (_, { icon }) => `<div class="mn-marked mn-jump"><div class="ov-card rb-row"><span class="rb-pill ${SAMPLE_OVERSPEND.level}">要注意</span><div><b>${SAMPLE_OVERSPEND.title}</b><p>${SAMPLE_OVERSPEND.detail}</p></div>${point(`<i class="btn-ghost rb-go" aria-hidden="true">銀行收支${icon('arrow-right', 16)}</i>`, ['blue', '按這裡'])}</div>
            <div class="ov-card mn-page"><b>銀行收支</b>${point(`<span class="mn-month">${icon('chevron-left', 18)}2026 年 12 月${icon('chevron-right', 18)}</span>`, ['blue', '打開的就是 12 月'])}</div></div>`,
        say: () => ['清單在「小森森提醒」那張卡：按「持續追蹤」就會打開。', '按那一則右邊的「銀行收支」，打開的就是它講的那個月。', '想看別的月份，按月份兩邊的箭頭。'],
        go: { label: '帶我去看小森森', page: 'dashboard', spot: '.ov-guide', say: '清單在這張卡：先按「知道了」，再按「持續追蹤」。沒看到「持續追蹤」，就是現在沒有要追蹤的。' },
      },
      {
        title: '整修房子這種支出，可以標成「一次性」',
        show: () => `<div class="mn-strips">${strip('收入', [['薪水', PAY, FILL_GOOD]], DEC)}${strip('沒有標', [['平常的支出', DEC - HOUSE, FILL_BAD], ['整修房子', HOUSE, FILL_BAD]], DEC)}${strip('標了', [['平常的支出', DEC - HOUSE, FILL_BAD], ['一次性：另外算', HOUSE, SPEND_REST]], DEC)}</div><p class="mn-sum">標了以後：支出 ${wan(DEC - HOUSE)}，收入 ${wan(PAY)}，<b class="pos">沒有多花</b></p>`,
        say: () => ['在「銀行收支」找到那一筆，按最右邊的三個點，再按「編輯」。', '往下找到「一次性嗎？」，選「是」，再按「儲存」。', '標好的會移到上面「一次性收支」。標錯了，按它找出來選回「否」。'],
        go: { label: '帶我去找那一筆', page: 'cashflow', lastMonth: true, spot: '#cashflow-ledger-title', say: '先按「知道了」，看看上面的月份對不對。再按表格的「金額（元）」，按到大筆的排在最前面。刷信用卡付的，這裡只有整筆卡費，不能單獨標。' },
      },
      {
        title: '沒看到這個提醒，也可能是正常的',
        show: (_, { icon }) => `<div class="mn-two">
            <div class="ov-card mn-source"><h4 class="ov-h">${icon('check', 20)}那個月沒有多花</h4><p>沒有事要提醒</p><small>收入比支出多，或剛好一樣</small></div>
            <div class="ov-card mn-source"><h4 class="ov-h">${icon('upload', 20)}那個月的對帳單還沒匯入</h4><p>先不講，等你匯入</p><small>平常都有匯入，少了它，數字不完整</small></div></div>`,
        say: () => ['只匯入其中一家，也可能就開始講了。', '每一家都匯入了，有沒有多花、多花多少才準。', '要匯入：到「銀行收支」，按「上傳對帳單」。'],
        go: { label: '帶我去上傳對帳單', page: 'cashflow', spot: '#uploadBank', say: '就是這一顆。先按「知道了」，再按它，選銀行給的對帳單 PDF。' },
      },
    ],
  },
];
