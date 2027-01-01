import type { NextRequest } from 'next/server';
import { clientIp, ok, route } from '@/lib/api';
import { staffOrThrow } from '@/lib/core';
import { lookAt, remove } from '@/lib/core-remove';

export const dynamic = 'force-dynamic';

type Ctx = { params: { what: string; id: string } };

/** What would go, or why it has to stay. Changes nothing. */
export const GET = route(async (_req: NextRequest, { params }: Ctx) => ok(await lookAt(params.what, params.id, await staffOrThrow())));

export const DELETE = route(async (req: NextRequest, { params }: Ctx) => {
  await remove(params.what, params.id, await staffOrThrow(), clientIp(req));
  return ok({ deleted: true });
});
