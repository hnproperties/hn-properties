import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { clientIp, ok, parse, readJson, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { badRequest, forbidden, notFound } from '@/lib/errors';
import { audit } from '@/lib/audit';
import { staffOrThrow } from '@/lib/core';
import { dealScope } from '@/lib/core-people';

export const dynamic = 'force-dynamic';

const schema = z.object({ amount: z.coerce.number().min(0).max(1e12), received: z.boolean() });

/** The company's fee on a deal, and whether it has come in. Counted in the reports. */
export const POST = route(async (req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!can(user, 'deal.edit') || !can(user, 'deal.commission.view')) throw forbidden('Your role cannot change the fee');
  const { amount, received } = parse(schema, await readJson(req));
  const deal = await prisma.deal.findFirst({
    where: { AND: [{ id: params.id }, dealScope(user)] },
    select: { id: true, code: true, commissions: { where: { consultantId: null }, select: { id: true, isReceived: true, receivedAt: true } } },
  });
  if (!deal) throw notFound('Deal not found');
  // Split between several people in the CRM: one figure from the phone must not flatten that.
  if (deal.commissions.length > 1) throw badRequest('This fee is split into parts. Change it on the website.');
  const [row] = deal.commissions;
  const data = { amount, isReceived: received, receivedAt: received ? row?.receivedAt ?? new Date() : null };
  if (!row && amount === 0) return ok({ saved: true });
  if (!row) await prisma.commission.create({ data: { dealId: deal.id, party: 'HN Properties', ...data } });
  else if (amount === 0) await prisma.commission.delete({ where: { id: row.id } });
  else await prisma.commission.update({ where: { id: row.id }, data });
  await audit({ user, action: 'deal.fee', entityType: 'deal', entityId: deal.id, entityCode: deal.code, summary: received ? 'Fee received' : 'Fee expected', ip: clientIp(req) });
  return ok({ saved: true });
});
