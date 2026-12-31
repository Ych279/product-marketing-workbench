// Browser + export. All dimensions are percentages of a square. Artwork stays
// in <img> elements. Only local, ephemeral crop/mask data may affect pixels.
import { kitStyleCss, renderKitStyle } from './kit-styles.mjs';

export const kitCss = `
  .kit-stage { background:linear-gradient(153deg,var(--shop-bg) 0%,#5a463b 54%,#c09872 87%,#796051); }
  .kit-focus { background:
    linear-gradient(117deg,transparent 37%,#ffffff12 37% 64%,transparent 64%),
    radial-gradient(ellipse at 78% 45%,#d5e6f8,#8197af 32%,#172538 71%,var(--shop-bg)); }
  .kit-stage .kit-light { position:absolute; inset:0; background:linear-gradient(#080706ce,#140f0c65 31%,transparent 58%); }
  .kit-focus .kit-light { background:linear-gradient(155deg,#07101df0,#0f17257d 38%,transparent 77%); }
  .kit-stage:not(:has(.shop-background)) .kit-light::after { content:""; position:absolute; inset:77% 0 0;
    background:linear-gradient(#cfb397,#a58367 80%,#89664d); border-top:1px solid #fff4; }
  .kit-focus:not(:has(.shop-background)) .kit-light::after { background:linear-gradient(#8fa3b8,#edf4fb 53%,#91a9c0); }
  .kit-depth { position:absolute; background:linear-gradient(90deg,#1f1f22,#0b0b0c 10% 90%,#1e1e21);
    box-shadow:0 1.1cqw 1.7cqw #100d0aab; }
  .shop-card.kit-white { background:#fff; }
  .kit-object { position:absolute; filter:drop-shadow(-.28cqw .35cqw .35cqw #08090b76); }
  .kit-object::before { content:""; position:absolute; inset:auto 0 var(--kit-contact,-.92cqw) var(--kit-stem,0%); height:2.2cqw;
    background:radial-gradient(ellipse,#090806d9 6%,#09080680 47%,transparent 72%); z-index:-1; }
  .kit-object[data-round]::before { inset:auto 9% -1cqw; }
  .kit-object[data-dual]::before {
    background:radial-gradient(ellipse 22% 50% at 25% 50%,#100b08ed,#100b0866 50%,transparent),
               radial-gradient(ellipse 22% 50% at 75% 50%,#100b08ed,#100b0866 50%,transparent); }
  .kit-white .kit-object { filter:none; }
  .kit-white .kit-object::before { display:none; }
  .kit-object img { width:100%; height:100%; object-fit:contain; }
  @supports (object-view-box:inset(1%)) {
    .kit-object img { object-view-box:var(--kit-view,none); mask:var(--kit-mask,none); }
  }
  .kit-heading { position:absolute; left:5%; color:#fff; text-align:left; font-weight:900; white-space:pre-line;
    overflow-wrap:anywhere; text-shadow:0 .4cqw 1cqw #0711245e; line-height:1.14; }
  .kit-title { letter-spacing:-.035em; text-wrap:balance; }
  .kit-surface { position:absolute; inset:auto 0 0; background:linear-gradient(transparent,#ecf0f5db 47%,#d2dae4 92%); }
  .kit-surface.kit-pale { background:linear-gradient(transparent,#fff 14%); }
  .kit-pale ~ .kit-object { filter:none; }
  .kit-sub { display:block; max-width:100%; margin-top:1.7cqw; line-height:1.48; font-weight:550;
    border-left:.68cqw solid #ff802e; padding-left:1.8cqw; text-wrap:balance; }
  ${kitStyleCss}
`;

const units = value => [...String(value)].reduce((n,c)=>n+(/[^\x00-\x7f]/.test(c)?1:.62),0);
const sum = (xs,fn)=>xs.reduce((n,x)=>n+fn(x),0);
const fixed = v=>Number(v.toFixed(4));

