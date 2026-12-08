import type { FailureRow, Stage, WeeklyReport, WeeklyReportDomainSummary } from "./weekly-report";
import { buildFailureProgress, weeklyReportYetToAttemptCount } from "./weekly-report-metrics";
import { formatValidationGroupName } from "./normalize";
import { displayCpuAllocationTitle, isCustomTableTotalColumn, isCustomTableTotalRow } from "./weekly-report-display";
import { getDailyReportLabel, getISTDateKey } from "./work-weeks";
import { executionSummaryValues, renderExecutionSummaryHtml } from "./execution-summary-format";
import { DEFAULT_EXECUTION_SUMMARY_TEXT } from "./weekly-report-defaults";
import { normalizeHsdesReportType } from "./hsdes-report-type";

const stages: Stage[] = ["Preboot", "PreTest", "Test", "PostTest", "Cleanup"];

export function weeklyReportEmailSubject(report: WeeklyReport, subjectTemplate?: string) {
  const reportDate = getISTDateKey(new Date(report.from));
  const cycleName = report.executionCycleName?.trim() || (report.executionCycleId === "b0" ? "DMR AP1 PV B0 Execution" : "DMR AP1 B2 Execution");
  const template = subjectTemplate?.trim() || `${cycleName} Daily Status Report For {{reportDay}}`;
  return template.replaceAll("{{reportDay}}", getDailyReportLabel(reportDate));
}

export function weeklyReportEmailFilename(report: WeeklyReport, subjectTemplate?: string) {
  return `${weeklyReportEmailSubject(report, subjectTemplate).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "")}.html`;
}

export const weeklyReportEmailSignatureText = "\n\n\nRegards,\nKrishna Kunal";

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

function cell(value: string | number, header = false, darkHeader = false, alignment: "left" | "center" = "left") {
  const tag = header ? "th" : "td";
  const weight = header
    ? darkHeader ? "font-weight:600;color:#fff;background:#204e76;" : "font-weight:600;color:#204e76;background:#eaf1f7;"
    : "";
  const text = String(value);
  const statusSeparator = text.indexOf("\nStatus: ");
  const content = statusSeparator < 0
    ? escapeHtml(text)
    : `${escapeHtml(text.slice(0, statusSeparator))}<br><strong>Status: ${escapeHtml(text.slice(statusSeparator + 9))}</strong>`;
  return `<${tag} style="border:1px solid #cbd7e2;padding:7px 9px;text-align:${alignment};vertical-align:top;${weight}">${content}</${tag}>`;
}

function table(headers: string[], rows: (string | number)[][], darkHeader = true) {
  return `<div style="overflow-x:auto;margin:10px 0 20px"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr>${headers.map((header) => cell(header, true, darkHeader)).join("")}</tr></thead><tbody>${rows.length ? rows.map((row, index) => `<tr style="background:${index % 2 ? "#edf3f9" : "#fff"}">${row.map((value) => cell(value)).join("")}</tr>`).join("") : `<tr>${cell("No data")}</tr>`}</tbody></table></div>`;
}

function customTable(headers: string[], rows: (string | number)[][]) {
  const headerCells = headers.map((header) => {
    const total = isCustomTableTotalColumn(header);
    return `<th style="border:1px solid #cbd7e2;padding:7px 9px;text-align:left;vertical-align:top;background:${total ? "#173f60" : "#204e76"};color:#fff;font-weight:700">${escapeHtml(header)}</th>`;
  }).join("");
  const bodyRows = rows.map((row, rowIndex) => {
    const totalRow = isCustomTableTotalRow(row);
    const cells = headers.map((_, columnIndex) => {
      const value = row[columnIndex] ?? "";
      const totalColumn = isCustomTableTotalColumn(headers[columnIndex]);
      const background = totalRow ? "#fff1cf" : totalColumn ? "#dce8f4" : rowIndex % 2 ? "#edf3f9" : "#fff";
      const emphasis = totalRow ? "color:#654712;font-weight:700;border-top:2px solid #d5ab59;" : totalColumn ? "color:#173f60;font-weight:700;" : "";
      return `<td style="border:1px solid #cbd7e2;padding:7px 9px;text-align:left;vertical-align:top;background:${background};${emphasis}">${escapeHtml(String(value))}</td>`;
    }).join("");
    return `<tr>${cells}</tr>`;
  }).join("");
  const emptyRow = `<tr><td colspan="${headers.length}" style="border:1px solid #cbd7e2;padding:7px 9px;color:#647e94;text-align:center">No rows configured.</td></tr>`;
  return `<div style="overflow-x:auto;margin:10px 0 20px"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows || emptyRow}</tbody></table></div>`;
}

