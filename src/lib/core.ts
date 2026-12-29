/**
 * Shared pieces for the HN Core phone app (/api/core/*).
 *
 * The app reads through these routes and saves through the CRM's own routes, so the
 * rules about who may see or change what stay in one place. Nothing here is used by
 * the website or the browser CRM.
 */
import { SignJWT } from 'jose';
import type { CurrentUser } from './auth';
import { currentUserOrThrow } from './api';
import { can, denyPartner } from './rbac';

/** A phone stays signed in this long, and longer while it is being used. The app adds its own lock on top. */
const APP_DAYS = 30;

export async function signAppSession(payload: {
  sub: string;
  name: string;
  email: string;
  role: string;
  consultantId?: string | null;
  epoch: number;
}) {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new Error('AUTH_SECRET is not set');
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime(`${APP_DAYS}d`)
    .sign(new TextEncoder().encode(value));
}

/**
 * The signed-in member of staff. The CRM's middleware keeps partners out of its own
 * paths by name; these are new paths, so the same refusal is made here.
 */
export async function staffOrThrow(): Promise<CurrentUser> {
  const user = await currentUserOrThrow();
  denyPartner(user);
  return user;
}

export const seesLeads = (user: CurrentUser) => can(user, 'lead.view') || can(user, 'lead.view.all');
export const seesVisits = (user: CurrentUser) => can(user, 'visit.view') || can(user, 'visit.view.all');

export const leadScope = (user: CurrentUser) => (can(user, 'lead.view.all') ? {} : { assignedToId: user.id });
export const visitScope = (user: CurrentUser) => (can(user, 'visit.view.all') ? {} : { agentId: user.id });

/* ── days in India ── */

const IST = 5.5 * 60 * 60 * 1000;
export const DAY = 86_400_000;

/**
 * Midnight in India, whatever clock the server keeps. Vercel runs on UTC, where
 * "today" would otherwise begin at half past five in the morning here.
 */
export function startOfDayIST(at: Date = new Date()): Date {
  const local = new Date(at.getTime() + IST);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - IST);
}

/** Midnight in India on a date written as 2026-12-29, or null when it is not one. */
export function dayFrom(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const at = new Date(`${value}T00:00:00+05:30`);
  return Number.isNaN(at.getTime()) ? null : at;
}

/* ── stages, as the app shows them ── */

export const STAGES: Record<string, string[]> = {
  new: ['NEW'],
  talking: ['CONTACTED', 'QUALIFIED', 'PROPERTY_SHARED', 'FOLLOW_UP'],
  visits: ['VISIT_SCHEDULED', 'VISIT_COMPLETED'],
  offers: ['NEGOTIATION', 'TOKEN'],
  won: ['CLOSED_WON'],
  lost: ['CLOSED_LOST'],
};

/* ── what a property looks like beside a lead ── */

export const LISTING_SELECT = {
  id: true,
  publicId: true,
  publicTitle: true,
  price: true,
  isPriceOnRequest: true,
  listingType: true,
  property: {
    select: {
      media: {
        orderBy: [{ isCover: 'desc' as const }, { sortOrder: 'asc' as const }],
        take: 1,
        select: { url: true, thumbUrl: true },
      },
    },
  },
};

export function listingOf(listing: any) {
  if (!listing) return null;
  const photo = listing.property?.media?.[0];
  return {
    id: listing.id,
    code: listing.publicId,
    title: listing.publicTitle,
    price: listing.isPriceOnRequest || listing.price == null ? null : Number(listing.price),
    isRent: listing.listingType !== 'SALE',
    photo: photo?.thumbUrl ?? photo?.url ?? null,
  };
}

export function leadOf(lead: any, now = new Date()) {
  const due = lead.followUps?.[0]?.dueAt ?? null;
  return {
    id: lead.id,
    code: lead.code,
    name: lead.name,
    phone: lead.phone,
    whatsapp: lead.whatsapp ?? null,
    message: lead.message ?? null,
    status: lead.status,
    source: lead.sourceType,
    createdAt: lead.createdAt,
    assignedTo: lead.assignedTo ?? null,
    nextDueAt: due,
    overdue: due ? new Date(due) < now : false,
    listing: listingOf(lead.listing),
  };
}

