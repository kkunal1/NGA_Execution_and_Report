"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Send } from "lucide-react";
import { TEMPORARY_EMAIL_SUBJECT, TEMPORARY_TEST_MAILBOX } from "@/lib/temporary-test-email";

export default function TestEmailDesignPage() {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [previewHtml, setPreviewHtml] = useState("");
  const [cycleId, setCycleId] = useState("f0c0d2e1dbcc49da8d614fbd73df5757");
  const [cycleOptions, setCycleOptions] = useState<Array<{ id: string; name: string }>>([{ id: "f0c0d2e1dbcc49da8d614fbd73df5757", name: "DMR AP2 VV A0 Execution" }]);

  const loadPreview = (selectedCycleId: string) => {
    void fetch("/api/settings/mail/test-design-preview?cycleId=" + encodeURIComponent(selectedCycleId), { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load the temporary report preview.");
        setPreviewHtml(await response.text());
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load the temporary report preview."));
  };

  useEffect(() => {
    void fetch("/api/execution-tabs", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load execution cycles.");
        const data = await response.json() as { tabs?: Array<{ id: string; name: string; enabled?: boolean }> };
        const customTabs = (data.tabs ?? []).filter((tab) => tab.enabled !== false).map((tab) => ({ id: tab.id, name: tab.name }));
        setCycleOptions([
          { id: "b0", name: "DMR AP1 PV B0 Execution" },
          { id: "b2", name: "DMR AP1 PV B2 Execution" },
          ...customTabs,
        ]);
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load execution cycles."));
    loadPreview("f0c0d2e1dbcc49da8d614fbd73df5757");
  }, []);

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/settings/mail/test-design", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sender: TEMPORARY_TEST_MAILBOX, recipient: TEMPORARY_TEST_MAILBOX, password, cycleId }),
      });
      const result = await response.json() as { sentTo?: string; filename?: string; error?: string };
      if (!response.ok) throw new Error(result.error || "Could not send the test email.");
      setPassword("");
      setMessage(`Test email sent to ${result.sentTo}. Attachment: ${result.filename}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send the test email.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-7xl text-[var(--text)]">
      <div className="mb-5 flex items-center gap-2"><Send className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" /><h1 className="text-lg font-semibold">Test Email Design (Temporary)</h1></div>
      <form onSubmit={(event) => void send(event)} className="border-y border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="mb-3 text-sm text-[var(--text-muted)]">Temporary admin test: select an execution cycle, create the report preview from its saved snapshot, and send the body plus matching HTML attachment. No regular project email layout is changed.</p>
        <div className="grid max-w-5xl gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-semibold text-[var(--text-muted)]">Test cycle<select value={cycleId} onChange={(event) => setCycleId(event.target.value)} className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]">{cycleOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
          <label className="text-xs font-semibold text-[var(--text-muted)]">Sender email<input type="email" autoComplete="email" value={TEMPORARY_TEST_MAILBOX} readOnly className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]" /></label>
          <label className="text-xs font-semibold text-[var(--text-muted)]">Test recipient<input type="email" autoComplete="email" value={TEMPORARY_TEST_MAILBOX} readOnly className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]" /></label>
          <label className="text-xs font-semibold text-[var(--text-muted)]">Intel mail password<input required type="password" autoComplete="off" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]" /></label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3"><button type="button" onClick={() => loadPreview(cycleId)} className="inline-flex h-10 items-center rounded-md border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-medium text-[var(--text)]">Create Report</button><button type="submit" disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-md bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-text)] disabled:opacity-60"><Send className="h-4 w-4" aria-hidden="true" />{busy ? "Sending..." : "Send test email"}</button><span className="text-xs text-[var(--text-muted)]">{TEMPORARY_EMAIL_SUBJECT}</span></div>
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        {message && <p role="status" className="mt-3 text-sm text-emerald-600">{message}</p>}
      </form>
      <iframe title="AP2 dummy report email preview" sandbox="" srcDoc={previewHtml} className="mt-5 h-[78vh] min-h-[480px] w-full border border-[var(--border)] bg-white" />
    </main>
  );
}