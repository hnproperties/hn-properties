import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { ok, parse, readJson, route } from '@/lib/api';
import { staffOrThrow } from '@/lib/core';
import { staffMark } from '@/lib/fcm';

export const dynamic = 'force-dynamic';

const schema = z.object({ token: z.string().trim().min(20).max(4096), off: z.boolean().optional() });

/** Ties this phone to the member of staff signed in on it, or forgets it when they sign out. */
export const POST = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  const { token, off } = parse(schema, await readJson(req));
  if (off) {
    await prisma.appDevice.deleteMany({ where: { token, app: 'core' } });
    return ok({ on: false });
  }
  const data = { app: 'core', categories: [staffMark(user.id)], ownerAccountId: null, lastSeenAt: new Date() };
  await prisma.appDevice.upsert({ where: { token }, create: { token, ...data }, update: data });
  return ok({ on: true });
});
