// Offline memory/IO fixture. Media entries have distinct XLSX anchors and
// real PNG payloads. Only two illustrations and a small template live in RAM.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createCanvas } from '@napi-rs/canvas';
import ExcelJS from 'exceljs';
import JSZip from 'jszip'; // Already installed with ExcelJS.
import { requireOutputRoot } from '../core/config.mjs';

export function speaker(color) {
  const canvas = createCanvas(1200, 800);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e2e0db';
  ctx.fillRect(0, 0, 1200, 800);
  ctx.fillStyle = color;
  ctx.fillRect(365, 45, 470, 710);
  for (const [y, radius] of [[193, 93], [523, 191]]) {
    for (const [scale, fill] of [[1, '#202227'], [.9, '#4a4c50'], [.78, '#34363a'], [.36, '#191a20']]) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(600, y, radius * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Deterministic grain gives the photographs realistic storage requirements.
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let seed = 1;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    const grain = (seed >>> 27) - 16;
    for (let c = 0; c < 3; c++) pixels.data[i + c] += grain;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas.toBuffer('image/png');
}

export async function writeLargeTable(file, targetMiB = 520, cover = false) {
  if (!path.isAbsolute(file) || !/\.xlsx$/i.test(file) || !(targetMiB > 0 && targetMiB <= 1024)) {
    throw new Error('请指定绝对 XLSX 路径与 1 GiB 以内的模拟图片总量。');
  }
  const rootDir = path.resolve(import.meta.dirname, '..');
  const out = requireOutputRoot({ rootDir, outRootOverride: path.dirname(file) });
  const images = [speaker('#315d77'), speaker('#b46b30')];
  const pairs = Math.max(2, Math.ceil(targetMiB * 1024 ** 2 / (images[0].length + images[1].length)));
  const book = new ExcelJS.Workbook();
  if (cover) book.addWorksheet('封面').addRow(['虚构产品测试目录']);
  const sheet = book.addWorksheet('模拟音箱');
  sheet.addRow(['型号', '分类', '系列', '产品名称', '额定功率', '图片', '内部编号']);
  [18, 14, 12, 22, 12, 20, 14].forEach((width, i) => { sheet.getColumn(i + 1).width = width; });
  sheet.getColumn(7).hidden = true;
  for (let i = 0; i < pairs * 2; i++) {
    const row = sheet.addRow(['LAB-' + String(i + 1).padStart(4, '0'), '音箱', i % 2 ? '暖色' : '冷色',
      i % 2 ? '模拟橙色音箱' : '模拟蓝色音箱', i % 2 ? '80 W' : '60 W', '', 'HIDDEN-COL-' + i]);
    row.height = 64;
    row.hidden = i === 2;
    const id = book.addImage({ buffer: Buffer.alloc(1), extension: 'png' });
    sheet.addImage(id, { tl: { col: 5, row: i + 1 }, ext: { width: 120, height: 80 } });
  }
  const other = book.addWorksheet('模拟配件');
  other.addRow(['型号', '分类', '产品名称']);
  other.addRow(['AUX-0001', '配件', '模拟支架']);
  book.addWorksheet('隐藏工作表', { state: 'veryHidden' }).addRows([['型号'], ['HIDDEN-SHEET']]);

  // ExcelJS only serializes placeholder bytes. Replace them before streaming
  // the final archive so that its size never dictates the JS heap size.
  const zip = await JSZip.loadAsync(await book.xlsx.writeBuffer());
  for (let i = 0; i < pairs * 2; i++) {
    const name = 'xl/media/image' + (i + 1) + '.png';
    if (!zip.file(name)) throw new Error('缺少模拟图片锚点对应的媒体文件。');
    zip.file(name, images[i % 2], { compression: 'STORE' });
  }
  fs.mkdirSync(out, { recursive: true });
  await pipeline(zip.generateNodeStream({ compression: 'DEFLATE' }), fs.createWriteStream(file, { flags: 'wx' }));
  return { file, size: fs.statSync(file).size, images: pairs * 2, visibleRows: pairs * 2 - 1,
    imageSizes: images.map(image => image.length) };
}
