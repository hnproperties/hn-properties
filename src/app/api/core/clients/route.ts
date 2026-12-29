import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { clientIp, ok, parse, readJson, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden } from '@/lib/errors';
import { nextCode } from '@/lib/ids';
import { audit } from '@/lib/audit';
import { clientSchema } from '@/lib/validators';
import { staffOrThrow } from '@/lib/core';
import { PER_PAGE, asked, clientScope, num, sees } from '@/lib/core-people';

export const dynamic = 'force-dynamic';

const KINDS = ['BUYER', 'TENANT', 'INVESTOR', 'SELLER', 'LANDLORD'];

export const GET = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!sees(user, 'client')) throw forbidden();
  const { chip, q, digits, page, like } = asked(req);
  const scope = clientScope(user);
  const where: any = {
    AND: [
      scope,
      KINDS.includes(chip) ? { kind: chip } : {},
      q ? { OR: [{ name: like }, { code: like }, { email: like }, ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : [])] } : {},
    ],
  };
  const [rows, total, byKind] = await Promise.all([
    prisma.client.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PER_PAGE, take: PER_PAGE,
      select: { id: true, name: true, phone: true, whatsapp: true, kind: true, budgetMax: true, createdAt: true, _count: { select: { requirements: true } } },
    }),
    prisma.client.count({ where }),
    prisma.client.groupBy({ by: ['kind'], where: scope, _count: { _all: true } }),
  ]);
  const counts: Record<string, number> = Object.fromEntries(byKind.map((row) => [row.kind, row._count._all]));
  counts.all = byKind.reduce((sum, row) => sum + row._count._all, 0);
  return ok({
    rows: rows.map((c) => ({ id: c.id, name: c.name, phone: c.phone, whatsapp: c.whatsapp, kind: c.kind, budgetMax: num(c.budgetMax), createdAt: c.createdAt, count: c._count.requirements })),
    total, page, counts,
  });
});

/** The client with this number, added first if nobody has them yet, so that one person is never two records. */
export const POST = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!can(user, 'client.create')) throw forbidden('Your role cannot add clients');
  const input = parse(clientSchema, await readJson(req));
  const digits = input.phone.replace(/\D/g, '').slice(-10);
  const known = digits.length === 10 ? await prisma.client.findFirst({ where: { phone: { endsWith: digits } }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } }) : null;
  if (known) return ok({ ...known, known: true });
  const created = await prisma.client.create({
    data: { ...input, phone: digits.length === 10 ? digits : input.phone, code: await nextCode('CLT'), assignedToId: input.assignedToId ?? user.id } as any,
    select: { id: true, name: true, code: true },
  });
  await audit({ user, action: 'client.created', entityType: 'client', entityId: created.id, entityCode: created.code, summary: created.name, ip: clientIp(req) });
  return ok({ id: created.id, name: created.name, known: false }, { status: 201 });
});
