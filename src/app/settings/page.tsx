"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Download, Info, Plus, SunMoon, Trash2, Upload } from "lucide-react";
import { DATA_PROVIDERS, DATA_PROVIDER_KEY, NGAI_PROXY_KEY, NGAI_VPN_KEY, type DataProvider } from "@/lib/provider";
import { DATA_BACKUP_CATEGORIES, DATA_BACKUP_CATEGORY_KEYS, type DataBackupCategory } from "@/lib/data-backup-types";
import type { ConfigCoverageMapping } from "@/lib/config-coverage-settings";
import type { CustomExecutionTab } from "@/lib/execution-tabs";
import { hasP1TargetSuite } from "@/lib/p1-tagged";
import { THEMES, THEME_KEY, isThemeId, type ThemeId } from "@/lib/theme";
import WeeklyReportMailPanel from "@/components/WeeklyReportMailPanel";
import { DEFAULT_WEEKLY_REPORT_SECTIONS, type WeeklyReportSectionSettings } from "@/lib/weekly-report-visibility";

const THEME_OPTIONS = Object.entries(THEMES) as [ThemeId, (typeof THEMES)[ThemeId]][];
const ALL_BACKUP_CATEGORIES = [...DATA_BACKUP_CATEGORY_KEYS];
const WEEKLY_REPORT_SECTION_OPTIONS: [keyof WeeklyReportSectionSettings, string][] = [
  ["cpuAllocation", "DMR System Allocation Across Teams"],
  ["hsdFailureSummary", "HSDs with 5 or More Failed Runs"],
  ["domainWise", "Domain-wise data"],
  ["overallFailureBreakdown", "Overall Validation group-wise failure breakdown"],
  ["openHsdesIssues", "Open HSDES Issues by Domain"],
];

type NgaiTokenStatus = {
  encryptionConfigured: boolean;
  tokenConfigured: boolean;
  source: "settings" | "environment" | "none";
};

type NgaiAuthStatus = {
  mode: "pat" | "entra";
  tenantId: string;
  clientId: string;
  clientSecretConfigured: boolean;
  patConfigured: boolean;
};

type GraphMailForm = {
  enabled: boolean;
  tenantId: string;
  clientId: string;
  senderEmail: string;
  recipientEmail: string;
  sendAt: string;
  timeZone: string;
  clientSecretConfigured: boolean;
  lastSentAt: string | null;
  lastError: string | null;
};

type DashboardSettings = {
  showManualAborts: boolean;
  p1TableCycleId: string | null;
  poolSystems: boolean;
  weeklyReport: boolean;
  weeklyReportUpdate: boolean;
  weeklyReportEmail: boolean;
  weeklyReportSections: WeeklyReportSectionSettings;
  autoDailyReportByCycle: Record<string, boolean>;
  dailyReportSkippedThroughByCycle: Record<string, string>;
  weeklyReportMode: "dateRange" | "workWeek";
  executionTime: boolean;
  executionData: boolean;
  ngaiIdentityTest: boolean;
  ngaiTestRunData: boolean;
};

type LoginAuditEntry = {
  username: string;
  role: "admin" | "viewer";
  loggedInAt: string;
  ipAddress: string;
  systemName: string;
  userAgent: string;
};

type AdminUserSummary = { username: string; createdAt: string };
type CustomExecutionTabEdit = { name: string; suiteNames: string };

