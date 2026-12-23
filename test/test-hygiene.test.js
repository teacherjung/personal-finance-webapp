// @ts-check
// 考題自己的規矩：開的伺服器只聽本機、用完的暫存帳本收乾淨。只看寫法，本檔不守：用別種寫法開伺服器；根本沒寫清理清單的考題；留下別種檔案。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('./', import.meta.url);
/** 考題與 test/helpers/ 裡（本檔除外），符合 pattern 的每一段（檔名與原文）。 @param {RegExp} pattern */
const found = pattern => ['./', './helpers/'].flatMap(at => readdirSync(new URL(at, DIR)).filter(f => f.endsWith('.js') && f !== 'test-hygiene.test.js')
  .flatMap(f => [...readFileSync(new URL(at + f, DIR), 'utf8').matchAll(pattern)].map(m => `${at}${f}：${m[0]}`)));

test('考題開的伺服器都指名 127.0.0.1（不指名時，請求可能打到同一台機器上別人先開的那一個）', () => {
  const all = found(/\.listen\(0[^)\n]{0,20}/g);
  assert.ok(all.length > 10 && all.some(x => x.startsWith('./helpers/')), '幾乎沒掃到、或沒掃到 helpers＝掃錯地方');
  assert.deepEqual(all.filter(x => !x.includes(".listen(0, '127.0.0.1'")), []);
});

test('清暫存帳本的清單都有搬家備份的尾碼（少了它，每跑一次就在系統暫存區多留一份）', () => {
  // 帶 '-journal' 的不算：那一份清的是考題自己另外開的資料庫檔，不是帳本，不會搬家
  const lists = found(/for \(const \w+ of \[[^\]]*'-wal'[^\]]*\]\)(?=.{0,40}rmSync|\s*\{\s*(?:try \{ )?(?:await )?rm(?:Sync)?\()/g).filter(x => !x.includes("'-journal'"));
  assert.ok(lists.length > 40, `只掃到 ${lists.length} 份清單＝掃錯地方`);
  assert.deepEqual(lists.filter(x => !x.includes("'.pre-ledger-migration.bak'")), []);
});
