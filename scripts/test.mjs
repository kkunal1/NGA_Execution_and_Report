// Sanity checks for state bucketing and payload harvesting.
// Run with: npm run test
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { bucketOf, formatValidationGroupName, harvestRecords, makeRowFactory, findReportedTotal, normalizeSuiteNames } from "../src/lib/normalize.ts";
import { summarize } from "../src/lib/summarize.ts";
import { normalizeRunRecord } from "../src/lib/test-run-data.ts";
import { summarizeWeeklyReport } from "../src/lib/weekly-report.ts";
import { buildFailureProgress, getB2FailureProgressWindow, weeklyReportYetToAttemptCount } from "../src/lib/weekly-report-metrics.ts";
import { renderWeeklyReportEmailHtml, weeklyReportEmailFilename, weeklyReportEmailSignatureText, weeklyReportEmailSubject } from "../src/lib/weekly-report-email.ts";
import { displayCpuAllocationTitle, isCustomTableTotalRow } from "../src/lib/weekly-report-display.ts";
import { isValidAdminPassword, normalizeAdminUsername } from "../src/lib/admin-users.ts";
import { parseEmailAddressList } from "../src/lib/smtp-mail.ts";
import { buildWeeklyReportCycles } from "../src/lib/weekly-report-cycles.ts";
import { canAccessWeeklyReportFeature } from "../src/lib/weekly-report-access.ts";
import { DEFAULT_DASHBOARD_SETTINGS, isAutomaticDailyReportEnabled, normalizeAutoDailyReportByCycle } from "../src/lib/dashboard-settings.ts";
import { DEFAULT_CONFIG_COVERAGE_MAPPINGS, normalizeConfigCoverageMappings } from "../src/lib/config-coverage-settings.ts";
import { DEFAULT_POOL_NAMES, normalizePoolNames, selectConfiguredPoolNames } from "../src/lib/pool-system-settings.ts";
import { aggregateP1Configs, aggregateUncoveredConfigs, poolMembershipFilter } from "../src/lib/pool-systems.ts";
import { DEFAULT_CPU_BASE_LABELS, DEFAULT_CPU_BREAKDOWN_TITLE, DEFAULT_TEAM_PLATFORM_COUNTS, DEFAULT_WEEKLY_REPORT_BKC, DEFAULT_WEEKLY_REPORT_HSDES_LINK, DEFAULT_WEEKLY_REPORT_LINKS, normalizeCpuBaseLabels, normalizeCpuBreakdownTitle, normalizeCpuColumns, normalizeCustomReportTables, normalizeTeamPlatformCounts, normalizeWeeklyReportBkc, normalizeWeeklyReportEmailSubject, normalizeWeeklyReportHsdesLink, normalizeWeeklyReportLinks, transferWeeklyReportTable } from "../src/lib/weekly-report-settings.ts";
import { aggregateHsdesIssueIdsByDomain, canonicalizeSightingDomain, collectHsdesQueryPages, extractHsdesArticleDetails, extractHsdesArticleTitle, fetchHsdesArticleDetails, extractHsdesIssues, extractHsdesIssuesOlderThan, normalizeHsdesReportType } from "../src/lib/hsdes-sightings.ts";
import { chooseExactIndex, scoped } from "../src/lib/selectors.ts";
import { checkCondition, matchesExactly } from "../src/lib/verify.ts";
import { decryptNgaiToken, encryptNgaiToken } from "../src/lib/ngai-token-crypto.ts";
import { B0_SUITES, B2_SUITES, isSuiteSelectedForProfile } from "../src/lib/execution-suites.ts";
import { getAutoRefreshSuites, getCycleRefreshSchedule, isCycleAutoRefreshEnabled, isOvernightRefreshPause, mergeRefreshSuites, normalizeAutoRefreshByCycle, validateRefreshInterval, validateRefreshIntervals } from "../src/lib/refresh-settings.ts";
import { runServerNGAiRefreshCheck } from "../src/lib/server-ngai-refresh-scheduler.ts";
import { buildReportFilename } from "../src/lib/report-filename.ts";
import { addTapeInPercentages, executionSummaryValues, renderExecutionSummaryHtml, serializeExecutionSummaryEditor } from "../src/lib/execution-summary-format.ts";
import { fetchCurrentP1Snapshot } from "../src/lib/weekly-report-service.ts";
import { DEFAULT_EXECUTION_SUMMARY_TEXT } from "../src/lib/weekly-report-defaults.ts";
import { renderReportHtml } from "../src/lib/report-html.ts";
import { getDailyReportLabel, getISTDayRange, getWorkWeeks } from "../src/lib/work-weeks.ts";
import { normalizeExecutionSummaryText, normalizeWeeklyReportSuites } from "../src/lib/weekly-report-settings.ts";
import { isDailyReportDate, isSavedReportKey, isWorkWeekKey, makeCycleReportKey, parseCycleReportKey, withFailureProgress } from "../src/lib/saved-weekly-reports.ts";
import { validateDataBackup } from "../src/lib/data-backup.ts";
import { isExecutionTabId, isValidExecutionMenuOrder, normalizeExecutionMenuOrder, normalizeExecutionTabName, normalizeExecutionTabSuites } from "../src/lib/execution-tabs.ts";
import { aggregateExecutionData, executionHistoryUrl, plannedConfigurationsUrl, summarizePlannedConfigurations } from "../src/lib/execution-data.ts";
import { baseExecutionConfigName, categorizeExecutionAttempt, formatExecutionCategoryCounts, formatExecutionDays, groupDomainExecutionCategories, groupExecutionSystemsByConfig } from "../src/lib/execution-data-view.ts";
import { buildExecutionDataHtml, executionDataHtmlFilename } from "../src/lib/execution-data-export.ts";
import { cacheSessionValue } from "../src/lib/session-cache.ts";
import { P1_TARGET_SUITE, hasP1TargetSuite, isP1SnapshotEligible, summarizeP1Tests } from "../src/lib/p1-tagged.ts";

const ngaiAuthTestDir = await mkdtemp(path.join(tmpdir(), "nga-auth-test-"));
try {
  execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { readFile } from "node:fs/promises";
    import path from "node:path";
    import { MockAgent, setGlobalDispatcher } from "undici";
    const agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
    const tenant = "00000000-0000-0000-0000-000000000001";
    const client = "00000000-0000-0000-0000-000000000002";
    const tokenPath = "/" + tenant + "/oauth2/v2.0/token";
    const identity = agent.get("https://login.microsoftonline.com");
    identity.intercept({ path: tokenPath, method: "POST" }).reply(200, { access_token: "fake-bearer", expires_in: 3600 });
    const auth = await import("./src/lib/ngai-token.ts");
    assert.deepEqual(await auth.getNgaiAuthHeaders(), { "X-NGA-PAT": "fake-pat" });
    await auth.saveNgaiAuthSettings("entra", tenant, client, "fake-secret");
    const stored = await readFile(path.join(process.env.NGA_DATA_DIR, "ngai-auth.json"), "utf8");
    assert.ok(!stored.includes("fake-secret"), "client secret must be encrypted");
    const responses = await Promise.all([auth.getNgaiAuthHeaders(), auth.getNgaiAuthHeaders(), auth.getNgaiAuthHeaders()]);
    assert.deepEqual(responses, Array(3).fill({ authorization: "Bearer fake-bearer" }), "concurrent requests share one Entra token");
    assert.equal(agent.pendingInterceptors().length, 0);
    await auth.saveNgaiAuthSettings("pat");
    assert.deepEqual(await auth.getNgaiAuthHeaders(), { "X-NGA-PAT": "fake-pat" }, "switching back preserves the PAT");
    await assert.rejects(auth.saveNgaiAuthSettings("entra", tenant, "00000000-0000-0000-0000-000000000003"), /client secret/i);
    await auth.saveNgaiAuthSettings("entra", tenant, client);
    identity.intercept({ path: tokenPath, method: "POST" }).reply(401, { error: "invalid_client" });
    await assert.rejects(auth.getNgaiAuthHeaders(), /invalid_client/, "Entra failures must not fall back to PAT");
    await agent.close();
  `], { env: { ...process.env, NGA_DATA_DIR: ngaiAuthTestDir, NGAI_TOKEN_ENCRYPTION_KEY: "00".repeat(32), NGAI_API_TOKEN: "fake-pat", NGAI_COOKIE: "" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} finally {
  await rm(ngaiAuthTestDir, { recursive: true, force: true });
}

const visibilityTestDir = await mkdtemp(path.join(tmpdir(), "nga-tool-visibility-"));
try {
  execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { writeFile } from "node:fs/promises";
    import path from "node:path";
    const file = path.join(process.env.NGA_DATA_DIR, "dashboard-settings.json");
    await writeFile(file, JSON.stringify({ executionTime: true }));
    const { getDashboardSettings, saveDashboardSettings } = await import("./src/lib/dashboard-settings.ts");
    let settings = await getDashboardSettings();
    assert.equal(settings.executionData, true, "legacy execution-time visibility also applies to execution data");
    assert.equal(settings.ngaiIdentityTest, true, "identity test remains visible to admins by default");
    await saveDashboardSettings({ ...settings, executionData: false, ngaiIdentityTest: false });
    settings = await getDashboardSettings();
    assert.equal(settings.executionTime, true);
    assert.equal(settings.executionData, false, "execution-data visibility saves independently");
    assert.equal(settings.ngaiIdentityTest, false, "admin identity-test menu visibility is persisted");
    await writeFile(file, JSON.stringify({ executionTime: false }));
    assert.equal((await getDashboardSettings()).executionData, false, "disabled legacy visibility stays disabled");
  `], { env: { ...process.env, NGA_DATA_DIR: visibilityTestDir }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} finally {
  await rm(visibilityTestDir, { recursive: true, force: true });
}

assert.equal(hasP1TargetSuite([P1_TARGET_SUITE.toLowerCase()]), true);
assert.equal(hasP1TargetSuite([`${P1_TARGET_SUITE}_extra`]), false);
assert.equal(isP1SnapshotEligible({ cycleId: "ap2", enabledCycleId: "ap2", tabEnabled: true, tabSuites: [P1_TARGET_SUITE], reportSuites: [P1_TARGET_SUITE] }), true);
assert.equal(isP1SnapshotEligible({ cycleId: "b0", enabledCycleId: "ap2", tabEnabled: true, tabSuites: [P1_TARGET_SUITE], reportSuites: [P1_TARGET_SUITE] }), false);
assert.equal(isP1SnapshotEligible({ cycleId: "ap2", enabledCycleId: "ap2", tabEnabled: false, tabSuites: [P1_TARGET_SUITE], reportSuites: [P1_TARGET_SUITE] }), false);
assert.equal(isP1SnapshotEligible({ cycleId: "ap2", enabledCycleId: "ap2", tabEnabled: true, tabSuites: ["other"], reportSuites: [P1_TARGET_SUITE] }), false);
assert.equal(DEFAULT_DASHBOARD_SETTINGS.p1TableCycleId, null, "P1 tag queries are disabled by default");
const p1Rows = [
  { suite: P1_TARGET_SUITE, state: "Passed", raw: { testLineId: "ONE" } },
  { suite: P1_TARGET_SUITE, state: "PendingGatekeepers", raw: { testLineId: "two" } },
  { suite: P1_TARGET_SUITE, state: "PendingRunning", raw: { testLineId: "three" } },
  { suite: P1_TARGET_SUITE, state: "Failed", raw: { testLineId: "duplicate" } },
  { suite: P1_TARGET_SUITE, state: "Passed", raw: { testLineId: "duplicate" } },
];
const p1Lines = [
  { id: "one", domain: "pv_memory", goStatus: "Go" },
  { id: "two", domain: "pv_memory", goStatus: "Blocked" },
  { id: "three", domain: "pv_memory", goStatus: "Go" },
  { id: "missing", domain: "pv_memory", goStatus: "Go" },
  { id: "duplicate", domain: "pv_memory", goStatus: "Go" },
  { id: "one", domain: "pv_memory", goStatus: "Go" },
];
assert.deepEqual(summarizeP1Tests(p1Lines, p1Rows, "tag-time", "status-time").domains, [{ domain: "pv_memory", total: 5, passed: 1, failed: 0, blocked: 1, inProgress: 0, notRun: 1, other: 0, unavailable: 2, configurations: [{ name: "Configuration unavailable", total: 5, passed: 1, failed: 0, blocked: 1, inProgress: 0, notRun: 1, other: 0, unavailable: 2 }] }]);
const p1Configurations = summarizeP1Tests([
  { ...p1Lines[0], configName: "150-Oak_Stream-PD023-604" },
  { ...p1Lines[1], configName: "150-Oak_Stream-PD023-604_WINDOWS" },
  { ...p1Lines[3], configName: "160-Oak_Stream-PD013-223_Windows" },
  { ...p1Lines[2] },
], p1Rows, "tag-time", "status-time").domains[0].configurations;
assert.deepEqual(p1Configurations, [
  { name: "150-Oak_Stream-PD023-604", total: 2, passed: 1, failed: 0, blocked: 1, inProgress: 0, notRun: 0, other: 0, unavailable: 0 },
  { name: "160-Oak_Stream-PD013-223", total: 1, passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 0, other: 0, unavailable: 1 },
  { name: "Configuration unavailable", total: 1, passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 1, other: 0, unavailable: 0 },
]);
assert.throws(() => summarizeP1Tests([...p1Lines, { id: "one", domain: "pv_reset", goStatus: "Go" }], p1Rows, "tag-time", "status-time"), /conflicting/);
assert.equal(summarizeP1Tests([{ id: "two", domain: "pv_memory", goStatus: "" }], p1Rows, "tag-time", "status-time").domains[0].unavailable, 1, "PendingGatekeepers without GoStatus is not guessed");
const p1WithEmptyDomain = summarizeP1Tests(p1Lines, [...p1Rows, { suite: P1_TARGET_SUITE, state: "Passed", domain: "pv_reset", raw: { testLineId: "non-p1" } }], "tag-time", "status-time");
assert.equal(p1WithEmptyDomain.domains.find((domain) => domain.domain === "pv_reset").total, 0, "available domains without P1 tags remain visible as zero");

