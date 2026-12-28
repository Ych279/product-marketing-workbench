import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { imageSize } from 'image-size';
import { resolveAssetFile } from './paths.mjs';

export function imageFitSettings(workflow, override) {
  const { mode = 'auto', targetFill = 90, maxZoom = 4 } = workflow.productImages || {};
  const selected = override ?? mode;
  if (!['auto', 'contain', 'template'].includes(selected)) {
    throw Object.assign(new Error('产品图适配模式无效。'), { status: 400 });
  }
  if (!Number.isInteger(targetFill) || targetFill < 60 || targetFill > 96 ||
      !Number.isFinite(maxZoom) || maxZoom < 1 || maxZoom > 6) {
    throw new Error('productImages 的目标占比须为 60 至 96 的整数，放大上限须为 1 至 6。');
  }
  return { mode: selected, targetFill, maxZoom };
}

// Only trim a continuous, flat white or transparent border. Retain the union
// of all visible features, including disconnected controls, captions and shadows.
function measure(data, width, height) {
  if (Math.min(width, height) < 24) return null;
  const transparent = data[3] <= 2;
  const target = data.slice(0, 3);
  if (!transparent && (Math.min(...target) < 242 || Math.max(...target) - Math.min(...target) > 8)) return null;
  let x0 = width, x1 = 0, y0 = height, y1 = 0, strong = 0;
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p += 4) {
      const delta = transparent ? data[p + 3] : Math.max(
        Math.abs(data[p] - target[0]), Math.abs(data[p + 1] - target[1]),
        Math.abs(data[p + 2] - target[2]), 255 - data[p + 3]);
      if (delta <= (transparent ? 2 : 7)) continue;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return null;
      if (delta >= 32) strong++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x + 1);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y + 1);
    }
  }
  if (strong < width * height * 0.001 || Math.min(x1 - x0, y1 - y0) < 5) return null;
  return { x0, y0, x1, y1, width, height, transparent };
}

// Five simultaneous previews of the same SKU share the decode. Only numeric
// bounds remain cached, keyed by file content so replacing a photo takes effect.
const measurements = new Map();
async function decodeBounds(bytes) {
  const { width, height, type } = imageSize(bytes);
  if (!['png', 'jpg', 'webp'].includes(type) || !width || !height ||
      width * height > 32000000 || Math.max(width, height) > 16384) return null;
  if (type === 'png' && bytes.includes('acTL') || type === 'webp' && bytes.includes('ANIM')) return null;
  const { loadImage, createCanvas } = await import('@napi-rs/canvas');
  const image = await loadImage(bytes);
  const scale = Math.min(1, 1024 / Math.max(image.width, image.height));
  const w = Math.max(1, Math.round(image.width * scale)), h = Math.max(1, Math.round(image.height * scale));
  const ctx = createCanvas(w, h).getContext('2d');
  ctx.drawImage(image, 0, 0, w, h);
  return measure(ctx.getImageData(0, 0, w, h).data, w, h);
}

async function bounds(file) {
  if (!/\.(png|jpe?g|webp)$/i.test(path.extname(file))) return null;
  const info = fs.statSync(file, { throwIfNoEntry: false });
  if (!info?.isFile() || info.size > 10 * 1024 * 1024) return null;
  const bytes = fs.readFileSync(file);
  const key = createHash('sha256').update(bytes).digest('hex');
  if (!measurements.has(key)) {
    // Unsupported or uncertain photos keep their original pixels. The normal
    // export still requires every image to be decodable by Chrome.
    measurements.set(key, decodeBounds(bytes).catch(() => null));
    if (measurements.size > 256) measurements.delete(measurements.keys().next().value);
  }
  return measurements.get(key);
}

function frame(start, end, extent, { targetFill, maxZoom }) {
  const span = end - start;
  const length = Math.min(extent, Math.ceil(Math.max(span * 100 / targetFill, span + 4, extent / maxZoom)));
  const from = Math.min(extent - length, Math.max(0, Math.floor((start + end - length) / 2)));
  return [from, extent - length - from];
}

export async function fitProductImages(skuDir, files, settings) {
  const fits = new Map();
  for (const name of files) {
    const { fullPath } = resolveAssetFile(skuDir, name);
    const box = await bounds(fullPath);
    if (!box) continue;
    const { x0, y0, x1, y1, width, height, transparent } = box;
    const [left, right] = frame(x0, x1, width, settings);
    const [top, bottom] = frame(y0, y1, height, settings);
    if (left + right + top + bottom === 0) continue;
    const percent = (n, total) => (n * 100 / total).toFixed(4) + '%';
    const inset = [percent(top, height), percent(right, width), percent(bottom, height), percent(left, width)].join(' ');
    const ratio = (width - left - right) / (height - top - bottom);
    fits.set(name, { inset, ratio: ratio.toFixed(5), transparent });
  }
  return fits;
}
