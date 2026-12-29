import { SignJWT, importPKCS8 } from 'jose';
import { prisma } from './prisma';
import type { PushPayload } from './push';

/**
 * Firebase Cloud Messaging (HTTP v1) for the native Android app.
 *
 * The browser apps keep using Web Push (lib/push.ts). The native app registers an
 * FCM token instead (AppDevice), and push.ts calls these alongside its own
 * delivery, so every existing notification point reaches both without changes.
 *
 * Credentials: FIREBASE_SERVICE_ACCOUNT holds the service-account JSON downloaded
 * from Firebase (Project settings → Service accounts). Like push.ts, nothing here
 * throws: a notification failing must never break the save that triggered it.
 *
 * Messages are sent as data only, with high priority, so the app always builds the
 * notification itself — on its own channel, with sound and a heads-up banner —
 * rather than Android showing a plain one when the app is in the background.
 */

type ServiceAccount = { project_id: string; client_email: string; private_key: string };

let account: ServiceAccount | null | undefined;
let cachedToken: { value: string; expires: number } | null = null;

function serviceAccount(): ServiceAccount | null {
  if (account !== undefined) return account;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    account = null;
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as ServiceAccount;
    account = parsed.project_id && parsed.client_email && parsed.private_key ? parsed : null;
  } catch (error) {
    console.error('[fcm] FIREBASE_SERVICE_ACCOUNT is not valid JSON', error);
    account = null;
  }
  return account;
}

/** A short-lived Google access token for FCM, cached until shortly before it expires. */
async function accessToken(sa: ServiceAccount): Promise<string | null> {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.value;

  const key = await importPKCS8(sa.private_key, 'RS256');
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(sa.client_email)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    cache: 'no-store',
  });
  if (!response.ok) {
    console.error('[fcm] could not get an access token', response.status, await response.text().catch(() => ''));
    return null;
  }
  const body = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) return null;
  cachedToken = { value: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return body.access_token;
}

type DeviceRow = { id: string; token: string };

async function deliver(devices: DeviceRow[], payload: PushPayload): Promise<void> {
  if (!devices.length) return;
  const sa = serviceAccount();
  if (!sa) return; // Not configured yet: the browser channel still works.

  let token: string | null;
  try {
    token = await accessToken(sa);
  } catch (error) {
    console.error('[fcm] access token failed', error);
    return;
  }
  if (!token) return;

  const data: Record<string, string> = { title: payload.title };
  if (payload.body) data.body = payload.body;
  if (payload.href) data.href = payload.href;
  if (payload.tag) data.tag = payload.tag;
  if (payload.kind) data.kind = payload.kind;

  const url = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
  const dead: string[] = [];

  // In small batches so a large broadcast doesn't open hundreds of requests at once.
  for (let i = 0; i < devices.length; i += 25) {
    const batch = devices.slice(i, i + 25);
    await Promise.allSettled(
      batch.map(async (device) => {
        const response = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: { token: device.token, data, android: { priority: 'HIGH', ttl: '86400s' } },
          }),
          cache: 'no-store',
        });
        if (response.ok) return;
        const text = await response.text().catch(() => '');
        // The app was uninstalled or the token rotated: forget this device.
        if (response.status === 404 || text.includes('UNREGISTERED') || text.includes('registration token is not a valid')) {
          dead.push(device.id);
        } else {
          console.error('[fcm] send failed', response.status, text.slice(0, 300));
        }
      }),
    );
  }

  if (dead.length) {
    await prisma.appDevice.deleteMany({ where: { id: { in: dead } } }).catch(() => undefined);
  }
}

/** "Your property" updates to owners signed in on the app. Keyed by OwnerAccount.id. */
export async function sendFcmToOwners(ownerAccountIds: string[], payload: PushPayload): Promise<void> {
  try {
    if (!ownerAccountIds.length || !serviceAccount()) return;
    const devices = await prisma.appDevice.findMany({
      where: { ownerAccountId: { in: ownerAccountIds } },
      select: { id: true, token: true },
    });
    await deliver(devices, payload);
  } catch (error) {
    console.error('[fcm] owner send failed', error);
  }
}

/** The mark that ties an HN Core phone to the member of staff signed in on it. Kept with the device's categories. */
export const staffMark = (userId: string) => `user:${userId}`;

/** Staff signed in on the HN Core app. Keyed by User.id. */
export async function sendFcmToUsers(userIds: string[], payload: PushPayload): Promise<void> {
  try {
    if (!userIds.length || !serviceAccount()) return;
    // Someone who has left keeps their name on old work, but must not go on hearing about it.
    const active = await prisma.user.findMany({ where: { id: { in: userIds }, isActive: true }, select: { id: true } });
    if (!active.length) return;
    const devices = await prisma.appDevice.findMany({
      where: { app: 'core', categories: { hasSome: active.map((u) => staffMark(u.id)) } },
      select: { id: true, token: true },
    });
    await deliver(devices, payload);
  } catch (error) {
    console.error('[fcm] staff send failed', error);
  }
}

/** Broadcast to every app install that opted into a category ('LISTINGS' | 'HOT_DEALS'). */
export async function sendFcmToCategory(category: string, payload: PushPayload): Promise<void> {
  try {
    if (!serviceAccount()) return;
    const devices = await prisma.appDevice.findMany({
      where: { categories: { has: category } },
      select: { id: true, token: true },
    });
    await deliver(devices, payload);
  } catch (error) {
    console.error('[fcm] broadcast failed', error);
  }
}
