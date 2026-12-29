import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden } from '@/lib/errors';
import { staffOrThrow } from '@/lib/core';
import { PER_PAGE, asked, ownerScope, sees } from '@/lib/core-people';

export const dynamic = 'force-dynamic';

const LIVE = { listings: { some: { status: 'PUBLISHED' as const, visibility: 'PUBLIC' as const } } };

export const GET = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!sees(user, 'owner')) throw forbidden();
  const { chip, q, digits, page, like } = asked(req);
  const phones = can(user, 'owner.contact.view');
  const scope = ownerScope(user);
  const live = { properties: { some: LIVE } };
  const where: any = {
    AND: [
      scope,
      chip === 'live' ? live : {},
      q ? { OR: [{ name: like }, { code: like }, ...(digits.length >= 4 && phones ? [{ phone: { contains: digits } }] : [])] } : {},
    ],
  };
  const [rows, total, all, withLive] = await Promise.all([
    prisma.owner.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PER_PAGE, take: PER_PAGE,
      select: { id: true, name: true, phone: true, whatsapp: true, createdAt: true, _count: { select: { properties: true } }, properties: { where: LIVE, select: { id: true } } },
    }),
    prisma.owner.count({ where }),
    prisma.owner.count({ where: scope }),
    prisma.owner.count({ where: { AND: [scope, live] } }),
  ]);
  return ok({
    rows: rows.map((o) => ({
      id: o.id, name: o.name, phone: phones ? o.phone : null, whatsapp: phones ? o.whatsapp : null, createdAt: o.createdAt, count: o._count.properties, live: o.properties.length,
    })),
    total, page, counts: { all, live: withLive },
  });
});
