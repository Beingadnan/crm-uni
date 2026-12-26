import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { teamMembers } from "@/db/schema";
import { auth, devLoginEnabled } from "@/lib/server/auth";
import { getSessionState } from "@/lib/server/session";

/**
 * Ends the session of a counsellor whose shift is over (pages send them here), then shows the
 * sign-in page with a note. It only acts when the shift really is over, so a link to this address
 * can't sign anyone else out.
 */
export async function GET(req: Request) {
  const s = await getSessionState();
  if (s.kind !== "shift_over" || devLoginEnabled()) return NextResponse.redirect(new URL(s.kind === "member" ? "/" : "/sign-in", req.url));
  try {
    const db = await getDb();
    await db.update(teamMembers).set({ signedInAt: null }).where(sql`lower(${teamMembers.email}) = ${s.email.toLowerCase()}`);
    await auth().signOut();
  } catch (e) {
    console.error("[auth] shift sign-out failed:", (e as Error).message);
  }
  return NextResponse.redirect(new URL("/sign-in?ended=1", req.url));
}

export const dynamic = "force-dynamic";
