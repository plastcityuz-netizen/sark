/**
 * The complete API route table, merged from the domain modules.
 * Paths are relative to `/api`; `:name` segments are captured as parameters.
 */
import type { RouteTable } from '@/lib/api/http';
import { authRoutes } from './routes-auth';
import { coreRoutes } from './routes-core';
import { tradeRoutes } from './routes-trade';
import { opsRoutes } from './routes-ops';
import { subscriptionRoutes } from './routes-subscription';

export const routes: RouteTable = {
  ...authRoutes,
  ...coreRoutes,
  ...tradeRoutes,
  ...opsRoutes,
  ...subscriptionRoutes,
};
