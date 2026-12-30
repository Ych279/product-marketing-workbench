import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { startStudioServer } from '../core/studio/server.mjs';
import { createUpdater } from '../core/update.mjs';
import { testArchive } from './test-update-fixture.mjs';
import { installPackage } from '../core/update-install.mjs';
import { makeManifest, readLocalPackage, installedVersion, manifestName, verifyPackage, sha256 } from '../core/update-package.mjs';

const currentVersion = '2.2.0';
const version = '2.3.0';
const css = 'workflows/pdp-generator/templates/catalog-clean/override.css';
const registry = 'workflows/pdp-generator/templates/registry.json';
const file = (root, name) => path.join(root, name);
const read = (root, name) => fs.readFileSync(file(root, name), 'utf8');
function write(root, name, bytes) {
  fs.mkdirSync(path.dirname(file(root, name)), { recursive: true });
  fs.writeFileSync(file(root, name), bytes);
}

function stock(ver, fail = false) {
  const pkg = { name: 'product-marketing-workbench', version: ver, dependencies: {} };
  const content = {
    'package.json': JSON.stringify(pkg),
    'package-lock.json': JSON.stringify({ version: ver, packages: { '': pkg } }),
    'core/doctor.mjs': fail ? 'process.exit(1)' : '// ok',
    'core/update.mjs': '// v' + ver,
    'core/studio/server.mjs': 'export function createStudioServer() {}',
    'core/studio/public/app.js': '// v' + ver,
    'core/studio/public/index.html': 'v' + ver,
    '工作台.bat': '', '一键更新工作台.bat': '', '升级旧版.bat': '', 'scripts/ensure-deps.bat': '',
    '.gitignore': '.workbench-updates/\n',
    [css]: '/* v' + ver + ' */',
    [registry]: '{}',
    'workflows/kb-manager/workflow.yaml': 'id: kb-manager\nstatus: active\n',
    'workflows/daily-content/workflow.yaml': 'id: daily-content\nstatus: active\n',
    'packs/audio-hifi/rules.yaml': 'test: true',
    'products/studio-demo/spec.yaml': 'demo: true',
  };
  const files = new Map(Object.entries(content).map(([k, v]) => [k, Buffer.from(v)]));
  files.set(manifestName, makeManifest(files, ver));
  return files;
}

function fixture(t, ver = currentVersion) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-upgrade-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, bytes] of stock(ver)) write(dir, name, bytes);
  return dir;
}

const install = (rootDir, files = stock(version)) => installPackage({ rootDir, files, currentVersion, version });

function localZip(files = stock('2.5.0')) {
  const bytes = testArchive('2.5.0', ...[...files].map(([name, content]) => ({ name, content })));
  const name = 'product-marketing-workbench-2.5.0-windows.zip';
  return { body: { name, fileBase64: bytes.toString('base64') }, hash: sha256(bytes) };
}

async function waitFor(readStatus, state) {
  for (let i = 0; i < 120; i++) {
    const result = await readStatus();
    if (result.state === state) return result;
    await wait(25);
  }
  assert.fail('未进入状态 ' + state);
}

test('首次升级只传递清单内文件，保留个人配置、产品、模板、工作流及已改动的演示', async t => {
  const root = fixture(t);
  const source = fixture(t, version);
  fs.unlinkSync(file(root, manifestName));
  write(source, 'workbench.config.json', 'local only');
  write(source, 'products/other/test.txt', 'not in package');
  const personal = {
    'workbench.config.json': '{"paths":{"outputRoot":"my-folder"}}',
    'products/real/spec.yaml': 'original', '.env': 'original', 'workspace-out/report.txt': 'original',
    'products/studio-demo/spec.yaml': 'custom demo',
    'workflows/kb-manager/workflow.yaml': 'id: kb-manager\nstatus: planned\n# user settings',
    'workflows/daily-content/workflow.yaml': 'id: daily-content\nstatus: planned\n# user settings',
    'workflows/pdp-generator/templates/my-template/template.yaml': 'name: mine',
    [registry]: '{"templates":[{"id":"my-template"}]}', [css]: '/* custom */',
    'packs/audio-hifi/rules.yaml': 'mine: true',
  };
  for (const [name, bytes] of Object.entries(personal)) write(root, name, bytes);
  const files = readLocalPackage(source);
  assert.ok(!files.has('workbench.config.json'));
  const result = await install(root, files);
  assert.equal(installedVersion(root), version);
  assert.equal(JSON.parse(read(result.backup, 'backup/package.json')).version, currentVersion);
  assert.ok(result.preserved.includes(css));
  assert.ok(!fs.existsSync(file(root, 'products/other/test.txt')));
  for (const [name, text] of Object.entries(personal)) assert.equal(read(root, name), text);
});

