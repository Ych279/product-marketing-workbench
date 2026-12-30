import fs from 'node:fs';
import { products, stack, object, deskGroup, rackGroup, stations } from './kit-display.mjs';

// All positions are in units of the canvas width. The only source for an
// object is an original photo owned by the current product.
const units=text=>Array.from(text||'').reduce((n,c)=>n+(/[^\x00-\xff]/.test(c)?1:.67),0);
const css=`
.shop-card.vp{background:#fff;color:#18212b;isolation:isolate;line-height:1.35}
.vp .vp-art{position:absolute;left:0;top:0;width:100%;height:100cqw}
.vp .vp-environment{position:absolute;inset:0;background-size:cover;background-position:center 72%}
.vp.vp-scene-linen{background:linear-gradient(122deg,#faf9f7 0%,#eeeae4 61%,#e0d9d0)}
.vp.vp-scene-studio{background:radial-gradient(ellipse 78% 32% at 52% 79%,#fff,#e4e9ed 89%,transparent),linear-gradient(125deg,#f9fafb,#ccd5dd)}
.vp.vp-dark{color:white;background:radial-gradient(ellipse at 72% 73%,#38424d 0%,#151e2b 54%,#080f1a)}
.vp .vp-veil{position:absolute;inset:0;background:linear-gradient(176deg,rgba(8,13,18,.91) 0%,rgba(10,15,22,.73) 26%,rgba(15,19,28,.14) 60%,rgba(5,9,15,.06) 95%)}
.vp .vp-copy,.vp .vp-flow,.vp .vp-data{position:absolute;left:5.5%;width:89%;font-weight:500;padding-bottom:.45cqw}
.vp .vp-title{font-weight:900;letter-spacing:-.035em;line-height:1.22;white-space:nowrap}
.vp .vp-sub{font-size:3.95cqw;line-height:1.4;letter-spacing:.01em;margin-top:1.65cqw;overflow-wrap:anywhere;text-wrap:pretty;opacity:.91}
.vp.vp-pdd .vp-title{letter-spacing:-.025em}
.vp .vp-data{display:grid;grid-template-columns:repeat(var(--count),minmax(0,1fr));border-top:.17cqw solid #8993a066;padding-top:2.6cqw}
.vp .vp-point{overflow-wrap:anywhere;font-size:3.45cqw;line-height:1.33;padding-right:1cqw}
.vp .vp-point+.vp-point{border-left:.15cqw solid #8993a080;padding-left:2cqw}
.vp .vp-point b{display:block;font-weight:800;letter-spacing:-.025em;margin-top:.8cqw;color:#86521e}
.vp.vp-dark .vp-point b,.vp.vp-dark .vp-flow svg{color:#f6cc94}
.vp.vp-pdd:not(.vp-dark) .vp-point b{color:#aa3f20}
.vp .vp-flow{display:flex;justify-content:space-around;align-items:center;line-height:1.25;font-size:3.5cqw}
.vp .vp-flow span{text-align:center}
.vp .vp-flow svg{width:7cqw;height:7cqw;display:block;margin:0 auto 1.25cqw;color:#915a20}
.vp .vp-flow i{height:2cqw;width:2cqw;transform:rotate(-45deg);border-bottom:.25cqw solid;border-right:.25cqw solid;opacity:.6}
.vp .vp-wave{position:absolute;bottom:9%;width:100%;opacity:.66;left:0}
.vp .vp-zoom{position:absolute;left:5%;width:90%;display:grid;grid-template-columns:1fr 1fr;gap:3cqw}
.vp .vp-zoom .vp-cut{position:relative;overflow:hidden;border-radius:1.6cqw;outline:1px solid #65738332;background:#60728618}
.vp .vp-zoom img{display:block;width:100%;height:100%;object-fit:cover;object-view-box:var(--panel);object-position:var(--side) center}
.vp .vp-zoom .vp-cut:first-child img{--side:7%}
.vp .vp-zoom .vp-cut:last-child img{--side:93%}
.vp .vp-zoom .vp-cut:after{content:"";position:absolute;inset:0;box-shadow:inset 0 0 1.4cqw #18212b26}
.vp .vp-point.vp-emphasis b{line-height:1.33;font-weight:900}
.vp .vp-ground{position:absolute;inset:auto 0 0;height:31%;background:linear-gradient(176deg,transparent 18%,#ffffff45 60%,#90939a1c)}
.vp.vp-dark .vp-ground{background:linear-gradient(175deg,transparent 15%,#879aaa21 42%,#0b111960)}
.vp.vp-clean .kit-object{filter:none}.vp.vp-clean .kit-object:before{display:none}
.vp .kit-object img{border:0;border-radius:0;box-shadow:none}
.pdp-canvas:has(.vp) [data-slice="shop-specs"] .spec-group__head{background:#eff1f3;color:#212831;font-size:3.7cqw}
.pdp-canvas:has(.vp) [data-slice="shop-specs"] .sec-eyebrow{display:none}
`;
export function visualCss(sections) {
  return css+(sections.some(sec=>sec.card?.visual?.scene==='meeting') ?
    fs.readFileSync(new URL('./meeting-stage.css',import.meta.url),'utf8') : '');
}

