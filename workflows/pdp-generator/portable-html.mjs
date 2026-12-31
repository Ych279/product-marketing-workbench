import fs from 'node:fs';
import path from 'node:path';
import { constants } from 'node:buffer';
import { imageSize } from 'image-size';
import { resolveAssetFile } from './paths.mjs';

const mime = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
};

// image-size can find SVG dimensions inside an HTML page too. Only include
// standalone SVG documents, always as image data rather than inline markup.
function hasSvgRoot(bytes) {
  const header = bytes.toString('utf8', 0, 1024)
    .replace(/<\?xml\s[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+svg\b[^>]*>/g, '');
  return /^\s*<svg\s/.test(header);
}

// Keep the same images/ and flat-folder lookup as previews. Check the input
// before auto-fit reads it too, including Windows drive paths and NTFS streams.
export function portableImageFile(skuDir, filename) {
  if (typeof filename !== 'string' || /[:\x00-\x1f]|^[\\/]|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(filename.trim())) {
    throw new Error('导出网页只支持当前产品目录内的本地图片。');
  }
  const { fullPath, exists } = resolveAssetFile(skuDir, filename);
  const stat = exists && fs.lstatSync(fullPath);
  if (!stat || !stat.isFile() || stat.nlink !== 1) {
    throw new Error('找不到可内嵌的产品图，请核对文件并使用原图而非链接。');
  }
  return { fullPath, size: stat.size };
}

// Resolve only images actually requested by the layout. Share encoded bytes
// within one document, never across exports or workspaces.
export function portableImageResolver(skuDir) {
  const cache = new Map();
  // Each occurrence is copied into the HTML. Leave room for markup and CSS.
  let remaining = constants.MAX_STRING_LENGTH - 1024 * 1024;
  return (filename,photo) => {
    const { fullPath, size } = portableImageFile(skuDir, filename);
    // Reviewed copies are ephemeral. Charge each occurrence to the same
    // document budget, and never reuse a copy for an interface diagram.
    const candidate = photo?.reviewedBytes;
    const key = candidate || fullPath;
    remaining -= photo?.fit?.mask?.length || 0;
    if (Math.ceil((candidate?.length ?? size) / 3) * 4 + 32 > remaining) {
      throw new Error('图片总量超出单个网页的容量，请压缩图片或减少重复用图。');
    }
    if (!cache.has(key)) {
      const bytes = candidate || fs.readFileSync(fullPath);
      const ext = path.extname(fullPath).slice(1).toLowerCase().replace(/^jpeg$/, 'jpg');
      let info;
      try { info = imageSize(bytes); } catch { /* Reject invalid images below. */ }
      // Some product cameras and spreadsheet exports use .jpg for PNG
      // pixels. Use the detected raster format, never infer SVG from a photo.
      if (!info?.width || !info.height || !Object.hasOwn(mime, info.type) ||
          (info.type === 'svg') !== (ext === 'svg') ||
          (ext === 'svg' && !hasSvgRoot(bytes))) {
        throw new Error('请检查产品图是否有效及其文件类型：' + path.basename(fullPath));
      }
      cache.set(key, 'data:' + mime[info.type] + ';base64,' + bytes.toString('base64'));
    }
    const url = cache.get(key);
    remaining -= url.length;
    return url;
  };
}
