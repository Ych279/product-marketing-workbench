import { modelKey } from '../ecommerce-brief.mjs';
import { revision } from '../studio/review.mjs';
import { safeDesignLabel } from '../../workflows/ecommerce-detail/design-facts.mjs';
import { caption, invalid } from './design-source.mjs';
import { catalogMaterials } from './kit-catalog.mjs';

// A saved kit brief (including its locked models) never belongs to a series,
// even when a client reads an old catalog after changing the kit preferences.
export function seriesTarget({outputId,selection,exportStatus}) {
  return {outputId,selection,exportStatus};
}

function checkSources(products) {
  const categories=new Set(products.map(p=>p.category));
  if (categories.size!==1 || categories.has('kit') || categories.has('series')) {
    invalid('请选择同一品类的原始单品。套装和其他系列不能作为系列中的一个型号。','SERIES_CATEGORY');
  }
  // A matching class alone is not proof of a shared range. Known conflicts
  // have to be resolved in the source data, never by changing the display title.
  for (const [label,match] of [
    ['品牌',/^(?:品牌|产品品牌|商品品牌|brand)$/i],
    ['系列',/^(?:(?:产品|商品)?系列(?:名|名称)?|series)$/i],
  ]) {
    const values=new Set(products.flatMap(p=>[...p.facts,...(p.identityFields||[])]
      .filter(f=>match.test(f.name)).map(f=>modelKey(f.value))));
    if (values.size>1) invalid('所选产品的'+label+'记录不同，请核对原始资料。','SERIES_CONFLICT');
  }
}

export function combineSeries(catalog,seriesName,members,sources) {
  const title=typeof seriesName==='string' ? seriesName.trim() : '';
  if (!title || title.length>32 || !caption(title) || !safeDesignLabel(title) ||
      !/^[\p{L}\p{N}][\p{L}\p{N} .·_()（）+－-]*$/u.test(title) || /套装|组合套|系统套件|\b(?:kit|bundle)\b/i.test(title)) {
    invalid('请填写 1–32 字的公开系列名称，不含套装描述、路径或隐私信息。','SERIES_NAME');
  }
  if (!Array.isArray(members) || members.length<2 || members.length>8) {
    invalid('请明确选择同一系列的 2–8 个可选型号。','SERIES_MEMBERS');
  }
  const seen=new Set();
  const products=members.map(m=>{
    if (!m || typeof m!=='object' || Array.isArray(m) || Object.keys(m).length!==1 || typeof m.productId!=='string') {
      invalid('系列仅填写 productId，每款单独销售，请勿填写套装数量。','SERIES_MEMBERS');
    }
    const product=catalog.products.find(p=>p.id===m.productId);
    if (!product || seen.has(modelKey(product.model))) invalid('请按本次目录选择不重复的产品编号。','SERIES_MEMBERS');
    seen.add(modelKey(product.model));
    if (!product.assets.length) invalid(product.model+' 缺少能核对归属的原图，请补图后重试。','SERIES_IMAGE_REQUIRED');
    return product;
  });
  checkSources(products);
  const material=catalogMaterials(products.map(product=>({product})),sources);
  const digest=revision(JSON.stringify(['series',catalog.digest,title,material.members]));
  return {...material,digest,category:'series',title,model:'系列产品-'+digest.slice(0,8)};
}
