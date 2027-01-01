/** Clients, owners, requirements and deals as the HN Core phone app shows them. Used only by /api/core/*. */
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import type { CurrentUser } from './auth';
import { parse, readJson } from './api';
import { can } from './rbac';
import { area } from './format';
import { callJob, FOLLOW_UP_INCLUDE, LISTING_SELECT, listingOf, VISIT_INCLUDE, visitJob } from './core';

export const PER_PAGE = 25;
export const num = (value: any) => (value === null || value === undefined ? null : Number(value));

/** What every list asks with: the chip, what was typed and which page. */
export function asked(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const q = (params.get('q') ?? '').trim().slice(0, 80);
  return {
    chip: params.get('chip') ?? '',
    q,
    // A number may be typed with spaces or +91, but is stored as plain digits.
    digits: q.replace(/\D/g, '').slice(-10),
    page: Math.max(1, Number(params.get('page')) || 1),
    like: { contains: q, mode: 'insensitive' as const },
  };
}

/** Which boxes to empty. The CRM's own routes read an empty box as "leave it as it was". */
export async function emptied<T extends string>(req: NextRequest, boxes: readonly [T, ...T[]]): Promise<Record<T, null>> {
  const { clear } = parse(z.object({ clear: z.array(z.enum(boxes as unknown as [string, ...string[]])).min(1) }), await readJson(req));
  return Object.fromEntries(clear.map((box) => [box, null])) as Record<T, null>;
}

export const sees = (user: CurrentUser, what: string) => can(user, `${what}.view`) || can(user, `${what}.view.all`);

export const clientScope = (user: CurrentUser) => (can(user, 'client.view.all') ? {} : { assignedToId: user.id });
export const ownerScope = (user: CurrentUser) => (can(user, 'owner.view.all') ? {} : { assignedToId: user.id });
export const requirementScope = (user: CurrentUser) =>
  can(user, 'requirement.view.all') ? {} : { OR: [{ assignedToId: user.id }, { client: { assignedToId: user.id } }] };
export const dealScope = (user: CurrentUser) => (can(user, 'deal.view.all') ? {} : { agentId: user.id });

export const OPEN_VISITS = ['REQUESTED', 'SCHEDULED', 'CONFIRMED', 'RESCHEDULED'] as any;

