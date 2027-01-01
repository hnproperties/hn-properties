import type { NextRequest } from 'next/server';
import { clientIp, ok, parse, readJson, route } from '@/lib/api';
import { hashIp, notify } from '@/lib/audit';
import { notFound, tooMany } from '@/lib/errors';
import { inr } from '@/lib/format';
import { nextCode } from '@/lib/ids';
import { phoneSpellings } from '@/lib/phone';
import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rate-limit';
import { wantedOfferSchema } from '@/lib/validators';
import { deskIds, openWanted } from '@/lib/wanted';

export const dynamic = 'force-dynamic';

/** "I have this": somebody offers a property for one of the requirements on the Wanted page. */
export const POST = route(async (req: NextRequest, { params }: { params: { id: string } }) => {
  const input = parse(wantedOfferSchema, await readJson(req));
  if (input.website) return ok({ received: true });
  if (!rateLimit(`wanted-offer:${hashIp(clientIp(req)) ?? 'unknown'}`, 10, 3_600_000).allowed) throw tooMany('Too many at once. Please try again later, or call us.');

  const want = await prisma.requirement.findFirst({ where: { AND: [{ id: params.id }, openWanted()] }, select: { id: true, code: true, listingType: true, assignedToId: true } });
  if (!want) throw notFound('We have found this one already. Thank you for offering.');

  const recent = await prisma.requirementOffer.count({ where: { phone: input.phone, createdAt: { gte: new Date(Date.now() - 10 * 60_000) } } });
  if (recent >= 3) throw tooMany('We already have your details. Our team will call you shortly.');

  // Another consultant is kept as one, so that the fee can be shared with them later.
  let consultantId: string | null = null;
  if (input.role === 'CONSULTANT') {
    const known = await prisma.consultant.findFirst({ where: { phone: { in: phoneSpellings(input.phone) } }, select: { id: true } });
    consultantId =
      known?.id ??
      (
        await prisma.consultant.create({
          data: { code: await nextCode('PTR'), contactName: input.name, firmName: input.name, phone: input.phone, notes: `Answered requirement ${want.code}` },
          select: { id: true },
        })
      ).id;
  }

  await prisma.requirementOffer.create({
    data: {
      requirementId: want.id, role: input.role, name: input.name, phone: input.phone, place: input.place || null,
      size: input.size, price: input.price, note: input.note || null, photos: input.photos ?? [], consultantId,
    },
  });

  const about = [input.place, input.size ? `${input.size.toLocaleString('en-IN')} sq ft` : null, input.price ? inr(input.price) : null].filter(Boolean).join(', ');
  await notify([...(await deskIds()), ...(want.assignedToId ? [want.assignedToId] : [])], {
    kind: 'REQUIREMENT_OFFER',
    title: `${input.name} has a property for ${want.code}`,
    body: about || undefined,
    href: `/crm/requirements/${want.id}`,
  });
  return ok({ received: true, reference: want.code }, { status: 201 });
});