function flow() {
  const icons=[
    'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M8 22h8',
    'M5 3v6m0 4v8M12 3v11m0 4v3M19 3v3m0 4v11M3 9h4v4H3zM10 14h4v4h-4zM17 6h4v4h-4z',
    'M2 9v6M7 6v12M12 2v20M17 6v12M22 9v6',
    'M4 3h16v18H4zM10 7h4M8 14a4 4 0 1 0 8 0a4 4 0 1 0-8 0'
  ];
  return icons.map((p,i)=>'<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.6"><path d="'+p+'"/></svg>'+['拾音','处理','放大','扩声'][i]+'</span>').join('<i></i>');
}
function waveform(dark) {
  const lines=[];
  for(let i=0;i<21;i++) {
    lines.push('M-5 '+(26+i*.29)+' C27 '+(4+i*1.9)+' 32 '+(60-i*2.6)+' 60 24 S82 '+(7+i*1.35)+' 105 '+(15+i*.81));
  }
  return '<svg class="vp-wave" viewBox="0 0 100 48"><path d="'+lines.join(' ')+'" fill="none" stroke="'+(dark?'#ecc08a':'#a47e4a')+'" stroke-width=".083"/></svg>';
}
function placement(list,box,env,layout,clean,scene) {
  const rack=list.filter(i=>i.wide), tall=list.filter(i=>i.tall), compact=list.filter(i=>!i.wide&&!i.tall);
  const flow=layout==='flow';
  if (clean || layout==='white') return stack(list,box,env,{flat:true,center:true});
  const fan=tall.length>0 && tall.length<=6 && tall.every(i=>i.mic && !i.group);
  if (fan && rack.length && rack.length<=5 && compact.length<=1 && box.h>=32) {
    if (!flow && layout!=='hero' && rack.length===1 && !compact.length && tall.length<=2) {
      const base=box.y+box.h;
      let result=rackGroup(rack,{x:4,y:box.y,w:53,h:box.h-6},env);
      for(let i=tall.length-1;i>=0;i--) {
        const seat=tall[i], x=tall.length===1?46:39+23*i;
        const h=Math.min(box.h-i*6,(i===0?49:33),(tall.length===1?49:i===0?36:33)/seat.r);
        result+=object(seat,x,base-h-i*6,h*seat.r,h,env);
      }
      return result;
    }
    if (!flow && layout!=='hero') return deskGroup(tall,rack,compact,box,env,true);
    const bottom=box.y+box.h;
    const bank={x:44,y:box.y,w:52,h:box.h-8};
    let art=rackGroup(rack,bank,env);
    if (compact.length) {
      const speaker=compact[0];
      const h=Math.min(22,box.h*.45,26/speaker.r), w=h*speaker.r;
      art+=object(speaker,94-w,bottom+1-h,w,h,env);
    }
    const seats=tall.slice().sort((a,b)=>Number(/主席/.test(b.role))-Number(/主席/.test(a.role)));
    for(let j=seats.length-1;j>=0;j--){
      const k=j/Math.max(1,seats.length-1), item=seats[j];
      const reach=Math.min(30,(seats.length-1)*7.6);
      const x=3.4+reach*k;
      const y=bottom-Math.min(13,reach*.45)*k;
      const h=Math.min(y-box.y,Math.min(40-18*k,56-x)/item.r,(flow?36:48)*(1-.41*k));
      art+=object(item,x,y-h,h*item.r,h,env);
    }
    return art;
  }
  if (fan && tall.length===list.length && tall.length>1) return stations(tall,box,env);
  if (rack.length>1 && rack.length===list.length && layout==='hero') return rackGroup(rack,box,env);
  if (compact.length===1 && rack.length===1 && !tall.length && layout!=='gallery') {
    const piece=compact[0], base=rack[0];
    const w=Math.min(82,(box.h-1)/(.69/piece.r+1/base.r));
    const y=box.y+box.h-w/base.r;
    return object(piece,52-.345*w,y-.69*w/piece.r-1,.69*w,.69*w/piece.r,env)+object(base,50-w/2,y,w,w/base.r,env);
  }
  if (list.length===1) {
    const item=list[0];
    const w=Math.min(box.w,box.h*item.r),h=w/item.r;
    const y=box.y+(box.h-h)*(scene?.92:layout==='signal'?.58:.61);
    return object(item,50-w/2,y,w,h,env);
  }
  return stack(list,box,env,{center:!scene,gutter:3});
}

