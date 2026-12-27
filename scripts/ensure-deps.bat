@echo off
setlocal
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo 请先安装 Node.js 22 或更高版本，然后重新打开工作台。
  echo https://nodejs.org/
  pause
  exit /b 1
)
node -e "for (const [pkg, version] of Object.entries(require('./package.json').dependencies)) if (require('./node_modules/'+pkg+'/package.json').version !== version) process.exit(1); require('@napi-rs/canvas')" >nul 2>&1
if not errorlevel 1 exit /b 0
echo 首次启动或依赖版本发生变更，正在安装锁定的依赖...
call npm.cmd ci --include=optional --ignore-scripts --no-audit --no-fund
if errorlevel 1 (
  echo 依赖安装未完成，请检查网络和 npm 配置后重新启动。
  pause
  exit /b 1
)
exit /b 0
