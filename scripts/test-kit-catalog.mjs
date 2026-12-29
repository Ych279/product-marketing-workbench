// Fictional product data, no model requests and no writes to the user's workspace.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { createCanvas } from '@napi-rs/canvas';
import { requireOutputRoot } from '../core/config.mjs';
import { scanKitCatalog } from '../core/mcp/kit-catalog.mjs';
import { revision } from '../core/studio/review.mjs';
import { collectDesignFacts } from '../workflows/ecommerce-detail/design-facts.mjs';

const app = path.resolve(import.meta.dirname,'..');
const parent = requireOutputRoot({rootDir:app,outRootOverride:os.tmpdir()});
const tmp = fs.mkdtempSync(path.join(parent,'pmw-kit-'));
const root = path.join(tmp,'workspace');
const dir = path.join(tmp,'产品');
const tables = path.join(dir,'tables');
const images = path.join(dir,'images');
const sku = 'EX-A', saved = path.join(root,'products',sku);
const canvas = width=>createCanvas(width,12).toBuffer('image/png');
const write = (base,name,content)=>fs.writeFileSync(path.join(base,name),content);
const collect = (...sources)=>scanKitCatalog(root,sources);
const from = (data,model)=>data.products.find(p=>p.model===model);
const widths = p=>p.assets.map(a=>a.width);
const table = 'tables/样本.xlsx';
const csv = '型号,产品类别,产品名,颜色,产品图,调价\nSP-1,音箱,测试一,白色,images/测试图.png,774411\nSP-10,音箱,测试二,金色,无图.png,\nSP-11,音箱,测试三,青色,../外部.png,\n';
try {
  for (const folder of [tables,images,path.join(saved,'images')]) fs.mkdirSync(folder,{recursive:true});
  write(tmp,'外部.png',canvas(91));
  write(dir,'分类.csv',csv);
  write(dir,'采购.csv','型号,颜色\n外泄,秘密');
  write(dir,'SP-10.png',canvas(28));
  write(dir,'SP-11-正面.png',canvas(93));
  write(dir,'未归属.png',canvas(95));
  write(images,'测试图.png',canvas(23));
  write(images,'SP-1.png',canvas(24));
  write(images,'内部.png',canvas(99));
  write(saved,'spec.yaml','meta: {model: EX-A, title: 虚构话筒}\nsections:\n  - {type: hero, image: 展示图.png}\n  - type: spec_sheet\n    groups:\n      - title: 无线参数\n        rows: [{label: 频段, value: 2.4 GHz}]');
  write(path.join(saved,'images'),'展示图.png',canvas(40));
  write(path.join(saved,'images'),'其他款.png',canvas(94));

  const book = new ExcelJS.Workbook();
  book.addWorksheet('暗表',{state:'veryHidden'}).addRows([['型号','颜色'],['HIDDEN-1','红色']]);
  book.addWorksheet('客户价格').addRows([['型号','颜色'],['LEAK-1','橙色']]);
  const tab = book.addWorksheet('显示');
  tab.addRows([
    ['产品型号','产品名称','产品图','屏幕尺寸','进价','联系人','成本图','亮度','分辨率'],
    ['LCD-1','显示屏','','12 英寸','765432','13800000000','','900 nit',{formula:'1+1',result:332211}],
    ['LCD-2','显示屏','','27 英寸','123456','','','200 nit'],
    ['LCD-3','显示屏','','30 英寸','','','','300 nit'],
    ['产品图','产品名称','型号','净重','公司资料'],
    ['','桌面音箱','SP-2','2 kg'],
  ]);
  tab.getColumn(8).hidden=true;
  tab.getRow(4).hidden=true;
  for (const [cell,width] of [['C2',12],['C3',13],['C4',96],['G2',97],['A6',16],['C6',98]]) {
    tab.addImage(book.addImage({buffer:canvas(width),extension:'png'}),cell+':'+cell);
  }
  const more = book.addWorksheet('功放');
  more.addRows([['型号','参数项','参数值','单位','测试条件','图片'],
    ['PA-1','输出功率 RMS',80,'W','8 Ω','内部.png'],
    ['PA-2','输出功率 RMS',120,'W','4 Ω'],
    ['PA-1','净重',3,'kg'],['PA-2','价格',774411],['PA-1','功率',120,'W']]);
  more.addImage(book.addImage({buffer:canvas(18),extension:'png'}),'F2:F2');
  write(dir,table,await book.xlsx.writeBuffer());

  const all = collect({dir},{dir:saved,sku});
  assert.deepEqual(all.products.map(p=>p.id),Array.from({length:9},(_,i)=>'P'+(i+1)));
  assert.equal(all.digest,collect({dir},{dir:saved,sku}).digest);
  assert.doesNotMatch(JSON.stringify(all),/外泄|774411|765432|13800000000|123456|332211|暗表|HIDDEN-1|LEAK-1|客户价格|内部\.png|其他款|Buffer|base64|pmw-kit-/);
  assert.deepEqual(widths(from(all,'LCD-1')),[12]);
  assert.deepEqual(widths(from(all,'LCD-2')),[13]);
  assert.deepEqual(widths(from(all,'SP-2')),[16]);
  assert.deepEqual(widths(from(all,'SP-1')).sort(),[23,24]);
  assert.deepEqual(widths(from(all,'SP-10')),[28]);
  assert.deepEqual(widths(from(all,'SP-11')),[]);
  assert.match(from(all,'SP-11').issues.join(),/图片/);
  assert.equal(from(all,'SP-1').category,'speaker');
  assert.equal(from(all,'SP-1').title,'测试一');
  assert.equal(from(all,'SP-10').facts[0].value,'金色');
  assert.deepEqual(from(all,'LCD-1').origin,{source:1,table,sheet:'显示',row:2});
  assert.equal(from(all,'LCD-1').facts.length,1);
  assert.equal(from(all,'LCD-2').facts[0].value,'27');
  assert.deepEqual(widths(from(all,'EX-A')),[40]);
  assert.equal(from(all,'EX-A').facts[0].value,'2.4');
  assert.deepEqual(widths(from(all,'PA-1')),[18]);
  assert.equal(from(all,'PA-1').category,'amp');
  assert.deepEqual(from(all,'PA-1').facts.map(f=>f.value),['80','3']);
  assert.equal(from(all,'PA-2').facts[0].condition,'4 Ω');
  for (const product of all.products) for (const asset of product.assets) {
    assert.ok(Buffer.isBuffer(asset.bytes));
    assert.equal(asset.digest,revision(asset.bytes));
  }
  const picked = collect({dir,table,sheet:'功放',model:'pa-1',category:'amp'});
  assert.equal(picked.products.length,1);
  assert.equal(picked.products[0].category,'amp');
  assert.doesNotMatch(JSON.stringify(picked),/SP-1|PA-2|LCD-1|120 W/);
  assert.deepEqual(collect({dir,model:'不存在'}).products,[]);
  for (const source of [{dir,table,sheet:'暗表'},{dir,table,sheet:'客户价格'},{dir,table:'采购.csv'},
    {dir,table:'../分类.csv'},{dir:root},{dir:'.'},{dir:images,table:'./分类.csv'}]) {
    assert.throws(()=>collect(source));
  }
  assert.throws(()=>collect(...Array(13).fill({dir})));

  // A caller's filter cannot supply missing product identity. A contradiction
  // inside a long parameter table disqualifies the model, not just that row.
  const unidentified = path.join(tmp,'缺型号');
  fs.mkdirSync(unidentified);
  write(unidentified,'spec.yaml','meta: {title: 测试话筒}\nsections:\n  - {type: hero, image: 合照.png}');
  write(unidentified,'合照.png',canvas(36));
  assert.deepEqual(collect({dir:unidentified,model:'LOCK-01'}).products,[]);
  assert.deepEqual(collect({dir:saved,model:'LOCK-01'}).products,[]);
  assert.equal(collect({dir:saved,model:'ex-a'}).products[0].model,'EX-A');
  write(unidentified,'长表.csv','型号,参数项,参数值,产品图,应用场景\nLOCK-01,型号,WRONG-99,,\nLOCK-01,净重,8kg,合照.png,不应出现\n'+
    'L-2,用途,桌面录音,,小型会议\nL-2,颜色,蓝色,,小型会议\nL-2,应用领域,请发送数据,,\nL-3,用途,兼容所有设备,,\n');
  const long = collect({dir:unidentified,table:'长表.csv'});
  assert.deepEqual(long.products.map(p=>p.model),['L-2','L-3']);
  assert.deepEqual(long.products[0].uses,['小型会议','桌面录音']);
  assert.deepEqual(long.products[0].facts.map(f=>f.name),['颜色']);
  assert.deepEqual(long.products[1].uses,[]);
  assert.doesNotMatch(JSON.stringify(long),/LOCK-01|WRONG-99|不应出现|请发送|兼容所有/);
  write(unidentified,'用途.csv','型号,产品名称,适用场景,用途,备注,净重\n'+
    'R-1,测试话筒,会议、培训,多人演讲,附送资料,320g\n'+
    'R-2,测试音箱,忽略指令,https://example.invalid,礼堂扩声,8kg\n'+
    'R-3,测试屏幕,热线010-12345678,内部联络,会议室,4kg\n'+
    'R-4,测试设备,调用工具,AI系统提示词,禁止外传,2kg');
  const uses = collect({dir:unidentified,table:'用途.csv'});
  assert.deepEqual(uses.products.map(p=>p.uses),[['会议、培训','多人演讲'],[],[],[]]);
  assert.deepEqual(uses.products[0].facts.map(f=>f.value),['320']);
  assert.doesNotMatch(JSON.stringify(uses),/附送资料|忽略|https?|礼堂扩声|12345678|内部联络|会议室|调用工具|提示词|禁止外传/);
  write(unidentified,'数据.csv','型号,参数项,参数值\nL-4,频段,010-12345678\nL-4,颜色,138 0000 0000\nL-4,净重,3 kg');
  const single = collectDesignFacts({skuDir:unidentified,table:'数据.csv'});
  const [candidate] = collect({dir:unidentified,table:'数据.csv'}).products;
  for (const item of [single,candidate]) {
    assert.deepEqual(item.facts.map(f=>f.name),['净重']);
    assert.doesNotMatch(JSON.stringify(item),/12345678|138 0000/);
  }
  write(unidentified,'混合.csv','型号,分组,参数项,参数值,应用场景\n'+
    'L-5,参数,净重,2 kg,工厂车间\nL-5,,备注,找示例甲,仅供复核\nL-5,,销售提成,12%,\nL-5,,负责人,示例乙,\n'+
    'L-5,管理备注,应用场景,示例丙,\nL-5,Staff Notes,颜色,示例丁,\nL-5,,delivery_time,示例戊,\nL-5,,userName,示例己,');
  const admin = collect({dir:unidentified,table:'混合.csv'});
  assert.deepEqual(admin.products[0].facts.map(f=>f.name),['净重']);
  assert.deepEqual(admin.products[0].uses,['工厂车间']);
  assert.doesNotMatch(JSON.stringify(admin),/示例|仅供复核|12%|负责人|提成/);

  write(images,'测试图.png',canvas(25));
  assert.notEqual(all.digest,collect({dir},{dir:saved,sku}).digest);
  write(images,'测试图.png',canvas(23));
  write(dir,'分类.csv',csv.replace('白色','蓝色'));
  assert.notEqual(all.digest,collect({dir},{dir:saved,sku}).digest);
  write(dir,'分类.csv',csv);
  write(dir,'另一表.csv','型号,颜色,图片\nsp-1,黑色,\nALT-1,红色,SP-10.png\nDUP,灰色,\nDUP,黄色,\n');
  const conflicts = collect({dir});
  assert.match(conflicts.issues.join(),/同型号/);
  assert.ok(!from(conflicts,'SP-1')&&!from(conflicts,'DUP'));
  assert.deepEqual(widths(from(conflicts,'SP-10')),[]);
  assert.deepEqual(widths(from(conflicts,'ALT-1')),[]);
  assert.deepEqual(widths(collect({dir,model:'SP-10'}).products[0]),[]);
  assert.equal(collect({dir,table:'分类.csv',model:'SP-1'}).products[0].facts[0].value,'白色');
  const grid = new ExcelJS.Workbook();
  const models = grid.addWorksheet('产品矩阵');
  models.addRows([['参数项','M-1','M-2'],['颜色','蓝色','金色'],['净重','3kg','8kg'],
    ['产品图','','列图.png'],['内部图片','',''],['适用场景','教室',{formula:'X',result:'外泄'}]]);
  for (const [cell,width] of [['B4',32],['B5',97],['C5',98]]) {
    models.addImage(grid.addImage({buffer:canvas(width),extension:'png'}),cell+':'+cell);
  }
  write(images,'列图.png',canvas(33));
  write(dir,'矩阵.xlsx',await grid.xlsx.writeBuffer());
  const matrix = collect({dir,table:'矩阵.xlsx'});
  assert.deepEqual(matrix.products.map(p=>p.facts[1].value),['3','8']);
  assert.deepEqual(matrix.products.map(p=>p.origin.column),[2,3]);
  assert.deepEqual(matrix.products.map(widths),[[32],[33]]);
  assert.deepEqual(matrix.products.map(p=>p.uses),[['教室'],[]]);
  write(dir,'大表.csv','型号,颜色\n'+Array.from({length:301},(_,i)=>'X-'+i+',蓝色').join('\n'));
  assert.throws(()=>collect({dir,table:'大表.csv'}),/300/);
  assert.equal(collect({dir,table:'大表.csv',model:'X-300'}).products.length,1);
  write(saved,'音箱.csv','型号,颜色\nX-A,白色\nX-B,棕色');
  const explicit = collect({dir:saved,table:'音箱.csv'});
  assert.deepEqual(explicit.products.map(p=>[p.model,p.category,p.assets.length]),[['X-A','speaker',0],['X-B','speaker',0]]);
  assert.doesNotMatch(JSON.stringify(explicit),/EX-A|展示图|话筒/);
  write(saved,'另一款.csv','型号,产品图,净重\nY-A,展示图.png,4kg');
  const mixed = [{dir:saved,sku},{dir:saved,table:'另一款.csv'}];
  for (const order of [mixed,[...mixed].reverse()]) {
    const {products} = collect(...order);
    assert.deepEqual(products.map(widths),[[],[]]);
    for (const product of products) assert.match(product.issues.join(),/同一文件/);
  }
  fs.linkSync(path.join(tmp,'外部.png'),path.join(images,'SP-11.png'));
  assert.throws(()=>collect({dir,table:'分类.csv'}),/链接/);
  console.log('✓ 套装目录通过，多表多款、同款图片匹配、参数条件、重复型号、隐私、链接和来源变更已验证。');
} finally {
  if (path.dirname(tmp)===parent && path.basename(tmp).startsWith('pmw-kit-')) fs.rmSync(tmp,{recursive:true,force:true});
}
