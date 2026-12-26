import { redirect } from "next/navigation";
import { homeFor } from "@/lib/nav";
import { requireMember } from "@/lib/server/session";

export default async function Home() {
  const { me } = await requireMember();
  redirect(homeFor(me));
}
