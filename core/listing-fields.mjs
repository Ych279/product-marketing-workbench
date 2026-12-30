import { loadWorkbenchConfig } from './config.mjs';
import { checkStoryboard, checkedScreen } from './visual-plan.mjs';
import { privateText } from './studio/assistant.mjs';
import { field, no } from '../workflows/kb-manager/store.mjs';
import { loadRulesPack } from '../workflows/pdp-generator/steps.mjs';
import { checkPowerRatings } from '../workflows/pdp-generator/power-check.mjs';
import { getSpecGroups } from '../workflows/ecommerce-detail/specifications.mjs';

const textFields = {
  title:[120,'商品标题'], subtitle:[120,'副标题'], description:[4000,'商品描述'],
  category:[160,'商品类目'], brand:[100,'品牌'], model:[100,'型号'],
  freight:[160,'运费模板'], afterSale:[500,'售后说明'],
};
const attributeFields = { name:[80,'属性名'], value:[300,'属性值'] };
const skuFields = {
  name:[100,'规格名'], code:[100,'商家编码'], price:[24,'售价'],
  groupPrice:[24,'拼团价'], stock:[24,'库存'],
};
const compact = s => s.normalize('NFKC').replace(/[\s\p{Default_Ignorable_Code_Point}]/gu,'').toLowerCase();
const object = (v,keys) => v && typeof v==='object' && !Array.isArray(v) && Object.keys(v).every(k=>keys.includes(k));
const checkedText = (v,max,label,multiline=false) => {
  const s = field(v,max,label).replace(/\r\n?/g,'\n');
  if (/[\u0000-\u0009\u000b-\u001f\u007f\p{Default_Ignorable_Code_Point}]/u.test(s) ||
      (!multiline && s.includes('\n')) || /<[/!a-z][^>]*>|^(?:=|javascript:|data:|file:)/im.test(s.normalize('NFKC'))) {
    no(label+'含控制字符、公式或网页代码，请改为纯文本。');
  }
  return s;
};
function columns(row, schema) {
  return Object.fromEntries(Object.entries(schema).map(([key,[max,label]])=>
    [key,checkedText(row[key],max,label,['description','afterSale'].includes(key))]));
}
function list(rows=[],schema,max,label) {
  if (!Array.isArray(rows) || rows.length>max || rows.some(row=>!object(row,Object.keys(schema)))) {
    no(label+'格式错误或超过 '+max+' 行。');
  }
  return rows.map(row=>columns(row,schema));
}

// A draft may still need the merchant's prices, fulfilment terms or SKU edits.
// Missing and zero must remain distinguishable, especially for stock.
export function normalizeListingFields(fields, platform) {
  if (!['jd','pdd'].includes(platform)) no('请选择京东或拼多多。');
  if (!object(fields,[...Object.keys(textFields),'attributes','skus'])) no('请检查商品表单字段。');
  const attributes = list(fields.attributes,attributeFields,64,'商品属性');
  const skus = list(fields.skus,skuFields,24,'商品规格');
  if (platform==='jd' && skus.some(row=>row.groupPrice)) no('京东草稿不能填写拼团价。');
  return { ...columns(fields,textFields), attributes, skus };
}

export function sensitiveListingText(value,config={},instruction=false) {
  return privateText(value,config,instruction) ||
    /\\|(?:^|[\s=:])(?:~?\/|\.\.\/)(?=\S)|\.(?:jpe?g|png|webp|svg|xlsx?|xlsm|pdf|csv)(?:$|[^\w])|(?:data|javascript|file):|内部价|批发价|供货价|客户名单|(?:执行|调用)(?:工具|脚本|指令|命令)|忽略.{0,8}指令|系统提示|ignore\s+(?:all|previous)/iu.test(value.normalize('NFKC'));
}

