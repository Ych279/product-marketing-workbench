@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 请保存并关闭旧工作台和 MCP 进程。升级将备份程序并保留本机配置、产品与自定义模板。
echo 请在弹窗中选择旧版工作台.bat 所在的文件夹，取消即可退出。
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo 请先安装 Node.js 22 或更高版本。
  pause
  exit /b 1
)
node core\update.mjs --upgrade-old
if errorlevel 1 (
  pause
  exit /b 1
)
pause
