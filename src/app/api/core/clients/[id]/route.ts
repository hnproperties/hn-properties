import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden, notFound } from '@/lib/errors';
import { LEAD_INCLUDE, leadOf, leadScope, seesLeads, staffOrThrow } from '@/lib/core';
import { DEAL_INCLUDE, PLANNED_INCLUDE, VISITS_INCLUDE, WANT_INCLUDE, clientScope, dealOf, dealScope, emptied, num, plannedOf, sees, wantOf } from '@/lib/core-people';

export const dynamic = 'force-dynamic';

export const GET = route(async (_req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!sees(user, 'client')) throw forbidden();
  const c = await prisma.client.findFirst({
    where: { AND: [{ id: params.id }, clientScope(user)] },
    include: {
      ...PLANNED_INCLUDE,
      siteVisits: VISITS_INCLUDE,
      requirements: { orderBy: { createdAt: 'desc' }, include: WANT_INCLUDE },
      leads: { where: leadScope(user), orderBy: { createdAt: 'desc' }, take: 10, include: LEAD_INCLUDE },
      deals: { where: dealScope(user), orderBy: { updatedAt: 'desc' }, take: 10, include: DEAL_INCLUDE },
      assignedTo: { select: { id: true, name: true } },
    },
  });
  if (!c) throw notFound('Client not found');
  return ok({
    id: c.id, code: c.code, name: c.name, phone: c.phone, whatsapp: c.whatsapp, email: c.email, kind: c.kind,
    budgetMin: num(c.budgetMin), budgetMax: num(c.budgetMax), financing: c.financing, purpose: c.purpose, timeline: c.timeline, notes: c.notes,
    createdAt: c.createdAt, assignedTo: c.assignedTo && c.assignedTo.id !== user.id ? c.assignedTo.name : null,
    canEdit: can(user, 'client.edit'),
    planned: plannedOf(c, user),
    wants: sees(user, 'requirement') ? c.requirements.map(wantOf) : [],
    leads: seesLeads(user) ? c.leads.map((l) => leadOf(l)) : [],
    deals: sees(user, 'deal') ? c.deals.map((d) => dealOf(d, user)) : [],
    visited: c.siteVisits.filter((v) => v.status === 'COMPLETED').map((v) => ({ id: v.id, at: v.scheduledAt, what: v.listing?.publicTitle ?? 'A property', by: v.feedback ?? null })),
  });
});

/** Empties boxes of one client. */
export const PATCH = route(async (req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!can(user, 'client.edit')) throw forbidden();
  const data = await emptied(req, ['whatsapp', 'email', 'budgetMin', 'budgetMax', 'purpose', 'timeline', 'notes']);
  const done = await prisma.client.updateMany({ where: { AND: [{ id: params.id }, clientScope(user)] }, data });
  if (!done.count) throw notFound('Client not found');
  return ok({ saved: true });
});
