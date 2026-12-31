import assert from 'node:assert/strict';
import { inspectPriceSheet, priceHeaderLimit } from '../workflows/product-table/price-sheet.mjs';

const headings = ['序号', '产品名称', '品牌', '型号', '产品参数', '招标参数', '配单说明', '产品图片',
  '市场报价', '电话报价', '备注'];
const tab = {
  name: '6.会议终端',
  rows: new Map([
    [1, ['示例设备清单', '测试资料']],
    [2, ['内部样例']],
    [4, headings.map(display => ({ display }))],
    [5, ['会议设备']],
    [6, ['一、示例终端']],
    [7, [{ display: '001', raw: 1 }, '桌面\n终端', '示例', 'TEST-\n001', '参数一\n参数二', '', '', '',
      { display: '0.00', raw: 0 }, '1', '', '无表头列内容']],
    [8, [, '一、会议系统']],
    [9, [, , , '001']],
    [10, headings],
    [11, ['二、控制单元']],
    [12, [, , , { display: '000', raw: 0 }]],
    [13, [, '示例终端', , '001']],
    [14, ['小计', , , , , , , , 5, 10]],
    [15, [, , , , , , , , , , '说明：仅为示例']],
    [16, ['复合设备']],
    [17, ['末页横幅']],
    [18, ['']],
    [19, []],
    [20, [, '合计器']],
    [21, [, , , '型号']],
    [22, [, '产品名称', '品牌', '真实型号']],
    [23, [, , , , '换行描述\n测试']],
    [24, [, , , , '']],
    [25, [, '另一款', , '001']],
    [26, [, , , 'TEST-002']],
    [27, [, '第 2 页 共 4 页']],
  ]),
  merged: new Map([
    [5, new Map([[11, [5, 1]]])],
    [6, new Map(Array.from({ length: 7 }, (_, i) => [i + 2, [6, 1]]))],
    [9, new Map([[2, [8, 2]]])],
    [16, new Map([[11, [16, 1]]])],
    [17, new Map([[11, [17, 1]]])],
    [26, new Map([[6, [26, 4]]])],
  ]),
  images: new Map([7, 16, 19].map(r => [r, new Map([[8, { id: 'img-' + r }]])])),
};
const before = structuredClone(tab);
const found = inspectPriceSheet(tab);
assert.equal(found.headerRow, 4);
assert.equal(found.kind, 'product');
assert.equal(found.quotation, true);
assert.deepEqual(found.skipRows, new Set([5, 6, 10, 11, 14, 15, 17, 18, 24, 27]));
assert.deepEqual(inspectPriceSheet(tab, 4), found);
assert.deepEqual(tab, before);
assert.deepEqual(inspectPriceSheet(tab, 1), { kind: 'other', quotation: false, headerRow: 1, skipRows: new Set() });

function inspect(name, ...rows) {
  return inspectPriceSheet({ name, rows: new Map(rows.map((row, i) => [i + 1, row])) });
}

assert.deepEqual(inspect('Sheet1', ['价目表'], ['序 号', '产品\n系列', '备注', '日 期'], ['1', '系列 A']),
  { kind: 'index', quotation: false, headerRow: 2, skipRows: new Set() });
assert.equal(inspect('目录', ['1.模拟系列'], ['2.设备']).kind, 'index');
assert.equal(inspect('产品索引', ['数字终端'], ['桌面设备']).kind, 'index');
assert.equal(inspect('0.目录', ['1', '终端'], ['2', '处理器']).kind, 'index');
assert.equal(inspect('目录', ['测试用产品目录']).kind, 'other');
assert.equal(inspect('说明', ['1.准备'], ['2.运行']).kind, 'other');
assert.equal(inspect('目录', ['产品系列', '型号', '规格']).kind, 'product');
assert.equal(inspect('产品', ['SKU', '产品名称']).quotation, false);
assert.equal(inspect('产品', ['序号', '名称', '备注']).kind, 'other');
assert.equal(inspect('表格', ['名称', '参数', '参数']).kind, 'other');
assert.equal(inspect('设备', ['规格型号', '品 名', '市场报价（元/台）']).quotation, true);
assert.equal(inspect('设备', ['设备名称', '报价', '单价']).quotation, true);
assert.equal(inspect('设备', ['型号', '产品名称', '价格']).quotation, false);
assert.deepEqual(inspect('设备', ['产品名称', '型号'], ['第三组'], [null, '003']).skipRows, new Set());
assert.equal(inspect('目录', ['1.终端'], ['2.设备'], headings).kind, 'product');

const late = { name: '延后', rows: new Map(Array.from({ length: priceHeaderLimit }, (_, i) => [i + 1, ['标题']])) };
late.rows.set(200, headings);
assert.equal(inspectPriceSheet(late).kind, 'other');
assert.equal(inspectPriceSheet(late, 200).headerRow, 200);
late.rows.set(1, []);
assert.equal(inspectPriceSheet(late).headerRow, 200);

console.log('报价表识别测试通过，含目录、表头、合并标题、图片、同型号、稀疏行及原值保护。');
