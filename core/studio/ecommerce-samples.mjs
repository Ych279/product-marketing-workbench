// These illustrations belong to the program. A template preview must never
// pull photos, inventory, model names or claims from a selected product.
import fs from 'node:fs';
import { buildDesignPlan } from '../../workflows/ecommerce-detail/design-cards.mjs';
import { posterSet } from '../../workflows/ecommerce-detail/poster.mjs';
import { kitPhotoInfo } from '../../workflows/ecommerce-detail/kit-photo.mjs';

const equipment = [
  ['chair','mic','MX-10','会议话筒',3,'拾音指向','心形'],
  ['host','other','DX-40','会议主机',1,'输入通道','四路'],
  ['amp','amp','AX-20','功率放大器',1,'信号输入','平衡输入'],
  ['speaker','speaker','CX-60','吸顶音箱',2,'单元尺寸','6.5 英寸'],
];
let meeting, speakers;
async function conferenceArt() {
  const {conferencePhoto} = await import('./conference-art.mjs');
  return new Map(await Promise.all(equipment.map(async ([kind])=>{
    const bytes = conferencePhoto(kind);
    return [kind+'.png',{url:'data:image/png;base64,'+bytes.toString('base64'),info:await kitPhotoInfo(bytes)}];
  })));
}
function speakerArt() {
  return new Map(['pair.svg','amber.svg','slate.svg'].map(file=>{
    const bytes=fs.readFileSync(new URL('./shop-art/'+file,import.meta.url));
    return [file,{url:'data:image/svg+xml;base64,'+bytes.toString('base64')}];
  }));
}

export async function ecommerceSample(template, mode) {
  const kit = template.layout.startsWith('kit-');
  const series = !kit && mode==='series';
  const title = kit?'会议室扩声套装':series?'桌面音箱系列':'桌面有源音箱';
  const model = kit?'DEMO-K':series?'DEMO-S':'DESK DUO';
  const spec = {meta:{title,model},sections:[]};
  const images = kit ? await (meeting ??= conferenceArt().catch(error=>{ meeting=null; throw error; }))
    : (speakers ??= speakerArt());
  if (!kit && !series) {
    const cards = posterSet({image:'pair.svg',title,model,tags:['双单元','桌面近场'],
      features:[
        {title:'高低音分频',description:'高音与中低音单元独立布局'},
        {title:'为桌面聆听而设计',description:'左右声道分置，适合书桌近距离聆听'},
        {title:'圆角箱体',description:'金属饰圈搭配细纹面板'},
      ]});
    for (const card of [...cards.main,...cards.detail]) {
      if (card.scene==='focus') card.items[0].image='amber.svg';
      if (card.scene==='tech') card.items[0].image='slate.svg';
      if (card.scene==='extras') {
        card.title='两款振膜配色';
        card.subtitle='琥珀金与石墨灰';
        card.tags=[];
        card.items[0].image='amber.svg';
        card.items.push({image:'slate.svg',role:'细节图'});
      }
    }
    spec.ecommerce = {version:1,enabled:true,target:'both',size:1000,category:'speaker',includeTable:false,
      specs:[{group:'单元配置',name:'扬声器结构',value:'两分频'},{group:'箱体设计',name:'面板工艺',value:'细纹面板'}],...cards};
  } else {
    const members=[],assets=[],facts=[];
    const rows = kit ? equipment : [
      ['amber','speaker','Desk A','桌面音箱',null,'振膜配色','琥珀金'],
      ['slate','speaker','Desk S','桌面音箱',null,'振膜配色','石墨灰'],
    ];
    for (const [id,category,model,title,quantity,name,value] of rows) {
      members.push({id,category,model,title,...(kit && {quantity})});
      const file=id+(kit?'.png':'.svg'), info=images.get(file).info;
      assets.push({id,productId:id,file,name:file,width:info?.sourceWidth||444,height:info?.sourceHeight||656});
      facts.push({id:'F'+id,productId:id,model,group:title,name,value,unit:'',condition:''});
      if (series) facts.push({id:'D'+id,productId:id,model,group:title,name:'低音单元',
        value:id==='amber'?'4 英寸':'5 英寸',unit:'',condition:''});
    }
    spec.ecommerce=buildDesignPlan({members,assets,facts,category:kit?'kit':'series',title,model,
      layout:template.layout,templateId:template.id,sections:[],brief:{requirements:title}},{count:6,target:'both'});
  }
  return {spec,images};
}
