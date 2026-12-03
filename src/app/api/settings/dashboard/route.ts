import { NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/auth";
import { getDashboardSettings, normalizeAutoDailyReportByCycle, saveDashboardSettings, type DashboardSettings, type WeeklyReportSectionSettings } from "@/lib/dashboard-settings";
import { getCustomExecutionTab, isExecutionTabId } from "@/lib/execution-tabs";
import { hasP1TargetSuite } from "@/lib/p1-tagged";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await authorizeRequest(req);
  if (denied) return denied;
  return NextResponse.json(await getDashboardSettings());
}

export async function PUT(req: Request) {
  const denied = await authorizeRequest(req, true);
  if (denied) return denied;
  try {
    const body = (await req.json()) as Partial<Record<keyof Awaited<ReturnType<typeof getDashboardSettings>>, unknown>>;
    const currentSettings = await getDashboardSettings();
    const weeklyReportSections = body.weeklyReportSections ?? currentSettings.weeklyReportSections;
    const autoDailyReportByCycle = body.autoDailyReportByCycle ?? currentSettings.autoDailyReportByCycle;
    const validWeeklyReportSections = typeof weeklyReportSections === "object" && weeklyReportSections !== null &&
      typeof (weeklyReportSections as WeeklyReportSectionSettings).cpuAllocation === "boolean" &&
      typeof (weeklyReportSections as WeeklyReportSectionSettings).hsdFailureSummary === "boolean" &&
      typeof (weeklyReportSections as WeeklyReportSectionSettings).domainWise === "boolean" &&
      typeof (weeklyReportSections as WeeklyReportSectionSettings).overallFailureBreakdown === "boolean" &&
      typeof (weeklyReportSections as WeeklyReportSectionSettings).openHsdesIssues === "boolean";
    if (typeof body.showManualAborts !== "boolean" || typeof body.poolSystems !== "boolean" || typeof body.weeklyReport !== "boolean" || typeof body.executionTime !== "boolean" ||
      (body.weeklyReportUpdate !== undefined && typeof body.weeklyReportUpdate !== "boolean") ||
      (body.weeklyReportEmail !== undefined && typeof body.weeklyReportEmail !== "boolean") ||
      (body.executionData !== undefined && typeof body.executionData !== "boolean") ||
      (body.ngaiIdentityTest !== undefined && typeof body.ngaiIdentityTest !== "boolean") ||
      (body.p1TableCycleId !== undefined && body.p1TableCycleId !== null && !isExecutionTabId(body.p1TableCycleId)) ||
      (body.autoDailyReportByCycle !== undefined && (!body.autoDailyReportByCycle || typeof body.autoDailyReportByCycle !== "object" || Array.isArray(body.autoDailyReportByCycle))) ||
      !validWeeklyReportSections || typeof body.ngaiTestRunData !== "boolean" ||
      (body.weeklyReportMode !== "dateRange" && body.weeklyReportMode !== "workWeek")) {
      return NextResponse.json({ error: "Invalid dashboard or Weekly Report settings." }, { status: 400 });
    }
    const p1TableCycleId = body.p1TableCycleId === undefined ? currentSettings.p1TableCycleId : body.p1TableCycleId as string | null;
    if (p1TableCycleId && p1TableCycleId !== currentSettings.p1TableCycleId) {
      const tab = await getCustomExecutionTab(p1TableCycleId);
      if (!tab?.enabled || !hasP1TargetSuite(tab.suiteNames)) return NextResponse.json({ error: "Select an enabled AP2 A0 execution tab with the target suite." }, { status: 400 });
    }
    const settings: DashboardSettings = {
      showManualAborts: body.showManualAborts,
      p1TableCycleId,
      poolSystems: body.poolSystems,
      weeklyReport: body.weeklyReport,
      weeklyReportUpdate: body.weeklyReportUpdate === true,
      weeklyReportEmail: body.weeklyReportEmail === true,
      weeklyReportSections: weeklyReportSections as WeeklyReportSectionSettings,
      autoDailyReportByCycle: normalizeAutoDailyReportByCycle(autoDailyReportByCycle),
      dailyReportSkippedThroughByCycle: currentSettings.dailyReportSkippedThroughByCycle,
      weeklyReportMode: body.weeklyReportMode,
      executionTime: body.executionTime,
      executionData: typeof body.executionData === "boolean" ? body.executionData : currentSettings.executionData,
      ngaiIdentityTest: typeof body.ngaiIdentityTest === "boolean" ? body.ngaiIdentityTest : currentSettings.ngaiIdentityTest,
      ngaiTestRunData: body.ngaiTestRunData,
    };
    await saveDashboardSettings(settings);
    return NextResponse.json(settings);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save dashboard settings." }, { status: 500 });
  }
}
