import { NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/auth";
import { getNgaiAuthStatus, saveNgaiAuthSettings } from "@/lib/ngai-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export async function GET(req: Request) {
  const denied = await authorizeRequest(req, true);
  if (denied) return denied;
  try {
    return NextResponse.json(await getNgaiAuthStatus(), { headers });
  } catch {
    return NextResponse.json({ error: "Could not load NGA authentication settings." }, { status: 500, headers });
  }
}

export async function PUT(req: Request) {
  const denied = await authorizeRequest(req, true);
  if (denied) return denied;
  const host = req.headers.get("host");
  const origin = req.headers.get("origin");
  let originUrl: URL | null = null;
  try {
    if (origin) originUrl = new URL(origin);
  } catch {
    originUrl = null;
  }
  if (!originUrl || !["http:", "https:"].includes(originUrl.protocol) || originUrl.host !== host || origin !== originUrl.origin) {
    return NextResponse.json({ error: "This request must come from the same application origin." }, { status: 403, headers });
  }
  try {
    const body = await req.json() as { mode?: unknown; tenantId?: unknown; clientId?: unknown; clientSecret?: unknown };
    if (!body || (body.mode !== "pat" && body.mode !== "entra") ||
        (body.tenantId !== undefined && typeof body.tenantId !== "string") ||
        (body.clientId !== undefined && typeof body.clientId !== "string") ||
        (body.clientSecret !== undefined && typeof body.clientSecret !== "string")) {
      return NextResponse.json({ error: "Invalid NGA authentication settings." }, { status: 400, headers });
    }
    await saveNgaiAuthSettings(body.mode, body.tenantId as string | undefined, body.clientId as string | undefined, body.clientSecret as string | undefined);
    return NextResponse.json(await getNgaiAuthStatus(), { headers });
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError) {
      return NextResponse.json({ error: error.message }, { status: 400, headers });
    }
    return NextResponse.json({ error: "Could not save NGA authentication settings." }, { status: 500, headers });
  }
}