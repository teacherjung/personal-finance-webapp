// @ts-check
// 每日備份警告的文案、強度與畫法（零相依）。裁決 2026-07-24：
// 備份失敗時 **app 仍可正常使用**，但**畫面必須明顯警告**（不可只記 server log），且**連續失敗要提高警告強度**。
//
// 為什麼是純函式：文案要能被考題釘住——「第 1 次」與「連續 5 次」講的話必須真的不一樣，
// 而且**絕不可在成功時冒出警告**（誤報比不報更糟：使用者會學會忽略它）。

/** 連續失敗幾次以上升級成強警告。 */
export const ESCALATE_AT = 3;

/**
 * 依備份結果算出要不要顯示警告、以及顯示什麼。
 * @param {{created?:boolean, failStreak?:number, error?:string, date?:string}|null|undefined} status
 *   後端 `POST /api/backup/daily` 的回應；抓不到（網路/伺服器沒回）時傳 null＝不警告
 *   （分不出是備份壞了還是伺服器沒開，硬報會變狼來了）。
 * @returns {{show:boolean, level:'warn'|'danger', title:string, body:string, why:string}}
 */
export function backupAlertView(status) {
  const streak = Math.max(0, Number(status?.failStreak) || 0);
  const ok = !status || streak === 0;
  if (ok) return { show: false, level: 'warn', title: '', body: '', why: '' };

  const danger = streak >= ESCALATE_AT;
  const title = danger ? `自動備份已經連續 ${streak} 次失敗` : '今天的自動備份沒有成功';
  const body = danger
    // 強度提高：講清楚連續失敗是什麼意思，並給明確下一步
    ? '這代表最近幾次的自動備份都失敗了。請檢查電腦硬碟空間是否足夠，並到「設定」的「資料備份」按「匯出備份 (JSON)」另存一份，然後重開 app 再看這行字會不會消失。'
    : '資料本身沒有問題、可以照常使用；只是今天這一份備份沒有建立起來。明天，或重開 app 時，會再試一次。';
  const why = String(status?.error || '').slice(0, 300);
  return { show: true, level: danger ? 'danger' : 'warn', title, body, why };
}

/**
 * 把警告畫進 `#backup-alert`（固定貼在內容區最下面），沒有事就藏起來。打開 App 那一次、分頁開過夜那一次共用。
 * @param {HTMLElement|null} box @param {Parameters<typeof backupAlertView>[0]} status
 * @param {(s: string) => string} esc @param {(name: string, size?: number) => string} icon
 */
export function paintBackupAlert(box, status, esc, icon) {
  if (!box) return;
  const v = backupAlertView(status);
  box.hidden = !v.show;
  box.innerHTML = v.show ? `<div class="backup-alert ${v.level}">
    ${icon('alert', 18)}
    <div><b>${esc(v.title)}</b><div>${esc(v.body)}</div>${v.why ? `<div class="backup-alert-why">錯誤訊息：${esc(v.why)}</div>` : ''}</div>
  </div>` : '';
}
