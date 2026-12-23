// @ts-check
// 考題自己的規矩：開的伺服器只聽本機、用完的暫存帳本收乾淨。只看寫法，本檔不守：用別種寫法開伺服器；根本沒寫清理清單的考題；留下別種檔案。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';

const DIR = new URL('./', import.meta.url);
const AGAIN = '再跑 node --test test/test-hygiene.test.js';
const LISTEN = /\.listen\(0[^)\n]{0,20}/g;
const LISTS = /for \(const \w+ of \[[^\]]*'-wal'[^\]]*\]\)(?=[^;]{0,120}?\brm(?:Sync)?\()/g;
/** 交給 TypeScript 去掉註解、重新排版再比：註解裡寫的不算數，換行寫的也比得到。 @param {string} raw */
const bare = raw => ts.transpileModule(raw, { compilerOptions: { removeComments: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).outputText;
/** 考題與 test/helpers/ 裡（本檔除外）提到伺服器或帳本檔的每一支。 */
const sources = ['./', './helpers/'].flatMap(at => readdirSync(new URL(at, DIR)).filter(f => f.endsWith('.js') && f !== 'test-hygiene.test.js').map(f => at + f))
  .map(file => ({ file, raw: readFileSync(new URL(file, DIR), 'utf8') })).filter(({ raw }) => /\.listen\(|-wal/.test(raw)).map(({ file, raw }) => ({ file, code: bare(raw) }));
/** 符合 pattern 的每一段（檔名與原文）。 @param {RegExp} pattern */
const found = pattern => sources.flatMap(({ file, code }) => [...code.matchAll(pattern)].map(m => `${file}：${m[0]}`));

test('比對之前先去掉註解：寫在註解裡的尾碼不算有清、註解裡的伺服器不算有開，清理寫成好幾行也比得到', () => {
  const probe = bare("// server.listen(0)\nfor (const s of ['', '-wal', /* '.pre-ledger-migration.bak' */]) {\n  try {\n    rmSync(file + s);\n  } catch {}\n}\n");
  assert.deepEqual([probe.match(LISTEN), [...probe.matchAll(LISTS)].map(m => m[0].includes('.pre-ledger'))], [null, [false]], `查本檔的 bare 與 LISTS，${AGAIN}`);
});

test('考題開的伺服器都指名 127.0.0.1（不指名時，請求可能打到同一台機器上別人先開的那一個）', () => {
  const all = found(LISTEN);
  assert.ok(all.length > 10 && all.some(x => x.startsWith('./helpers/')), `幾乎沒掃到、或沒掃到 helpers＝掃錯地方：查本檔的 sources，${AGAIN}`);
  const bad = all.filter(x => !x.includes(".listen(0, '127.0.0.1'"));
  assert.deepEqual(bad, [], `這幾處改成 .listen(0, '127.0.0.1')，${AGAIN}：\n${bad.join('\n')}`);
});

test('清暫存帳本的清單都有搬家備份的尾碼（少了它，每跑一次就在系統暫存區多留一份）', () => {
  // 帶 '-journal' 的不算：那一份清的是考題自己另外開的資料庫檔，不是帳本，不會搬家
  const lists = found(LISTS).filter(x => !x.includes("'-journal'"));
  assert.ok(lists.length > 40, `只掃到 ${lists.length} 份清單＝掃錯地方：查本檔的 sources，${AGAIN}`);
  const bad = lists.filter(x => !x.includes("'.pre-ledger-migration.bak'"));
  assert.deepEqual(bad, [], `這幾份清單補上 '.pre-ledger-migration.bak'，${AGAIN}：\n${bad.join('\n')}`);
});
