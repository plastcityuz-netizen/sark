/**
 * Single API entry point: every `/api/**` request is dispatched through the
 * route table in `src/server/routes.ts` (auth, RBAC, audit, error mapping).
 */
import type { NextRequest } from 'next/server';
import { dispatch, dispatchPublic } from '@/lib/api/http';
import { routes } from '@/server/routes';
import { publicAuthRoutes } from '@/server/routes-auth';
import { webhookRoutes } from '@/server/routes-subscription';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Ctx = { params: Promise<{ slug: string[] }> };

async function handle(req: NextRequest, ctx: Ctx) {
  const { slug } = await ctx.params;
  const segments = slug ?? [];
  // login / register / logout / password recovery / payment webhooks must be reachable without a session
  return (await dispatchPublic({ ...publicAuthRoutes, ...webhookRoutes }, req, segments)) ?? dispatch(routes, req, segments);
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
export const DELETE = handle;
