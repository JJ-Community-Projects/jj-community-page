import { defineConfig } from 'drizzle-kit';

// The donation reader campaign Durable Object's own SQLite schema (not D1, see drizzle.config.ts).
// Migrations go next to the object, never into ./drizzle: wrangler and the tests apply every .sql
// in ./drizzle to D1.
export default defineConfig({
  out: './src/do/donationReader/db/migrations',
  schema: './src/do/donationReader/db/schema.ts',
  dialect: 'sqlite',
  driver: 'durable-sqlite',
});
