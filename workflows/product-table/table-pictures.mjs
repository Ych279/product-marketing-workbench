import fs from 'node:fs';
import { imageSize } from 'image-size';
import { readZipMember } from './file-zip.mjs';

export function fileStamp(file) {
  const stat = fs.lstatSync(file,{bigint:true});
  if (!stat.isFile()) throw new Error('请选择本机普通 Excel 文件。');
  return [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('/');
}

export function pictureBytes(source) {
  if (source.readOriginal) return source.readOriginal();
  if (!source.origin) return source.bytes;
  const {file,stamp} = source.origin;
  if (fileStamp(file) !== stamp) throw new Error('表格已变化，请重新导入后核对图片。');
  return readZipMember(file,source.member,source.entry,10 * 1024 ** 2);
}

// Bound concurrent decodes when an entire page of photos scrolls into view.
// Display copies are small. Exports always use the original selected bytes.
let queue = Promise.resolve();
export function previewPicture(source) {
  if (!source.origin && !source.readOriginal) return {image:source.bytes,mime:source.mimeType};
  const task = queue.then(async () => {
    const bytes = pictureBytes(source);
    const {type,width,height} = imageSize(bytes);
    if (!['jpg','png'].includes(type) || !width || !height || width*height>24_000_000 || Math.max(width,height)>16384) {
      throw new Error('仅支持预览 2400 万像素以内的 PNG 和 JPEG。');
    }
    if (Math.max(width,height)<=360) return {image:bytes,mime:type==='jpg'?'image/jpeg':'image/png'};
    const {loadImage,createCanvas} = await import('@napi-rs/canvas');
    const image = await loadImage(bytes);
    const scale = 360/Math.max(image.width,image.height);
    const canvas = createCanvas(Math.max(1,Math.round(image.width*scale)),Math.max(1,Math.round(image.height*scale)));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    return {image:await canvas.encode('png'),mime:'image/png'};
  });
  queue = task.then(()=>{},()=>{});
  return task;
}
