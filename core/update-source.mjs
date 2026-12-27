import { createHash } from 'node:crypto';

const repo = 'Ych279/product-marketing-workbench';
const api = 'https://api.github.com/repos/' + repo + '/releases/latest';
const releases = 'https://github.com/' + repo + '/releases';
const assetHosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const maxArchive = 32 * 1024 * 1024;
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

function packageInfo(version) {
  parts(version);
  const name = 'product-marketing-workbench-' + version + '-windows.zip';
  return { name, url: releases + '/download/v' + version + '/' + name };
}

function validatePackage({ version, url, size, sha256 }) {
  if (url !== packageInfo(version).url) throw new Error('更新包来源与官方仓库不一致，已取消更新。');
  if (!Number.isSafeInteger(size) || size <= 0 || size > maxArchive) {
    throw new Error('更新包大小异常，应在 32 MiB 以内。');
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
async function readBytes(fetchImpl, url, limit, metadata = false) {
  const signal = AbortSignal.timeout(metadata ? 12_000 : 60_000);
  const headers = {
    'User-Agent': 'product-marketing-workbench',
    Accept: metadata ? 'application/vnd.github+json' : 'application/octet-stream',
  };
  const connectionError = err => new Error(signal.aborted || err?.name === 'TimeoutError'
    ? '连接 GitHub 超时，请稍后重试。'
    : '无法连接 GitHub 或下载中断，请检查网络后重试。');
  for (let hops = 0; ; hops++) {
    let response;
    try {
      response = await fetchImpl(url, { headers, signal, redirect: 'manual', credentials: 'omit' });
    } catch (err) {
      throw connectionError(err);
    }
    const { status, body } = response;
    if (status !== 200 || !body) {
      await body?.cancel().catch(() => {});
      if (!metadata && [301, 302, 303, 307, 308].includes(status)) {
        if (hops >= 3) throw new Error('更新包下载跳转过多，请稍后重试。');
        url = redirectTarget(response.headers.get('location'));
        continue;
      }
      if (status === 403 || status === 429) throw new Error('GitHub 暂时限制访问，请稍后重试。');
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

export async function getLatestRelease({ fetchImpl = fetch } = {}) {
  const bytes = await readBytes(fetchImpl, api, maxMetadata, true);
  let data;
  try { data = JSON.parse(bytes.toString('utf8')); } catch {}
  if (data?.draft !== false || data?.prerelease !== false ||
      typeof data.tag_name !== 'string' || !data.tag_name.startsWith('v') || !Array.isArray(data.assets)) {
    throw new Error('未能获取 GitHub 正式版信息，请稍后重试。');
  }
  const version = data.tag_name.slice(1);
  const { name } = packageInfo(version);
  const matches = data.assets.filter(asset => asset?.name === name);
  if (matches.length !== 1 || (matches[0].state && matches[0].state !== 'uploaded')) {
    throw new Error('正式版 Windows 更新包尚未就绪，请稍后重试。');
  }
  const asset = matches[0];
  const release = {
    version, releaseUrl: releases + '/tag/v' + version,
    url: asset.browser_download_url, size: asset.size,
    sha256: typeof asset.digest === 'string'
      ? /^sha256:([0-9a-fA-F]{64})$/.exec(asset.digest)?.[1].toLowerCase() : undefined,
  };
  validatePackage(release);
  return release;
}

export async function downloadRelease({ version, url, size, sha256 }, { fetchImpl = fetch } = {}) {
  validatePackage({ version, url, size, sha256 });
  const bytes = await readBytes(fetchImpl, url, size);
  if (bytes.length !== size) throw new Error('下载的更新包不完整，请重试。');
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('更新包 SHA-256 校验失败，已取消更新。');
  }
  return bytes;
}
