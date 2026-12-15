import { readFileSync } from "node:fs";
import path from "node:path";

const AP2_TAB_ID = "f0c0d2e1dbcc49da8d614fbd73df5757";

function snapshotPathForCycle(cycleId: string) {
  if (cycleId === "b0") return path.join(process.cwd(), "data", "latest-b0.json");
  if (cycleId === "b2") return path.join(process.cwd(), "data", "latest-b2.json");
  if (cycleId === AP2_TAB_ID) return path.join(process.cwd(), "data", "execution-tab-data", AP2_TAB_ID + ".json");
  return path.join(process.cwd(), "data", "execution-tab-data", cycleId + ".json");
}

function normalizeCycleName(cycleId: string) {
  if (cycleId === "b0") return "DMR AP1 PV B0 Execution";
  if (cycleId === "b2") return "DMR AP1 PV B2 Execution";
  if (cycleId === AP2_TAB_ID) return "DMR AP2 VV A0 Execution";
  try {
    const tabs = JSON.parse(readFileSync(path.join(process.cwd(), "data", "execution-tabs.json"), "utf8")) as Array<{ id?: unknown; name?: unknown }>;
    const tab = tabs.find((item) => item.id === cycleId);
    return typeof tab?.name === "string" ? tab.name : "Selected Execution Cycle";
  } catch {
    return "Selected Execution Cycle";
  }
}

type SnapshotRow = { bucket?: unknown; domain?: unknown };
type P1Domain = { domain?: unknown; total?: unknown; passed?: unknown; failed?: unknown; blocked?: unknown; inProgress?: unknown; notRun?: unknown };

function formatIST(value: unknown) {
  if (typeof value !== "string") return "saved snapshot time unavailable";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "saved snapshot time unavailable";
  return new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(date).replace("24:", "00:") + " IST";
}

function formatDomain(value: unknown) {
  const name = typeof value === "string" ? value.replace(/^pv_/i, "") : "Unavailable";
  return name ? name.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()) : "Unavailable";
}

