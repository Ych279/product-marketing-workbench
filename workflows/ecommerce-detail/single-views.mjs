// Browser-safe and shared by the local editor and automatic single-product design.
export const finished = asset => /(?:主图|成图|轮播|海报|详情图|banner)[ _-]*\d*/i.test(asset.name || '');

// Identify angles only within the inspected single product. A directory can
// also contain scenery, complete posters, accessories and unrelated models.
const angles = [
  ['tech', /接口|接线|端口|ports?|connectors?/i],
  ['rear', /后视|后面板|背面|反面|背视|rear|back/i],
  ['focus', /特写|细节|局部|detail|close[-_ ]?up/i],
  ['side', /侧面|侧视|斜视|俯视|侧拍|侧图|side|angle|profile/i],
  ['front', /正面|正视|主视图|主商品|整机|前面板|front|hero/i],
];
const nonSubject=/道具|赠送|配件|附件|赠品|随箱|包装|遥控|线材|电源线|场景|背景|底图素材|海报|拼图|合照|尺寸图|标注图|说明书|accessor|props?|banner|poster|background|scene|logo|packaging/i;
export function singleViews(ctx,images) {
  const hero=ctx.spec?.sections?.find(s=>s?.type==='hero')?.image;
  const key=s=>String(s||'').normalize('NFKC').toLowerCase().trim();
  const model=key(ctx.model);
  const views=[];
  let primary, fallback;
  for (const asset of images) {
    if (finished(asset) || (asset.productId && asset.productId!==ctx.productId) ||
        (asset.model && key(asset.model)!==model)) continue;
    // The product's explicit binding outranks guesses about a name. In
    // particular, Excel imports, camera files and dates need no SKU token.
    if (hero && (asset.file===hero || asset.file==='images/'+hero)) primary=asset;
    const name=key(asset.name || asset.file.split('/').at(-1)).replace(/\.[^.]+$/,'')
      .replace(/white[-_ ]?(?:background|bg)/,'白底');
    if (nonSubject.test(name)) continue;
    const stem=model ? name.replace(model,(found,i)=>/[a-z0-9]/.test((name[i-1]||'')+(name[i+found.length]||'')) ? found : '') : name;
    const angle=angles.find(([,pattern])=>pattern.test(stem))?.[0];
    const white=/白底/.test(stem);
    if (!angle && !white) { fallback ??= asset; continue; }
    // An unrecognised model token makes the angle ambiguous. Do not add
    // that file as a second view based on a "front" or "detail" suffix.
    const other=angles.reduce((s,[,label])=>s.replace(label,''),stem).replace(/image|photo|view|product/g,'').trim();
    if (/[a-z]/.test(other)) continue;
    views.push({asset,angle,white:white && !['tech','focus','rear'].includes(angle)});
  }
  const white=views.find(v=>v.white)?.asset;
  const cover=primary || views.find(v=>v.angle==='front' && !v.white)?.asset || white || fallback || views[0]?.asset;
  if (!cover) return null;
  const selected=[{asset:cover}], seen=new Set([cover.digest || cover.file]);
  for (const view of views) {
    const id=view.asset.digest || view.asset.file;
    if (!view.angle || view.white || seen.has(id)) continue;
    selected.push(view);
    seen.add(id);
  }
  return {selected,white};
}

export function assignViews(set,{selected,white}) {
  const choices=selected.slice(1);
  const order={focus:['focus','side','front','tech','rear'],live:['side','front'],tech:['tech','rear','focus','side','front']};
  for (const [scene,priority] of Object.entries(order)) {
    const index=priority.map(angle=>choices.findIndex(v=>v.angle===angle)).find(i=>i>=0);
    if (index===undefined) continue;
    const [view]=choices.splice(index,1);
    for (const cards of [set.main,set.detail]) cards.find(c=>c.scene===scene).items[0].image=view.asset.file;
  }
  // Keep the white canvas bare. In the absence of a dedicated studio view,
  // keep the original cover; the template does not remove baked-in scenery.
  if (white) set.main.find(c=>c.scene==='white').items[0].image=white.file;
  const tray=[...new Set([...choices,...selected.slice(1)])].slice(0,3);
  for (const cards of [set.main,set.detail]) {
    const extras=cards.find(c=>c.scene==='extras');
    for (const {asset} of tray) extras.items.push({image:asset.file,role:'细节图'});
  }
}