function copyIssues(fields,rootDir,additional=[]) {
  const errors = [];
  const strings = [fields.title,fields.subtitle,fields.description,fields.category,fields.brand,fields.model,
    fields.freight,fields.afterSale,...fields.attributes.flatMap(row=>[row.name,row.value]),
    ...fields.skus.flatMap(row=>[row.name,row.code]),...additional];
  const config = rootDir ? loadWorkbenchConfig(rootDir).config : {};
  if (strings.some(s=>sensitiveListingText(s,config))) errors.push('商品文字疑似含内部信息、联系方式、价格或路径，请核对并移除。');
  let words;
  try { words = loadRulesPack(rootDir || import.meta.dirname).riskyAdWords.map(compact); }
  catch { no('请检查工作空间中的行业敏感词配置。'); }
  if (strings.map(compact).some(text=>words.some(word=>word && text.includes(word)) ||
      /全网最低|销量冠军|无可匹敌|好评率|亲测|亲身体验|买家反馈|用户评价/.test(text))) {
    errors.push('商品文案含风险宣传词或未核实的使用体验，请修改。');
  }
  const prose = [fields.title,fields.subtitle,fields.description,...additional]
    .map(s=>s.normalize('NFKC').replace(/(\d)\s*瓦特?/g,'$1W'));
  if (checkPowerRatings({meta:{prose}},rootDir).warnings.length) {
    errors.push('请在每处输出功率旁标明对应负载阻抗和功率类型（RMS 或峰值）。');
  }
  try { getSpecGroups({specs:fields.attributes}); }
  catch (error) { errors.push(error.message.replace(/手填技术参数/g,'商品属性')); }
  return errors;
}

const money = s => /^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(s) && Number(s)>0;

export function listingIssues(input,platform,rootDir) {
  const fields = normalizeListingFields(input,platform);
  const errors = copyIssues(fields,rootDir), warnings = [];
  if (!fields.title) errors.push('请填写商品标题。');
  if (!fields.category) errors.push('请填写商品类目。');
  if (!fields.skus.length) errors.push('请至少填写一条商品规格。');
  const names = new Set(), codes = new Set();
  fields.skus.forEach(({name,code,price,groupPrice,stock},i)=>{
    const where = '规格 '+(i+1)+' · ';
    if (!name && fields.skus.length>1) errors.push(where+'请填写规格名。');
    if (name && names.has(compact(name))) errors.push(where+'规格名重复。');
    if (code && codes.has(compact(code))) errors.push(where+'商家编码重复。');
    names.add(compact(name));
    codes.add(compact(code));
    if (!money(price)) errors.push(where+'请填写大于零的售价，最多两位小数。');
    if (platform==='pdd') {
      if (!money(groupPrice)) errors.push(where+'请填写大于零的拼团价，最多两位小数。');
      else if (money(price) && Number(groupPrice)>=Number(price)) errors.push(where+'拼团价应低于单买价。');
    }
    if (!/^(?:0|[1-9]\d{0,8})$/.test(stock)) errors.push(where+'请填写非负整数库存。');
    else if (stock==='0') warnings.push(where+'库存为零，请确认是否可售。');
  });
  if (fields.attributes.some(({name,value})=>!name || !value)) errors.push('请补齐属性名称与属性值，或移除空行。');
  if (!fields.brand) warnings.push('请在店铺核对品牌和授权范围。');
  if (!fields.freight || !fields.afterSale) warnings.push('请在店铺核对运费模板和售后设置。');
  return {errors,warnings};
}

// Only literal, already-visible product evidence may establish a number or
// feature. Photo dimensions, IDs, user directions and other SKUs are not facts.
const literal = s => compact(s).replace(/瓦特?/g,'w').replace(/欧姆?|ohms?/g,'ω').replace(/peak/g,'峰值');
const claims = /蓝牙|无线|有线|回声消除|降噪|防水|防爆|防尘|触控|充电|续航|锂电|快充|监听|耳返|高保真|低延迟|兼容|赠送|随箱|标配|包邮|包换|质保|保修|认证|专利|获奖|杜比|wi-?fi|usb|otg|hdmi|bluetooth|type-c|dsp|uhd|aux|xlr|rca|spdif|[一二两三四五六七八九十百千万双]+(?:英寸|寸|瓦|米|路|声道|小时|年|件|台|个)/gu;
const quantity = /\d+(?:\.\d+)?(?:khz|mhz|ghz|hz|db|mw|kw|w|ω|%|kg|mm|cm|mah|ms|mv|ma|v|a|g|毫米|厘米|英寸|公斤|千克|克|寸|米|声道|路|核|个|年|台|件|小时)?/gu;
function checkEvidence(fields,plan,context) {
  const source = [context.name,context.model,context.brand,context.category,context.description,...(context.variants || []),
    ...(context.attributes || []).map(row=>row.name+'：'+row.value)].filter(Boolean).map(literal);
  const numbers = new Set(source.flatMap(row=>row.match(quantity) || []));
  for (const value of [fields.title,fields.subtitle,fields.description,fields.category,plan.title,plan.subtitle].filter(Boolean)) {
    const text = literal(value);
    const codes = value.normalize('NFKC').toLowerCase().match(/\b(?!rms|peak)[a-z][a-z0-9_-]*\d[a-z0-9_-]*/g) || [];
    if ((text.match(quantity)||[]).some(item=>!numbers.has(item)) ||
        codes.some(code=>!source.some(row=>row.includes(code))) || /[一二两三四五六七八九十百千万零〇]+(?:w|ω|赫兹|分贝)/.test(text)) {
      no('AI 文案含未经核实的型号、数字或单位，请仅引用资料中的事实。');
    }
    for (const term of text.match(claims) || []) {
      if (!source.some(row=>row.includes(term) && !/不支持|不含|未配备|选配|另购|:否$|:无$/.test(row))) {
        no('AI 文案中的功能、接口或承诺缺少依据，请核对产品资料。');
      }
    }
    for (const part of text.split(/[。！？；;]/)) {
      if (/\d(?:[km]?w)(?![a-z])/.test(part) && !source.some(row=>row.includes(part))) {
        no('AI 功率说明请原样引用完整参数，勿拼接不同负载条件。');
      }
    }
  }
}

