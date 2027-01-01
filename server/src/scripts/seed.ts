/* Puts the sample data into the database at $ATLAS_DATABASE_URL, unless somebody uses it already. */
import { openDb } from '../db.js';
import { seedDatabase } from '../seed/seed-database.js';

const db = await openDb();
console.log((await seedDatabase(db)) ? 'Seeded sample data.' : 'Database already has users; nothing to seed.');
await db.close();
