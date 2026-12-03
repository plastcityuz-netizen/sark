/**
 * Single API entry point: every `/api/**` request is dispatched through the
 * route table in `src/server/routes.ts` (auth, RBAC, audit, error mapping).
 */
import type { NextRequest } from 'next/server';
import { dispatch } from '@/lib/api/http';
import { routes } from '@/server/routes';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Ctx = { params: Promise<{ slug: string[] }> };

async function handle(req: NextRequest, ctx: Ctx) {
  const { slug } = await ctx.params;
  return dispatch(routes, req, slug ?? []);
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
export const DELETE = handle;
