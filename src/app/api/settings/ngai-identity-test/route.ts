import { request as undiciRequest } from "undici";
import { NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/auth";
import { config } from "@/lib/config";
import { resolveDispatcher } from "@/lib/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NGA_SCOPE = "6af0841e-c789-4b7b-a059-1cec575fbddb/.default";

export async function POST(req: Request) {
  const denied = await authorizeRequest(req, true);
  if (denied) return denied;

  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  let hostUrl: URL | null = null;
  try {
    if (host) hostUrl = new URL(`http://${host}`);
  } catch {
    hostUrl = null;
  }
  if (!hostUrl || hostUrl.host !== host || !["localhost", "127.0.0.1", "[::1]"].includes(hostUrl.hostname) || origin !== hostUrl.origin) {
    return NextResponse.json({ error: "This test is available only from a local browser on the server machine." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  let input: { tenantId?: unknown; clientId?: unknown; clientSecret?: unknown };
  try {
    input = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  if (!input || typeof input.tenantId !== "string" || !GUID.test(input.tenantId.trim()) ||
      typeof input.clientId !== "string" || !GUID.test(input.clientId.trim()) ||
      typeof input.clientSecret !== "string" || !input.clientSecret || input.clientSecret.length > 4096) {
    return NextResponse.json({ error: "Enter valid tenant and application IDs and a client secret." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const headers = { "Cache-Control": "no-store" };
  try {
    const tokenBody = new URLSearchParams({ client_id: input.clientId.trim(), client_secret: input.clientSecret, scope: NGA_SCOPE, grant_type: "client_credentials" });
    const tokenResponse = await undiciRequest(`https://login.microsoftonline.com/${input.tenantId.trim()}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: tokenBody.toString(),
      headersTimeout: 20_000,
      bodyTimeout: 20_000,
    });
    const tokenData = await tokenResponse.body.json() as { access_token?: unknown; error?: unknown };
    if (tokenResponse.statusCode < 200 || tokenResponse.statusCode >= 300 || typeof tokenData.access_token !== "string") {
      const errorCode = typeof tokenData.error === "string" && /^[a-z_]{1,60}$/.test(tokenData.error) ? tokenData.error : "token_request_failed";
      return NextResponse.json({ stage: "identity", status: tokenResponse.statusCode, error: `Entra token request failed: ${errorCode}.` }, { status: 502, headers });
    }

    const testUrl = new URL(config.ngaiApiUrl);
    if (testUrl.protocol !== "https:" || !/\/TestRunComposite\/?$/i.test(testUrl.pathname)) {
      return NextResponse.json({ stage: "nga", error: "The configured NGA API URL cannot be used for this test." }, { status: 400, headers });
    }
    testUrl.pathname = testUrl.pathname.replace(/\/TestRunComposite\/?$/i, "/System");
    testUrl.search = "";
    testUrl.searchParams.set("$top", "1");
    testUrl.searchParams.set("$select", "SystemId,SystemName");
    const response = await undiciRequest(testUrl, {
      method: "GET",
      headers: { authorization: `Bearer ${tokenData.access_token}`, accept: "application/json" },
      dispatcher: resolveDispatcher(),
      headersTimeout: 20_000,
      bodyTimeout: 20_000,
    });
    if (response.statusCode < 200 || response.statusCode >= 300) {
      await response.body.dump();
      return NextResponse.json({ stage: "nga", status: response.statusCode, error: "Entra token obtained, but the NGA System probe was not accepted. Confirm the scope, bearer authentication, and project Reader access with the NGA team." }, { status: 502, headers });
    }
    if (!String(response.headers["content-type"] ?? "").toLowerCase().includes("application/json")) {
      await response.body.dump();
      return NextResponse.json({ stage: "nga", status: response.statusCode, error: "NGA returned a non-JSON response. The System probe could not be verified." }, { status: 502, headers });
    }
    const data = await response.body.json() as { value?: unknown };
    if (!Array.isArray(data?.value)) {
      return NextResponse.json({ stage: "nga", status: response.statusCode, error: "NGA returned an unexpected response. The System probe could not be verified." }, { status: 502, headers });
    }
    const first = data.value[0] as { systemId?: unknown; systemName?: unknown } | undefined;
    const system = first && typeof first === "object" ? {
      systemId: typeof first.systemId === "string" ? first.systemId : null,
      systemName: typeof first.systemName === "string" ? first.systemName : null,
    } : null;
    return NextResponse.json({ stage: "complete", status: response.statusCode, message: "Entra token obtained and the NGA System probe succeeded.", system }, { headers });
  } catch {
    return NextResponse.json({ error: "The identity or NGA request could not be completed. Check network connectivity and the server configuration." }, { status: 502, headers });
  }
}