import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { devLoginEnabled } from "@/lib/server/auth";
import { getSessionState } from "@/lib/server/session";
import { cn } from "@/lib/utils";
import { signInWithGoogle } from "../actions-auth";
import { AuthShell } from "./AuthShell";
import { ForgotForm, SignInForm, SignUpForm } from "./forms";

export const metadata = { title: "Sign in" };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ mode?: string; error?: string; ended?: string }> }) {
  const s = await getSessionState();
  if (s.kind === "member") redirect("/");
  // Still holding a session from before the shift ended: end it first, or signing in again would loop.
  if (s.kind === "shift_over") redirect("/sign-out?ended=1");
  const { mode = "in", error, ended } = await searchParams;
  const dev = devLoginEnabled();
  const tab = (m: string, label: string) => (
    <Link
      href={m === "in" ? "/sign-in" : `/sign-in?mode=${m}`}
      aria-current={mode === m ? "page" : undefined}
      className={cn("border-b-2 px-1 pb-2 text-sm", mode === m ? "border-brand font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}
    >
      {label}
    </Link>
  );
  return (
    <AuthShell>
      {dev ? <p className="rounded-md bg-accent px-3 py-2 text-sm">Local test mode: type a team member&apos;s email, no password.</p> : null}
      {ended ? (
        <p className="rounded-md bg-accent px-3 py-2 text-sm" role="status">
          Your shift has ended, so you were signed out. Sign in again when your next shift starts to get new leads.
        </p>
      ) : null}
      {error === "google" ? <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">Google sign-in didn&apos;t start. Try again.</p> : null}
      {!dev ? (
        <>
          <form action={signInWithGoogle}>
            <Button variant="outline" className="w-full">
              Continue with Google
            </Button>
          </form>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" /> or with email <span className="h-px flex-1 bg-border" />
          </div>
          <nav className="flex gap-4 border-b" aria-label="Email sign-in">
            {tab("in", "Sign in")}
            {tab("up", "Create account")}
            {tab("forgot", "Forgot password")}
          </nav>
        </>
      ) : null}
      {mode === "up" && !dev ? <SignUpForm /> : mode === "forgot" && !dev ? <ForgotForm /> : <SignInForm dev={dev} />}
      <p className="text-xs text-muted-foreground">Only people added by an administrator can get in.</p>
    </AuthShell>
  );
}
