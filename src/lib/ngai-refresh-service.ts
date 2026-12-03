import { getLatestVersion, saveAbortedSnapshot, saveLatestIfChanged } from "./store";
import { getRefreshSettings, getRefreshStatus, markRefreshCompleted, markRefreshCycleCompleted, saveRefreshSuites } from "./refresh-settings";
import { loadAbortedTests, loadTestRunQuery } from "./test-run-data";
import { getCustomExecutionTab, getCustomExecutionTabVersion, loadCustomExecutionTabSnapshot, saveCustomExecutionTabAborted, saveCustomExecutionTabRun, updateCustomExecutionTabSuites } from "./execution-tabs";
import { normalizeSuiteNames } from "./normalize";
import { getDashboardSettings } from "./dashboard-settings";
import { hasP1TargetSuite, summarizeP1Tests, type P1Snapshot } from "./p1-tagged";
import { fetchP1TaggedTestLines } from "./p1-tagged-nga";
import type { NetworkOverride } from "./proxy";
import type { RunResult } from "./types";

let refreshQueue = Promise.resolve();

export async function refreshNGAiData(
  suiteInput: string | string[] | undefined,
  options: { network?: NetworkOverride; persist?: boolean; rememberSuites?: boolean; refreshAborted?: boolean; customTabId?: string; cycleId?: string; markSchedule?: boolean } = {},
) {
  const previous = refreshQueue;
  let release!: () => void;
  refreshQueue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    const customTab = options.customTabId ? await getCustomExecutionTab(options.customTabId) : null;
    if (options.customTabId && !customTab) throw new TypeError("Custom execution tab not found.");
    const suiteNames = normalizeSuiteNames(suiteInput ?? customTab?.suiteNames);
    if (customTab && suiteNames.length === 0) throw new TypeError("Add at least one suite to this execution tab.");
    const result = await loadTestRunQuery(suiteNames, options.network);
    const statusCapturedAt = new Date().toISOString();
    let p1Snapshot: P1Snapshot | undefined;
    let p1Error: string | undefined;
    if (customTab && options.persist && result.rows.length > 0 && hasP1TargetSuite(customTab.suiteNames) && hasP1TargetSuite(suiteNames)) {
      const previousP1 = (await loadCustomExecutionTabSnapshot(customTab.id))?.run?.p1Snapshot;
      try {
        const p1Enabled = (await getDashboardSettings()).p1TableCycleId === customTab.id && customTab.enabled;
        if (p1Enabled) {
          if (result.warnings.length) throw new Error("Execution snapshot is incomplete.");
          const lines = await fetchP1TaggedTestLines(options.network);
          p1Snapshot = summarizeP1Tests(lines, result.rows, new Date().toISOString(), statusCapturedAt);
        } else if (previousP1) {
          p1Snapshot = { ...previousP1, stale: true, warning: "P1 data was not refreshed for this snapshot." };
        }
      } catch {
        p1Error = "P1 data could not be refreshed. The previous P1 snapshot is shown when available.";
        if (previousP1) p1Snapshot = { ...previousP1, stale: true, warning: p1Error };
      }
    }
    let changed = false;
    let runId: string | null = null;
    let version = customTab ? await getCustomExecutionTabVersion(customTab.id) : await getLatestVersion();
    if (options.rememberSuites && customTab) {
      await updateCustomExecutionTabSuites(customTab.id, suiteNames);
      version = await getCustomExecutionTabVersion(customTab.id);
    }

    if (options.persist && result.rows.length > 0) {
      const run: RunResult = {
        meta: {
          runId: `ngai-${Date.now()}`,
          capturedAt: new Date().toISOString(),
          url: result.url,
          filter: { entity: "TestLine", field: "Suite", operator: "Equal", value: suiteNames.join("\n") },
          source: "network",
          stateColumn: "State",
          gridUnlocked: true,
          filterVerified: true,
          appliedCondition: ["TestLine", "Suite", "Equal"],
          reportedTotal: result.loaded,
          durationMs: 0,
          warnings: result.warnings,
          observedEndpoints: result.url ? [result.url] : [],
          sampleRecord: result.rows[0]?.raw ?? null,
        },
        rows: result.rows,
        summary: result.summary,
        ...(p1Snapshot ? { p1Snapshot } : {}),
        ...(p1Error ? { p1Error } : {}),
      };
      const saved = customTab
        ? await saveCustomExecutionTabRun(customTab.id, run)
        : await saveLatestIfChanged(run);
      changed = saved.changed;
      runId = saved.run.meta.runId;
      version = saved.version;
      if (options.rememberSuites) {
        if (!customTab) await saveRefreshSuites(suiteNames);
      }

      if (options.refreshAborted && changed) {
        try {
          const aborted = await loadAbortedTests(suiteNames, options.network);
          if (customTab) await saveCustomExecutionTabAborted(customTab.id, suiteNames, aborted.rows);
          else await saveAbortedSnapshot(suiteNames, aborted.rows);
        } catch (error) {
          console.error("Automatic NGAi aborted-test refresh failed:", error instanceof Error ? error.message : error);
        }
      }
    }

    const settings = await getRefreshSettings();
    const cycleId = options.cycleId ?? options.customTabId;
    const refreshStatus = options.markSchedule === false
      ? await getRefreshStatus()
      : cycleId
        ? await markRefreshCycleCompleted(settings, cycleId)
        : await markRefreshCompleted(settings.intervalSeconds);
    return { ...result, ...(p1Snapshot ? { p1Snapshot } : {}), ...(p1Error ? { p1Error } : {}), changed, runId, version, ...refreshStatus };
  } finally {
    release();
  }
}