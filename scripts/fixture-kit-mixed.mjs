// Synthetic catalogue photos, including alternate angles within a single file.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { imageSize } from 'image-size';
import { revision } from '../core/studio/review.mjs';
import { buildDesignPlan } from '../workflows/ecommerce-detail/design-cards.mjs';
import { conferencePhoto } from './fixture-conference.mjs';

const models = [
  ['host','other','MX-14','会议主机',1,'频率响应','80–16000','Hz'],
  ['chair','other','MX-140C','主席单元',1,'拾音指向','心形'],
  ['delegate','mic','MX-140D','代表单元',4,'拾音指向','心形'],
  ['processor','other','EQ-84','数字音频处理器',1,'采样率','48','kHz'],
  ['amp','amp','AM-16','功率放大器',1,'额定输出功率 RMS','90','W','8 Ω，每声道'],
  ['speaker','speaker','SP-18','吸顶扬声器',4,'灵敏度','89','dB'],
  ['power','other','PW-08','电源时序器',1,'输出路数','8','路'],
];

function backPanel(g,x,y,power) {
  g.fillStyle='#191c22'; g.fillRect(x,y,1336,142);
  g.fillStyle='#40454a'; g.fillRect(x+4,y+4,1328,6);
  for (let i=0;i<(power?8:16);i++) {
    const left=x+150+i*(power?140:70);
    if (power) {
      g.fillStyle='#42464c'; g.fillRect(left,y+21,99,101);
      g.fillStyle='#08080b';
      for (const [dx,dy] of [[22,54],[66,54],[44,18]]) g.fillRect(left+dx,y+dy+2,10,27);
    } else {
      g.fillStyle='#111418'; g.strokeStyle='#9196a0'; g.lineWidth=4;
      g.beginPath(); g.arc(left,y+70,26,0,Math.PI*2); g.fill(); g.stroke();
      for (const [dx,dy] of [[-8,6],[8,6],[0,-8]]) {
        g.fillStyle='#c4b69d'; g.fillRect(left+dx-2,y+68+dy,4,4);
      }
    }
  }
}

async function photo(kind) {
  if (kind==='host') return conferencePhoto(kind,{white:true});
  const mic=['chair','delegate'].includes(kind);
  const processor=['processor','rear'].includes(kind);
  const [w,h]=mic?[880,880]:processor?[1500,1050]:kind==='speaker'?[1440,720]:[1440,420];
  const canvas=createCanvas(w,h),g=canvas.getContext('2d');
  const front=kind==='rear'?null:await loadImage(conferencePhoto(kind));
  g.fillStyle=kind==='amp'?'#fcfbf9':'#fff'; g.fillRect(0,0,w,h);
  if (mic) {
    g.drawImage(front,6,0,868,h);
  } else if (processor) {
    // Sparse edge noise and a pale contact shadow on an otherwise white photo.
    g.fillStyle='#fafafa';
    for (let i=0;i<w;i+=23) g.fillRect(i,i%2?h-2:0,3,2);
    g.shadowBlur=23; g.shadowOffsetY=14; g.shadowColor='#0002';
    if (front) g.drawImage(front,70,445);
    else backPanel(g,82,454,false);
  } else if (kind==='amp') {
    g.drawImage(front,40,86);
  } else if (kind==='power') {
    g.drawImage(front,40,38); backPanel(g,52,232,true);
  } else {
    g.drawImage(front,0,0);
    for (const [r,color] of [[334,'#393f45'],[310,'#171a1f'],[259,'#303239'],[205,'#0c0f12'],[168,'#cb783b']]) {
      g.fillStyle=color; g.beginPath(); g.arc(1080,360,r,0,Math.PI*2); g.fill();
    }
    for (let i=0;i<8;i++) {
      g.save(); g.translate(1080,360); g.rotate(i*Math.PI/4);
      g.fillStyle='#45474d'; g.fillRect(-17,202,34,118);
      g.fillStyle='#b4b4b4'; g.fillRect(-6,294,12,12); g.restore();
    }
    g.fillStyle='#242a30'; g.fillRect(940,346,280,28);
  }
  return processor || kind==='amp'?canvas.toBuffer('image/jpeg',91):canvas.toBuffer('image/png');
}

export async function mixedKit() {
  const members=[],assets=[],facts=[];
  for (const [kind,category,model,title,quantity,name,value,unit='',condition=''] of models) {
    members.push({id:kind,category,model,title,quantity});
    facts.push({id:'F'+kind,productId:kind,model,group:title,name,value,unit,condition});
    for (const id of kind==='processor'?[kind,'rear']:[kind]) {
      const bytes=await photo(id),{width,height,type}=imageSize(bytes);
      const name=model+(id==='rear'?'-back':'')+'.'+type;
      assets.push({id,productId:kind,file:'images/'+name,name,bytes,digest:revision(bytes),width,height});
    }
  }
  return {members,assets,facts,category:'kit',model:'MIX-LAB',title:'小会议室扩声组合',
    hasLogo:true,templateId:'ecom-stage-orange',brief:{requirements:'会议室发言与扩声'},sections:[]};
}

export function legacyPlan(source,kitLayout) {
  const items=(...ids)=>ids.map(asset=>({asset,role:asset==='rear'?'背面接口':
    source.members.find(m=>m.id===asset).title}));
  const all=items(...source.members.map(m=>m.id));
  const screens=[
    {type:'free',title:source.title,subtitle:'从会场发言到声音覆盖',items:all},
    {type:'grid',title:'会议主机与发言单元',subtitle:'主席席位与代表席位分开布置',fact:'Fhost',
      items:items('host','chair','delegate')},
    {type:'grid',title:'数字音频处理器',
      subtitle:'前面板用于观察各路信号状态，背面接口集中排列，便于会场布线时逐项核对输入和输出位置',
      fact:'Fprocessor',items:items('processor','rear')},
    {type:'grid',title:'功放与吸顶扬声器',subtitle:'功放置于机柜，扬声器布置在会场上方',
      fact:'Famp',items:items('amp','speaker')},
    {type:'grid',title:'电源时序器',subtitle:'前面板与背面插座',fact:'Fpower',items:items('power')},
  ];
  const white={type:'free',kitLayout:'white',items:all};
  const plan=buildDesignPlan(source,{kitLayout,size:1000,main:[...screens.slice(0,4),white],detail:screens});
  // Emulate the saved fields of an older custom plan, including its missing
  // microphone classification. Never pre-correct these values in the fixture.
  for (const card of [...plan.main,...plan.detail]) for (const item of card.items) {
    if (item.image===source.assets.find(a=>a.id==='chair').file) item.kind='other';
  }
  return plan;
}