function breakdownCell(value: string | number, color: string, bold = false) {
  return `<td style="border:1px solid #cbd7e2;padding:7px 9px;text-align:left;vertical-align:top;color:${color};${bold ? "font-weight:700;" : ""}">${escapeHtml(String(value))}</td>`;
}

function section(title: string, content: string) {
  if (title === "HSDs with 5 or More Failed Runs" && content.includes(">No data</td>")) return "";
  return `<h2 style="margin:26px 0 8px;border-bottom:2px solid #d7e3ee;padding-bottom:7px;color:#204e76;font-size:17px">${escapeHtml(title)}</h2>${content}`;
}

function failureTable(title: string, rows: FailureRow[]) {
  if (title === "Failure Breakdown in Selected Window") return "";
  const breakdownText = "failure breakdown";
  const breakdownIndex = title.toLowerCase().indexOf(breakdownText);
  const heading = breakdownIndex < 0
    ? escapeHtml(title)
    : `${escapeHtml(title.slice(0, breakdownIndex))}<span style="color:#dc2626">${escapeHtml(title.slice(breakdownIndex, breakdownIndex + breakdownText.length))}</span>${escapeHtml(title.slice(breakdownIndex + breakdownText.length))}`;
  const headers = ["Validation Group", "PreBoot", "PreTest", "Test", "PostTest", "Cleanup", "Total", "Sighting IDs Attached"];
  const body = rows.map((row, index) => `<tr style="background:${index % 2 ? "#edf3f9" : "#fff"}">${[
    breakdownCell(formatValidationGroupName(row.group), "#244c70", true),
    ...stages.map((stage) => breakdownCell(row.stages[stage] ?? 0, row.stages[stage] ? "#bb3846" : "#72869a", Boolean(row.stages[stage]))),
    breakdownCell(row.total, "#204e76", true),
    breakdownCell(row.attached, "#087a78", true),
  ].join("")}</tr>`).join("");
  const reportTable = `<div style="overflow-x:auto;margin:10px 0 20px"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr>${headers.map((header) => cell(header, true, true)).join("")}</tr></thead><tbody>${body || `<tr><td colspan="8" style="border:1px solid #cbd7e2;padding:7px 9px;color:#647e94;text-align:center">No failed runs.</td></tr>`}</tbody></table></div>`;
  return `<h2 style="margin:26px 0 8px;border-bottom:2px solid #d7e3ee;padding-bottom:7px;color:#204e76;font-size:17px">${heading}</h2>${reportTable}`;
}

function failureProgressSection(report: WeeklyReport) {
  if (report.sectionVisibility?.domainWise === false) return "";
  const progress = report.failureProgress ?? buildFailureProgress(report);
  const value = (count: number | null) => count === null ? "\u2014" : count.toLocaleString("en-US");
  const headers = ["Domain", ...progress.days.map((day) => `Failure Count (${day.label})`)];
  const body = progress.rows.map((row, index) => `<tr style="background:${index % 2 ? "#edf3f9" : "#fff"}">${cell(formatValidationGroupName(row.domain))}${row.counts.map((count) => cell(value(count), false, false, "center")).join("")}</tr>`).join("");
  const totals = ["Total Failure", ...progress.days.map((day) => value(day.total))];
  const footer = totals.map((count) => `<td style="border:1px solid #cbd7e2;padding:7px 9px;background:#fff1bd;color:#594416;font-weight:700;text-align:center">${escapeHtml(count)}</td>`).join("");
  return section("Progress on Failed Tests", `<div style="overflow-x:auto;margin:10px 0 20px"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr>${headers.map((header, index) => cell(header, true, true, index === 0 ? "left" : "center")).join("")}</tr></thead><tbody>${body || `<tr><td colspan="${headers.length}" style="padding:12px;color:#647e94">No domain failure snapshots available.</td></tr>`}</tbody><tfoot><tr>${footer}</tr></tfoot></table></div>`);
}

