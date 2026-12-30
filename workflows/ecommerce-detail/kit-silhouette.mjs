// The local editor and export renderer share the same silhouette policy.
// The caller supplies a decoded image and a canvas factory; no paths or URLs.
const maxSide = 1536;

// A pale rim is useful for choosing a matching surface even when the picture
// cannot be isolated. Only accept a darker band as a studio shadow if it
// fades gradually at both sides. A broad neutral reflection touching the
// bottom requires three especially clean edges.
function whiteRim(pixels,w,h) {
  const rows=new Uint8Array(h), peaks=new Uint8Array(h);
  let white=0, clean=true, smooth=true, bottom=0, previousLeft=255, previousRight=255;
  function sample(x,y) {
    const i=(y*w+x)*4, r=pixels[i], g=pixels[i+1], b=pixels[i+2];
    const low=Math.min(r,g,b);
    const high=Math.max(r,g,b);
    if (low<(y===h-1 ? 160 : 210) || high-low>14) return 0;
    peaks[y]=Math.max(peaks[y],high);
    if (low<255) clean=false;
    if (y<h-1 && low>=248) white++;
    return low;
  }
  for (let y=0;y<h;y++) {
    const left=sample(0,y), right=sample(w-1,y);
    if (!left || !right) return;
    rows[y]=Math.min(left,right);
    if (y===0 || y===h-1) {
      if (rows[y]<241) smooth=false;
      for (let x=1;x<w-1;x++) {
        const value=sample(x,y);
        if (!value) return;
        if (value<241) {
          if (y===0) smooth=false;
          else bottom++;
        }
      }
    }
    if (Math.min(rows[y],previousLeft,previousRight)<241 &&
        Math.max(Math.abs(left-right),Math.abs(left-previousLeft),Math.abs(right-previousRight))>14) smooth=false;
    previousLeft=left;
    previousRight=right;
  }
  if (clean) return {exact:true};
  const share=white/(w+2*h-4);
  if (share<.65) return;
  if (!smooth || (bottom && bottom<w*.25) || share<(bottom ? .98 : .8)) return {};
  return {rows,peaks,contact:bottom>0};
}

