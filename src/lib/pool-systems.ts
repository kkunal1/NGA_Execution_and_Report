import { request as undiciRequest } from "undici";
import { config } from "./config";
import { getNgaiAuthHeaders } from "./ngai-token";
import { getPoolSystemSettings } from "./pool-system-settings";
import { getConfigCoverageSettings, type ConfigCoverageMapping } from "./config-coverage-settings";
import { resolveDispatcher } from "./proxy";
export { B0_SUITES, B2_SUITES } from "./execution-suites";

export type PoolSystem = {
  id: string;
  name: string;
  config: string;
  executionStatus: string;
  activity: string;
  notes: string;
};

type SystemRecord = {
  systemId?: unknown;
  systemName?: unknown;
  station?: {
    executionState?: unknown;
    notes?: unknown;
    config?: { configName?: unknown };
    activity?: { activityName?: unknown };
  };
};

export function poolMembershipFilter(poolNames: string[], path: string): string {
  const matches = poolNames.map((name) => `p/Pool/PoolName eq '${name.replace(/'/g, "''")}'`);
  return `${path}/any(p: ${matches.join(" or ")})`;
}

function systemsUrl(poolNames: string[], skip: number) {
  const url = new URL(config.ngaiApiUrl);
  url.pathname = url.pathname.replace(/\/TestRunComposite\/?$/, "/System");
  url.searchParams.set("$filter", poolMembershipFilter(poolNames, "Station/LatestStationPool"));
  url.searchParams.set("$top", "1000");
  if (skip > 0) url.searchParams.set("$skip", String(skip));
  url.searchParams.set("$orderby", "SystemId");
  url.searchParams.set("$select", "SystemId,SystemName,SystemRevisionNumber");
  url.searchParams.set("$expand", "Station($select=ExecutionState,Notes;$expand=Config($select=ConfigName),Activity($select=ActivityName))");
  return url;
}

export async function fetchPoolSystems(poolNames?: string[]): Promise<PoolSystem[]> {
  const names = poolNames ?? (await getPoolSystemSettings()).poolNames;
  const records = await getAllRecords<SystemRecord>((skip) => systemsUrl(names, skip));
  return records
    .map((record) => ({
      id: typeof record.systemId === "string" ? record.systemId : "",
      name: typeof record.systemName === "string" ? record.systemName : "Unknown system",
      config: typeof record.station?.config?.configName === "string" ? record.station.config.configName : "Not available",
      executionStatus: typeof record.station?.executionState === "string" ? record.station.executionState : "Unknown",
      activity: typeof record.station?.activity?.activityName === "string" ? record.station.activity.activityName : "",
      notes: typeof record.station?.notes === "string" ? record.station.notes.trim() : "",
    }))
    .filter((system) => system.id && system.name)
    .sort((left, right) => left.name.localeCompare(right.name));
}

export type UncoveredConfig = {
  config: string;
  domains: { domain: string; testLines: number }[];
  testLines: number;
  p1TestLines: number;
  mappingCounts: Record<string, number>;
};

export type P1Config = UncoveredConfig & {
  assignedPools: string[];
  unassignedPools: string[];
  unknownPools: string[];
  systemNames: string[];
};

export type UncoveredConfigResult = {
  configs: UncoveredConfig[];
  p1Configs: P1Config[];
  mappings: ConfigCoverageMapping[];
  poolNames: string[];
  unmappedPoolNames: string[];
};

export type ConfigCoverageMappingResult = {
  mapping: ConfigCoverageMapping;
  lines: { config: string; domain: string; id?: string; p1?: boolean }[];
  covered: Set<string>;
  systemCoverage?: Map<string, { status: "assigned" | "unassigned" | "unknown"; names: string[] }>;
};

