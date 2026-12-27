@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 请先保存工作，关闭工作台启动窗口和 MCP 进程，再继续更新。
pause
if exist ".git" goto :git
(
  node core\update.mjs
  if errorlevel 1 (
    pause
    exit /b 1
  )
  pause
  exit /b 0
)

:git
git diff --quiet HEAD --
if errorlevel 1 (
  echo 请先保存 Git 中未提交的更改，包括自定义模板与配置，再更新。
  pause
  exit /b 1
)
(
  git pull --ff-only
  if not errorlevel 1 call npm.cmd ci --include=optional --ignore-scripts --no-audit --no-fund
  if not errorlevel 1 node core\doctor.mjs
  if errorlevel 1 (
    echo 更新未完成，请检查上方错误。
    pause
    exit /b 1
  )
  echo 更新完成，正在打开桌面版。
  call "工作台.bat"
  exit /b 0
)