// Only flood from the exterior. A white label, grille or dial surrounded by
// the product remains opaque. Four-way connectivity protects diagonal wires.
function clearExterior(pixels,w,h,rows,dark=false) {
  const queue = new Uint32Array(w*h);
  let head=0, tail=0;
  function enter(i) {
    const p=i*4;
    if (!pixels[p+3]) return;
    const r=pixels[p], g=pixels[p+1], b=pixels[p+2], low=Math.min(r,g,b);
    if (dark) {
      if (low<174 || Math.max(r,g,b)-low>25) return;
    } else if (rows ? low<Math.min(241,rows[Math.floor(i/w)]-8) || Math.max(r,g,b)-low>14 : low!==255) return;
    pixels[p+3]=0; // visited flag on the local analysis sample
    queue[tail++]=i;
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

function silhouette(pixels,w,h,transparent,{rows,peaks,contact}={}) {
  let left=w, top=h, right=0, bottom=0, strong=0, area=0, dark=0;
  // Nearby discoloured pixels can be JPEG noise. A continuous lighter case
  // around a dark panel must never be mistaken for that noise. Reject the
  // tolerant mask when it erases a sustained flat shade different from both
  // sides, or a large area of textured material. A feathered shadow changes
  // shade from row to row.
  let run=0, band=0, lastBand=-2, lastShade=0, previous=0, different=0;
  const limit=Math.max(6,Math.ceil(w*.04));
  for (let y=0,p=0;y<h;y++) for (let x=0;x<w;x++,p+=4) {
    if (!x) run=0;
    if (!pixels[p+3]) {
      if (rows) {
        const value=Math.round((pixels[p]+pixels[p+1]+pixels[p+2])/3);
        if (value<=rows[y]-2 || (peaks && value>=peaks[y]+2)) {
          if (++different>w*h*.12) return;
          run=previous===value ? run+1 : 1;
        } else run=0;
        previous=value;
        if (run>=limit && lastBand!==y) {
          band=lastBand===y-1 && value===lastShade ? band+1 : 1;
          if (band>=Math.max(2,h*.025)) return;
          lastShade=value;
          lastBand=y;
        }
      }
      continue;
    }
    run=0;
    if (!x || !y || x===w-1 || (y===h-1 && !contact)) return;
    area++;
    if (Math.max(pixels[p],pixels[p+1],pixels[p+2])<151) dark++;
    if (transparent ? pixels[p+3]>=64 : Math.min(pixels[p],pixels[p+1],pixels[p+2])<=207) strong++;
    left=Math.min(left,x);
    top=Math.min(top,y);
    right=Math.max(right,x+1);
    bottom=Math.max(bottom,y+1);
  }
  if (strong<w*h*.001 || strong<area*.03 || Math.min(right-left,bottom-top)<5) return;
  // Leave a one-pixel guard around the complete union, including shadows.
  const coverage=area/((right-left)*(bottom-top));
  return {left:left-1,top:top-1,width:right-left+2,height:Math.min(bottom+1,h)-top+1,coverage,dark,area};
}

// A neutral reflection can connect the feet and trap a strip of white floor
// between them. Only consider the area *below* a long dark-to-light step
// when a wide dark object has a reflection reaching the bottom of the image.
function reflectionStart(pixels,w,h,box) {
  if (box.width<2*box.height || box.coverage<.65) return h;
  for (let y=h-3;y>box.top+box.height*.67;y--) {
    let step=0;
    for (let x=box.left;x<box.left+box.width;x++) {
      const i=(y*w+x)*4;
      if (pixels[i-4*w+1]<112 && pixels[i+8*w+1]>175) step++;
    }
    if (step>box.width*.45) return y+1;
  }
  return h;
}

// A second pass is reserved for dark hardware. Follow only neutral pixels
// connected to the white outside, fading the last antialiased pixel rather
// than eroding thin wires. Reject broad losses or a flat pale casing.
function darkMatte(pixels,w,h,box,rim) {
  if (box.dark<box.area*.68 || box.dark<w*h*.01 || Math.min(w,h)<160) return;
  const matte=pixels.slice();
  for (let p=3;p<matte.length;p+=4) matte[p]=255;
  clearExterior(matte,w,h,null,true);
  const floor=rim.contact ? reflectionStart(pixels,w,h,box) : h;
  for (let y=box.top;y<box.top+box.height;y++) for (let x=box.left;x<box.left+box.width;x++) {
    const p=(y*w+x)*4;
    if (!matte[p+3] || !pixels[p+3]) {
      matte[p+3]=0;
      continue;
    }
    const low=Math.min(pixels[p],pixels[p+1],pixels[p+2]);
    if (low<85 || Math.max(pixels[p],pixels[p+1],pixels[p+2])-low>25) continue;
    const a=p+3;
    if (y>=floor || !matte[a-4] || !matte[a+4] || !matte[a-4*w] || (y+1<h && !matte[a+4*w])) {
      matte[p+3]=Math.round(255*Math.max(0,(174-low)/89)**2);
    }
  }
  const rows=rim.rows || new Uint8Array(h).fill(255);
  const shape=silhouette(matte,w,h,false,{...rim,rows});
  if (shape && shape.area>box.area*.78 && shape.dark>box.dark*.94 &&
      shape.width>=box.width*.7 && shape.height>=box.height*.7) return {matte,shape};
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

// Some catalogue photos show two views on the same canvas. Look for a
// *completely clear* central gutter, with two similarly sized solid shapes.
// Retain both the whole picture and a separate, reversible view box. Only
// the overview of matching audio equipment can use the second view box.
function pairedView(pixels,w,box) {
  const {left,top,width,height,coverage}=box, aspect=width/height;
  const discs=aspect>=1.85 && aspect<=2.2 && coverage>.65 && coverage<.84;
  const panels=aspect>=2.6 && aspect<=5 && coverage>.67;
  if ((!discs && !panels) || height<96) return;
  const length=discs?width:height, span=discs?height:width;
  const profile=new Uint16Array(length), colour=[0,0], area=[0,0];
  for (let y=0;y<height;y++) {
    let p=((top+y)*w+left)*4;
    for (let x=0;x<width;x++,p+=4) {
      if (!pixels[p+3]) continue;
      const t=discs?x:y, half=Number(t>=length/2);
      profile[t]++;
      area[half]++;
      const r=pixels[p],g=pixels[p+1],b=pixels[p+2];
      if (Math.max(r,g,b)-Math.min(r,g,b)>64) colour[half]++;
    }
  }
  let start=1;
  while (start<length && profile[start]) start++;
  let end=start;
  while (end<length && !profile[end]) end++;
  if (start<length*.39 || end>length*.61 || end-start<3 ||
      Math.abs(start+end-length)>length*.07 || profile.subarray(end,length-1).includes(0)) return;
  const first=area[0]/(start*span), second=area[1]/((length-end)*span);
  if (Math.abs(first-second)>.12 || Math.min(first,second)<.68) return;
  if (discs) {
    // Two round drivers, one dark face and one labelled rear magnet.
    if (colour[0]>area[0]*.01 || colour[1]<area[1]*.03) return;
    for (const offset of [1,end]) {
      if (profile[offset+Math.floor(length*.24)]<height*.85 ||
          profile[offset+Math.floor(length*.02)]>height*.56) return;
    }
  } else {
    // A broad control panel above the plain rear connector bank.
    if (first<.8 || second<.8 || colour[0]<area[0]*.002 || colour[1]>colour[0]*.2) return;
  }
  return {...box,width:discs?start+1:width,height:discs?height:start+1,coverage:first};
}

// A shallow bevel or visible lid can sit behind the next device. Stop
// before the first full-width row of the face, and never cross a hole.
function lidFraction(pixels,w,{left,top,width,height}) {
  for (let y=1;y<height*.34;y++) {
    let ink=0;
    for (let x=0,p=((top+y)*w+left)*4+3;x<width;x++,p+=4) if (pixels[p]>63) ink++;
    if (ink>=width*.965) return Math.min(.19,(y-1)/height)*.8;
    if (ink===0 && y>2) break;
  }
  return 0;
}

export function measureKitPhoto(image,width,height,createCanvas) {
  const sample=kitSampleSize(width,height);
  const rawAspect=width/height;
  if (!Number.isFinite(rawAspect) || rawAspect<=0) return {aspect:1,isolated:false};
  const dimensions={sourceWidth:width,sourceHeight:height,rawAspect};
  const fallback={...dimensions,aspect:rawAspect,isolated:false};
  if (!sample) return fallback;
  const {w,h}=sample;
  try {
    const ctx=createCanvas(w,h).getContext('2d');
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(image,0,0,w,h);
    let pixels=ctx.getImageData(0,0,w,h).data;
    const transparent=pixels[3]===0;
    let rim;
    if (!transparent) {
      for (let p=3;p<pixels.length;p+=4) if (pixels[p]!==255) return fallback;
      rim=whiteRim(pixels,w,h);
      if (!rim) return fallback;
      fallback.pale=true;
      if (!rim.exact && !rim.rows) return fallback;
      clearExterior(pixels,w,h,rim.rows);
    }
    let box=silhouette(pixels,w,h,transparent,rim);
    if (!box) return fallback;
    if (!transparent) {
      const refined=darkMatte(pixels,w,h,box,rim);
      if (refined) {
        pixels=refined.matte;
        box=refined.shape;
      }
    }
    // Rounding a downsampled side can skew the aspect by a fraction of a
    // pixel. Expand the shorter dimension so the view and mask align exactly.
    const step=Math.max(width/w,height/h);
    function margins(from,length,extent,samples) {
      const extra=extent-step*length;
      if (extra<0) return [];
      const before=Math.max(0,Math.min(extra,(from+length/2)*extent/samples-step*length/2));
      return [before,extra-before].map(n=>(n*100/extent).toFixed(6)+'%');
    }
    function view(bounds) {
      const [left,right]=margins(bounds.left,bounds.width,width,w);
      const [top,bottom]=margins(bounds.top,bounds.height,height,h);
      if (!left || !top) return;
      const result={...dimensions,aspect:bounds.width/bounds.height,isolated:true,coverage:bounds.coverage,
        subjectWidth:Math.round(step*bounds.width),subjectHeight:Math.round(step*bounds.height),
        inset:[top,right,bottom,left].join(' ')};
      if (result.aspect>=2.35 && result.coverage>.78) result.lid=lidFraction(pixels,w,bounds);
      if (!transparent) {
        result.mask=maskUrl(createCanvas,pixels,w,bounds);
        if (!result.mask) return;
      }
      return result;
    }
    const result=view(box);
    if (!result) return fallback;
    const first=pairedView(pixels,w,box);
    const lead=first && view(first);
    if (lead) result.lead=lead;
    return result;
  } catch {
    // Unsupported, malformed or uncertain images use the ordinary whole photo.
    return fallback;
  }
}
