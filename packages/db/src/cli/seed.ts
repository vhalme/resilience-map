import { createDb, requireEnv } from '../client.ts';
import { seedFixtures } from '../fixtures.ts';

// Seeds through the application role (DATABASE_URL), the same path the API uses.
const db = createDb(requireEnv('DATABASE_URL'));
try {
  const { inserted } = await seedFixtures(db);
  console.log(inserted ? 'seeded fixture observation' : 'fixture already present');
} finally {
  await db.destroy();
}
