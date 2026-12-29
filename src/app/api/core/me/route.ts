import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { unauthorized } from '@/lib/errors';
import { signAppSession, staffOrThrow, userOf } from '@/lib/core';

export const dynamic = 'force-dynamic';

/**
 * Who is signed in and what they may do, with a fresh key each time, so a phone in
 * regular use never has to sign in again. A key stops working at once when the
 * account is deactivated or its role changes.
 */
export const GET = route(async () => {
  const user = await staffOrThrow();
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { sessionEpoch: true } });
  if (!row) throw unauthorized();
  const token = await signAppSession({
    sub: user.id,
    name: user.name,
    email: user.email,
    role: user.roleKey,
    consultantId: user.consultantId,
    epoch: row.sessionEpoch,
  });
  return ok({ token, user: userOf(user) });
});
