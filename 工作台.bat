@echo off
chcp 65001 >nul
cd /d "%~dp0"
call scripts\ensure-deps.bat
if errorlevel 1 exit /b 1
echo 正在启动个人产品营销工作台可视化界面（将自动打开浏览器）...
node core\studio\server.mjs --open
if %ERRORLEVEL% NEQ 0 pause
