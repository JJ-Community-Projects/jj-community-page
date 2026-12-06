import { defineConfig } from 'drizzle-kit';

// Donation reader campaign DO's own SQLite schema (not D1, see drizzle.config.ts). Migrations stay
// next to the DO, never in ./drizzle: wrangler and the tests apply every .sql there to D1.
export default defineConfig({
  out: './src/do/donationReader/db/migrations',
  schema: './src/do/donationReader/db/schema.ts',
  dialect: 'sqlite',
  driver: 'durable-sqlite',
});
