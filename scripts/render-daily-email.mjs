import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());
console.log = console.error;
console.info = console.error;

try {
  const cyclesModule = await import("../src/lib/weekly-report-cycles.ts");
  const cycles = cyclesModule.default ?? cyclesModule;
  if (process.argv[2] === "--list-cycles") {
    for (const cycle of await cycles.listWeeklyReportCycles()) {
      process.stdout.write(`${cycle.id}\t${cycle.name}\n`);
    }
  } else {
    const cycle = await cycles.getWeeklyReportCycle(process.argv[2]);
    if (!cycle) {
      console.error("Report cycle not found.");
      process.exitCode = 2;
    } else {
      const workWeeksModule = await import("../src/lib/work-weeks.ts");
      const serviceModule = await import("../src/lib/weekly-report-service.ts");
      const emailModule = await import("../src/lib/weekly-report-email.ts");
      const { getISTDayRange } = workWeeksModule.default ?? workWeeksModule;
      const { generateCompleteWeeklyReport } = serviceModule.default ?? serviceModule;
      const { renderWeeklyReportEmailHtml } = emailModule.default ?? emailModule;
      const { from, to } = getISTDayRange(process.argv[3]);
      const report = await generateCompleteWeeklyReport(cycle.suiteNames, from, to, { id: cycle.id, name: cycle.name });
      process.stdout.write(renderWeeklyReportEmailHtml(report));
    }
  }
} catch {
  console.error("Daily report generation failed. Check project configuration and NGAi connectivity.");
  process.exitCode = 1;
}