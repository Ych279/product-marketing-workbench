import { createHash } from 'node:crypto';
import { networkError, withUpdateConnection } from './update-network.mjs';
import { desktopZipLimit } from './update-archive.mjs';

const repo = 'Ych279/product-marketing-workbench';
const api = 'https://api.github.com/repos/' + repo + '/releases/latest';
const releases = 'https://github.com/' + repo + '/releases';
const assetHosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
export const maxArchive = 32 * 1024 * 1024;
const maxMetadata = 1024 * 1024;

function parts(version) {
  const values = typeof version === 'string' ? version.split('.') : [];
  if (values.length !== 3 || !values.every(v => /^(0|[1-9]\d{0,8})$/.test(v))) {
    throw new Error('版本号格式异常，请确认安装的是正式版。');
  }
  return values.map(Number);
}

export function compareVersions(left, right) {
  const a = parts(left);
  const b = parts(right);
  return Math.sign(a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
}

export function packageInfo(version) {
  parts(version);
  const name = 'product-marketing-workbench-' + version + '-windows.zip';
  return {
    name, url: releases + '/download/v' + version + '/' + name,
    releaseUrl: releases + '/tag/v' + version,
    digestUrl: 'https://api.github.com/repos/' + repo + '/releases/tags/v' + version,
  };
}

function desktopName(version) {
  return 'product-marketing-workbench-' + version + '-desktop-win-x64.zip';
}

function validatePackage({ version, url, size, sha256 }, desktop = false) {
  const expected = desktop ? releases + '/download/v' + version + '/' + desktopName(version) : packageInfo(version).url;
  if (url !== expected) throw new Error('更新包来源与官方仓库不一致，已取消更新。');
  const limit = desktop ? desktopZipLimit : maxArchive;
  if (!Number.isSafeInteger(size) || size <= 0 || size > limit) {
    throw new Error('更新包大小异常，应在 ' + (limit / 1024 ** 2) + ' MiB 以内。');
  }
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('GitHub 未提供有效的 SHA-256 校验值，已取消更新。');
  }
}

function redirectTarget(location) {
  let target;
  try { target = new URL(location); } catch {}
  if (!target || target.protocol !== 'https:' || target.port || target.username ||
      target.password || !assetHosts.has(target.hostname)) {
    throw new Error('更新包下载跳转到非官方地址，已取消更新。');
  }
  return target.href;
}

// A single timeout covers the entire redirect chain and the streamed body.
// Bound the bytes actually received even when Content-Length is absent or wrong.
async function readBytes(fetchImpl, url, limit, kind, connection) {
  const metadata = kind === 'metadata';
  const probe = kind === 'probe';
  const signal = AbortSignal.timeout(metadata || probe ? 12_000 : kind === 'desktop' ? 300_000 : 60_000);
  const headers = {
    'User-Agent': 'product-marketing-workbench',
    Accept: metadata ? 'application/vnd.github+json' : 'application/octet-stream',
  };
  if (probe) headers.Range = 'bytes=0-0';
  const connectionError = err => {
    const error = networkError(err, signal, connection && connection.proxy !== 'direct');
    if (signal.aborted || ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(err?.cause?.code)) error.timedOut = true;
    return error;
  };
  for (let hops = 0; ; hops++) {
    let response;
    try {
      response = await fetchImpl(url, { headers, signal, redirect: 'manual', credentials: 'omit' });
    } catch (err) {
      throw connectionError(err);
    }
    const { status, body } = response;
    if (probe && (status === 206 || status === 200) && body) {
      await body.cancel().catch(() => {});
      return;
    }
    if (status !== 200 || !body) {
      await body?.cancel().catch(() => {});
      if (!metadata && [301, 302, 303, 307, 308].includes(status)) {
        if (hops >= 3) throw new Error('更新包下载跳转过多，请稍后重试。');
        url = redirectTarget(response.headers.get('location'));
        continue;
      }
      if (status === 403 || status === 429) throw new Error('GitHub 暂时限制访问，请稍后重试。');
      if (status === 407) throw new Error('代理要求身份验证，请检查代理设置。');
      throw new Error('GitHub 请求失败（HTTP ' + status + '），请稍后重试。');
    }
    const tooLarge = new Error('GitHub 返回的数据超出大小限制，已取消更新。');
    if (Number(response.headers.get('content-length')) > limit) {
      await body.cancel().catch(() => {});
      throw tooLarge;
    }
    const bytes = Buffer.alloc(limit);
    let length = 0;
    try {
      for await (const chunk of body) {
        if (length + chunk.length > limit) throw tooLarge;
        bytes.set(chunk, length);
        length += chunk.length;
      }
    } catch (err) {
      if (err === tooLarge) throw err;
      throw connectionError(err);
    }
    return bytes.subarray(0, length);
  }
}

