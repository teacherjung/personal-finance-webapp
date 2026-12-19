// @ts-check
// 「投資哲學」的寫入口；讀清單走 crud.js 的唯讀 GET。
// 前端只送這一版，舊的由這裡從帳本接上：整份清單讓前端送回來的話，一個忘了重新整理的視窗就會把別的版本蓋掉。

import { Router } from 'express';
import { philosophyMark } from '../../public/modules/investment-philosophy.js';
import { cleanPhilosophy } from '../philosophy.js';
import { addItem, deleteItem, updateItem } from '../repo.js';
import { wrapRoute } from './route-helpers.js';

export const philosophyRoutes = Router();

const refuse = (/** @type {number} */ status, /** @type {string} */ message) => Object.assign(new Error(message), { status });

/** @param {any} body */
function readEntry(body) {
  const { item, errors } = cleanPhilosophy({ title: body?.title, versions: [body?.version] }, { limited: true });
  if (errors.length) throw refuse(400, errors.join('；'));
  return { title: item.title, version: item.versions[0] };
}

philosophyRoutes.post('/api/philosophy', wrapRoute(async (req, res) => {
  const { title, version } = readEntry(req.body);
  res.json(await addItem('philosophy', { title, versions: [version] }));
}));

/** seen＝開視窗時看到的那一則的指紋，跟帳本對不上就不存。fix＝改掉現在這一版，不多留一版。 */
philosophyRoutes.put('/api/philosophy/:id', wrapRoute(async (req, res) => {
  const { title, version } = readEntry(req.body);
  const seen = req.body.seen, fix = req.body.fix === true;   // 開關直接從 req.body 讀：先拆成變數的話，開關的考題掃不到
  const saved = await updateItem('philosophy', req.params.id, { title }, (_db, item, prev) => {
    if (seen !== philosophyMark(prev)) throw refuse(409, '這一則在別的視窗改過了。請先複製打好的字，重新整理後再改一次');
    item.versions = [version, ...prev.versions.slice(fix ? 1 : 0)];
  });
  if (!saved) throw refuse(404, '這一則已經刪掉了，請重新整理');
  res.json(saved);
}));

philosophyRoutes.delete('/api/philosophy/:id', wrapRoute(async (req, res) => {
  await deleteItem('philosophy', req.params.id);
  res.json({ ok: true });
}));
