@echo off
setlocal
pushd "%~dp0.."
if not exist ".venv\Scripts\python.exe" (
  echo Python virtual environment not found. See README for setup. 1>&2
  popd
  exit /b 1
)
".venv\Scripts\python.exe" "mail\send_report.py" %*
set "report_exit_code=%ERRORLEVEL%"
popd
exit /b %report_exit_code%