export default function SettingsPage() {
  const [provider, setProvider] = useState<DataProvider>("ngai");
  const [saved, setSaved] = useState(false);
  const [vpnConnected, setVpnConnected] = useState(true);
  const [proxyUrl, setProxyUrl] = useState("");
  const [networkSaved, setNetworkSaved] = useState(false);
  const [theme, setTheme] = useState<ThemeId>("professional");
  const [themeSaved, setThemeSaved] = useState(false);
  const [themeError, setThemeError] = useState("");
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const themePickerRef = useRef<HTMLDivElement>(null);
  const [ngaiToken, setNgaiToken] = useState("");
  const [ngaiTokenStatus, setNgaiTokenStatus] = useState<NgaiTokenStatus | null>(null);
  const [ngaiTokenMessage, setNgaiTokenMessage] = useState("");
  const [ngaiTokenError, setNgaiTokenError] = useState("");
  const [ngaiTokenBusy, setNgaiTokenBusy] = useState(false);
  const [ngaiAuthStatus, setNgaiAuthStatus] = useState<NgaiAuthStatus | null>(null);
  const [ngaiAuthMode, setNgaiAuthMode] = useState<"pat" | "entra">("pat");
  const [ngaiTenantId, setNgaiTenantId] = useState("");
  const [ngaiClientId, setNgaiClientId] = useState("");
  const [ngaiClientSecret, setNgaiClientSecret] = useState("");
  const [ngaiAuthBusy, setNgaiAuthBusy] = useState(false);
  const [ngaiAuthMessage, setNgaiAuthMessage] = useState("");
  const [ngaiAuthError, setNgaiAuthError] = useState("");
  const [refreshInterval, setRefreshInterval] = useState("60");
  const [refreshIntervalByCycle, setRefreshIntervalByCycle] = useState<Record<string, string>>({});
  const [autoRefreshByCycle, setAutoRefreshByCycle] = useState<Record<string, boolean>>({});
  const [pauseOvernight, setPauseOvernight] = useState(true);
  const [refreshClock, setRefreshClock] = useState(Date.now());
  const [refreshSaved, setRefreshSaved] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const [poolNames, setPoolNames] = useState("");
  const [poolSettingsLoading, setPoolSettingsLoading] = useState(true);
  const [poolSettingsBusy, setPoolSettingsBusy] = useState(false);
  const [poolSettingsSaved, setPoolSettingsSaved] = useState(false);
  const [poolSettingsError, setPoolSettingsError] = useState("");
  const [coverageMappings, setCoverageMappings] = useState<ConfigCoverageMapping[]>([]);
  const [coverageMappingsLoading, setCoverageMappingsLoading] = useState(true);
  const [coverageMappingsBusy, setCoverageMappingsBusy] = useState(false);
  const [coverageMappingsSaved, setCoverageMappingsSaved] = useState(false);
  const [coverageMappingsError, setCoverageMappingsError] = useState("");
  const [dashboardSettings, setDashboardSettings] = useState<DashboardSettings>({
    showManualAborts: false,
    p1TableCycleId: null,
    poolSystems: false,
    weeklyReport: false,
    weeklyReportUpdate: false,
    weeklyReportEmail: false,
    weeklyReportSections: DEFAULT_WEEKLY_REPORT_SECTIONS,
    autoDailyReportByCycle: {},
    dailyReportSkippedThroughByCycle: {},
    weeklyReportMode: "dateRange",
    executionTime: false,
    executionData: false,
    ngaiIdentityTest: true,
    ngaiTestRunData: false,
  });
  const [dashboardSettingsSaved, setDashboardSettingsSaved] = useState(false);
  const [dashboardSettingsError, setDashboardSettingsError] = useState("");
  const [loginAudit, setLoginAudit] = useState<LoginAuditEntry[]>([]);
  const [loginAuditError, setLoginAuditError] = useState("");
  const [adminUsers, setAdminUsers] = useState<AdminUserSummary[]>([]);
  const [newAdminUsername, setNewAdminUsername] = useState("");
  const [newAdminPassword, setNewAdminPassword] = useState("");
  const [adminUsersBusy, setAdminUsersBusy] = useState(false);
  const [adminUsersMessage, setAdminUsersMessage] = useState("");
  const [adminUsersError, setAdminUsersError] = useState("");
  const [graphMail, setGraphMail] = useState<GraphMailForm>({
    enabled: false,
    tenantId: "",
    clientId: "",
    senderEmail: "",
    recipientEmail: "",
    sendAt: "09:00",
    timeZone: "UTC",
    clientSecretConfigured: false,
    lastSentAt: null,
    lastError: null,
  });
  const [clientSecret, setClientSecret] = useState("");
  const [mailBusy, setMailBusy] = useState(false);
  const [mailMessage, setMailMessage] = useState("");
  const [mailError, setMailError] = useState("");
  const [backupCategories, setBackupCategories] = useState<DataBackupCategory[]>(ALL_BACKUP_CATEGORIES);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMessage, setBackupMessage] = useState("");
  const [backupError, setBackupError] = useState("");
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreAvailableCategories, setRestoreAvailableCategories] = useState<DataBackupCategory[]>([]);
  const [restoreCategories, setRestoreCategories] = useState<DataBackupCategory[]>([]);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreMessage, setRestoreMessage] = useState("");
  const [restoreError, setRestoreError] = useState("");
  const [customExecutionTabs, setCustomExecutionTabs] = useState<CustomExecutionTab[]>([]);
  const [customTabEdits, setCustomTabEdits] = useState<Record<string, CustomExecutionTabEdit>>({});
  const [customTabName, setCustomTabName] = useState("");
  const [customTabSuites, setCustomTabSuites] = useState("");
  const [customTabsLoading, setCustomTabsLoading] = useState(true);
  const [customTabsBusy, setCustomTabsBusy] = useState(false);
  const [customTabsError, setCustomTabsError] = useState("");
  const [customTabsMessage, setCustomTabsMessage] = useState("");
  const [executionMenuOrder, setExecutionMenuOrder] = useState<string[]>(["b0", "b2"]);
  const [menuOrderBusy, setMenuOrderBusy] = useState(false);
  const [menuOrderSaved, setMenuOrderSaved] = useState(false);
  const [menuOrderError, setMenuOrderError] = useState("");

  useEffect(() => {
    const timer = window.setInterval(() => setRefreshClock(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/execution-tabs", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as { tabs?: CustomExecutionTab[]; order?: string[]; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load custom execution tabs.");
        if (!cancelled) {
          setCustomExecutionTabs(data.tabs ?? []);
          setCustomTabEdits(Object.fromEntries((data.tabs ?? []).map((tab) => [tab.id, { name: tab.name, suiteNames: tab.suiteNames.join("\n") }])));
          setExecutionMenuOrder(data.order ?? ["b0", "b2", ...(data.tabs ?? []).map((tab) => tab.id)]);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setCustomTabsError(error instanceof Error ? error.message : "Could not load custom execution tabs.");
      })
      .finally(() => { if (!cancelled) setCustomTabsLoading(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!themePickerOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !themePickerRef.current?.contains(event.target)) {
        setThemePickerOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setThemePickerOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [themePickerOpen]);

  useEffect(() => {
    const stored = window.localStorage.getItem(DATA_PROVIDER_KEY);
    if (stored === "sso" || stored === "ngai") setProvider(stored);
    const storedVpn = window.localStorage.getItem(NGAI_VPN_KEY);
    if (storedVpn === "true" || storedVpn === "false") setVpnConnected(storedVpn === "true");
    setProxyUrl(window.localStorage.getItem(NGAI_PROXY_KEY) ?? "");
    const storedTheme = window.localStorage.getItem(THEME_KEY);
    if (isThemeId(storedTheme)) setTheme(storedTheme);
    void fetch("/api/settings/theme", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as { theme?: ThemeId | null; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load shared theme.");
        const sharedTheme = data.theme;
        if (typeof sharedTheme === "string" && isThemeId(sharedTheme)) setTheme(sharedTheme);
      })
      .catch((error: unknown) => setThemeError(error instanceof Error ? error.message : "Could not load shared theme."));
    void fetch("/api/settings/ngai-token", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as NgaiTokenStatus & { error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load NGAi token status.");
        setNgaiTokenStatus(data);
      })
      .catch((error: unknown) => {
        setNgaiTokenError(error instanceof Error ? error.message : "Could not load NGAi token status.");
      });
    void fetch("/api/settings/ngai-auth", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as NgaiAuthStatus & { error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load NGA authentication settings.");
        setNgaiAuthStatus(data);
        setNgaiAuthMode(data.mode);
        setNgaiTenantId(data.tenantId);
        setNgaiClientId(data.clientId);
      })
      .catch((error: unknown) => setNgaiAuthError(error instanceof Error ? error.message : "Could not load NGA authentication settings."));
    void fetch("/api/settings/refresh", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as { intervalSeconds?: number; intervalByCycle?: Record<string, number>; autoRefreshByCycle?: Record<string, boolean>; pauseOvernight?: boolean; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load refresh settings.");
        setRefreshInterval(String(data.intervalSeconds ?? 60));
        setRefreshIntervalByCycle(Object.fromEntries(Object.entries(data.intervalByCycle ?? {}).map(([id, value]) => [id, String(value)])));
        setAutoRefreshByCycle(data.autoRefreshByCycle ?? {});
        setPauseOvernight(data.pauseOvernight ?? true);
      })
      .catch((error: unknown) => setRefreshError(error instanceof Error ? error.message : "Could not load refresh settings."));
    void fetch("/api/settings/pool-systems", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as { poolNames?: string[]; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load pool system settings.");
        setPoolNames((data.poolNames ?? []).join("\n"));
      })
      .catch((error: unknown) => setPoolSettingsError(error instanceof Error ? error.message : "Could not load pool system settings."))
      .finally(() => setPoolSettingsLoading(false));
    void fetch("/api/settings/config-coverage", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as { mappings?: ConfigCoverageMapping[]; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load config coverage mappings.");
        setCoverageMappings(data.mappings ?? []);
      })
      .catch((error: unknown) => setCoverageMappingsError(error instanceof Error ? error.message : "Could not load config coverage mappings."))
      .finally(() => setCoverageMappingsLoading(false));
    void fetch("/api/settings/dashboard", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as DashboardSettings & { error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load dashboard settings.");
        setDashboardSettings({
          showManualAborts: data.showManualAborts === true,
          p1TableCycleId: data.p1TableCycleId ?? null,
          poolSystems: data.poolSystems,
          weeklyReport: data.weeklyReport === true,
          weeklyReportUpdate: data.weeklyReportUpdate === true,
          weeklyReportEmail: data.weeklyReportEmail === true,
          weeklyReportSections: data.weeklyReportSections ?? DEFAULT_WEEKLY_REPORT_SECTIONS,
          autoDailyReportByCycle: data.autoDailyReportByCycle ?? {},
          dailyReportSkippedThroughByCycle: data.dailyReportSkippedThroughByCycle ?? {},
          weeklyReportMode: data.weeklyReportMode === "workWeek" ? "workWeek" : "dateRange",
          executionTime: data.executionTime,
          executionData: data.executionData ?? data.executionTime,
          ngaiIdentityTest: data.ngaiIdentityTest !== false,
          ngaiTestRunData: data.ngaiTestRunData,
        });
      })
      .catch((error: unknown) => setDashboardSettingsError(error instanceof Error ? error.message : "Could not load dashboard settings."));
    void fetch("/api/settings/login-audit", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as { entries?: LoginAuditEntry[]; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load login audit.");
        setLoginAudit(data.entries ?? []);
      })
      .catch((error: unknown) => setLoginAuditError(error instanceof Error ? error.message : "Could not load login audit."));
    void fetch("/api/settings/admin-users", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as { admins?: AdminUserSummary[]; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load admin users.");
        setAdminUsers(data.admins ?? []);
      })
      .catch((error: unknown) => setAdminUsersError(error instanceof Error ? error.message : "Could not load admin users."));
    void fetch("/api/settings/mail", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as Partial<GraphMailForm> & { error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load Graph mail settings.");
        setGraphMail((current) => ({
          ...current,
          ...data,
          timeZone: data.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || current.timeZone,
        }));
      })
      .catch((error: unknown) => setMailError(error instanceof Error ? error.message : "Could not load Graph mail settings."));
  }, []);

  const save = (value: DataProvider) => {
    setProvider(value);
    window.localStorage.setItem(DATA_PROVIDER_KEY, value);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  };

  const saveNetwork = () => {
    window.localStorage.setItem(NGAI_VPN_KEY, String(vpnConnected));
    window.localStorage.setItem(NGAI_PROXY_KEY, proxyUrl.trim());
    setNetworkSaved(true);
    window.setTimeout(() => setNetworkSaved(false), 1800);
  };

  const saveNgaiToken = async () => {
    setNgaiTokenBusy(true);
    setNgaiTokenError("");
    setNgaiTokenMessage("");
    try {
      const response = await fetch("/api/settings/ngai-token", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: ngaiToken }),
      });
      const data = (await response.json()) as NgaiTokenStatus & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save NGAi token.");
      setNgaiTokenStatus(data);
      setNgaiToken("");
      setNgaiTokenMessage("Encrypted NGAi token saved.");
    } catch (error) {
      setNgaiTokenError(error instanceof Error ? error.message : "Could not save NGAi token.");
    } finally {
      setNgaiTokenBusy(false);
    }
  };

  const removeNgaiToken = async () => {
    setNgaiTokenBusy(true);
    setNgaiTokenError("");
    setNgaiTokenMessage("");
    try {
      const response = await fetch("/api/settings/ngai-token", { method: "DELETE" });
      const data = (await response.json()) as NgaiTokenStatus & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not remove saved NGAi token.");
      setNgaiTokenStatus(data);
      setNgaiTokenMessage("Saved NGAi token removed.");
    } catch (error) {
      setNgaiTokenError(error instanceof Error ? error.message : "Could not remove saved NGAi token.");
    } finally {
      setNgaiTokenBusy(false);
    }
  };

  const saveNgaiAuth = async () => {
    setNgaiAuthError("");
    setNgaiAuthMessage("");
    const label = ngaiAuthMode === "entra" ? "Entra application identity" : "personal access token";
    const insecureSecret = ngaiAuthMode === "entra" && ngaiClientSecret && window.location.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
    const warning = insecureSecret ? "\n\nWarning: HTTP sends the client secret over the network without encryption." : "";
    if (!window.confirm(`Use ${label} for all NGA requests, including scheduled refreshes?${warning}`)) return;
    setNgaiAuthBusy(true);
    try {
      const request = fetch("/api/settings/ngai-auth", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: ngaiAuthMode, ...(ngaiAuthMode === "entra" ? { tenantId: ngaiTenantId, clientId: ngaiClientId, clientSecret: ngaiClientSecret } : {}) }),
      });
      setNgaiClientSecret("");
      const response = await request;
      const data = (await response.json()) as NgaiAuthStatus & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save NGA authentication settings.");
      setNgaiAuthStatus(data);
      setNgaiAuthMode(data.mode);
      setNgaiTenantId(data.tenantId);
      setNgaiClientId(data.clientId);
      setNgaiAuthMessage(`Active authentication: ${data.mode === "entra" ? "Entra application identity" : "personal access token"}.`);
    } catch (error) {
      setNgaiAuthError(error instanceof Error ? error.message : "Could not save NGA authentication settings.");
    } finally {
      setNgaiAuthBusy(false);
    }
  };

  const saveRefreshSettings = async () => {
    setRefreshError("");
    setRefreshSaved(false);
    const intervalSeconds = Number(refreshInterval);
    if (!Number.isInteger(intervalSeconds) || (intervalSeconds !== 0 && (intervalSeconds < 15 || intervalSeconds > 86_400))) {
      setRefreshError("Enter 0 to pause all refreshes, or a whole number from 15 to 86400 seconds.");
      return;
    }
    const cycles = [
      { id: "b0", name: "DMR AP1 PV B0 Execution" },
      { id: "b2", name: "DMR AP1 PV B2 Execution" },
      ...customExecutionTabs.map((tab) => ({ id: tab.id, name: tab.name })),
    ];
    const intervalByCycle: Record<string, number> = {};
    for (const cycle of cycles) {
      const cycleInterval = Number(refreshIntervalByCycle[cycle.id] ?? refreshInterval);
      if (!Number.isInteger(cycleInterval) || (cycleInterval !== 0 && (cycleInterval < 15 || cycleInterval > 86_400))) {
        setRefreshError(`${cycle.name}: enter 0, or a whole number from 15 to 86400 seconds.`);
        return;
      }
      intervalByCycle[cycle.id] = cycleInterval;
    }
    try {
      const response = await fetch("/api/settings/refresh", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intervalSeconds, intervalByCycle, autoRefreshByCycle, pauseOvernight }),
      });
      const data = (await response.json()) as { error?: string; intervalByCycle?: Record<string, number>; autoRefreshByCycle?: Record<string, boolean> };
      if (!response.ok) throw new Error(data.error || "Could not save refresh settings.");
      setRefreshIntervalByCycle(Object.fromEntries(Object.entries(data.intervalByCycle ?? intervalByCycle).map(([id, value]) => [id, String(value)])));
      setAutoRefreshByCycle(data.autoRefreshByCycle ?? autoRefreshByCycle);
      setRefreshSaved(true);
      window.setTimeout(() => setRefreshSaved(false), 2500);
    } catch (error) {
      setRefreshError(error instanceof Error ? error.message : "Could not save refresh settings.");
    }
  };

  const downloadDataBackup = async () => {
    setBackupError("");
    setBackupMessage("");
    if (!backupCategories.length) {
      setBackupError("Select at least one category to back up.");
      return;
    }
    setBackupBusy(true);
    try {
      const response = await fetch("/api/settings/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categories: backupCategories }),
      });
      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        throw new Error(data.error || "Could not create the backup.");
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition");
      const filename = /filename="([^"]+)"/.exec(disposition ?? "")?.[1] ?? "nga-execution-backup.json";
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(objectUrl);
      setBackupMessage("Backup downloaded.");
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : "Could not create the backup.");
    } finally {
      setBackupBusy(false);
    }
  };

  const inspectRestoreFile = async (file: File | null) => {
    setRestoreFile(file);
    setRestoreAvailableCategories([]);
    setRestoreCategories([]);
    setRestoreMessage("");
    setRestoreError("");
    if (!file) return;
    try {
      const manifest = JSON.parse(await file.text()) as { format?: unknown; version?: unknown; categories?: unknown };
      if (manifest.format !== "nga-execution-tracker-backup" || manifest.version !== 1 || !Array.isArray(manifest.categories)) {
        throw new Error("This is not a supported NGA Execution Tracker backup.");
      }
      const includedCategories = manifest.categories.filter((category): category is string => typeof category === "string");
      const available = DATA_BACKUP_CATEGORY_KEYS.filter((category) => includedCategories.includes(category));
      if (!available.length) throw new Error("The backup does not contain any supported categories.");
      setRestoreAvailableCategories(available);
      setRestoreCategories(available);
      setRestoreMessage(`${available.length} backup categories found.`);
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : "Could not read the backup file.");
    }
  };

  const restoreDataBackup = async () => {
    setRestoreError("");
    setRestoreMessage("");
    if (!restoreFile || !restoreCategories.length) {
      setRestoreError("Choose a backup file and at least one category to restore.");
      return;
    }
    const categoryNames = restoreCategories.map((category) => DATA_BACKUP_CATEGORIES[category]).join(", ");
    if (!window.confirm(`Restore will replace current data in these categories: ${categoryNames}. Continue?`)) return;

    setRestoreBusy(true);
    try {
      const form = new FormData();
      form.append("backup", restoreFile);
      form.append("categories", JSON.stringify(restoreCategories));
      const response = await fetch("/api/settings/backup/restore", { method: "POST", body: form });
      const data = (await response.json()) as { error?: string; message?: string };
      if (!response.ok) throw new Error(data.error || "Could not restore the backup.");
      setRestoreMessage(data.message || "Backup restored. Reloading settings…");
      window.setTimeout(() => window.location.reload(), 900);
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : "Could not restore the backup.");
    } finally {
      setRestoreBusy(false);
    }
  };

  const savePoolSettings = async () => {
    setPoolSettingsBusy(true);
    setPoolSettingsSaved(false);
    setPoolSettingsError("");
    try {
      const response = await fetch("/api/settings/pool-systems", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ poolNames: poolNames.split(/[,\r\n]+/).map((name) => name.trim()).filter(Boolean) }),
      });
      const data = (await response.json()) as { poolNames?: string[]; error?: string };
      if (!response.ok || !data.poolNames) throw new Error(data.error || "Could not save pool system settings.");
      setPoolNames(data.poolNames.join("\n"));
      setPoolSettingsSaved(true);
    } catch (error) {
      setPoolSettingsError(error instanceof Error ? error.message : "Could not save pool system settings.");
    } finally {
      setPoolSettingsBusy(false);
    }
  };

  const createCustomExecutionTab = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCustomTabsBusy(true);
    setCustomTabsError("");
    setCustomTabsMessage("");
    try {
      const response = await fetch("/api/execution-tabs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: customTabName, suiteNames: customTabSuites }),
      });
      const data = (await response.json()) as { tab?: CustomExecutionTab; order?: string[]; error?: string };
      if (!response.ok || !data.tab) throw new Error(data.error || "Could not create execution tab.");
      setCustomExecutionTabs((current) => [...current, data.tab!]);
      setCustomTabEdits((current) => ({ ...current, [data.tab!.id]: { name: data.tab!.name, suiteNames: data.tab!.suiteNames.join("\n") } }));
      if (data.order) setExecutionMenuOrder(data.order);
      setCustomTabName("");
      setCustomTabSuites("");
      setCustomTabsMessage(`Created ${data.tab.name}.`);
      window.dispatchEvent(new Event("nga-execution-tabs-changed"));
    } catch (error) {
      setCustomTabsError(error instanceof Error ? error.message : "Could not create execution tab.");
    } finally {
      setCustomTabsBusy(false);
    }
  };

  const updateCustomExecutionTab = async (tab: CustomExecutionTab, updates: Partial<CustomExecutionTabEdit> & { enabled?: boolean }) => {
    setCustomTabsBusy(true);
    setCustomTabsError("");
    setCustomTabsMessage("");
    try {
      const response = await fetch("/api/execution-tabs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: tab.id,
          ...(updates.name !== undefined ? { name: updates.name } : {}),
          ...(updates.suiteNames !== undefined ? { suiteNames: updates.suiteNames } : {}),
          ...(updates.enabled !== undefined ? { enabled: updates.enabled } : {}),
        }),
      });
      const data = (await response.json()) as { tab?: CustomExecutionTab; error?: string };
      if (!response.ok || !data.tab) throw new Error(data.error || "Could not update execution tab.");
      setCustomExecutionTabs((current) => current.map((item) => item.id === tab.id ? data.tab! : item));
      setCustomTabEdits((current) => ({
        ...current,
        [tab.id]: { name: data.tab!.name, suiteNames: data.tab!.suiteNames.join("\n") },
      }));
      setCustomTabsMessage(updates.enabled === undefined ? `Updated ${data.tab.name}.` : `${data.tab.name} ${data.tab.enabled ? "enabled" : "disabled"}.`);
      window.dispatchEvent(new Event("nga-execution-tabs-changed"));
    } catch (error) {
      setCustomTabsError(error instanceof Error ? error.message : "Could not update execution tab.");
    } finally {
      setCustomTabsBusy(false);
    }
  };

  const moveExecutionMenuItem = (id: string, direction: -1 | 1) => {
    setExecutionMenuOrder((current) => {
      const index = current.indexOf(id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setMenuOrderSaved(false);
  };

  const saveExecutionMenuOrderSetting = async () => {
    setMenuOrderBusy(true);
    setMenuOrderSaved(false);
    setMenuOrderError("");
    try {
      const response = await fetch("/api/execution-tabs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order: executionMenuOrder }),
      });
      const data = (await response.json()) as { order?: string[]; error?: string };
      if (!response.ok || !data.order) throw new Error(data.error || "Could not save submenu order.");
      setExecutionMenuOrder(data.order);
      setMenuOrderSaved(true);
      window.dispatchEvent(new Event("nga-execution-tabs-changed"));
    } catch (error) {
      setMenuOrderError(error instanceof Error ? error.message : "Could not save submenu order.");
    } finally {
      setMenuOrderBusy(false);
    }
  };

  const saveCoverageMappings = async () => {
    setCoverageMappingsBusy(true);
    setCoverageMappingsSaved(false);
    setCoverageMappingsError("");
    try {
      const response = await fetch("/api/settings/config-coverage", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mappings: coverageMappings }),
      });
      const data = (await response.json()) as { mappings?: ConfigCoverageMapping[]; error?: string };
      if (!response.ok || !data.mappings) throw new Error(data.error || "Could not save config coverage mappings.");
      setCoverageMappings(data.mappings);
      setCoverageMappingsSaved(true);
    } catch (error) {
      setCoverageMappingsError(error instanceof Error ? error.message : "Could not save config coverage mappings.");
    } finally {
      setCoverageMappingsBusy(false);
    }
  };

  const updateGraphMail = <Key extends keyof GraphMailForm>(key: Key, value: GraphMailForm[Key]) => {
    setGraphMail((current) => ({ ...current, [key]: value }));
  };

  const saveGraphMailSettings = async () => {
    setMailBusy(true);
    setMailError("");
    setMailMessage("");
    try {
      const response = await fetch("/api/settings/mail", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: graphMail.enabled,
          tenantId: graphMail.tenantId,
          clientId: graphMail.clientId,
          senderEmail: graphMail.senderEmail,
          recipientEmail: graphMail.recipientEmail,
          sendAt: graphMail.sendAt,
          timeZone: graphMail.timeZone,
          clientSecret,
        }),
      });
      const data = (await response.json()) as GraphMailForm & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save Graph mail settings.");
      setGraphMail(data);
      setClientSecret("");
      setMailMessage("Graph mail settings saved. Client secret is encrypted on this server.");
    } catch (error) {
      setMailError(error instanceof Error ? error.message : "Could not save Graph mail settings.");
    } finally {
      setMailBusy(false);
    }
  };

  const sendTestMail = async () => {
    setMailBusy(true);
    setMailError("");
    setMailMessage("");
    try {
      const response = await fetch("/api/settings/mail/test", { method: "POST" });
      const data = (await response.json()) as { error?: string; sentTo?: string; filename?: string };
      if (!response.ok) throw new Error(data.error || "Test email failed.");
      setMailMessage(`Test report sent to ${data.sentTo}. Attachment: ${data.filename}`);
    } catch (error) {
      setMailError(error instanceof Error ? error.message : "Test email failed.");
    } finally {
      setMailBusy(false);
    }
  };

  const saveTheme = async (value: ThemeId) => {
    setTheme(value);
    window.localStorage.setItem(THEME_KEY, value);
    document.documentElement.setAttribute("data-theme", value);
    setThemeError("");
    try {
      const response = await fetch("/api/settings/theme", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: value }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save shared theme.");
      setThemeSaved(true);
      window.setTimeout(() => setThemeSaved(false), 1800);
    } catch (error) {
      setThemeError(error instanceof Error ? error.message : "Could not save shared theme.");
    }
  };

  const saveDashboardSettings = async (next: DashboardSettings) => {
    setDashboardSettings(next);
    setDashboardSettingsError("");
    try {
      const response = await fetch("/api/settings/dashboard", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      const data = (await response.json()) as DashboardSettings & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save dashboard settings.");
      setDashboardSettings(data);
      setDashboardSettingsSaved(true);
      window.setTimeout(() => setDashboardSettingsSaved(false), 1800);
    } catch (error) {
      setDashboardSettingsError(error instanceof Error ? error.message : "Could not save dashboard settings.");
    }
  };

  const addAdmin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAdminUsersBusy(true);
    setAdminUsersError("");
    setAdminUsersMessage("");
    try {
      const response = await fetch("/api/settings/admin-users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: newAdminUsername, password: newAdminPassword }),
      });
      const data = (await response.json()) as { admin?: AdminUserSummary; error?: string };
      if (!response.ok || !data.admin) throw new Error(data.error || "Could not add admin.");
      setAdminUsers((current) => [...current, data.admin!].sort((a, b) => a.username.localeCompare(b.username)));
      setNewAdminUsername("");
      setNewAdminPassword("");
      setAdminUsersMessage(`Admin ${data.admin.username} added.`);
    } catch (error) {
      setAdminUsersError(error instanceof Error ? error.message : "Could not add admin.");
    } finally {
      setAdminUsersBusy(false);
    }
  };

  const executionMenuLabels = new Map<string, { name: string; detail?: string }>([
    ["b0", { name: "DMR AP1 PV B0 Execution", detail: "Built-in dashboard" }],
    ["b2", { name: "DMR AP1 PV B2 Execution", detail: "Built-in dashboard" }],
    ...customExecutionTabs.map((tab) => [tab.id, { name: tab.name, detail: tab.suiteNames.join(" · ") }] as const),
  ]);
  const orderedExecutionMenu = executionMenuOrder
    .map((id) => ({ id, ...executionMenuLabels.get(id) }))
    .filter((item): item is { id: string; name: string; detail?: string } => Boolean(item.name));
  const p1TableCandidates = customExecutionTabs.filter((tab) => tab.enabled && hasP1TargetSuite(tab.suiteNames));
  const p1TableTab = p1TableCandidates.find((tab) => tab.id === dashboardSettings.p1TableCycleId)
    ?? p1TableCandidates.find((tab) => tab.name.trim().toLowerCase() === "dmr ap2 vv a0 execution")
    ?? (p1TableCandidates.length === 1 ? p1TableCandidates[0] : undefined);

  const automaticRefreshSection = (
    <section className="h-full rounded-lg border border-[var(--accent)] bg-[var(--header-from)] p-5 shadow-sm" aria-labelledby="refresh-heading">
      <h2 id="refresh-heading" className="text-base font-semibold text-[var(--text)]">Automatic NGAi refresh</h2>
      <p className="mt-2 text-sm text-[var(--text-muted)]">
        Each selected cycle uses its own interval. The default below is used by new cycles and cycles without a custom interval. Uncheck a cycle or set its interval to 0 to stop its scheduled queries; manual Load NGAi data remains available. Set the default to 0 to pause all scheduled refreshes.
      </p>
      <label className="mt-4 flex items-center gap-2 text-sm font-medium text-[var(--text)]">
        <input type="checkbox" role="switch" checked={pauseOvernight} onChange={(event) => { setPauseOvernight(event.target.checked); setRefreshSaved(false); }} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
        Pause automatic refresh from 11:00 PM to 7:00 AM IST
      </label>
      <p className="mt-1 text-xs text-[var(--text-muted)]">{pauseOvernight && (new Date(refreshClock + 330 * 60_000).getUTCHours() >= 23 || new Date(refreshClock + 330 * 60_000).getUTCHours() < 7) ? "When saved, automatic refresh is paused until 7:00 AM IST." : pauseOvernight ? "When saved, the overnight pause starts at 11:00 PM IST." : "When saved, overnight pause is off."} Manual refresh and daily report generation remain available.</p>
      <label className="mt-4 block max-w-xs text-sm font-medium text-[var(--text)]">
        Default interval for new/unconfigured cycles (seconds)
        <input
          type="number"
          min={0}
          max={86400}
          step={15}
          value={refreshInterval}
          onChange={(event) => setRefreshInterval(event.target.value)}
          className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
        />
      </label>
      <fieldset className="mt-5 space-y-3">
        <legend className="text-sm font-semibold text-[var(--text)]">Cycle refresh schedules</legend>
        {[
          { id: "b0", name: "DMR AP1 PV B0 Execution", enabled: true },
          { id: "b2", name: "DMR AP1 PV B2 Execution", enabled: true },
          ...customExecutionTabs.map((tab) => ({ id: tab.id, name: tab.name, enabled: tab.enabled })),
        ].map((cycle) => (
          <div key={cycle.id} className="grid gap-3 rounded-md border border-[var(--border)] bg-[var(--surface)] p-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-end">
            <span className="min-w-0 break-words pb-2 text-sm font-medium text-[var(--text)]">{cycle.name}{!cycle.enabled ? " (disabled)" : ""}</span>
            <label className="block text-xs font-medium text-[var(--text-muted)]">Refresh interval (seconds)
              <input type="number" min={0} max={86400} step={15} value={refreshIntervalByCycle[cycle.id] ?? refreshInterval} onChange={(event) => { setRefreshIntervalByCycle((current) => ({ ...current, [cycle.id]: event.target.value })); setRefreshSaved(false); }} disabled={!cycle.enabled} aria-label={`${cycle.name} refresh interval seconds`} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-sm text-[var(--text)] disabled:opacity-50" />
            </label>
            <label className="flex items-center gap-2 pb-2 text-sm font-medium text-[var(--text)]"><input type="checkbox" role="switch" aria-label={`${cycle.name} automatic refresh`} checked={cycle.enabled && Number(refreshInterval) > 0 && autoRefreshByCycle[cycle.id] !== false && Number(refreshIntervalByCycle[cycle.id] ?? refreshInterval) > 0} disabled={!cycle.enabled || Number(refreshInterval) === 0 || Number(refreshIntervalByCycle[cycle.id] ?? refreshInterval) === 0} onChange={(event) => setAutoRefreshByCycle((current) => ({ ...current, [cycle.id]: event.target.checked }))} className="h-4 w-4 shrink-0 accent-[var(--accent)] disabled:opacity-50" />Auto refresh</label>
          </div>
        ))}
        {customTabsLoading && <p className="text-xs text-[var(--text-muted)]">Loading saved custom cycles…</p>}
      </fieldset>
      <button
        type="button"
        onClick={() => void saveRefreshSettings()}
        className="mt-4 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-text)]"
      >
        Save refresh settings
      </button>
      <p className="mt-3 text-sm text-[var(--text-muted)]" role="status" aria-live="polite">
        {refreshSaved ? "Refresh settings saved." : `Current interval: ${refreshInterval || "0"} seconds`}
      </p>
      {refreshError && <p className="mt-2 text-sm text-red-600" role="alert">{refreshError}</p>}
    </section>
  );
  const automaticDailyReportSection = (
    <section className="h-full rounded-lg border-2 border-[var(--accent)] bg-[var(--header-from)] p-5 shadow-sm" aria-labelledby="automatic-daily-report-heading">
      <h2 id="automatic-daily-report-heading" className="text-base font-semibold text-[var(--text)]">Automatic Daily Report Generation</h2>
      <p className="mt-2 text-sm text-[var(--text-muted)]">Choose which cycles receive the previous day&apos;s scheduled report. These switches do not affect manual Create Report. Re-enabled cycles resume from the next scheduled day; skipped dates are not backfilled automatically.</p>
      <fieldset className="mt-4 grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">Cycles included in automatic daily reports</legend>
        {[
          { id: "b0", name: "DMR AP1 PV B0 Execution" },
          { id: "b2", name: "DMR AP1 PV B2 Execution" },
          ...customExecutionTabs.filter((tab) => tab.enabled).map((tab) => ({ id: tab.id, name: tab.name })),
        ].map((cycle) => (
          <label key={cycle.id} className="flex min-h-11 items-center justify-between gap-4 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]">
            <span className="min-w-0 break-words">{cycle.name}</span>
            <input type="checkbox" role="switch" aria-label={`${cycle.name} automatic daily report`} checked={dashboardSettings.autoDailyReportByCycle[cycle.id] !== false} onChange={(event) => { setDashboardSettings((current) => ({ ...current, autoDailyReportByCycle: { ...current.autoDailyReportByCycle, [cycle.id]: event.target.checked } })); setDashboardSettingsSaved(false); }} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
          </label>
        ))}
        {customTabsLoading && <p className="text-xs text-[var(--text-muted)]">Loading saved custom cycles…</p>}
      </fieldset>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void saveDashboardSettings(dashboardSettings)} className="h-10 rounded-md bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-text)]">Save daily report selection</button>
        <p className="text-sm text-[var(--text-muted)]" role="status" aria-live="polite">{dashboardSettingsSaved ? "Daily report cycle selection saved." : "Unselected cycles will be skipped by the daily report scheduler."}</p>
      </div>
      {dashboardSettingsError && <p className="mt-2 text-sm text-red-600" role="alert">{dashboardSettingsError}</p>}
    </section>
  );

  return (
    <div className="mx-auto grid w-full max-w-7xl grid-cols-1 items-start gap-5 px-5 py-6 lg:grid-cols-2">
      <header className="mb-1 flex items-start justify-between gap-4 border-b border-[var(--border)] pb-5 lg:col-span-2">
        <div>
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-[1.2px] text-[var(--text-muted)]">Administration / Workspace</p>
          <h1 className="text-2xl font-semibold text-[var(--text)]">Settings</h1>
          <p className="mt-2 text-sm text-[var(--text-muted)]">Manage report content, data sources, delivery, and workspace access.</p>
        </div>
        <div ref={themePickerRef} className="relative shrink-0">
          <button
            type="button"
            aria-label="Choose theme"
            aria-haspopup="dialog"
            aria-controls="settings-theme-picker"
            aria-expanded={themePickerOpen}
            title="Choose theme"
            onClick={() => setThemePickerOpen((open) => !open)}
            className="flex h-10 w-10 items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-muted)] transition hover:bg-[var(--surface-alt)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
          >
            <SunMoon className="h-5 w-5" aria-hidden="true" />
          </button>
          {themePickerOpen && (
            <div id="settings-theme-picker" role="dialog" aria-label="Choose theme" className="absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-2.5rem)] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 shadow-xl">
              <h2 className="text-sm font-semibold text-[var(--text)]">Theme</h2>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {THEME_OPTIONS.map(([id, tokens]) => (
                  <label key={id} className={`min-w-0 cursor-pointer rounded-md border p-2 transition ${theme === id ? "border-[var(--accent)] bg-[var(--surface-alt)]" : "border-[var(--border)] hover:border-slate-400"}`}>
                    <span className="flex min-h-9 items-start gap-1.5">
                      <input type="radio" name="settings-theme" value={id} checked={theme === id} onChange={() => void saveTheme(id)} className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]" />
                      <span className="text-xs font-medium leading-4 text-[var(--text)]">{tokens.label}</span>
                    </span>
                    <span className="mt-2 flex gap-1 pl-5">
                      <span className="h-3.5 w-3.5 rounded-full border border-black/10" style={{ background: tokens.pageBg }} />
                      <span className="h-3.5 w-3.5 rounded-full border border-black/10" style={{ background: tokens.sidebarBg }} />
                      <span className="h-3.5 w-3.5 rounded-full border border-black/10" style={{ background: tokens.accent }} />
                    </span>
                  </label>
                ))}
              </div>
              <p className="mt-3 text-xs text-[var(--text-muted)]" role="status" aria-live="polite">
                {themeSaved ? "Shared theme saved." : `Current shared theme: ${THEMES[theme].label}`}
              </p>
              {themeError && <p className="mt-2 text-xs text-red-600" role="alert">{themeError}</p>}
            </div>
          )}
        </div>
      </header>
      {automaticRefreshSection}
      {automaticDailyReportSection}
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-2" aria-labelledby="navigation-visibility-heading">
        <div className="mb-3">
          <h2 id="navigation-visibility-heading" className="text-base font-semibold text-[var(--text)]">Navigation Visibility</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">Choose which workspace tools appear for viewers. NGA Identity Test is admin-only; its switch controls the admin menu.</p>
        </div>
        <div className="overflow-x-auto rounded-md border border-[var(--border)]">
          <table className="w-full min-w-[560px] border-collapse text-left text-sm">
            <thead className="bg-[var(--surface-alt)] text-xs font-semibold text-[var(--text-muted)]">
              <tr><th className="px-3 py-2.5">Workspace area</th><th className="px-3 py-2.5">Viewer access</th><th className="w-28 px-3 py-2.5 text-center">Visible</th></tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              <tr><td className="px-3 py-2.5 font-medium text-[var(--text)]">Execution Report</td><td className="px-3 py-2.5 text-[var(--text-muted)]">Read only · always available</td><td className="px-3 py-2.5 text-center"><input type="checkbox" checked disabled aria-label="Execution Report is always visible" className="h-4 w-4 accent-[var(--accent)]" /></td></tr>
              {([
                ["poolSystems", "All Execution Systems", "Read only"],
                ["weeklyReport", "Daily/Weekly Report", "Read only"],
                ["weeklyReportUpdate", "Update Weekly Report", "Viewer access"],
                ["weeklyReportEmail", "Send Report Over Email", "Viewer access"],
                ["executionTime", "Check Execution Time", "Read only"],
                ["executionData", "Check Execution Data", "Read only"],
                ["ngaiIdentityTest", "NGA Identity Test", "Admin menu only"],
                ["ngaiTestRunData", "NGA Test Run Data", "Admin only"],
              ] as const).map(([key, label, access]) => (
                <tr key={key}>
                  <td className="px-3 py-2.5 font-medium text-[var(--text)]">{label}</td>
                  <td className="px-3 py-2.5 text-[var(--text-muted)]">{access}</td>
                  <td className="px-3 py-2.5 text-center"><input type="checkbox" role="switch" checked={dashboardSettings[key]} onChange={(event) => void saveDashboardSettings({ ...dashboardSettings, [key]: event.target.checked })} aria-label={`${label} visibility`} className="h-4 w-4 accent-[var(--accent)]" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-sm text-[var(--text-muted)]" role="status" aria-live="polite">{dashboardSettingsSaved ? "Navigation visibility saved." : "Changes apply to all signed-in users."}</p>
      </section>
      <section className="h-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5" aria-labelledby="execution-report-setting-heading">
        <h2 id="execution-report-setting-heading" className="text-base font-semibold text-[var(--text)]">Execution Report Setting</h2>
        <div className="mt-4 overflow-x-auto rounded-md border border-[var(--border)]">
          <table className="w-full min-w-[480px] border-collapse text-left text-sm">
            <thead className="bg-[var(--surface-alt)] text-xs font-semibold text-[var(--text-muted)]"><tr><th className="px-3 py-2.5">Setting</th><th className="px-3 py-2.5">Description</th><th className="w-24 px-3 py-2.5 text-center">Show</th></tr></thead>
            <tbody className="divide-y divide-[var(--border)]"><tr><td className="px-3 py-3 font-medium text-[var(--text)]">Show Aborted Manually in Aborted Tests</td><td className="px-3 py-3 text-sm text-[var(--text-muted)]">Include manual aborts in the table and total.</td><td className="px-3 py-3 text-center"><input type="checkbox" role="switch" checked={dashboardSettings.showManualAborts} onChange={(event) => void saveDashboardSettings({ ...dashboardSettings, showManualAborts: event.target.checked })} aria-label="Show aborted manually in aborted tests" className="h-4 w-4 accent-[var(--accent)]" /></td></tr><tr><td className="px-3 py-3 font-medium text-[var(--text)]">P1 Tagged Tests</td><td className="px-3 py-3 text-sm text-[var(--text-muted)]">{p1TableTab ? `Show for ${p1TableTab.name}.` : "The enabled AP2 A0 execution tab and suite are required."}</td><td className="px-3 py-3 text-center"><input type="checkbox" role="switch" checked={Boolean(p1TableTab && dashboardSettings.p1TableCycleId === p1TableTab.id)} disabled={!p1TableTab || customTabsLoading} onChange={(event) => void saveDashboardSettings({ ...dashboardSettings, p1TableCycleId: event.target.checked ? p1TableTab?.id ?? null : null })} aria-label="Show P1 tagged tests" className="h-4 w-4 accent-[var(--accent)] disabled:opacity-50" /></td></tr></tbody>
          </table>
        </div>
        <p className="mt-3 text-sm text-[var(--text-muted)]" role="status" aria-live="polite">{dashboardSettingsSaved ? "Execution Report setting saved." : dashboardSettings.showManualAborts ? "Manual aborts are shown." : "Manual aborts are hidden from the table and total."}</p>
        {dashboardSettingsError && <p className="mt-2 text-sm text-red-600" role="alert">{dashboardSettingsError}</p>}
      </section>
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-2" aria-labelledby="custom-execution-tabs-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="custom-execution-tabs-heading" className="text-base font-semibold text-[var(--text)]">Execution Submenus</h2>
            <p className="mt-1 text-sm text-[var(--text-muted)]">Create independent dashboards for other NGAi suites and set the order shown under Execution Report.</p>
          </div>
          <span className="text-xs text-[var(--text-muted)]">{customExecutionTabs.length}/20 tabs</span>
        </div>
        <form onSubmit={(event) => void createCustomExecutionTab(event)} className="mt-4 grid gap-4 md:grid-cols-[minmax(12rem,0.65fr)_minmax(16rem,1.35fr)_auto] md:items-end">
          <label className="block text-sm font-medium text-[var(--text)]" htmlFor="custom-execution-tab-name">Submenu name
            <input id="custom-execution-tab-name" required minLength={2} maxLength={60} value={customTabName} onChange={(event) => setCustomTabName(event.target.value)} disabled={customTabsBusy || customTabsLoading || customExecutionTabs.length >= 20} placeholder="e.g. AP2 B0 Execution" className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)] disabled:opacity-50" />
          </label>
          <label className="block text-sm font-medium text-[var(--text)]" htmlFor="custom-execution-tab-suites">NGAi suite name(s)
            <textarea id="custom-execution-tab-suites" required rows={2} value={customTabSuites} onChange={(event) => setCustomTabSuites(event.target.value)} disabled={customTabsBusy || customTabsLoading || customExecutionTabs.length >= 20} placeholder="One suite per line" className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] disabled:opacity-50" />
          </label>
          <button type="submit" disabled={customTabsBusy || customTabsLoading || customExecutionTabs.length >= 20} className="h-10 rounded-md bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-text)] disabled:opacity-50">
            {customTabsBusy ? "Saving…" : "Create tab"}
          </button>
        </form>
        <div className="mt-5 border-t border-[var(--border)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-[var(--text)]">Sidebar order</h3>
            <button type="button" onClick={() => void saveExecutionMenuOrderSetting()} disabled={customTabsLoading || menuOrderBusy} className="h-9 rounded-md border border-[var(--border)] px-3 text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-alt)] disabled:opacity-50">
              {menuOrderBusy ? "Saving…" : "Save order"}
            </button>
          </div>
          {customTabsLoading ? <p className="mt-3 text-sm text-[var(--text-muted)]">Loading submenu list…</p> : (
            <ol className="mt-3 divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {orderedExecutionMenu.map((item, index) => {
                const customTab = customExecutionTabs.find((tab) => tab.id === item.id);
                const edit = customTab ? customTabEdits[customTab.id] ?? { name: customTab.name, suiteNames: customTab.suiteNames.join("\n") } : null;
                return <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="flex min-w-0 flex-1 flex-wrap items-end gap-3">
                    <span className="w-6 shrink-0 pt-0.5 text-right text-xs tabular-nums text-[var(--text-muted)]">{index + 1}</span>
                    {customTab && edit ? <>
                      <label className="block min-w-48 flex-1 text-xs font-medium text-[var(--text-muted)]">Submenu name
                        <input value={edit.name} minLength={2} maxLength={60} onChange={(event) => setCustomTabEdits((current) => ({ ...current, [customTab.id]: { ...edit, name: event.target.value } }))} disabled={customTabsBusy} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-sm text-[var(--text)] disabled:opacity-50" />
                      </label>
                      <label className="block min-w-64 flex-[2] text-xs font-medium text-[var(--text-muted)]">NGAi suite name(s)
                        <textarea value={edit.suiteNames} rows={2} onChange={(event) => setCustomTabEdits((current) => ({ ...current, [customTab.id]: { ...edit, suiteNames: event.target.value } }))} disabled={customTabsBusy} className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs text-[var(--text)] disabled:opacity-50" />
                      </label>
                    </> : <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--text)]">{item.name}</p>
                      {item.detail && <p className="mt-1 break-all text-xs text-[var(--text-muted)]">{item.detail}</p>}
                    </div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {customTab && edit && <>
                      <button type="button" onClick={() => void updateCustomExecutionTab(customTab, edit)} disabled={customTabsBusy || (edit.name === customTab.name && edit.suiteNames === customTab.suiteNames.join("\n"))} className="h-9 rounded-md border border-[var(--border)] px-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-alt)] disabled:opacity-40">Save changes</button>
                      <button type="button" onClick={() => void updateCustomExecutionTab(customTab, { enabled: !customTab.enabled })} disabled={customTabsBusy} className="h-9 rounded-md border border-[var(--border)] px-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-alt)] disabled:opacity-50">{customTab.enabled ? "Disable" : "Enable"}</button>
                    </>}
                    <button type="button" onClick={() => moveExecutionMenuItem(item.id, -1)} disabled={index === 0 || menuOrderBusy} aria-label={`Move ${item.name} up`} title="Move up" className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-alt)] disabled:opacity-40">
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button type="button" onClick={() => moveExecutionMenuItem(item.id, 1)} disabled={index === orderedExecutionMenu.length - 1 || menuOrderBusy} aria-label={`Move ${item.name} down`} title="Move down" className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-alt)] disabled:opacity-40">
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </li>;
              })}
            </ol>
          )}
          {(menuOrderSaved || menuOrderError) && <p className={`mt-3 text-sm ${menuOrderError ? "text-red-600" : "text-[var(--text-muted)]"}`} role={menuOrderError ? "alert" : "status"} aria-live="polite">{menuOrderError || "Execution submenu order saved."}</p>}
        </div>
        {(customTabsMessage || customTabsError) && <p className={`mt-3 text-sm ${customTabsError ? "text-red-600" : "text-[var(--text-muted)]"}`} role={customTabsError ? "alert" : "status"} aria-live="polite">{customTabsError || customTabsMessage}</p>}
      </section>
      <section className="h-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5" aria-labelledby="add-admin-heading">
        <h2 id="add-admin-heading" className="text-base font-semibold text-[var(--text)]">Add Admin</h2>
        <p className="mt-2 text-sm text-[var(--text-muted)]">Create an additional administrator account. Passwords are stored as salted hashes, never as plain text. New accounts can sign in immediately.</p>
        <form onSubmit={addAdmin} className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium text-[var(--text)]" htmlFor="new-admin-username">Username
            <input
              id="new-admin-username"
              required
              minLength={3}
              maxLength={128}
              pattern="[A-Za-z0-9][A-Za-z0-9._@+-]*"
              autoComplete="off"
              value={newAdminUsername}
              onChange={(event) => setNewAdminUsername(event.target.value)}
              disabled={adminUsersBusy}
              className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]"
            />
          </label>
          <label className="block text-sm font-medium text-[var(--text)]" htmlFor="new-admin-password">Password
            <input
              id="new-admin-password"
              required
              type="password"
              minLength={4}
              maxLength={256}
              autoComplete="new-password"
              value={newAdminPassword}
              onChange={(event) => setNewAdminPassword(event.target.value)}
              disabled={adminUsersBusy}
              className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]"
            />
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <button type="submit" disabled={adminUsersBusy} className="h-10 rounded-md bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-text)] disabled:opacity-60">
              {adminUsersBusy ? "Adding…" : "Add Admin"}
            </button>
            <p role="status" aria-live="polite" className={`text-sm ${adminUsersError ? "text-red-600" : "text-[var(--text-muted)]"}`}>
              {adminUsersError || adminUsersMessage}
            </p>
          </div>
        </form>
        <div className="mt-5 border-t border-[var(--border)] pt-4">
          <h3 className="text-sm font-semibold text-[var(--text)]">Additional admin accounts</h3>
          {adminUsers.length ? (
            <ul className="mt-2 space-y-1 text-sm text-[var(--text-muted)]">
              {adminUsers.map((admin) => <li key={admin.username}>{admin.username} <span className="text-xs">(added {new Date(admin.createdAt).toLocaleDateString()})</span></li>)}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-[var(--text-muted)]">No additional admin accounts have been added.</p>
          )}
        </div>
      </section>
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-2" aria-labelledby="weekly-report-settings-heading">
        <h2 id="weekly-report-settings-heading" className="text-base font-semibold text-[var(--text)]">Weekly Report Settings</h2>
        <p className="mt-2 text-sm text-[var(--text-muted)]">The server generates the previous day&apos;s report at 12:05 AM IST and saves it centrally. Automatic reports use the B0 P1 and P2 suites.</p>
        <p className="mt-2 text-sm text-[var(--text-muted)]">Choose which sections appear in manually created and automatically generated reports.</p>
        <div className="mt-4 overflow-x-auto rounded-md border border-[var(--border)]">
          <table className="w-full min-w-[620px] border-collapse text-left text-sm">
            <thead className="bg-[var(--surface-alt)] text-xs font-semibold text-[var(--text-muted)]"><tr><th className="px-3 py-2.5">Report section</th><th className="px-3 py-2.5">Visibility</th><th className="w-24 px-3 py-2.5 text-center">Include</th></tr></thead>
            <tbody className="divide-y divide-[var(--border)]">{WEEKLY_REPORT_SECTION_OPTIONS.map(([key, label]) => <tr key={key}><td className="px-3 py-3 font-medium text-[var(--text)]">{label}</td><td className="px-3 py-3 text-[var(--text-muted)]">{dashboardSettings.weeklyReportSections[key] ? "Visible" : "Hidden"}</td><td className="px-3 py-3 text-center"><input type="checkbox" role="switch" checked={dashboardSettings.weeklyReportSections[key]} onChange={(event) => void saveDashboardSettings({ ...dashboardSettings, weeklyReportSections: { ...dashboardSettings.weeklyReportSections, [key]: event.target.checked } })} aria-label={`${label} included`} className="h-4 w-4 accent-[var(--accent)]" /></td></tr>)}</tbody>
          </table>
        </div>
        <p className="mt-3 text-sm text-[var(--text-muted)]" role="status" aria-live="polite">
          {dashboardSettingsSaved ? "Weekly Report section settings saved." : "Changes apply to loaded, generated, and emailed reports for all users."}
        </p>
        {dashboardSettingsError && <p className="mt-2 text-sm text-red-600" role="alert">{dashboardSettingsError}</p>}
      </section>
      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-2" aria-labelledby="data-source-network-heading">
        <div className="mb-5">
          <h2 id="data-source-network-heading" className="text-base font-semibold text-[var(--text)]">Data source &amp; network</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">Configure the execution data provider, NGAi token, and network route.</p>
        </div>
        <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text)]">Data provider</h3>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {DATA_PROVIDERS.map((option) => (
                <div key={option.value} className={`relative flex min-h-11 items-center justify-between gap-3 rounded-md border px-3 py-2 transition ${provider === option.value ? "border-[var(--accent)] bg-[var(--surface-alt)]" : "border-[var(--border)] hover:border-slate-400"}`}>
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm font-medium text-[var(--text)]">
                    <input type="radio" name="provider" value={option.value} checked={provider === option.value} onChange={() => save(option.value)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
                    <span className="truncate">{option.label}</span>
                  </label>
                  <span className="group relative flex shrink-0">
                    <button type="button" aria-label={`${option.label} information`} className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--border)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                      <Info className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span role="tooltip" className="invisible pointer-events-none absolute right-0 top-full z-30 mt-2 w-64 rounded-md border border-[var(--border)] bg-[var(--surface)] p-3 text-xs font-normal leading-5 text-[var(--text)] opacity-0 shadow-lg transition group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">{option.description}</span>
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-[var(--text-muted)]" role="status" aria-live="polite">
              {saved ? "Provider saved." : `Current provider: ${provider === "sso" ? "Intel SSO" : "Intel NGAi"}`}
            </p>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-[var(--text)]">Intel NGAi API token</h3>
            <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">Encrypted for this local app installation and never returned to this page.</p>
            <label className="mt-3 block text-xs font-semibold text-[var(--text-muted)]">
              Personal access token
              <input type="password" autoComplete="new-password" spellCheck={false} value={ngaiToken} onChange={(event) => setNgaiToken(event.target.value)} placeholder="Enter NGAi PAT" className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]" />
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={saveNgaiToken} disabled={ngaiTokenBusy || !ngaiToken.trim() || !ngaiTokenStatus?.encryptionConfigured} className="h-9 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-text)] disabled:cursor-not-allowed disabled:opacity-50">Save encrypted token</button>
              {ngaiTokenStatus?.source === "settings" && <button type="button" onClick={removeNgaiToken} disabled={ngaiTokenBusy} className="h-9 rounded-md border border-[var(--border)] px-3 text-xs font-semibold text-[var(--text)] disabled:opacity-50">Remove saved token</button>}
            </div>
            <p className="mt-2 text-xs text-[var(--text-muted)]" role="status" aria-live="polite">
              {ngaiTokenMessage || (ngaiTokenStatus?.source === "settings" ? "An encrypted token is saved in app settings." : ngaiTokenStatus?.source === "environment" ? "Using the legacy NGAI_API_TOKEN server environment setting." : ngaiTokenStatus?.source === "none" ? "No NGAi token is configured." : "Checking token configuration...")}
            </p>
            {!ngaiTokenStatus?.encryptionConfigured && <p className="mt-2 text-xs text-amber-700" role="alert">Encryption unavailable. Check local data directory and OS profile access.</p>}
            {ngaiTokenError && <p className="mt-2 text-xs text-red-600" role="alert">{ngaiTokenError}</p>}
          </div>

          <div className="border-t border-[var(--border)] pt-5 lg:col-span-2">
            <h3 className="text-sm font-semibold text-[var(--text)]">NGA authentication</h3>
            <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">The active method applies to all users and scheduled refreshes. Switching methods does not remove the saved PAT.</p>
            <fieldset className="mt-3 flex flex-wrap gap-3" disabled={!ngaiAuthStatus || ngaiAuthBusy}>
              <legend className="sr-only">NGA authentication method</legend>
              <label className="inline-flex items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)]">
                <input type="radio" name="ngai-auth-mode" value="pat" checked={ngaiAuthMode === "pat"} onChange={() => { setNgaiAuthMode("pat"); setNgaiClientSecret(""); setNgaiAuthMessage(""); }} className="h-4 w-4 accent-[var(--accent)]" />Personal access token
              </label>
              <label className="inline-flex items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-sm text-[var(--text)]">
                <input type="radio" name="ngai-auth-mode" value="entra" checked={ngaiAuthMode === "entra"} onChange={() => { setNgaiAuthMode("entra"); setNgaiAuthMessage(""); }} className="h-4 w-4 accent-[var(--accent)]" />Entra application identity
              </label>
            </fieldset>
            {ngaiAuthMode === "entra" && <div className="mt-4 grid gap-3 lg:grid-cols-2">
              <label className="block text-xs font-semibold text-[var(--text-muted)]">Tenant ID
                <input value={ngaiTenantId} onChange={(event) => setNgaiTenantId(event.target.value)} autoComplete="off" placeholder="Tenant GUID" className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]" />
              </label>
              <label className="block text-xs font-semibold text-[var(--text-muted)]">Application (client) ID
                <input value={ngaiClientId} onChange={(event) => setNgaiClientId(event.target.value)} autoComplete="off" placeholder="Application GUID" className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]" />
              </label>
              <label className="block text-xs font-semibold text-[var(--text-muted)] lg:col-span-2">Client secret
                <input type="password" autoComplete="new-password" spellCheck={false} value={ngaiClientSecret} onChange={(event) => setNgaiClientSecret(event.target.value)} placeholder={ngaiAuthStatus?.clientSecretConfigured ? "Leave blank to keep the saved secret" : "Enter client secret"} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]" />
              </label>
              <p className="text-xs leading-5 text-[var(--text-muted)] lg:col-span-2">The saved secret is encrypted and excluded from backups. HTTP connections send it over the network without encryption.</p>
            </div>}
            {ngaiAuthMode === "pat" && ngaiTokenStatus && !ngaiTokenStatus.tokenConfigured && <p className="mt-3 text-xs text-amber-700" role="status">No PAT is currently configured. Save a token above before relying on PAT authentication.</p>}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => void saveNgaiAuth()} disabled={!ngaiAuthStatus || ngaiAuthBusy} className="h-9 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-text)] disabled:opacity-50">{ngaiAuthBusy ? "Applying..." : "Apply authentication"}</button>
              <p className="text-xs text-[var(--text-muted)]" role="status" aria-live="polite">{ngaiAuthMessage || (ngaiAuthStatus ? `Active authentication: ${ngaiAuthStatus.mode === "entra" ? "Entra application identity" : "personal access token"}.` : "Checking authentication settings...")}</p>
            </div>
            {ngaiAuthError && <p className="mt-2 text-xs text-red-600" role="alert">{ngaiAuthError}</p>}
          </div>

          <div className="lg:col-span-2 border-t border-[var(--border)] pt-5">
            <h3 className="text-sm font-semibold text-[var(--text)]">Intel NGAi network</h3>
            <p className="mt-1 text-xs text-[var(--text-muted)]">VPN connection uses a direct route; turn it off to use the proxy below.</p>
            <div className="mt-3 grid gap-5 lg:grid-cols-2">
              <div className="flex flex-wrap items-start gap-2">
                <div className={`group relative inline-flex w-fit items-center gap-1 rounded-md border px-3 py-2 transition ${vpnConnected ? "border-[var(--accent)] bg-[var(--surface-alt)] text-[var(--text)]" : "border-[var(--border)] text-[var(--text-muted)]"}`}>
                  <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap text-xs font-medium">
                    <input type="radio" name="vpn" className="h-4 w-4 accent-[var(--accent)]" checked={vpnConnected} onChange={() => setVpnConnected(true)} />Connected · direct
                  </label>
                  <button type="button" aria-label="Connected via VPN information" className="flex h-5 w-5 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--border)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"><Info className="h-3.5 w-3.5" aria-hidden="true" /></button>
                  <span role="tooltip" className="invisible pointer-events-none absolute left-0 top-full z-30 mt-2 w-64 rounded-md border border-[var(--border)] bg-[var(--surface)] p-3 text-xs font-normal leading-5 text-[var(--text)] opacity-0 shadow-lg transition group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">When VPN is connected, NGAi requests use a direct network route.</span>
                </div>
                <div className={`group relative inline-flex w-fit items-center gap-1 rounded-md border px-3 py-2 transition ${!vpnConnected ? "border-[var(--accent)] bg-[var(--surface-alt)] text-[var(--text)]" : "border-[var(--border)] text-[var(--text-muted)]"}`}>
                  <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap text-xs font-medium">
                    <input type="radio" name="vpn" className="h-4 w-4 accent-[var(--accent)]" checked={!vpnConnected} onChange={() => setVpnConnected(false)} />Proxy
                  </label>
                  <button type="button" aria-label="Proxy routing information" className="flex h-5 w-5 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--border)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"><Info className="h-3.5 w-3.5" aria-hidden="true" /></button>
                  <span role="tooltip" className="invisible pointer-events-none absolute left-0 top-full z-30 mt-2 w-64 rounded-md border border-[var(--border)] bg-[var(--surface)] p-3 text-xs font-normal leading-5 text-[var(--text)] opacity-0 shadow-lg transition group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">When VPN is off, NGAi requests use the proxy URL configured alongside this option.</span>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)]">Proxy URL
                  <input type="text" value={proxyUrl} onChange={(event) => setProxyUrl(event.target.value)} placeholder="http://proxy-dmz.intel.com:912" className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)]" />
                </label>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button type="button" onClick={saveNetwork} className="h-9 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-text)]">Save network settings</button>
                  <p className="text-xs text-[var(--text-muted)]" role="status" aria-live="polite">{networkSaved ? "Network settings saved." : "Applies to future NGAi requests from this browser."}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>


      <section className="h-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5" aria-labelledby="pool-system-heading">
        <h2 id="pool-system-heading" className="text-base font-semibold text-[var(--text)]">Pool System Setting</h2>
        <label className="mt-4 block text-sm font-medium text-[var(--text)]" htmlFor="pool-system-names">Pool names
          <textarea
            id="pool-system-names"
            rows={3}
            value={poolNames}
            onChange={(event) => { setPoolNames(event.target.value); setPoolSettingsSaved(false); }}
            disabled={poolSettingsLoading || poolSettingsBusy}
            placeholder="pv_dmr-ap-ap1-b0"
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
          />
        </label>
        <p className="mt-1 text-xs text-[var(--text-muted)]">Enter one pool per line, or separate names with commas.</p>
        <button type="button" onClick={() => void savePoolSettings()} disabled={poolSettingsLoading || poolSettingsBusy} className="mt-4 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-text)] disabled:opacity-50">
          {poolSettingsBusy ? "Saving…" : "Save pools"}
        </button>
        {poolSettingsSaved && <p className="mt-3 text-sm text-[var(--text-muted)]" role="status">Pool system settings saved.</p>}
        {poolSettingsError && <p className="mt-2 text-sm text-red-600" role="alert">{poolSettingsError}</p>}
      </section>

      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-2" aria-labelledby="config-coverage-mappings-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="config-coverage-mappings-heading" className="text-base font-semibold text-[var(--text)]">Pool / Suite Coverage Mapping</h2>
            <p className="mt-1 text-sm text-[var(--text-muted)]">Each selected pool is checked only against its mapped NGAi suite. Pool names must match Pool System Setting exactly; aliases must be unique.</p>
          </div>
          <button type="button" onClick={() => { setCoverageMappings((current) => [...current, { poolName: "", poolAlias: "", suiteName: "" }]); setCoverageMappingsSaved(false); }} disabled={coverageMappingsLoading || coverageMappingsBusy || coverageMappings.length >= 12} className="inline-flex h-9 items-center gap-2 rounded-md border border-[var(--border)] px-3 text-sm font-medium text-[var(--text)] disabled:opacity-50">
            <Plus className="h-4 w-4" aria-hidden="true" /> Add mapping
          </button>
        </div>
        <div className="mt-4 space-y-3">
          {coverageMappings.map((mapping, index) => (
            <div key={index} className="grid items-end gap-3 md:grid-cols-[minmax(11rem,0.3fr)_minmax(10rem,0.3fr)_minmax(0,1fr)_auto]">
              <label className="block text-sm font-medium text-[var(--text)]" htmlFor={`coverage-pool-name-${index}`}>Pool name
                <input id={`coverage-pool-name-${index}`} value={mapping.poolName} onChange={(event) => { setCoverageMappings((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, poolName: event.target.value } : item)); setCoverageMappingsSaved(false); }} disabled={coverageMappingsLoading || coverageMappingsBusy} maxLength={128} placeholder="pv_dmr-ap-ap1-b0" className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)] disabled:opacity-50" />
              </label>
              <label className="block text-sm font-medium text-[var(--text)]" htmlFor={`coverage-pool-alias-${index}`}>Pool alias
                <input id={`coverage-pool-alias-${index}`} value={mapping.poolAlias} onChange={(event) => { setCoverageMappings((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, poolAlias: event.target.value } : item)); setCoverageMappingsSaved(false); }} disabled={coverageMappingsLoading || coverageMappingsBusy} maxLength={80} placeholder="ap1_b0_testcycle" className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)] disabled:opacity-50" />
              </label>
              <label className="block text-sm font-medium text-[var(--text)]" htmlFor={`coverage-suite-name-${index}`}>NGAi suite name
                <input id={`coverage-suite-name-${index}`} value={mapping.suiteName} onChange={(event) => { setCoverageMappings((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, suiteName: event.target.value } : item)); setCoverageMappingsSaved(false); }} disabled={coverageMappingsLoading || coverageMappingsBusy} maxLength={512} placeholder="Oak_Stream_Platform_1_..." className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)] disabled:opacity-50" />
              </label>
              <button type="button" onClick={() => { setCoverageMappings((current) => current.filter((_, itemIndex) => itemIndex !== index)); setCoverageMappingsSaved(false); }} disabled={coverageMappingsLoading || coverageMappingsBusy || coverageMappings.length <= 1} aria-label={`Remove mapping ${index + 1}`} title="Remove mapping" className="flex h-10 w-10 items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-muted)] hover:text-red-600 disabled:opacity-40">
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => void saveCoverageMappings()} disabled={coverageMappingsLoading || coverageMappingsBusy} className="h-10 rounded-md bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-text)] disabled:opacity-50">
            {coverageMappingsBusy ? "Saving…" : "Save mappings"}
          </button>
          {coverageMappingsSaved && <p className="text-sm text-[var(--text-muted)]" role="status">Pool / suite mappings saved.</p>}
          {coverageMappingsError && <p className="text-sm text-red-600" role="alert">{coverageMappingsError}</p>}
        </div>
      </section>

      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-2" aria-labelledby="data-backup-heading">
        <div>
          <h2 id="data-backup-heading" className="text-base font-semibold text-[var(--text)]">Data Backup &amp; Restore</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">Admin accounts, login audit records, API tokens, and mail secrets are excluded.</p>
        </div>
        <div className="mt-5 grid gap-6 lg:grid-cols-2">
          <div className="border-t border-[var(--border)] pt-4">
            <h3 className="text-sm font-semibold text-[var(--text)]">Create Backup</h3>
            <fieldset className="mt-3 space-y-3">
              <legend className="sr-only">Select backup categories</legend>
              {DATA_BACKUP_CATEGORY_KEYS.map((category) => (
                <label key={category} className="flex cursor-pointer items-start gap-2 text-sm text-[var(--text)]">
                  <input
                    type="checkbox"
                    checked={backupCategories.includes(category)}
                    onChange={(event) => setBackupCategories((current) => event.target.checked
                      ? [...current, category]
                      : current.filter((value) => value !== category))}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                  />
                  <span>{DATA_BACKUP_CATEGORIES[category]}</span>
                </label>
              ))}
            </fieldset>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => void downloadDataBackup()} disabled={backupBusy} className="inline-flex h-10 items-center gap-2 rounded-md bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-text)] disabled:opacity-50">
                <Download className="h-4 w-4" aria-hidden="true" />{backupBusy ? "Preparing…" : "Download Backup"}
              </button>
              {backupMessage && <p className="text-sm text-[var(--text-muted)]" role="status">{backupMessage}</p>}
              {backupError && <p className="text-sm text-red-600" role="alert">{backupError}</p>}
            </div>
          </div>

          <div className="border-t border-[var(--border)] pt-4">
            <h3 className="text-sm font-semibold text-[var(--text)]">Restore Backup</h3>
            <label className="mt-3 block text-sm font-medium text-[var(--text)]" htmlFor="data-backup-file">Backup file
              <input
                id="data-backup-file"
                type="file"
                accept=".json,application/json"
                onChange={(event) => void inspectRestoreFile(event.target.files?.[0] ?? null)}
                className="mt-1 block w-full text-sm text-[var(--text-muted)] file:mr-3 file:rounded-md file:border file:border-[var(--border)] file:bg-[var(--surface-alt)] file:px-3 file:py-2 file:text-sm file:font-medium file:text-[var(--text)]"
              />
            </label>
            {restoreFile && <p className="mt-2 break-all text-xs text-[var(--text-muted)]">{restoreFile.name}</p>}
            {restoreAvailableCategories.length > 0 && (
              <fieldset className="mt-3 space-y-3">
                <legend className="text-xs font-semibold text-[var(--text-muted)]">Categories to restore</legend>
                {restoreAvailableCategories.map((category) => (
                  <label key={category} className="flex cursor-pointer items-start gap-2 text-sm text-[var(--text)]">
                    <input
                      type="checkbox"
                      checked={restoreCategories.includes(category)}
                      onChange={(event) => setRestoreCategories((current) => event.target.checked
                        ? [...current, category]
                        : current.filter((value) => value !== category))}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                    <span>{DATA_BACKUP_CATEGORIES[category]}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <p className="mt-3 text-xs leading-5 text-[var(--text-muted)]">Restoring replaces current data in the selected categories. Download a backup of current data first if you may need it.</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => void restoreDataBackup()} disabled={restoreBusy || !restoreFile || !restoreCategories.length} className="inline-flex h-10 items-center gap-2 rounded-md border border-[var(--border)] px-4 text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-alt)] disabled:opacity-50">
                <Upload className="h-4 w-4" aria-hidden="true" />{restoreBusy ? "Restoring…" : "Restore Selected"}
              </button>
              {restoreMessage && <p className="text-sm text-[var(--text-muted)]" role="status">{restoreMessage}</p>}
              {restoreError && <p className="text-sm text-red-600" role="alert">{restoreError}</p>}
            </div>
          </div>
        </div>
      </section>

      <div className="lg:col-span-2"><WeeklyReportMailPanel /></div>

      <details className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-2" aria-labelledby="mail-heading">
        <summary id="mail-heading" className="cursor-pointer text-base font-semibold text-[var(--text)]">Advanced: scheduled Microsoft Graph email</summary>
        <div className="mt-4">
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            Sends all configured suites as an HTML attachment daily at the selected local time. Requires an IT-approved Entra app with Microsoft Graph Mail.Send application permission and admin consent.
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-[var(--text)]">
              Tenant ID
              <input value={graphMail.tenantId} onChange={(event) => updateGraphMail("tenantId", event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm" autoComplete="off" />
            </label>
            <label className="block text-sm font-medium text-[var(--text)]">
              App registration Client ID
              <input value={graphMail.clientId} onChange={(event) => updateGraphMail("clientId", event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm" autoComplete="off" />
            </label>
            <label className="block text-sm font-medium text-[var(--text)]">
              Sender mailbox
              <input type="email" value={graphMail.senderEmail} onChange={(event) => updateGraphMail("senderEmail", event.target.value)} placeholder="nga-reports@intel.com" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm font-medium text-[var(--text)]">
              Recipient
              <input type="email" value={graphMail.recipientEmail} onChange={(event) => updateGraphMail("recipientEmail", event.target.value)} placeholder="abcd@intel.com" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm font-medium text-[var(--text)]">
              Daily send time
              <input type="time" value={graphMail.sendAt} onChange={(event) => updateGraphMail("sendAt", event.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm font-medium text-[var(--text)]">
              Timezone (IANA)
              <input value={graphMail.timeZone} onChange={(event) => updateGraphMail("timeZone", event.target.value)} placeholder="Asia/Kolkata" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm font-medium text-[var(--text)] sm:col-span-2">
              Microsoft Graph client secret
              <input type="password" value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} placeholder={graphMail.clientSecretConfigured ? "Saved encrypted; leave blank to keep current secret" : "Enter client secret"} autoComplete="new-password" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm" />
            </label>
          </div>
          <label className="mt-4 inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-[var(--text)]">
            <input type="checkbox" checked={graphMail.enabled} onChange={(event) => updateGraphMail("enabled", event.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
            Enable daily scheduled email
          </label>
          <div className="mt-4 flex flex-wrap gap-3">
            <button type="button" onClick={() => void saveGraphMailSettings()} disabled={mailBusy} className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-text)] disabled:opacity-50">
              Save mail settings
            </button>
            <button type="button" onClick={() => void sendTestMail()} disabled={mailBusy || !graphMail.clientSecretConfigured} className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--text)] disabled:opacity-50">
              Send test email
            </button>
          </div>
          <p className="mt-3 text-sm text-[var(--text-muted)]" role="status" aria-live="polite">
            {mailMessage || (graphMail.enabled ? `Enabled · daily at ${graphMail.sendAt} (${graphMail.timeZone})` : "Scheduled email is disabled.")}
            {graphMail.lastSentAt && ` · Last sent ${new Date(graphMail.lastSentAt).toLocaleString()}`}
          </p>
          {(mailError || graphMail.lastError) && <p className="mt-2 text-sm text-red-600" role="alert">{mailError || graphMail.lastError}</p>}
        </div>
      </details>

      <section className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-2" aria-labelledby="login-audit-heading">
        <h2 id="login-audit-heading" className="text-base font-semibold text-[var(--text)]">User login audit</h2>
        <p className="mt-2 text-sm text-[var(--text-muted)]">Successful logins captured by this server. System name uses reverse DNS when available.</p>
        {loginAuditError && <p className="mt-3 text-sm text-red-600" role="alert">{loginAuditError}</p>}
        {!loginAuditError && loginAudit.length === 0 && <p className="mt-4 text-sm text-[var(--text-muted)]">No successful logins recorded yet.</p>}
        {loginAudit.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-[var(--surface-alt)] text-xs uppercase tracking-wide text-[var(--text-muted)]">
                <tr>
                  <th className="px-3 py-2 font-semibold">Time</th>
                  <th className="px-3 py-2 font-semibold">User / role</th>
                  <th className="px-3 py-2 font-semibold">System name</th>
                  <th className="px-3 py-2 font-semibold">IP address</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {loginAudit.slice(0, 25).map((entry, index) => (
                  <tr key={`${entry.loggedInAt}-${entry.username}-${index}`}>
                    <td className="whitespace-nowrap px-3 py-2 text-[var(--text-muted)]">{new Date(entry.loggedInAt).toLocaleString()}</td>
                    <td className="px-3 py-2 text-[var(--text)]">{entry.username} <span className="text-xs text-[var(--text-muted)]">({entry.role})</span></td>
                    <td className="px-3 py-2 text-[var(--text)]">{entry.systemName}</td>
                    <td className="px-3 py-2 font-mono text-xs text-[var(--text-muted)]">{entry.ipAddress}</td>
                    <td className="max-w-xs truncate px-3 py-2 text-xs text-[var(--text-muted)]" title={entry.userAgent}>{entry.userAgent}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
