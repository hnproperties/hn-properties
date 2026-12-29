import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import {
  DAY, FOLLOW_UP_INCLUDE, LEAD_INCLUDE, STAGES, VISIT_INCLUDE,
  byTime, callJob, leadOf, leadScope, seesLeads, seesVisits, staffOrThrow, startOfDayIST, visitJob, visitScope,
} from '@/lib/core';

export const dynamic = 'force-dynamic';

const OPEN_VISITS = ['REQUESTED', 'SCHEDULED', 'CONFIRMED', 'RESCHEDULED'] as any;

/** Everything on the app's first page. Every number covers only what this person may see. */
export const GET = route(async () => {
  const user = await staffOrThrow();
  const now = new Date();
  const today = startOfDayIST(now);
  const tomorrow = new Date(today.getTime() + DAY);
  const leads = seesLeads(user);
  const visits = seesVisits(user);
  const mine = leadScope(user);
  const myVisits = visitScope(user);

  const seesStock = can(user, 'property.view') || can(user, 'property.view.all');
  const stock = can(user, 'property.view.all') ? {} : { property: { OR: [{ assignedToId: user.id }, { createdById: user.id }] } };
  const seesWants = can(user, 'requirement.view') || can(user, 'requirement.view.all');
  const wants = can(user, 'requirement.view.all') ? {} : { OR: [{ assignedToId: user.id }, { client: { assignedToId: user.id } }] };

  const [
    lateCalls, lateVisits, callsToday, visitsToday, newLeads, allLeads, late, calls, trips, latest,
    review, ownerRequests, requirements, sale, rent, hot, expiring,
  ] = await Promise.all([
    leads ? prisma.followUp.count({ where: { ...mine, isDone: false, dueAt: { lt: now } } }) : 0,
    visits ? prisma.siteVisit.count({ where: { ...myVisits, status: { in: OPEN_VISITS }, scheduledAt: { lt: today } } }) : 0,
    leads ? prisma.followUp.count({ where: { ...mine, isDone: false, dueAt: { gte: today, lt: tomorrow } } }) : 0,
    visits ? prisma.siteVisit.count({ where: { ...myVisits, status: { in: OPEN_VISITS }, scheduledAt: { gte: today, lt: tomorrow } } }) : 0,
    leads ? prisma.lead.count({ where: { ...mine, status: 'NEW' } }) : 0,
    leads ? prisma.lead.count({ where: { ...mine, status: { notIn: [...STAGES.won, ...STAGES.lost] as any } } }) : 0,
    // At most two late ones, so that a long backlog never hides what is planned for today.
    leads
      ? prisma.followUp.findMany({ where: { ...mine, isDone: false, dueAt: { lt: now } }, orderBy: { dueAt: 'desc' }, take: 2, include: FOLLOW_UP_INCLUDE })
      : [],
    leads
      ? prisma.followUp.findMany({ where: { ...mine, isDone: false, dueAt: { gte: now, lt: tomorrow } }, orderBy: { dueAt: 'asc' }, take: 5, include: FOLLOW_UP_INCLUDE })
      : [],
    visits
      ? prisma.siteVisit.findMany({ where: { ...myVisits, status: { in: OPEN_VISITS }, scheduledAt: { gte: today, lt: tomorrow } }, orderBy: { scheduledAt: 'asc' }, take: 5, include: VISIT_INCLUDE })
      : [],
    leads ? prisma.lead.findMany({ where: { ...mine, status: 'NEW' }, orderBy: { createdAt: 'desc' }, take: 4, include: LEAD_INCLUDE }) : [],
    seesStock ? prisma.listing.count({ where: { ...stock, status: { in: ['SUBMITTED', 'UNDER_VERIFICATION'] } } }) : 0,
    can(user, 'property.edit') ? prisma.ownerStatusRequest.count({ where: { state: 'PENDING' } }) : 0,
    seesWants ? prisma.requirement.count({ where: { ...wants, status: 'OPEN', viewedAt: null } }) : 0,
    seesStock ? prisma.listing.count({ where: { ...stock, status: 'PUBLISHED', listingType: 'SALE' } }) : 0,
    seesStock ? prisma.listing.count({ where: { ...stock, status: 'PUBLISHED', listingType: { in: ['RENT', 'LEASE'] } } }) : 0,
    seesStock
      ? prisma.listing.count({ where: { ...stock, status: 'PUBLISHED', isHotDeal: true, OR: [{ hotDealUntil: null }, { hotDealUntil: { gte: now } }] } })
      : 0,
    seesStock ? prisma.listing.count({ where: { ...stock, status: 'PUBLISHED', expiresAt: { gte: now, lte: new Date(today.getTime() + 14 * DAY) } } }) : 0,
  ]);

  return ok({
    counts: { overdue: lateCalls + lateVisits, callsToday, visitsToday, newLeads },
    next: [...late, ...calls].map((c) => callJob(c, user)).concat(trips.map((v) => visitJob(v, user))).sort(byTime).slice(0, 6),
    waiting: { review, ownerRequests, requirements },
    leads: latest.map((l) => leadOf(l, now)),
    openLeads: allLeads,
    website: seesStock ? { sale, rent, hot, expiring } : null,
  });
});
