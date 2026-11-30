import { request as undiciRequest } from "undici";
import { NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/auth";
import { config } from "@/lib/config";
import { resolveDispatcher } from "@/lib/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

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

  const checks = [
    { id: "system", entity: "System", select: "SystemId,SystemName" },
    { id: "testLine", entity: "TestLine", select: "TestLineId" },
    { id: "station", entity: "Station", select: "StationName" },
    { id: "testRun", entity: "TestRunComposite", select: "TestRunId" },
  ];
  const tenantId = input.tenantId.trim();
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret;
  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: { id: string; state: "checking" | "passed" | "failed" | "skipped"; message?: string; httpStatus?: number }) => {
        if (!cancelled) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      const skipRemaining = (message: string) => checks.forEach((check) => send({ id: check.id, state: "skipped", message }));
      try {
        send({ id: "identity", state: "checking" });
        let accessToken: string;
        try {
          const tokenBody = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, scope: NGA_SCOPE, grant_type: "client_credentials" });
          const tokenResponse = await undiciRequest(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
            body: tokenBody.toString(),
            headersTimeout: 20_000,
            bodyTimeout: 20_000,
          });
          const tokenData = await tokenResponse.body.json() as { access_token?: unknown; error?: unknown };
          if (tokenResponse.statusCode < 200 || tokenResponse.statusCode >= 300 || typeof tokenData.access_token !== "string") {
            const errorCode = typeof tokenData.error === "string" && /^[a-z_]{1,60}$/.test(tokenData.error) ? tokenData.error : "token_request_failed";
            send({ id: "identity", state: "failed", httpStatus: tokenResponse.statusCode, message: `Entra token request failed: ${errorCode}.` });
            skipRemaining("Not checked because authentication failed.");
            return;
          }
          accessToken = tokenData.access_token;
          send({ id: "identity", state: "passed", message: "Entra access token obtained." });
        } catch {
          send({ id: "identity", state: "failed", message: "Could not complete the Entra token request." });
          skipRemaining("Not checked because authentication failed.");
          return;
        }

        let baseUrl: URL;
        try {
          baseUrl = new URL(config.ngaiApiUrl);
          if (baseUrl.protocol !== "https:" || !/\/TestRunComposite\/?$/i.test(baseUrl.pathname)) throw new Error("Invalid NGA URL");
        } catch {
          checks.forEach((check) => send({ id: check.id, state: "failed", message: "The configured NGA API URL cannot be used for this test." }));
          return;
        }

        for (const check of checks) {
          if (cancelled || req.signal.aborted) break;
          send({ id: check.id, state: "checking" });
          try {
            const testUrl = new URL(baseUrl);
            testUrl.pathname = testUrl.pathname.replace(/\/TestRunComposite\/?$/i, `/${check.entity}`);
            testUrl.search = "";
            testUrl.searchParams.set("$top", "1");
            testUrl.searchParams.set("$select", check.select);
            const response = await undiciRequest(testUrl, {
              method: "GET",
              headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
              dispatcher: resolveDispatcher(),
              headersTimeout: 20_000,
              bodyTimeout: 20_000,
              signal: req.signal,
            });
            if (response.statusCode < 200 || response.statusCode >= 300) {
              await response.body.dump();
              send({ id: check.id, state: "failed", httpStatus: response.statusCode, message: "NGA rejected this read request." });
              continue;
            }
            if (!String(response.headers["content-type"] ?? "").toLowerCase().includes("application/json")) {
              await response.body.dump();
              send({ id: check.id, state: "failed", httpStatus: response.statusCode, message: "NGA returned a non-JSON response." });
              continue;
            }
            const data = await response.body.json() as { value?: unknown };
            if (!Array.isArray(data?.value)) {
              send({ id: check.id, state: "failed", httpStatus: response.statusCode, message: "NGA returned an unexpected response." });
              continue;
            }
            send({ id: check.id, state: "passed", httpStatus: response.statusCode, message: data.value.length ? "Read access verified; one record returned." : "Read access verified; no records returned." });
          } catch {
            if (!cancelled && !req.signal.aborted) send({ id: check.id, state: "failed", message: "Request could not be completed. Check network connectivity." });
          }
        }
      } finally {
        if (!cancelled) controller.close();
      }
    },
    cancel() { cancelled = true; },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}