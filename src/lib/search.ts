import type { Prisma } from '@prisma/client';
import { FIELD_TYPES, ownerTypeFor } from './constants';
import { PUBLIC_LISTING_WHERE } from './visibility';

export type PublicQuery = {
  type?: string; // SALE | RENT
  q?: string;
  category?: string; // category slug
  segment?: string;
  location?: string; // location slug
  city?: string;
  min?: string;
  max?: string;
  areaMin?: string;
  areaMax?: string;
  beds?: string;
  bedsMax?: string;
  baths?: string;
  furnishing?: string;
  facing?: string;
  floors?: string; // floor numbers, e.g. '-1,0,1' or '3+' for the third and above (the Android app's filter)
  floorMin?: string;
  floorMax?: string;
  parking?: string;
  mainRoad?: string;
  corner?: string;
  gated?: string;
  ready?: string;
  verified?: string;
  featured?: string;
  hot?: string; // 'true' = only live Hot Deals (used by the Android app)
  sort?: string;
  page?: string;
};

const numeric = (v?: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Square feet in each unit a property can be measured in. A bigha differs from place to place; 12,000 is the usual figure for Madhya Pradesh. */
const SQFT_PER_UNIT: Record<string, number> = { SQFT: 1, SQYD: 9, SQM: 10.7639104, ACRE: 43560, HECTARE: 107639.104, BIGHA: 12000 };

/** Property types that have bedrooms: flats, houses, villas, builder floors and farmhouses, but not warehouses. */
const hasRooms = (slug: string) => !slug.includes('warehouse') && /flat|apartment|house|villa|builder/.test(slug);

/**
 * One filter builder, shared by the /buy and /rent pages, the public API and the
 * sitemap — so a listing can never be visible on one surface and hidden on another.
 */
export function buildPublicWhere(query: PublicQuery): Prisma.ListingWhereInput {
  const property: Prisma.PropertyWhereInput = {};
  const and: Prisma.ListingWhereInput[] = [PUBLIC_LISTING_WHERE];

  if (query.category) {
    const slugs = query.category.split(',').map((s) => s.trim()).filter(Boolean);
    property.category = slugs.length > 1 ? { slug: { in: slugs } } : { slug: slugs[0] };
  } else if (query.segment) {
    property.category = { segment: query.segment as any };
  }

  // beds is a minimum, bedsMax an upper bound — together they express "exactly 3 BHK"
  // or "up to 20 rooms" without needing two different filters.
  if (query.beds || query.bedsMax) {
    const rooms = {
      gte: query.beds ? Number(query.beds) : undefined,
      lte: query.bedsMax ? Number(query.bedsMax) : undefined,
    };
    // "A 3 BHK house, or a plot": the bedroom count applies to the homes only. Without
    // this every plot would vanish, because a plot never has a bedroom count.
    const roomless = (query.category ?? '').split(',').map((s) => s.trim()).filter((s) => s && !hasRooms(s));
    if (roomless.length) and.push({ OR: [{ property: { bedrooms: rooms } }, { property: { category: { slug: { in: roomless } } } }] });
    else property.bedrooms = rooms;
  }
  if (query.baths) property.bathrooms = { gte: Number(query.baths) };
  if (query.furnishing) property.furnishing = query.furnishing as any;
  if (query.facing) property.facing = query.facing as any;
  if (query.mainRoad === 'true') property.isMainRoad = true;
  if (query.corner === 'true') property.isCorner = true;
  if (query.gated === 'true') property.isGated = true;
  if (query.ready === 'true') property.isReadyToMove = true;
  if (query.verified === 'true') property.isVerified = true;
  if (query.parking === 'true') property.parkingCovered = { gte: 1 };

  const floorMin = numeric(query.floorMin);
  const floorMax = numeric(query.floorMax);
  if (floorMin || floorMax || query.floorMin === '0') {
    property.floorNumber = { gte: query.floorMin === '0' ? 0 : floorMin, lte: floorMax };
  }

  // "Ground or 1st floor." Like bedrooms, it only narrows the types that sit on a floor,
  // so a plot picked together with shops does not vanish.
  if (query.floors) {
    const wanted = query.floors.split(',').map((f) => f.trim()).filter((f) => /^-?\d{1,3}\+?$/.test(f)).slice(0, 12);
    const floorless = (query.category ?? '').split(',').map((s) => s.trim()).filter((s) => s && !FIELD_TYPES.floorNumber.includes(ownerTypeFor(s) ?? ''));
    if (wanted.length) {
      and.push({
        OR: [
          ...wanted.map((f) => ({ property: { floorNumber: f.endsWith('+') ? { gte: parseInt(f, 10) } : f === '-1' ? { lt: 0 } : parseInt(f, 10) } })),
          ...(floorless.length ? [{ property: { category: { slug: { in: floorless } } } }] : []),
        ],
      });
    }
  }

  const areaMin = numeric(query.areaMin);
  const areaMax = numeric(query.areaMax);
  if (areaMin || areaMax) {
    // The range always arrives in square feet, but each property keeps the unit it was
    // entered in, so 45 acres is stored as 45. Compare every unit in its own terms.
    property.OR = Object.entries(SQFT_PER_UNIT).map(([unit, sqft]) => {
      const slack = sqft === 1 ? 0 : 0.0005; // rounding in the conversion must not drop an exact match
      const range = {
        gte: areaMin ? (areaMin / sqft) * (1 - slack) : undefined,
        lte: areaMax ? (areaMax / sqft) * (1 + slack) : undefined,
      };
      return {
        areaUnit: unit as any,
        OR: [{ builtUpArea: range }, { carpetArea: range }, { superBuiltArea: range }, { plotArea: range }],
      };
    });
  }

  if (query.location) {
    and.push({
      OR: [
        { publicLocation: { slug: query.location } },
        { property: { location: { slug: query.location } } },
        { property: { location: { parent: { slug: query.location } } } },
      ],
    });
  }
  if (query.city) {
    and.push({
      OR: [
        { property: { location: { slug: query.city } } },
        { property: { location: { parent: { slug: query.city } } } },
        { property: { location: { parent: { parent: { slug: query.city } } } } },
      ],
    });
  }

  if (query.type === 'RENT') and.push({ listingType: { in: ['RENT', 'LEASE'] } });
  else if (query.type === 'SALE') and.push({ listingType: 'SALE' });

  const min = numeric(query.min);
  const max = numeric(query.max);
  if (min || max) and.push({ price: { gte: min, lte: max } });
  if (query.featured === 'true') and.push({ isFeatured: true });
  // Same rule as the website's Hot Deals shelf (lib/public-data getHotDeals): a deal
  // with no end date runs until it is unticked; one with a date drops off once it passes.
  if (query.hot === 'true') {
    and.push({ isHotDeal: true, OR: [{ hotDealUntil: null }, { hotDealUntil: { gte: new Date() } }] });
  }

  if (query.q) {
    const term = query.q.trim();
    and.push({
      OR: [
        { publicTitle: { contains: term, mode: 'insensitive' } },
        { publicId: { contains: term, mode: 'insensitive' } },
        { publicDescription: { contains: term, mode: 'insensitive' } },
        { property: { colony: { contains: term, mode: 'insensitive' } } },
        { property: { landmark: { contains: term, mode: 'insensitive' } } },
        { property: { location: { name: { contains: term, mode: 'insensitive' } } } },
        { property: { category: { name: { contains: term, mode: 'insensitive' } } } },
      ],
    });
  }

  if (Object.keys(property).length) and.push({ property });
  return { AND: and };
}

export function publicOrderBy(sort?: string): Prisma.ListingOrderByWithRelationInput[] {
  switch (sort) {
    case 'price-asc':
      return [{ price: 'asc' }];
    case 'price-desc':
      return [{ price: 'desc' }];
    case 'popular':
      return [{ viewCount: 'desc' }, { publishedAt: 'desc' }];
    case 'oldest':
      return [{ publishedAt: 'asc' }];
    default:
      return [{ isFeatured: 'desc' }, { publishedAt: 'desc' }];
  }
}

export const PAGE_SIZE = 12;
