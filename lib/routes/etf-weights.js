// @ts-check
// ETF 國家比重自動更新的入口：開 App 時叫一次（伺服器自己決定要不要去查、在背景做），與擁有者核對後的決定。

import { Router } from 'express';
import { decideEtfWeights, startEtfWeightsRefresh } from '../services/etf-weights.js';
import { wrapRoute } from './route-helpers.js';

export const etfWeightsRoutes = Router();

etfWeightsRoutes.post('/api/etf-weights/refresh-auto', wrapRoute(async (_req, res) => {
  res.json(await startEtfWeightsRefresh());
}));

etfWeightsRoutes.post('/api/etf-weights/decide', wrapRoute(async (req, res) => {
  res.json(await decideEtfWeights(req.body));
}));
