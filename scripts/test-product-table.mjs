import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { loadWorkbenchConfig, saveWorkbenchConfig } from '../core/config.mjs';
import { exportHistory } from '../core/studio/history.mjs';
import { createTableApi } from '../workflows/product-table/service.mjs';
import { tableTool } from '../workflows/product-table/steps.mjs';
import { parseTable } from '../workflows/product-table/parser.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

const parent = fs.realpathSync(os.tmpdir());
const rootDir = fs.mkdtempSync(path.join(parent, 'workbench-table-'));
const outputRoot = path.join(rootDir, '模拟输出');
const project = path.resolve(import.meta.dirname, '..');
let calls = 0, response = '';
const api = createTableApi(rootDir, async (_url, init) => {
  calls++;
  assert.doesNotMatch(init.body, /不应外发|内部|供应商|A@B/);
  assert.match(init.body, /X-01/);
  if (init.headers['x-goog-api-key']) return Response.json({ candidates: [{ content: { parts: [{ text: response }] } }] });
  return Response.json({ choices: [{ message: { content: response } }] });
});
const post = (action, body) => api.handle('POST', action, body);
const load = text => post('load', { text });
const source = '型号\t分类\t内部价格\t供应商\t备注\nX-01\t原分类\t不应外发\tA@B\t第一行\nX-02\t其他\t123\t供应\t第二行';
const select = tab => ({ token: tab.token, rowIds: tab.rows.map(r => r.id), columns: [tab.titleColumn],
  audience: 'internal', titleColumn: tab.titleColumn, levels: tab.levels });

