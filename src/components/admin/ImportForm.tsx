"use client";

import Papa from "papaparse";
import { readXlsx } from "@/lib/xlsx";
import { useState, useTransition } from "react";
import { importLeadsAction, type ImportResult } from "@/app/actions/admin";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const FIELDS = [
  ["name", "Name", ["name", "full name", "full_name", "student name"]],
  ["phone", "Mobile", ["phone", "mobile", "phone number", "phone_number", "mobile number", "contact"]],
  ["whatsapp", "WhatsApp number", ["whatsapp", "whatsapp number"]],
  ["email", "Email", ["email", "email address", "e-mail"]],
  ["city", "City", ["city"]],
  ["state", "State", ["state"]],
  ["qualification", "Qualification", ["qualification", "education", "highest qualification"]],
  ["course", "Course", ["course", "programme", "program", "course name"]],
  ["university", "University", ["university"]],
  ["intake", "Admission session", ["intake", "session", "start", "admission session"]],
  ["source", "Source", ["source", "lead source", "lead_source", "platform", "channel", "utm_source"]],
  ["campaign", "Campaign", ["campaign", "campaign name", "campaign_name"]],
  ["adset", "Ad set", ["ad set", "adset", "adset_name", "ad set name"]],
  ["ad", "Ad", ["ad", "ad name", "ad_name"]],
  ["status", "Stage or status", ["status", "lead status", "stage"]],
  ["owner", "Counsellor (name or email)", ["owner", "assigned to", "counsellor", "assigned"]],
  ["received", "Received date", ["received", "date", "created", "created_time", "received at"]],
  ["notes", "Notes", ["notes", "note", "remarks", "comments"]],
  ["campus", "Campus or mode", ["campus", "mode", "study mode"]],
  ["parentName", "Parent or guardian name", ["parent", "parent name", "father name", "guardian", "guardian name"]],
  ["parentPhone", "Parent or guardian mobile", ["parent phone", "parent mobile", "father mobile", "guardian phone", "guardian mobile"]],
  ["parentRelation", "Parent relation", ["relation", "parent relation"]],
] as const;
type F = string;

