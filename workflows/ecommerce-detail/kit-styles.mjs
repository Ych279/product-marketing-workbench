// Automatic kit templates share the same original-photo measurements, view
// selection and quantity rules as the legacy layouts. White bypasses this module.
export const kitStyleCss = `
  .kit-stage.ks { color:var(--ks-ink,#fff); }
  .ks .ks-back, .ks .ks-floor { position:absolute; inset:0; pointer-events:none; }
  .ks .ks-set { position:absolute; left:0; top:0; width:100%; aspect-ratio:1; }
  .ks .kit-heading {
    left:6%; width:88%; color:inherit; text-shadow:none; line-height:1.15;
    padding-bottom:1.2cqw; /* Allow for CJK descenders inside the existing title clearance. */
    font-weight:900; font-variant-numeric:tabular-nums;
  }
  .ks .kit-title { letter-spacing:-.045em; }
  .ks .kit-sub {
    margin:2.3cqw 0 0; padding:0; border:0; font-weight:500;
    text-wrap:pretty; line-height:1.48; color:var(--ks-muted);
  }
  .ks .ks-fact { color:var(--kit-accent,var(--ks-accent)); font-weight:700; }
  .ks .ks-value { display:block; margin-top:.45cqw; font:800 var(--ks-size)/1.18 "Segoe UI","Microsoft YaHei",sans-serif;
    letter-spacing:-.018em; color:var(--kit-accent,var(--ks-accent)); }
  .ks .kit-object { filter:drop-shadow(-.3cqw .48cqw .35cqw #04081061); }
  .ks .kit-object::before { opacity:.89; }
  .ks .kit-heading::before { content:""; display:block; margin:0 0 2.3cqw; width:7cqw; height:.72cqw;
    background:var(--kit-accent,var(--ks-accent)); }
  /* Warm cyclorama, low reflected light and the beveled rim of a wide turntable. */
  .kit-stage.ks-studio {
    --ks-accent:#f4c68c; --ks-muted:#f4dfc5;
    background:radial-gradient(ellipse 71% 57% at 52% 73%,#edc89b 1%,#ad896c 26%,#503e34 57%,transparent 88%),
      linear-gradient(144deg,#121316,#252427 49%,#151517);
  }
  .ks-studio .kit-heading { text-align:center; }
  .ks-studio .kit-heading::before { margin-inline:auto; width:22cqw; height:.23cqw;
    background:linear-gradient(90deg,transparent,var(--kit-accent,var(--ks-accent)),transparent); }
  .ks-studio .kit-title { color:#fff7eb; }
  .ks-studio .kit-sub { text-wrap:balance; }
  .ks-studio .ks-back {
    background:linear-gradient(119deg,transparent 23%,#ffdbac13 38%,transparent 53%),
      repeating-linear-gradient(90deg,#0003,transparent .32cqw,transparent 1.3cqw,#ffffff12 1.6cqw);
    mask-image:linear-gradient(93deg,#000,transparent 24% 74%,#000);
  }
  .ks-studio .ks-floor { inset:var(--ks-floor) -15% auto; height:calc(96% - var(--ks-floor));
    border-radius:50%; border-top:.35cqw solid #fff1cd;
    background:radial-gradient(ellipse 55% 70% at 53% 20%,#e2c9ac,#ac9078 45%,#675950 75%,#423b38);
    box-shadow:0 -.6cqw 2cqw #ffca8644,0 .24cqw #e9bd86,0 .67cqw #171617,
               0 .9cqw #726055,0 6cqw 2cqw #131317; }
  /* A high-key sweep with a cool window reflection and a level display deck. */
  .kit-stage.ks-light {
    --ks-ink:#102337; --ks-accent:#1258a5; --ks-muted:#394c62;
    background:radial-gradient(ellipse at 7% 29%,#fff,#f0f4f9 43%,transparent 70%),
      linear-gradient(145deg,#f9fafc,#e6edf6 60%,#bac6d8);
  }
  .ks-light .ks-back {
    background:linear-gradient(121deg,transparent 55%,#c8d4e355 55%,#d0dbe7aa 64%,transparent 64% 66%,
      #839abc22 66%,transparent 89%); }
  .ks-light .ks-floor { inset:var(--ks-floor) 0 0;
    border-top:.28cqw solid white; background:linear-gradient(177deg,#f5f8fb,#dae1ea 42%,#f8fbff 83%);
    box-shadow:0 -2cqw 5cqw #536a861f; }
  .ks-light .ks-floor::after { content:""; position:absolute; inset:auto 0 0; height:4.8cqw;
    border-top:.45cqw solid #fff; background:linear-gradient(101deg,#dae0e9,#abbace 98%); }
  .ks-light .ks-step { position:absolute; left:2%; right:2%; bottom:21%; border-top:.35cqw solid white;
    background:linear-gradient(#fbfcff 0 7cqw,#e1e7ee 7.1cqw,#acb9ca 8cqw,#e8edf5);
    box-shadow:0 2cqw 4cqw #11263c30; }
  .ks-light .kit-object { filter:drop-shadow(.3cqw .8cqw .67cqw #1a2f4d42); }
  /* The spotlight follows the featured equipment. The other devices share
     the same floor, rather than sitting in isolated thumbnail frames. */
  .kit-stage.ks-focus {
    --ks-accent:#78d7ff; --ks-muted:#d5e7ff;
    background:radial-gradient(ellipse 62% 62% at var(--ks-spot,75%) 65%,#e0f6ff,#89b6e8 25%,#1e5995 54%,transparent 86%),
      linear-gradient(140deg,#060f21,#11294b 60%,#061022);
  }
  .ks-focus .kit-heading::before { width:10cqw; height:.65cqw; transform:skew(-35deg);
    background:linear-gradient(90deg,var(--kit-accent,var(--ks-accent)) 73%,transparent 73% 77%,#66a7f8 77% 88%,transparent 88% 92%,#427ace 92%); }
  .ks-focus::before { content:""; position:absolute; inset:0;
    background:linear-gradient(#07152e08,#06163091 48%,transparent 66%); }
  .ks-focus .ks-value, .ks-focus .ks-fact { text-shadow:0 .25cqw .7cqw #09264a80; }
  .ks-focus .ks-back { inset:22% auto auto calc(var(--ks-spot,75%) - 43%); width:86%; height:86%;
    border:.22cqw solid #bef2ff55; border-radius:50%;
    box-shadow:0 0 2.5cqw #9dedff42,inset 0 0 3cqw #9dedff44,0 0 0 2.5cqw #9dedff0f,
               0 0 0 5cqw #9dedff12,0 0 0 8.4cqw #9dedff0a; mask-image:linear-gradient(transparent,#000 25%); }
  .ks-focus .ks-floor { inset:var(--ks-floor) 0 0;
    background:radial-gradient(ellipse 74% 95% at var(--ks-spot,75%) -2%,#dcf6ff 4%,transparent 75%),
      linear-gradient(#688db8,#254871 73%,#122844); border-top:.18cqw solid #d5f5ffbf; }
  .ks .ks-scene { position:absolute; inset:0; background:linear-gradient(#080d18ed,#111b29ad 26%,transparent 61%); }
  .ks-light .ks-scene { background:linear-gradient(#fffffff2,#ffffffe0 27%,transparent 64%); }
  .ks .ks-paper { position:absolute; inset:var(--ks-paper) 0 0; background:linear-gradient(transparent,#fff 8%); }
  .ks .ks-paper ~ .kit-object { filter:none; }
  .ks .ks-paper ~ .kit-object::before { display:none; }
`;

