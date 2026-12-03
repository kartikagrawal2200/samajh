@echo off
setlocal
set "APP_URL=http://localhost:5500"

if exist "%~dp0samajh_app.pyw" (
  where pyw >nul 2>nul && (start "" pyw "%~dp0samajh_app.pyw" & exit /b 0)
  where pythonw >nul 2>nul && (start "" pythonw "%~dp0samajh_app.pyw" & exit /b 0)
  if exist "%LOCALAPPDATA%\Python\bin\pythonw.exe" (
    start "" "%LOCALAPPDATA%\Python\bin\pythonw.exe" "%~dp0samajh_app.pyw"
    exit /b 0
  )
)

set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"

if exist "%EDGE%" (
  start "" "%EDGE%" --app=%APP_URL%
) else if exist "%CHROME%" (
  start "" "%CHROME%" --app=%APP_URL%
) else (
  start "" "%APP_URL%"
)