function object(item,x,y,w,h,{image,escape}) {
  const view=item.info?.inset, mask=item.info?.mask;
  const css='left:'+fixed(x)+'%;top:'+fixed(y)+'%;width:'+fixed(w)+'%;height:'+fixed(h)+'%'+
    (item.mic && item.info?.isolated?';--kit-stem:25%;--kit-contact:calc(3% - 1.1cqw)':'')+(view?';--kit-view:inset('+view+')':'')+(mask?';--kit-mask:url('+mask+') center/contain no-repeat':'');
  const foot=item.speaker && item.info?.isolated ? (item.info.lead ? ' data-dual' : ' data-round') : '';
  return '<div class="kit-object" style="'+escape(css)+'"'+foot+'>'+
    image(item.image,'kit-original',item.caption||item.role||'产品原图')+'</div>';
}

// Stack wide devices by face width. Keep compact pieces on the upper tier,
// with the same physical baseline and no per-item panel or frame.
function stack(list,box,env,{flat=false,center=false,gutter=.35}={}) {
  if (!list.length) return '';
  const shelves=[];
  function row(items,overlap=0) {
    if (!items.length) return;
    const span=sum(items,i=>i.r)-sum(items.slice(1),i=>i.r*overlap);
    shelves.push({items,overlap,span});
  }
  function rows(items,max,overlap) {
    const count=Math.ceil(items.length/max);
    for (let j=0;j<count;j++) row(items.slice(Math.round(j*items.length/count),Math.round((j+1)*items.length/count)),overlap);
  }
  const wide=list.filter(i=>i.wide), compact=list.filter(i=>!i.wide && !i.tall), tall=list.filter(i=>i.tall);
  const columns=items=>items.length<2 ? 1 : Math.ceil(items.length*Math.sqrt(box.w/(box.h*sum(items,i=>i.r))));
  rows(compact,wide.length || tall.length ? 5 : columns(compact),flat || !wide.length || compact.some(i=>!i.info?.isolated || i.group) ? 0 : .21);
  if (wide.length>5) rows(wide,2,0);
  else for (const item of wide) row([item]);
  rows(tall,wide.length || compact.length ? 6 : columns(tall),0);
  const gap=Math.min(flat?1:gutter,box.h/(2*shelves.length));
  const height=box.h-gap*(shelves.length-1);
  // Very narrow rows should not make an entire stack tiny.
  const natural=shelves.map(s=>Math.min(box.w/s.span,height*(shelves.length===1?1:.58)));
  const scale=Math.min(1,height/sum(natural,h=>h));
  const used=sum(natural,h=>h)*scale+gap*(shelves.length-1);
  let y=box.y+(box.h-used)*(center ? .5 : 1),html='';
  for (const [index,{items,span,overlap}] of shelves.entries()) {
    const h=natural[index]*scale;
    let x=box.x+(box.w-h*span)/2;
    for (const [j,item] of items.entries()) {
      const w=h*item.r;
      if (j) x-=w*overlap;
      html+=object(item,x,y,w,h,env);
      x+=w;
    }
    y+=h+gap;
  }
  return html;
}

// A diagonal line receding away from the viewer in A, tighter and taller
// in B. Each placement belongs to a specific member, including repeats.
function cascade(items,box,env,focus) {
  const steps=items.length-1, dx=steps ? Math.min(focus?3:3.8,box.w*.42/steps) : 0;
  const dy=steps ? Math.min(focus?1.5:3.2,box.h*.35/steps) : 0;
  const width=box.w-steps*dx;
  let html='';
  for (let j=steps;j>=0;j--) {
    const item=items[j], k=steps ? j/steps : 0;
    const h=Math.min((box.h-j*dy),width/item.r)*(1-k*(focus ? .32 : .13));
    const w=h*item.r;
    const x=focus ? box.x+box.w-w-j*dx : box.x+j*dx;
    html+=object(item,x,box.y+box.h-h-j*dy,w,h,env);
  }
  return html;
}

