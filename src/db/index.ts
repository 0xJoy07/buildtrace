import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 10000,
  max: 5,
  statement_timeout: 30000,
});
pool.on("error", () => console.error("Idle PostgreSQL connection lost"));
export const db = drizzle(pool);