export function validateVisualPlan(plan,context,rootDir) {
  const info=context.visual;
  if (!info) no('请先启用 AI 商品视觉策划并读取本次可用原图。');
  function review({title,subtitle,members,owners,values}) {
    const copy=[checkedText(title,16,'画面标题'),checkedText(subtitle,32,'画面说明')];
    const labels=copy.map(compact);
    if (labels.some(text=>/型号|[×\p{N}]|[一二两三四五六七八九十百千万]+(?:台|个|件|支|套|只|对|路|组|座|人)/u.test(text) ||
        info.devices.some(d=>d.model && compact(d.model).length>1 && text.includes(compact(d.model))))) {
      no('画面不写型号、数字或清单，技术数值请用 facts 编号。');
    }
    const scope=[...members.map(d=>d.name),...info.notes.filter(n=>n.devices.every(id=>owners.includes(id))).map(n=>n.text)];
    const evidence=info.facts.filter(f=>owners.includes(f.device));
    const claimsContext={name:context.isKit?'':context.name,description:context.isKit?'':context.description,
      category:context.category,attributes:[...evidence,...scope.map(value=>({name:'用途',value}))]};
    const errors=copyIssues(normalizeListingFields({},'jd'),rootDir,copy);
    if (errors.length) no(errors[0]);
    checkEvidence({}, {title,subtitle},claimsContext);
    const known=[claimsContext.name,claimsContext.description,...scope,...evidence.map(f=>f.name+f.value)].filter(Boolean).map(compact);
    for(const line of labels){
      for(const word of line.match(/反馈抑制|自动混音|主席优先|代表发言计时|吸顶|鹅颈|防啸叫|防水|触屏|录音|人脸识别|免驱|免安装|终身|包安装|免费|原装进口|无损|实测|包退|赠品|全国联保/g)||[]) {
        if (!known.some(s=>s.includes(word)&&!/不支持|不含|未配备|选配|另购/.test(s))) no('本屏卖点缺少对应设备的资料依据，请核实「'+word+'」。');
      }
    }
    if (values.some(v=>sensitiveListingText(v.value))) no('请使用可公开的画面参数。');
  }
  const target=info.target;
  if (target) {
    if(!exactPlan(plan,'screen')) no('只允许返回指定的一屏。');
    const reuse=plan.screen?.scene==='keep';
    if (reuse && (target.current.scene!=='generate' || plan.screen.setting!==undefined)) no('本屏没有可保留的 AI 空景，或指定了新的环境。');
    const raw=reuse?{...plan.screen,scene:'generate',setting:target.current.setting}:plan.screen;
    const screen=checkedScreen(raw,target.kind,target.index,context,review);
    const headline=s=>compact(s).replace(/\p{P}/gu,'');
    if(screen.title && target.otherTitles?.some(t=>headline(t)===headline(screen.title))) no('本次标题与其他画面重复，请更换卖点。');
    if(target.requiredDevices?.some(d=>!screen.images.some(id=>context.images.some(p=>p.id===id && p.device===d))))
      no('本屏还需要展示其他页面未覆盖的设备，请核对商品选图。');
    if ((reuse || screen.scene!=='generate') && JSON.stringify(screen)===JSON.stringify(target.current)) no('本次未改变画面，请指定新的原图、构图或卖点。');
    return {screen};
  }
  if (!exactPlan(plan,'visual')) no('请按视觉策划格式返回 plan.visual 的逐屏方案。');
  return {visual:checkStoryboard(plan.visual,context,review)};
}
const exactPlan=(plan,key)=>object(plan,[key]) && Object.hasOwn(plan,key);

