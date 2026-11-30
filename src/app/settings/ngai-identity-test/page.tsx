"use client";

import { useState, type FormEvent } from "react";
import { FlaskConical, ShieldCheck } from "lucide-react";

type TestResult = { stage?: string; status?: number; message?: string; error?: string; system?: { systemId: string | null; systemName: string | null } | null };

export default function NgaiIdentityTestPage() {
  const [tenantId, setTenantId] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [scope, setScope] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setResult(null);
    if (window.location.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) {
      setClientSecret("");
      setResult({ error: "Open this page using localhost on the server machine to run the test." });
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/settings/ngai-identity-test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ tenantId, clientId, clientSecret, scope }),
      });
      setResult(await response.json() as TestResult);
    } catch {
      setResult({ error: "The test could not reach the application server." });
    } finally {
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
          <label className="block text-sm font-medium text-[var(--text)] sm:col-span-2">NGA application scope
            <input required autoComplete="off" value={scope} onChange={(event) => setScope(event.target.value)} placeholder="api://NGA-application-id/.default" className="mt-1.5 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-sm text-[var(--text)]" />
          </label>
          <label className="block text-sm font-medium text-[var(--text)] sm:col-span-2">Client secret
            <input required type="password" autoComplete="off" value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} className="mt-1.5 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-sm text-[var(--text)]" />
          </label>
        </div>
        <button type="submit" disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-md bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-text)] disabled:opacity-50">
          <FlaskConical className="h-4 w-4" aria-hidden="true" />{busy ? "Testing..." : "Test NGA access"}
        </button>
      </form>
      {result && <section role={result.error ? "alert" : "status"} className="mt-5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 text-sm text-[var(--text)]">
        <h2 className="font-semibold">{result.error ? "Test failed" : "Test successful"}</h2>
        <p className="mt-2 break-words text-[var(--text-muted)]">{result.error ?? result.message}</p>
        {result.status !== undefined && <p className="mt-2 text-[var(--text-muted)]">{result.stage === "identity" ? "Entra" : "NGA"} HTTP status: {result.status}</p>}
        {result.system && <dl className="mt-4 grid gap-2 border-t border-[var(--border)] pt-3 sm:grid-cols-2"><div><dt className="text-xs text-[var(--text-muted)]">System ID</dt><dd className="mt-1 break-all">{result.system.systemId ?? "Not provided"}</dd></div><div><dt className="text-xs text-[var(--text-muted)]">System name</dt><dd className="mt-1 break-words">{result.system.systemName ?? "Not provided"}</dd></div></dl>}
      </section>}
    </div>
  );
}