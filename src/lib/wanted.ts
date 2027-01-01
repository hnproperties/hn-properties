import { prisma } from './prisma';
import { notify } from './audit';
import { startOfDayIST } from './core';
import { deletePublic } from './storage';

/**
 * "We're Looking For": requirements the company shows to everyone, so that owners and
 * other consultants can say "I have this".
 *
 * A notice stays up for a month and then leaves by itself unless somebody in the office
 * keeps it, so the list never fills with things nobody needs any more.
 */
export const SHOW_DAYS = 30;
/** How long a requirement that has been met stays, marked as found. */
export const FOUND_DAYS = 7;
const DAY = 86_400_000;

export const OPEN_WANTS = ['OPEN', 'MATCHING', 'SHARED'] as any;
export const until = (now = new Date()) => new Date(now.getTime() + SHOW_DAYS * DAY);

/** Still being looked for. Notices from before this rule have no date until the nightly run gives them one. */
export const openWanted = (now = new Date()) => ({
  isPublic: true,
  status: { in: OPEN_WANTS },
  OR: [{ publicUntil: null }, { publicUntil: { gt: now } }],
});

export const shownWanted = (now = new Date()) => ({
  OR: [openWanted(now), { isPublic: true, status: 'FULFILLED' as any, foundAt: { gt: new Date(now.getTime() - FOUND_DAYS * DAY) } }],
});

/** What changes by itself when a requirement is shown, met or opened again. */
export function wantedChanges(next: any, old: any, now = new Date()) {
  const shown = next.isPublic ?? old.isPublic;
  const status = next.status ?? old.status;
  const open = OPEN_WANTS.includes(status);
  const wasOpen = OPEN_WANTS.includes(old.status);
  const fresh = shown && open && (!old.isPublic || !wasOpen);
  return {
    ...(fresh ? { publicUntil: until(now), ...(old.isPublic && old.publishedAt ? {} : { publishedAt: now }) } : {}),
    ...(status === 'FULFILLED' && old.status !== 'FULFILLED' ? { foundAt: now } : {}),
    ...(status !== 'FULFILLED' && old.foundAt ? { foundAt: null } : {}),
  };
}

const daysBetween = (from: Date, to: Date) => Math.max(0, Math.round((startOfDayIST(to).getTime() - startOfDayIST(from).getTime()) / DAY));

/** The parts of a notice that are worked out from its dates. */
export function wantedDays(r: { publishedAt: Date | string | null; createdAt: Date | string; foundAt: Date | string | null }, now = new Date()) {
  const since = new Date(r.publishedAt ?? r.createdAt);
  return { daysAgo: daysBetween(since, now), foundIn: r.foundAt ? Math.max(1, daysBetween(since, new Date(r.foundAt))) : null };
}

/** Every night: dates for old notices, a reminder two days before one leaves, and taking down the ones whose time is over. */
export async function tendWanted(now = new Date()) {
  await prisma.requirement.updateMany({ where: { isPublic: true, status: { in: OPEN_WANTS }, publicUntil: null }, data: { publicUntil: until(now) } });

  const ending = await prisma.requirement.findMany({
    // One night wide, so each is asked about once.
    where: { isPublic: true, status: { in: OPEN_WANTS }, publicUntil: { gt: new Date(now.getTime() + DAY), lte: new Date(now.getTime() + 2 * DAY) } },
    select: { id: true, code: true, assignedToId: true, client: { select: { name: true } } },
    take: 100,
  });
  const desk = ending.some((r) => !r.assignedToId) ? await deskIds() : [];
  for (const r of ending) {
    await notify(r.assignedToId ? [r.assignedToId] : desk, {
      kind: 'REQUIREMENT_ENDING',
      title: `Still needed? ${r.client.name}'s requirement`,
      body: 'It leaves "We\'re Looking For" soon unless you keep it.',
      href: `/crm/requirements/${r.id}`,
    });
  }

  const over = await prisma.requirement.updateMany({ where: { isPublic: true, status: { in: OPEN_WANTS }, publicUntil: { lte: now } }, data: { isPublic: false } });
  await clearOfferPhotos(now);
  return over.count;
}

export async function deskIds(): Promise<string[]> {
  const desk = await prisma.user.findMany({ where: { isActive: true, role: { key: { in: ['SUPER_ADMIN', 'ADMIN', 'MANAGER'] } } }, select: { id: true } });
  return desk.map((u) => u.id);
}

/** Deletes photographs people sent, except any that have become a property's own. True when storage has answered. */
export async function dropPhotos(urls: string[]): Promise<boolean> {
  if (!urls.length) return true;
  const used = await prisma.propertyMedia.findMany({ where: { OR: [{ url: { in: urls } }, { thumbUrl: { in: urls } }] }, select: { url: true, thumbUrl: true } });
  const keep = new Set(used.flatMap((m) => [m.url, m.thumbUrl]));
  return deletePublic(urls.filter((u) => !keep.has(u)));
}

/** A month after a requirement is met or closed, the photographs sent for it stop taking up storage. Names and numbers stay. */
async function clearOfferPhotos(now: Date) {
  const before = new Date(now.getTime() - 30 * DAY);
  const old = await prisma.requirementOffer.findMany({
    where: { photos: { isEmpty: false }, createdAt: { lt: before }, requirement: { status: { in: ['FULFILLED', 'CLOSED'] as any }, updatedAt: { lt: before } } },
    select: { id: true, photos: true },
    take: 40,
  });
  for (const offer of old) if (await dropPhotos(offer.photos)) await prisma.requirementOffer.update({ where: { id: offer.id }, data: { photos: [] } });
}
