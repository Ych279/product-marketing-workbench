// Synthetic, in-memory photos only. Check both the view box and the actual
// pixels of the mask that Chromium composites over the original photograph.
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { kitPhotoInfo } from '../workflows/ecommerce-detail/kit-photo.mjs';
import { overviewPhoto } from '../workflows/ecommerce-detail/kit-display.mjs';

function photo(paint,{width=128,height=100,white=true,format='png',quality=95}={}) {
  const canvas=createCanvas(width,height), g=canvas.getContext('2d');
  if (white) {
    g.fillStyle='#fff';
    g.fillRect(0,0,width,height);
  }
  g.fillStyle='#171a20';
  paint(g);
  return canvas.toBuffer('image/'+format,quality);
}
const cabinet=g=>g.fillRect(20,50,90,20);
// Only detached views of matching products can be framed individually.
// Connected artwork, two identical items, a single device and opt-outs
// all keep their full silhouettes even in a crowded overview.
const overview={items:[{},{},{}],kitLayout:'scene'};
const speaker={kind:'speaker',photoMode:'group'};
function discs(label=true,bridge=false) {
  return photo(g=>{
    for (const x of [118,342]) {
      g.beginPath();g.arc(x,120,106,0,Math.PI*2);g.fill();
    }
    if(bridge) g.fillRect(201,120,55,2);
    if(label) {g.fillStyle='#f78122';g.fillRect(310,90,64,60);}
  },{width:460,height:240});
}
const views=await kitPhotoInfo(discs());
assert.ok(views.lead && views.lead.aspect===1 && views.lead.mask);
assert.equal(overviewPhoto(overview,speaker,views),views.lead);
for (const opts of [{kind:'other'},{photoTreatment:'original'},{photoMode:'single'}])
  assert.equal(overviewPhoto(overview,{...speaker,...opts},views),views);
for (const opts of [{items:[speaker]},{kitLayout:'white'}])
  assert.equal(overviewPhoto({...overview,...opts},speaker,views),views);
for (const bytes of [discs(false),discs(true,true)]) assert.equal((await kitPhotoInfo(bytes)).lead,undefined);
const panels=await kitPhotoInfo(photo(g=>{
  g.fillRect(12,10,600,80);g.fillRect(12,103,600,80);
  g.fillStyle='#3f6';g.fillRect(400,50,35,10);
},{width:624,height:193,white:false}));
assert.ok(panels.lead && panels.lead.aspect>7 && !panels.lead.mask);
assert.equal(overviewPhoto(overview,{role:'电源时序器'},panels),panels.lead);
assert.equal(overviewPhoto(overview,{role:'显示屏'},panels),panels);
const source=photo(g=>{
  cabinet(g);
  g.fillRect(21,9,1,42); // narrow microphone neck
  g.fillStyle='#fdfdfd';g.fillRect(23,47,60,3); // light casing
  g.fillStyle='#fff';g.fillRect(50,54,24,8); // closed white grille
  g.fillStyle='#404040';g.fillRect(59,56,4,3);
  g.fillStyle='#fff';g.fillRect(92,50,11,7); // open external gap
  g.fillStyle='#bbb';g.fillRect(30,73,80,2); // disconnected shadow
});
const original=Buffer.from(source);
const info=await kitPhotoInfo(source);
const originalInfo=await kitPhotoInfo(source,{measure:false});
assert.deepEqual([originalInfo.sourceWidth,originalInfo.sourceHeight],[128,100]);
assert.equal(originalInfo.isolated,false);
assert.equal(originalInfo.mask,undefined);
assert.deepEqual([info.sourceWidth,info.sourceHeight,info.subjectWidth,info.subjectHeight],[128,100,92,68]);
assert.equal(info.isolated,true);
assert.ok(info.coverage>0 && info.coverage<.5);
assert.deepEqual(source,original);
assert.deepEqual(await kitPhotoInfo(new Uint8Array(source)),info);
assert.match(info.mask,/^data:image\/png;base64,/);
const decoded=await loadImage(Buffer.from(info.mask.split(',')[1],'base64'));
const {width,height}=decoded;
assert.deepEqual([width,height],[92,68]);
assert.equal(width/height,info.aspect);
const ctx=createCanvas(width,height).getContext('2d');
ctx.drawImage(decoded,0,0);
const pixel=(x,y)=>[...ctx.getImageData(x-19,y-8,1,1).data];
for (const [x,y] of [[21,10],[24,48],[54,58],[59,58],[100,74]]) {
  assert.deepEqual(pixel(x,y),[255,255,255,255]);
}
for (const [x,y] of [[19,8],[25,30],[95,55],[90,72]]) assert.equal(pixel(x,y)[3],0);