export function renderVisual(card,env) {
  const {escape:e,src,id,logoHtml,square}=env;
  const {layout,platform,scene,metrics,parts,feature,plate,framing}=card.visual;
  const white=layout==='white', hero=layout==='hero';
  const image=(file,cls,alt)=>'<img class="'+cls+'" src="'+e(src(file))+'" alt="'+e(alt)+'">';
  const art={...env,image};
  const {list}=products({...card,kitLayout:white?'white':hero?'scene':'focus',
    items:parts.map(p=>({...p,quantity:hero || white || layout==='flow'?p.quantity:1}))},art);
  const clean=list.some(i=>!i.info?.isolated);
  const backdrop=!white && !clean && (plate || card.backgroundImage || scene==='meeting');
  const dark=!white && !clean && (!!backdrop || scene==='ink');
  const classes=['shop-card','vp','vp-'+platform,square?'vp-main':'vp-detail',white?'kit-white':'vp-'+layout,
    clean?'vp-clean':dark?'vp-dark':'',!white && !clean?'vp-scene-'+scene:''].join(' ');
  let body='',top=4;
  if (!white) {
    if (backdrop) {
      body+=plate || card.backgroundImage ? '<img class="shop-background" src="'+e(plate||src(card.backgroundImage))+'" alt="">' : '<div class="vp-environment"></div>';
      body+='<div class="vp-veil"></div>';
    } else if (!clean) body+='<div class="vp-ground"></div>';
    if(layout==='signal'&&!clean) body+=waveform(dark);
    const start=logoHtml?12:6;
    const size=Math.min(hero?9.3:platform==='pdd'?8.6:7.8,87/Math.max(1,units(card.title)));
    body+=logoHtml+'<div class="vp-copy" style="top:'+start+'cqw"><div class="vp-title" style="font-size:'+size+'cqw">'+e(card.title)+'</div>'+
      (card.subtitle?'<div class="vp-sub">'+e(card.subtitle)+'</div>':'')+'</div>';
    top=start+size*1.22+(card.subtitle?1.65+5.54*Math.ceil(units(card.subtitle)/20):0)+4.3;
    if (layout==='flow') {
      body+='<div class="vp-flow" style="top:'+top+'cqw">'+flow()+'</div>';
      top+=16.6;
    }
    if (metrics.length) {
      const n=metrics.length, space=89/n-3.6;
      let height=0;
      body+='<div class="vp-data" style="top:'+top+'cqw;--count:'+n+'">';
      for (const {name,value} of metrics) {
        const key=(feature?feature+' · ':'')+name;
        const emphasize=n===1 && layout==='metrics' && units(value)<=8 && top<35;
        const fs=Math.max(3.7,Math.min(emphasize?9.4:6,space/units(value)));
        const rows=(str,px)=>Math.ceil(units(str)/Math.max(1,Math.floor(space/px)-1));
        height=Math.max(height,rows(key,3.45)*4.6+.8+rows(value,fs)*fs*1.33);
        body+='<div class="vp-point'+(emphasize?' vp-emphasis':'')+'">'+e(key)+'<b style="font-size:'+fs+'cqw">'+e(value)+'</b></div>';
      }
      body+='</div>';
      top+=height+7;
    }
  }
  const wide=list.every(i=>i.wide);
  if (square && layout==='focus' && !backdrop && !metrics.length && list.length===1 &&
      list[0].r>=4 && list[0].info?.isolated && list[0].info?.coverage>.78 && list[0].info?.subjectWidth>=810) {
    const panel=list[0];
    const height=Math.min(25,188/panel.r);
    body+='<div class="vp-zoom" style="top:'+(top+3)+'cqw;height:'+height+'cqw;--panel:inset('+e(panel.info.inset)+')">'+
      [1,2].map(()=>'<div class="vp-cut">'+image(panel.image,'','面板局部')+'</div>').join('')+'</div>';
    top+=height+8;
  }
  const h=square?100:Math.min(113,Math.max(top+(wide?Math.min(62,32+12*(list.length-1)):58),hero||backdrop?94:wide?68:86));
  if (h-top<25) throw new Error('画面文字过多，请减少参数或精简文案。');
  const pad=white?(framing==='close'?2:6):hero?3.6:layout==='gallery'?7:4.8;
  const box={x:pad,y:white?pad:top,w:100-2*pad,h:white?h-2*pad:h-top-(backdrop?9:7)};
  body+='<div class="vp-art">'+placement(list,box,art,layout,clean,!!backdrop)+'</div>';
  return '<section class="'+classes+'" data-slice="'+e(id)+'" style="aspect-ratio:100 / '+h+'">'+body+'</section>';
}
