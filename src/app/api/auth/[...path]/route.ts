import { auth } from "@/lib/server/auth";

type Ctx = { params: Promise<{ path: string[] }> };

export const GET = (req: Request, ctx: Ctx) => auth().handler().GET(req, ctx);
export const POST = (req: Request, ctx: Ctx) => auth().handler().POST(req, ctx);
