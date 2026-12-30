// Synthetic, in-memory photos only. Check both the view box and the actual
// pixels of the mask that Chromium composites over the original photograph.
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { kitPhotoInfo } from '../workflows/ecommerce-detail/kit-photo.mjs';

function photo(paint,{width=128,height=100,white=true,format='png'}={}) {
  const canvas=createCanvas(width,height), g=canvas.getContext('2d');
  if (white) {
    g.fillStyle='#fff';
    g.fillRect(0,0,width,height);
  }
  g.fillStyle='#171a20';
  paint(g);
  return canvas.toBuffer('image/'+format,95);
}
const cabinet=g=>g.fillRect(20,50,90,20);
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
assert.equal(info.isolated,true);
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
assert.equal(transparent.inset,'49.000000% 13.281250% 19.000000% 8.593750%');
for (const format of ['jpeg','webp']) {
  const picture=photo(cabinet,{format});
  assert.equal((await kitPhotoInfo(picture)).isolated,true);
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
}
console.log('✓ 套装原图边界与临时遮罩通过，保留细杆、浅色外壳、封闭白色、阴影和原文件，异常图片回退。');
