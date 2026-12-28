import { NextResponse, type NextRequest } from "next/server";
import { auth, devLoginEnabled } from "./lib/server/auth.ts";

const PUBLIC = ["/sign-in", "/sign-out", "/api/intake", "/api/cron", "/no-access", "/unsubscribe", "/media/outreach"];

let guard: ((req: NextRequest) => Promise<NextResponse>) | undefined;

/** First line of defence only: every page and action checks the member again on the server. */
export default async function proxy(req: NextRequest) {
  if (devLoginEnabled()) return NextResponse.next();
  guard ??= auth().middleware({ loginUrl: "/sign-in", publicRoutes: PUBLIC });
  return guard(req);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt).*)"],
};