function heading(card,env,skin,units,wide) {
  const title=(card.title||'').trim().replace(/会议室会议(?=扩声(?:套装|系统|方案)$)/,'会议室');
  const sub=(card.subtitle||'').trim().replace(/^\d+ 款设备\s*·\s*共 \d+ 件$/,'');
  if (!title && !sub) return {html:'',bottom:env.logoHtml?12:5};
  const top=env.logoHtml?12:wide && env.square?11:6.5;
  const lines=title.split('\n').map(v=>v.trim()).filter(Boolean);
  if (lines.length>3) lines.splice(0,lines.length,lines.join(' '));
  if (wide && !sub && !title.includes('\n') && title.split(' · ').length===2) {
    lines.splice(0,1,...title.split(' · '));
  }
  const base=skin==='focus'?10.4:9.4;
  const longest=Math.max(1,...lines.map(units));
  const breaks=lines.length===1?Math.ceil(longest/26):1;
  const font=Math.min(base,83*breaks/longest,21/Math.max(1,lines.length,breaks));
  const rows=sub.split('\n').map(v=>v.trim()).filter(Boolean);
  const rowHeight=(values,size)=>values.reduce((n,row)=>
    n+Math.ceil(Math.max(1,units(row))*size/83)*size*1.48,0);
  const cap=3.2+lines.length*breaks*font*1.15+(sub?2.3:0);
  let text=Math.min(wide?4.4:3.85,Math.max(3.2,83/Math.max(1,...rows.map(units))));
  // Keep normal hand-edited breaks. Reflow exceptionally long pasted
  // copy rather than draw over equipment or truncate a measurement.
  if (top+cap+rowHeight(rows,text)>59) {
    rows.splice(0,rows.length,rows.join(' '));
    while (text>2.35 && top+cap+rowHeight(rows,text)>59) text-=.1;
  }
  let height=cap+rowHeight(rows,text);
  const copy=rows.map((line,j)=>{
    const fact=wide && rows.length===1 && units(line)<=22 && line.match(/^(.+?)  (\S.*)$/);
    if (fact) {
      const size=Math.min(env.square?9:7.4,82/units(fact[2]));
      height+=size*1.18+.45;
      return env.escape(fact[1])+'<span class="ks-value" style="--ks-size:'+size+'cqw">'+env.escape(fact[2])+'</span>';
    }
    const value=env.escape(line);
    return j===rows.length-1 && (j || /\S  \S/.test(line))?'<span class="ks-fact">'+value+'</span>':value;
  });
  const html='<div class="kit-heading" style="top:'+top+'%">'+
    (title?'<div class="kit-title" style="font-size:'+font+'cqw">'+env.escape(lines.join('\n'))+'</div>':'')+
    (sub?'<div class="kit-sub" style="font-size:'+text+'cqw">'+copy.join('<br>')+'</div>':'')+'</div>';
  return {html,bottom:Math.min(62,top+height+3)};
}

