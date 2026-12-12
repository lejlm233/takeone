@echo off
rem takeone launcher (headless): double-click runs the UI without a lingering console window.
rem Chain: this visible window shows a small progress splash, then bootstraps a .vbs
rem which re-runs this same file hidden (TAKEONE_HEADLESS=1) with stdout/stderr
rem going to %APPDATA%\takeone\dev.log. The splash polls that log and closes itself
rem as soon as the loopback API is up; on failure it stays and shows the reason.
rem The splash is optional: if mshta is unavailable, startup continues silently.
rem To watch live output instead, run "npm run dev" in a terminal yourself.
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=

rem npm must exist before going headless, otherwise the user gets a silent failure
where npm >nul 2>nul
if errorlevel 1 (
  echo [takeone] npm not found. Install Node.js 20.19+ or 22.12+ first, then run this file again.
  pause
  exit /b 1
)

rem the log dir must exist before the hidden window redirects into it
if not exist "%APPDATA%\takeone" mkdir "%APPDATA%\takeone"

if "%TAKEONE_HEADLESS%"=="1" goto :headless

rem ---- bootstrap: show progress, then spawn a hidden copy and leave at once ----
rem Clear the log BEFORE the splash opens: runner.cmd truncates it again, but the
rem splash must never read a stale "loopback api on" from the previous run.
> "%APPDATA%\takeone\dev.log" echo [takeone] launcher started at %date% %time%
if exist "%~dp0scripts\start-splash.hta" (
  where mshta >nul 2>nul && start "" mshta.exe "%~dp0scripts\start-splash.hta"
)

rem runner.cmd carries the redirection (plain bat syntax, no cmd /c quoting traps);
rem the vbs just runs one quoted path, the one form cmd /c never mangles.
set "RUNNER=%TEMP%\takeone-headless-runner.cmd"
> "%RUNNER%" echo @echo off
>> "%RUNNER%" echo set TAKEONE_HEADLESS=1
>> "%RUNNER%" echo call "%~f0" ^> "%APPDATA%\takeone\dev.log" 2^>^&1

set "VBS=%TEMP%\takeone-headless.vbs"
> "%VBS%" echo Set sh = CreateObject("WScript.Shell")
>> "%VBS%" echo sh.CurrentDirectory = "%~dp0."
>> "%VBS%" echo sh.Run "cmd /c ""%RUNNER%""", 0, False

wscript "%VBS%"
exit /b 0

:headless
rem ---- hidden window: everything below lands in %APPDATA%\takeone\dev.log ----
if not exist node_modules (
  echo [%date% %time%] [takeone] first run: installing dependencies, please wait...
  call npm install
  if errorlevel 1 (
    echo [%date% %time%] [takeone] npm install failed. See the log tail above for the reason.
    exit /b 1
  )
  echo [%date% %time%] [takeone] npm install done
)

echo [%date% %time%] [takeone] starting UI + backend (headless; log = %APPDATA%\takeone\dev.log)
echo [takeone] the API port is printed below once the backend is ready.
call npm run dev
set "DEV_EXIT=%errorlevel%"
echo [%date% %time%] [takeone] dev process exited with code %DEV_EXIT%
if not "%DEV_EXIT%"=="0" echo [%date% %time%] [takeone] startup failed - see the log above
