"use client";

import { useActionState } from "react";
import { dismissDuplicateAction, mergeAction } from "@/app/actions/admissions";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";

export function MergeButtons({ a, b, aName, bName }: { a: string; b: string; aName: string; bName: string }) {
  const [s1, merge, p1] = useActionState(mergeAction, null);
  const [s2, dismiss, p2] = useActionState(dismissDuplicateAction, null);
  useToastState(s1);
  useToastState(s2);
  const busy = p1 || p2;
  const ask = (keep: string, drop: string, keepName: string, dropName: string) => (fd: FormData) => {
    if (!window.confirm(`Merge into ${keepName}? ${dropName}'s calls, notes and history move over and the second record is removed. This can't be undone.`)) return;
    fd.set("keep", keep);
    fd.set("drop", drop);
    merge(fd);
  };
  return (
    <div className="flex flex-wrap gap-2">
      <form action={ask(a, b, aName, bName)}>
        <Button size="sm" disabled={busy}>
          Keep left, merge
        </Button>
      </form>
      <form action={ask(b, a, bName, aName)}>
        <Button size="sm" variant="outline" disabled={busy}>
          Keep right, merge
        </Button>
      </form>
      <form action={dismiss}>
        <input type="hidden" name="a" value={a} />
        <input type="hidden" name="b" value={b} />
        <Button size="sm" variant="ghost" disabled={busy}>
          Different students
        </Button>
      </form>
    </div>
  );
}
