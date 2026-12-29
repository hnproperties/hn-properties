import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route, readJson, parse, clientIp } from '@/lib/api';
import { enquirySchema } from '@/lib/validators';
import { tooMany } from '@/lib/errors';
import { nextCode } from '@/lib/ids';
import { hashIp, notify, activity } from '@/lib/audit';
import { notifyOwners } from '@/lib/notify-owners';
import { emitChange } from '@/lib/events';

export const dynamic = 'force-dynamic';

/**
 * The only public write path in the application. It can create exactly two things:
 * an enquiry record and the lead that follows from it.
 */
export const POST = route(async (req: NextRequest) => {
  const input = parse(enquirySchema, await readJson(req));
  if (input.website) return ok({ received: true }); // honeypot: bots fill hidden fields

  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
  const recent = await prisma.enquiry.count({ where: { phone: input.phone, createdAt: { gte: tenMinutesAgo } } });
  if (recent >= 3) throw tooMany('We already have your enquiry — our team will call you shortly');

  const listing = input.listingId
    ? await prisma.listing.findUnique({
        where: { id: input.listingId },
        select: {
          id: true, publicId: true, publicTitle: true, assignedToId: true,
          property: { select: { ownerId: true } },
        },
      })
    : null;

  const lead = await prisma.lead.create({
    data: {
      code: await nextCode('LED'),
      name: input.name,
      phone: input.phone,
      whatsapp: input.whatsapp,
      email: input.email,
      message: input.message,
      sourceType: 'WEBSITE',
      sourceDetail: listing ? `Listing ${listing.publicId}` : 'Website enquiry',
      listingId: listing?.id,
      assignedToId: listing?.assignedToId ?? null,
      status: 'NEW',
    },
  });

  await prisma.enquiry.create({
    data: {
      listingId: listing?.id,
      name: input.name,
      phone: input.phone,
      whatsapp: input.whatsapp,
      email: input.email,
      message: input.message,
      preferredAt: input.preferredAt,
      kind: 'ENQUIRY',
      ipHash: hashIp(clientIp(req)),
      userAgent: req.headers.get('user-agent')?.slice(0, 300),
      leadId: lead.id,
    },
  });

  // Whoever looks after the property, or the managers when nobody does.
  const desk = listing?.assignedToId
    ? [listing.assignedToId]
    : (await prisma.user.findMany({
        where: { isActive: true, role: { key: { in: ['SUPER_ADMIN', 'ADMIN', 'MANAGER'] } } },
        select: { id: true },
      })).map((person) => person.id);
  if (desk.length) {
    await notify(desk, {
      kind: 'LEAD_NEW',
      title: `New enquiry: ${input.name}`,
      body: listing?.publicTitle ?? input.message?.slice(0, 120),
      href: `/crm/leads?id=${lead.id}`,
    });
  }
  // Tell the owner too, not just the desk — this was previously silent to them,
  // so someone could enquire about their property and they would never know
  // unless they happened to check the account page themselves.
  if (listing?.property.ownerId) {
    await notifyOwners([listing.property.ownerId], {
      kind: 'ENQUIRY_RECEIVED',
      title: 'Someone enquired about your property',
      body: `${input.name} asked about "${listing.publicTitle}". Our team will follow up.`,
      href: '/account',
      tag: 'property-enquiry',
    });
  }
  await activity({ entityType: 'lead', entityId: lead.id, action: 'Enquiry received from the website' });

  emitChange({ kind: 'lead', title: input.name });

  return ok({ received: true }, { status: 201 });
});
