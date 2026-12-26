import { redirect } from "next/navigation";

/** Students moved to Admissions; old links keep working. */
export default function Students() {
  redirect("/admissions");
}