// One view of a clearly separated front/back pair on a busy equipment
// overview. Keep the entire photo on single-product cards and white images.
export function overviewPhoto(card,item,info) {
  if (!info?.lead || !card?.kitLayout || card.kitLayout==='white' ||
      card.items.length<3 || item.photoMode==='single' || item.photoTreatment==='original') return info;
  const role=item.role||'';
  const match=info.lead.aspect<1.2 ? /吸顶|天花/.test(role) || item.kind==='speaker' :
    /时序器|电源管理/.test(role);
  return match ? info.lead : info;
}

// In older designs a second view has a plain model caption. Keep both
// originals without treating the two angles as separate orders.
export { products, stack, object, deskGroup, rackGroup, stations };
function products(card,env) {
  const items=(card.items||[]).map(item=>{
    const photo=env.kitPhotos?.get(item.image);
    const use=item.photoTreatment ? item.photoTreatment==='auto' : photo?.enabled!==false;
    const info=use ? overviewPhoto(card,item,photo) : {isolated:false,aspect:photo?.rawAspect || item.aspect};
    const r=Math.min(12,Math.max(.18,Number(info?.aspect || item.aspect) || 1));
    const model=item.key;
    const mic=item.kind==='mic' || /话筒|麦克风|鹅颈|发言单元|主席单元|代表单元/.test(item.role||'');
    const speaker=item.kind==='speaker' || /吸顶音箱|吸顶扬声器/.test(item.role||'');
    return {...item,info,r,model,mic,speaker,use,oneView:use && !!photo?.lead && info===photo.lead};
  });
  const speech=items.some(i=>i.mic) || /会议|发言|拾音/.test(card.title||'');
  let multipleViews=false;
  for (const i of items) {
    // Older custom cards can mark a gooseneck as "other". Only use the
    // silhouette as a placement hint, never as a label or a product fact.
    if (speech && (!i.kind || i.kind==='other') && i.info?.coverage<.32 && i.r<1.45) i.mic=true;
    const angles=i.model && items.some(j=>j!==i && j.model===i.model);
    if (angles) multipleViews=true;
    i.group=angles || i.oneView || i.photoMode==='group' || (i.photoMode!=='single' && i.r>=(i.mic?1.65:1.4));
    i.tall=i.r<.9 || (i.mic && i.r<1.65);
    i.wide=i.r>=2.35;
  }
  const count=i=>Number.isInteger(i.quantity) && i.quantity>0 && i.quantity<=99 ? i.quantity : 1;
  const repeat=sum(items,count)<=16 && items.every(i=>count(i)<=6);
  const list=items.flatMap(i=>Array(repeat && !i.group ? count(i) : 1).fill(i));
  return {list,multipleViews};
}