export function aggregateUncoveredConfigs(mappingResults: ConfigCoverageMappingResult[]): UncoveredConfig[] {
  const mappings = mappingResults.map((result) => result.mapping);
  const byConfig = new Map<string, UncoveredConfig>();
  const p1IdsByConfig = new Map<string, Set<string>>();
  for (const result of mappingResults) {
    for (const line of result.lines) {
      if (result.covered.has(line.config)) continue;
      const entry = byConfig.get(line.config) ?? {
        config: line.config,
        domains: [],
        testLines: 0,
        p1TestLines: 0,
        mappingCounts: Object.fromEntries(mappings.map((mapping) => [mapping.poolAlias, 0])),
      };
      entry.testLines += 1;
      entry.mappingCounts[result.mapping.poolAlias] += 1;
      if (line.p1 && line.id) {
        const p1Ids = p1IdsByConfig.get(line.config) ?? new Set<string>();
        p1Ids.add(line.id.toLowerCase());
        p1IdsByConfig.set(line.config, p1Ids);
        entry.p1TestLines = p1Ids.size;
      }
      const domain = entry.domains.find((candidate) => candidate.domain === line.domain);
      if (domain) domain.testLines += 1;
      else entry.domains.push({ domain: line.domain, testLines: 1 });
      byConfig.set(line.config, entry);
    }
  }
  for (const entry of byConfig.values()) entry.domains.sort((left, right) => right.testLines - left.testLines);
  return [...byConfig.values()].sort((left, right) => right.testLines - left.testLines || left.config.localeCompare(right.config));
}

export function aggregateP1Configs(mappingResults: ConfigCoverageMappingResult[]): P1Config[] {
  const allConfigs = aggregateUncoveredConfigs(mappingResults.map((result) => ({ ...result, covered: new Set<string>() })));
  const configsByMapping = mappingResults.map((result) => new Set(result.lines.map((line) => line.config)));
  const p1DomainsByConfig = new Map<string, Map<string, string>>();
  for (const result of mappingResults) {
    for (const line of result.lines) {
      if (!line.p1 || !line.id) continue;
      const domainsById = p1DomainsByConfig.get(line.config) ?? new Map<string, string>();
      const id = line.id.toLowerCase();
      if (!domainsById.has(id)) domainsById.set(id, line.domain);
      p1DomainsByConfig.set(line.config, domainsById);
    }
  }
  return allConfigs.filter((entry) => entry.p1TestLines > 0).map((entry) => {
    const domainCounts = new Map<string, number>();
    for (const domain of p1DomainsByConfig.get(entry.config)?.values() ?? []) domainCounts.set(domain, (domainCounts.get(domain) ?? 0) + 1);
    const domains = [...domainCounts].map(([domain, testLines]) => ({ domain, testLines })).sort((left, right) => right.testLines - left.testLines || left.domain.localeCompare(right.domain));
    const assigned = new Set<string>();
    const unassigned = new Set<string>();
    const unknown = new Set<string>();
    const systemNames = new Set<string>();
    for (const [index, result] of mappingResults.entries()) {
      if (!configsByMapping[index].has(entry.config)) continue;
      const coverage = result.systemCoverage?.get(entry.config);
      const status = coverage?.status ?? (result.systemCoverage ? "unassigned" : result.covered.has(entry.config) ? "assigned" : "unassigned");
      (status === "assigned" ? assigned : status === "unknown" ? unknown : unassigned).add(result.mapping.poolName);
      for (const name of coverage?.names ?? []) systemNames.add(name);
    }
    return { ...entry, domains, assignedPools: [...assigned], unassignedPools: [...unassigned], unknownPools: [...unknown], systemNames: [...systemNames].sort((left, right) => left.localeCompare(right)) };
  });
}

type ConfigRef = { configName?: unknown } | null | undefined;

// "...DMR-PD013-611_PM_FSP" and "...DMR-PD013-611" are treated as the same config.
function baseConfig(name: string) {
  const match = name.match(/^(.*-PD\d+-\d+)_.+$/i);
  return match ? match[1] : name;
}

const configNameOf = (ref: ConfigRef) => (typeof ref?.configName === "string" ? ref.configName : "");

function entityUrl(entity: string) {
  const url = new URL(config.ngaiApiUrl);
  url.pathname = url.pathname.replace(/\/TestRunComposite\/?$/, `/${entity}`);
  return url;
}

