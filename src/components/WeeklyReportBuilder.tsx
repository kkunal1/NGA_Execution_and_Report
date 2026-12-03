"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronDown, Copy, Download, FileText, FolderOpen, Info, Trash2 } from "lucide-react";
import type { FailureRow, Stage, WeeklyReport } from "@/lib/weekly-report";
import { buildFailureProgress, weeklyReportYetToAttemptCount } from "@/lib/weekly-report-metrics";
import { displayCpuAllocationTitle, isCustomTableTotalColumn, isCustomTableTotalRow } from "@/lib/weekly-report-display";
import { getDailyReportLabel, getISTDateKey } from "@/lib/work-weeks";
import { normalizeHsdesReportType } from "@/lib/hsdes-report-type";
import { mergeWeeklyReportHsdDetails, missingWeeklyReportHsdIds, type WeeklyReportHsdDetails } from "@/lib/weekly-report-hsd-details";
import { executionSummaryValues, renderExecutionSummaryHtml } from "@/lib/execution-summary-format";
import { DEFAULT_EXECUTION_SUMMARY_TEXT } from "@/lib/weekly-report-defaults";
import type { WeeklyReportCycle } from "@/lib/weekly-report-cycles";

const WEEKLY_REPORT_STORAGE_KEY = "nga-weekly-report-current";
const percentage = (count: number, total: number) => total ? `${(count / total * 100).toFixed(1)}%` : "0%";
const reportPercentage = (count: number, total: number) => percentage(count, total).replace(/\.0%$/, "%");
const timeLabel = (value: string) => new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
}).format(new Date(value));
const stageNames: Record<Stage, string> = {
  Preboot: "PreBoot", RebootStation: "Reboot station", PreTest: "PreTest", Test: "Test", PostTest: "PostTest", Cleanup: "Cleanup", Other: "Other",
};
const breakdownStages: Stage[] = ["Preboot", "PreTest", "Test", "PostTest", "Cleanup"];
const groupWords: Record<string, string> = { io: "IO", ras: "RAS", serio: "Serial", pcie: "PCIe", pm: "PM", rdt: "RDT", ace: "ACE" };
const formatValidationGroup = (group: string) => group.replace(/^pv_/i, "").split("_")
  .filter(Boolean)
  .map((word) => groupWords[word.toLowerCase()] ?? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
  .join(" ");

function reportOptionLabel(key: string) {
  const cycleKey = /^(.+?)--(?:b0|b2|[a-f0-9]{32})$/.exec(key);
  const periodKey = cycleKey?.[1] ?? key;
  const legacySuffix = cycleKey ? "" : " (legacy B2 report)";
  if (/^\d{4}-\d{2}-\d{2}$/.test(periodKey)) {
    const dateYear = periodKey.slice(0, 4);
    const currentYear = getISTDateKey().slice(0, 4);
    const label = getDailyReportLabel(periodKey);
    return `${dateYear === currentYear ? label : `${dateYear} ${label}`}${legacySuffix}`;
  }
  const match = periodKey.match(/^(\d{4})-(WW\d{2})$/);
  return match ? `${match[2]} (weekly archive)${legacySuffix}` : key;
}

function copyHtmlWithSelection(html: string): boolean {
  const container = document.createElement("div");
  container.contentEditable = "true";
  container.style.position = "fixed";
  container.style.left = "-10000px";
  container.style.top = "0";
  container.innerHTML = html;
  document.body.appendChild(container);
  container.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(container);
  selection?.removeAllRanges();
  selection?.addRange(range);
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  selection?.removeAllRanges();
  container.remove();
  return copied;
}

function copyTextWithSelection(text: string): boolean {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.left = "-10000px";
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  textarea.remove();
  return copied;
}

function Breakdown({ title, rows, prebootAbortCounts, highlightFailureBreakdown = false }: { title: string; rows: FailureRow[]; prebootAbortCounts?: Record<string, number>; highlightFailureBreakdown?: boolean }) {
  const displayRows = prebootAbortCounts
    ? (() => {
        const byGroup = new Map(rows.map((row) => [row.group, row]));
        for (const group of Object.keys(prebootAbortCounts)) {
          if (!byGroup.has(group)) {
            byGroup.set(group, {
              group,
              stages: { Preboot: 0, RebootStation: 0, PreTest: 0, Test: 0, PostTest: 0, Cleanup: 0, Other: 0 },
              total: 0,
              attached: 0,
            });
          }
        }
        return [...byGroup.values()]
          .map((row) => {
            const stages = { ...row.stages, Preboot: prebootAbortCounts[row.group] ?? 0 };
            return { ...row, stages, total: Object.values(stages).reduce((sum, count) => sum + count, 0) };
          })
          .sort((a, b) => b.total - a.total || a.group.localeCompare(b.group));
      })()
    : rows;
  const totals = displayRows.reduce((result, row) => {
    for (const stage of Object.keys(row.stages) as Stage[]) result.stages[stage] += row.stages[stage];
    result.total += row.total;
    result.attached += row.attached;
    return result;
  }, { stages: { Preboot: 0, RebootStation: 0, PreTest: 0, Test: 0, PostTest: 0, Cleanup: 0, Other: 0 }, total: 0, attached: 0 });
  const hiddenStages = totals.stages.RebootStation + totals.stages.Other;
  const description = prebootAbortCounts
    ? "PreBoot counts are aborted tests stopped at the SUT/NUC collateral update steps; remaining stage counts are failure records. Sighting attachment counts are not sighting-status counts."
    : "Failure records, not distinct test lines. Sighting attachment counts are not sighting-status counts.";
  const failureBreakdownIndex = title.indexOf("failure breakdown");
  return (
    <section className="border-t border-[#d4e0eb] px-5 py-6 sm:px-7">
      <h2 className="mb-1 text-base font-bold text-[#204e76]">
        {highlightFailureBreakdown && failureBreakdownIndex >= 0 ? <>
          {title.slice(0, failureBreakdownIndex)}<span className="text-red-600">failure breakdown</span>{title.slice(failureBreakdownIndex + "failure breakdown".length)}
        </> : title}
      </h2>
      <p className="mb-4 text-xs leading-relaxed text-[#57718a]">{description}{hiddenStages > 0 && ` Total also includes ${hiddenStages} Reboot station/other failures.`}</p>
      <div className="overflow-x-auto border border-[#b8cadb]">
        <table className="w-full min-w-[700px] border-collapse text-left text-sm">
          <thead className="bg-[#204e76] text-xs font-semibold text-white">
            <tr>
              {["Validation Group", "PreBoot", "PreTest", "Test", "PostTest", "Cleanup", "Total", "Sighting IDs Attached"].map((label) => (
                <th key={label} className="border-r border-white/20 px-3 py-3 last:border-0">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#cfdae5]">
            {displayRows.map((row) => (
              <tr key={row.group} className="bg-white even:bg-[#edf3f9]">
                <th className="px-3 py-2.5 font-semibold text-[#244c70]">{formatValidationGroup(row.group)}</th>
                {breakdownStages.map((stage) => (
                  <td key={stage} className={`px-3 py-2.5 tabular-nums ${row.stages[stage] ? "font-medium text-[#bb3846]" : "text-[#72869a]"}`}>{row.stages[stage]}</td>
                ))}
                <td className="px-3 py-2.5 font-bold tabular-nums text-[#204e76]">{row.total}</td>
                <td className="px-3 py-2.5 font-semibold tabular-nums text-[#087a78]">{row.attached}</td>
              </tr>
            ))}
            {!displayRows.length && <tr><td colSpan={8} className="bg-white px-3 py-6 text-center text-[#647e94]">No failed runs.</td></tr>}
          </tbody>
          {displayRows.length > 0 && (
            <tfoot className="border-t-2 border-[#94aec6] bg-[#dce8f4] font-bold text-[#173f60]">
              <tr>
                <th className="px-3 py-2 text-left">Total</th>
                {breakdownStages.map((stage) => (
                  <td key={stage} className="px-3 py-2 tabular-nums">{totals.stages[stage]}</td>
                ))}
                <td className="px-3 py-2 tabular-nums">{totals.total}</td>
                <td className="px-3 py-2 tabular-nums text-[#087a78]">{totals.attached}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}

export default function WeeklyReportBuilder() {
  const [selectedReportKey, setSelectedReportKey] = useState("");
  const selectedReportKeyRef = useRef("");
  const [reportCycles, setReportCycles] = useState<WeeklyReportCycle[]>([]);
  const [selectedCycleId, setSelectedCycleId] = useState("b2");
  const [savedReportKeys, setSavedReportKeys] = useState<string[]>([]);
  const [availableReportKeys, setAvailableReportKeys] = useState<string[]>([]);
  const [todayReportKey, setTodayReportKey] = useState(() => `${getISTDateKey()}--b2`);
  const [report, setReport] = useState<WeeklyReport | null>(null);
  const [reportLabel, setReportLabel] = useState<string | null>(null);
  const [reportReady, setReportReady] = useState(false);
  const reportElementRef = useRef<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [hsdesDetailsLoading, setHsdesDetailsLoading] = useState(false);
  const [hsdesDetailsError, setHsdesDetailsError] = useState("");
  const attemptedHsdDetailsRef = useRef(new Set<string>());
  const [hsdesDomainFilter, setHsdesDomainFilter] = useState("all");
  const [bucketizedHsdDomainFilter, setBucketizedHsdDomainFilter] = useState("all");
  const [bucketizedHsdReportTypeFilter, setBucketizedHsdReportTypeFilter] = useState<string[] | null>(null);
  const [bucketizedHsdStatusFilter, setBucketizedHsdStatusFilter] = useState<string[] | null>(null);
  const bucketizedFiltersRef = useRef<HTMLDivElement>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const closeOutsideMenus = (event: PointerEvent) => {
      const target = event.target;
      bucketizedFiltersRef.current?.querySelectorAll<HTMLDetailsElement>("details[open]").forEach((menu) => {
        if (!(target instanceof Node) || !menu.contains(target)) menu.open = false;
      });
    };
    document.addEventListener("pointerdown", closeOutsideMenus);
    return () => document.removeEventListener("pointerdown", closeOutsideMenus);
  }, []);

  useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem(WEEKLY_REPORT_STORAGE_KEY);
      if (stored) {
        const cached = JSON.parse(stored) as { report?: unknown; generatedWeek?: unknown; selectedReportKey?: unknown; cycleId?: unknown };
        if (typeof cached.report === "object" && cached.report !== null && !Array.isArray(cached.report)) {
          const cachedReport = cached.report as WeeklyReport;
          if (Array.isArray(cachedReport.suites) && typeof cachedReport.from === "string" && Number.isFinite(Date.parse(cachedReport.from)) &&
            typeof cachedReport.to === "string" && Number.isFinite(Date.parse(cachedReport.to))) {
            const cachedCycleId = typeof cached.cycleId === "string" ? cached.cycleId : cachedReport.executionCycleId ?? "b2";
            setSelectedCycleId(cachedCycleId);
            const cachedKey = typeof cached.selectedReportKey === "string" && /^(?:\d{4}-\d{2}-\d{2}|\d{4}-WW\d{2})(?:--(?:b0|b2|[a-f0-9]{32}))?$/.test(cached.selectedReportKey)
              ? cached.selectedReportKey
              : `${getISTDateKey(new Date(cachedReport.from))}--${cachedCycleId}`;
            const cachedLabel = typeof cached.generatedWeek === "string" ? cached.generatedWeek : reportOptionLabel(cachedKey);
            selectedReportKeyRef.current = cachedKey;
            setSelectedReportKey(cachedKey);
            setReport(cachedReport);
            setReportLabel(cachedLabel);
          }
        }
      }
    } catch {
      try { window.sessionStorage.removeItem(WEEKLY_REPORT_STORAGE_KEY); } catch { /* Ignore unavailable browser storage. */ }
    } finally {
      setReportReady(true);
    }
  }, []);

  const missingHsdDetailsIds = report ? missingWeeklyReportHsdIds(report) : [];
  const missingHsdDetailsKey = [...new Set(missingHsdDetailsIds)].join("|");

  useEffect(() => {
    if (!report) return;
    const reportKey = `${report.executionCycleId ?? selectedCycleId}:${selectedReportKey}:${report.generatedAt}`;
    const uniqueIds = [...new Set(missingHsdDetailsIds)]
      .filter((id) => !attemptedHsdDetailsRef.current.has(`${reportKey}:${id}`));
    if (!uniqueIds.length) return;
    let cancelled = false;
    const batches: string[][] = [];
    for (let index = 0; index < uniqueIds.length; index += 25) batches.push(uniqueIds.slice(index, index + 25));
    setHsdesDetailsLoading(true);
    setHsdesDetailsError("");
    void Promise.allSettled(batches.map(async (ids) => {
      const query = new URLSearchParams();
      ids.forEach((id) => query.append("hsdId", id));
      if (selectedReportKey) {
        query.set("reportKey", selectedReportKey);
        query.set("generatedAt", report.generatedAt);
      }
      const response = await fetch(`/api/weekly-report?${query.toString()}`, { cache: "no-store" });
      const result = (await response.json()) as WeeklyReportHsdDetails & { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not retrieve HSD details.");
      return result;
    }))
      .then((results) => {
        if (cancelled) return;
        uniqueIds.forEach((id) => attemptedHsdDetailsRef.current.add(`${reportKey}:${id}`));
        const refreshedReport = results.reduce((current, result) => result.status === "fulfilled" ? mergeWeeklyReportHsdDetails(current, result.value) : current, report);
        const unresolvedIds = missingWeeklyReportHsdIds(refreshedReport);
        setHsdesDetailsError(unresolvedIds.length ? `HSD details unavailable for: ${unresolvedIds.join(", ")}. Load the report again to retry.` : "");
        setHsdesDetailsLoading(false);
        setReport(refreshedReport);
        try {
          window.sessionStorage.setItem(WEEKLY_REPORT_STORAGE_KEY, JSON.stringify({ report: refreshedReport, generatedWeek: reportLabel, selectedReportKey, cycleId: selectedCycleId }));
        } catch {
          // Keep fetched titles visible even if the browser cannot cache them.
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) setHsdesDetailsError(cause instanceof Error ? cause.message : "Could not retrieve HSD details.");
      })
      .finally(() => {
        if (!cancelled) setHsdesDetailsLoading(false);
      });
    return () => { cancelled = true; };
  }, [report, missingHsdDetailsKey, reportLabel, selectedCycleId, selectedReportKey]);

  useEffect(() => {
    let cancelled = false;
    let previousToday = "";
    const refreshSavedReports = async () => {
      try {
        const response = await fetch(`/api/weekly-report/saved?cycleId=${encodeURIComponent(selectedCycleId)}`, { cache: "no-store" });
        const data = (await response.json()) as { reports?: string[]; savedReports?: string[]; today?: string; cycles?: WeeklyReportCycle[]; sectionVisibility?: WeeklyReport["sectionVisibility"]; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not list saved Weekly Reports.");
        if (cancelled) return;
        setReportCycles(data.cycles ?? []);
        const today = data.today ?? `${getISTDateKey()}--${selectedCycleId}`;
        const reportKeys = data.reports ?? [today];
        const savedKeys = data.savedReports ?? reportKeys.filter((key) => key !== today);
        if (data.sectionVisibility) {
          setReport((currentReport) => currentReport ? { ...currentReport, sectionVisibility: data.sectionVisibility } : currentReport);
        }
        if (today !== previousToday && selectedReportKeyRef.current === previousToday) {
          setReport(null);
          setReportLabel(null);
          try { window.sessionStorage.removeItem(WEEKLY_REPORT_STORAGE_KEY); } catch { /* Ignore unavailable browser storage. */ }
        }
        setTodayReportKey(today);
        setAvailableReportKeys(reportKeys);
        setSavedReportKeys(savedKeys);
        const current = selectedReportKeyRef.current;
        const nextSelected = !current || current === previousToday || !reportKeys.includes(current) ? today : current;
        if (current && current !== nextSelected) {
          setReport(null);
          setReportLabel(null);
          try { window.sessionStorage.removeItem(WEEKLY_REPORT_STORAGE_KEY); } catch { /* Ignore unavailable browser storage. */ }
        }
        selectedReportKeyRef.current = nextSelected;
        setSelectedReportKey(nextSelected);
        previousToday = today;
        setReportReady(true);
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Could not list saved Weekly Reports.");
          setReportReady(true);
        }
      }
    };
    void refreshSavedReports();
    const timer = window.setInterval(() => void refreshSavedReports(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selectedCycleId]);

  const createStyledReportDocument = () => {
    const article = reportElementRef.current;
    if (!article || !report) return null;

    const clone = article.cloneNode(true) as HTMLElement;
    const sourceElements = [article, ...Array.from(article.querySelectorAll<HTMLElement>("*"))];
    const clonedElements = [clone, ...Array.from(clone.querySelectorAll<HTMLElement>("*"))];
    sourceElements.forEach((source, index) => {
      const computed = getComputedStyle(source);
      const target = clonedElements[index];
      for (const property of Array.from(computed)) {
        target.style.setProperty(property, computed.getPropertyValue(property), computed.getPropertyPriority(property));
      }
    });
    clone.style.setProperty("width", "100%");
    clone.style.setProperty("max-width", "1200px");
    clone.style.setProperty("margin", "0 auto");
    clone.style.setProperty("box-sizing", "border-box");
    clone.style.setProperty("overflow", "visible", "important");
    clone.querySelectorAll<HTMLElement>("*").forEach((element) => {
      element.style.setProperty("box-sizing", "border-box", "important");
      element.style.setProperty("max-width", "100%", "important");
    });
    clone.querySelectorAll<HTMLElement>(".overflow-x-auto").forEach((element) => {
      element.style.setProperty("overflow", "visible", "important");
      element.style.setProperty("width", "100%", "important");
      element.style.setProperty("max-width", "100%", "important");
    });
    clone.querySelectorAll<HTMLTableElement>("table").forEach((table) => {
      table.style.setProperty("width", "100%", "important");
      table.style.setProperty("min-width", "0", "important");
      table.style.setProperty("max-width", "100%", "important");
      table.style.setProperty("table-layout", "fixed", "important");
    });
    clone.querySelectorAll<HTMLElement>("th, td").forEach((cell) => {
      cell.style.setProperty("overflow-wrap", "anywhere", "important");
    });
    clone.querySelectorAll<HTMLElement>("[data-copy-expand]").forEach((element) => {
      element.style.setProperty("max-height", "none", "important");
      element.style.setProperty("height", "auto", "important");
      element.style.setProperty("overflow", "visible", "important");
    });
    clone.querySelectorAll<HTMLElement>(".sticky").forEach((element) => {
      element.style.setProperty("position", "static", "important");
      element.style.setProperty("top", "auto", "important");
    });
    const summaryGrid = clone.querySelector<HTMLElement>("[data-copy-metrics]");
    if (summaryGrid) {
      const metricCards = Array.from(summaryGrid.children);
      const table = document.createElement("table");
      table.setAttribute("role", "presentation");
      table.style.cssText = "width:100%;table-layout:fixed;border-collapse:collapse;";
      table.style.backgroundColor = summaryGrid.style.backgroundColor;
      table.style.borderTop = summaryGrid.style.borderTop;
      table.style.borderBottom = summaryGrid.style.borderBottom;
      const row = table.insertRow();
      metricCards.forEach((card) => {
        const cell = row.insertCell();
        cell.style.cssText = `width:${100 / metricCards.length}%;padding:16px 12px;vertical-align:top;`;
        cell.append(card);
      });
      summaryGrid.replaceWith(table);
    }
    clone.querySelectorAll<HTMLElement>("[data-copy-pair]").forEach((element) => {
      const values = element.querySelectorAll(":scope > span");
      if (values.length > 1) values[1].before(document.createTextNode("\u00a0"));
    });
    clone.querySelectorAll<HTMLElement>("[data-copy-suite]").forEach((element) => {
      const values = element.querySelectorAll(":scope > span");
      if (values.length > 1) values[1].before(document.createTextNode(" "));
    });

    const weekMatch = reportLabel?.match(/WW(\d{2}(?:\.\d+)?)/);
    const reportPeriod = weekMatch?.[1] ?? getDailyReportLabel(getISTDateKey(new Date(Date.parse(report.to) - 1))).slice(2);
    const week = `WW-${reportPeriod}`;
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const documentHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>DMR-AP1 B0 Execution Weekly Report for ${week}</title></head><body style="margin:0;padding:24px 16px;min-height:100vh;box-sizing:border-box;background:#f3f6fa;font-family:Arial,sans-serif"><main style="width:100%;max-width:1200px;margin:0 auto">${clone.outerHTML}</main></body></html>`;
    const clipboardHtml = `<html><body><!--StartFragment-->${clone.outerHTML}<!--EndFragment--></body></html>`;
    return { documentHtml, clipboardHtml, clipboardFragment: clone.outerHTML, week, timestamp, plainText: clone.innerText || clone.textContent || "" };
  };

  const downloadHtml = () => {
    const prepared = createStyledReportDocument();
    if (!prepared) return;
    const url = URL.createObjectURL(new Blob([prepared.documentHtml], { type: "text/html;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `DMR-AP1 B0 Execution Weekly Report for ${prepared.week}_${prepared.timestamp}.html`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copyReport = async () => {
    setCopyStatus("");
    const prepared = createStyledReportDocument();
    if (!prepared) return;
    if (copyHtmlWithSelection(prepared.clipboardFragment)) {
      setCopyStatus("Report copied with formatting.");
      return;
    }
    if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
      try {
        await navigator.clipboard.write([new ClipboardItem({
          "text/html": new Blob([prepared.clipboardHtml], { type: "text/html" }),
          "text/plain": new Blob([prepared.plainText], { type: "text/plain" }),
        })]);
        setCopyStatus("Report copied with formatting.");
        return;
      } catch {
        // Fall through to plain text if neither rich-copy method works.
      }
    }
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(prepared.plainText);
        setCopyStatus("Copied as plain text; rich clipboard is blocked by this browser.");
        return;
      } catch {
        // Fall through to the legacy plain-text copy path.
      }
    }
    setCopyStatus(copyTextWithSelection(prepared.plainText)
      ? "Copied as plain text; rich clipboard is blocked by this browser."
      : "Could not copy the report. Check clipboard permission and try again.");
  };

  const loadSavedReport = async () => {
    if (!selectedReportKey) return;
    setLoadingSaved(true);
    setError("");
    try {
      const response = await fetch(`/api/weekly-report/saved?key=${encodeURIComponent(selectedReportKey)}`, { cache: "no-store" });
      const data = (await response.json()) as { report?: WeeklyReport; error?: string };
      if (!response.ok || !data.report) throw new Error(data.error || "Could not load the saved Weekly Report.");
      attemptedHsdDetailsRef.current.clear();
      setReport(data.report);
      const nextReportLabel = reportOptionLabel(selectedReportKey);
      setReportLabel(nextReportLabel);
      setHsdesDetailsError("");
      setHsdesDetailsLoading(false);
      setCopyStatus("");
      try {
        window.sessionStorage.setItem(WEEKLY_REPORT_STORAGE_KEY, JSON.stringify({ report: data.report, generatedWeek: nextReportLabel, selectedReportKey, cycleId: selectedCycleId }));
      } catch {
        setError("Report loaded, but this browser could not save it for navigation.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the saved Weekly Report.");
    } finally {
      setLoadingSaved(false);
    }
  };

  const createCurrentReport = async () => {
    if (selectedReportKey !== todayReportKey) return;
    setBusy(true);
    setError("");
    setCopyStatus("");
    try {
      const response = await fetch("/api/weekly-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "currentDayPreview", cycleId: selectedCycleId }),
      });
      const result = (await response.json()) as WeeklyReport & { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not create the current-day report.");
      attemptedHsdDetailsRef.current.clear();
      setSavedReportKeys((current) => current.includes(todayReportKey) ? current : [todayReportKey, ...current]);
      const nextReportLabel = reportOptionLabel(todayReportKey);
      setReport(result);
      setReportLabel(nextReportLabel);
      setHsdesDetailsError("");
      setHsdesDetailsLoading(false);
      try {
        window.sessionStorage.setItem(WEEKLY_REPORT_STORAGE_KEY, JSON.stringify({ report: result, generatedWeek: nextReportLabel, selectedReportKey: todayReportKey, cycleId: selectedCycleId }));
      } catch {
        setError("Report created, but this browser could not cache it for navigation.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the current-day report.");
    } finally {
      setBusy(false);
    }
  };

  const clearReport = () => {
    setReport(null);
    setReportLabel(null);
    setHsdesDetailsLoading(false);
    setHsdesDetailsError("");
    setCopyStatus("");
    setError("");
    try {
      window.sessionStorage.removeItem(WEEKLY_REPORT_STORAGE_KEY);
    } catch {
      // The visible report is cleared even if browser storage is unavailable.
    }
  };

  const control = "w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-sm text-[var(--text)]";
  const attempted = report ? report.latestPassed + report.latestFailed + report.latestRerunPendingRunning : 0;
  const yetToAttempt = report ? weeklyReportYetToAttemptCount(report) : 0;
  const reportLinks = Array.isArray(report?.links) ? report.links : [];
  const p1Snapshot = report?.p1Snapshot;
  const p1Totals = p1Snapshot?.domains.reduce((total, domain) => ({
    total: total.total + domain.total, passed: total.passed + domain.passed, failed: total.failed + domain.failed,
    blocked: total.blocked + domain.blocked, inProgress: total.inProgress + domain.inProgress,
    notRun: total.notRun + domain.notRun, other: total.other + domain.other, unavailable: total.unavailable + domain.unavailable,
  }), { total: 0, passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 0, other: 0, unavailable: 0 });
  const hsdesIssues = Array.isArray(report?.hsdesIssues) ? report.hsdesIssues : [];
  const openHsdesIssues = hsdesIssues.filter((issue) => issue.status?.trim().toLowerCase() === "open");
  const hsdesIssuesByDomain = [...openHsdesIssues.reduce((groups, issue) => {
    const issues = groups.get(issue.domain) ?? [];
    issues.push(issue);
    groups.set(issue.domain, issues);
    return groups;
  }, new Map<string, typeof hsdesIssues>()).entries()]
    .sort(([left], [right]) => left.localeCompare(right));
  const activeHsdesDomain = hsdesIssuesByDomain.some(([domain]) => domain === hsdesDomainFilter) ? hsdesDomainFilter : "all";
  const filteredHsdesIssues = activeHsdesDomain === "all"
    ? openHsdesIssues
    : openHsdesIssues.filter((issue) => issue.domain === activeHsdesDomain);
  const hasHsdFailureSummaries = Array.isArray(report?.hsdFailureSummaries);
  const hsdFailureSummaries = hasHsdFailureSummaries
    ? report.hsdFailureSummaries.filter((summary) => summary.failedRuns >= 5)
    : [];
  const hsdesIssueById = new Map(hsdesIssues.map((issue) => [issue.id, issue]));
  const bucketizedHsdIssues = (report?.hsdFailureSummaries ?? []).flatMap((summary) => {
    const issue = hsdesIssueById.get(summary.hsdId);
    return summary.domains.map(({ domain }) => ({
      id: summary.hsdId,
      domain,
      reportType: normalizeHsdesReportType(report?.hsdFailureReportTypes?.[summary.hsdId], issue?.reportType, "sighting"),
      title: report?.hsdFailureTitles?.[summary.hsdId] || issue?.title || (hsdesDetailsLoading ? "Loading…" : "Not found"),
      status: report?.hsdFailureStatuses?.[summary.hsdId] || issue?.status || (hsdesDetailsLoading ? "Loading…" : "Not found"),
      daysOpen: report?.hsdFailureDaysOpen?.[summary.hsdId] ?? issue?.daysOpen ?? null,
    }));
  }).sort((left, right) => left.domain.localeCompare(right.domain) || left.id.localeCompare(right.id));
  const bucketizedHsdDomains = [...new Set(bucketizedHsdIssues.map((issue) => issue.domain))].sort((left, right) => left.localeCompare(right));
  const bucketizedHsdReportTypes = [...new Set(bucketizedHsdIssues.map((issue) => issue.reportType))].sort((left, right) => left.localeCompare(right));
  const bucketizedHsdStatuses = [...new Set(bucketizedHsdIssues.map((issue) => issue.status))].sort((left, right) => left.localeCompare(right));
  const activeBucketizedHsdDomain = bucketizedHsdDomains.includes(bucketizedHsdDomainFilter) ? bucketizedHsdDomainFilter : "all";
  const activeBucketizedHsdReportTypes = bucketizedHsdReportTypeFilter?.filter((type) => bucketizedHsdReportTypes.includes(type)) ?? null;
  const activeBucketizedHsdStatuses = bucketizedHsdStatusFilter?.filter((status) => bucketizedHsdStatuses.includes(status)) ?? null;
  const filteredBucketizedHsdIssues = bucketizedHsdIssues.filter((issue) =>
    (activeBucketizedHsdDomain === "all" || issue.domain === activeBucketizedHsdDomain)
    && (activeBucketizedHsdReportTypes === null || activeBucketizedHsdReportTypes.includes(issue.reportType))
    && (activeBucketizedHsdStatuses === null || activeBucketizedHsdStatuses.includes(issue.status)),
  );
  const domainSummary = Array.isArray(report?.domainSummary) ? report.domainSummary : [];
  const failureProgress = report ? report.failureProgress ?? buildFailureProgress(report) : null;
  const domainTotals = domainSummary.reduce((totals, row) => ({
    tests: totals.tests + row.tests,
    passed: totals.passed + row.passed,
    failed: totals.failed + row.failed,
    bucketized: totals.bucketized + row.bucketized,
    bucketizedWithHsd: totals.bucketizedWithHsd + row.bucketizedWithHsd,
    bucketizedUnderTriage: totals.bucketizedUnderTriage + row.bucketizedUnderTriage,
    bucketizedNoHsd: totals.bucketizedNoHsd + row.bucketizedNoHsd,
    blocked: totals.blocked + row.blocked,
    notRun: totals.notRun + row.notRun,
  }), { tests: 0, passed: 0, failed: 0, bucketized: 0, bucketizedWithHsd: 0, bucketizedUnderTriage: 0, bucketizedNoHsd: 0, blocked: 0, notRun: 0 });
  const domainPassRate = domainTotals.tests ? (domainTotals.passed / domainTotals.tests * 100).toFixed(1).replace(/\.0$/, "") : "0";
  const teamPlatformCounts = report?.teamPlatformCounts ?? [];
  const cpuColumns = Array.isArray(report?.cpuColumns) ? report.cpuColumns : [];
  const hasCustomTotal = cpuColumns.some((column) => column.toLowerCase() === "total");
  const cpuBaseLabels = report?.cpuBaseLabels ?? { team: "Team", x1: "X1", x4: "X4" };
  const teamPlatformTotals = teamPlatformCounts.reduce((totals, row) => ({
    x1: totals.x1 + row.x1,
    x4: totals.x4 + row.x4,
    extraCounts: totals.extraCounts.map((count, index) => count + (row.extraCounts?.[index] ?? 0)),
  }), { x1: 0, x4: 0, extraCounts: cpuColumns.map(() => 0) });
  const cpuTotal = teamPlatformTotals.x1 + teamPlatformTotals.x4 + teamPlatformTotals.extraCounts.reduce((sum, count) => sum + count, 0);
  const selectedReportIsSaved = savedReportKeys.includes(selectedReportKey);
  const isCurrentDaySelected = selectedReportKey === todayReportKey;
  const createReportButton = (
    <button type="button" onClick={() => void createCurrentReport()} disabled={busy || loadingSaved || !isCurrentDaySelected} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-md bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-text)] disabled:opacity-60">
      <FileText className="h-4 w-4" aria-hidden="true" />{busy ? "Creating…" : "Create Report"}
    </button>
  );
  const loadReportButton = (
    <button type="button" onClick={() => void loadSavedReport()} disabled={!selectedReportIsSaved || loadingSaved || busy} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-alt)] disabled:opacity-60">
      <FolderOpen className="h-4 w-4" aria-hidden="true" />{loadingSaved ? "Loading…" : "Load Report"}
    </button>
  );
  const downloadButton = report && (
    <span className="group relative inline-flex shrink-0">
      <button type="button" onClick={downloadHtml} aria-label="Download report" aria-describedby="download-report-tooltip" className="relative inline-flex h-10 w-10 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-alt)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]">
        <Download className="h-4 w-4" aria-hidden="true" />
        <Info className="absolute right-0.5 top-0.5 h-2.5 w-2.5 text-[var(--text-muted)]" aria-hidden="true" />
      </button>
      <span id="download-report-tooltip" role="tooltip" className="pointer-events-none absolute right-0 top-full z-20 mt-2 hidden w-max max-w-48 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)] shadow-md group-hover:block group-focus-within:block">Download report</span>
    </span>
  );
  const clearReportButton = report && (
    <span className="group relative inline-flex shrink-0">
      <button type="button" onClick={clearReport} aria-label="Clear report" aria-describedby="clear-report-tooltip" className="relative inline-flex h-10 w-10 items-center justify-center rounded-md border border-red-200 bg-white text-red-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]">
        <Trash2 className="h-4 w-4" aria-hidden="true" />
        <Info className="absolute right-0.5 top-0.5 h-2.5 w-2.5" aria-hidden="true" />
      </button>
      <span id="clear-report-tooltip" role="tooltip" className="pointer-events-none absolute right-0 top-full z-20 mt-2 hidden w-max max-w-48 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)] shadow-md group-hover:block group-focus-within:block">Clear report</span>
    </span>
  );
  const copyReportButton = report && (
    <span className="group relative inline-flex shrink-0">
      <button type="button" onClick={() => void copyReport()} disabled={hsdesDetailsLoading} aria-label="Copy report" aria-describedby="copy-report-tooltip" className="relative inline-flex h-10 w-10 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-alt)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-60">
        <Copy className="h-4 w-4" aria-hidden="true" />
        <Info className="absolute right-0.5 top-0.5 h-2.5 w-2.5 text-[var(--text-muted)]" aria-hidden="true" />
      </button>
      <span id="copy-report-tooltip" role="tooltip" className="pointer-events-none absolute right-0 top-full z-20 mt-2 hidden w-max max-w-48 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)] shadow-md group-hover:block group-focus-within:block">Copy report</span>
    </span>
  );
  const hsdFailureSection = report && report.sectionVisibility?.hsdFailureSummary !== false && hsdFailureSummaries.length > 0 && (
    <section className="border-t border-[#d4e0eb] px-5 py-6 sm:px-7">
      <h2 className="mb-4 text-base font-bold text-[#204e76]">HSDs with 5 or More Failed Runs</h2>
      {report.sightingWarning && <p role="status" className="mt-3 border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900">HSDES titles may be unavailable: {report.sightingWarning}</p>}
      <div className="mt-3 overflow-x-auto border border-[#b8cadb]">
          <table className="w-full min-w-[760px] border-collapse text-left text-sm">
            <thead className="bg-[#204e76] text-xs font-semibold text-white">
              <tr><th className="w-40 px-3 py-2.5">Domain</th><th className="w-36 px-3 py-2.5">HSD</th><th className="w-28 px-3 py-2.5 text-right">Failed Test</th><th className="px-3 py-2.5">Title &amp; Status</th></tr>
            </thead>
            <tbody className="divide-y divide-[#cfdae5]">
              {hsdFailureSummaries.map((summary) => {
                const issue = hsdesIssueById.get(summary.hsdId);
                const domain = summary.domains.length === 1
                  ? formatValidationGroup(summary.domains[0].domain)
                  : summary.domains.map(({ domain: name, failedRuns }) => `${formatValidationGroup(name)} (${failedRuns})`).join(", ");
                return (
                  <tr key={summary.hsdId} className="even:bg-[#edf3f9]">
                    <td className="px-3 py-2">{domain}</td>
                    <td className="break-all px-3 py-2"><a href={`https://hsdes.intel.com/appstore/article-one/#/article/${encodeURIComponent(summary.hsdId)}`} target="_blank" rel="noopener noreferrer" className="font-medium text-[#205d92] underline underline-offset-2">{summary.hsdId}</a></td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-[#bb3846]">{summary.failedRuns}</td>
                    <td className="break-words px-3 py-2">
                      {report.hsdFailureTitles?.[summary.hsdId] || issue?.title || "Loading title…"}
                      <div className="mt-1 text-xs text-[#647e94]">Status: {report.hsdFailureStatuses?.[summary.hsdId] || issue?.status || (hsdesDetailsLoading ? "Loading…" : "Unknown")}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
      </div>
    </section>
  );
  return (
    <div className="mx-auto max-w-7xl text-[var(--text)]">
      <div className="mb-5 flex items-center gap-2">
        <CalendarDays className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
        <h1 className="text-lg font-semibold">Weekly Report</h1>
      </div>
      <section className="border-y border-[var(--border)] bg-[var(--surface)] px-4 py-4">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <div className="w-full min-w-0 sm:w-48 sm:max-w-xs sm:flex-1">
            <label className="block text-xs font-semibold text-[var(--text-muted)]">Execution cycle
              <select
                value={selectedCycleId}
                disabled={busy || loadingSaved}
                onChange={(event) => {
                  selectedReportKeyRef.current = "";
                  setSelectedReportKey("");
                  setSelectedCycleId(event.target.value);
                  setReport(null);
                  setReportLabel(null);
                  setHsdesDetailsError("");
                  setHsdesDetailsLoading(false);
                  setCopyStatus("");
                  try { window.sessionStorage.removeItem(WEEKLY_REPORT_STORAGE_KEY); } catch { /* Ignore unavailable browser storage. */ }
                }}
                className={`mt-1 ${control}`}
              >
                {reportCycles.map((cycle) => <option key={cycle.id} value={cycle.id}>{cycle.name}</option>)}
              </select>
            </label>
          </div>
          <div className="w-full min-w-0 sm:w-48 sm:max-w-xs sm:flex-1">
            <label className="block text-xs font-semibold text-[var(--text-muted)]">Saved daily / weekly report
              <select
                value={selectedReportKey}
                disabled={busy || loadingSaved}
                onChange={(event) => {
                  selectedReportKeyRef.current = event.target.value;
                  setSelectedReportKey(event.target.value);
                  setReport(null);
                  setReportLabel(null);
                  setHsdesDetailsError("");
                  setHsdesDetailsLoading(false);
                  setCopyStatus("");
                  try { window.sessionStorage.removeItem(WEEKLY_REPORT_STORAGE_KEY); } catch { /* Ignore unavailable browser storage. */ }
                }}
                className={`mt-1 ${control}`}
              >
                {availableReportKeys.map((key) => <option key={key} value={key}>{reportOptionLabel(key)}</option>)}
              </select>
            </label>
          </div>
          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-3">
            {createReportButton}
            {loadReportButton}
            {downloadButton}
            {clearReportButton}
            {copyReportButton}
          </div>
        </div>
        {isCurrentDaySelected && <p className="mt-2 overflow-x-auto whitespace-nowrap text-xs text-[var(--text-muted)]" role="status">{selectedReportIsSaved ? "Current snapshot saved; the final day report replaces it tomorrow after 12:05 AM IST." : "Create a current report now; its snapshot is saved and finalized tomorrow after 12:05 AM IST."}</p>}
        {loadingSaved && <p className="mt-3 text-sm text-[var(--text-muted)]" role="status">Loading saved reports…</p>}
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        {copyStatus && <p role="status" className={`mt-3 text-sm ${copyStatus.startsWith("Could not") ? "text-red-600" : "text-[var(--text-muted)]"}`}>{copyStatus}</p>}
      </section>

      {!report && !loadingSaved && reportReady && <p className="py-12 text-center text-sm text-[var(--text-muted)]">{isCurrentDaySelected ? "Create a report to see today’s data so far." : "Select a saved day and load its report."}</p>}
      {report && <article ref={reportElementRef} className="mt-6 border border-[#c1d3e2] bg-white text-[#253646] shadow-sm">
        <header className="border-l-4 border-[#204e76] px-5 py-5 sm:px-7">
          <p className="text-base font-semibold text-[#204e76]">
            {reportLabel && <>{reportLabel} · </>}
            {timeLabel(report.from)} – {timeLabel(new Date(Date.parse(report.to) - 1).toISOString())} IST
          </p>
          <p className="mt-4 border-l-[3px] border-[#d7a02b] bg-[#fff6d6] px-3 py-2 text-sm leading-relaxed text-[#594416]">
            <strong>Note:</strong> This report was generated with AI assistance. The updates have been reviewed for accuracy.
          </p>
          <div className="mt-4 space-y-2">
            {report.suites.map((suite, index) => (
              <div key={suite} data-copy-suite className="flex items-start gap-3 text-sm">
                <span className="w-14 shrink-0 font-semibold text-[#204e76]">Suite {index + 1}</span>
                <span className="min-w-0 break-all text-[#435f78]">{suite}</span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs text-[#60788e]">Generated {timeLabel(report.generatedAt)} IST</p>
        </header>

        <section className="border-t border-[#d4e0eb] px-5 py-6 sm:px-7">
          <h3 className="mb-4 text-base font-bold text-[#204e76]">Execution Summary</h3>
          <div data-copy-metrics className="grid grid-cols-2 gap-x-3 gap-y-4 border-y border-[#c4d6e5] bg-[#eef4fa] px-3 py-4 sm:grid-cols-3 xl:grid-cols-5">
            {[
              ["Execution Attempted", attempted.toLocaleString(), percentage(attempted, report.planned), "text-[#204e76]", "border-[#204e76]"],
              ["Test Passed", report.latestPassed.toLocaleString(), percentage(report.latestPassed, report.planned), "text-[#087a50]", "border-[#087a50]"],
              ["Test Failed", report.latestFailed.toLocaleString(), percentage(report.latestFailed, report.planned), "text-[#bb3846]", "border-[#bb3846]"],
              ["Test Blocked", report.blockedLines.toLocaleString(), percentage(report.blockedLines, report.planned), "text-[#aa5420]", "border-[#aa5420]"],
              ["Not Run", report.latestNotRun.toLocaleString(), percentage(report.latestNotRun, report.planned), "text-[#9a6313]", "border-[#c1852c]"],
            ].map(([label, count, percent, color, border]) => (
              <div key={label} className={`border-l-[3px] pl-3 ${border}`}>
                <p className="text-xs font-medium text-[#4e6c84]">
                  {label}
                  {label === "Execution Attempted" && <> <span className="ml-1 text-[11px] font-normal text-[#60788e]">(pass + fail + rerun created)</span></>}
                </p>
                <p data-copy-pair className={`mt-1 flex flex-wrap items-baseline gap-x-2 font-bold tabular-nums ${color}`}>
                  <span className="text-xl">{count}</span>
                  <span className="text-sm font-semibold">{percent}</span>
                </p>
                {label === "Not Run" && <p className="mt-1 text-[11px] font-medium text-[#60788e]">Yet to attempt: {yetToAttempt.toLocaleString()} ({reportPercentage(yetToAttempt, report.planned)})</p>}
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-[#60788e]">Execution Attempted includes {report.latestRerunPendingRunning} PendingRunning/PendingGatekeepers reruns (index &gt; 0); those tests also appear in the current Not run count.</p>
          <div className="mt-5 rounded-md border border-[#d4e0eb] bg-[#f7f9fc] px-4 py-3 text-sm leading-relaxed text-[#253646] [&_p]:my-1 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5" dangerouslySetInnerHTML={{ __html: renderExecutionSummaryHtml(report.executionSummaryText?.trim() || DEFAULT_EXECUTION_SUMMARY_TEXT, executionSummaryValues(report)) }} />
          <h4 className="mt-5 text-sm font-bold text-[#204e76]">Links</h4>
          <ul className="mt-2 list-disc pl-5 text-sm">
            {reportLinks.map((link) => <li key={`${link.label}-${link.url}`}><a href={link.url} target="_blank" rel="noopener noreferrer" className="font-medium text-[#205d92] underline underline-offset-2 hover:text-[#123b60]">{link.label}</a></li>)}
            {!reportLinks.length && <li className="text-[#647e94]">No links configured.</li>}
          </ul>
          {p1Snapshot && p1Totals && <section data-copy-section className="mt-6 border-t border-[#d4e0eb] pt-5" aria-labelledby="report-p1-status-heading">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div><h4 id="report-p1-status-heading" className="text-sm font-bold text-[#204e76]">DMR-AP2 A1 Tape-In VV Test Status</h4><p className="mt-1 text-xs text-[#60788e]">P1-tagged tests · AP2 A0 · latest saved execution snapshot</p></div>
              <p className="text-xs tabular-nums text-[#60788e]">As of {timeLabel(p1Snapshot.statusCapturedAt)} IST</p>
            </div>
            {p1Snapshot.stale && <p className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">{p1Snapshot.warning || "Showing the last successful P1 snapshot."}</p>}
            <div className="overflow-x-auto border border-[#b8cadb]">
              <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                <thead className="bg-[#204e76] text-xs font-semibold text-white"><tr>{["Domain", "P1 total", "Passed", "Failed", "Blocked", "In progress", "Not run"].map((heading) => <th key={heading} scope="col" className="px-3 py-2.5">{heading}</th>)}</tr></thead>
                <tbody className="divide-y divide-[#cfdae5]">
                  {p1Snapshot.domains.map((domain) => <tr key={domain.domain} className="even:bg-[#edf3f9]"><th scope="row" className="px-3 py-2 font-semibold text-[#244c70]">{domain.domain === "Unmapped" ? domain.domain : formatValidationGroup(domain.domain)}</th><td className="px-3 py-2 tabular-nums">{domain.total}</td><td className="px-3 py-2 tabular-nums text-green-700">{domain.passed}</td><td className="px-3 py-2 tabular-nums text-red-700">{domain.failed}</td><td className="px-3 py-2 tabular-nums text-amber-700">{domain.blocked}</td><td className="px-3 py-2 tabular-nums">{domain.inProgress}</td><td className="px-3 py-2 tabular-nums">{domain.notRun}</td></tr>)}
                  {!p1Snapshot.domains.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-[#647e94]">No P1-tagged tests found in this suite.</td></tr>}
                </tbody>
                <tfoot className="border-t-2 border-[#94aec6] bg-[#dce8f4] font-bold text-[#173f60]"><tr><th scope="row" className="px-3 py-2 text-left">Total</th>{[p1Totals.total, p1Totals.passed, p1Totals.failed, p1Totals.blocked, p1Totals.inProgress, p1Totals.notRun].map((value, index) => <td key={index} className="px-3 py-2 tabular-nums">{value}</td>)}</tr></tfoot>
              </table>
            </div>
            {(p1Totals.other > 0 || p1Totals.unavailable > 0) && <p className="mt-2 text-xs text-[#60788e]">{[p1Totals.other > 0 ? `Other states: ${p1Totals.other}` : "", p1Totals.unavailable > 0 ? `Unavailable states: ${p1Totals.unavailable}` : ""].filter(Boolean).join(" · ")}</p>}
          </section>}
          {report.sectionVisibility?.cpuAllocation !== false && <>
          {report.cpuAllocationEnabled !== false && <>
          <h4 className="mt-5 text-sm font-bold text-[#204e76]">{displayCpuAllocationTitle(report.cpuBreakdownTitle)}</h4>
          <div className="mt-3 overflow-x-auto border border-[#b8cadb]">
            <table className="w-full min-w-[480px] border-collapse text-left text-sm">
              <thead className="bg-[#204e76] text-xs font-semibold text-white">
                <tr><th className="px-3 py-2.5">{cpuBaseLabels.team}</th><th className="px-3 py-2.5">{cpuBaseLabels.x1}</th><th className="px-3 py-2.5">{cpuBaseLabels.x4}</th>{cpuColumns.map((column) => <th key={column} className="px-3 py-2.5">{column}</th>)}{!hasCustomTotal && <th className="px-3 py-2.5">Total</th>}</tr>
              </thead>
              <tbody className="divide-y divide-[#cfdae5]">
                {teamPlatformCounts.map((row) => (
                  <tr key={row.team} className="even:bg-[#edf3f9]">
                    <th className="px-3 py-2 font-semibold text-[#244c70]">{row.team}</th>
                    <td className="px-3 py-2 tabular-nums">{row.x1.toLocaleString()}</td>
                    <td className="px-3 py-2 tabular-nums">{row.x4.toLocaleString()}</td>
                    {cpuColumns.map((column, index) => <td key={column} className="px-3 py-2 tabular-nums">{(row.extraCounts?.[index] ?? 0).toLocaleString()}</td>)}
                    {!hasCustomTotal && <td className="px-3 py-2 font-semibold tabular-nums">{(row.x1 + row.x4 + (row.extraCounts ?? []).reduce((sum, count) => sum + count, 0)).toLocaleString()}</td>}
                  </tr>
                ))}
              </tbody>
              {!hasCustomTotal && <tfoot className="border-t-2 border-[#94aec6] bg-[#dce8f4] font-bold text-[#173f60]">
                <tr><th className="px-3 py-2 text-left">Total</th><td className="px-3 py-2 tabular-nums">{teamPlatformTotals.x1.toLocaleString()}</td><td className="px-3 py-2 tabular-nums">{teamPlatformTotals.x4.toLocaleString()}</td>{teamPlatformTotals.extraCounts.map((count, index) => <td key={cpuColumns[index]} className="px-3 py-2 tabular-nums">{count.toLocaleString()}</td>)}<td className="px-3 py-2 tabular-nums">{cpuTotal.toLocaleString()}</td></tr>
              </tfoot>}
            </table>
          </div>
          </>}
          {(report.customTables ?? []).filter((customTable) => customTable.enabled !== false).map((customTable) => (
            <section key={customTable.id} className="mt-6">
              <h4 className="mb-3 text-sm font-bold text-[#204e76]">{customTable.title}</h4>
              <div className="overflow-x-auto border border-[#b8cadb]">
                <table className="w-full min-w-[520px] border-collapse text-left text-sm">
                  <thead className="bg-[#204e76] text-xs font-semibold text-white">
                    <tr>{customTable.columns.map((column, index) => {
                      const isTotalColumn = isCustomTableTotalColumn(column);
                      return <th key={`${customTable.id}-header-${index}`} className={`px-3 py-2.5 ${isTotalColumn ? "border-l border-[#7291ac] bg-[#173f60] font-bold text-white" : ""}`}>{column}</th>;
                    })}</tr>
                  </thead>
                  <tbody className="divide-y divide-[#cfdae5]">
                    {customTable.rows.map((row, rowIndex) => {
                      const isTotalRow = isCustomTableTotalRow(row);
                      return (
                        <tr key={`${customTable.id}-row-${rowIndex}`} className={isTotalRow ? "border-t-2 border-[#d5ab59]" : "even:bg-[#edf3f9]"}>
                          {customTable.columns.map((column, columnIndex) => {
                            const totalStyle = isTotalRow ? "bg-[#fff1cf] font-bold text-[#654712]" : isCustomTableTotalColumn(column) ? "border-l border-[#b8cadb] bg-[#dce8f4] font-bold text-[#173f60]" : "";
                            return <td key={`${customTable.id}-cell-${rowIndex}-${columnIndex}`} className={`px-3 py-2 ${totalStyle}`}>{row[columnIndex] ?? ""}</td>;
                          })}
                        </tr>
                      );
                    })}
                    {!customTable.rows.length && <tr><td colSpan={customTable.columns.length} className="px-3 py-6 text-center text-sm text-[#647e94]">No rows configured.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
          </>}
        </section>

        {report.sectionVisibility?.domainWise !== false && <section className="border-t border-[#d4e0eb] px-5 py-6 sm:px-7">
          <h2 className="mb-4 text-base font-bold uppercase text-[#204e76]">Domain-wise data</h2>
          {domainSummary.length ? (
            <div className="overflow-x-auto border border-[#b8cadb]">
              <table className="w-full min-w-[950px] border-collapse text-left text-sm">
                <thead className="bg-[#204e76] text-xs font-semibold text-white">
                  <tr>{["#", "Domain (Owner Team)", "Total", "Pass", "Pass %", "Fail", "Bucketized", "Blocked", "Not run"].map((heading) => <th key={heading} className="px-3 py-3">{heading}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-[#cfdae5]">
                  {domainSummary.map((row, index) => (
                    <tr key={row.domain} className="bg-white even:bg-[#edf3f9]">
                      <td className="px-3 py-2 text-[#72869a]">{index + 1}</td>
                      <th className="px-3 py-2 font-semibold text-[#244c70]">{formatValidationGroup(row.domain)}</th>
                      <td className="px-3 py-2 tabular-nums">{row.tests.toLocaleString()}</td>
                      <td className="px-3 py-2 tabular-nums text-green-600">{row.passed.toLocaleString()}</td>
                      <td className={`px-3 py-2 tabular-nums ${row.passRatePct >= 80 ? "font-bold text-emerald-600" : "text-orange-500"}`}>{row.passRatePct}%</td>
                      <td className="px-3 py-2 tabular-nums text-red-600">{row.failed.toLocaleString()}</td>
                      <td className="px-3 py-2 tabular-nums">
                        <div className="flex items-center gap-2.5">
                          <span className="font-semibold">{row.bucketized.toLocaleString()}</span>
                          <span className="flex flex-col whitespace-nowrap text-[11px] leading-4">
                            <span className="text-sky-600">HSD Raised {row.bucketizedWithHsd}</span>
                            <span className="text-orange-500">Under Triage {row.bucketizedUnderTriage}</span>
                            <span className="text-[var(--text-muted)]">Yet to Triage {row.bucketizedNoHsd}</span>
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2 tabular-nums text-amber-600">{row.blocked.toLocaleString()}</td>
                      <td className="px-3 py-2 tabular-nums text-[var(--text-muted)]">{row.notRun.toLocaleString()}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-[#94aec6] bg-[#dce8f4] font-bold text-[#173f60]">
                    <td className="px-3 py-2" />
                    <th className="px-3 py-2 text-left">Total / Average</th>
                    <td className="px-3 py-2 tabular-nums">{domainTotals.tests.toLocaleString()}</td>
                    <td className="px-3 py-2 tabular-nums text-green-700">{domainTotals.passed.toLocaleString()}</td>
                    <td className="px-3 py-2 tabular-nums">{domainPassRate}%</td>
                    <td className="px-3 py-2 tabular-nums text-red-700">{domainTotals.failed.toLocaleString()}</td>
                    <td className="px-3 py-2 tabular-nums">
                      <div className="flex items-center gap-2.5">
                        <span>{domainTotals.bucketized.toLocaleString()}</span>
                        <span className="flex flex-col whitespace-nowrap text-[11px] leading-4 font-normal">
                          <span className="text-sky-700">HSD Raised {domainTotals.bucketizedWithHsd}</span>
                          <span className="text-orange-700">Under Triage {domainTotals.bucketizedUnderTriage}</span>
                          <span className="text-[var(--text-muted)]">Yet to Triage {domainTotals.bucketizedNoHsd}</span>
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2 tabular-nums text-amber-700">{domainTotals.blocked.toLocaleString()}</td>
                    <td className="px-3 py-2 tabular-nums">{domainTotals.notRun.toLocaleString()}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-[#647e94]">Domain-wise data is unavailable in this saved report. Create a report with the current version to include it.</p>
          )}
        </section>}

        {report.sectionVisibility?.domainWise !== false && failureProgress && <section className="border-t border-[#d4e0eb] px-5 py-6 sm:px-7">
          <h2 className="mb-4 text-base font-bold text-[#204e76]">Progress on Failed Tests</h2>
          <div className="overflow-x-auto border border-[#b8cadb]">
            <table className="w-full min-w-[1100px] border-collapse text-sm">
              <thead className="bg-[#204e76] text-xs font-semibold text-white">
                <tr>
                  <th scope="col" className="border border-[#b8cadb] px-3 py-3 text-left">Domain</th>
                  {failureProgress.days.map((day) => <th key={day.date} scope="col" title={day.date} className="border border-[#b8cadb] px-3 py-3 text-center">Failure Count ({day.label})</th>)}
                </tr>
              </thead>
              <tbody>
                {failureProgress.rows.map((row) => <tr key={row.domain} className="bg-white even:bg-[#edf3f9]">
                  <th scope="row" className="border border-[#b8cadb] px-3 py-2 text-left font-semibold text-[#244c70]">{formatValidationGroup(row.domain)}</th>
                  {row.counts.map((count, index) => <td key={failureProgress.days[index].date} title={count === null ? "No saved domain snapshot" : failureProgress.days[index].date} className="border border-[#b8cadb] px-3 py-2 text-center tabular-nums">{count === null ? "\u2014" : count.toLocaleString()}</td>)}
                </tr>)}
                {!failureProgress.rows.length && <tr><td colSpan={failureProgress.days.length + 1} className="px-3 py-6 text-center text-[#647e94]">No domain failure snapshots available.</td></tr>}
              </tbody>
              <tfoot className="bg-[#fff1bd] font-bold text-[#594416]">
                <tr><th scope="row" className="border border-[#b8cadb] px-3 py-2 text-left">Total Failure</th>{failureProgress.days.map((day) => <td key={day.date} title={day.total === null ? "No saved snapshot" : day.date} className="border border-[#b8cadb] px-3 py-2 text-center tabular-nums">{day.total === null ? "\u2014" : day.total.toLocaleString()}</td>)}</tr>
              </tfoot>
            </table>
          </div>
        </section>}

        {report.sectionVisibility?.overallFailureBreakdown !== false && <Breakdown title="Overall Validation group-wise failure breakdown" rows={report.backlogFailures} prebootAbortCounts={report.prebootAbortCounts} highlightFailureBreakdown />}
        {hsdFailureSection}
        {report.sectionVisibility?.hsdFailureSummary !== false && <section className="border-t border-[#d4e0eb] px-5 py-6 sm:px-7">
          <h2 className="mb-1 text-base font-bold text-[#204e76]">HSDES Issues Linked to Failed Tests</h2>
          {hsdesDetailsLoading && <p role="status" className="mb-3 text-xs text-[#647e94]">Loading missing HSD details...</p>}
          {hsdesDetailsError && <p role="alert" className="mb-3 border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900">{hsdesDetailsError}</p>}
          {bucketizedHsdIssues.length ? (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#57718a]">Showing {filteredBucketizedHsdIssues.length} of {bucketizedHsdIssues.length} bucketized HSDs across {bucketizedHsdDomains.length} domains.</p>
                <div ref={bucketizedFiltersRef} className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-xs font-semibold text-[#244c70]">Domain
                    <select value={activeBucketizedHsdDomain} onChange={(event) => setBucketizedHsdDomainFilter(event.target.value)} className="h-8 rounded-md border border-[#b8cadb] bg-white px-2 text-xs font-normal text-[#253646]">
                      <option value="all">All domains ({bucketizedHsdIssues.length})</option>
                      {bucketizedHsdDomains.map((domain) => <option key={domain} value={domain}>{formatValidationGroup(domain)} ({bucketizedHsdIssues.filter((issue) => issue.domain === domain).length})</option>)}
                    </select>
                  </label>
                  <details className="relative text-xs">
                    <summary className="flex h-8 cursor-pointer list-none items-center gap-2 rounded-md border border-[#b8cadb] bg-white px-2 text-[#244c70]">
                      <span className="font-semibold">Report Type</span>
                      <span className="text-[#253646]">{activeBucketizedHsdReportTypes === null ? `All types (${bucketizedHsdReportTypes.length})` : `${activeBucketizedHsdReportTypes.length} selected`}</span>
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </summary>
                    <div className="absolute right-0 z-20 mt-1 max-h-64 w-56 overflow-y-auto border border-[#b8cadb] bg-white py-1 shadow-lg">
                      <label className="flex cursor-pointer items-center gap-2 border-b border-[#d4e0eb] px-3 py-2 font-semibold text-[#244c70]">
                        <input
                          type="checkbox"
                          checked={activeBucketizedHsdReportTypes === null}
                          onChange={() => setBucketizedHsdReportTypeFilter((current) => current === null ? [] : null)}
                          className="accent-[#204e76]"
                        />
                        All report types ({bucketizedHsdReportTypes.length})
                      </label>
                      {bucketizedHsdReportTypes.map((reportType) => {
                        const checked = activeBucketizedHsdReportTypes === null || activeBucketizedHsdReportTypes.includes(reportType);
                        return (
                          <label key={reportType} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-[#253646] hover:bg-[#edf3f9]">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(event) => setBucketizedHsdReportTypeFilter((current) => {
                                const next = new Set(current ?? bucketizedHsdReportTypes);
                                if (event.target.checked) next.add(reportType);
                                else next.delete(reportType);
                                return next.size === bucketizedHsdReportTypes.length ? null : [...next];
                              })}
                              className="accent-[#204e76]"
                            />
                            {reportType}
                          </label>
                        );
                      })}
                    </div>
                  </details>
                  <details className="relative text-xs">
                    <summary className="flex h-8 cursor-pointer list-none items-center gap-2 rounded-md border border-[#b8cadb] bg-white px-2 text-[#244c70]">
                      <span className="font-semibold">Status</span>
                      <span className="text-[#253646]">{activeBucketizedHsdStatuses === null ? `All statuses (${bucketizedHsdStatuses.length})` : `${activeBucketizedHsdStatuses.length} selected`}</span>
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </summary>
                    <div className="absolute right-0 z-20 mt-1 max-h-64 w-56 overflow-y-auto border border-[#b8cadb] bg-white py-1 shadow-lg">
                      <label className="flex cursor-pointer items-center gap-2 border-b border-[#d4e0eb] px-3 py-2 font-semibold text-[#244c70]">
                        <input
                          type="checkbox"
                          checked={activeBucketizedHsdStatuses === null}
                          onChange={() => setBucketizedHsdStatusFilter((current) => current === null ? [] : null)}
                          className="accent-[#204e76]"
                        />
                        All statuses ({bucketizedHsdStatuses.length})
                      </label>
                      {bucketizedHsdStatuses.map((status) => {
                        const checked = activeBucketizedHsdStatuses === null || activeBucketizedHsdStatuses.includes(status);
                        return (
                          <label key={status} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-[#253646] hover:bg-[#edf3f9]">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(event) => setBucketizedHsdStatusFilter((current) => {
                                const next = new Set(current ?? bucketizedHsdStatuses);
                                if (event.target.checked) next.add(status);
                                else next.delete(status);
                                return next.size === bucketizedHsdStatuses.length ? null : [...next];
                              })}
                              className="accent-[#204e76]"
                            />
                            {status}
                          </label>
                        );
                      })}
                    </div>
                  </details>
                </div>
              </div>
              <div data-copy-expand className="max-h-[32rem] overflow-auto overscroll-contain border border-[#b8cadb]">
                <table className="w-full min-w-[850px] border-collapse text-left text-xs" style={{ fontFamily: '"Courier New", Courier, monospace' }}>
                  <thead className="sticky top-0 z-10 bg-[#204e76] text-[11px] font-semibold text-white">
                    <tr><th className="w-40 px-2.5 py-2">Domain</th><th className="w-36 px-2.5 py-2">HSDES ID</th><th className="w-32 px-2.5 py-2">Report Type</th><th className="px-2.5 py-2">Title</th><th className="w-28 px-2.5 py-2">Status</th><th className="w-24 px-2.5 py-2">Days open</th></tr>
                  </thead>
                  <tbody className="divide-y divide-[#cfdae5]">
                    {filteredBucketizedHsdIssues.map((issue) => (
                      <tr key={`${issue.id}-${issue.domain}`} className="even:bg-[#edf3f9]">
                        <td className="px-2.5 py-2">{formatValidationGroup(issue.domain)}</td>
                        <td className="break-all px-2.5 py-2"><a href={`https://hsdes.intel.com/appstore/article-one/#/${encodeURIComponent(issue.id)}`} target="_blank" rel="noopener noreferrer" className="font-medium text-[#205d92] underline underline-offset-2">{issue.id}</a></td>
                        <td className="break-words px-2.5 py-2">{issue.reportType}</td>
                        <td className="break-words px-2.5 py-2">{issue.title}</td>
                        <td className="px-2.5 py-2">{issue.status}</td>
                        <td className="px-2.5 py-2 tabular-nums">{issue.daysOpen ?? "—"}</td>
                      </tr>
                    ))}
                    {!filteredBucketizedHsdIssues.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-[#647e94]">No HSDs match the selected filters.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="mt-3 text-sm text-[#647e94]">No bucketized HSDs found for this report.</p>
          )}
        </section>}
        {report.sectionVisibility?.openHsdesIssues !== false && <section className="border-t border-[#d4e0eb] px-5 py-6 sm:px-7">
          <h2 className="mb-1 text-base font-bold text-[#204e76]">Open HSDES Issues by Domain</h2>
          {hsdesDetailsLoading ? (
            <p role="status" className="mt-3 text-sm text-[#647e94]">Refreshing HSDES details for this saved report…</p>
          ) : hsdesDetailsError ? (
            <p role="alert" className="mt-3 border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900">{hsdesDetailsError}</p>
          ) : report.sightingWarning ? (
            <p role="status" className="mt-3 border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900">HSDES issue list unavailable: {report.sightingWarning}</p>
          ) : hsdesIssuesByDomain.length ? (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#57718a]">Showing {filteredHsdesIssues.length} of {openHsdesIssues.length} open HSDES issues across {hsdesIssuesByDomain.length} domains.</p>
                <label className="flex items-center gap-2 text-xs font-semibold text-[#244c70]">Domain
                  <select value={activeHsdesDomain} onChange={(event) => setHsdesDomainFilter(event.target.value)} className="h-8 rounded-md border border-[#b8cadb] bg-white px-2 text-xs font-normal text-[#253646]">
                    <option value="all">All domains ({openHsdesIssues.length})</option>
                    {hsdesIssuesByDomain.map(([domain, issues]) => <option key={domain} value={domain}>{formatValidationGroup(domain)} ({issues.length})</option>)}
                  </select>
                </label>
              </div>
              <div data-copy-expand className="max-h-[32rem] overflow-auto overscroll-contain border border-[#b8cadb]">
                <table className="w-full min-w-[850px] border-collapse text-left text-xs" style={{ fontFamily: '"Courier New", Courier, monospace' }}>
                  <thead className="sticky top-0 z-10 bg-[#204e76] text-[11px] font-semibold text-white">
                    <tr><th className="w-40 px-2.5 py-2">Domain</th><th className="w-36 px-2.5 py-2">HSDES ID</th><th className="w-32 px-2.5 py-2">Report Type</th><th className="px-2.5 py-2">Title</th><th className="w-28 px-2.5 py-2">Status</th><th className="w-24 px-2.5 py-2">Days open</th></tr>
                  </thead>
                  <tbody className="divide-y divide-[#cfdae5]">
                    {filteredHsdesIssues.map((issue) => (
                      <tr key={issue.id} className="even:bg-[#edf3f9]">
                        <td className="px-2.5 py-2">{formatValidationGroup(issue.domain)}</td>
                        <td className="break-all px-2.5 py-2"><a href={`https://hsdes.intel.com/appstore/article-one/#/${encodeURIComponent(issue.id)}`} target="_blank" rel="noopener noreferrer" className="font-medium text-[#205d92] underline underline-offset-2">{issue.id}</a></td>
                        <td className="break-words px-2.5 py-2">{issue.reportType || "Unknown"}</td>
                        <td className="break-words px-2.5 py-2">{issue.title || "Untitled"}</td>
                        <td className="px-2.5 py-2">{issue.status}</td>
                        <td className="px-2.5 py-2 tabular-nums">{issue.daysOpen}</td>
                      </tr>
                    ))}
                    {!filteredHsdesIssues.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-[#647e94]">No issues in this domain.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="mt-3 text-sm text-[#647e94]">No open HSDES issues found.</p>
          )}
        </section>}
      </article>}
    </div>
  );
}