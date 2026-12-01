"use client";

import { FormEvent, useContext, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LayoutDashboard, Settings as SettingsIcon, Boxes, LogOut, Clock3, Server, Timer, CalendarDays, FilePenLine, PanelLeftClose, PanelLeftOpen, ChevronDown, ChevronRight, Send, Wrench } from "lucide-react";
import { THEME_KEY, isThemeId } from "@/lib/theme";
import type { AppRole } from "@/lib/auth";
import type { CustomExecutionTab } from "@/lib/execution-tabs";
import { AppRoleContext } from "./auth-context";
import { RefreshScheduleContext, type RefreshSchedule } from "./refresh-context";

const NAV = [
  { href: "/", label: "Execution Report", icon: LayoutDashboard },
  { href: "/pool-systems", label: "All Execution Systems", icon: Server, visibilityKey: "poolSystems" as const },
  { href: "/weekly-report", label: "Weekly Report", icon: CalendarDays, visibilityKey: "weeklyReport" as const },
];

const SIDEBAR_COLLAPSED_KEY = "nga-sidebar-collapsed";

type MenuVisibility = {
  poolSystems: boolean;
  weeklyReport: boolean;
  weeklyReportUpdate: boolean;
  weeklyReportEmail: boolean;
  executionTime: boolean;
  executionData: boolean;
  ngaiIdentityTest: boolean;
  ngaiTestRunData: boolean;
};

