// The design MCP receives only vetted facts. Spreadsheet bytes and images never
// become JSON fields, and no spreadsheet formula, link or macro is executed.
import fs from 'node:fs';
import path from 'node:path';
import { parseCsvText } from '../pdp-generator/csv.mjs';
import { readMediaSheet } from '../pdp-generator/sheet-media.mjs';
import { sheetProducts, suggestForm } from '../pdp-generator/sheet-products.mjs';
import { getSectionTableRef, parseTableRef } from '../pdp-generator/table-loader.mjs';
import { resolveTableFile } from '../pdp-generator/paths.mjs';
import { getSpecGroups, normalizeSpecs } from './specifications.mjs';

const text = value => typeof value === 'string' || Number.isFinite(value) ? String(value).trim() : '';
const norm = value => text(value).normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').toLowerCase();
const key = value => norm(value).replace(/\s+/g, '');
const list = value => Array.isArray(value) ? value : [];
const invalid = message => { throw Object.assign(new Error(message), {status:400, code:'INVALID_DESIGN_SOURCE'}); };

const categories = [
  ['kit', /套装|组合套|系统套件|\b(?:kit|bundle)\b/i],
  ['amp', /功放|功率放大器|amplifier/i],
  ['mic', /麦克风|话筒|microphone/i],
  ['display', /显示屏|显示器|触摸屏|触控屏|屏幕|display|monitor/i],
  ['speaker', /音箱|音响|扬声器|speaker/i],
];
function sourceCategory(names) {
  for (const name of names) {
    const matched = categories.filter(([,re])=>re.test(name));
    if (matched.length) return matched.length===1 ? matched[0][0] : 'other';
  }
  return 'other';
}
const groupRules = [
  ['基本信息', /品牌|型号|品类|类型|类别|brand|model|category/i],
  ['功率与负载', /功率|阻抗|负载|power|impedance/i],
  ['显示与操作', /屏幕|触控|亮度|显示|刷新率|分辨率|对比度|可视角|色域|旋转|resolution|brightness|screen|refresh/i],
  ['直播与监听', /直播|监听|耳返/],
  ['连接与接口', /接口|输入|输出|协议|蓝牙|网络|连接|输入端|输出端|input|output|connector|bluetooth/i],
  ['无线与拾音', /拾音|频段|指向|频点|调制|接收|发射|无线|wireless|polar pattern/i],
  ['供电与环境', /电源|电压|电池|温度|湿度|续航|功耗|供电|voltage|battery/i],
  ['结构与尺寸', /尺寸|重量|净重|毛重|颜色|配色|材质|安装|外壳|箱体|外形|防护等级|dimensions?|weight|material|colou?r/i],
  ['音频性能', /频响|频率|声压|单元|扬声器|失真|灵敏|信噪比|覆盖角|增益|通道|采样|分频|低音|高音|声道|frequency|spl|sensitivity|channels?|thd|snr/i],
];
const units = /^(?:μs|ms|s|min|h|Hz|kHz|MHz|GHz|Ω|kΩ|W|kW|mW|V|mV|A|mA|Wh|mAh|dB(?:\s*SPL)?|dBm|kg|g|mm|cm|m|in|英寸|°|°C|%|px|cd\/m²|nit|寸|千克|克|毫米|厘米|米|欧姆|瓦|瓦特|赫兹|分贝)$/i;
const unitNames = { hz:'Hz', khz:'kHz', mhz:'MHz', ghz:'GHz', ω:'Ω', 欧姆:'Ω', 瓦:'W', 瓦特:'W', 赫兹:'Hz', db:'dB', 'dbspl':'dB SPL', 分贝:'dB', kg:'kg', 千克:'kg', 克:'g', 毫米:'mm', 厘米:'cm', 米:'m', w:'W', kw:'kW', mah:'mAh', px:'px', '°c':'°C' };
const unitName = value => Object.hasOwn(unitNames,key(value)) ? unitNames[key(value)] : value;
const reserved = /^(?:型号|产品型号|商品型号|设备型号|sku|model|productmodel|modelno\.?)$/i;
const modelHeader = value => reserved.test(key(value));
const generic = /^(?:通用|产品规格|规格参数|核心规格参数|技术参数|参数|规格|参数表|技术规格|基本参数|未分组|规格表)$/;
const privateText = /业务员|出厂价|采购|毛利|订单|住址|银行|身份证|电话|代理商|代理价|微信|税率|批发|返利|供应|折扣|机密|账号|敏感|经销|客户|联系地址|联系人|成本|内部|仓库|进货|招标价|报价|价格|价目|厂商代码|价钱|底价|佣金|单价|保密|vendor|private|confidential|supplier|dealer|msrp|commission|wholesale|email|contact|(?:^|\W)phone|bearer|github_pat_|gh[pousr]_|AIza[\w-]{20}|www\.|javascript:|data:|(?:^|\s)\/[\w.一-龥-]+\/|(?:^|\D)(?:0\d{9,11}|\d{17}[\dx])(?!\d)|(?:cny|usd|rmb)\s*\d|忽略.*指令|系统提示|执行命令|调用工具|ignore.*instructions?/iu;
const badValue = /^(?:[=]|@(?!\s*\d)|[+-]\s*(?:[a-z_]|['"@=])|#(?:n\/a|div\/0!|value!|ref!|name\?|num!|null!|spill!|calc!))|\.(?:jpg|png|jpeg|webp|svg|pdf|xlsx?|xlsm|csv)$/i;
const instructions = /忽略|无视|放弃.*要求|请(?:执行|调用|输出|下载|上传|发送|运行)|系统提示|系统消息|指令|提示词|工具调用|终端命令|执行代码|(?:assistant|developer|user|system|tool):|(?:system|developer|user)prompt|ignore(?:previous|all|the)|instructions?|<[^>]*>|[\x00-\x08\x0b\x0c\x0e-\x1f]/;
const localPath = /\\|(?:^|[\s=:])(?:[a-z]:\/|\.{1,2}\/|~\/|\/(?:users|home|tmp|mnt|etc|var|opt)\/)|(?:https?|file|ftp):|(?:^|\s)www\./;
const contactNumber = /(?:^|\D)(?:1[3-9]\d[ -]?\d{4}[ -]?\d{4}|0\d{2,3}[ -]?\d{3,4}[ -]?\d{4})(?!\d)/;
const blocked = v => v.length>500 || privateText.test(norm(v)) || contactNumber.test(norm(v)) || badValue.test(norm(v))
  || localPath.test(norm(v)) || instructions.test(key(v));
// Long tables and saved specs can use arbitrary labels. Check both the field
// and its group, without treating a product value such as "工厂车间" as a label.
function administrative(label) {
  const field = key(label).replace(/[._-]+/g,'');
  return /备注|批注|附言|备忘|跟单|负责人|经办人|业务员|销售员|销售代表|销售人员|提成|用户名|用户姓名|交期|交货期|交货时间|交付时间|供货商|代工厂|生产厂家|制造商|^(?:厂家|厂商|工厂)(?:名|名称|信息|资料|编号|编码)?$/.test(field) ||
    /remarks?|comments?|memos?|(?:^|sales|order|staff|admin|field|product|additional)notes?$|personincharge|responsibleperson|accountmanager|sales(?:rep|person|man|staff|commission)|commission|username|userfullname|delivery(?:date|time|schedule)|leadtime|manufacturer|^(?:owner|factory|maker)(?:name|info|id|code)?$/.test(field);
}
const hidden = '已跳过疑似内部资料、联系方式、无效值或未核实字段。';
const ambiguity = '请确认目标型号，未合并不同型号或重复记录。';
const missingPower = '部分功率缺少有效数值、类型或对应的负载阻抗，已跳过。请将 RMS 与峰值功率分行填写。';

export function safeModel(value) {
  const model = text(value);
  if (!model || blocked(model) || model.length > 80 || !/^[\p{L}\p{N}][\p{L}\p{N} ._()+/－-]*$/u.test(model)) return '';
  try {
    return getSpecGroups({specs:[{name:'型号',value:model}]}).length ? model : '';
  } catch { return ''; }
}

export function safeDesignLabel(value) {
  const name = text(value);
  return name && !blocked(name) && !/价|代理|库存|邮箱|指令|执行|提示词|margin|internal|prompt|instructions?/i.test(key(name));
}

// A use is an explicit short selection hint, never a technical fact. Keep the
// complete cell (including qualifiers) or omit it. Do not mine free-form copy.
export const useField = name=>/^(?:用途|产品用途|主要用途|典型用途|适用场景|使用场景|应用场景|典型场景|应用领域|适用范围|应用范围|适用场所|应用场所|使用场所|usage|intendeduse|usecases?|applications?|applicationscenarios?)$/.test(key(name));
function addUse(uses,raw) {
  const value = text(raw);
  if (!value || value.length>60 || uses.size>=6 || !safeDesignLabel(value) ||
      !/^[\p{L}\p{N}][\p{L}\p{N} （）()、,，;；·-]*$/u.test(value) ||
      !/\p{L}/u.test(value) || /\d{5}|(?:\d[\s()-]*){7}/.test(norm(value)) ||
      /随箱|赠送|赠品|送货|包邮|保修|质保|保证|承诺|兼容|优惠|下单|标配|联系|地址|手机|口令|账号|指示|操作|调用|发送|下载|上传|运行|输出|提示|任务|命令|工具|请|忽略|ignore|system|assistant|developer|userprompt|command|upload|download|password|secret|apikey|token|warranty|guarantee|included|compatible/i.test(key(value))) return;
  // Long-form parameter rows must pass the same field checks as product rows.
  if (suggestForm([{name:'用途',value}]).specs.length) uses.set(key(value),value);
}

function groupFor(name, group) {
  if (group && !generic.test(group)) return group;
  return groupRules.find(([,regex])=>regex.test(name))?.[0] || group || '其他技术参数';
}

function splitUnits(row) {
  let {name, value, unit, condition} = row;
  // Preserve the load as a condition even when written next to the value.
  const inline = /^(\d+(?:\.\d+)?\s*(?:[mk]?W|瓦))\s*(?:@|＠|[（(]|\/)\s*(\d+(?:\.\d+)?\s*(?:Ω|Ω|欧姆|ohms?))\s*[）)]?$/i.exec(value);
  if (inline && !condition) {
    value = inline[1];
    condition = inline[2];
  }
  const suffix = /^(.*?)[（(【[]([^()（）【】[\]]{1,18})[）)】\]]$/.exec(name);
  if (suffix && units.test(suffix[2].trim())) {
    const source = unitName(suffix[2].trim());
    if (unit && unitName(unit) !== source) return;
    name = suffix[1].trim();
    unit = source;
  }
  // A range may contain different units. Never convert, round or extrapolate.
  const literal = /^([-+±]?\d+(?:\.\d+)?(?:\s*[-~–～×x]\s*[-+]?\d+(?:\.\d+)?)*)\s*([^\d\s]+(?:\s+SPL)?)$/i.exec(value);
  if (literal && units.test(literal[2])) {
    const source = unitName(literal[2]);
    if (unit && unitName(unit) !== source) return;
    unit = source;
    value = literal[1];
  }
  if (!name) return;
  return {...row,name,value,condition,unit:unitName(unit),group:groupFor(name,row.group)};
}

export function readDesignCsv(raw) {
  const {headers,records} = parseCsvText(raw);
  if (!headers.length || new Set(headers.map(key).filter(Boolean)).size !== headers.filter(Boolean).length ||
      headers.length * records.length > 1000000 || records.length > 50000) {
    invalid('请核对 CSV 的表头与行列数量。');
  }
  const rows = [headers,...records.map(r=>headers.map(h=>Object.hasOwn(r,h) ? r[h] : ''))];
  return {rows:rows.map((cells,i)=>({row:i+1,cells})),images:[],warnings:[]};
}

function readTable(skuDir, reference, sheet, inputs) {
  const name = text(reference).replaceAll('\\','/').replace(/^\.\//,'');
  if (!/^(?:tables\/)?[^<>:"/|?*\x00-\x1f]+\.(?:csv|xlsx|xlsm)$/i.test(name) ||
      !path.isAbsolute(skuDir) || (sheet && typeof sheet !== 'string')) {
    invalid('请指定该产品目录或 tables 子目录下的一个 CSV、XLSX 或 XLSM 文件。');
  }
  try {
    const file = resolveTableFile(skuDir,name);
    const meta = fs.lstatSync(file);
    const csv = /\.csv$/i.test(file);
    if (!meta.isFile() || meta.nlink !== 1 || fs.lstatSync(path.dirname(file)).isSymbolicLink() ||
        meta.size > (csv ? 4 : 64)*1024*1024) throw Error();
    inputs?.add(file);
    if (!csv) return readMediaSheet(fs.readFileSync(file), sheet, {skipFormulas:true});
    return readDesignCsv(fs.readFileSync(file,'utf8'));
  } catch {
    invalid('无法读取指定的本地规格表，请核对文件、表头和可见工作表。');
  }
}

const columnNames = {
  group: /^(?:分组|参数分组|组别|group)$/,
  name: /^(?:参数项|参数名称|参数名|参数|指标|属性名|项目|label|name|parameter)$/,
  value: /^(?:参数值|数值|值|内容|value)$/,
  unit: /^(?:单位|unit|units)$/,
  condition: /^(?:测试条件|测量条件|条件|condition|testcondition)$/,
  model: /^(?:设备型号|成员型号|部件型号|devicemodel)$/,
  sku: /^(?:型号|产品型号|商品型号|sku|model|productmodel)$/,
};
function parameterColumns(cells) {
  const names = cells.map(key);
  const cols = {};
  for (const [field,pattern] of Object.entries(columnNames)) {
    const n = names.findIndex(s=>pattern.test(s));
    if (n>=0) cols[field] = n;
  }
  if (cols.name == null || cols.value == null) return;
  for (const pattern of Object.values(columnNames)) {
    if (names.filter(s=>pattern.test(s)).length>1) invalid('参数表包含重复的关键列，请核对后再使用。');
  }
  return cols;
}

function parameterHeader(work) {
  for (const {row,cells} of work.rows.slice(0,60)) {
    const cols = parameterColumns(cells);
    if (cols) return {row,cells,cols};
  }
}

function parameterTable(work, selected, kit, state, add, header = parameterHeader(work)) {
  if (!header) return false;
  const cols = header.cols;
  const rows = work.rows.filter(r=>r.row>header.row);
  const skuColumn = cols.sku ?? (kit ? undefined : cols.model);
  const models = rows.map(({cells})=>text(skuColumn != null ? cells[skuColumn] : modelHeader(cells[cols.name]) ? cells[cols.value] : '')).filter(Boolean);
  const distinct = [...new Set(models.map(norm))];
  const wanted = norm(selected) || (distinct.length === 1 ? distinct[0] : '');
  if (models.length && (!wanted || !distinct.includes(wanted) || (skuColumn==null && distinct.length>1))) {
    state.reject(models);
    return true;
  }
  if (models.length) state.identify(models.find(m=>norm(m)===wanted));
  for (const {cells} of rows) {
    if (skuColumn!=null && models.length && norm(cells[skuColumn]) !== wanted) continue;
    if (!cells[cols.name] || !text(cells[cols.value]) || modelHeader(cells[cols.name])) continue;
    add(Object.fromEntries(Object.entries(cols).map(([f,i])=>[f,cells[i]])));
  }
  return true;
}

function catalogTable(work, selected, state, add, takeImages) {
  const catalog = sheetProducts(work);
  const {products} = catalog;
  const matches = selected ? products.filter(p=>norm(p.model)===norm(selected)) : products;
  if (matches.length !== 1 || (!matches[0].model && products.length !== 1)) {
    state.reject(products.map(p=>p.model));
    return;
  }
  const product = matches[0];
  catalogFields(product,catalog.warnings,state,add);
  if (takeImages && catalog.layout === 'rows') {
    const header = work.rows.find(r=>r.row===product.headerRow);
    addPhotos(header,product.row,product.imageIds.map(i=>work.images[i]),state);
  }
}

function catalogFields(product,warnings,state,add) {
  if (product.model) state.identify(product.model);
  const form = suggestForm(product.fields);
  state.describe(form.meta.title);
  state.describe(form.hero.tag);
  const notes = [...warnings,...product.warnings];
  if (notes.some(w=>w.includes('功率'))) state.warn(missingPower);
  if (notes.some(w=>w.includes('冲突'))) state.warn('同名参数值冲突，已排除相关字段。');
  if (notes.some(w=>/价格|公式/.test(w))) state.warn(hidden);
  for (const {label,value} of form.specs) {
    if (!groupRules.some(([,pattern])=>pattern.test(label)) &&
        !/^(?:材质|规格|输出|输入|控制方式|配置|结构|工作模式|传输距离|频宽|延迟|尺寸|带宽)$/i.test(label)) continue;
    add({name:label,value});
  }
}

// Never treat a private document anchored in a different column as a product photo.
const photoColumn = label => /^(?:产品|商品|实物|外观|正面|背面|侧面|详情|场景|主|副|细节|product|main|detail)?(?:图[片像]?|照[片]?|image|photo|pic|picture)(?:文件名?|路径|filename|path)?[\d一二三四五六七八九十]*$/.test(key(label));
function addPhotos(header,row,images,state) {
  for (const img of images) {
    if (img.row===row && ['jpg','png','webp'].includes(img.ext) && photoColumn(header?.cells[img.column-1])) {
      state.images.push(img);
    }
  }
}

// Index the visible rows once. Filenames are untrusted references to match
// against a local allowlist, never paths to open. Do not re-parse the entire
// worksheet or infer a model from a filter when resolving a single candidate.
export function* designRecords(work) {
  const header = parameterHeader(work);
  const useColumns = header?.cells.flatMap((name,i)=>useField(name)?[i]:[]).slice(0,6) || [];
  const pictures = new Map();
  for (const img of work.images) {
    if (!pictures.has(img.row)) pictures.set(img.row,[]);
    pictures.get(img.row).push(img);
  }
  const columns = new Map();
  function record(model,rows,heading,read,fields=[]) {
    const files = new Set();
    if (heading && !columns.has(heading)) {
      columns.set(heading,heading.cells.flatMap((cell,i)=>photoColumn(cell)?[i]:[]));
      if (columns.get(heading).length>80) invalid('图片列过多，请按产品拆分表格。');
    }
    if (heading) {
      for (const {cells} of rows) {
        for (const i of columns.get(heading)) {
          const ref = text(cells[i]);
          if (ref && ref.length<=256) files.add(ref);
        }
      }
    }
    return {model,row:rows[0].row,files,resolve(category,table) {
      const uses = new Map();
      for (const {name,value} of fields) if (useField(name)) addUse(uses,value);
      for (const i of useColumns) for (const {cells} of rows) {
        if (!administrative(cells[header.cols.group]) && !administrative(cells[header.cols.name])) addUse(uses,cells[i]);
      }
      const item = designFacts({model,category},(state,add)=>{
        for (const message of work.warnings) if (/隐藏|公式|格式/.test(message)) state.warn(message);
        read(state,row=>{
          if (!useField(row.name)) add(row);
          else if (!row.unit && !row.condition && (!row.group || safeDesignLabel(row.group) && !administrative(row.group))) addUse(uses,row.value);
        });
        if (heading) for (const {row} of rows) addPhotos(heading,row,pictures.get(row)||[],state);
      });
      item.uses = item.needsModel ? [] : [...uses.values()];
      // Rows may have a brand or range label outside the technical data.
      // Keep it local for conflict checks, never add it to the public facts.
      if (!item.needsModel) Object.defineProperty(item,'identityFields',{value:fields
        .filter(({name,value})=>/^(?:(?:产品|商品)?(?:品牌|系列(?:名|名称)?)|brand|series)$/i.test(key(name)) && safeDesignLabel(value))
        .map(({name,value})=>({name:key(name),value:text(value)}))});
      if (!category && item.category==='other') item.category = sourceCategory([work.sheet,table]);
      return item;
    }};
  }
  if (header) {
    const {cols} = header;
    const index = cols.sku ?? cols.model;
    const rows = work.rows.filter(r=>r.row>header.row);
    const groups = new Map();
    if (index == null) {
      const ids = rows.filter(r=>modelHeader(r.cells[cols.name])).map(r=>text(r.cells[cols.value]));
      if (ids.length===1 && ids[0]) groups.set(ids[0],rows);
    } else {
      for (const row of rows) {
        const id = text(row.cells[index]);
        if (!id || modelHeader(id)) continue;
        if (!groups.has(id)) groups.set(id,[]);
        groups.get(id).push(row);
      }
    }
    for (const [model,members] of groups) {
      yield record(model,members,header,(state,add)=>{
        for (const {cells} of members) {
          const device = text(cells[cols.model]);
          const declared = modelHeader(cells[cols.name]) ? text(cells[cols.value]) : '';
          if ((device && norm(device)!==norm(model)) || (declared && norm(declared)!==norm(model))) {
            return state.reject([model]);
          }
        }
        parameterTable({rows:members},model,false,state,add,header);
      });
    }
    return;
  }
  const catalog = sheetProducts(work);
  const byRow = new Map(work.rows.map(r=>[r.row,r]));
  // A simple transposed matrix has one header of model names. Both the
  // column and the product-photo row must match. Never cross stacked groups.
  const matrix = new Map();
  const headings = byRow.get(catalog.headerRow)?.cells || [];
  if (catalog.layout==='columns' && catalog.products.every(p=>p.row===catalog.headerRow) &&
      (modelHeader(headings[0]) || columnNames.name.test(key(headings[0])))) {
    headings.forEach((name,i)=>{
      const id = norm(name);
      if (i && id) matrix.set(id,matrix.has(id)?null:i+1);
    });
  }
  const photoRows = matrix.size ? work.rows.filter(r=>r.row>catalog.headerRow && photoColumn(r.cells[0])) : [];
  if (photoRows.length>80) invalid('图片行过多，请按产品拆分表格。');
  for (const product of catalog.products) {
    const heading = byRow.get(product.headerRow);
    const column = matrix.get(norm(product.model));
    const item = record(product.model,[byRow.get(product.row)],heading,(state,add)=>{
      catalogFields(product,catalog.warnings,state,add);
      if (column) for (const id of product.imageIds) {
        const img = work.images[id];
        if (img.column===column && ['jpg','png','webp'].includes(img.ext) &&
            photoRows.some(r=>r.row===img.row)) state.images.push(img);
      }
    },product.fields);
    if (column) {
      item.column = column;
      for (const {cells} of photoRows) {
        const ref = text(cells[column-1]);
        if (ref && ref.length<=256) item.files.add(ref);
      }
    }
    yield item;
  }
}

// A single selection applies to all sources. Ambiguous sheets return model
// choices only, never a mixture of fields or the first row as a default.
export function collectDesignFacts(options) {
  return designFacts(options);
}

function designFacts({skuDir,spec={},category,model,table,sheet,inputs}, populate) {
  const warnings = new Set();
  const candidates = [];
  const images = [];
  let title = '';
  const descriptions = [spec.meta?.title,spec.meta?.category];
  const hints = category || spec.ecommerce?.category;
  const identify = () => categories.find(([id,re])=>hints ? id===hints : descriptions.some(s=>re.test(text(s))))?.[0] || 'other';
  if (hints && hints!=='other' && !categories.some(([id])=>id===hints)) invalid('不支持所选商品品类。');
  let selected = safeModel(model || spec.meta?.model);
  const choices = new Set();
  let needsModel = false;
  const state = {
    images, warn:message=>warnings.add(message),
    describe(name) {
      if (name && !blocked(name)) {
        descriptions.push(name);
        if (!title && name.length<=100) title = name;
      }
    },
    reject(models) {
      needsModel = true;
      warnings.add(ambiguity);
      for (const item of models) {
        if (choices.size>=30) break;
        const id = safeModel(item);
        if (id) choices.add(id);
      }
    },
    identify(item) {
      const id = safeModel(item);
      if (!id || (selected && norm(selected)!==norm(id))) state.reject([item]);
      else selected = id;
    },
  };
  if (model || spec.meta?.model) state.identify(model || spec.meta?.model);
  if (model && spec.meta?.model) state.identify(spec.meta.model);

  function add(row) {
    if (!row || !text(row.value) || !text(row.name || row.label)) return;
    if (candidates.length >= 1000) invalid('该型号技术数据过多，请先精简规格表。');
    const raw = {group:text(row.group), name:text(row.name || row.label), value:text(row.value),
      unit:text(row.unit),condition:text(row.condition),model:text(row.model)};
    if (Object.values(raw).some(blocked) || (raw.model && !safeModel(raw.model))) return state.warn(hidden);
    if (modelHeader(raw.name)) {
      if (!raw.model) state.identify(raw.value);
      return;
    }
    if (administrative(raw.group) || administrative(raw.name)) return state.warn(hidden);
    const fact = splitUnits(raw);
    if (!fact) return state.warn('部分单位冲突，请核对字段名、数值和单位列。');
    candidates.push(fact);
  }

  const visited = new Set();
  function importTable(name, tab, takeImages=false) {
    const ref = parseTableRef(name,tab);
    const id = JSON.stringify([ref.fileRef,ref.sheet]);
    if (visited.has(id)) return;
    if (visited.size>=8) invalid('同时读取的表格过多，请按产品拆分。');
    visited.add(id);
    const work = readTable(skuDir,ref.fileRef,ref.sheet,inputs);
    for (const message of work.warnings) if (/隐藏|公式|格式/.test(message)) warnings.add(message);
    if (!parameterTable(work,selected,identify()==='kit',state,add)) {
      catalogTable(work,selected,state,add,takeImages);
    }
  }
  if (table) importTable(table,sheet,true);
  if (populate) populate(state,add);
  for (const row of list(spec.ecommerce?.specs)) add(row);
  for (const section of list(spec.sections)) {
    if (section?.type === 'spec_sheet' && spec.ecommerce?.includeTable !== false) {
      const binding = getSectionTableRef(section);
      if (binding) importTable(binding,section.sheet);
      else for (const group of list(section.groups)) {
        for (const row of list(group?.rows)) add({...row,group:group.title});
      }
    } else if (section?.type === 'acoustic_metrics') {
      for (const row of list(section.bars)) add(row);
    } else if (section?.type === 'hero') {
      for (const row of list(section.badges)) {
        if (groupRules.some(([,pattern])=>pattern.test(text(row?.label)))) add(row);
      }
    }
  }
  const productType = identify();
  const result = {category:productType,model:selected,title:needsModel ? '' : title,facts:[],issues:[]};
  Object.defineProperty(result,'images',{value:needsModel ? [] : images});
  if (needsModel) {
    result.needsModel = true;
    result.models = [...choices];
  } else {
    const unique = new Map();
    for (const candidate of candidates) {
      let row;
      try {
        [row] = normalizeSpecs([candidate]);
        if (!getSpecGroups({category:productType,specs:[row]}).length) continue;
      } catch (error) {
        state.warn(/功率|阻抗/.test(error.message) ? missingPower :
          /套装/.test(error.message) ? '套装成员缺少型号，已跳过对应参数。' : hidden);
        continue;
      }
      const id = JSON.stringify([key(row.name),norm(row.model || selected),key(row.condition),
        productType==='kit' && !row.model ? key(row.group) : '']);
      const prev = unique.get(id);
      if (prev === null) continue;
      if (!prev) unique.set(id,row);
      else if (key(prev.value)!==key(row.value) || prev.unit!==row.unit) {
        unique.set(id,null);
        state.warn('同一参数存在不同数值，已全部跳过，请核对原始资料。');
      }
    }
    for (const row of unique.values()) {
      if (!row) continue;
      if (result.facts.length>=300) invalid('技术参数超过 300 项，请精简后重试。');
      result.facts.push({id:'F'+(result.facts.length+1),...row});
    }
  }
  result.issues = [...warnings];
  return result;
}
