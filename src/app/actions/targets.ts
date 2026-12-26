"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ActionError, visibleOwners } from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { requireMember } from "@/lib/server/session";
import { isMonthKey, saveTarget } from "@/lib/targets";
import { audit, run, type ActionState } from "./common";

const rowsSchema = z
  .array(
    z.object({
      memberId: z.string().uuid(),
      admissions: z.number().int().min(0).max(999),
      calls: z.number().int().min(0).max(99_999),
      dailyCalls: z.number().int().min(0).max(999).default(0),
      dailyFollowUps: z.number().int().min(0).max(999).default(0),
      applications: z.number().int().min(0).max(999).default(0),
    }),
  )
  .max(300);

/** Managers set monthly targets for the people they look after. */
export async function saveTargetsAction(month: string, rows: unknown): Promise<ActionState> {
  const { me, db } = await requireMember();
  return run(async () => {
    if (!can(me, "leads.assign") || !can(me, "reports.view")) throw new ActionError("Your role can't set targets");
    if (!isMonthKey(month)) throw new ActionError("Pick a month");
    const v = rowsSchema.safeParse(rows);
    if (!v.success) throw new ActionError("Targets must be whole numbers: up to 999 admissions and 99,999 calls");
    const owners = await visibleOwners(db, me);
    const allowed = v.data.filter((r) => owners === "all" || owners.includes(r.memberId));
    if (allowed.length !== v.data.length) throw new ActionError("You can only set targets for people you look after");
    for (const r of allowed) await saveTarget(db, r.memberId, month, r.admissions, r.calls, new Date(), r.dailyCalls, r.dailyFollowUps, r.applications);
    await audit(db, me, "targets.save", "settings", null, { month, count: allowed.length });
    revalidatePath("/reports");
    revalidatePath("/today");
    return "Targets saved";
  });
}
