// @ts-check
// 使用說明書的內容：一則＝一個被問過的問題，一步講一件事。要加一則，在 ENTRIES 加一個物件就好，畫面在 manual.js。
// 純字串、零 DOM。範例圖直接叫總覽真的在用的那幾個函式（gauge、leverageNote），總覽改了樣子，說明書跟著變；
// 引用畫面上的字用「」，考題（test/manual.test.js）會去程式裡找那幾個字，改了按鈕名字而說明書沒改就會紅。

import { gauge } from './overview-cards.js';
import { leverageNote } from './dashboard-forest.js';
import { ASSET_CLASSES, FILL_BAD, FILL_GOOD } from './theme.js';

/** @typedef {{ icon: (name: string, size?: number) => string }} Deps */
/** 可以拉的那一條。 @typedef {{ label: string, min: number, max: number, step: number, start: number, unit: (v: number) => string }} Pull */
/** 「帶我去看」：開哪一頁、指哪一個東西（選擇器）、指到時說什麼。 @typedef {{ page: string, name: string, spot: string, say: string }} Go */
/** @typedef {{ title: string, say: (v: number) => string[], show: (v: number, deps: Deps) => string, pull?: Pull, go?: Go }} Step */
/** @typedef {{ id: string, page: string, icon: string, ask: string, steps: Step[] }} Entry */

const STOCK = /** @type {string} */ (ASSET_CLASSES.find(([name]) => name === '股票')?.[1]);
/** 範例的自己的錢，萬。 */
const OWN = 100;
/** 範例的上限：沒改過設定的人就是這個數字。 */
export const SAMPLE_CAP = 1.3;
const wan = (/** @type {number} */ n) => `${Number(n.toFixed(1))} 萬`;
const times = (/** @type {number} */ n) => n.toFixed(2);

/** 一條長條：一段一段接起來，寬度照 scale 萬算。 @param {string} name @param {[string, number, string][]} parts [名字, 萬, 顏色] @param {number} scale */
const strip = (name, parts, scale) => `<div class="mn-strip"><span>${name}</span><div>${parts.map(([label, value, color], i) => value > 0
  ? `<i style="width:calc(${(value / scale * 100).toFixed(2)}%${i ? ' + 2px' : ''});background:${color}"><b>${label}</b><em>${wan(value)}</em></i>` : '').join('')}</div></div>`;

/** 借多少、買多少股票：上面是錢從哪來，下面是買到多少股票。 @param {number} own @param {number} loan @param {string} sum 底下那行算式 */
const money = (own, loan, sum) => `<div class="mn-strips">${strip('錢', [['自己的', own, FILL_GOOD], ['借的', loan, FILL_BAD]], 150)}${strip('股票', [['買到的股票', own + loan, STOCK]], 150)}</div><p class="mn-sum">${sum}</p>`;

/** 總覽「融資槓桿」那一格的樣子。超過上限時的小字跟總覽用同一個函式。 @param {number} lev @param {number} cap @param {string} calm 沒超過時的小字 @param {Deps} deps */
const tile = (lev, cap, calm, { icon }) => {
  const over = lev > cap;
  return `<div class="ov-card mn-tile"><div><h4 class="ov-h">${icon('seesaw', 21)}融資槓桿</h4><p class="ov-v mid${over ? ' neg' : ''}">${times(lev)}×</p><p class="ov-sub${over ? ' neg' : ''}">${over ? leverageNote([sampleReminder(lev, cap)], 0) : calm}</p></div>${gauge(lev, cap)}</div>`;
};

/** 「持續追蹤」清單裡的那一條；字跟後端 lib/derive.js 產生的一樣，由考題對照。 @param {number} lev @param {number} cap */
export const sampleReminder = (lev, cap) => ({ key: 'ib-leverage', level: lev > cap ? 'warn' : 'info', title: `IB 融資槓桿 ${times(lev)}x（${lev > cap ? `超過上限 ${cap}x，停借新錢` : `借款 ${Math.round((lev - 1) * OWN * 10000).toLocaleString('en-US')} 元`}）` });

