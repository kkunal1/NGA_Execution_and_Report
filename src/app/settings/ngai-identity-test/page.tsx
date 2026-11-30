"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, Circle, CircleMinus, FlaskConical, LoaderCircle, ShieldCheck, XCircle } from "lucide-react";

type CheckState = "pending" | "checking" | "passed" | "failed" | "skipped";
type CheckResult = { id: string; label: string; state: CheckState; message?: string; httpStatus?: number };
const CHECKS: CheckResult[] = [
  { id: "identity", label: "Entra application identity", state: "pending" },
  { id: "system", label: "Systems", state: "pending" },
  { id: "testLine", label: "Test lines", state: "pending" },
  { id: "station", label: "Stations", state: "pending" },
  { id: "testRun", label: "Test runs (TestRunComposite)", state: "pending" },
];

export default function NgaiIdentityTestPage() {
  const [tenantId, setTenantId] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<CheckResult[]>([]);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setChecks(CHECKS.map((check) => ({ ...check })));
    if (window.location.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) {
      setClientSecret("");
      setChecks([]);
      setError("Open this page using localhost on the server machine to run the test.");
      return;
    }
    setBusy(true);
    try {
      const request = fetch("/api/settings/ngai-identity-test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ tenantId, clientId, clientSecret }),
      });
      setClientSecret("");
      const response = await request;
      if (!response.ok) {
        const data = await response.json() as { error?: string };
        throw new Error(data.error || "The identity test could not be started.");
      }
      if (!response.body) throw new Error("The identity test did not return a response stream.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const applyEvent = (line: string) => {
        if (!line.trim()) return;
        const update = JSON.parse(line) as { id: string; state: CheckState; message?: string; httpStatus?: number };
        setChecks((current) => current.map((check) => check.id === update.id ? { ...check, ...update } : check));
      };
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        lines.forEach(applyEvent);
        if (done) break;
      }
      applyEvent(buffer);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The test could not be completed. Check the connection and try again.");
    } finally {
      setChecks((current) => current.map((check) => check.state === "checking" ? { ...check, state: "failed", message: "The check did not complete." } : check.state === "pending" ? { ...check, state: "skipped", message: "Not checked." } : check));
      setClientSecret("");
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-5 py-6">
      <header className="mb-6 border-b border-[var(--border)] pb-5">
        <p className="mb-2 text-xs font-semibold uppercase text-[var(--text-muted)]">Administration / NGA</p>
        <h1 className="text-2xl font-semibold text-[var(--text)]">NGA Identity Test</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">Test an Entra application identity against the configured NGA project.</p>
      </header>
      <div className="mb-5 flex items-start gap-3 rounded-md border border-[var(--border)] border-l-4 border-l-[var(--accent)] bg-[var(--header-from)] px-4 py-3 text-sm text-[var(--text)]">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <p>Run this test from localhost on the server machine. The secret and access token are not saved or displayed.</p>
      </div>
      <form onSubmit={submit} className="space-y-5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium text-[var(--text)]">Tenant ID
            <input required autoComplete="off" value={tenantId} onChange={(event) => setTenantId(event.target.value)} placeholder="Tenant GUID" className="mt-1.5 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-sm text-[var(--text)]" />
          </label>
          <label className="block text-sm font-medium text-[var(--text)]">Application (client) ID
            <input required autoComplete="off" value={clientId} onChange={(event) => setClientId(event.target.value)} placeholder="Application GUID" className="mt-1.5 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-sm text-[var(--text)]" />
          </label>
          <label className="block text-sm font-medium text-[var(--text)] sm:col-span-2">Client secret
            <input required type="password" autoComplete="off" value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} className="mt-1.5 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-sm text-[var(--text)]" />
          </label>
        </div>
        <button type="submit" disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-md bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-text)] disabled:opacity-50">
          <FlaskConical className="h-4 w-4" aria-hidden="true" />{busy ? "Testing..." : "Test NGA access"}
        </button>
      </form>
      {error && <p role="alert" className="mt-5 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {checks.length > 0 && <section aria-labelledby="identity-check-results" className="mt-5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 text-sm text-[var(--text)]">
        <h2 id="identity-check-results" className="font-semibold">Access checks</h2>
        <p className="mt-1 text-xs text-[var(--text-muted)]">Basic read access to the configured project; full report queries and other projects are not verified.</p>
        <ul className="mt-4 divide-y divide-[var(--border)]" aria-live="polite">
          {checks.map((check) => {
            const Icon = check.state === "passed" ? CheckCircle2 : check.state === "failed" ? XCircle : check.state === "checking" ? LoaderCircle : check.state === "skipped" ? CircleMinus : Circle;
            const tone = check.state === "passed" ? "text-green-600" : check.state === "failed" ? "text-red-600" : "text-[var(--text-muted)]";
            const stateLabel = { pending: "Pending", checking: "Checking", passed: "Passed", failed: "Failed", skipped: "Not checked" }[check.state];
            return <li key={check.id} className="flex items-start gap-3 py-3">
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${tone} ${check.state === "checking" ? "animate-spin" : ""}`} aria-hidden="true" />
              <div className="min-w-0 flex-1"><p className="font-medium">{check.label}</p>{check.message && <p className="mt-1 break-words text-xs text-[var(--text-muted)]">{check.message}{check.httpStatus !== undefined ? ` (HTTP ${check.httpStatus})` : ""}</p>}</div>
              <span className={`shrink-0 text-xs font-medium ${tone}`}>{stateLabel}</span>
            </li>;
          })}
        </ul>
      </section>}
    </div>
  );
}