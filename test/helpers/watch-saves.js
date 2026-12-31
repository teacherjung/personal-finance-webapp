// 數帳本存了幾次檔：給「停下的時候，一次都不存檔」那一類的考題用。
import { DatabaseSync } from 'node:sqlite';

/** 另開一條連線數存檔：帳本存一次，數字就變一次。存進一模一樣的帳本也看得出來，因為每次存檔都會寫下時間；
 * 時間只記到毫秒，同一毫秒裡存兩次一樣的，SQLite 不算有改，所以每次要數之前先等到下一毫秒。資料檔要先在，才開得起來。 @param {string} file */
export function watchSaves(file) {
  const watcher = new DatabaseSync(file, { readOnly: true });
  const saves = () => {
    for (const now = Date.now(); Date.now() === now;);
    return /** @type {any} */ (watcher.prepare('PRAGMA data_version').get()).data_version;
  };
  return { saves, unwatch: () => watcher.close() };
}
