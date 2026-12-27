import { randomUUID } from 'node:crypto';
import { compareVersions, packageInfo, maxArchive } from './update-source.mjs';
import { readReleaseArchive } from './update-archive.mjs';
import { sha256, verifyPackage } from './update-package.mjs';

const lifetime = 10 * 60_000;

function inspect({ name, fileBase64 }, currentVersion) {
  const version = typeof name === 'string' &&
    /^product-marketing-workbench-([\d.]+)-windows\.zip$/.exec(name)?.[1];
  if (!version || packageInfo(version).name !== name) {
    throw new Error('请选择官方 Releases 中原名以 -windows.zip 结尾的安装包，源码压缩包无法安装。');
  }
  if (compareVersions(version, currentVersion) <= 0) {
    throw new Error('安装包版本必须高于当前工作台 v' + currentVersion + '。');
  }
  if (typeof fileBase64 !== 'string' || !fileBase64 || fileBase64.length > Math.ceil(maxArchive / 3) * 4) {
    throw new Error('请选择不超过 32 MiB 的 Windows ZIP。');
  }
  const bytes = Buffer.from(fileBase64, 'base64');
  if (bytes.length > maxArchive || bytes.toString('base64') !== fileBase64) {
    throw new Error('更新包数据无效，请重新选择文件。');
  }
  const files = readReleaseArchive(bytes, version);
  try {
    verifyPackage(files, version);
  } catch (err) {
    if (err instanceof SyntaxError || err instanceof TypeError) throw new Error('更新包中的清单或版本文件格式无效。');
    throw err;
  }
  return { version, bytes, hash: sha256(bytes), fileCount: files.size };
}

// Inspect in memory only. Keep one bounded, immutable copy and an expiring,
// single-use token. Never accept a path or return a full hash for self-approval.
export function localPreviews(currentVersion, officialHashes) {
  let item;
  let timer;
  function clear() {
    clearTimeout(timer);
    item = undefined;
  }
  function checkOfficial({ version, hash }) {
    if (officialHashes.has(version) && officialHashes.get(version) !== hash) {
      throw new Error('本地 ZIP 与本次启动时 GitHub 提供的 SHA-256 不一致，请重新下载。');
    }
  }
  function preview(body) {
    clear();
    const archive = inspect(body, currentVersion);
    checkOfficial(archive);
    const { version, bytes, hash, fileCount } = archive;
    const { name, releaseUrl, digestUrl } = packageInfo(version);
    item = { ...archive, token: randomUUID(), expiresAt: Date.now() + lifetime };
    timer = setTimeout(clear, lifetime).unref();
    return {
      token: item.token, currentVersion, version, size: bytes.length, name, fileCount,
      digestHint: hash.slice(0, 8) + '…' + hash.slice(-8), releaseUrl, digestUrl,
    };
  }
  function take({ token, sha256: expected, confirmed }) {
    if (!item || item.token !== token || Date.now() >= item.expiresAt) {
      throw new Error('预览已过期或已更换，请重新选择 ZIP。');
    }
    if (confirmed !== true) throw new Error('请先确认已核对官方发布来源和 SHA-256。');
    const value = typeof expected === 'string' ? expected.trim().replace(/^sha256:/i, '').toLowerCase() : '';
    if (value !== item.hash) throw new Error('SHA-256 与所选 ZIP 不匹配，请核对官方发布页对应文件的完整摘要。');
    checkOfficial(item);
    const { version, bytes } = item;
    clear();
    return { version, bytes };
  }
  return { preview, take, clear };
}
