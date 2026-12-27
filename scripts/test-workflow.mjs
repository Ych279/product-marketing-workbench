import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync, spawnSync } from 'node:child_process';
import { parseCsvText } from '../workflows/pdp-generator/csv.mjs';
import { listXlsxSheets, loadXlsxFile } from '../workflows/pdp-generator/xlsx.mjs';
import { loadTableFile, parseTableRef } from '../workflows/pdp-generator/table-loader.mjs';
import { toRelativeMediaUrl } from '../workflows/pdp-generator/paths.mjs';
import { runQaCheck } from './qa-check.mjs';
import { renderDetailPageHtml } from '../workflows/pdp-generator/renderer.mjs';
import { listWorkflows, listWorkflowTemplates } from '../core/registry.mjs';
import { requireOutputRoot, formatPattern } from '../core/config.mjs';
import { runWorkflow } from '../core/runner.mjs';
import { startStudioServer } from '../core/studio/server.mjs';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { demoFiles, missingIgnoreRules, privateFile } from '../core/release-check.mjs';
import { outputParts, reserveOutputDir } from '../core/output.mjs';
import { runComplianceCheck } from '../workflows/pdp-generator/steps.mjs';

// Never rename, remove, or modify the developer's real configuration.
const source = path.resolve(import.meta.dirname, '..');
const rootDir = fs.mkdtempSync(path.join(source, 'node_modules', '.workbench-test-'));
process.on('exit', () => fs.rmSync(rootDir, { recursive: true, force: true }));
for (const item of ['core', 'workflows', 'packs', ...demoFiles, 'scripts/new-sku.mjs',
  'workbench.config.example.json', '.gitignore', 'package.json']) {
  fs.cpSync(path.join(source, item), path.join(rootDir, item), { recursive: true });
}
const demoDir = path.join(rootDir, 'products', 'studio-demo');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✔ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✖ FAIL: ${name}`);
    console.error(`    ${err.message}`);
    process.exitCode = 1;
  }
}

console.log('\n=== 运行个人营销工作台框架与彩页工作流回归测试 ===\n');

await test('公开示例只包含六个文件，其他产品、私密配置与输出禁止发布', () => {
  assert.deepEqual(missingIgnoreRules(rootDir), []);
  assert.equal(demoFiles.length, 6);
  for (const name of demoFiles) assert.equal(privateFile(name), false);
  for (const name of ['products/real/spec.yaml', 'products/studio-demo/images/other.svg',
    'products/studio-demo/tables/other.csv', 'workbench.config.json', '.env.local',
    'workspace-out/preview.html', '.workbench-updates/backup/app.js', 'inbox/data.txt', 'example.PDF', 'private.JPG',
    '资料/知识库草稿/草稿.md', 'index/workbench.db-journal', 'table.xlsm', 'table.XLSX']) {
    assert.equal(privateFile(name), true, name);
  }
});

// 1. Hard rule #1: refuse to run without output path selected
await test('核心门禁：未选择输出路径时 requireOutputRoot 必须阻断报错', () => {
  assert.throws(
    () => requireOutputRoot({ rootDir }),
    (err) => err.code === 'OUTPUT_PATH_REQUIRED' && err.message.includes('未选择输出路径')
  );
});

for (const workflowId of ['pdp-generator', 'ecommerce-detail']) {
  await test(workflowId + ' 无输出目录时，API 拒绝且 CLI 返回 2', async () => {
    await assert.rejects(
      () => runWorkflow({ rootDir, workflowId, options: { sku: 'studio-demo', quiet: true } }),
      (err) => err.code === 'OUTPUT_PATH_REQUIRED'
    );
    const result = spawnSync(process.execPath, ['core/runner.mjs', 'run', workflowId, '--sku', 'studio-demo'], {
      cwd: rootDir, env: { ...process.env, WORKBENCH_OUTPUT_ROOT: 'unused' }, encoding: 'utf8',
    });
    assert.equal(result.status, 2, result.stderr);
  });
}

await test('输出路径限定在根目录内，已有交付物保持不变', () => {
  const dir = requireOutputRoot({ rootDir, outRootOverride: path.join(rootDir, 'test-output') });
  for (const bad of ['..', '.', '../file', 'a/../b', 'D:/folder', '/absolute', 'a/CON', 'folder.']) {
    assert.throws(() => outputParts(bad));
  }
  const first = reserveOutputDir(dir, '测试/型号');
  const second = reserveOutputDir(dir, '测试/型号');
  assert.equal(second, first + '-2');
  assert.ok(fs.statSync(first).isDirectory());
});

await test('功率质检按项目判断，忽略无关负载和整机功耗', () => {
  const qa = runComplianceCheck({ sections: [
    { type: 'hero', title: '输出功率 100W', badges: [{ value: '80W', label: '4Ω RMS' }] },
    { type: 'image_table', rows: [{ 功率: '80W 4Ω', 型号: 'A' }, { 功率: '100W 峰值 4Ω' }] },
    { type: 'spec_sheet', label: '音箱阻抗 8Ω', value: '待机功耗 0.5W' },
  ] }, demoDir);
  assert.equal(qa.warnings.length, 2);
  assert.match(qa.warnings[0], /负载阻抗/);
  assert.match(qa.warnings[1], /RMS/);
});

await test('新型号只带当前型号与空白首屏，不复制示例或覆盖已有资料', () => {
  const create = () => execFileSync(process.execPath, ['scripts/new-sku.mjs', 'test-new'], { cwd: rootDir });
  create();
  const dir = path.join(rootDir, 'products', 'test-new');
  const qa = runQaCheck(dir);
  assert.equal(qa.errors.length, 0);
  assert.deepEqual(qa.spec.meta, { model: 'test-new' });
  assert.match(qa.sampleNotice, /标题/);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'images')), []);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'tables')), []);
  assert.deepEqual(qa.spec.sections.map(s => s.type), ['hero']);
  const html = renderDetailPageHtml({ spec: qa.spec, skuDir: dir, rootDir, templateId: 'catalog-clean' });
  assert.ok(!html.includes('class="brand-mark"'));
  assert.ok(!html.includes('DEMO-001'));
  fs.writeFileSync(path.join(dir, 'spec.yaml'), '# edited');
  create();
  assert.equal(fs.readFileSync(path.join(dir, 'spec.yaml'), 'utf8'), '# edited');
});

await test('复制演示目录后质检可发现残留文案，真实资料不触发示例提醒', () => {
  const copy = path.join(rootDir, 'products', 'test-copy');
  fs.cpSync(demoDir, copy, { recursive: true });
  const result = runQaCheck(copy);
  assert.match(result.sampleNotice, /演示文案/);
  assert.ok(result.warnings.includes(result.sampleNotice));
  const clean = runComplianceCheck({ sections: [{ type: 'hero', title: '产品介绍' }] }, copy);
  assert.equal(clean.sampleNotice, '');
  const legacy = runComplianceCheck({ meta: { footer: '仅供展示排版。' }, sections: [] }, copy);
  assert.match(legacy.sampleNotice, /演示文案/);
});

// 2. Workbench registry & selectable templates
await test('工作台注册表：彩页、电商详情页、知识库已启用，每日发文仍待开发', () => {
  const wfs = listWorkflows(rootDir);
  const map = Object.fromEntries(wfs.map((w) => [w.id, w]));
  assert.equal(map['pdp-generator']?.status, 'active');
  assert.equal(map['ecommerce-detail']?.status, 'active');
  assert.equal(map['daily-content']?.status, 'planned');
  assert.equal(map['kb-manager']?.status, 'active');
  assert.equal(map['product-table']?.status, 'active');
});

await test('彩页与电商详情页可选模板库：各自 4 套模板全部可发现且具备独立 override.css', () => {
  const pdpTpls = listWorkflowTemplates(rootDir, 'pdp-generator');
  for (const expected of ['hifi-flagship', 'catalog-clean', 'compact-cards', 'retro-acoustic']) {
    const item = pdpTpls.find((t) => t.id === expected);
    assert.ok(item && item.cssPath && fs.existsSync(item.cssPath), `缺少彩页模板: ${expected}`);
  }

  const ecomTpls = listWorkflowTemplates(rootDir, 'ecommerce-detail');
  for (const expected of ['ecom-flagship', 'ecom-conversion', 'ecom-clean-light', 'ecom-warm-story']) {
    const item = ecomTpls.find((t) => t.id === expected);
    assert.ok(item && item.cssPath && fs.existsSync(item.cssPath), `缺少电商详情页模板: ${expected}`);
  }
});

await test('路径模式格式化与跨盘符媒体 URL 解析正常', () => {
  const sub = formatPattern('详情彩页/{sku}/{date}_{template}', {
    sku: 'studio-demo',
    date: '2026-12-27',
    template: 'catalog-clean',
  });
  assert.equal(sub, '详情彩页/studio-demo/2026-12-27_catalog-clean');

  if (process.platform === 'win32') {
    const crossUrl = toRelativeMediaUrl('D:\\Outputs\\pdp', 'E:\\demo\\主图 #1.jpg');
    assert.ok(crossUrl.startsWith('file:///E:/'), `跨盘符应输出 file:/// URL, 实际: ${crossUrl}`);
    assert.ok(crossUrl.includes('%231.jpg'), '跨盘符 URL 必须正确编码 # 号');
  }
});

