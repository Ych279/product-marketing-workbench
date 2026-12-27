import fs from 'node:fs';
import path from 'node:path';

export function findLocalBrowser() {
  const candidates = [
    process.env.PMW_DESKTOP_WORKSPACE && !path.isAbsolute(process.env.BROWSER_PATH || '')
      ? undefined : process.env.BROWSER_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function requireLocalBrowser() {
  const p = findLocalBrowser();
  if (!p) {
    throw new Error('未检测到本机 Chrome 或 Edge 浏览器，可通过环境变量 BROWSER_PATH 指定路径。');
  }
  return p;
}
