import { cache } from "react";
import { cookies } from "next/headers";
import { after, connection } from "next/server";
import { redirect } from "next/navigation";
import { eq, sql } from "drizzle-orm";
import { getDb, type DB } from "../../db/index.ts";
import { rolePermissions, teamMembers } from "../../db/schema.ts";
import { actorOf, can, type Actor, type Permission } from "../permissions.ts";
import { auth, devLoginEnabled } from "./auth.ts";
import { endsWithShift, isSignedIn } from "../presence.ts";
import { getSettings } from "../settings.ts";
import { takeAssignLock } from "../assign.ts";
import { giveWaitingLeads } from "../tick.ts";
import { fireEvent } from "../automations.ts";

/** Hands out leads that were waiting for someone to sign in. Never throws into the page. */
async function giveWaitingNow() {
  try {
    const db = await getDb();
    const cfg = await getSettings(db);
    const given = await db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as DB;
      await takeAssignLock(tx);
      return giveWaitingLeads(tx, cfg, new Date());
    });
    for (const id of given) await fireEvent(db, "lead_assigned", id, { cfg, now: new Date() });
  } catch (e) {
    console.error("[presence] giving waiting leads failed:", (e as Error).message);
  }
}

export const DEV_COOKIE = "crm_dev_email";

type Who = { email: string; authUserId: string | null; verified: boolean };

async function signedIn(): Promise<Who | null> {
  await connection(); // always per request, never prerendered
  if (devLoginEnabled()) {
    const email = (await cookies()).get(DEV_COOKIE)?.value;
    return email ? { email, authUserId: null, verified: true } : null;
  }
  const { data } = await auth().getSession();
  const user = data?.user;
  if (!user?.email) return null;
  return { email: user.email, authUserId: user.id, verified: user.emailVerified === true };
}

export type SessionState =
  | { kind: "signed_out" }
  | { kind: "unverified"; email: string }
  | { kind: "not_invited"; email: string }
  /** A counsellor whose shift ended since they signed in: sign them out (see /sign-out). */
  | { kind: "shift_over"; email: string }
  | { kind: "member"; me: Actor; db: DB };

/** Who is signed in, and whether they are an active member of the team. One lookup per request. */
export const getSessionState = cache(async (): Promise<SessionState> => {
  const who = await signedIn();
  if (!who) return { kind: "signed_out" };
  // An email/password account only counts once its email is verified, so nobody can claim an invited address.
  if (!who.verified) return { kind: "unverified", email: who.email };
  const db = await getDb();
  // The member and their role's permissions in one round trip (every page waits on this).
  const [row] = await db
    .select({ me: teamMembers, perms: rolePermissions.permissions })
    .from(teamMembers)
    .leftJoin(rolePermissions, eq(rolePermissions.role, teamMembers.role))
    .where(sql`lower(${teamMembers.email}) = ${who.email.toLowerCase()} and ${teamMembers.active}`)
    .limit(1);
  if (!row) return { kind: "not_invited", email: who.email };
  const me = row.me;
  const now = new Date();
  const patch: Partial<typeof teamMembers.$inferInsert> = {};
  if (who.authUserId && me.authUserId !== who.authUserId) patch.authUserId = who.authUserId;
  if (me.signedInAt && !isSignedIn(me, now)) {
    // Their shift ended since they signed in: counsellors are signed out, the owner and admins just roll over.
    if (endsWithShift(me) && !devLoginEnabled()) return { kind: "shift_over", email: who.email };
    patch.signedInAt = now;
  } else if (!me.signedInAt) patch.signedInAt = now; // a fresh sign-in
  if (Object.keys(patch).length) {
    await db.update(teamMembers).set(patch).where(eq(teamMembers.id, me.id));
    Object.assign(me, patch);
    // Just signed in: leads waiting in Unassigned can go out now instead of at the next tick.
    if (patch.signedInAt && me.receivesLeads) after(() => giveWaitingNow());
  }
  return { kind: "member", me: actorOf(me, row.perms), db };
});

/**
 * For pages and actions: the signed-in member, or a redirect to sign in.
 * Partner logins only reach the partner portal; everything else sends them there.
 */
export async function requireMember(opts: { partner?: boolean } = {}): Promise<{ me: Actor; db: DB }> {
  const s = await getSessionState();
  if (s.kind !== "member") redirect(s.kind === "signed_out" ? "/sign-in" : s.kind === "shift_over" ? "/sign-out?ended=1" : "/no-access");
  if (s.me.role === "partner" && !opts.partner) redirect("/partner");
  return { me: s.me, db: s.db };
}

/** The member, if their role has every one of these permissions; otherwise back to their home page. */
export async function requirePerm(...perms: Permission[]) {
  const r = await requireMember();
  if (!perms.every((p) => can(r.me, p))) redirect("/");
  return r;
}

/** The member, if their role has at least one of these permissions. */
export async function requireAnyPerm(...perms: Permission[]) {
  const r = await requireMember();
  if (!perms.some((p) => can(r.me, p))) redirect("/");
  return r;
}
