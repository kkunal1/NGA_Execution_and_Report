import { createTransport } from "nodemailer";
import type { WeeklyReport } from "./weekly-report";
import { renderWeeklyReportEmailHtml, weeklyReportEmailFilename, weeklyReportEmailSignatureText, weeklyReportEmailSubject } from "./weekly-report-email";
import { renderTemporaryTestEmailBodyServer } from "./temporary-test-email-server";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REPORT_COPY_EMAIL = "krishna.kunal@intel.com";

export function parseEmailAddressList(value: string, fieldName: string, required = false): string[] {
  const addresses = value.split(",").map((address) => address.trim()).filter(Boolean);
  if (required && !addresses.length) throw new Error(`Enter at least one ${fieldName} email address.`);
  if (addresses.length > 50) throw new Error(`Enter no more than 50 ${fieldName} email addresses.`);
  for (const address of addresses) {
    if (!EMAIL_PATTERN.test(address)) throw new Error(`Invalid ${fieldName} email address: ${address}`);
  }
  return addresses;
}

export async function sendWeeklySmtpReport(senderEmail: string, password: string, recipientInput: string, ccInput: string, report: WeeklyReport, subjectTemplate?: string) {
  const sender = senderEmail.trim();
  const host = process.env.MAIL_SMTP_HOST?.trim() || "SMTPAUTH.INTEL.COM";
  const port = Number(process.env.MAIL_SMTP_PORT || 587);
  const recipients = parseEmailAddressList(recipientInput, "recipient", true);
  const cc = [REPORT_COPY_EMAIL, ...parseEmailAddressList(ccInput, "CC")];
  if (!EMAIL_PATTERN.test(sender)) throw new Error("Enter a valid sender email address.");
  if (!password.trim()) throw new Error("Enter your SMTP password.");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("MAIL_SMTP_PORT must be a valid port number.");

  const from = report.from.slice(0, 10);
  const toDate = report.to.slice(0, 10);
  const subject = weeklyReportEmailSubject(report, subjectTemplate);
  const filename = weeklyReportEmailFilename(report, subjectTemplate);
  const attempted = report.latestPassed + report.latestFailed + report.latestRerunPendingRunning;
  const reportHtml = renderWeeklyReportEmailHtml(report);
  const emailBodyHtml = renderWeeklyReportEmailHtml(report, { showYetToAttempt: false });
  const transporter = createTransport({
    host,
    port,
    secure: false,
    requireTLS: true,
    auth: { user: sender, pass: password },
    tls: { minVersion: "TLSv1.2" },
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 60_000,
  });

  try {
    const result = await transporter.sendMail({
      from: sender,
      to: recipients,
      cc,
      subject,
      text: `Weekly Report for ${from} to ${toDate}. Recipients: ${recipients.join(", ")}. Suites: ${report.suites.join(", ")}. Attempted: ${attempted}; passed: ${report.latestPassed}; failed: ${report.latestFailed}. The formatted report is included below and attached.${weeklyReportEmailSignatureText}`,
      html: emailBodyHtml,
      attachments: [{
        filename,
        content: reportHtml,
        contentType: "text/html; charset=utf-8",
      }],
    });
    if (!result.accepted.length) throw new Error("The SMTP server did not accept the message for delivery.");
    return { sentTo: recipients.join(", "), filename };
  } finally {
    transporter.close();
  }
}

export async function sendTemporaryTestEmail(senderEmail: string, password: string, recipientInput: string, cycleId = "f0c0d2e1dbcc49da8d614fbd73df5757") {
  const sender = senderEmail.trim();
  const recipients = parseEmailAddressList(recipientInput, "recipient", true);
  const host = process.env.MAIL_SMTP_HOST?.trim() || "SMTPAUTH.INTEL.COM";
  const port = Number(process.env.MAIL_SMTP_PORT || 587);
  if (!EMAIL_PATTERN.test(sender)) throw new Error("Enter a valid sender email address.");
  if (!password.trim()) throw new Error("Enter your SMTP password.");
  if (recipients.length !== 1) throw new Error("Enter exactly one test recipient.");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("MAIL_SMTP_PORT must be a valid port number.");
  const cycleName = cycleId === "b0" ? "DMR AP1 PV B0 Execution" : cycleId === "b2" ? "DMR AP1 PV B2 Execution" : cycleId === "f0c0d2e1dbcc49da8d614fbd73df5757" ? "DMR AP2 VV A0 Execution" : "DMR Selected Execution Cycle";
  const subject = `[TEST] ${cycleName} Report Layout`;
  const filename = `TEST ${cycleName} Report.html`;
  const html = renderTemporaryTestEmailBodyServer(cycleId);
  const attachmentHtml = html;
  const transporter = createTransport({
    host, port, secure: false, requireTLS: true,
    auth: { user: sender, pass: password },
    tls: { minVersion: "TLSv1.2" },
    connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000,
  });
  try {
    const result = await transporter.sendMail({
      from: sender,
      to: recipients[0],
      subject,
      text: "TEST EMAIL - AP2 execution report layout. The formatted report is included below and attached. Report values are from the latest saved AP2 snapshot.",
      html,
      attachments: [{ filename, content: attachmentHtml, contentType: "text/html; charset=utf-8" }],
    });
    if (!result.accepted.length) throw new Error("The SMTP server did not accept the test message.");
    return { sentTo: recipients[0], filename };
  } finally {
    transporter.close();
  }
}