@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ========================================================
echo   产品营销工作台 — 从 GitHub 拉取最新功能更新
echo ========================================================
echo.
git status -s
echo.
echo [1/3] 正在执行 git pull --ff-only 拉取最新代码...
git pull --ff-only
if %ERRORLEVEL% NEQ 0 (
  echo.
  echo [提示] 拉取未成功，请检查是否已绑定 GitHub 远程仓库或本地存在未提交修改。
  pause
  exit /b 1
)

echo.
echo [2/3] 同步锁定版本的依赖...
call npm.cmd ci --ignore-scripts --no-audit --no-fund
if errorlevel 1 goto :failed

echo.
echo [3/3] 执行环境自检...
node core\doctor.mjs
if errorlevel 1 goto :failed
echo.
echo ✅ 工作台已更新至最新版本！
pause
exit /b 0

:failed
echo 更新未完成，请检查上方错误。
pause
exit /b 1
