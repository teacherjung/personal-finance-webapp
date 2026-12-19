// @ts-check
// ETF 國家比重自動更新的入口：開 App 時叫一次，伺服器自己決定要不要去查、在背景做。

import { Router } from 'express';
import { startEtfWeightsRefresh } from '../services/etf-weights.js';
import { wrapRoute } from './route-helpers.js';

export const etfWeightsRoutes = Router();

etfWeightsRoutes.post('/api/etf-weights/refresh-auto', wrapRoute(async (_req, res) => {
  res.json(await startEtfWeightsRefresh());
}));
