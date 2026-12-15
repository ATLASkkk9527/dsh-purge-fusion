@echo off
chcp 65001 >nul
setlocal EnableExtensions
set "DIR=%~dp0"
set "SCRIPT=%DIR%oneclick-install.cjs"

if not exist "%SCRIPT%" (
  echo [x] oneclick-install.cjs not found next to this file.
  pause
  exit /b 2
)

set "NODE="
where node >nul 2>nul && set "NODE=node"

if not defined NODE (
  for %%B in ("%LOCALAPPDATA%\Programs\DeepSeek Harness" "%ProgramFiles%\DeepSeek Harness" "%ProgramFiles(x86)%\DeepSeek Harness") do (
    if not defined NODE if exist "%%~B\resources\runtime" (
      for /r "%%~B\resources\runtime" %%N in (node.exe) do (
        if not defined NODE if exist "%%~N" set "NODE=%%~N"
      )
    )
  )
)

if not defined NODE (
  for %%B in ("%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe" "%ProgramFiles%\DeepSeek Harness\DeepSeek Harness.exe") do (
    if not defined NODE if exist "%%~B" set "ELECTRON_RUN_AS_NODE=1" & set "NODE=%%~B"
  )
)

if not defined NODE (
  echo [x] Node runtime not found. Install DSH Desktop first, or run:
  echo     node oneclick-install.cjs --tgz ^<path^>
  pause
  exit /b 2
)

echo Using runtime: %NODE%
"%NODE%" "%SCRIPT%" %*
set "CODE=%ERRORLEVEL%"
echo.
if "%CODE%"=="0" (
  echo [ok] Installed. Next: open DSH - Purge panel - Apply, then fully restart DSH.
) else (
  echo [x] Installer exit code %CODE%.
)
pause
exit /b %CODE%