try {
  fs.copyFileSync(path.join(project, 'package.json'), path.join(rootDir, 'package.json'));
  fs.mkdirSync(path.join(rootDir, 'core/studio'), { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'core/studio/server.mjs'), '');
  for (const file of ['registry.json', 'product-table/workflow.yaml', 'ecommerce-detail/workflow.yaml',
    'ecommerce-detail/templates/ecom-warm-story/template.yaml']) {
    fs.cpSync(path.join(project, 'workflows', file), path.join(rootDir, 'workflows', file), { recursive: true });
  }
  const regFile = path.join(rootDir, 'workflows/registry.json');
  fs.writeFileSync(path.join(rootDir, 'workflows/ecommerce-detail/templates/registry.json'),
    JSON.stringify({ templates: [{ id: 'ecom-warm-story' }] }));
  const reg = JSON.parse(fs.readFileSync(regFile));
  reg.workflows = reg.workflows.filter(w => w.id !== 'product-table');
  fs.writeFileSync(regFile, JSON.stringify(reg));
  const t = await load(source), base = select(t);
  const [title, category, price, supplier] = t.columns.map(c => c.id);
  assert.equal(t.titleColumn, title);
  assert.equal(t.columns[2].sensitive, true);
  await assert.rejects(post('export', base), { code: 'OUTPUT_PATH_REQUIRED' });
  await assert.rejects(post('preset', { ...base, name: '甲', action: 'save' }), { code: 'OUTPUT_PATH_REQUIRED' });
  assert.ok(!fs.existsSync(path.join(rootDir, 'data')));
  const access = { [title]: 'public', [price]: 'public', [supplier]: 'public' };
  const external = { ...base, access, audience: 'external' };
  await assert.rejects(post('copy', { ...external, columns: [price] }), /公开/);
  await assert.rejects(post('copy', { ...external, levels: [price], showLevels: true }), /公开/);
  await assert.rejects(post('copy', { ...external, levels: [price], summary: true }), /公开/);
  const wfPath = path.join(rootDir, 'workflows/product-table/workflow.yaml');
  const wf = fs.readFileSync(wfPath, 'utf8');
  fs.writeFileSync(wfPath, wf.replace('sensitiveKeywords: [', 'sensitiveKeywords: [备注, '));
  await assert.rejects(post('copy', external), /新增的敏感列/);
  await assert.rejects(post('ai', { ...external, action: 'prompt' }), /新增的敏感列/);
  fs.writeFileSync(wfPath, wf);
  const confusable = await load('型号\t成\u2060本\nZ1\t10');
  assert.equal(confusable.columns[1].sensitive, true);
  await assert.rejects(post('copy', { ...base, columns: [title, title] }), /重复/);
  const promptOptions = { ...external, action: 'prompt' };
  await assert.rejects(post('ai', { ...promptOptions, columns: [price] }), /公开/);
  await assert.rejects(post('ai', { ...promptOptions, columns: [category] }), /公开/);
  const { prompt } = await post('ai', promptOptions);
  assert.match(prompt, /X-01/);
  assert.doesNotMatch(prompt, /供应商|不应外发|原分类|备注|内部/);
  await assert.rejects(post('ai', { ...promptOptions, action: 'model' }), /授权/);
  assert.equal(calls, 0);
  const [r1, r2] = base.rowIds;
  const plan = { version: 1, sourceHash: t.sourceHash, rowPaths: { [r1]: ['甲组'] },
    columnGroups: [{ name: '基础', columns: [title] }], cells: { [r1]: '伪造' }, suggestedRows: [r1] };
  const importPlan = patch => post('ai', { ...external, action: 'import', response: JSON.stringify({ ...plan, ...patch }) });
  await assert.rejects(importPlan({ rowPaths: { bogus: ['甲'] } }), /未知行/);
  await assert.rejects(importPlan({ sourceHash: 'stale' }), /摘要/);
  await assert.rejects(importPlan({ suggestedColumns: [price] }), /不存在/);
  const schema = await importPlan({});
  assert.equal(schema.rowPaths[r2][0], '未分类');
  assert.equal(schema.suggestedRows[0], r1);
  const request = { ...external, schemaId: schema.schemaId, showLevels: true };
  assert.equal((await post('copy', request)).text, '一级分类\t型号\r\n甲组\tX-01\r\n未分类\tX-02');
  const next = await post('ai', { ...external, rowIds: [r2], action: 'import', schemaId: schema.schemaId,
    response: JSON.stringify({ ...plan, suggestedRows: [], rowPaths: { [r2]: ['乙组'] } }) });
  assert.deepEqual(next.rowPaths, { [r1]: ['甲组'], [r2]: ['乙组'] });
  saveWorkbenchConfig(rootDir, { paths: { outputRoot }, ai: { text: {
    baseUrl: 'https://example.invalid/v1', apiKey: 'test-only', model: 'test' } } });
  response = JSON.stringify(plan);
  await post('ai', { ...promptOptions, action: 'model', useAI: true });
  assert.equal(calls, 1);
  saveWorkbenchConfig(rootDir, { ai: { text: { provider: 'gemini' } } });
  assert.deepEqual((await post('ai', { ...promptOptions, action: 'model', useAI: true })).rowPaths, schema.rowPaths);
  assert.equal(calls, 2);
  const saved = await post('preset', { ...request, name: '按型号对齐', action: 'save' });
  const id = saved.presets[0].id;
  const reordered = await load('型号\t分类\nX-03\t新\nX-01\t旧');
  const applied = await post('preset', { token: reordered.token, action: 'apply', id });
  assert.deepEqual(applied.rowPaths, { [r1]: ['未分类'], [r2]: ['甲组'] });
  assert.equal(applied.access[title], 'unknown');
  await assert.rejects(post('preset', { token: t.token, action: 'remove', id: '../no' }), /无效/);
  await post('preset', { token: t.token, action: 'remove', id });
  const output = await post('export', { ...request, title: '外发表', formats: ['xlsx', 'csv'], manifest: true });
  assert.equal(output.files.length, 3);
  for (const file of output.files.slice(1)) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /供应商|不应外发|内部|伪造/);
  const result = await parseTable({ name: 'out.xlsx', bytes: fs.readFileSync(output.files[0]) });
  assert.deepEqual(result.columns.map(c => c.name), ['一级分类', '型号']);
  assert.equal(result.rows[0].cells.s1c2, 'X-01');
  assert.equal((await createTableApi(rootDir).handle('GET', 'state')).history[0].outDir, output.outDir);

  const files = ['型号,品牌,品牌\nC1,甲,乙', '品牌,型号,品牌\n丙,C2,丁'].map((s, i) => ({
    name: '演示' + i + '.csv', base64: Buffer.from(s).toString('base64'),
  }));
  const combo = await post('load', { files });
  assert.equal(combo.rows.length, 2);
  assert.equal(combo.rows[1].cells[combo.titleColumn], 'C2');
  assert.equal(combo.rows[1].cells[combo.columns[3].id], '丁');
  const single = await post('reparse', { token: combo.token, sheets: [combo.sheets[1]] });
  assert.equal(single.rows.length, 1);
  assert.equal(single.sheets.length, 2);
  await assert.rejects(post('copy', select(combo)), /失效/);

  const file = path.join(rootDir, '样例.csv');
  fs.writeFileSync(file, '型号,分类,成本\nZ1,甲,99\nZ2,乙,127');
  const tool = (action, args) => tableTool(rootDir, 'workbench_table_' + action, { file, ...args });
  const inspected = await tool('inspect');
  assert.doesNotMatch(JSON.stringify(inspected.samples), /Z1|99/);
  await assert.rejects(tool('inspect', { sampleColumns: ['成本'] }), /不存在/);
  const args = { sourceHash: inspected.sourceHash, groupBy: ['分类'] };
  const { tree } = await tool('apply_schema', args);
  assert.equal(tree.children.length, 2);
  const page = await tool('apply_schema',{...args,limit:1,offset:1});
  assert.deepEqual(page.tree.children,tree.children.slice(1));
  await assert.rejects(tool('apply_schema',{...args,limit:301}),/300/);
  const selection = { ...args, rowIds: tree.children[0].rowIds, columns: ['型号'] };
  const mcp = await tool('export', selection);
  assert.ok(fs.existsSync(mcp.files[0]));
  const rpc = (suffix, args = {}) => {
    const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'workbench_table_' + suffix, arguments: { file, ...args } } }) + '\n';
    const out = execFileSync(process.execPath, ['core/mcp/server.mjs'], { cwd: project, input, encoding: 'utf8' });
    return JSON.parse(JSON.parse(out).result.content[0].text);
  };
  assert.equal(rpc('inspect').sourceHash, inspected.sourceHash);
  assert.deepEqual(rpc('apply_schema', args).tree, tree);
  assert.equal(rpc('export', { ...selection, outRoot: '' }).code, 'OUTPUT_PATH_REQUIRED');
  assert.ok(fs.existsSync(rpc('export', { ...selection, outRoot: outputRoot }).files[0]));
  const cli = dir => spawnSync(process.execPath, ['core/runner.mjs', 'run', 'product-table',
    '--file', file, '--group-by', '分类', '--out-root', dir], { cwd: project, encoding: 'utf8' });
  assert.equal(cli('').status, 2);
  const ran = cli(outputRoot);
  assert.equal(ran.status, 0, ran.stderr);
  fs.appendFileSync(file, '\nZ3,乙,1');
  await assert.rejects(tool('export', selection), /摘要|变化/);

  const history = exportHistory(rootDir, 'render');
  history.add({ workflowId: 'pdp-generator', template: { name: '自建' }, outDir: output.outDir,
    sliceReport: [{ file: 'full/sample.png', width: 1, height: 1, sizeKb: 1 }] });
  assert.equal(exportHistory(rootDir, 'render').load()[0].template.name, '自建');
  const { server, url } = await startStudioServer({ rootDir, port: 0 });
  try {
    const http = (action, body) => fetch(url + '/api/table/' + action, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const loaded = await (await http('load', { text: source })).json();
    const blocked = await http('export', { ...select(loaded), outRoot: '' });
    assert.equal(blocked.status, 400);
    assert.equal((await blocked.json()).code, 'OUTPUT_PATH_REQUIRED');
    const request = body => fetch(url + '/api/render-defaults', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const preferences = { workflowId: 'ecommerce-detail', template: 'ecom-warm-story', outputRoot };
    assert.equal((await request({ ...preferences, template: 'missing' })).status, 400);
    const res = await request(preferences);
    assert.equal(res.status, 200);
    assert.doesNotMatch(await res.text(), /test-only/);
    const { config } = loadWorkbenchConfig(rootDir);
    assert.equal(config.renderDefaults['ecommerce-detail'].template, preferences.template);
    assert.equal(config.paths.outputRoot, outputRoot);
    assert.equal(config.ai.text.apiKey, 'test-only');
  } finally { server.close(); }
  console.log('智能选表回归通过，已核验权限、AI、预设、合表、Excel 回读、MCP、默认模板和跨重启记录');
} finally {
  assert.equal(path.dirname(fs.realpathSync(rootDir)), parent);
  fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 3 });
}
