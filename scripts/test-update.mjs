import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { startStudioServer } from '../core/studio/server.mjs';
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
  async function until(state) {
    for (let i = 0; i < 80; i++) {
      const result = await get();
      if (result.state === state) return result;
      await wait(25);
    }
    assert.fail('未进入状态 ' + state);
  }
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
