import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { prepareDesktopWorkspace, programRoot } from '../core/desktop-workspace.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { listWorkflowTemplates, listWorkflows } from '../core/registry.mjs';
import { runWorkflow } from '../core/runner.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { paths as libraryPaths } from '../workflows/kb-manager/store.mjs';

const appRoot = fs.realpathSync(path.resolve(import.meta.dirname, '..'));
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pmw-desktop-')));
const file = (...names) => path.join(temp, ...names);
function put(name, contents) {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), contents, { flag: 'wx' });
}
const prepare = workspace => prepareDesktopWorkspace({ appRoot, workspace });
const run = (rootDir, workflowId = 'pdp-generator', qaOnly = true) =>
  runWorkflow({ rootDir, workflowId, options: { qaOnly, sku: 'studio-demo', quiet: true } });
try {
  assert.equal(programRoot(appRoot), appRoot);
  assert.throws(() => prepare(''), /完整路径/);
  assert.throws(() => prepare(appRoot), /程序文件夹/);
  assert.throws(() => prepare(path.join(appRoot, 'core', 'misplaced')), /程序文件夹/);
  put('便携版/工作台.exe', '');
  fs.mkdirSync(file('便携版/app'));
  assert.throws(() => prepareDesktopWorkspace({ appRoot: file('便携版/app'), workspace: file('便携版/资料') }), /程序文件夹/);
  put('非空/原始资料.txt', 'unrelated');
  assert.throws(() => prepare(file('非空')), /空文件夹/);
  assert.deepEqual(fs.readdirSync(file('非空')), ['原始资料.txt']);

  const root = prepare(file('个人 工作空间'));
  const inRoot = name => path.join(root, name);
  assert.equal(programRoot(root), appRoot);
  assert.equal(listWorkflows(root).length, 5);
  const templates = listWorkflowTemplates(root);
  assert.equal(templates.length, 5);
  const teal = templates.find(t => t.id === 'stage-teal');
  assert.equal(teal.layout, 'stage-teal');
  assert.ok(teal.cssPath && fs.existsSync(teal.cssPath));
  const shopTemplates = listWorkflowTemplates(root, 'ecommerce-detail');
  assert.equal(shopTemplates.length, 8);
  assert.deepEqual(shopTemplates.filter(t=>t.layout.startsWith('kit-') && fs.existsSync(t.cssPath)).map(t=>t.layout),
    ['kit-studio','kit-light','kit-focus']);
  const orange = shopTemplates.find(t => t.id === 'ecom-stage-orange');
  assert.equal(orange.layout, 'stage-orange');
  assert.ok(fs.existsSync(orange.cssPath));
  assert.ok(!fs.readdirSync(root, { recursive: true }).some(name => /\.(?:m?js|bat|exe)$/.test(name)));
  assert.equal(fs.existsSync(inRoot('workbench.config.json')), false);
  assert.throws(() => requireOutputRoot({ rootDir: root }), { code: 'OUTPUT_PATH_REQUIRED' });
  const inApp = path.join(appRoot, 'core', 'private');
  for (const name of ['outputRoot', 'productsDir', 'kbDir']) {
    assert.throws(() => saveWorkbenchConfig(root, { paths: { [name]: inApp } }), { code: 'DESKTOP_PROGRAM_PATH' });
  }
  assert.throws(() => requireOutputRoot({ rootDir: root, outRootOverride: inApp }), { code: 'DESKTOP_PROGRAM_PATH' });
  assert.throws(() => libraryPaths(root, { kbDir: inApp, outRoot: temp }, true), { code: 'DESKTOP_PROGRAM_PATH' });
  assert.equal(fs.existsSync(inRoot('workbench.config.json')), false);
  assert.equal(requireOutputRoot({ rootDir: appRoot, outRootOverride: inApp }), inApp);
  await assert.rejects(run(root, 'pdp-generator', false), { code: 'OUTPUT_PATH_REQUIRED' });
  for (const id of ['pdp-generator', 'ecommerce-detail']) {
    assert.deepEqual((await run(root, id)).state.qa.errors, []);
  }
  const desktopSession = randomBytes(32).toString('hex');
  const { server, url } = await startStudioServer({ rootDir: root, port: 0, desktopSession, autoCheck: false });
  try {
    const headers = { 'x-pmw-session': desktopSession, 'content-type': 'application/json' };
    const get = async target => (await fetch(url + target, { headers })).json();
    const post = (target, body) => fetch(url + target, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await fetch(url + '/api/state')).status, 403);
    const state = await get('/api/state');
    assert.equal(state.desktop.workspace, root);
    assert.ok(state.templates.some(t => t.id === 'stage-teal'));
    assert.ok(!state.ecomTemplates.some(t => t.id === 'stage-teal'));
    const clone = await post('/api/templates/clone', {
      workflowId: 'pdp-generator', baseId: 'stage-teal', newId: 'my-stage', name: '自定义双栏',
    });
    assert.equal(clone.status, 200);
    const copy = listWorkflowTemplates(root).find(t => t.id === 'my-stage');
    assert.equal(copy.layout, 'stage-teal');
    assert.deepEqual(fs.readFileSync(copy.cssPath), fs.readFileSync(teal.cssPath));
    assert.deepEqual(state.products.map(product => product.id), ['studio-demo']);
    const mcp = state.mcpConfig.mcpServers['product-marketing-workbench'];
    assert.equal(mcp.env.PMW_DESKTOP_WORKSPACE, root);
    assert.equal(mcp.command, process.execPath);
    assert.deepEqual(mcp.args, [path.join(appRoot, 'core/mcp/server.mjs')]);
    const denied = await post('/api/pdp/run', { sku: 'studio-demo' });
    assert.equal(denied.status, 400);
    assert.equal((await denied.json()).code, 'OUTPUT_PATH_REQUIRED');
    assert.equal((await post('/api/paths/set', { outputRoot: inApp })).status, 400);
    const created = await post('/api/pdp/new-sku', { name: '桌面虚构产品', template: 'catalog-clean' });
    assert.equal((await created.json()).dir, inRoot('products/桌面虚构产品'));
    assert.ok(fs.existsSync(inRoot('products/桌面虚构产品/spec.yaml')));
  } finally {
    server.close();
  }
  const css = inRoot('workflows/pdp-generator/templates/catalog-clean/override.css');
  fs.appendFileSync(css, '\n/* local */');
  saveWorkbenchConfig(root, { paths: { outputRoot: file('自选成品') } });
  assert.equal(prepare(root), root);
  assert.equal(requireOutputRoot({ rootDir: root }), file('自选成品'));
  assert.match(fs.readFileSync(css, 'utf8'), /local/);

  // A selected v2 installation can contain arbitrary JS. Never import it.
  put('旧版/package.json', '{"name":"product-marketing-workbench","version":"2.7.0"}');
  put('旧版/workflows/registry.json', fs.readFileSync(inRoot('workflows/registry.json')));
  const catalog = '旧版/workflows/pdp-generator/templates/registry.json';
  const v1 = { version: 1, defaultTemplate: 'my-old', templates: [
    { id: 'my-old' }, { id: 'hifi-flagship' }, { id: 'compact-cards', enabled: false },
  ] };
  put(catalog, JSON.stringify(v1));
  const shopCatalog = '旧版/workflows/ecommerce-detail/templates/registry.json';
  const shopV1 = {version:1,defaultTemplate:'ecom-warm-story',templates:[
    {id:'ecom-warm-story'}, {id:'ecom-flagship',enabled:false}, {id:'ecom-clean-light'},
  ]};
  put(shopCatalog, JSON.stringify(shopV1));
  put('旧版/workflows/pdp-generator/templates/my-old/template.yaml', 'id: my-old\nname: 旧模板\n');
  put('旧版/workflows/pdp-generator/steps.mjs', 'throw Error("workspace script executed");');
  put('旧版/scripts/new-sku.mjs', 'throw Error("workspace script executed");');
  put('旧版/workbench.config.json', '{"paths":{"productsDir":"我的产品"}}');
  put('旧版/data/keep.txt', 'keep');
  const legacy = prepare(file('旧版'));
  assert.equal(fs.readFileSync(file('旧版/data/keep.txt'), 'utf8'), 'keep');
  assert.equal(fs.readFileSync(file('旧版/workbench.config.json'), 'utf8'), '{"paths":{"productsDir":"我的产品"}}');
  assert.equal(fs.existsSync(file('旧版/.pmw-workspace.json')), false);
  assert.deepEqual((await run(legacy)).state.qa.errors, []);
  const rpc = (name, args = {}) => {
    const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n';
    const reply = execFileSync(process.execPath, [path.join(appRoot, 'core/mcp/server.mjs')], {
      input, encoding: 'utf8', cwd: temp, windowsHide: true, env: { ...process.env, PMW_DESKTOP_WORKSPACE: legacy },
    });
    const { result } = JSON.parse(reply);
    assert.equal(result.isError, false, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  assert.equal(rpc('workbench_status').rootDir, legacy);
  const available = rpc('workbench_list_templates').templates;
  assert.deepEqual(available.map(t => t.id), ['my-old', 'hifi-flagship', 'stage-teal']);
  assert.equal(available[0].isDefault, true);
  assert.equal(fs.readFileSync(file(catalog), 'utf8'), JSON.stringify(v1));
  const shopIds = () => listWorkflowTemplates(prepare(legacy),'ecommerce-detail').map(t => t.id);
  const kitIds = ['ecom-kit-studio','ecom-kit-light','ecom-kit-focus'];
  assert.deepEqual(shopIds(), ['ecom-warm-story','ecom-clean-light','ecom-stage-orange',...kitIds]);
  assert.equal(fs.readFileSync(file(shopCatalog),'utf8'),JSON.stringify(shopV1));
  for (const changed of [
    {...shopV1,templates:[...shopV1.templates,{id:'ecom-stage-orange',enabled:false}]},
    {...shopV1,version:2},
  ]) {
    fs.writeFileSync(file(shopCatalog),JSON.stringify(changed));
    assert.deepEqual(shopIds(), ['ecom-warm-story','ecom-clean-light',...kitIds]);
  }
  fs.writeFileSync(file(shopCatalog),JSON.stringify({...shopV1,version:2,
    templates:[{id:'ecom-kit-light',enabled:false},...shopV1.templates]}));
  assert.deepEqual(shopIds(), ['ecom-warm-story','ecom-clean-light','ecom-kit-studio','ecom-kit-focus']);
  fs.writeFileSync(file(shopCatalog),JSON.stringify({...shopV1,version:3}));
  assert.deepEqual(shopIds(), ['ecom-warm-story','ecom-clean-light']);
  for (const changed of [
    { ...v1, templates: [...v1.templates, { id: 'stage-teal', enabled: false }] },
    { ...v1, version: 2 },
  ]) {
    fs.writeFileSync(file(catalog), JSON.stringify(changed));
    assert.deepEqual(listWorkflowTemplates(prepare(legacy)).map(t => t.id), ['my-old', 'hifi-flagship']);
  }
  // Use a disposable copy of the selector so even a regression cannot write
  // workbench.config.json in the developer's program directory.
  const selectorApp = file('测试程序');
  fs.cpSync(path.join(appRoot, 'core'), path.join(selectorApp, 'core'), { recursive: true });
  const select = args => execFileSync(process.execPath, [path.join(selectorApp, 'core/select-folder.mjs'), ...args], {
    encoding: 'utf8', cwd: temp, windowsHide: true, env: { ...process.env, PMW_DESKTOP_WORKSPACE: legacy },
  });
  select(['--set-output', file('交付 # 桌面')]);
  assert.equal(rpc('workbench_status').outputRoot, file('交付 # 桌面'));
  assert.equal(requireOutputRoot({ rootDir: legacy }), file('交付 # 桌面'));
  select(['--clear-output']);
  assert.equal(rpc('workbench_status').outputRoot, null);
  assert.ok(!fs.existsSync(path.join(selectorApp, 'workbench.config.json')));
  rpc('workbench_new_sku', { sku: 'DEMO-TEST' });
  assert.ok(fs.existsSync(file('旧版/我的产品/DEMO-TEST/spec.yaml')));
  const registry = file('旧版/workflows/registry.json');
  fs.writeFileSync(registry, '{"workflows":[{"id":"unknown","dir":"workflows/pdp-generator"}]}');
  await assert.rejects(run(legacy, 'unknown'), /内置工作流/);

  put('有链接/.pmw-workspace.json', '{"schema":1}');
  fs.mkdirSync(file('其他目录'));
  fs.symlinkSync(file('其他目录'), file('有链接/workflows'), 'junction');
  assert.throws(() => prepare(file('有链接')), /链接/);
  assert.deepEqual(fs.readdirSync(file('其他目录')), []);
  assert.equal(fs.existsSync(file('有链接/products')), false);
  fs.symlinkSync(appRoot, file('指向程序'), 'junction');
  assert.throws(() => requireOutputRoot({ rootDir: root, outRootOverride: file('指向程序/core/成品') }),
    { code: 'DESKTOP_PROGRAM_PATH' });
  console.log('✓ 桌面工作空间初始化、旧版接入、保留自定义、会话验证、MCP、新建型号、出图门禁与程序隔离通过。');
} finally {
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}