/** Calls and visits still to come for one person. */
export const PLANNED_INCLUDE = {
  followUps: { where: { isDone: false }, orderBy: { dueAt: 'asc' as const }, take: 20, include: FOLLOW_UP_INCLUDE },
};
export const VISITS_INCLUDE = { orderBy: { scheduledAt: 'desc' as const }, take: 20, include: VISIT_INCLUDE };
export const plannedOf = (row: any, user: CurrentUser) =>
  [
    ...(row.followUps ?? []).map((f: any) => callJob(f, user)),
    ...(row.siteVisits ?? []).filter((v: any) => OPEN_VISITS.includes(v.status)).map((v: any) => visitJob(v, user)),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

/**
 * Owners' "sold" and "rented" messages that still need an answer. Once the property is off the
 * website, whoever took it off has answered already, even if nobody pressed the button.
 */
export const OWNER_ASKING = {
  state: 'PENDING' as const,
  OR: [
    { requested: { in: ['SOLD', 'RENTED'] as any }, property: { isArchived: false, listings: { some: { status: { in: ['PUBLISHED', 'COMING_SOON'] as any } } } } },
    // The deal is off: these are asked about a property that is already marked sold.
    { requested: 'PUBLISHED' as any, property: { isArchived: false, listings: { some: { status: { in: ['SOLD', 'RENTED'] as any } } } } },
  ],
};

/* ── requirements ── */

export const WANT_INCLUDE = {
  client: { select: { id: true, name: true, phone: true, whatsapp: true } },
  categories: { include: { category: { select: { id: true, name: true } } } },
  locations: { include: { location: { select: { id: true, name: true } } } },
  assignedTo: { select: { id: true, name: true } },
  _count: { select: { matches: { where: { isRejected: false } }, offers: true } },
};

export function wantOf(r: any) {
  return {
    id: r.id,
    code: r.code,
    status: r.status,
    kind: r.listingType,
    client: r.client,
    types: r.categories.map((c: any) => ({ id: c.category.id, name: c.category.name })),
    places: r.locations.map((l: any) => ({ id: l.location.id, name: l.location.name })),
    budgetMin: num(r.budgetMin),
    budgetMax: num(r.budgetMax),
    areaMin: num(r.areaMin),
    areaMax: num(r.areaMax),
    areaUnit: r.areaUnit,
    beds: r.bedroomsMin,
    baths: r.bathroomsMin,
    facing: r.facing,
    purpose: r.purpose,
    timeline: r.timeline,
    notes: r.notes,
    isPublic: r.isPublic,
    publicNote: r.publicNote,
    isUrgent: r.isUrgent,
    showBudget: r.showBudget,
    publicUntil: r.publicUntil,
    offers: r._count?.offers ?? 0,
    isNew: !r.viewedAt && r.status === 'OPEN',
    createdAt: r.createdAt,
    assignedTo: r.assignedTo?.name ?? null,
    matches: r._count?.matches ?? 0,
    size: r.areaMin || r.areaMax ? [r.areaMin && area(r.areaMin.toString(), r.areaUnit), r.areaMax && area(r.areaMax.toString(), r.areaUnit)].filter(Boolean).join(' to ') : null,
  };
}

/* ── deals ── */

export const ACTIVE = ['DISCUSSION', 'NEGOTIATION', 'TOKEN', 'AGREEMENT', 'REGISTRATION'] as any;

export const DEAL_INCLUDE = {
  listing: { select: { ...LISTING_SELECT, status: true, propertyId: true, property: { select: { ...LISTING_SELECT.property.select, consultantId: true, consultantSharePct: true } } } },
  consultant: { select: { id: true, contactName: true, phone: true, whatsapp: true } },
  buyer: { select: { id: true, name: true, phone: true, whatsapp: true } },
  seller: { select: { id: true, name: true, phone: true, whatsapp: true } },
  agent: { select: { id: true, name: true } },
  commissions: { select: { id: true, party: true, amount: true, isReceived: true, consultantId: true } },
};

/** The company's own share. A consultant's part of the fee is not ours. */
export const ours = (rows: any[]) => rows.filter((c) => !c.consultantId);

export function dealOf(d: any, user: CurrentUser) {
  const fee = can(user, 'deal.commission.view') ? ours(d.commissions) : null;
  const phone = can(user, 'owner.contact.view');
  return {
    id: d.id,
    code: d.code,
    stage: d.stage,
    isRent: d.dealType !== 'SALE',
    listing: listingOf(d.listing),
    listingStatus: d.listing?.status ?? null,
    buyer: d.buyer,
    seller: d.seller && { id: d.seller.id, name: d.seller.name, phone: phone ? d.seller.phone : null, whatsapp: phone ? d.seller.whatsapp : null },
    consultant:
      d.consultant && sees(user, 'consultant')
        ? {
            id: d.consultant.id, name: d.consultant.contactName, phone: d.consultant.phone, whatsapp: d.consultant.whatsapp,
            // The share was agreed for the property, with the consultant who gave it.
            share: d.listing?.property?.consultantId === d.consultant.id ? num(d.listing.property.consultantSharePct) : null,
          }
        : null,
    asking: num(d.askingPrice),
    agreed: num(d.agreedPrice),
    rent: num(d.monthlyRent),
    token: num(d.tokenAmount),
    deposit: num(d.deposit),
    leaseMonths: d.leaseMonths,
    agreementDate: d.agreementDate,
    registrationDate: d.registrationDate,
    lostReason: d.lostReason,
    notes: d.notes,
    agent: d.agent && d.agent.id !== user.id ? d.agent.name : null,
    updatedAt: d.updatedAt,
    seesFee: !!fee,
    fee: fee?.length ? fee.reduce((sum, c) => sum + Number(c.amount), 0) : null,
    feeReceived: !!fee?.length && fee.every((c) => c.isReceived),
  };
}