// 3. CSV parser edge cases
await test('CSV 解析：支持 Excel UTF-8 BOM、引号内逗号、CRLF 换行', () => {
  const sample = '\uFEFF分组,参数项,参数值\r\n电声,额定功率,"155W × 2 (4Ω, 1kHz, THD≤1%)"\r\n电声,信噪比,≥ 106 dB\r\n';
  const { headers, records } = parseCsvText(sample);
  assert.deepEqual(headers, ['分组', '参数项', '参数值']);
  assert.equal(records.length, 2);
  assert.equal(records[0]['参数值'], '155W × 2 (4Ω, 1kHz, THD≤1%)');
});

await test('CSV 解析：手写未加引号的尾列逗号自动拼接不截断', () => {
  const sample = '分组,参数项,参数值\n电声,失真,≤ 0.006% (1kHz, 10W, 8Ω)\n';
  const { records } = parseCsvText(sample);
  assert.equal(records[0]['参数值'], '≤ 0.006% (1kHz, 10W, 8Ω)');
});

// Pure-Node minimal ZIP / XLSX builder for deterministic testing (supports stored & deflate)
function crc32Buf(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(fileEntries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, content, deflate = true } of fileEntries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const method = deflate ? 8 : 0;
    const compBuf = deflate ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const crc = crc32Buf(rawBuf);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);

    localParts.push(lfh, nameBuf, compBuf);
    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compBuf.length;
  }
  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(fileEntries.length, 8);
  eocd.writeUInt16LE(fileEntries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function buildTestMultiSheetXlsx({ includeBadRow = false } = {}) {
  const wbXml = `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="型号对比" sheetId="1" r:id="rId1"/>
    <sheet name="规格参数" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/>
</Relationships>`;
  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <si><t>产品图</t></si>
  <si><t>型号</t></si>
  <si><t>额定功率</t></si>
  <si><t>功放芯片</t></si>
  <si><t>说明</t></si>
  <si><t>front-view.png</t></si>
  <si><r><t>AMP-</t></r><r><t>X100 &amp; Pro</t></r></si>
  <si><t>155W &#xD7; 2 (4Ω, RMS)</t></si>
  <si><t>TPA3255</t></si>
  <si><t>旗舰平衡输入，支持 4Ω &amp; 8Ω 书架箱</t></si>
  <si><t>分组</t></si>
  <si><t>参数项</t></si>
  <si><t>参数值</t></si>
  <si><t>电声</t></si>
  <si><t>信噪比</t></si>
  <si><t>≥ 106 dB</t></si>
</sst>`;

  const badRowXml = includeBadRow
    ? `<row r="3">
        <c r="A3" t="inlineStr"><is><t>missing-xlsx.png</t></is></c>
        <c r="B3" t="inlineStr"><is><t>AMP-BAD</t></is></c>
        <c r="C3" t="inlineStr"><is><t>200W 全网第一</t></is></c>
        <c r="E3" t="inlineStr"><is><t>含违禁词与缺阻抗测试</t></is></c>
      </row>`
    : `<row r="3">
        <c r="A3" t="s"><v>5</v></c>
        <c r="B3" t="inlineStr"><is><t>AMP-X200</t></is></c>
        <c r="C3" t="inlineStr"><is><t>120W (8Ω RMS)</t></is></c>
        <c r="D3"><v>3255</v></c>
      </row>`;

  const sheet1Xml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>5</v></c><c r="B2" t="s"><v>6</v></c><c r="C2" t="s"><v>7</v></c><c r="D2" t="s"><v>8</v></c><c r="E2" t="s"><v>9</v></c>
    </row>
    ${badRowXml}
  </sheetData>
</worksheet>`;

  const sheet2Xml = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>10</v></c><c r="B1" t="s"><v>11</v></c><c r="C1" t="s"><v>12</v></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>13</v></c><c r="B2" t="s"><v>2</v></c><c r="C2" t="s"><v>7</v></c>
    </row>
    <row r="3">
      <c r="A3" t="s"><v>13</v></c><c r="B3" t="s"><v>14</v></c><c r="C3" t="s"><v>15</v></c>
    </row>
  </sheetData>
</worksheet>`;

  return buildZipBuffer([
    { name: 'xl/workbook.xml', content: wbXml, deflate: false },
    { name: 'xl/_rels/workbook.xml.rels', content: relsXml, deflate: true },
    { name: 'xl/sharedStrings.xml', content: sharedStringsXml, deflate: true },
    { name: 'xl/worksheets/sheet1.xml', content: sheet1Xml, deflate: false },
    { name: 'xl/worksheets/sheet2.xml', content: sheet2Xml, deflate: true },
  ]);
}

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0s8AAAAASUVORK5CYII=';

// 3b. Native Excel (.xlsx) reader, multi-sheet selection, rendering & QA tests
const xlsxTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-pdp-xlsx-'));
try {
  fs.mkdirSync(path.join(xlsxTmpDir, 'images'), { recursive: true });
  fs.mkdirSync(path.join(xlsxTmpDir, 'tables'), { recursive: true });
  fs.writeFileSync(path.join(xlsxTmpDir, 'images', 'front-view.png'), Buffer.from(TINY_PNG_B64, 'base64'));
  const goodXlsxPath = path.join(xlsxTmpDir, 'tables', 'product.xlsx');
  fs.writeFileSync(goodXlsxPath, buildTestMultiSheetXlsx({ includeBadRow: false }));

  await test('Excel (.xlsx) 零依赖直读：支持多工作表、富文本 sharedStrings、实体解码与稀疏空列', () => {
    assert.deepEqual(listXlsxSheets(goodXlsxPath), ['型号对比', '规格参数']);

    const s1 = loadXlsxFile(goodXlsxPath);
    assert.throws(() => loadXlsxFile(goodXlsxPath, '未知表格'), /可选工作表: 型号对比, 规格参数/);
    assert.throws(() => loadXlsxFile(goodXlsxPath, 42), /不存在第 42 个工作表/);
    assert.equal(s1.sheetName, '型号对比');
    assert.deepEqual(s1.headers, ['产品图', '型号', '额定功率', '功放芯片', '说明']);
    assert.equal(s1.records.length, 2);
    assert.equal(s1.records[0]['型号'], 'AMP-X100 & Pro');
    assert.equal(s1.records[0]['额定功率'], '155W × 2 (4Ω, RMS)');
    assert.equal(s1.records[1]['型号'], 'AMP-X200');
    assert.equal(s1.records[1]['功放芯片'], '3255');
    assert.equal(s1.records[1]['说明'], '');

    const parsedRef = parseTableRef('tables/product.xlsx#规格参数');
    assert.equal(parsedRef.fileRef, 'tables/product.xlsx');
    assert.equal(parsedRef.sheet, '规格参数');

    const s2 = loadTableFile(goodXlsxPath, { sheet: parsedRef.sheet });
    assert.equal(s2.sheetName, '规格参数');
    assert.equal(s2.records.length, 2);
    assert.equal(s2.records[1]['参数项'], '信噪比');
    assert.equal(s2.records[1]['参数值'], '≥ 106 dB');
  });

  await test('Excel (.xlsx) 全链路：渲染图文表+多Sheet规格表与质检拦截缺图/敏感词/漏阻抗', () => {
    fs.writeFileSync(
      path.join(xlsxTmpDir, 'spec.yaml'),
      `theme: dark-gold
meta:
  brand: EXCEL-TEST
sections:
  - id: hero
    type: hero
    title: Excel 直读渲染测试
    image: front-view.png
  - id: compare
    type: image_table
    title: Excel 型号对比
    file: tables/product.xlsx
    sheet: 型号对比
  - id: specs
    type: spec_sheet
    title: Excel 规格参数
    file: "tables/product.xlsx#规格参数"
`,
      'utf8'
    );
    const qaGood = runQaCheck(xlsxTmpDir);
    assert.deepEqual(qaGood.errors, []);
    assert.deepEqual(qaGood.warnings, []);

    const html = renderDetailPageHtml({
      spec: qaGood.spec,
      skuDir: xlsxTmpDir,
      outDir: path.join(xlsxTmpDir, 'out'),
      rootDir,
      templateId: 'catalog-clean',
      width: 750,
    });
    assert.ok(html.includes('AMP-X100 &amp; Pro'));
    assert.ok(html.includes('155W × 2 (4Ω, RMS)'));
    assert.ok(html.includes('≥ 106 dB'));

    fs.writeFileSync(goodXlsxPath, buildTestMultiSheetXlsx({ includeBadRow: true }));
    const qaBad = runQaCheck(xlsxTmpDir);
    assert.ok(qaBad.errors.some((e) => e.includes('missing-xlsx.png')), '应拦截 Excel 内缺失的图片');
    const warnJoined = qaBad.warnings.join('\n');
    assert.ok(warnJoined.includes('全网第一'), '应检测 Excel 单元格内广告法敏感词');
    assert.ok(warnJoined.includes('负载阻抗'), '应检测 Excel 单元格内功率缺少阻抗');
  });
} finally {
  fs.rmSync(xlsxTmpDir, { recursive: true, force: true });
}

// 4. QA gate + editable custom rules.yaml
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-pdp-test-'));
try {
  fs.mkdirSync(path.join(tmpDir, 'images'), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, 'tables'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'images', 'ok.jpg'), 'fake');
  fs.writeFileSync(
    path.join(tmpDir, 'tables', 'broken.csv'),
    '产品图,型号,功率\nok.jpg,Model A,200W\nmissing.jpg,Model B,300W\n,Model C,100W\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(tmpDir, 'custom-rules.yaml'),
    'riskyAdWords:\n  - "自定义违禁测试词"\nchecks:\n  requireImpedanceWithPower: true\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(tmpDir, 'spec.yaml'),
    `theme: dark-gold
meta:
  brand: TEST
sections:
  - id: hero
    type: hero
    title: 全网第一顶级零失真功放 200W 自定义违禁测试词
    image: ok.jpg
  - id: tbl
    type: image_table
    csv: tables/broken.csv
    image_col: 产品图
    name_col: 型号
`,
    'utf8'
  );

  await test('QA 门禁：准确拦截缺失的产品图并标记未填图片行', () => {
    const qa = runQaCheck(tmpDir);
    assert.ok(qa.errors.some((e) => e.includes('missing.jpg')), '应报 missing.jpg 缺失错误');
    assert.ok(qa.warnings.some((w) => w.includes('Model C')), '应提示 Model C 缺少产品图');
  });

  await test('QA 门禁：准确识别 packs/audio-hifi/rules.yaml 敏感词与漏标阻抗 Ω', () => {
    const qa = runQaCheck(tmpDir);
    const warnText = qa.warnings.join('\n');
    assert.ok(warnText.includes('全网第一') && warnText.includes('顶级') && warnText.includes('零失真'));
    assert.ok(warnText.includes('负载阻抗'));
  });

  await test('可修改规则包：切换自定义 rules.yaml 后新敏感词立即生效', () => {
    const qa = runQaCheck(tmpDir, { rulesFile: path.join(tmpDir, 'custom-rules.yaml') });
    assert.ok(qa.warnings.some((w) => w.includes('自定义违禁测试词')));
  });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// 5. External flat folder with Chinese & # filename
const flatDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-pdp-flat-'));
try {
  fs.writeFileSync(path.join(flatDir, '主图 #1 正面.jpg'), 'fake');
  fs.writeFileSync(
    path.join(flatDir, 'models.csv'),
    '产品图,型号,功率\n主图 #1 正面.jpg,X900,120W (4Ω)\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(flatDir, 'spec.yaml'),
    `theme: studio-silver
meta:
  brand: FLAT-TEST
sections:
  - id: hero
    type: hero
    title: 外部平铺目录测试
    image: "主图 #1 正面.jpg"
  - id: tbl
    type: image_table
    csv: models.csv
    image_col: 产品图
    name_col: 型号
  - id: specs
    type: spec_sheet
    groups:
      - title: 基本规格
        rows:
          - { label: 额定功率, value: "120W × 2 (4Ω)" }
`,
    'utf8'
  );

  await test('外部平铺目录：支持图片/CSV放在根目录且正确编码中文与 # 文件名', () => {
    const qa = runQaCheck(flatDir);
    assert.equal(qa.errors.length, 0, `意外错误: ${qa.errors.join('; ')}`);
    const html = renderDetailPageHtml({
      spec: qa.spec,
      skuDir: flatDir,
      outDir: path.join(flatDir, 'output'),
      rootDir,
      templateId: 'catalog-clean',
      width: 750,
    });
    assert.ok(html.includes('../%E4%B8%BB%E5%9B%BE%20%231%20%E6%AD%A3%E9%9D%A2.jpg'));
    assert.ok(html.includes('data-template="catalog-clean"'));
  });
} finally {
  fs.rmSync(flatDir, { recursive: true, force: true });
}

// 6. Public demo across both template registries.
await test('开源示例所需的图片、表格和文案齐全', () => {
  const qa = runQaCheck(demoDir, { rootDir });
  assert.equal(qa.spec.meta.brand, '品牌名称 · 示例展示');
  assert.equal(qa.spec.meta.model, 'DEMO-001');
  assert.match(qa.sampleNotice, /仅供预览/);
  assert.deepEqual(qa.errors, []);
  assert.deepEqual(qa.warnings, []);
});
for (const workflowId of ['pdp-generator', 'ecommerce-detail']) {
  for (const template of listWorkflowTemplates(rootDir, workflowId)) {
    await test('模板渲染与质检 ' + template.id, async () => {
      const { state } = await runWorkflow({ rootDir, workflowId,
        options: { template: template.id, sku: 'studio-demo', qaOnly: true, quiet: true } });
      assert.equal(state.outDir, null);
      assert.equal(state.theme, template.defaults.theme);
      const html = renderDetailPageHtml({
        spec: state.spec, skuDir: demoDir, rootDir, workflowId, templateObj: template, themeOverride: state.theme,
      });
      assert.ok(html.includes('data-template="' + template.id + '"'));
      assert.ok(html.includes('Template: ' + template.id));
      assert.ok(html.includes('<table class="img-table">'));
      assert.ok(html.includes('<table class="spec-table">'));
    });
  }
}

// 7. Local Studio Web UI Server API tests
await test('Studio 启动参数：拒绝已移除的共享模式与监听地址参数', () => {
  const entry = path.join(rootDir, 'core', 'studio', 'server.mjs');
  for (const args of [['--lan'], ['--host', '0.0.0.0']]) {
    const result = spawnSync(process.execPath, [entry, '--port', '0', ...args], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /仅限本机访问/);
  }
});

const studio = await startStudioServer({ rootDir, port: 0, openBrowser: false });
try {
  const base = studio.url;

  await test('本机浏览器检查模板、四档窗口、适宽、质检及粘贴临时目录', async () => {
    const browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      page.setDefaultTimeout(8000);
      const failures = [];
      page.on('pageerror', err => failures.push(err.message));
      page.on('response', r => { if (r.status() >= 400) failures.push(r.status() + ' ' + r.url()); });
      await page.goto(base);
      async function expectPreview(template, theme, width) {
        await page.waitForFunction(({ template, theme, width }) => {
          const frame = document.querySelector('#previewFrame');
          const doc = frame.contentDocument;
          return doc?.body?.dataset.template === template && doc.body.dataset.theme === theme &&
            doc.querySelector('.pdp-canvas')?.offsetWidth === width && doc.images.length > 0 &&
            Array.from(doc.images).every(img => img.complete && img.naturalWidth > 0);
        }, { template, theme, width });
      }
      await expectPreview('hifi-flagship', 'dark-gold', 750);
      assert.equal(await page.locator('#skuSelect').inputValue(), 'studio-demo');
      assert.equal(await page.locator('#btnRunPdp').isDisabled(), true);
      await page.waitForFunction(() => {
        const frames = [...document.querySelectorAll('#templateGrid iframe')];
        return frames.length === 4 && frames.every(f => f.contentDocument?.images[0]?.naturalWidth);
      });
      await page.locator('#btnRunQa').click();
      await page.locator('#qaBadge').getByText('通过').waitFor();
      await page.locator('[data-view=ecom]').click();
      await page.getByRole('button', { name: /京东 PC/ }).click();
      await expectPreview('ecom-warm-story', 'warm-tube', 990);
      assert.equal(await page.locator('#formatSelect').inputValue(), 'png');
      for (const [width, height] of [[1280, 720], [1366, 768], [1024, 720], [700, 800]]) {
        await page.setViewportSize({ width, height });
        await page.waitForFunction(() => {
          const shell = document.querySelector('#previewShell');
          const pane = document.querySelector('#subpane-preview');
          return shell.offsetWidth > 0 && shell.offsetWidth === Math.min(990, shell.parentElement.clientWidth) &&
            pane.scrollWidth <= pane.clientWidth + 1;
        });
      }
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.locator('[data-zoom="0.52"]').click();
      assert.equal(await page.locator('#previewShell').evaluate(el => el.offsetWidth), 515);
      await page.locator('[data-zoom="fit"]').click();
      await page.locator('#templateGrid .tpl-card').filter({ hasText: '浅色版' }).click();
      await expectPreview('ecom-clean-light', 'studio-silver', 750);
      assert.equal(await page.locator('#presetChips .is-active').count(), 0);
      await page.locator('#btnPickTempOut').click();
      await page.locator('#fpQuickList button').first().waitFor();
      await page.locator('#fpPathInput').fill(demoDir);
      await page.locator('#fpConfirmBtn').click();
      await page.locator('#folderPickerModal').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#tempOutRoot').inputValue(), demoDir);
      assert.equal(await page.locator('#btnRunPdp').isEnabled(), true);
      let prompt = '';
      let attempted = false;
      await page.route('**/api/pdp/run', route => {
        attempted = true;
        return route.abort();
      });
      page.once('dialog', async dialog => {
        prompt = dialog.message();
        await dialog.dismiss();
      });
      await page.locator('#btnRunPdp').click();
      await page.waitForFunction(() => !document.querySelector('#btnRunPdp').disabled);
      assert.match(prompt, /只读演示产品/);
      assert.equal(attempted, false);
      await page.locator('#btnClearTempOut').click();
      assert.equal(await page.locator('#btnRunPdp').isDisabled(), true);
      assert.equal(fs.existsSync(path.join(rootDir, 'workbench.config.json')), false);
      assert.deepEqual(failures, []);
    } finally {
      await browser.close();
    }
  });

  await test('Studio 仅监听本机，端口被占用时换端口也保持本机访问', async () => {
    assert.equal(studio.server.address().address, '127.0.0.1');
    assert.equal(base, `http://127.0.0.1:${studio.port}`);
    const second = await startStudioServer({ rootDir, port: studio.port, host: '::1' });
    try {
      assert.notEqual(second.port, studio.port);
      assert.equal(second.server.address().address, '127.0.0.1');
      assert.equal((await fetch(second.url)).status, 200);
    } finally {
      await new Promise((resolve) => second.server.close(resolve));
    }
  });

  await test('Studio UI 接口：GET /api/state 返回双出图工作流、各自模板与环境自检', async () => {
    const res = await fetch(`${base}/api/state`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(Array.isArray(data.templates) && data.templates.length >= 4);
    assert.ok(Array.isArray(data.ecomTemplates) && data.ecomTemplates.length >= 4);
    assert.equal(Object.keys(data.pdpWorkflow?.presets || {}).length, 0, '详情彩页不应再包含电商平台预设');
    assert.ok(Object.keys(data.ecomWorkflow?.presets || {}).length >= 4, '电商详情页应包含平台预设');
    assert.ok(data.doctor?.browserOk);
  });

  await test('Studio UI 接口：GET /api/pdp/preview 分别渲染详情彩页模板与电商详情页模板', async () => {
    const res1 = await fetch(`${base}/api/pdp/preview?workflow=pdp-generator&sku=studio-demo&template=catalog-clean`);
    assert.equal(res1.status, 200);
    const html1 = await res1.text();
    assert.ok(html1.includes('data-template="catalog-clean"'));
    assert.ok(html1.includes('/api/pdp/asset?skuDir='));

    const res2 = await fetch(`${base}/api/pdp/preview?workflow=ecommerce-detail&sku=studio-demo&template=ecom-conversion`);
    assert.equal(res2.status, 200);
    const html2 = await res2.text();
    assert.ok(html2.includes('data-template="ecom-conversion"'));
  });

  await test('Studio UI 接口：未选择输出路径时 POST /api/pdp/run 必须返回 400 OUTPUT_PATH_REQUIRED', async () => {
    const res = await fetch(base + '/api/pdp/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sku: 'studio-demo' }),
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, 'OUTPUT_PATH_REQUIRED');
  });

  await test('Studio 保存设置不回显密钥，留空保留，勾选后删除', async () => {
    const token = 'fixture-test-only';
    for (const [url, body, expected] of [
      ['/api/ai-config', { ai: { text: { apiKey: token } } }, true],
      ['/api/ai-config', { ai: { text: { apiKey: '', model: 'local' } } }, true],
      ['/api/paths/set', { outputRoot: '' }, true],
      ['/api/ai-config', { ai: { text: { clearKey: true } } }, false],
    ]) {
      const res = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body) });
      assert.equal(res.status, 200);
      assert.ok(!(await res.text()).includes(token));
      const { config } = await (await fetch(base + '/api/state')).json();
      assert.equal(config.ai.text.keyConfigured, expected);
      assert.equal(Object.hasOwn(config.ai.text, 'apiKey'), false);
    }
  });

  await test('Studio 拒绝非本机来源与未登记的文件请求', async () => {
    assert.equal((await fetch(base + '/api/state', { headers: { Origin: 'https://example.invalid' } })).status, 403);
    assert.equal((await fetch(base + '/api/ai-config', { method: 'POST', body: '{}' })).status, 415);
    assert.equal((await fetch(base + '/api/pdp/asset?skuDir=unused&file=test.jpg')).status, 403);
    assert.equal((await fetch(base + '/api/output-file?rel=unknown')).status, 403);
  });

  await test('电商预览与生成参数保持一致，手选模板不套用默认平台', async () => {
    const cases = [
      ['template=ecom-clean-light', 'studio-silver', 750],
      ['template=ecom-warm-story', 'warm-tube', 750],
      ['preset=jd-pc-png', 'warm-tube', 990],
    ];
    for (const [params, theme, width] of cases) {
      const workflowId = 'ecommerce-detail';
      const html = await (await fetch(base + '/api/pdp/preview?workflow=ecommerce-detail&sku=studio-demo&' + params)).text();
      const { state } = await runWorkflow({ rootDir, workflowId, options: {
        sku: 'studio-demo', quiet: true, qaOnly: true, ...Object.fromEntries(new URLSearchParams(params)),
      } });
      assert.equal(state.theme, theme);
      assert.equal(state.width, width);
      assert.ok(html.includes('data-theme="' + state.theme + '"'));
      assert.ok(html.includes('--page-width: ' + state.width + 'px'));
    }
  });

  await test('Studio UI 接口：POST /api/config-file 拦截路径越权与非法 YAML', async () => {
    const badPathRes = await fetch(`${base}/api/config-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '../package.json', content: '{}' }),
    });
    assert.ok(badPathRes.status >= 400);

    const badYamlRes = await fetch(`${base}/api/config-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'packs/audio-hifi/rules.yaml', content: ':::invalid: [yaml' }),
    });
    assert.ok(badYamlRes.status >= 400);
  });

  await test('Studio UI 接口：GET /api/fs/list 正常返回盘符与子目录并识别含 spec.yaml 目录', async () => {
    const driveRes = await fetch(`${base}/api/fs/list`);
    assert.equal(driveRes.status, 200);
    const driveData = await driveRes.json();
    assert.ok(Array.isArray(driveData.drives) && driveData.drives.length > 0);

    const prodRes = await fetch(`${base}/api/fs/list?dir=${encodeURIComponent(path.join(rootDir, 'products'))}`);
    assert.equal(prodRes.status, 200);
    const prodData = await prodRes.json();
    const demoEntry = prodData.entries.find((e) => e.name === 'studio-demo');
    assert.ok(demoEntry && demoEntry.hasSpec === true, '应识别 products/studio-demo 含 spec.yaml');
  });

  await test('Studio 素材与文案接口：只读保护 studio-demo，并支持上传图片/Excel、切换 Sheet、保存表单与删改', async () => {
    // 1. studio-demo is readable via product-data, but protected from writes
    const demoRes = await fetch(`${base}/api/pdp/product-data?sku=studio-demo`);
    assert.equal(demoRes.status, 200);
    const demoData = await demoRes.json();
    assert.equal(demoData.isDemo, true);
    assert.equal(demoData.images.length, 3);
    assert.equal(demoData.tables.length, 2);

    const blockDemoImg = await fetch(`${base}/api/pdp/upload-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'studio-demo', filename: 'x.png', dataBase64: TINY_PNG_B64 }),
    });
    assert.equal(blockDemoImg.status, 400);

    const blockDemoSpec = await fetch(`${base}/api/pdp/save-spec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'studio-demo', form: { hero: { title: 'blocked' } } }),
    });
    assert.equal(blockDemoSpec.status, 400);

    // 2. Create a writable SKU for upload & form save testing
    const createRes = await fetch(`${base}/api/pdp/new-sku`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'test-editor', template: 'catalog-clean' }),
    });
    assert.equal(createRes.status, 200);

    // 3. Upload PNG image & verify thumbnail streaming
    const upImgRes = await fetch(`${base}/api/pdp/upload-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'test-editor', filename: 'front-view.png', dataBase64: TINY_PNG_B64 }),
    });
    assert.equal(upImgRes.status, 200);
    const upImg = await upImgRes.json();
    assert.equal(upImg.relPath, 'images/front-view.png');
    const sameImage = await fetch(base + '/api/pdp/upload-image', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'test-editor', filename: 'front-view.png', dataBase64: TINY_PNG_B64 }),
    });
    assert.equal(sameImage.status, 409);
    assert.equal((await sameImage.json()).code, 'ASSET_EXISTS');
    const assetRes = await fetch(`${base}${upImg.url}`);
    assert.equal(assetRes.status, 200);
    assert.equal(assetRes.headers.get('content-type'), 'image/png');

    // Reject path traversal / reserved names / bad extension
    for (const badName of ['../evil.png', 'CON.png', 'hack.js', 'bad:name.png']) {
      const badRes = await fetch(`${base}/api/pdp/upload-image`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sku: 'test-editor', filename: badName, dataBase64: TINY_PNG_B64 }),
      });
      assert.equal(badRes.status, 400, `应拦截非法文件名: ${badName}`);
    }

    // 4. Upload multi-sheet Excel (.xlsx) & preview second sheet
    const xlsxB64 = buildTestMultiSheetXlsx({ includeBadRow: false }).toString('base64');
    const upTblRes = await fetch(`${base}/api/pdp/upload-table`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'test-editor', filename: 'lineup.xlsx', dataBase64: xlsxB64 }),
    });
    assert.equal(upTblRes.status, 200);
    const upTbl = await upTblRes.json();
    assert.deepEqual(upTbl.table.sheets, ['型号对比', '规格参数']);
    assert.equal(upTbl.table.imageSummary?.matched, 2);
    for (const overwrite of [false, true]) {
      const replace = await fetch(base + '/api/pdp/upload-table', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sku: 'test-editor', filename: 'lineup.xlsx', dataBase64: 'YWJj', overwrite }),
      });
      assert.equal(replace.status, overwrite ? 400 : 409);
      assert.equal(fs.readFileSync(path.join(rootDir, 'products', 'test-editor', 'tables', 'lineup.xlsx'), 'base64'), xlsxB64);
    }

    const sheet2Res = await fetch(
      `${base}/api/pdp/table-preview?sku=test-editor&file=${encodeURIComponent('tables/lineup.xlsx')}&sheet=${encodeURIComponent('规格参数')}`
    );
    assert.equal(sheet2Res.status, 200);
    const sheet2 = await sheet2Res.json();
    assert.equal(sheet2.sheetName, '规格参数');
    assert.equal(sheet2.previewRows[1]['参数值'], '≥ 106 dB');

    // Reject broken xlsx and ensure file is cleaned up
    const badXlsxRes = await fetch(`${base}/api/pdp/upload-table`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku: 'test-editor',
        filename: 'corrupt.xlsx',
        dataBase64: Buffer.from('not-a-zip-file').toString('base64'),
      }),
    });
    assert.equal(badXlsxRes.status, 400);
    assert.equal(fs.existsSync(path.join(rootDir, 'products', 'test-editor', 'tables', 'corrupt.xlsx')), false);

    // 5. Save structured form binding both Excel sheets + notices/packing_list & verify live preview
    const saveFormRes = await fetch(`${base}/api/pdp/save-spec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku: 'test-editor',
        form: {
          meta: { brand: '测试声学', model: 'AMP-X100', title: 'AMP-X100 彩页测试' },
          hero: { title: '网页表单保存成功', image: 'front-view.png', badges: [{ value: '155W', label: '4Ω RMS' }] },
          imageTable: { title: 'Excel 图文对比', file: 'tables/lineup.xlsx', sheet: '型号对比' },
          specSheet: { title: 'Excel 规格表', file: 'tables/lineup.xlsx', sheet: '规格参数' },
          notes: { notices: ['测试注意事项一'], packing_list: [{ name: '主机', qty: '× 1' }] },
        },
      }),
    });
    assert.equal(saveFormRes.status, 200);

    const previewHtml = await (await fetch(`${base}/api/pdp/preview?sku=test-editor&template=catalog-clean`)).text();
    assert.ok(previewHtml.includes('网页表单保存成功'));
    assert.ok(previewHtml.includes('AMP-X100 &amp; Pro'));
    assert.ok(previewHtml.includes('≥ 106 dB'));
    assert.ok(previewHtml.includes('测试注意事项一'));
    assert.ok(previewHtml.includes('主机'));

    // Reject invalid raw YAML
    const badRawRes = await fetch(`${base}/api/pdp/save-spec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'test-editor', rawYaml: 'meta:\n  brand: only-no-sections\n' }),
    });
    assert.equal(badRawRes.status, 400);

    // 6. Browser E2E check of 素材与文案 tab (demo read-only + writable SKU Excel sheet switch & form save)
    const browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
      page.setDefaultTimeout(8000);
      const failures = [];
      page.on('pageerror', (err) => failures.push(err.message));
      page.on('response', (r) => {
        if (r.status() >= 400) failures.push(`${r.status()} ${r.url()}`);
      });
      await page.goto(base);
      await page.locator('[data-subtab="editor"]').click();
      await page.locator('#editorDemoBanner').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#btnUploadImages').isDisabled(), true);
      await page.waitForFunction(() => {
        const imgs = [...document.querySelectorAll('#editorImageGrid img')];
        return imgs.length === 3 && imgs.every((img) => img.complete && img.naturalWidth > 0);
      });

      await page.locator('#skuSelect').selectOption('test-editor');
      await page.locator('#editorDemoBanner').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#btnUploadImages').isDisabled(), false);

      // Verify uploaded image thumbnail & Excel sheet switching
      await page.waitForFunction(() => {
        const imgs = [...document.querySelectorAll('#editorImageGrid img')];
        return imgs.length >= 1 && imgs.every((img) => img.complete && img.naturalWidth > 0);
      });
      await page.locator('#editorTableList button[data-sheet="规格参数"]').click();
      await page.locator('#editorTableList').getByText('≥ 106 dB').waitFor();

      // Edit hero title in form and save -> switches back to preview with updated title
      await page.locator('#edHeroTitle').fill('浏览器实时编辑标题');
      await page.locator('#imageUploadInput').setInputFiles({
        name: 'second.png', mimeType: 'image/png', buffer: Buffer.from(TINY_PNG_B64, 'base64'),
      });
      await page.locator('#editorImageGrid').getByText('second.png', { exact: true }).waitFor();
      assert.equal(await page.locator('#edHeroTitle').inputValue(), '浏览器实时编辑标题');
      await page.locator('#btnSaveSpecForm').click();
      await page.waitForFunction(() => {
        const doc = document.querySelector('#previewFrame')?.contentDocument;
        return Boolean(doc?.body?.textContent?.includes('浏览器实时编辑标题'));
      });
      assert.deepEqual(failures, []);
    } finally {
      await browser.close();
    }

    // 7. Delete image & table cleanly
    const delImgRes = await fetch(`${base}/api/pdp/delete-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'test-editor', relPath: 'images/front-view.png' }),
    });
    assert.equal(delImgRes.status, 200);
    const delTblRes = await fetch(`${base}/api/pdp/delete-table`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'test-editor', relPath: 'tables/lineup.xlsx' }),
    });
    assert.equal(delTblRes.status, 200);
  });
} finally {
  await new Promise((resolve) => studio.server.close(resolve));
}