async function getAllRecords<T>(buildUrl: (skip: number) => URL, requireComplete = false): Promise<T[]> {
  const headers: Record<string, string> = { accept: "application/json", ...await getNgaiAuthHeaders() };

  const pageSize = 1000;
  const records: T[] = [];
  let expectedTotal: number | null = null;
  for (let page = 0; page < 20; page += 1) {
    const response = await undiciRequest(buildUrl(page * pageSize), {
      method: "GET",
      headers,
      dispatcher: resolveDispatcher(),
      headersTimeout: config.ngaiTimeoutMs,
      bodyTimeout: config.ngaiTimeoutMs,
    });
    const body = await response.body.text();
    if (response.statusCode === 401 || response.statusCode === 403) {
      throw new Error("Intel NGAi rejected the config coverage request. Check the selected NGA authentication method and project access.");
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`Intel NGAi config coverage request failed (${response.statusCode}).`);
    }
    const payload = JSON.parse(body) as { value?: T[]; "@odata.count"?: unknown } | T[];
    if (requireComplete && !Array.isArray(payload) && (!payload || !Array.isArray(payload.value))) {
      throw new Error("Config coverage lookup returned an invalid response.");
    }
    if (requireComplete && !Array.isArray(payload) && typeof payload["@odata.count"] === "number") {
      const count = payload["@odata.count"];
      if (!Number.isSafeInteger(count) || count < 0 || (expectedTotal !== null && count !== expectedTotal)) throw new Error("Config coverage data changed during pagination.");
      expectedTotal = count;
    }
    const batch = Array.isArray(payload) ? payload : payload.value ?? [];
    records.push(...batch);
    if (batch.length < pageSize || (expectedTotal !== null && records.length >= expectedTotal)) {
      if (expectedTotal !== null && records.length !== expectedTotal) throw new Error("Config coverage lookup returned incomplete data.");
      break;
    }
    if (requireComplete && page === 19) throw new Error("P1 tag lookup exceeded the pagination limit.");
  }
  return records;
}

async function fetchSuiteConfigs(suiteName: string) {
  const suiteFilter = `TestSuite/TestSuiteName eq '${suiteName.replace(/'/g, "''")}'`;
  const [records, taggedRecords] = await Promise.all([getAllRecords<{ testLineId?: unknown; config?: ConfigRef; validationGroup?: { testGroupName?: unknown } | null }>((skip) => {
    const url = entityUrl("TestLine");
    url.searchParams.set("$filter", suiteFilter);
    url.searchParams.set("$top", "1000");
    url.searchParams.set("$count", "true");
    if (skip > 0) url.searchParams.set("$skip", String(skip));
    url.searchParams.set("$orderby", "TestLineId");
    url.searchParams.set("$select", "TestLineId");
    url.searchParams.set("$expand", "Config($select=ConfigName),ValidationGroup($select=TestGroupName)");
    return url;
  }, true), getAllRecords<{ testLineId?: unknown }>((skip) => {
    const url = entityUrl("TestLine");
    url.searchParams.set("$filter", `${suiteFilter} and LatestTestLineTag/any(tag: tag/Tag eq 'P1')`);
    url.searchParams.set("$top", "1000");
    url.searchParams.set("$count", "true");
    if (skip > 0) url.searchParams.set("$skip", String(skip));
    url.searchParams.set("$orderby", "TestLineId");
    url.searchParams.set("$select", "TestLineId");
    return url;
  }, true)]);
  const p1Ids = new Set(taggedRecords.map((record) => {
    if (typeof record.testLineId !== "string" || !record.testLineId.trim()) throw new Error("P1 tag lookup returned a test line without an ID.");
    return record.testLineId.trim().toLowerCase();
  }));
  return records
    .map((record) => {
      if (typeof record.testLineId !== "string" || !record.testLineId.trim()) throw new Error("Config coverage lookup returned a test line without an ID.");
      const id = record.testLineId.trim();
      return {
        id,
        config: baseConfig(configNameOf(record.config)),
        domain: typeof record.validationGroup?.testGroupName === "string" ? record.validationGroup.testGroupName : "Unknown",
        p1: p1Ids.has(id.toLowerCase()),
      };
    })
    .filter((line) => line.config);
}

