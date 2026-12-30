import { prisma, plain } from '@/lib/prisma';
import { currentOwner } from '@/lib/owner-session';
import { CLEARED_SELECT, leavesOn, stillInAccount } from '@/lib/after-sale';

export const dynamic = 'force-dynamic';

/**
 * The signed-in owner's own properties, for the Android app's Account tab.
 *
 * The same scoping and the same deliberately narrow field list as the website's
 * /account page: only properties on the account's own owner record, and nothing
 * the desk keeps privately (notes, minimum price, assigned agent, leads).
 */
export async function GET() {
  const account = await currentOwner();
  if (!account) return Response.json({ error: 'Please sign in' }, { status: 401 });

  const all = account.ownerId
    ? await prisma.property.findMany({
        where: { ownerId: account.ownerId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          code: true,
          title: true,
          colony: true,
          createdAt: true,
          isArchived: true,
          category: { select: { name: true } },
          location: { select: { name: true } },
          media: {
            where: { isPublic: true },
            orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }],
            take: 1,
            select: { url: true, thumbUrl: true },
          },
          listings: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, status: true, listingType: true, price: true, publicId: true, updatedAt: true },
          },
          statusRequests: {
            where: { state: 'PENDING' },
            select: { id: true, requested: true, createdAt: true },
            take: 1,
          },
          activities: CLEARED_SELECT,
        },
      })
    : [];

  // A sold property leaves the account after a month; until then the app says when.
  const properties = all.filter(stillInAccount).map(({ activities, ...property }) => {
    const listing = property.listings[0];
    return { ...property, leavesAt: listing?.status === 'SOLD' ? leavesOn(listing).toISOString() : null };
  });

  return Response.json({
    data: {
      account: {
        name: account.name,
        email: account.email,
        photoUrl: account.photoUrl,
        linked: !!account.ownerId,
      },
      properties: plain(properties),
    },
  });
}
