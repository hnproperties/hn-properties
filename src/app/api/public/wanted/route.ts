import type { NextRequest } from 'next/server';
import { clientIp, ok, route } from '@/lib/api';
import { hashIp } from '@/lib/audit';
import { tooMany } from '@/lib/errors';
import { area } from '@/lib/format';
import { getPublicRequirements } from '@/lib/public-data';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/** What the company is looking for on behalf of its clients: the website's Wanted page, for the app. Never says who the client is. */
export const GET = route(async (req: NextRequest) => {
  const limit = rateLimit(`public-wanted:${hashIp(clientIp(req)) ?? 'unknown'}`, 30, 60_000);
  if (!limit.allowed) throw tooMany('Too many requests. Please try again shortly.');
  const rows = await getPublicRequirements();
  return ok({
    rows: rows.map((r) => ({
      id: r.id,
      code: r.code,
      isRent: r.listingType !== 'SALE',
      types: r.categories.map((c: any) => c.category.name),
      places: r.locations.map((l: any) => l.location.name),
      budgetMin: r.budgetMin === null ? null : Number(r.budgetMin),
      budgetMax: r.budgetMax === null ? null : Number(r.budgetMax),
      size: r.areaMin || r.areaMax ? [r.areaMin && area(r.areaMin, r.areaUnit), r.areaMax && area(r.areaMax, r.areaUnit)].filter(Boolean).join(' to ') + (r.areaMax ? '' : ' or more') : null,
      bedrooms: r.bedroomsMin,
      purpose: r.purpose,
      timeline: r.timeline,
      note: r.publicNote,
      since: r.publishedAt ?? r.createdAt,
      urgent: r.isUrgent,
      budgetOnCall: r.budgetOnCall,
      daysAgo: r.daysAgo,
      foundIn: r.foundIn,
    })),
  });
});
