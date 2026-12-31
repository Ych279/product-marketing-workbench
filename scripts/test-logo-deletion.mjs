import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { loadWorkbenchConfig, requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { addLogo, deleteLogo, listLogos, previewLogoDeletion, readLogo } from '../core/brand-logos.mjs';

const parent = fs.realpathSync(os.tmpdir());
const rootDir = fs.mkdtempSync(path.join(parent, 'pmw-logo-delete-'));
const outRoot = requireOutputRoot({rootDir, outRootOverride:path.join(rootDir,'模拟导出')});
const config = () => loadWorkbenchConfig(rootDir).config;
const save = patch => saveWorkbenchConfig(rootDir,patch).config;
const inspect = logo => previewLogoDeletion(rootDir,{logo,outRoot});
const remove = (logo,review,options={}) => deleteLogo(rootDir,{
  logo,outRoot,revision:review.revision,confirmed:true,release:true,...options,
});
const flyer = 'pdp-generator', shop = 'ecommerce-detail';
const groups = ['renderDefaults','mcpDesigns'];

async function mark(name,color) {
  const canvas = createCanvas(24,12);
  const context = canvas.getContext('2d');
  context.fillStyle = color;
  context.fillRect(2,2,20,8);
  const {id} = await addLogo(rootDir,{name:name+'.png',outRoot},canvas.toBuffer('image/png'));
  return id;
}

try {
  const target = await mark('模拟蓝标','#2468ff');
  const other = await mark('模拟绿标','#2c875a');
  const spare = await mark('未使用标识','#bd5c29');
  const original = readLogo(rootDir,target), retained = readLogo(rootDir,other);
  const targetFile = path.join(rootDir,'data','brand-logos',target+'_模拟蓝标.png');
  const defaults = save({
    renderDefaults:{
      [flyer]:{logo:target,logoSize:'large',logoPosition:'right',template:'catalog-clean',flyerOutputs:'html'},
      [shop]:{logo:other,logoSize:'small',template:'ecom-flagship',ecommerceOutputs:'main,slices'},
    },
    mcpDesigns:{
      [flyer]:null,
      [shop]:{logo:other,logoPosition:'center',template:'ecom-warm-story',options:{width:750,format:'jpg'}},
    },
  });

  // No default directory is configured in this isolated workspace.
  assert.throws(()=>previewLogoDeletion(rootDir,{logo:target}),{code:'OUTPUT_PATH_REQUIRED'});
  const first = inspect(target);
  assert.deepEqual(first.uses,['详情彩页 · 本机默认']);
  assert.deepEqual(config(),defaults);
  assert.throws(()=>remove(target,first,{outRoot:undefined}),{code:'OUTPUT_PATH_REQUIRED'});
  assert.throws(()=>remove(target,first,{outRoot:path.join(rootDir,'另一个目录')}),{status:409});
  assert.throws(()=>remove(other,first),{status:409});
  assert.deepEqual(readLogo(rootDir,other),retained);

  // Changing just the usage location invalidates the review even if the count is unchanged.
  const moved = save({renderDefaults:{[flyer]:{logo:other},[shop]:{logo:target}}});
  assert.throws(()=>remove(target,first),{status:409});
  assert.deepEqual(config(),moved);
  const all = save({
    renderDefaults:{[flyer]:{logo:target}},
    mcpDesigns:{[flyer]:{logo:target,template:'compact-cards',imageFit:'auto'},[shop]:{logo:target}},
  });
  const review = inspect(target);
  assert.equal(review.name,'模拟蓝标');
  assert.deepEqual(Object.keys(review).sort(),['name','revision','uses']);
  assert.deepEqual(review.uses,[
    '详情彩页 · 本机默认','详情彩页 · 外部 AI（MCP）',
    '电商详情页 · 本机默认','电商详情页 · 外部 AI（MCP）',
  ]);
  for (const options of [{confirmed:false},{confirmed:'true'},{revision:undefined},{release:false},{release:undefined}]) {
    assert.throws(()=>remove(target,review,options),{status:409});
  }
  assert.deepEqual(config(),all);
  assert.deepEqual(readLogo(rootDir,target),original);

  const released = structuredClone(all);
  for (const group of groups) for (const id of [flyer,shop]) released[group][id].logo = '';
  // Simulate a Windows file lock after all four references have been released.
  const unlink = fs.unlinkSync;
  let attempted = false;
  try {
    fs.unlinkSync = file => {
      if (file !== targetFile) return unlink(file);
      attempted = true;
      assert.deepEqual(config(),released);
      throw Object.assign(new Error('模拟占用'),{code:'EBUSY'});
    };
    assert.throws(()=>remove(target,review),{code:'EBUSY'});
  } finally { fs.unlinkSync = unlink; }
  assert.ok(attempted);
  assert.deepEqual(config(),all);
  assert.deepEqual(readLogo(rootDir,target),original);
  remove(target,inspect(target));
  assert.deepEqual(config(),released);
  assert.equal(fs.existsSync(targetFile),false);
  assert.throws(()=>remove(target,review),{status:409});

  const inherited = save({renderDefaults:{[flyer]:{logo:other}},mcpDesigns:{[flyer]:null}});
  const unused = inspect(spare);
  assert.deepEqual(unused.uses,[]);
  assert.throws(()=>remove(spare,unused,{confirmed:undefined}),{status:409});
  remove(spare,unused,{release:undefined});
  assert.deepEqual(config(),inherited);
  assert.deepEqual(listLogos(rootDir),[{id:other,name:'模拟绿标'}]);
  assert.deepEqual(readLogo(rootDir,other),retained);
  remove(other,inspect(other));
  assert.equal(config().mcpDesigns[flyer],null);
  assert.deepEqual(listLogos(rootDir),[]);
  console.log('✓ Logo 删除通过四处引用、未使用标识、目录与授权复核、文件占用回滚、其他配置及跟随默认保护。');
} finally {
  const dir = fs.realpathSync(rootDir);
  assert.equal(path.dirname(dir),parent);
  assert.ok(path.basename(dir).startsWith('pmw-logo-delete-'));
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
}