// Arrange isolated microphone units along a receding diagonal. Only the
// negative space around the necks can overlap. Never mirror a photograph.
function microphones(items,box,env,draw,close) {
  const {x,y,w,h}=box, count=items.length;
  const reach=Math.min(w*.43,w*.155*(count-1));
  const ratio=Math.max(...items.map(i=>i.r));
  const recession=Math.min(close ? .22 : .16,(count-1)*2.7/h);
  const height=Math.min(h,(w-reach)/(1-recession)/ratio,w/ratio);
  const occupied=height*(1-recession)*ratio+reach;
  let html='';
  for (let j=count-1;j>=0;j--) {
    const item=items[j], t=j/Math.max(1,count-1);
    const floor=y+h-t*Math.min(height*recession,(count-1)*2.8);
    const size=Math.min(floor-y,height*(1-t*recession));
    const width=size*item.r;
    html+=draw.object(item,x+(w-Math.max(height*ratio,occupied))/2+reach*t,floor-size,width,size,env);
  }
  return html;
}

// A repeated isolated speaker can recede behind its matching front unit.
// Separate models and already-composed photographs never overlap here.
function speakers(items,box,env,draw) {
  if (items.length<2) return draw.stack(items,box,env);
  const {x,y,w,h}=box, n=items.length, step=n===2 ? .71 : .55;
  const size=Math.min(h/(1/items[0].r+.09*(n-1)),w/(1+(n-1)*step));
  let html='';
  for (let j=n-1;j>=0;j--) {
    const width=size*(1-j*.045), height=width/items[j].r;
    html+=draw.object(items[j],x+j*step*size,y+h-height-size*.125*j,width,height,env);
  }
  return html;
}

