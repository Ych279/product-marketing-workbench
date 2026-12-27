import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readZipEntries, parseWorkbookSheets, parseSharedStrings, parseWorksheetRows, decodeXmlEntities,
} from '../pdp-generator/xlsx.mjs';

const MiB = 1024 * 1024;
const MAX_FILE = 64 * MiB;
const MAX_TEXT = 3_000_000;
const MAX_PARTS = 20_000;
const MAX_VISION = 20;
const PREVIEW_EDGE = 2048;
const photoTypes = { '.jpeg': 'jpg', '.jpg': 'jpg', '.png': 'png', '.webp': 'webp', '.gif': 'gif', '.bmp': 'bmp' };
export const supportedExtensions = Object.freeze([
  '.pdf', '.docx', '.xlsx', '.xlsm', '.csv', '.md', '.txt', '.yaml', '.yml', ...Object.keys(photoTypes),
]);

async function readInput(filePath, bytes) {
  if (bytes === undefined) {
    const stat = await fs.lstat(filePath);
    if (!stat.isFile()) throw new Error('只支持普通文件，请勿选择目录或链接。');
    if (stat.size > MAX_FILE) throw new Error('资料超过 64 MiB，请拆分后再入库。');
    bytes = await fs.readFile(filePath);
  }
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw new Error('无法读取空文件。');
  if (bytes.length > MAX_FILE) throw new Error('资料超过 64 MiB，请拆分后再入库。');
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function decodeText(bytes) {
  if (bytes.length > MAX_TEXT * 4) throw new Error('纯文本过长，请拆分后再入库。');
  const bom = bytes.readUIntLE(0, Math.min(bytes.length, 2));
  const encodings = bom === 0xfeff ? ['utf-16le'] : bom === 0xfffe ? ['utf-16be'] : ['utf-8', 'gb18030'];
  for (const encoding of encodings) {
    let text;
    try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); } catch { continue; }
    if (!text.includes('\0')) return text;
  }
  throw new Error('无法识别文本编码，请另存为 UTF-8。');
}

// 保留原始引号、重复列名和字段内换行。位置使用物理起始行号，空白行也计数。
function csvRows(text, add) {
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else if (quoted || i === start || text[i - 1] === ',') quoted = !quoted;
    } else if (text[i] === '\n' || text[i] === '\r') {
      if (!quoted) add('第 ' + startLine + ' 行', text.slice(start, i));
      if (text[i] === '\r' && text[i + 1] === '\n') i++;
      line++;
      if (!quoted) {
        start = i + 1;
        startLine = line;
      }
    }
  }
  if (quoted) throw new Error('CSV 引号未闭合，请检查后再导入。');
  add('第 ' + startLine + ' 行', text.slice(start));
}

// 与彩页工作流共用每项 32 MiB 的解压限制。只在内存中读取所需 XML，忽略宏和外部关系。
function officeXml(bytes) {
  const end = bytes.lastIndexOf(Buffer.from('504b0506', 'hex'));
  if (end < 0 || end + 22 > bytes.length) throw new Error('Office 文件不完整或已加密。');
  if (bytes.readUInt16LE(end + 10) > 4096 || bytes.readUInt32LE(end + 12) > 2 * MiB) {
    throw new Error('Office 文件条目过多，请拆分后再导入。');
  }
  const zip = readZipEntries(bytes);
  let total = 0;
  return {
    getText(name) {
      let xml;
      try { xml = zip.getText(name); } catch (err) {
        if (err.code === 'ERR_BUFFER_TOO_LARGE' || err.message.includes('过大')) {
          throw new Error('Office 文件中的单项 XML 过大，解压后最多 32 MiB。');
        }
        throw new Error('Office 文件损坏或压缩方式不受支持。');
      }
      if (!xml) return xml;
      total += Buffer.byteLength(xml);
      if (total > 96 * MiB) throw new Error('Office 文件的 XML 解压后超过 96 MiB。');
      if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('不支持带文档类型或外部实体的 XML。');
      return xml;
    },
  };
}

