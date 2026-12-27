@echo off
chcp 65001 >nul
cd /d "%~dp0"
node core\desktop-bridge.mjs
if not errorlevel 1 exit /b 0
echo 正在打开浏览器备用入口，保留原有配置和资料。
call "工作台-浏览器版.bat"