function numeric(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function formatPercent(value: number, total: number) {
  return total ? (((value / total) * 100).toFixed(1) + "%") : "0.0%";
}

function reportTable(headers: string[], rows: (string | number)[][], options?: { numericColumns?: number[]; totalRow?: boolean; passedColumn?: number }) {
  const numericColumns = new Set(options?.numericColumns ?? []);
  const totalRow = options?.totalRow ? rows.length - 1 : -1;
  const parts: string[] = ['<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;border:1px solid #aebfd0;font-size:11px;font-family:Arial,sans-serif;margin:6px 0 10px"><thead><tr>'];
  for (const header of headers) {
    parts.push('<th bgcolor="#204e76" style="border:1px solid #aebfd0;padding:4px 6px;text-align:left;color:#fff;font-size:11px;line-height:1.25">' + escapeHtml(header) + "</th>");
  }
  parts.push("</tr></thead><tbody>");
  rows.forEach((row, rowIndex) => {
    parts.push("<tr>");
    row.forEach((value, columnIndex) => {
      const highlight = rowIndex === totalRow;
      const background = highlight ? "#fff1bd" : rowIndex % 2 ? "#edf3f9" : "#fff";
      const alignment = numericColumns.has(columnIndex) ? "right" : "left";
      const emphasis = highlight ? "font-weight:bold;" : "";
      const passedColor = options?.passedColumn === columnIndex && !highlight ? "#147d59;" : "";
      const cellColor = passedColor || (highlight ? "#594416" : "#263d43") + ";";
      parts.push('<td bgcolor="' + background + '" style="border:1px solid #cbd7e2;padding:' + (highlight ? "4px" : "3px") + ' 6px;text-align:' + alignment + ';color:' + cellColor + 'font-size:11px;line-height:1.25;' + emphasis + '">' + escapeHtml(value) + "</td>");
    });
    parts.push("</tr>");
  });
  parts.push("</tbody></table>");
  return parts.join("");
}

export function renderTemporaryTestEmailAttachmentServer(cycleId = AP2_TAB_ID): string {
  const fallback = readFileSync(path.join(process.cwd(), "dummy_report", "ap2-vv-report-preview.html"), "utf8");

  try {
    const snapshot = JSON.parse(readFileSync(snapshotPathForCycle(cycleId), "utf8")) as {
      run?: { meta?: { reportedTotal?: unknown; capturedAt?: unknown }; rows?: unknown; p1Snapshot?: { domains?: unknown } } | null;
    };
    const run = snapshot.run;
    const rows = Array.isArray(run?.rows) ? run.rows as SnapshotRow[] : [];
    const total = numeric(run?.meta?.reportedTotal) || rows.length;
    const buckets = { passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 0 };
    const domains = new Map<string, { total: number; passed: number; failed: number; blocked: number; notRun: number }>();

    for (const row of rows) {
      const bucket = typeof row.bucket === "string" ? row.bucket.toLowerCase().replace(/\s+/g, "") : "";
      if (bucket === "passed") buckets.passed++;
      else if (bucket === "failed") buckets.failed++;
      else if (bucket === "blocked") buckets.blocked++;
      else if (bucket === "inprogress") buckets.inProgress++;
      else buckets.notRun++;

      const domain = formatDomain(row.domain);
      const current = domains.get(domain) ?? { total: 0, passed: 0, failed: 0, blocked: 0, notRun: 0 };
      current.total++;
      if (bucket === "passed") current.passed++;
      else if (bucket === "failed") current.failed++;
      else if (bucket === "blocked") current.blocked++;
      else if (bucket === "notrun" || bucket === "inprogress") current.notRun++;
      domains.set(domain, current);
    }

    buckets.notRun = total - buckets.passed - buckets.failed - buckets.blocked - buckets.inProgress;
    const snapshotSummary = {
      total,
      attempted: buckets.passed + buckets.failed + buckets.blocked + buckets.inProgress,
      passed: buckets.passed,
      failed: buckets.failed,
      blocked: buckets.blocked,
      inProgress: buckets.inProgress,
      notRun: buckets.notRun,
    };
    const domainRows = [...domains.entries()].map(([name, value]) => ({ name, ...value }));
    const p1Rows = Array.isArray(run?.p1Snapshot?.domains)
      ? (run.p1Snapshot.domains as P1Domain[]).map((item) => ({
          name: formatDomain(item.domain),
          total: numeric(item.total),
          passed: numeric(item.passed),
          failed: numeric(item.failed),
          blocked: numeric(item.blocked),
          inProgress: numeric(item.inProgress),
          notRun: numeric(item.notRun) + numeric(item.inProgress),
        }))
      : [];

    let html = fallback;
    html = html.replace(/const domains = \[[\s\S]*?\n    \];/, "const domains = " + JSON.stringify(domainRows) + ";");
    html = html.replace(/const p1Domains = \[[\s\S]*?\n    \];/, "const p1Domains = " + JSON.stringify(p1Rows) + ";");
    html = html.replace(/const snapshotSummary = \{[^\n]*\};/, "const snapshotSummary = " + JSON.stringify(snapshotSummary) + ";");

    const captured = formatIST(run?.meta?.capturedAt);
    html = html.replace(/<strong>10 Dec 2026 · 10:33 IST<\/strong>[^<]*/, "<strong>" + captured + "</strong>Latest saved AP2 snapshot");
    html = html.replace(/const captured='10 Dec 2026 · 10:33 IST'/, "const captured=" + JSON.stringify(captured));
    html = html.replace(/Latest saved snapshot · 05:03 UTC/g, "Latest saved AP2 snapshot");
    html = html.replace(/Collection unavailable/g, "Saved snapshot");
    html = html.replace(/Live NGAi collection is currently blocked from this environment\. [^<]*</, "Built from the latest saved AP2 NGA snapshot captured " + captured + ". <");
    return html;
  } catch {
    return fallback;
  }
}

export function renderTemporaryTestEmailBodyServer(cycleId = AP2_TAB_ID): string {
  let snapshotText: string;
  try {
    snapshotText = readFileSync(snapshotPathForCycle(cycleId), "utf8");
  } catch {
    snapshotText = readFileSync(snapshotPathForCycle(AP2_TAB_ID), "utf8");
  }
  const snapshot = JSON.parse(snapshotText) as {
    run?: {
      meta?: { reportedTotal?: unknown; capturedAt?: unknown };
      rows?: Array<{ bucket?: unknown; domain?: unknown; configName?: unknown; rerunIndex?: unknown; state?: unknown; abortStep?: unknown; bucketName?: unknown }>;
      summary?: {
        tests?: unknown;
        executionAttempted?: unknown;
        passed?: unknown;
        failed?: unknown;
        bucketized?: unknown;
        blocked?: unknown;
        inProgress?: unknown;
        notRun?: unknown;
        byDomain?: Array<{ domain?: unknown; tests?: unknown; passed?: unknown; failed?: unknown; blocked?: unknown; inProgress?: unknown; notRun?: unknown }>;
      };
      p1Snapshot?: { domains?: P1Domain[] };
    } | null;
  };

  const run = snapshot.run;
  const rows = Array.isArray(run?.rows) ? run.rows : [];
  const summary = run?.summary;
  const total = numeric(run?.meta?.reportedTotal) || numeric(summary?.tests) || rows.length;
  const passed = numeric(summary?.passed);
  const failed = numeric(summary?.failed);
  const blocked = numeric(summary?.blocked);
  const inProgress = numeric(summary?.inProgress);
  const notRun = numeric(summary?.notRun) || Math.max(0, total - passed - failed - blocked - inProgress);
  const attempted = passed + failed + blocked + inProgress;
  const reruns = rows.filter((row) => numeric(row.rerunIndex) > 0).length;
  const capture = formatIST(run?.meta?.capturedAt);
  const cycleName = normalizeCycleName(cycleId);

  const domainRows = (Array.isArray(summary?.byDomain) ? summary.byDomain : []).map((item) => ({
    name: formatDomain(item.domain),
    total: numeric(item.tests),
    passed: numeric(item.passed),
    failed: numeric(item.failed),
    blocked: numeric(item.blocked),
    inProgress: numeric(item.inProgress),
    notRun: numeric(item.notRun),
  })).sort((left, right) => right.total - left.total);

  const configMap = new Map<string, { passed: number; failed: number; blocked: number; notRun: number; total: number }>();
  for (const row of rows) {
    const name = typeof row.configName === "string" && row.configName ? row.configName : "Unknown";
    const bucket = typeof row.bucket === "string" ? row.bucket : "";
    const current = configMap.get(name) ?? { passed: 0, failed: 0, blocked: 0, notRun: 0, total: 0 };
    current.total++;
    if (bucket === "Passed") current.passed++;
    else if (bucket === "Failed") current.failed++;
    else if (bucket === "Blocked") current.blocked++;
    else current.notRun++;
    configMap.set(name, current);
  }
  const configRows = [...configMap.entries()].map(([name, value]) => ({ name, ...value })).sort((left, right) => right.total - left.total);

  const byDomainTable = reportTable(
    ["Validation Group", "Total", "Passed", "Passed %", "Failed", "Blocked", "Not Run"],
    [
      ...domainRows.map((item) => [item.name, item.total, item.passed, formatPercent(item.passed, item.total), item.failed, item.blocked, item.notRun + item.inProgress]),
      ["Grand Total", total, passed, formatPercent(passed, total), failed, blocked, notRun + inProgress],
    ],
    { numericColumns: [1, 2, 3, 4, 5, 6], totalRow: true, passedColumn: 2 },
  );

  const configTable = reportTable(
    ["Configuration", "Total", "Passed", "Failed", "Blocked", "Not Run"],
    [
      ...configRows.map((item) => [item.name, item.total, item.passed, item.failed, item.blocked, item.notRun]),
      ["Grand Total", total, passed, failed, blocked, notRun + inProgress],
    ],
    { numericColumns: [1, 2, 3, 4, 5], totalRow: true },
  );

  const p1Domains = Array.isArray(run?.p1Snapshot?.domains) ? run.p1Snapshot.domains : [];
  const p1Table = reportTable(
    ["Domain", "P1 Total", "Passed", "Failed", "Blocked", "In Progress", "Not Run"],
    [
      ...p1Domains.map((item) => [formatDomain(item.domain), numeric(item.total), numeric(item.passed), numeric(item.failed), numeric(item.blocked), numeric(item.inProgress), numeric(item.notRun)]),
      ["Total", p1Domains.reduce((sum, item) => sum + numeric(item.total), 0), p1Domains.reduce((sum, item) => sum + numeric(item.passed), 0), p1Domains.reduce((sum, item) => sum + numeric(item.failed), 0), p1Domains.reduce((sum, item) => sum + numeric(item.blocked), 0), p1Domains.reduce((sum, item) => sum + numeric(item.inProgress), 0), p1Domains.reduce((sum, item) => sum + numeric(item.notRun), 0)],
    ],
    { numericColumns: [1, 2, 3, 4, 5, 6], totalRow: true },
  );

  const priorityFailures = domainRows.filter((item) => item.failed > 0).sort((left, right) => right.failed - left.failed).slice(0, 8);
  const priorityRows = priorityFailures.map((item) => [item.name, item.failed, item.passed]);
  priorityRows.push(["Grand Total", failed, passed]);
  const priorityTable = '<table role="presentation" width="520" cellpadding="0" cellspacing="0" border="0" style="width:520px;max-width:520px;border-collapse:collapse;border:1px solid #aebfd0;font-size:11px;font-family:Arial,sans-serif;margin:6px 0 10px"><thead><tr>'
    + '<th bgcolor="#204e76" style="border:1px solid #aebfd0;padding:4px 6px;text-align:left;color:#fff;font-size:11px">Validation Group</th>'
    + '<th bgcolor="#204e76" style="border:1px solid #aebfd0;padding:4px 6px;text-align:right;color:#fff;font-size:11px">Failed</th>'
    + '<th bgcolor="#204e76" style="border:1px solid #aebfd0;padding:4px 6px;text-align:right;color:#fff;font-size:11px">Passed</th>'
    + '</tr></thead><tbody>'
    + priorityRows.map((row, rowIndex) => '<tr>'
      + '<td bgcolor="' + (rowIndex === priorityRows.length - 1 ? '#fff1bd' : rowIndex % 2 ? '#edf3f9' : '#fff') + '" style="border:1px solid #cbd7e2;padding:3px 6px;color:' + (rowIndex === priorityRows.length - 1 ? '#594416' : '#263d43') + ';font-size:11px;' + (rowIndex === priorityRows.length - 1 ? 'font-weight:bold;' : '') + '">' + escapeHtml(row[0]) + '</td>'
      + '<td bgcolor="' + (rowIndex === priorityRows.length - 1 ? '#fff1bd' : rowIndex % 2 ? '#edf3f9' : '#fff') + '" style="border:1px solid #cbd7e2;padding:3px 6px;text-align:right;color:' + (rowIndex === priorityRows.length - 1 ? '#594416' : '#c62828') + ';font-size:11px;' + (rowIndex === priorityRows.length - 1 ? 'font-weight:bold;' : '') + '">' + escapeHtml(row[1]) + '</td>'
      + '<td bgcolor="' + (rowIndex === priorityRows.length - 1 ? '#fff1bd' : rowIndex % 2 ? '#edf3f9' : '#fff') + '" style="border:1px solid #cbd7e2;padding:3px 6px;text-align:right;color:' + (rowIndex === priorityRows.length - 1 ? '#594416' : '#147d59') + ';font-size:11px;' + (rowIndex === priorityRows.length - 1 ? 'font-weight:bold;' : '') + '">' + escapeHtml(row[2]) + '</td>'
      + '</tr>').join("")
    + '</tbody></table>';
  const executionSummaryTable = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;border:1px solid #aebfd0;font-size:11px;font-family:Arial,sans-serif;margin:6px 0 10px"><thead><tr>'
    + '<th bgcolor="#204e76" style="border:1px solid #aebfd0;padding:4px 6px;text-align:left;color:#fff;font-size:11px;line-height:1.25">Execution Attempted</th>'
    + '<th bgcolor="#204e76" style="border:1px solid #aebfd0;padding:4px 6px;text-align:left;color:#fff;font-size:11px;line-height:1.25">Passed</th>'
    + '<th bgcolor="#204e76" style="border:1px solid #aebfd0;padding:4px 6px;text-align:left;color:#fff;font-size:11px;line-height:1.25">Failed</th>'
    + '<th bgcolor="#204e76" style="border:1px solid #aebfd0;padding:4px 6px;text-align:left;color:#fff;font-size:11px;line-height:1.25">Blocked</th>'
    + '<th bgcolor="#204e76" style="border:1px solid #aebfd0;padding:4px 6px;text-align:left;color:#fff;font-size:11px;line-height:1.25">Not Run</th>'
    + '</tr></thead><tbody><tr>'
    + '<td bgcolor="#fff" style="border:1px solid #cbd7e2;padding:3px 6px;color:#263d43;font-size:11px;line-height:1.25;font-weight:bold">' + attempted + ' / ' + total + ' (' + formatPercent(attempted, total) + ')</td>'
    + '<td bgcolor="#edf8f1" style="border:1px solid #cbd7e2;padding:3px 6px;color:#147d59;font-size:11px;line-height:1.25;font-weight:bold">' + passed + ' (' + formatPercent(passed, total) + ')</td>'
    + '<td bgcolor="#fff0f1" style="border:1px solid #cbd7e2;padding:3px 6px;color:#c62828;font-size:11px;line-height:1.25;font-weight:bold">' + failed + ' (' + formatPercent(failed, total) + ')</td>'
    + '<td bgcolor="#fff7e8" style="border:1px solid #cbd7e2;padding:3px 6px;color:#a75c13;font-size:11px;line-height:1.25;font-weight:bold">' + blocked + ' (' + formatPercent(blocked, total) + ')</td>'
    + '<td bgcolor="#f4f6f7" style="border:1px solid #cbd7e2;padding:3px 6px;color:#536d7d;font-size:11px;line-height:1.25;font-weight:bold">' + notRun + ' (' + formatPercent(notRun, total) + ')</td>'
    + '</tr></tbody></table>';

  const abortedRows = rows.filter((row) => typeof row.state === "string" && row.state.toLowerCase() === "aborted");
  const abortCounts = new Map<string, number>();
  for (const row of abortedRows) {
    const step = typeof row.abortStep === "string" && row.abortStep ? row.abortStep : "Unavailable";
    abortCounts.set(step, (abortCounts.get(step) ?? 0) + 1);
  }
  let abortTable = "<p style=\"font-size:12px;color:#526c6e\">No aborted test runs are available in the latest saved snapshot.</p>";
  if (abortCounts.size) {
    abortTable = reportTable(["Stage / Step", "Failure Records", "Category"], [...abortCounts.entries()].map(([step, count]) => [step, count, "Automated abort review"]), { numericColumns: [1] });
  }

  const parts: string[] = [];
  parts.push('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DMR AP2 VV A0 Execution Report</title></head><body style="margin:0;padding:18px 22px;color:#263d43;font-family:Arial,sans-serif;font-size:12px;line-height:1.45;background:#fff">');
  parts.push("<p>Hi All,</p><p>Please find the <strong>" + escapeHtml(cycleName) + " - Execution summary</strong></p>");
  parts.push('<p><strong>Window:</strong> latest saved snapshot &nbsp;|&nbsp; <strong>Snapshot captured:</strong> ' + escapeHtml(capture) + "</p>");
  parts.push('<p style="margin:12px 0;padding:7px 9px;background:#fff2a8;color:#263d43;font-weight:bold">NOTE: This report uses the latest saved execution snapshot for the selected cycle.</p>');
  parts.push('<h2 style="margin:18px 0 7px;color:#204e76;font-size:16px;border-bottom:1px solid #d7e3ee;padding-bottom:5px">Execution Summary - All configs</h2>' + executionSummaryTable);
  parts.push("<ul style=\"margin:8px 0 14px;padding-left:18px\"><li>" + domainRows.length + " validation groups are represented in the saved snapshot.</li><li>" + reruns + " latest test lines have rerun index greater than zero.</li><li>" + failed + " test lines failed and " + blocked + " test lines are blocked.</li></ul>");
  const dashboardPath = cycleId === "b0" ? "/execution/b0" : cycleId === "b2" ? "/execution/b2" : "/execution/custom/" + cycleId;
  parts.push('<h2 style="margin:18px 0 7px;color:#204e76;font-size:16px;border-bottom:1px solid #d7e3ee;padding-bottom:5px">Reference Links</h2><p>' + escapeHtml(cycleName) + ': <a href="http://127.0.0.1:3000' + dashboardPath + '" style="color:#0563c1">Open execution dashboard</a></p>');
  parts.push('<h2 style="margin:18px 0 7px;color:#204e76;font-size:16px;border-bottom:1px solid #d7e3ee;padding-bottom:5px">Overall Validation Domain-wise Execution Status - All subsystems</h2><p>Counts below reflect the latest saved execution snapshot for the selected cycle.</p><h3 style="margin:10px 0 4px;color:#204e76;font-size:13px">Domain-wise Status</h3>' + byDomainTable + '<h3 style="margin:10px 0 4px;color:#204e76;font-size:13px">Reruns by Config</h3>' + configTable);
  parts.push('<h2 style="margin:18px 0 7px;color:#204e76;font-size:16px;border-bottom:1px solid #d7e3ee;padding-bottom:5px">Overall Stage-wise / Validation Group-wise Failure Breakdown - All configs</h2>' + byDomainTable);
  parts.push('<h2 style="margin:18px 0 7px;color:#204e76;font-size:16px;border-bottom:1px solid #d7e3ee;padding-bottom:5px">Issues Observed in ' + escapeHtml(cycleName) + ' Runs</h2>' + abortTable);
  parts.push('<h2 style="margin:18px 0 7px;color:#204e76;font-size:16px;border-bottom:1px solid #d7e3ee;padding-bottom:5px">P1 Test Lines Executed in the Last 12 hrs - All configs</h2><p>P1-tagged test status from the latest saved AP2 P1 snapshot.</p>' + p1Table);
  parts.push('<h2 style="margin:18px 0 7px;color:#204e76;font-size:16px;border-bottom:1px solid #d7e3ee;padding-bottom:5px">Priority Totals and Failed Tests by Domain</h2>' + priorityTable);
  parts.push('<h2 style="margin:18px 0 7px;color:#204e76;font-size:16px;border-bottom:1px solid #d7e3ee;padding-bottom:5px">Selected Scope Test Lines - By Priority and Domain</h2><p>Results shown for P1 1-13 scope are not a separate live query. Domain and status counts use the latest saved snapshot.</p>' + configTable);
  parts.push("<p style=\"margin-top:18px\">Regards,<br>Krishna Kunal</p></body></html>");
  return parts.join("");
}

export function renderTemporaryTestEmailServer(): string {
  return renderTemporaryTestEmailAttachmentServer();
}