test('有清单的原装模板可更新，安装前已改动的模板继续沿用', async t => {
  const root = fixture(t);
  await install(root);
  assert.match(read(root, css), /2\.3\.0/);
  write(root, css, 'manual edit');
  await installPackage({ rootDir: root, files: stock('2.4.0'), currentVersion: version, version: '2.4.0' });
  assert.equal(read(root, css), 'manual edit');
});

test('连续两次升级保留目录设置、输出文件、数据、自定义模板和工作流，内置代码正常更新', async t => {
  const rootDir = fixture(t, '2.4.0');
  const paths = { outputRoot: file(rootDir, 'core/exports'), kbDir: file(rootDir, 'core/notes'),
    productsDir: file(rootDir, 'products') };
  const userFiles = {
    'workbench.config.json': JSON.stringify({ paths }),
    'core/exports/custom.txt': 'previous output', 'core/notes/index.txt': 'user notes',
    'data/state.json': '{"local":true}', 'products/mine/spec.yaml': 'mine: true',
    'workflows/registry.json': '{"workflows":[{"id":"my-workflow"}]}',
    'workflows/my-workflow/steps.mjs': '// local workflow',
    'workflows/my-workflow/workflow.yaml': 'id: my-workflow',
    'templates/custom/override.css': '/* local */', [registry]: '{"templates":[{"id":"my-template"}]}',
    'workflows/pdp-generator/templates/my-template/template.yaml': 'id: my-template',
    [css]: '/* my layout */',
  };
  for (const [name, bytes] of Object.entries(userFiles)) write(rootDir, name, bytes);
  for (const next of ['2.5.0', '2.6.0']) {
    const files = stock(next);
    files.delete(manifestName);
    for (const name of Object.keys(userFiles)) {
      if (/^(?:core|workflows|templates)\//.test(name)) files.set(name, Buffer.from('release ' + next));
    }
    files.set('workflows/pdp-generator/steps.mjs', Buffer.from('// stock ' + next));
    files.set(manifestName, makeManifest(files, next));
    const result = await installPackage({ rootDir, files, version: next, currentVersion: installedVersion(rootDir) });
    assert.equal(read(rootDir, 'workflows/pdp-generator/steps.mjs'), '// stock ' + next);
    for (const [name, bytes] of Object.entries(userFiles)) {
      assert.equal(read(rootDir, name), bytes, name);
      assert.ok(!fs.existsSync(file(result.backup, 'backup/' + name)));
    }
  }
});

test('输出选安装根目录可以正常升级，依赖目录中有用户目录时先阻止整体替换', async t => {
  const rootDir = fixture(t);
  write(rootDir, 'workbench.config.json', JSON.stringify({ paths: { outputRoot: rootDir } }));
  write(rootDir, 'output/user.txt', 'keep');
  await install(rootDir);
  assert.equal(read(rootDir, 'output/user.txt'), 'keep');
  const folder = file(rootDir, 'node_modules/user-exports');
  write(rootDir, 'workbench.config.json', JSON.stringify({ paths: { outputRoot: folder } }));
  write(rootDir, 'node_modules/user-exports/file.txt', 'keep');
  fs.unlinkSync(file(rootDir, 'package-lock.json')); // force dependency preparation
  await assert.rejects(installPackage({ rootDir, files: stock('2.4.0'), version: '2.4.0', currentVersion: version }),
    /node_modules/);
  assert.equal(read(rootDir, 'node_modules/user-exports/file.txt'), 'keep');
  assert.equal(installedVersion(rootDir), version);
});

test('新版自检失败时回滚已替换文件并移走新文件', async t => {
  const root = fixture(t);
  const old = stock(currentVersion);
  fs.unlinkSync(file(root, '升级旧版.bat'));
  old.delete('升级旧版.bat');
  await assert.rejects(install(root, stock(version, true)), /自检失败.*已回滚/);
  for (const [name, bytes] of old) assert.deepEqual(fs.readFileSync(file(root, name)), bytes, name);
  assert.ok(!fs.existsSync(file(root, '升级旧版.bat')));
  await install(root);
});

test('拒绝错误目录、Git 克隆版、重复更新、并发更新及目录链接', async t => {
  const root = fixture(t);
  write(root, '.git', '');
  await assert.rejects(install(root), /Git/);
  fs.unlinkSync(file(root, '.git'));
  const other = fixture(t);
  fs.symlinkSync(other, file(root, '.workbench-updates'), 'junction');
  await assert.rejects(install(root), /链接/);
  fs.unlinkSync(file(root, '.workbench-updates'));
  const first = install(root);
  await assert.rejects(install(root), /已变化|更新任务/);
  await first;
  await assert.rejects(install(root), /版本/);
  write(root, 'package.json', '{}');
  await assert.rejects(install(root), /安装目录/);
});

test('安装包缺失、损坏、混入私密文件时在写入前停止', async t => {
  const root = fixture(t);
  const files = stock(version);
  files.set('core/studio/public/app.js', Buffer.from('changed'));
  await assert.rejects(install(root, files), /校验/);
  assert.ok(!fs.existsSync(file(root, '.workbench-updates')));
  assert.equal(installedVersion(root), currentVersion);
  files.delete(manifestName);
  assert.throws(() => verifyPackage(files, version), /清单/);
  for (const name of ['workbench.config.json', 'products/private/spec.yaml', 'core/.env', 'data/secret']) {
    assert.throws(() => makeManifest(new Map([...files, [name, Buffer.alloc(0)]]), version), /非发布/);
  }
});

test('Studio 启动只查版本，拒绝跨站与错版安装，下载时禁止写入，失败后恢复操作', async t => {
  const rootDir = fixture(t);
  let downloads = 0;
  const pending = Promise.withResolvers();
  const name = 'product-marketing-workbench-2.3.0-windows.zip';
  const url = 'https://github.com/Ych279/product-marketing-workbench/releases/download/v2.3.0/' + name;
  const fetchImpl = async address => {
    if (address === url) {
      downloads++;
      return pending.promise;
    }
    return Response.json({ tag_name: 'v2.3.0', draft: false, prerelease: false, assets: [{
      name, browser_download_url: url, size: 3, digest: 'sha256:' + sha256('abc'),
    }] });
  };
  const studio = await startStudioServer({ rootDir, port: 0, autoCheck: true, fetchImpl });
  t.after(() => { pending.resolve(new Response('')); studio.server.close(); });
  const get = async () => (await fetch(studio.url + '/api/update/status')).json();
  const post = (action, body, headers) => fetch(studio.url + '/api/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const until = state => waitFor(get, state);
  assert.equal((await until('available')).latestVersion, version);
  assert.equal((await post('update/install', { version }, { Origin: 'https://example.org' })).status, 403);
  assert.equal((await post('update/install', { version: '2.9.0' })).status, 409);
  assert.equal(downloads, 0);
  assert.equal((await post('update/install', { version })).status, 202);
  assert.equal((await post('update/install', { version })).status, 409);
  assert.equal((await post('paths/set', {})).status, 409);
  pending.reject(new Error('中断'));
  assert.match((await until('error')).message, /下载中断/);
  assert.equal(downloads, 1);
  assert.equal(installedVersion(rootDir), currentVersion);
  assert.equal((await post('update/check', {})).status, 200);
  await until('available');
});

test('本地更新只接受更高版本的完整发行包，Git 模式、私密文件、错版及过期预览均不可安装', async t => {
  const rootDir = fixture(t, '2.4.0');
  const { body, hash } = localZip();
  write(rootDir, '.git', '');
  const git = createUpdater(rootDir);
  await assert.rejects(git.tools('preview', body), /Git/);
  await assert.rejects(git.tools('install-local', {}), /Git/);
  fs.unlinkSync(file(rootDir, '.git'));
  const updater = createUpdater(rootDir);
  const preview = payload => updater.tools('preview', payload);
  for (const name of ['source.zip', '../' + body.name, body.name.replace('2.5', '2.4'),
    body.name.replace('2.5', '2.3'), body.name.replace('2.5', '2.6')]) {
    await assert.rejects(preview({ ...body, name }), /版本|安装包/);
  }
  await assert.rejects(preview({ ...body, fileBase64: 'bad%' }), /无效/);
  await assert.rejects(preview(localZip(stock('2.6.0')).body), /目标版本/);
  const missing = stock('2.5.0');
  missing.delete(manifestName);
  await assert.rejects(preview(localZip(missing).body), /清单/);
  const tampered = stock('2.5.0');
  tampered.set('core/doctor.mjs', Buffer.from('changed'));
  await assert.rejects(preview(localZip(tampered).body), /校验/);
  const extra = stock('2.5.0');
  extra.set('workbench.config.json', Buffer.from('{}'));
  await assert.rejects(preview(localZip(extra).body), /校验/);
  const first = await preview(body);
  const second = await preview(body);
  const confirm = token => updater.tools('install-local', { token, sha256: hash, confirmed: true });
  await assert.rejects(confirm(first.token), /已更换/);
  const future = Date.now() + 11 * 60_000;
  t.mock.method(Date, 'now', () => future);
  await assert.rejects(confirm(second.token), /过期/);
  assert.ok(!fs.existsSync(file(rootDir, '.workbench-updates')));
});

test('本机 HTTP 预览不执行不落盘，核对完整摘要并授权后备份安装，过程禁写且无外发', async t => {
  const rootDir = fixture(t, '2.4.0');
  const files = stock('2.5.0');
  files.delete(manifestName);
  files.set('core/padding.txt', Buffer.alloc(1600 * 1024)); // JSON > ordinary 2 MiB request limit
  files.set(manifestName, makeManifest(files, '2.5.0'));
  const { body, hash } = localZip(files);
  let network = 0;
  const studio = await startStudioServer({ rootDir, port: 0, autoCheck: false,
    fetchImpl: async () => { network++; throw new Error('unexpected network'); } });
  t.after(() => studio.server.close());
  const post = (action, payload, headers) => fetch(studio.url + '/api/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload),
  });
  const status = async () => (await fetch(studio.url + '/api/update/status')).json();
  assert.equal((await post('update/preview', {}, { Origin: 'https://example.org' })).status, 403);
  const preview = await (await post('update/preview', body)).json();
  assert.equal(preview.version, '2.5.0');
  assert.equal(preview.fileCount, files.size);
  assert.ok(!JSON.stringify(preview).includes(hash));
  assert.ok(preview.releaseUrl.endsWith('/releases/tag/v2.5.0'));
  assert.equal((await status()).state, 'idle');
  const valid = { token: preview.token, sha256: 'sha256:' + hash.toUpperCase(), confirmed: true };
  for (const patch of [{ confirmed: 'true' }, { confirmed: false }, { token: 'old' }, { sha256: hash.slice(-8) },
    { sha256: 'f'.repeat(64) }, { sha256: undefined }]) {
    assert.equal((await post('update/install-local', { ...valid, ...patch })).status, 400);
  }
  assert.ok(!fs.existsSync(file(rootDir, '.workbench-updates')));
  assert.equal(installedVersion(rootDir), '2.4.0');
  assert.equal((await post('update/install-local', valid)).status, 202);
  assert.equal((await post('update/install-local', valid)).status, 409);
  assert.equal((await post('paths/set', {})).status, 409);
  assert.equal((await waitFor(status, 'updated')).latestVersion, '2.5.0');
  assert.equal(installedVersion(rootDir), '2.5.0');
  const history = file(rootDir, '.workbench-updates');
  const [backup] = fs.readdirSync(history);
  assert.equal(JSON.parse(read(history, backup + '/backup/package.json')).version, '2.4.0');
  assert.equal(network, 0);
});

test('安装失败后执行原回滚逻辑，旧令牌不可重用', async t => {
  const rootDir = fixture(t, '2.4.0');
  const updater = createUpdater(rootDir);
  const { body, hash } = localZip(stock('2.5.0', true));
  const { token } = await updater.tools('preview', body);
  const approve = () => updater.tools('install-local', { token, sha256: hash, confirmed: true });
  await approve();
  assert.match((await waitFor(updater.status, 'error')).message, /已回滚/);
  assert.equal(installedVersion(rootDir), '2.4.0');
  assert.equal(updater.locked(), false);
  await assert.rejects(approve(), /过期/);
});

test('手动诊断区分版本和下载链路，已知官方摘要优先于本地输入，换回直连不影响其他实例', async t => {
  const rootDir = fixture(t, '2.4.0');
  const { body, hash } = localZip();
  const { name } = body;
  const url = 'https://github.com/Ych279/product-marketing-workbench/releases/download/v2.5.0/' + name;
  const calls = [];
  const updater = createUpdater(rootDir, { fetchImpl: async (address, options) => {
    calls.push([address, options.dispatcher?.constructor.name, options.headers.Range]);
    if (address === url) throw Object.assign(new Error('private'), { code: 'ECONNRESET' });
    return Response.json({ tag_name: 'v2.5.0', draft: false, prerelease: false, assets: [{
      name, browser_download_url: url, size: 3, digest: 'sha256:' + sha256('abc'),
    }] });
  } });
  const { token } = await updater.tools('preview', body);
  const connection = { proxy: 'local', port: 7890 };
  const result = await updater.tools('diagnose', connection);
  assert.deepEqual(result.connection, connection);
  assert.match(result.message, /版本接口已连通.*下载地址检查失败.*中断/);
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.deepEqual(calls[1], [url, 'ProxyAgent', 'bytes=0-0']);
  const check = () => { updater.check(); return waitFor(updater.status, 'available'); };
  await check();
  assert.equal(calls[2][1], 'ProxyAgent');
  await assert.rejects(updater.tools('install-local', { token, sha256: hash, confirmed: true }), /不一致/);
  await assert.rejects(updater.tools('preview', body), /不一致/);
  assert.deepEqual(createUpdater(rootDir).status().connection, { proxy: 'direct' });
  await updater.tools('diagnose', { proxy: 'direct' });
  assert.notEqual(calls.at(-1)[1], 'ProxyAgent');
  assert.ok(!fs.existsSync(file(rootDir, '.workbench-updates')));
});

test('只记住主动勾选且诊断成功的连接，按本机和工作空间隔离，桌面与浏览器共享', async t => {
  const rootDir = fixture(t);
  const workspace = fixture(t);
  const profile = fixture(t);
  const folder = file(profile, 'ProductMarketingWorkbench/network');
  const local = { proxy: 'local', port: 7890 };
  const direct = { proxy: 'direct' };
  const data = { tag_name: 'v3.5.0', draft: false, prerelease: false, assets: [
    { name: 'product-marketing-workbench-3.5.0-desktop-win-x64.zip', state: 'uploaded',size:3,
      digest:'sha256:'+sha256('abc'),browser_download_url:'https://github.com/Ych279/product-marketing-workbench/releases/download/v3.5.0/product-marketing-workbench-3.5.0-desktop-win-x64.zip' },
    { name: 'product-marketing-workbench-3.5.0-windows.zip', state: 'uploaded', size: 3,
      digest: 'sha256:' + sha256('abc'), browser_download_url:
        'https://github.com/Ych279/product-marketing-workbench/releases/download/v3.5.0/product-marketing-workbench-3.5.0-windows.zip' },
  ] };
  let fail = false;
  const fetchImpl = async (url, options) => {
    if (options.headers.Range) return new Response('a', { status: 206 });
    if (fail) throw Object.assign(new Error('private'), { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' });
    return Response.json(data);
  };
  const desktop = () => createUpdater(rootDir, { desktop: true, profile, workspace, fetchImpl });
  const browser = () => createUpdater(workspace, { profile, fetchImpl });
  const result = await desktop().tools('diagnose', { ...local, remember: true, login: 'private' });
  assert.equal(result.rememberConnection, true);
  assert.deepEqual(browser().status().connection, local);
  assert.equal(fs.readdirSync(folder).length, 1);
  const saved = file(folder, fs.readdirSync(folder)[0]);
  assert.deepEqual(JSON.parse(fs.readFileSync(saved, 'utf8')), local);
  assert.deepEqual(createUpdater(rootDir, { profile }).status().connection, direct);
  assert.deepEqual(createUpdater(workspace, { profile: fixture(t) }).status().connection, direct);
  fail = true;
  const failure = await browser().tools('diagnose', { ...direct, remember: true });
  assert.match(failure.message, /证书链/);
  assert.equal(failure.state, 'error');
  assert.deepEqual(desktop().status().connection, local);
  fail = false;
  const cleared = await browser().tools('diagnose', { ...direct, remember: false });
  assert.equal(cleared.rememberConnection, false);
  assert.deepEqual(desktop().status().connection, direct);
  assert.equal(fs.existsSync(saved), false);
  fs.writeFileSync(saved, '{"proxy":"http://private"}');
  assert.deepEqual(desktop().status().connection, direct);
  const readonly = createUpdater(workspace, { profile: '', fetchImpl });
  assert.match((await readonly.tools('diagnose', { ...local, remember: true })).message, /仅本次生效/);
});
