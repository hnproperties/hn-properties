import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, route } from '@/lib/api';
import { staffOrThrow } from '@/lib/core';

export const dynamic = 'force-dynamic';

const PER_PAGE = 40;

/** This person's own alerts, newest first. */
export const GET = route(async (req: NextRequest) => {
  const user = await staffOrThrow();
  const page = Math.max(1, Number(req.nextUrl.searchParams.get('page')) || 1);
  const where = { userId: user.id };
  const [rows, total] = await Promise.all([
    prisma.notification.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * PER_PAGE, take: PER_PAGE,
      select: { id: true, kind: true, title: true, body: true, href: true, isRead: true, createdAt: true },
    }),
    prisma.notification.count({ where }),
  ]);
  return ok({ rows, total, page });
});

/** All of them have been seen. */
export const POST = route(async () => {
  const user = await staffOrThrow();
  await prisma.notification.updateMany({ where: { userId: user.id, isRead: false }, data: { isRead: true } });
  return ok({ saved: true });
});