export function ImportForm({
  people,
  canAssign,
  sources,
  customFields = [],
}: {
  people: { id: string; name: string }[];
  canAssign: boolean;
  sources: [string, string][];
  customFields?: { key: string; label: string }[];
}) {
  const ALL: (readonly [string, string, readonly string[]])[] = [...FIELDS, ...customFields.map((c) => [`custom_${c.key}`, c.label, [c.key, c.label.toLowerCase()]] as const)];
  const [file, setFile] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [data, setData] = useState<Record<string, string>[]>([]);
  const [map, setMap] = useState<Partial<Record<F, string>>>({});
  const [assign, setAssign] = useState("auto");
  const [source, setSource] = useState("import");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  function onFile(f?: File) {
    setResult(null);
    setError("");
    if (!f) return;
    if (f.size > 10_000_000) return setError("That file is over 10 MB. Split it into smaller files.");
    setFile(f.name);
    const apply = (hs: string[], rows: Record<string, string>[]) => {
      if (rows.length > 5000) setError(`The file has ${rows.length} rows. Import 5,000 at a time.`);
      setHeaders(hs);
      setData(rows.slice(0, 5000));
      const auto: Partial<Record<F, string>> = {};
      for (const [k, , names] of ALL) {
        const h = hs.find((x) => (names as readonly string[]).includes(x.trim().toLowerCase()));
        if (h) auto[k] = h;
      }
      setMap(auto);
    };
    if (/\.xls$/i.test(f.name)) return setError("Old .xls files can't be read. In Excel, use File, Save As, Excel Workbook (.xlsx) or CSV.");
    if (/\.xlsx$/i.test(f.name)) {
      f.arrayBuffer()
        .then(readXlsx)
        .then(({ headers: hs, rows }) => (hs.length ? apply(hs, rows) : setError("The first sheet is empty.")))
        .catch(() => setError("Could not read that Excel file. Save it again as .xlsx or CSV and try again."));
      return;
    }
    Papa.parse<Record<string, string>>(f, {
      header: true,
      skipEmptyLines: "greedy",
      complete: (res) => apply((res.meta.fields ?? []).filter(Boolean), res.data),
      error: () => setError("Could not read that file. Save it as CSV or .xlsx (from Excel or Google Sheets) and try again."),
    });
  }

  const rows = data.map((r) => {
    const o: Record<string, string> = {};
    for (const [k] of ALL) {
      const h = map[k];
      if (h && r[h] != null && String(r[h]).trim() !== "") o[k] = String(r[h]).slice(0, 2000);
    }
    return o;
  });
  const noContact = rows.filter((r) => !r.phone && !r.email).length;
  const ready = data.length > 0 && (!!map.phone || !!map.email) && data.length <= 5000;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="font-display">1. Choose the file</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            Excel (.xlsx) or CSV, first sheet only. From Google Sheets: File, Download, .xlsx or CSV. Up to 5,000 rows at a time. Each row needs a mobile number or an email.
            Students already in the CRM are matched by mobile or email, not added twice. A Source column (Facebook, Google, Website, Walk-in, Referral…) sets where each student came from. Next you choose who gets them: shared out automatically among signed-in counsellors (they wait in Unassigned if nobody is signed in), the Counsellor column in the file, or one person.
          </p>
          <button
            type="button"
            className="w-fit text-sm font-medium underline underline-offset-2"
            onClick={() => {
              // Column names the importer recognises, so a filled-in copy maps itself.
              const csv = "Name,Mobile,Email,City,Course,University,Admission session,Source,Counsellor,Notes\n";
              const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
              const a = document.createElement("a");
              a.href = url;
              a.download = "leads-template.csv";
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            Download a blank template
          </button>
          <Input type="file" accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => onFile(e.target.files?.[0])} className="max-w-md" />
          {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
        </CardContent>
      </Card>

      {headers.length ? (
        <Card>
          <CardHeader>
            <CardTitle className="font-display">2. Match the columns and check</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {ALL.map(([k, label]) => (
                <Field key={k} label={label} hint={k === "phone" ? "needed" : undefined}>
                  <NativeSelect value={map[k] ?? ""} onChange={(e) => setMap({ ...map, [k]: e.target.value || undefined })}>
                    <option value="">Not in file</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Source" hint="used for rows with no Source in the file">
                <NativeSelect value={source} onChange={(e) => setSource(e.target.value)}>
                  {sources.map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              {canAssign ? (
                <Field label="Who gets them">
                  <NativeSelect value={assign} onChange={(e) => setAssign(e.target.value)}>
                    <option value="auto">Share out automatically</option>
                    {map.owner ? <option value="file">The counsellor named in the file</option> : null}
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        All to {p.name}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              ) : null}
            </div>
            <div className="rounded-lg bg-accent px-3 py-2 text-sm">
              {data.length} rows. {noContact ? `${noContact} have no mobile or email and will be skipped. ` : ""}Numbers already in the CRM are
              added to the existing student as a repeat enquiry; nothing already saved is overwritten. Rows with a closed stage are kept but not
              given out.
            </div>
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    {ALL.filter(([k]) => map[k]).map(([k, label]) => (
                      <TableHead key={k}>{label}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.slice(0, 5).map((r, i) => (
                    <TableRow key={i}>
                      {ALL.filter(([k]) => map[k]).map(([k]) => (
                        <TableCell key={k} className="max-w-48 truncate">
                          {r[k]}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Button
              className="self-start bg-brand text-brand-foreground hover:bg-brand/90"
              disabled={!ready || pending}
              onClick={() =>
                start(async () => {
                  const r = await importLeadsAction({ filename: file, rows, assign, source });
                  setResult(r);
                  if (!r.error) {
                    setHeaders([]);
                    setData([]);
                  }
                })
              }
            >
              {pending ? "Importing… keep this tab open" : `Import ${data.length} rows`}
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {result ? (
        result.error ? (
          <p className="text-sm text-destructive" role="alert">{result.error}</p>
        ) : (
          <Card role="status">
            <CardHeader>
              <CardTitle className="font-display">Import done</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm">
              <p>
                {result.created} new students, {result.repeats} already in the CRM (added as repeat enquiries), {result.failed?.length ?? 0} skipped.
              </p>
              {result.failed?.length ? (
                <ul className="list-disc pl-5 text-muted-foreground">
                  {result.failed.map((f) => (
                    <li key={f.row}>
                      Row {f.row}: {f.error}
                    </li>
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>
        )
      ) : null}
    </div>
  );
}
