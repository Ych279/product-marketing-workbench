import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractProducts, suggestProducts } from '../workflows/kb-manager/product-extract.mjs';
import { extractDocument } from '../workflows/kb-manager/extract.mjs';

const part = (id, text, location = '第 1 页') => ({ id, text, location });
const fact = (field, value, partId) => ({ field, value, partId });
const product = (model, ...facts) => ({ model, facts });
const read = (name, ...parts) => extractProducts({ name, parts }).products;

test('文本与 PDF 摘录使用参数所在片段，不推算功率、负载或单位', () => {
  assert.deepEqual(read('设备.md', part('p1', '型号：AMP-100\n输出功率：80W / 8Ω RMS\n重量：1.2 kg')), [
    product('AMP-100', fact('输出功率', '80W / 8Ω RMS', 'p1'), fact('重量', '1.2 kg', 'p1')),
  ]);
  assert.deepEqual(read('资料.pdf', part('cover', 'Model: AMP-100'), part('data', '输出功率: 100 W（8Ω，RMS）')), [
    product('AMP-100', fact('输出功率', '100 W（8Ω，RMS）', 'data')),
  ]);
  assert.deepEqual(read('手册.pdf', part(8, '型号：AMP-100 输出功率: 100 W（8Ω，RMS） 重量：1.2 kg')), [
    product('AMP-100', fact('输出功率', '100 W（8Ω，RMS）', 8), fact('重量', '1.2 kg', 8)),
  ]);
  assert.deepEqual(read('data.docx', part('p1', 'Model: TX9 Pro+\nWeight: 1.5 kg. Color: white.')), [
    product('TX9 Pro+', fact('Weight', '1.5 kg', 'p1'), fact('Color', 'white', 'p1')),
  ]);
  assert.deepEqual(read('型号.md', part(1, '型号：AMP-K200\n型号：ＡＭＰ－１００ ＳＥ')), [
    product('AMP-K200'), product('ＡＭＰ－１００ ＳＥ'),
  ]);
});

test('CSV 表头、引号内逗号、多个型号和空白型号互不串行', async () => {
  const csv = '型号,输出功率,重量\nAMP-100,80W / 8Ω RMS,1200 g';
  assert.deepEqual(read('资料.csv', part(1, csv)), [
    product('AMP-100', fact('输出功率', '80W / 8Ω RMS', 1), fact('重量', '1200 g', 1)),
  ]);
  const bytes = Buffer.from('产品图,型号,输入,颜色\nfront.png,K10,"RCA, USB",黑\nside.png,K10 SE,XLR,灰\n,,RCA,白');
  const { parts } = await extractDocument('设备.csv', { bytes });
  assert.deepEqual(read('设备.csv', ...parts.map((p, id) => ({ ...p, id }))), [
    product('K10', fact('输入', 'RCA, USB', 1), fact('颜色', '黑', 1)),
    product('K10 SE', fact('输入', 'XLR', 2), fact('颜色', '灰', 2)),
    product('', fact('输入', 'RCA', 3), fact('颜色', '白', 3)),
  ]);
});

test('XLSX 每个工作表独立处理，支持横向的多型号、竖向属性表与型号比较表', () => {
  assert.deepEqual(read('设备.xlsx',
    part('a', '型号\t频响', '系列 · 第 2 行'), part('b', 'K10\t20Hz–20kHz', '系列 · 第 3 行'),
    part('c', '分组\t参数项\t参数值', '单品 · 第 1 行'), part('d', '系列\t型号\tK10 Pro', '单品 · 第 2 行'),
    part('e', '结构\t颜色\t蓝色', '单品 · 第 3 行'), part('f', '重量\t2 kg', '独立 · 第 1 行')), [
    product('K10', fact('频响', '20Hz–20kHz', 'b')), product('K10 Pro', fact('颜色', '蓝色', 'e')),
    product('', fact('重量', '2 kg', 'f')),
  ]);
  assert.deepEqual(read('规格.csv', part(1, '型号,K10,K10 Pro'), part(2, '净重,300g,350g')), [
    product('K10', fact('净重', '300g', 2)), product('K10 Pro', fact('净重', '350g', 2)),
  ]);
  assert.deepEqual(read('型号表.csv', part(1, 'Model,Field,Value'), part(2, 'K10,Brand,Test')), [
    product('K10', fact('Brand', 'Test', 2)),
  ]);
});

test('产品 YAML 只取型号与规格，跳过模板、图片路径、说明文案', () => {
  const yaml = 'meta:\n  brand: 示例\n  model: "TX-90 Mk II"\n  title: 推广文案\n' +
    'specs:\n  - label: 输入接口\n    value: "USB + RCA"\n  - { label: 颜色, value: "银色" }\n  image: product.png';
  assert.deepEqual(read('spec.yaml', part('a', yaml)), [
    product('TX-90 Mk II', fact('brand', '示例', 'a'), fact('输入接口', 'USB + RCA', 'a'), fact('颜色', '银色', 'a')),
  ]);
});

