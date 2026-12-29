import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { forbidden } from '@/lib/errors';
import { staffOrThrow } from '@/lib/core';
import { PER_PAGE, WANT_INCLUDE, asked, requirementScope, sees, wantOf } from '@/lib/core-people';

export const dynamic = 'force-dynamic';

const CHIPS: Record<string, any> = {
  open: { status: { in: ['OPEN', 'MATCHING', 'SHARED'] } },
  hold: { status: 'ON_HOLD' },
  done: { status: { in: ['FULFILLED', 'CLOSED'] } },
};

export const GET = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!sees(user, 'requirement')) throw forbidden();
  const { chip, q, digits, page, like } = asked(req);
  const scope = requirementScope(user);
  const where: any = {
    AND: [
      scope,
      CHIPS[chip] ?? {},
      q
        ? {
            OR: [
              { code: like }, { purpose: like }, { notes: like }, { client: { name: like } },
              { locations: { some: { location: { name: like } } } }, { categories: { some: { category: { name: like } } } },
              ...(digits.length >= 4 ? [{ client: { phone: { contains: digits } } }] : []),
            ],
          }
        : {},
    ],
  };
  const names = Object.keys(CHIPS);
  const [rows, total, ...sizes] = await Promise.all([
    prisma.requirement.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PER_PAGE, take: PER_PAGE, include: WANT_INCLUDE }),
    prisma.requirement.count({ where }),
    ...names.map((name) => prisma.requirement.count({ where: { AND: [scope, CHIPS[name]] } })),
  ]);
  return ok({ rows: rows.map(wantOf), total, page, counts: Object.fromEntries(names.map((name, i) => [name, sizes[i]])) });
});
