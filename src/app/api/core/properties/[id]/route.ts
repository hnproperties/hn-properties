import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { ok, parse, readJson, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden, notFound } from '@/lib/errors';
import { staffOrThrow } from '@/lib/core';
import { FULL_INCLUDE, fullOf, matchingClients, propertyScope, seesStock } from '@/lib/core-stock';

export const dynamic = 'force-dynamic';

/** One property. The id may be the property's own or that of one of its listings. */
export const GET = route(async (_req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!seesStock(user)) throw forbidden();
  const property = await prisma.property.findFirst({
    where: { AND: [propertyScope(user), { OR: [{ id: params.id }, { listings: { some: { id: params.id } } }] }] },
    include: FULL_INCLUDE,
  });
  if (!property) throw notFound('Property not found');
  const full = fullOf(property, params.id, user);
  const live = full.listing && full.listing.status === 'PUBLISHED' && full.listing.isPublic;
  return ok({ ...full, matches: live ? await matchingClients(full.listing!.id, user) : [] });
});

const PROPERTY_BOXES = [
  'colony', 'landmark', 'addressLine', 'mapLink', 'latitude', 'longitude', 'plotArea', 'builtUpArea', 'superBuiltArea', 'carpetArea',
  'floorNumber', 'totalFloors', 'bedrooms', 'bathrooms', 'balconies', 'parkingCovered', 'furnishing', 'facing', 'constructionYear',
  'ownerExpectation', 'minimumPrice', 'privateNotes', 'ownerId', 'consultantId', 'consultantSharePct',
] as const;
const LISTING_BOXES = ['publicDescription', 'securityDeposit', 'maintenance'] as const;
const PRIVATE: string[] = ['ownerExpectation', 'minimumPrice', 'privateNotes'];

const clearSchema = z.object({
  property: z.array(z.enum(PROPERTY_BOXES)).default([]),
  listing: z.array(z.enum(LISTING_BOXES)).default([]),
  listingId: z.string().max(60).optional(),
});

/** Empties boxes. The CRM's own routes read an empty box as "leave it as it was". */
export const PATCH = route(async (req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!can(user, 'property.edit')) throw forbidden();
  const input = parse(clearSchema, await readJson(req));
  if (input.property.some((box) => PRIVATE.includes(box)) && !can(user, 'property.private.view')) throw forbidden();
  const property = await prisma.property.findFirst({ where: { AND: [propertyScope(user), { id: params.id }] }, select: { id: true } });
  if (!property) throw notFound('Property not found');
  const empty = (boxes: readonly string[]) => Object.fromEntries(boxes.map((box) => [box, null]));
  if (input.property.length) await prisma.property.update({ where: { id: property.id }, data: empty(input.property) });
  if (input.listing.length && input.listingId) {
    await prisma.listing.updateMany({ where: { id: input.listingId, propertyId: property.id }, data: empty(input.listing) });
  }
  return ok({ saved: true });
});
