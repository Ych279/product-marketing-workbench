@echo off
chcp 65001 >nul
cd /d "%~dp0"
call scripts\ensure-deps.bat
if errorlevel 1 exit /b 1
node core\interactive.mjs
if %ERRORLEVEL% NEQ 0 pause