// Stations count as covering both their primary config and current-revision secondary configs.
async function fetchPoolCoveredConfigs(poolNames: string[]) {
  type StationRecord = {
    stationRevisionNumber?: number;
    config?: ConfigRef;
    stationRevisionSecondaryConfig?: { stationRevisionNumber?: number; config?: ConfigRef }[];
    system?: { systemId?: unknown; systemName?: unknown }[] | { systemId?: unknown; systemName?: unknown } | null;
  };
  const fetchStations = (includeSystems: boolean) => getAllRecords<StationRecord>((skip) => {
    const url = entityUrl("Station");
    url.searchParams.set("$filter", poolMembershipFilter(poolNames, "LatestStationPool"));
    url.searchParams.set("$top", "1000");
    if (skip > 0) url.searchParams.set("$skip", String(skip));
    url.searchParams.set("$select", "StationName,StationRevisionNumber");
    url.searchParams.set("$expand", `Config($select=ConfigName),StationRevisionSecondaryConfig($expand=Config($select=ConfigName))${includeSystems ? ",System($select=SystemId,SystemName)" : ""}`);
    return url;
  });
  let stations: StationRecord[];
  try {
    stations = await fetchStations(true);
  } catch {
    stations = await fetchStations(false);
  }
  const covered = new Set<string>();
  const systemCoverage = new Map<string, { status: "assigned" | "unassigned" | "unknown"; names: string[] }>();
  for (const station of stations) {
    const systems = station.system === undefined ? null : station.system === null ? [] : Array.isArray(station.system) ? station.system : [station.system];
    const names = systems?.map((system) => typeof system.systemName === "string" && system.systemName.trim() ? system.systemName.trim() : typeof system.systemId === "string" ? system.systemId.trim() : "").filter(Boolean) ?? [];
    const status = systems === null ? "unknown" : systems.length > 0 ? "assigned" : "unassigned";
    const addConfig = (name: string) => {
      const config = baseConfig(name);
      covered.add(config);
      const previous = systemCoverage.get(config);
      const combinedStatus = previous?.status === "assigned" || status === "assigned" ? "assigned" : previous?.status === "unknown" || status === "unknown" ? "unknown" : "unassigned";
      systemCoverage.set(config, { status: combinedStatus, names: [...new Set([...(previous?.names ?? []), ...names])] });
    };
    const primary = configNameOf(station.config);
    if (primary) addConfig(primary);
    for (const secondary of station.stationRevisionSecondaryConfig ?? []) {
      if (secondary.stationRevisionNumber !== station.stationRevisionNumber) continue;
      const name = configNameOf(secondary.config);
      if (name) addConfig(name);
    }
  }
  return { covered, systemCoverage };
}

export async function fetchUncoveredConfigs(selectedPoolNames: string[] = []): Promise<UncoveredConfigResult> {
  const [{ poolNames: configuredPoolNames }, { mappings }] = await Promise.all([getPoolSystemSettings(), getConfigCoverageSettings()]);
  const requestedPoolKeys = new Set(selectedPoolNames.map((name) => name.toLowerCase()));
  const poolNames = selectedPoolNames.length
    ? configuredPoolNames.filter((name) => requestedPoolKeys.has(name.toLowerCase()))
    : [];
  const activeMappings = mappings.filter((mapping) => poolNames.some((name) => name.toLowerCase() === mapping.poolName.toLowerCase()));
  const mappedPoolKeys = new Set(activeMappings.map((mapping) => mapping.poolName.toLowerCase()));
  const unmappedPoolNames = poolNames.filter((name) => !mappedPoolKeys.has(name.toLowerCase()));
  const mappingResults = await Promise.all(activeMappings.map(async (mapping) => {
    const [lines, coverage] = await Promise.all([
      fetchSuiteConfigs(mapping.suiteName),
      fetchPoolCoveredConfigs([mapping.poolName]),
    ]);
    return { mapping, lines, ...coverage };
  }));
  return {
    configs: aggregateUncoveredConfigs(mappingResults),
    p1Configs: aggregateP1Configs(mappingResults),
    mappings: activeMappings,
    poolNames,
    unmappedPoolNames,
  };
}
