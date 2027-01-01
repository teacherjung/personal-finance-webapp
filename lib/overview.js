// @ts-check
// 總覽上半部往下拆的明細：每一類資產裡有什麼、現金在哪些帳戶、欠了誰、前月是哪幾筆收支。
// 總數都用 lib/derive.js 算好的，這裡不另外算一套；怎麼排版在 public/modules/overview-cards.js（卡片）、overview-dialogs.js（點開的視窗）、overview-info.js（可支應生活）。

import { avgMonthlyExpense, cashOnHand, computeAssets, computeCashflow, computeLeverage, computeOneOff, monthKey, textOf } from './derive.js';
import { accountClass } from '../public/modules/accounts-model.js';
import { CLASSES } from '../public/modules/overview-cards.js';
import { cashflowDescriptionLines } from '../public/modules/cashflow-model.js';
import { isCardTx, isOneOff } from '../public/modules/categories.js';
import { portfolioCaps } from '../public/modules/portfolio-risk.js';
import { reminderLimits } from '../public/modules/reminder-limits.js';

/** @typedef {import('./types.js').Db} Db */
/** @typedef {[string, number]} Line 名字、台幣金額 */

const KNOWN = new Set(CLASSES.map(([name]) => String(name)));
/** 帳戶的資產類別是使用者自己打的字；打了固定五類以外的，看帳戶型別，再不行就歸「其他」。 @param {{ cls: string, type: string }} part */
const classOf = ({ cls, type }) => KNOWN.has(cls) ? cls : accountClass({ type });

/** @template {Line | [string, number, boolean]} T @param {T[]} lines */
const biggestFirst = (lines) => lines.sort((a, b) => b[1] - a[1]);

/** 固定五類都列出來，沒有的是 0；「其他」有東西才出現。 @param {ReturnType<typeof computeAssets>['parts']} parts */
function classesOf(parts) {
  return [...CLASSES.map(([name]) => String(name)), '其他'].map(name => {
    const inside = biggestFirst(parts.filter(part => classOf(part) === name).map(part => /** @type {Line} */ ([part.name, part.value])));
    return { name, value: inside.reduce((sum, [, value]) => sum + value, 0), inside };
  }).filter(({ name, value }) => name !== '其他' || value > 0);
}

/**
 * 平常一個月大約多少：往前六個月的中位數，至少要有三個月的紀錄才算得準。
 * @param {Db} db @param {Date} month @param {'income'|'expense'} type @returns {number} 紀錄不夠時是 Infinity＝不標
 */
function usualMonth(db, month, type) {
  const totals = [1, 2, 3, 4, 5, 6].map(n => computeCashflow(db, monthKey(new Date(month.getFullYear(), month.getMonth() - n, 1)))[type]).filter(n => n > 0).sort((a, b) => a - b);
  const half = totals.length / 2;
  return totals.length < 3 ? Infinity : (totals[Math.ceil(half) - 1] + totals[Math.floor(half)]) / 2;
}

/** 前月的銀行收支，一筆一筆列出來給他標「一次性」。odd＝比平常一整個月的兩倍還多，只提醒、不會自動標。 @param {Db} db @param {Date} now */
function previousMonth(db, now) {
  const start = new Date(now.getFullYear(), now.getMonth() - 1, 1), month = monthKey(start);
  const usual = { income: usualMonth(db, start, 'income'), expense: usualMonth(db, start, 'expense') };
  const items = (db.transactions || []).filter(t => !isCardTx(t) && (t.type === 'income' || t.type === 'expense') && t.date && monthKey(t.date) === month).map(t => {
    const { summary, note } = cashflowDescriptionLines(t), amount = Number(t.amount || 0), type = /** @type {'income'|'expense'} */ (t.type);
    return { id: t.id, type, name: [summary, note].filter(Boolean).join('・') || textOf(t.category) || '（沒有摘要）', amount, oneOff: isOneOff(t), odd: amount > usual[type] * 2 };
  }).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));   // 退款是負的：照大小排，不可以沉到收起來的那幾筆裡
  return { ...computeCashflow(db, month), items, oneOff: computeOneOff(db, month) };
}

/** @param {Db} db @param {import('./types.js').Reminder[]} reminders buildSummary 算好的那一份 @param {Date} [now] */
export function buildOverview(db, reminders, now = new Date()) {
  const { parts } = computeAssets(db), settings = db.settings || {}, caps = portfolioCaps(settings), { ibValue, loan, basis } = computeLeverage(db);
  const cash = cashOnHand(db);
  // 第三格＝這筆是不是券商借款（IBKR 現金帳戶是負的），總負債視窗才說得出「全部來自券商借款」。
  // computeAssets 的負債清單只留名字：用名字對回帳戶，券商帳戶跟一般貸款同名時兩筆都會被標成券商借款。
  // 所以一個帳戶算一次，每一筆負債都知道自己是哪個帳戶；換算、略過不支援的幣別、零餘額不列，都跟整份算的同一套。
  // 影響的只有總負債視窗：開頭那一句、那一列名字旁的「券商借款」小字；金額與合計照樣等於整份算的
  const debts = (db.accounts || []).flatMap(a => computeAssets({ ...db, accounts: [a], holdings: [] }).debts
    .map(([name, value]) => /** @type {[string, number, boolean]} */ ([name, value, Boolean(a.ibCashCur) && Number(a.balance) < 0])));
  return {
    classes: classesOf(parts), debts: biggestFirst(debts),
    cash: { ...cash, accounts: cash.accounts.sort((a, b) => b.value - a.value) },
    living: { spend: avgMonthlyExpense(db), goal: reminderLimits(settings).emergencyFundMonths, unsure: reminders.some(r => r.key === 'emergency-fund-optimistic') },
    broker: { value: ibValue, loan, cap: caps.lev, maint: caps.maint, basis },
    flow: previousMonth(db, now),
  };
}
