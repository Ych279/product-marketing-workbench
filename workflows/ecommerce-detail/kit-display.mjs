// Browser + export. All dimensions are percentages of a square. Artwork stays
// in <img> elements. Only local, ephemeral crop/mask data may affect pixels.
export const kitCss = `
  .kit-stage { background:linear-gradient(153deg,var(--shop-bg) 0%,#5a463b 54%,#c09872 87%,#796051); }
  .kit-focus { background:
    linear-gradient(117deg,transparent 37%,#ffffff12 37% 64%,transparent 64%),
    radial-gradient(ellipse at 78% 45%,#d5e6f8,#8197af 32%,#172538 71%,var(--shop-bg)); }
  .kit-stage .kit-light { position:absolute; inset:0; background:linear-gradient(#080706c4,transparent 54%); }
  .kit-focus .kit-light { background:linear-gradient(118deg,#091524df,transparent 67%); }
  .kit-stage:not(:has(.shop-background)) .kit-light::after { content:""; position:absolute; inset:77% 0 0;
    background:linear-gradient(#cfb397,#a58367 80%,#89664d); border-top:1px solid #fff4; }
  .kit-focus:not(:has(.shop-background)) .kit-light::after { background:linear-gradient(#8fa3b8,#edf4fb 53%,#91a9c0); }
  .shop-card.kit-white { background:#fff; }
  .kit-object { position:absolute; filter:drop-shadow(0 .65cqw .65cqw #08090b69); }
  .kit-white .kit-object { filter:none; }
  .kit-object img { width:100%; height:100%; object-fit:contain; }
  @supports (object-view-box:inset(1%)) {
    .kit-object img { object-view-box:var(--kit-view,none); mask:var(--kit-mask,none); }
  }
  .kit-heading { position:absolute; left:5%; color:#fff; text-align:left; font-weight:900; white-space:pre-line;
    overflow-wrap:anywhere; text-shadow:0 .4cqw 1cqw #0711245e; line-height:1.14; }
  .kit-title { letter-spacing:-.035em; text-wrap:balance; }
  .kit-sub { display:inline-block; max-width:100%; margin-top:1.7cqw; line-height:1.36; font-weight:650;
    padding:.55cqw 1.65cqw .7cqw; background:linear-gradient(110deg,#f97621,#ec4a0c);
    border-radius:.65cqw; text-shadow:none; }
  .kit-legend { display:flex; position:absolute; inset:auto 0 0; flex-direction:column; justify-content:center; gap:.55cqw;
    text-align:center; color:white; background:#091827ed; border-top:1px solid #ffffff42;
    font:650 2.7cqw/1.22 "Segoe UI","Microsoft YaHei",sans-serif; font-variant-numeric:tabular-nums; }
  .kit-legend div { display:flex; justify-content:center; }
  .kit-legend span { padding:0 .75cqw; overflow-wrap:anywhere; align-self:center; flex:0 0 var(--column); }
  .kit-legend span+span { border-left:1px solid #ffffff47; }
  .kit-scene .kit-legend { background:#150e09c9; }
  .kit-index { position:absolute; left:5%; width:39%; display:flex; flex-direction:column;
    gap:2.5cqw; text-align:left; color:white; font:700 3.55cqw/1.25 "Microsoft YaHei",sans-serif; }
  .kit-index div { border-left:.65cqw solid #ff762b; padding-left:1.9cqw; }
  .kit-index small { display:block; font:600 2.6cqw/1.32 "Segoe UI","Microsoft YaHei",sans-serif; color:#dceaf7; }
`;

const units = value => [...String(value)].reduce((n,c)=>n+(/[^\x00-\x7f]/.test(c)?1:.62),0);
const sum = (xs,fn)=>xs.reduce((n,x)=>n+fn(x),0);
const fixed = v=>Number(v.toFixed(4));

function object(item,x,y,w,h,{image,escape}) {
  const view=item.info?.inset, mask=item.info?.mask;
  const css='left:'+fixed(x)+'%;top:'+fixed(y)+'%;width:'+fixed(w)+'%;height:'+fixed(h)+'%'+
    (view?';--kit-view:inset('+view+')':'')+(mask?';--kit-mask:url('+mask+') center/contain no-repeat':'');
  return '<div class="kit-object" style="'+escape(css)+'">'+
    image(item.image,'kit-original',item.caption||item.role||'产品原图')+'</div>';
}

