"use client";

import { useActionState, useState } from "react";
import { answerPartnerRequestAction, partnerAddStudentAction, partnerLoginAction, partnerPaymentAction, paymentAction, payoutAction, savePartnerAction, setLeadPartnerAction } from "@/app/actions/partners";
import { PAYMENT_METHODS } from "@/lib/commissionMeta";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { useToastState } from "@/components/common/useToastState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Partner, Payout } from "@/db/schema";
import { ActionForm } from "@/components/common/ActionForm";

const STATUS = [
  ["prospect", "Prospect"],
  ["agreement_sent", "Agreement sent"],
  ["active", "Active"],
  ["inactive", "Inactive"],
] as const;

/** Add or edit a partner. Commission: flat rupees per admission, or a % of the fees the student paid. */
export function PartnerDialog({ p, managers, trigger }: { p?: Partner; managers: { id: string; name: string }[]; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<"flat" | "percent">(p?.commissionType ?? "flat");
  const [s, act, pending] = useActionState(async (prev: Parameters<typeof savePartnerAction>[0], fd: FormData) => {
    const r = await savePartnerAction(prev, fd);
    if (r?.ok) setOpen(false);
    return r;
  }, null);
  useToastState(s);
  const cv = p?.commissionValue ? (p.commissionType === "flat" ? String(p.commissionValue / 100) : String(p.commissionValue / 100)) : "";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{p ? `Edit ${p.company || p.name}` : "Add a partner"}</DialogTitle>
          <DialogDescription>Admission partners are agents and centres who send us students.</DialogDescription>
        </DialogHeader>
        <ActionForm action={act} state={s} className="flex flex-col gap-4">
          {p ? <input type="hidden" name="id" value={p.id} /> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Contact person">
              <Input name="name" defaultValue={p?.name} required maxLength={120} />
            </Field>
            <Field label="Company or centre" hint="optional">
              <Input name="company" defaultValue={p?.company ?? ""} maxLength={160} />
            </Field>
            <Field label="Mobile" hint="optional">
              <Input name="phone" type="tel" defaultValue={p?.phone ?? ""} />
            </Field>
            <Field label="Email" hint="optional">
              <Input name="email" type="email" defaultValue={p?.email ?? ""} />
            </Field>
            <Field label="City" hint="optional">
              <Input name="city" defaultValue={p?.city ?? ""} maxLength={80} />
            </Field>
            <Field label="Type" hint="optional">
              <Input name="kind" list="partner-kinds" defaultValue={p?.kind ?? ""} maxLength={80} />
              <datalist id="partner-kinds">
                {["Education consultant", "Coaching centre", "Study centre", "Freelance counsellor", "College", "Corporate"].map((k) => (
                  <option key={k} value={k} />
                ))}
              </datalist>
            </Field>
            <Field label="Status">
              <NativeSelect name="status" defaultValue={p?.status ?? "prospect"}>
                {STATUS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Joined on" hint="optional">
              <Input name="joinedAt" type="date" defaultValue={p?.joinedAt ?? ""} />
            </Field>
            <Field label="Commission">
              <NativeSelect name="commissionType" value={type} onChange={(e) => setType(e.target.value as "flat" | "percent")}>
                <option value="flat">Fixed ₹ per admission</option>
                <option value="percent">% of fees paid</option>
              </NativeSelect>
            </Field>
            <Field label={type === "flat" ? "Amount (₹)" : "Percent (%)"} hint="as per their agreement">
              <Input name="commissionValue" inputMode="decimal" defaultValue={cv} placeholder={type === "flat" ? "e.g. 5000" : "e.g. 10"} />
            </Field>
            <Field label="Looked after by" hint="optional">
              <NativeSelect name="managerId" defaultValue={p?.managerId ?? ""}>
                <option value="">Nobody yet</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field label="Notes" hint="optional">
            <Textarea name="notes" defaultValue={p?.notes ?? ""} maxLength={4000} rows={3} />
          </Field>
          <Button type="submit" disabled={pending} className="self-start">
            {pending ? "Saving…" : p ? "Save partner" : "Add partner"}
          </Button>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}

export function PartnerLoginForm({ partnerId, login }: { partnerId: string; login: { email: string; active: boolean } | null }) {
  const [s, act, pending] = useActionState(partnerLoginAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="partnerId" value={partnerId} />
      {login ? (
        <>
          <input type="hidden" name="email" value={login.email} />
          <input type="hidden" name="active" value={login.active ? "off" : "on"} />
          <p className="flex-1 text-sm">
            <span className="font-medium">{login.email}</span>{" "}
            <span className={login.active ? "text-success" : "text-muted-foreground"}>{login.active ? "can sign in" : "login is off"}</span>
          </p>
          <Button size="sm" variant="outline" disabled={pending}>
            {login.active ? "Turn off" : "Turn on"}
          </Button>
        </>
      ) : (
        <>
          <Field label="Their sign-in email" className="flex-1">
            <Input name="email" type="email" required />
          </Field>
          <Button size="sm" disabled={pending}>
            {pending ? "Creating…" : "Give login"}
          </Button>
        </>
      )}
    </ActionForm>
  );
}

/** One commission row's buttons: approve, pay (with reference), cancel. */
export function PayoutActions({ o, paid }: { o: Pick<Payout, "id" | "status" | "amountPaise">; paid: number }) {
  const [mode, setMode] = useState<"" | "pay" | "approve" | "hold" | "reject">("");
  // Controlled fields: a refused save keeps what was typed (form actions reset plain inputs).
  const left = Math.max(0, o.amountPaise - paid);
  const [f, setF] = useState({ amount: "", reason: "", payAmount: String(left / 100), method: "Bank transfer", reference: "", paidOn: new Date().toISOString().slice(0, 10), result: "paid" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const open = (m: typeof mode) => {
    setF((x) => ({ ...x, amount: o.amountPaise ? String(o.amountPaise / 100) : "", reason: "", payAmount: String(left / 100), reference: "" }));
    setMode(m);
  };
  const [s, act, pending] = useActionState(async (prev: Parameters<typeof payoutAction>[0], fd: FormData) => {
    const r = await payoutAction(prev, fd);
    if (r?.ok) setMode("");
    return r;
  }, null);
  const [s2, actPay, pending2] = useActionState(async (prev: Parameters<typeof partnerPaymentAction>[0], fd: FormData) => {
    const r = await partnerPaymentAction(prev, fd);
    if (r?.ok) setMode("");
    return r;
  }, null);
  useToastState(s);
  useToastState(s2);
  if (o.status === "paid" || o.status === "cancelled" || o.status === "rejected") return null;
  if (mode === "pay")
    return (
      <ActionForm action={actPay} state={s2} className="flex flex-wrap items-center justify-end gap-1.5">
        <input type="hidden" name="payoutId" value={o.id} />
        <Input name="amount" value={f.payAmount} onChange={set("payAmount")} required inputMode="decimal" className="h-8 w-28" aria-label="Amount ₹" />
        <select name="method" value={f.method} onChange={set("method")} className="h-8 rounded-md border bg-background px-2 text-sm" aria-label="Method">
          {PAYMENT_METHODS.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <Input name="reference" value={f.reference} onChange={set("reference")} placeholder="UTR / UPI ref" required className="h-8 w-36" aria-label="Payment reference" />
        <Input name="paidOn" type="date" value={f.paidOn} onChange={set("paidOn")} className="h-8 w-36" aria-label="Paid on" />
        <select name="status" value={f.result} onChange={set("result")} className="h-8 rounded-md border bg-background px-2 text-sm" aria-label="Result">
          <option value="paid">Sent</option>
          <option value="failed">Failed</option>
        </select>
        <Button size="sm" disabled={pending2}>
          Save
        </Button>
        <Button size="sm" variant="ghost" type="button" onClick={() => setMode("")}>
          Back
        </Button>
      </ActionForm>
    );
  if (mode)
    return (
      <ActionForm action={act} state={s} className="flex flex-wrap items-center justify-end gap-1.5">
        <input type="hidden" name="id" value={o.id} />
        <input type="hidden" name="to" value={mode === "approve" ? "approved" : mode === "hold" ? "on_hold" : "rejected"} />
        {mode === "approve" ? <Input name="amount" value={f.amount} onChange={set("amount")} required inputMode="decimal" className="h-8 w-28" aria-label="Approved amount ₹" /> : null}
        <Input name="reason" value={f.reason} onChange={set("reason")} placeholder={mode === "approve" ? "Reason if amount changed" : "Why"} required={mode !== "approve"} className="h-8 w-48" aria-label="Reason" maxLength={300} />
        <Button size="sm" disabled={pending}>
          {mode === "approve" ? "Approve" : mode === "hold" ? "Hold" : "Reject"}
        </Button>
        <Button size="sm" variant="ghost" type="button" onClick={() => setMode("")}>
          Back
        </Button>
      </ActionForm>
    );
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {o.status === "pending" || o.status === "on_hold" ? (
        <Button size="sm" variant="outline" onClick={() => open("approve")}>
          Approve
        </Button>
      ) : null}
      {o.status === "approved" ? (
        <Button size="sm" onClick={() => open("pay")} className="bg-success text-white hover:bg-success/90">
          {paid ? "Pay the rest" : "Record payment"}
        </Button>
      ) : null}
      {!paid && o.status !== "on_hold" ? (
        <Button size="sm" variant="ghost" onClick={() => open("hold")}>
          Hold
        </Button>
      ) : null}
      {!paid ? (
        <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => open("reject")}>
          Reject
        </Button>
      ) : null}
    </div>
  );
}

export function PartnerRequestReply({ id, status }: { id: string; status: "submitted" | "under_review" | "responded" | "resolved" }) {
  const [text, setText] = useState("");
  const [st, setSt] = useState("responded");
  const [s, act, pending] = useActionState(async (prev: Parameters<typeof answerPartnerRequestAction>[0], fd: FormData) => {
    const r = await answerPartnerRequestAction(prev, fd);
    if (r?.ok) setText("");
    return r;
  }, null);
  useToastState(s);
  if (status === "resolved") return null;
  return (
    <ActionForm action={act} state={s} className="mt-2 flex flex-wrap items-center gap-1.5">
      <input type="hidden" name="id" value={id} />
      <Input name="response" value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply to the partner" className="h-8 min-w-48 flex-1" maxLength={2000} aria-label="Reply" />
      <select name="status" value={st} onChange={(e) => setSt(e.target.value)} className="h-8 rounded-md border bg-background px-2 text-sm" aria-label="Status">
        <option value="under_review">Under review</option>
        <option value="responded">Answered</option>
        <option value="resolved">Resolved</option>
      </select>
      <Button size="sm" variant="outline" disabled={pending}>
        Save
      </Button>
    </ActionForm>
  );
}

export function PaymentForm({ leadId, feeTotal }: { leadId: string; feeTotal: number | null }) {
  const [s, act, pending] = useActionState(paymentAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="leadId" value={leadId} />
      <Field label="Course fee (₹)" hint="total agreed">
        <Input name="feeTotal" inputMode="decimal" defaultValue={feeTotal ? String(feeTotal / 100) : ""} />
      </Field>
      <Field label="Payment type">
        <NativeSelect name="type" defaultValue="initial">
          <option value="application">Application fee</option>
          <option value="initial">Initial payment</option>
          <option value="final">Final payment</option>
          <option value="re_registration">Re-registration</option>
          <option value="other">Other</option>
        </NativeSelect>
      </Field>
      <Field label="Amount paid (₹)">
        <Input name="amount" inputMode="decimal" />
      </Field>
      <Field label="Paid on">
        <Input name="paidOn" type="date" defaultValue={new Date().toISOString().slice(0, 10)} />
      </Field>
      <Field label="Reference" hint="receipt or UTR" className="sm:col-span-2">
        <Input name="reference" maxLength={120} />
      </Field>
      <Button size="sm" disabled={pending} className="self-start">
        {pending ? "Saving…" : "Save"}
      </Button>
    </ActionForm>
  );
}

export function LeadPartnerForm({ leadId, current, partners }: { leadId: string; current: string | null; partners: { id: string; name: string }[] }) {
  const [s, act, pending] = useActionState(setLeadPartnerAction, null);
  useToastState(s);
  return (
    <ActionForm action={act} state={s} className="flex gap-2">
      <input type="hidden" name="leadId" value={leadId} />
      <NativeSelect name="partnerId" defaultValue={current ?? ""} aria-label="Partner">
        <option value="">No partner (our own lead)</option>
        {partners.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </NativeSelect>
      <Button size="sm" variant="outline" disabled={pending}>
        Save
      </Button>
    </ActionForm>
  );
}

/** The partner portal's form: their student goes straight to a counsellor. */
export function PartnerStudentForm({ lists }: { lists: { universities: string[]; courses: string[] } }) {
  const [key, setKey] = useState(0);
  const [s, act, pending] = useActionState(async (prev: Parameters<typeof partnerAddStudentAction>[0], fd: FormData) => {
    const r = await partnerAddStudentAction(prev, fd);
    if (r?.ok) setKey((k) => k + 1);
    return r;
  }, null);
  useToastState(s);
  return (
    <ActionForm key={key} action={act} state={s} className="grid gap-4 sm:grid-cols-2">
      <Field label="Student name">
        <Input name="name" required maxLength={120} />
      </Field>
      <Field label="Mobile">
        <Input name="phone" type="tel" required inputMode="tel" />
      </Field>
      <Field label="Email" hint="optional">
        <Input name="email" type="email" />
      </Field>
      <Field label="City" hint="optional">
        <Input name="city" maxLength={80} />
      </Field>
      <Field label="Course">
        <Input name="course" list="p-courses" required />
        <datalist id="p-courses">{lists.courses.map((c) => <option key={c} value={c} />)}</datalist>
      </Field>
      <Field label="University" hint="optional">
        <Input name="university" list="p-unis" />
        <datalist id="p-unis">{lists.universities.map((c) => <option key={c} value={c} />)}</datalist>
      </Field>
      <Field label="Qualification" hint="optional">
        <Input name="qualification" maxLength={120} />
      </Field>
      <Field label="Note for our counsellor" hint="optional" className="sm:col-span-2">
        <Textarea name="notes" maxLength={2000} rows={2} />
      </Field>
      <label className="flex items-start gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="consent" required className="mt-0.5 size-4 accent-[var(--primary)]" />
        <span>The student agreed that Success Mentorix may call and message them about admission.</span>
      </label>
      <Button type="submit" disabled={pending} className="self-start bg-brand text-brand-foreground hover:bg-brand/90">
        {pending ? "Adding…" : "Add student"}
      </Button>
    </ActionForm>
  );
}
