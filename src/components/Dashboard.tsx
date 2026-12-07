"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, CheckCircle2, ChevronDown, ChevronRight, Clock, Download as DownloadIcon, Info, ListChecks, PlayCircle, Plus, ShieldBan, Trash2, X, XCircle } from "lucide-react";
import type { RunResult, Summary, TestRow } from "@/lib/types";
import { formatValidationGroupName, normalizeSuiteNames } from "@/lib/normalize";
import { summarize } from "@/lib/summarize";
import { DATA_PROVIDER_KEY, readNgaiNetworkOverride, type DataProvider } from "@/lib/provider";
import { THEME_KEY } from "@/lib/theme";
import { buildReportFilename } from "@/lib/report-html";
import { B0_SUITES, B2_SUITES, isSuiteSelectedForProfile, type ExecutionProfile } from "@/lib/execution-suites";
import type { CustomExecutionTab } from "@/lib/execution-tabs";
import { useAppRole } from "@/components/auth-context";
import { useRefreshSchedule } from "@/components/refresh-context";
import { cacheSessionValue } from "@/lib/session-cache";
import { P1_TARGET_SUITE, hasP1TargetSuite } from "@/lib/p1-tagged";

const SUITE_INPUT_KEY = "nga-suite-name-input";
const NGAI_RUN_KEY = "nga-ngai-last-run";
const NGAI_ABORTED_KEY = "nga-ngai-aborted-cache";
const LATEST_EXECUTED_DISPLAY_LIMIT = 50;
const DEFAULT_PROFILE_SUITES: Record<ExecutionProfile, string[]> = {
  b0: [B0_SUITES.P1, B0_SUITES.P2],
  b2: [B2_SUITES.P1, B2_SUITES.P2],
};

function suiteMatchesProfile(suite: string, profile: ExecutionProfile) {
  return new RegExp(`_B${profile.slice(1)}_`, "i").test(suite);
}

function suiteMatchesDashboard(suite: string, profile: ExecutionProfile | null, configuredSuites: string[]) {
  if (profile) return suiteMatchesProfile(suite, profile);
  const key = suite.trim().toLowerCase();
  return configuredSuites.some((configured) => configured.trim().toLowerCase() === key);
}

function runMatchesDashboard(run: RunResult | null | undefined, profile: ExecutionProfile | null, configuredSuites: string[]) {
  if (!run) return false;
  return normalizeSuiteNames([run.meta.filter.value, ...run.rows.map((row) => row.suite)])
    .some((suite) => suiteMatchesDashboard(suite, profile, configuredSuites));
}

function filterAbortedRowsForSuites(rows: TestRow[], suites: string[], profile: ExecutionProfile | null) {
  return rows.filter((row) => profile
    ? suiteMatchesProfile(row.suite, profile) && isSuiteSelectedForProfile(row.suite, suites, profile)
    : suiteMatchesDashboard(row.suite, null, suites));
}

const pctOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

