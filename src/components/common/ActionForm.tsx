"use client";

import { startTransition, useEffect, useRef, type ComponentProps } from "react";

type State = { ok?: string; error?: string } | null | undefined;

/**
 * A form for a useActionState action that keeps what was typed when the save is refused.
 * React clears plain inputs after every form action; this clears them only after a success.
 */
export function ActionForm({ action, state, resetOnOk = true, ...props }: Omit<ComponentProps<"form">, "action" | "onSubmit"> & { action: (fd: FormData) => void; state: State; resetOnOk?: boolean }) {
  const ref = useRef<HTMLFormElement>(null);
  const last = useRef<State>(state);
  useEffect(() => {
    if (state && state !== last.current && state.ok && resetOnOk) ref.current?.reset();
    last.current = state;
  }, [state, resetOnOk]);
  return (
    <form
      {...props}
      ref={ref}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter ?? undefined);
        startTransition(() => action(fd));
      }}
    />
  );
}