const p1RefreshTestDir = await mkdtemp(path.join(tmpdir(), "nga-p1-refresh-"));
try {
  execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { createServer } from "node:http";
    let tagCalls = 0, tagCount = 1, failTags = false, largeTags = false, incompleteTags = false;
    const server = createServer((request, response) => {
      const url = new URL(request.url, "http://127.0.0.1");
      response.setHeader("content-type", "application/json");
      if (url.pathname.endsWith("/TestLine")) {
        tagCalls++;
        assert.ok(url.searchParams.get("$filter").includes("LatestTestLineTag/any"));
        assert.ok(url.searchParams.get("$expand").includes("Config($select=ConfigName)"));
        assert.equal(url.searchParams.get("$top"), "1000");
        if (failTags) { response.writeHead(503); response.end("{}"); return; }
        if (largeTags) {
          const skip = Number(url.searchParams.get("$skip") || 0);
          const lines = Array.from({ length: Math.min(1000, 1001 - skip) }, (_, index) => ({ testLineId: "line-" + (skip + index), goStatus: "Go", validationGroup: { testGroupName: "pv_memory" } }));
          response.end(JSON.stringify({ value: lines, "@odata.count": 1001 }));
          return;
        }
        const lines = ["one", "two"].slice(0, tagCount).map((testLineId) => ({ testLineId, goStatus: "Go", validationGroup: { testGroupName: "pv_memory" }, config: { configName: testLineId === "one" ? "Example-PD023-604" : "Example-PD023-604_WINDOWS" } }));
        response.end(JSON.stringify({ value: lines, "@odata.count": incompleteTags ? lines.length + 1 : lines.length }));
        return;
      }
      response.end(JSON.stringify({ value: [
        { testLineId: "one", testRunId: "run-one", state: "Passed", testLine: { testLineName: "one", goStatus: "Go" }, validationGroup: { testGroupName: "pv_memory" } },
        { testLineId: "two", testRunId: "run-two", state: "Failed", testLine: { testLineName: "two", goStatus: "Go" }, validationGroup: { testGroupName: "pv_memory" } },
      ], "@odata.count": 2 }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      process.env.NGAI_API_URL = "http://127.0.0.1:" + server.address().port + "/TestRunComposite";
      process.env.NO_PROXY = "127.0.0.1";
      process.env.NGAI_PROXY_URL = "";
      const { P1_TARGET_SUITE } = await import("./src/lib/p1-tagged.ts");
      const { createCustomExecutionTab, loadCustomExecutionTabSnapshot } = await import("./src/lib/execution-tabs.ts");
      const { DEFAULT_DASHBOARD_SETTINGS, saveDashboardSettings } = await import("./src/lib/dashboard-settings.ts");
      const { refreshNGAiData } = await import("./src/lib/ngai-refresh-service.ts");
      const tab = await createCustomExecutionTab("DMR AP2 VV A0 Execution", [P1_TARGET_SUITE]);
      const options = { persist: true, customTabId: tab.id, markSchedule: false };
      await refreshNGAiData([P1_TARGET_SUITE], options);
      assert.equal(tagCalls, 0, "disabled P1 table must not query tags");
      await saveDashboardSettings({ ...DEFAULT_DASHBOARD_SETTINGS, p1TableCycleId: tab.id });
      const first = await refreshNGAiData([P1_TARGET_SUITE], options);
      assert.equal(first.p1Snapshot.domains[0].total, 1);
      assert.equal(first.p1Snapshot.domains[0].passed, 1);
      const otherTab = await createCustomExecutionTab("Other execution", [P1_TARGET_SUITE]);
      const other = await refreshNGAiData([P1_TARGET_SUITE], { ...options, customTabId: otherTab.id });
      assert.equal(other.p1Snapshot, undefined, "another tab with the same suite must not receive the P1 table");
      assert.equal(tagCalls, 1, "another tab must not issue a P1 tag query");
      tagCount = 2;
      const tagOnly = await refreshNGAiData([P1_TARGET_SUITE], options);
      assert.equal(tagOnly.changed, false, "unchanged run rows do not trigger extra aborted-test refresh");
      assert.equal(tagOnly.p1Snapshot.domains[0].total, 2);
      assert.deepEqual(tagOnly.p1Snapshot.domains[0].configurations, [{ name: "Example-PD023-604", total: 2, passed: 1, failed: 1, blocked: 0, inProgress: 0, notRun: 0, other: 0, unavailable: 0 }]);
      assert.equal((await loadCustomExecutionTabSnapshot(tab.id)).run.p1Snapshot.domains[0].failed, 1, "tag-only changes update the saved snapshot");
      failTags = true;
      const failed = await refreshNGAiData([P1_TARGET_SUITE], options);
      assert.equal(failed.p1Snapshot.stale, true);
      assert.equal(failed.p1Snapshot.domains[0].total, 2, "failed tag lookups retain the previous summary");
      assert.ok(failed.p1Error);
      await saveDashboardSettings({ ...DEFAULT_DASHBOARD_SETTINGS, p1TableCycleId: null });
      await refreshNGAiData([P1_TARGET_SUITE], options);
      assert.equal(tagCalls, 3, "turning off the table stops P1 tag queries");
      const { fetchP1TaggedTestLines } = await import("./src/lib/p1-tagged-nga.ts");
      failTags = false;
      largeTags = true;
      assert.equal((await fetchP1TaggedTestLines()).length, 1001, "P1 tag lookup retrieves all pages");
      assert.equal(tagCalls, 5);
      largeTags = false;
      incompleteTags = true;
      await assert.rejects(fetchP1TaggedTestLines(), /incomplete/, "partial P1 tag responses must not be shown as complete");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  `], { env: { ...process.env, NGA_DATA_DIR: p1RefreshTestDir, NGAI_API_TOKEN: "", NGAI_COOKIE: "" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} finally {
  await rm(p1RefreshTestDir, { recursive: true, force: true });
}

const sessionEntries = new Map([["unrelated", "keep"]]);
const sessionStore = {
  setItem: (key, value) => sessionEntries.set(key, value),
  removeItem: (key) => sessionEntries.delete(key),
};
cacheSessionValue("run", { rows: [1] }, sessionStore);
assert.deepEqual(JSON.parse(sessionEntries.get("run")), { rows: [1] });
assert.doesNotThrow(() => cacheSessionValue("run", { rows: [2] }, {
  ...sessionStore,
  setItem: () => { throw new DOMException("Storage full", "QuotaExceededError"); },
}));
assert.equal(sessionEntries.has("run"), false, "failed writes remove stale results");
assert.equal(sessionEntries.get("unrelated"), "keep");
assert.doesNotThrow(() => cacheSessionValue("run", {}, {
  setItem: () => { throw new Error("Storage blocked"); },
  removeItem: () => { throw new Error("Storage blocked"); },
}));
cacheSessionValue("run", {}, sessionStore);
cacheSessionValue("run", null, sessionStore);
assert.equal(sessionEntries.has("run"), false);

const encryptionKey = Buffer.alloc(32, 7);
const historyRun = (testRunId, testLineId, state, rerunIndex, stationId, stationName, start, end) => ({ testRunId, testLineId, state, rerunIndex, stationId, station: { stationName, config: stationId ? { configName: `Config ${stationId}` } : null, system: stationId ? [{ systemId: stationId, systemName: stationName }] : [] }, testLine: { testLineName: "Test A" }, validationGroup: { testGroupName: "pv_security" }, testStartDateTime: start, testEndDateTime: end });
const historyRuns = [
  { suite: "B0_P1", record: historyRun("run-1", "line-1", "Failed", 0, "station-1", "System A", "2026-11-20T01:00:00Z", "2026-11-20T02:00:00Z") },
  { suite: "B0_P1", record: historyRun("run-2", "line-1", "Passed", 1, "station-2", "System B", "2026-11-20T03:00:00Z", "2026-11-20T03:30:00Z") },
  { suite: "B0_P1", record: historyRun("run-3", "line-1", "Running", 2, "station-1", "System A", "2026-11-20T04:00:00Z", null) },
  { suite: "B0_P1", record: historyRun("pending", "line-1", "PendingRunning", 3, null, null, null, null) },
  { suite: "B0_P2", record: historyRun("run-2", "line-1", "Passed", 1, "station-2", "System B", "2026-11-20T03:00:00Z", "2026-11-20T03:30:00Z") },
  { suite: "B0_P2", record: historyRun("run-4", "line-2", "Failed", 0, null, null, "2026-11-20T05:00:00Z", "2026-11-20T04:00:00Z") },
];
const history = aggregateExecutionData(historyRuns);
assert.equal(history.totalTests, 2);
assert.equal(history.totalAttempts, 4, "distinct started run IDs count all attempts, not pending or duplicate records");
assert.equal(history.domains[0].tests[0].attempts.length, 3, "failed, passed, and running attempts are retained per test line");
assert.equal(history.totalSeconds, 5400, "only valid completed run durations contribute");
assert.equal(history.missingDurations, 2);
assert.equal(history.systems.length, 2, "systems are deduplicated by station ID");
assert.equal(history.unknownStationAttempts, 1);
assert.equal(history.unknownSystemAttempts, 1);
const categorizedHistory = groupDomainExecutionCategories(history.domains[0]);
assert.equal(categorizedHistory.nga.reduce((count, item) => count + item.attempts.length, 0), 3);
assert.equal(categorizedHistory.manualUnverified.reduce((count, item) => count + item.attempts.length, 0), 1);
assert.equal(categorizedHistory.unknown.length, 0);
const mixedTestHistory = aggregateExecutionData([
  historyRuns[0],
  { suite: "B0_P1", record: { ...historyRuns[0].record, testRunId: "manual-run", stationId: null, station: null } },
  { suite: "B0_P1", record: { ...historyRuns[0].record, testRunId: "unmapped-run", stationId: "station-unknown", station: { stationName: "Station unknown", system: [] } } },
]);
const mixedCategories = groupDomainExecutionCategories(mixedTestHistory.domains[0]);
assert.equal(mixedCategories.nga[0].test.id, "line-1");
assert.equal(mixedCategories.manualUnverified[0].test.id, "line-1", "a test with both execution types appears in both categories");
assert.equal(mixedCategories.unknown[0].test.id, "line-1");
assert.deepEqual(mixedCategories.nga[0].attempts.map((attempt) => attempt.runId), ["run-1"]);
assert.deepEqual(mixedCategories.manualUnverified[0].attempts.map((attempt) => attempt.runId), ["manual-run"]);
assert.deepEqual(mixedCategories.unknown[0].attempts.map((attempt) => attempt.runId), ["unmapped-run"]);
assert.equal(categorizeExecutionAttempt(mixedCategories.unknown[0].attempts[0]), "unknown", "a station without a mapped system is not classified as manual");
assert.equal(formatExecutionCategoryCounts(mixedCategories.unknown), "1 test | 1 run");
assert.equal(formatExecutionCategoryCounts([]), "0 tests | 0 runs");
const mixedExport = buildExecutionDataHtml(mixedTestHistory, "B0 Execution", ["B0_P1"]);
assert.ok(mixedExport.includes("Executed on NGA"));
assert.ok(mixedExport.includes("Manually Executed (unverified)"));
assert.ok(mixedExport.includes("System mapping unavailable"));
assert.ok(mixedExport.includes("run-1"));
assert.ok(mixedExport.includes("unmapped-run"));
assert.ok(!mixedExport.includes("manual-run"), "manual section lists names only, without attempt details or time");
assert.match(mixedExport, /<strong>1<\/strong> execution attempt is listed under manual execution; system details are unavailable and individual execution times are not shown\./);
assert.ok(!mixedExport.includes("Total execution days"));
assert.match(mixedExport, /Completed runs contributed <strong>[\d,]+h \d+m \d+s<\/strong> of cumulative execution time\./);
const historyExport = buildExecutionDataHtml({ ...history, plannedConfigurations: { count: 25, missingTestLines: 0 } }, "B0 Execution", ["B0_P1", "B0_P2"]);
assert.match(historyExport, /<strong>Test cycle:<\/strong> B0_P1; B0_P2/);
assert.ok(historyExport.includes("<strong>Test cycle:</strong> B0_P1; B0_P2."));
assert.ok(historyExport.includes("<strong>25</strong> planned configurations"));
assert.ok(historyExport.includes("<strong>4</strong> execution attempts were recorded across <strong>2</strong> test lines"));
assert.match(historyExport, /<strong>25<\/strong> planned configurations/);
assert.match(historyExport, /run-1/);
assert.match(historyExport, /run-2/);
assert.match(historyExport, /System A/);
assert.match(historyExport, /Unavailable/);
assert.ok(!historyExport.includes("planned base"));
assert.equal(executionDataHtmlFilename("../../B0 / test", new Date("2026-11-23T10:20:30.456Z")), "execution-data-B0_test-2026-11-23T10-20-30-456Z.html");
assert.notEqual(
  executionDataHtmlFilename("B0", new Date("2026-11-23T10:20:30.456Z")),
  executionDataHtmlFilename("B0", new Date("2026-11-23T10:20:30.457Z")),
);
const unsafeExport = buildExecutionDataHtml({ ...history, warnings: ['<script>alert("x")</script>'] }, "<img src=x>", ["<suite>"]);
assert.ok(!unsafeExport.includes('<script>alert("x")</script>'));
assert.ok(unsafeExport.includes("&lt;script&gt;"));
assert.ok(unsafeExport.includes("&lt;suite&gt;"));
assert.equal(history.domains[0].tests[0].attempts[0].configName, "Config station-1");
assert.equal(history.domains[0].tests[1].attempts[0].configName, null);
const configGroups = groupExecutionSystemsByConfig(history);
assert.deepEqual(configGroups.map((group) => [group.configName, group.systems.map((system) => system.name)]), [["Config station-1", ["System A"]], ["Config station-2", ["System B"]]], "systems are grouped by configuration and repeated reruns deduplicated");
const configVariants = ["15017256707-Oak_Stream_Platform_1_DMR-PD013-611", "15017256707-Oak_Stream_Platform_1_DMR-PD013-611_MIV", "15017256707-Oak_Stream_Platform_1_DMR-PD013-611_PCT", "15017256707-Oak_Stream_Platform_1_DMR-PD013-611_Windows_security", "Other-PD013-1105_RESET", "Other-PD013-1105_Windows"];
assert.deepEqual(configVariants.map(baseExecutionConfigName), [configVariants[0], configVariants[0], configVariants[0], configVariants[0], "Other-PD013-1105", "Other-PD013-1105"]);
assert.equal(baseExecutionConfigName("Config_with_underscores"), "Config_with_underscores", "unrelated underscores are preserved");
assert.equal(baseExecutionConfigName("Unknown configuration"), "Unknown configuration");
const variantRecords = configVariants.map((configName, index) => ({ suite: "B0_P1", record: { ...historyRuns[index % 2].record, testRunId: `variant-${index}`, station: { ...historyRuns[index % 2].record.station, config: { configName } } } }));
const variantGroups = groupExecutionSystemsByConfig(aggregateExecutionData(variantRecords));
assert.equal(variantGroups.length, 2, "suffix variants merge into the two base configurations");
assert.equal(variantGroups.find((group) => group.configName === configVariants[0]).systems.length, 2, "systems shared across suffixes are counted once");
assert.equal(variantGroups.find((group) => group.configName === "Other-PD013-1105").systems.length, 2);
assert.equal(formatExecutionDays(0), "0.00 days");
assert.equal(formatExecutionDays(86400), "1.00 days");
assert.equal(formatExecutionDays(5400), "0.06 days");
const changedConfigHistory = aggregateExecutionData([{ suite: "B0_P1", record: historyRuns[0].record }, { suite: "B0_P1", record: { ...historyRuns[2].record, station: { ...historyRuns[2].record.station, config: { configName: "Another configuration" } } } }]);
assert.equal(groupExecutionSystemsByConfig(changedConfigHistory).length, 2, "one system can appear in more than one observed configuration");
const legacyHistory = structuredClone(history);
for (const domain of legacyHistory.domains) for (const test of domain.tests) for (const attempt of test.attempts) delete attempt.configName;
assert.equal(groupExecutionSystemsByConfig(legacyHistory)[0].configName, "Unknown configuration", "cached results without config remain usable");
const ambiguousHistory = aggregateExecutionData([{ suite: "B0_P1", record: { ...historyRuns[0].record, station: { stationName: "Station", system: [{ systemId: "one", systemName: "System one" }, { systemId: "two", systemName: "System two" }] } } }]);
assert.equal(ambiguousHistory.systems.length, 0, "ambiguous station mappings are not falsely attributed");
assert.equal(ambiguousHistory.unknownSystemAttempts, 1);
const historyUrl = executionHistoryUrl("B0_P1", 1000);
assert.ok(!/latest/i.test(historyUrl.searchParams.get("$filter")));
assert.match(historyUrl.searchParams.get("$filter"), /TestStartDateTime ne null/);
assert.equal(historyUrl.searchParams.get("$skip"), "1000");
assert.match(historyUrl.searchParams.get("$select"), /TestRunId/);
assert.match(historyUrl.searchParams.get("$expand"), /System\(\$select=SystemId,SystemName\)/);
assert.match(historyUrl.searchParams.get("$expand"), /Config\(\$select=ConfigName\)/);
const plannedUrl = plannedConfigurationsUrl("Test's_suite", 1000);
assert.equal(plannedUrl.pathname.endsWith("/TestLine"), true);
assert.match(plannedUrl.searchParams.get("$filter"), /Test''s_suite/);
assert.match(plannedUrl.searchParams.get("$expand"), /Config\(\$select=ConfigName\)/);
assert.equal(plannedUrl.searchParams.get("$skip"), "1000");
assert.deepEqual(summarizePlannedConfigurations([{ config: { configName: "Example-PD013-611" } }, { Config: { ConfigName: "EXAMPLE-PD013-611_MIV" } }, { config: { configName: "Example-PD013-1105_RESET" } }, { config: null }]), { count: 2, missingTestLines: 1 }, "planned config variants merge while missing mappings remain explicit");
const historyTestDir = await mkdtemp(path.join(tmpdir(), "nga-execution-history-"));
try {
  execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { createServer } from "node:http";
    const queries = [];
    let failPlanned = false;
    const server = createServer((request, response) => {
      const url = new URL(request.url, "http://127.0.0.1");
      queries.push(url);
      const filter = url.searchParams.get("$filter");
      assert.ok(!/latest/i.test(filter));
      const suite = filter.toLowerCase().includes("b0_p1") ? "p1" : "p2";
      const skip = Number(url.searchParams.get("$skip") || 0);
      const count = suite === "p1" ? 1001 : 1;
      const start = skip;
      const end = Math.min(skip + 1000, count);
      if (url.pathname.endsWith("/TestLine")) {
        if (failPlanned) { response.writeHead(503); response.end("Unavailable"); return; }
        const value = Array.from({ length: end - start }, (_, offset) => ({
          testLineId: suite + "-line-" + (start + offset),
          config: suite === "p2" && offset === 0 ? null : { configName: suite === "p1" && (start + offset) % 2 ? "Base-PD013-611_MIV" : "Base-PD013-611" },
        }));
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ value, "@odata.count": count }));
        return;
      }
      const value = Array.from({ length: end - start }, (_, offset) => ({
        testRunId: suite + "-run-" + (start + offset), testLineId: suite + "-line",
        state: (start + offset) % 2 ? "Passed" : "Failed", rerunIndex: start + offset,
        testStartDateTime: "2026-11-20T01:00:00Z", testEndDateTime: "2026-11-20T01:01:00Z",
        stationId: "station-1", station: { stationName: "Station A", config: { configName: "Config A" }, system: [{ systemId: "system-1", systemName: "System A" }] },
        validationGroup: { testGroupName: "pv_security" }, testLine: { testLineName: suite + " test" },
      }));
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ value, "@odata.count": count }));
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      process.env.NGAI_API_URL = "http://127.0.0.1:" + server.address().port + "/TestRunComposite";
      process.env.NGA_DATA_DIR = ${JSON.stringify(historyTestDir)};
      process.env.NO_PROXY = "127.0.0.1";
      process.env.NGAI_PROXY_URL = "";
      const { fetchExecutionHistory, fetchPlannedConfigurations } = await import("./src/lib/execution-data.ts");
      const result = await fetchExecutionHistory(["B0_P1", "B0_P2"]);
      assert.equal(result.totalTests, 2);
      assert.equal(result.totalAttempts, 1002, "all pages and selected suites contribute historical runs");
      assert.equal(result.systems.length, 1, "same station across suites counts once");
      assert.equal(result.domains[0].tests[0].attempts[0].configName, "Config A", "station configuration is preserved per run");
      assert.equal(result.totalSeconds, 60120);
      assert.equal(queries.length, 3);
      assert.equal(queries[1].searchParams.get("$skip"), "1000");
      const planned = await fetchPlannedConfigurations(["B0_P1", "B0_P2"]);
      assert.deepEqual(planned, { count: 1, missingTestLines: 1 }, "planned configs deduplicate across suites and pagination, including unrun test lines");
      assert.equal(queries.length, 6);
      assert.equal(queries[4].searchParams.get("$skip"), "1000");
      const { createSessionToken, AUTH_COOKIE } = await import("./src/lib/auth.ts");
      const { POST } = await import("./src/app/api/execution-data/route.ts");
      const session = await createSessionToken("viewer", "execution-data-test");
      const apiRequest = (body) => new Request("http://localhost/api/execution-data", { method: "POST", headers: { cookie: AUTH_COOKIE + "=" + session, "content-type": "application/json" }, body: JSON.stringify(body) });
      const unauthorized = await POST(new Request("http://localhost/api/execution-data", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cycleId: "b0" }) }));
      assert.equal(unauthorized.status, 401);
      const response = await POST(apiRequest({ cycleId: "b0" }));
      assert.equal(response.status, 200);
      const apiData = await response.json();
      assert.equal(apiData.result.cycleName, "DMR AP1 PV B0 Execution");
      assert.equal(apiData.result.suiteNames.length, 2);
      assert.deepEqual(apiData.result.plannedConfigurations, { count: 1, missingTestLines: 1 });
      failPlanned = true;
      const partialResponse = await POST(apiRequest({ cycleId: "b0" }));
      assert.equal(partialResponse.status, 200, "history remains available when the planned query fails");
      const partialData = await partialResponse.json();
      assert.equal(partialData.result.plannedConfigurations, null);
      assert.equal(partialData.result.totalAttempts, 1002);
      const invalid = await POST(apiRequest({ cycleId: "b0", suiteName: "unconfigured suite" }));
      assert.equal(invalid.status, 400);
    } finally { await new Promise(resolve => server.close(resolve)); }
  `], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} finally {
  await rm(historyTestDir, { recursive: true, force: true });
}
const failureSnapshot = (date, counts, suites = ["suite"]) => ({
  to: getISTDayRange(date).to.toISOString(),
  generatedAt: getISTDayRange(date).to.toISOString(),
  suites,
  domainSummary: Object.entries(counts).map(([domain, failed]) => ({ domain, failed })),
});
const failureProgress = buildFailureProgress(failureSnapshot("2026-11-04", { pv_security: 21, pv_ras: 34 }), [
  { date: "2026-11-02", report: failureSnapshot("2026-11-02", { pv_security: 60, pv_ras: 48 }) },
  { date: "2026-11-03", report: failureSnapshot("2026-11-03", { pv_security: 31, pv_ras: 45, pv_memory: 0 }) },
  { date: "2026-11-04", report: failureSnapshot("2026-11-04", { pv_security: 999 }) },
  { date: "2026-11-03", report: failureSnapshot("2026-11-03", { pv_security: 999 }, ["different-suite"]) },
  { date: "2026-11-05", report: failureSnapshot("2026-11-05", { pv_security: 999 }) },
]);
assert.deepEqual(failureProgress.days.slice(5, 8).map(({ label, total }) => ({ label, total })), [
  { label: "WW45.1", total: 108 }, { label: "WW45.2", total: 76 }, { label: "WW45.3", total: 55 },
]);
assert.deepEqual(failureProgress.rows.find((row) => row.domain === "pv_security").counts, [null, null, null, null, null, 60, 31, 21, null, null]);
assert.deepEqual(failureProgress.rows.find((row) => row.domain === "pv_memory").counts.slice(5, 8), [null, 0, null], "missing domain snapshots differ from a verified zero");
assert.equal(failureProgress.days[0].total, null, "missing daily history is not fabricated as zero");
const firstB2Window = getB2FailureProgressWindow("2026-11-12", "2026-11-12");
assert.deepEqual(firstB2Window, { startDate: "2026-11-12", endDate: "2026-11-20" }, "initial B2 window starts Thursday WW46.4 and ends Friday WW47.5");
const firstB2Progress = buildFailureProgress(failureSnapshot("2026-11-12", {}), [], firstB2Window);
assert.deepEqual(firstB2Progress.days.map((day) => day.label), ["WW46.4", "WW46.5", "WW47.1", "WW47.2", "WW47.3", "WW47.4", "WW47.5"]);
const nextB2Window = getB2FailureProgressWindow("2026-11-12", "2026-11-23");
assert.deepEqual(nextB2Window, { startDate: "2026-11-23", endDate: "2026-12-04" }, "a new full two-week B2 window starts on WW48.1 and ends WW49.5");
const nextB2Progress = buildFailureProgress(failureSnapshot("2026-11-23", {}), [], nextB2Window);
assert.deepEqual(nextB2Progress.days.map((day) => day.label), ["WW48.1", "WW48.2", "WW48.3", "WW48.4", "WW48.5", "WW49.1", "WW49.2", "WW49.3", "WW49.4", "WW49.5"]);
const twoWeekProgress = buildFailureProgress(failureSnapshot("2026-11-09", { pv_ras: 1 }));
assert.deepEqual(twoWeekProgress.days.map((day) => day.label), ["WW45.1", "WW45.2", "WW45.3", "WW45.4", "WW45.5", "WW46.1", "WW46.2", "WW46.3", "WW46.4", "WW46.5"], "comparison contains Monday-Friday for the previous and current work weeks");
assert.equal(twoWeekProgress.days[5].total, 1);
assert.ok(twoWeekProgress.days.slice(6).every((day) => day.total === null), "future weekdays remain blank");
assert.deepEqual(buildFailureProgress(failureSnapshot("2027-01-04", { pv_ras: 1 })).days.map((day) => day.label), ["WW53.1", "WW53.2", "WW53.3", "WW53.4", "WW53.5", "WW01.1", "WW01.2", "WW01.3", "WW01.4", "WW01.5"], "work-week window handles year boundaries");
const archiveReads = [];
const centralDailyArchives = new Map([
  ["2026-11-02", failureSnapshot("2026-11-02", { pv_security: 60, pv_ras: 48 })],
  ["2026-11-03", { ...failureSnapshot("2026-11-03", { pv_security: 31, pv_ras: 45 }), generatedAt: "2026-11-09T12:00:00.000Z" }],
]);
const progressFromArchives = await withFailureProgress(failureSnapshot("2026-11-04", { pv_security: 21, pv_ras: 34 }), async (key) => {
  archiveReads.push(key);
  return centralDailyArchives.get(key) ?? null;
});
assert.deepEqual(archiveReads, ["2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-11-02", "2026-11-03"], "only past weekday archive files are read, never weekends or future days");
assert.deepEqual(progressFromArchives.failureProgress.days.slice(5, 8).map((day) => day.total), [108, 76, 55], "central archive values are used regardless of the archive generation timestamp");
assert.deepEqual(progressFromArchives.failureProgress.rows.find((row) => row.domain === "pv_security").counts.slice(5, 8), [60, 31, 21], "past columns retain their archive's domain counts instead of today's counts");
assert.equal(progressFromArchives.failureProgress.days[0].total, null, "missing local archives remain unavailable instead of using current data");
assert.equal(buildFailureProgress(failureSnapshot("2026-11-04", { pv_security: 21 }), [
  { date: "2026-11-03", report: failureSnapshot("2026-11-02", { pv_security: 31 }) },
]).days[6].total, 31, "archive filename is the authoritative historical day, not report generation or window metadata");
assert.equal(normalizeAdminUsername("new.admin"), "new.admin");
assert.equal(normalizeAdminUsername("root"), null);
assert.equal(normalizeAdminUsername("bad user"), null);
assert.equal(isValidAdminPassword("long-enough-password"), true);
assert.deepEqual(parseEmailAddressList("person1@intel.com, person2@intel.com", "recipient", true), ["person1@intel.com", "person2@intel.com"]);
assert.deepEqual(parseEmailAddressList("person@intel.com", "recipient", true), ["person@intel.com"]);
assert.deepEqual(parseEmailAddressList("same@intel.com, same@intel.com", "recipient", true), ["same@intel.com", "same@intel.com"]);
assert.deepEqual(parseEmailAddressList("", "CC"), []);
assert.deepEqual(parseEmailAddressList("CC@intel.com, cc@intel.com", "CC"), ["CC@intel.com", "cc@intel.com"]);
assert.throws(() => parseEmailAddressList("not-an-email", "recipient", true), /Invalid recipient email/);
assert.equal(canAccessWeeklyReportFeature("viewer", "weeklyReportEmail", { weeklyReportUpdate: false, weeklyReportEmail: false }), false);
assert.equal(canAccessWeeklyReportFeature("viewer", "weeklyReportEmail", { weeklyReportUpdate: false, weeklyReportEmail: true }), true);
assert.equal(canAccessWeeklyReportFeature("admin", "weeklyReportEmail", { weeklyReportUpdate: false, weeklyReportEmail: false }), true);
assert.equal(isValidAdminPassword("abcd"), true);
assert.equal(isValidAdminPassword("abc"), false);
assert.deepEqual(DEFAULT_DASHBOARD_SETTINGS.weeklyReportSections, {
  cpuAllocation: true,
  hsdFailureSummary: true,
  domainWise: true,
  overallFailureBreakdown: true,
  openHsdesIssues: false,
});
assert.deepEqual(DEFAULT_DASHBOARD_SETTINGS.autoDailyReportByCycle, {});
assert.equal(isAutomaticDailyReportEnabled(DEFAULT_DASHBOARD_SETTINGS, "b0"), true, "existing cycles stay enabled until explicitly changed");
assert.equal(isAutomaticDailyReportEnabled({ ...DEFAULT_DASHBOARD_SETTINGS, autoDailyReportByCycle: { b0: false } }, "b0"), false);
assert.deepEqual(normalizeAutoDailyReportByCycle({ b0: false, b2: true, "0123456789abcdef0123456789abcdef": false, invalid: false }), {
  b0: false, b2: true, "0123456789abcdef0123456789abcdef": false,
});
assert.deepEqual(DEFAULT_POOL_NAMES, ["pv_dmr-ap-ap1-b0"]);
assert.deepEqual(selectConfiguredPoolNames(["pool-a", "pool-b"], ["pool-b"]), ["pool-b"]);
assert.deepEqual(selectConfiguredPoolNames(["pool-a", "pool-b"], ["pool-b", "removed-pool"]), ["pool-b"]);
assert.deepEqual(selectConfiguredPoolNames(["pool-a", "pool-b"], []), []);
assert.deepEqual(normalizePoolNames([" pv_dmr-ap-ap1-b0 ", "another_pool"]), ["pv_dmr-ap-ap1-b0", "another_pool"]);
assert.equal(normalizePoolNames([]), null);
assert.equal(normalizePoolNames(["test-pool", "TEST-POOL"]), null);
assert.equal(normalizePoolNames(["invalid'pool"]), null);
assert.equal(poolMembershipFilter(["pv_dmr-ap-ap1-b0", "extra_pool"], "Station/LatestStationPool"),
  "Station/LatestStationPool/any(p: p/Pool/PoolName eq 'pv_dmr-ap-ap1-b0' or p/Pool/PoolName eq 'extra_pool')");
const encryptedToken = encryptNgaiToken("sample-pat", encryptionKey);
assert.notEqual(encryptedToken.ciphertext, "sample-pat");
assert.equal(decryptNgaiToken(encryptedToken, encryptionKey), "sample-pat");
assert.throws(() => decryptNgaiToken(encryptedToken, Buffer.alloc(32, 8)), /Could not decrypt/);
assert.deepEqual(
  normalizeSuiteNames([" Suite One ", "", "suite one", "Suite Two\nSuite Three"]),
  ["Suite One", "Suite Two", "Suite Three"],
);
assert.equal(formatValidationGroupName("pv_power_management"), "Power Management");
assert.equal(formatValidationGroupName("pv_memory"), "Memory");
assert.equal(formatValidationGroupName("pv_serial_io"), "Serial IO");
assert.equal(formatValidationGroupName("pv_ras"), "RAS");
assert.deepEqual(normalizeWeeklyReportSuites([" Suite One ", "Suite Two"]), ["Suite One", "Suite Two"]);
assert.equal(normalizeWeeklyReportSuites(["Suite One", "suite one"]), null, "suite names are unique case-insensitively");
assert.equal(normalizeWeeklyReportSuites([]), null, "at least one report suite is required");
assert.equal(normalizeExecutionSummaryText("  **bold**  "), "**bold**");
const dynamicPlannedSummary = normalizeExecutionSummaryText("- A total of **1856** tests have been added for execution.\n- Other count: 42");
assert.equal(dynamicPlannedSummary, "- A total of **{{plannedCount}}** tests have been added for execution.\n- Other count: 42");
assert.equal(normalizeExecutionSummaryText("A total of 1,856 tests have been added for execution."), "A total of {{plannedCount}} tests have been added for execution.");
assert.equal(normalizeExecutionSummaryText("- 394 tests added for TapeIn."), "- {{tapeInTotalCount}} tests added for TapeIn.");
assert.match(renderExecutionSummaryHtml(dynamicPlannedSummary, executionSummaryValues({ planned: 1856, latestPassed: 0, latestFailed: 0, latestRerunPendingRunning: 0, blockedLines: 0, latestNotRun: 1856, runningBkc: "BKC#50" })), /<strong>1,856<\/strong>/);
assert.match(renderExecutionSummaryHtml(dynamicPlannedSummary, executionSummaryValues({ planned: 1870, latestPassed: 0, latestFailed: 0, latestRerunPendingRunning: 0, blockedLines: 0, latestNotRun: 1870, runningBkc: "BKC#50" })), /<strong>1,870<\/strong>/);
assert.match(renderExecutionSummaryHtml("- **Passed** tests\n- *Failed* tests"), /<ul><li><strong><span style="color:#087a50">Passed<\/span><\/strong> tests<\/li><li><em><span style="color:#bb3846">Failed<\/span><\/em> tests<\/li><\/ul>/);
assert.match(renderExecutionSummaryHtml("- Parent\n  - Child\n    - Grandchild\n- Sibling"), /<ul><li>Parent<ul style="list-style-type:circle"><li>Child<ul style="list-style-type:circle"><li>Grandchild<\/li><\/ul><\/li><\/ul><\/li><li>Sibling<\/li><\/ul>/);
const summaryTextNode = (textContent) => ({ nodeType: 3, textContent });
const summaryElement = (tagName, childNodes = [], color = "") => ({ nodeType: 1, tagName: tagName.toUpperCase(), childNodes, children: childNodes.filter((node) => node.nodeType === 1), textContent: childNodes.map((node) => node.textContent ?? "").join(""), style: { color }, getAttribute: () => null });
const idleParent = () => summaryElement("li", [summaryTextNode("Idle testing completed on 10 systems.")]);
const idleChildren = () => summaryElement("ul", ["Windows", "CentOS"].map((platform) => summaryElement("li", [summaryTextNode(`${platform} - `), summaryElement("strong", [summaryElement("span", [summaryTextNode("5 Passed")], "rgb(0, 160, 80)")])])));
const idleExpected = "- Idle testing completed on 10 systems.\n  - Windows - **{{color:#00a050}}5 Passed{{/color}}**\n  - CentOS - **{{color:#00a050}}5 Passed{{/color}}**";
assert.equal(serializeExecutionSummaryEditor(summaryElement("div", [summaryElement("ul", [idleParent(), idleChildren()])])), idleExpected, "browser-indented sibling lists retain their contents and formatting");
assert.equal(serializeExecutionSummaryEditor(summaryElement("div", [summaryElement("ul", [summaryElement("li", [summaryTextNode("Idle testing completed on 10 systems."), idleChildren()])])])), idleExpected, "nested lists inside their parent list item also round-trip");
assert.match(renderExecutionSummaryHtml(idleExpected), /Windows - <strong><span style="color:#00a050">5 Passed<\/span><\/strong>/, "saved sub-bullet content renders in reports");
const spacedSummaryHtml = renderExecutionSummaryHtml("- First\n\n\n**TapeIn**\n- Second");
assert.equal((spacedSummaryHtml.match(/data-summary-blank="true"/g) ?? []).length, 2, "each empty summary line remains visible");
assert.match(spacedSummaryHtml, /<\/ul><p data-summary-blank="true"[^>]*><br><\/p><p data-summary-blank="true"[^>]*><br><\/p><p><strong>TapeIn<\/strong><\/p>/);
const emailSpacedSummaryHtml = renderExecutionSummaryHtml("- First\n\n**TapeIn**\n- Second\n  - Nested", {}, { spaceAfterBullet: true, emailStyles: true });
assert.equal((emailSpacedSummaryHtml.match(/data-summary-blank="true"/g) ?? []).length, 1, "one blank line remains one email spacer");
assert.match(emailSpacedSummaryHtml, /<\/table><p data-summary-blank="true" style="margin:0;font-size:1px;line-height:20px;mso-line-height-rule:exactly;mso-margin-top-alt:0;mso-margin-bottom-alt:0">&nbsp;<\/p><p style="margin:0;mso-margin-top-alt:0;mso-margin-bottom-alt:0"><strong>TapeIn<\/strong><\/p>/, "email keeps intentional spacing between sections");
assert.match(emailSpacedSummaryHtml, /width="18"[^>]*>&#8226;<\/td>.*?Second.*?width="36"[^>]*>&#9675;<\/td>.*?Nested/, "email bullet levels use compact Outlook-safe marker cells");
const emailHeadingList = renderExecutionSummaryHtml("**TapeIn**\n\n\n- Parent\n  - Child\n    - Grandchild", {}, { emailStyles: true });
assert.equal((emailHeadingList.match(/data-summary-blank="true"/g) ?? []).length, 1, "heading-to-list blank lines collapse to one spacer");
assert.match(emailHeadingList, /<strong>TapeIn<\/strong><\/p><p data-summary-blank="true"[^>]*line-height:6px[^>]*>&nbsp;<\/p><table/, "heading-to-list spacer is compact");
assert.match(emailHeadingList, /width="18"[^>]*>&#8226;<\/td>.*?Parent.*?width="36"[^>]*>&#9675;<\/td>.*?Child.*?width="54"[^>]*>&#9675;<\/td>.*?Grandchild/, "nested email bullets retain their levels and text");
assert.equal((emailHeadingList.match(/<td style="padding:0"><table role="presentation"/g) ?? []).length, 3, "each bullet uses an independent table so Outlook preserves its indentation");
assert.equal((renderExecutionSummaryHtml("First\n\n\nSecond", {}, { emailStyles: true }).match(/data-summary-blank="true"/g) ?? []).length, 2, "multiple blank lines remain distinct in email");
assert.match(renderExecutionSummaryHtml("- Bullet", {}, { spaceAfterBullet: true }), /<li>&nbsp;Bullet<\/li>/, "email bullets include spacing after the marker");
assert.match(renderExecutionSummaryHtml("<img src=x onerror=alert(1)>"), /&lt;img src=x onerror=alert\(1\)&gt;/, "summary formatter escapes HTML input");
const summaryValues = executionSummaryValues({ planned: 100, latestPassed: 42, latestFailed: 25, latestRerunPendingRunning: 5, blockedLines: 3, latestNotRun: 25, latestYetToAttempt: 20, runningBkc: "BKC#WW46" });
assert.equal(summaryValues.attemptedPct, "72%");
const fetchedTapeInSnapshot = await fetchCurrentP1Snapshot(
  async () => [{ id: "p1-line-1", domain: "Accelerators", goStatus: "", configName: "Example" }],
  async (suite) => {
    assert.equal(suite, "Oak_Stream_Platform_1_DMR-Platform_Beta-PAIV-Platform-AP2_A0_VV_Tests_Cycle");
    return { warnings: [], rows: [{ suite, state: "Passed", domain: "Accelerators", configName: "Example", raw: { testLineId: "p1-line-1" } }] };
  },
  new Date("2026-12-08T00:00:00.000Z"),
);
assert.equal(fetchedTapeInSnapshot.domains[0].total, 1, "report-time P1 snapshot uses fetched P1 tags and latest status rows");
assert.equal(fetchedTapeInSnapshot.domains[0].passed, 1);
const tapeInValues = executionSummaryValues({
  planned: 100, latestPassed: 42, latestFailed: 25, latestRerunPendingRunning: 5, blockedLines: 3, latestNotRun: 25, runningBkc: "BKC#WW46",
  p1Snapshot: { suite: "TapeIn", tagCapturedAt: "now", statusCapturedAt: "now", stale: false, domains: [{ domain: "Example", total: 394, passed: 228, failed: 42, blocked: 3, inProgress: 4, notRun: 117, other: 0, unavailable: 0 }] },
});
assert.equal(tapeInValues.tapeInTotalCount, "394");
assert.equal(tapeInValues.tapeInPassedCount, "228");
assert.equal(tapeInValues.tapeInFailedCount, "42");
assert.equal(tapeInValues.tapeInBlockedCount, "3");
assert.equal(tapeInValues.tapeInNotRunCount, "117");
assert.equal(tapeInValues.tapeInPassedPct, "57.9%");
assert.equal(tapeInValues.tapeInFailedPct, "10.7%");
assert.equal(tapeInValues.tapeInBlockedPct, "0.8%");
assert.equal(tapeInValues.tapeInNotRunPct, "29.7%");
assert.equal(tapeInValues.tapeInInProgressPct, "1%");
const tapeInCounts = "- **{{color:#00a050}}{{tapeInPassedCount}} passed{{/color}}**, {{tapeInFailedCount}} failed and {{tapeInBlockedCount}} blocked";
const countsWithPercentages = addTapeInPercentages(tapeInCounts);
assert.equal(countsWithPercentages, "- **{{color:#00a050}}{{tapeInPassedCount}} ({{tapeInPassedPct}}) passed{{/color}}**, {{tapeInFailedCount}} ({{tapeInFailedPct}}) failed and {{tapeInBlockedCount}} ({{tapeInBlockedPct}}) blocked");
assert.equal(addTapeInPercentages(countsWithPercentages), countsWithPercentages, "adding TapeIn percentages is idempotent");
assert.equal(addTapeInPercentages("{{tapeInNotRunCount}} {{tapeInNotRunPct}}"), "{{tapeInNotRunCount}} {{tapeInNotRunPct}}", "existing percentages are not duplicated");
assert.equal(summaryValues.tapeInPassedPct, "N/A", "missing P1 snapshots do not appear as zero percentages");
const emptyTapeInValues = executionSummaryValues({ planned: 100, latestPassed: 0, latestFailed: 0, latestRerunPendingRunning: 0, blockedLines: 0, latestNotRun: 100, runningBkc: "BKC", p1Snapshot: { suite: "TapeIn", tagCapturedAt: "now", statusCapturedAt: "now", stale: false, domains: [] } });
assert.equal(emptyTapeInValues.tapeInPassedPct, "0%", "zero P1 total does not cause division by zero");
const tapeInPercentHtml = renderExecutionSummaryHtml("{{tapeInPassedCount}} ({{tapeInPassedPct}}) passed, {{tapeInFailedPct}} failed, {{tapeInBlockedPct}} blocked", tapeInValues);
assert.match(tapeInPercentHtml, /<span style="color:#087a50">57\.9%<\/span>/, "TapeIn passed percentage is green");
assert.match(tapeInPercentHtml, /<span style="color:#bb3846">10\.7%<\/span>/, "TapeIn failed percentage is red");
assert.match(tapeInPercentHtml, /<span style="color:#aa5420">0\.8%<\/span>/, "TapeIn blocked percentage is amber");
const tapeInStatusHtml = renderExecutionSummaryHtml("{{tapeInPassedCount}} {{tapeInFailedCount}} {{tapeInBlockedCount}} {{tapeInNotRunCount}}", tapeInValues);
assert.match(tapeInStatusHtml, /<span style="color:#087a50">228<\/span>/, "TapeIn passed count uses green");
assert.match(tapeInStatusHtml, /<span style="color:#bb3846">42<\/span>/, "TapeIn failed count uses red");
assert.match(tapeInStatusHtml, /<span style="color:#aa5420">3<\/span>/, "TapeIn blocked count uses amber");
assert.match(tapeInStatusHtml, /<span style="color:#9a6313">117<\/span>/, "TapeIn not-run count uses amber");
assert.match(renderExecutionSummaryHtml("{{color:#123abc}}**{{tapeInPassedCount}}**{{/color}}", tapeInValues), /<span style="color:#123abc"><strong>228<\/strong><\/span>/, "custom color safely wraps formatted dynamic tokens");
const mixedSummary = renderExecutionSummaryHtml("- **{{attemptedPct}}** attempted, **{{color:#00a050}}{{passedPct}} passed{{/color}}**, **{{color:#c00000}}{{failedPct}} failed{{/color}}**.", summaryValues);
assert.match(mixedSummary, /<strong><span style="color:#204e76">72%<\/span><\/strong>/, "tokens outside colored spans resolve and remain bold");
assert.match(mixedSummary, /<strong><span style="color:#00a050">42% passed<\/span><\/strong>/, "bold text around a custom colored span is rendered");
assert.match(mixedSummary, /<strong><span style="color:#c00000">25% failed<\/span><\/strong>/, "multiple custom colored spans render in one line");
assert.doesNotMatch(mixedSummary, /\*\*|\{\{/, "format markers and resolved tokens are not shown in report output");
assert.match(renderExecutionSummaryHtml("<img src=x onerror=alert(1)> {{color:#123abc}}safe{{/color}}"), /&lt;img src=x onerror=alert\(1\)&gt;/, "text outside a colored segment is escaped");
assert.match(renderExecutionSummaryHtml("{{color:#123abc}}outer {{color:#c00000}}inner{{/color}}{{/color}}"), /<span style="color:#123abc">outer <span style="color:#c00000">inner<\/span><\/span>/, "nested custom colors render safely");
assert.match(renderExecutionSummaryHtml("{{color:#123abc}}**{{tapeInPassedCount}}**{{/color}}", tapeInValues, { semanticColors: false }), /<span style="color:#123abc"><strong>228<\/strong><\/span>/, "editor mode preserves explicit text color markup");
assert.doesNotMatch(renderExecutionSummaryHtml("{{tapeInPassedCount}}", tapeInValues, { semanticColors: false }), /color:#087a50/, "editor mode does not inject report-only status colors");
assert.equal(summaryValues.tapeInTotalCount, "N/A", "missing P1 snapshots do not appear as zero counts");
const coloredSummaryHtml = renderExecutionSummaryHtml("{{attemptedPct}} passed {{passedPct}} failed {{failedPct}} blocked {{blockedPct}} on {{bkc}}", summaryValues);
assert.match(coloredSummaryHtml, /<span style="color:#204e76">72%<\/span>/, "attempted percentage uses the report navy");
assert.match(coloredSummaryHtml, /<span style="color:#087a50">passed<\/span>[\s\S]*?<span style="color:#087a50">42%<\/span>/, "passed text and percentage use green");
assert.match(coloredSummaryHtml, /<span style="color:#bb3846">failed<\/span>[\s\S]*?<span style="color:#bb3846">25%<\/span>/, "failed text and percentage use red");
assert.match(coloredSummaryHtml, /<span style="color:#aa5420">blocked<\/span>[\s\S]*?<span style="color:#aa5420">3%<\/span>/, "blocked text and percentage use amber");
assert.match(coloredSummaryHtml, /BKC#WW46/);
assert.match(DEFAULT_EXECUTION_SUMMARY_TEXT, /\{\{attemptedPct\}\}/, "default execution summary uses dynamic values");
assert.deepEqual(normalizeConfigCoverageMappings(DEFAULT_CONFIG_COVERAGE_MAPPINGS), DEFAULT_CONFIG_COVERAGE_MAPPINGS);
assert.equal(normalizeConfigCoverageMappings([{ poolName: "pool", poolAlias: " alias ", suiteName: " Custom_B2_Suite " }])?.[0].suiteName, "Custom_B2_Suite");
assert.equal(normalizeConfigCoverageMappings([{ poolName: "pool", poolAlias: "same", suiteName: "Suite 1" }, { poolName: "other", poolAlias: "SAME", suiteName: "Suite 2" }]), null, "coverage pool aliases must be unique");
const sharedConfig = "oak-stream-platform-dmr-pd013-613";
const uncoveredByPool = aggregateUncoveredConfigs([
  { mapping: DEFAULT_CONFIG_COVERAGE_MAPPINGS[0], lines: [{ config: sharedConfig, domain: "pv_security" }], covered: new Set([sharedConfig]) },
  { mapping: DEFAULT_CONFIG_COVERAGE_MAPPINGS[2], lines: [{ config: sharedConfig, domain: "pv_security" }], covered: new Set() },
]);
const p1Uncovered = aggregateUncoveredConfigs([
  { mapping: DEFAULT_CONFIG_COVERAGE_MAPPINGS[0], lines: [{ id: "P1-1", config: "config-a", domain: "pv_security", p1: true }, { id: "P2-1", config: "config-a", domain: "pv_security", p1: false }, { id: "P1-2", config: "config-covered", domain: "pv_memory", p1: true }], covered: new Set(["config-covered"]) },
  { mapping: DEFAULT_CONFIG_COVERAGE_MAPPINGS[1], lines: [{ id: "p1-1", config: "config-a", domain: "pv_security", p1: true }, { id: "P1-3", config: "config-a", domain: "pv_memory", p1: true }, { id: "P2-2", config: "config-b", domain: "pv_memory", p1: false }], covered: new Set() },
]);
assert.equal(p1Uncovered.find((entry) => entry.config === "config-a")?.p1TestLines, 2, "P1 test lines are counted once across mappings");
assert.equal(p1Uncovered.find((entry) => entry.config === "config-b")?.p1TestLines, 0, "non-P1 test lines do not count as P1");
assert.ok(!p1Uncovered.some((entry) => entry.config === "config-covered"), "P1 lines with an assigned system stay excluded");
const p1WithCoverage = aggregateP1Configs([
  { mapping: DEFAULT_CONFIG_COVERAGE_MAPPINGS[0], lines: [{ id: "P1-1", config: "config-mixed", domain: "pv_security", p1: true }, { id: "P1-4", config: "config-mixed", domain: "pv_memory", p1: true }, { id: "P2-4", config: "config-mixed", domain: "pv_reset", p1: false }, { id: "P1-2", config: "config-covered", domain: "pv_memory", p1: true }], covered: new Set(["config-mixed", "config-covered"]) },
  { mapping: DEFAULT_CONFIG_COVERAGE_MAPPINGS[1], lines: [{ id: "p1-1", config: "config-mixed", domain: "pv_security", p1: true }, { id: "P1-3", config: "config-uncovered", domain: "pv_memory", p1: true }, { id: "P2-1", config: "config-non-p1", domain: "pv_memory", p1: false }], covered: new Set() },
]);
assert.deepEqual(p1WithCoverage.find((entry) => entry.config === "config-mixed")?.assignedPools, [DEFAULT_CONFIG_COVERAGE_MAPPINGS[0].poolName]);
assert.deepEqual(p1WithCoverage.find((entry) => entry.config === "config-mixed")?.unassignedPools, [DEFAULT_CONFIG_COVERAGE_MAPPINGS[1].poolName]);
assert.equal(p1WithCoverage.find((entry) => entry.config === "config-mixed")?.p1TestLines, 2, "P1 test lines shared across assigned and unassigned mappings are deduplicated");
assert.deepEqual(p1WithCoverage.find((entry) => entry.config === "config-mixed")?.domains, [{ domain: "pv_memory", testLines: 1 }, { domain: "pv_security", testLines: 1 }], "P1 domain counts exclude non-P1 tests and deduplicate IDs across mappings");
assert.ok(p1WithCoverage.some((entry) => entry.config === "config-covered" && entry.assignedPools.length === 1), "P1 configurations with a system are included");
assert.ok(p1WithCoverage.some((entry) => entry.config === "config-uncovered" && entry.unassignedPools.length === 1), "P1 configurations without a system remain included");
assert.ok(!p1WithCoverage.some((entry) => entry.config === "config-non-p1"), "configurations without P1 tests are excluded from P1 view");
const coverageP1TestDir = await mkdtemp(path.join(tmpdir(), "nga-coverage-p1-"));
try {
  execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { createServer } from "node:http";
    let tagQueries = 0, incomplete = false, rejectSystemExpansion = false;
    const server = createServer((request, response) => {
      const url = new URL(request.url, "http://127.0.0.1");
      response.setHeader("content-type", "application/json");
      if (url.pathname.endsWith("/Station")) {
        const includesSystems = url.searchParams.get("$expand").includes("System($select=SystemId,SystemName)");
        if (rejectSystemExpansion && includesSystems) { response.writeHead(400); response.end("{}"); return; }
        response.end(JSON.stringify({ value: [
          { config: { configName: "Covered-PD013-002" }, stationRevisionNumber: 2, stationRevisionSecondaryConfig: [{ stationRevisionNumber: 2, config: { configName: "Secondary-PD013-004" } }], ...(includesSystems ? { system: [{ systemId: "system-1", systemName: "System 1" }] } : {}) },
          { config: { configName: "NoSystem-PD013-005" }, ...(includesSystems ? { system: [] } : {}) },
          { config: { configName: "Unknown-PD013-006" } },
        ] }));
      } else if (url.pathname.endsWith("/TestLine")) {
        const filter = url.searchParams.get("$filter") || "";
        assert.ok(filter.includes("TestSuite/TestSuiteName eq 'ExampleSuite'"));
        assert.equal(url.searchParams.get("$count"), "true");
        if (filter.includes("LatestTestLineTag/any(tag: tag/Tag eq 'P1')")) {
          tagQueries++;
          response.end(JSON.stringify({ value: [{ testLineId: "p1-a" }, { testLineId: "p1-covered" }, { testLineId: "p1-secondary" }, { testLineId: "p1-empty" }, { testLineId: "p1-unknown" }], "@odata.count": incomplete ? 6 : 5 }));
        } else {
          response.end(JSON.stringify({ value: [
            { testLineId: "p1-a", config: { configName: "Example-PD013-001_WINDOWS" }, validationGroup: { testGroupName: "pv_memory" } },
            { testLineId: "p2-a", config: { configName: "Example-PD013-001" }, validationGroup: { testGroupName: "pv_security" } },
            { testLineId: "p1-covered", config: { configName: "Covered-PD013-002" }, validationGroup: { testGroupName: "pv_security" } },
            { testLineId: "p1-secondary", config: { configName: "Secondary-PD013-004" }, validationGroup: { testGroupName: "pv_memory" } },
            { testLineId: "p1-empty", config: { configName: "NoSystem-PD013-005" }, validationGroup: { testGroupName: "pv_memory" } },
            { testLineId: "p1-unknown", config: { configName: "Unknown-PD013-006" }, validationGroup: { testGroupName: "pv_memory" } },
          ], "@odata.count": 6 }));
        }
      } else { response.writeHead(404); response.end("{}"); }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      process.env.NGAI_API_URL = "http://127.0.0.1:" + server.address().port + "/TestRunComposite";
      process.env.NO_PROXY = "127.0.0.1";
      process.env.NGAI_PROXY_URL = "";
      const { savePoolSystemSettings } = await import("./src/lib/pool-system-settings.ts");
      const { saveConfigCoverageSettings } = await import("./src/lib/config-coverage-settings.ts");
      const { fetchUncoveredConfigs } = await import("./src/lib/pool-systems.ts");
      await savePoolSystemSettings(["example-pool"]);
      await saveConfigCoverageSettings([{ poolName: "example-pool", poolAlias: "example", suiteName: "ExampleSuite" }]);
      const result = await fetchUncoveredConfigs(["example-pool"]);
      assert.equal(tagQueries, 1);
      assert.deepEqual(result.configs.map(({ config, testLines, p1TestLines }) => ({ config, testLines, p1TestLines })), [{ config: "Example-PD013-001", testLines: 2, p1TestLines: 1 }]);
      assert.deepEqual(result.p1Configs.map(({ config, p1TestLines, assignedPools }) => ({ config, p1TestLines, assignedPools })), [
        { config: "Example-PD013-001", p1TestLines: 1, assignedPools: [] },
        { config: "Covered-PD013-002", p1TestLines: 1, assignedPools: ["example-pool"] },
        { config: "NoSystem-PD013-005", p1TestLines: 1, assignedPools: [] },
        { config: "Secondary-PD013-004", p1TestLines: 1, assignedPools: ["example-pool"] },
        { config: "Unknown-PD013-006", p1TestLines: 1, assignedPools: [] },
      ]);
      assert.deepEqual(result.p1Configs.find((entry) => entry.config === "Covered-PD013-002").systemNames, ["System 1"]);
      assert.deepEqual(result.p1Configs.find((entry) => entry.config === "Example-PD013-001").domains, [{ domain: "pv_memory", testLines: 1 }], "P1 domains exclude domains with only non-P1 tests");
      assert.equal(result.configs.find((entry) => entry.config === "Example-PD013-001").domains.length, 2, "uncovered view preserves all test domains");
      assert.deepEqual(result.p1Configs.find((entry) => entry.config === "Secondary-PD013-004").systemNames, ["System 1"], "current secondary configurations inherit the station system");
      assert.deepEqual(result.p1Configs.find((entry) => entry.config === "NoSystem-PD013-005").unassignedPools, ["example-pool"]);
      assert.deepEqual(result.p1Configs.find((entry) => entry.config === "Unknown-PD013-006").unknownPools, ["example-pool"]);
      rejectSystemExpansion = true;
      const fallbackResult = await fetchUncoveredConfigs(["example-pool"]);
      assert.deepEqual(fallbackResult.configs, result.configs, "unsupported system expansion does not change uncovered configuration results");
      assert.deepEqual(fallbackResult.p1Configs.find((entry) => entry.config === "Covered-PD013-002").unknownPools, ["example-pool"], "unsupported system expansion reports unknown instead of guessing");
      rejectSystemExpansion = false;
      incomplete = true;
      await assert.rejects(fetchUncoveredConfigs(["example-pool"]), /incomplete data/);
    } finally { await new Promise((resolve) => server.close(resolve)); }
  `], { env: { ...process.env, NGA_DATA_DIR: coverageP1TestDir, NGAI_API_TOKEN: "", NGAI_COOKIE: "" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} finally {
  await rm(coverageP1TestDir, { recursive: true, force: true });
}
assert.equal(uncoveredByPool.length, 1, "coverage in B0 must not hide an uncovered config from B2");
assert.equal(uncoveredByPool[0].mappingCounts[DEFAULT_CONFIG_COVERAGE_MAPPINGS[0].poolAlias], 0);
assert.equal(uncoveredByPool[0].mappingCounts[DEFAULT_CONFIG_COVERAGE_MAPPINGS[2].poolAlias], 1);
const legacyB2Suite = "Oak_Stream_Platform_1_DMR-Platform_PC-PAIV-Platform-AP1_B2_Tests_Cycle";
assert.equal(isSuiteSelectedForProfile(legacyB2Suite, [B2_SUITES.P2], "b2"), true, "legacy aggregate B2 aborts belong to the selected B2 profile");
assert.equal(isSuiteSelectedForProfile(legacyB2Suite, [B0_SUITES.P2], "b0"), false, "legacy aggregate B2 aborts must not appear in B0");
assert.equal(isSuiteSelectedForProfile(B2_SUITES.P2, [B2_SUITES.P2], "b2"), true, "exact suite selection remains supported");
assert.equal(isExecutionTabId("0123456789abcdef0123456789abcdef"), true);
assert.equal(isExecutionTabId("../latest"), false);
assert.deepEqual(normalizeExecutionMenuOrder(["b2", "unknown", "b2"], ["0123456789abcdef0123456789abcdef"]), ["b2", "b0", "0123456789abcdef0123456789abcdef"]);
assert.equal(isValidExecutionMenuOrder(["b2", "b0", "0123456789abcdef0123456789abcdef"], ["0123456789abcdef0123456789abcdef"]), true);
assert.equal(isValidExecutionMenuOrder(["b2", "b0"], ["0123456789abcdef0123456789abcdef"]), false);
assert.equal(normalizeExecutionTabName("  Platform   Alpha "), "Platform Alpha");
assert.equal(normalizeExecutionTabName("<script>"), null);
assert.deepEqual(normalizeExecutionTabSuites("Suite Alpha\nSuite Beta"), ["Suite Alpha", "Suite Beta"]);
assert.equal(normalizeExecutionTabSuites(""), null);
assert.deepEqual(mergeRefreshSuites({ b0: [B0_SUITES.P1], b2: [B2_SUITES.P1] }, [B0_SUITES.P2]), {
  b0: [B0_SUITES.P2], b2: [B2_SUITES.P1],
}, "saving B0 refresh suites preserves the previously saved B2 suites");
assert.deepEqual(normalizeAutoRefreshByCycle({ b0: false, b2: true, "0123456789abcdef0123456789abcdef": false, invalid: false, b1: "off" }), {
  b0: false, b2: true, "0123456789abcdef0123456789abcdef": false,
});
assert.equal(isCycleAutoRefreshEnabled({ autoRefreshByCycle: {} }, "b0"), true, "old settings keep automatic refresh enabled by default");
assert.equal(isCycleAutoRefreshEnabled({ autoRefreshByCycle: { b0: false } }, "b0"), false);
assert.deepEqual(getAutoRefreshSuites({ intervalSeconds: 600, suitesByProfile: { b0: [B0_SUITES.P1], b2: [B2_SUITES.P1] }, autoRefreshByCycle: { b0: false } }), [B2_SUITES.P1]);
assert.equal(validateRefreshInterval(7200), 7200, "two-hour refresh intervals are accepted");
assert.deepEqual(validateRefreshIntervals({ b0: 7200, b2: 600 }), { b0: 7200, b2: 600 });
assert.deepEqual(validateRefreshIntervals({ b0: 0, b2: 600 }), { b0: 0, b2: 600 }, "zero disables only that cycle interval");
assert.equal(validateRefreshIntervals({ b0: 7200, b2: 5 }), null, "invalid per-cycle intervals are rejected");
const cycleSchedules = { intervalSeconds: 600, intervalByCycle: { b0: 7200, b2: 600 }, suitesByProfile: { b0: [B0_SUITES.P1], b2: [B2_SUITES.P1] }, autoRefreshByCycle: {} };
const cycleRefreshStatus = { nextRefreshAt: 6000, nextRefreshAtByCycle: { b0: 72000, b2: 6000 } };
assert.deepEqual(getCycleRefreshSchedule(cycleSchedules, cycleRefreshStatus, "b0"), { intervalSeconds: 7200, nextRefreshAt: 72000 });
assert.deepEqual(getCycleRefreshSchedule(cycleSchedules, cycleRefreshStatus, "b2"), { intervalSeconds: 600, nextRefreshAt: 6000 });
assert.deepEqual(getCycleRefreshSchedule(cycleSchedules, cycleRefreshStatus, "0123456789abcdef0123456789abcdef"), { intervalSeconds: 600, nextRefreshAt: 6000 }, "new cycles fall back to the default interval until configured");
assert.deepEqual(getCycleRefreshSchedule({ ...cycleSchedules, intervalByCycle: { b0: 0 } }, cycleRefreshStatus, "b0"), { intervalSeconds: 0, nextRefreshAt: null });
assert.deepEqual(getCycleRefreshSchedule({ ...cycleSchedules, autoRefreshByCycle: { b0: false } }, cycleRefreshStatus, "b0"), { intervalSeconds: 0, nextRefreshAt: null });
assert.equal(isOvernightRefreshPause(Date.parse("2026-12-04T17:29:59.999Z")), false, "22:59:59 IST is outside the pause");
assert.equal(isOvernightRefreshPause(Date.parse("2026-12-04T17:30:00Z")), true, "23:00 IST starts the pause");
assert.equal(isOvernightRefreshPause(Date.parse("2026-12-05T01:29:59.999Z")), true, "06:59:59 IST is paused");
assert.equal(isOvernightRefreshPause(Date.parse("2026-12-05T01:30:00Z")), false, "07:00 IST ends the pause");
const overnightNow = Date.parse("2026-12-04T18:00:00Z");
const overnightSettings = { ...cycleSchedules, pauseOvernight: true };
assert.equal(getCycleRefreshSchedule(overnightSettings, cycleRefreshStatus, "b0", overnightNow).nextRefreshAt, Date.parse("2026-12-05T01:30:00Z"), "overdue refresh resumes at 07:00 IST");
assert.equal(getCycleRefreshSchedule({ ...overnightSettings, pauseOvernight: false }, cycleRefreshStatus, "b0", overnightNow).nextRefreshAt, 72000, "disabling the pause preserves the scheduled deadline");
assert.equal(getCycleRefreshSchedule(overnightSettings, { ...cycleRefreshStatus, nextRefreshAtByCycle: { b0: Date.parse("2026-12-05T03:00:00Z") } }, "b0", overnightNow).nextRefreshAt, Date.parse("2026-12-05T03:00:00Z"), "later deadlines are not moved earlier");
let schedulerSettings = { ...overnightSettings, suitesByProfile: { b0: [B0_SUITES.P1], b2: [] } };
const scheduledCalls = [];
const schedulerDependencies = {
  getRefreshSettings: async () => schedulerSettings,
  getRefreshStatus: async () => cycleRefreshStatus,
  listCustomExecutionTabs: async () => [],
  refreshNGAiData: async (_suites, options) => { scheduledCalls.push(options.cycleId); return { rows: [] }; },
  markRefreshCycleCompleted: async () => cycleRefreshStatus,
};
await runServerNGAiRefreshCheck(overnightNow, schedulerDependencies);
assert.deepEqual(scheduledCalls, [], "overnight pause prevents scheduled NGAi queries");
schedulerSettings = { ...schedulerSettings, pauseOvernight: false };
await runServerNGAiRefreshCheck(overnightNow, schedulerDependencies);
assert.deepEqual(scheduledCalls, ["b0"], "disabling the pause allows scheduled refresh overnight");
schedulerSettings = { ...schedulerSettings, pauseOvernight: true };
await runServerNGAiRefreshCheck(Date.parse("2026-12-05T01:30:00Z"), schedulerDependencies);
assert.deepEqual(scheduledCalls, ["b0", "b0"], "scheduled refresh resumes at 07:00 IST");
const overnightSettingsDir = await mkdtemp(path.join(tmpdir(), "nga-overnight-refresh-"));
try {
  execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { getRefreshSettings, saveRefreshSettings } from "./src/lib/refresh-settings.ts";
    assert.equal((await getRefreshSettings()).pauseOvernight, true);
    await saveRefreshSettings({ intervalSeconds: 600, intervalByCycle: { b0: 7200 }, pauseOvernight: false });
    const saved = await getRefreshSettings();
    assert.equal(saved.pauseOvernight, false);
    assert.equal(saved.intervalSeconds, 600);
    assert.equal(saved.intervalByCycle.b0, 7200);
    await saveRefreshSettings({ intervalSeconds: 600 });
    assert.equal((await getRefreshSettings()).pauseOvernight, false, "older clients preserve the toggle");
  `], { env: { ...process.env, NGA_DATA_DIR: overnightSettingsDir }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} finally {
  await rm(overnightSettingsDir, { recursive: true, force: true });
}
const reportCycles = buildWeeklyReportCycles(
  { b0: [B0_SUITES.P1], b2: [B2_SUITES.P2] },
  [B0_SUITES.P1],
  [
    { id: "0123456789abcdef0123456789abcdef", name: "AP2 VV A0", suiteNames: ["AP2 Suite"], createdAt: "2026-11-16T00:00:00Z", enabled: true },
    { id: "fedcba9876543210fedcba9876543210", name: "Disabled", suiteNames: ["Disabled Suite"], createdAt: "2026-11-16T00:00:00Z", enabled: false },
  ],
  ["b2", "0123456789abcdef0123456789abcdef", "b0"],
);
assert.deepEqual(reportCycles.map(({ id }) => id), ["b2", "0123456789abcdef0123456789abcdef", "b0"]);
assert.deepEqual(reportCycles[0].suiteNames, [B2_SUITES.P2]);
assert.deepEqual(reportCycles[1].suiteNames, ["AP2 Suite"]);
const multiSuiteFilename = buildReportFilename("Suite_One\nSuite_Two");
assert.ok(!/[\r\n\t]/.test(multiSuiteFilename), "report filename must not contain control characters");
assert.ok(multiSuiteFilename.startsWith("Suite_One_Suite_Two_"));

assert.equal(
  scoped('[data-nga-row="1"] ', 'select, [role="combobox"]'),
  '[data-nga-row="1"] select, [data-nga-row="1"] [role="combobox"]',
  "scoped() must prefix every branch",
);
assert.equal(scoped("", "select, input"), "select, input");

// Dropdown option picking: "Name" must never resolve to the "GoalName" listed first.
assert.equal(chooseExactIndex(["GoalName", "Name", "NameSpace"], "Name"), 1);
assert.equal(chooseExactIndex(["GoalName", "NameSpace"], "Name"), -1);
assert.equal(chooseExactIndex(["  Name \n", "GoalName"], "Name"), 0);
assert.equal(chooseExactIndex(["Not Equal", "Equal"], "Equal"), 1);
assert.equal(chooseExactIndex(["TestCase", "TestLine"], "TestLine"), 1);
assert.equal(chooseExactIndex([], "Name"), -1);

// Filter verification: "GoalName" must never satisfy an expected "Name".
const expected = {
  entity: "TestLine",
  field: "Name",
  operator: "Equal",
  value: "Oak_Stream_Platform_1_DMR",
};

assert.deepEqual(
  checkCondition(expected, {
    controls: ["TestLine", "Name", "Equal"],
    inputs: ["Oak_Stream_Platform_1_DMR"],
  }),
  [],
  "exact row must pass",
);

const goalName = checkCondition(expected, {
  controls: ["TestLine", "GoalName", "Equal"],
  inputs: ["Oak_Stream_Platform_1_DMR"],
});
assert.equal(goalName.length, 1, "GoalName must be rejected");
assert.match(goalName[0], /field box should be "Name" but shows "GoalName"/);

assert.equal(
  checkCondition(expected, {
    controls: ["TestLine", "Name arrow_drop_down", "Equal"],
    inputs: ["Oak_Stream_Platform_1_DMR"],
  }).length,
  0,
  "dropdown chrome must be ignored",
);

assert.equal(
  checkCondition(expected, { controls: ["TestLine", "Name", "Equal"], inputs: [] }).length,
  1,
  "missing value must be reported",
);
assert.equal(
  checkCondition(expected, { controls: [], inputs: [] }).length,
  4,
  "empty row must report every box",
);

assert.ok(matchesExactly("Name", "Name"));
assert.ok(!matchesExactly("GoalName", "Name"));
assert.ok(!matchesExactly("", "Name"));
assert.ok(matchesExactly("Not Equal", "Not Equal"));
assert.ok(!matchesExactly("Not Equal", "Equal"), "substring operators must not match");


const cases = [
  ["Passed", "Passed"],
  ["PASS", "Passed"],
  ["Failed", "Failed"],
  ["Test Failed", "Failed"],
  ["Infra Error", "Blocked"],
  ["Aborted", "Blocked"],
  ["Skipped", "Blocked"],
  ["InProgress", "In Progress"],
  ["In Progress", "In Progress"],
  ["PendingRunning", "Not Run"],
  ["PendingGatekeepers", "Not Run"],
  ["In Queue", "Not Run"],
  ["Not Run", "Not Run"],
  ["", "Not Run"],
  ["N/A", "Not Run"],
  ["Weird Thing", "Other"],
];
for (const [input, expected] of cases) {
  assert.equal(bucketOf(input), expected, `bucketOf("${input}")`);
}
assert.equal(bucketOf("PendingGatekeepers", "Blocked"), "Blocked");
assert.equal(bucketOf("PendingGatekeeper", "Blocked"), "Blocked");
assert.equal(bucketOf("PendingGatekeepers", "Go"), "Not Run");
assert.equal(bucketOf("PendingGatekeeper", "Go"), "Not Run");
assert.equal(bucketOf("PendingGatekeepers", "blocked"), "Blocked");

const payload = {
  data: {
    total: 3,
    items: [
      { Name: "test_a", "Testline Name": "TL1", "Last Rerun State": "Passed" },
      { Name: "test_b", "Testline Name": "TL1", "Last Rerun State": "Failed" },
      { Name: "test_c", "Testline Name": "TL1", "Last Rerun State": "Not Run" },
    ],
  },
};

const records = harvestRecords(payload);
assert.equal(records.length, 3, "harvestRecords count");
assert.equal(findReportedTotal(payload), 3, "reported total");

const toRow = makeRowFactory("Last Rerun State");
const rows = records.map(toRow);
assert.equal(rows[0].name, "test_a");
assert.equal(rows[0].testline, "TL1");
assert.equal(rows[1].bucket, "Failed");
assert.equal(
  toRow({ Name: "gatekeeper_blocked", "Last Rerun State": "PendingGatekeepers", "Go Status": "Blocked" }, 3).bucket,
  "Blocked",
);
assert.equal(
  toRow({ Name: "gatekeeper_go", "Last Rerun State": "PendingGatekeepers", "Go Status": "Go" }, 4).bucket,
  "Not Run",
);

const s = summarize(rows);
assert.equal(s.tests, 3);
assert.equal(s.passed, 1);
assert.equal(s.failed, 1);
assert.equal(s.notRun, 1);
assert.equal(s.executed, 2);
assert.equal(s.progressPct, 66.7);
assert.equal(s.passRatePct, 33.3);
assert.equal(s.byTestline[0].testline, "TL1");
assert.equal(s.failures.length, 1);
const domainSortRows = [
  ...Array.from({ length: 5 }, (_, index) => ({
    ...rows[0], id: `security-${index}`, domain: "pv_security",
    bucket: index === 0 ? "Failed" : "Passed", state: index === 0 ? "Failed" : "Passed",
  })),
  ...Array.from({ length: 2 }, (_, index) => ({
    ...rows[0], id: `memory-${index}`, domain: "pv_memory", bucket: "Failed", state: "Failed",
  })),
  { ...rows[0], id: "ras-0", domain: "pv_ras", bucket: "Failed", state: "Failed" },
];
const domainFailureSummary = summarize(domainSortRows);
assert.deepEqual(domainFailureSummary.byDomain.map((domain) => domain.domain), ["pv_memory", "pv_ras", "pv_security"]);
const configurationSummary = summarize([
  { ...rows[0], id: "cfg-a-pass", domain: "pv_security", configName: "Config A", bucket: "Passed" },
  { ...rows[1], id: "cfg-a-fail", domain: "pv_security", configName: "Config A", bucket: "Failed" },
  { ...rows[2], id: "cfg-b-not-run", domain: "pv_security", configName: "Config B", bucket: "Not Run" },
  { ...rows[2], id: "cfg-b-blocked", domain: "pv_security", configName: "Config B", bucket: "Blocked" },
]);
assert.deepEqual(configurationSummary.byDomain[0].configurations, [
  { name: "Config A", tests: 2, passed: 1, failed: 1, blocked: 0, inProgress: 0, notRun: 0 },
  { name: "Config B", tests: 2, passed: 0, failed: 0, blocked: 1, inProgress: 0, notRun: 1 },
]);
const configurationVariants = summarize([
  { ...rows[0], id: "base", domain: "pv_reset", configName: "15017257063-Oak_Stream_Platform_1_DMR-PD023-604", bucket: "Failed" },
  { ...rows[0], id: "windows", domain: "pv_reset", configName: "15017257063-Oak_Stream_Platform_1_DMR-PD023-604_WINDOWS", bucket: "Not Run" },
  { ...rows[0], id: "variant", domain: "pv_reset", configName: "15017257063-Oak_Stream_Platform_1_DMR-PD023-604_LINUX_EXTRA", bucket: "Passed" },
  { ...rows[0], id: "other-config", domain: "pv_reset", configName: "16027608669-Oak_Stream_Platform_1_DMR-PD013-223_Windows", bucket: "Blocked" },
  { ...rows[0], id: "other-domain", domain: "pv_memory", configName: "15017257063-Oak_Stream_Platform_1_DMR-PD023-604_WINDOWS", bucket: "In Progress" },
]);
assert.deepEqual(configurationVariants.byDomain.find((domain) => domain.domain === "pv_reset").configurations, [
  { name: "15017257063-Oak_Stream_Platform_1_DMR-PD023-604", tests: 3, passed: 1, failed: 1, blocked: 0, inProgress: 0, notRun: 1 },
  { name: "16027608669-Oak_Stream_Platform_1_DMR-PD013-223", tests: 1, passed: 0, failed: 0, blocked: 1, inProgress: 0, notRun: 0 },
]);
assert.deepEqual(configurationVariants.byDomain.find((domain) => domain.domain === "pv_memory").configurations, [
  { name: "15017257063-Oak_Stream_Platform_1_DMR-PD023-604", tests: 1, passed: 0, failed: 0, blocked: 0, inProgress: 1, notRun: 0 },
]);
const normalizedConfigRun = normalizeRunRecord({
  testRunId: "config-run",
  state: "Failed",
  testLine: { TestLineName: "Example Testline", Config: { ConfigName: "Example Config" } },
  validationGroup: { TestGroupName: "pv_security" },
}, 0);
assert.equal(normalizedConfigRun.configName, "Example Config", "NGAi TestLine Config names are retained for domain breakdowns");
const updatedDomainFailureSummary = summarize(domainSortRows.map((row) => row.domain === "pv_security"
  ? { ...row, bucket: "Failed", state: "Failed" }
  : row));
assert.equal(updatedDomainFailureSummary.byDomain[0].domain, "pv_security", "domain order follows the current failure counts");
const attemptedSummary = summarize([
  { ...rows[0], bucket: "Passed", state: "Passed", rerunIndex: 0 },
  { ...rows[1], bucket: "Failed", state: "Failed", rerunIndex: 0 },
  { ...rows[2], bucket: "Not Run", state: "PendingRunning", rerunIndex: 0 },
  { ...rows[2], id: "rerun-pending", bucket: "Not Run", state: "PendingRunning", rerunIndex: 2 },
]);
assert.equal(attemptedSummary.executionAttempted, 3, "attempted includes pass + fail + PendingRunning reruns with index > 0");
assert.equal(summarize([
  { ...rows[0], bucket: "Passed", state: "Passed", rerunIndex: 0 },
  { ...rows[2], id: "gk-first", bucket: "Not Run", state: "PendingGatekeepers", rerunIndex: 0 },
  { ...rows[2], id: "gk-rerun", bucket: "Not Run", state: "PendingGatekeepers", rerunIndex: 1 },
]).executionAttempted, 2, "attempted includes PendingGatekeepers reruns with index > 0");
assert.equal(summarize([
  { ...rows[0], bucket: "Passed", state: "Passed", rerunIndex: 0 },
  { ...rows[2], id: "gk-blocked", bucket: "Blocked", state: "PendingGatekeepers", rerunIndex: 1 },
]).executionAttempted, 1, "blocked PendingGatekeepers reruns are excluded from execution attempted");
const attemptedParityReport = summarizeWeeklyReport(
  ["suite"],
  new Date("2026-10-01T00:00:00Z"),
  new Date("2026-10-08T00:00:00Z"),
  [],
  [
    { state: "Passed", rerunIndex: 0 },
    { state: "Failed", rerunIndex: 0 },
    { state: "PendingRunning", rerunIndex: 1 },
    { state: "PendingGatekeepers", rerunIndex: 1, testLine: { goStatus: "Blocked" } },
  ],
);
assert.equal(
  attemptedSummary.executionAttempted,
  attemptedParityReport.latestPassed + attemptedParityReport.latestFailed + attemptedParityReport.latestRerunPendingRunning,
  "Execution Report and Weekly Report use the same attempted definition, excluding blocked pending reruns",
);
const customReportLinks = [
  { label: "PV VV Exec Summary Dashboard", url: "https://xve-dashboards.intel.com/dmr-ap/execution-summary" },
  { label: "DMR Query", url: "https://hsdes.intel.com/appstore/generalapps/#/pages/community/15010407190?queryId=16032003391" },
];
const weeklyReport = summarizeWeeklyReport(
  ["suite"],
  new Date("2026-10-01T00:00:00Z"),
  new Date("2026-10-08T00:00:00Z"),
  [],
  [],
  [
    { state: "Aborted", validationGroup: { testGroupName: "pv_security" }, autoDisablingTestStep: { testStepName: "HPreBoot_UpdateSUTCollateral" } },
    { state: "Aborted", validationGroup: { testGroupName: "pv_security" }, autoDisablingTestStep: { testStepName: "HPreBoot_UpdateNUCCollateral_pv" } },
    { state: "Aborted", validationGroup: { testGroupName: "pv_memory" }, autoDisablingTestStep: { testStepName: "HPreBoot_UpdateSUTCollateral" } },
    { state: "Aborted", validationGroup: { testGroupName: "pv_security" }, autoDisablingTestStep: { testStepName: "DifferentStep" } },
  ],
  "BKC#WW41",
  DEFAULT_TEAM_PLATFORM_COUNTS,
  customReportLinks,
);
const weeklyAttemptReport = summarizeWeeklyReport(
  ["suite"],
  new Date("2026-10-01T00:00:00Z"),
  new Date("2026-10-08T00:00:00Z"),
  [],
  [
    { testRunId: "never-1", testLineId: "line-1", state: "PendingRunning", rerunIndex: 0 },
    { testRunId: "rerun-1", testLineId: "line-2", state: "PendingRunning", rerunIndex: 1 },
    { testRunId: "never-2", testLineId: "line-3", state: "PendingGatekeepers", rerunIndex: 0 },
    { testRunId: "blocked-gk", testLineId: "line-4", state: "PendingGatekeepers", rerunIndex: 1, testLine: { goStatus: "Blocked" } },
  ],
);
assert.equal(weeklyAttemptReport.latestNotRun, 3);
assert.equal(weeklyAttemptReport.latestYetToAttempt, 2);
assert.equal(weeklyReportYetToAttemptCount({ latestNotRun: 147, latestRerunPendingRunning: 33 }), 114);
assert.equal(weeklyReportYetToAttemptCount({ latestNotRun: 147, latestRerunPendingRunning: 33, latestYetToAttempt: 6 }), 6);
const hsdFailureRuns = [
  ...Array.from({ length: 6 }, (_, index) => ({
    state: "Failed",
    validationGroup: { testGroupName: index === 5 ? "pv_ras" : "pv_security" },
    failure: [
      { bucket: { bucketName: "hsd_15020010517" } },
      ...(index === 0 ? [{ bucket: { bucketName: "hsd_15020010517" } }] : []),
    ],
  })),
  { state: "Failed", validationGroup: { testGroupName: "pv_ras" }, failure: [{ bucket: { bucketName: "hsd_14028767291" } }] },
  { state: "Passed", validationGroup: { testGroupName: "pv_security" }, failure: [{ bucket: { bucketName: "hsd_22023475638" } }] },
];
const hsdSummary = summarizeWeeklyReport(
  ["suite"], new Date("2026-10-01T00:00:00Z"), new Date("2026-10-08T00:00:00Z"), [], hsdFailureRuns,
);
const domainSummaryReport = summarizeWeeklyReport(
  ["suite"], new Date("2026-10-01T00:00:00Z"), new Date("2026-10-08T00:00:00Z"), [], [
    { state: "Failed", validationGroup: { testGroupName: "pv_security" }, failure: [{ bucket: { bucketName: "hsd_1234567890" } }] },
    { state: "Failed", validationGroup: { testGroupName: "pv_security" }, failure: [{ bucket: { bucketName: "under_triage" } }] },
    { state: "Failed", validationGroup: { testGroupName: "pv_security" }, failure: [{}] },
    { state: "Passed", validationGroup: { testGroupName: "pv_security" } },
    { state: "Blocked", validationGroup: { testGroupName: "pv_memory" } },
  ],
);
assert.deepEqual(domainSummaryReport.domainSummary, [
  { domain: "pv_security", tests: 4, passed: 1, passRatePct: 25, failed: 3, bucketized: 3, bucketizedWithHsd: 1, bucketizedUnderTriage: 1, bucketizedNoHsd: 1, blocked: 0, notRun: 0 },
  { domain: "pv_memory", tests: 1, passed: 0, passRatePct: 0, failed: 0, bucketized: 0, bucketizedWithHsd: 0, bucketizedUnderTriage: 0, bucketizedNoHsd: 0, blocked: 1, notRun: 0 },
]);
assert.deepEqual(hsdSummary.hsdFailureSummaries, [
  { hsdId: "15020010517", failedRuns: 6, domains: [{ domain: "pv_security", failedRuns: 5 }, { domain: "pv_ras", failedRuns: 1 }] },
  { hsdId: "14028767291", failedRuns: 1, domains: [{ domain: "pv_ras", failedRuns: 1 }] },
]);
assert.deepEqual(weeklyReport.prebootAbortCounts, { pv_memory: 1, pv_security: 2 });
const weeklyEmailHtml = renderWeeklyReportEmailHtml({
  ...weeklyReport,
  customTables: [{ id: "custom-execution-summary", title: "Custom Execution Summary", columns: ["Team", "X1", "X4", "Total"], rows: [["BKC", "6", "2", "8"], ["Total", "56", "13", "69"]] }],
  hsdFailureSummaries: hsdSummary.hsdFailureSummaries,
  hsdFailureTitles: { "15020010517": "Bucketized Security title", "14028767291": "Bucketized RAS title" },
  hsdFailureStatuses: { "15020010517": "Open", "14028767291": "Root caused" },
  hsdFailureReportTypes: { "15020010517": "sighting" },
  hsdFailureDaysOpen: { "15020010517": 12, "14028767291": 41 },
  hsdesIssues: [
    { id: "16000000001", title: "Open issue title", reportType: "presighting", teamFound: "memory_subsystem_validation", domain: "pv_memory", status: "Open", daysOpen: 4 },
    { id: "16000000002", title: "Rejected issue title", teamFound: "memory_subsystem_validation", domain: "pv_memory", status: "Rejected", daysOpen: 2 },
    { id: "16000000003", title: "Completed issue title", teamFound: "memory_subsystem_validation", domain: "pv_memory", status: "Completed", daysOpen: 0 },
  ],
  domainSummary: domainSummaryReport.domainSummary,
  links: [
    { label: "<script>alert('x')</script>", url: "https://example.com" },
    { label: "Unsafe link", url: "javascript:alert(1)" },
  ],
});
assert.ok(weeklyEmailHtml.includes("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;"), "email report escapes user-controlled text");
assert.ok(!weeklyEmailHtml.includes("<script>alert"), "email report does not render user text as markup");
assert.ok(!weeklyEmailHtml.includes("href=\"javascript:"), "email report excludes unsafe link protocols");
assert.ok(weeklyEmailHtml.includes("<strong>Note:</strong> This report was generated with AI assistance. The updates have been reviewed for accuracy."));
assert.ok(weeklyEmailHtml.includes("role=\"presentation\" width=\"100%\""));
assert.ok(weeklyEmailHtml.includes("padding:10px 14px;border-left:3px solid #d7a02b;background-color:#fff6d6;color:#594416;font-family:'Courier New',Courier,monospace;font-size:12px"));
assert.ok(!weeklyEmailHtml.includes("Suites:</b>"), "email header omits the suite list");
assert.ok(!weeklyEmailHtml.includes('color:#60788e;font-size:12px">Generated '), "email header omits the generated timestamp");
assert.ok(weeklyEmailHtml.includes("Execution Summary"));
assert.ok(!weeklyEmailHtml.includes("DMR-AP1 B0 Execution Status Summary"), "report summary is suite-neutral");
const reportWithP1Status = {
  ...weeklyReport,
  executionCycleId: "p1-target-cycle",
  p1Snapshot: {
    suite: "Oak_Stream_Platform_1_DMR-Platform_Beta-PAIV-Platform-AP2_A0_VV_Tests_Cycle",
    tagCapturedAt: "2026-12-03T01:00:00.000Z",
    statusCapturedAt: "2026-12-03T01:01:00.000Z",
    stale: false,
    domains: [{ domain: "pv_accelerators", total: 64, passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 64, other: 0, unavailable: 0 }],
  },
};
const p1EmailHtml = renderWeeklyReportEmailHtml({
  ...reportWithP1Status,
  cpuAllocationEnabled: false,
  links: [{ label: "PV VV Execution Summary Dashboard", url: "https://example.com/dashboard" }],
});
const p1PercentEmail = renderWeeklyReportEmailHtml({ ...reportWithP1Status, executionSummaryText: "- {{tapeInPassedCount}} ({{tapeInPassedPct}}) passed; {{tapeInNotRunCount}} ({{tapeInNotRunPct}}) not run" });
assert.match(p1PercentEmail, /<span style="color:#087a50">0%<\/span>/, "email resolves the P1 passed percentage");
assert.match(p1PercentEmail, /<span style="color:#9a6313">100%<\/span>/, "email resolves the P1 not-run percentage against the P1 total");
const p1HeadingPosition = p1EmailHtml.indexOf("DMR-AP2 A1 Tape-In VV Test Status");
const emailLinksPosition = p1EmailHtml.indexOf(">Links</h2>");
assert.ok(emailLinksPosition > p1EmailHtml.indexOf("Execution Summary") && emailLinksPosition < p1HeadingPosition, "Links render between Execution Summary and the P1 table");
assert.ok(p1EmailHtml.includes('href="https://example.com/dashboard"') && p1EmailHtml.includes("PV VV Execution Summary Dashboard"), "report links are present in the email body and HTML attachment when CPU allocation is disabled");
const linksToP1Spacer = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="20" style="height:20px;line-height:20px;font-size:0">&nbsp;</td></tr></table>';
const linksToP1SpacerPosition = p1EmailHtml.indexOf(linksToP1Spacer);
assert.ok(linksToP1SpacerPosition > p1EmailHtml.indexOf("PV VV Execution Summary Dashboard") && linksToP1SpacerPosition < p1HeadingPosition, "Outlook-compatible spacer separates Links from the P1 table");
assert.ok(!renderWeeklyReportEmailHtml(weeklyReport).includes(linksToP1Spacer), "no P1 spacer is added when the table is absent");
assert.ok(p1EmailHtml.includes("P1-tagged tests</p>") && p1EmailHtml.includes("Accelerators"), "P1 table includes the short label and domain");
assert.ok(!p1EmailHtml.includes("latest saved execution snapshot") && !p1EmailHtml.includes("as of 2026-12-03T01:01:00.000Z"), "email and HTML omit the P1 snapshot source and timestamp subtitle");
assert.ok(!renderWeeklyReportEmailHtml(weeklyReport).includes("DMR-AP2 A1 Tape-In VV Test Status"), "P1 table is omitted from reports without the target snapshot");
assert.ok(weeklyEmailHtml.includes("<title>Daily Execution Report</title>"));
assert.ok(!weeklyEmailHtml.includes("Weekly Execution Report"));
assert.ok(weeklyEmailHtml.includes("DOMAIN-WISE DATA"));
assert.ok(weeklyEmailHtml.indexOf("DOMAIN-WISE DATA") < weeklyEmailHtml.indexOf("Progress on Failed Tests"));
assert.ok(weeklyEmailHtml.indexOf("Progress on Failed Tests") < weeklyEmailHtml.indexOf("Overall Validation Group <span"));
const customTableStart = weeklyEmailHtml.indexOf("Custom Execution Summary");
const openHsdesStart = weeklyEmailHtml.indexOf("Open HSDES Issues by Domain");
const allocationTitleStart = weeklyEmailHtml.indexOf("DMR System Allocation Across Teams");
const allocationTableEnd = weeklyEmailHtml.indexOf("</table></div>", allocationTitleStart);
const overallFailureStart = weeklyEmailHtml.indexOf("Overall Validation Group <span");
assert.ok(allocationTableEnd >= 0 && allocationTableEnd < customTableStart && customTableStart < overallFailureStart && customTableStart < openHsdesStart, "custom tables render immediately after System Allocation in email and HTML attachment");
assert.ok(weeklyEmailHtml.includes("BKC") && weeklyEmailHtml.includes("69"));
assert.match(weeklyEmailHtml.slice(customTableStart, openHsdesStart), /<th[^>]*background:#173f60;color:#fff[^>]*>Total<\/th>/, "Total header retains the dark table header style");
assert.match(weeklyEmailHtml.slice(customTableStart, openHsdesStart), /<td[^>]*background:#fff1cf[^>]*color:#654712;font-weight:700;[^>]*>Total<\/td>/, "Total row is highlighted in custom tables");
assert.equal(isCustomTableTotalRow([" All Teams ", "2", "31"]), true, "All Teams is recognized as a summary row");
assert.equal(isCustomTableTotalRow(["BKC", "2", "7"]), false, "ordinary team rows are not summary rows");
const allTeamsHtml = renderWeeklyReportEmailHtml({ ...weeklyReport, customTables: [{ id: "teams", title: "Team Allocation", columns: ["Team", "Systems", "Total"], rows: [["BKC", "2", "7"], ["All Teams", "4", "31"]] }] });
assert.match(allTeamsHtml, /<td[^>]*background:#fff1cf[^>]*font-weight:700;[^>]*>All Teams<\/td>/, "All Teams row is highlighted in emailed and downloaded reports");
assert.match(allTeamsHtml, /<td[^>]*background:#fff1cf[^>]*font-weight:700;[^>]*>31<\/td>/, "summary row styling includes the Total column");
const emailWithFailureProgress = renderWeeklyReportEmailHtml({ ...weeklyReport, failureProgress });
assert.ok(emailWithFailureProgress.includes("Failure Count (WW45.1)"));
assert.ok(emailWithFailureProgress.includes("Failure Count (WW45.3)"));
assert.ok(emailWithFailureProgress.includes("Total Failure"));
const emailWithExecutionNotes = renderWeeklyReportEmailHtml({ ...weeklyReport, executionSummaryText: "- **B0 P1** reviewed\n- *B2* pending" });
assert.match(emailWithExecutionNotes, /&#8226;<\/td><td[^>]*><strong>B0 P1<\/strong> reviewed<\/td>/, "execution summary bullets and bold formatting render in report email");
assert.match(emailWithExecutionNotes, /&#8226;<\/td><td[^>]*><em>B2<\/em> pending<\/td>/, "execution summary italic formatting renders in report email");
const emailWithSummarySpacing = renderWeeklyReportEmailHtml({ ...weeklyReport, executionSummaryText: "- First\n\n**TapeIn**\n- Second" });
assert.ok(emailWithSummarySpacing.includes('line-height:20px;mso-line-height-rule:exactly'), "generated report email preserves spacing between sections");
const emailWithDynamicSummary = renderWeeklyReportEmailHtml({ ...weeklyReport, planned: 100, latestPassed: 42, latestFailed: 25, latestRerunPendingRunning: 5, blockedLines: 3, latestNotRun: 25, latestYetToAttempt: 20, runningBkc: "BKC#WW46", executionSummaryText: "Attempted {{attemptedPct}}, passed {{passedPct}}, BKC {{bkc}}." });
assert.ok(emailWithDynamicSummary.includes('Attempted <span style="color:#204e76">72%</span>, <span style="color:#087a50">passed</span> <span style="color:#087a50">42%</span>, BKC BKC#WW46.'), "email summary placeholders use current metrics with restored colors");
const customTableOutputFixture = { id: "visible-custom", title: "Visible custom table", columns: ["Metric"], rows: [["A"]], enabled: true };
const hiddenCustomTableFixture = { id: "hidden-custom", title: "Hidden custom table", columns: ["Metric"], rows: [["B"]], enabled: false };
const emailWithMainAllocationOff = renderWeeklyReportEmailHtml({ ...weeklyReport, cpuAllocationEnabled: false, customTables: [customTableOutputFixture, hiddenCustomTableFixture] });
assert.ok(!emailWithMainAllocationOff.includes("DMR System Allocation Across Teams"), "disabled main allocation table is omitted from email and attachment");
assert.ok(emailWithMainAllocationOff.includes("Visible custom table"), "enabled custom tables remain when the main allocation table is disabled");
assert.ok(!emailWithMainAllocationOff.includes("Hidden custom table"), "disabled custom tables are omitted from email and attachment");
const failureProgressStart = emailWithFailureProgress.indexOf("Progress on Failed Tests");
const failureProgressEnd = emailWithFailureProgress.indexOf("Overall Validation Group <span", failureProgressStart);
const failureProgressHtml = emailWithFailureProgress.slice(failureProgressStart, failureProgressEnd);
assert.match(failureProgressHtml, /<th[^>]*text-align:left[^>]*>Domain<\/th>/, "Progress on Failed Tests keeps the Domain header left-aligned");
assert.match(failureProgressHtml, /<th[^>]*text-align:center[^>]*>Failure Count/ , "failure-count headers are centered in email and HTML output");
assert.match(failureProgressHtml, /<td[^>]*text-align:left[^>]*>Security<\/td>/, "domain names stay left-aligned in email and HTML output");
assert.match(failureProgressHtml, /<td[^>]*text-align:center[^>]*>60<\/td>/, "failure counts are centered in email and HTML output");
assert.match(failureProgressHtml, /<td[^>]*text-align:center">Total Failure<\/td>/, "the Total Failure label remains centered");
assert.ok(emailWithFailureProgress.includes("55</td>"), "current failure total is exported unchanged");
for (const showYetToAttempt of [true, false]) {
  const twoWeekHtml = renderWeeklyReportEmailHtml({ ...weeklyReport, failureProgress: twoWeekProgress }, { showYetToAttempt });
  assert.ok(twoWeekHtml.includes("Failure Count (WW45.1)") && twoWeekHtml.includes("Failure Count (WW46.5)"), "email and attachment include both complete work weeks");
  assert.equal(twoWeekHtml.match(/Failure Count \(WW\d{2}\.[1-5]\)/g)?.length, 10, "email and attachment include ten weekday columns");
  assert.doesNotMatch(twoWeekHtml, /Failure Count \(WW\d{2}\.[67]\)/, "weekend columns are omitted from email and attachment");
}
assert.ok(!renderWeeklyReportEmailHtml({ ...weeklyReport, failureProgress, sectionVisibility: { ...weeklyReport.sectionVisibility, domainWise: false } }).includes("Progress on Failed Tests"), "failure progress follows domain-wise section visibility");
assert.ok(weeklyEmailHtml.includes("HSD Raised 1"));
assert.ok(weeklyEmailHtml.includes("<br><strong>Status: Open</strong>"));
assert.match(weeklyEmailHtml, />Domain<\/th><th[^>]*>HSD<\/th><th[^>]*>Failed Test<\/th><th[^>]*>Title &amp; Status<\/th>/, "HSD failure summary places Failed Test immediately after HSD");
assert.match(weeklyEmailHtml, /15020010517[\s\S]*?<\/td><td[^>]*>6<\/td><td[^>]*>[\s\S]*?Status: Open<\/strong><\/td>/, "HSD failure summary preserves the failed count after HSD and status in the final column");
assert.ok(weeklyEmailHtml.includes("Open HSDES Issues by Domain"), "email and attachment label the open-only issue section accurately");
const bucketizedHsdTableStart = weeklyEmailHtml.indexOf("HSDES Issues Linked to Failed Tests");
const openHsdesTableStart = weeklyEmailHtml.indexOf("Open HSDES Issues by Domain");
assert.ok(bucketizedHsdTableStart >= 0 && bucketizedHsdTableStart < openHsdesTableStart, "failed-test-linked HSD table appears before the open HSDES table");
const emailWithoutQualifyingHsds = renderWeeklyReportEmailHtml({ ...weeklyReport, hsdFailureSummaries: [] });
assert.ok(!emailWithoutQualifyingHsds.includes("HSDs with 5 or More Failed Runs"), "the HSD failure section is omitted when no HSD reaches five failures");
const bucketizedHsdTableHtml = weeklyEmailHtml.slice(bucketizedHsdTableStart, openHsdesTableStart);
assert.ok(bucketizedHsdTableHtml.includes("Bucketized Security title") && bucketizedHsdTableHtml.includes("Bucketized RAS title"));
assert.ok(bucketizedHsdTableHtml.includes("Days open") && bucketizedHsdTableHtml.includes("15020010517") && bucketizedHsdTableHtml.includes("12"));
const reportTypeFallbackHtml = renderWeeklyReportEmailHtml({
  ...weeklyReport,
  hsdFailureSummaries: hsdSummary.hsdFailureSummaries,
  hsdFailureReportTypes: { ...weeklyReport.hsdFailureReportTypes, "15020010517": "Unknown" },
  hsdesIssues: [...weeklyReport.hsdesIssues, { id: "15020010517", title: "Issue query title", reportType: "presighting", teamFound: "security_subsystem_validation", domain: "pv_security", status: "Open", daysOpen: 12 }],
});
assert.match(reportTypeFallbackHtml, /15020010517[\s\S]*?<\/td><td[^>]*>presighting<\/td>/, "a known issue-query report type wins over an Unknown article-detail fallback");
const missingReportTypeHtml = renderWeeklyReportEmailHtml({
  ...weeklyReport,
  hsdFailureSummaries: hsdSummary.hsdFailureSummaries,
  hsdFailureReportTypes: { ...weeklyReport.hsdFailureReportTypes, "15020010517": "Unknown" },
  hsdesIssues: weeklyReport.hsdesIssues.filter((issue) => issue.id !== "15020010517"),
});
assert.match(missingReportTypeHtml, /15020010517[\s\S]*?<\/td><td[^>]*>sighting<\/td>/, "linked failed-test HSDs default to sighting when report type is unavailable");
const explicitReportTypeHtml = renderWeeklyReportEmailHtml({
  ...weeklyReport,
  hsdFailureSummaries: hsdSummary.hsdFailureSummaries,
  hsdFailureReportTypes: { "15020010517": "test_request" },
});
assert.match(explicitReportTypeHtml, /15020010517[\s\S]*?<\/td><td[^>]*>test_request<\/td>/, "linked failed-test HSDs preserve a known report type");
assert.ok(weeklyEmailHtml.includes("16000000001") && weeklyEmailHtml.includes("Open issue title"), "email and attachment include open HSDES issues");
assert.ok(!renderWeeklyReportEmailHtml({ ...weeklyReport, sectionVisibility: { ...DEFAULT_DASHBOARD_SETTINGS.weeklyReportSections, openHsdesIssues: false }, hsdesIssues: [{ id: "16000000001", title: "Open issue title", reportType: "presighting", teamFound: "memory_subsystem_validation", domain: "pv_memory", status: "Open", daysOpen: 4 }] }).includes("Open HSDES Issues by Domain"), "the open HSDES issue setting hides the section from email and attachment output");
assert.match(weeklyEmailHtml, />HSDES ID<\/th><th[^>]*>Report Type<\/th><th[^>]*>Title<\/th>/, "open HSDES issues retain Report Type immediately after HSDES ID");
assert.match(weeklyEmailHtml, /16000000001[\s\S]*?<\/td><td[^>]*>presighting<\/td><td[^>]*>Open issue title<\/td>/, "open HSDES issues display their actual report type");
const hsdFailureTableHtml = weeklyEmailHtml.match(/>HSDs with 5 or More Failed Runs<\/h2>([\s\S]*?)<\/table>/)?.[1];
assert.ok(hsdFailureTableHtml, "HSD failure summary table is present");
assert.doesNotMatch(hsdFailureTableHtml, /Report Type|>sighting</, "Report Type stays removed only from the HSD failure summary");
const reportTypeFixture = {
  ...weeklyReport,
  hsdesIssues: [{ id: "16000000004", title: "Legacy open issue", teamFound: "memory_subsystem_validation", domain: "pv_memory", status: "Open", daysOpen: 4 }],
};
for (const showYetToAttempt of [true, false]) {
  const htmlWithLegacyIssue = renderWeeklyReportEmailHtml(reportTypeFixture, { showYetToAttempt });
  assert.match(htmlWithLegacyIssue, /16000000004[\s\S]*?<\/td><td[^>]*>Unknown<\/td><td[^>]*>Legacy open issue<\/td>/, "both body and attachment retain a Report Type cell in open issues");
  assert.equal(htmlWithLegacyIssue.match(/>Report Type<\/th>/g)?.length, 1, "only the open-issues table includes Report Type");
}
assert.ok(!weeklyEmailHtml.includes("16000000002") && !weeklyEmailHtml.includes("16000000003"), "email and attachment omit rejected and completed HSDES issues");
assert.ok(weeklyEmailHtml.includes("15020010517"), "open-only issue list does not remove HSDs in the failed-runs summary");
assert.ok(weeklyEmailHtml.endsWith("Regards,<br>Krishna Kunal</p></main></body></html>"));
assert.equal(weeklyReportEmailSignatureText, "\n\n\nRegards,\nKrishna Kunal");
assert.ok(weeklyEmailHtml.includes('<tr style="background:#edf3f9"><td style="border:1px solid #cbd7e2;padding:7px 9px;text-align:left;vertical-align:top;">'), "standard email tables alternate row shading");
assert.ok(weeklyEmailHtml.includes('<tr style="background:#edf3f9"><td style="border:1px solid #cbd7e2;padding:7px 9px;text-align:left;vertical-align:top;color:#244c70;'), "failure tables alternate row shading");
assert.ok(weeklyEmailHtml.indexOf("DOMAIN-WISE DATA") < weeklyEmailHtml.indexOf("Overall Validation Group <span style=\"color:#dc2626\">Failure Breakdown</span>"));
assert.ok(weeklyEmailHtml.includes("color:#bb3846;"), "email failure-stage counts use the web report red");
assert.ok(weeklyEmailHtml.includes("color:#087a78;"), "email sighting counts use the web report teal");
assert.ok(weeklyEmailHtml.includes("color:#204e76;font-weight:700;"), "email row totals use the web report navy bold style");
assert.ok(weeklyEmailHtml.includes("Security, RAS"), "email renders validation group aliases as readable names without repeating failure counts");
assert.ok(!weeklyEmailHtml.includes("pv_security"), "email omits raw validation group aliases");
assert.ok(!weeklyEmailHtml.includes("Failure Stage Details"), "email omits the failure stage details section");
assert.ok(!weeklyEmailHtml.includes("Generated by NGA Execution Tracker"), "email omits the generated-by footer");
assert.ok(weeklyEmailHtml.includes('<strong><span style="color:#204e76">0%</span></strong> tests have been attempted'));
assert.ok(weeklyEmailHtml.includes('<span style="color:#087a50">0% passed</span>') || weeklyEmailHtml.includes('<span style="color:#087a50">0%</span> <span style="color:#087a50">passed</span>'));
assert.ok(weeklyEmailHtml.includes('<span style="color:#bb3846">0%</span> <span style="color:#bb3846">failed</span>'));
assert.ok(weeklyEmailHtml.includes('<span style="color:#aa5420">0%</span> <span style="color:#aa5420">blocked</span>'));
assert.ok(weeklyEmailHtml.includes("Failure analysis and rerun in progress."));
assert.ok(weeklyEmailHtml.includes("Execution is currently running with <strong>BKC#WW41</strong>."));
assert.ok(!weeklyEmailHtml.includes("Failure Breakdown in Selected Window"));
assert.ok(weeklyEmailHtml.includes("Overall Validation Group <span style=\"color:#dc2626\">Failure Breakdown</span>"));
const emailWithoutOptionalSections = renderWeeklyReportEmailHtml({
  ...weeklyReport,
  sectionVisibility: { cpuAllocation: false, hsdFailureSummary: false, domainWise: false, overallFailureBreakdown: false, openHsdesIssues: false },
});
assert.ok(!emailWithoutOptionalSections.includes("DMR System Allocation Across Teams"));
assert.ok(!emailWithoutOptionalSections.includes("DOMAIN-WISE DATA"));
assert.ok(!emailWithoutOptionalSections.includes("Overall Validation Group"));
assert.ok(!emailWithoutOptionalSections.includes("HSDs with 5 or More Failed Runs"));
const emailWithDomainRowsAndStaleVisibility = renderWeeklyReportEmailHtml({
  ...weeklyReport,
  domainSummary: domainSummaryReport.domainSummary,
  sectionVisibility: { cpuAllocation: false, hsdFailureSummary: false, domainWise: false, overallFailureBreakdown: false, openHsdesIssues: false },
});
assert.ok(emailWithDomainRowsAndStaleVisibility.includes("DOMAIN-WISE DATA"));
assert.ok(emailWithDomainRowsAndStaleVisibility.includes("Security"));
assert.ok(weeklyEmailHtml.indexOf("Overall Validation Group <span style=\"color:#dc2626\">Failure Breakdown</span>") < weeklyEmailHtml.indexOf("HSDs with 5 or More Failed Runs"));
assert.ok(weeklyEmailHtml.includes(">DMR System Allocation Across Teams</h2>"));
assert.ok(weeklyEmailHtml.includes("font-weight:600;color:#fff;background:#204e76;"), "failure breakdown header uses the web report's navy and white style");
assert.ok(weeklyEmailHtml.indexOf(">Execution Summary</h2>") < weeklyEmailHtml.indexOf(">Links</h2>"));
assert.ok(weeklyEmailHtml.indexOf(">Links</h2>") < weeklyEmailHtml.indexOf(">DMR System Allocation Across Teams</h2>"));
assert.equal(weeklyEmailHtml.match(/>Links<\/h2>/g)?.length, 1, "email includes the links section only once");
const emailWithMetricCards = renderWeeklyReportEmailHtml({
  ...weeklyReport,
  planned: 1270,
  latestPassed: 868,
  latestFailed: 190,
  latestRerunPendingRunning: 33,
  blockedLines: 63,
  latestNotRun: 147,
  latestYetToAttempt: 6,
});
assert.match(emailWithMetricCards, /<th scope="col"[^>]*>Execution Attempted<\/th>/, "email summary uses table headers");
assert.ok(emailWithMetricCards.includes("Execution Attempted"));
assert.ok(emailWithMetricCards.includes("1,091 / 1,270 (85.9%)"));
assert.ok(emailWithMetricCards.includes("868 (68.3%)"));
assert.ok(emailWithMetricCards.includes("Yet to attempt: 6 (0.5%)"));
assert.match(emailWithMetricCards, />147 \(11\.6%\)<div[^>]*>Yet to attempt: 6 \(0\.5%\)<\/div><\/td>/, "attachment retains Yet to attempt under Not Run");
const emailBodyWithoutYetToAttempt = renderWeeklyReportEmailHtml({
  ...weeklyReport,
  planned: 1270,
  latestNotRun: 147,
  latestYetToAttempt: 6,
}, { showYetToAttempt: false });
assert.doesNotMatch(emailBodyWithoutYetToAttempt, /yet to attempt/i, "email body omits Yet to attempt while the default attachment retains it");
assert.match(emailBodyWithoutYetToAttempt, />147 \(11\.6%\)<\/td>/, "email body retains the Not Run count without an extra detail row");
assert.equal(weeklyReportEmailSubject({ ...weeklyReport, from: "2026-10-23T18:30:00.000Z" }), "DMR AP1 B2 Execution Daily Status Report For WW43.6");
assert.equal(weeklyReportEmailSubject({ ...weeklyReport, from: "2026-10-24T18:30:00.000Z" }), "DMR AP1 B2 Execution Daily Status Report For WW43.7");
assert.equal(weeklyReportEmailSubject({ ...weeklyReport, from: "2026-10-25T18:30:00.000Z" }), "DMR AP1 B2 Execution Daily Status Report For WW44.1");
assert.equal(weeklyReportEmailSubject({ ...weeklyReport, from: "2026-10-26T18:30:00.000Z" }), "DMR AP1 B2 Execution Daily Status Report For WW44.2");
assert.equal(weeklyReportEmailFilename({ ...weeklyReport, from: "2026-10-26T18:30:00.000Z" }), "DMR AP1 B2 Execution Daily Status Report For WW44.2.html");
const cycleSubjectTemplate = "DMR AP2 VV A0 Execution Daily Status Report For {{reportDay}}";
assert.equal(weeklyReportEmailSubject({ ...weeklyReport, from: "2026-11-16T18:30:00.000Z" }, cycleSubjectTemplate), "DMR AP2 VV A0 Execution Daily Status Report For WW47.2");
assert.equal(weeklyReportEmailFilename({ ...weeklyReport, from: "2026-11-17T18:30:00.000Z" }, cycleSubjectTemplate), "DMR AP2 VV A0 Execution Daily Status Report For WW47.3.html");
assert.equal(weeklyReportEmailSubject({ ...weeklyReport, executionCycleName: "Custom cycle", from: "2026-11-16T18:30:00.000Z" }), "Custom cycle Daily Status Report For WW47.2");
assert.equal(weeklyReportEmailFilename({ ...weeklyReport, from: "2026-11-16T18:30:00.000Z" }, "Cycle / status {{reportDay}}"), "Cycle _ status WW47.2.html");
assert.equal(normalizeWeeklyReportEmailSubject("Cycle {{reportDay}}"), "Cycle {{reportDay}}");
assert.equal(normalizeWeeklyReportEmailSubject("Cycle WW47.2"), null);
assert.equal(normalizeWeeklyReportEmailSubject("Cycle\r\nInjected {{reportDay}}"), null);
assert.equal(normalizeWeeklyReportEmailSubject("x".repeat(181) + "{{reportDay}}"), null);
execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
  import { createRequire } from "node:module";
  import assert from "node:assert/strict";
  const require = createRequire(import.meta.url);
  const nodemailer = require("nodemailer");
  let message;
  nodemailer.createTransport = () => ({ sendMail: async data => { message = data; return { accepted: ["recipient@example.test"] }; }, close: () => {} });
  const { sendWeeklySmtpReport } = await import("./src/lib/smtp-mail.ts");
  const report = { ...${JSON.stringify(weeklyReport)}, from: "2026-11-16T18:30:00.000Z" };
  const result = await sendWeeklySmtpReport("sender@example.test", "test-password", "recipient@example.test", "", report, "AP2 Status {{reportDay}}");
  assert.equal(message.subject, "AP2 Status WW47.2");
  assert.equal(message.attachments[0].filename, "AP2 Status WW47.2.html");
  assert.equal(result.filename, message.attachments[0].filename);
  assert.ok(message.attachments[0].content.includes("<html"));
`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
  import { createRequire } from "node:module";
  import assert from "node:assert/strict";
  const require = createRequire(import.meta.url);
  const nodemailer = require("nodemailer");
  let message, closed = false, calls = 0;
  nodemailer.createTransport = () => ({ sendMail: async data => { calls++; message = data; return { accepted: ["recipient@example.test"] }; }, close: () => { closed = true; } });
  const { sendTemporaryTestEmail } = await import("./src/lib/smtp-mail.ts");
  const { renderTemporaryTestEmail, TEMPORARY_EMAIL_SUBJECT, TEMPORARY_EMAIL_FILENAME, TEMPORARY_TEST_MAILBOX } = await import("./src/lib/temporary-test-email.ts");
  const result = await sendTemporaryTestEmail("sender@example.test", "test-password", "recipient@example.test");
  assert.equal(message.from, "sender@example.test");
  assert.equal(message.to, "recipient@example.test");
  assert.equal(TEMPORARY_TEST_MAILBOX, "krishna.kunal@intel.com");
  assert.equal(message.cc, undefined, "test mail has no automatic CC");
  assert.equal(message.bcc, undefined);
  assert.ok(message.subject.startsWith("[TEST]"));
  assert.equal(message.subject, TEMPORARY_EMAIL_SUBJECT);
  assert.equal(message.html, renderTemporaryTestEmail());
  assert.equal(message.attachments[0].content, message.html, "attachment and email body show the same dummy design");
  assert.equal(message.attachments[0].filename, TEMPORARY_EMAIL_FILENAME);
  assert.equal(result.filename, TEMPORARY_EMAIL_FILENAME);
  assert.ok(message.html.includes("background:#b8d7ed"));
  assert.ok(message.html.includes("background:#fff1cf"));
  assert.ok(!message.html.includes("max-width:980px"), "test email must use the available width");
  assert.ok(message.html.includes('<tr><td style="padding:0"><table role="presentation" width="100%"'), "the email container has no centered outer gutter");
  assert.ok(!message.html.includes("NGA EXECUTION TRACKER"), "temporary email omits the masthead");
  assert.ok(!message.html.includes("Reporting window"), "temporary email omits the report header details");
  assert.ok(message.html.includes('<tr><td style="padding:16px 0 28px"><p style="margin:0 0 14px;padding:8px 11px;border-left:3px solid #b27b2f;'), "temporary report starts with a compact Note banner and no horizontal wrapper padding");
  assert.ok(message.html.includes("font-size:13px;line-height:1.45"), "temporary Note is readable without consuming excess space");
  assert.ok(!message.html.includes("padding:26px 34px 34px"), "temporary email has no horizontal body gutters");
  const sectionCount = (message.html.match(/bgcolor="#d1e7f7" style="border-collapse:collapse/g) || []).length;
  assert.equal(sectionCount, 10);
  assert.equal((message.html.match(/height="26" style="height:26px/g) || []).length, sectionCount, "each section has an Outlook-compatible gap before its title");
  assert.equal((message.html.match(/height="10" style="height:10px/g) || []).length, sectionCount, "each section has a gap between title and content");
  assert.ok(message.html.includes("mso-line-height-rule:exactly"));
  assert.ok(message.html.includes('bgcolor="#b8d7ed"'));
  assert.ok(message.html.includes('bgcolor="#fff1cf"'));
  assert.ok(message.html.includes("TEST EMAIL - illustrative data only."));
  assert.equal(closed, true);
  await assert.rejects(() => sendTemporaryTestEmail("sender@example.test", "test-password", "first@example.test,second@example.test"), /exactly one/);
  assert.equal(calls, 1, "invalid recipients cannot trigger delivery");
  await assert.rejects(() => sendTemporaryTestEmail("sender@example.test", "", "recipient@example.test"), /password/);
  assert.equal(calls, 1);
`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
assert.equal(weeklyReport.runningBkc, "BKC#WW41");
assert.deepEqual(weeklyReport.cpuBaseLabels, DEFAULT_CPU_BASE_LABELS);
assert.equal(weeklyReport.cpuBreakdownTitle, DEFAULT_CPU_BREAKDOWN_TITLE);
assert.deepEqual(weeklyReport.teamPlatformCounts, DEFAULT_TEAM_PLATFORM_COUNTS);
assert.deepEqual(weeklyReport.cpuColumns, []);
const reportWithColumn = summarizeWeeklyReport(["suite"], new Date("2026-10-01T00:00:00Z"), new Date("2026-10-08T00:00:00Z"), [], [], [], "BKC#40", [{ team: "Team A", x1: 2, x4: 3, extraCounts: [4] }], [], ["X2"], "CPU totals", { team: "Teams", x1: "B1-X1", x4: "B1-X4" });
assert.deepEqual(reportWithColumn.cpuColumns, ["X2"]);
assert.deepEqual(reportWithColumn.cpuBaseLabels, { team: "Teams", x1: "B1-X1", x4: "B1-X4" });
assert.equal(reportWithColumn.cpuBreakdownTitle, "CPU totals");
assert.deepEqual(reportWithColumn.teamPlatformCounts[0].extraCounts, [4]);
assert.deepEqual(weeklyReport.links, customReportLinks);
assert.deepEqual(DEFAULT_WEEKLY_REPORT_LINKS, [customReportLinks[0]]);
assert.equal(DEFAULT_WEEKLY_REPORT_BKC, "BKC#40");
assert.equal(DEFAULT_CPU_BREAKDOWN_TITLE, "DMR System Allocation Across Teams");
assert.deepEqual(normalizeCpuBaseLabels({ team: " Teams ", x1: "B1-X1", x4: "B1-X4" }), { team: "Teams", x1: "B1-X1", x4: "B1-X4" });
assert.equal(normalizeCpuBaseLabels({ team: "Teams", x1: "teams", x4: "B1-X4" }), null);
assert.equal(normalizeCpuBaseLabels({ team: "Teams", x1: "", x4: "B1-X4" }), null);
assert.equal(normalizeCpuBreakdownTitle("  CPU totals  "), "CPU totals");
assert.equal(normalizeCpuBreakdownTitle("DMR CPU Allocation Across Teams"), "DMR System Allocation Across Teams");
assert.equal(displayCpuAllocationTitle("DMR X1 and X4 CPU breakdown"), "DMR System Allocation Across Teams");
assert.equal(normalizeCpuBreakdownTitle(" "), null);
assert.equal(normalizeCpuBreakdownTitle("First\nSecond"), null);
assert.deepEqual(DEFAULT_TEAM_PLATFORM_COUNTS, [
  { team: "PV.BKC", x1: 6, x4: 2 },
  { team: "DM", x1: 2, x4: 0 },
  { team: "DPMO", x1: 9, x4: 5 },
  { team: "Execution", x1: 39, x4: 6 },
]);
assert.equal(DEFAULT_TEAM_PLATFORM_COUNTS.reduce((total, row) => total + row.x1 + row.x4, 0), 69);
assert.equal(normalizeWeeklyReportBkc(" BKC#WW41 "), "BKC#WW41");
assert.equal(normalizeWeeklyReportBkc("BKC#40"), "BKC#40");
assert.equal(normalizeWeeklyReportBkc(" PO BKC "), "PO BKC");
assert.equal(normalizeWeeklyReportBkc("WW41"), "WW41");
assert.equal(normalizeWeeklyReportBkc("  "), null);
assert.equal(normalizeWeeklyReportBkc("BKC\n50"), null);
assert.equal(normalizeWeeklyReportBkc("B".repeat(121)), null);
assert.equal(normalizeWeeklyReportHsdesLink(DEFAULT_WEEKLY_REPORT_HSDES_LINK), DEFAULT_WEEKLY_REPORT_HSDES_LINK);
assert.equal(normalizeWeeklyReportHsdesLink("https://example.com/appstore/generalapps/#/pages/community/1?queryId=123"), null);
assert.deepEqual(normalizeWeeklyReportLinks(customReportLinks), customReportLinks);
assert.deepEqual(normalizeWeeklyReportLinks([]), []);
assert.equal(normalizeWeeklyReportLinks([{ label: "Not secure", url: "http://example.intel.com" }]), null);
const customTableFixture = [{ id: "summary_table", title: "Summary", columns: ["Metric", "Count"], rows: [["Passed", "10"]] }];
assert.deepEqual(normalizeCustomReportTables(customTableFixture), [{ ...customTableFixture[0], enabled: true }]);
assert.equal(normalizeCustomReportTables([{ ...customTableFixture[0], enabled: false }])?.[0].enabled, false, "custom-table visibility setting is preserved");
assert.equal(normalizeCustomReportTables([{ ...customTableFixture[0], enabled: "false" }]), null, "custom-table visibility must be boolean");
assert.equal(normalizeCustomReportTables([{ ...customTableFixture[0], rows: [["one cell"]] }]), null);
assert.equal(normalizeCustomReportTables([{ ...customTableFixture[0], columns: ["Metric", "metric"] }]), null);
const tableSourceCycle = {
  bkc: DEFAULT_WEEKLY_REPORT_BKC, suites: ["source_suite"], executionSummaryText: "Source summary",
  cpuAllocationPresent: true, cpuAllocationEnabled: false,
  teamPlatformCounts: [{ team: "Execution", x1: 2, x4: 3, extraCounts: [5] }],
  cpuColumns: ["Total"], cpuBaseLabels: { team: "Team", x1: "X1-B0", x4: "X4-B1" },
  cpuBreakdownTitle: "Source allocation", hsdesLink: DEFAULT_WEEKLY_REPORT_HSDES_LINK, links: [],
  customTables: [{ ...customTableFixture[0], enabled: false }],
};
const tableTargetCycle = {
  ...tableSourceCycle, suites: ["target_suite"], executionSummaryText: "Target summary",
  cpuAllocationPresent: false, customTables: [{ id: "existing", title: "Existing", columns: ["Team"], rows: [["DM"]], enabled: true }],
};
const movedCustomTable = transferWeeklyReportTable(tableSourceCycle, tableTargetCycle, "summary_table");
assert.deepEqual(movedCustomTable.source.customTables, [], "moved table is removed from the source cycle");
assert.deepEqual(movedCustomTable.target.customTables, [...tableTargetCycle.customTables, tableSourceCycle.customTables[0]], "target keeps existing tables and receives all table data and visibility");
assert.deepEqual(movedCustomTable.target.suites, ["target_suite"], "moving a table does not replace target suites");
assert.equal(movedCustomTable.target.executionSummaryText, "Target summary");
assert.equal(tableSourceCycle.customTables.length, 1, "transfer does not mutate input settings");
assert.throws(() => transferWeeklyReportTable(tableSourceCycle, tableTargetCycle, "missing"), /no longer/);
const identicalTableTarget = { ...tableTargetCycle, customTables: structuredClone(tableSourceCycle.customTables) };
const reconciledTable = transferWeeklyReportTable(tableSourceCycle, identicalTableTarget, "summary_table");
assert.deepEqual(reconciledTable.source.customTables, []);
assert.deepEqual(reconciledTable.target.customTables, identicalTableTarget.customTables, "identical legacy copies complete the move without duplicating or overwriting target data");
const conflictingTableTarget = { ...tableTargetCycle, customTables: [{ ...customTableFixture[0], rows: [["Passed", "99"]] }] };
const resolvedTable = transferWeeklyReportTable(tableSourceCycle, conflictingTableTarget, "summary_table");
assert.deepEqual(resolvedTable.source.customTables, []);
assert.deepEqual(resolvedTable.target.customTables[0], conflictingTableTarget.customTables[0], "existing target data is preserved");
assert.notEqual(resolvedTable.target.customTables[1].id, "summary_table", "cycle-local ID collisions receive a fresh ID");
assert.equal(resolvedTable.target.customTables[1].title, "Summary (moved)");
assert.deepEqual(resolvedTable.target.customTables[1].rows, tableSourceCycle.customTables[0].rows);
assert.equal(resolvedTable.target.customTables[1].enabled, false);
assert.ok(normalizeCustomReportTables(resolvedTable.target.customTables), "resolved tables remain valid for subsequent saves");
const titleOnlyConflict = transferWeeklyReportTable(tableSourceCycle, { ...tableTargetCycle, customTables: [{ ...customTableFixture[0], id: "different", title: " SUMMARY " }] }, "summary_table");
assert.equal(titleOnlyConflict.target.customTables[1].title, "Summary (moved)");
assert.equal(titleOnlyConflict.target.customTables[1].id, "summary_table", "a title collision alone does not change the table ID");
const idOnlyConflict = transferWeeklyReportTable(tableSourceCycle, { ...tableTargetCycle, customTables: [{ ...customTableFixture[0], title: "Other table" }] }, "summary_table");
assert.notEqual(idOnlyConflict.target.customTables[1].id, "summary_table");
assert.equal(idOnlyConflict.target.customTables[1].title, "Summary");
const repeatedTitleConflict = transferWeeklyReportTable(tableSourceCycle, { ...conflictingTableTarget, customTables: [...conflictingTableTarget.customTables, { ...customTableFixture[0], id: "previous_move", title: "Summary (moved)" }] }, "summary_table");
assert.equal(repeatedTitleConflict.target.customTables[2].title, "Summary (moved 2)");
const longestTableTitle = "T".repeat(120);
const longTitleConflict = transferWeeklyReportTable(
  { ...tableSourceCycle, customTables: [{ ...tableSourceCycle.customTables[0], title: longestTableTitle }] },
  { ...conflictingTableTarget, customTables: [{ ...conflictingTableTarget.customTables[0], title: longestTableTitle }] },
  "summary_table",
);
assert.equal(longTitleConflict.target.customTables[1].title.length, 120);
assert.ok(normalizeCustomReportTables(longTitleConflict.target.customTables), "automatic suffixes respect title length limits");
const fullIdenticalTarget = { ...tableTargetCycle, customTables: [...tableSourceCycle.customTables, ...Array.from({ length: 9 }, (_, index) => ({ ...customTableFixture[0], id: `existing_${index}`, title: `Existing ${index}` }))] };
assert.equal(transferWeeklyReportTable(tableSourceCycle, fullIdenticalTarget, "summary_table").target.customTables.length, 10, "identical copies can be reconciled even when the target is full");
assert.throws(() => transferWeeklyReportTable(tableSourceCycle, { ...tableTargetCycle, customTables: Array.from({ length: 10 }, (_, index) => ({ ...customTableFixture[0], id: `table_${index}` })) }, "summary_table"), /10 custom tables/);
const movedAllocation = transferWeeklyReportTable(tableSourceCycle, tableTargetCycle, null);
assert.equal(movedAllocation.source.cpuAllocationPresent, false, "allocation disappears from the source editor");
assert.equal(movedAllocation.source.cpuAllocationEnabled, false, "allocation is excluded from new source reports");
assert.equal(movedAllocation.target.cpuAllocationPresent, true);
assert.equal(movedAllocation.target.cpuAllocationEnabled, false, "moving preserves the allocation inclusion switch");
for (const field of ["cpuBreakdownTitle", "cpuColumns", "cpuBaseLabels", "teamPlatformCounts"]) {
  assert.deepEqual(movedAllocation.target[field], tableSourceCycle[field], `moving preserves ${field}`);
}
assert.deepEqual(movedAllocation.target.customTables, tableTargetCycle.customTables);
assert.throws(() => transferWeeklyReportTable(tableSourceCycle, tableSourceCycle, null), /already has an allocation/);
assert.throws(() => transferWeeklyReportTable(movedAllocation.source, tableTargetCycle, null), /no longer/);
const cycleTableTestDir = await mkdtemp(path.join(tmpdir(), "nga-cycle-tables-"));
try {
  execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { readFile, writeFile } from "node:fs/promises";
    import path from "node:path";
    import { getWeeklyReportSettings, moveWeeklyReportTable, saveWeeklyReportSettings } from "./src/lib/weekly-report-settings.ts";
    const fixture = ${JSON.stringify(tableSourceCycle)};
    const directory = process.env.NGA_DATA_DIR;
    const cycleFile = path.join(directory, "weekly-report-cycle-settings.json");
    await writeFile(path.join(directory, "weekly-report-settings.json"), JSON.stringify(fixture));
    const saveCycle = (settings, cycleId) => saveWeeklyReportSettings(
      settings.bkc, settings.teamPlatformCounts, settings.hsdesLink, settings.links,
      settings.cpuColumns, settings.cpuBreakdownTitle, settings.cpuBaseLabels,
      settings.customTables, settings.suites, settings.executionSummaryText,
      settings.cpuAllocationEnabled, cycleId, settings.cpuAllocationPresent, settings.emailSubjectTemplate,
    );
    const b2Subject = "B2 daily {{reportDay}}";
    const b0Subject = "B0 daily {{reportDay}}";
    const customId = "0123456789abcdef0123456789abcdef";
    await writeFile(path.join(directory, "execution-tabs.json"), JSON.stringify([{ id: customId, name: "AP2 A0 Execution", suiteNames: ["A0_suite"], createdAt: "2026-11-01T00:00:00Z", enabled: true }]));
    const custom = await getWeeklyReportSettings(customId);
    assert.equal(custom.emailSubjectTemplate, "AP2 A0 Execution Daily Status Report For {{reportDay}}");
    assert.equal(custom.bkc, fixture.bkc, "existing shared BKC is the fallback for cycles without a value");
    await saveCycle({ ...custom, bkc: "PO BKC", emailSubjectTemplate: "AP2 custom {{reportDay}}" }, customId);
    assert.equal((await getWeeklyReportSettings("b2")).bkc, fixture.bkc, "saving a cycle does not change the legacy fallback");
    await saveCycle({ ...await getWeeklyReportSettings("b2"), bkc: "BKC#50", emailSubjectTemplate: b2Subject }, "b2");
    await saveCycle({ ...await getWeeklyReportSettings("b0"), bkc: "B0 BKC", emailSubjectTemplate: b0Subject }, "b0");
    assert.equal((await getWeeklyReportSettings(customId)).bkc, "PO BKC");
    assert.equal((await getWeeklyReportSettings("b2")).bkc, "BKC#50");
    assert.equal((await getWeeklyReportSettings("b0")).bkc, "B0 BKC");
    assert.equal((await getWeeklyReportSettings("b2")).emailSubjectTemplate, b2Subject);
    assert.equal((await getWeeklyReportSettings("b0")).emailSubjectTemplate, b0Subject);
    assert.equal((await getWeeklyReportSettings(customId)).emailSubjectTemplate, "AP2 custom {{reportDay}}");
    await assert.rejects(async () => saveCycle({ ...await getWeeklyReportSettings("b0"), emailSubjectTemplate: "Missing day" }, "b0"), /reportDay/);
    assert.equal((await getWeeklyReportSettings("b2")).customTables.length, 1);
    assert.deepEqual((await getWeeklyReportSettings("b0")).customTables, [], "legacy custom tables do not leak to another cycle");
    assert.equal((await getWeeklyReportSettings("b0")).cpuAllocationPresent, false);
    assert.equal((await getWeeklyReportSettings("b0")).cpuAllocationEnabled, false);
    await moveWeeklyReportTable("b2", "b0", "summary_table");
    assert.equal((await getWeeklyReportSettings("b2")).bkc, "BKC#50", "moving a table retains the source BKC");
    assert.equal((await getWeeklyReportSettings("b0")).bkc, "B0 BKC", "moving a table retains the target BKC");
    assert.equal((await getWeeklyReportSettings("b2")).emailSubjectTemplate, b2Subject, "moving a table retains the source subject");
    assert.equal((await getWeeklyReportSettings("b0")).emailSubjectTemplate, b0Subject, "moving a table retains the target subject");
    assert.deepEqual((await getWeeklyReportSettings("b2")).customTables, []);
    assert.deepEqual((await getWeeklyReportSettings("b0")).customTables, fixture.customTables);
    const freshTable = { id: "created_in_b0", title: "B0 only", columns: ["Team"], rows: [["BKC"]], enabled: true };
    const target = await getWeeklyReportSettings("b0");
    await saveCycle({ ...target, customTables: [...target.customTables, freshTable] }, "b0");
    assert.equal((await getWeeklyReportSettings("b0")).customTables.length, 2);
    assert.deepEqual((await getWeeklyReportSettings("b2")).customTables, [], "new table stays in its selected cycle");
    await moveWeeklyReportTable("b2", "b0", null);
    assert.equal((await getWeeklyReportSettings("b2")).cpuAllocationPresent, false);
    assert.equal((await getWeeklyReportSettings("b2")).cpuAllocationEnabled, false);
    assert.equal((await getWeeklyReportSettings("b0")).cpuAllocationPresent, true);
    assert.deepEqual((await getWeeklyReportSettings("b0")).teamPlatformCounts, fixture.teamPlatformCounts);
    assert.equal((await getWeeklyReportSettings("b0")).cpuAllocationEnabled, false);
    const beforeInvalidMove = await readFile(cycleFile, "utf8");
    await assert.rejects(() => moveWeeklyReportTable("b0", "b0", "created_in_b0"), /different target/);
    await assert.rejects(() => moveWeeklyReportTable("b0", "b2", "missing"), /no longer/);
    assert.equal(await readFile(cycleFile, "utf8"), beforeInvalidMove, "invalid moves leave storage unchanged");
    await Promise.all([
      moveWeeklyReportTable("b0", "b2", "summary_table"),
      moveWeeklyReportTable("b0", "b2", "created_in_b0"),
    ]);
    assert.deepEqual((await getWeeklyReportSettings("b0")).customTables, []);
    assert.equal((await getWeeklyReportSettings("b2")).customTables.length, 2, "concurrent moves preserve both tables");
    const sameTable = (await getWeeklyReportSettings("b2")).customTables[0];
    await saveCycle({ ...await getWeeklyReportSettings("b0"), customTables: [sameTable] }, "b0");
    await moveWeeklyReportTable("b0", "b2", sameTable.id);
    assert.deepEqual((await getWeeklyReportSettings("b0")).customTables, []);
    assert.equal((await getWeeklyReportSettings("b2")).customTables.length, 2, "identical legacy copies reconcile durably");
    await saveCycle({ ...await getWeeklyReportSettings("b0"), customTables: [{ ...sameTable, rows: [["Changed", "42"]] }] }, "b0");
    await moveWeeklyReportTable("b0", "b2", sameTable.id);
    const collisionTarget = await getWeeklyReportSettings("b2");
    assert.equal(collisionTarget.customTables.length, 3);
    assert.notEqual(collisionTarget.customTables[2].id, sameTable.id);
    assert.deepEqual(collisionTarget.customTables[2].rows, [["Changed", "42"]]);
    await saveCycle(collisionTarget, "b2");
    assert.equal((await getWeeklyReportSettings("b2")).customTables.length, 3, "resolved collisions remain valid across subsequent saves");
  `], { env: { ...process.env, NGA_DATA_DIR: cycleTableTestDir }, encoding: "utf8" });
} finally {
  await rm(cycleTableTestDir, { recursive: true, force: true });
}
assert.equal(canonicalizeSightingDomain("pm_subsystem_validation"), "pv_power_management");
assert.equal(canonicalizeSightingDomain("io_subsystem_validation"), "pv_serial_io");
assert.equal(canonicalizeSightingDomain("managebility_subsystem_validation"), "pv_manageability");
assert.equal(canonicalizeSightingDomain("ras_subsystem_validation"), "pv_ras");
assert.equal(canonicalizeSightingDomain("stability_subsystem_validation"), "pv_reset");
assert.equal(canonicalizeSightingDomain("memory_subsystem_validation"), "pv_memory");
assert.equal(canonicalizeSightingDomain("virtualization_subsystem_validation"), "pv_virtualization");
assert.equal(canonicalizeSightingDomain("unlisted_subsystem_validation"), null);
assert.deepEqual(aggregateHsdesIssueIdsByDomain([
  { id: "sighting-1", report_type: "sighting", team_found: "security_subsystem_validation" },
  { id: "sighting-1", report_type: "sighting", team_found: "security_subsystem_validation" },
  { id: "issue-2", report_type: "test_request", team_found: "security_subsystem_validation" },
  { id: "issue-3", report_type: "presighting", team_found: "pm_subsystem_validation" },
  { id: "issue-4", report_type: "test_request", team_found: "seamless_subsystem_validation" },
  { id: "issue-5", report_type: "sighting", team_found: "io_subsystem_validation" },
  { id: "issue-6", report_type: "presighting", team_found: "managebility_subsystem_validation" },
  { id: "issue-7", report_type: "test_request", team_found: "ras_subsystem_validation" },
  { id: "issue-8", report_type: "sighting", team_found: "stability_subsystem_validation" },
  { id: "issue-9", report_type: "sighting", team_found: "memory_subsystem_validation" },
  { id: "issue-10", report_type: "sighting", team_found: "virtualization_subsystem_validation" },
  { id: "issue-11", report_type: "sighting", team_found: "unlisted_subsystem_validation" },
]), {
  pv_security: 2,
  pv_power_management: 1,
  pv_seamless: 1,
  pv_serial_io: 1,
  pv_manageability: 1,
  pv_ras: 1,
  pv_reset: 1,
  pv_memory: 1,
  pv_virtualization: 1,
});
assert.deepEqual(extractHsdesIssues([
  { id: "type-sighting", report_type: "sighting" },
  { id: "type-presighting", report_type: " presighting " },
  { id: "type-request", report_type: "test_request" },
  { id: "type-missing" },
  { id: "type-invalid", report_type: 42 },
]).map(({ id, reportType }) => ({ id, reportType })), [
  { id: "type-invalid", reportType: "Unknown" },
  { id: "type-missing", reportType: "Unknown" },
  { id: "type-presighting", reportType: "presighting" },
  { id: "type-request", reportType: "test_request" },
  { id: "type-sighting", reportType: "sighting" },
]);
assert.deepEqual(extractHsdesIssuesOlderThan([
  { id: "late-security", title: "Older security issue", team_found: "security_subsystem_validation", status: "open", days_open: "45" },
  { id: "late-security", title: "Duplicate row", team_found: "security_subsystem_validation", status: "open", days_open: "45" },
  { id: "exactly-30", title: "Boundary issue", team_found: "pm_subsystem_validation", status: "open", days_open: "30" },
  { id: "late-other-domain", title: "Older other issue", team_found: "other_team", status: "implemented", days_open: "31" },
]), [
  { id: "late-security", title: "Older security issue", teamFound: "security_subsystem_validation", domain: "pv_security", status: "open", daysOpen: 45 },
  { id: "late-other-domain", title: "Older other issue", teamFound: "other_team", domain: "other_team", status: "implemented", daysOpen: 31 },
]);
const allIssueRecords = [
  { id: "recent-pm", title: "Recently opened PM issue", team_found: "pm_subsystem_validation", status: "open", days_open: "4" },
  { id: "aged-security", title: "Aged security issue", team_found: "security_subsystem_validation", status: "open", days_open: "45" },
  { id: "recent-pm", title: "Duplicate", team_found: "pm_subsystem_validation", status: "open", days_open: "4" },
];
assert.deepEqual(extractHsdesIssues(allIssueRecords).map(({ id, title, domain }) => ({ id, title, domain })), [
  { id: "recent-pm", title: "Recently opened PM issue", domain: "pv_power_management" },
  { id: "aged-security", title: "Aged security issue", domain: "pv_security" },
]);
assert.equal(extractHsdesArticleTitle({ data: [{ title: "Direct HSD article title" }] }), "Direct HSD article title");
assert.equal(extractHsdesArticleTitle({ data: [{ title: " " }] }), null);
assert.deepEqual(extractHsdesArticleDetails({ data: [{ title: " Direct HSD title ", status: " Open ", report_type: " presighting ", "server_platf.bug.days_open": "14" }] }), { title: "Direct HSD title", status: "Open", reportType: "presighting", daysOpen: 14 });
assert.deepEqual(extractHsdesArticleDetails({ data: [{ title: "Direct sighting title", "sighting_central.sighting.days_open": "40" }] }), { title: "Direct sighting title", status: "Unknown", reportType: "Unknown", daysOpen: 40 });
assert.deepEqual(extractHsdesArticleDetails({ data: [{ title: "Direct HSD title" }] }), { title: "Direct HSD title", status: "Unknown", reportType: "Unknown", daysOpen: null });
assert.deepEqual(extractHsdesArticleDetails({ data: [{ title: "SAF SoftLockup", status: "open", "bug.report_type": "sighting", days_open: 0 }] }), { title: "SAF SoftLockup", status: "open", reportType: "sighting", daysOpen: 0 });
assert.equal(extractHsdesArticleDetails({ data: [{ title: "HSD", report_type: "Unknown", "bug.report_type": " presighting " }] })?.reportType, "presighting");
assert.equal(extractHsdesArticleDetails({ data: [{ title: "Namespaced type", "sighting_central.sighting.report_type": "sighting" }] })?.reportType, "sighting");
assert.equal(extractHsdesArticleDetails({ data: [{ title: "Nested type", report_type: { name: "test_request" } }] })?.reportType, "test_request");
assert.equal(normalizeHsdesReportType("Unknown", "", { value: "presighting" }), "presighting");
assert.equal(extractHsdesIssues([{ id: "namespaced-issue", "server_platf.bug.report_type": "sighting" }])[0].reportType, "sighting");
let articleDetailAttempts = 0;
const retriedArticleDetails = await fetchHsdesArticleDetails(["12345678901"], {
  fetchDetail: async () => {
    articleDetailAttempts += 1;
    return { title: "Retry fixture", status: "Open", reportType: articleDetailAttempts === 1 ? "Unknown" : "presighting", daysOpen: 3 };
  },
  wait: async () => undefined,
});
assert.equal(articleDetailAttempts, 2, "Unknown article report type triggers one delayed retry");
assert.equal(retriedArticleDetails["12345678901"].reportType, "presighting");
assert.deepEqual(extractHsdesIssuesOlderThan(allIssueRecords).map(({ id }) => id), ["aged-security"]);
const pagedIssueRecords = Array.from({ length: 20001 }, (_, index) => ({ id: `paged-${index + 1}` }));
const pageStarts = [];
const collectedHsdesRecords = await collectHsdesQueryPages(async (startAt, maxResults) => {
  pageStarts.push(startAt);
  return { total: pagedIssueRecords.length, data: pagedIssueRecords.slice(startAt - 1, startAt - 1 + maxResults) };
});
assert.equal(collectedHsdesRecords.length, pagedIssueRecords.length);
assert.equal(pageStarts.length, 21);
assert.equal(pageStarts[0], 1);
assert.equal(pageStarts.at(-1), 20001);
assert.deepEqual(normalizeTeamPlatformCounts([{ team: "Team A", x1: 2, x4: 3 }]), [{ team: "Team A", x1: 2, x4: 3 }]);
assert.deepEqual(normalizeCpuColumns([" X2 ", "X8"]), ["X2", "X8"]);
assert.deepEqual(normalizeCpuColumns(["X4-B1", "Total"]), ["X4-B1", "Total"]);
assert.equal(normalizeCpuColumns(["Total", "total"]), null);
assert.deepEqual(normalizeTeamPlatformCounts([
  { team: "BKC", x1: 6, x4: 0, extraCounts: [2, 8] },
  { team: "All Teams", x1: 35, x4: 16, extraCounts: [71, 122] },
], ["X4-B1", "Total"]), [
  { team: "BKC", x1: 6, x4: 0, extraCounts: [2, 8] },
  { team: "All Teams", x1: 35, x4: 16, extraCounts: [71, 122] },
]);
assert.equal(normalizeCpuColumns(["x1"]), null);
assert.equal(normalizeCpuColumns(["X2", "x2"]), null);
assert.deepEqual(normalizeTeamPlatformCounts([{ team: "Team A", x1: 2, x4: 3, extraCounts: [4, 5] }], ["X2", "X8"]), [{ team: "Team A", x1: 2, x4: 3, extraCounts: [4, 5] }]);
assert.equal(normalizeTeamPlatformCounts([{ team: "Team A", x1: 2, x4: 3, extraCounts: [4] }], ["X2", "X8"]), null);
assert.equal(normalizeTeamPlatformCounts([{ team: "Team A", x1: -1, x4: 0 }]), null);
assert.equal(normalizeTeamPlatformCounts([{ team: "Team A", x1: 0, x4: 0 }, { team: "team a", x1: 1, x4: 1 }]), null);
const reportHtml = renderReportHtml({
  meta: {
    runId: "test-run", capturedAt: "2026-10-09T00:00:00Z", filter: { value: "Test Suite" },
    filterVerified: true, appliedCondition: [], stateColumn: "State", warnings: [], durationMs: 0,
  },
  summary: attemptedSummary,
});
assert.match(reportHtml, /Execution Attempted = Passed \+ Failed \+ reruns.*NOT RUN/);
assert.match(reportHtml, /<span>Execution Attempted<\/span><b>3<\/b><small>75%<\/small>/);
assert.match(reportHtml, /<span>Passed<\/span><b>1<\/b><small>25%<\/small>/);
assert.match(reportHtml, /<span>Failed<\/span><b>1<\/b><small>25%<\/small>/);
assert.match(reportHtml, /<span>Blocked<\/span><b>0<\/b><small>0%<\/small>/);
assert.doesNotMatch(reportHtml, /<span>(?:Pass|Fail|Blocked) rate<\/span>/);

const bucketNames = [
  "15019970627",
  "hsd_16031656538",
  "presighting_16031994288",
  "hsd_16031581796_txt_and_tdx",
  "need_to_change_cmdline_parameter",
  "gh_pr_9677_fisher_tests_update",
  "targeted_channel_didnt_failover",
  "debug_ras_in_triage",
  "debug_ras_in_triage; hsd_16031581796_txt_and_tdx",
];
const bucketRows = bucketNames.map((bucketName, index) => ({
  ...rows[0], id: `bucket-${index}`, bucket: "Failed", state: "Failed", domain: "pv_security", bucketName,
}));
const bucketSummary = summarize([...bucketRows, { ...rows[0], id: "unbucketed", bucket: "Failed", domain: "pv_security" }]);
assert.equal(bucketSummary.bucketized, 10);
assert.equal(bucketSummary.bucketizedWithHsd, 5);
assert.equal(bucketSummary.bucketizedUnderTriage, 4);
assert.equal(bucketSummary.bucketizedNoHsd, 1);
assert.equal(bucketSummary.bucketizedWithoutHsd, bucketSummary.bucketizedUnderTriage);
assert.equal(bucketSummary.byDomain[0].bucketizedWithHsd + bucketSummary.byDomain[0].bucketizedUnderTriage + bucketSummary.byDomain[0].bucketizedNoHsd, bucketSummary.byDomain[0].bucketized);

const octoberWeeks = getWorkWeeks(new Date("2026-10-08T06:00:00Z"));
const mondayRange = getISTDayRange("2026-10-19");
assert.equal(isWorkWeekKey("2026-WW42"), true);
const validBackupBundle = { format: "nga-execution-tracker-backup", version: 1, createdAt: "2026-11-16T00:00:00.000Z", categories: ["execution"], files: [{ path: "latest.json", content: "{}" }] };
assert.equal(validateDataBackup(validBackupBundle).files.length, 1, "valid backup bundles are accepted");
const customTabId = "0123456789abcdef0123456789abcdef";
assert.equal(validateDataBackup({ ...validBackupBundle, files: [
  { path: "execution-tabs.json", content: JSON.stringify([{ id: customTabId, name: "Custom", suiteNames: ["Suite A"], createdAt: "2026-11-16T00:00:00.000Z" }]) },
  { path: "execution-menu-order.json", content: JSON.stringify(["b2", customTabId, "b0"]) },
  { path: `execution-tab-data/${customTabId}.json`, content: JSON.stringify({ run: null, abortedRows: [], abortedSuiteNames: [], abortedFetchedAt: null }) },
] }).files.length, 3, "custom tab definitions, snapshots, and submenu order are valid execution backup files");
const weeklyBackupBundle = { ...validBackupBundle, categories: ["weeklyReports"], files: [
  { path: "weekly-report-settings.json", content: "{}" },
  { path: "weekly-report-cycle-settings.json", content: "{}" },
  { path: "weekly-reports/2026-11-15--b2.json", content: "{}" },
  { path: "weekly-reports/2026-11-15--0123456789abcdef0123456789abcdef.json", content: "{}" },
] };
assert.equal(validateDataBackup(weeklyBackupBundle).files.length, 4, "cycle settings and cycle-specific report history are valid Weekly Report backup files");
assert.throws(() => validateDataBackup({ ...validBackupBundle, files: [{ path: "../admin-users.json", content: "[]" }] }), /unsupported or duplicate path|unsafe file path/);
assert.throws(() => validateDataBackup({ ...validBackupBundle, files: [{ path: "ngai-token.json", content: "{}" }] }), /unsupported or duplicate path|unsafe file path/);
assert.throws(() => validateDataBackup({ ...validBackupBundle, categories: ["appSettings"], files: [{ path: "ngai-auth.json", content: "{}" }] }), /unsupported or duplicate path|unsafe file path/, "Entra credentials are excluded from backups");
assert.equal(isWorkWeekKey("2027-WW01"), true);
assert.equal(isWorkWeekKey("2026-WW00"), false);
assert.equal(isWorkWeekKey("../2026-WW42"), false);
assert.equal(isDailyReportDate("2026-10-19"), true);
assert.equal(isDailyReportDate("2026-02-30"), false);
assert.equal(isSavedReportKey("2026-10-19"), true);
assert.equal(makeCycleReportKey("2026-11-15", "b2"), "2026-11-15--b2");
assert.deepEqual(parseCycleReportKey("2026-11-15--b2"), { periodKey: "2026-11-15", cycleId: "b2" });
assert.equal(isSavedReportKey("2026-11-15--0123456789abcdef0123456789abcdef"), true);
assert.equal(isSavedReportKey("2026-WW46--b0"), true);
assert.equal(isSavedReportKey("2026-11-15--../../latest"), false);
const reportSnapshotTestDir = await mkdtemp(path.join(tmpdir(), "nga-report-snapshots-"));
try {
  execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { saveDailyReport, loadSavedWeeklyReport, listSavedReportKeys, makeCycleReportKey } from "./src/lib/saved-weekly-reports.ts";
    import { runDailyWeeklyReportCheck } from "./src/lib/daily-weekly-report-scheduler.ts";
    import { DEFAULT_DASHBOARD_SETTINGS } from "./src/lib/dashboard-settings.ts";
    import { getISTDayRange } from "./src/lib/work-weeks.ts";
    const base = ${JSON.stringify(weeklyReport)};
    const cycles = ["b0", "b2", "0123456789abcdef0123456789abcdef"].map((id) => ({ id, name: id, suiteNames: [id + "_suite"] }));
    const date = "2026-11-16";
    const snapshot = (cycle, day = date) => ({ ...base, from: getISTDayRange(day).from.toISOString(), to: new Date(getISTDayRange(day).from.getTime() + 3600000).toISOString(), executionCycleId: cycle.id, suites: cycle.suiteNames, isCurrentDaySnapshot: true });
    for (const cycle of cycles) {
      await saveDailyReport(makeCycleReportKey(date, cycle.id), snapshot(cycle));
      assert.equal((await loadSavedWeeklyReport(makeCycleReportKey(date, cycle.id))).executionCycleId, cycle.id);
    }
    assert.equal((await listSavedReportKeys()).length, 3, "snapshots have independent cycle keys");
    await saveDailyReport(makeCycleReportKey(date, "b2"), { ...snapshot(cycles[1]), latestPassed: 222 });
    assert.equal((await loadSavedWeeklyReport(makeCycleReportKey(date, "b2"))).latestPassed, 222, "recreating replaces the same cycle snapshot");
    assert.notEqual((await loadSavedWeeklyReport(makeCycleReportKey(date, "b0"))).latestPassed, 222, "recreating one cycle leaves other cycles untouched");
    await saveDailyReport(makeCycleReportKey("2026-11-14", "b2"), snapshot(cycles[1], "2026-11-14"));
    await saveDailyReport(makeCycleReportKey("2026-11-15", "b2"), { ...base, to: getISTDayRange("2026-11-15").to.toISOString(), executionCycleId: "b2" });
    const generated = [];
    const dependencies = {
      listSavedReportKeys, loadSavedWeeklyReport, saveDailyReport,
      listWeeklyReportCycles: async () => cycles,
      generateCompleteWeeklyReport: async (suites, from, to, cycle) => {
        generated.push({ id: cycle.id, from: from.toISOString(), to: to.toISOString() });
        return { ...base, suites, from: from.toISOString(), to: to.toISOString(), executionCycleId: cycle.id };
      },
    };
    await runDailyWeeklyReportCheck(new Date("2026-11-16T18:34:00.000Z"), dependencies);
    assert.equal(generated.length, 0, "snapshots are not finalized before 12:05 AM IST");
    await runDailyWeeklyReportCheck(new Date("2026-11-16T18:35:00.000Z"), dependencies);
    assert.equal(generated.length, 4, "all cycles and an older unfinished snapshot are finalized");
    for (const cycle of cycles) {
      const report = await loadSavedWeeklyReport(makeCycleReportKey(date, cycle.id));
      assert.equal(report.isCurrentDaySnapshot, false);
      assert.equal(report.from, getISTDayRange(date).from.toISOString());
      assert.equal(report.to, getISTDayRange(date).to.toISOString(), "EOD replaces a snapshot with the full-day report");
    }
    assert.equal((await loadSavedWeeklyReport(makeCycleReportKey("2026-11-14", "b2"))).isCurrentDaySnapshot, false, "unfinished older snapshots are not hidden by newer finals");
    await runDailyWeeklyReportCheck(new Date("2026-11-16T18:36:00.000Z"), dependencies);
    assert.equal(generated.length, 4, "already finalized reports are not regenerated");
    await saveDailyReport(makeCycleReportKey("2026-11-18", "b0"), snapshot(cycles[0], "2026-11-18"));
    await runDailyWeeklyReportCheck(new Date("2026-11-16T18:37:00.000Z"), dependencies);
    assert.equal(generated.length, 4, "future snapshots do not change the finalization starting point");
    assert.equal((await loadSavedWeeklyReport(makeCycleReportKey("2026-11-18", "b0"))).isCurrentDaySnapshot, true);
    await saveDailyReport(makeCycleReportKey("2026-11-17", "b0"), snapshot(cycles[0], "2026-11-17"));
    await runDailyWeeklyReportCheck(new Date("2026-11-17T18:35:00.000Z"), {
      ...dependencies,
      generateCompleteWeeklyReport: async (...args) => {
        if (args[3].id === "b0") throw new Error("Expected test finalization failure");
        return dependencies.generateCompleteWeeklyReport(...args);
      },
    });
    assert.equal((await loadSavedWeeklyReport(makeCycleReportKey("2026-11-17", "b0"))).isCurrentDaySnapshot, true, "a generation failure leaves the snapshot loadable");
    const originalNow = Date.now;
    Date.now = () => originalNow() + 300001;
    try { await runDailyWeeklyReportCheck(new Date("2026-11-17T18:40:00.000Z"), dependencies); }
    finally { Date.now = originalNow; }
    assert.equal((await loadSavedWeeklyReport(makeCycleReportKey("2026-11-17", "b0"))).isCurrentDaySnapshot, false, "failed finalization is retried and replaces the snapshot");
    const catchUpDates = [];
    await runDailyWeeklyReportCheck(new Date("2026-11-20T18:35:00.000Z"), {
      ...dependencies,
      listWeeklyReportCycles: async () => [cycles[0]],
      listSavedReportKeys: async () => [makeCycleReportKey("2026-11-18", "b0")],
      loadSavedWeeklyReport: async () => snapshot(cycles[0], "2026-11-18"),
      generateCompleteWeeklyReport: async (suites, from, to, cycle) => {
        catchUpDates.push(from.toISOString());
        return { ...base, suites, from: from.toISOString(), to: to.toISOString(), executionCycleId: cycle.id };
      },
      saveDailyReport: async () => {},
    });
    assert.deepEqual(catchUpDates, ["2026-11-18", "2026-11-19", "2026-11-20"].map((day) => getISTDayRange(day).from.toISOString()), "the first snapshot also anchors missing-day catch-up");
    const disabledCycleGenerated = [];
    const skippedCycles = [];
    await runDailyWeeklyReportCheck(new Date("2026-11-21T18:35:00.000Z"), {
      ...dependencies,
      listSavedReportKeys: async () => [],
      loadSavedWeeklyReport: async () => null,
      getDashboardSettings: async () => ({ ...DEFAULT_DASHBOARD_SETTINGS, autoDailyReportByCycle: { b0: false } }),
      markDailyReportSkippedThrough: async (cycleId, date) => skippedCycles.push([cycleId, date]),
      generateCompleteWeeklyReport: async (suites, from, to, cycle) => {
        disabledCycleGenerated.push({ id: cycle.id, from: from.toISOString() });
        return { ...base, suites, from: from.toISOString(), to: to.toISOString(), executionCycleId: cycle.id };
      },
      saveDailyReport: async () => {},
    });
    assert.deepEqual(disabledCycleGenerated.map(({ id }) => id), ["b2", "0123456789abcdef0123456789abcdef"], "only enabled cycles are generated automatically");
    assert.deepEqual(skippedCycles, [["b0", "2026-11-21"]], "disabled cycles record skipped dates for future catch-up control");
    const resumedCycleDates = [];
    await runDailyWeeklyReportCheck(new Date("2026-11-23T18:35:00.000Z"), {
      ...dependencies,
      listSavedReportKeys: async () => [makeCycleReportKey("2026-11-18", "b0")],
      loadSavedWeeklyReport: async () => ({ isCurrentDaySnapshot: false }),
      getDashboardSettings: async () => ({ ...DEFAULT_DASHBOARD_SETTINGS, autoDailyReportByCycle: {}, dailyReportSkippedThroughByCycle: { b0: "2026-11-21" } }),
      generateCompleteWeeklyReport: async (suites, from, to, cycle) => {
        if (cycle.id === "b0") resumedCycleDates.push(from.toISOString());
        return { ...base, suites, from: from.toISOString(), to: to.toISOString(), executionCycleId: cycle.id };
      },
      saveDailyReport: async () => {},
    });
    assert.deepEqual(resumedCycleDates, ["2026-11-21T18:30:00.000Z", "2026-11-22T18:30:00.000Z"], "re-enabled cycles generate enabled dates but do not backfill dates intentionally skipped while disabled");
  `], { env: { ...process.env, NGA_DATA_DIR: reportSnapshotTestDir }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} finally {
  await rm(reportSnapshotTestDir, { recursive: true, force: true });
}
assert.equal(getDailyReportLabel("2026-10-19"), "WW43.1");
const hsdSnapshotTestDir = await mkdtemp(path.join(tmpdir(), "nga-hsd-snapshots-"));
try {
  execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { completeWeeklyReportHsdDetails, fetchWeeklyReportHsdDetails } from "./src/lib/weekly-report-service.ts";
    import { mergeWeeklyReportHsdDetails, missingWeeklyReportHsdIds } from "./src/lib/weekly-report-hsd-details.ts";
    import { saveDailyReport, loadSavedWeeklyReport, saveWeeklyReportHsdDetails } from "./src/lib/saved-weekly-reports.ts";
    const base = ${JSON.stringify(weeklyReport)};
    const ids = Array.from({ length: 30 }, (_, index) => String(16030000000 + index));
    const fixture = {
      ...base, generatedAt: "2026-11-16T15:00:00.000Z", executionCycleId: "b2",
      hsdesIssues: [], hsdFailureTitles: {}, hsdFailureStatuses: {}, hsdFailureReportTypes: {}, hsdFailureDaysOpen: {},
      hsdFailureSummaries: ids.map((hsdId) => ({ hsdId, failedRuns: 1, domains: [{ domain: "pv_security", failedRuns: 1 }] })),
    };
    let active = 0, maximumActive = 0, calls = 0;
    const fetchDetails = async ([id]) => {
      calls++; active++; maximumActive = Math.max(maximumActive, active);
      await Promise.resolve(); active--;
      return { [id]: { title: "Title " + id, status: "open", reportType: "sighting", daysOpen: Number(id) - Number(ids[0]) } };
    };
    const complete = await completeWeeklyReportHsdDetails(fixture, fetchDetails);
    assert.equal(calls, 30, "every linked HSD is enriched, including IDs with fewer than five failed runs");
    assert.ok(maximumActive <= 25, "lookups remain bounded for reports with more than 25 HSDs");
    assert.equal(complete.hsdFailureDaysOpen[ids[0]], 0, "zero days open is preserved");
    assert.deepEqual(missingWeeklyReportHsdIds(complete), []);
    const withoutReportTypes = { ...complete, hsdFailureReportTypes: {} };
    assert.deepEqual(missingWeeklyReportHsdIds(withoutReportTypes), [], "a missing report type uses the display default and does not trigger a retry");
    assert.deepEqual(missingWeeklyReportHsdIds({ ...complete, hsdFailureReportTypes: Object.fromEntries(ids.map((id) => [id, "Unknown"])) }), [], "saved Unknown report types do not trigger a retry");
    await completeWeeklyReportHsdDetails(withoutReportTypes, async () => { throw new Error("a missing report type alone must not trigger a lookup"); });
    const missingStatus = { ...withoutReportTypes, hsdFailureStatuses: { ...withoutReportTypes.hsdFailureStatuses, [ids[0]]: "Unknown" } };
    assert.deepEqual(missingWeeklyReportHsdIds(missingStatus), [ids[0]], "a genuinely missing status still triggers a retry");
    const missingDays = { ...withoutReportTypes, hsdFailureDaysOpen: { ...withoutReportTypes.hsdFailureDaysOpen, [ids[1]]: null } };
    assert.deepEqual(missingWeeklyReportHsdIds(missingDays), [ids[1]], "missing days open still triggers a retry");
    const key = "2026-11-16--b2";
    await saveDailyReport(key, complete);
    const loaded = await loadSavedWeeklyReport(key);
    assert.deepEqual(loaded, complete, "saved report retains all enriched HSD fields");
    await completeWeeklyReportHsdDetails(loaded, async () => { throw new Error("a complete snapshot must not refetch HSD details"); });
    assert.equal(calls, 30);
    const partial = await completeWeeklyReportHsdDetails(fixture, async (batch) => {
      if (batch[0] === ids[29]) throw new Error("Expected single-ID failure");
      return fetchDetails(batch);
    });
    assert.equal(Object.keys(partial.hsdFailureTitles).length, 29, "one failure does not discard the successful HSD details");
    assert.match(partial.sightingWarning, new RegExp(ids[29]));
    const invalidDetails = { hsdFailureTitles: { [ids[0]]: "Not found" }, hsdFailureStatuses: { [ids[0]]: "Unknown" }, hsdFailureReportTypes: { [ids[0]]: "Unknown" } };
    assert.deepEqual(mergeWeeklyReportHsdDetails(complete, invalidDetails), complete, "failed refresh placeholders never erase known values");
    const recovered = mergeWeeklyReportHsdDetails({ ...fixture, hsdesIssues: [{ id: ids[0], title: "Query title", status: "complete", reportType: "test_request", daysOpen: 4 }] }, {});
    assert.equal(recovered.hsdFailureTitles[ids[0]], "Query title", "query-provided details are copied into snapshot maps");
    assert.equal(recovered.hsdFailureStatuses[ids[0]], "complete");
    await saveDailyReport(key, fixture);
    await saveDailyReport("2026-11-16--b0", { ...fixture, executionCycleId: "b0" });
    const detailsFor = (id) => ({ hsdFailureTitles: { [id]: complete.hsdFailureTitles[id] }, hsdFailureStatuses: { [id]: "open" }, hsdFailureReportTypes: { [id]: "sighting" }, hsdFailureDaysOpen: { [id]: complete.hsdFailureDaysOpen[id] } });
    await Promise.all([
      saveWeeklyReportHsdDetails(key, fixture.generatedAt, detailsFor(ids[0])),
      saveWeeklyReportHsdDetails(key, fixture.generatedAt, detailsFor(ids[1])),
    ]);
    const patched = await loadSavedWeeklyReport(key);
    assert.equal(patched.hsdFailureTitles[ids[0]], complete.hsdFailureTitles[ids[0]]);
    assert.equal(patched.hsdFailureTitles[ids[1]], complete.hsdFailureTitles[ids[1]], "concurrent browser batches both persist");
    assert.deepEqual((await loadSavedWeeklyReport("2026-11-16--b0")).hsdFailureTitles, {}, "HSD enrichment stays in the requested cycle");
    assert.equal(patched.generatedAt, fixture.generatedAt);
    assert.deepEqual(patched.hsdFailureSummaries, fixture.hsdFailureSummaries);
    const newer = { ...fixture, generatedAt: "2026-11-16T16:00:00.000Z", latestPassed: 99 };
    await Promise.all([saveWeeklyReportHsdDetails(key, fixture.generatedAt, detailsFor(ids[2])), saveDailyReport(key, newer)]);
    assert.deepEqual(await loadSavedWeeklyReport(key), newer, "a regenerated report wins over enrichment of its old version");
    await saveWeeklyReportHsdDetails(key, fixture.generatedAt, detailsFor(ids[3]));
    assert.deepEqual(await loadSavedWeeklyReport(key), newer, "a late lookup cannot overwrite a newer snapshot");
    await assert.rejects(() => saveWeeklyReportHsdDetails("../invalid", fixture.generatedAt, {}), /valid saved report/);
    const partialLookup = await fetchWeeklyReportHsdDetails([ids[0], ids[1]], async ([id]) => {
      if (id === ids[1]) throw new Error("Expected lookup failure");
      return fetchDetails([id]);
    });
    assert.deepEqual(partialLookup.failedIds, [ids[1]]);
    assert.equal(partialLookup.hsdFailureTitles[ids[0]], complete.hsdFailureTitles[ids[0]]);
  `], { env: { ...process.env, NGA_DATA_DIR: hsdSnapshotTestDir }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} finally {
  await rm(hsdSnapshotTestDir, { recursive: true, force: true });
}
assert.equal(getDailyReportLabel("2026-10-24"), "WW43.6");
assert.equal(getDailyReportLabel("2026-10-25"), "WW43.7");
assert.equal(mondayRange.from.toISOString(), "2026-10-18T18:30:00.000Z");
assert.equal(mondayRange.to.toISOString(), "2026-10-19T18:30:00.000Z");
assert.equal(octoberWeeks.year, 2026);
assert.equal(octoberWeeks.weeks[0].label, "WW41");
assert.equal(octoberWeeks.weeks[0].from.toISOString(), "2026-10-04T18:30:00.000Z");
assert.equal(octoberWeeks.weeks[0].to.toISOString(), "2026-10-08T06:00:00.000Z");
assert.equal(octoberWeeks.weeks[1].label, "WW40");
assert.equal(octoberWeeks.weeks[1].to.toISOString(), "2026-10-04T18:30:00.000Z");
assert.equal(octoberWeeks.weeks.at(-1).label, "WW01");
const newYearWeeks = getWorkWeeks(new Date("2020-12-31T20:00:00Z"));
assert.equal(newYearWeeks.year, 2020);
assert.equal(newYearWeeks.weeks[0].label, "WW53");

console.log(`OK - ${cases.length} bucket cases + harvest/summarize checks passed`);
