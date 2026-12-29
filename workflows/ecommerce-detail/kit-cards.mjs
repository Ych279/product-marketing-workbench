// Each member owns its photos and evidence. The saved plan uses ordinary shop
// cards and specifications, so it remains editable without an MCP connection.
const styles = {
  'ecom-flagship':   { colors:['#0c0f15','#171d28','#10141c'], gutter:5.5 },
  'ecom-conversion': { colors:['#18151b','#2b2021','#12141d'], gutter:3.5 },
  'ecom-clean-light':{ colors:['#eef2f7','#ffffff','#f5f7fa'], gutter:5 },
  'ecom-warm-story': { colors:['#251b15','#17120f','#312317'], gutter:6 },
  'ecom-stage-orange': { colors:['#30252a','#41271d','#122144'], gutter:5 },
};
const categories = {speaker:'音箱',mic:'话筒',amp:'功放',display:'显示屏',kit:'套装',other:'设备'};
const identity = /^(?:(?:设备|产品|商品)?(?:名称|型号|类别|品类|类型|品牌)|品名|sku|model|brand|category|product name)$/i;
const ranking = {
  speaker:/频率响应|频响|单元|灵敏度|声压|阻抗|frequency|sensitivity/i,
  amp:/功率|负载|失真|信噪比|power|thd|snr/i,
  display:/尺寸|分辨率|亮度|刷新率|resolution|brightness/i,
  mic:/拾音|指向|频段|灵敏度|频响|polar|sensitivity/i,
};
const units = s => s.replace(/[^\x00-\x7f]/g,'xx').length;
const key = s => s.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
const invalid = message => { throw Object.assign(new Error(message),{code:'INVALID_DESIGN',status:400}); };
const rank = a => /白底|正面|主商品|整机|front|hero/i.test(a.name) ? 0 :
  /接口|配件|特写|背面|海报|详情图|detail|back/i.test(a.name) ? 2 : 1;
const unverified = /随箱|装箱|赠送|赠品|标配|附送|随机附|包邮|质保|适配|兼容|[一二两三四五六七八九十百千万双]+(?:只|个|套|台|件|支|对|组|通道|路|声道)/i;

export function prepareKit(ctx,target,safe) {
  if (!Array.isArray(ctx.members) || !ctx.members.length || ctx.members.length>8 || ctx.category!=='kit') {
    invalid('套装应选择 1 至 8 个不同型号。');
  }
  const ids = new Set(), models = new Set();
  const members = ctx.members.map(member=>{
    const {id,model,category,quantity=1} = member || {};
    if (!id || ids.has(id) || typeof model!=='string' || !model.trim() || model.length>80 ||
        !safe(model) || models.has(key(model))) invalid('套装的设备编号与型号应明确且不重复。');
    if (!Number.isInteger(quantity) || quantity<1 || quantity>99) invalid('每款设备的搭配数量应为 1 至 99 的整数。');
    ids.add(id);
    models.add(key(model));
    const images = ctx.assets.filter(a=>a.productId===id).sort((a,b)=>rank(a)-rank(b));
    if (!images.length) invalid('套装缺少 ' + model + ' 的图片，不能借用其他型号的图片。');
    const facts = ctx.facts.filter(f=>f.productId===id);
    if (facts.some(f=>f.spec.model!==model)) invalid('设备与技术参数的型号不一致，请核对资料。');
    const specs = facts.filter(f=>!identity.test(f.label));
    if (target!=='main' && !specs.length) invalid('套装详情需为 ' + model + ' 至少保留一项技术参数。');
    const priority = f => ranking[category]?.test(f.label) ? 0 : 1;
    const highlights = specs.sort((a,b)=>priority(a)-priority(b))
      .map(f=>f.label + '  ' + f.value).filter(s=>units(s)<=70 && !/[\r\n]/.test(s));
    const role = categories[category] || categories.other;
    return {id,model,quantity,role,images,facts,highlights,caption:model+' × '+quantity};
  });
  for (const list of [ctx.assets,ctx.facts]) {
    if (list.some(item=>!ids.has(item.productId)) || new Set(list.map(item=>item.id)).size!==list.length) {
      invalid('请核对套装素材、技术参数编号与对应的设备。');
    }
  }
  const style = Object.hasOwn(styles,ctx.templateId) ? styles[ctx.templateId] : styles['ecom-flagship'];
  const title = typeof ctx.title==='string' && ctx.title.trim() && safe(ctx.title) &&
    !unverified.test(key(ctx.title)) && units(ctx.title)<=32 && !/[\r\n\p{N}]/u.test(ctx.title)
    ? ctx.title : '设备组合';
  // Keep the requested device order even if factIds interleaves models.
  return {...ctx,members,title,style,facts:members.flatMap(m=>m.facts)};
}

function photo(member,index=0) {
  return {image:member.images[index%member.images.length].file,role:'套装成员',caption:member.caption};
}

