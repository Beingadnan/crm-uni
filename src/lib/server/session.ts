import { cache } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { eq, sql } from "drizzle-orm";
import { getDb, type DB } from "../../db/index.ts";
import { rolePermissions, teamMembers } from "../../db/schema.ts";
import { actorOf, can, type Actor, type Permission } from "../permissions.ts";
import { auth, devLoginEnabled } from "./auth.ts";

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
  | { kind: "member"; me: Actor; db: DB };

/** Who is signed in, and whether they are an active member of the team. One lookup per request. */
export const getSessionState = cache(async (): Promise<SessionState> => {
  const who = await signedIn();
  if (!who) return { kind: "signed_out" };
  // An email/password account only counts once its email is verified, so nobody can claim an invited address.
  if (!who.verified) return { kind: "unverified", email: who.email };
  const db = await getDb();
  const [me] = await db
    .select()
    .from(teamMembers)
    .where(sql`lower(${teamMembers.email}) = ${who.email.toLowerCase()} and ${teamMembers.active}`)
    .limit(1);
  if (!me) return { kind: "not_invited", email: who.email };
  if (who.authUserId && me.authUserId !== who.authUserId) {
    await db.update(teamMembers).set({ authUserId: who.authUserId }).where(eq(teamMembers.id, me.id));
  }
  const [rp] = await db.select().from(rolePermissions).where(eq(rolePermissions.role, me.role));
  return { kind: "member", me: actorOf(me, rp?.permissions), db };
});

/**
 * For pages and actions: the signed-in member, or a redirect to sign in.
 * Partner logins only reach the partner portal; everything else sends them there.
 */
export async function requireMember(opts: { partner?: boolean } = {}): Promise<{ me: Actor; db: DB }> {
  const s = await getSessionState();
  if (s.kind !== "member") redirect(s.kind === "signed_out" ? "/sign-in" : "/no-access");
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
