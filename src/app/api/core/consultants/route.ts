import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { clientIp, ok, parse, readJson, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { badRequest, forbidden } from '@/lib/errors';
import { audit } from '@/lib/audit';
import { staffOrThrow } from '@/lib/core';
import { PER_PAGE, asked, sees } from '@/lib/core-people';
import { nextCode } from '@/lib/ids';
import { cleanPhone, phoneSpellings } from '@/lib/phone';

export const dynamic = 'force-dynamic';

export const GET = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!sees(user, 'consultant')) throw forbidden();
  const { q, digits, page, like } = asked(req);
  const where: any = q ? { OR: [{ contactName: like }, { firmName: like }, { code: like }, ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : [])] } : {};
  const [rows, total] = await Promise.all([
    prisma.consultant.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PER_PAGE, take: PER_PAGE,
      select: { id: true, contactName: true, firmName: true, phone: true, whatsapp: true, createdAt: true, _count: { select: { properties: true, deals: true } } },
    }),
    prisma.consultant.count({ where }),
  ]);
  return ok({
    rows: rows.map((c) => ({
      id: c.id, name: c.contactName, firm: c.firmName === c.contactName ? null : c.firmName, phone: c.phone, whatsapp: c.whatsapp, createdAt: c.createdAt, count: c._count.properties, live: c._count.deals,
    })),
    total, page, counts: {},
  });
});

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(6).max(30),
  firm: z.string().trim().max(160).optional(),
  whatsapp: z.string().trim().max(20).optional(),
  city: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(4000).optional(),
});

/** Adds a consultant, or gives back the one who already has this number. */
export const POST = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!can(user, 'consultant.create')) throw forbidden('Your role cannot add consultants');
  const input = parse(schema, await readJson(req));
  const read = cleanPhone(input.phone);
  if ('problem' in read) throw badRequest(read.problem);
  const known = await prisma.consultant.findFirst({ where: { phone: { in: phoneSpellings(read.phone) } }, select: { id: true, contactName: true } });
  if (known) return ok({ id: known.id, name: known.contactName });
  const made = await prisma.consultant.create({
    data: {
      code: await nextCode('PTR'), contactName: input.name, firmName: input.firm || input.name, phone: read.phone,
      whatsapp: input.whatsapp || null, city: input.city || null, notes: input.notes || null,
    },
  });
  await audit({ user, action: 'consultant.created', entityType: 'consultant', entityId: made.id, entityCode: made.code, ip: clientIp(req) });
  return ok({ id: made.id, name: made.contactName });
});
