import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveWorkbenchConfig } from '../core/config.mjs';
import { createKnowledgeApi } from '../core/studio/kb.mjs';
import { createTableApi } from '../workflows/product-table/service.mjs';

const parent = fs.realpathSync(os.tmpdir());
const rootDir = fs.mkdtempSync(path.join(parent, 'workbench-table-kb-'));
const kbDir = path.join(rootDir, '合成库');
const source = path.join(rootDir, '虚构资料');
const outputRoot = path.join(rootDir, '输出目录');
const fixedTime = new Date('2025-08-01T12:00:00Z');
const first = path.join(source, '甲.txt');
function writeFirst(color) {
  fs.writeFileSync(first, '型号：DEMO-101\n颜色：' + color + '\n重量：1.2 kg');
  fs.utimesSync(first, fixedTime, fixedTime);
}

let calls = 0;
const offline = async () => { calls++; throw new Error('测试禁止联网'); };
const kb = createKnowledgeApi(rootDir, offline);
const table = createTableApi(rootDir, offline);
const load = () => table.handle('POST', 'load', { knowledge: true });
const copy = ({ token, rows, columns }) => table.handle('POST', 'copy', {
  token, rowIds: rows.map(row => row.id), columns: columns.map(column => column.id), audience: 'internal',
});
async function choose(model, confirm = true) {
  const product = await kb.handle('GET', 'organize/product', { model });
  const { field, revision, options } = product.items.find(item => item.field === '颜色');
  await kb.handle('POST', 'organize/resolve', { model, field, revision, libraryDir: kbDir, optionId: confirm ? options[0].id : '' });
  return options[0].docId;
}
const edit = (id, isPublic) => kb.handle('POST', 'edit', { id, category: '示例', tags: [], isPublic });

try {
  for (const file of ['registry.json', 'kb-manager/workflow.yaml', 'product-table/workflow.yaml']) {
    fs.cpSync(path.resolve(import.meta.dirname, '../workflows', file), path.join(rootDir, 'workflows', file));
  }
  saveWorkbenchConfig(rootDir, { paths: { kbDir, outputRoot } });
  fs.mkdirSync(source);
  writeFirst('蓝色');
  fs.writeFileSync(path.join(source, '乙.txt'), '型号：DEMO-102\n颜色：绿色');
  fs.writeFileSync(path.join(source, '内部.txt'), '型号：DEMO-103\n颜色：紫色');
  await assert.rejects(load(), /知识库/);
  assert.ok(!fs.existsSync(kbDir));

  const { scanId } = await kb.handle('POST', 'scan', { dirs: [source], goal: '虚构产品参数测试' });
  const { preview } = await kb.handle('POST', 'next', { scanId });
  const documents = preview.documents.map(({ id, name, category, tags }) => ({
    id, category, tags, isPublic: name !== '内部.txt',
  }));
  assert.equal(documents.length, 3);
  await kb.handle('POST', 'commit', { token: preview.token, documents });
  await assert.rejects(load(), /采信|确认|符合/);
  const id = await choose('DEMO-101');
  await choose('DEMO-102');
  await choose('DEMO-103');
  const initial = await load();
  assert.deepEqual(initial.columns.map(c => c.name), ['型号', '颜色']);
  assert.equal(initial.rows.length, 2);
  assert.doesNotMatch(JSON.stringify(initial), /DEMO-103|紫色|内部\.txt|重量|1\.2 kg|虚构资料/);
  assert.equal((await copy(initial)).text, '型号\t颜色\r\nDEMO-101\t蓝色\r\nDEMO-102\t绿色');

  // Revoking visibility or undoing a decision invalidates the entire snapshot.
  await edit(id, false);
  await assert.rejects(copy(initial), /变化|变更|重新/);
  const filtered = await load();
  assert.equal(filtered.rows.length, 1);
  assert.doesNotMatch((await copy(filtered)).text, /DEMO-101|蓝色/);
  await edit(id, true);
  const restored = await load();
  await choose('DEMO-101', false);
  await assert.rejects(copy(restored), /变化|变更|重新/);
  assert.equal((await load()).rows.length, 1);
  await choose('DEMO-101');
  const earlier = await load();
  const current = await table.handle('POST', 'reparse', { token: earlier.token });
  await assert.rejects(copy(earlier), /失效|过期|重新|更新/);

  // Changing the content while preserving size and mtime must still block
  // use of the old confirmed value, even for an internal clipboard copy.
  const before = fs.statSync(first);
  writeFirst('红色');
  assert.equal(fs.statSync(first).size, before.size);
  assert.equal(fs.statSync(first).mtimeMs, before.mtimeMs);
  await assert.rejects(copy(current), /变化|变更|重新/);
  await assert.rejects(load(), /变化|变更|重新/);
  fs.appendFileSync(first, '\n版本更新');
  const fresh = await load();
  assert.equal(fresh.rows.length, 1);
  assert.equal((await copy(fresh)).text, '型号\t颜色\r\nDEMO-102\t绿色');
  saveWorkbenchConfig(rootDir, { paths: { kbDir: path.join(rootDir, '另一个库') } });
  await assert.rejects(copy(fresh), /变化|变更|重新|知识库/);
  assert.equal(calls, 0);
  console.log('智能选表知识库测试通过，涵盖公开授权、参数采信、来源变化、切库和旧快照失效');
} finally {
  kb.clear();
  assert.equal(path.dirname(fs.realpathSync(rootDir)), parent);
  fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 3 });
}
