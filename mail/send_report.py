import argparse
from datetime import date, datetime, timedelta, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
import logging
import os
from pathlib import Path
import smtplib
import subprocess


ROOT = Path(__file__).resolve().parent.parent
LOGGER = logging.getLogger("daily_report_mail")
IST = timezone(timedelta(hours=5, minutes=30))


def parse_recipients(value: str) -> list[str]:
    return [address.strip() for address in value.replace(",", ";").split(";") if address.strip()]


def send_relay(
    sender: str,
    recipients: list[str],
    cc: list[str],
    subject: str,
    html_body: str,
    host: str = "smtp.intel.com",
    port: int = 25,
    username: str = "",
    password: str = "",
) -> None:
    if not recipients:
        raise ValueError("MAIL_TO must contain at least one recipient")
    sender = sender.strip() or username.strip() or recipients[0]
    message = MIMEMultipart("alternative")
    message["From"] = sender
    message["To"] = ", ".join(recipients)
    if cc:
        message["Cc"] = ", ".join(cc)
    message["Subject"] = subject
    message.attach(MIMEText(html_body, "html", "utf-8"))

    with smtplib.SMTP(host, port, timeout=60) as smtp:
        if username and password:
            smtp.ehlo()
            smtp.starttls()
            smtp.ehlo()
            smtp.login(username, password)
        refused = smtp.sendmail(sender, recipients + cc, message.as_string())
        if refused:
            raise smtplib.SMTPRecipientsRefused(refused)


def load_config() -> None:
    from dotenv import load_dotenv

    load_dotenv(ROOT / ".env.local", override=False)
    load_dotenv(ROOT / ".env", override=False)


def report_command(*arguments: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["node", "--use-system-ca", "--import", "tsx", "scripts/render-daily-email.mjs", *arguments],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Send a completed daily report through SMTP.")
    parser.add_argument("--date", help="Completed IST report date (YYYY-MM-DD); defaults to yesterday.")
    parser.add_argument("--list-cycles", action="store_true", help="List available report cycle IDs and exit.")
    args = parser.parse_args(argv)
    try:
        load_config()
        if args.list_cycles:
            print(report_command("--list-cycles").stdout, end="")
            return 0

        recipients = parse_recipients(os.getenv("MAIL_TO", ""))
        if not recipients:
            raise ValueError("MAIL_TO must contain at least one recipient")
        sender = os.getenv("MAIL_FROM", "").strip()
        if not sender:
            raise ValueError("MAIL_FROM is required to enable the relay sender")
        cycle_id = os.getenv("MAIL_REPORT_CYCLE", "").strip()
        if not cycle_id:
            raise ValueError("MAIL_REPORT_CYCLE is required; run with --list-cycles to see available IDs")
        try:
            port = int(os.getenv("SMTP_PORT", "25").strip() or "25")
        except ValueError:
            raise ValueError("SMTP_PORT must be a number between 1 and 65535") from None
        if not 1 <= port <= 65535:
            raise ValueError("SMTP_PORT must be between 1 and 65535")

        today = datetime.now(IST).date()
        try:
            report_date = date.fromisoformat(args.date) if args.date else today - timedelta(days=1)
            if args.date and report_date.isoformat() != args.date:
                raise ValueError
        except ValueError:
            raise ValueError("Report date must use YYYY-MM-DD") from None
        if report_date >= today:
            raise ValueError("Report date must be a completed IST day before today")
        try:
            html_body = report_command(cycle_id, report_date.isoformat()).stdout
        except subprocess.CalledProcessError as error:
            if error.returncode == 2:
                raise ValueError("MAIL_REPORT_CYCLE does not match an available report cycle") from None
            raise RuntimeError("Daily report generation failed; check the project configuration and NGAi connection") from None
        if not html_body.strip():
            raise RuntimeError("Daily report generation returned an empty report")
        prefix = os.getenv("MAIL_SUBJECT_PREFIX", "").strip() or "Daily Execution Report"
        try:
            send_relay(
                sender=sender,
                recipients=recipients,
                cc=parse_recipients(os.getenv("MAIL_CC", "")),
                subject=f"{prefix} - {report_date.isoformat()}",
                html_body=html_body,
                host=os.getenv("SMTP_HOST", "").strip() or "smtp.intel.com",
                port=port,
                username=os.getenv("SMTP_USER", "").strip(),
                password=os.getenv("SMTP_PASSWORD", ""),
            )
        except smtplib.SMTPException:
            raise RuntimeError("SMTP relay rejected the message or authentication") from None
        LOGGER.info("Report sent.")
        return 0
    except Exception:
        LOGGER.exception("Daily report email failed.")
        return 1


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    raise SystemExit(main())