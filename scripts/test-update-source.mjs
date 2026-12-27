import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { compareVersions, downloadRelease, getLatestRelease } from '../core/update-source.mjs';

const repo = 'Ych279/product-marketing-workbench';
const api = 'https://api.github.com/repos/' + repo + '/releases/latest';
const base = 'https://github.com/' + repo + '/releases';
const name = 'product-marketing-workbench-2.3.0-windows.zip';
const url = base + '/download/v2.3.0/' + name;
const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/example';
const zip = Buffer.from('PK mock payload');
const sha256 = createHash('sha256').update(zip).digest('hex');
const release = { version: '2.3.0', releaseUrl: base + '/tag/v2.3.0', url, size: zip.length, sha256 };
const asset = { name, browser_download_url: url, size: zip.length, digest: 'sha256:' + sha256, state: 'uploaded' };
const data = { tag_name: 'v2.3.0', draft: false, prerelease: false, assets: [asset] };
const check = patch => getLatestRelease({ fetchImpl: async () => Response.json({ ...data, ...patch }) });
const download = fetchImpl => downloadRelease(release, { fetchImpl });
const redirect = location => new Response(null, { status: 302, headers: { location } });

test('版本按数字比较，拒绝非正式版和不完整版本', () => {
  assert.equal(compareVersions('2.10.1', '2.9.9'), 1);
  assert.equal(compareVersions('2.1.0', '2.1.0'), 0);
  assert.equal(compareVersions('2.1.9', '2.2.0'), -1);
  assert.equal(compareVersions('3.0.0', '2.10.1'), 1);
  for (const value of ['v2.3.0', '2.03.0', '2.3', '2.3.0-rc', '2.3.0+dev', null, 2]) {
    assert.throws(() => compareVersions(value, '2.3.0'), /版本号/);
  }
});

test('匿名请求固定仓库，仅下载匹配版本的 Windows ZIP 并验证大小与摘要', async () => {
  const requests = [];
  const fetchImpl = async (address, options) => {
    requests.push([address, options]);
    if (address === api) return Response.json({ ...data, assets: [{ name: 'helper.zip' }, asset] });
    if (address === url) return redirect(cdn);
    if (address === cdn) return new Response(zip);
    throw new Error('意外请求');
  };
  const latest = await getLatestRelease({ fetchImpl });
  assert.deepEqual(latest, release);
  assert.deepEqual(await downloadRelease(latest, { fetchImpl }), zip);
  assert.deepEqual(requests.map(([address]) => address), [api, url, cdn]);
  for (const [, { headers, redirect, signal, credentials, body }] of requests) {
    assert.equal(redirect, 'manual');
    assert.equal(credentials, 'omit');
    assert.equal(body, undefined);
    assert.deepEqual(Object.keys(headers).sort(), ['Accept', 'User-Agent']);
    assert.ok(signal instanceof AbortSignal);
  }
  assert.equal(requests[1][1].signal, requests[2][1].signal);
});

test('拒绝预发布、草稿、非正式标签、错误仓库、歧义文件及不完整的元数据', async () => {
  for (const patch of [{ draft: true }, { prerelease: true }, { tag_name: '2.3.0' },
    { tag_name: 'v2.3.0-rc' }, { assets: [] }, { assets: [asset, asset] }]) {
    await assert.rejects(check(patch), /正式版/);
  }
  for (const patch of [{ name: 'another.zip' }, { state: 'starter' }, { size: 0 }, { size: 32 * 1024 ** 2 + 1 },
    { size: 1.1 }, { digest: null }, { digest: 'md5:' + sha256 }, { digest: 'sha256:bad' },
    { browser_download_url: url.replace('Ych279', 'other') }, { browser_download_url: url + '?extra' }]) {
    await assert.rejects(check({ assets: [{ ...asset, ...patch }] }), /更新包|SHA-256/);
  }
  await assert.rejects(getLatestRelease({ fetchImpl: async () => new Response('bad json') }), /正式版/);
});

test('阻止重定向越界、重定向循环和调用方更改下载地址', async () => {
  await assert.rejects(getLatestRelease({ fetchImpl: async () => redirect(cdn) }), /HTTP 302/);
  for (const location of ['https://example.org/', 'http://release-assets.githubusercontent.com/',
    'https://release-assets.githubusercontent.com.example.org/', 'https://example.net@objects.githubusercontent.com/',
    'https://objects.githubusercontent.com:8443/', '/relative']) {
    await assert.rejects(download(async () => redirect(location)), /非官方/);
  }
  await assert.rejects(download(async () => redirect(cdn)), /跳转过多/);
  let called = false;
  await assert.rejects(downloadRelease({ ...release, url: cdn }, { fetchImpl: () => { called = true; } }), /来源/);
  assert.equal(called, false);
});

test('对响应头与实际数据流分别限长，拒绝截断或校验失败的文件', async () => {
  await assert.rejects(getLatestRelease({ fetchImpl: async () => new Response(Buffer.alloc(1024 ** 2 + 1)) }), /超出/);
  await assert.rejects(download(async () => new Response(zip, { headers: { 'content-length': zip.length + 1 } })), /超出/);
  await assert.rejects(download(async () => new Response(Buffer.concat([zip, zip]))), /超出/);
  await assert.rejects(download(async () => new Response(zip.subarray(1))), /不完整/);
  await assert.rejects(download(async () => new Response(Buffer.alloc(zip.length))), /SHA-256/);
});

test('超时、限流与连接失败提供中文提示，不泄漏底层错误详情', async () => {
  await assert.rejects(download(async () => new Response(null, { status: 429 })), /限制访问/);
  await assert.rejects(download(async () => { throw new DOMException('private', 'TimeoutError'); }), /超时/);
  await assert.rejects(download(async () => { throw new Error('private'); }),
    err => err.message.includes('检查网络') && !err.message.includes('private'));
});
