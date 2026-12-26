/** Partner commission labels shared by the server and the browser. */
export const PARTNER_REQUEST_KINDS = [
  "Commission not generated",
  "Incorrect commission amount",
  "Commission payment pending",
  "Payment not received",
  "Student information correction",
  "Application status question",
  "Referral issue",
  "Profile change",
  "Other",
] as const;
export const PARTNER_REQUEST_LABEL = { submitted: "Submitted", under_review: "Under review", responded: "Answered", resolved: "Resolved" } as const;
export const PAYMENT_METHODS = ["Bank transfer", "UPI", "Cheque", "Other"] as const;
export const COMMISSION_LABEL = { pending: "Waiting for approval", approved: "Approved", paid: "Paid", on_hold: "On hold", rejected: "Rejected", cancelled: "Cancelled" } as const;