function heading(card,focus,top,env) {
  const width=focus?40:90;
  let title=String(card.title||'').trim(), sub=String(card.subtitle||'').trim();
  title=title.replace(/会议室会议(?=扩声(?:套装|系统|方案)$)/,'会议室');
  if (focus && !title.includes('\n') && units(title)>5 && units(title)<=12) {
    const tail=title.match(/(?:扩声套装|设备组合|会议套装|音响系统|组合套装|发言单元|套装|组合|系统|设备|方案)$/)?.[0];
    if (title.includes(' · ')) title=title.replace(' · ','\n');
    else if (tail && title.length-tail.length>=2) title=title.slice(0,-tail.length)+'\n'+tail;
  }
  const lines=title.split('\n');
  const font=Math.max(3,Math.min(top>10 || focus ? 9.25 : 7.9,width/Math.max(...lines.map(units),1)));
  if (/^\d+ 款设备\s*·\s*共 \d+ 件$/.test(sub)) sub='';
  const subSize=Math.min(3.35,Math.max(2.55,(width-4)/Math.max(1,...sub.split('\n').map(units))));
  if (focus && !sub.includes('\n') && units(sub)*subSize>width-4) {
    const split=[...sub.matchAll(/[、，]/g)].map(m=>m.index+1)
      .filter(i=>Math.max(units(sub.slice(0,i)),units(sub.slice(i)))*subSize<=width-4)
      .sort((a,b)=>Math.abs(2*a-sub.length)-Math.abs(2*b-sub.length))[0];
    if (split) sub=sub.slice(0,split)+'\n'+sub.slice(split);
  }
  const rows=(text,cap)=>sum(text.split('\n'),s=>Math.max(1,Math.ceil(units(s)/cap)));
  const height=(title?rows(title,width/font+.01)*font*1.14:0)+(sub?rows(sub,(width-4)/subSize)*subSize*1.48+3:0);
  const bottom=Math.min(focus?56:47,top+height+2.2);
  const copy=sub.split('\n').map(s=>env.escape(s)).join('<br>');
  const html='<div class="kit-heading" style="top:'+top+'%;width:'+width+'%;height:'+(bottom-top)+'%">'+
    (title?'<div class="kit-title" style="font-size:'+font+'cqw">'+env.escape(title)+'</div>':'')+
    (sub?'<div class="kit-sub" style="font-size:'+subSize+'cqw">'+copy+'</div>':'')+'</div>';
  return {bottom,html};
}

// Render from the table up. Adjacent cases overlap only on a measured
// sloping lid, so the controls stay visible even with differing angles.
function rackGroup(rack,box,env) {
  const order=rack.slice().sort((a,b)=>Number(b.kind==='amp')-Number(a.kind==='amp') ||
    Number(/处理器/.test(a.role))-Number(/处理器/.test(b.role)) || a.r-b.r);
  const width=Math.min(box.w,box.h/sum(order,i=>1/i.r));
  const x=box.x+(box.w-width)/2;
  let y=box.y+box.h, html='';
  for (const i of order) {
    const h=width/i.r;
    y-=h;
    html+=object(i,x,y,width,h,env);
    y+=h*Math.min(i.kind==='amp' ? .07 : .16,i.info.lid||0);
  }
  if (order.length<2) return html;
  return '<div class="kit-depth" style="left:'+fixed(x+width*.05)+'%;width:'+fixed(width*.9)+
    '%;top:'+fixed(y+1)+'%;height:'+fixed(Math.max(0,box.y+box.h-y-3))+'%"></div>'+html;
}

// Keep each base on the table. Seat spacing and apparent size both recede
// towards the far edge. In a close-up the chair leads a separate back row.
function deskGroup(tall,rack,small,box,env,focus) {
  const solo=rack.length===1 && !small.length;
  const front=box.y+box.h+(solo?2:-3), rear=front-(solo?7:5.8);
  const width=solo ? 60 : focus?51:52;
  const bank={x:4,y:box.y,w:width,h:rear-box.y};
  let html=rackGroup(rack,bank,env);
  if (small.length) {
    // Nest repeated round drivers near one corner rather than masking
    // the entire amplifier. Distinct products never share a footprint.
    const nest=small.length>1 && small.every(i=>i===small[0] && i.r<1.2);
    const spread=nest ? .49 : 1;
    const span=small[0].r+spread*sum(small.slice(1),i=>i.r);
    const unit=Math.min(small.length===1 ? 20 : 14,(front-box.y-1.1)*.52,
      (small.length>1 ? width*.57 : 30)/span);
    let x=bank.x+bank.w+8.5, group='';
    for (const [j,piece] of small.entries()) {
      const h=unit*(nest?1-j*.055:1), w=piece.r*h;
      const y=front-1.1-(nest?j*1.05:0);
      x-=w*(j?spread:1);
      group=object(piece,x,y-h,w,h,env)+group;
    }
    html+=group;
  }
  const seats=tall.slice().sort((a,b)=>Number(/主席/.test(b.role))-Number(/主席/.test(a.role)));
  const close=focus && !solo && seats.length>=3;
  const first=solo?37.5:focus?47.8:49.5;
  const near=solo || focus ? 46 : 39.5, far=solo ? 28 : 25.5;
  const steps=seats.length-1;
  const reach=Math.min(steps*(solo?8.2:6.6),(solo?69:71.5)-first);
  const rise=Math.min(steps*(solo?2.6:1.8),solo?10:7);
  for (let j=steps;j>=0;j--) {
    const item=seats[j], k=steps?j/steps:0;
    // Leave a gap in the back row for the foreground gooseneck.
    const x=first+reach*k+(close && k>.5 ? 2 : 0);
    const y=front-(close && j ? 5.8+1.5*k : rise*k);
    const target=close && j ? 27-2*k : near-(near-far)*k;
    const h=Math.min(y-box.y,(97-x)/item.r,target,target/item.r);
    html+=object(item,x,y-h,h*item.r,h,env);
  }
  return html;
}