const transparent=await kitPhotoInfo(photo(g=>{
  cabinet(g);
  g.fillStyle='rgba(0,0,0,.06)';g.fillRect(12,78,96,2);
},{white:false}));
assert.equal(transparent.isolated,true);
assert.equal(transparent.mask,undefined);
assert.equal(transparent.aspect,100/32);
assert.equal(transparent.coverage,(90*20+96*2)/(98*30));
assert.equal(transparent.inset,'49.000000% 13.281250% 19.000000% 8.593750%');
for (const format of ['jpeg','webp']) {
  const picture=photo(cabinet,{format});
  assert.equal((await kitPhotoInfo(picture)).isolated,true);
}

// White paper with a few tinted specks and a diffuse shadow extending all
// the way across the frame. The only hardware is a shallow rack unit.
function rack({shadow=false,wire=false,casing,format='png',quality}={}) {
  return photo(g=>{
    g.fillStyle='#f9fcfb';g.fillRect(0,0,7,2);
    g.fillStyle='#fbf9fa';g.fillRect(43,210,1,1);
    if (shadow) {
      const fade=g.createLinearGradient(0,115,0,157);
      fade.addColorStop(0,'white');fade.addColorStop(.5,'#ddd');fade.addColorStop(1,'white');
      g.fillStyle=fade;g.fillRect(0,115,360,42);
    }
    if (casing) {
      g.fillStyle=casing;g.fillRect(15,65,330,87);
    }
    g.fillStyle='#171a20';g.fillRect(25,88,310,42);
    if (wire) g.fillRect(44,35,1,54);
    g.fillStyle='#fff';g.fillRect(56,95,15,12);
  },{width:360,height:220,format,quality});
}
for (const options of [{},{shadow:true},{shadow:true,format:'jpeg',quality:80},
  {shadow:true,format:'jpeg',wire:true}]) {
  const image=rack(options), before=Buffer.from(image);
  const result=await kitPhotoInfo(image);
  assert.deepEqual(image,before);
  assert.equal(result.isolated,true);
  assert.ok(options.wire ? result.coverage<.5 : result.coverage>.8);
  assert.ok(options.wire ? result.aspect>2.9 : result.aspect>6);
  const mask=await loadImage(Buffer.from(result.mask.split(',')[1],'base64'));
  const [top,,,left]=result.inset.split(' ').map(parseFloat);
  const context=createCanvas(mask.width,mask.height).getContext('2d');
  context.drawImage(mask,0,0);
  const alpha=(x,y)=>context.getImageData(x-Math.round(left*360/100),y-Math.round(top*220/100),1,1).data[3];
  assert.equal(alpha(60,100),255); // enclosed white logo
  assert.equal(alpha(25,88),255);
  assert.equal(alpha(334,129),255);
  assert.equal(alpha(105,87),0);
  if (options.wire) {
    assert.equal(alpha(44,40),255);
    assert.equal(alpha(75,40),0);
  }
}
for (const casing of ['#fdfdfd','#f9fcff']) for (const format of ['jpeg','png']) {
  const result=await kitPhotoInfo(rack({casing,format}));
  assert.deepEqual(result,{aspect:360/220,rawAspect:360/220,sourceWidth:360,sourceHeight:220,isolated:false,pale:true});
}
// The casing can also be brighter than the paper or textured. Neither is
// safe to crop down to just the inset dark panel.
for (const textured of [true,false]) {
  const result=await kitPhotoInfo(photo(g=>{
    g.fillStyle=textured ? '#fff' : '#fafafa';g.fillRect(0,0,128,100);
    if (textured) {
      g.fillStyle='#fafafa';g.fillRect(0,0,1,1);
      for (let x=15;x<115;x++) {
        g.fillStyle=x%2 ? '#fafafa' : '#fdfdfd';g.fillRect(x,10,1,80);
      }
    } else {
      g.fillStyle='#fff';g.fillRect(15,10,100,80);
    }
    g.fillStyle='#171a20';cabinet(g);
  }));
  assert.deepEqual(result,{aspect:128/100,rawAspect:128/100,sourceWidth:128,sourceHeight:100,isolated:false,pale:true});
}
// A white cutout can acquire pale flecks and a broad grey halo when scaled.
// Read the resulting alpha, including the enclosed white dial and a shaded
// one-pixel antialiased edge next to a dark wire.
const charcoal=await kitPhotoInfo(photo(g=>{
  const fade=g.createLinearGradient(0,148,0,168);
  fade.addColorStop(0,'#ccc');fade.addColorStop(1,'white');
  g.fillStyle=fade;g.fillRect(20,148,360,20);
  g.fillStyle='#eee';g.fillRect(19,35,3,3);
  g.fillStyle='#777';g.fillRect(72,34,1,82);
  g.fillStyle='#171a20';g.fillRect(73,34,1,82);g.fillRect(45,90,310,65);
  g.fillStyle='#fff';g.fillRect(80,100,35,30);
  g.fillStyle='#999';g.fillRect(89,109,10,10);
},{width:400,height:260}));
const charcoalMask=await loadImage(Buffer.from(charcoal.mask.split(',')[1],'base64'));
assert.deepEqual([charcoalMask.width,charcoalMask.height],[312,123]);
const charcoalCtx=createCanvas(charcoalMask.width,charcoalMask.height).getContext('2d');
charcoalCtx.drawImage(charcoalMask,0,0);
const ink=(x,y)=>charcoalCtx.getImageData(x-44,y-33,1,1).data[3];
assert.equal(ink(73,56),255);
assert.ok(ink(72,56)>0 && ink(72,56)<180);
assert.equal(ink(85,105),255);
assert.equal(ink(90,111),255);
assert.equal(ink(150,155),0);
const rimmed=await kitPhotoInfo(photo(g=>{
  g.fillStyle='#fdfdfd';g.fillRect(45,85,310,80);
  g.fillStyle='#16191a';g.fillRect(45,95,310,70);
},{width:400,height:260}));
assert.equal(rimmed.aspect,312/82);
// A neutral reflection may touch the bottom. Keep it in full, including its
// last row. Coloured, dark or opaque hardware at a boundary is ambiguous.
const contact=await kitPhotoInfo(photo(g=>{
  g.fillStyle='#fcfbf9';g.fillRect(0,0,128,100);
  g.fillStyle='#171a20';cabinet(g);
  const reflection=g.createLinearGradient(0,70,0,100);
  reflection.addColorStop(0,'#777');reflection.addColorStop(1,'#bbb');
  g.fillStyle=reflection;g.fillRect(23,70,84,30);
}));
assert.equal(contact.isolated,true);
assert.equal(contact.inset,'49.000000% 13.281250% 0.000000% 14.843750%');
const reflected=await loadImage(Buffer.from(contact.mask.split(',')[1],'base64'));
const reflectionCtx=createCanvas(reflected.width,reflected.height).getContext('2d');
reflectionCtx.drawImage(reflected,0,0);
assert.equal(reflectionCtx.getImageData(16,reflected.height-1,1,1).data[3],255);
// In a larger, dark photograph a reflection can seal white floor inside the
// feet. The internal white label stays solid and the floor becomes clear.
const feet=await kitPhotoInfo(photo(g=>{
  g.fillRect(20,20,440,150);
  for (const x of [45,401]) g.fillRect(x,170,20,23);
  g.fillStyle='#fff';g.fillRect(48,130,37,20);
  const gradient=g.createLinearGradient(0,188,0,200);
  gradient.addColorStop(0,'#404040');gradient.addColorStop(1,'#bdbdbd');
  g.fillStyle=gradient;g.fillRect(30,188,410,12);
},{width:480,height:200}));
const footMask=await loadImage(Buffer.from(feet.mask.split(',')[1],'base64'));
const footCtx=createCanvas(footMask.width,footMask.height).getContext('2d');
footCtx.drawImage(footMask,0,0);
const footInk=(x,y)=>footCtx.getImageData(x-19,y-19,1,1).data[3];
assert.equal(footInk(59,139),255);
assert.equal(footInk(59,180),255);
assert.equal(footInk(150,180),0);
for (const hardEdge of [photo(g=>g.fillRect(0,25,60,50)),photo(g=>g.fillRect(25,50,60,50)),photo(g=>{
  g.fillStyle='#bed9ef';g.fillRect(0,0,128,100);g.fillStyle='#111';cabinet(g);
})]) {
  assert.deepEqual(await kitPhotoInfo(hardEdge),{aspect:128/100,rawAspect:128/100,sourceWidth:128,sourceHeight:100,isolated:false});
}
const large=await kitPhotoInfo(photo(g=>g.fillRect(85,234,1600,147),{width:1711,height:687}));
assert.equal(large.isolated,true);
const [top,right,bottom,left]=large.inset.split(' ').map(v=>parseFloat(v)/100);
const ratio=1711*(1-right-left)/(687*(1-top-bottom));
assert.ok(Math.abs(ratio-large.aspect)<.00001);
assert.ok(large.mask.length<132000);
const tooBig=Buffer.from(source);
tooBig.writeUInt32BE(40000,16);
for (const bad of [
  null, 'http://example.invalid/photo.png', Buffer.from('not a photo'), Buffer.alloc(11*1024*1024),
  Buffer.from('<svg width="120" height="100"></svg>'), tooBig,
  Buffer.concat([source,Buffer.from('acTL')]),
  photo(()=>{}), photo(g=>{g.fillStyle='#eee';cabinet(g);}),
  photo(g=>g.fillRect(0,40,100,8)), photo(g=>g.fillRect(2,30,88,70),{white:false}),
  photo(g=>{cabinet(g);g.clearRect(50,59,9,2);}),
  photo(g=>{cabinet(g);g.fillStyle='#e1e1e1';g.fillRect(0,0,128,2);}),
  photo(g=>{cabinet(g);g.fillStyle='#ddd';g.fillRect(0,74,128,6);}), // abrupt side band
  photo(g=>{cabinet(g);g.fillStyle='#fdfdfd';g.fillRect(0,0,1,1);g.fillRect(23,47,60,3);}),
  photo(g=>{
    g.fillStyle='#fdfdfd';g.fillRect(0,0,1,1);g.fillRect(20,10,90,80);
    g.fillStyle='#111';g.fillRect(30,42,70,15);
  }),
]) {
  const result=await kitPhotoInfo(bad);
  assert.equal(result.isolated,false);
  assert.ok(result.aspect>0 && Number.isFinite(result.aspect));
  assert.equal(result.mask,undefined);
  assert.equal(result.inset,undefined);
  assert.equal(result.coverage,undefined);
}
console.log('✓ 套装原图边界与临时遮罩通过，验证压缩噪点、贯通投影、细杆、浅色外壳、封闭白色、覆盖率与原件保护。');
