import Link from "next/link";
import { AuthShell } from "../AuthShell";
import { ResetForm } from "../forms";

export const metadata = { title: "Reset password" };

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <AuthShell>
      <h1 className="text-xl">Choose a new password</h1>
      {token ? <ResetForm token={token} /> : <p className="text-sm text-destructive">This link is missing its code. Ask for a new one.</p>}
      <Link href="/sign-in" className="text-sm text-info hover:underline">
        Back to sign in
      </Link>
    </AuthShell>
  );
}
