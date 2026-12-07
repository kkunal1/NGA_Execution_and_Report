import { request as undiciRequest } from "undici";
import { config } from "./config";
import { getNgaiAuthHeaders } from "./ngai-token";
import { P1_TARGET_SUITE, type P1TestLine } from "./p1-tagged";
import { resolveDispatcher, type NetworkOverride } from "./proxy";

const PAGE_SIZE = 1000;
const MAX_PAGES = 50;

export async function fetchP1TaggedTestLines(network?: NetworkOverride): Promise<P1TestLine[]> {
  const headers = { accept: "application/json", ...await getNgaiAuthHeaders() };
  const dispatcher = resolveDispatcher(network);
  const lines: P1TestLine[] = [];
  let expectedTotal: number | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(config.ngaiApiUrl);
    if (!/\/TestRunComposite\/?$/i.test(url.pathname)) throw new Error("NGA API URL cannot be used for P1 tag lookup.");
    url.pathname = url.pathname.replace(/\/TestRunComposite\/?$/i, "/TestLine");
    url.search = "";
    url.searchParams.set("$filter", `TestSuite/TestSuiteName eq '${P1_TARGET_SUITE.replace(/'/g, "''")}' and LatestTestLineTag/any(tag: tag/Tag eq 'P1')`);
    url.searchParams.set("$select", "TestLineId,GoStatus");
    url.searchParams.set("$expand", "ValidationGroup($select=TestGroupName),Config($select=ConfigName)");
    url.searchParams.set("$orderby", "TestLineId");
    url.searchParams.set("$top", String(PAGE_SIZE));
    url.searchParams.set("$count", "true");
    if (page) url.searchParams.set("$skip", String(page * PAGE_SIZE));
    const response = await undiciRequest(url, { method: "GET", headers, dispatcher, headersTimeout: config.ngaiTimeoutMs, bodyTimeout: config.ngaiTimeoutMs });
    if (response.statusCode < 200 || response.statusCode >= 300) {
      await response.body.dump();
      throw new Error(`P1 tag lookup failed (HTTP ${response.statusCode}).`);
    }
    const payload = await response.body.json() as { value?: unknown; "@odata.count"?: unknown };
    if (!Array.isArray(payload?.value)) throw new Error("P1 tag lookup returned an invalid response.");
    const total = payload["@odata.count"];
    if (typeof total === "number" && Number.isInteger(total) && total >= 0) {
      if (expectedTotal !== null && expectedTotal !== total) throw new Error("P1 tag data changed during pagination.");
      expectedTotal = total;
    }
    for (const value of payload.value) {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("P1 tag lookup returned invalid test line data.");
      const record = value as Record<string, unknown>;
      const id = record.testLineId ?? record.TestLineId;
      if (typeof id !== "string" || !id.trim()) throw new Error("P1 tag lookup returned a test line without an ID.");
      const group = record.validationGroup ?? record.ValidationGroup;
      const domain = group && typeof group === "object" ? (group as Record<string, unknown>).testGroupName ?? (group as Record<string, unknown>).TestGroupName : undefined;
      const goStatus = record.goStatus ?? record.GoStatus;
      const config = record.config ?? record.Config;
      const configName = config && typeof config === "object" ? (config as Record<string, unknown>).configName ?? (config as Record<string, unknown>).ConfigName : undefined;
      lines.push({ id: id.trim(), domain: typeof domain === "string" ? domain : "", goStatus: typeof goStatus === "string" ? goStatus : "", configName: typeof configName === "string" ? configName : "" });
    }
    if (payload.value.length < PAGE_SIZE || (expectedTotal !== null && lines.length >= expectedTotal)) {
      if (expectedTotal !== null && lines.length !== expectedTotal) throw new Error("P1 tag lookup returned incomplete data.");
      if (new Set(lines.map((line) => line.id.toLowerCase())).size !== lines.length) throw new Error("P1 tag lookup returned duplicate test line IDs.");
      return lines;
    }
  }
  throw new Error("P1 tag lookup exceeded the pagination limit.");
}