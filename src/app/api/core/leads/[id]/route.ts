import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { ok, parse, readJson, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden, notFound } from '@/lib/errors';
import {
  FOLLOW_UP_INCLUDE, LEAD_INCLUDE, VISIT_INCLUDE, byTime, callJob, leadOf, leadScope, seesLeads, staffOrThrow, visitJob,
} from '@/lib/core';

export const dynamic = 'force-dynamic';

const words = (status: string) => status.toLowerCase().replace(/^closed_/, '').replace(/_/g, ' ');

/** One lead with what is planned and what has happened. */
export const GET = route(async (_req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!seesLeads(user)) throw forbidden();

  const lead = await prisma.lead.findFirst({ where: { AND: [{ id: params.id }, leadScope(user)] }, include: LEAD_INCLUDE });
  if (!lead) throw notFound('Lead not found');

  const [calls, visits, notes] = await Promise.all([
    prisma.followUp.findMany({ where: { leadId: lead.id }, orderBy: { dueAt: 'desc' }, take: 40, include: FOLLOW_UP_INCLUDE }),
    prisma.siteVisit.findMany({ where: { leadId: lead.id }, orderBy: { scheduledAt: 'desc' }, take: 40, include: VISIT_INCLUDE }),
    prisma.activity.findMany({
      where: { entityType: 'lead', entityId: lead.id },
      orderBy: { createdAt: 'desc' },
      take: 60,
      select: { id: true, action: true, detail: true, createdAt: true, user: { select: { name: true } } },
    }),
  ]);

  const open = ['REQUESTED', 'SCHEDULED', 'CONFIRMED', 'RESCHEDULED'];
  const planned = [
    ...calls.filter((c) => !c.isDone).map((c) => callJob(c, user)),
    ...visits.filter((v) => open.includes(v.status)).map((v) => visitJob(v, user)),
  ].sort(byTime);

  const history = [
    ...notes.map((n) => {
      const to = n.action === 'Status changed' ? n.detail?.split('→')[1]?.trim() : null;
      return {
        id: n.id,
        at: n.createdAt,
        what: to ? `Moved to ${words(to)}` : n.detail ? (n.action === 'Note' ? n.detail : `${n.action}: ${n.detail}`) : n.action,
        by: n.user?.name ?? null,
      };
    }),
    ...calls
      .filter((c) => c.isDone && c.completedAt)
      .map((c) => ({ id: c.id, at: c.completedAt!, what: c.note ? `Follow-up done: ${c.note}` : 'Follow-up done', by: c.assignedTo?.name ?? null })),
    ...visits
      .filter((v) => v.status === 'COMPLETED')
      .map((v) => ({ id: v.id, at: v.scheduledAt, what: v.feedback ? `Visit done: ${v.feedback}` : 'Visit done', by: v.agent?.name ?? null })),
  ];
  // Leads typed in by staff have no "received" line of their own.
  if (!notes.some((n) => /enquiry received/i.test(n.action))) {
    history.push({ id: 'start', at: lead.createdAt, what: 'Lead added', by: null });
  }
  history.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  return ok({
    lead: { ...leadOf(lead), notes: lead.notes, lostReason: lead.lostReason, email: lead.email },
    planned,
    history,
    canEdit: can(user, 'lead.edit'),
  });
});

const clearSchema = z.object({ clear: z.array(z.enum(['notes', 'whatsapp'])).min(1) });

/** Empties a box. The CRM's own route reads an empty box as "leave it as it was". */
export const PATCH = route(async (req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!can(user, 'lead.edit')) throw forbidden();
  const { clear } = parse(clearSchema, await readJson(req));
  const lead = await prisma.lead.findFirst({ where: { AND: [{ id: params.id }, leadScope(user)] }, select: { id: true } });
  if (!lead) throw notFound('Lead not found');
  await prisma.lead.update({ where: { id: lead.id }, data: Object.fromEntries(clear.map((field) => [field, null])) });
  return ok({ saved: true });
});
