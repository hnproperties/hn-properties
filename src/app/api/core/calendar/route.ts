import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { forbidden } from '@/lib/errors';
import {
  DAY, FOLLOW_UP_INCLUDE, VISIT_INCLUDE, byTime, callJob, dayFrom, leadScope, seesLeads, seesVisits, staffOrThrow, startOfDayIST, visitJob, visitScope,
} from '@/lib/core';

export const dynamic = 'force-dynamic';

const OPEN_VISITS = ['REQUESTED', 'SCHEDULED', 'CONFIRMED', 'RESCHEDULED'] as any;

/** Calls and visits still to do: everything left from before today, and one week from the given day. */
export const GET = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  const leads = seesLeads(user);
  const visits = seesVisits(user);
  if (!leads && !visits) throw forbidden();

  const today = startOfDayIST();
  const from = dayFrom(req.nextUrl.searchParams.get('from')) ?? today;
  const to = new Date(from.getTime() + 7 * DAY);
  const mine = leadScope(user);
  const myVisits = visitScope(user);

  const [lateCalls, lateVisits, calls, trips] = await Promise.all([
    leads ? prisma.followUp.findMany({ where: { ...mine, isDone: false, dueAt: { lt: today } }, orderBy: { dueAt: 'asc' }, take: 50, include: FOLLOW_UP_INCLUDE }) : [],
    visits ? prisma.siteVisit.findMany({ where: { ...myVisits, status: { in: OPEN_VISITS }, scheduledAt: { lt: today } }, orderBy: { scheduledAt: 'asc' }, take: 50, include: VISIT_INCLUDE }) : [],
    leads ? prisma.followUp.findMany({ where: { ...mine, isDone: false, dueAt: { gte: from, lt: to } }, orderBy: { dueAt: 'asc' }, take: 200, include: FOLLOW_UP_INCLUDE }) : [],
    visits ? prisma.siteVisit.findMany({ where: { ...myVisits, status: { in: OPEN_VISITS }, scheduledAt: { gte: from, lt: to } }, orderBy: { scheduledAt: 'asc' }, take: 200, include: VISIT_INCLUDE }) : [],
  ]);

  return ok({
    overdue: [...lateCalls.map((c) => callJob(c, user)), ...lateVisits.map((v) => visitJob(v, user))].sort(byTime),
    jobs: [...calls.map((c) => callJob(c, user)), ...trips.map((v) => visitJob(v, user))].sort(byTime),
  });
});
