import { prisma } from '@/lib/prisma';

/**
 * Finds a property category from a slug sent by a form.
 *
 * The website's Sell, Give on Rent and Requirement forms send short names for four
 * types ('flat', 'house', 'shop', 'office'), while the database slugs for those
 * merged categories are longer ('flat-apartment' and so on). Looking the short name
 * up directly found nothing, so the property was filed under whatever category
 * came first. This accepts either spelling.
 */
const SHORT_TO_SLUG: Record<string, string> = {
  flat: 'flat-apartment',
  house: 'house-villa',
  shop: 'commercial-shop-showroom',
  office: 'office-space',
};

export async function findCategoryBySlug(slug?: string | null) {
  if (!slug) return null;
  const exact = await prisma.propertyCategory.findUnique({ where: { slug } });
  if (exact) return exact;
  const mapped = SHORT_TO_SLUG[slug];
  return mapped ? prisma.propertyCategory.findUnique({ where: { slug: mapped } }) : null;
}