function meeting(kit,box,skin,env,draw,focus) {
  const {tall,rack,small}=kit;
  const seats=tall.slice().sort((a,b)=>Number(/主席/.test(b.role))-Number(/主席/.test(a.role)));
  const {x,y,w,h}=box, floor=y+h;
  if (skin==='light' && !env.hasScene) {
    // In the light template the array runs along the top of the console.
    // Set the console width from its total measured height, not the count.
    const depth=rack.reduce((v,i)=>v+1/i.r,0);
    const width=Math.min(w,(h*.58)/depth);
    const height=width*depth;
    const span=small.length?Math.min(w*(small.length>1 ? .4 : .3),(h-height)*small.length):0;
    const row={x,y,w:w-span,h:h-height-1};
    const step=small.length || width<w*.9 ? '<div class="ks-step" style="top:'+(floor-height-4)+'%"></div>' : '';
    return step+draw.stations(seats,row,env)+
      speakers(small,{x:x+w-span,y,w:span,h:row.h},env,draw)+
      draw.rackGroup(rack,{x,y:floor-height,w,h:height},env);
  }
  if (skin==='focus') {
    // A close view leads on the right. Set back the other stations as a
    // second row; everything on the left still has a continuous footprint.
    const bank={x,y,w:small.length?43:49,h:h-6};
    const height=Math.min(h,focus?60:52,53/seats[0].r);
    const width=height*seats[0].r;
    const depth=rack.reduce((v,i)=>v+1/i.r,0);
    if (seats.length>1) bank.w=Math.min(bank.w,bank.h*.68/depth);
    const back={...bank,y:y+1,h:bank.h-1-bank.w*depth};
    return (seats.length>1?draw.stations(seats.slice(1),back,env):'')+draw.rackGroup(rack,bank,env)+
      draw.object(seats[0],x+w-width,floor-height,width,height,env)+
      speakers(small,{x:small.length>1?33:39,y:floor-18,w:small.length>1?31:21,h:19},env,draw);
  }
  if (rack.length===1 && !small.length && seats.length>=3) {
    const height=Math.min(w/rack[0].r,h*.45);
    return microphones(seats,{x:x+6,y,w:w-12,h:h-height+1},env,draw,false)+
      draw.rackGroup(rack,{x,y:floor-height,w,h:height},env);
  }
  const bank={x,y,w:rack.length<=2?55:49,h:h-7};
  const right={x:42,y,w:54,h};
  return draw.rackGroup(rack,bank,env)+microphones(seats,right,env,draw,focus)+
    speakers(small,{x:small.length>1?36:42,y:floor-18,w:small.length>1?30:18,h:20},env,draw);
}

// Free-standing units share a baseline. In the studio place the pair at
// opposite ends of the console. The light template reserves the rear tier.
function cabinetPair(pair,rack,box,skin,env,draw) {
  const {x,y,w,h}=box;
  const depth=rack.reduce((v,i)=>v+1/i.r,0);
  const side=rack.length && skin==='studio' && pair.every(i=>i.tall) && w*.48*depth<h*.85;
  const bank=side ? w*.48 : depth ? Math.min(w,h*.42/depth) : 0;
  const back=side?3:bank*depth;
  const span=(w-(side?bank:0)-2)/2;
  const tall=Math.min(h-back,span/Math.max(...pair.map(i=>i.r)));
  const stagger=skin==='focus'?Math.min(tall*.1,4):0;
  let html='';
  if (rack.length) {
    html=draw.rackGroup(rack,{x:x+(w-bank)/2,y:y+h-bank*depth,w:bank,h:bank*depth},env);
  }
  for (const [j,item] of pair.entries()) {
    const size=tall*(j?1:1-stagger*.025), width=size*item.r;
    const left=side?(j?x+w-width:x):x+w/2+(j?1:-width-1);
    html+=draw.object(item,left,y+h-back-size-(j?0:stagger),width,size,env);
  }
  return html;
}

