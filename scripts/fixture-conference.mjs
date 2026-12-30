// Original, synthetic product photos for local composition tests. All shading
// is inside the silhouettes so the same fixture works on white or alpha.
import { createCanvas, Path2D } from '@napi-rs/canvas';

const racks = {host:214, processor:160, amp:248, power:160};
const steel = ['#121519','#62676e','#282c32','#090b10','#3f4247'];
const silver = ['#737a81','#f6f8f9','#b6bcc1','#73797e','#dddfe0'];

export function conferencePhoto(kind,{white=false}={}) {
  const rack = Object.hasOwn(racks,kind);
  if (!rack && !['chair','delegate','speaker'].includes(kind)) throw new RangeError('Unknown conference fixture');
  const [width,height] = rack ? [1360,racks[kind]] : kind==='speaker' ? [720,720] : [620,880];
  const canvas = createCanvas(width,height);
  const g = canvas.getContext('2d');
  if (white) { g.fillStyle='#fff'; g.fillRect(0,0,width,height); }

  function shade(gradient,colors) {
    colors.forEach((c,i)=>gradient.addColorStop(i/(colors.length-1),c));
    return gradient;
  }
  const across=(x,w,colors=steel)=>shade(g.createLinearGradient(x,0,x+w,0),colors);
  const down=(y,h,colors=steel)=>shade(g.createLinearGradient(0,y,0,y+h),colors);
  const radial=(x,y,r,colors)=>shade(g.createRadialGradient(x,y,0,x,y,r),colors);
  function box(x,y,w,h,r,color) {
    g.fillStyle=color; g.beginPath(); g.roundRect(x,y,w,h,r); g.fill();
  }
  function oval(x,y,rx,ry,color) {
    g.fillStyle=color; g.beginPath(); g.ellipse(x,y,rx,ry,0,0,Math.PI*2); g.fill();
  }
  const disc=(x,y,r,color)=>oval(x,y,r,r,color);
  function line(path,w,color) {
    g.strokeStyle=color; g.lineWidth=w; g.stroke(path);
  }
  function screw(x,y) {
    disc(x,y+1,7,'#777c81'); disc(x,y,7,'#0b0c0f');
    disc(x,y,5,down(y-5,10)); box(x-1,y-3,2,6,1,'#08090b'); box(x-3,y-1,6,2,1,'#08090b');
  }
  function light(x,y,c,r=4) {
    disc(x,y,r+2,'#0d1116');
    disc(x,y,r*3,radial(x,y,r*3,[c,c+'44',c+'00']));
    disc(x,y,r,c); disc(x-r*.25,y-r*.25,r*.46,'#fff9');
  }
  function dial(x,y,r,angle=0) {
    g.save(); g.translate(x,y);
    for (let i=-10;i<=10;i++) {
      g.save(); g.rotate(i*.25);
      box(-1,-r-10,2,i%5===0?6:3,1,'#adb3ba');
      g.restore();
    }
    disc(0,4,r+3,'#060709');
    disc(0,0,r,down(-r,r*2,silver));
    disc(0,0,r-2,across(-r,r*2));
    disc(0,0,r-6,down(-r,r*2,['#51555a','#32363c','#15171c']));
    for(let i=7;i<r-6;i+=2) {
      g.strokeStyle='#0002'; g.lineWidth=.7;
      g.beginPath(); g.arc(0,0,i,0,2*Math.PI); g.stroke();
    }
    g.rotate(angle); box(-2,-r+3,4,r*.4,1,'#f5f4ed'); g.restore();
  }
  function panel(x,y,w,h) {
    box(x,y+2,w,h,6,'#70747a'); box(x,y,w,h,6,'#050609');
    box(x+6,y+6,w-12,h-12,3,down(y,h,['#20262e','#061015','#11191d']));
    for (let i=0;i<22;i++) {
      const level = .24+.53*(1+Math.cos(i*1.6)*Math.cos(i*.24))*.5;
      const col=(w-36)/22;
      for (let k=0;k<9;k++) {
        const step=(h-30)/9;
        box(x+18+i*col,y+h-14-step*(k+1),col-3,step*.72,.4,k/9>level?'#162b30':k>5?'#f2b754':'#5cd8e6');
      }
    }
  }
  function switchKey(x,y,w,h) {
    box(x,y+2,w,h,4,'#747577'); box(x,y,w,h,4,'#07080a');
    box(x+4,y+4,w-8,h-9,3,down(y,h,['#4b5056','#23262b','#16191e']));
    box(x+w*.34,y+h*.3,w*.32,3,1,'#d6d8d9');
  }
  function drawRack() {
    const h=height-20, mid=height/2, pale=kind==='processor';
    const front=pale ? ['#939aa1','#e6e8e9','#b3b8bb','#d3d8da','#9a9ea3'] :
      ['#15181b','#34383e','#22262c','#171a1e','#24272c','#111418'];
    box(12,9,1336,h+2,7,'#0c0e12');
    box(14,11,1332,h-3,6,across(14,1332,front));
    box(16,10,1328,3,1,across(16,1328,silver));
    box(16,height-16,1328,3,1,'#090b0eaa');
    for(let y=15;y<height-16;y+=3) box(17,y,1326,1,0,'#ffffff09');
    for (const x of [42,1318]) {
      for (const y of [31,height-31]) {
        box(x-15,y-8,30,18,9,'#85898e'); box(x-14,y-8,28,16,8,'#07080a');
      }
      const handle=x===42?90:1270;
      box(handle-23,16,46,h-12,5,'#090b0d');
      box(handle-17,20,34,h-20,5,down(20,h-20));
      box(handle-11,28,22,h-36,7,across(handle-11,22));
      screw(handle,31); screw(handle,height-31);
    }
    if(kind==='amp') {
      for (const start of [134,887]) {
        box(start,28,339,h-38,6,'#040609');
        for(let i=0;i<21;i++) box(start+6+i*16,30,8,h-43,2,across(start+6+i*16,8));
        for (const y of [86,161]) box(start,y,339,5,0,'#14161a');
      }
      dial(569,mid,51,-.6); dial(790,mid,51,.5);
      for(const x of [652,708]) for(let i=0;i<8;i++) light(x,mid+53-i*15,i===7?'#fb7045':i>4?'#56605d':'#53df9d');
      switchKey(658,190,44,26);
    } else if(kind==='host') {
      for(let i=0;i<14;i++) box(148+i*13,49,7,116,3,'#0b0f13');
      switchKey(371,77,53,60); light(398,60,'#72daf4');
      panel(494,49,343,116);
      for(let j=0;j<2;j++) for(let i=0;i<3;i++) switchKey(879+i*52,67+j*45,43,34);
      dial(1130,mid,55,.7);
    } else if(kind==='processor') {
      for(let i=0;i<8;i++) {
        const x=157+34*i;
        for(let j=0;j<6;j++) light(x,mid+34-j*14,j>2+i%3?'#4d575c':'#48dd9e');
      }
      panel(468,35,309,90);
      for(let i=0;i<4;i++) switchKey(801+i*46,63,37,34);
      dial(1050,mid,35,-.8); dial(1165,mid,35,.43);
    } else {
      switchKey(147,44,64,73); light(179,59,'#ed7831');
      box(260,39,828,82,7,'#0e1115'); box(263,42,822,75,6,down(42,75,['#151920','#2b2e32']));
      for(let i=0;i<8;i++) {
        const x=321+i*101;
        switchKey(x-28,72,56,33); light(x,57,'#82d885',5);
      }
      disc(1165,mid,37,'#090c11'); disc(1165,mid,33,across(1132,66));
      disc(1165,mid,25,'#0c1117'); light(1165,mid,'#f2aa49',7);
    }
  }
  function drawMic() {
    const chair=kind==='chair';
    // Perspective base with a brushed inset, rear socket and push switches.
    const base=new Path2D('M150 789 Q152 778 164 769 L300 674 Q308 668 322 668 L562 668 Q574 668 576 681 L600 787 Q602 805 581 806 L167 806 Q147 806 150 789Z');
    for (let i=47;i>=0;i--) {
      g.save(); g.translate(0,i);
      g.fillStyle=i===0?across(150,450,['#53575d','#2d3137','#14171d','#262a30']):
        i>39?'#090a0d':i===2?'#7b8085':across(150,450,['#272b31','#101216','#15171a','#090b0e']);
      g.fill(base); g.restore();
    }
    line(base,2,'#60646a');
    const deck=new Path2D('M189 783 L321 681 L554 681 L570 783 Z');
    g.fillStyle=across(189,381,['#181b1f','#23252d','#30343a','#181923']); g.fill(deck);
    line(deck,2,'#0b0c0d');
    for(let row=0;row<8;row++) for(let i=0;i<24;i++) {
      oval(315+6.3*i-row*4.6,698+row*5,2.1,1.3,'#08090b');
    }
    for (let i=0;i<(chair?2:1);i++) {
      const x=chair?337+i*105:390;
      g.save(); g.translate(x,746); g.transform(1,0,-.4,1,0,0);
      switchKey(0,0,94,31); box(27,8,40,3,1,i===0?'#fa4640':'#999ca0'); g.restore();
    }
    for(let i=0;i<9;i++) box(487+i*9,824,5,8,2,'#020304');
    oval(493,703,43,13,'#090b0f'); box(459,673,68,29,6,across(459,68));
    oval(493,674,34,9,'#45494e'); oval(493,674,26,7,'#14161a');
    box(475,627,36,48,6,across(475,36));
    const neck=new Path2D(chair ? 'M493 633 V525 C493 390 383 310 272 229 L132 127' :
      'M493 633 V561 C493 455 454 361 291 242 L132 127');
    line(neck,19,'#090b0e'); line(neck,15,'#282b31');
    g.save(); g.translate(-3,1); line(neck,4,'#656971'); g.restore();
    for(let i=0;i<16;i++) box(482,571+i*3.5,22,2,.8,'#090b0e');
    // The head's long axis follows the final tangent of the flexible neck.
    g.translate(132,127); g.rotate(.63);
    box(-65,-14,90,28,7,down(-14,28));
    box(-74,-21,66,42,9,down(-21,42));
    box(-45,-22,12,44,3,'#b32123'); box(-43,-22,8,44,2,down(-22,44,['#be0e14','#ff8a81','#ff2e2e','#e50008','#8a0b0d']));
    box(-134,-25,72,50,19,down(-25,50,['#191c20','#4b5056','#24282e','#090a0e']));
    g.clip(); g.fillStyle='#0b0c0e'; g.beginPath();
    for(let j=-6;j<=6;j++) for(let i=0;i<19;i++) {
      const x=-132+i*4+(j%2)*2;
      g.moveTo(x+1.6,j*4); g.arc(x,j*4,1.6,0,Math.PI*2);
    }
    g.fill();
  }
  function drawSpeaker() {
    const ring=(r,colors)=>disc(360,360,r,down(360-r,2*r,colors));
    disc(360,365,334,'#888b8f');
    ring(337,['#a5a9ad','#757981','#979a9f']);
    ring(335,['#f3f5f6','#e3e6e9','#b5babe']);
    ring(324,['#c4c8ca','#f5f6f6','#dedfe0']);
    ring(297,['#b2b6ba','#dddfe2','#f5f6f8']);
    ring(283,['#5f656c','#b8bdc4','#f2f4f4']);
    disc(360,360,278,radial(360,360,278,['#242831','#464b51','#11151a','#393e48','#17191c','#06070a']));
    disc(360,360,93,radial(333,319,123,['#555962','#252930','#06090e']));
    g.beginPath();
    for(let j=-43;j<=43;j++) for(let i=-38;i<=38;i++) {
      const x=i*7+(j%2)*3.5,y=j*6.15;
      if (x*x+y*y>269*269) continue;
      g.moveTo(360+x+2.7,360+y); g.arc(360+x,360+y,2.7,0,Math.PI*2);
    }
    g.fillStyle='#040508'; g.fill();
  }
  if(rack) drawRack();
  else if(kind==='speaker') drawSpeaker();
  else drawMic();
  return canvas.toBuffer('image/png');
}
