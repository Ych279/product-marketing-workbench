import assert from 'node:assert/strict';
import { sheetProducts, suggestForm } from '../workflows/pdp-generator/sheet-products.mjs';

const sheet = (rows, anchors = []) => ({
  rows: rows.map((cells,i) => ({ row:i+1, cells })),
  images: anchors.map(([row,column])=>({row,column})),
});

const catalog = sheet([
  ['产品资料汇总'],
  [],
  ['序号','品牌 Brand','产品型号 / Model No.','产品名称（Product Name）','主图','背面图','配色','材质','产品描述','使用须知','经销价','内部备注','型号图'],
  ['1','示例','A-01','桌面音箱','','','琥珀色','木纹','可搭配浅色桌面。','请保持通风','488','公司采购信息',''],
  ['2','示例','A-02','书架音箱','','','灰色','金属','用于书架。','','599','不公开',''],
  [],
  ['产品型号','产品名称','系列','卖点一','产品图片1','产品图片2','功率','连接方式'],
  ['A-03','功放','桌面系列','可用于小桌面。','','','40 W × 2（8Ω，RMS）','有线'],
  ['A-04','耳放','','','','','50 W','有线'],
  ['总计'],
],[[3,1],[4,5],[4,6],[5,6],[6,1],[8,6]]);
const listed = sheetProducts(catalog);
assert.equal(listed.headerRow,3);
assert.equal(listed.layout,'rows');
assert.deepEqual(listed.products.map(p => p.model),['A-01','A-02','A-03','A-04']);
assert.deepEqual(listed.products.map(p => p.imageIds),[[1,2],[3],[5],[]]);
assert.match(listed.warnings.join(' '),/图片与产品行列未对齐/);
assert.doesNotMatch(JSON.stringify(listed),/采购信息|488|599|内部备注|经销价|不公开/);
const [one,two,three,four] = listed.products;
assert.deepEqual(one.fields.find(f=>f.name==='配色'),{name:'配色',value:'琥珀色',source:'G4'});
const local = suggestForm(one.fields);
assert.deepEqual(local.meta,{brand:'示例',model:'A-01',title:'桌面音箱'});
assert.equal(local.hero.title,'桌面音箱');
assert.equal(local.hero.description,'可搭配浅色桌面。');
assert.deepEqual(local.specs,[{label:'配色',value:'琥珀色'},{label:'材质',value:'木纹'}]);
assert.deepEqual(local.notices,['请保持通风']);
assert.deepEqual(suggestForm(two.fields).notices,[]);
assert.equal(suggestForm(three.fields).hero.tag,'桌面系列');
assert.ok(suggestForm(three.fields).specs.some(s=>s.value==='40 W × 2（8Ω，RMS）'));
assert.match(four.warnings.join(),/阻抗/);
assert.doesNotMatch(JSON.stringify(four),/50 W/);
assert.equal(suggestForm(one.fields.filter(f=>f.name==='配色')).meta.model,'');
assert.doesNotMatch(JSON.stringify(suggestForm(one.fields.filter(f=>f.name==='配色'))),/木纹|示例|音箱|A-01/);

const privateRow = sheet([
  ['SKU','供应商','经 销 价','毛利','e-mail','Phone','折扣','订单号','说明','卖点','颜色','型号','功率(W)','峰值功率','电源','接口','图名','控制','配置','资料','编码','数据'],
  ['SKU-01','S-123','79','45%','private@example.org','13800001234','90%','x89','联系地址：测试街道','￥998','蓝色','A-10','20','30W','5V','#VALUE!','private.jpg','=SUM(1,2)','sk-123456789012345','https://example.org','x1','@SUM(A1)'],
]);
const p = sheetProducts(privateRow,{sensitiveKeywords:['订单号']}).products[0];
assert.deepEqual(p.fields.map(f=>f.value),['SKU-01','蓝色','A-10','5V','x1']);
assert.equal(p.model,'A-10');
assert.equal(suggestForm(p.fields).meta.model,'A-10');
assert.deepEqual(suggestForm([{name:'成本',value:'139'}]).specs,[]);

const repeated = sheet([
  ['型号','颜色','颜色','重量'],
  ['MX-1','白色','黑色','120g'],
  ['MX-1','橙色','橙色','130g'],
  ['','浅灰','',''],
  ['MX-2','','','145g'],
],[[2,7],[3,7],[4,7]]);
const variants = sheetProducts(repeated);
assert.deepEqual(variants.products.map(f=>f.imageIds),[[0],[1],[]]);
assert.notEqual(variants.products[0].id,variants.products[1].id);
assert.doesNotMatch(JSON.stringify(variants.products[0]),/白色|黑色/);
assert.equal(variants.products[1].fields.filter(f=>f.name==='颜色').length,1);
assert.match(variants.products[0].warnings.join(),/B2.*C2/);
assert.equal(sheetProducts(sheet([['型号','非标准属性'],['MC-1','声学']] )).layout,'rows');
assert.equal(sheetProducts(catalog,{layout:'rows',headerRow:7}).products.length,2);
assert.throws(()=>sheetProducts(catalog,{headerRow:2}),/表头行/);
assert.throws(()=>sheetProducts(catalog,{layout:'random'}),/产品/);

const matrix = sheet([['参数项','A1','A2'],['产品图','',''],['颜色','蓝','白'],['净重','30g','40g']], [[2,2],[2,3]]);
const vertical = sheetProducts(matrix);
assert.equal(vertical.layout,'columns');
assert.deepEqual(vertical.products.map(p=>p.model),['A1','A2']);
assert.deepEqual(vertical.products.map(p=>p.imageIds),[[0],[1]]);
assert.deepEqual(suggestForm(vertical.products[0].fields).specs,[{label:'颜色',value:'蓝'},{label:'净重',value:'30g'}]);
const stacked = sheetProducts(sheet([['型号','X1'],['输入','有线'],['型号','X2'],['输入','同轴']],[[2,2],[4,2]]));
assert.deepEqual(stacked.products.map(p=>p.imageIds),[[0],[1]]);
assert.equal(suggestForm(stacked.products[1].fields).hero.description,'输入：同轴');
const kv = sheetProducts(sheet([['规格资料'],['分组','参数项','参数值'],['基本','型号','A-5'],['外观','颜色','深灰']]));
assert.equal(kv.products[0].model,'A-5');
assert.deepEqual(kv.products[0].fields[1],{name:'颜色',value:'深灰',source:'C4'});
assert.deepEqual(sheetProducts(sheet([])).products,[]);
console.log('✓ Excel 产品识别已覆盖中英表头、分区、同型号多行、同行多图、价格和功率拦截、部分勾选与纵向参数表。');
