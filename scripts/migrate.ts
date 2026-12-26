// Applies the SQL files in ./drizzle to DATABASE_URL. Run: npm run db:migrate
import { getDb } from "../src/db/index.ts";

const url = process.env.DATABASE_URL ?? "";
const db = await getDb();
if (process.env.DB_DRIVER === "pg" || /@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  await migrate(db as never, { migrationsFolder: "./drizzle" });
} else {
  const { migrate } = await import("drizzle-orm/neon-serverless/migrator");
  await migrate(db as never, { migrationsFolder: "./drizzle" });
}
console.log("Migrations applied");
process.exit(0);
