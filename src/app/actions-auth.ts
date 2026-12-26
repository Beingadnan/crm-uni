"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth, devLoginEnabled } from "@/lib/server/auth";
import { eq } from "drizzle-orm";
import { teamMembers } from "@/db/schema";
import { DEV_COOKIE, getSessionState } from "@/lib/server/session";

/** The address the person is actually on (localhost in development, the live domain in production). */
async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (host) {
    const proto = h.get("x-forwarded-proto") ?? (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https");
    return `${proto}://${host}`;
  }
  return process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3200";
}

export async function signInWithGoogle() {
  const { data, error } = await auth().signIn.social({ provider: "google", callbackURL: `${await origin()}/` });
  if (error || !data?.url) {
    console.error("[auth] Google sign-in did not start:", error?.status, error?.message ?? "no redirect URL returned");
    redirect("/sign-in?error=google");
  }
  redirect(data.url);
}

export type FormState = { error?: string; ok?: string } | null;

export async function signInWithEmail(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (devLoginEnabled()) {
    (await cookies()).set(DEV_COOKIE, email, { httpOnly: true, sameSite: "lax", path: "/" });
    redirect("/");
  }
  if (!email || !password) return { error: "Enter your email and password." };
  const { error } = await auth().signIn.email({ email, password });
  if (error) console.error("[auth] email sign-in failed:", error.status, error.message);
  if (error) return { error: "That email and password don't match, or the email isn't verified yet." };
  redirect("/");
}

export async function signUpWithEmail(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  if (!email || !name) return { error: "Enter your name and work email." };
  if (password.length < 10) return { error: "Use a password of at least 10 characters." };
  const { error } = await auth().signUp.email({ email, password, name, callbackURL: `${await origin()}/` });
  if (error) {
    console.error("[auth] sign-up failed:", error.status, error.message);
    return { error: "Could not create the account. If you already have one, sign in instead." };
  }
  return { ok: "Check your inbox and open the link to verify your email, then sign in." };
}

export async function requestReset(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!email) return { error: "Enter your email." };
  await auth().requestPasswordReset({ email, redirectTo: `${await origin()}/sign-in/reset` });
  // Same answer whether or not the account exists.
  return { ok: "If that email has an account, a reset link is on its way." };
}

export async function resetPassword(_: FormState, form: FormData): Promise<FormState> {
  const token = String(form.get("token") ?? "");
  const password = String(form.get("password") ?? "");
  if (password.length < 10) return { error: "Use a password of at least 10 characters." };
  const { error } = await auth().resetPassword({ token, newPassword: password });
  if (error) return { error: "The link has expired. Ask for a new one." };
  return { ok: "Password changed. You can sign in now." };
}

export async function signOut() {
  // Signing out also stops new leads until they sign in again.
  const s = await getSessionState();
  if (s.kind === "member") await s.db.update(teamMembers).set({ signedInAt: null }).where(eq(teamMembers.id, s.me.id));
  if (devLoginEnabled()) (await cookies()).delete(DEV_COOKIE);
  else await auth().signOut();
  redirect("/sign-in");
}
