import { prisma } from './prisma';
import { deletePublic } from './storage';

/**
 * What happens to a property after it is sold.
 *
 * For a month the owner still sees it in their account and can say the deal is off.
 * Then it leaves the account and its photographs are deleted, so they stop taking up
 * storage. The CRM keeps the property itself, its price and its deal.
 *
 * Rentals are different: they come back when the tenant leaves, so they stay in the
 * account and keep their photographs.
 */
export const KEEP_DAYS = 30;
const DAY = 86_400_000;

/** Properties sold before this rule existed get their month from here, not from the past. */
const RULE_STARTED = new Date('2027-01-01T00:00:00+05:30');

/** Left on the property's timeline when its photographs go. */
const CLEARED = 'Photographs deleted a month after the sale';

/**
 * The listing's last change is when it was marked sold. A later edit by the desk only
 * gives more time, never less.
 */
export const leavesOn = (listing: { updatedAt: Date }) =>
  new Date(Math.max(listing.updatedAt.getTime(), RULE_STARTED.getTime()) + KEEP_DAYS * DAY);

/** Fields the account needs to decide. Spread into the property's select. */
export const CLEARED_SELECT = { where: { action: CLEARED }, take: 1, select: { id: true } } as const;

export function stillInAccount(property: {
  listings: { status: string; updatedAt: Date }[];
  statusRequests: unknown[];
  activities: unknown[];
}): boolean {
  const listing = property.listings[0];
  if (listing?.status !== 'SOLD') return true;
  if (property.activities.length) return false;
  return property.statusRequests.length > 0 || leavesOn(listing) > new Date();
}

/** Run nightly. Takes a few at a time, so one night never runs out of time. */
export async function clearSold(now = new Date()): Promise<number> {
  // Back on the market since: next time it is sold, it gets its month again.
  await prisma.activity.deleteMany({ where: { action: CLEARED, property: { listings: { some: { status: { not: 'SOLD' } } } } } });

  const before = new Date(now.getTime() - KEEP_DAYS * DAY);
  if (before < RULE_STARTED) return 0;

  const due = await prisma.property.findMany({
    where: {
      // Sold in every way it was offered, long enough ago, and nobody is asking to bring it back.
      listings: { some: {}, every: { status: 'SOLD', updatedAt: { lte: before } } },
      statusRequests: { none: { state: 'PENDING' } },
      activities: { none: { action: CLEARED } },
    },
    take: 40,
    select: { id: true, media: { select: { id: true, url: true, thumbUrl: true } } },
  });

  let cleared = 0;
  for (const property of due) {
    const urls = [...new Set(property.media.flatMap((m) => [m.url, m.thumbUrl]).filter((u): u is string => !!u))];
    // A photograph also used by another property stays.
    const shared = urls.length
      ? await prisma.propertyMedia.findMany({
          where: { propertyId: { not: property.id }, OR: [{ url: { in: urls } }, { thumbUrl: { in: urls } }] },
          select: { url: true, thumbUrl: true },
        })
      : [];
    const keep = new Set(shared.flatMap((m) => [m.url, m.thumbUrl]));
    // Storage did not answer: leave the records too, and try again tomorrow night.
    if (!(await deletePublic(urls.filter((u) => !keep.has(u))))) continue;
    await prisma.$transaction([
      prisma.propertyMedia.deleteMany({ where: { id: { in: property.media.map((m) => m.id) } } }),
      prisma.activity.create({ data: { entityType: 'property', entityId: property.id, propertyId: property.id, action: CLEARED } }),
    ]);
    cleared += 1;
  }
  return cleared;
}
