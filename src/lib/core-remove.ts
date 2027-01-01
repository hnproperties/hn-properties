import type { CurrentUser } from './auth';
import { scopeWhere, type ResourceDef } from './api';
import { audit } from './audit';
import { badRequest, forbidden, notFound } from './errors';
import { emitChange } from './events';
import { prisma } from './prisma';
import { can } from './rbac';
import { clientResource, consultantResource, dealResource, leadResource, ownerResource, propertyResource, requirementResource } from './resources';
import { OPEN_VISITS } from './core-people';
import { dropPhotos } from './wanted';

/**
 * Deleting from the HN Core phone app.
 *
 * Before anything goes, the app shows what will go with it. Whatever the business
 * still needs, such as a finished deal or an owner who has properties, is refused
 * with the reason and with what to do instead.
 */
export type Removal = {
  name: string;
  /** Why it has to stay. Null when it may be deleted. */
  why: string | null;
  /** What disappears with it, in words. */
  goes: string[];
  /** A better way, where there usually is one. */
  tip: string | null;
};

type Kind = {
  def: ResourceDef;
  look: (id: string) => Promise<Removal>;
  /** Tidied up first, so nothing is left pointing at a record that is gone. */
  before?: (id: string) => any[];
};

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const some = (n: number, one: string, more?: string) => (n > 0 ? [many(n, one, more)] : []);

const cancelVisits = (where: any) =>
  prisma.siteVisit.updateMany({ where: { AND: [where, { status: { in: OPEN_VISITS } }] }, data: { status: 'CANCELLED' } });

export const REMOVABLE: Record<string, Kind> = {
  leads: {
    def: leadResource,
    look: async (id) => {
      const row = await prisma.lead.findUniqueOrThrow({
        where: { id },
        select: { name: true, _count: { select: { deals: true, followUps: true, siteVisits: { where: { status: { in: OPEN_VISITS } } } } } },
      });
      return {
        name: row.name,
        why: row._count.deals ? 'A deal was started from this lead. Delete the deal first if it was a mistake.' : null,
        goes: [...some(row._count.followUps, 'follow-up'), ...(row._count.siteVisits ? [`${many(row._count.siteVisits, 'planned visit')} (cancelled)`] : [])],
        tip: 'If they are only not interested any more, mark the lead Lost instead. Your reports stay right that way.',
      };
    },
    before: (id) => [cancelVisits({ leadId: id })],
  },
  clients: {
    def: clientResource,
    look: async (id) => {
      const row = await prisma.client.findUniqueOrThrow({
        where: { id },
        select: { name: true, _count: { select: { deals: true, requirements: true, followUps: true, leads: true, siteVisits: { where: { status: { in: OPEN_VISITS } } } } } },
      });
      const c = row._count;
      return {
        name: row.name,
        why: c.deals ? `${row.name} is the buyer or tenant in ${many(c.deals, 'deal')}, so this record has to stay.` : null,
        goes: [...some(c.requirements, 'requirement'), ...some(c.followUps, 'follow-up'), ...(c.siteVisits ? [`${many(c.siteVisits, 'planned visit')} (cancelled)`] : [])],
        tip: c.leads ? 'Their leads stay in the Leads list.' : null,
      };
    },
    before: (id) => [cancelVisits({ clientId: id })],
  },
  owners: {
    def: ownerResource,
    look: async (id) => {
      const row = await prisma.owner.findUniqueOrThrow({
        where: { id },
        select: { name: true, account: { select: { id: true } }, _count: { select: { properties: true, deals: true, followUps: true } } },
      });
      const c = row._count;
      return {
        name: row.name,
        why: c.deals
          ? `${row.name} is the owner in ${many(c.deals, 'deal')}, so this record has to stay.`
          : c.properties
            ? `${row.name} still has ${many(c.properties, 'property', 'properties')} here. Delete those first, or give them another owner.`
            : null,
        goes: some(c.followUps, 'follow-up'),
        tip: row.account ? 'They can still sign in to the HN Properties app, but will see no properties there.' : null,
      };
    },
  },
  requirements: {
    def: requirementResource,
    look: async (id) => {
      const row = await prisma.requirement.findUniqueOrThrow({ where: { id }, select: { code: true, isPublic: true, client: { select: { name: true } }, _count: { select: { offers: true } } } });
      return {
        name: `${row.client.name}'s requirement`,
        why: null,
        goes: [...(row.isPublic ? ["Its place under We're Looking For"] : []), ...some(row._count.offers, 'answer from an owner or consultant', 'answers from owners and consultants')],
        tip: 'If they have found something, mark it Found instead. The client stays either way.',
      };
    },
  },
  properties: {
    def: propertyResource,
    look: async (id) => {
      const row = await prisma.property.findUniqueOrThrow({
        where: { id },
        select: {
          title: true,
          listings: { select: { status: true, visibility: true, publicTitle: true, _count: { select: { deals: true, siteVisits: true, leads: true } } } },
          _count: { select: { media: true } },
        },
      });
      const sum = (key: 'deals' | 'siteVisits' | 'leads') => row.listings.reduce((n, l) => n + l._count[key], 0);
      const live = row.listings.some((l) => l.status === 'PUBLISHED' && l.visibility === 'PUBLIC');
      const closed = row.listings.some((l) => ['SOLD', 'RENTED'].includes(l.status));
      return {
        name: row.listings[0]?.publicTitle ?? row.title,
        why: sum('deals') ? `It has ${many(sum('deals'), 'deal')}, and your accounts need it. Take it off the website instead.` : null,
        goes: [
          ...(live ? ['Its page on the website and in the app'] : []),
          ...(row._count.media ? [`${many(row._count.media, 'photo')}, for good`] : []),
          ...some(sum('siteVisits'), 'visit'),
        ],
        tip: closed
          ? 'This one is sold or rented out. Keeping it costs nothing and helps you answer questions later.'
          : sum('leads')
            ? `${many(sum('leads'), 'lead')} stay${sum('leads') === 1 ? 's' : ''}, but without the property. If it is sold, mark it Sold instead.`
            : 'If it is sold or rented out, mark it so instead.',
      };
    },
  },
  deals: {
    def: dealResource,
    look: async (id) => {
      const row = await prisma.deal.findUniqueOrThrow({
        where: { id },
        select: { code: true, stage: true, tokenAmount: true, commissions: { select: { isReceived: true } }, payments: { select: { paidAt: true } }, _count: { select: { offers: true } } },
      });
      const paid = row.payments.some((p) => p.paidAt) || row.commissions.some((c) => c.isReceived);
      return {
        name: `Deal ${row.code}`,
        why:
          row.stage === 'CLOSED_WON'
            ? 'This deal is done. It is part of your accounts and reports, so it has to stay.'
            : paid
              ? 'Money has been received on this deal, so it has to stay. Mark it Lost if it fell through.'
              : null,
        goes: [...some(row.commissions.length, 'fee'), ...some(row.payments.length, 'planned payment'), ...some(row._count.offers, 'offer')],
        tip: row.stage === 'CLOSED_LOST' ? null : 'If it fell through, mark it Lost instead, so you can see why later.',
      };
    },
  },
  consultants: {
    def: consultantResource,
    look: async (id) => {
      const row = await prisma.consultant.findUniqueOrThrow({
        where: { id },
        select: { contactName: true, _count: { select: { users: true, deals: true, commissions: true, leads: true, properties: true } } },
      });
      const c = row._count;
      const ties = [...some(c.properties, 'property', 'properties'), ...some(c.deals, 'deal'), ...some(c.commissions, 'share of a fee', 'shares of fees'), ...some(c.leads, 'lead'), ...some(c.users, 'login')];
      return { name: row.contactName, why: ties.length ? `${row.contactName} is still named on ${ties.join(', ')}, so this record has to stay.` : null, goes: [], tip: null };
    },
  },
};

