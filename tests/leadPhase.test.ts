import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_STATUSES } from "../src/lib/defaults.ts";
import { missingFacts, nextStage, phaseOf } from "../src/lib/leadPhase.ts";

const st = (key: string) => DEFAULT_STATUSES.find((s) => s.key === key)!;

test("each default stage maps to the phase a counsellor expects", () => {
  const want: Record<string, string> = {
    new_enquiry: "reach", assigned: "reach", contact_attempted: "reach",
    contacted: "counsel", interested: "counsel", counselling_scheduled: "counsel", counselling_completed: "counsel",
    application_started: "counsel", application_submitted: "apply", documents_pending: "apply", documents_verified: "apply", admission_fee_pending: "apply",
    admitted: "admitted", enrolled: "enrolled", future_intake: "later",
  };
  for (const [k, p] of Object.entries(want)) assert.equal(phaseOf(st(k)), p, k);
  assert.equal(phaseOf(st("application_started"), true), "apply");
  assert.equal(phaseOf(st("application_started"), false, true), "apply");
  assert.equal(phaseOf(st("counselling_completed"), false, false), "counsel");
  assert.equal(phaseOf(st("new_enquiry"), true), "reach");
  for (const s of DEFAULT_STATUSES.filter((x) => x.isClosed && !x.isAdmitted)) assert.equal(phaseOf(s), "closed", s.key);
});

test("missing facts and the next stage", () => {
  assert.deepEqual(missingFacts({ course: "MBA", qualification: null, intake: null, city: "Pune", email: null }), ["Highest qualification", "When they want to start", "Email"]);
  assert.equal(nextStage(DEFAULT_STATUSES, st("admitted"))?.key, "enrolled");
  assert.equal(nextStage(DEFAULT_STATUSES, st("enrolled")), undefined);
});
