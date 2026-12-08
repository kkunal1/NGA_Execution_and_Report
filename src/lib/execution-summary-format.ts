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

function renderInline(value: string, values: Record<string, string>) {
  return escapeHtml(value)
    .replace(/\{\{([A-Za-z][A-Za-z0-9]*)\}\}/g, (token, key: string) => {
      const resolved = values[key];
      if (resolved === undefined) return token;
      const statusKey = key.replace(/^tapeIn/i, "");
      const color = statusKey.startsWith("passed") ? "#087a50"
        : statusKey.startsWith("failed") ? "#bb3846"
          : statusKey.startsWith("blocked") ? "#aa5420"
            : key.startsWith("attempted") ? "#204e76"
              : statusKey.startsWith("notRun") || key.startsWith("yetToAttempt") ? "#9a6313"
                : null;
      const safeValue = escapeHtml(resolved);
      return color ? `<span style="color:${color}">${safeValue}</span>` : safeValue;
    })
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/\b(passed|failed|blocked)\b/gi, (word) => {
      const color = word.toLowerCase() === "passed" ? "#087a50" : word.toLowerCase() === "failed" ? "#bb3846" : "#aa5420";
      return `<span style="color:${color}">${word}</span>`;
    });
}

export function renderExecutionSummaryHtml(value: string, values: Record<string, string> = {}, options: { spaceAfterBullet?: boolean } = {}): string {
  const blocks: string[] = [];
  let paragraph: string[] = [];
  type Bullet = { text: string; children: Bullet[] };
  let bullets: Bullet[] = [];
  let bulletPath: Bullet[] = [];
  const flushParagraph = () => {
    if (paragraph.length) blocks.push(`<p>${paragraph.map((line) => renderInline(line, values)).join("<br>")}</p>`);
    paragraph = [];
  };
  const flushBullets = () => {
    const renderList = (items: Bullet[], depth: number): string => `<ul${depth ? ' style="list-style-type:circle"' : ""}>${items.map((item) => `<li>${options.spaceAfterBullet ? "&nbsp;" : ""}${renderInline(item.text, values)}${item.children.length ? renderList(item.children, depth + 1) : ""}</li>`).join("")}</ul>`;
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
    } else {
      flushBullets();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushBullets();
  return blocks.join("");
}

export function applyExecutionSummaryKey(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  key: "Enter" | "Tab",
  shiftKey = false,
): { value: string; selectionStart: number; selectionEnd: number } | null {
  if (key === "Enter" && shiftKey) return null;
  const lineStart = value.lastIndexOf("\n", Math.max(0, selectionStart - 1)) + 1;
  const nextLineBreak = value.indexOf("\n", selectionStart);
  const lineEnd = nextLineBreak < 0 ? value.length : nextLineBreak;
  const line = value.slice(lineStart, lineEnd);

  if (key === "Enter") {
    const bullet = /^([ \t]*)([-*+])\s+(.*)$/.exec(line);
    if (!bullet) return null;
    const [, indent, marker, text] = bullet;
    if (!text.trim()) {
      const nextValue = `${value.slice(0, lineStart)}${indent}${value.slice(lineEnd)}`;
      const cursor = lineStart + indent.length;
      return { value: nextValue, selectionStart: cursor, selectionEnd: cursor };
    }
    const bulletPrefixLength = bullet[0].length - text.length;
    if (selectionStart < lineStart + bulletPrefixLength) {
      const insertion = `${indent}${marker} \n`;
      const nextValue = `${value.slice(0, lineStart)}${insertion}${value.slice(lineStart)}`;
      const cursor = lineStart + insertion.length - 1;
      return { value: nextValue, selectionStart: cursor, selectionEnd: cursor };
    }
    const insertion = `\n${indent}${marker} `;
    const nextValue = `${value.slice(0, selectionStart)}${insertion}${value.slice(selectionEnd)}`;
    const cursor = selectionStart + insertion.length;
    return { value: nextValue, selectionStart: cursor, selectionEnd: cursor };
  }

  if (shiftKey) {
    const indentation = /^(?: {1,2}|\t)/.exec(line)?.[0];
    if (!indentation) return null;
    const nextValue = `${value.slice(0, lineStart)}${line.slice(indentation.length)}${value.slice(lineEnd)}`;
    const cursor = Math.max(lineStart, selectionStart - indentation.length);
    const end = Math.max(cursor, selectionEnd - indentation.length);
    return { value: nextValue, selectionStart: cursor, selectionEnd: end };
  }

  const nextValue = `${value.slice(0, lineStart)}  ${value.slice(lineStart)}`;
  return { value: nextValue, selectionStart: selectionStart + 2, selectionEnd: selectionEnd + 2 };
}