function Card({
  label,
  value,
  detail,
  tone = "text-[var(--text)]",
  iconTone = "bg-slate-100 text-slate-500",
  cardTone = "bg-[var(--surface)] border-[var(--border)]",
  icon: Icon,
  onClick,
  info,
}: {
  label: string;
  value: string | number;
  detail?: string;
  tone?: string;
  iconTone?: string;
  cardTone?: string;
  icon?: typeof ListChecks;
  onClick?: () => void;
  info?: string;
}) {
  const infoId = info ? `card-info-${label.toLowerCase().replace(/\s+/g, "-")}` : undefined;
  return (
    <div
      className={`flex items-center gap-3 rounded-2xl border p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${cardTone}${info ? " relative group" : ""}`}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-haspopup={onClick ? "dialog" : undefined}
      aria-label={info ? `${label}: ${value}` : undefined}
      aria-describedby={infoId}
      onClick={onClick}
      onKeyDown={onClick ? (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onClick();
        }
      } : undefined}
    >
      {info && <>
        <Info className="absolute right-2 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
        <span id={infoId} role="tooltip" className="pointer-events-none invisible absolute bottom-full right-0 z-20 mb-2 w-56 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--text)] shadow-lg group-hover:visible group-focus-visible:visible">{info}</span>
      </>}
      {Icon && (
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconTone}`}>
          <Icon className="h-5 w-5" />
        </div>
      )}
      <div>
        <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">{label}</div>
        <div className={`mt-0.5 text-2xl font-bold tabular-nums ${tone}`}>{value}</div>
        {detail && <div className={`mt-0.5 text-xs font-semibold tabular-nums ${tone}`}>{detail}</div>}
      </div>
    </div>
  );
}

export default function Dashboard({ profile, customTab }: { profile?: ExecutionProfile; customTab?: CustomExecutionTab }) {
  const dashboardProfile = customTab ? null : profile ?? "b0";
  const configuredSuites = customTab?.suiteNames ?? DEFAULT_PROFILE_SUITES[dashboardProfile ?? "b0"];
  const customSuffix = customTab ? `-custom-${customTab.id}` : dashboardProfile === "b0" ? "" : `-${dashboardProfile}`;
  const suiteInputKey = `${SUITE_INPUT_KEY}${customSuffix}`;
  const runCacheKey = `${NGAI_RUN_KEY}${customSuffix}`;
  const abortedCacheKey = `${NGAI_ABORTED_KEY}${customSuffix}`;
  // Restored lazily in an effect (not during render) so the client's first render matches SSR - reading
  // sessionStorage synchronously during the initial render/state-initializers caused a hydration mismatch.
  const restoredNgaiRef = useRef<{ suiteName?: string; suiteNames?: string[]; run: RunResult } | null>(null);
  const isAdmin = useAppRole() === "admin";
  const refreshContext = useRefreshSchedule();
  const setSharedRefreshSchedule = refreshContext?.setSchedule;
  const abortedSnapshotKey = useRef("");

  const [run, setRun] = useState<RunResult | null>(null);
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  const [nextRefreshAt, setNextRefreshAt] = useState<number | null>(null);
  const [checkedDataSuites, setCheckedDataSuites] = useState<string[]>([]);
  const [abortedRows, setAbortedRows] = useState<TestRow[]>([]);
  const [runs, setRuns] = useState<string[]>([]);
  const [suiteStateRestored, setSuiteStateRestored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suiteNames, setSuiteNames] = useState<string[]>([]);
  const [suiteDraft, setSuiteDraft] = useState("");
  const [provider, setProvider] = useState<DataProvider>("ngai");
  const [persisted, setPersisted] = useState(true);
  const [abortFrom, setAbortFrom] = useState(() => new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10));
  const [abortTo, setAbortTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [abortDomainFilter, setAbortDomainFilter] = useState("");
  const [testFrom, setTestFrom] = useState("");
  const [testTo, setTestTo] = useState("");
  const [executedDomainFilter, setExecutedDomainFilter] = useState("");
  const [executedTestlineFilter, setExecutedTestlineFilter] = useState("");
  const [executedStatusFilter, setExecutedStatusFilter] = useState<"" | "Passed" | "Failed">("");
  const [testDetailsOpen, setTestDetailsOpen] = useState(false);
  const [testDetailsKind, setTestDetailsKind] = useState<"not-run" | "in-progress">("not-run");
  const [notRunTab, setNotRunTab] = useState<"not-run" | "yet-to-attempt">("not-run");
  const [notRunDomainFilter, setNotRunDomainFilter] = useState("");
  const [expandedDomain, setExpandedDomain] = useState<string | null>(null);
  const [expandedP1Domain, setExpandedP1Domain] = useState<string | null>(null);
  const notRunDialogRef = useRef<HTMLDialogElement>(null);
  const [refreshIntervalSeconds, setRefreshIntervalSeconds] = useState(0);
  const [dashboardSettings, setDashboardSettings] = useState<{ showManualAborts: boolean; p1TableCycleId: string | null }>({ showManualAborts: false, p1TableCycleId: null });

  const cacheProfileRun = useCallback((nextRun: RunResult | null) => {
    setRun(nextRun);
    try {
      cacheSessionValue(runCacheKey, nextRun ? { run: nextRun } : null);
    } catch {
      // Keep the dashboard usable when browser storage is unavailable.
    }
  }, [runCacheKey]);

  useEffect(() => {
    if (!testDetailsOpen) return;
    const dialog = notRunDialogRef.current;
    if (!dialog) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [testDetailsOpen]);

  const load = useCallback(async (runId?: string) => {
    const params = new URLSearchParams();
    if (customTab) {
      params.set("customTabId", customTab.id);
      if (runId) params.set("runId", runId);
    } else if (runId) params.set("runId", runId);
    else if (provider === "ngai") params.set("profile", dashboardProfile ?? "b0");
    const query = params.toString();
    const res = await fetch(`/api/runs${query ? `?${query}` : ""}`);
    const data = (await res.json()) as { run: RunResult | null; runs: string[]; version: string | null; nextRefreshAt: number | null; intervalSeconds: number };
    setRuns(data.runs);
    const restoredRun = restoredNgaiRef.current?.run;
    const selectedRun = runId
      ? data.run
      : runMatchesDashboard(data.run, dashboardProfile, configuredSuites) || (Boolean(customTab) && Boolean(data.run))
        ? data.run
        : runMatchesDashboard(restoredRun, dashboardProfile, configuredSuites) ? restoredRun ?? null : null;
    cacheProfileRun(selectedRun);
    setLatestVersion(data.version);
    setNextRefreshAt(data.nextRefreshAt);
    setRefreshIntervalSeconds(data.intervalSeconds);
    setPersisted(selectedRun ? selectedRun.meta.source !== "network" : false);
  }, [cacheProfileRun, customTab, dashboardProfile, configuredSuites, provider]);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(runCacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { suiteName?: string; suiteNames?: string[]; run: RunResult };
        restoredNgaiRef.current = parsed;
        setRun(parsed.run);
        setPersisted(false);
      }
    } catch {
      /* ignore corrupt cache */
    }
    try {
      const raw = window.sessionStorage.getItem(abortedCacheKey);
      if (raw) {
        const cached = JSON.parse(raw) as { suiteName?: string; suiteNames?: string[]; rows: TestRow[] };
        setAbortedRows(filterAbortedRowsForSuites(cached.rows, cached.suiteNames ?? cached.suiteName?.split("\n") ?? configuredSuites, dashboardProfile));
      }
    } catch {
      /* ignore corrupt cache */
    }
    let savedSuites: string | null = null;
    try {
      savedSuites = window.sessionStorage.getItem(suiteInputKey);
    } catch {}
    setSuiteNames(normalizeSuiteNames(
      savedSuites ?? restoredNgaiRef.current?.suiteNames ?? restoredNgaiRef.current?.suiteName ?? configuredSuites,
    ));
    setSuiteStateRestored(true);
    void load();
  }, [abortedCacheKey, configuredSuites, dashboardProfile, load, runCacheKey, suiteInputKey]);

  useEffect(() => {
    if (!suiteStateRestored) return;
    try {
      window.sessionStorage.setItem(suiteInputKey, suiteNames.join("\n"));
    } catch {}
  }, [suiteInputKey, suiteNames, suiteStateRestored]);

  const selectedSuiteNames = normalizeSuiteNames([...suiteNames, suiteDraft]);
  const autoRefreshSuites = useMemo(
    () => suiteNames.length > 0
      ? suiteNames
      : run?.meta.source === "network"
        ? normalizeSuiteNames(run.meta.filter.value)
        : [],
    [suiteNames, run?.meta.source, run?.meta.filter.value],
  );

  const addSuiteNames = (values: string[]) => {
    setSuiteNames((current) => normalizeSuiteNames([...current, ...values]));
    setSuiteDraft("");
  };

  const addSuiteDraft = () => {
    const values = normalizeSuiteNames(suiteDraft);
    if (values.length) addSuiteNames(values);
  };

  useEffect(() => {
    const stored = window.localStorage.getItem(DATA_PROVIDER_KEY);
    if (stored === "sso" || stored === "ngai") setProvider(stored);
    const onStorage = (e: StorageEvent) => {
      if (e.key === DATA_PROVIDER_KEY && (e.newValue === "sso" || e.newValue === "ngai")) setProvider(e.newValue);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadDashboardSettings = async () => {
      try {
        const response = await fetch("/api/settings/dashboard", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { showManualAborts?: boolean; p1TableCycleId?: string | null };
        if (!cancelled) setDashboardSettings({ showManualAborts: data.showManualAborts === true, p1TableCycleId: data.p1TableCycleId ?? null });
      } catch {
        // Keep manual aborts hidden if shared settings are temporarily unavailable.
      }
    };
    void loadDashboardSettings();
    const timer = window.setInterval(() => void loadDashboardSettings(), 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const capture = async (headless: boolean, suites?: string[]) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/scrape", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ headless, suiteNames: suites }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Capture failed");
      setRun(data as RunResult);
      setPersisted(true);
      window.sessionStorage.removeItem(runCacheKey);
      await load((data as RunResult).meta.runId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const captureNgai = async () => {
    const suites = selectedSuiteNames;
    if (suiteDraft.trim()) setSuiteNames(suites);
    setSuiteDraft("");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/test-run-data", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ suiteNames: suites, persist: true, customTabId: customTab?.id, cycleId: customTab?.id ?? dashboardProfile ?? "b0", ...readNgaiNetworkOverride() }),
      });
      const data = (await res.json()) as {
        error?: string;
        url?: string;
        summary?: Summary;
        rows?: TestRow[];
        warnings?: string[];
        runId?: string;
        version?: string | null;
        nextRefreshAt?: number | null;
        p1Snapshot?: RunResult["p1Snapshot"];
        p1Error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "NGAi query failed");
      const rows = data.rows ?? [];
      const adapted: RunResult = {
        meta: {
          runId: data.runId ?? `ngai-${Date.now()}`,
          capturedAt: new Date().toISOString(),
          url: data.url ?? "",
          filter: { entity: "TestLine", field: "Suite", operator: "Equal", value: suites.join("\n") },
          source: "network",
          stateColumn: "State",
          gridUnlocked: true,
          filterVerified: true,
          appliedCondition: ["TestLine", "Suite", "Equal"],
          reportedTotal: rows.length,
          durationMs: 0,
          warnings: data.warnings ?? [],
          observedEndpoints: data.url ? [data.url] : [],
          sampleRecord: rows[0]?.raw ?? null,
        },
        rows,
        summary: data.summary as Summary,
        ...(data.p1Snapshot ? { p1Snapshot: data.p1Snapshot } : {}),
        ...(data.p1Error ? { p1Error: data.p1Error } : {}),
      };
      setRun(adapted);
      setPersisted(false);
      setLatestVersion(data.version ?? null);
      setNextRefreshAt(data.nextRefreshAt ?? null);
      // Don't cache a zero-match result (usually a typo'd suite name) - otherwise it keeps
      // auto-restoring on reload, hiding the input box's real value and blocking new attempts.
      if (rows.length > 0) {
        cacheSessionValue(runCacheKey, { suiteNames: suites, run: adapted });
      } else {
        cacheSessionValue(runCacheKey, null);
      }
      await loadAbortedTests(suites);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const loadAbortedTests = async (suites: string[]) => {
    try {
      const res = await fetch("/api/aborted-tests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ suiteNames: suites, customTabId: customTab?.id, ...readNgaiNetworkOverride() }),
      });
      const data = (await res.json()) as { error?: string; rows?: TestRow[]; suiteNames?: string[] };
      if (!res.ok) throw new Error(data.error ?? "Could not load aborted tests");
      const rows = filterAbortedRowsForSuites(data.rows ?? [], suites, dashboardProfile);
      setAbortedRows(rows);
      cacheSessionValue(abortedCacheKey, { suiteNames: suites, rows });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    if (!run || run.meta.stateColumn !== "State" || autoRefreshSuites.length === 0) return;
    const requestKey = `${run.meta.runId}:${autoRefreshSuites.join("\n")}`;
    if (abortedSnapshotKey.current === requestKey) return;
    abortedSnapshotKey.current = requestKey;
    let cancelled = false;
    void (async () => {
      try {
        const customQuery = customTab ? `?customTabId=${encodeURIComponent(customTab.id)}` : "";
        const response = await fetch(`/api/aborted-tests${customQuery}`, { cache: "no-store" });
        if (!response.ok) return;
        const snapshot = (await response.json()) as { rows?: TestRow[]; suiteNames?: string[]; hasSnapshot?: boolean };
        if (cancelled) return;
        const rows = filterAbortedRowsForSuites(snapshot.rows ?? [], autoRefreshSuites, dashboardProfile);
        setAbortedRows(rows);
        cacheSessionValue(abortedCacheKey, { suiteNames: autoRefreshSuites, rows });
        const cachedSuites = new Set((snapshot.suiteNames ?? []).map((suite) => suite.toLowerCase()));
        if (isAdmin && (!snapshot.hasSnapshot || autoRefreshSuites.some((suite) => !cachedSuites.has(suite.toLowerCase())))) {
          await loadAbortedTests(autoRefreshSuites);
        }
      } catch (cause) {
        if (!cancelled && isAdmin) setError(cause instanceof Error ? cause.message : "Could not load shared aborted tests.");
      }
    })();
    return () => { cancelled = true; };
  }, [abortedCacheKey, run?.meta.runId, run?.meta.stateColumn, isAdmin, autoRefreshSuites, customTab, dashboardProfile]);

  useEffect(() => {
    setSharedRefreshSchedule?.({ nextRefreshAt, intervalSeconds: refreshIntervalSeconds });
  }, [setSharedRefreshSchedule, nextRefreshAt, refreshIntervalSeconds]);

  useEffect(() => {
    let checking = false;
    const checkForUpdate = async () => {
      if (checking) return;
      checking = true;
      try {
        const profileQuery = customTab
          ? `&customTabId=${encodeURIComponent(customTab.id)}`
          : provider === "ngai" ? `&profile=${dashboardProfile}` : "";
        const checkResponse = await fetch(`/api/runs?checkOnly=1${profileQuery}`, { cache: "no-store" });
        if (!checkResponse.ok) return;
        const check = (await checkResponse.json()) as { version: string | null; nextRefreshAt: number | null; intervalSeconds: number };
        setNextRefreshAt(check.nextRefreshAt);
        setRefreshIntervalSeconds(check.intervalSeconds);
        if (!check.version || check.version === latestVersion) return;
        const latestResponse = await fetch(`/api/runs?latestOnly=1${profileQuery}`, { cache: "no-store" });
        if (!latestResponse.ok) return;
        const data = (await latestResponse.json()) as { run: RunResult | null; version: string | null; nextRefreshAt: number | null; intervalSeconds: number; tab?: CustomExecutionTab };
        if (customTab) {
          const nextSuites = data.tab?.suiteNames ?? (data.run ? normalizeSuiteNames(data.run.meta.filter.value) : configuredSuites);
          setSuiteNames(nextSuites);
          if (data.run) {
            cacheProfileRun(data.run);
            setPersisted(data.run.meta.source !== "network");
          }
          const abortedResponse = await fetch(`/api/aborted-tests?customTabId=${encodeURIComponent(customTab.id)}`, { cache: "no-store" });
          if (abortedResponse.ok) {
            const aborted = (await abortedResponse.json()) as { rows?: TestRow[]; suiteNames?: string[] };
            const rows = filterAbortedRowsForSuites(aborted.rows ?? [], nextSuites, null);
            setAbortedRows(rows);
            cacheSessionValue(abortedCacheKey, { suiteNames: nextSuites, rows });
          }
        } else if (runMatchesDashboard(data.run, dashboardProfile, configuredSuites)) {
          cacheProfileRun(data.run);
          setPersisted(data.run!.meta.source !== "network");
        }
        setLatestVersion(data.version);
        setNextRefreshAt(data.nextRefreshAt);
        setRefreshIntervalSeconds(data.intervalSeconds);
      } catch {
        // Keep the last known snapshot visible if the server is temporarily unavailable.
      } finally {
        checking = false;
      }
    };
    const timer = window.setInterval(() => void checkForUpdate(), 5000);
    return () => window.clearInterval(timer);
  }, [cacheProfileRun, latestVersion, customTab, dashboardProfile, configuredSuites, provider]);

  const availableSuites = useMemo(() => run
    ? normalizeSuiteNames([run.meta.filter.value, ...run.rows.map((row) => row.suite)])
      .filter((suite) => suiteMatchesDashboard(suite, dashboardProfile, suiteNames.length ? suiteNames : configuredSuites))
    : [], [configuredSuites, dashboardProfile, run, suiteNames]);

  useEffect(() => {
    setCheckedDataSuites(availableSuites);
  }, [availableSuites]);

  const checkedSuiteKeys = useMemo(
    () => new Set(checkedDataSuites.map((suite) => suite.toLowerCase())),
    [checkedDataSuites],
  );

  // Older saved runs have no suite name; their numbers aren't tied to any suite, so show zeros instead.
  const runHasSuite = normalizeSuiteNames(run?.meta.filter.value).length > 0;

  const visibleRows = useMemo(() => {
    if (!runHasSuite || availableSuites.length === 0) return [];
    const rows = run?.rows ?? [];
    return rows.filter((row) => suiteMatchesDashboard(row.suite, dashboardProfile, availableSuites) && checkedSuiteKeys.has(row.suite.trim().toLowerCase()));
  }, [run, runHasSuite, availableSuites, checkedSuiteKeys, dashboardProfile]);

  const visibleSummary = useMemo(
    () => run ? summarize(visibleRows) : undefined,
    [run, visibleRows],
  );
  const displayedRun = run
    ? {
        ...run,
        rows: visibleRows,
        summary: visibleSummary,
        meta: {
          ...run.meta,
          filter: { ...run.meta.filter, value: checkedDataSuites.join("\n") },
        },
      }
    : null;
  const allSuitesSelected = availableSuites.length > 0 && checkedDataSuites.length === availableSuites.length;
  const showP1Table = Boolean(customTab?.enabled && customTab.id === dashboardSettings.p1TableCycleId && hasP1TargetSuite(customTab.suiteNames));
  const p1SuiteSelected = checkedSuiteKeys.has(P1_TARGET_SUITE.toLowerCase());
  const p1Snapshot = run?.p1Snapshot?.suite.toLowerCase() === P1_TARGET_SUITE.toLowerCase() ? run.p1Snapshot : undefined;
  const p1Totals = p1Snapshot?.domains.reduce((total, domain) => ({
    total: total.total + domain.total, passed: total.passed + domain.passed, failed: total.failed + domain.failed,
    blocked: total.blocked + domain.blocked, inProgress: total.inProgress + domain.inProgress,
    notRun: total.notRun + domain.notRun, other: total.other + domain.other, unavailable: total.unavailable + domain.unavailable,
  }), { total: 0, passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 0, other: 0, unavailable: 0 });

  const downloadReport = async () => {
    if (!displayedRun) return;
    setError(null);
    try {
      const abortRangeLabel = [
        abortFrom || abortTo ? `${abortFrom || "earliest"} to ${abortTo || "latest"}` : "",
        abortDomainFilter ? `domain: ${formatValidationGroupName(abortDomainFilter)}` : "",
      ].filter(Boolean).join("; ");
      const testRangeLabel = testFrom || testTo ? `${testFrom || "earliest"} to ${testTo || "latest"}` : "";
      const theme = window.localStorage.getItem(THEME_KEY) ?? undefined;
      const res = await fetch("/api/report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ run: displayedRun, abortedRows: filteredAbortedRows, abortRangeLabel, theme, latestExecutedRows: displayedExecutedRows, latestExecutedTotal: latestExecutedRows.length, testRangeLabel }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Could not generate report");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = buildReportFilename(displayedRun.meta.filter.value);
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const s = run ? visibleSummary : undefined;
  const failRatePct = s ? pctOf(s.failed, s.tests) : 0;
  const blockedRatePct = s ? pctOf(s.blocked, s.tests) : 0;
  const notRunRows = visibleRows.filter((row) => row.bucket === "Not Run");
  const yetToAttemptRows = notRunRows.filter((row) => row.rerunIndex == null || row.rerunIndex <= 0);
  const notRunDomainOptions = [...new Set(notRunRows.map((row) => row.domain?.trim() ? `domain:${row.domain.trim()}` : "unmapped"))]
    .sort((left, right) => {
      const leftLabel = left === "unmapped" ? "Unmapped" : formatValidationGroupName(left.slice("domain:".length));
      const rightLabel = right === "unmapped" ? "Unmapped" : formatValidationGroupName(right.slice("domain:".length));
      return leftLabel.localeCompare(rightLabel);
    });
  const matchesNotRunDomain = (row: TestRow) => !notRunDomainFilter || (
    notRunDomainFilter === "unmapped" ? !row.domain?.trim() : row.domain?.trim() === notRunDomainFilter.slice("domain:".length)
  );
  const filteredNotRunRows = notRunRows.filter(matchesNotRunDomain);
  const filteredYetToAttemptRows = yetToAttemptRows.filter(matchesNotRunDomain);
  const yetToAttemptCount = yetToAttemptRows.length;
  const yetToAttemptPct = s ? pctOf(yetToAttemptCount, s.tests) : 0;
  const inProgressDetails = testDetailsKind === "in-progress";
  const testDetailsTitle = inProgressDetails ? "In Progress Tests" : "Not Run Tests";
  const testDetailsRows = inProgressDetails
    ? visibleRows.filter((row) => row.bucket === "In Progress")
    : notRunTab === "not-run" ? filteredNotRunRows : filteredYetToAttemptRows;

  const setLast7Days = () => {
    const to = new Date();
    const from = new Date(to.getTime() - 6 * 24 * 60 * 60 * 1000);
    setAbortFrom(from.toISOString().slice(0, 10));
    setAbortTo(to.toISOString().slice(0, 10));
  };

  const setTestLast7Days = () => {
    const to = new Date();
    const from = new Date(to.getTime() - 6 * 24 * 60 * 60 * 1000);
    setTestFrom(from.toISOString().slice(0, 10));
    setTestTo(to.toISOString().slice(0, 10));
  };

  const domainResolvedAbortedRows = useMemo(() => {
    const domainByTestline = new Map<string, string>();
    for (const r of run?.rows ?? []) {
      if (r.domain && r.testline) domainByTestline.set(r.testline, r.domain);
    }
    return abortedRows.map((r) => r.domain ? r : { ...r, domain: domainByTestline.get(r.testline) ?? "" });
  }, [abortedRows, run]);

  const dateFilteredAbortedRows = useMemo(() => {
    if (!runHasSuite) return [];
    const fromMs = abortFrom ? new Date(abortFrom).getTime() : null;
    const toMs = abortTo ? new Date(abortTo).getTime() + 24 * 60 * 60 * 1000 - 1 : null;
    return domainResolvedAbortedRows.filter((r) => {
      if (dashboardProfile
        ? !suiteMatchesProfile(r.suite, dashboardProfile) || !isSuiteSelectedForProfile(r.suite, checkedDataSuites, dashboardProfile)
        : !suiteMatchesDashboard(r.suite, null, checkedDataSuites)) return false;
      if (!fromMs && !toMs) return true;
      if (!r.date) return false;
      const ms = new Date(r.date).getTime();
      if (Number.isNaN(ms)) return false;
      if (fromMs != null && ms < fromMs) return false;
      if (toMs != null && ms > toMs) return false;
      return true;
    });
  }, [runHasSuite, domainResolvedAbortedRows, abortFrom, abortTo, checkedDataSuites, dashboardProfile]);

  const visibleAbortedRows = useMemo(
    () => dashboardSettings.showManualAborts ? dateFilteredAbortedRows : dateFilteredAbortedRows.filter((row) => row.abortStep && row.abortStep !== "Aborted Manually"),
    [dateFilteredAbortedRows, dashboardSettings.showManualAborts],
  );
  const abortedDomains = useMemo(() => [...new Set(visibleAbortedRows
    .map((row) => row.domain)
    .filter((domain): domain is string => Boolean(domain)))].sort(), [visibleAbortedRows]);
  const filteredAbortedRows = useMemo(
    () => abortDomainFilter ? visibleAbortedRows.filter((row) => row.domain === abortDomainFilter) : visibleAbortedRows,
    [visibleAbortedRows, abortDomainFilter],
  );

  const abortedByStep = useMemo(() => {
    const byStep = new Map<string, TestRow[]>();
    for (const r of filteredAbortedRows) {
      const key = r.abortStep || "Aborted Manually";
      const list = byStep.get(key);
      if (list) list.push(r);
      else byStep.set(key, [r]);
    }
    return {
      total: filteredAbortedRows.length,
      steps: [...byStep.entries()]
        .map(([step, rows]) => ({
          step,
          count: rows.length,
          rows: [...rows].sort((a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime()),
        }))
        .sort((a, b) => b.count - a.count),
    };
  }, [filteredAbortedRows]);

  const [expandedAbortSteps, setExpandedAbortSteps] = useState<Set<string>>(() => new Set());
  const toggleAbortStep = (step: string) => {
    setExpandedAbortSteps((prev) => {
      const next = new Set(prev);
      if (next.has(step)) next.delete(step);
      else next.add(step);
      return next;
    });
  };

  const latestExecutedRows = useMemo(() => {
    const fromMs = testFrom ? new Date(testFrom).getTime() : null;
    const toMs = testTo ? new Date(testTo).getTime() + 24 * 60 * 60 * 1000 - 1 : null;
    const executed = visibleRows.filter((r) => r.bucket === "Passed" || r.bucket === "Failed");
    const filtered = executed.filter((r) => {
      if (!fromMs && !toMs) return true;
      if (!r.date) return false;
      const ms = new Date(r.date).getTime();
      if (Number.isNaN(ms)) return false;
      if (fromMs != null && ms < fromMs) return false;
      if (toMs != null && ms > toMs) return false;
      return true;
    });
    return [...filtered].sort((a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime());
  }, [visibleRows, testFrom, testTo]);

  const filteredExecutedRows = useMemo(() => {
    const domainQuery = executedDomainFilter.trim().toLowerCase();
    const testlineQuery = executedTestlineFilter.trim().toLowerCase();
    return latestExecutedRows.filter((row) => {
      if (domainQuery && !(row.domain ?? "").toLowerCase().includes(domainQuery)) return false;
      if (testlineQuery && !row.testline.toLowerCase().includes(testlineQuery)) return false;
      if (executedStatusFilter && row.bucket !== executedStatusFilter) return false;
      return true;
    });
  }, [latestExecutedRows, executedDomainFilter, executedTestlineFilter, executedStatusFilter]);
  const hasExecutedFilters = Boolean(testFrom || testTo || executedDomainFilter.trim() || executedTestlineFilter.trim() || executedStatusFilter);
  const displayedExecutedRows = useMemo(
    () => hasExecutedFilters ? filteredExecutedRows : filteredExecutedRows.slice(0, LATEST_EXECUTED_DISPLAY_LIMIT),
    [filteredExecutedRows, hasExecutedFilters],
  );
  const filteredExecutedPassCount = filteredExecutedRows.filter((row) => row.bucket === "Passed").length;
  const filteredExecutedFailCount = filteredExecutedRows.filter((row) => row.bucket === "Failed").length;

  return (
    <div className="mx-auto max-w-7xl">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-[var(--border)] bg-gradient-to-r from-[var(--header-from)] via-[var(--surface)] to-[var(--surface)] p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100 text-sky-600">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[var(--text)]">{customTab?.name ?? "NGA Execution Progress"}</h1>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              {run
                ? `${run.meta.filter.entity} / ${run.meta.filter.field} / ${run.meta.filter.operator} /`
                : "TestLine / Suite / Equal /"}{" "}
                <code className="rounded-md bg-[var(--surface-alt)] px-1.5 py-0.5 text-xs text-[var(--text-muted)]">
                {checkedDataSuites.length ? checkedDataSuites.join("\n") : suiteNames.length ? suiteNames.join("\n") : run?.meta.filter.value ??
                  "Oak_Stream_Platform_1_DMR-Platform_Beta-PAIV-Platform-AP1_Beta_Regression_Cycle"}
              </code>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
          <div className="flex min-h-10 min-w-[min(100%,20rem)] flex-1 flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 shadow-sm focus-within:border-slate-400 focus-within:ring-2 focus-within:ring-slate-200">
            {suiteNames.map((suite) => (
              <span key={suite.toLowerCase()} className="inline-flex max-w-full items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-alt)] py-1 pl-2 pr-1 text-sm text-[var(--text)]">
                <span className="max-w-64 truncate" title={suite}>{suite}</span>
                <button
                  type="button"
                  aria-label={`Remove suite ${suite}`}
                  title={`Remove ${suite}`}
                  onClick={() => setSuiteNames((current) => current.filter((value) => value.toLowerCase() !== suite.toLowerCase()))}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--border)] hover:text-[var(--text)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
            <input
              type="text"
              value={suiteDraft}
              onChange={(event) => setSuiteDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  addSuiteDraft();
                }
              }}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData("text");
                if (/\r?\n/.test(pasted)) {
                  event.preventDefault();
                  addSuiteNames(pasted.split(/\r?\n/));
                }
              }}
              placeholder="Type or paste suite name"
              aria-label="Suite name"
              className="min-w-48 flex-1 border-0 bg-transparent px-1 py-1 text-sm text-[var(--text)] outline-none placeholder:text-[var(--text-muted)]"
            />
            {suiteNames.length > 0 && (
              <button
                type="button"
                aria-label="Clear all suites"
                title="Clear all suites"
                onClick={() => setSuiteNames([])}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-alt)] hover:text-[var(--text)]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            {suiteDraft.trim() && (
              <button
                type="button"
                aria-label="Add suite"
                title="Add suite"
                onClick={addSuiteDraft}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-[var(--accent)] text-[var(--accent-text)]"
              >
                <Plus className="h-4 w-4" />
              </button>
            )}
          </div>
          )}
          <select
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] shadow-sm"
            value={run?.meta.runId ?? ""}
            onChange={(e) => void load(e.target.value)}
          >
            {!runs.length && <option value="">no runs yet</option>}
            {runs.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          {isAdmin && <button
            onClick={() => {
              if (customTab || provider === "ngai") {
                void captureNgai();
                return;
              }
              setSuiteNames(selectedSuiteNames);
              setSuiteDraft("");
              void capture(false, selectedSuiteNames);
            }}
            disabled={busy || (!customTab && provider === "sso" && selectedSuiteNames.length === 0)}
            className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-text)] shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Capturing…" : customTab || provider === "ngai" ? "Load NGAi data" : "Capture (visible)"}
          </button>}
          {persisted && allSuitesSelected && (
            <a
              href={`/api/report${run ? `?runId=${run.meta.runId}` : ""}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--text)] shadow-sm transition hover:opacity-80"
            >
              HTML report
            </a>
          )}
          {run && (
            <button
              type="button"
              onClick={() => void downloadReport()}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--text)] shadow-sm transition hover:opacity-80"
            >
              <DownloadIcon className="h-4 w-4" />
              Download
            </button>
          )}
        </div>
      </header>

      <aside role="note" aria-labelledby="refresh-policy-notice-title" className="mb-5 flex items-start gap-3 rounded-xl border border-[var(--border)] border-l-4 border-l-[var(--accent)] bg-[var(--header-from)] px-4 py-3.5 shadow-sm">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--accent)]">
          <Info className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 id="refresh-policy-notice-title" className="text-sm font-semibold text-[var(--text)]">Notice: Automatic Refresh Interval Updated</h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--text-muted)]">To improve system stability and optimize server performance, automatic data refresh intervals have been adjusted to 15–30 minutes, depending on the selected tab.</p>
        </div>
      </aside>

      {availableSuites.length > 0 && (
        <fieldset aria-label="Filter dashboard by loaded suite" className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Loaded suites</legend>
          {availableSuites.map((suite) => (
            <label key={suite.toLowerCase()} className="inline-flex max-w-full cursor-pointer items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)]">
              <input
                type="checkbox"
                checked={checkedSuiteKeys.has(suite.toLowerCase())}
                onChange={(event) => setCheckedDataSuites((current) => event.target.checked
                  ? normalizeSuiteNames([...current, suite])
                  : current.filter((value) => value.toLowerCase() !== suite.toLowerCase()))}
                className="h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
              <span className="max-w-[min(70vw,32rem)] truncate" title={suite}>{suite}</span>
            </label>
          ))}
          <span className="ml-auto text-xs tabular-nums text-[var(--text-muted)]">
            {checkedDataSuites.length} / {availableSuites.length} selected
          </span>
        </fieldset>
      )}

      {error && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 shadow-sm">
          {error}
        </div>
      )}

      {!run && !busy && (
        <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-10 text-center text-[var(--text-muted)] shadow-sm">
          No data captured yet. Click <b>Capture</b> to open NGA, apply the filter, press
          Search and collect the loaded records.
        </div>
      )}

      {run && s && (
        <>
          {!run.meta.filterVerified && (
            <section className="mb-4 rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 shadow-sm">
              <b>Filter did not verify — these numbers are not trustworthy.</b>
              <div className="mt-1">
                Applied row read back as:{" "}
                <code className="rounded bg-red-100 px-1.5 py-0.5">
                  {run.meta.appliedCondition.join(" / ") || "(empty)"}
                </code>
              </div>
            </section>
          )}
          <p className="mb-4 border-l-[3px] border-[#d7a02b] bg-[#fff6d6] px-3 py-2 text-sm leading-relaxed text-[#594416]" role="note">
            Note: <strong>Execution Attempted = Passed + Failed + reruns</strong> created for failed tests that are now moved to <strong>NOT RUN</strong>.
          </p>

          {!!run.meta.warnings.length && (
            <section className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 shadow-sm">
              <b>Capture warnings — numbers may be unreliable</b>
              <ul className="mt-2 list-disc pl-5">
                {run.meta.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </section>
          )}

          <section className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-7">
            <Card label="Total tests" value={s.tests} icon={ListChecks} iconTone="bg-slate-200 text-slate-600" cardTone="bg-[var(--surface-alt)] border-[var(--border)]" />
            <Card label="Execution Attempted" value={s.executionAttempted} detail={`${pctOf(s.executionAttempted, s.tests)}%`} tone="text-[var(--card-progress-label)]" icon={PlayCircle} iconTone="bg-sky-100 text-sky-600" cardTone="bg-[var(--card-progress-bg)] border-[var(--card-progress-border)]" />
            <Card label="Passed" value={s.passed} detail={`${s.passRatePct}%`} tone="text-[var(--card-pass-label)]" icon={CheckCircle2} iconTone="bg-green-100 text-green-600" cardTone="bg-[var(--card-pass-bg)] border-[var(--card-pass-border)]" />
            <Card label="Failed" value={s.failed} detail={`${failRatePct}%`} tone="text-[var(--card-fail-label)]" icon={XCircle} iconTone="bg-red-100 text-red-600" cardTone="bg-[var(--card-fail-bg)] border-[var(--card-fail-border)]" />
            <Card label="Blocked" value={s.blocked} detail={`${blockedRatePct}%`} tone="text-[var(--card-blocked-label)]" icon={ShieldBan} iconTone="bg-amber-100 text-amber-600" cardTone="bg-[var(--card-blocked-bg)] border-[var(--card-blocked-border)]" />
            <Card label="In progress" value={s.inProgress} tone="text-[var(--card-progress-label)]" icon={Clock} iconTone="bg-sky-100 text-sky-600" cardTone="bg-[var(--card-progress-bg)] border-[var(--card-progress-border)]" info="Click to view in-progress test details." onClick={() => { setTestDetailsKind("in-progress"); setTestDetailsOpen(true); }} />
            <Card label="Not run" value={s.notRun} detail={`Yet to attempt: ${yetToAttemptCount} (${yetToAttemptPct}%)`} tone="text-[var(--text-muted)]" icon={PlayCircle} iconTone="bg-slate-200 text-slate-600" cardTone="bg-[var(--surface-alt)] border-[var(--border)]" info="Click to view Not Run and yet-to-attempt test details." onClick={() => { setTestDetailsKind("not-run"); setNotRunTab("not-run"); setNotRunDomainFilter(""); setTestDetailsOpen(true); }} />
            {s.other > 0 && <Card label="Other" value={s.other} tone="text-[var(--card-violet-label)]" cardTone="bg-[var(--card-violet-bg)] border-[var(--card-violet-border)]" />}
          </section>

          <dialog
            ref={notRunDialogRef}
            aria-labelledby="not-run-dialog-title"
            onCancel={() => setTestDetailsOpen(false)}
            onClose={() => setTestDetailsOpen(false)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setTestDetailsOpen(false);
              }
            }}
            onClick={(event) => { if (event.target === event.currentTarget) setTestDetailsOpen(false); }}
            className="fixed inset-0 m-auto max-h-[80dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0 text-[var(--text)] shadow-xl backdrop:bg-black/50"
          >
            <div className="flex max-h-[80dvh] flex-col">
              <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
                <h2 id="not-run-dialog-title" className="text-base font-semibold">{testDetailsTitle}</h2>
                <button type="button" onClick={() => setTestDetailsOpen(false)} aria-label={`Close ${testDetailsTitle}`} title="Close" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-alt)]">
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </header>
              {!inProgressDetails && <div role="tablist" aria-label="Not Run test lists" className="flex shrink-0 gap-1 border-b border-[var(--border)] px-4 pt-2">
                {([
                  ["not-run", `Not Run (${filteredNotRunRows.length})`],
                  ["yet-to-attempt", `Yet to attempt (${filteredYetToAttemptRows.length})`],
                ] as const).map(([tab, label]) => (
                  <button
                    key={tab}
                    id={`not-run-tab-${tab}`}
                    type="button"
                    role="tab"
                    aria-selected={notRunTab === tab}
                    aria-controls="not-run-test-panel"
                    tabIndex={notRunTab === tab ? 0 : -1}
                    onClick={() => setNotRunTab(tab)}
                    onKeyDown={(event) => {
                      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                      event.preventDefault();
                      const nextTab = event.key === "Home" ? "not-run" : event.key === "End" ? "yet-to-attempt" : tab === "not-run" ? "yet-to-attempt" : "not-run";
                      setNotRunTab(nextTab);
                      document.getElementById(`not-run-tab-${nextTab}`)?.focus();
                    }}
                    className={`min-h-10 border-b-2 px-3 py-2 text-sm font-medium ${notRunTab === tab ? "border-[var(--accent)] text-[var(--accent)]" : "border-transparent text-[var(--text-muted)] hover:text-[var(--text)]"}`}
                  >{label}</button>
                ))}
              </div>}
              {!inProgressDetails && <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-[var(--border)] px-4 py-2">
                <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-muted)]">Domain
                  <select value={notRunDomainFilter} onChange={(event) => setNotRunDomainFilter(event.target.value)} aria-label="Filter Not Run tests by domain" className="h-9 max-w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-sm text-[var(--text)]">
                    <option value="">All domains</option>
                    {notRunDomainOptions.map((option) => <option key={option} value={option}>{option === "unmapped" ? "Unmapped" : formatValidationGroupName(option.slice("domain:".length))}</option>)}
                  </select>
                </label>
                <span className="text-xs tabular-nums text-[var(--text-muted)]" role="status">Showing {testDetailsRows.length} {testDetailsRows.length === 1 ? "testline" : "testlines"}</span>
              </div>}
              <div id="not-run-test-panel" role={inProgressDetails ? "region" : "tabpanel"} aria-labelledby={inProgressDetails ? "not-run-dialog-title" : `not-run-tab-${notRunTab}`} tabIndex={0} className="min-h-0 overflow-auto overscroll-contain">
                <table className="w-full min-w-[560px] border-collapse text-left text-sm">
                  <thead className="sticky top-0 bg-[var(--surface-alt)] text-xs text-[var(--text-muted)]">
                    <tr><th scope="col" className="px-4 py-3">Testline Name</th><th scope="col" className="px-4 py-3">Domain</th><th scope="col" className="px-4 py-3">State</th><th scope="col" className="px-4 py-3">NGA</th></tr>
                  </thead>
                  <tbody>
                    {testDetailsRows.map((row, index) => (
                      <tr key={`${row.id}-${index}`} className="border-t border-[var(--border)] align-top even:bg-[var(--surface-alt)]">
                        <td className="max-w-sm break-words px-4 py-3"><p className="font-medium">{row.testline || row.name}</p></td>
                        <td className="px-4 py-3">{row.domain ? formatValidationGroupName(row.domain) : "Unmapped"}</td>
                        <td className="px-4 py-3 text-xs text-[var(--text-muted)]">{row.state || (inProgressDetails ? "In Progress" : "Not Run")}</td>
                        <td className="px-4 py-3"><a href={`https://nga.laas.intel.com/#/dmr_pv/planning/testResult/${encodeURIComponent(row.id)}`} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap font-medium text-[var(--accent)] hover:underline">More Info<span className="sr-only"> for {row.testline || row.name}</span></a></td>
                      </tr>
                    ))}
                    {!testDetailsRows.length && <tr><td colSpan={4} className="px-4 py-10 text-center text-[var(--text-muted)]">{inProgressDetails ? "No tests currently in progress." : notRunTab === "not-run" ? "No Not Run tests." : "No tests yet to attempt."}</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </dialog>

          {showP1Table && <section className="mt-6" aria-labelledby="p1-tagged-heading">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div><h2 id="p1-tagged-heading" className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)]">P1 Tagged Tests</h2><p className="mt-1 text-xs text-[var(--text-muted)]">AP2 A0 · latest saved execution snapshot</p></div>
              {p1SuiteSelected && p1Snapshot && <p className="text-xs tabular-nums text-[var(--text-muted)]">Tags: {new Date(p1Snapshot.tagCapturedAt).toLocaleString()} · Status: {new Date(p1Snapshot.statusCapturedAt).toLocaleString()}</p>}
            </div>
            {!p1SuiteSelected ? <p className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4 text-sm text-[var(--text-muted)]">Select the AP2 A0 suite under Loaded suites to view P1 tests.</p>
              : !p1Snapshot ? <p role="status" className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4 text-sm text-[var(--text-muted)]">{run.p1Error || "P1 data will appear after the next cycle refresh or manual Load NGAi data."}</p>
              : <>
                {p1Snapshot.stale && <p role="status" className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{p1Snapshot.warning || "Showing the last successful P1 snapshot."}</p>}
                <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-sm">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="bg-[var(--surface-alt)] text-xs font-semibold text-[var(--text-muted)]"><tr>{["Domain", "P1 total", "Passed", "Failed", "Blocked", "In progress", "Not run"].map((heading) => <th key={heading} scope="col" className="px-3 py-3">{heading}</th>)}</tr></thead>
                    <tbody>
                      {p1Snapshot.domains.map((domain) => {
                        const expanded = expandedP1Domain === domain.domain;
                        const domainName = domain.domain === "Unmapped" ? domain.domain : formatValidationGroupName(domain.domain);
                        return <Fragment key={domain.domain}>
                          <tr className="border-t border-[var(--border)] even:bg-[var(--surface-alt)]">
                            <th scope="row" className="px-3 py-2.5 font-medium text-[var(--text)]"><button type="button" aria-expanded={expanded} aria-label={`${expanded ? "Collapse" : "Expand"} ${domainName} configurations`} onClick={() => setExpandedP1Domain((current) => current === domain.domain ? null : domain.domain)} className="inline-flex items-center gap-1.5 text-left focus-visible:outline-2 focus-visible:outline-[var(--accent)]"><ChevronRight aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`} />{domainName}</button></th>
                            <td className="px-3 py-2.5 tabular-nums">{domain.total}</td><td className="px-3 py-2.5 tabular-nums text-green-600">{domain.passed}</td><td className="px-3 py-2.5 tabular-nums text-red-600">{domain.failed}</td><td className="px-3 py-2.5 tabular-nums text-amber-600">{domain.blocked}</td><td className="px-3 py-2.5 tabular-nums">{domain.inProgress}</td><td className="px-3 py-2.5 tabular-nums">{domain.notRun}</td>
                          </tr>
                          {expanded && <tr className="border-t border-[var(--border)] bg-[var(--surface-alt)]"><td colSpan={7} className="px-6 py-3">
                            {!domain.configurations ? <p className="text-xs text-[var(--text-muted)]">Configuration details will appear after the next cycle refresh or manual Load NGAi data.</p>
                              : !domain.configurations.length ? <p className="text-xs text-[var(--text-muted)]">No P1-tagged tests mapped to this domain.</p>
                              : <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-xs"><thead className="text-[var(--text-muted)]"><tr>{["Configuration", "P1 total", "Passed", "Failed", "Blocked", "In progress", "Not run", "Other", "Unavailable"].map((heading) => <th key={heading} scope="col" className="px-3 py-2 font-medium">{heading}</th>)}</tr></thead><tbody>{domain.configurations.map((configuration) => <tr key={configuration.name} className="border-t border-[var(--border)]"><th scope="row" className="break-all px-3 py-2 font-medium text-[var(--text)]">{configuration.name}</th><td className="px-3 py-2 tabular-nums">{configuration.total}</td><td className="px-3 py-2 tabular-nums text-green-600">{configuration.passed}</td><td className="px-3 py-2 tabular-nums text-red-600">{configuration.failed}</td><td className="px-3 py-2 tabular-nums text-amber-600">{configuration.blocked}</td><td className="px-3 py-2 tabular-nums">{configuration.inProgress}</td><td className="px-3 py-2 tabular-nums">{configuration.notRun}</td><td className="px-3 py-2 tabular-nums">{configuration.other}</td><td className="px-3 py-2 tabular-nums">{configuration.unavailable}</td></tr>)}</tbody></table></div>}
                          </td></tr>}
                        </Fragment>;
                      })}
                      {!p1Snapshot.domains.length && <tr><td colSpan={7} className="px-4 py-6 text-center text-[var(--text-muted)]">No P1-tagged tests found in this suite.</td></tr>}
                    </tbody>
                    {p1Totals && <tfoot className="border-t-2 border-[var(--border)] bg-[var(--surface-alt)] font-semibold text-[var(--text)]"><tr><th scope="row" className="px-3 py-3">Total</th>{[p1Totals.total, p1Totals.passed, p1Totals.failed, p1Totals.blocked, p1Totals.inProgress, p1Totals.notRun].map((value, index) => <td key={index} className="px-3 py-3 tabular-nums">{value}</td>)}</tr></tfoot>}
                  </table>
                </div>
                {p1Totals && (p1Totals.other > 0 || p1Totals.unavailable > 0) && <p role="status" className="mt-2 text-xs text-[var(--text-muted)]">{[p1Totals.other > 0 ? `Other states: ${p1Totals.other}` : "", p1Totals.unavailable > 0 ? `Unavailable states: ${p1Totals.unavailable}` : ""].filter(Boolean).join(" · ")}</p>}
              </>}
          </section>}

          {(s.byDomain ?? []).length > 1 && (
            <section className="mt-6">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Domain-wise data
                </h2>
                <button
                  type="button"
                  onClick={() => void downloadReport()}
                  className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text)] shadow-sm transition hover:opacity-80"
                >
                  <DownloadIcon className="h-3.5 w-3.5" />
                  Export
                </button>
              </div>
              <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
                <table className="w-full text-sm">
                  <thead className="bg-indigo-50 text-indigo-900">
                    <tr>
                      {["#", "Domain (Owner Team)", "Total", "Pass", "Pass %", "Fail", "Bucketized", "Blocked", "Not run"].map(
                        (h) => (
                          <th key={h} className="px-3 py-2 text-left font-medium">
                            {h}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {(s.byDomain ?? []).map((d, i) => {
                      const expanded = expandedDomain === d.domain;
                      const toggleExpanded = () => setExpandedDomain((current) => current === d.domain ? null : d.domain);
                      return <Fragment key={d.domain}>
                      <tr tabIndex={0} aria-expanded={expanded} aria-label={`${expanded ? "Collapse" : "Expand"} ${formatValidationGroupName(d.domain)} configurations`} onClick={toggleExpanded} onKeyDown={(event) => { if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return; event.preventDefault(); toggleExpanded(); }} className="domain-wise-row cursor-pointer border-t border-[var(--border)] transition even:bg-[var(--surface-alt)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                        <td className="px-3 py-2 text-[var(--text-muted)]">{i + 1}</td>
                        <td className="px-3 py-2 font-medium text-[var(--text)]"><span className="inline-flex items-center gap-1.5"><ChevronRight aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`} />{formatValidationGroupName(d.domain)}</span></td>
                        <td className="px-3 py-2 tabular-nums">{d.tests}</td>
                        <td className="px-3 py-2 tabular-nums text-green-600">{d.passed}</td>
                        <td className={`px-3 py-2 tabular-nums ${d.passRatePct >= 80 ? "font-bold text-emerald-600" : "font-normal text-orange-400"}`}>{d.passRatePct}%</td>
                        <td className="px-3 py-2 tabular-nums text-red-600">{d.failed}</td>
                        <td className="px-3 py-2 tabular-nums">
                          <div className="flex items-center gap-2.5">
                            <span className="font-semibold">{d.bucketized ?? 0}</span>
                            <span className="flex flex-col whitespace-nowrap text-[11px] leading-4">
                              <span className="text-sky-500">HSD Raised {d.bucketizedWithHsd ?? 0}</span>
                              <span className="text-orange-500">Under Triage {d.bucketizedUnderTriage ?? d.bucketizedWithoutHsd ?? 0}</span>
                              <span className="text-[var(--text-muted)]">Yet to Triage {d.bucketizedNoHsd ?? 0}</span>
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2 tabular-nums text-amber-600">{d.blocked}</td>
                        <td className="px-3 py-2 tabular-nums text-[var(--text-muted)]">{d.notRun}</td>
                      </tr>
                      {expanded && <tr className="border-t border-[var(--border)] bg-[var(--surface-alt)]"><td colSpan={9} className="px-8 py-3"><div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-xs"><thead className="text-[var(--text-muted)]"><tr>{["Configuration", "Test lines", "Pass", "Fail", "Blocked", "In progress", "Not run"].map((heading) => <th key={heading} className="px-3 py-2 font-medium">{heading}</th>)}</tr></thead><tbody>{d.configurations.map((configuration) => <tr key={configuration.name} className="border-t border-[var(--border)]"><td className="break-all px-3 py-2 font-medium text-[var(--text)]">{configuration.name}</td><td className="px-3 py-2 tabular-nums">{configuration.tests}</td><td className="px-3 py-2 tabular-nums text-green-600">{configuration.passed}</td><td className="px-3 py-2 tabular-nums text-red-600">{configuration.failed}</td><td className="px-3 py-2 tabular-nums text-amber-600">{configuration.blocked}</td><td className="px-3 py-2 tabular-nums">{configuration.inProgress}</td><td className="px-3 py-2 tabular-nums">{configuration.notRun}</td></tr>)}</tbody></table></div></td></tr>}
                      </Fragment>;
                    })}
                    <tr className="border-t border-[var(--border)] bg-indigo-50 font-semibold text-indigo-900">
                      <td className="px-3 py-2" />
                      <td className="px-3 py-2">Total / Average</td>
                      <td className="px-3 py-2 tabular-nums">{s.tests}</td>
                      <td className="px-3 py-2 tabular-nums text-green-600">{s.passed}</td>
                      <td className="px-3 py-2 tabular-nums">{s.passRatePct}%</td>
                      <td className="px-3 py-2 tabular-nums text-red-600">{s.failed}</td>
                      <td className="px-3 py-2 tabular-nums">
                        <div className="flex items-center gap-2.5">
                          <span>{s.bucketized ?? 0}</span>
                          <span className="flex flex-col whitespace-nowrap text-[11px] leading-4">
                            <span className="text-sky-700">HSD Raised {s.bucketizedWithHsd ?? 0}</span>
                            <span className="text-orange-700">Under Triage {s.bucketizedUnderTriage ?? s.bucketizedWithoutHsd ?? 0}</span>
                            <span className="text-[var(--text-muted)]">Yet to Triage {s.bucketizedNoHsd ?? 0}</span>
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2 tabular-nums text-amber-600">{s.blocked}</td>
                      <td className="px-3 py-2 tabular-nums text-[var(--text-muted)]">{s.notRun}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {abortedByStep.total > 0 || abortFrom || abortTo ? (
            <section className="mt-6">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Aborted tests {abortedByStep.total > 0 && `(${abortedByStep.total})`}
                  </h2>
                  {(abortFrom || abortTo || abortDomainFilter) && (
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {(abortFrom || abortTo) && <>Filtered range: {abortFrom || "earliest"} to {abortTo || "latest"}</>}
                      {abortDomainFilter && <>{(abortFrom || abortTo) ? " · " : ""}Domain: {formatValidationGroupName(abortDomainFilter)}</>}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={abortDomainFilter}
                    onChange={(e) => setAbortDomainFilter(e.target.value)}
                    aria-label="Filter aborted tests by domain"
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--text)] shadow-sm"
                  >
                    <option value="">All domains</option>
                    {abortedDomains.map((domain) => <option key={domain} value={domain}>{formatValidationGroupName(domain)}</option>)}
                  </select>
                  <input
                    type="date"
                    value={abortFrom}
                    onChange={(e) => setAbortFrom(e.target.value)}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--text)] shadow-sm"
                  />
                  <span className="text-sm text-[var(--text-muted)]">to</span>
                  <input
                    type="date"
                    value={abortTo}
                    onChange={(e) => setAbortTo(e.target.value)}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--text)] shadow-sm"
                  />
                  <button
                    type="button"
                    onClick={setLast7Days}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium text-[var(--text)] shadow-sm transition hover:opacity-80"
                  >
                    Last 7 days
                  </button>
                  {(abortFrom || abortTo || abortDomainFilter) && (
                    <button
                      type="button"
                      onClick={() => {
                        setAbortFrom("");
                        setAbortTo("");
                        setAbortDomainFilter("");
                      }}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium text-[var(--text)] shadow-sm transition hover:opacity-80"
                    >
                      Show All Data
                    </button>
                  )}
                </div>
              </div>
              <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
                <table className="w-full text-sm">
                  <thead className="bg-red-50 text-red-900">
                    <tr>
                      {["#", "Aborted at step (reason)", "Count"].map((h) => (
                        <th key={h} className="px-3 py-2 text-left font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {abortedByStep.steps.map((row, i) => {
                      const expanded = expandedAbortSteps.has(row.step);
                      return (
                        <Fragment key={row.step}>
                          <tr
                            onClick={() => toggleAbortStep(row.step)}
                            className="cursor-pointer border-t border-[var(--border)] transition even:bg-[var(--surface-alt)] hover:bg-red-50/40"
                          >
                            <td className="px-3 py-2 text-[var(--text-muted)]">{i + 1}</td>
                            <td className="px-3 py-2 font-medium text-[var(--text)]">
                              <button
                                type="button"
                                aria-expanded={expanded}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleAbortStep(row.step);
                                }}
                                className="inline-flex items-center gap-2 text-left"
                              >
                                {expanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                                {row.step}
                              </button>
                            </td>
                            <td className="px-3 py-2 tabular-nums text-red-600">{row.count}</td>
                          </tr>
                          {expanded && (
                            <tr className="border-t border-[var(--border)]">
                              <td colSpan={3} className="bg-[var(--surface-alt)] px-3 py-3">
                                <div className="max-h-96 overflow-auto rounded-lg border border-[var(--border)]">
                                  <table className="w-full table-fixed text-xs">
                                    <colgroup>
                                      <col className="w-10" />
                                      <col className="w-44" />
                                      <col />
                                      <col className="w-44" />
                                      <col className="w-24" />
                                    </colgroup>
                                    <thead className="sticky top-0 bg-[var(--surface)] text-[var(--text)]">
                                      <tr>
                                        {["#", "Domain", "Testline", "Date", "More Info"].map((h) => (
                                          <th key={h} className="px-3 py-2 text-left font-medium">
                                            {h}
                                          </th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {row.rows.map((t, j) => (
                                        <tr key={t.id} className="border-t border-[var(--border)]">
                                          <td className="px-3 py-1.5 text-[var(--text-muted)]">{j + 1}</td>
                                          <td className="truncate px-3 py-1.5 font-medium text-[var(--text)]" title={t.domain || undefined}>{t.domain || "-"}</td>
                                          <td className="break-all px-3 py-1.5 text-[var(--text-muted)]" title={t.testline}>{t.testline || t.name}</td>
                                          <td className="whitespace-nowrap px-3 py-1.5 tabular-nums text-[var(--text-muted)]">
                                            {t.date
                                              ? new Date(t.date).toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
                                              : "-"}
                                          </td>
                                          <td className="whitespace-nowrap px-3 py-1.5">
                                            <a
                                              href={`https://nga.laas.intel.com/#/dmr_pv/planning/testResult/${encodeURIComponent(t.id)}`}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="font-medium text-[var(--accent)] underline-offset-2 hover:underline"
                                            >
                                              More Info
                                            </a>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                    {!abortedByStep.steps.length && (
                      <tr>
                        <td colSpan={3} className="px-3 py-8 text-center text-[var(--text-muted)]">
                          No aborted tests in the selected range.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <section className="mt-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Latest executed tests{" "}
                  {latestExecutedRows.length > 0 && `(${displayedExecutedRows.length} of ${filteredExecutedRows.length})`}
                </h2>
                {(testFrom || testTo) && (
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    Filtered range: {testFrom || "earliest"} to {testTo || "latest"}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-green-100 px-2.5 py-1.5 text-xs font-semibold tabular-nums text-green-700">PASS = {filteredExecutedPassCount}</span>
                <span className="rounded-md bg-red-100 px-2.5 py-1.5 text-xs font-semibold tabular-nums text-red-700">FAIL = {filteredExecutedFailCount}</span>
                <input
                  type="date"
                  value={testFrom}
                  onChange={(e) => setTestFrom(e.target.value)}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--text)] shadow-sm"
                />
                <span className="text-sm text-[var(--text-muted)]">to</span>
                <input
                  type="date"
                  value={testTo}
                  onChange={(e) => setTestTo(e.target.value)}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--text)] shadow-sm"
                />
                <button
                  type="button"
                  onClick={setTestLast7Days}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium text-[var(--text)] shadow-sm transition hover:opacity-80"
                >
                  Last 7 days
                </button>
                {hasExecutedFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setTestFrom("");
                      setTestTo("");
                      setExecutedDomainFilter("");
                      setExecutedTestlineFilter("");
                      setExecutedStatusFilter("");
                    }}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium text-[var(--text)] shadow-sm transition hover:opacity-80"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
              <table className="w-full table-fixed text-sm">
                <colgroup>
                  <col className="w-12" />
                  <col className="w-44" />
                  <col />
                  <col className="w-24" />
                  <col className="w-48" />
                  <col className="w-28" />
                </colgroup>
                <thead className="bg-[var(--surface-alt)] text-[var(--text)]">
                  <tr>
                    {["#", "Domain", "Testline", "Status", "Date", "More Info"].map((h) => (
                      <th key={h} className={`px-3 py-2 font-medium ${h === "Status" ? "text-center" : "text-left"}`}>
                        {h}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    <th className="px-3 pb-2" />
                    <th className="px-3 pb-2">
                      <input
                        type="search"
                        value={executedDomainFilter}
                        onChange={(event) => setExecutedDomainFilter(event.target.value)}
                        placeholder="Filter domain"
                        aria-label="Filter latest executed tests by domain"
                        className="w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)] placeholder:text-[var(--text-muted)]"
                      />
                    </th>
                    <th className="px-3 pb-2">
                      <input
                        type="search"
                        value={executedTestlineFilter}
                        onChange={(event) => setExecutedTestlineFilter(event.target.value)}
                        placeholder="Filter testline"
                        aria-label="Filter latest executed tests by testline"
                        className="w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)] placeholder:text-[var(--text-muted)]"
                      />
                    </th>
                    <th className="px-3 pb-2">
                      <select
                        value={executedStatusFilter}
                        onChange={(event) => setExecutedStatusFilter(event.target.value as "" | "Passed" | "Failed")}
                        aria-label="Filter latest executed tests by status"
                        className="w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)]"
                      >
                        <option value="">All</option>
                        <option value="Passed">Pass</option>
                        <option value="Failed">Fail</option>
                      </select>
                    </th>
                    <th className="px-3 pb-2" />
                    <th className="px-3 pb-2" />
                  </tr>
                </thead>
                <tbody>
                  {displayedExecutedRows.map((row, i) => (
                    <tr key={row.id} className="border-t border-[var(--border)] align-middle transition even:bg-[var(--surface-alt)] hover:bg-slate-50/40">
                      <td className="px-3 py-2 text-[var(--text-muted)]">{i + 1}</td>
                      <td className="truncate px-3 py-2 font-medium text-[var(--text)]" title={row.domain || undefined}>{row.domain || "-"}</td>
                      <td className="px-3 py-2 text-xs break-all text-[var(--text-muted)]" title={row.testline}>{row.testline}</td>
                      <td className="px-3 py-2 text-center">
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${
                            row.bucket === "Passed" ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
                          }`}
                        >
                          {row.bucket === "Passed" ? "Pass" : "Fail"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums text-[var(--text-muted)]">
                        {row.date
                          ? new Date(row.date).toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
                          : "-"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <a
                          href={`https://nga.laas.intel.com/#/dmr_pv/planning/testResult/${encodeURIComponent(row.id)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-[var(--accent)] underline-offset-2 hover:underline"
                        >
                          More Info
                        </a>
                      </td>
                    </tr>
                  ))}
                  {!filteredExecutedRows.length && (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-[var(--text-muted)]">
                        {latestExecutedRows.length ? "No executed tests match the filters." : "No executed tests in the selected range."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {run.meta.sampleRecord && (
            <details className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm shadow-sm">
              <summary className="cursor-pointer font-medium text-[var(--text)]">
                Sample captured record (use this to fix column mapping)
              </summary>
              <pre className="mt-3 max-h-80 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">
                {JSON.stringify(run.meta.sampleRecord, null, 2)}
              </pre>
              <div className="mt-3 text-xs text-[var(--text-muted)]">
                Endpoints seen: {run.meta.observedEndpoints.join(", ") || "none"}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
