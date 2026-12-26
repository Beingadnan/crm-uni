import { setHolidays } from "./time.ts";
import { inArray } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import { settings } from "../db/schema.ts";
import { DEFAULT_SETTINGS, type CrmSettings } from "./defaults.ts";

const KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof CrmSettings)[];

export async function getSettings(db: DB): Promise<CrmSettings> {
  const rows = await db.select().from(settings).where(inArray(settings.key, KEYS));
  const out = structuredClone(DEFAULT_SETTINGS) as Record<string, unknown>;
  for (const r of rows) {
    const def = out[r.key];
    out[r.key] =
      def && typeof def === "object" && !Array.isArray(def) && r.value && typeof r.value === "object"
        ? { ...(def as object), ...(r.value as object) }
        : r.value;
  }
  setHolidays((out as CrmSettings).holidays ?? []);
  return out as CrmSettings;
}

export async function saveSetting<K extends keyof CrmSettings>(db: DB, key: K, value: CrmSettings[K]) {
  await db
    .insert(settings)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
}
