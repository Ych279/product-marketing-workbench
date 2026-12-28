import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import ExcelJS from 'exceljs';
import { requireOutputRoot } from '../core/config.mjs';
import { prepareDesktopWorkspace } from '../core/desktop-workspace.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

async function makeCatalog() {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('产品总表');
  sheet.addRows([
    ['产品型号 / Model No.', '商品名称', '品牌', '主图', '背面图', '材质', '配色', '功率', '成本', '内部联系人', '描述'],
    ['DEMO-101', '桌面音箱', '示例声学', '', '', '木纹', '浅蓝色', '25 W × 2（8Ω，RMS）', '999.01', '测试采购员', '适合放在书桌上。'],
    ['DEMO-202', '书架音箱', '示例声学', '', '', '铝合金', '杏黄色', '500 W', '999.02', '测试采购员', '适合放在书架上。'],
    ['DEMO-HIDDEN', '隐藏的产品'],
  ]);
  sheet.getRow(4).hidden = true;
  const picture = (row,col,color) => {
    const canvas = createCanvas(42,36);
    const context = canvas.getContext('2d');
    context.fillStyle = color;
    context.fillRect(0,0,42,36);
    const buffer = canvas.toBuffer('image/png');
    const id = book.addImage({buffer,extension:'png'});
    sheet.addImage(id,{tl:{row:row-1,col:col-1},ext:{width:42,height:36}});
    return buffer;
  };
  const front = picture(2,4,'#bada55');
  const back = picture(2,5,'#235987');
  const other = picture(3,4,'#123123');
  picture(4,4,'#d04332'); // hidden row
  picture(6,4,'#ffffff'); // no product in this row
  book.addWorksheet('另一页').addRows([['型号','颜色'],['DEMO-303','银色']]);
  book.addWorksheet('隐藏页').state = 'veryHidden';
  return {front,back,other,bytes:Buffer.from(await book.xlsx.writeBuffer())};
}