function RefreshCountdown() {
  const refreshContext = useContext(RefreshScheduleContext);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const schedule = refreshContext?.schedule;
  if (!schedule) return null;
  const remaining = schedule.nextRefreshAt
    ? Math.max(0, Math.ceil((schedule.nextRefreshAt - now) / 1000))
    : null;
  const label = schedule.intervalSeconds === 0
    ? "Off"
    : remaining == null
      ? "Pending"
      : `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`;

  return (
    <div role="timer" className="inline-flex items-center gap-2 rounded-md bg-[var(--surface-alt)] px-3 py-1.5 text-[var(--text)]" aria-label={remaining == null ? `Next refresh ${label.toLowerCase()}` : `Next refresh in ${label}`}>
      <Clock3 className="h-4 w-4 shrink-0 text-[var(--accent)]" />
      <span className="text-xs text-[var(--text-muted)]">Next refresh</span>
      <span className="min-w-12 text-center text-lg font-bold tabular-nums">{label}</span>
    </div>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [role, setRole] = useState<AppRole | null>(null);
  const [username, setUsername] = useState("");
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);
  const [sessionNow, setSessionNow] = useState(Date.now());
  const [checkingSession, setCheckingSession] = useState(true);
  const [adminConfigured, setAdminConfigured] = useState(false);
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [menuVisibility, setMenuVisibility] = useState<MenuVisibility>({ poolSystems: false, weeklyReport: false, weeklyReportUpdate: false, weeklyReportEmail: false, executionTime: false, executionData: false, ngaiIdentityTest: true, ngaiTestRunData: false });
  const [menuVisibilityReady, setMenuVisibilityReady] = useState(false);
  const [executionReportExpanded, setExecutionReportExpanded] = useState(false);
  const [weeklyReportExpanded, setWeeklyReportExpanded] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [customExecutionTabs, setCustomExecutionTabs] = useState<CustomExecutionTab[]>([]);
  const [executionMenuOrder, setExecutionMenuOrder] = useState<string[]>(["b0", "b2"]);
  const [now, setNow] = useState<Date | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [refreshSchedule, setRefreshSchedule] = useState<RefreshSchedule>({ nextRefreshAt: null, intervalSeconds: 0 });
  const refreshContextValue = useMemo(
    () => ({ schedule: refreshSchedule, setSchedule: setRefreshSchedule }),
    [refreshSchedule],
  );

  useEffect(() => {
    void fetch("/api/auth/session", { cache: "no-store" })
      .then(async (response) => {
        const session = (await response.json()) as { role: AppRole | null; username: string | null; expiresAt: number | null; adminConfigured: boolean };
        setAdminConfigured(session.adminConfigured);
        setRole(session.role);
        setUsername(session.username ?? "");
        setSessionExpiresAt(session.expiresAt);
      })
      .catch(() => setLoginError("Could not check your sign-in session."))
      .finally(() => setCheckingSession(false));
  }, []);

  useEffect(() => {
    if (!role || sessionExpiresAt == null) return;
    let checking = false;
    const recheckSession = async () => {
      if (checking) return;
      checking = true;
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        if (!response.ok) return;
        const session = (await response.json()) as { role: AppRole | null; username: string | null; expiresAt: number | null };
        if (!session.role || session.expiresAt == null || session.expiresAt <= Date.now()) {
          setRole(null);
          setUsername("");
          setSessionExpiresAt(null);
          return;
        }
        setRole(session.role);
        setUsername(session.username ?? "");
        setSessionExpiresAt(session.expiresAt);
      } catch {
        // Keep the current session state when the network is temporarily unavailable.
      } finally {
        checking = false;
      }
    };
    const checkExpiry = () => {
      const currentTime = Date.now();
      setSessionNow(currentTime);
      if (currentTime >= sessionExpiresAt) void recheckSession();
    };
    const timer = window.setInterval(checkExpiry, 1000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void recheckSession();
    };
    window.addEventListener("focus", recheckSession);
    document.addEventListener("visibilitychange", onVisibilityChange);
    checkExpiry();
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", recheckSession);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [role, sessionExpiresAt]);

  useEffect(() => {
    if (!role) return;
    let cancelled = false;
    const loadMenuVisibility = async () => {
      try {
        const response = await fetch("/api/settings/dashboard", { cache: "no-store" });
        if (!response.ok) {
          if (!cancelled) setMenuVisibilityReady(true);
          return;
        }
        const data = (await response.json()) as MenuVisibility;
        if (!cancelled && typeof data.poolSystems === "boolean" && typeof data.executionTime === "boolean" && typeof data.ngaiTestRunData === "boolean") {
          setMenuVisibility({
            poolSystems: data.poolSystems,
            weeklyReport: data.weeklyReport === true,
            weeklyReportUpdate: data.weeklyReportUpdate === true,
            weeklyReportEmail: data.weeklyReportEmail === true,
            executionTime: data.executionTime,
            executionData: data.executionData ?? data.executionTime,
            ngaiIdentityTest: data.ngaiIdentityTest !== false,
            ngaiTestRunData: data.ngaiTestRunData,
          });
          setMenuVisibilityReady(true);
        }
      } catch {
        // Keep the default viewer menu if shared settings are temporarily unavailable.
        if (!cancelled) setMenuVisibilityReady(true);
      }
    };
    void loadMenuVisibility();
    const timer = window.setInterval(() => void loadMenuVisibility(), 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [role]);

  useEffect(() => {
    if (!role) {
      setCustomExecutionTabs([]);
      setExecutionMenuOrder(["b0", "b2"]);
      return;
    }
    let cancelled = false;
    const loadExecutionTabs = async () => {
      try {
        const response = await fetch("/api/execution-tabs", { cache: "no-store" });
        const data = (await response.json()) as { tabs?: CustomExecutionTab[]; order?: string[] };
        if (response.ok && !cancelled) {
          setCustomExecutionTabs(data.tabs ?? []);
          setExecutionMenuOrder(data.order ?? ["b0", "b2"]);
        }
      } catch {
        // Keep the last known custom tabs if the server is temporarily unavailable.
      }
    };
    const handleTabsChanged = () => void loadExecutionTabs();
    void loadExecutionTabs();
    const timer = window.setInterval(() => void loadExecutionTabs(), 10_000);
    window.addEventListener("nga-execution-tabs-changed", handleTabsChanged);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("nga-execution-tabs-changed", handleTabsChanged);
    };
  }, [role]);

  useEffect(() => {
    const disabledWeeklyFeature = menuVisibilityReady && (
      (pathname === "/update-weekly-report" && !menuVisibility.weeklyReportUpdate) ||
      (pathname === "/weekly-report/send-email" && !menuVisibility.weeklyReportEmail)
    );
    if (role === "viewer" && (pathname === "/settings" || pathname.startsWith("/settings/") || pathname === "/new-job" || pathname === "/weekly-report/test-email-design" || disabledWeeklyFeature)) {
      router.replace("/");
    }
  }, [menuVisibility, menuVisibilityReady, pathname, role, router]);

  useEffect(() => {
    if (pathname === "/" || pathname.startsWith("/execution/")) setExecutionReportExpanded(true);
    if (pathname === "/weekly-report" || pathname.startsWith("/weekly-report/") || pathname === "/update-weekly-report") {
      setWeeklyReportExpanded(true);
    }
    if (pathname === "/settings/ngai-identity-test" || pathname === "/execution-time" || pathname === "/execution-data") setToolsExpanded(true);
  }, [pathname]);

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginBusy(true);
    setLoginError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: loginUsername, password: loginPassword }),
      });
      const result = (await response.json()) as { role?: AppRole; username?: string; expiresAt?: number; error?: string };
      if (!response.ok || !result.role) throw new Error(result.error || "Sign-in failed.");
      setRole(result.role);
      setUsername(result.username ?? loginUsername);
      setSessionExpiresAt(result.expiresAt ?? null);
      setLoginPassword("");
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Sign-in failed.");
    } finally {
      setLoginBusy(false);
    }
  };

  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setRole(null);
    setUsername("");
    setSessionExpiresAt(null);
    setLoginPassword("");
  };

  useEffect(() => {
    setSidebarCollapsed(window.matchMedia("(max-width: 640px)").matches || window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1");
  }, []);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, prev ? "0" : "1");
      return !prev;
    });
  };

  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!role) return;
    let cancelled = false;
    const applyTheme = (value: string | null) => {
      const selected = isThemeId(value) ? value : "professional";
      document.documentElement.setAttribute("data-theme", selected);
      window.localStorage.setItem(THEME_KEY, selected);
    };
    const syncTheme = async () => {
      try {
        const response = await fetch("/api/settings/theme", { cache: "no-store" });
        if (!response.ok || cancelled) return;
        const data = (await response.json()) as { theme: string | null };
        if (data.theme) {
          applyTheme(data.theme);
        } else if (role === "admin") {
          const localTheme = window.localStorage.getItem(THEME_KEY);
          const initialTheme = isThemeId(localTheme) ? localTheme : "professional";
          const saveResponse = await fetch("/api/settings/theme", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ theme: initialTheme }),
          });
          if (!cancelled && saveResponse.ok) applyTheme(initialTheme);
        } else {
          applyTheme("professional");
        }
      } catch {
        if (!cancelled) applyTheme(window.localStorage.getItem(THEME_KEY));
      }
    };
    void syncTheme();
    const timer = window.setInterval(() => void syncTheme(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [role]);

  const viewerWeeklyFeaturePending = role === "viewer" && !menuVisibilityReady &&
    (pathname === "/update-weekly-report" || pathname === "/weekly-report/send-email" || pathname === "/weekly-report/test-email-design");
  const viewerWeeklyFeatureDenied = role === "viewer" && menuVisibilityReady && (
    pathname === "/weekly-report/test-email-design" ||
    (pathname === "/update-weekly-report" && !menuVisibility.weeklyReportUpdate) ||
    (pathname === "/weekly-report/send-email" && !menuVisibility.weeklyReportEmail)
  );

  if (checkingSession) {
    return <div className="flex min-h-screen items-center justify-center bg-[var(--page-bg)] text-sm text-[var(--text-muted)]">Checking sign-in…</div>;
  }

  if (!role) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--page-bg)] px-4 py-8">
        <section className="w-full max-w-sm rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-lg">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-100 text-sky-600"><Boxes className="h-5 w-5" /></div>
            <div><h1 className="text-lg font-semibold text-[var(--text)]">NGA Execution Tracker</h1><p className="text-sm text-[var(--text-muted)]">Sign in to continue</p></div>
          </div>
          <form onSubmit={signIn} className="space-y-4">
            <label className="block text-sm font-medium text-[var(--text)]">
              Username
              <input autoComplete="username" value={loginUsername} onChange={(event) => setLoginUsername(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm" required />
            </label>
            <label className="block text-sm font-medium text-[var(--text)]">
              Password
              <input type="password" autoComplete="current-password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm" required />
            </label>
            {loginError && <p role="alert" className="text-sm text-red-600">{loginError}</p>}
            <button type="submit" disabled={loginBusy} className="w-full rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--accent-text)] disabled:opacity-50">
              {loginBusy ? "Signing in…" : "Sign in"}
            </button>
          </form>
          <div className="mt-5 border-t border-[var(--border)] pt-4 text-xs text-[var(--text-muted)]">
            <p>Read-only team access: username <strong>root</strong>, password <strong>root</strong>.</p>
            {!adminConfigured && <p className="mt-2 text-amber-700">Admin access is not configured. Set APP_ADMIN_USERNAME (not root) and APP_ADMIN_PASSWORD on the server.</p>}
          </div>
        </section>
      </main>
    );
  }

  if (role === "viewer" && (pathname === "/settings" || pathname.startsWith("/settings/") || pathname === "/new-job" || viewerWeeklyFeaturePending || viewerWeeklyFeatureDenied)) {
    return <div className="flex min-h-screen items-center justify-center bg-[var(--page-bg)] text-sm text-[var(--text-muted)]">Opening viewer dashboard…</div>;
  }

  return (
    <AppRoleContext.Provider value={role}>
    <RefreshScheduleContext.Provider value={refreshContextValue}>
    <div className="flex min-h-screen bg-[var(--page-bg)]">
      <aside
        className={`sticky top-0 flex h-screen shrink-0 flex-col bg-[var(--sidebar-bg)] text-[var(--sidebar-text)] transition-[width] duration-200 ${
          sidebarCollapsed ? "w-16" : "w-64"
        }`}
      >
        <div className={`flex items-center gap-2 py-5 text-white ${sidebarCollapsed ? "justify-center px-2" : "px-5"}`}>
          <Boxes className="h-6 w-6 shrink-0 text-sky-400" />
          {!sidebarCollapsed && <span className="truncate text-lg font-semibold tracking-tight">NGA Execution Tracker</span>}
        </div>
        <nav className={`mt-2 flex-1 space-y-1 ${sidebarCollapsed ? "px-2" : "px-3"}`}>
          {NAV.filter((item) => {
            if (role === "admin") return true;
            if (item.visibilityKey === "weeklyReport") {
              return menuVisibility.weeklyReport || menuVisibility.weeklyReportUpdate || menuVisibility.weeklyReportEmail;
            }
            return !item.visibilityKey || menuVisibility[item.visibilityKey];
          }).map(({ href, label, icon: Icon }) => {
            if (href === "/") {
              const active = pathname === "/" || pathname.startsWith("/execution/");
              return (
                <div key={href}>
                  <button
                    type="button"
                    onClick={() => {
                      if (sidebarCollapsed) {
                        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, "0");
                        setSidebarCollapsed(false);
                      }
                      setExecutionReportExpanded((expanded) => !expanded);
                    }}
                    title={sidebarCollapsed ? label : undefined}
                    aria-label={label}
                    aria-expanded={executionReportExpanded}
                    aria-controls="execution-report-submenu"
                    className={`flex w-full items-center gap-3 rounded-lg py-2.5 text-left text-sm font-medium transition ${sidebarCollapsed ? "justify-center px-2" : "px-3"} ${active ? "bg-[var(--accent)] text-[var(--accent-text)] shadow-sm" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {!sidebarCollapsed && <><span className="min-w-0 flex-1 truncate">{label}</span>{executionReportExpanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}</>}
                  </button>
                  {executionReportExpanded && !sidebarCollapsed && (
                    <div id="execution-report-submenu" className="ml-4 mt-1 space-y-1 border-l border-white/15 pl-2">
                      {[
                        { id: "b0", href: "/", label: "DMR AP1 PV B0 Execution" },
                        { id: "b2", href: "/execution/b2", label: "DMR AP1 PV B2 Execution" },
                        ...customExecutionTabs.filter((tab) => tab.enabled).map((tab) => ({ id: tab.id, href: `/execution/custom/${tab.id}`, label: tab.name })),
                      ].sort((left, right) => {
                        const leftIndex = executionMenuOrder.indexOf(left.id);
                        const rightIndex = executionMenuOrder.indexOf(right.id);
                        return (leftIndex < 0 ? Number.MAX_SAFE_INTEGER : leftIndex) - (rightIndex < 0 ? Number.MAX_SAFE_INTEGER : rightIndex);
                      }).map(({ id, href, label }) => <Link key={id} href={href} className={`flex items-center gap-2 rounded-md px-3 py-2 text-xs transition ${pathname === href ? "bg-white/10 text-white" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}>
                        <Server className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{label}</span>
                      </Link>)}
                    </div>
                  )}
                </div>
              );
            }
            if (href === "/weekly-report") {
              const active = pathname === href || pathname.startsWith("/weekly-report/") || pathname === "/update-weekly-report";
              return (
                <div key={href}>
                  <button
                    type="button"
                    onClick={() => {
                      if (sidebarCollapsed) {
                        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, "0");
                        setSidebarCollapsed(false);
                      }
                      setWeeklyReportExpanded((expanded) => !expanded);
                    }}
                    title={sidebarCollapsed ? label : undefined}
                    aria-label={label}
                    aria-expanded={weeklyReportExpanded}
                    aria-controls="weekly-report-submenu"
                    className={`flex w-full items-center gap-3 rounded-lg py-2.5 text-left text-sm font-medium transition ${sidebarCollapsed ? "justify-center px-2" : "px-3"} ${active ? "bg-[var(--accent)] text-[var(--accent-text)] shadow-sm" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {!sidebarCollapsed && <><span className="min-w-0 flex-1 truncate">{label}</span>{weeklyReportExpanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}</>}
                  </button>
                  {weeklyReportExpanded && !sidebarCollapsed && (
                    <div id="weekly-report-submenu" className="ml-4 mt-1 space-y-1 border-l border-white/15 pl-2">
                      {(role === "admin" || menuVisibility.weeklyReport) && <Link href="/weekly-report" className={`flex items-center gap-2 rounded-md px-3 py-2 text-xs transition ${pathname === "/weekly-report" ? "bg-white/10 text-white" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}>
                        <CalendarDays className="h-3.5 w-3.5 shrink-0" /><span>Daily/Weekly Report</span>
                      </Link>}
                      {(role === "admin" || menuVisibility.weeklyReportUpdate) && <Link href="/update-weekly-report" className={`flex items-center gap-2 rounded-md px-3 py-2 text-xs transition ${pathname === "/update-weekly-report" ? "bg-white/10 text-white" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}>
                        <FilePenLine className="h-3.5 w-3.5 shrink-0" /><span>Update Weekly Report</span>
                      </Link>}
                      {(role === "admin" || menuVisibility.weeklyReportEmail) && <Link href="/weekly-report/send-email" className={`flex items-center gap-2 rounded-md px-3 py-2 text-xs transition ${pathname === "/weekly-report/send-email" ? "bg-white/10 text-white" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}>
                        <Send className="h-3.5 w-3.5 shrink-0" /><span>Send Report Over Email</span>
                      </Link>}
                      {role === "admin" && <Link href="/weekly-report/test-email-design" className={`flex items-center gap-2 rounded-md px-3 py-2 text-xs transition ${pathname === "/weekly-report/test-email-design" ? "bg-white/10 text-white" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}>
                        <Send className="h-3.5 w-3.5 shrink-0" /><span>Test Email Design (Temporary)</span>
                      </Link>}
                    </div>
                  )}
                </div>
              );
            }
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                title={sidebarCollapsed ? label : undefined}
                aria-label={label}
                className={`flex items-center gap-3 rounded-lg py-2.5 text-sm font-medium transition ${
                  sidebarCollapsed ? "justify-center px-2" : "px-3"
                } ${
                  active ? "bg-[var(--accent)] text-[var(--accent-text)] shadow-sm" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate">{label}</span>}
              </Link>
            );
          })}
          {(role === "admin" || menuVisibility.executionTime || menuVisibility.executionData) && <div>
            <div aria-hidden="true" className="my-3 border-t border-white/15" />
            <button
              type="button"
              onClick={() => {
                if (sidebarCollapsed) {
                  window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, "0");
                  setSidebarCollapsed(false);
                  setToolsExpanded(true);
                  return;
                }
                setToolsExpanded((expanded) => !expanded);
              }}
              title={sidebarCollapsed ? "Tools" : undefined}
              aria-label="Tools"
              aria-expanded={toolsExpanded && !sidebarCollapsed}
              aria-controls="tools-submenu"
              className={`flex w-full items-center gap-3 rounded-lg py-2.5 text-left text-sm font-medium transition ${sidebarCollapsed ? "justify-center px-2" : "px-3"} ${["/execution-time", "/execution-data", "/settings/ngai-identity-test"].includes(pathname) ? "bg-[var(--accent)] text-[var(--accent-text)] shadow-sm" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}
            >
              <Wrench className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <><span className="min-w-0 flex-1 truncate">Tools</span>{toolsExpanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}</>}
            </button>
            {toolsExpanded && !sidebarCollapsed && <div id="tools-submenu" className="ml-4 mt-1 space-y-1 border-l border-white/15 pl-2">
              {(role === "admin" || menuVisibility.executionTime) && <Link href="/execution-time" className={`flex items-center gap-2 rounded-md px-3 py-2 text-xs transition ${pathname === "/execution-time" ? "bg-white/10 text-white" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}>
                <Timer className="h-3.5 w-3.5 shrink-0" /><span>Check Execution Time</span>
              </Link>}
              {(role === "admin" || menuVisibility.executionData) && <Link href="/execution-data" className={`flex items-center gap-2 rounded-md px-3 py-2 text-xs transition ${pathname === "/execution-data" ? "bg-white/10 text-white" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}>
                <Boxes className="h-3.5 w-3.5 shrink-0" /><span>Check Execution Data</span>
              </Link>}
              {role === "admin" && menuVisibility.ngaiIdentityTest && <Link href="/settings/ngai-identity-test" className={`flex items-center gap-2 rounded-md px-3 py-2 text-xs transition ${pathname === "/settings/ngai-identity-test" ? "bg-white/10 text-white" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}>
                <Server className="h-3.5 w-3.5 shrink-0" /><span>NGA Identity Test</span>
              </Link>}
            </div>}
          </div>}
          {role === "admin" && <Link href="/settings" title={sidebarCollapsed ? "Settings" : undefined} aria-label="Settings" className={`flex items-center gap-3 rounded-lg py-2.5 text-sm font-medium transition ${sidebarCollapsed ? "justify-center px-2" : "px-3"} ${pathname === "/settings" ? "bg-[var(--accent)] text-[var(--accent-text)] shadow-sm" : "text-[var(--sidebar-text)] hover:bg-white/10 hover:text-white"}`}>
            <SettingsIcon className="h-4 w-4 shrink-0" />
            {!sidebarCollapsed && <span className="truncate">Settings</span>}
          </Link>}
        </nav>
        {!sidebarCollapsed && (
          <div className="border-t border-white/10 px-5 py-4 text-xs opacity-70">
            {role === "admin" ? "Administrator" : "Read-only viewer"}
          </div>
        )}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-w-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={toggleSidebar}
              title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!sidebarCollapsed}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-alt)]"
            >
              {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
            <div className="hidden text-sm font-medium text-[var(--text-muted)] sm:block">NGA Execution &amp; Report</div>
            {role && sessionExpiresAt != null && (
              <span className="hidden whitespace-nowrap rounded-md bg-[var(--surface-alt)] px-2.5 py-1 text-xs tabular-nums text-[var(--text-muted)] lg:inline-flex">
                Session expires in {Math.floor(Math.max(0, sessionExpiresAt - sessionNow) / 3_600_000)}h{" "}
                {String(Math.floor((Math.max(0, sessionExpiresAt - sessionNow) % 3_600_000) / 60_000)).padStart(2, "0")}m{" "}
                {String(Math.floor((Math.max(0, sessionExpiresAt - sessionNow) % 60_000) / 1000)).padStart(2, "0")}s
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-sm text-[var(--text-muted)] sm:gap-4">
            {now && (
              <span className="hidden lg:inline">
                {now.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}
                {" · "}
                {now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
              </span>
            )}
            <span className="hidden xl:inline-flex"><RefreshCountdown /></span>
            <span className="hidden font-semibold text-[var(--text)] md:inline">intel</span>
            <span className="hidden text-xs md:inline">{username}</span>
            <button type="button" onClick={() => void signOut()} title="Sign out" aria-label="Sign out" className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[var(--surface-alt)]">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>
        <main className="min-w-0 flex-1 px-3 py-5 sm:px-6 sm:py-6">{children}</main>
      </div>
    </div>
    </RefreshScheduleContext.Provider>
    </AppRoleContext.Provider>
  );
}
