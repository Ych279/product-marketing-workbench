// Compare the Studio snippets and visible tool list with the actual stdio server.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {chromium} from 'playwright-core';
import {requireLocalBrowser} from '../core/browser.mjs';
import {prepareDesktopWorkspace} from '../core/desktop-workspace.mjs';
import {requireOutputRoot, saveWorkbenchConfig} from '../core/config.mjs';
import {startStudioServer} from '../core/studio/server.mjs';

const {values} = parseArgs({options:{'out-root':{type:'string'}}});
const appRoot = path.resolve(import.meta.dirname,'..');
const temp = fs.realpathSync(os.tmpdir());
const tmp = fs.mkdtempSync(path.join(temp,'pmw-mcp-ui-'));
const name = 'product-marketing-workbench';
const listed = ({command,args,env}) => {
  const reply = execFileSync(command,args,{
    env:{...process.env,...env},cwd:tmp,encoding:'utf8',windowsHide:true,timeout:20000,
    input:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})+'\n',
  });
  return JSON.parse(reply).result.tools.map(tool=>tool.name).sort();
};
let browser,server;
try {
  const rootDir = prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'测试 workspace')});
  saveWorkbenchConfig(rootDir,{paths:{outputRoot:path.join(tmp,'export')}});
  let shots;
  if (values['out-root']) {
    const parent = requireOutputRoot({rootDir,outRootOverride:values['out-root']});
    fs.mkdirSync(parent,{recursive:true});
    shots = fs.mkdtempSync(path.join(parent,'mcp-config-'));
    console.log(shots);
  }
  const desktopSession = randomBytes(32).toString('hex');
  const headers = {'x-pmw-session':desktopSession};
  const studio = await startStudioServer({rootDir,port:0,autoCheck:false,desktopSession});
  server = studio.server;
  const state = await (await fetch(studio.url+'/api/state',{headers})).json();
  const base = {command:process.execPath,env:{PMW_DESKTOP_WORKSPACE:rootDir},args:[path.join(appRoot,'core','mcp','server.mjs')]};
  assert.deepEqual(state.mcpConfig,{mcpServers:{[name]:base}});
  assert.deepEqual(Object.keys(state.scopedMcpConfigs).sort(),['design','ecommerce','flyer']);

  browser = await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  const page = await browser.newPage({viewport:{width:1400,height:940}});
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===studio.url
    ? route.continue({headers:{...route.request().headers(),...headers}}) : route.abort());
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{ window.copied = text; }}});
  });
  const el = selector=>page.locator(selector);
  const shot = async id=>{
    if (!shots) return;
    await el('#toast').waitFor({state:'hidden'});
    await el('#view-mcp .ai-access').evaluate(n=>n.scrollTop=0);
    await page.screenshot({path:path.join(shots,id+'.png')});
  };
  await page.goto(studio.url);
  await page.waitForFunction(()=>window.workbenchReady);
  await el('[data-view=mcp]').click();
  assert.equal(await el('#mcpScope input:checked').inputValue(),'all');
  await el('.mcp-tools summary').click();
  const tools = {};
  for (const scope of ['all','flyer','ecommerce','design','all']) {
    await el('#mcpScope input[value='+scope+']').check();
    const expected = scope==='all' ? state.mcpConfig : state.scopedMcpConfigs[scope];
    const key = scope==='all' ? name : name+'-'+scope;
    const args = scope==='all' ? base.args : [...base.args,'--scope',scope];
    assert.deepEqual(expected,{mcpServers:{[key]:{...base,args}}});
    const text = await el('#mcpConfigTextarea').inputValue();
    assert.deepEqual(JSON.parse(text),expected);
    assert.equal(await el('#mcpPdp').isVisible(),scope!=='ecommerce');
    assert.equal(await el('#mcpEcom').isVisible(),scope!=='flyer');
    const guide = await el('.mcp-delivery').innerText();
    assert.equal(guide.includes('电商详情页'),scope!=='flyer');
    assert.equal(guide.includes('详情彩页'),scope!=='ecommerce');
    if (scope==='design' || scope==='flyer') await shot(scope);
    await el('#btnCopyMcp').click();
    const copied = await page.evaluate(()=>window.copied);
    assert.equal(copied,text);
    tools[scope] ??= listed(JSON.parse(copied).mcpServers[key]);
    const visible = await el('.mcp-tools .planned-step:visible strong').allTextContents();
    assert.deepEqual(visible.sort(),tools[scope]);
    assert.ok((await el('#mcpScopeHint').innerText()).includes(visible.length+' 个工具'));
  }
  assert.deepEqual(tools.design,[...new Set([...tools.flyer,...tools.ecommerce])].sort());
  assert.ok(!tools.design.some(id=>/table_|listing|new_sku|set_output_root/.test(id)));
  for (const width of [1024,700,398]) {
    await page.setViewportSize({width,height:820});
    await el('#mcpScope input[value=ecommerce]').check();
    assert.ok(await el('#view-mcp .ai-access').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    if (width===398) await shot('narrow');
  }
  await page.reload();
  await page.waitForFunction(()=>window.workbenchReady);
  assert.equal(await el('#mcpScope input:checked').inputValue(),'all');
  assert.deepEqual(errors,[]);
  console.log('MCP 配置界面通过，完整、彩页、电商和双出图配置与实际工具清单一致。');
} finally {
  await browser?.close();
  server?.close();
  if (path.dirname(fs.realpathSync(tmp))===temp && path.basename(tmp).startsWith('pmw-mcp-ui-')) {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