// Up to four devices use the existing auto-fit grid. Larger arrangements use
// free layers, centering incomplete rows beneath the title and optional logo.
function group(ctx,members,index) {
  const {gutter,colors} = ctx.style;
  const background = colors[index%colors.length];
  const title = index ? [...new Set(members.map(m=>m.role))].join(' · ') : ctx.title;
  const subtitle = index ? '' : members.length+' 款设备  ·  共 '+members.reduce((n,m)=>n+m.quantity,0)+' 件';
  const items = members.map(m=>photo(m));
  if (items.length<=4) return {type:'grid',title,subtitle,items,background};
  const top = ctx.hasLogo && !index ? 36 : 29;
  const columns = items.length<=6 ? 3 : 4;
  const width = (100-2*gutter)/columns, height = (98-top)/2;
  return {type:'free',title,subtitle,background,copyLeft:gutter,copyTop:ctx.hasLogo&&!index?12:gutter,
    items:items.map((item,i)=>{
      const slots = i<columns ? columns : items.length-columns;
      return {...item,x:50+(i%columns-(slots-1)/2)*width,y:top+(i<columns ? .5 : 1.5)*height,
        w:width-1.5,h:height-2};
    })};
}

function feature(ctx,m,index,detail,pass=0) {
  const {colors} = ctx.style;
  const lines = m.highlights.slice(pass,pass+(detail?3:1));
  if (units(lines.join(''))>108) lines.length=1;
  const title = pass && !lines.length ? m.role+' · '+['产品展示','外观展示','组合选型'][pass%3] : m.role;
  const items = [photo(m,pass)];
  if (pass && m.images.length>1) items.push({...photo(m,pass+1),caption:m.model});
  return {type:'grid',title,subtitle:lines.join('\n'),background:colors[index%colors.length],items};
}

export function autoKitCards(ctx,count,detail) {
  const {members} = ctx;
  const cards = [group(ctx,members,0)];
  const limit = detail ? members.length+1 : count;
  // A shorter carousel still gives each device space beyond the overview.
  let cursor = 0;
  while (cursor<members.length && cards.length<limit) {
    const width = Math.ceil((members.length-cursor)/(limit-cards.length));
    cards.push(width===1 ? feature(ctx,members[cursor],cards.length,detail) :
      group(ctx,members.slice(cursor,cursor+width),cards.length));
    cursor+=width;
  }
  while (cards.length<limit) {
    cards.push(feature(ctx,members[cursor%members.length],cards.length,false,Math.floor(cursor/members.length)));
    cursor++;
  }
  return cards;
}

export function customKitCards(ctx,input,detail,compile) {
  const seen = new Set(), counted = new Set();
  const cards = input.map((c,index)=>{
    if (!Array.isArray(c?.items) || c.items.length>16 || c.type==='section') invalid('套装请用当前型号的图片编号编排，不可引用原产品模块。');
    const owners = c.items.map(item=>{
      const asset = ctx.assets.find(a=>a.id===item?.asset);
      if (!asset) invalid('请使用本次套装中的图片素材编号。');
      return ctx.members.find(m=>m.id===asset.productId);
    });
    const shown = [...new Set(owners)];
    const facts = shown.flatMap(m=>m.facts);
    const fact = c.fact===undefined ? null : facts.find(f=>f.id===c.fact);
    if (c.fact!==undefined && !fact) invalid('仅可引用画面中对应型号已勾选的技术参数。');
    // Do not use pooled evidence. A fact always prints with its own model,
    // while unqualified features require a single pictured model.
    const literals = [ctx.model,...shown.map(m=>m.model)].filter(Boolean).map(key)
      .filter(s=>!(/^\d+$/.test(s))).sort((a,b)=>b.length-a.length);
    const evidence = shown.length===1 ? key(facts.map(f=>f.caption).join(' ')) : '';
    const byLength = ctx.members.slice().sort((a,b)=>key(b.model).length-key(a.model).length);
    for (const text of [c.title,c.subtitle,...c.items.map(it=>it.role)]) {
      if (typeof text!=='string') continue;
      let value = key(text);
      if (unverified.test(value)) invalid('请核对搭配数量，不要虚构兼容性或随箱承诺。');
      // Remove longer names first so SP-10 is never treated as SP-1.
      for (const m of byLength) {
        const model = key(m.model);
        if (!value.includes(model)) continue;
        if (!shown.includes(m) || fact && fact.productId!==m.id) invalid('画面文案和引用的技术参数请使用同一型号。');
        value = value.replaceAll(model,' ');
      }
    }
    const card = compile(c,{...ctx,facts,literals,evidence,hasLogo:ctx.hasLogo && index===0},detail);
    card.background ??= ctx.style.colors[index%ctx.style.colors.length];
    owners.forEach((m,i)=>{
      seen.add(m);
      if (card.type==='raw') return;
      counted.add(m);
      card.items[i].caption = owners.indexOf(m)===i ? m.caption : m.model;
    });
    return card;
  });
  for (const m of ctx.members) {
    if (!seen.has(m)) invalid((detail?'详情页':'主图')+'缺少套装型号 '+m.model+' 的图片。');
    if (m.quantity>1 && !counted.has(m)) invalid('请用分格或自由同框标明 '+m.model+' 的搭配数量。');
  }
  return cards;
}
