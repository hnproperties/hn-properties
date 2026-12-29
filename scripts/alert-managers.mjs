/**
 * Run once:  node scripts/alert-managers.mjs
 *
 * An enquiry or visit request for a property that nobody looks after used to alert no one.
 * This changes two files so that the managers are told instead, and so that a tapped alert
 * opens the right lead. It changes only the lines it knows, and is safe to run again.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const DESK = (who) => `  // Whoever looks after the property, or the managers when nobody does.
  const desk = ${who}
    ? [${who.replace('?.', '.')}]
    : (await prisma.user.findMany({
        where: { isActive: true, role: { key: { in: ['SUPER_ADMIN', 'ADMIN', 'MANAGER'] } } },
        select: { id: true },
      })).map((person) => person.id);
  if (desk.length) {
    await notify(desk, {`;

const files = [
  {
    path: 'src/app/api/public/enquiries/route.ts',
    changes: [
      ['  if (listing?.assignedToId) {\n    await notify([listing.assignedToId], {', DESK('listing?.assignedToId')],
      ["      body: listing.publicTitle,\n      href: `/crm/leads`,", "      body: listing?.publicTitle ?? input.message?.slice(0, 120),\n      href: `/crm/leads?id=${lead.id}`,"],
    ],
  },
  {
    path: 'src/app/api/public/site-visits/route.ts',
    changes: [['  if (listing.assignedToId) {\n    await notify([listing.assignedToId], {', DESK('listing.assignedToId')]],
  },
];

let trouble = false;
for (const { path, changes } of files) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    console.log(`NOT FOUND: ${path}. Run this from C:\\Projects\\hn-properties`);
    trouble = true;
    continue;
  }
  const windows = text.includes('\r\n');
  let next = text.replace(/\r\n/g, '\n');
  if (next.includes('await notify(desk, {')) {
    console.log(`Already done: ${path}`);
    continue;
  }
  if (!changes.every(([from]) => next.includes(from))) {
    console.log(`LEFT AS IT WAS: ${path} is different from what was expected`);
    trouble = true;
    continue;
  }
  for (const [from, to] of changes) next = next.replace(from, () => to);
  writeFileSync(path, windows ? next.replace(/\n/g, '\r\n') : next);
  console.log(`Changed: ${path}`);
}
console.log(trouble ? 'Please send a screenshot of this to Claude.' : 'All done.');