function domainSummarySection(rows: WeeklyReportDomainSummary[]) {
  const heading = `<h2 style="margin:26px 0 8px;border-bottom:2px solid #d7e3ee;padding-bottom:7px;color:#204e76;font-size:17px">DOMAIN-WISE DATA</h2>`;
  if (!rows.length) return `${heading}<p style="font-size:12px;color:#647e94">Domain-wise data is unavailable in this saved report.</p>`;

  const totals = rows.reduce((sum, row) => ({
    tests: sum.tests + row.tests,
    passed: sum.passed + row.passed,
    failed: sum.failed + row.failed,
    bucketized: sum.bucketized + row.bucketized,
    bucketizedWithHsd: sum.bucketizedWithHsd + row.bucketizedWithHsd,
    bucketizedUnderTriage: sum.bucketizedUnderTriage + row.bucketizedUnderTriage,
    bucketizedNoHsd: sum.bucketizedNoHsd + row.bucketizedNoHsd,
    blocked: sum.blocked + row.blocked,
    notRun: sum.notRun + row.notRun,
  }), { tests: 0, passed: 0, failed: 0, bucketized: 0, bucketizedWithHsd: 0, bucketizedUnderTriage: 0, bucketizedNoHsd: 0, blocked: 0, notRun: 0 });
  const passRate = (passed: number, tests: number) => tests ? `${(passed / tests * 100).toFixed(1).replace(/\.0$/, "")}%` : "0%";
  const dataCell = (value: string | number, color = "#253646", bold = false) => `<td style="border:1px solid #cbd7e2;padding:7px 9px;text-align:left;vertical-align:top;color:${color};${bold ? "font-weight:700;" : ""}">${escapeHtml(String(value))}</td>`;
  const bucketCell = (row: WeeklyReportDomainSummary) => `<td style="border:1px solid #cbd7e2;padding:7px 9px;text-align:left;vertical-align:top"><strong style="color:#204e76">${row.bucketized}</strong><div style="font-size:11px;line-height:1.4;white-space:nowrap"><span style="color:#0284c7">HSD Raised ${row.bucketizedWithHsd}</span><br><span style="color:#f97316">Under Triage ${row.bucketizedUnderTriage}</span><br><span style="color:#64748b">Yet to Triage ${row.bucketizedNoHsd}</span></div></td>`;
  const renderRow = (row: WeeklyReportDomainSummary, index: number) => `<tr style="background:${index % 2 ? "#edf3f9" : "#fff"}">${dataCell(index + 1, "#72869a")}${dataCell(formatValidationGroupName(row.domain), "#244c70", true)}${dataCell(row.tests.toLocaleString("en-US"))}${dataCell(row.passed.toLocaleString("en-US"), "#16a34a")}${dataCell(`${row.passRatePct}%`, row.passRatePct >= 80 ? "#059669" : "#f97316")}${dataCell(row.failed.toLocaleString("en-US"), "#dc2626")}${bucketCell(row)}${dataCell(row.blocked.toLocaleString("en-US"), "#d97706")}${dataCell(row.notRun.toLocaleString("en-US"), "#64748b")}</tr>`;
  const totalRow = `<tr style="background:#dce8f4;font-weight:700;color:#173f60">${dataCell("")}${dataCell("Total / Average", "#173f60", true)}${dataCell(totals.tests.toLocaleString("en-US"), "#173f60", true)}${dataCell(totals.passed.toLocaleString("en-US"), "#15803d", true)}${dataCell(passRate(totals.passed, totals.tests), "#173f60", true)}${dataCell(totals.failed.toLocaleString("en-US"), "#b91c1c", true)}${bucketCell({ ...totals, domain: "Total", passRatePct: totals.tests ? totals.passed / totals.tests * 100 : 0 })}${dataCell(totals.blocked.toLocaleString("en-US"), "#b45309", true)}${dataCell(totals.notRun.toLocaleString("en-US"), "#173f60", true)}</tr>`;
  const headers = ["#", "Domain (Owner Team)", "Total", "Pass", "Pass %", "Fail", "Bucketized", "Blocked", "Not run"];
  return `${heading}<div style="overflow-x:auto;margin:10px 0 20px"><table style="width:100%;min-width:850px;border-collapse:collapse;font-size:12px"><thead><tr>${headers.map((label) => cell(label, true, true)).join("")}</tr></thead><tbody>${rows.map(renderRow).join("")}${totalRow}</tbody></table></div>`;
}