function wordParagraphs(zip, add) {
  const xml = zip.getText('word/document.xml');
  if (!xml) throw new Error('缺少 Word 正文，请检查 DOCX 文件。');
  let number = 0;
  let text = '';
  // 只收录可见正文，包括表格内的段落。保留跨样式文字、制表符与手动换行。
  for (const [token] of xml.matchAll(/<w:p\b[^>]*>|<\/w:p>|<w:t\b[^>]*>[^<]*<\/w:t>|<w:(?:tab|br|cr)\b[^>]*\/>/g)) {
    if (token.startsWith('<w:p')) {
      number++;
      text = '';
    } else if (token === '</w:p>') {
      add('第 ' + number + ' 段', text);
    } else if (token.startsWith('<w:tab')) text += '\t';
    else if (token.startsWith('<w:t')) text += decodeXmlEntities(token.slice(token.indexOf('>') + 1, -6));
    else text += '\n';
  }
}

function excelRows(zip, add) {
  const sheets = parseWorkbookSheets(zip);
  if (sheets.length > 64) throw new Error('Excel 超过 64 张工作表，请拆分后再入库。');
  const strings = parseSharedStrings(zip);
  for (const sheet of sheets) {
    const xml = zip.getText(sheet.target);
    if (!xml) throw new Error('无法读取工作表 ' + sheet.name + '。');
    let number = 0;
    // 逐行解析可保留 Excel 的实际行号，无表头或重复表头时也不会丢列。
    for (const [row, attrs] of xml.matchAll(/<row\b([^>]*?)(?:\/>|>[\s\S]*?<\/row>)/g)) {
      number = Number(/\br="(\d+)"/.exec(attrs)?.[1]) || number + 1;
      const [cells] = parseWorksheetRows(row, strings);
      if (!cells) continue;
      if (cells.reduce((sum, cell) => sum + cell.length, 0) > MAX_TEXT) throw new Error('Excel 单行内容过长。');
      add(sheet.name + ' · 第 ' + number + ' 行', cells.join('\t'));
    }
  }
}

// 识别时仅将画面重新编码为限尺寸的内存副本，避免传出原图中的 EXIF 和定位信息。
async function preview(width, height, maxScale, paint) {
  const { createCanvas } = await import('@napi-rs/canvas');
  const scale = Math.min(maxScale, PREVIEW_EDGE / Math.max(width, height));
  const canvas = createCanvas(Math.max(1, Math.ceil(width * scale)), Math.max(1, Math.ceil(height * scale)));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await paint(ctx, scale);
  const bytes = await canvas.encode('jpeg', 90);
  if (!bytes.length || bytes.length >= 8 * MiB) throw new Error('视觉识别预览过大。');
  return bytes;
}

async function photo(filePath, bytes, result, add, recognize) {
  const { imageSize } = await import('image-size');
  let size;
  try { size = imageSize(bytes); } catch { throw new Error('无法读取图片尺寸，请检查文件是否完整。'); }
  const { width, height, type } = size;
  if (photoTypes[path.extname(filePath).toLowerCase()] !== type || !(width > 0 && height > 0)) {
    throw new Error('图片内容与扩展名不符或无法读取尺寸。');
  }
  result.width = width;
  result.height = height;
  add('原图', path.basename(filePath) + ' · ' + width + ' × ' + height);
  await recognize('原图', async () => {
    if (width * height > 48_000_000 || width > 32768 || height > 32768) throw new Error('图片尺寸过大。');
    const { loadImage } = await import('@napi-rs/canvas');
    const image = await loadImage(bytes);
    return preview(image.width, image.height, 1, ctx => ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height));
  });
}

