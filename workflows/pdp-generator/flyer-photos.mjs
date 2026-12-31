// Shared by local preview, batch, CLI and MCP. The only externally supplied
// pixels allowed here come from the one-time, locally approved repair map.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { kitPhotoInfo } from '../ecommerce-detail/kit-photo.mjs';
import { portableImageFile } from './portable-html.mjs';

export function normalizeFlyerPhotoProcessing(value = 'off', imageFit = 'auto', external = true) {
  const allowed = external ? ['off','local','faithful','repair'] : ['off','local'];
  if (!allowed.includes(value)) {
    throw Object.assign(new Error('请选择有效的彩页产品图处理方式。AI 处理须在外部 AI 模式使用。'), {status:400});
  }
  if (value !== 'off' && imageFit !== 'auto') {
    throw Object.assign(new Error('彩页智能处理需要将产品图大小设为智能贴合。'), {status:400});
  }
  return value;
}

// A browser can request multiple template thumbnails in parallel. Share
// in-flight work only, not completed image data or a user's approval.
const pending = new Map();
async function measure(bytes) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (!pending.has(digest)) pending.set(digest,kitPhotoInfo(bytes).finally(()=>pending.delete(digest)));
  return pending.get(digest);
}

export async function prepareFlyerPhotos(skuDir,files,mode,review,imageFit) {
  const photos = new Map();
  if (!mode || mode === 'off') return photos;
  if (mode !== 'local' && !(review instanceof Map)) {
    throw new Error('请先在外部 AI 中核对本次彩页图片，或切换到本机保真去底。');
  }
  if (review && [...review.keys()].some(name=>!files.has(name))) {
    throw new Error('彩页画面已变化，请重新核对照片。');
  }
  for (const name of files) {
    const entry = review?.get(name);
    if (mode !== 'local' && !entry) continue;
    const {fullPath,size} = portableImageFile(skuDir,name);
    let bytes;
    if (entry) {
      if (size > 16*1024*1024 || createHash('sha256').update(fs.readFileSync(fullPath)).digest('hex') !== entry.digest) {
        throw new Error('产品原图已变化，请重新授权核对。');
      }
      bytes = entry.bytes;
    } else if (size <= 10*1024*1024 && /\.(?:png|jpe?g|webp)$/i.test(name)) {
      bytes = fs.readFileSync(fullPath);
    }
    const info = bytes && entry?.treatment !== 'original' ? await measure(bytes) : null;
    const photo = {repaired:!!entry?.repaired};
    if (entry) photo.reviewedBytes = bytes;
    if (info?.isolated) {
      // Preserve the entire group, never use an automatically picked lead view.
      const scale = Math.min(imageFit.targetFill / 100,imageFit.maxZoom * info.subjectWidth / info.sourceWidth,
        imageFit.maxZoom * info.subjectHeight / info.sourceHeight);
      photo.fit = {inset:info.inset, ratio:info.aspect.toFixed(5), transparent:true, mask:info.mask,scale};
    }
    if (photo.fit || entry) photos.set(name,photo);
  }
  return photos;
}