async function found(what: string, id: string, user: CurrentUser) {
  const kind = Object.hasOwn(REMOVABLE, what) ? REMOVABLE[what] : undefined;
  if (!kind) throw notFound();
  if (!can(user, `${kind.def.name}.delete`)) throw forbidden('Your role cannot delete this');
  const row = await (prisma as any)[kind.def.model].findFirst({
    where: { AND: [{ id }, scopeWhere(kind.def, user)] },
    ...(kind.def.itemInclude ? { include: kind.def.itemInclude } : {}),
  });
  if (!row) throw notFound(`${kind.def.label} not found`);
  return { kind, row };
}

export async function lookAt(what: string, id: string, user: CurrentUser) {
  const { kind } = await found(what, id, user);
  return kind.look(id);
}

export async function remove(what: string, id: string, user: CurrentUser, ip: string | null) {
  const { kind, row } = await found(what, id, user);
  // Looked at again here: something may have been added since the question was asked.
  const plan = await kind.look(id);
  if (plan.why) throw badRequest(plan.why);
  await kind.def.beforeDelete?.(row, user);
  // The photographs people sent for it would otherwise stay in storage for ever.
  const wants = what === 'requirements' ? { requirementId: id } : what === 'clients' ? { requirement: { clientId: id } } : null;
  const sent = wants ? await prisma.requirementOffer.findMany({ where: wants, select: { photos: true } }) : [];
  await prisma.$transaction([...(kind.before?.(id) ?? []), (prisma as any)[kind.def.model].delete({ where: { id } })]);
  await kind.def.afterDelete?.(row, user);
  await dropPhotos(sent.flatMap((o) => o.photos));
  await audit({ user, action: `${kind.def.name}.deleted`, entityType: kind.def.name, entityId: id, entityCode: row.code ?? row.publicId, summary: plan.name, ip });
  emitChange({ kind: 'changed', title: `${kind.def.label} deleted` });
}
