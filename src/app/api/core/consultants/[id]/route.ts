import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden, notFound } from '@/lib/errors';
import { staffOrThrow } from '@/lib/core';
import { ROW_INCLUDE, propertyScope, rowOf, seesStock } from '@/lib/core-stock';
import { DEAL_INCLUDE, dealOf, dealScope, emptied, sees } from '@/lib/core-people';

export const dynamic = 'force-dynamic';

export const GET = route(async (_req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!sees(user, 'consultant')) throw forbidden();
  const c = await prisma.consultant.findUnique({ where: { id: params.id } });
  if (!c) throw notFound('Consultant not found');
  const [listings, deals] = await Promise.all([
    seesStock(user)
      ? prisma.listing.findMany({ where: { property: { AND: [{ consultantId: c.id, isArchived: false }, propertyScope(user)] } }, orderBy: { createdAt: 'desc' }, take: 60, include: ROW_INCLUDE })
      : [],
    sees(user, 'deal') ? prisma.deal.findMany({ where: { AND: [{ consultantId: c.id }, dealScope(user)] }, orderBy: { updatedAt: 'desc' }, take: 20, include: DEAL_INCLUDE }) : [],
  ]);
  const now = new Date();
  return ok({
    id: c.id, code: c.code, name: c.contactName, firm: c.firmName === c.contactName ? null : c.firmName, phone: c.phone, whatsapp: c.whatsapp, email: c.email, city: c.city, notes: c.notes,
    createdAt: c.createdAt, canEdit: can(user, 'consultant.edit'),
    properties: listings.map((l) => rowOf(l, now)), deals: deals.map((d) => dealOf(d, user)),
  });
});

/** Empties boxes of one consultant. */
export const PATCH = route(async (req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!can(user, 'consultant.edit')) throw forbidden();
  const data = await emptied(req, ['whatsapp', 'email', 'city', 'notes']);
  await prisma.consultant.update({ where: { id: params.id }, data });
  return ok({ saved: true });
});
