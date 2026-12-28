import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { createCanvas } from '@napi-rs/canvas';
import { requireOutputRoot } from '../core/config.mjs';
import { sha256 } from '../core/update-package.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');
const sdk = '1.0.4402.50';
const sdkDigest = 'ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b';
const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
async function download(url, target, expected) {
  if (!fs.existsSync(target)) {
    const reply = await fetch(url, { signal: AbortSignal.timeout(120000), redirect: 'error' });
    if (!reply.ok) throw new Error('下载编译组件失败，HTTP ' + reply.status);
    const bytes = Buffer.from(await reply.arrayBuffer());
    if (expected && sha256(bytes) !== expected) throw new Error('组件校验失败');
    fs.writeFileSync(target, bytes, { flag: 'wx' });
  }
  if (expected && sha256(fs.readFileSync(target)) !== expected) throw new Error('组件与内置校验值不符，请检查 ' + target);
}

function makeIcon() {
  const sizes = [16, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  const icons = sizes.map((size, i) => {
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext('2d');
    ctx.scale(size / 64, size / 64);
    ctx.beginPath(); ctx.roundRect(1, 1, 62, 62, 14);
    ctx.fillStyle = '#141b26'; ctx.fill();
    ctx.strokeStyle = '#efc77d'; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(12,18); ctx.lineTo(22,47); ctx.lineTo(32,24); ctx.lineTo(42,47); ctx.lineTo(52,18); ctx.stroke();
    const png = canvas.toBuffer('image/png');
    const b = 6 + i * 16;
    header[b] = header[b+1] = size % 256;
    header.writeUInt16LE(1,b+4); header.writeUInt16LE(32,b+6);
    header.writeUInt32LE(png.length,b+8); header.writeUInt32LE(offset,b+12);
    offset += png.length;
    return png;
  });
  return Buffer.concat([header, ...icons]);
}

try {
  const dest = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] });
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('需要在 Windows x64 中编译。');
  const out = path.join(dest,'desktop-build');
  fs.mkdirSync(out,{ recursive: true });
  const windows = process.env.SystemRoot;
  const pack = path.join(out,'webview2.nupkg');
  const run = (file, args) => execFileSync(file, args, { cwd: out, windowsHide: true, stdio: 'inherit' });
  await download('https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/' + sdk + '/microsoft.web.webview2.' + sdk + '.nupkg', pack, sdkDigest);
  const license = path.join(out,'node-' + process.version + '-LICENSE');
  await download('https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE', license);
  fs.copyFileSync(license,path.join(out,'node-LICENSE'));
  const components = ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll'];
  run(path.join(windows,'System32','tar.exe'), ['-xf',pack, 'LICENSE.txt','NOTICE.txt',
    'runtimes/win-x64/native/WebView2Loader.dll',...components.map(n=>'lib/net462/'+n)]);
  for (const dll of components) fs.copyFileSync(path.join(out,'lib','net462',dll),path.join(out,dll));
  fs.copyFileSync(path.join(out,'runtimes/win-x64/native/WebView2Loader.dll'),path.join(out,'WebView2Loader.dll'));
  fs.writeFileSync(path.join(out,'WebView2-LICENSE.txt'),['LICENSE.txt','NOTICE.txt'].map(file=>fs.readFileSync(path.join(out,file),'utf8')).join('\r\n\r\n'));
  fs.writeFileSync(path.join(out,'workbench.ico'),makeIcon());
  run(path.join(windows,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+','/win32icon:workbench.ico','/out:工作台.exe',
     ...['System.dll','System.Drawing.dll','System.Windows.Forms.dll','System.IO.Compression.dll','System.Web.Extensions.dll',...components].map(n=>'/reference:'+n),
     path.join(import.meta.dirname,'desktop','Stable.cs'),
     path.join(import.meta.dirname,'desktop','Workbench.cs')]);
  console.log('桌面窗口已编译',out);
} catch (error) {
  console.error(error.message);
  process.exitCode = error.code === 'OUTPUT_PATH_REQUIRED' ? 2 : 1;
}
