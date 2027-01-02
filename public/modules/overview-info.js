// @ts-check
// 總覽上點了會跳出、還沒換成 overview-dialogs.js 那一套的說明：可支應生活（參考包 finance-dialogs 沒有這一個）。
// 大數字、一句話、用他自己的數字把算式畫出來、再列要知道的事；可以拉著試，只是試算。
// 純字串、零 DOM；算法照 lib/derive.js，那邊改了這裡要跟著改。資產配置頁也借 Info 這個形狀開自己的說明（openPlainInfo）。

import { monthsOf, tidy } from './money-math.js';
import { big, monthsLabel } from './overview-cards.js';

/** @typedef {import('./overview-cards.js').Deps} Deps */
/** @typedef {import('./overview-cards.js').Summary} Summary */
/** @typedef {{ title: string, icon?: string, art?: string, start?: Record<string, any>, controls?: string, show: (v: Record<string, any>) => { value: string, lead: string, live: string }, notes: [string, string][], go?: [string, string], foot?: string }} Info art＝有插圖（public/assets/info-名稱.webp） */
const M = 10_000;

/** 一格一格的算式，最後一格是答案。 @param {(string | [string, string])[]} parts @param {'good'|'warn'|'bad'|''} [tone] */
const equation = (parts, tone = 'good') => `<div class="oi-eq">${parts.map((p, i) => typeof p === 'string' ? `<i>${p}</i>` : `<span${i === parts.length - 1 ? ` class="${tone}"` : ''}><small>${p[0]}</small><b>${big(p[1])}</b></span>`).join('')}</div>`;
const hint = (/** @type {string} */ text, tone = '') => `<p class="oi-hint${tone ? ` ${tone}` : ''}">${text}</p>`;
const out = (/** @type {string} */ name, /** @type {string} */ text) => `<div class="oi-out" data-for="${name}">${text}</div>`;
const slider = (/** @type {string} */ name, /** @type {string} */ label, /** @type {number} */ min, /** @type {number} */ max, /** @type {number} */ step, /** @type {number} */ value) =>
  `<label class="oi-slide"><span>${label}<output data-out="${name}"></output></span><input type="range" name="${name}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
const toggle = (/** @type {string} */ name, /** @type {string} */ label, /** @type {boolean} */ on) =>
  `<button type="button" class="oi-switch" role="switch" data-toggle="${name}" aria-checked="${on}"><i></i>${label}</button>`;

/** @param {string} key @param {Summary} s @param {Deps} deps @returns {Info|null} */
export function overviewInfo(key, s, { wan }) {
  const { cash, living } = s.overview;
  /** 每月多少錢。不到 500 元的進位成萬會變 0，改寫元。 @param {number} n */
  const monthly = (n) => n > 0 && n < 500 ? `${Math.round(n)} 元` : `${Number((n / M).toFixed(1))} 萬`;
  const mark = (/** @type {number} */ months) => months === Infinity ? '用不完' : monthsLabel(Math.floor(months));
  /** @type {Record<string, () => Info>} */
  const INFO = {
    months: () => {
      const usual = living.spend / M, top = Math.max(30, Math.ceil(usual * 2)), { goal } = living;
      return { title: '可支應生活', icon: 'clock', art: 'months', start: { income: 0, foreign: true },
        controls: `${slider('spend', '每月支出', 1, top, .5, Math.max(1, Math.round(usual * 2) / 2))}${slider('income', '如果每月還有收入', 0, top, .5, 0)}${cash.total > cash.twd ? toggle('foreign', '外幣也算', true) : ''}`,
        show: (v) => {
          // 用 money-math.js 的 monthsOf()，跟卡片（overview-cards.js livingMonths）同一個算式：自己除，剛好整除的會少一個月
          const { income, foreign } = v, spend = v.spend === undefined ? living.spend : v.spend * M, have = foreign ? cash.total : cash.twd, gap = spend - income * M, months = gap > 0 ? monthsOf(have, gap) : Infinity, cells = Math.min(36, Math.floor(months)), aimed = goal > 0, short = months < goal;   // 目標月數設成 0：沒有夠不夠，只說能撐多久
          const outs = out('spend', monthly(spend)) + out('income', income ? `${income} 萬` : '沒有收入');
          if (!(spend > 0)) return { value: '—', lead: '還沒有銀行支出紀錄，算不出來。', live: hint('先拉下面的「每月支出」試算看看。') + outs };
          return { value: mark(months), lead: income ? `每月收入 ${income} 萬、支出 ${monthly(spend)}。` : `假設從今天起沒有收入，每月仍支出 ${monthly(spend).replace('萬', '萬元')}。`,
            live: equation([[foreign ? '所有現金' : '台幣現金', wan(have)], '÷', [income ? '每月不夠的' : '平均每月支出', gap > 0 ? monthly(gap) : '沒有不夠'], '＝', ['可支應時間', mark(months)]], !aimed ? '' : short ? 'bad' : 'good')
              + `<div class="oi-months" aria-hidden="true">${Array.from({ length: Math.max(goal, cells) }, (_, i) => `<i class="${i >= cells ? 'lack' : i < goal ? 'goal' : ''}"></i>`).join('')}</div>
            ${aimed ? `<p class="oi-cap"><span><i class="goal"></i>目標 <b>${goal} 個月</b></span><span><i class="${short ? 'lack' : ''}"></i>${months === Infinity ? '收入比支出多，現金不會變少' : short ? `還差 <b>${Math.ceil(Number((goal - months).toFixed(9)))} 個月</b>` : `比目標多 <b>${Math.max(0, tidy(Math.floor(months) - goal))} 個月</b>`}</span></p>` : months === Infinity ? '<p class="oi-cap"><span><i></i>收入比支出多，現金不會變少</span></p>' : ''}${outs}` };
        },
        notes: [['支出基準', '過去 6 個月有紀錄的月份，銀行支出的平均。'], ...(living.unsure ? [/** @type {[string, string]} */ (['可能偏高', '信用卡花的比銀行支出還多，多半是銀行對帳單還沒匯入；補匯之後會比較準。'])] : []),
          ['排除轉帳', '在自己的帳戶之間轉帳，不算支出。沒登記帳號的帳戶多半認不出來，會算成支出。'], ['一次性', '標成「一次性」的收支，這裡也不算。']], go: ['#cashflow', '查看銀行收支'] };
    },
  };
  return Object.hasOwn(INFO, key) ? INFO[key]() : null;
}

/** 視窗裡的內容。 @param {Info} info @param {Deps['icon']} icon */
export const overviewInfoHtml = (info, icon) => `<div class="oi">
    <div class="oi-lead"><div><p class="oi-value"></p><p class="oi-say"></p></div>${info.art ? `<img src="assets/info-${info.art}.webp" alt="">` : ''}</div>
    <div class="oi-live"></div>${info.controls ? `<div class="oi-try">${info.controls}</div>` : ''}
    <dl class="oi-notes">${info.notes.map(([name, text]) => `<dt>${name}</dt><dd>${text}</dd>`).join('')}</dl>
    ${info.go || info.foot ? `<div class="oi-foot">${info.go ? `<a class="btn-ghost rb-go" href="${info.go[0]}">${info.go[1]}${icon('arrow-right', 18)}</a>` : ''}${info.foot ? `<small>${info.foot}</small>` : ''}</div>` : ''}
  </div>`;
