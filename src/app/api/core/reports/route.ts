import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden } from '@/lib/errors';
import { STAGES, staffOrThrow } from '@/lib/core';

export const dynamic = 'force-dynamic';

const IST = 5.5 * 3600_000;

/** The first moment of the period in India, and of the one before it for comparing. */
function span(period: string, now = new Date()): { from: Date; before: Date } | null {
  const local = new Date(now.getTime() + IST);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const at = (year: number, month: number) => new Date(Date.UTC(year, month, 1) - IST);
  if (period === 'month') return { from: at(y, m), before: at(y, m - 1) };
  if (period === 'quarter') return { from: at(y, m - 2), before: at(y, m - 5) };
  // The business year runs from April.
  if (period === 'year') {
    const start = m >= 3 ? y : y - 1;
    return { from: at(start, 3), before: at(start - 1, 3) };
  }
  return null;
}

/** Totals only: no names of clients or owners. */
export const GET = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!can(user, 'report.view')) throw forbidden();
  const range = span(req.nextUrl.searchParams.get('period') ?? 'month');
  const now = new Date();
  // The part of the earlier period that is as long as this one so far, so a new month is not set against a full one.
  const same = range && new Date(Math.min(range.before.getTime() + (now.getTime() - range.from.getTime()), range.from.getTime()));
  const inside = range ? { gte: range.from } : undefined;
  const earlier = range ? { gte: range.before, lt: same! } : undefined;
  const money = can(user, 'deal.commission.view');

  const [leads, leadsBefore, visits, visitsBefore, deals, dealsBefore, sources, statuses, received, expected, sale, rent, best, people, perLead, perVisit, perDeal] = await Promise.all([
    prisma.lead.count({ where: { createdAt: inside } }),
    range ? prisma.lead.count({ where: { createdAt: earlier } }) : 0,
    prisma.siteVisit.count({ where: { status: 'COMPLETED', scheduledAt: inside } }),
    range ? prisma.siteVisit.count({ where: { status: 'COMPLETED', scheduledAt: earlier } }) : 0,
    prisma.deal.count({ where: { stage: 'CLOSED_WON', updatedAt: inside } }),
    range ? prisma.deal.count({ where: { stage: 'CLOSED_WON', updatedAt: earlier } }) : 0,
    prisma.lead.groupBy({ by: ['sourceType'], where: { createdAt: inside }, _count: { _all: true } }),
    prisma.lead.groupBy({ by: ['status'], where: { createdAt: inside }, _count: { _all: true } }),
    money ? prisma.commission.aggregate({ _sum: { amount: true }, where: { isReceived: true, consultantId: null, receivedAt: inside } }) : null,
    money ? prisma.commission.aggregate({ _sum: { amount: true }, where: { isReceived: false, consultantId: null, deal: { stage: { not: 'CLOSED_LOST' } } } }) : null,
    prisma.listing.count({ where: { status: 'PUBLISHED', visibility: 'PUBLIC', listingType: 'SALE' } }),
    prisma.listing.count({ where: { status: 'PUBLISHED', visibility: 'PUBLIC', listingType: { in: ['RENT', 'LEASE'] } } }),
    prisma.lead.groupBy({ by: ['listingId'], where: { createdAt: inside, listingId: { not: null } }, _count: { _all: true }, orderBy: { _count: { listingId: 'desc' } }, take: 5 }),
    prisma.user.findMany({ where: { isActive: true, role: { key: { not: 'PARTNER' } } }, select: { id: true, name: true } }),
    prisma.lead.groupBy({ by: ['assignedToId'], where: { createdAt: inside, assignedToId: { not: null } }, _count: { _all: true } }),
    prisma.siteVisit.groupBy({ by: ['agentId'], where: { status: 'COMPLETED', scheduledAt: inside, agentId: { not: null } }, _count: { _all: true } }),
    prisma.deal.groupBy({ by: ['agentId'], where: { stage: 'CLOSED_WON', updatedAt: inside, agentId: { not: null } }, _count: { _all: true } }),
  ]);

  const homes = best.length ? await prisma.listing.findMany({ where: { id: { in: best.map((b) => b.listingId!) } }, select: { id: true, publicTitle: true } }) : [];
  const count = (rows: any[], key: string, id: string) => rows.find((r) => r[key] === id)?._count._all ?? 0;

  return ok({
    compared: !!range,
    leads: { now: leads, before: leadsBefore },
    visits: { now: visits, before: visitsBefore },
    deals: { now: deals, before: dealsBefore },
    feeReceived: received ? Number(received._sum.amount ?? 0) : null,
    feeExpected: expected ? Number(expected._sum.amount ?? 0) : null,
    onSale: sale,
    onRent: rent,
    sources: sources.map((r) => ({ key: r.sourceType, n: r._count._all })).sort((a, b) => b.n - a.n),
    stages: Object.entries(STAGES).map(([key, list]) => ({ key, n: statuses.filter((r) => list.includes(r.status)).reduce((sum, r) => sum + r._count._all, 0) })),
    best: best.flatMap((b) => {
      const home = homes.find((h) => h.id === b.listingId);
      return home ? [{ id: home.id, title: home.publicTitle, n: b._count._all }] : [];
    }),
    people: people
      .map((p) => ({ id: p.id, name: p.name, leads: count(perLead, 'assignedToId', p.id), visits: count(perVisit, 'agentId', p.id), deals: count(perDeal, 'agentId', p.id) }))
      .filter((p) => p.leads + p.visits + p.deals > 0)
      .sort((a, b) => b.deals - a.deals || b.visits - a.visits || b.leads - a.leads),
  });
});
