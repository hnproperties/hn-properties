import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { clientIp, ok, parse, readJson, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden } from '@/lib/errors';
import { nextCode } from '@/lib/ids';
import { audit } from '@/lib/audit';
import { ownerSchema } from '@/lib/validators';
import { staffOrThrow } from '@/lib/core';

export const dynamic = 'force-dynamic';

/** Owners by name or number, for choosing one. */
export const GET = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!can(user, 'owner.view') && !can(user, 'owner.view.all')) throw forbidden();
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 80);
  const digits = q.replace(/\D/g, '').slice(-10);
  const phones = can(user, 'owner.contact.view');
  const rows = await prisma.owner.findMany({
    where: {
      AND: [
        can(user, 'owner.view.all') ? {} : { assignedToId: user.id },
        q
          ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }, ...(digits.length >= 4 && phones ? [{ phone: { contains: digits } }] : [])] }
          : {},
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true, name: true, code: true, phone: true },
  });
  return ok(rows.map((o) => ({ value: o.id, label: `${phones ? o.phone : o.code} · ${o.name}` })));
});

/** The owner with this number, added first if nobody has them yet, so that one person is never two records. */
export const POST = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!can(user, 'owner.create')) throw forbidden('Your role cannot add owners');
  const input = parse(ownerSchema, await readJson(req));
  const digits = input.phone.replace(/\D/g, '').slice(-10);
  const known = digits.length === 10 ? await prisma.owner.findFirst({ where: { phone: { endsWith: digits } }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } }) : null;
  if (known) return ok({ ...known, known: true });

  const created = await prisma.owner.create({
    data: { ...input, phone: digits.length === 10 ? digits : input.phone, code: await nextCode('OWN'), assignedToId: input.assignedToId ?? user.id } as any,
    select: { id: true, name: true, code: true },
  });
  await audit({ user, action: 'owner.created', entityType: 'owner', entityId: created.id, entityCode: created.code, summary: created.name, ip: clientIp(req) });
  return ok({ id: created.id, name: created.name, known: false }, { status: 201 });
});