const appRoot = path.resolve(import.meta.dirname,'..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'pmw-sheet-api-'));
const desktopSession = randomBytes(32).toString('hex');
const network = [];
let server, url;
try {
  const rootDir = prepareDesktopWorkspace({appRoot,workspace:path.join(tmp,'虚构资料')});
  ({server,url} = await startStudioServer({rootDir,port:0,autoCheck:false,desktopSession,
    fetchImpl:async endpoint => { network.push(endpoint); throw new Error('禁止访问外部服务'); }}));
  const headers = {'x-pmw-session':desktopSession,'Content-Type':'application/json'};
  async function api(route,body,status=200) {
    const res = await fetch(url+'/api/pdp/'+route,body===undefined ? {headers} :
      {method:'POST',headers,body:JSON.stringify(body)});
    const data = await res.json();
    assert.equal(res.status,status,route+' HTTP '+res.status+' '+(data.error || ''));
    if (status!==200) assert.ok(data.error);
    return data;
  }
  const inspect = (body,status)=>api('sheet/inspect',body,status);
  const select = (body,status)=>api('sheet/select',body,status);
  const apply = (body,status)=>api('sheet/apply',body,status);
  const photo = (session,image)=>fetch(url+'/api/pdp/sheet/photo?'+new URLSearchParams({session,image}),{headers});
  const product = sku=>api('product-data?sku='+encodeURIComponent(sku));

  const {front,back,other,bytes} = await makeCatalog();
  const upload = {filename:'虚构产品.xlsx',dataBase64:bytes.toString('base64')};
  await inspect({...upload,filename:'遗留表.xls'},400);
  await inspect({...upload,dataBase64:'YWJj'},400);
  await inspect({...upload,headerRow:0},400);
  await inspect({...upload,sheet:'隐藏页'},400);
  const first = await inspect(upload);
  assert.deepEqual(first.sheets,['产品总表','另一页']);
  assert.equal(first.imageCount,4);
  assert.match(first.warnings.join(' '),/与产品行列未对齐/);
  assert.deepEqual(first.products.map(p=>[p.row,p.model,p.photos]),[[2,'DEMO-101',2],[3,'DEMO-202',1]]);
  const second = await inspect({session:first.session,sheet:'另一页'});
  assert.equal(second.products[0].model,'DEMO-303');
  await select({session:first.session,productId:first.products[0].id},409);
  const {session,products} = await inspect({session:second.session,sheet:'产品总表',headerRow:1});
  const choice = {session,productId:products[0].id};
  const selected = await select(choice);
  const next = await select({session,productId:products[1].id});
  const [a,b] = selected.photos.map(p=>p.id);
  const c = next.photos[0].id;
  assert.deepEqual(selected.photos.map(p=>[p.row,p.column,p.width,p.height]),[[2,4,42,36],[2,5,42,36]]);
  assert.doesNotMatch(JSON.stringify([first,selected,next]),/DEMO-HIDDEN|成本|999\.0|测试采购员|500 W/);
  assert.match(next.warnings.join(' '),/阻抗/);
  assert.equal(selected.form.hero.description,'适合放在书桌上。');
  for (const [id,bytes] of [[a,front],[b,back],[c,other]]) {
    const res = await photo(session,id);
    assert.equal(res.headers.get('content-type'),'image/png');
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes);
  }
  assert.equal((await photo(session,500)).status,404);
  const fields = selected.fields.map((f,i)=>f.name==='材质' ? -1 : i).filter(i=>i>=0);
  assert.doesNotMatch(JSON.stringify((await select({...choice,fields})).form),/木纹/);
  const sku = 'DEMO-101';
  const request = {...choice,fields,images:[a,b],main:b,specs:true,confirmed:true};
  const target = path.join(rootDir,'products',sku);
  const create = {...request,newName:sku,template:'catalog-clean'};
  assert.equal((await apply(create,400)).code,'OUTPUT_PATH_REQUIRED');
  assert.equal(fs.existsSync(target),false);
  const outRoot = requireOutputRoot({rootDir,outRootOverride:path.join(tmp,'测试输出')});
  for (const invalid of [
    {confirmed:false}, {images:[c]}, {images:[a],main:b}, {images:[a,a]}, {fields:[0,0]},
    {fields:[selected.fields.length]}, {images:[],fields:[],main:null},
  ]) await apply({...create,outRoot,...invalid},400);
  assert.equal(fs.existsSync(target),false);
  const demo = await product('studio-demo');
  assert.match((await apply({...request,outRoot,sku:'studio-demo',expectedDir:demo.skuDir,revision:demo.revision},400)).error,/只读/);

  const created = await apply({...create,outRoot});
  assert.equal(created.dir,target);
  assert.equal(created.created,sku);
  assert.equal(created.images.length,2);
  assert.equal(created.form.hero.image,created.images[1]);
  assert.equal(created.form.meta.model,sku);
  assert.doesNotMatch(JSON.stringify(created.form),/木纹|杏黄|999\.0|测试采购员/);
  const [frontFile,backFile] = created.images.map(name=>path.join(target,'images',name));
  assert.deepEqual(fs.readFileSync(frontFile),front);
  assert.deepEqual(fs.readFileSync(backFile),back);
  const csv = created.form.specSheet.file;
  const content = fs.readFileSync(path.join(target,csv),'utf8');
  assert.match(content,/浅蓝色/);
  assert.match(content,/25 W × 2（8Ω，RMS）/);
  assert.doesNotMatch(content,/木纹|杏黄|999\.0|测试采购员/);
  assert.deepEqual(fs.readdirSync(path.join(target,'tables')),[path.basename(csv)]);
  await apply({...create,outRoot},409);
  const before = await product(sku);
  assert.doesNotMatch(before.rawYaml,/浅蓝色|书桌|excel-/);
  const existing = {...request,outRoot,sku,expectedDir:before.skuDir,revision:before.revision};
  await apply({...existing,expectedDir:demo.skuDir},409);
  assert.deepEqual((await apply(existing)).images,created.images);
  assert.equal((await product(sku)).images.length,2);

  // A later collision must undo only this attempt's writes.
  fs.unlinkSync(frontFile);
  fs.writeFileSync(backFile,other);
  assert.match((await apply(existing,409)).error,/同名/);
  assert.equal(fs.existsSync(frontFile),false);
  assert.deepEqual(fs.readFileSync(backFile),other);
  assert.equal(fs.readFileSync(path.join(target,csv),'utf8'),content);
  fs.writeFileSync(backFile,back);
  const imported = await apply(existing);
  await api('save-spec',{sku,revision:before.revision,form:imported.form});
  const saved = await product(sku);
  assert.equal(saved.spec.meta.title,'桌面音箱');
  assert.equal(saved.spec.sections.find(s=>s.type==='hero').image,created.images[1]);
  assert.equal(saved.spec.sections.find(s=>s.type==='spec_sheet').csv,csv);
  assert.notEqual(saved.revision,before.revision);
  await apply(existing,409);
  assert.equal((await product(sku)).rawYaml,saved.rawYaml);

  const {table} = await api('upload-table',{sku,...upload});
  const source = {sku,file:table.relPath};
  const original = path.join(target,table.relPath);
  const local = await inspect(source);
  assert.deepEqual(local.products,first.products);
  const same = {...choice,session:local.session};
  assert.deepEqual((await select(same)).photos,selected.photos);
  await inspect({...source,file:'../虚构产品.xlsx'},400);
  fs.appendFileSync(original,'已修改');
  assert.match((await apply({...existing,revision:saved.revision,session:local.session},409)).error,/原表已修改/);
  assert.equal((await product(sku)).revision,saved.revision);
  await api('sheet/close',{session:local.session});
  await select(same,409);
  assert.equal((await photo(local.session,a)).status,409);
  await api('sheet/close',{session});
  assert.deepEqual(network,[]);
  console.log('✓ Excel HTTP 回归通过：同行多图、切换工作表、敏感过滤、确认与路径检查、导入及保存、重名回滚和旧版本保护。');
} finally {
  if (server) await new Promise(resolve=>server.close(resolve));
  fs.rmSync(tmp,{recursive:true,force:true});
}
