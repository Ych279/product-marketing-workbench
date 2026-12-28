import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { requireOutputRoot } from '../core/config.mjs';
import { installedVersion, sha256 } from '../core/update-package.mjs';
import { readDesktopArchive } from '../core/update-archive.mjs';

const rootDir=path.resolve(import.meta.dirname,'..');
try {
  const {values}=parseArgs({options:{'out-root':{type:'string'},webview:{type:'string'}}});
  const root=requireOutputRoot({rootDir,outRootOverride:values['out-root']});
  if (!values.webview || process.platform!=='win32' || process.arch!=='x64') throw new Error('需要 Windows x64 和 --webview 指定的微软 WebView2 x64 独立安装程序。');
  const version=installedVersion(rootDir);
  const desktop=path.join(root,'product-marketing-workbench-'+version+'-desktop-win-x64.zip');
  const installer=path.join(root,'PMW-Setup-x64.exe');
  if (fs.existsSync(installer)) throw new Error('请使用全新发布目录。');
  const bytes=fs.readFileSync(desktop);
  const archive=readDesktopArchive(bytes,version);
  for (const file of ['工作台.exe','runtime/node.exe','app/core/setup.mjs','app/core/workspace-transfer.mjs','app/core/desktop-entries.mjs']) {
    if (!archive.has(file)) throw new Error('缺少安装组件 '+file);
  }
  const webview=fs.realpathSync(values.webview);
  const vendor=sha256(fs.readFileSync(webview));
  // Microsoft Evergreen Standalone Installer x64, https://go.microsoft.com/fwlink/?linkid=2124701
  // Review a new signed redistributable before changing the pinned build.
  if (vendor!=='3676000d661ef2532b384d985c4e508862f3f7c0426a9e7c66895c28d9f0c8ac') throw new Error('WebView2 运行时与本次审核的离线版本不一致。');
  const bin=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  execFileSync(bin,['-NoProfile','-NonInteractive','-Command',
    "$s=Get-AuthenticodeSignature -LiteralPath $env:PMW_WV_INSTALLER; if($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notlike 'CN=Microsoft Corporation,*'){throw 'Invalid Microsoft signature'}"],
    {env:{...process.env,PSModulePath:path.join(path.dirname(bin),'Modules'),PMW_WV_INSTALLER:webview},windowsHide:true});
  const src=path.join(root,'desktop-build','SetupInfo.cs');
  fs.writeFileSync(src,'internal static class Build { public const string Version="'+version+'", DesktopHash="'+sha256(bytes)+'", WebViewHash="'+vendor+'"; }\n');
  execFileSync(path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),
    ['/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+','/win32icon:desktop-build/workbench.ico',
      '/out:'+path.basename(installer),'/resource:'+path.basename(desktop)+',desktop','/resource:'+webview+',webview',
      ...['System.dll','System.Windows.Forms.dll','System.Drawing.dll','System.IO.Compression.dll'].map(file=>'/reference:'+file),
      src,path.join(import.meta.dirname,'desktop','Setup.cs')],{cwd:root,windowsHide:true,stdio:'inherit'});
  const setup=fs.readFileSync(installer);
  console.log(JSON.stringify({version,installer,size:setup.length,sha256:sha256(setup)}));
} catch(error) {
  console.error(error.message);
  process.exitCode=error.code==='OUTPUT_PATH_REQUIRED'?2:1;
}
