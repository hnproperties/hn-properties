/** Properties as the HN Core phone app shows them. Used only by /api/core/*. */
import type { CurrentUser } from './auth';
import { can } from './rbac';
import { area, inrFull } from './format';
import { floorLine, label } from './constants';
import { matchesForListing } from './matching';
import { prisma } from './prisma';
import { DAY, directionsTo } from './core';

export const seesStock = (user: CurrentUser) => can(user, 'property.view') || can(user, 'property.view.all');

/** The same rows the CRM shows this person. */
export const propertyScope = (user: CurrentUser) =>
  can(user, 'property.view.all') ? {} : { OR: [{ assignedToId: user.id }, { createdById: user.id }] };

const LIVE = ['PUBLISHED', 'COMING_SOON'];
export const WAITING = ['SUBMITTED', 'UNDER_VERIFICATION'];

/** The rows of chips above the list. Every listing sits in exactly one of them. */
export const SHELVES: Record<string, any> = {
  live: { status: { in: LIVE }, visibility: 'PUBLIC' },
  review: { status: { in: WAITING } },
  private: {
    OR: [
      { status: { in: ['DRAFT', 'VERIFIED', 'ON_HOLD', 'OFF_MARKET', 'EXPIRED', 'REJECTED', 'ARCHIVED'] } },
      { status: { in: LIVE }, visibility: { not: 'PUBLIC' } },
    ],
  },
  sold: { status: 'SOLD' },
  rented: { status: 'RENTED' },
};

const num = (value: any) => (value === null || value === undefined ? null : Number(value));

export const ROW_INCLUDE = {
  _count: { select: { leads: true, siteVisits: true } },
  property: {
    select: {
      id: true,
      code: true,
      location: { select: { name: true } },
      media: { orderBy: [{ isCover: 'desc' as const }, { sortOrder: 'asc' as const }], take: 1, select: { url: true, thumbUrl: true } },
      statusRequests: { where: { state: 'PENDING' as const }, take: 1, select: { requested: true } },
    },
  },
};

export function rowOf(listing: any, now = new Date()) {
  const photo = listing.property.media?.[0];
  return {
    id: listing.id,
    propertyId: listing.property.id,
    // An owner's submission has no public number until it is approved.
    code: listing.publicId.startsWith('PENDING-') ? listing.property.code : listing.publicId,
    title: listing.publicTitle,
    price: listing.isPriceOnRequest ? null : num(listing.price),
    isRent: listing.listingType !== 'SALE',
    photo: photo?.thumbUrl ?? photo?.url ?? null,
    place: listing.property.location?.name ?? null,
    status: listing.status,
    isPublic: listing.visibility === 'PUBLIC',
    hot: listing.isHotDeal && (!listing.hotDealUntil || new Date(listing.hotDealUntil) >= now),
    expiresAt: listing.expiresAt,
    ownerSays: listing.property.statusRequests?.[0]?.requested ?? null,
    views: listing.viewCount,
    leads: listing._count.leads,
  };
}

export const FULL_INCLUDE = {
  category: { select: { id: true, name: true, segment: true } },
  location: { select: { id: true, name: true } },
  owner: { select: { id: true, name: true, phone: true, whatsapp: true, lastContactAt: true } },
  consultant: { select: { id: true, contactName: true, phone: true, whatsapp: true } },
  assignedTo: { select: { id: true, name: true } },
  createdBy: { select: { name: true } },
  media: { orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }] },
  verifications: { orderBy: { createdAt: 'desc' as const }, take: 1 },
  statusRequests: { where: { state: 'PENDING' as const }, orderBy: { createdAt: 'desc' as const }, take: 1 },
  listings: { orderBy: { createdAt: 'desc' as const }, include: { _count: { select: { leads: true, siteVisits: true } } } },
};