/** @type {Entry[]} */
export const ENTRIES = [
  {
    id: 'leverage-limit', page: '投資組合', icon: 'trending', ask: '「上限」是什麼？什麼時候會提醒我？',
    steps: [
      {
        title: '先認識融資槓桿：你借了多少來買股票',
        pull: { label: '拉拉看：借多少', min: 0, max: 50, step: 1, start: 27, unit: v => `${v} 萬` },
        show: v => money(OWN, v, `${OWN + v} ÷ ${OWN} ＝ <b>${times((OWN + v) / OWN)} 倍</b>`),
        say: v => v ? [`自己的錢 ${OWN} 萬，再借 ${v} 萬，買到 ${OWN + v} 萬的股票。`, '借越多，倍數越高，賺賠都會變大。'] : ['一毛都沒借，就是 1 倍。', '借越多，倍數越高，賺賠都會變大。'],
      },
      {
        title: '「上限」是你自己訂的警戒線',
        pull: { label: '拉拉看：上限訂多少', min: 1, max: 1.7, step: 0.05, start: SAMPLE_CAP, unit: v => `${times(v)} 倍` },
        show: v => `<div class="mn-dial">${gauge(1.27, v)}<p><b class="${1.27 > v ? 'neg' : ''}">1.27×</b><span>現在幾倍</span></p></div>`,
        say: v => [v > 1 ? `上限 ${times(v)} 倍：自己的錢每 ${OWN} 萬，最多借 ${Math.round((v - 1) * OWN)} 萬。` : '上限 1 倍：完全不借錢。', '儀表最右邊就是你的上限；指針頂到最右邊、變紅，就是超過了。', '沒改過的話，上限是 1.30 倍。'],
      },
      {
        title: '超過上限，有兩個地方會告訴你',
        pull: { label: '拉拉看：現在幾倍', min: 1.1, max: 1.5, step: 0.01, start: 1.35, unit: v => `${times(v)} 倍` },
        show: (v, deps) => {
          const over = v > SAMPLE_CAP, row = sampleReminder(v, SAMPLE_CAP);
          return `<div class="mn-two"><figure>${tile(v, SAMPLE_CAP, '借款是 12/17 同步的', deps)}<figcaption><b>1</b>總覽的「融資槓桿」</figcaption></figure>
            <figure><div class="ov-card mn-list"><h4 class="ov-h">${deps.icon('notice', 20)}其他提醒</h4><p><span class="rb-pill ${row.level}">${over ? '要注意' : '參考'}</span><b>${row.title}</b></p></div><figcaption><b>2</b>小森森提醒的「持續追蹤」</figcaption></figure></div>`;
        },
        say: v => v > SAMPLE_CAP ? ['總覽那一格變紅，寫「超過上限，停借新錢」。', '小森森的清單標「要注意」。'] : [v === SAMPLE_CAP ? '剛好等於上限，不算超過。' : '還沒超過，兩邊都不會變紅。', '再往右拉，過了 1.30 看看。'],
        go: { page: 'dashboard', name: '總覽', spot: '.ov-hit:has([data-ov="leverage"])', say: '就是這一格：現在幾倍、有沒有超過上限。' },
      },
      {
        title: '想改上限，到「設定」改',
        show: () => `<div class="ov-card mn-field"><h4>投資原則</h4><div><span>融資槓桿上限</span><b>1.3</b></div><i class="btn" aria-hidden="true">儲存投資原則</i></div>`,
        say: () => ['改完要按「儲存投資原則」才算數。', '總覽跳窗裡「自訂上限」旁邊的鉛筆只是試算，不會改到你的設定。'],
        go: { page: 'settings', name: '設定', spot: 'div:has(> #levCapPct)', say: '在這裡改，改完按下面的「儲存投資原則」。' },
      },
    ],
  },
  {
    id: 'leverage-price', page: '投資組合', icon: 'trending', ask: '股價跌了，融資槓桿為什麼也會變？',
    steps: [
      {
        title: '股票會縮水，借的錢不會',
        pull: { label: '拉拉看：股價跌多少', min: 0, max: 30, step: 5, start: 0, unit: v => `${v}%` },
        show: v => {
          const stock = 127 * (1 - v / 100), own = stock - 27, lev = stock / own;
          return `<div class="mn-strips">${strip('股票', [['現在值多少', stock, STOCK]], 130)}${strip('拆開看', [['自己的', own, FILL_GOOD], ['借的', 27, FILL_BAD]], 130)}</div>
            <p class="mn-sum">${wan(stock).replace(' 萬', '')} ÷ ${wan(own).replace(' 萬', '')} ＝ <b class="${lev > SAMPLE_CAP ? 'neg' : ''}">${times(lev)} 倍</b>${lev > SAMPLE_CAP ? '<small>超過 1.30 了</small>' : ''}</p>`;
        },
        say: v => v ? ['股票跌了，借的還是 27 萬，少掉的全是自己的錢。', '沒有多借一毛錢，倍數也會自己變高。'] : ['股票 127 萬，裡面有 27 萬是借的。', '往右拉，看股價跌的時候誰變短。'],
      },
      {
        title: '兩個數字，更新的時間不一樣',
        show: (_, { icon }) => `<div class="mn-two">
            <div class="ov-card mn-source"><h4 class="ov-h">${icon('chart-line', 20)}股價</h4><p>打開網頁就自己抓</p><small>最多一小時抓一次</small></div>
            <div class="ov-card mn-source"><h4 class="ov-h">${icon('landmark', 20)}借了多少</h4><p>按「IBKR 同步」才更新</p><small>IBKR 給的是前一個交易日的報表</small></div></div>`,
        say: () => ['股價會自己更新，所以股票跌了，槓桿不用等同步就會變。', '還了錢、又借了錢：隔天按一次「IBKR 同步」，網頁才知道。'],
      },
      {
        title: '小字上的日期，是在說借款',
        show: (_, deps) => tile(1.27, SAMPLE_CAP, '<mark>借款是 12/17 同步的</mark>', deps),
        say: () => ['意思是：借了多少，看的是 12/17 那一次同步。', '股價沒有停在那一天，還是最近抓到的。', '日期太舊，就去按一次「IBKR 同步」。'],
        go: { page: 'ib', name: '投資組合', spot: '#ibSync', say: '按這一顆。只讀報表，不會下單，也不會動到錢。' },
      },
    ],
  },
];
