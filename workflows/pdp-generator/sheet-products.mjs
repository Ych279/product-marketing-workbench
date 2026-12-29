// Product rows are tied to physical Excel coordinates. Never fill down a model,
// round an image anchor to a nearby row or combine two variants with the same SKU.
const categories = {
  model: /^(?:(?:产品|商品|设备|机器|规格)?型号(?:规格)?|型号\/规格|货号|料号|款号|(?:产品|商品|物料)编[号码]|sku(?:编码|编号|型号)?|(?:product|item)?(?:model|sku|part|item)(?:name|no\.?|number|id|code|#)?)$/,
  title: /^(?:(?:产品|商品|设备)?(?:名称|品名|中文名|标题)|(?:产品|商品|设备)名|中文名称|品名规格|(?:product|item)?name|title)$/,
  brand: /^(?:品牌(?:名称|名)?|商标|brand(?:name)?)$/,
  image: /^(?:(?:产品|商品|实物|细节|外观|包装|场景|主|副|正面|背面|侧面|详情|效果|高清|渲染|展示)?(?:图(?:片|像|示)?|照(?:片)?)(?:文件|链接|地址|路径|说明)?|(?:product|main|detail)?(?:image|photo|picture|pic)s?(?:url|path)?)[一二三四五六七八九十\d]*$/,
  tag: /^(?:系列(?:名|名称)?|(?:产品|商品)?(?:分类|类别|类型|品类|标签|系列)|首屏标签|tag|series|category)$/,
  headline: /^(?:首屏标题|主标题|宣传语|标题文案|标语|headline|slogan)$/,
  copy: /^(?:(?:首屏|产品|商品|简短|功能|主要|核心|宣传|特色|卖点|详情页|产品核心)?(?:描述|简介|介绍|文案|特点|特性|卖点|亮点|特色|优势|说明|功能|卖点描述)|详情|副标题|(?:product|key)?(?:description|features?|highlights?|sellingpoints?|summary|subtitle))[一二三四五六七八九十\d]*$/,
  notice: /^(?:使用说明|使用须知|温馨提示|注意事项|使用注意事项|notices?|cautions?)$/,
  skip: /^(?:序号|编号|序列号|行号|排序|项次|单位|分组|高亮|备注|备注信息|链接|网址|文件名|文件路径|id|no\.?|index|group|notes?|remarks?|url|file|path)$/,
  key: /^(?:项目|参数(?:名称|项|名)?|属性(?:名称|名)?|技术参数|指标|规格参数|字段|parameter|item|label|specifications?)$/,
  value: /^(?:参数值|属性值|数值|值|内容|value)$/,
  spec: /^(?:参数说明|颜色|配色|尺寸|规格|材质|重量|毛重|净重|输入|输出|接口|功率|输出功率|阻抗|电源|芯片|(?:连接|输入|输出)(?:方式|接口|类型)|color|colour|weight|size|power|material)$/,
};
const clean = value => String(value ?? '').trim();
const normalized = value => clean(value).normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu,'').toLowerCase();
const compact = value => normalized(value).replace(/[\s_.-]+/g,'');
const han = /\p{Script=Han}/u;

function category(label) {
  if (!label || label.length > 100) return '';
  // Keep the original name (including units) in fields. Use the bilingual
  // spelling only for recognition, including "产品型号 Model No.".
  const text = normalized(label).replace(/[:：*]+$/,'');
  const names = new Set([text, ...text.split(/[/|，,\n(]/)]);
  for (const name of names) {
    const key = compact(name);
    const cn = han.test(key) ? key.replace(/^[a-z]+|[a-z]+$/g,'') : '';
    for (const [kind, pattern] of Object.entries(categories)) {
      if (pattern.test(key) || (cn && pattern.test(cn))) return kind;
    }
  }
  return '';
}

const sensitiveName = /价|成本|毛利|利润|供应商|采购|代工|客户|电话|手机|邮箱|地址|住址|联系人|内部|密[码钥]|折扣|底线|佣金|身份证|银行|微信|经销|代理商|工厂|批发|返利|保密|报价|负责人|库存|账号|price|cost|margin|supplier|vendor|dealer|distributor|wholesale|phone|email|password|token|apikey|secret|customer|address|contact|internal|private|msrp|销售额|进货|底薪/;
const sensitiveValue = /(?:成本|毛利|利润|采购|供货价|出厂价|经销|批发|报价|售价|价格|单价|内部|保密|机密|客户|联系人|联系电话|手机号|密码|密钥|微信号|供应商|禁止外传|未公开|返利|佣金|收货地址|身份证|银行账号|价格表|报价单|apikey|token|bearer|password|secret|supplier|dealer|confidential|private|price|cost)/;
const privateContent = /(?:https?:\/\/|www\.|file:|[a-z]:[\\/]|\\\\|(?:^|[\s("'=])\/[\w\p{L}.-]+\/|[\w.+-]+@[\w.-]+\.\w+|sk-[\w-]{12,}|gh[pousr]_[\w-]{16,}|github_pat_|AIza[\w-]{20,}|(?:^|\D)1[3-9]\d{9}(?!\d)|[¥$€£]\s*\d|\d\s*(?:元|人民币|美元|usd|rmb|cny)|(?:rmb|usd|cny)\s*\d)/iu;
const invalid = /^(?:[-—–/]+|n\/a|null|undefined|待定|待确认|未知|不详|#(?:null!|ref!|value!|name\?|div\/0!|num!|n\/a|calc!|spill!|getting_data|connect!|field!))$/i;
const formula = /^(?:['"]?\s*[=@]|[+-]\s*(?:[a-z_]|['"]|[=@])|(?:_xlfn\.)?(?:dispimg|image|hyperlink)\s*\()/i;

function powerRisk(name, value) {
  if (/功耗|耗电|待机|能耗|power consumption/i.test(name)) return false;
  const header = /功率|推力|output\s*power|rated\s*power/i.test(name);
  return value.split(/[。；;\n]/).some(part => {
    if (!/\d\s*(?:w(?![a-z])|瓦)/i.test(part) && !(header && /\d/.test(part))) return false;
    const context = normalized(name + ' ' + part);
    return !/\d\s*(?:ω|欧|ohms?)/.test(context) || !/rms|峰值|peak/.test(context);
  });
}

function reject(name, value, additional) {
  if (name.length > 100 || value.length > 1200 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(name + value)) return '已跳过过长或含控制字符的单元格';
  const key = compact(name), text = compact(value);
  if (sensitiveName.test(key) || additional?.some(term => key.includes(term)) ||
      sensitiveValue.test(text) || privateContent.test(normalized(name + '\n' + value)) ||
      /(?:^|\D)(?:1[3-9]\d{9}|0\d{9,11}|\d{17}[\dx])(?!\d)/.test(text) ||
      /(?:仓库|详情|联系|报价|通讯|工厂)地址|(?:data|javascript):|加微信|加微|dealer|msrp|^[a-z][\w.]*@/i.test(text)) return '已跳过可能含价格、内部资料或联系方式的字段';
  if (formula.test(normalized(name)) || formula.test(normalized(value)) || invalid.test(value) ||
      /\.(?:jpe?g|png|svg|gif|webp|bmp|xlsx?|csv|pdf)$/i.test(value)) return '已跳过公式、文件名或无效值';
  if (powerRisk(name,value)) return '功率请核实负载阻抗（Ω）和类型（RMS 或峰值），暂不填入';
  return '';
}

function address(row, index) {
  let letters = '';
  for (let n=index+1; n>0; n=Math.floor((n-1)/26)) letters = String.fromCharCode(65+(n-1)%26)+letters;
  return letters + row;
}

function info(row) {
  const headers = [];
  row.cells.forEach((cell,index) => {
    const name = clean(cell);
    if (name) headers.push({name,index,kind:category(name)});
  });
  const identity = headers.some(h => ['model','title'].includes(h.kind));
  const known = headers.filter(h => h.kind && h.kind !== 'skip');
  const key = headers.find(h => h.kind === 'key');
  const value = headers.find(h => h.kind === 'value');
  return { row, headers, identity, key, value, known, first:headers[0] };
}

function detect(rows, {layout = 'auto', headerRow} = {}) {
  if (!['auto','rows','columns'].includes(layout)) throw new Error('请选择每行一个产品或每列一个产品。');
  const explicit = headerRow != null && headerRow !== '' && headerRow !== 0;
  const start = explicit ? rows.findIndex(r => r.row === Number(headerRow)) : 0;
  if (start < 0) throw new Error('找不到指定的表头行，请按 Excel 左侧的行号填写。');
  const sample = rows.slice(start,start+60).map(info).filter(r=>r.first);
  const candidates = explicit ? sample.slice(0,1) : sample;
  const horizontal = candidates.find(c => c.identity && c.known.length >= 2);
  const keyValue = candidates.find(c => c.key && c.value && !c.identity);
  // A single "型号 | X1" is not a row of headings. Repeated field labels in
  // the same column indicate a vertical parameter list or a product matrix.
  const vertical = candidates.find(c => c.first.kind && c.first.kind !== 'skip' &&
    sample.some(other => other.first.index === c.first.index && other.first.kind &&
      other.first.kind !== c.first.kind && other.headers.length > 1));
  const sideways = layout === 'columns' || (layout === 'auto' && !horizontal && !!(keyValue || vertical ||
    candidates.some(c=>c.first.kind === 'key' && c.headers.length > 1)));
  const layoutName = sideways ? 'columns' : 'rows';
  const chosen = sideways ? keyValue || vertical || candidates[0] :
    horizontal || candidates.find(c=>c.identity) || candidates.find(c=>c.known.length >= 2) || candidates[0];
  return { layout:layoutName, header:chosen };
}

function point(fields,kind) {
  const matches = fields.filter(f => category(f.name) === kind);
  if (kind === 'model') {
    const explicit = matches.find(f=>/型号|model/i.test(f.name));
    if (explicit) return explicit.value;
  }
  return matches[0]?.value || '';
}
const badgeLimit = 4;

export function sheetProducts(work, options={}) {
  const rows = work.rows.filter(r => r.cells.some(v => clean(v)));
  const {layout,header} = detect(rows,options);
  const warnings = new Set(), products = [];
  const extra = (options.sensitiveKeywords || []).map(compact).filter(Boolean);
  const pictures = new Map();
  (work.images || []).forEach(({row,column},id) => {
    const key = layout === 'rows' ? row : column;
    if (!pictures.has(key)) pictures.set(key,[]);
    pictures.get(key).push(id);
  });
  const add = (row,index,pairs,imageIds,headerRow) => {
    const notes = new Set(), unique = new Map();
    for (const [rawName,cell,source] of pairs) {
      const name = clean(rawName), value = clean(cell);
      if (!name || !value || ['skip','image'].includes(category(name))) continue;
      const reason = reject(name,value,extra);
      if (reason) { notes.add(reason); continue; }
      const key = compact(name);
      const old = unique.get(key);
      if (old === null || old?.value === value) continue;
      if (old) {
        notes.add('同名字段内容冲突，已排除 ' + old.source + ' 和 ' + source);
        unique.set(key,null);
      } else unique.set(key,{name,value,source});
    }
    const fields = Array.from(unique.values()).filter(Boolean);
    if (!fields.length) { warnings.add('已跳过没有可用字段的记录。'); return; }
    const model = point(fields,'model');
    const title = point(fields,'title');
    const location = layout === 'rows' ? '第 ' + row + ' 行' : address(row,index).replace(/\d+$/,'')+' 列';
    if (!model) notes.add('未识别到明确型号，请先核对产品。');
    if (imageIds.length > 1) notes.add('有多张产品图，请确认主图。');
    products.push({ id:layout+'-'+row+'-'+index, row, model, headerRow,
      label:[model,title,location].filter(Boolean).join(' · '), fields, imageIds, warnings:[...notes] });
  };

  if (header && layout === 'rows') {
    let active = header;
    let slots = 0;
    for (const record of rows) {
      if (record.row <= header.row.row) continue;
      const {row,cells} = record;
      if (cells.some(cell => /型号|^sku$|^model|^产品名称$|^品名$/i.test(clean(cell)))) {
        const possible = info(record);
        if (possible.identity && possible.known.length >= 2) { active = possible; continue; }
      }
      // Bound the expansion of a very wide header over sparse product rows.
      slots += active.headers.length;
      if (slots > 2000000) throw new Error('工作表的行列组合过多，请先按产品分表。');
      const idFields = active.headers.filter(h=>h.kind === 'model' || h.kind === 'title');
      const id = idFields.find(h=>h.kind === 'model' && clean(cells[h.index])) ?? idFields.find(h=>clean(cells[h.index]));
      if (idFields.length && (!id || /^(?:合计|汇总|小计|总计|subtotal|total)$/i.test(clean(cells[id.index])))) {
        warnings.add('已跳过缺少产品标识的行，未沿用上一行的型号或图片。');
        continue;
      }
      const pairs = active.headers.map(h => [h.name,cells[h.index],address(row,h.index)]);
      add(row,0,pairs,pictures.get(row) || [],active.row.row);
    }
  } else if (header) {
    const first = header.row.row;
    const key = header.key?.index ?? header.first.index;
    const values = new Map();
    const groups = [];
    for (const record of rows) {
      if (record.row < first) continue;
      const {row,cells} = record;
      const name = clean(cells[key]);
      const kind = category(name);
      if (!name) continue;
      // Split vertically stacked products without assigning fields or images
      // from the previous product to the next one.
      if (kind === 'model' && [...values.values()].some(pairs=>pairs.some(pair=>category(pair[0]) === 'model'))) {
        groups.push(new Map(values));
        values.clear();
      }
      if (kind === 'key' && header.value) continue;
      cells.forEach((cell,index)=>{
        if (!clean(cell) || index === key || (header.value ? index !== header.value.index : index < key)) return;
        if (!values.has(index)) values.set(index,[]);
        values.get(index).push([kind === 'key' && row === first ? '型号' : name,cell,address(row,index),row]);
      });
    }
    groups.push(values);
    groups.forEach((group,i) => {
      const end = groups[i+1]?.values().next().value?.[0]?.[3] ?? Infinity;
      for (const [index,pairs] of group) {
        const begin = i ? pairs[0][3] : first;
        const images = (pictures.get(index+1) || []).filter(id => work.images[id].row >= begin && work.images[id].row < end);
        add(begin,index,pairs,images);
      }
    });
  }
  if (!products.length) warnings.add('没有识别到产品，请检查工作表、表头行和排列方式。');
  const matched = new Set(products.flatMap(p=>p.imageIds));
  if ((work.images || []).some((_,i)=>!matched.has(i))) warnings.add('部分图片与产品行列未对齐，未自动带入。可在 Excel 调整位置后重试。');
  return { layout,headerRow:header?.row.row || 0,products,warnings:[...warnings] };
}

// This is also used for partial selections. It must never look up a source
// product, infer a unit, or reintroduce unchecked fields.
export function suggestForm(fields) {
  const selected = fields.filter(({name,value}) => clean(name) && clean(value) &&
    !reject(name,value) && !['skip','image'].includes(category(name)));
  const model = point(selected,'model');
  const brand = point(selected,'brand');
  const tag = point(selected,'tag');
  const title = point(selected,'title');
  const headline = point(selected,'headline');
  const specs = selected.filter(f=>!['model','title','brand','tag','copy','headline','notice'].includes(category(f.name)))
    .map(({name,value})=>({label:name,value}));
  const notices = selected.filter(f=>category(f.name) === 'notice').map(f=>f.value);
  const descriptions = selected.filter(f=>category(f.name) === 'copy').map(f=>f.value);
  const badges = specs.filter(({label,value})=>label.length<=14 && value.length<=18 && !/[\r\n]/.test(label+value)).slice(0,badgeLimit);
  const description = descriptions.length ? descriptions.join('\n') :
    specs.filter(({label,value})=>label.length + value.length <= 64).slice(0,3).map(s=>s.label+'：'+s.value).join('；');
  return { meta:{brand,model,title:title||headline||model},
    hero:{model,tag,title:headline||title||model,description,badges},specs,notices };
}
