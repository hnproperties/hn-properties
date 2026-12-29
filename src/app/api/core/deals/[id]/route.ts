import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden, notFound } from '@/lib/errors';
import { staffOrThrow } from '@/lib/core';
import { DEAL_INCLUDE, dealOf, dealScope, emptied, sees } from '@/lib/core-people';

export const dynamic = 'force-dynamic';

export const GET = route(async (_req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!sees(user, 'deal')) throw forbidden();
  const row = await prisma.deal.findFirst({ where: { AND: [{ id: params.id }, dealScope(user)] }, include: DEAL_INCLUDE });
  if (!row) throw notFound('Deal not found');
  return ok({ ...dealOf(row, user), canEdit: can(user, 'deal.edit'), canClose: can(user, 'property.edit') });
});

/** Empties boxes of one deal. */
export const PATCH = route(async (req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!can(user, 'deal.edit')) throw forbidden();
  const data = await emptied(req, ['buyerId', 'sellerId', 'askingPrice', 'agreedPrice', 'monthlyRent', 'tokenAmount', 'deposit', 'leaseMonths', 'agreementDate', 'registrationDate', 'lostReason', 'notes']);
  const done = await prisma.deal.updateMany({ where: { AND: [{ id: params.id }, dealScope(user)] }, data });
  if (!done.count) throw notFound('Deal not found');
  return ok({ saved: true });
});
