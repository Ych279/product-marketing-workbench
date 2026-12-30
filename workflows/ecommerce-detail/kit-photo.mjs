// A kit photograph stays the source of every visible pixel. Only a small
// silhouette, view box and layout hints are returned, never a new photo.
// An uncertain pale rim can inform the surface colour, never authorise a crop.
import { imageSize } from 'image-size';
import { kitSampleSize, measureKitPhoto } from './kit-silhouette.mjs';

export async function kitPhotoInfo(bytes,{measure=true}={}) {
  const fallback={aspect:1,isolated:false};
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length>10*1024*1024) return fallback;
  try {
    const input=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const {type,width,height,orientation}=imageSize(input);
    if (width && height) {
      fallback.sourceWidth=orientation>=5 ? height : width;
      fallback.sourceHeight=orientation>=5 ? width : height;
      fallback.rawAspect=fallback.aspect=fallback.sourceWidth/fallback.sourceHeight;
    }
    if (!measure || !['png','jpg','webp'].includes(type) || !kitSampleSize(width,height) ||
        type==='png' && input.includes('acTL') ||
        type==='webp' && (input.includes('ANIM') || input.includes('ANMF'))) return fallback;
    if (orientation && orientation!==1) return fallback;
    const {createCanvas,loadImage}=await import('@napi-rs/canvas');
    const image=await loadImage(input);
    if (image.width!==width || image.height!==height) return fallback;
    return measureKitPhoto(image,width,height,createCanvas);
  } catch {
    return fallback;
  }
}
