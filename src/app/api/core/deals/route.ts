import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden } from '@/lib/errors';
import { staffOrThrow } from '@/lib/core';
import { ACTIVE, DEAL_INCLUDE, PER_PAGE, asked, dealOf, dealScope, sees } from '@/lib/core-people';

export const dynamic = 'force-dynamic';

const CHIPS: Record<string, any> = { active: { stage: { in: ACTIVE } }, closed: { stage: 'CLOSED_WON' }, lost: { stage: 'CLOSED_LOST' } };

export const GET = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!sees(user, 'deal')) throw forbidden();
  const { chip, q, page, like } = asked(req);
  const scope = dealScope(user);
  const where: any = {
    AND: [
      scope,
      CHIPS[chip] ?? {},
      q ? { OR: [{ code: like }, { buyer: { name: like } }, { seller: { name: like } }, { listing: { publicTitle: like } }, { listing: { publicId: like } }] } : {},
    ],
  };
  const names = Object.keys(CHIPS);
  const money = can(user, 'deal.commission.view');
  const [rows, total, going, fee, ...sizes] = await Promise.all([
    prisma.deal.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PER_PAGE, take: PER_PAGE, include: DEAL_INCLUDE }),
    prisma.deal.count({ where }),
    // Rents are a monthly figure, so they are not added to sale prices.
    prisma.deal.findMany({ where: { AND: [scope, CHIPS.active, { dealType: 'SALE' }] }, select: { agreedPrice: true, askingPrice: true } }),
    money
      ? prisma.commission.aggregate({ _sum: { amount: true }, where: { isReceived: false, consultantId: null, deal: { AND: [scope, { stage: { not: 'CLOSED_LOST' } }] } } })
      : null,
    ...names.map((name) => prisma.deal.count({ where: { AND: [scope, CHIPS[name]] } })),
  ]);
  return ok({
    rows: rows.map((d) => dealOf(d, user)),
    total,
    page,
    counts: Object.fromEntries(names.map((name, i) => [name, sizes[i]])),
    going: going.reduce((sum, d) => sum + Number(d.agreedPrice ?? d.askingPrice ?? 0), 0),
    fee: fee ? Number((fee as any)._sum.amount ?? 0) : null,
  });
});
