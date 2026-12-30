// Display names only. The plan keeps the original model for product ownership,
// counts, conflicts and future edits. Shared by Studio and the local renderer.
const kinds = {speaker:'音箱',amp:'功放',mic:'话筒',display:'显示屏'};
const views = /正面|背面|反面|侧面|视图|俯视|仰视|正视|背视|特写|角度|前面板|后面板|展示|示意|效果图|主图|详情图|细节|产品图|图片|待确认|主商品|套装成员|内置部件|随箱配件|选配|场景道具|型号|^(?:设备|其他|产品|商品|主体|配件|接口|面板|整机)$/;
const counted = /^(.+?)\s+×\s+[1-9]\d?$/;
function countedModel(item) {
  const caption=item.caption?.trim();
  const model=caption?.match(counted)?.[1];
  if (model) return model;
  // Treat compact legacy captions as counts only when the stored quantity
  // agrees and the left side looks like an identifier, not a dimension.
  const match=caption?.match(/^([a-z][a-z0-9._+-]*\d[a-z0-9._+-]*)\s*×\s*([1-9]\d?)$/i);
  return match && Number(match[2])===item.quantity ? match[1] : undefined;
}

export function kitNames(plan,tableRows=[]) {
  const names=new Map();
  if (plan?.category!=='kit') return names;
  const items=[...(plan.main||[]),...(plan.detail||[])].flatMap(card=>card.items||[]);
  const add = model => {
    if (model && !names.has(model)) names.set(model,'');
  };
  // Bare captions may be custom prose. Only counted captions or an exact
  // match to a known specification can introduce a model.
  for (const item of items) add(countedModel(item));
  for (const row of plan.specs||[]) add(row.model?.trim());
  if (plan.includeTable!==false) for (const row of tableRows) add(row.model?.trim());
  const scores=new Map();
  for (const item of items) {
    const caption=item.caption?.trim();
    const model=countedModel(item) || caption;
    if (!names.has(model)) continue;
    const role=item.role?.trim() || '';
    const usable=/^[\p{Script=Han}a-zA-Z0-9 +()（）.-]{2,32}$/u.test(role) && /\p{Script=Han}/u.test(role) &&
      !views.test(role) && !names.has(role) && kitCopy(role,names)===role;
    const kind=Object.hasOwn(kinds,item.kind) ? kinds[item.kind] : '';
    const name=usable ? role : kind;
    const score=usable ? (Object.values(kinds).includes(role) ? 2 : 3) : 1;
    if (name && !names.has(name) && score>(scores.get(model)||0)) {
      names.set(model,name);
      scores.set(model,score);
    }
  }
  const totals=new Map(), next=new Map();
  for (const name of names.values()) totals.set(name,(totals.get(name)||0)+1);
  for (const [model,name] of names) {
    if (name && totals.get(name)===1) continue;
    const base=name || '设备';
    let n=next.get(base)||0;
    while (names.has(base+' '+(++n))) { /* Skip labels identical to a model. */ }
    next.set(base,n);
    names.set(model,base+' '+n);
  }
  return names;
}

const escape = s => s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
export function kitCopy(text,names) {
  if (!text || !names?.size) return text || '';
  const models=[...names.keys()].filter(Boolean).sort((a,b)=>b.length-a.length);
  if (!models.length) return text;
  const pattern=new RegExp('(?<![a-z0-9_.+-])(?:'+models.map(escape).join('|')+')(?![a-z0-9_.+-])','gi');
  return text.split('\n').map(line=>{
    const masked=line.replace(pattern,(model,offset)=>{
      // A number, unit or ordinary word can itself be a model. Only strip
      // those in an explicit model position, never from a measurement.
      const before=line.slice(0,offset).trim(), after=line.slice(offset+model.length).trim();
      const identifier=/[a-z]/i.test(model) && /[\d_-]/.test(model);
      const standalone=(!before && (!after || /^[·•|]/.test(after))) || (!after && /[·•|]$/.test(before));
      if (!identifier && !standalone && !/型号\s*[:：]?$/.test(before)) return model;
      return '\0';
    });
    if (!masked.includes('\0')) return line;
    return masked.replace(/(?:设备|产品|商品)?型号\s*[:：]?\s*(?=\0)/g,'')
      .replace(/[（(【[]\s*\0\s*[）)】\]]/g,'\0')
      .replace(/^[\s\0·•|:：、，,\/]+|[\s\0·•|:：、，,\/]+$/g,'')
      .replace(/\s*\0\s*/g,' ').trim();
  }).filter(line=>line.trim()).join('\n');
}
