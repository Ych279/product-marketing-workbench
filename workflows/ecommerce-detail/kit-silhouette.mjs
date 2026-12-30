// The local editor and export renderer share the same silhouette policy.
// The caller supplies a decoded image and a canvas factory; no paths or URLs.
const maxSide = 1536;

// Only flood from the exterior. A white label, grille or dial surrounded by
// the product remains opaque. Four-way connectivity protects diagonal wires.
function clearExterior(pixels,w,h) {
  const queue = new Uint32Array(w*h);
  let head=0, tail=0;
  function enter(i) {
    const p=i*4;
    if (pixels[p+3] && Math.min(pixels[p],pixels[p+1],pixels[p+2])===255) {
      pixels[p+3]=0; // visited flag on the local analysis sample
      queue[tail++]=i;
    }
  }
  enter(0);
  while (head<tail) {
    const i=queue[head++], x=i%w;
    if (x>0) enter(i-1);
    if (x<w-1) enter(i+1);
    if (i>=w) enter(i-w);
    if (i<w*(h-1)) enter(i+w);
  }
}

function silhouette(pixels,w,h,transparent) {
  // Require the *whole* rim to agree. Do not strip mixed alpha/white mattes,
  // backgrounds touching the hardware, off-white walls or full-bleed photos.
  for (let y=0,p=0;y<h;y++) for (let x=0;x<w;x++,p+=4) {
    if (!transparent && pixels[p+3]!==255) return;
    if (x && y && x<w-1 && y<h-1) continue;
    if (transparent && pixels[p+3]!==0) return;
    if (!transparent && Math.min(pixels[p],pixels[p+1],pixels[p+2])!==255) return;
  }
  // A pristine white border justifies removing only exact white. Never use a
  // blanket tolerance that would erase a nearly white case around dark knobs.
  if (!transparent) clearExterior(pixels,w,h);
  let left=w, top=h, right=0, bottom=0, strong=0, area=0;
  for (let y=0,p=0;y<h;y++) for (let x=0;x<w;x++,p+=4) {
    if (!pixels[p+3]) continue;
    area++;
    if (transparent ? pixels[p+3]>=64 : Math.min(pixels[p],pixels[p+1],pixels[p+2])<=207) strong++;
    left=Math.min(left,x);
    top=Math.min(top,y);
    right=Math.max(right,x+1);
    bottom=Math.max(bottom,y+1);
  }
  if (strong<w*h*.001 || strong<area*.03 || Math.min(right-left,bottom-top)<5) return;
  // Leave a one-pixel guard around the complete union, including shadows.
  return {left:left-1,top:top-1,width:right-left+2,height:bottom-top+2};
}

function maskUrl(createCanvas,pixels,w,box) {
  const {left,top,width,height}=box;
  const canvas=createCanvas(width,height), context=canvas.getContext('2d');
  const matte=context.createImageData(width,height);
  matte.data.fill(255);
  for (let y=0,p=3;y<height;y++) {
    let src=((top+y)*w+left)*4+3;
    for (let x=0;x<width;x++,p+=4,src+=4) matte.data[p]=pixels[src];
  }
  context.putImageData(matte,0,0);
  const png=canvas.toDataURL('image/png');
  if (png.startsWith('data:image/png;base64,') && png.length<=22+128*1024) return png;
}

export function kitSampleSize(width,height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || Math.min(width,height)<=0 ||
      width*height>16777216 || Math.max(width,height)>8192) return;
  const scale=Math.min(1,maxSide/Math.max(width,height));
  const w=Math.round(width*scale), h=Math.round(height*scale);
  if (Math.min(w,h)>=24) return {w,h};
}

export function measureKitPhoto(image,width,height,createCanvas) {
  const sample=kitSampleSize(width,height);
  if (!sample) return {aspect:1,isolated:false};
  const fallback={aspect:width/height,isolated:false};
  const {w,h}=sample;
  try {
    const ctx=createCanvas(w,h).getContext('2d');
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(image,0,0,w,h);
    const pixels=ctx.getImageData(0,0,w,h).data;
    const transparent=pixels[3]===0;
    const box=silhouette(pixels,w,h,transparent);
    if (!box) return fallback;
    // Rounding a downsampled side can skew the aspect by a fraction of a
    // pixel. Expand the shorter dimension so the view and mask align exactly.
    const step=Math.max(width/w,height/h);
    function margins(from,length,extent,samples) {
      const extra=extent-step*length;
      if (extra<0) return [];
      const before=Math.max(0,Math.min(extra,(from+length/2)*extent/samples-step*length/2));
      return [before,extra-before].map(n=>(n*100/extent).toFixed(6)+'%');
    }
    const [left,right]=margins(box.left,box.width,width,w);
    const [top,bottom]=margins(box.top,box.height,height,h);
    if (!left || !top) return fallback;
    const result={aspect:box.width/box.height,isolated:true,inset:[top,right,bottom,left].join(' ')};
    if (!transparent) {
      result.mask=maskUrl(createCanvas,pixels,w,box);
      if (!result.mask) return fallback;
    }
    return result;
  } catch {
    // Unsupported, malformed or uncertain images use the ordinary whole photo.
    return fallback;
  }
}
