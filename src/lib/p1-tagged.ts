import { bucketOf } from "./normalize";
import { baseExecutionConfigName } from "./execution-data-view";
import type { StateBucket, TestRow } from "./types";

export const P1_TARGET_SUITE = "Oak_Stream_Platform_1_DMR-Platform_Beta-PAIV-Platform-AP2_A0_VV_Tests_Cycle";

export type P1TestLine = { id: string; domain: string; goStatus: string; configName?: string };
export type P1ConfigurationCounts = { name: string; total: number; passed: number; failed: number; blocked: number; inProgress: number; notRun: number; other: number; unavailable: number };
export type P1DomainCounts = {
  domain: string;
  total: number;
  passed: number;
  failed: number;
  blocked: number;
  inProgress: number;
  notRun: number;
  other: number;
  unavailable: number;
  configurations?: P1ConfigurationCounts[];
};
export type P1Snapshot = {
  suite: string;
  tagCapturedAt: string;
  statusCapturedAt: string;
  domains: P1DomainCounts[];
  stale: boolean;
  warning?: string;
};

export function hasP1TargetSuite(suites: string[]) {
  return suites.some((suite) => suite.trim().toLowerCase() === P1_TARGET_SUITE.toLowerCase());
}

export function isP1SnapshotEligible(input: { cycleId?: string; enabledCycleId: string | null; tabEnabled: boolean; tabSuites: string[]; reportSuites: string[] }) {
  return Boolean(input.cycleId && input.cycleId === input.enabledCycleId && input.tabEnabled &&
    hasP1TargetSuite(input.tabSuites) && hasP1TargetSuite(input.reportSuites));
}

export function summarizeP1Tests(lines: P1TestLine[], rows: TestRow[], tagCapturedAt: string, statusCapturedAt: string): P1Snapshot {
  const runsById = new Map<string, TestRow[]>();
  const availableDomains = new Set<string>();
  for (const row of rows) {
    if (row.suite.trim().toLowerCase() !== P1_TARGET_SUITE.toLowerCase()) continue;
    if (row.domain?.trim()) availableDomains.add(row.domain.trim());
    const rawId = row.raw.testLineId ?? row.raw.TestLineId;
    const id = typeof rawId === "string" ? rawId.trim().toLowerCase() : "";
    if (!id) continue;
    const matches = runsById.get(id) ?? [];
    matches.push(row);
    runsById.set(id, matches);
  }
  const uniqueLines = new Map<string, P1TestLine>();
  for (const line of lines) {
    const id = line.id.trim().toLowerCase();
    if (!id) throw new Error("P1 tag data contains a test line without an ID.");
    const previous = uniqueLines.get(id);
    if (previous && (previous.domain !== line.domain || previous.goStatus !== line.goStatus)) throw new Error("P1 tag data contains conflicting test line details.");
    uniqueLines.set(id, line);
  }
  const domains = new Map<string, P1DomainCounts>();
  const configurationsByDomain = new Map<string, Map<string, P1ConfigurationCounts>>();
  const bucketKeys: Record<StateBucket, keyof Pick<P1DomainCounts, "passed" | "failed" | "blocked" | "inProgress" | "notRun" | "other">> = {
    Passed: "passed", Failed: "failed", Blocked: "blocked", "In Progress": "inProgress", "Not Run": "notRun", Other: "other",
  };
  for (const [id, line] of uniqueLines) {
    const domain = line.domain.trim() || "Unmapped";
    const counts = domains.get(domain) ?? { domain, total: 0, passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 0, other: 0, unavailable: 0 };
    counts.total++;
    const matches = runsById.get(id) ?? [];
    const state = matches.length === 1 ? matches[0].state.trim() : "";
    const configName = baseExecutionConfigName(line.configName?.trim() || (matches.length === 1 ? matches[0].configName?.trim() : "") || "Configuration unavailable");
    const configurations = configurationsByDomain.get(domain) ?? new Map<string, P1ConfigurationCounts>();
    const configuration = configurations.get(configName) ?? { name: configName, total: 0, passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 0, other: 0, unavailable: 0 };
    configuration.total++;
    const status = !state || state === "(empty)" || (/^pendinggatekeepers?$/i.test(state.replace(/[^a-z0-9]/gi, "")) && !line.goStatus.trim())
      ? "unavailable" : bucketKeys[bucketOf(state, line.goStatus)];
    counts[status]++;
    configuration[status]++;
    configurations.set(configName, configuration);
    configurationsByDomain.set(domain, configurations);
    domains.set(domain, counts);
  }
  for (const domain of availableDomains) {
    if (!domains.has(domain)) domains.set(domain, { domain, total: 0, passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 0, other: 0, unavailable: 0 });
  }
  return { suite: P1_TARGET_SUITE, tagCapturedAt, statusCapturedAt, domains: [...domains.values()].map((domain) => ({ ...domain, configurations: [...(configurationsByDomain.get(domain.domain)?.values() ?? [])].sort((left, right) => left.name.localeCompare(right.name)) })).sort((left, right) => left.domain.localeCompare(right.domain)), stale: false };
}