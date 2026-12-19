// @ts-check
// 假的 /api/summary 裡 overview 那一份：讓真的 buildOverview 對空帳本算一次，形狀不會跟後端走散。
import { buildOverview } from '../../lib/overview.js';

/** @param {Partial<ReturnType<typeof buildOverview>>} [more] */
export const fakeOverview = (more = {}) => ({ ...buildOverview(/** @type {any} */ ({ settings: {}, accounts: [], holdings: [], transactions: [] }), [], new Date(2026, 7, 15)), ...more });
