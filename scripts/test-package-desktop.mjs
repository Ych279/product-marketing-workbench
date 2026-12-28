import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { requireOutputRoot } from '../core/config.mjs';
import { demoFiles, privateFile } from '../core/release-check.mjs';
import { installedVersion } from '../core/update-package.mjs';
import { desktopSources, destination } from './package-desktop.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');
const version = installedVersion(rootDir);
const noRoot = spawnSync(process.execPath, ['scripts/package-desktop.mjs', '--out-root', ''], {
  cwd: rootDir, encoding: 'utf8', windowsHide: true,
});
assert.equal(noRoot.status, 2);
assert.match(noRoot.stderr, /未选择输出路径/);

if (fs.existsSync(path.join(rootDir, '.git'))) {
  const files = desktopSources(rootDir, version);
  for (const [name, bytes] of files) assert.ok(Buffer.isBuffer(bytes), '桌面包缺少文件内容 ' + name);
  for (const workflow of ['pdp-generator', 'ecommerce-detail']) {
    const folder = 'workflows/' + workflow + '/templates/';
    for (const entry of JSON.parse(files.get(folder + 'registry.json')).templates) {
      if (entry.enabled === false) continue;
      for (const file of ['template.yaml', 'override.css']) {
        const name = folder + (entry.dir || entry.id) + '/' + file;
        assert.ok(files.get(name)?.length, '桌面包缺少模板文件 ' + name);
      }
    }
  }
  assert.deepEqual([...files.keys()].filter(name => name.startsWith('products/')).sort(), [...demoFiles].sort());
  assert.deepEqual([...files.keys()].filter(privateFile), []);
  for (const name of ['core/desktop.mjs', 'core/desktop-workspace.mjs', 'core/studio/public/index.html',
    'core/studio/assistant.mjs', 'core/studio/public/assistant.js', 'core/studio/public/assistant.css',
    'core/desktop-payload.mjs','core/desktop-update.mjs','core/desktop-bridge.mjs','core/desktop-shortcuts.mjs',
    'core/studio/server.mjs', 'workflows/pdp-generator/flyer-extras.mjs', 'scripts/new-sku.mjs', 'LICENSE', '.gitignore']) {
    assert.ok(files.get(name)?.length, name);
  }
  const config = JSON.parse(files.get('workbench.config.example.json'));
  assert.ok(!Object.values(config.paths).some(Boolean));
  assert.ok(!Object.values(config.ai).some(item => item.apiKey));
  assert.equal(JSON.parse(files.get('package.json')).version, version);
}

const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
if (values['out-root']) {
  const parent = requireOutputRoot({ rootDir, outRootOverride: values['out-root'] });
  fs.mkdirSync(parent, { recursive: true });
  const base = fs.realpathSync(parent);
  const temp = fs.mkdtempSync(path.join(base, '.test-desktop-dest-'));
  try {
    const first = destination(temp, version);
    assert.equal(first, 'product-marketing-workbench-' + version + '-desktop-win-x64');
    fs.writeFileSync(path.join(temp, first + '.zip'), '保留旧包', { flag: 'wx' });
    assert.equal(destination(temp, version), first + '-2');
    fs.mkdirSync(path.join(temp, first + '-2'));
    assert.equal(destination(temp, version), first + '-3');
    assert.equal(fs.readFileSync(path.join(temp, first + '.zip'), 'utf8'), '保留旧包');
  } finally {
    if (path.dirname(fs.realpathSync(temp)) === base && path.basename(temp).startsWith('.test-desktop-dest-')) {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
console.log('桌面打包检查通过，未选输出目录时拒绝打包，示例及配置仅来自已提交的文件。');
