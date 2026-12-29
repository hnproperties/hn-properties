import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { ok, route, readJson, parse } from '@/lib/api';
import { can } from '@/lib/rbac';
import { activity } from '@/lib/audit';
import { forbidden, notFound } from '@/lib/errors';
import { leadScope, staffOrThrow } from '@/lib/core';

export const dynamic = 'force-dynamic';

const schema = z.object({ note: z.string().trim().min(1, 'Write a few words first').max(500) });

/** "Called, wants to see it on Friday." Goes into the lead's history and counts as contact. */
export const POST = route(async (req: NextRequest, { params }: { params: { id: string } }) => {
  const user = await staffOrThrow();
  if (!can(user, 'lead.edit')) throw forbidden();
  const { note } = parse(schema, await readJson(req));

  const lead = await prisma.lead.findFirst({ where: { AND: [{ id: params.id }, leadScope(user)] }, select: { id: true } });
  if (!lead) throw notFound('Lead not found');

  await activity({ entityType: 'lead', entityId: lead.id, userId: user.id, action: 'Note', detail: note });
  await prisma.lead.update({ where: { id: lead.id }, data: { lastContactAt: new Date() } });
  return ok({ saved: true }, { status: 201 });
});
