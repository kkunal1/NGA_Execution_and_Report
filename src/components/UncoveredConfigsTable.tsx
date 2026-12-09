"use client";

import { useEffect, useRef, useState } from "react";
import type { P1Config, UncoveredConfig } from "@/lib/pool-systems";
import type { ConfigCoverageMapping } from "@/lib/config-coverage-settings";

function configArticleId(config: string) {
  return /^(\d{10,})-/.exec(config)?.[1] ?? null;
}

function MultiSelectFilter({ label, options, selected, onChange }: { label: string; options: string[]; selected: string[]; onChange: (selected: string[]) => void }) {
  const [query, setQuery] = useState("");
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const matchingOptions = options.filter((option) => option.toLowerCase().includes(query.trim().toLowerCase()));
  const allMatchingSelected = matchingOptions.length > 0 && matchingOptions.every((option) => selected.includes(option));
  const someMatchingSelected = matchingOptions.some((option) => selected.includes(option));
  const closeDropdown = () => {
    if (detailsRef.current) detailsRef.current.open = false;
  };
  const changeSelection = (next: string[]) => {
    onChange(next);
    closeDropdown();
  };
  const selectMatchingOptions = (checked: boolean) => {
    const matching = new Set(matchingOptions);
    changeSelection(checked
      ? [...new Set([...selected, ...matchingOptions])]
      : selected.filter((option) => !matching.has(option)));
  };

  return (
    <details ref={detailsRef} className="relative w-full sm:w-64">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 truncate">{label}: {selected.length ? `${selected.length} selected` : "All"}</span>
        <span aria-hidden="true">&#9662;</span>
      </summary>
      <div className="absolute left-0 top-full z-20 mt-1 w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface)] p-3 shadow-lg sm:w-80">
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${label.toLowerCase()}`} aria-label={`Search ${label.toLowerCase()}`} className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-2 text-sm text-[var(--text)]" />
        <label className="mt-2 flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-alt)]">
          <input
            type="checkbox"
            checked={allMatchingSelected}
            ref={(element) => { if (element) element.indeterminate = !allMatchingSelected && someMatchingSelected; }}
            onChange={(event) => selectMatchingOptions(event.target.checked)}
            disabled={matchingOptions.length === 0}
            className="h-4 w-4 shrink-0 accent-[var(--accent)]"
          />
          <span>Select All{query.trim() ? ` (${matchingOptions.length} matches)` : ` (${options.length})`}</span>
        </label>
        <div className="mt-2 max-h-56 space-y-1 overflow-y-auto" role="group" aria-label={`${label} options`}>
          {matchingOptions.map((option) => (
            <label key={option} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1.5 text-sm text-[var(--text)] hover:bg-[var(--surface-alt)]">
              <input type="checkbox" checked={selected.includes(option)} onChange={(event) => changeSelection(event.target.checked ? [...selected, option] : selected.filter((value) => value !== option))} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" />
              <span className="min-w-0 break-words">{option}</span>
            </label>
          ))}
          {matchingOptions.length === 0 && <p className="py-2 text-sm text-[var(--text-muted)]">No matching options.</p>}
        </div>
        <button type="button" onClick={() => changeSelection([])} disabled={selected.length === 0} className="mt-2 text-sm font-medium text-[var(--accent)] disabled:opacity-50">Clear selection</button>
      </div>
    </details>
  );
}

export default function UncoveredConfigsTable({ selectedPoolNames }: { selectedPoolNames: string[] }) {
  const [configs, setConfigs] = useState<UncoveredConfig[]>([]);
  const [p1Configs, setP1Configs] = useState<P1Config[]>([]);
  const [mappings, setMappings] = useState<ConfigCoverageMapping[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [poolNames, setPoolNames] = useState<string[]>([]);
  const [unmappedPoolNames, setUnmappedPoolNames] = useState<string[]>([]);
  const [selectedDomains, setSelectedDomains] = useState<string[]>([]);
  const [selectedConfigs, setSelectedConfigs] = useState<string[]>([]);
  const [p1Only, setP1Only] = useState(true);
  const [systemFilter, setSystemFilter] = useState<"all" | "assigned" | "unassigned">("all");
  const [articleTitles, setArticleTitles] = useState<Record<string, string | null>>({});
  const titleCache = useRef<Record<string, string>>({});
  const poolSelectionKey = JSON.stringify(selectedPoolNames);
  const articleIdsKey = [...new Set([...configs, ...p1Configs].map((row) => configArticleId(row.config)).filter((id): id is string => id !== null))].sort().join(",");

  useEffect(() => {
    setSelectedDomains([]);
    setSelectedConfigs([]);
  }, [poolSelectionKey]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!selectedPoolNames.length) {
        setConfigs([]);
        setP1Configs([]);
        setMappings([]);
        setPoolNames([]);
        setUnmappedPoolNames([]);
        setLoading(false);
        return;
      }
      setConfigs([]);
      setP1Configs([]);
      setMappings([]);
      setPoolNames([]);
      setUnmappedPoolNames([]);
      setError(null);
      setLoading(true);
      try {
        const query = new URLSearchParams();
        selectedPoolNames.forEach((poolName) => query.append("poolName", poolName));
        const response = await fetch(`/api/pool-systems/uncovered-configs?${query}`, { cache: "no-store" });
        const data = (await response.json()) as { configs?: UncoveredConfig[]; p1Configs?: P1Config[]; mappings?: ConfigCoverageMapping[]; poolNames?: string[]; unmappedPoolNames?: string[]; error?: string };
        if (!response.ok) throw new Error(data.error ?? "Could not load config coverage.");
        if (!cancelled) {
          setConfigs(data.configs ?? []);
          setP1Configs(data.p1Configs ?? []);
          setMappings(data.mappings ?? []);
          setPoolNames(data.poolNames ?? []);
          setUnmappedPoolNames(data.unmappedPoolNames ?? []);
          setError(null);
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load config coverage.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    const timer = window.setInterval(() => void load(), 5 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selectedPoolNames]);

  useEffect(() => {
    if (!articleIdsKey) return;
    const pending = articleIdsKey.split(",").filter((id) => !titleCache.current[id]);
    if (!pending.length) return;
    const controller = new AbortController();
    const loadTitles = async () => {
      for (let index = 0; index < pending.length; index += 25) {
        const batch = pending.slice(index, index + 25);
        const query = new URLSearchParams();
        batch.forEach((id) => query.append("hsdId", id));
        try {
          const response = await fetch(`/api/weekly-report?${query}`, { cache: "no-store", signal: controller.signal });
          if (!response.ok) throw new Error("HSDES title lookup failed.");
          const data = await response.json() as { hsdFailureTitles?: Record<string, string> };
          if (controller.signal.aborted) return;
          const updates: Record<string, string | null> = {};
          for (const id of batch) {
            const title = data.hsdFailureTitles?.[id]?.trim() || null;
            updates[id] = title;
            if (title) titleCache.current[id] = title;
          }
          setArticleTitles((current) => ({ ...current, ...updates }));
        } catch {
          if (controller.signal.aborted) return;
          setArticleTitles((current) => ({ ...current, ...Object.fromEntries(batch.map((id) => [id, null])) }));
        }
      }
    };
    void loadTitles();
    return () => controller.abort();
  }, [articleIdsKey]);

  const availableConfigs: (UncoveredConfig | P1Config)[] = p1Only ? p1Configs : configs;
  const domainOptions = [...new Set(availableConfigs.flatMap((row) => row.domains.map((domain) => domain.domain)))].sort((left, right) => left.localeCompare(right));
  const configOptions = availableConfigs.map((row) => row.config).sort((left, right) => left.localeCompare(right));
  const filteredConfigs = availableConfigs.filter((row) =>
    (systemFilter === "all" || !p1Only || ("assignedPools" in row && (systemFilter === "assigned" ? row.assignedPools.length > 0 : row.unassignedPools.length > 0))) &&
    (selectedConfigs.length === 0 || selectedConfigs.includes(row.config)) &&
    (selectedDomains.length === 0 || row.domains.some((domain) => selectedDomains.includes(domain.domain)))
  );
  const totalTests = filteredConfigs.reduce((total, row) => total + row.testLines, 0);
  const totalP1Tests = filteredConfigs.reduce((total, row) => total + row.p1TestLines, 0);

  return (
    <section className="mt-6 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text)]">{p1Only ? "P1 Tagged Configurations" : "Configs Without Systems"}</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            {p1Only ? "P1-tagged configurations with or without systems in " : "Configs without primary or current secondary systems in "}{poolNames.join(", ") || "selected pools"}
          </p>
        </div>
        <span className="rounded-full bg-red-100 px-3 py-1 text-sm font-semibold tabular-nums text-red-700">
          {selectedDomains.length || selectedConfigs.length || (p1Only && systemFilter !== "all") ? `${filteredConfigs.length} / ${availableConfigs.length}` : availableConfigs.length} configs
        </span>
      </div>

      {loading && configs.length === 0 && p1Configs.length === 0 && <p className="px-5 py-10 text-center text-sm text-[var(--text-muted)]">Loading configs…</p>}
      {error && <p className="px-5 py-10 text-center text-sm text-red-600">{error}</p>}
      {!loading && !error && selectedPoolNames.length === 0 && (
        <p className="px-5 py-10 text-center text-sm text-[var(--text-muted)]">Select a pool above to see its configs without systems.</p>
      )}
      {!loading && !error && unmappedPoolNames.length > 0 && (
        <p className="px-5 py-4 text-sm text-amber-700">No suite mapping configured for: {unmappedPoolNames.join(", ")}</p>
      )}
      {!loading && !error && selectedPoolNames.length > 0 && mappings.length === 0 && unmappedPoolNames.length === 0 && (
        <p className="px-5 py-10 text-center text-sm text-[var(--text-muted)]">No coverage mappings match the selected pools.</p>
      )}
      {!loading && !error && mappings.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] px-5 py-3">
          <MultiSelectFilter label="Domain" options={domainOptions} selected={selectedDomains} onChange={setSelectedDomains} />
          <MultiSelectFilter label="Configuration" options={configOptions} selected={selectedConfigs} onChange={setSelectedConfigs} />
          <label className="inline-flex items-center gap-2 text-sm text-[var(--text)]">
            <input type="checkbox" checked={p1Only} onChange={(event) => { setP1Only(event.target.checked); setSystemFilter("all"); setSelectedDomains([]); setSelectedConfigs([]); }} className="h-4 w-4 accent-[var(--accent)]" />
            P1 tagged only
          </label>
          {p1Only && <select aria-label="System assignment" value={systemFilter} onChange={(event) => setSystemFilter(event.target.value as "all" | "assigned" | "unassigned")} className="min-h-10 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]">
            <option value="all">All</option>
            <option value="assigned">System Assigned</option>
            <option value="unassigned">No System Assigned</option>
          </select>}
          <span className="text-xs text-[var(--text-muted)]" role="status">Showing {filteredConfigs.length} of {availableConfigs.length} configs</span>
        </div>
      )}
      {!loading && !error && mappings.length > 0 && (
        <div className="overflow-auto">
          <table className="w-full min-w-[720px] border-collapse text-left text-sm">
            <thead className="bg-[var(--surface)] text-xs uppercase tracking-wide text-[var(--text-muted)]">
              <tr>
                <th className="px-5 py-3 font-semibold">Configuration</th>
                <th className="px-5 py-3 font-semibold">Domain</th>
                {!p1Only && <th className="px-5 py-3 font-semibold">Total Tests</th>}
                {p1Only && <th className="px-5 py-3 font-semibold">P1 Tests</th>}
                <th className="px-5 py-3 font-semibold">System</th>
              </tr>
            </thead>
            <tbody>
              {filteredConfigs.map((row) => (
                <tr key={row.config} className="border-t border-[var(--border)] hover:bg-[var(--surface)]">
                  <td className="px-5 py-2 font-medium text-[var(--text)]">
                    <div className="break-words">{row.config}</div>
                    {configArticleId(row.config) && (() => {
                      const id = configArticleId(row.config)!;
                      const title = articleTitles[id];
                      return title ? <a href={`https://hsdes.intel.com/appstore/article-one/#/article/${id}`} target="_blank" rel="noopener noreferrer" className="mt-1 block break-words text-xs font-normal text-[var(--text-muted)] hover:text-[var(--accent)] hover:underline">{title}</a>
                        : <span className="mt-1 block text-xs font-normal text-[var(--text-muted)]">{title === null ? "HSD title unavailable" : "Loading HSD title…"}</span>;
                    })()}
                  </td>
                  <td className="px-5 py-2">
                    <div className="flex flex-col gap-0.5">
                      {(row.domains ?? []).map((d) => (
                        <span key={d.domain} className="text-[var(--text)]">
                          {d.domain}
                          {(p1Only || row.domains.length > 1) && <span className="ml-1 text-xs text-[var(--text-muted)]">({d.testLines})</span>}
                        </span>
                      ))}
                    </div>
                  </td>
                  {!p1Only && <td className="px-5 py-2 tabular-nums text-[var(--text)]">{row.testLines}</td>}
                  {p1Only && <td className="px-5 py-2 tabular-nums text-[var(--text)]">{row.p1TestLines}</td>}
                  <td className="px-5 py-2">
                    {"assignedPools" in row && (row.assignedPools.length > 0 || row.unknownPools.length > 0) ? (
                      <div>
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${row.unassignedPools.length || row.unknownPools.length ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-700"}`}>{row.assignedPools.length === 0 ? "System Status Unknown" : row.unassignedPools.length || row.unknownPools.length ? "Partially Assigned" : "System Assigned"}</span>
                        {row.systemNames.length > 0 && <div className="mt-1 text-xs text-[var(--text-muted)]">{row.systemNames.join(", ")}</div>}
                        {(row.unassignedPools.length > 0 || row.unknownPools.length > 0) && <div className="mt-1 text-xs text-[var(--text-muted)]">{row.assignedPools.length > 0 && <>Assigned: {row.assignedPools.join(", ")}<br /></>}{row.unassignedPools.length > 0 && <>No system: {row.unassignedPools.join(", ")}<br /></>}{row.unknownPools.length > 0 && <>Unknown: {row.unknownPools.join(", ")}</>}</div>}
                      </div>
                    ) : <span className="inline-flex rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-700">No System Assigned</span>}
                  </td>
                </tr>
              ))}
              {filteredConfigs.length === 0 && <tr><td colSpan={4} className="px-5 py-8 text-center text-[var(--text-muted)]">{availableConfigs.length ? "No configurations match the selected filters." : p1Only ? "No P1-tagged configurations found in the selected pools." : "Every mapped config has a system assigned in its pool."}</td></tr>}
              <tr className="border-t-2 border-[var(--border)] bg-[var(--surface)] font-semibold text-[var(--text)]">
                <td className="px-5 py-2">Total</td>
                <td className="px-5 py-2" />
                {!p1Only && <td className="px-5 py-2 tabular-nums">{totalTests}</td>}
                {p1Only && <td className="px-5 py-2 tabular-nums">{totalP1Tests}</td>}
                <td className="px-5 py-2" />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
