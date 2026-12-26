import Link from "next/link";
import { inArray } from "drizzle-orm";
import { ChevronLeft, CopyCheck } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/common/bits";
import { PersonAvatar, SourceChip } from "@/components/common/visual";
import { MergeButtons } from "@/components/leads/MergeButtons";
import { statuses, teamMembers, type Lead } from "@/db/schema";
import { possibleDuplicates } from "@/lib/duplicates";
import { fmtAgo, formatPhoneSafe } from "@/lib/format";
import { visibleOwners } from "@/lib/leadActions";
import { requirePerm } from "@/lib/server/session";
import { getSettings } from "@/lib/settings";
import { seesSource } from "@/lib/sourceAccess";

export const metadata = { title: "Duplicates" };

export default async function Duplicates() {
  const { me, db } = await requirePerm("leads.delete");
  const cfg = await getSettings(db);
  const src = seesSource(me);
  const owners = await visibleOwners(db, me);
  const pairs = (await possibleDuplicates(db, cfg)).filter(
    (p) => owners === "all" || ([p.a, p.b].every((l) => l.ownerId && owners.includes(l.ownerId)) as boolean),
  );
  const ids = [...new Set(pairs.flatMap((p) => [p.a.ownerId, p.b.ownerId]).filter(Boolean) as string[])];
  const people = new Map((ids.length ? await db.select().from(teamMembers).where(inArray(teamMembers.id, ids)) : []).map((m) => [m.id, m.name]));
  const st = new Map((await db.select().from(statuses)).map((s) => [s.key, s.label]));
  const now = new Date();
  const Side = ({ l }: { l: Lead }) => (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border bg-background/60 p-3 text-sm">
      <Link href={`/leads/${l.id}`} className="flex items-center gap-2 font-semibold hover:underline">
        <PersonAvatar name={l.name} size={28} /> {l.name} <span className="text-xs font-normal text-muted-foreground">#{l.ref}</span>
      </Link>
      <p>{[formatPhoneSafe(l.phone) || l.phoneRaw, l.whatsapp ? `WhatsApp ${formatPhoneSafe(l.whatsapp)}` : null].filter(Boolean).join(", ") || "No number"}</p>
      <p className="truncate text-muted-foreground">{l.email ?? "No email"}</p>
      <p className="text-muted-foreground">{[l.course, l.university, l.city].filter(Boolean).join(", ") || "No course or city"}</p>
      <p className="flex flex-wrap items-center gap-2">
        {src ? <SourceChip source={l.source} detail={l.sourceDetail} /> : null}
        <span className="text-xs text-muted-foreground">
          {st.get(l.statusKey)}, {l.ownerId ? people.get(l.ownerId) : "not assigned"}, {fmtAgo(l.createdAt, now)}
        </span>
      </p>
    </div>
  );
  return (
    <>
      <Link href="/leads" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" /> All Leads
      </Link>
      <PageHeader title="Possible duplicates" description="Same email, a number on both, or the same name with the same course or city. Merge keeps every call, note and payment." />
      {pairs.length ? (
        <div className="flex flex-col gap-3">
          {pairs.map((p) => (
            <section key={`${p.a.id}-${p.b.id}`} className="flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-card">
              <div className="flex flex-wrap gap-1.5">
                {p.reasons.map((r) => (
                  <span key={r} style={{ "--h": 50 } as React.CSSProperties} className="hue-soft rounded-full px-2.5 py-0.5 text-xs font-semibold">
                    {r}
                  </span>
                ))}
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <Side l={p.a} />
                <Side l={p.b} />
              </div>
              <MergeButtons a={p.a.id} b={p.b.id} aName={p.a.name} bName={p.b.name} />
            </section>
          ))}
        </div>
      ) : (
        <EmptyState title="No possible duplicates" icon={CopyCheck}>
          The same mobile number is merged automatically when the enquiry arrives. Anything that looks alike but isn&apos;t certain shows up here.
        </EmptyState>
      )}
    </>
  );
}
