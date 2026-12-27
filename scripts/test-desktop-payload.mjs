import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { requireOutputRoot } from '../core/config.mjs';
import { fetchDesktop, unpackDesktop } from '../core/desktop-payload.mjs';
import { desktopZipLimit, readDesktopArchive, readReleaseArchive } from '../core/update-archive.mjs';
import { maxArchive } from '../core/update-source.mjs';
import { sha256 } from '../core/update-package.mjs';
import { testArchive } from './test-update-fixture.mjs';

const version = '3.2.0';
const name = 'product-marketing-workbench-' + version + '-desktop-win-x64.zip';
const url = 'https://github.com/Ych279/product-marketing-workbench/releases/download/v' + version + '/' + name;
const api = 'https://api.github.com/repos/Ych279/product-marketing-workbench/releases/tags/v' + version;
const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/sample';
const zip = (...entries) => testArchive(version + '-desktop-win-x64', ...entries);
const bytes = zip('工作台.exe', { name: 'app\\node_modules\\@demo\\item.js', method: 8 });
const asset = { name, state: 'uploaded', browser_download_url: url, digest: 'sha256:' + sha256(bytes), size: bytes.length };
const release = { tag_name: 'v' + version, prerelease: false, draft: false, assets: [asset] };
const calls = [];
const request = (patch = {}, body = bytes, target = cdn) => fetchDesktop(version, {
  fetchImpl: async (address, init) => {
    calls.push([address, init]);
    if (address === api) return Response.json({ ...release, ...patch });
    if (address === url) return new Response(null, { status: 302, headers: { location: target } });
    if (address === cdn) return new Response(body);
    throw new Error('意外的下载地址');
  },
});

assert.deepEqual(await request(), bytes);
assert.deepEqual(calls.map(([address]) => address), [api, url, cdn]);
for (const [, init] of calls) {
  assert.equal(init.credentials, 'omit');
  assert.equal(init.redirect, 'manual');
  assert.equal(init.body, undefined);
  assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'User-Agent']);
  assert.ok(init.signal instanceof AbortSignal);
}
assert.equal(calls[1][1].signal, calls[2][1].signal);
await assert.rejects(fetchDesktop('../v3.2.0', { fetchImpl: assert.fail }), /版本/);
for (const patch of [{ tag_name: 'v3.2.1' }, { prerelease: true }, { draft: true }, { assets: [] },
  { assets: [asset, asset] }]) await assert.rejects(request(patch), /正式版|版本|更新包/);
for (const patch of [{ name: 'windows.zip' }, { state: 'starter' }, { size: 0 }, { size: desktopZipLimit + 1 },
  { size: 1.5 }, { digest: '' }, { digest: 'sha256:1234' }, { browser_download_url: url + '?extra' },
  { browser_download_url: url.replace('Ych279', 'other') }]) {
  await assert.rejects(request({ assets: [{ ...asset, ...patch }] }), /更新包|SHA-256/);
}
assert.equal(calls.filter(([address]) => address !== api).length, 2);
await assert.rejects(request({}, bytes, 'https://example.org/'), /非官方/);
await assert.rejects(request({}, bytes.subarray(1)), /不完整/);
await assert.rejects(request({}, Buffer.alloc(bytes.length)), /SHA-256/);
await assert.rejects(request({}, Buffer.concat([bytes, bytes])), /超出/);

// Desktop-only limits, npm names and the .NET ZIP backslash convention must
// not change the Git archive parser used by the existing browser installer.
assert.equal(maxArchive, 32 * 1024 ** 2);
assert.throws(() => readReleaseArchive(bytes, version), /版本/);
assert.throws(() => readReleaseArchive(testArchive(version, 'core/@test'), version), /路径/);
assert.throws(() => readReleaseArchive(testArchive(version, 'core\\file.mjs'), version), /路径/);
assert.deepEqual([...readDesktopArchive(bytes, version).keys()], ['工作台.exe', 'app/node_modules/@demo/item.js']);
assert.throws(() => readDesktopArchive(testArchive(version, '工作台.exe'), version), /版本/);
assert.throws(() => readDesktopArchive(bytes, '3.2.1'), /版本/);
for (const file of ['../x', '..\\x', '\\x', '/x', 'app/.git/a', 'app/nul.js', 'app/LPT1.exe', 'foo:bar',
  'app\\C:\\user', 'app\\\\x', 'app/..\\x', 'app/file~1', 'app/./x', 'app\\a.\\x']) {
  assert.throws(() => readDesktopArchive(zip(file), version), /路径/);
}
for (const entries of [['app/core', 'APP\\core'], ['a', 'a/b'], ['a/', 'a'], ['a/b', 'a\\b'],
  [{ name: 'link', attrs: 0xa1ff0000 }], [{ name: 'link', attrs: 0x400 }],
  [{ name: 'file', method: 8, size: 128 * 1024 ** 2 + 1 }]]) {
  assert.throws(() => readDesktopArchive(zip(...entries), version), /更新包/);
}

const { values } = parseArgs({ options: { 'out-root': { type: 'string' }, zip: { type: 'string' } } });
if (values.zip) {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const outRoot = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] });
  const parent = fs.realpathSync(outRoot);
  const stage = fs.mkdtempSync(path.join(parent, '.test-desktop-payload-'));
  try {
    assert.throws(() => unpackDesktop(bytes, stage, version), /缺少必需文件/);
    assert.deepEqual(fs.readdirSync(stage), []);
    const match = /^product-marketing-workbench-(\d+\.\d+\.\d+)-desktop-win-x64\.zip$/.exec(path.basename(values.zip));
    assert.ok(match, '请指定正式文件名的 Windows 桌面版 ZIP。');
    const archive = fs.readFileSync(values.zip);
    const actual = await fetchDesktop(match[1], {
      fetchImpl: async address => {
        if (address.endsWith('/tags/v' + match[1])) return Response.json({ ...release, tag_name: 'v' + match[1],
          assets: [{ ...asset, name: path.basename(values.zip), browser_download_url: url.replaceAll(version, match[1]),
            size: archive.length, digest: 'sha256:' + sha256(archive) }] });
        assert.equal(address, url.replaceAll(version, match[1]));
        return new Response(archive);
      },
    });
    unpackDesktop(actual, stage, match[1]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(stage, 'app/package.json'))).version, match[1]);
    assert.ok(fs.statSync(path.join(stage, '工作台.exe')).size);
    assert.ok(fs.statSync(path.join(stage, 'runtime/node.exe')).size);
    assert.throws(() => unpackDesktop(actual, stage, match[1]), /空暂存目录/);
    console.log('✓ 已验证实际桌面包 v' + match[1] + ' 的模拟下载、解压、程序版本和运行库。');
  } finally {
    if (path.dirname(fs.realpathSync(stage)) === parent && path.basename(stage).startsWith('.test-desktop-payload-')) {
      fs.rmSync(stage, { recursive: true, maxRetries: 3 });
    }
  }
}
console.log('✓ 桌面版验收通过，固定版本下载、官方来源、完整性、路径检查及旧版限额均已验证。');
