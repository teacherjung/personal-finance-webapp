// 每日備份警告文案（純函式）考題。裁決 2026-07-24：畫面必須明顯警告、連續失敗提高強度。
// 最重要的一條反著測：**成功與抓不到回應時絕不可出現警告**——誤報會讓使用者學會忽略它。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backupAlertView, ESCALATE_AT, paintBackupAlert } from '../public/modules/backup-alert.js';

test('成功／抓不到回應＝不警告（誤報比不報更糟）', () => {
  assert.equal(backupAlertView({ created: true, failStreak: 0 }).show, false, '今天備份成功');
  assert.equal(backupAlertView({ ran: false, failStreak: 0 }).show, false, '今天早就備過＝跳過');
  assert.equal(backupAlertView(null).show, false, '伺服器沒回＝分不出原因，不報');
  assert.equal(backupAlertView(undefined).show, false);
  assert.equal(backupAlertView({}).show, false, '沒有 failStreak 欄位＝當 0');
});

test('第 1 次失敗＝warn 級：講「今天沒成功」、不嚇人', () => {
  const v = backupAlertView({ created: false, failStreak: 1, error: 'ENOSPC: no space left' });
  assert.equal(v.show, true);
  assert.equal(v.level, 'warn');
  assert.match(v.title, /今天的自動備份沒有成功/);
  assert.match(v.body, /可以照常使用/, '第一次失敗不可危言聳聽——資料本身沒事');
  assert.match(v.why, /ENOSPC/);
});

test(`連續 ${ESCALATE_AT} 次以上＝danger 級：標題帶次數、內文給明確下一步`, () => {
  const v = backupAlertView({ created: false, failStreak: 5, error: 'x' });
  assert.equal(v.level, 'danger');
  assert.match(v.title, /連續 5 次/);
  assert.match(v.body, /最近幾次的自動備份都失敗了/, '失敗次數是連續幾次、不是幾天，不可說已經多久沒有備份');
  assert.match(v.body, /硬碟空間/, '強警告要給做得到的下一步，不是只喊狼來了');
  assert.match(v.body, /到「設定」的「資料備份」按「匯出備份 \(JSON\)」/);
  assert.doesNotMatch(v.body, /data 資料夾/, '資料庫可以用 STORE_FILE 放在別處，叫人複製 data 資料夾可能什麼都沒備到');
  // 邊界：剛好到門檻就升級
  assert.equal(backupAlertView({ failStreak: ESCALATE_AT }).level, 'danger');
  assert.equal(backupAlertView({ failStreak: ESCALATE_AT - 1 }).level, 'warn');
});

test('錯誤訊息截 300 字＋壞輸入不炸', () => {
  const v = backupAlertView({ failStreak: 1, error: 'e'.repeat(1000) });
  assert.equal(v.why.length, 300, '超長錯誤訊息不可撐爆畫面');
  assert.doesNotThrow(() => backupAlertView(/** @type {any} */ ({ failStreak: 'abc', error: null })));
  assert.equal(backupAlertView(/** @type {any} */ ({ failStreak: 'abc' })).show, false, '非數字＝當 0＝不警告');
  assert.equal(backupAlertView(/** @type {any} */ ({ failStreak: -3 })).show, false, '負數＝當 0');
});

test('畫進頁首那一格：有事才打開、伺服器回來的字會跳脫；沒事就收起來、清空；找不到那一格也不炸', () => {
  const box = /** @type {any} */ ({ hidden: true, innerHTML: '' }), esc = (/** @type {string} */ s) => s.replaceAll('<', '&lt;'), icon = (/** @type {string} */ name) => `[${name}]`;
  paintBackupAlert(box, { failStreak: ESCALATE_AT, error: '<b>滿了' }, esc, icon);
  assert.equal(box.hidden, false);
  assert.match(box.innerHTML, /^<div class="backup-alert danger">\s*\[alert\]/);
  assert.match(box.innerHTML, /錯誤訊息：&lt;b>滿了/);
  paintBackupAlert(box, { failStreak: 1 }, esc, icon);
  assert.doesNotMatch(box.innerHTML, /錯誤訊息/, '沒有訊息就不留一行空的');
  paintBackupAlert(box, { created: true, failStreak: 0 }, esc, icon);
  assert.deepEqual([box.hidden, box.innerHTML], [true, '']);
  assert.doesNotThrow(() => paintBackupAlert(null, { failStreak: 1 }, esc, icon));
});
