// Original illustrations for local kit tests only.
import { createCanvas } from '@napi-rs/canvas';

export function picture(category) {
  const c=createCanvas(640,600), g=c.getContext('2d');
  const box=(color,x,y,w,h,r=10)=>{
    g.fillStyle=color;g.beginPath();g.roundRect(x,y,w,h,r);g.fill();
  };
  const circle=(color,x,y,r)=>{
    g.fillStyle=color;g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill();
  };
  box('#ffffff',0,0,640,600,0);
  const ink='#202833',blue='#47576b', brass='#c79759';
  if (category==='speaker') {
    box(ink,157,35,326,530,22);
    for (const [y,r] of [[163,68],[388,135]]) {
      for (const [s,color] of [[1,blue],[.89,'#101820'],[.69,'#293646'],[.36,brass]]) circle(color,320,y,s*r);
    }
  } else if (category==='amp') {
    box(ink,33,200,574,200);
    box(blue,48,214,544,170);
    box(ink,120,274,175,52);
    for (const x of [442,535]) {
      circle(ink,x,300,38);circle(brass,x,300,30);box(ink,x-2,268,4,17);
    }
  } else if (category==='mic') {
    box(ink,278,160,84,412,40);
    box(blue,249,32,142,192,70);
    box(brass,245,118,150,12);
    circle(brass,320,294,16);
  } else {
    box(ink,270,375,100,116);
    box(blue,170,470,300,21);
    box(ink,24,110,592,320);
    box('#86b6c7',43,128,554,280,3);
    circle('#f1cf84',380,228,49);
    box('#558793',43,280,554,128,0);
  }
  return c.toBuffer('image/png');
}
