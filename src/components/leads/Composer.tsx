"use client";

import { CalendarPlus, GitCommitHorizontal, PhoneCall, StickyNote } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Status } from "@/db/schema";
import { RESCHEDULE_REASONS, type CrmSettings } from "@/lib/defaults";
import { FollowUpForm, LogCallForm, NoteForm, StageForm } from "./LeadForms";

/** One box for everything a counsellor records: call, note, follow-up, stage. */
export function Composer({
  leadId,
  stages,
  current,
  templates,
  reasons,
  hasFollowUp = false,
  defaultTab = "call",
  calling = true,
}: {
  /** Which tab opens first: the call log while chasing, a note once they have applied. */
  defaultTab?: "call" | "note" | "follow" | "stage";
  /** Chasing calls: offers "open my next student" and senior help after a call. */
  calling?: boolean;
  hasFollowUp?: boolean;
  leadId: string;
  stages: Status[];
  current: Status;
  templates: CrmSettings["followUpTemplates"];
  reasons: string[];
}) {
  return (
    <section id="log" aria-label="Record" className="scroll-mt-20 rounded-xl border bg-card shadow-card">
      <Tabs defaultValue={defaultTab} className="gap-0">
        <TabsList variant="line" className="h-11 w-full justify-start gap-1 border-b px-3">
          <TabsTrigger value="call" className="flex-none gap-1.5 px-3">
            <PhoneCall className="size-4" /> Log call
          </TabsTrigger>
          <TabsTrigger value="note" className="flex-none gap-1.5 px-3">
            <StickyNote className="size-4" /> Note
          </TabsTrigger>
          <TabsTrigger value="follow" className="flex-none gap-1.5 px-3">
            <CalendarPlus className="size-4" /> Follow-up
          </TabsTrigger>
          <TabsTrigger value="stage" className="flex-none gap-1.5 px-3">
            <GitCommitHorizontal className="size-4" /> Stage
          </TabsTrigger>
        </TabsList>
        <div className="p-4 sm:p-5">
          <TabsContent value="call">
            <LogCallForm leadId={leadId} stages={stages} current={current} templates={templates} reasons={reasons} calling={calling} />
          </TabsContent>
          <TabsContent value="note">
            <NoteForm leadId={leadId} />
          </TabsContent>
          <TabsContent value="follow">
            <FollowUpForm leadId={leadId} moving={hasFollowUp} reasons={RESCHEDULE_REASONS} />
          </TabsContent>
          <TabsContent value="stage">
            <StageForm key={current.key} leadId={leadId} stages={stages} current={current.key} reasons={reasons} />
          </TabsContent>
        </div>
      </Tabs>
    </section>
  );
}
