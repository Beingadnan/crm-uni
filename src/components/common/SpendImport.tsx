"use client";

import Papa from "papaparse";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { importSpendAction } from "@/app/actions/admin";
import { Field, NativeSelect } from "@/components/common/NativeSelect";
import { Input } from "@/components/ui/input";

const FIND = {
  day: ["day", "date", "reporting starts", "reporting_starts", "date_start"],
  campaign: ["campaign name", "campaign", "campaign_name"],
  adSet: ["ad set name", "ad set", "adset_name", "ad group", "ad group name"],
  adName: ["ad name", "ad", "ad_name"],
  amount: ["amount spent (inr)", "amount spent", "spend", "cost", "amount_spent"],
};

/** Import a daily spend export from Meta Ads Manager or Google Ads (CSV, broken down by day). */
export function SpendImport() {
  const [source, setSource] = useState("meta");
  const [pending, start] = useTransition();
  const [info, setInfo] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        In Ads Manager, export a report broken down by <b>Day</b> with campaign, ad set, ad and amount spent, as CSV. Re-importing the same days
        replaces them, so you can import every week.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Platform">
          <NativeSelect value={source} onChange={(e) => setSource(e.target.value)} className="w-48">
            <option value="meta">Meta Ads</option>
            <option value="google_ads">Google Ads</option>
          </NativeSelect>
        </Field>
        <Field label="CSV file">
          <Input
            type="file"
            accept=".csv,text/csv"
            disabled={pending}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              Papa.parse<Record<string, string>>(f, {
                header: true,
                skipEmptyLines: "greedy",
                complete: (res) => {
                  const hs = res.meta.fields ?? [];
                  const col = (k: keyof typeof FIND) => hs.find((h) => FIND[k].includes(h.trim().toLowerCase()));
                  const c = { day: col("day"), campaign: col("campaign"), adSet: col("adSet"), adName: col("adName"), amount: col("amount") };
                  if (!c.day || !c.amount) {
                    toast.error("The file needs a date (Day) column and an Amount spent column.");
                    return;
                  }
                  const rows = res.data.map((r) => ({
                    day: r[c.day!] ?? "",
                    campaign: c.campaign ? r[c.campaign] ?? "" : "",
                    adSet: c.adSet ? r[c.adSet] ?? "" : "",
                    adName: c.adName ? r[c.adName] ?? "" : "",
                    amount: r[c.amount!] ?? "",
                  }));
                  start(async () => {
                    const r = await importSpendAction({ source, rows });
                    if (r?.error) toast.error(r.error);
                    else {
                      toast.success(r?.ok);
                      setInfo(r?.ok ?? "");
                    }
                  });
                },
              });
            }}
          />
        </Field>
        {pending ? <span className="text-sm text-muted-foreground">Importing…</span> : null}
      </div>
      {info ? <p className="text-sm text-success">{info}</p> : null}
    </div>
  );
}
