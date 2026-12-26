"use client";

import { useActionState } from "react";
import { Field } from "@/components/common/NativeSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requestReset, resetPassword, signInWithEmail, signUpWithEmail, type FormState } from "../actions-auth";
import { ActionForm } from "@/components/common/ActionForm";

function Msg({ s }: { s: FormState }) {
  if (s?.error) return <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{s.error}</p>;
  if (s?.ok) return <p className="rounded-md bg-success/10 px-3 py-2 text-sm text-success" role="status">{s.ok}</p>;
  return null;
}

export function SignInForm({ dev }: { dev?: boolean }) {
  const [s, act, pending] = useActionState(signInWithEmail, null);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-3">
      <Field label="Work email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      {!dev ? (
        <Field label="Password" htmlFor="pw">
          <Input id="pw" name="password" type="password" autoComplete="current-password" />
        </Field>
      ) : null}
      <Msg s={s} />
      <Button disabled={pending}>{pending ? "Signing in…" : "Sign in"}</Button>
    </ActionForm>
  );
}

export function SignUpForm() {
  const [s, act, pending] = useActionState(signUpWithEmail, null);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-3">
      <Field label="Your name" htmlFor="nm">
        <Input id="nm" name="name" autoComplete="name" required />
      </Field>
      <Field label="Work email" hint="the one your manager added" htmlFor="em">
        <Input id="em" name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="Password" hint="10+ characters" htmlFor="pw2">
        <Input id="pw2" name="password" type="password" autoComplete="new-password" minLength={10} required />
      </Field>
      <Msg s={s} />
      <Button disabled={pending}>{pending ? "Creating…" : "Create account"}</Button>
    </ActionForm>
  );
}

export function ForgotForm() {
  const [s, act, pending] = useActionState(requestReset, null);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-3">
      <Field label="Work email" htmlFor="fe">
        <Input id="fe" name="email" type="email" autoComplete="email" required />
      </Field>
      <Msg s={s} />
      <Button disabled={pending}>Send reset link</Button>
    </ActionForm>
  );
}

export function ResetForm({ token }: { token: string }) {
  const [s, act, pending] = useActionState(resetPassword, null);
  return (
    <ActionForm action={act} state={s} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      <Field label="New password" hint="10+ characters" htmlFor="np">
        <Input id="np" name="password" type="password" autoComplete="new-password" minLength={10} required />
      </Field>
      <Msg s={s} />
      <Button disabled={pending}>Change password</Button>
    </ActionForm>
  );
}
