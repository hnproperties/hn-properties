import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { can } from '@/lib/rbac';
import { forbidden } from '@/lib/errors';
import { staffOrThrow } from '@/lib/core';
import { ROW_INCLUDE, SHELVES, propertyScope, rowOf, seesStock } from '@/lib/core-stock';

export const dynamic = 'force-dynamic';

const PER_PAGE = 25;

/** Properties on one shelf, newest first, with how many sit on each. A search or filter looks through the shelf it is given, or all of them. */
export const GET = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  if (!seesStock(user)) throw forbidden();

  const params = req.nextUrl.searchParams;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const shelf = SHELVES[params.get('shelf') ?? ''];
  const q = (params.get('q') ?? '').trim().slice(0, 80);
  const digits = q.replace(/\D/g, '').slice(-10);
  const number = (key: string) => {
    const n = Number(params.get(key));
    return params.get(key) && Number.isFinite(n) ? n : undefined;
  };
  const types = (params.get('types') ?? '').split(',').filter(Boolean).slice(0, 40);
  const places = (params.get('places') ?? '').split(',').filter(Boolean).slice(0, 40);
  const kind = params.get('kind');
  const low = number('min');
  const high = number('max');
  const beds = number('beds');
  const like = { contains: q, mode: 'insensitive' as const };

  const base: any = { property: { AND: [{ isArchived: false }, propertyScope(user)] } };
  const chosen: any[] = [
    kind === 'SALE' ? { listingType: 'SALE' } : {},
    kind === 'RENT' ? { listingType: { in: ['RENT', 'LEASE'] } } : {},
    types.length ? { property: { categoryId: { in: types } } } : {},
    places.length ? { property: { locationId: { in: places } } } : {},
    beds ? { property: { bedrooms: { gte: beds } } } : {},
    low !== undefined || high !== undefined ? { price: { gte: low, lte: high } } : {},
    params.get('hot') === '1' ? { isHotDeal: true, OR: [{ hotDealUntil: null }, { hotDealUntil: { gte: new Date() } }] } : {},
    q
      ? {
          OR: [
            { publicId: like },
            { publicTitle: like },
            { property: { code: like } },
            { property: { title: like } },
            { property: { colony: like } },
            { property: { landmark: like } },
            { property: { location: { name: like } } },
            // A name or number can only be searched by those who may see it.
            ...(can(user, 'owner.view') || can(user, 'owner.view.all') ? [{ property: { owner: { name: like } } }] : []),
            ...(digits.length >= 4 && can(user, 'owner.contact.view') ? [{ property: { owner: { phone: { contains: digits } } } }] : []),
          ],
        }
      : {},
  ];
  const where = { AND: [base, shelf ?? {}, ...chosen] };

  const names = Object.keys(SHELVES);
  const [rows, total, ...sizes] = await Promise.all([
    prisma.listing.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PER_PAGE, take: PER_PAGE, include: ROW_INCLUDE }),
    prisma.listing.count({ where }),
    // The chips count what the filters leave, so that a number is never a surprise when it is tapped.
    ...names.map((name) => prisma.listing.count({ where: { AND: [base, SHELVES[name], ...chosen] } })),
  ]);

  const now = new Date();
  return ok({ rows: rows.map((row) => rowOf(row, now)), total, page, counts: Object.fromEntries(names.map((name, i) => [name, sizes[i]])) });
});
