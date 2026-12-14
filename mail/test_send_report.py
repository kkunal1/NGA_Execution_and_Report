from email import message_from_string
import os
from pathlib import Path
import smtplib
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, call, patch

from mail import send_report


class RelayTests(unittest.TestCase):
    def setUp(self):
        self.smtp_patcher = patch("mail.send_report.smtplib.SMTP")
        self.smtp_factory = self.smtp_patcher.start()
        self.addCleanup(self.smtp_patcher.stop)
        self.smtp = self.smtp_factory.return_value.__enter__.return_value
        self.smtp.sendmail.return_value = {}

    def test_passwordless_envelope_and_html(self):
        recipients = send_report.parse_recipients(" one@example.invalid; two@example.invalid, , ")
        cc = send_report.parse_recipients(" copy@example.invalid ")
        send_report.send_relay("sender@example.invalid", recipients, cc, "Report", "<p>Daily report</p>")
        self.smtp_factory.assert_called_once_with("smtp.intel.com", 25, timeout=60)
        sender, envelope, raw = self.smtp.sendmail.call_args.args
        self.assertEqual(sender, "sender@example.invalid")
        self.assertEqual(envelope, recipients + cc)
        message = message_from_string(raw)
        self.assertEqual(message.get_content_type(), "multipart/alternative")
        self.assertEqual(message["To"], ", ".join(recipients))
        self.assertEqual(message["Cc"], cc[0])
        self.assertEqual(message.get_payload(0).get_content_type(), "text/html")
        self.smtp.login.assert_not_called()
        self.smtp.starttls.assert_not_called()

    def test_authentication_and_sender_fallback(self):
        send_report.send_relay("", ["to@example.invalid"], [], "Report", "<p>Report</p>", username="user@example.invalid", password="secret")
        self.assertEqual(self.smtp.method_calls[:4], [call.ehlo(), call.starttls(), call.ehlo(), call.login("user@example.invalid", "secret")])
        self.assertEqual(self.smtp.sendmail.call_args.args[0], "user@example.invalid")

    def test_partial_credentials_do_not_authenticate_and_sender_falls_back_to_recipient(self):
        send_report.send_relay("", ["to@example.invalid"], [], "Report", "<p>Report</p>", password="secret")
        self.smtp.login.assert_not_called()
        self.smtp.starttls.assert_not_called()
        self.assertEqual(self.smtp.sendmail.call_args.args[0], "to@example.invalid")

    def test_rejected_recipients_raise(self):
        self.smtp.sendmail.return_value = {"to@example.invalid": (550, b"refused")}
        with self.assertRaises(smtplib.SMTPRecipientsRefused):
            send_report.send_relay("sender@example.invalid", ["to@example.invalid"], [], "Report", "<p>Report</p>")

    def test_cli_generates_report_before_send(self):
        config = {"MAIL_FROM": "sender@example.invalid", "MAIL_TO": "one@example.invalid", "MAIL_CC": "copy@example.invalid", "MAIL_REPORT_CYCLE": "b2"}
        with patch.dict(os.environ, config, clear=True), patch.object(send_report, "load_config"), patch.object(send_report, "report_command", return_value=Mock(stdout="<p>Report</p>")) as report:
            self.assertEqual(send_report.main(["--date", "2020-01-02"]), 0)
        report.assert_called_once_with("b2", "2020-01-02")
        self.assertEqual(self.smtp.sendmail.call_args.args[1], ["one@example.invalid", "copy@example.invalid"])
        self.smtp.login.assert_not_called()

    def test_missing_to_and_sender_do_not_generate_or_send(self):
        for config in ({}, {"MAIL_TO": "to@example.invalid"}):
            with self.subTest(config=config), patch.dict(os.environ, config, clear=True), patch.object(send_report, "load_config"), patch.object(send_report, "report_command") as report, self.assertLogs(send_report.LOGGER, level="ERROR"):
                self.assertEqual(send_report.main([]), 1)
                report.assert_not_called()
        self.smtp_factory.assert_not_called()

    def test_invalid_cycle_fails_without_sending(self):
        config = {"MAIL_FROM": "sender@example.invalid", "MAIL_TO": "to@example.invalid", "MAIL_REPORT_CYCLE": "missing"}
        failure = subprocess.CalledProcessError(2, ["node"])
        with patch.dict(os.environ, config, clear=True), patch.object(send_report, "load_config"), patch.object(send_report, "report_command", side_effect=failure), self.assertLogs(send_report.LOGGER, level="ERROR") as logs:
            self.assertEqual(send_report.main(["--date", "2020-01-02"]), 1)
        self.assertIn("MAIL_REPORT_CYCLE does not match", " ".join(logs.output))
        self.smtp_factory.assert_not_called()

    def test_authentication_failure_does_not_log_password(self):
        config = {"MAIL_FROM": "sender@example.invalid", "MAIL_TO": "to@example.invalid", "MAIL_REPORT_CYCLE": "b2", "SMTP_USER": "user@example.invalid", "SMTP_PASSWORD": "private-test-password"}
        self.smtp.login.side_effect = smtplib.SMTPAuthenticationError(535, b"private-test-password")
        with patch.dict(os.environ, config, clear=True), patch.object(send_report, "load_config"), patch.object(send_report, "report_command", return_value=Mock(stdout="<p>Report</p>")), self.assertLogs(send_report.LOGGER, level="ERROR") as logs:
            self.assertEqual(send_report.main(["--date", "2020-01-02"]), 1)
        self.assertNotIn("private-test-password", " ".join(logs.output))
        self.smtp.sendmail.assert_not_called()

    def test_environment_precedence(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".env").write_text("MAIL_TO=base@example.invalid\nMAIL_CC=base-copy@example.invalid\n", encoding="utf-8")
            (root / ".env.local").write_text("MAIL_TO=local@example.invalid\nMAIL_CC=local-copy@example.invalid\n", encoding="utf-8")
            with patch.dict(os.environ, {"MAIL_TO": "process@example.invalid"}, clear=True), patch.object(send_report, "ROOT", root):
                send_report.load_config()
                self.assertEqual(os.environ["MAIL_TO"], "process@example.invalid")
                self.assertEqual(os.environ["MAIL_CC"], "local-copy@example.invalid")


if __name__ == "__main__":
    unittest.main()