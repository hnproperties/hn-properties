import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { forbidden } from '@/lib/errors';
import { LEAD_INCLUDE, STAGES, leadOf, leadScope, seesLeads, staffOrThrow } from '@/lib/core';

export const dynamic = 'force-dynamic';

const PER_PAGE = 25;

/** Leads by stage, newest first, with how many sit in each stage. */
export const GET = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!seesLeads(user)) throw forbidden();

  const params = req.nextUrl.searchParams;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const stage = STAGES[params.get('stage') ?? ''];
  const q = (params.get('q') ?? '').trim().slice(0, 80);
  // A number may be typed with spaces or +91, but is stored as plain digits.
  const digits = q.replace(/\D/g, '').slice(-10);

  const scope = leadScope(user);
  const where: any = {
    AND: [
      scope,
      stage ? { status: { in: stage } } : {},
      q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { code: { contains: q, mode: 'insensitive' } },
              { listing: { publicId: { contains: q, mode: 'insensitive' } } },
              { listing: { publicTitle: { contains: q, mode: 'insensitive' } } },
              ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : []),
            ],
          }
        : {},
    ],
  };

  const [rows, total, byStatus] = await Promise.all([
    prisma.lead.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PER_PAGE, take: PER_PAGE, include: LEAD_INCLUDE }),
    prisma.lead.count({ where }),
    prisma.lead.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
  ]);

  const counts = Object.fromEntries(
    Object.entries(STAGES).map(([key, statuses]) => [
      key,
      byStatus.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0),
    ]),
  );
  const now = new Date();
  return ok({ rows: rows.map((l) => leadOf(l, now)), total, page, counts });
});
