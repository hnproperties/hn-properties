import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { forbidden } from '@/lib/errors';
import { staffOrThrow } from '@/lib/core';
import { FULL_INCLUDE, WAITING, fullOf, propertyScope, seesStock } from '@/lib/core-stock';

export const dynamic = 'force-dynamic';

/** Properties waiting for a decision, the longest wait first. */
export const GET = route(async () => {
  const user = await staffOrThrow();
  if (!seesStock(user)) throw forbidden();
  const waiting = await prisma.listing.findMany({
    where: { status: { in: WAITING as any }, property: { AND: [{ isArchived: false }, propertyScope(user)] } },
    orderBy: { createdAt: 'asc' },
    take: 50,
    select: { id: true, property: { include: FULL_INCLUDE } },
  });
  return ok({ rows: waiting.map((row) => fullOf(row.property, row.id, user)) });
});