// Place each station along the rear edge of the host. Use the same scale
// across seats, allowing only the empty space around the stems to overlap.
function stations(tall,box,env) {
  const max=Math.max(...tall.map(i=>i.r));
  const h=Math.min(box.h,box.w/(max*(1+.61*(tall.length-1))));
  const dx=(box.w-h*max)/Math.max(1,tall.length-1);
  return tall.map((i,j)=>object(i,box.x+j*dx,box.y+box.h-h,h*i.r,h,env)).join('');
}

// Wide faces read best on a common centreline. A composite original always
// keeps its own internal proportions, including the spacing between views.
function equipment(list,box,env) {
  const wides=list.filter(i=>i.wide);
  if (wides.length===list.length || list.length===1) {
    const margin=Math.min(list.length===1 && list[0].r>3.6 ? 5 : box.h*.18,Math.max(0,(box.h-sum(list,i=>box.w/i.r))*.32));
    return stack(list,{...box,h:box.h-margin},env,{gutter:3.5});
  }
  const pair=list.find(i=>!i.wide), rack=wides[0];
  const shared=list.every(i=>i.info?.isolated);
  const gap=shared ? -1.7 : 1.5;
  const unit=Math.min(box.w*.95,(box.h-3-gap)/(.73/pair.r+1/rack.r));
  const h=unit/rack.r, above=unit*.73/pair.r;
  const floor=box.y+box.h-2;
  return object(pair,box.x+(box.w-unit*.73)/2,floor-h-above-gap,unit*.73,above,env)+
    object(rack,box.x+(box.w-unit)/2,floor-h,unit,h,env);
}

