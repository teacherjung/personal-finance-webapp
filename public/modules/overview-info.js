// @ts-check
// 總覽上點了會跳出的說明：大數字、一句話、用他自己的數字把算式畫出來、再列要知道的事；有些可以拉、可以點著試。
// 純字串、零 DOM；算法照 lib/derive.js，那邊改了這裡要跟著改。除了「一次性」的開關會存回帳本，其他都只是試算。

import { dashboardMonthLabel } from './dashboard-forest.js';
import { big, colorOf, hasPlainFlow, monthsLabel, shares, signed } from './overview-cards.js';

/** @typedef {import('./overview-cards.js').Deps} Deps */
/** @typedef {import('./overview-cards.js').Summary} Summary */
/** @typedef {{ title: string, icon?: string, art?: string, start?: Record<string, any>, controls?: string, show: (v: Record<string, any>) => { value: string, lead: string, live: string }, notes: [string, string][], go?: [string, string], foot?: string }} Info art＝有插圖（public/assets/info-名稱.webp） */
const OWN = '#5A9E68', LOAN = '#CB7747', FOREIGN = '#4F86C9', M = 10_000;
/** 固定訂閱清單的一列：名字、多少錢多久一次；這個月的錢跟平常不一樣就寫這個月多少，年繳這類寫換成每月多少。
 * 週期查表用 Object.hasOwn：週期是存起來的文字，`toString` 這類名字會撈到原型上的函式（鐵則 3.5）；查不到的照原文寫，空的不寫斜線。
 * @param {Summary['subscriptions']['items']} items @param {{ esc: Deps['esc'], money: Deps['money'] }} deps */
const subsList = (items, { esc, money }) => items.length ? `<ul class="oi-detail oi-all">${items.map(each => {
  const known = Object.hasOwn(CYCLE, each.cycle), cycle = known ? CYCLE[/** @type {keyof typeof CYCLE} */ (each.cycle)] : esc(each.cycle);
  const tag = each.note === 'ending' ? ' <small>這個月停用</small>' : each.note === 'later' ? ' <small>還沒開始</small>' : '';
  const extra = each.monthly !== each.full ? `（這個月 ${money(each.monthly)}）` : known && each.cycle !== 'monthly' && each.monthly !== 0 ? `（每月 ${money(each.monthly)}）` : '';
  return `<li><span>${esc(each.name || '（未命名）')}${tag}</span><b>${money(each.amount)}<small>${cycle ? `／${cycle}` : ''}${extra}</small></b></li>`;
}).join('')}</ul>` : '';

const CYCLE = /** @type {Record<string, string>} */ ({ monthly: '月', quarterly: '季', semiannual: '半年', yearly: '年', lifetime: '買斷' });
const SHOWN = 6;   // 清單先列幾筆，其餘收成一列