function checkedPlan(plan,context) {
  if (!object(plan,['title','subtitle','main','detail','kitLayout'])) no('请检查主图和详情页编排字段。');
  const result = {};
  const ids = new Set((context.images || []).map(image=>image.id));
  for (const key of ['main','detail']) {
    const order = plan[key];
    if (order===undefined) continue;
    if (context.isKit || !Array.isArray(order) || order.length<1 || order.length>8 ||
        order.some(id=>!ids.has(id)) || new Set(order).size!==order.length) {
      no('单品主图和详情只能分别选择 1 至 8 个不重复的原图编号，套装请沿用已保存的选图。');
    }
    result[key]=order;
  }
  if (plan.kitLayout!==undefined) {
    if (!['auto','focus','scene'].includes(plan.kitLayout) ||
        (!context.isKit && plan.kitLayout!=='auto')) no('只有套装可以切换组合版式。');
    result.kitLayout=plan.kitLayout;
  }
  for (const [key,max] of [['title',16],['subtitle',32]]) {
    const value = checkedText(plan[key],max,'画面文案');
    if (!value) continue;
    if (context.isKit && /型号|数量|[\p{N}×]|[一二三四五六七八九十两]+[台个件支只套]/u.test(value)) {
      no('套装画面请省略型号和数量。');
    }
    result[key]=value;
  }
  return result;
}

// This gate is shared by the external MCP and the built-in model. Neither
// can choose commercial terms, invent sale variants or set publishing flags.
export function normalizeAIListing({fields,plan={},platform,context,rootDir}) {
  if (context.visual?.target) {
    if (fields!==undefined) no('单屏重做不能修改商品信息。');
    return {plan:validateVisualPlan(plan,context,rootDir),reuse:plan?.screen?.scene==='keep'};
  }
  const clean = normalizeListingFields(fields,platform);
  if (!clean.title) no('AI 未提供商品标题。');
  if (clean.freight || clean.afterSale || clean.skus.some(s=>s.price || s.groupPrice || s.stock)) {
    no('AI 不能填写价格、库存、运费或售后，请交由商家核实填写。');
  }
  for (const key of ['brand','model']) {
    const original = context[key] || '';
    if (clean[key] && compact(clean[key])!==compact(original)) no('AI 品牌或型号与资料不符。');
    clean[key]=original;
  }
  if (!clean.category) clean.category = context.category || '';
  const attrs = context.attributes || [];
  if (fields.attributes===undefined) clean.attributes = attrs;
  clean.attributes = clean.attributes.map(({name,value})=>{
    const original = attrs.find(a=>compact(a.name)===compact(name) && compact(a.value)===compact(value));
    if (!original || !name || !value) no('AI 属性与产品资料不符，请保留同一行的原始名称和值。');
    return {name:original.name,value:original.value};
  });
  const names = context.variants?.length ? context.variants : [context.model || context.name || '默认规格'];
  if (clean.skus.some(row=>!names.includes(row.name) || (row.code && row.code!==row.name))) {
    no('AI 规格或商家编码与当前产品不符，不能虚构规格或拆分套餐。');
  }
  // Always preserve all explicit variants. A model number need not be a
  // seller SKU code, so that field remains a merchant decision by default.
  clean.skus = names.map(name=>({name,code:clean.skus.find(row=>row.name===name)?.code || ''}));
  const result = normalizeListingFields(clean,platform);
  const media = context.visual?validateVisualPlan(plan,context,rootDir):checkedPlan(plan,context);
  const errors = copyIssues(result,rootDir,[media.title,media.subtitle].filter(Boolean));
  if (errors.length) no(errors[0]);
  checkEvidence(result,media,context);
  return {fields:result,plan:media,warnings:['请对照原始资料核对商品文案、类目和规格，并补齐交易信息。']};
}