/** What a buyer would ask about, in words, leaving out whatever nobody has filled in. */
function facts(p: any, listing: any): { k: string; v: string }[] {
  const size = (v: any) => (v ? area(v.toString(), p.areaUnit) : null);
  const rows: [string, string | number | null | undefined | false][] = [
    ['Type', p.category?.name],
    ['Locality', p.location?.name],
    ['Colony', p.colony],
    ['Landmark', p.landmark],
    ['Bedrooms', p.bedrooms],
    ['Bathrooms', p.bathrooms],
    ['Balconies', p.balconies],
    ['Plot area', size(p.plotArea)],
    ['Built-up area', size(p.builtUpArea)],
    ['Super built-up area', size(p.superBuiltArea)],
    ['Carpet area', size(p.carpetArea)],
    ['Floor', floorLine(p.floorNumber, p.totalFloors)],
    ['Floors', p.floorNumber == null ? p.totalFloors : null],
    ['Covered parking', p.parkingCovered],
    ['Open parking', p.parkingOpen],
    ['Furnishing', p.furnishing && label(p.furnishing)],
    ['Facing', p.facing && label(p.facing)],
    ['Year built', p.constructionYear],
    ['Road width', p.roadWidthFeet ? `${Number(p.roadWidthFeet)} ft` : null],
    ['Deposit', listing?.securityDeposit ? inrFull(listing.securityDeposit.toString()) : null],
    ['Maintenance', listing?.maintenance ? inrFull(listing.maintenance.toString()) : null],
    ['Amenities', p.amenities?.length ? p.amenities.join(', ') : null],
  ];
  return rows.filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false).map(([k, v]) => ({ k, v: String(v) }));
}

/** One property with everything this person may see of it. */
export function fullOf(p: any, listingId: string | null, user: CurrentUser) {
  const now = new Date();
  const listing = p.listings.find((l: any) => l.id === listingId) ?? p.listings[0] ?? null;
  const own = can(user, 'property.private.view');
  const near = can(user, 'property.address.view');
  const phone = can(user, 'owner.contact.view');
  const seen = p.verifications?.[0];
  const asked = p.statusRequests?.[0];
  const edit = can(user, 'property.edit');
  const partner = can(user, 'consultant.view') || can(user, 'consultant.view.all');

  return {
    id: p.id,
    code: p.code,
    canEdit: edit,
    canPublish: can(user, 'property.publish'),
    canVerify: can(user, 'property.verify'),
    verified: p.isVerified,
    createdAt: listing?.createdAt ?? p.createdAt,
    addedBy: p.createdBy?.name ?? null,
    assignedTo: p.assignedTo?.name ?? null,
    listing: listing && {
      ...rowOf({ ...listing, property: p }, now),
      visits: listing._count.siteVisits,
      liveDays: listing.status === 'PUBLISHED' && listing.publishedAt ? Math.floor((now.getTime() - new Date(listing.publishedAt).getTime()) / DAY) : null,
      negotiable: listing.isNegotiable,
      about: listing.publicDescription ?? null,
    },
    others: p.listings.filter((l: any) => l.id !== listing?.id).map((l: any) => ({ id: l.id, code: l.publicId.startsWith('PENDING-') ? p.code : l.publicId, isRent: l.listingType !== 'SALE' })),
    photos: p.media.map((m: any) => ({ id: m.id, url: m.url, thumbUrl: m.thumbUrl, alt: m.alt, caption: m.caption, isCover: m.isCover, isPublic: m.isPublic })),
    facts: facts(p, listing),
    private: {
      wants: own ? num(p.ownerExpectation) : null,
      lowest: own ? num(p.minimumPrice) : null,
      note: own ? p.privateNotes ?? null : null,
      address: near ? p.addressLine ?? null : null,
      directions: directionsTo(p, user),
    },
    owner: p.owner && {
      id: p.owner.id,
      name: p.owner.name,
      phone: phone ? p.owner.phone : null,
      whatsapp: phone ? p.owner.whatsapp : null,
      lastContactAt: p.owner.lastContactAt,
    },
    consultant: partner && p.consultant ? { id: p.consultant.id, name: p.consultant.contactName, phone: p.consultant.phone, whatsapp: p.consultant.whatsapp, share: num(p.consultantSharePct) } : null,
    checks: {
      availability: !!seen?.availability,
      ownerIdSeen: !!seen?.ownerIdSeen,
      siteVisited: !!seen?.siteVisited,
      docsReceived: !!seen?.docsReceived,
      photosOurs: !!seen?.photosOurs,
    },
    ownerRequest: asked && edit && (asked.requested === 'PUBLISHED' || p.listings.some((l: any) => LIVE.includes(l.status))) ? { id: asked.id, requested: asked.requested, note: asked.note, at: asked.createdAt } : null,
    form: edit
      ? {
          categoryId: p.categoryId, categoryName: p.category?.name ?? null,
          locationId: p.locationId, locationName: p.location?.name ?? null,
          colony: p.colony, landmark: p.landmark,
          addressLine: near ? p.addressLine : null, mapLink: near ? p.mapLink : null,
          plotArea: num(p.plotArea), builtUpArea: num(p.builtUpArea), superBuiltArea: num(p.superBuiltArea), carpetArea: num(p.carpetArea),
          areaUnit: p.areaUnit, floorNumber: p.floorNumber, totalFloors: p.totalFloors,
          bedrooms: p.bedrooms, bathrooms: p.bathrooms, balconies: p.balconies,
          parkingCovered: p.parkingCovered, furnishing: p.furnishing, facing: p.facing, constructionYear: p.constructionYear,
          amenities: p.amenities,
          ownerExpectation: own ? num(p.ownerExpectation) : null, minimumPrice: own ? num(p.minimumPrice) : null, privateNotes: own ? p.privateNotes : null,
          consultantSharePct: partner ? num(p.consultantSharePct) : null,
          listingType: listing?.listingType ?? null, publicTitle: listing?.publicTitle ?? p.title,
          publicDescription: listing?.publicDescription ?? p.summary ?? null,
          price: num(listing?.price), isNegotiable: listing?.isNegotiable ?? true,
          securityDeposit: num(listing?.securityDeposit), maintenance: num(listing?.maintenance),
        }
      : null,
  };
}