/** 一格一格的算式，最後一格是答案。 @param {(string | [string, string])[]} parts @param {'good'|'warn'|'bad'|''} [tone] */
const equation = (parts, tone = 'good') => `<div class="oi-eq">${parts.map((p, i) => typeof p === 'string' ? `<i>${p}</i>` : `<span${i === parts.length - 1 ? ` class="${tone}"` : ''}><small>${p[0]}</small><b>${big(p[1])}</b></span>`).join('')}</div>`;
/** 一條長條切成幾段；有 pick 的那幾段可以點。 @param {{ name: string, value: number, color: string, text: string, pick?: string }[]} parts @param {string} [picked] */
const strip = (parts, picked) => {
  const shown = parts.filter(p => p.value > 0), dim = (/** @type {string|undefined} */ pick) => picked && pick !== picked ? ' dim' : '';
  return `<div class="oi-strip"><div>${shown.map(p => `<i class="${dim(p.pick)}" style="flex:${p.value};background:${p.color}"></i>`).join('')}</div><ul>${shown.map(p => {
    const inner = `<i style="background:${p.color}"></i>${p.name} <b>${p.text}</b>`;
    return `<li class="${dim(p.pick)}">${p.pick ? `<button type="button" data-set="pick:${p.pick}" aria-pressed="${p.pick === picked}">${inner}</button>` : inner}</li>`;
  }).join('')}</ul></div>`;
};
const hint = (/** @type {string} */ text, tone = '') => `<p class="oi-hint${tone ? ` ${tone}` : ''}">${text}</p>`;
const out = (/** @type {string} */ name, /** @type {string} */ text) => `<div class="oi-out" data-for="${name}">${text}</div>`;
const slider = (/** @type {string} */ name, /** @type {string} */ label, /** @type {number} */ min, /** @type {number} */ max, /** @type {number} */ step, /** @type {number} */ value) =>
  `<label class="oi-slide"><span>${label}<output data-out="${name}"></output></span><input type="range" name="${name}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
const toggle = (/** @type {string} */ name, /** @type {string} */ label, /** @type {boolean} */ on) =>
  `<button type="button" class="oi-switch" role="switch" data-toggle="${name}" aria-checked="${on}"><i></i>${label}</button>`;
const sum = (/** @type {number[]} */ list) => list.reduce((total, each) => total + each, 0);

/** @param {string} key @param {Summary} s @param {Deps} deps @returns {Info|null} */
export function overviewInfo(key, s, { esc, wan, money }) {
  const { assets, liabilities, netWorth, change, ib } = s, { debts, cash, living, broker, flow } = s.overview;
  /** 資產配置頁給的是自己的分法，另外帶顏色與百分比。 @type {{ name: string, value: number, inside: [string, number][], color?: string, text?: string }[]} */
  const classes = s.overview.classes;
  /** 名字是使用者的資料，一律跳脫。 @param {[string, number][]} rows */
  const detail = (rows) => {
    const rest = rows.slice(SHOWN);
    return `<ul class="oi-detail">${rows.slice(0, SHOWN).map(([name, value]) => `<li><span>${esc(name || '（未命名）')}</span><b>${wan(value)}</b></li>`).join('')}${rest.length ? `<li><span>其他 ${rest.length} 項</span><b>${wan(sum(rest.map(([, value]) => value)))}</b></li>` : ''}</ul>`;
  };
  /** 每一類一段，點了看那一類裡面有什麼；類別可能是使用者自己打的字。 @param {(each: typeof classes[number], i: number) => string} text @param {string|undefined} pick */
  const byClass = (text, pick) => strip(classes.map((each, i) => ({ name: esc(each.name), value: each.value, color: each.color ?? colorOf(each.name), text: text(each, i), pick: esc(each.name) })), pick && esc(pick))
    + (pick ? inside(pick) : assets > 0 ? hint('點上面的顏色，看那一類裡面有什麼。') : '');
  const inside = (/** @type {string} */ pick) => detail(classes.find(each => each.name === pick)?.inside ?? []);
  /** 每月多少錢。不到 500 元的進位成萬會變 0，改寫元。 @param {number} n */
  const monthly = (n) => n > 0 && n < 500 ? `${Math.round(n)} 元` : `${Number((n / M).toFixed(1))} 萬`;
  const mark = (/** @type {number} */ months) => months === Infinity ? '用不完' : monthsLabel(Math.floor(months));
  /** @type {Record<string, () => Info>} */
  const INFO = {
    assets: () => ({ title: '總資產', icon: 'pie', art: 'assets',
      show: ({ pick }) => ({ value: wan(assets), lead: '你名下所有資產的台幣總值，還沒扣除負債。',
        live: equation([['淨資產', wan(netWorth)], '＋', ['負債', wan(liabilities)], '＝', ['總資產', wan(assets)]]) + byClass(each => wan(each.value), pick) }),
      notes: [['投資市值', '股票和債券採用投資組合中的最新市值。'], ['登記金額', '現金、房產、黃金和保單現值等，按登記金額計算。'], ['避免重複', '用借款買的股票已計入資產，借款本身列在負債。']], go: ['#assets', '查看資產配置'] }),
    net: () => {
      const most = Math.floor(Math.min(cash.total, liabilities) / M);
      return { title: '淨資產', icon: 'scale', start: { pay: 0 }, controls: most >= 1 ? slider('pay', '試試看：用現金還掉一些負債', 0, most, 1, 0) : '',
        show: ({ pay }) => ({ value: wan(netWorth), lead: netWorth < 0 ? '全部賣掉也不夠還清欠的錢。' : '把欠的都還掉之後，真正屬於你的。',
          live: equation([['總資產', wan(assets - pay * M)], '−', ['總負債', wan(liabilities - pay * M)], '＝', ['淨資產', wan(netWorth)]], netWorth < 0 ? 'bad' : 'good')
            + strip([{ name: '屬於你的', value: netWorth, color: OWN, text: wan(netWorth) }, { name: '要還的', value: liabilities - pay * M, color: LOAN, text: wan(liabilities - pay * M) }])
            + (most >= 1 ? out('pay', pay ? `還 ${pay} 萬` : '還沒還') + hint(pay ? '總資產和負債一起變少，<b>淨資產不變</b>。' : '拉拉看：還錢的時候，淨資產會變嗎？') : '') }),
        notes: [['上限分母', '個股、國家、股票總曝險的上限，都拿這個數字當分母。'], ['還款', '還本金不會改變淨資產；付利息會變少。']], go: ['#assets', '查看資產配置'] };
    },
    debt: () => ({ title: '總負債', icon: 'card',
      show: () => ({ value: wan(liabilities), lead: debts.length ? '還欠別人的錢。' : '目前沒有登記的負債。', live: debts.length ? detail(debts) : '' }),
      notes: [['算在內', '房貸、貸款、券商借款，還有餘額是負數的帳戶。'], ['不算在內', '還沒繳的卡費。要算進來，先登記成「信用卡未繳餘額」帳戶。']], go: ['#assets', '查看資產配置'] }),
    change: () => {
      const { amount, current, previous } = change, day = (/** @type {any} */ row) => /^\d{4}-\d{2}-\d{2}$/.test(String(row?.date || '')) ? String(row.date).slice(5).replace('-', '/') : '快照';
      return { title: '本月淨資產變動', icon: 'trending',
        show: () => amount === null || !current || !previous
          ? { value: '還不能比', lead: change.status === 'missing-current' ? '這個月還沒有快照。' : '上個月沒有快照可以比。', live: hint('要有這個月和上個月各一次快照，才算得出來。') }
          : { value: signed(amount, wan), lead: '這個月的淨資產，比上個月底多了或少了多少。',
            live: equation([[day(current), wan(current.netWorth)], '−', [day(previous), wan(previous.netWorth)], '＝', ['變動', signed(amount, wan)]], amount < 0 ? 'bad' : 'good') },
        notes: [['用快照比', '拿這個月和上個月各自最後一次的快照相減。'], ['不是報酬', '存下薪水、花錢、股價、匯率，都會讓它變多或變少。'], ['還款', '還貸款的本金不會改變它，現金跟負債一起變少。']] };
    },
    cash: () => {
      const side = (/** @type {boolean} */ twd) => cash.accounts.filter(each => (each.currency === 'TWD') === twd).map(each => /** @type {[string, number]} */ ([each.name, each.value]));
      return { title: '現金餘額', icon: 'lucide-wallet', art: 'cash',
        show: ({ pick }) => ({ value: wan(cash.total), lead: '銀行與券商帳戶的現金總額，外幣已換算成台幣。',
          live: equation([['台幣現金', wan(cash.twd)], '＋', ['外幣折合台幣', wan(cash.total - cash.twd)], '＝', ['現金餘額', wan(cash.total)]])
            + strip([{ name: '台幣', value: cash.twd, color: OWN, text: wan(cash.twd), pick: '台幣' }, { name: '外幣', value: cash.total - cash.twd, color: FOREIGN, text: wan(cash.total - cash.twd), pick: '外幣' }], pick)
            + (pick ? detail(side(pick === '台幣')) : cash.total > 0 ? hint('點上面的顏色，看是哪幾個帳戶。') : '') }),
        notes: [['券商現金', '券商帳戶裡還沒用來投資的現金也算在內。'], ['負數餘額', '券商帳戶的現金餘額若為負數，借款部分列入負債。']], go: ['#bank', '查看銀行帳戶'] };
    },
    months: () => {
      const usual = living.spend / M, top = Math.max(30, Math.ceil(usual * 2)), { goal } = living;
      return { title: '可支應生活', icon: 'clock', art: 'months', start: { income: 0, foreign: true },
        controls: `${slider('spend', '每月支出', 1, top, .5, Math.max(1, Math.round(usual * 2) / 2))}${slider('income', '如果每月還有收入', 0, top, .5, 0)}${cash.total > cash.twd ? toggle('foreign', '外幣也算', true) : ''}`,
        show: (v) => {
          // 都用元來除，跟卡片（overview-cards.js livingMonths）同一個算式：先除成萬再除，剛好整除的會少一個月
          const { income, foreign } = v, spend = v.spend === undefined ? living.spend : v.spend * M, have = foreign ? cash.total : cash.twd, gap = spend - income * M, months = gap > 0 ? have / gap : Infinity, cells = Math.min(36, Math.floor(months)), short = months < goal;
          const outs = out('spend', monthly(spend)) + out('income', income ? `${income} 萬` : '沒有收入');
          if (!(spend > 0)) return { value: '—', lead: '還沒有銀行支出紀錄，算不出來。', live: hint('先拉下面的「每月支出」試算看看。') + outs };
          return { value: mark(months), lead: income ? `每月收入 ${income} 萬、支出 ${monthly(spend)}。` : `假設從今天起沒有收入，每月仍支出 ${monthly(spend).replace('萬', '萬元')}。`,
            live: equation([[foreign ? '所有現金' : '台幣現金', wan(have)], '÷', [income ? '每月不夠的' : '平均每月支出', gap > 0 ? monthly(gap) : '沒有不夠'], '＝', ['可支應時間', mark(months)]], short ? 'bad' : 'good')
              + `<div class="oi-months" aria-hidden="true">${Array.from({ length: Math.max(goal, cells) }, (_, i) => `<i class="${i >= cells ? 'lack' : i < goal ? 'goal' : ''}"></i>`).join('')}</div>
            <p class="oi-cap"><span><i class="goal"></i>目標 <b>${goal} 個月</b></span><span><i class="${short ? 'lack' : ''}"></i>${months === Infinity ? '收入比支出多，現金不會變少' : short ? `還差 <b>${Math.ceil(goal - months)} 個月</b>` : `比目標多 <b>${Math.floor(months) - goal} 個月</b>`}</span></p>${outs}` };
        },
        notes: [['支出基準', '過去 6 個月有紀錄的月份，銀行支出的平均。'], ...(living.unsure ? [/** @type {[string, string]} */ (['可能偏高', '信用卡花的比銀行支出還多，多半是銀行對帳單還沒匯入；補匯之後會比較準。'])] : []),
          ['排除轉帳', '在自己的帳戶之間轉帳，不算支出。'], ['一次性', '標成「一次性」的收支，這裡也不算。']], go: ['#cashflow', '查看銀行收支'] };
    },
    leverage: () => {
      const { value: held, loan, cap, maint } = broker, borrowed = ib.hasLoan && loan > 0, line = !borrowed ? Infinity : held > 0 ? Math.max(0, (1 - loan / (1 - maint / 100) / held) * 100) : 0;
      const notes = /** @type {[string, string][]} */ ([['計算範圍', '只計算 IBKR 帳戶。1.00× 表示沒有借款。'], ['自訂上限', `你設的上限是 ${cap.toFixed(2)}×，超過時暫停借款加碼。`]]);
      if (!borrowed) return { title: '融資槓桿', icon: 'seesaw', art: 'leverage', notes, go: ['#settings', '調整槓桿上限'],
        show: () => ({ value: '1.00×', lead: '目前沒有跟券商借錢買股票。', live: held > 0 ? equation([['股票市值', wan(held)], '÷', ['自有資金', wan(held)], '＝', ['融資槓桿', '1.00×']]) : '' }) };
      return { title: '融資槓桿', icon: 'seesaw', art: 'leverage', start: { fall: 0 }, controls: held > 0 ? slider('fall', '試試看：如果股票跌', 0, 80, 1, 0) : '',
        show: ({ fall }) => {
          const now = held * (1 - fall / 100), own = now - loan, lev = now / own, forced = fall >= line, text = own > 0 ? `${lev.toFixed(2)}×` : fall ? '賠光本金' : '淨值為負';
          return { value: text, lead: own > 0 ? `每 100 元自有資金，對應 ${Math.round(lev * 100)} 元的股票市值。` : '股票全部賣掉，也不夠還借款。',
            live: equation([['股票市值', wan(now)], '÷', ['自有資金', wan(own)], '＝', ['融資槓桿', text]], forced || lev > cap ? 'bad' : 'warn')
              + strip([{ name: '自有資金', value: Math.max(0, own), color: OWN, text: wan(own) }, { name: '券商借款', value: loan, color: LOAN, text: wan(loan) }]) + out('fall', fall ? `${fall}%` : '還沒跌')
              + (forced ? hint('<b>可能已經被券商強制賣出。</b>', 'bad') : lev > cap ? hint(`<b>超過你的上限 ${cap.toFixed(2)}×。</b>${fall ? '股票跌，借的錢不會變少，槓桿就變高。' : ''}`, 'warn') : hint(`目前低於你的上限 ${cap.toFixed(2)}×。往右拉，看跌多少會超過。`)) };
        },
        notes: [...notes, ['風險試算', `若維持保證金率為 ${maint}%，持股市值跌約 ${Math.round(line)}% 時可能被平倉。`]], go: ['#settings', '調整槓桿上限'], foot: '實際門檻以 IBKR 的即時保證金要求為準。' };
    },
    flow: () => ({ title: '前月現金流', icon: 'in-out',
      show: ({ more }) => {
        if (!flow.items.length) return { value: '尚未記帳', lead: `${dashboardMonthLabel(flow.month)}還沒有銀行收支紀錄。`, live: hint('匯入那個月的銀行對帳單，這裡就會有數字。') };
        const side = (/** @type {'income'|'expense'} */ type, /** @type {string} */ name) => {
          const all = flow.items.filter(each => each.type === type), rest = more === type ? [] : all.slice(SHOWN);
          return `<div><h3>${name}</h3>${all.slice(0, all.length - rest.length).map(each =>
            `<button type="button" class="oi-item" role="switch" data-item="${esc(each.id)}" aria-checked="${!each.oneOff}"><i></i><span>${esc(each.name)}${each.odd ? '<em>比平常大很多</em>' : ''}</span><b>${wan(each.amount)}</b></button>`).join('') || '<p class="oi-none">沒有</p>'}${rest.length
            ? `<button type="button" class="oi-more" data-set="more:${type}">其他 ${rest.length} 筆，共 ${wan(sum(rest.map(each => each.amount)))}</button>` : ''}</div>`;
        };
        const plain = hasPlainFlow(s.overview), month = dashboardMonthLabel(flow.month);
        return { value: plain ? signed(flow.net, wan) : '沒有平常收支', lead: plain ? `${month}銀行帳上，平常的收入減支出。` : `${month}的每一筆都標成了一次性。`,
          live: (plain ? equation([['收入', wan(flow.income)], '−', ['支出', wan(flow.expense)], '＝', ['剩下', signed(flow.net, wan)]], flow.net < 0 ? 'bad' : 'good') : '')
            + hint('關掉的那幾筆就是<b>一次性</b>，不算進平常收支，所有統計一起變。') + `<div class="oi-items">${side('income', '收入')}${side('expense', '支出')}</div>`
            + (flow.oneOff.count ? `<p class="oi-aside">另外列出：一次性 ${flow.oneOff.count} 筆，合計 <b>${signed(flow.oneOff.net, wan)}</b></p>` : '') };
      },
      notes: [['為什麼前月', '這個月還沒過完，對帳單也還沒出來。'], ['刷卡', '刷卡那天不算支出，繳卡費那天才算。'], ['排除轉帳', '在自己的帳戶之間轉帳，不算收入也不算支出。']], go: ['#cashflow', '查看銀行收支'] }),
    alloc: () => ({ title: '資產配置', icon: 'pie',
      show: ({ pick }) => {
        const part = assets > 0 ? shares(classes.map(each => each.value), assets) : [], at = classes.findIndex(each => each.name === pick);
        const percent = (/** @type {typeof classes[number]} */ each, /** @type {number} */ i) => each.text ?? `${part[i]}%`;
        return { value: at < 0 ? wan(assets) : percent(classes[at], at), lead: at < 0 ? '每一類占總資產的百分之幾。' : part[at] ? `${pick}占總資產的百分之 ${part[at]}。` : `${pick}占總資產不到百分之 1。`,
          live: byClass(percent, pick) };
      },
      notes: [['ETF', '看它買的是什麼：股票型算股票、債券型算債券、黃金型算黃金。'], ['跟紀律檢查', '投資組合頁除的是淨資產；有借款時，那邊的百分比會比較大。']], go: ['#assets', '查看資產配置'] }),
    holdings: () => ({ title: '投資組合', icon: 'growth',
      show: () => ({ value: wan(s.ib.totalValue), lead: `${s.ib.count} 檔，照市值由大到小。`,
        live: s.ib.items.length ? `<ul class="oi-detail oi-all">${s.ib.items.map(each => `<li><span>${esc(each.symbol)}${each.name && each.name !== each.symbol ? ` <small>${esc(each.name)}</small>` : ''}</span><b>${wan(each.value)}<small>${s.ib.totalValue > 0 ? ` ${(each.value / s.ib.totalValue * 100).toFixed(1)}%` : ''}</small></b></li>`).join('')}</ul>` : '' }),
      notes: [['市值', '股價乘股數；外幣照設定的匯率換成台幣。'], ['百分比', '占投資組合總值，不是占總資產。']], go: ['#ib', '查看投資組合'] }),
    subs: () => ({ title: '固定訂閱', icon: 'repeat',
      show: () => ({ value: money(s.subscriptions.monthly), lead: `${s.subscriptions.count} 項，平均每月要付的錢。${s.subscriptions.items.some(each => each.note === 'ending' && each.cycle === 'monthly') ? '月繳的，停用那個月不算。' : ''}${s.subscriptions.items.some(each => each.note === 'ending' && each.cycle !== 'monthly' && each.cycle !== 'lifetime') ? '年繳、季繳這類，停用那個月只算停用前的天數。' : ''}${s.subscriptions.items.some(each => each.note === 'later') ? '還沒開始的，這個月不算。' : ''}`,
        live: subsList(s.subscriptions.items, { esc, money }) }),
      notes: [['每月平均', '年繳、半年繳、季繳的除成每月再加起來；買斷的不算。'], ['年化', '每月平均乘 12。']], go: ['#subscriptions', '查看訂閱追蹤'] }),
    pay: () => ({ title: '付款時程', icon: 'calendar',
      show: () => ({ value: `${s.upcomingPayments?.horizonDays ?? 30} 天內`, lead: '接下來要付的固定款項：卡費、訂閱、保費。', live: '' }),
      notes: [['日期', '來自卡片的「繳款日」、訂閱的「下次續費日」、保單的「下次繳費日」；沒填就不會出現。'], ['只列一次', '每張卡、每筆訂閱、每張保單，都只列最近的一次。'],
        ['卡費', '上傳那一期的帳單，而且帳單上的繳款截止日跟卡片的繳款日是同一天，才有金額；其他的不算在「已知金額」裡。'], ['過期的', '已經過了日期的不畫在這裡，會放進小森森提醒；保費逾期超過 60 天就不再提醒，請到保險追蹤頁核對。'], ['要改', '點一下那一列，直接改那張卡、那筆訂閱或那張保單。']] }),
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
