import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden, notFound } from '@/lib/errors';
import { staffOrThrow } from '@/lib/core';
import { ROW_INCLUDE, rowOf, seesStock } from '@/lib/core-stock';
import { matchesForRequirement, recomputeMatchesForRequirement } from '@/lib/matching';
import { OPEN_WANTS, until } from '@/lib/wanted';
import { WANT_INCLUDE, emptied, requirementScope, sees, wantOf } from '@/lib/core-people';

export const dynamic = 'force-dynamic';

/** One requirement with the properties that could meet it, best first. */
export const GET = route(async (_req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!sees(user, 'requirement')) throw forbidden();
  const row = await prisma.requirement.findFirst({ where: { AND: [{ id: params.id }, requirementScope(user)] }, include: WANT_INCLUDE });
  if (!row) throw notFound('Requirement not found');
  // Opening this one clears its own "new" mark, and nobody else's.
  if (!row.viewedAt) await prisma.requirement.update({ where: { id: row.id }, data: { viewedAt: new Date() } });

  const found = seesStock(user) ? await matchesForRequirement(row.id) : [];
  const listings = found.length ? await prisma.listing.findMany({ where: { id: { in: found.map((f) => f.listingId) } }, include: ROW_INCLUDE }) : [];
  const byId = new Map(listings.map((l) => [l.id, l]));
  const offers = await prisma.requirementOffer.findMany({ where: { requirementId: row.id }, orderBy: { createdAt: 'desc' }, take: 50 });
  const now = new Date();
  return ok({
    want: { ...wantOf(row), isNew: false },
    canEdit: can(user, 'requirement.edit'),
    offers: offers.map((o) => ({
      id: o.id, isConsultant: o.role === 'CONSULTANT', name: o.name, phone: o.phone, place: o.place, size: o.size === null ? null : Number(o.size), price: o.price === null ? null : Number(o.price),
      note: o.note, photos: o.photos, consultantId: o.consultantId, createdAt: o.createdAt,
    })),
    fits: found.flatMap((f) => {
      const listing = byId.get(f.listingId);
      return listing ? [{ row: rowOf(listing, now), score: f.score, reasons: f.reasons }] : [];
    }),
  });
});

/** "Yes, keep it": another month under We're Looking For. */
export const POST = route(async (_req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!can(user, 'requirement.edit')) throw forbidden();
  const done = await prisma.requirement.updateMany({ where: { AND: [{ id: params.id }, requirementScope(user), { status: { in: OPEN_WANTS } }] }, data: { isPublic: true, publicUntil: until() } });
  if (!done.count) throw notFound('Requirement not found');
  return ok({ saved: true });
});

/** Empties boxes of one requirement. */
export const PATCH = route(async (req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!can(user, 'requirement.edit')) throw forbidden();
  const data = await emptied(req, ['budgetMin', 'budgetMax', 'areaMin', 'areaMax', 'bedroomsMin', 'bathroomsMin', 'facing', 'purpose', 'timeline', 'notes', 'publicNote']);
  const done = await prisma.requirement.updateMany({ where: { AND: [{ id: params.id }, requirementScope(user)] }, data });
  if (!done.count) throw notFound('Requirement not found');
  await recomputeMatchesForRequirement(params.id);
  return ok({ saved: true });
});
