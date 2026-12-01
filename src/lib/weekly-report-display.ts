export const DEFAULT_CPU_ALLOCATION_TITLE = "DMR System Allocation Across Teams";

const LEGACY_CPU_ALLOCATION_TITLES = new Set([
  "DMR CPU Allocation Across Teams",
  "DMR X1 and X4 CPU breakdown",
]);

export function displayCpuAllocationTitle(value: string | null | undefined) {
  const title = value?.trim();
  if (!title || LEGACY_CPU_ALLOCATION_TITLES.has(title)) return DEFAULT_CPU_ALLOCATION_TITLE;
  return title;
}

export function isCustomTableTotalColumn(value: string | number) {
  return String(value).trim().toLowerCase() === "total";
}

export function isCustomTableTotalRow(row: readonly (string | number)[]) {
  return String(row[0] ?? "").trim().toLowerCase() === "all teams" || row.some(isCustomTableTotalColumn);
}