// Product-only technical views keep every angle intact. A wide pair is not
// stacked as physical inventory. Each full face gets a separate baseline.
function arrange(kit,box,skin,env,draw,focus) {
  const {list,tall,rack,small,fan,multipleViews}=kit;
  const {x,y,w,h}=box;
  const isolated=list.every(i=>i.info?.isolated);
  if (fan && rack.length && isolated && rack.length<=5 && !multipleViews && small.length<=4 &&
      small.every(i=>i.speaker && i===small[0] && i.r>.9 && i.r<1.15)) {
    return meeting(kit,box,skin,env,draw,focus);
  }
  if (fan && tall.length===list.length && tall.length>1) {
    if (skin==='light' && tall.length<=3) return draw.stations(tall,box,env);
    return microphones(tall,box,env,draw,skin==='focus');
  }
  const upright=list.filter(i=>!i.wide);
  // Full originals may have their own background. A common upper row
  // avoids stacking opaque photos across controls or microphone stems.
  if (!isolated && rack.length && upright.length && upright.length<=6) {
    const depth=Math.min(h*.48,rack.reduce((s,i)=>s+w/i.r,0)+rack.length-1);
    const span=upright.reduce((s,i)=>s+i.r,0);
    const size=Math.min(h-depth-1,(w-upright.length+1)/span);
    let offset=x+(w-size*span-upright.length+1)/2;
    const top=upright.map(item=>{
      const image=draw.object(item,offset,y+h-depth-1-size,size*item.r,size,env);
      offset+=size*item.r+1;
      return image;
    });
    return top.join('')+draw.stack(rack,{x,y:y+h-depth,w,h:depth},env,{flat:true});
  }
  if (isolated && !multipleViews && upright.length===2 && upright.every(i=>!i.mic && !i.group) &&
      (skin!=='focus' || !rack.length)) {
    return cabinetPair(upright,rack,box,skin,env,draw);
  }
  if (!multipleViews && list.length>1 && skin==='focus' && (tall.length || small.some(i=>!i.group))) {
    const lead=tall[0] || small.find(i=>!i.group);
    const rest=list.slice();
    rest.splice(rest.indexOf(lead),1);
    const front=lead.r<1.45?53:60;
    const left={x,y,w:w-front-1,h:h-3};
    const right={x:x+w-front,y,w:front,h};
    return draw.stack(rest,left,env)+draw.stack([lead],right,env);
  }
  if (isolated && rack.length===list.length && !multipleViews && rack.length>1 && rack.length<=5) {
    return draw.rackGroup(rack,box,env);
  }
  return draw.stack(list,box,env,{flat:!isolated,gutter:multipleViews?4:1});
}

export function renderKitStyle(card,env,kit,draw) {
  const style=String(env.style||'').replace(/^ecom-/,'');
  if (!['kit-studio','kit-light','kit-focus'].includes(style)) return '';
  const skin=style.slice(4), {list,rack,tall}=kit;
  const focus=card.kitLayout==='focus';
  const paper=list.some(i=>(i.info?.pale || !i.use && !card.backgroundImage) && !i.info?.isolated);
  const wide=rack.length===list.length && list.length<=2;
  const title=heading(card,env,skin,draw.units,wide);
  const scene=env.image(card.backgroundImage,'shop-background','背景');
  // Carousel images stay square. Tighten detail slices around the actual
  // height of shallow front panels. The original stays in a square coordinate
  // system so dimensions, silhouettes and shadows are never stretched.
  const depth=wide?rack.reduce((s,i)=>s+91/i.r,0)+(kit.multipleViews?4:0):0;
  const compact=wide && !scene && !env.square;
  const height=compact?Math.min(100,Math.max(60,Math.ceil(title.bottom+depth+18))):100;
  const floor=scene?89:compact?height-11:wide?80:88;
  const box={x:4.5,y:title.bottom,w:91,h:floor-title.bottom};
  const spot=wide || list.length===1?'50%':'73%';
  const background=scene?scene+'<div class="ks-scene"></div>':
    '<div class="ks-back"></div><div class="ks-floor"></div>';
  return '<section class="shop-card '+(compact?'':'shop-card--square ')+'kit-stage ks ks-'+skin+'" data-kit-layout="'+
    (focus?'focus':'scene')+'"'+env.slice+' data-shop-style="'+style+'"'+
    ' style="aspect-ratio:100/'+height+';--ks-floor:'+((floor-(tall.length?16:11))*100/height)+
    '%;--ks-spot:'+spot+';--ks-paper:'+(title.bottom-4)+'%">'+
    background+'<div class="ks-set">'+(paper?'<div class="ks-paper"></div>':'')+
    arrange(kit,box,skin,{...env,hasScene:!!scene},draw,focus)+title.html+'</div>'+env.logoHtml+'</section>';
}
