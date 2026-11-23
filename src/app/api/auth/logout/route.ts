import { NextResponse } from "next/server";
import { audit, destroySession, getContext } from "@/lib/server/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const ctx = await getContext();
  if (ctx) (await audit(ctx, "auth.logout", ctx.email));
  await destroySession();
  return NextResponse.json({ success: true });
}
