import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';

export const dynamic = 'force-dynamic';

/**
 * Options for the Android app's filter sheet: every active property type and every
 * active locality, so a buyer can pick any of them — not only ones with a listing
 * right now. Names and slugs only, the same text printed on the website's own pages.
 *
 * Cached at the edge for five minutes; a newly added locality shows up in the app
 * shortly after, without the database being asked on every app launch.
 */
export const GET = route(async (_req: NextRequest) => {
  const [categories, locations] = await Promise.all([
    prisma.propertyCategory.findMany({
      where: { isActive: true },
      select: { slug: true, name: true, segment: true, isLand: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.location.findMany({
      where: { isActive: true, type: { in: ['AREA', 'LOCALITY'] } },
      select: { slug: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ]);

  // A slug is only unique under its parent; the public search matches by slug
  // alone, so one entry per slug is all the app needs.
  const seen = new Set<string>();
  const localities = locations.filter((l) => (seen.has(l.slug) ? false : (seen.add(l.slug), true)));

  return ok(
    { categories, localities },
    { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=86400' } },
  );
});
