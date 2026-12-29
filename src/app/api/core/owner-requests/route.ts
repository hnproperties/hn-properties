import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden } from '@/lib/errors';
import { staffOrThrow } from '@/lib/core';
import { FULL_INCLUDE, fullOf } from '@/lib/core-stock';
import { OWNER_ASKING } from '@/lib/core-people';

export const dynamic = 'force-dynamic';

/** Properties whose owner says they are sold or rented out, waiting for a call to confirm. */
export const GET = route(async () => {
  const user = await staffOrThrow();
  if (!can(user, 'property.edit')) throw forbidden();
  const asked = await prisma.ownerStatusRequest.findMany({
    where: OWNER_ASKING,
    orderBy: { createdAt: 'asc' },
    take: 50,
    select: { id: true, requested: true, note: true, createdAt: true, property: { include: FULL_INCLUDE } },
  });
  return ok({
    rows: asked.map((row) => ({
      ...fullOf(row.property, null, user),
      form: null,
      ownerRequest: { id: row.id, requested: row.requested, note: row.note, at: row.createdAt },
    })),
  });
});