async function releaseData(address, options) {
  const bytes = await withUpdateConnection(options, fetchImpl =>
    readBytes(fetchImpl, address, maxMetadata, 'metadata', options.connection));
  let data;
  try { data = JSON.parse(bytes.toString('utf8')); } catch {}
  if (data?.draft !== false || data?.prerelease !== false ||
      typeof data.tag_name !== 'string' || !data.tag_name.startsWith('v') || !Array.isArray(data.assets)) {
    throw new Error('未能获取 GitHub 正式版信息，请稍后重试。');
  }
  return data;
}

export async function getLatestRelease(options = {}) {
  const data = await releaseData(api, options);
  const version = data.tag_name.slice(1);
  const { releaseUrl } = packageInfo(version);
  // Desktop releases have a separate runtime and cannot use the browser ZIP installer.
  if (options.desktop) {
    const matches = data.assets.filter(asset => asset?.name === desktopName(version) && asset.state === 'uploaded');
    if (matches.length === 1 || compareVersions(version, '3.0.0') < 0) return { version, releaseUrl };
    throw new Error('桌面版更新包还未就绪，请稍后再检查。');
  }
  return selectRelease(data.assets, version, false);
}

function selectRelease(assets, version, desktop) {
  const { name: windowsName, releaseUrl } = packageInfo(version);
  const name = desktop ? desktopName(version) : windowsName;
  const matches = assets.filter(asset => asset?.name === name);
  if (matches.length !== 1 || ((desktop || matches[0].state) && matches[0].state !== 'uploaded')) {
    throw new Error('正式版 Windows 更新包尚未就绪，请稍后重试。');
  }
  const asset = matches[0];
  const release = {
    version, releaseUrl,
    url: asset.browser_download_url, size: asset.size,
    sha256: typeof asset.digest === 'string'
      ? /^sha256:([0-9a-fA-F]{64})$/.exec(asset.digest)?.[1].toLowerCase() : undefined,
  };
  validatePackage(release, desktop);
  return release;
}

// Pin the second download to the version that the user chose. The latest
// release may have changed while the legacy updater was preparing its backup.
export async function fetchDesktop(version, options = {}) {
  const data = await releaseData(packageInfo(version).digestUrl, options);
  if (data.tag_name !== 'v' + version) throw new Error('桌面更新包与所选版本不符。');
  return downloadVerified(selectRelease(data.assets, version, true), options, 'desktop');
}

export async function probeDownload(release, options = {}) {
  validatePackage(release);
  await withUpdateConnection(options, fetchImpl =>
    readBytes(fetchImpl, release.url, release.size, 'probe', options.connection));
}

export async function downloadRelease({ version, url, size, sha256 }, options = {}) {
  validatePackage({ version, url, size, sha256 });
  return downloadVerified({ url, size, sha256 }, options, 'download');
}

async function downloadVerified({ url, size, sha256 }, options, kind) {
  const bytes = await withUpdateConnection(options, fetchImpl =>
    readBytes(fetchImpl, url, size, kind, options.connection));
  if (bytes.length !== size) throw new Error('下载的更新包不完整，请重试。');
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('更新包 SHA-256 校验失败，已取消更新。');
  }
  return bytes;
}
