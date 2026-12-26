import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema.ts";

/** Works for the database and for a transaction inside it. */
export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

let cached: Promise<DB> | undefined;

function isLocal(url: string) {
  return process.env.DB_DRIVER === "pg" || /@(localhost|127\.0\.0\.1)[:/]/.test(url);
}

async function connect(): Promise<DB> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  if (isLocal(url)) {
    // Local development and tests only: plain Postgres over TCP.
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    return drizzle(new Pool({ connectionString: url, max: 5 }), { schema }) as unknown as DB;
  }
  // Neon over WebSockets: supports the transactions that lead assignment needs.
  const { Pool } = await import("@neondatabase/serverless");
  const { drizzle } = await import("drizzle-orm/neon-serverless");
  return drizzle(new Pool({ connectionString: url }), { schema }) as unknown as DB;
}

export function getDb(): Promise<DB> {
  cached ??= connect();
  return cached;
}

export { schema };
