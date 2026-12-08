import type { P1Snapshot } from "./p1-tagged";

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

export type ExecutionSummaryMetrics = {
  planned: number;
  latestPassed: number;
  latestFailed: number;
  latestRerunPendingRunning: number;
  blockedLines: number;
  latestNotRun: number;
  latestYetToAttempt?: number;
  runningBkc: string;
  p1Snapshot?: P1Snapshot;
};

export function executionSummaryValues(metrics: ExecutionSummaryMetrics): Record<string, string> {
  const attempted = metrics.latestPassed + metrics.latestFailed + metrics.latestRerunPendingRunning;
  const yetToAttempt = metrics.latestYetToAttempt ?? metrics.latestNotRun;
  const count = (value: number) => value.toLocaleString("en-US");
  const percentage = (value: number) => metrics.planned ? `${(value / metrics.planned * 100).toFixed(1).replace(/\.0$/, "")}%` : "0%";
  const tapeIn = metrics.p1Snapshot?.domains.reduce((total, domain) => ({
    total: total.total + domain.total,
    passed: total.passed + domain.passed,
    failed: total.failed + domain.failed,
    blocked: total.blocked + domain.blocked,
    inProgress: total.inProgress + domain.inProgress,
    notRun: total.notRun + domain.notRun,
  }), { total: 0, passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 0 });
  const tapeInCount = (value: number | undefined) => value === undefined ? "N/A" : count(value);
  return {
    attemptedPct: percentage(attempted), attemptedCount: count(attempted),
    passedPct: percentage(metrics.latestPassed), passedCount: count(metrics.latestPassed),
    failedPct: percentage(metrics.latestFailed), failedCount: count(metrics.latestFailed),
    blockedPct: percentage(metrics.blockedLines), blockedCount: count(metrics.blockedLines),
    notRunPct: percentage(metrics.latestNotRun), notRunCount: count(metrics.latestNotRun),
    plannedCount: count(metrics.planned), yetToAttemptPct: percentage(yetToAttempt),
    yetToAttemptCount: count(yetToAttempt), bkc: metrics.runningBkc || "BKC#40",
    tapeInTotalCount: tapeInCount(tapeIn?.total),
    tapeInPassedCount: tapeInCount(tapeIn?.passed),
    tapeInFailedCount: tapeInCount(tapeIn?.failed),
    tapeInBlockedCount: tapeInCount(tapeIn?.blocked),
    tapeInNotRunCount: tapeInCount(tapeIn?.notRun),
    tapeInInProgressCount: tapeInCount(tapeIn?.inProgress),
  };
}

function renderInline(value: string, values: Record<string, string>, semanticColors = true): string {
  const coloredSegments: string[] = [];
  const colorPattern = /\{\{color:(#[0-9a-f]{6})\}\}((?:(?!\{\{color:#[0-9a-f]{6}\}\}|\{\{\/color\}\})[\s\S])*?)\{\{\/color\}\}/gi;
  let protectedValue = value;
  while (colorPattern.test(protectedValue)) {
    colorPattern.lastIndex = 0;
    protectedValue = protectedValue.replace(colorPattern, (_match, color: string, content: string) => {
      const marker = `\0SUMMARY_COLOR_${coloredSegments.length}\0`;
      coloredSegments.push(`<span style="color:${color.toLowerCase()}">${renderInline(content, values, false)}</span>`);
      return marker;
    });
  }

  let result = escapeHtml(protectedValue)
    .replace(/\{\{([A-Za-z][A-Za-z0-9]*)\}\}/g, (token, key: string) => {
      const resolved = values[key];
      if (resolved === undefined) return token;
      const statusKey = key.replace(/^tapeIn/i, "").toLowerCase();
      const color = !semanticColors ? null
        : statusKey.startsWith("passed") ? "#087a50"
          : statusKey.startsWith("failed") ? "#bb3846"
            : statusKey.startsWith("blocked") ? "#aa5420"
              : statusKey.startsWith("attempted") ? "#204e76"
                : statusKey.startsWith("notrun") || statusKey.startsWith("yettoattempt") ? "#9a6313"
                  : null;
      const safeValue = escapeHtml(resolved);
      return color ? `<span style="color:${color}">${safeValue}</span>` : safeValue;
    })
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(semanticColors ? /\b(passed|failed|blocked)\b/gi : /$^/, (word) => {
      const color = word.toLowerCase() === "passed" ? "#087a50" : word.toLowerCase() === "failed" ? "#bb3846" : "#aa5420";
      return `<span style="color:${color}">${word}</span>`;
    });
  for (let index = coloredSegments.length - 1; index >= 0; index--) {
    result = result.replace(`\0SUMMARY_COLOR_${index}\0`, coloredSegments[index]);
  }
  return result;
}

export function renderExecutionSummaryHtml(value: string, values: Record<string, string> = {}, options: { spaceAfterBullet?: boolean; semanticColors?: boolean; emailStyles?: boolean } = {}): string {
  const blocks: string[] = [];
  let paragraph: string[] = [];
  type Bullet = { text: string; children: Bullet[] };
  let bullets: Bullet[] = [];
  let bulletPath: Bullet[] = [];
  const flushParagraph = () => {
    if (paragraph.length) blocks.push(`<p${options.emailStyles ? ' style="margin:0;mso-margin-top-alt:0;mso-margin-bottom-alt:0"' : ""}>${paragraph.map((line) => renderInline(line, values, options.semanticColors !== false)).join("<br>")}</p>`);
    paragraph = [];
  };
  const flushBullets = () => {
    const renderList = (items: Bullet[], depth: number): string => {
      const style = options.emailStyles
        ? ` style="margin:0;padding-left:20px;mso-margin-top-alt:0;mso-margin-bottom-alt:0;${depth ? "list-style-type:circle;" : ""}"`
        : depth ? ' style="list-style-type:circle"' : "";
      return `<ul${style}>${items.map((item) => `<li>${options.spaceAfterBullet ? "&nbsp;" : ""}${renderInline(item.text, values, options.semanticColors !== false)}${item.children.length ? renderList(item.children, depth + 1) : ""}</li>`).join("")}</ul>`;
    };
    if (bullets.length) blocks.push(renderList(bullets, 0));
    bullets = [];
    bulletPath = [];
  };

  for (const line of value.split(/\r?\n/)) {
    const bullet = /^([ \t]*)[-*+]\s+(.+)$/.exec(line);
    if (bullet) {
      flushParagraph();
      const requestedDepth = Math.floor(bullet[1].replace(/\t/g, "  ").length / 2);
      const depth = Math.min(requestedDepth, bulletPath.length);
      const item: Bullet = { text: bullet[2], children: [] };
      if (depth === 0) bullets.push(item);
      else bulletPath[depth - 1].children.push(item);
      bulletPath = bulletPath.slice(0, depth);
      bulletPath.push(item);
    } else if (!line.trim()) {
      flushParagraph();
      flushBullets();
      blocks.push(options.emailStyles
        ? '<p data-summary-blank="true" style="margin:0;font-size:13px;line-height:20px;mso-line-height-rule:exactly;mso-margin-top-alt:0;mso-margin-bottom-alt:0">&nbsp;</p>'
        : '<p data-summary-blank="true" style="min-height:1em;margin:0"><br></p>');
    } else {
      flushBullets();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushBullets();
  return blocks.join("");
}
