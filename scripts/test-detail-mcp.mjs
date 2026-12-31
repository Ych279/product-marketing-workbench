// The real stdio server with only the bundled fictional speaker in a fresh workspace.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';

const appRoot = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(requireOutputRoot({rootDir: appRoot, outRootOverride: os.tmpdir()}));
const tmp = fs.mkdtempSync(path.join(parent, 'detail-mcp-'));
const server = path.join(appRoot, 'core/mcp/server.mjs');
const workspace = path.join(tmp, 'workspace');
const options = { cwd: tmp, windowsHide: true, env: { ...process.env, PMW_DESKTOP_WORKSPACE: workspace } };
const source = { sku: 'studio-demo' };
const common = ['status', 'list_templates', 'qa_check'];
const flyer = ['run_pdp', 'inspect_flyer_photos', 'view_flyer_photos', 'prepare_flyer_repairs'];
const shop = ['run_ecommerce', 'inspect_ecommerce', 'view_ecommerce_assets', 'prepare_ecommerce_repairs',
  'design_ecommerce', 'catalog_ecommerce', 'compose_ecommerce', 'attach_ecommerce_scenes'];
const unrelated = ['set_output_root', 'new_sku', 'table_inspect', 'table_apply_schema', 'table_export',
  'inspect_listing', 'prepare_listing'];
const denied = 'MCP_SCOPE_DENIED';

async function client(scope, test) {
  const flags = scope ? ['--scope', scope] : [];
  const child = spawn(process.execPath, [server, ...flags], { ...options, stdio: ['pipe', 'pipe', 'inherit'] });
  const exit = once(child, 'exit');
  const lines = readline.createInterface({input: child.stdout})[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method, params) {
    child.stdin.write(JSON.stringify({id: ++id, method, params, jsonrpc: '2.0'}) + '\n');
    const line = await lines.next();
    assert.ok(!line.done, 'MCP 意外退出');
    const message = JSON.parse(line.value);
    assert.equal(message.id, id);
    assert.ok(!message.error, JSON.stringify(message.error));
    return message.result;
  }
  async function call(name, args = {}, code) {
    const response = await rpc('tools/call', { name: 'workbench_' + name, arguments: args });
    const data = JSON.parse(response.content[0].text);
    assert.equal(response.isError, !!code, name + ' ' + response.content[0].text.slice(0, 350));
    if (code) assert.equal(data.code, code, name + ' ' + data.error);
    return data;
  }
  try {
    const info = await rpc('initialize', {});
    assert.equal(info.serverInfo.name, 'product-marketing-workbench' + (scope ? '-' + scope : ''));
    const { tools } = await rpc('tools/list', {});
    await test(call, tools, info.instructions);
  } finally {
    child.stdin.end();
    assert.equal((await exit)[0], 0);
  }
}

