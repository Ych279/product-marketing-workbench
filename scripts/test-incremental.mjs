import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { saveWorkbenchConfig } from '../core/config.mjs';
import { createIncremental } from '../workflows/kb-manager/incremental.mjs';
import { commitPlan, overview, search, withLibrary } from '../workflows/kb-manager/store.mjs';

const project = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(path.join(project, 'node_modules'));
const root = fs.mkdtempSync(path.join(parent, '.incremental-test-'));
const folder = name => path.join(root, name);
const kbDir = folder('本机知识库'), outputRoot = folder('测试输出');
const left = folder('甲 #1'), nested = path.join(left, '二层'), right = folder('乙 #2');
const dirs = [left, nested, right, left];
const item = i => path.join(i < 128 ? nested : right, String(i).padStart(4, '0') + '.md');
const commit = plan => withLibrary(root, true, db => commitPlan(db, plan, { documents: plan.documents }));
const count = () => withLibrary(root, false, db => overview(db).total);
const scan = () => queue.scan({ dirs, goal: '整理合成资料' });
const once = scanId => queue.next({ scanId });
const originalFetch = globalThis.fetch;
let requests = 0, queue = createIncremental(root);
try {
  globalThis.fetch = async () => { requests++; throw new Error('本机增量扫描不得联网。'); };
  for (const name of ['workflows/registry.json', 'workflows/kb-manager/workflow.yaml', 'workbench.config.example.json']) {
    fs.cpSync(path.join(project, name), folder(name));
  }
  for (const dir of [nested, right, folder('链接目标'), folder('products/studio-demo'), path.join(left, '.hidden')]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  for (let i = 0; i < 230; i++) fs.writeFileSync(item(i), '合成测试文档 ' + i);
  fs.copyFileSync(item(0), path.join(left, '重复副本.md'));
  for (const name of ['.hidden/隐藏.txt', '~临时.txt', '.env.txt', 'passwords.txt', 'credentials.csv', 'published-log.csv']) {
    fs.writeFileSync(path.join(left, name), '不应读取，此为合成测试 ' + name);
  }
  fs.writeFileSync(path.join(left, '空白.txt'), '');
  fs.writeFileSync(folder('链接目标/忽略.txt'), '链接指向的内容不应扫描。');
  const link = path.join(left, '目录链接');
  fs.symlinkSync(folder('链接目标'), link, process.platform === 'win32' ? 'junction' : 'dir');
  const fixed = new Date('2020-05-06T01:02:03Z');
  fs.utimesSync(item(88), fixed, fixed);
  await assert.rejects(scan(), /输出目录/);
  saveWorkbenchConfig(root, { paths: { outputRoot } });
  await assert.rejects(scan(), /知识库目录/);
  saveWorkbenchConfig(root, { paths: { kbDir } });
  for (const invalid of [[], ['relative'], [path.parse(root).root], [link], [path.join(left, '.hidden')]]) {
    await assert.rejects(queue.scan({ dirs: invalid }), /目录|文件夹/);
  }

  const first = await scan();
  assert.equal(first.dirs.length, 2);
  assert.equal(first.total, 232);
  assert.equal(first.added, 230);
  assert.equal(first.failed, 1);
  assert.equal(first.duplicates, 1);
  assert.equal(first.remaining, 230);
  await assert.rejects(once('wrong'), /失效/);
  const busy = once(first.scanId);
  await assert.rejects(once(first.scanId), /稍候/);
  const page = await busy;
  assert.equal(page.plan.mode, 'local');
  assert.equal(page.plan.documents.length, 100);
  assert.equal(page.remaining, 130);
  assert.ok(page.plan.documents.every(d => !d.isPublic && !d.duplicate));
  assert.ok(!fs.existsSync(kbDir) && !fs.existsSync(outputRoot), '仅扫描和预览不应落盘');
  assert.equal(commit(page.plan).imported, 100);
  queue.clear();
  await assert.rejects(once(first.scanId), /失效/);

  // 模拟重启，仅依靠已确认的索引继续，不能反复读取前 100 份。
  queue = createIncremental(root);
  const resumed = await scan();
  assert.equal(resumed.unchanged, 100);
  assert.equal(resumed.duplicates, 1);
  assert.equal(resumed.remaining, 130);
  const imported = new Set(page.plan.documents.map(d => d.digest));
  for (const expected of [100, 30]) {
    const batch = await once(resumed.scanId);
    assert.equal(batch.plan.documents.length, expected);
    for (const d of batch.plan.documents) {
      assert.ok(!imported.has(d.digest));
      imported.add(d.digest);
    }
    assert.equal(commit(batch.plan).imported, expected);
  }
  assert.equal(count(), 230);
  assert.equal((await once(resumed.scanId)).plan, null);
  assert.equal((await scan()).unchanged, 230);

  fs.writeFileSync(item(17), '改版后的合成文档');
  fs.unlinkSync(item(89));
  fs.writeFileSync(item(230), '这是一份新增文档');
  const delta = await scan();
  assert.deepEqual([delta.added, delta.changed, delta.unchanged, delta.missing], [1, 1, 228, 1]);
  assert.deepEqual(delta.missingFiles, [item(89)]);
  const changes = await once(delta.scanId);
  assert.equal(changes.done, true);
  assert.deepEqual(commit(changes.plan), { imported: 1, skipped: 0, updated: 1 });
  assert.equal(count(), 231, '缺失仅提示，不自动删除旧索引');
  assert.equal(withLibrary(root, false, db => search(db, { q: '改版后' })).total, 1);
  assert.equal((await queue.scan({ dirs: [right] })).missing, 0, '不能把未扫描目录里的资料误报为缺失');

  // 相同体积和时间戳也可以主动复核摘要。
  fs.writeFileSync(item(88), '合成测试文档 XY');
  fs.utimesSync(item(88), fixed, fixed);
  assert.equal((await scan()).changed, 0);
  const deep = await queue.scan({ dirs, verifyContent: true });
  assert.equal(deep.changed, 1);
  assert.equal(commit((await once(deep.scanId)).plan).updated, 1);

  fs.mkdirSync(folder('异常'));
  fs.writeFileSync(folder('异常/损坏.csv'), '"未闭合');
  fs.writeFileSync(folder('异常/变化.txt'), '排队中的文件');
  const bad = await queue.scan({ dirs: [folder('异常')], batchSize: 1 });
  fs.writeFileSync(folder('异常/变化.txt'), '已发生改动，请重新扫描');
  const failures = await once(bad.scanId);
  assert.equal(failures.failed, 2);
  assert.equal(failures.failures.length, 2);
  assert.equal(failures.done, true);
  assert.equal(failures.plan, null);

  // 单份都未超限，但合并后超过一页的文本预算，余下文件应自动延至下一页。
  fs.mkdirSync(folder('长文'));
  for (const letter of ['a', 'b', 'c']) fs.writeFileSync(folder('长文/' + letter + '.txt'), letter.repeat(2_700_000));
  const long = await queue.scan({ dirs: [folder('长文')] });
  const firstLong = await once(long.scanId);
  assert.equal(firstLong.plan.documents.length, 2);
  assert.equal(firstLong.remaining, 1);
  const lastLong = await once(long.scanId);
  assert.equal(lastLong.plan.documents.length, 1);
  assert.equal(lastLong.done, true);

  fs.writeFileSync(folder('products/studio-demo/spec.yaml'), 'name: 合成示例');
  const demo = await queue.scan({ dirs: ['products/studio-demo'], useAI: true, useVision: true });
  saveWorkbenchConfig(root, { paths: { kbDir: folder('其他知识库') } });
  await assert.rejects(once(demo.scanId), /变更/);
  saveWorkbenchConfig(root, { paths: { kbDir } });
  assert.equal((await once(demo.scanId)).plan.documents[0].name, 'spec.yaml');
  const pending = scan();
  queue.clear();
  await assert.rejects(pending, /取消/);
  assert.equal(requests, 0);
  assert.equal(fs.readFileSync(item(17), 'utf8'), '改版后的合成文档');
  assert.ok(!fs.existsSync(outputRoot));
  console.log('✓ 230 份虚构资料多目录增量回归通过，覆盖分页、重启续扫、去重、改删、失败、取消和目录隔离');
} finally {
  queue.clear();
  globalThis.fetch = originalFetch;
  assert.equal(path.dirname(fs.realpathSync(root)), parent);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