function bucketizedHsdRows(report: WeeklyReport): (string | number)[][] {
  const issuesById = new Map((report.hsdesIssues ?? []).map((issue) => [issue.id, issue]));
  return (report.hsdFailureSummaries ?? [])
    .flatMap((summary) => summary.domains.map(({ domain }) => {
      const issue = issuesById.get(summary.hsdId);
      return {
        rawDomain: domain,
        domain: formatValidationGroupName(domain),
        id: summary.hsdId,
        reportType: normalizeHsdesReportType(report.hsdFailureReportTypes?.[summary.hsdId], issue?.reportType, "sighting"),
        title: report.hsdFailureTitles?.[summary.hsdId] ?? issue?.title ?? "Not found",
        status: report.hsdFailureStatuses?.[summary.hsdId] ?? issue?.status ?? "Not found",
        daysOpen: report.hsdFailureDaysOpen?.[summary.hsdId] ?? issue?.daysOpen ?? "—",
      };
    }))
    .sort((left, right) => left.rawDomain.localeCompare(right.rawDomain) || left.id.localeCompare(right.id))
    .map(({ domain, id, reportType, title, status, daysOpen }) => [domain, id, reportType, title, status, daysOpen]);
}

function safeReportLink(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? escapeHtml(parsed.href) : "";
  } catch {
    return "";
  }
}

function removeTableSection(documentHtml: string, headingHtml: string) {
  const headingStart = documentHtml.indexOf(headingHtml);
  if (headingStart < 0) return documentHtml;
  const tableStart = documentHtml.indexOf('<div style="overflow-x:auto;margin:10px 0 20px">', headingStart + headingHtml.length);
  const tableEnd = documentHtml.indexOf("</table></div>", tableStart);
  if (tableStart < 0 || tableEnd < 0) return documentHtml;
  return documentHtml.slice(0, headingStart) + documentHtml.slice(tableEnd + "</table></div>".length);
}

function insertAfterTableSection(documentHtml: string, headingHtml: string, content: string) {
  const headingStart = documentHtml.indexOf(headingHtml);
  if (headingStart < 0) return documentHtml;
  const tableStart = documentHtml.indexOf('<div style="overflow-x:auto;margin:10px 0 20px">', headingStart + headingHtml.length);
  const tableEnd = documentHtml.indexOf("</table></div>", tableStart);
  if (tableStart < 0 || tableEnd < 0) return documentHtml;
  const insertAt = tableEnd + "</table></div>".length;
  return documentHtml.slice(0, insertAt) + content + documentHtml.slice(insertAt);
}