export function renderKit(card,env) {
  const {slice,logoHtml,image,color}=env;
  const {list,multipleViews}=products(card,env);
  const white=card.kitLayout==='white', focus=card.kitLayout==='focus';
  const layout=white?'white':focus?'focus':'scene';
  const start='<section class="shop-card shop-card--square kit-stage kit-'+layout+'" data-kit-layout="'+layout+'"'+slice+
    ' style="--shop-bg:'+(white?'#ffffff':color)+'">';
  const tall=list.filter(i=>i.tall), rest=list.filter(i=>!i.tall);
  const rack=rest.filter(i=>i.wide), small=rest.filter(i=>!i.wide);
  const fan=tall.length>0 && tall.length<=6 && tall.every(i=>i.mic && i.info?.isolated && !i.group);
  if (white) {
    const spread=fan && tall.length>=3 && rack.length>0;
    if (spread && small.length===1 && small[0].group) {
      const pair=small[0], span=Math.max(...tall.map(i=>i.r))*(1+.61*(tall.length-1));
      const height=Math.min(32,92/(span+pair.r));
      const width=height*span, x=(98-width-height*pair.r)/2;
      const rackHeight=Math.min(92-height,sum(rack,i=>94/i.r)+rack.length-1);
      const y=(98-height-rackHeight)/2;
      return start+stations(tall,{x,y,w:width,h:height},env)+object(pair,x+width+2,y,height*pair.r,height,env)+
        stack(rack,{x:3,y:y+height+2,w:94,h:rackHeight},env,{flat:true})+'</section>';
    }
    const photos=spread ? stations(tall,{x:3,y:3,w:94,h:27},env)+
      stack(rest,{x:3,y:32,w:94,h:65},env,{flat:true,center:true}) :
      stack(list,{x:3,y:3,w:94,h:94},env,{flat:true,center:true});
    return start+photos+'</section>';
  }
  const styled=renderKitStyle(card,env,{list,tall,rack,small,fan,multipleViews},{object,stack,rackGroup,stations,units});
  if (styled) return styled;
  const baseHeight=sum(rack,i=>91/i.r)+rack.length;
  const hasBase=tall.length && rest.length && !small.length && baseHeight<24;
  const technical=rest.length===list.length && (rack.length===list.length ||
    (small.length===1 && small[0].group && rack.length<=1) || list.length===1 && list[0].r>=1.4);
  const split=focus && !technical && !(hasBase && fan && tall.length>=3) && units(card.subtitle||'')<=32 && !multipleViews;
  const title=heading(card,split,logoHtml?11.8:5,env);
  const bottom=90;
  const top=split ? (logoHtml?12:6) : title.bottom;
  const whole={x:4,y:title.bottom,w:92,h:bottom-title.bottom};
  const pale=list.some(i=>i.info?.pale && !i.info.isolated);
  const multiPanel=technical && (rack.length>1 || list.length===1 && rack.length && list[0].r<3.6);
  const surface=multiPanel || pale ? '<div class="kit-surface'+(pale?' kit-pale':'')+'" style="top:'+
    fixed(title.bottom-1)+'%"></div>' : '';
  let body='';
  const desk=fan && rack.length && rack.length<=5 && rest.every(i=>i.info?.isolated) &&
    (!small.length || small.length===1 && small[0].group || small.length<=4 && small.every(i=>i.speaker));
  if (technical && list.length) {
    body=equipment(list,whole,env);
  } else if (desk) {
    body=deskGroup(tall,rack,small,whole,env,focus);
  } else if (hasBase && bottom-baseHeight-top>=12) {
    const base={x:4.5,y:bottom-baseHeight,w:91,h:baseHeight};
    const upper=split ? {x:46,y:top,w:50} : {x:4,y:top,w:92};
    upper.h=base.y-upper.y-1;
    if (fan && !split && tall.length>=3) {
      upper.h+=2.8;
      body=stations(tall,upper,env)+stack(rest,base,env);
    } else {
      body=stack(rest,base,env)+(fan && split ? cascade(tall,upper,env,true) : stack(tall,upper,env,{flat:true}));
    }
  } else if (split) {
    const group=tall.length && tall.length<=6 ? tall :
      list.length>1 ? [list.find(i=>!i.wide) || list[0]] : list;
    const side=list.slice();
    for (const i of group) side.splice(side.indexOf(i),1);
    const close=fan && side.every(i=>i.info?.isolated);
    const offset=close ? 44 : 47;
    const right={x:offset,y:top,w:97-offset,h:bottom-top};
    const left={x:3.8,y:title.bottom,w:close?(side.every(i=>i.wide)?49:54):41.5,h:whole.h};
    body=stack(side,left,env)+(fan ? cascade(group,right,env,true) : stack(group,right,env,{center:true}));
  } else if (fan && rack.length) {
    const close=rest.every(i=>i.info?.isolated);
    body=stack(rest,{x:close?29:42,y:title.bottom,w:close?67:54,h:whole.h-1.8},env);
    body+=cascade(tall,{x:3.5,y:title.bottom,w:36,h:whole.h},env,false);
  } else {
    body=stack(list,whole,env,{center:true});
  }
  return start+image(card.backgroundImage,'shop-background','背景')+'<div class="kit-light"></div>'+surface+
    body+title.html+logoHtml+'</section>';
}
