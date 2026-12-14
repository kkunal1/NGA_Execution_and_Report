import { NextResponse } from "next/server";
import { getRequestSession } from "@/lib/auth";
import { renderTemporaryTestEmailBodyServer } from "@/lib/temporary-test-email-server";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const session = await getRequestSession(req);
  if (!session) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (session.role !== "admin") return NextResponse.json({ error: "Administrator access is required." }, { status: 403 });
  const cycleId = new URL(req.url).searchParams.get("cycleId")?.trim();
  return new NextResponse(renderTemporaryTestEmailBodyServer(cycleId || "f0c0d2e1dbcc49da8d614fbd73df5757"), {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
