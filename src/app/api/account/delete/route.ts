import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { currentOwner, OWNER_COOKIE } from '@/lib/owner-session';
import { notify, activity } from '@/lib/audit';

export const dynamic = 'force-dynamic';

/**
 * An owner deleting their own account, from the app or from /delete-account.
 *
 * The sign-in account goes at once, and with it the Google link, status requests and
 * web alerts (all cascade). The CRM's owner record and listings are HN's working
 * records of an instruction, so the desk is told to clear those by hand, as the
 * page promises. If there is no such record there is nothing more to do.
 */
export async function POST() {
  const account = await currentOwner();
  if (!account) return Response.json({ error: 'Please sign in' }, { status: 401 });

  await prisma.$transaction([
    // Untie the phone first; it may still want general alerts, which name nobody.
    prisma.appDevice.updateMany({ where: { ownerAccountId: account.id }, data: { ownerAccountId: null } }),
    prisma.ownerAccount.delete({ where: { id: account.id } }),
  ]);
  cookies().delete(OWNER_COOKIE);

  if (account.ownerId) {
    const [owner, reviewers] = await Promise.all([
      prisma.owner.findUnique({ where: { id: account.ownerId }, select: { id: true, code: true, name: true } }),
      prisma.user.findMany({
        where: { isActive: true, role: { key: { in: ['SUPER_ADMIN', 'ADMIN', 'MANAGER'] } } },
        select: { id: true },
      }),
    ]);
    if (owner) {
      await notify(
        reviewers.map((reviewer: { id: string }) => reviewer.id),
        {
          kind: 'OWNER_ACCOUNT_DELETED',
          title: `${owner.name} (${owner.code}) deleted their account`,
          body: 'Take down their listings and remove their contact details within 30 days, keeping only what the law requires.',
          href: '/crm/owners',
        },
      );
      await activity({
        entityType: 'owner',
        entityId: owner.id,
        action: 'Owner deleted their sign-in account and asked for their details to be removed',
      });
    }
  }

  return Response.json({ data: { ok: true } });
}
