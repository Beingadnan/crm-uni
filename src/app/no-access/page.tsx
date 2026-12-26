import { Button } from "@/components/ui/button";
import { getSessionState } from "@/lib/server/session";
import { signOut } from "../actions-auth";
import { AuthShell } from "../sign-in/AuthShell";

export const metadata = { title: "No access" };

export default async function Page() {
  const s = await getSessionState();
  return (
    <AuthShell>
      {s.kind === "unverified" ? (
        <>
          <h1 className="text-xl">Verify your email</h1>
          <p className="text-sm">Open the link we sent to {s.email}, then sign in again.</p>
        </>
      ) : (
        <>
          <h1 className="text-xl">You&apos;re not on the team yet</h1>
          <p className="text-sm">
            {s.kind === "not_invited" ? `${s.email} hasn't been added. ` : ""}Ask an administrator to add your email under Employees, then sign
            in again.
          </p>
        </>
      )}
      <form action={signOut}>
        <Button variant="outline">Sign out</Button>
      </form>
    </AuthShell>
  );
}
