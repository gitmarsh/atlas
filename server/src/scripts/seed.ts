/* Creates or tops up the database at $ATLAS_DB_PATH with the sample data. */
import { openDb } from '../db.js';
import { seedDatabase } from '../seed/seed-database.js';

const db = await openDb(process.env.ATLAS_DB_PATH ?? './data/atlas.db');
console.log((await seedDatabase(db)) ? 'Seeded sample data.' : 'Database already has users; nothing to seed.');
