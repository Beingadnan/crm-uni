/** Task labels shared by the server and the browser. */
export type TaskStatus = "open" | "in_progress" | "done" | "cancelled" | "waiting" | "blocked";
export const ACTIVE_TASK: TaskStatus[] = ["open", "in_progress", "waiting", "blocked"];
export const TASK_CATEGORIES = ["Call student", "Follow-up", "Documents", "Application", "Admission", "Counselling session", "Team meeting", "Training", "Office work", "Other"] as const;
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { open: "To do", in_progress: "In progress", waiting: "Waiting for reply", blocked: "Blocked", done: "Done", cancelled: "Cancelled" };
