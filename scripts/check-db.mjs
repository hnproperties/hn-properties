/**
 * Runs before every build. The new code asks the database for boxes that
 * `npm run db:push` adds. Without them pages would fail, so the build stops here
 * instead and the website that is live now stays as it is.
 */
import { PrismaClient } from '@prisma/client';

const NEEDED = {
  Property: ['consultantId', 'consultantSharePct'],
  Requirement: ['isUrgent', 'showBudget', 'publicUntil', 'foundAt'],
  RequirementOffer: ['photos', 'consultantId'],
};

const prisma = new PrismaClient({ log: [] });
let rows;
try {
  rows = await prisma.$queryRawUnsafe(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name IN (${Object.keys(NEEDED).map((t) => `'${t}'`).join(', ')})`,
  );
} catch {
  console.log('The database could not be asked just now, so its boxes were not checked.');
} finally {
  await prisma.$disconnect();
}
if (rows) {
  const there = new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
  const missing = Object.entries(NEEDED).flatMap(([t, cols]) => cols.map((c) => `${t}.${c}`)).filter((c) => !there.has(c));
  if (missing.length) {
    console.error(`\nSTOP: the database is not ready for this update yet.\nRun this first:  npm run db:push\nThen run the build again. Nothing on your live website has changed.\n(Missing: ${missing.join(', ')})\n`);
    process.exit(1);
  }
}