test('图名推断与识别结果分开，芯片、接口及像素不会当成新型号或产品尺寸', () => {
  const photo = part(1, 'K10 Pro_front.png · 1024 × 768', '原图');
  assert.deepEqual(read('K10 Pro_front.png', photo), [product('K10 Pro')]);
  assert.deepEqual(read('K10 Pro_front.png', photo, part(2, '接口：RCA1\n芯片：TPA3255', '原图 · 视觉识别')), [
    product('K10 Pro', fact('接口', 'RCA1', 2), fact('芯片', 'TPA3255', 2)),
  ]);
  assert.deepEqual(read('IMG20250101.jpg', part(1, 'USB3.0\nTPA3255\n192kHz')), []);
  assert.deepEqual(read('未知.pdf', part(3, '重量：1kg')), [product('', fact('重量', '1kg', 3))]);
  assert.deepEqual(read('多款.txt', part(1, 'K10 与 K10 Pro 对比，颜色：红色')), [
    product('K10'), product('K10 Pro'), product('', fact('颜色', '红色', 1)),
  ]);
});

const text = { provider: 'openai-compatible', model: 'text-model', baseUrl: 'https://test.invalid/v1', apiKey: 'mock-key-only' };
const parts = [part('private-id', '型号：AMP-100 Pro\n重量：1.2 kg'), part('private-id-2', '型号：AMP-100\n重量：2 kg')];
const options = { ai: { text }, name: 'private-dir\\规格.pdf', kind: 'pdf', parts };
const openAI = products => Response.json({ choices: [{ message: { content: JSON.stringify({ products }) } }] });

test('两种文字协议仅发送所选片段、文件名和局部编号，将事实映射回原始 id', async () => {
  const output = [product('AMP-100 Pro', fact('重量', '1.2 kg', 1))];
  for (const provider of ['openai-compatible', 'gemini']) {
    let sent;
    const fetchImpl = async (url, request) => {
      sent = request.body;
      if (provider === 'openai-compatible') return openAI(output);
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ products: output }) }] } }] });
    };
    const { products } = await suggestProducts({ ...options, ai: { text: { ...text, provider } }, fetchImpl });
    assert.deepEqual(products, [product('AMP-100 Pro', fact('重量', '1.2 kg', 'private-id'))]);
    assert.match(sent, /规格\.pdf/);
    assert.doesNotMatch(sent, /private-|mock-key-only/);
  }
});

test('拒绝模型编造、跨片段或错配型号、丢失后缀、截断参数条件和无效序号', async () => {
  for (const bad of [
    product('MISSING1'), product('AMP-100', fact('重量', '1.2 kg', 1)),
    product('AMP-100 Pro', fact('重量', '1.2 kg', 2)), product('AMP-100 Pro', fact('重量', '20 kg', 1)),
    product('AMP-100 Pro', fact('颜色', '1.2 kg', 1)), product('AMP-100 Pro', fact('重量', '1.2', 1)),
    product('AMP-100 Pro', fact('重量', '1.2 kg', 0)), product('AMP-100 Pro', fact('重量', '1.2 kg', 3)),
  ]) {
    await assert.rejects(suggestProducts({ ...options, fetchImpl: async () => openAI([bad]) }), /原文/);
  }
  await assert.rejects(suggestProducts({ ...options, parts: parts.slice(0, 1),
    fetchImpl: async () => openAI([product('AMP-100')]) }), /原文/);
});

test('模型可从同句补充原文事实，但不可截取较大数值的尾部或省略负载', async () => {
  const parts = [part('p1', '型号：AMP-100\n机身材质采用铝合金。额定推力为180 W（8Ω RMS）。')];
  const run = (field, value) => suggestProducts({ ...options, parts,
    fetchImpl: async () => openAI([product('AMP-100', fact(field, value, 1))]) });
  assert.deepEqual((await run('机身材质', '铝合金')).products, [product('AMP-100', fact('机身材质', '铝合金', 'p1'))]);
  await assert.rejects(run('额定推力', '80 W'), /原文/);
  await assert.rejects(run('额定推力', '180 W'), /原文/);
});

test('资料数量、长度、路径和模型选择在请求前检查', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return openAI([]); };
  for (const patch of [{ ai: null }, { parts: [] }, { parts: Array(13).fill(parts[0]) },
    { parts: [part('p', '字'.repeat(1801))] }, { parts: [part('p', '资料：\\\\private\\report.md')] }]) {
    await assert.rejects(suggestProducts({ ...options, ...patch, fetchImpl }));
  }
  assert.equal(calls, 0);
});
