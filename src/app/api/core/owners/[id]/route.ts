import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden, notFound } from '@/lib/errors';
import { staffOrThrow } from '@/lib/core';
import { ROW_INCLUDE, propertyScope, rowOf, seesStock } from '@/lib/core-stock';
import { DEAL_INCLUDE, PLANNED_INCLUDE, dealOf, dealScope, emptied, ownerScope, plannedOf, sees } from '@/lib/core-people';

export const dynamic = 'force-dynamic';

export const GET = route(async (_req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!sees(user, 'owner')) throw forbidden();
  const o = await prisma.owner.findFirst({
    where: { AND: [{ id: params.id }, ownerScope(user)] },
    include: {
      ...PLANNED_INCLUDE,
      deals: { where: dealScope(user), orderBy: { updatedAt: 'desc' }, take: 10, include: DEAL_INCLUDE },
      assignedTo: { select: { id: true, name: true } },
    },
  });
  if (!o) throw notFound('Owner not found');
  const listings = seesStock(user)
    ? await prisma.listing.findMany({ where: { property: { AND: [{ ownerId: o.id, isArchived: false }, propertyScope(user)] } }, orderBy: { createdAt: 'desc' }, take: 60, include: ROW_INCLUDE })
    : [];
  const phones = can(user, 'owner.contact.view');
  const now = new Date();
  return ok({
    id: o.id, code: o.code, name: o.name,
    phone: phones ? o.phone : null, altPhone: phones ? o.altPhone : null, whatsapp: phones ? o.whatsapp : null, email: phones ? o.email : null,
    address: phones ? o.address : null, notes: phones ? o.notes : null,
    createdAt: o.createdAt, assignedTo: o.assignedTo && o.assignedTo.id !== user.id ? o.assignedTo.name : null,
    // Without the number on show, a save would write over details this person cannot see.
    canEdit: can(user, 'owner.edit') && phones,
    planned: plannedOf(o, user),
    properties: listings.map((l) => rowOf(l, now)),
    deals: sees(user, 'deal') ? o.deals.map((d) => dealOf(d, user)) : [],
  });
});

/** Empties boxes of one owner. */
export const PATCH = route(async (req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!can(user, 'owner.edit') || !can(user, 'owner.contact.view')) throw forbidden();
  const data = await emptied(req, ['altPhone', 'whatsapp', 'email', 'address', 'notes']);
  const done = await prisma.owner.updateMany({ where: { AND: [{ id: params.id }, ownerScope(user)] }, data });
  if (!done.count) throw notFound('Owner not found');
  return ok({ saved: true });
});