const money = (value: any) => {
  const n = Number(value);
  const trim = (x: number) => x.toFixed(2).replace(/\.?0+$/, '');
  return n >= 1e7 ? `₹${trim(n / 1e7)} Crore` : n >= 1e5 ? `₹${trim(n / 1e5)} Lakh` : `₹${new Intl.NumberFormat('en-IN').format(n)}`;
};

/** Clients whose requirement this property could meet, best first. */
export async function matchingClients(listingId: string, user: CurrentUser) {
  if (!can(user, 'requirement.view') && !can(user, 'requirement.view.all')) return [];
  const found = await matchesForListing(listingId);
  if (!found.length) return [];
  const rows = await prisma.requirement.findMany({
    where: { id: { in: found.map((f) => f.requirementId) } },
    include: {
      client: { select: { name: true, phone: true, whatsapp: true, assignedToId: true } },
      categories: { include: { category: { select: { name: true } } } },
      locations: { include: { location: { select: { name: true } } } },
    },
  });
  const seen = can(user, 'requirement.view.all') ? rows : rows.filter((r) => r.assignedToId === user.id || r.client.assignedToId === user.id);
  const byId = new Map(seen.map((r) => [r.id, r]));
  return found.flatMap((f) => {
    const r = byId.get(f.requirementId);
    if (!r) return [];
    const wants = [
      r.bedroomsMin ? `${r.bedroomsMin}+ bedrooms` : r.categories[0]?.category.name,
      r.locations.length ? `in ${r.locations.slice(0, 2).map((l) => l.location.name).join(' or ')}` : null,
    ].filter(Boolean).join(' ');
    return [{
      id: r.id,
      name: r.client.name,
      phone: r.client.phone,
      whatsapp: r.client.whatsapp,
      wants: [wants, r.budgetMax ? `up to ${money(r.budgetMax)}` : null].filter(Boolean).join(', '),
      score: f.score,
    }];
  });
}