// Stack wide devices by face width. Keep compact pieces on the upper tier,
// with the same physical baseline and no per-item panel or frame.
function stack(list,box,env,{flat=false,center=false}={}) {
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
  rows(compact,wide.length || tall.length ? 5 : columns(compact),flat || !wide.length ? 0 : .21);
  if (wide.length>5) rows(wide,2,0);
  else for (const item of wide) row([item]);
  rows(tall,wide.length || compact.length ? 6 : columns(tall),0);
  const gap=Math.min(flat?1:.35,box.h/(2*shelves.length));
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

function products(card,env) {
  const items=(card.items||[]).map(item=>{
    const info=env.kitPhotos?.get(item.image);
    const r=Math.min(12,Math.max(.18,Number(info?.aspect || item.aspect) || 1));
    return {...item,info,r,wide:r>=2,tall:r<.9 || (item.kind==='mic' && r<1.65)};
  });
  const flat=items.some(i=>i.info?.isolated===false);
  const count=i=>Number.isInteger(i.quantity) && i.quantity>0 && i.quantity<=99 ? i.quantity : 1;
  // Large orders and alternate camera angles get representatives, not a
  // wall of tiny duplicates. The exact requested quantity stays in the key.
  const repeat=sum(items,count)<=16 && items.every(i=>count(i)<=6) &&
    !items.some(i=>i.quantity>1 && items.some(other=>other!==i && other.caption && i.caption===other.caption+' × '+i.quantity));
  const list=items.flatMap(i=>Array(repeat?count(i):1).fill(i));
  return {list,flat,items};
}

function heading(card,focus,top,env) {
  const width=focus?40:90;
  let title=String(card.title||'').trim(), sub=String(card.subtitle||'').trim();
  if (focus && !title.includes('\n') && units(title)>5 && units(title)<=12) {
    const tail=title.match(/(?:扩声套装|设备组合|会议套装|音响系统|组合套装|发言单元|套装|组合|系统|设备|方案)$/)?.[0];
    if (title.includes(' · ')) title=title.replace(' · ','\n');
    else if (tail && title.length-tail.length>=2) title=title.slice(0,-tail.length)+'\n'+tail;
  }
  const lines=title.split('\n');
  const font=Math.max(3,Math.min(9.25,width/Math.max(...lines.map(units),1)));
  const subSize=Math.min(3.25,Math.max(2.45,(width-4)/Math.max(1,...sub.split('\n').map(units))));
  const rows=(text,cap)=>sum(text.split('\n'),s=>Math.max(1,Math.ceil(units(s)/cap)));
  const height=(title?rows(title,width/font+.01)*font*1.14:0)+(sub?rows(sub,(width-3.3)/subSize)*subSize*1.36+3:0);
  const bottom=Math.min(focus?56:47,top+height+2.2);
  const html='<div class="kit-heading" style="top:'+top+'%;width:'+width+'%;height:'+(bottom-top)+'%">'+
    (title?'<div class="kit-title" style="font-size:'+font+'cqw">'+env.escape(title)+'</div>':'')+
    (sub?'<div class="kit-sub" style="font-size:'+subSize+'cqw">'+env.escape(sub)+'</div>':'')+'</div>';
  return {bottom,html};
}

function legend(items,env) {
  const captions=items.map(i=>i.caption).filter(Boolean);
  if (!captions.length) return {height:0,html:''};
  const cols=Math.ceil(captions.length/Math.ceil(captions.length/4));
  const longest=Math.max(...captions.map(units));
  const size=Math.min(3.55,Math.max(1.85,(100/cols-2.5)/longest));
  const height=Math.min(26,Math.max(9,3.6+Math.ceil(captions.length/cols)*
    (Math.ceil(longest*size/(100/cols-2))*size*1.22+.6)));
  const rows=[];
  for (let i=0;i<captions.length;i+=cols) {
    rows.push('<div>'+captions.slice(i,i+cols).map(c=>'<span>'+env.escape(c)+'</span>').join('')+'</div>');
  }
  const html='<div class="kit-legend" style="height:'+height+'%;font-size:'+size+'cqw;--column:'+100/cols+'%">'+rows.join('')+'</div>';
  return {height,html};
}

export function renderKit(card,env) {
  const {slice,logoHtml,image,color}=env;
  const {list,items,flat}=products(card,env);
  const white=card.kitLayout==='white', focus=card.kitLayout==='focus';
  const layout=white?'white':focus?'focus':'scene';
  const start='<section class="shop-card shop-card--square kit-stage kit-'+layout+'" data-kit-layout="'+layout+'"'+slice+
    ' style="--shop-bg:'+(white?'#ffffff':color)+'">';
  if (white) return start+stack(list,{x:3,y:3,w:94,h:94},env,{flat:true,center:true})+'</section>';
  const title=heading(card,focus,logoHtml?11.8:5,env);
  const tall=list.filter(i=>i.tall), rest=list.filter(i=>!i.tall);
  let body='';
  const fan=!flat && tall.length<=6 && tall.every(i=>i.kind==='mic');
  const baseHeight=sum(rest,i=>91/i.r)+rest.length;
  const hasBase=tall.length && rest.length && rest.every(i=>i.wide) && baseHeight<23;
  const indexed=focus && hasBase && items.length<=4 && new Set(items.map(i=>i.role)).size===items.length &&
    items.every(i=>i.role && units(i.role)<=8 && i.caption && units(i.caption)<=12) &&
    title.bottom+items.length*10.5+baseHeight<93;
  const key=indexed ? {height:0,html:''} : legend(items,env), bottom=100-key.height-3.5;
  const top=focus ? (logoHtml?12:6) : title.bottom;
  if (hasBase && bottom-baseHeight-top>=12) {
    const rack={x:4.5,y:bottom-baseHeight,w:91,h:baseHeight};
    const upper=focus ? {x:46,y:top,w:50} : {x:4,y:top,w:92};
    upper.h=rack.y-upper.y-1;
    body=stack(rest,rack,env,{flat})+(focus && fan ? cascade(tall,upper,env,true) :
      stack(tall,upper,env,{flat:true}));
    if (indexed) {
      const y=(title.bottom+rack.y-items.length*10.5)/2;
      body+='<div class="kit-index" style="top:'+y+'%">'+items.map(i=>
        '<div>'+env.escape(i.role)+'<small>'+env.escape(i.caption)+'</small></div>').join('')+'</div>';
    }
  } else if (focus) {
    const group=tall.length && tall.length<=6 ? tall :
      list.length>1 ? [list.find(i=>!i.wide) || list[0]] : list;
    const side=list.slice();
    for (const i of group) side.splice(side.indexOf(i),1);
    if (!side.length && group[0]?.wide) {
      body=stack(group,{x:4,y:title.bottom,w:92,h:bottom-title.bottom},env,{flat,center:true});
    } else {
      const offset=fan && tall.length ? 44 : 47;
      const right={x:offset,y:logoHtml?12:6,w:97-offset,h:bottom-(logoHtml?12:6)};
      const left={x:3.8,y:title.bottom,w:offset===47?41.5:side.every(i=>i.wide)?49:54,h:bottom-title.bottom};
      body=stack(side,left,env,{flat});
      body+=fan && group.every(i=>i.tall) ? cascade(group,right,env,true) : stack(group,right,env,{flat,center:true});
    }
  } else if (fan && rest.some(i=>i.wide) && tall.length) {
    body=stack(rest,{x:29,y:title.bottom,w:67,h:bottom-title.bottom-1.8},env);
    body+=cascade(tall,{x:3.5,y:title.bottom,w:36,h:bottom-title.bottom},env,false);
  } else {
    body=stack(list,{x:4,y:title.bottom,w:92,h:bottom-title.bottom},env,{flat,center:true});
  }
  return start+image(card.backgroundImage,'shop-background','背景')+'<div class="kit-light"></div>'+
    body+title.html+key.html+logoHtml+'</section>';
}
