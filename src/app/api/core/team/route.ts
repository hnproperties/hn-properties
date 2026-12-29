import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden } from '@/lib/errors';
import { STAGES, staffOrThrow } from '@/lib/core';

export const dynamic = 'force-dynamic';

/** Everyone who works here, with what is on their hands now. Partner firms' logins are managed on the website. */
export const GET = route(async () => {
  const user = await staffOrThrow();
  if (!can(user, 'user.manage')) throw forbidden();
  const [rows, roles, leads, homes] = await Promise.all([
    prisma.user.findMany({
      where: { role: { key: { not: 'PARTNER' } } },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      select: { id: true, name: true, email: true, phone: true, isActive: true, lastLoginAt: true, role: { select: { id: true, name: true, rank: true } } },
    }),
    // The website refuses to hand out a role above one's own; those are not offered.
    prisma.role.findMany({ where: { key: { not: 'PARTNER' }, rank: { gte: user.roleRank } }, orderBy: { rank: 'asc' }, select: { id: true, name: true } }),
    prisma.lead.groupBy({ by: ['assignedToId'], where: { status: { notIn: [...STAGES.won, ...STAGES.lost] as any } }, _count: { _all: true } }),
    prisma.listing.groupBy({ by: ['assignedToId'], where: { status: 'PUBLISHED' }, _count: { _all: true } }),
  ]);
  const count = (list: any[], id: string) => list.find((r) => r.assignedToId === id)?._count._all ?? 0;
  return ok({
    roles,
    people: rows.map((p) => ({
      id: p.id, name: p.name, email: p.email, phone: p.phone, isActive: p.isActive, lastLoginAt: p.lastLoginAt, roleId: p.role.id, roleName: p.role.name,
      leads: count(leads, p.id), properties: count(homes, p.id), isMe: p.id === user.id, canEdit: p.role.rank >= user.roleRank,
    })),
  });
});
