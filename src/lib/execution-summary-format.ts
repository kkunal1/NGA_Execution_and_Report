import type { P1Snapshot } from "./p1-tagged";

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

function normalizeSummaryColor(value: string) {
  const color = value.trim();
  if (/^#[\da-f]{6}$/i.test(color)) return color.toLowerCase();
  if (/^#[\da-f]{3}$/i.test(color)) return `#${[...color.slice(1)].map((digit) => `${digit}${digit}`).join("")}`.toLowerCase();
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(color);
  if (!rgb) return null;
  const channels = rgb.slice(1).map(Number);
  if (channels.some((channel) => channel > 255)) return null;
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function serializeSummaryList(list: Element, depth: number): string {
  const lines: string[] = [];
  for (const item of Array.from(list.children)) {
    const tag = item.tagName.toLowerCase();
    if (tag === "ul" || tag === "ol") {
      lines.push(serializeSummaryList(item, lines.length ? depth + 1 : depth));
    } else if (tag === "li") {
      const inlineNodes = Array.from(item.childNodes).filter((child) =>
        child.nodeType !== 1 || !["ul", "ol"].includes((child as Element).tagName.toLowerCase()),
      );
      const nestedLists = Array.from(item.children).filter((child) => ["ul", "ol"].includes(child.tagName.toLowerCase()));
      const text = inlineNodes.map(serializeSummaryInline).join("").replace(/\n+$/, "").trim();
      const nested = nestedLists.map((nestedList) => serializeSummaryList(nestedList, depth + 1)).join("\n");
      lines.push(`${"  ".repeat(depth)}- ${text}${nested ? `\n${nested}` : ""}`);
    }
  }
  return lines.join("\n");
}

function serializeSummaryInline(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? "";
  if (node.nodeType !== 1) return "";
  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (tag === "br") return "\n";
  if (tag === "ul" || tag === "ol") return serializeSummaryList(element, 0);
  const content = Array.from(element.childNodes).map(serializeSummaryInline).join("");
  if (tag === "strong" || tag === "b") return `**${content}**`;
  if (tag === "em" || tag === "i") return `*${content}*`;
  if (tag === "p" || tag === "div") return `${content}\n`;
  if (tag === "span" || tag === "font") {
    const color = normalizeSummaryColor(element.getAttribute("color") || (element as HTMLElement).style.color);
    return color ? `{{color:${color}}}${content}{{/color}}` : content;
  }
  return content;
}

export function serializeExecutionSummaryEditor(editor: HTMLElement) {
  return Array.from(editor.childNodes).map((node) => {
    if (node.nodeType === 1 && /^(P|DIV)$/.test((node as Element).tagName)) {
      const element = node as Element;
      if (element.getAttribute("data-summary-blank") === "true" || !element.textContent?.replace(/\u00a0/g, " ").trim()) return "";
      return Array.from(element.childNodes).map(serializeSummaryInline).join("").replace(/\n$/, "");
    }
    return serializeSummaryInline(node);
  }).join("\n").replace(/^\n+|\n+$/g, "");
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

export function addTapeInPercentages(value: string): string {
  const statuses = ["Passed", "Failed", "Blocked", "NotRun", "InProgress"];
  return value.split("\n").map((line) => {
    let updated = line;
    for (const status of statuses) {
      const countToken = `{{tapeIn${status}Count}}`;
      const percentToken = `{{tapeIn${status}Pct}}`;
      if (!updated.includes(percentToken)) updated = updated.replace(countToken, `${countToken} (${percentToken})`);
    }
    return updated;
  }).join("\n");
}

export function executionSummaryValues(metrics: ExecutionSummaryMetrics): Record<string, string> {
  const attempted = metrics.latestPassed + metrics.latestFailed + metrics.latestRerunPendingRunning;
  const yetToAttempt = metrics.latestYetToAttempt ?? metrics.latestNotRun;
  const count = (value: number) => value.toLocaleString("en-US");
  const percentage = (value: number, total = metrics.planned) => total ? `${(value / total * 100).toFixed(1).replace(/\.0$/, "")}%` : "0%";
  const tapeIn = metrics.p1Snapshot?.domains.reduce((total, domain) => ({
    total: total.total + domain.total,
    passed: total.passed + domain.passed,
    failed: total.failed + domain.failed,
    blocked: total.blocked + domain.blocked,
    inProgress: total.inProgress + domain.inProgress,
    notRun: total.notRun + domain.notRun,
  }), { total: 0, passed: 0, failed: 0, blocked: 0, inProgress: 0, notRun: 0 });
  const tapeInCount = (value: number | undefined) => value === undefined ? "N/A" : count(value);
  const tapeInPercentage = (value: number | undefined) => value === undefined || !tapeIn ? "N/A" : percentage(value, tapeIn.total);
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
    tapeInPassedPct: tapeInPercentage(tapeIn?.passed),
    tapeInFailedPct: tapeInPercentage(tapeIn?.failed),
    tapeInBlockedPct: tapeInPercentage(tapeIn?.blocked),
    tapeInNotRunPct: tapeInPercentage(tapeIn?.notRun),
    tapeInInProgressPct: tapeInPercentage(tapeIn?.inProgress),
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
    if (options.emailStyles && bullets.length) {
      const renderRows = (items: Bullet[], depth: number): string => items.map((item) => {
        const markerWidth = 18 + depth * 18;
        const marker = depth ? "&#9675;" : "&#8226;";
        return `<tr><td style="padding:0"><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:0"><tr><td width="${markerWidth}" align="right" valign="top" style="width:${markerWidth}px;padding:0 6px 0 0;vertical-align:top;line-height:1.4">${marker}</td><td valign="top" style="padding:0;vertical-align:top;line-height:1.4">${renderInline(item.text, values, options.semanticColors !== false)}</td></tr></table></td></tr>${renderRows(item.children, depth + 1)}`;
      }).join("");
      blocks.push(`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:0"><tbody>${renderRows(bullets, 0)}</tbody></table>`);
      bullets = [];
      bulletPath = [];
      return;
    }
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

  const lines = value.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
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
      const previousLine = lines.slice(0, index).reverse().find((item) => item.trim());
      const nextLine = lines.slice(index + 1).find((item) => item.trim());
      const headingToList = options.emailStyles && previousLine && !/^\s*[-*+]\s+/.test(previousLine) && nextLine && /^\s*[-*+]\s+/.test(nextLine);
      if (headingToList && index > 0 && !lines[index - 1].trim()) continue;
      blocks.push(options.emailStyles
        ? `<p data-summary-blank="true" style="margin:0;font-size:1px;line-height:${headingToList ? 6 : 20}px;mso-line-height-rule:exactly;mso-margin-top-alt:0;mso-margin-bottom-alt:0">&nbsp;</p>`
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
