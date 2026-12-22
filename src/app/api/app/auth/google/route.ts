import type { NextRequest } from 'next/server';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { prisma } from '@/lib/prisma';
import { clientIp } from '@/lib/api';
import { rateLimit } from '@/lib/rate-limit';
import { hashIp } from '@/lib/audit';
import { createOwnerToken } from '@/lib/owner-session';

export const dynamic = 'force-dynamic';

/**
 * Owner sign-in for the Android app.
 *
 * The website signs owners in with Google's redirect flow and a cookie. The app
 * can't use cookies, so it signs in with Google on the phone (Credential Manager),
 * sends the resulting ID token here, and gets back the same signed owner token the
 * website puts in its cookie. The app then sends that token as a Bearer header.
 *
 * The ID token is verified against Google's published keys, and its audience must
 * be this site's own Google client — so a token minted for some other app can't be
 * replayed here. Account linking is the same rule as the website's callback
 * (api/auth/google/callback): match the CRM owner record on the verified email.
 */

const GOOGLE_KEYS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

export async function POST(req: NextRequest) {
  const key = hashIp(clientIp(req)) ?? 'unknown';
  if (!rateLimit(`app-google:${key}`, 20, 15 * 60 * 1000).allowed) {
    return Response.json({ error: 'Too many attempts — please wait a few minutes' }, { status: 429 });
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) return Response.json({ error: 'Google sign-in is not available' }, { status: 503 });

  let idToken = '';
  try {
    const body = (await req.json()) as { idToken?: unknown };
    idToken = typeof body.idToken === 'string' ? body.idToken : '';
  } catch {
    /* handled below */
  }
  if (!idToken) return Response.json({ error: 'Missing sign-in token' }, { status: 400 });

  let claims: Record<string, unknown>;
  try {
    const { payload } = await jwtVerify(idToken, GOOGLE_KEYS, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: clientId,
    });
    claims = payload as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Google sign-in could not be verified' }, { status: 401 });
  }

  const email = typeof claims.email === 'string' ? claims.email : '';
  const sub = typeof claims.sub === 'string' ? claims.sub : '';
  if (!email || !sub) return Response.json({ error: 'Google sign-in could not be verified' }, { status: 401 });
  // Same rule as the website: an unverified address proves nothing.
  if (claims.email_verified !== true && claims.email_verified !== 'true') {
    return Response.json({ error: 'This Google account email is not verified' }, { status: 403 });
  }
  const name = typeof claims.name === 'string' ? claims.name : null;
  const picture = typeof claims.picture === 'string' ? claims.picture : null;

  const owner = await prisma.owner.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
    select: { id: true },
  });

  const account = await prisma.ownerAccount.upsert({
    where: { email },
    create: {
      email,
      name,
      photoUrl: picture,
      googleSub: sub,
      ownerId: owner?.id ?? null,
      lastAuthMethod: 'GOOGLE',
      lastLoginAt: new Date(),
    },
    update: {
      googleSub: sub,
      name: name ?? undefined,
      lastAuthMethod: 'GOOGLE',
      lastLoginAt: new Date(),
      ...(owner && { ownerId: owner.id }),
    },
    select: { id: true, email: true, name: true, photoUrl: true, ownerId: true, sessionEpoch: true, isActive: true },
  });

  if (!account.isActive) return Response.json({ error: 'This account has been disabled' }, { status: 403 });

  const token = await createOwnerToken({
    sub: account.id,
    email: account.email,
    name: account.name,
    epoch: account.sessionEpoch,
  });

  return Response.json({
    data: {
      token,
      account: { name: account.name, email: account.email, photoUrl: account.photoUrl, linked: !!account.ownerId },
    },
  });
}
