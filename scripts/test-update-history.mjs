// Optional, offline, full-history checkout only. Exercise the actual v2.3.0
// Studio routes and installer, then read v2.4.0 in a fresh process.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { readReleaseArchive } from '../core/update-archive.mjs';
import { makeManifest, manifestName, sha256 } from '../core/update-package.mjs';
import { testArchive } from './test-update-fixture.mjs';

const project = path.resolve(import.meta.dirname, '..');
process.env.npm_config_offline = 'true';
function fromHistory(version, commit) {
  const prefix = 'product-marketing-workbench-' + version + '/';
  const bytes = execFileSync('git', ['archive', '--format=zip', '--prefix=' + prefix, commit],
    { cwd: project, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } });
  const files = readReleaseArchive(bytes, version);
  files.set(manifestName, makeManifest(files, version));
  return files;
}
const old = fromHistory('2.3.0', 'bb45fbae321bc1c4340aa47f112108958baf7c12');
const next = fromHistory('2.4.0', '7a527dbab738fbb2072cd5da0eeff0e2abb62ed9');
const zip = testArchive('2.4.0', ...[...next].map(([name, content]) => ({ name, content, method: 8 })));
const name = 'product-marketing-workbench-2.4.0-windows.zip';
const url = 'https://github.com/Ych279/product-marketing-workbench/releases/download/v2.4.0/' + name;
const fetchImpl = async address => {
  if (address === url) return new Response(zip);
  assert.equal(address, 'https://api.github.com/repos/Ych279/product-marketing-workbench/releases/latest');
  return Response.json({ tag_name: 'v2.4.0', draft: false, prerelease: false, assets: [{
    name, browser_download_url: url, size: zip.length, digest: 'sha256:' + sha256(zip),
  }] });
};
const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-history-'));
const file = name => path.join(rootDir, name);
function write(name, bytes) {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), bytes);
}
let studio;
try {
  for (const [name, bytes] of old) write(name, bytes);
  // Pre-provision the next lock set to avoid invoking npm or the network.
  const lock = JSON.parse(next.get('package-lock.json'));
  for (const [dir, pkg] of Object.entries(lock.packages)) {
    if (!dir || (pkg.os && !pkg.os.includes(process.platform)) || (pkg.cpu && !pkg.cpu.includes(process.arch))) continue;
    const source = path.join(project, dir);
    assert.equal(JSON.parse(fs.readFileSync(path.join(source, 'package.json'))).version, pkg.version);
    fs.cpSync(source, file(dir), { recursive: true });
  }
  lock.version = lock.packages[''].version = '2.3.0';
  write('package-lock.json', JSON.stringify(lock));
  const { startStudioServer } = await import(pathToFileURL(file('core/studio/server.mjs')));
  studio = await startStudioServer({ rootDir, port: 0, autoCheck: false, fetchImpl });
  const api = async (route, body) => {
    const result = await fetch(studio.url + '/api/' + route, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const json = await result.json();
    assert.ok(result.ok, json.error);
    return json;
  };
  const outputRoot = file('my-exports');
  const paths = { outputRoot, kbDir: file('my-kb'), productsDir: file('products') };
  await api('paths/set', paths);
  write('my-exports/previous/report.txt', 'my previous export');
  write('data/private.txt', 'fictional local data');
  const saved = ['workbench.config.json', 'my-exports/previous/report.txt', 'data/private.txt'];
  for (const workflowId of ['pdp-generator', 'ecommerce-detail']) {
    const newId = 'user-layout';
    const dir = 'workflows/' + workflowId;
    await api('templates/clone', { workflowId, newId, name: '自建模板' });
    await api('workflows/pdp-steps', { workflowId, defaultTemplate: newId });
    const css = dir + '/templates/' + newId + '/override.css';
    await api('config-file', { path: css, content: '.fixture { color: red }' });
    saved.push(css, dir + '/workflow.yaml', dir + '/templates/registry.json', dir + '/templates/' + newId + '/template.yaml');
  }
  const before = saved.map(name => fs.readFileSync(file(name)));
  await api('update/check', {});
  async function until(state) {
    for (let i = 0; i < 200; i++) {
      const status = await api('update/status');
      if (status.state === state) return;
      if (status.state === 'error') assert.fail(status.message);
      await wait(50);
    }
    assert.fail('Timeout waiting for ' + state);
  }
  await until('available');
  await api('update/install', { version: '2.4.0' });
  await until('updated');
  saved.forEach((name, i) => assert.deepEqual(fs.readFileSync(file(name)), before[i], name));
  const restarted = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { startStudioServer } from './core/studio/server.mjs';
    const studio = await startStudioServer({ port: 0, autoCheck: false });
    const state = await (await fetch(studio.url + '/api/state')).json();
    const status = await (await fetch(studio.url + '/api/update/status')).json();
    console.log(JSON.stringify({ version: status.currentVersion, paths: state.config.paths,
      defaults: [state.pdpWorkflow.defaultTemplate, state.ecomWorkflow.defaultTemplate],
      found: [state.templates, state.ecomTemplates].map(rows => rows.some(row => row.id === 'user-layout')) }));
    studio.server.close();
  `], { cwd: rootDir, encoding: 'utf8', timeout: 30_000 });
  assert.deepEqual(JSON.parse(restarted.trim().split('\n').at(-1)), {
    version: '2.4.0', paths, defaults: ['user-layout', 'user-layout'], found: [true, true],
  });
  console.log('✓ v2.3.0 → v2.4.0 真实安装器与重启验证通过，配置、模板、注册表、输出和数据未变');
} finally {
  studio?.server.close();
  fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 3 });
}
