@echo off
chcp 65001 >nul
cd /d "%~dp0"
call scripts\ensure-deps.bat
if errorlevel 1 exit /b 1
echo 以浏览器模式打开当前工作空间。
node core\studio\server.mjs --open
if errorlevel 1 pause