// 8. Standard MCP Server (stdio JSON-RPC 2.0) end-to-end test
await test('MCP Server：支持 initialize / tools/list / workbench_status / workbench_qa_check 及未选路径拦截', () => {
  const requests = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'workbench_status', arguments: {} } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'workbench_qa_check', arguments: { sku: 'studio-demo' } } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'workbench_run_pdp', arguments: { sku: 'studio-demo' } } },
    ]
      .map((r) => JSON.stringify(r))
      .join('\n') + '\n';

    const rawOut = execFileSync(process.execPath, [path.join(rootDir, 'core', 'mcp', 'server.mjs')], {
      cwd: rootDir,
      input: requests,
      encoding: 'utf8',
    });

    const responses = rawOut
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
    const byId = Object.fromEntries(responses.map((r) => [r.id, r]));

    assert.equal(byId[1].result.serverInfo.name, 'product-marketing-workbench');
    assert.ok(byId[2].result.tools.length >= 10, '应暴露至少 10 个 MCP 工具');
    for (const name of ['inspect', 'apply_schema', 'export']) {
      assert.ok(byId[2].result.tools.some(t => t.name === 'workbench_table_' + name));
    }

    const statusPayload = JSON.parse(byId[3].result.content[0].text);
    assert.ok(statusPayload.availableSkus.includes('studio-demo'));

    const qaPayload = JSON.parse(byId[4].result.content[0].text);
    assert.equal(qaPayload.ok, true);

    assert.equal(byId[5].result.isError, true, '未选路径时 MCP 运行彩页必须拦截报错');
    const errPayload = JSON.parse(byId[5].result.content[0].text);
    assert.equal(errPayload.code, 'OUTPUT_PATH_REQUIRED');
});

console.log(`\n=== 测试完成：共通过 ${passed} 项 ===\n`);
