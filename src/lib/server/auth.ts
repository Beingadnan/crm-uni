import { createNeonAuth, type NeonAuth } from "@neon/auth/next/server";

let instance: NeonAuth | undefined;

/** Created on first use so a build without the env vars still works. */
export function auth(): NeonAuth {
  if (!instance) {
    const baseUrl = process.env.NEON_AUTH_BASE_URL;
    const secret = process.env.NEON_AUTH_COOKIE_SECRET;
    if (!baseUrl || !secret) throw new Error("NEON_AUTH_BASE_URL and NEON_AUTH_COOKIE_SECRET must be set");
    instance = createNeonAuth({ baseUrl, cookies: { secret }, logLevel: "warn" });
  }
  return instance;
}

/** Local development only: sign in as a team member by email without Neon Auth. Never in production. */
export function devLoginEnabled() {
  return process.env.NODE_ENV !== "production" && process.env.CRM_DEV_LOGIN === "1";
}
