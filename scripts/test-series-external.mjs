// MCP design modes share layout settings. Copying only transfers a one-off brief.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

const { values } = parseArgs({ options: { 'out-root': { type: 'string' } } });
const source = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(path.join(source, 'node_modules'));
const rootDir = fs.mkdtempSync(path.join(parent, '.workbench-series-external-'));
let server, browser;
try {
  const out = requireOutputRoot({rootDir, outRootOverride:values['out-root'] ?? path.join(rootDir,'test')});
  fs.mkdirSync(out, {recursive:true});
  const outputRoot = fs.mkdtempSync(path.join(out, '系列外部设计-'));
  for (const file of ['core','workflows','packs','package.json','.gitignore','workbench.config.example.json',...demoFiles]) {
    fs.cpSync(path.join(source,file),path.join(rootDir,file),{recursive:true});
  }
  const ecommerceBrief = {mode:'fixed',members:[{model:'FK-553',quantity:27}],target:'main',count:14,requirements:'虚构套装要求'};
  saveWorkbenchConfig(rootDir, {paths:{outputRoot},ecommerceBrief});
  const studio = await startStudioServer({rootDir,port:0,autoCheck:false});
  server = studio.server;
  const config = async () => (await (await fetch(studio.url+'/api/state')).json()).config;
  browser = await chromium.launch({executablePath:requireLocalBrowser(),headless:true});
  const page=await browser.newPage({viewport:{width:1366,height:920}});
  page.setDefaultTimeout(12000);
  const errors=[];
  let pendingDesign;
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',async route=>{
    const req=route.request(), {origin,pathname}=new URL(req.url());
    if (origin!==studio.url || req.method()==='POST' && pathname.startsWith('/api/pdp/') && pathname!=='/api/pdp/mcp-design') {
      errors.push(req.method()+' '+pathname);
      return route.abort();
    }
    if (pendingDesign && pathname==='/api/pdp/mcp-design') await pendingDesign;
    return route.continue();
  });
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}});
  });
  const el=s=>page.locator(s);
  const click=s=>el(s).click();
  const copy=async()=>{
    await page.evaluate(()=>{window.copied=null;});
    await click('#copyAiDesign');
    await page.waitForFunction(()=>Boolean(window.copied));
    const text=await page.evaluate(()=>window.copied);
    for (const privateText of [rootDir,outputRoot,'FK-553','虚构套装要求','虚构未保存','apiKey','data:image']) {
      assert.ok(!text.includes(privateText),'Copied brief leaked internal inputs');
    }
    return text;
  };
  await page.goto(studio.url);
  await page.waitForFunction(()=>window.workbenchReady);
  await click('[data-view=ecom]');
  assert.ok(await el('#mcpShopSeries').isHidden());
  await click('#externalMode');
  assert.ok(await el('#mcpShopKit').isChecked());
  // A legacy brief without a synced design must not silently publish a new
  // selection, or copy instructions that refer to a regular product template.
  assert.match(await el('#mcpSyncState').innerText(),/套装版式待同步/);
  await click('#copyAiDesign');
  await el('#toast').filter({hasText:'请先完成版式同步'}).waitFor();
  assert.equal(await page.evaluate(()=>window.copied),undefined);
  assert.ok(!(await config()).mcpDesigns['ecommerce-detail']);
  await click('#mcpDesignAction');
  await el('#mcpSyncState[data-state=ready]').waitFor();
  assert.equal((await config()).mcpDesigns['ecommerce-detail'].template,'ecom-kit-studio');
  await click('#templateGrid [data-template=ecom-kit-light]');
  await el('#mcpSyncState[data-state=ready]').waitFor();
  const before=await config();
  assert.deepEqual(before.ecommerceBrief,ecommerceBrief);
  await el('#kitRequirements').fill('虚构未保存');
  // A slow selection write must not change a single-product copy request
  // into a series request, even though both use the same template ID.
  let resume;
  pendingDesign=new Promise(resolve=>{resume=resolve;});
  await click('#mcpShopAuto');
  assert.match(await el('#mcpShopAuto').locator('..').innerText(),/单个产品/);
  await click('#copyAiDesign');
  await click('#mcpShopSeries');
  resume();
  pendingDesign=null;
  await el('#toast').filter({hasText:'请重新复制指令'}).waitFor();
  assert.equal(await page.evaluate(()=>window.copied),undefined);
  await click('#mcpShopAuto');
  const single=await copy();
  assert.match(single,/单个产品.*workbench_inspect_ecommerce.*只用这一款.*workbench_design_ecommerce/s);
  assert.doesNotMatch(single,/workbench_catalog_ecommerce|workbench_compose_ecommerce/);
  await click('#mcpKeepLayout');
  await click('#mcpShopSeries');
  assert.ok(await el('#mcpShopDetails').isVisible());
  assert.ok(await el('#mcpKeepLayout').isHidden() && await el('#kitBrief').isHidden());
  assert.match(await el('#mcpShopHint').innerText(),/系列名称.*2–8.*原图.*参数/);
  for (const [target,count,mode] of [['both',6,'series'],['main',1,'off'],['main',20,'shared'],['detail',null,'off']]) {
    await el('#mcpShopTarget').selectOption(target);
    assert.equal(await el('#mcpShopCount').isVisible(),Boolean(count));
    if (count) await el('#mcpShopCount').selectOption(String(count));
    await el('#mcpSceneMode').selectOption(mode);
    assert.equal((await el('#mcpShopHint').innerText()).includes('第 5 张'),count>=5);
    const brief=await copy();
    const args=JSON.parse(brief.split('\n')[1]);
    assert.deepEqual(args,{outputId:before.outputId,target,...(count?{count}:{}),
      ...(mode==='off'?{}:{sceneBackgrounds:'auto',sceneMode:mode})});
    assert.match(brief,/同系列产品.*workbench_status.*2–8.*先问我.*workbench_catalog_ecommerce.*productMode.*series.*workbench_compose_ecommerce.*seriesName.*members.*productId.*workbench_design_ecommerce.*workbench_qa_check.*workbench_run_ecommerce/s);
    assert.match(brief,/白底图不加背景、文字或 Logo/);
    assert.doesNotMatch(brief,/ecommerceBrief|quantity|keepLayout|workbench_inspect_ecommerce/);
    assert.equal(brief.includes('workbench_attach_ecommerce_scenes'),mode!=='off');
  }
  await el('#mcpShopTarget').selectOption('both');
  await el('#mcpShopCount').selectOption('6');
  await el('#mcpSceneMode').selectOption('series');
  for (const width of [1366,390]) {
    await page.setViewportSize({width,height:920});
    await el('#mcpShopBrief').evaluate(n=>n.scrollIntoView({block:'start'}));
    for (const selector of ['#mcpShopBrief','.mcp-shop-modes','#mcpShopDetails','#mcpScenePanel']) {
      assert.ok(await el(selector).evaluate(n=>n.scrollWidth<=n.clientWidth+1),selector+' 溢出 '+width);
    }
    if (values['out-root']) {
      await el('#toast').waitFor({state:'hidden'});
      const file=path.join(outputRoot,'同系列-'+width+'.png');
      await el('#mcpShopBrief').screenshot({path:file});
      console.log(file);
    }
  }
  await page.setViewportSize({width:1366,height:920});
  await click('#mcpShopAuto');
  assert.ok(await el('#mcpKeepLayout').isChecked() && await el('#mcpShopDetails').isHidden());
  await click('#mcpShopKit');
  assert.equal(await el('#kitRequirements').inputValue(),'虚构未保存');
  await click('[name=mcpShopMode][value=saved]');
  const saved=await copy();
  assert.match(saved,/workbench_run_ecommerce/);
  assert.doesNotMatch(saved,/workbench_compose_ecommerce|workbench_design_ecommerce/);
  await click('[data-view=pdp]');
  assert.ok(await el('#mcpShopBrief').isHidden());
  const after=await config();
  assert.deepEqual(after.ecommerceBrief,before.ecommerceBrief);
  assert.deepEqual(after.mcpDesigns,before.mcpDesigns);
  assert.deepEqual(errors,[]);
  console.log('✓ 外部 AI 单品、同系列、套装与已保存方案，场景、范围和隐私隔离通过。');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve=>server.close(resolve));
  if (path.dirname(fs.realpathSync(rootDir))===parent && path.basename(rootDir).startsWith('.workbench-series-external-')) {
    fs.rmSync(rootDir,{recursive:true,force:true});
  }
}