async function pdfPages(bytes, threshold, add, recognize) {
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // PDF.js 的数据目录即使在 Windows 上也必须以正斜杠结尾。
  const root = fileURLToPath(new URL('../../', import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))).replaceAll('\\', '/');
  const imageOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
  const task = getDocument({
    data: new Uint8Array(bytes), verbosity: 0, isEvalSupported: false, useWorkerFetch: false,
    cMapUrl: root + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: root + 'standard_fonts/',
    wasmUrl: root + 'wasm/', maxImageSize: 48_000_000,
  });
  try {
    const doc = await task.promise;
    if (doc.numPages > 500) throw new Error('PDF 超过 500 页，请拆分后再入库。');
    for (let n = 1; n <= doc.numPages; n++) {
      const location = '第 ' + n + ' 页';
      const page = await doc.getPage(n);
      try {
        const { items } = await page.getTextContent({ disableNormalization: true });
        const text = items.map(item => (item.str ?? '') + (item.hasEOL ? '\n' : '')).join('').trim();
        add(location, text);
        // 有少量页码、印章等文字且含图的页面仍可识别。短标题页保留文本即可。
        if (text && (text.replace(/\s/g, '').length >= threshold ||
          !(await page.getOperatorList()).fnArray.some(op => imageOps.has(op)))) continue;
        await recognize(location, () => {
          const { width, height } = page.getViewport({ scale: 1 });
          return preview(width, height, 2, (canvasContext, scale) =>
            page.render({ canvasContext, viewport: page.getViewport({ scale }) }).promise);
        });
      } finally {
        page.cleanup();
      }
    }
  } catch (err) {
    if (err.name === 'PasswordException') throw new Error('PDF 已加密，请先解密再入库。');
    if (err.name === 'InvalidPDFException') throw new Error('PDF 文件无效或已损坏。');
    throw err;
  } finally {
    await task.destroy();
  }
}

// bytes 可直接复用计算 SHA-256 时的快照。只有调用方显式注入 vision 才会生成并传递视觉预览。
export async function extractDocument(filePath, { bytes, vision, recognized = new Map(), pdfScanThresholdCharsPerPage = 30 } = {}) {
  const ext = path.extname(filePath).toLowerCase();
  if (!supportedExtensions.includes(ext)) throw new Error('暂不支持此类知识库文件。');
  const input = await readInput(filePath, bytes);
  const result = { parts: [], warnings: [] };
  let chars = 0;
  let requests = 0;
  function add(location, text) {
    if (!text.trim()) return;
    chars += text.length;
    if (chars > MAX_TEXT || result.parts.length >= MAX_PARTS) {
      throw new Error('资料超过 300 万字符或 2 万段，请拆分后再入库。');
    }
    result.parts.push({ location, text });
  }
  async function recognize(location, render) {
    if (recognized.has(location)) {
      add(location + ' · 视觉识别', recognized.get(location));
      return;
    }
    if (typeof vision !== 'function') {
      result.warnings.push(location + '待识别，未启用视觉识别。');
      return;
    }
    if (requests >= MAX_VISION) {
      result.warnings.push(location + '待识别，已达单文件 20 页视觉识别上限。');
      return;
    }
    requests++;
    let text;
    try {
      text = await vision({ bytes: await render(), mimeType: 'image/jpeg', location });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      result.warnings.push(location + '待识别，生成预览或调用视觉模型失败。');
      return;
    }
    if (typeof text === 'string' && text.trim()) add(location + ' · 视觉识别', text);
    else result.warnings.push(location + '待识别，视觉模型未返回文字。');
  }
  if (ext === '.pdf') await pdfPages(input, pdfScanThresholdCharsPerPage, add, recognize);
  else if (ext === '.docx') wordParagraphs(officeXml(input), add);
  else if (ext === '.xlsx' || ext === '.xlsm') excelRows(officeXml(input), add);
  else if (ext in photoTypes) await photo(filePath, input, result, add, recognize);
  else if (ext === '.csv') csvRows(decodeText(input), add);
  else {
    let number = 0;
    for (const text of decodeText(input).split(/\r?\n(?:[ \t]*\r?\n)+/)) {
      if (text.trim()) add('第 ' + ++number + ' 段', text);
    }
  }
  if (!result.parts.length && !result.warnings.length) result.warnings.push('文档未提取到可检索文字。');
  return result;
}
