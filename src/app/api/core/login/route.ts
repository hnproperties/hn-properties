import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyPassword } from '@/lib/auth';
import { loginSchema } from '@/lib/validators';
import { route, ok, readJson, parse, clientIp } from '@/lib/api';
import { audit } from '@/lib/audit';
import { isThrottled, clearFailures } from '@/lib/login-throttle';
import { ApiError } from '@/lib/errors';
import { signAppSession } from '@/lib/core';

export const dynamic = 'force-dynamic';

/** Sign-in for the HN Core phone app. The same checks and limits as the CRM's own sign-in. */
export const POST = route(async (req: NextRequest) => {
  const { email, password } = parse(loginSchema, await readJson(req));
  const ip = clientIp(req);
  const wrong = () => new ApiError(401, 'Email or password is incorrect');

  if (await isThrottled(email, ip)) {
    await audit({ action: 'auth.login.blocked', entityType: 'user', summary: email.toLowerCase(), ip });
    throw wrong();
  }

  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() }, include: { role: true } });
  // Partner accounts get the same answer as a wrong password: this app is for staff.
  if (!user || !user.isActive || user.role.key === 'PARTNER' || !(await verifyPassword(password, user.passwordHash))) {
    await audit({ action: 'auth.login.failed', entityType: 'user', summary: email.toLowerCase(), ip });
    throw wrong();
  }
  await clearFailures(email);

  const token = await signAppSession({
    sub: user.id,
    name: user.name,
    email: user.email,
    role: user.role.key,
    consultantId: user.consultantId,
    epoch: user.sessionEpoch,
  });

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await audit({ action: 'auth.login', entityType: 'user', entityId: user.id, entityCode: user.code, summary: 'HN Core app', ip });
  return ok({ token });
});
