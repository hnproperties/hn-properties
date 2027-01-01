/**
 * Runs before every build. The new code asks the database for two boxes that
 * `npm run db:push` adds. Without them every property page would fail, so the build
 * stops here instead and the website that is live now stays as it is.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient({ log: [] });
let rows;
try {
  rows = await prisma.$queryRawUnsafe(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'Property' AND column_name IN ('consultantId', 'consultantSharePct')`,
  );
} catch {
  console.log('The database could not be asked just now, so its boxes were not checked.');
} finally {
  await prisma.$disconnect();
}
if (rows && rows.length < 2) {
  console.error('\nSTOP: the database is not ready for this update yet.\nRun this first:  npm run db:push\nThen run the build again. Nothing on your live website has changed.\n');
  process.exit(1);
}