try {
  const rootDir = prepareDesktopWorkspace({appRoot, workspace});
  const outputRoot = requireOutputRoot({rootDir, outRootOverride: path.join(tmp, '成品')});
  for (const flags of [['--scope'], ['--scope', 'full'], ['--scope', 'wrong'], ['--scope=flyer'],
    ['--scope', 'flyer', '--scope', 'ecommerce'], ['--scope', 'design', '--extra']]) {
    const bad = spawnSync(process.execPath, [server, ...flags], { ...options, encoding:'utf8',
      input: '{"id":1,"jsonrpc":"2.0","method":"tools/list"}\n' });
    assert.equal(bad.status, 2, bad.stderr);
    assert.equal(bad.stdout, '');
  }

  await client(undefined, async (call, tools, instructions) => {
    const names = tools.map(t => t.name);
    for (const name of [...common, ...flyer, ...shop, ...unrelated]) assert.ok(names.includes('workbench_' + name), name);
    assert.match(instructions, /workbench_prepare_listing/);
    const full = await call('status');
    assert.ok(full.workflows.some(w => w.id === 'product-table'));
    assert.equal(full.scope, undefined);
    assert.equal((await call('list_templates')).workflowId, 'pdp-generator');
    assert.equal((await call('qa_check', source)).ecommerce, undefined);
  });

  for (const scope of ['design', 'flyer', 'ecommerce']) {
    const canFlyer = scope !== 'ecommerce';
    const canShop = scope !== 'flyer';
    const ids = [canFlyer && 'pdp-generator', canShop && 'ecommerce-detail'].filter(Boolean);
    await client(scope, async (call, tools, instructions) => {
      const allowed = [...common, ...(canFlyer ? flyer : []), ...(canShop ? shop : [])];
      assert.deepEqual(tools.map(t => t.name).sort(), allowed.map(n => 'workbench_' + n).sort());
      const templateTool = tools.find(t => t.name === 'workbench_list_templates');
      assert.deepEqual(templateTool.inputSchema.properties.workflowId.enum, ids);
      for (const name of [...unrelated, ...(!canFlyer ? flyer : []), ...(!canShop ? shop : [])]) {
        await call(name, name === 'set_output_root' ? {outputRoot: path.join(tmp, 'wrong')} : {}, denied);
      }
      if (scope === 'design') {
        assert.equal((await call('status')).outputRoot, null);
        await call('run_pdp', source, 'OUTPUT_PATH_REQUIRED');
        saveWorkbenchConfig(rootDir, {paths: {outputRoot}});
      }
      const status = await call('status');
      assert.ok(status.nextStep.length < 250);
      assert.equal(status.scope, scope);
      assert.equal(status.rootDir, rootDir);
      assert.equal(status.outputRoot, outputRoot);
      assert.ok(status.outputId && status.availableSkus.includes(source.sku));
      if (canFlyer) {
        await call('inspect_flyer_photos', {...source, outputId: status.outputId}, 'PHOTO_MODE_REQUIRED');
      }
      if (canShop) {
        await call('design_ecommerce', {save: true, designId: 'not-issued', outputId: status.outputId}, 'DESIGN_EXPIRED');
        assert.match(instructions, /白底图不出任务/);
        assert.match(instructions, /禁止向生图工具提交产品图/);
      }
      assert.deepEqual(status.workflows.map(w => w.id), ids);
      assert.deepEqual(Object.keys(status.renderSelections), ids);
      assert.deepEqual(Object.keys(status.runTools), ids);
      assert.equal('kbDir' in status, false);
      const templates = await call('list_templates');
      assert.equal(templates.workflowId, ids[0]);
      assert.equal(templates.runTool, status.runTools[ids[0]]);
      if (ids.includes('ecommerce-detail')) {
        for (const productMode of ['single','series','kit']) {
          const selection=await call('list_templates',{productMode});
          assert.equal(selection.workflowId,'ecommerce-detail');
          const actual=selection.templates.map(t=>t.id);
          assert.deepEqual(actual,productMode==='kit'?['ecom-kit-studio','ecom-kit-light','ecom-kit-focus']:
            ['ecom-flagship','ecom-conversion','ecom-clean-light','ecom-warm-story','ecom-stage-orange']);
          assert.ok(selection.templates.every(t=>t.productModes.includes(productMode)));
        }
      } else assert.equal(templateTool.inputSchema.properties.productMode,undefined);
      for (const workflowId of ['product-table', 'pdp-generator', 'ecommerce-detail', [ids[0]], null]) {
        if (!ids.includes(workflowId)) await call('list_templates', {workflowId}, denied);
        else assert.equal((await call('list_templates', {workflowId})).workflowId, workflowId);
      }
      await call('qa_check', {...source, workflowId: 'product-table'}, denied);
      const qa = await call('qa_check', source);
      assert.equal(qa.ok, true, JSON.stringify(qa.errors));
      // A corrupt saved ecommerce layout must not block the independent flyer.
      const specFile = path.join(rootDir, 'products', source.sku, 'spec.yaml');
      const original = fs.readFileSync(specFile);
      fs.appendFileSync(specFile, '\necommerce: {enabled: true, version: 999}\n');
      const broken = await call('qa_check', source);
      fs.writeFileSync(specFile, original);
      assert.equal(broken.ok, canFlyer);
      assert.equal(broken.ecommerce?.ok, canShop ? false : undefined);
      if (scope === 'design') {
        // A flyer-only variant error must not hide the ordinary ecommerce result.
        fs.appendFileSync(specFile, '\nvariants: {version: 1, scope: flyer}\n');
        const flyerError = await call('qa_check', source);
        fs.writeFileSync(specFile, original);
        assert.equal(flyerError.ok, false);
        assert.match(flyerError.errors[0], /规格/);
        assert.equal(flyerError.ecommerce.ok, true);
        assert.equal(qa.ecommerce.ok, true);
        for (const hint of [instructions, qa.nextStep, flyerError.nextStep]) {
          assert.match(hint, /彩页.*顶层 ok.*电商.*ecommerce\.ok/);
        }
      }
      const exposed = JSON.stringify([tools, instructions, status, templates, qa]);
      assert.doesNotMatch(exposed, /workbench_(?:inspect_listing|prepare_listing|new_sku|table_|set_output_root)/);
      if (!canShop) assert.doesNotMatch(exposed, /ecommerce/i);
      if (!canFlyer) {
        assert.doesNotMatch(exposed, /flyer|workbench_run_pdp|pdp-generator/i);
        assert.ok(qa.ecommerce.ok);
        assert.match(qa.markdown, /^# 电商详情页质检报告/);
      }
      if (scope === 'design') return;
      const run = canFlyer ? 'run_pdp' : 'run_ecommerce';
      await call(run, { ...source, outputId: 'expired' }, 'OUTPUT_TARGET_MISMATCH');
      await call(run, { ...source, outRoot: tmp }, 'OUTPUT_TARGET_MISMATCH');
      await call(run, { ...source, ...(canFlyer ? {ecommerceOutputs: 'full'} : {flyerOutputs: 'jpg'}) }, denied);
      const result = await call(run, { ...source, outputId: status.outputId,
        ...(canFlyer ? {flyerOutputs: 'jpg'} : {ecommerceOutputs: 'full', format: 'jpg'}) });
      assert.equal(result.exportStatus, 'exported');
      assert.equal(result.exportedFiles.length, 1);
      const image = result.exportedFiles[0].path;
      assert.ok(image.startsWith(outputRoot + path.sep));
      assert.equal(fs.readFileSync(image).readUInt16BE(), 0xffd8);
    });
  }
  console.log('专用 MCP 通过：参数校验、完整版兼容、三种工具范围、独立质检、输出目录保护和两种实际 JPG 出图。');
} finally {
  const target = fs.realpathSync(tmp);
  assert.equal(path.dirname(target), parent);
  assert.ok(path.basename(target).startsWith('detail-mcp-'));
  fs.rmSync(target, {recursive:true, force:true});
}