export const LEAD_INCLUDE = {
  listing: { select: LISTING_SELECT },
  assignedTo: { select: { id: true, name: true } },
  // The earliest call still owed to this person.
  followUps: { where: { isDone: false }, orderBy: { dueAt: 'asc' as const }, take: 1, select: { dueAt: true } },
};

/* ── calls and visits as one list ── */

export const FOLLOW_UP_INCLUDE = {
  lead: { select: { id: true, name: true, phone: true, whatsapp: true } },
  client: { select: { name: true, phone: true, whatsapp: true } },
  owner: { select: { name: true, phone: true, whatsapp: true } },
  listing: { select: { publicId: true, publicTitle: true } },
  assignedTo: { select: { id: true, name: true } },
};

export const VISIT_INCLUDE = {
  lead: { select: { id: true, name: true, phone: true, whatsapp: true } },
  client: { select: { name: true, phone: true, whatsapp: true } },
  agent: { select: { id: true, name: true } },
  listing: {
    select: {
      publicId: true,
      publicTitle: true,
      property: {
        select: { addressLine: true, mapLink: true, latitude: true, longitude: true, location: { select: { name: true } } },
      },
    },
  },
};

export function callJob(row: any, user: CurrentUser) {
  const who = row.lead ?? row.client ?? row.owner;
  // An owner's number is only for roles that may see it, as in the CRM.
  const hidden = !row.lead && !row.client && !!row.owner && !can(user, 'owner.contact.view');
  return {
    kind: 'CALL',
    id: row.id,
    at: row.dueAt,
    name: who?.name ?? null,
    isOwner: !row.lead && !row.client && !!row.owner,
    phone: hidden ? null : who?.phone ?? null,
    whatsapp: hidden ? null : who?.whatsapp ?? null,
    note: row.note ?? null,
    property: row.listing?.publicTitle ?? null,
    leadId: row.lead?.id ?? null,
    directions: null as string | null,
    assignedTo: row.assignedTo && row.assignedTo.id !== user.id ? row.assignedTo.name : null,
  };
}

/** Where to drive to. The exact place is private, so it needs the same permission as in the CRM. */
export function directionsTo(property: any, user: CurrentUser): string | null {
  if (!property || !can(user, 'property.address.view')) return null;
  if (property.latitude != null && property.longitude != null) {
    return `https://www.google.com/maps/dir/?api=1&destination=${Number(property.latitude)},${Number(property.longitude)}`;
  }
  if (property.mapLink && /^https:\/\//i.test(property.mapLink)) return property.mapLink;
  if (property.addressLine) {
    const place = [property.addressLine, property.location?.name, 'Jabalpur'].filter(Boolean).join(', ');
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`;
  }
  return null;
}

export function visitJob(row: any, user: CurrentUser) {
  const who = row.client ?? row.lead;
  return {
    kind: 'VISIT',
    id: row.id,
    at: row.scheduledAt,
    name: who?.name ?? null,
    isOwner: false,
    phone: who?.phone ?? null,
    whatsapp: who?.whatsapp ?? null,
    note: row.notes ?? null,
    property: row.listing?.publicTitle ?? null,
    leadId: row.lead?.id ?? null,
    directions: directionsTo(row.listing?.property, user),
    assignedTo: row.agent && row.agent.id !== user.id ? row.agent.name : null,
  };
}

export const byTime = (a: { at: Date }, b: { at: Date }) => new Date(a.at).getTime() - new Date(b.at).getTime();

/** What the app needs to know about the person using it. */
export const userOf = (user: { id: string; name: string; email: string; roleName: string; permissions: Set<string> }) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  roleName: user.roleName,
  permissions: [...user.permissions],
});
