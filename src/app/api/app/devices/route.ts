import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { clientIp } from '@/lib/api';
import { rateLimit } from '@/lib/rate-limit';
import { hashIp } from '@/lib/audit';
import { currentOwner } from '@/lib/owner-session';

export const dynamic = 'force-dynamic';

const CATEGORIES = ['LISTINGS', 'HOT_DEALS'];

/**
 * The Android app registering its Firebase token and the alerts it wants.
 *
 * Called on every app start, after sign-in or sign-out, and whenever the person
 * changes their alert choices. If an owner is signed in (Bearer token), the device
 * is tied to their account so "your property" updates reach it; signing out sends
 * the same call without the header, which unties it.
 */
export async function POST(req: NextRequest) {
  const key = hashIp(clientIp(req)) ?? 'unknown';
  if (!rateLimit(`app-devices:${key}`, 60, 15 * 60 * 1000).allowed) {
    return Response.json({ error: 'Too many requests' }, { status: 429 });
  }

  let body: { token?: unknown; categories?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Bad request' }, { status: 400 });
  }

  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (token.length < 20 || token.length > 4096) return Response.json({ error: 'Missing device token' }, { status: 400 });

  const categories = Array.isArray(body.categories)
    ? [...new Set(body.categories.filter((c): c is string => typeof c === 'string' && CATEGORIES.includes(c)))]
    : [];

  const account = await currentOwner();

  await prisma.appDevice.upsert({
    where: { token },
    create: { token, categories, ownerAccountId: account?.id ?? null },
    update: { categories, ownerAccountId: account?.id ?? null, lastSeenAt: new Date() },
  });

  return Response.json({ data: { ok: true, signedIn: !!account } });
}