function renderWeeklyReportEmailDocument(report: WeeklyReport) {
  const attempted = report.latestPassed + report.latestFailed + report.latestRerunPendingRunning;
  const from = new Date(report.from).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
  const to = new Date(Date.parse(report.to) - 1).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
  const generated = new Date(report.generatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
  const breakdown = new Map(report.backlogFailures.map((row) => [row.group, { ...row, stages: { ...row.stages } }]));
  for (const [group, count] of Object.entries(report.prebootAbortCounts ?? {})) {
    const row = breakdown.get(group) ?? {
      group,
      stages: { Preboot: 0, RebootStation: 0, PreTest: 0, Test: 0, PostTest: 0, Cleanup: 0, Other: 0 },
      total: 0,
      attached: 0,
    };
    row.stages.Preboot = count;
    row.total = Object.values(row.stages).reduce((sum, value) => sum + value, 0);
    breakdown.set(group, row);
  }

  const cpuColumns = report.cpuColumns ?? [];
  const hasCustomTotal = cpuColumns.some((column) => column.toLowerCase() === "total");
  const cpuHeaders = [report.cpuBaseLabels?.team ?? "Team", report.cpuBaseLabels?.x1 ?? "X1", report.cpuBaseLabels?.x4 ?? "X4", ...cpuColumns];
  if (!hasCustomTotal) cpuHeaders.push("Total");
  const cpuRows = (report.teamPlatformCounts ?? []).map((row) => {
    const values: (string | number)[] = [row.team, row.x1, row.x4, ...cpuColumns.map((_, index) => row.extraCounts?.[index] ?? 0)];
    if (!hasCustomTotal) values.push(row.x1 + row.x4 + (row.extraCounts ?? []).reduce((sum, count) => sum + count, 0));
    return values;
  });
  const hsdIssueById = new Map((report.hsdesIssues ?? []).map((issue) => [issue.id, issue]));
  const hsdRows = (report.hsdFailureSummaries ?? []).filter((summary) => summary.failedRuns >= 5).map((summary) => [
    summary.domains.map((domain) => formatValidationGroupName(domain.domain)).join(", "),
    summary.hsdId,
    summary.failedRuns,
    `${report.hsdFailureTitles?.[summary.hsdId] ?? hsdIssueById.get(summary.hsdId)?.title ?? ""}\nStatus: ${report.hsdFailureStatuses?.[summary.hsdId] ?? hsdIssueById.get(summary.hsdId)?.status ?? "Unknown"}`,
  ]);
  const issueRows = (report.hsdesIssues ?? [])
    .filter((issue) => issue.status.trim().toLowerCase() === "open")
    .map((issue) => [formatValidationGroupName(issue.domain), issue.id, issue.reportType || "Unknown", issue.title || "Untitled", issue.status, issue.daysOpen]);
  const stageRows = (report.stageDetails ?? []).map((detail) => [detail.stage, formatValidationGroupName(detail.group), detail.config, detail.testLine, detail.step, detail.subState, detail.count]);
  const links = (report.links ?? []).map((link) => {
    const href = safeReportLink(link.url);
    return href ? `<li style="margin:4px 0"><a href="${href}" style="color:#205d92">${escapeHtml(link.label)}</a></li>` : "";
  }).filter(Boolean).join("");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Weekly Execution Report</title></head><body style="margin:0;background:#f3f6fa;color:#253646;font-family:Arial,sans-serif"><main style="max-width:1100px;margin:0 auto;padding:24px;background:#fff"><header style="border-left:4px solid #204e76;padding:4px 16px 16px"><p style="margin:0;color:#204e76;font-size:20px;font-weight:700">Weekly Execution Report</p><p style="margin:10px 0 0;font-size:14px">${escapeHtml(from)} – ${escapeHtml(to)} IST</p><p style="margin:10px 0 0;color:#60788e;font-size:12px">Generated ${escapeHtml(generated)}</p><p style="margin:12px 0 0;font-size:13px"><b>Suites:</b> ${report.suites.map(escapeHtml).join(", ")}</p></header>${section("Execution Summary", table(["Metric", "Count"], [["Execution Attempted", attempted], ["Test Passed", report.latestPassed], ["Test Failed", report.latestFailed], ["Test Blocked", report.blockedLines], ["Not run", report.latestNotRun], ["Planned", report.planned], ["Running BKC", report.runningBkc || "BKC#40"]]))}${section("CPU Breakdown", table(cpuHeaders, cpuRows))}${report.sightingWarning ? `<p style="padding:10px;border-left:3px solid #d7a02b;background:#fff6d6;color:#594416">HSDES details: ${escapeHtml(report.sightingWarning)}</p>` : ""}${failureTable("Failure Breakdown in Selected Window", report.windowFailures ?? [])}${failureTable("Overall Validation Group Failure Breakdown", [...breakdown.values()].sort((a, b) => b.total - a.total || a.group.localeCompare(b.group)))}${section("HSDs with 5 or More Failed Runs", table(["Domain", "HSD", "Failed Test", "Title & Status"], hsdRows))}${section("HSDES Issues by Domain", table(["Domain", "HSDES ID", "Report Type", "Title", "Status", "Days Open"], issueRows))}${section("Failure Stage Details", table(["Stage", "Group", "Configuration", "Test Line", "Step", "Sub-state", "Count"], stageRows))}${section("Links", links ? `<ul style="padding-left:20px;font-size:13px">${links}</ul>` : `<p style="font-size:13px;color:#60788e">No links configured.</p>`)}<footer style="margin-top:28px;border-top:1px solid #d7e3ee;padding-top:10px;color:#60788e;font-size:11px">Generated by NGA Execution Tracker</footer></main></body></html>`;
}

export function renderWeeklyReportEmailHtml(report: WeeklyReport, options: { showYetToAttempt?: boolean } = {}) {
  const attempted = report.latestPassed + report.latestFailed + report.latestRerunPendingRunning;
  const yetToAttempt = weeklyReportYetToAttemptCount(report);
  const percentage = (count: number) => report.planned
    ? `${(count / report.planned * 100).toFixed(1).replace(/\.0$/, "")}%`
    : "0%";
  const executionMetrics = [
    { label: "Execution Attempted", count: attempted, color: "#204e76", border: "#204e76", detail: "(pass + fail + rerun created)" },
    { label: "Test Passed", count: report.latestPassed, color: "#087a50", border: "#087a50" },
    { label: "Test Failed", count: report.latestFailed, color: "#bb3846", border: "#bb3846" },
    { label: "Test Blocked", count: report.blockedLines, color: "#aa5420", border: "#aa5420" },
    { label: "Not Run", count: report.latestNotRun, color: "#9a6313", border: "#c1852c", belowCount: options.showYetToAttempt === false ? "" : `Yet to attempt: ${yetToAttempt.toLocaleString("en-US")} (${percentage(yetToAttempt)})` },
  ];
  const executionMetricsTable = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:10px 0 20px;border-collapse:collapse;background:#eef4fa;border-top:1px solid #c4d6e5;border-bottom:1px solid #c4d6e5"><tbody><tr>${executionMetrics.map((metric) => `<td width="20%" style="width:20%;padding:14px 10px;vertical-align:top;background:#eef4fa"><div style="border-left:3px solid ${metric.border};padding-left:10px"><div style="color:#4e6c84;font-size:12px;font-weight:500">${metric.label}${metric.detail ? ` <span style="color:#60788e;font-size:10px;font-weight:400">${metric.detail}</span>` : ""}</div><div style="margin-top:4px;color:${metric.color};font-size:19px;font-weight:700">${metric.count.toLocaleString("en-US")} <span style="font-size:12px;font-weight:600">${percentage(metric.count)}</span></div>${metric.belowCount ? `<div style="margin-top:4px;color:#60788e;font-size:11px;line-height:1.4">${metric.belowCount}</div>` : ""}</div></td>`).join("")}</tr></tbody></table>`;
  const executionSummaryText = report.executionSummaryText?.trim() || DEFAULT_EXECUTION_SUMMARY_TEXT;
  const executionSummaryNotes = `<div style="margin:12px 0 20px;padding:12px 16px;border:1px solid #d7e3ee;border-radius:6px;color:#253646;font-size:13px;line-height:1.6">${renderExecutionSummaryHtml(executionSummaryText, executionSummaryValues(report), { spaceAfterBullet: true, emailStyles: true })}</div>`;
  const p1Snapshot = report.p1Snapshot;
  const p1Totals = p1Snapshot?.domains.reduce((total, domain) => ({ total: total.total + domain.total, passed: total.passed + domain.passed, failed: total.failed + domain.failed, blocked: total.blocked + domain.blocked, inProgress: total.inProgress + domain.inProgress, notRun: total.notRun + domain.notRun, other: total.other + domain.other, unavailable: total.unavailable + domain.unavailable }), { total: 0, passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 0, other: 0, unavailable: 0 });
  const p1StatusTable = p1Snapshot && p1Totals ? `<section style="margin:22px 0 24px;padding-top:16px;border-top:1px solid #d7e3ee"><h2 style="margin:0 0 4px;color:#204e76;font-size:15px">DMR-AP2 A1 Tape-In VV Test Status</h2><p style="margin:0 0 10px;color:#60788e;font-size:11px">P1-tagged tests · AP2 A0 · latest saved execution snapshot · as of ${escapeHtml(p1Snapshot.statusCapturedAt)}</p>${p1Snapshot.stale ? `<p style="margin:0 0 10px;padding:9px 12px;border-left:3px solid #c1852c;background:#fff6d6;color:#654712;font-size:12px">${escapeHtml(p1Snapshot.warning || "Showing the last successful P1 snapshot.")}</p>` : ""}<div style="overflow-x:auto;border:1px solid #b8cadb"><table style="width:100%;min-width:640px;border-collapse:collapse;font-size:12px"><thead><tr>${["Domain","P1 total","Passed","Failed","Blocked","In progress","Not run"].map((heading) => `<th style="padding:8px 10px;border:1px solid #cbd7e2;background:#204e76;color:#fff;text-align:left">${heading}</th>`).join("")}</tr></thead><tbody>${p1Snapshot.domains.length ? p1Snapshot.domains.map((domain,index) => `<tr style="background:${index%2?"#edf3f9":"#fff"}">${[domain.domain === "Unmapped" ? domain.domain : formatValidationGroupName(domain.domain),domain.total,domain.passed,domain.failed,domain.blocked,domain.inProgress,domain.notRun].map((value,column) => `<${column===0?"th":"td"} style="padding:8px 10px;border:1px solid #cbd7e2;text-align:left;${column===0?"color:#244c70;font-weight:700;":""}${column>0?"font-variant-numeric:tabular-nums;":""}${column===2?"color:#15803d;":""}${column===3?"color:#b91c1c;":""}${column===4?"color:#b45309;":""}">${escapeHtml(String(value))}</${column===0?"th":"td"}>`).join("")}</tr>`).join("") : `<tr><td colspan="7" style="padding:12px;border:1px solid #cbd7e2;text-align:center;color:#647e94">No P1-tagged tests found in this suite.</td></tr>`}</tbody><tfoot><tr>${["Total",p1Totals.total,p1Totals.passed,p1Totals.failed,p1Totals.blocked,p1Totals.inProgress,p1Totals.notRun].map((value,column) => `<${column===0?"th":"td"} style="padding:8px 10px;border:1px solid #b8cadb;background:#dce8f4;color:#173f60;font-weight:700;text-align:left;font-variant-numeric:tabular-nums">${escapeHtml(String(value))}</${column===0?"th":"td"}>`).join("")}</tr></tfoot></table></div>${p1Totals.other||p1Totals.unavailable?`<p style="margin:7px 0 0;color:#60788e;font-size:11px">${[p1Totals.other?`Other states: ${p1Totals.other}`:"",p1Totals.unavailable?`Unavailable states: ${p1Totals.unavailable}`:""].filter(Boolean).map(escapeHtml).join(" · ")}</p>`:""}</section>` : "";
  const executionSummaryHeading = `<h2 style="margin:26px 0 8px;border-bottom:2px solid #d7e3ee;padding-bottom:7px;color:#204e76;font-size:17px">Execution Summary</h2>`;
  const domainRows = report.domainSummary ?? [];
  const domainSummary = domainRows.length
    ? domainSummarySection(domainRows)
    : report.sectionVisibility?.domainWise === false ? "" : domainSummarySection(domainRows);
  const noteCallout = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:10px 0 0;border-collapse:collapse;background-color:#fff6d6"><tbody><tr><td style="padding:10px 14px;border-left:3px solid #d7a02b;background-color:#fff6d6;color:#594416;font-family:'Courier New',Courier,monospace;font-size:12px;line-height:1.5"><strong>Note:</strong> This report was generated with AI assistance. The updates have been reviewed for accuracy.</td></tr></tbody></table>`;
  const reportLinks = (report.links ?? []).map((link) => {
    const href = safeReportLink(link.url);
    return href ? `<li style="margin:4px 0"><a href="${href}" style="color:#205d92">${escapeHtml(link.label)}</a></li>` : "";
  }).filter(Boolean).join("");
  const linksSection = section("Links", reportLinks
    ? `<ul style="padding-left:20px;font-size:13px">${reportLinks}</ul>`
    : `<p style="font-size:13px;color:#60788e">No links configured.</p>`);
  const emailP1StatusTable = p1StatusTable.replace(
    /<p style="margin:0 0 10px;color:#60788e;font-size:11px">P1-tagged tests[^<]*<\/p>/,
    '<p style="margin:0 0 10px;color:#60788e;font-size:11px">P1-tagged tests</p>',
  );
  const linksToP1Spacer = emailP1StatusTable ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="20" style="height:20px;line-height:20px;font-size:0">&nbsp;</td></tr></table>' : "";
  const executionSummary = `${executionSummaryHeading}${executionMetricsTable}${executionSummaryNotes}${linksSection}${linksToP1Spacer}${emailP1StatusTable}`;
  const oldCpuHeading = `<h2 style="margin:26px 0 8px;border-bottom:2px solid #d7e3ee;padding-bottom:7px;color:#204e76;font-size:17px">CPU Breakdown</h2>`;
  const cpuHeading = `<h2 style="margin:26px 0 8px;border-bottom:2px solid #d7e3ee;padding-bottom:7px;color:#204e76;font-size:17px">${escapeHtml(displayCpuAllocationTitle(report.cpuBreakdownTitle))}</h2>`;
  const hsdHeading = `<h2 style="margin:26px 0 8px;border-bottom:2px solid #d7e3ee;padding-bottom:7px;color:#204e76;font-size:17px">HSDs with 5 or More Failed Runs</h2>`;
  const openHsdesHeading = `<h2 style="margin:26px 0 8px;border-bottom:2px solid #d7e3ee;padding-bottom:7px;color:#204e76;font-size:17px">Open HSDES Issues by Domain</h2>`;
  const overallFailureHeading = `<h2 style="margin:26px 0 8px;border-bottom:2px solid #d7e3ee;padding-bottom:7px;color:#204e76;font-size:17px">Overall Validation Group <span style="color:#dc2626">Failure Breakdown</span></h2>`;
  const bucketizedHsdIssues = bucketizedHsdRows(report);
  const bucketizedHsdSection = bucketizedHsdIssues.length
    ? section("HSDES Issues Linked to Failed Tests", table(["Domain", "HSDES ID", "Report Type", "Title", "Status", "Days open"], bucketizedHsdIssues))
    : "";
  const customTablesSection = (report.customTables ?? []).filter((customTableDefinition) => customTableDefinition.enabled !== false)
    .map((customTableDefinition) => section(customTableDefinition.title, customTable(customTableDefinition.columns, customTableDefinition.rows)))
    .join("");
  let reportDocument = renderWeeklyReportEmailDocument(report)
    .replace(/Weekly Execution Report/g, "Daily Execution Report")
    .replace(/HSDES Issues by Domain/g, "Open HSDES Issues by Domain")
    .replace(/<h2 style="[^"]*">Links<\/h2>[\s\S]*?(?=<h2 style="[^"]*">|<footer)/, "")
    .replace(/<h2 style="[^"]*">Execution Summary<\/h2>[\s\S]*?(?=<h2 style="[^"]*">CPU Breakdown<\/h2>)/, executionSummary)
    .replace(oldCpuHeading, cpuHeading)
    .replace(/<h2 style="[^"]*">Failure Stage Details<\/h2>[\s\S]*?(?=<footer)/, "")
    .replace(/<footer[^>]*>Generated by NGA Execution Tracker<\/footer>/, "");
  if (bucketizedHsdSection) reportDocument = reportDocument.replace(openHsdesHeading, `${bucketizedHsdSection}${openHsdesHeading}`);
  if (report.sectionVisibility?.cpuAllocation !== false && customTablesSection) {
    reportDocument = report.cpuAllocationEnabled === false
      ? insertAfterTableSection(reportDocument, executionSummaryHeading, customTablesSection)
      : insertAfterTableSection(reportDocument, cpuHeading, customTablesSection);
  }
  if (report.sectionVisibility?.cpuAllocation === false || report.cpuAllocationEnabled === false) reportDocument = removeTableSection(reportDocument, cpuHeading);
  if (report.sectionVisibility?.hsdFailureSummary === false) reportDocument = removeTableSection(reportDocument, hsdHeading);
  if (report.sectionVisibility?.openHsdesIssues === false) reportDocument = removeTableSection(reportDocument, openHsdesHeading);
  const domainSummaryBeforeBreakdown = reportDocument.replace(
    /<h2 style="[^"]*">Overall Validation Group <span style="color:#dc2626">Failure Breakdown<\/span><\/h2>/,
    (heading) => `${domainSummary}${failureProgressSection(report)}${heading}`,
  );
  const visibleReportDocument = report.sectionVisibility?.overallFailureBreakdown === false
    ? removeTableSection(domainSummaryBeforeBreakdown, overallFailureHeading)
    : domainSummaryBeforeBreakdown;
  return visibleReportDocument
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/, noteCallout)
    .replace("</main>", `<p style="margin:36px 0 0;font-size:13px;line-height:1.6">Regards,<br>Krishna Kunal</p></main>`);
}