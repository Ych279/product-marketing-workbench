// Shared by Studio and the local renderer. No file access or browser globals.
import { kitNames, kitCopy } from './kit-labels.mjs';

const limits = { group: 64, name: 80, value: 500, unit: 24, condition: 220, model: 80 };
const keys = Object.keys(limits);
const normalize = s => s.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').toLowerCase();
const compact = s => normalize(s).replace(/[\s._-]+/g, '');
const blank = /^(?:[-—–/]+|n\/a|null|undefined|待定|待确认|待填写|未知|不详)$/i;
const confidential = /成本|进价|单价|底价|报价|售价|价格|采购|销售额|供应商|供货价|毛利|利润|联系人|联系方式|联系电话|手机号|邮箱|住址|客户|库存|返利|佣金|折扣|密码|密钥|账号|内部|保密|机密|禁止外传|未公开|微信号|price|cost|margin|supplier|dealer|password|apikey|secret|customer|private|internal|confidential|token/;
const privateData = /https?:\/\/|file:|[a-z]:[\\/]|\\\\|[\w.+-]+@[\w.-]+\.[\w.-]+|(?:^|\D)1[3-9]\d{9}(?!\d)|sk-[\w-]{12,}|[¥$€£]\s*\d|\d\s*(?:元|人民币|美元|usd|rmb|cny)/iu;

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400, code: 'INVALID_SHOP_SPECS' });
}

export function normalizeSpecs(rows = []) {
  if (!Array.isArray(rows) || rows.length > 300) invalid('技术参数最多 300 行，请检查数据格式。');
  return rows.map((row, i) => {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        Object.keys(row).some(key => !keys.includes(key))) invalid('技术参数第 ' + (i + 1) + ' 行字段格式有误。');
    const result = {};
    for (const key of keys) {
      const value = row[key] ?? '';
      if (typeof value !== 'string' && !(key === 'value' && Number.isFinite(value))) {
        invalid('技术参数第 ' + (i + 1) + ' 行包含非文本字段。');
      }
      const text = String(value).trim();
      if (text.length > limits[key] || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) {
        invalid('技术参数第 ' + (i + 1) + ' 行过长或含控制字符，请精简后重试。');
      }
      result[key] = text;
    }
    return result;
  });
}

export function requiresMemberModel(category, group) {
  return category === 'kit' && /^(?:功放|功率放大器|音箱|显示屏|屏幕|无线话筒|话筒|麦克风)$/.test(group);
}

// Check the same row only. A nearby impedance or a different device's
// measurement cannot establish the load or rating type for this power.
function checkPower(row, where, text) {
  const { name } = row;
  if (/功耗|耗电|待机|能耗|电源功率|power consumption|^(?:产品|设备)?型号$/i.test(name)) return;
  const watts = text.match(/\d\s*(?:[mk]?w(?![a-z])|瓦)/g) || [];
  if (!watts.length && !/功率|推力|output power|rated power/i.test(name)) return;
  const rms = /rms/.test(text), peak = /峰值|peak/.test(text);
  if (watts.length > 1 || (rms && peak)) invalid(where + '请将不同负载、RMS 与峰值功率分行填写。');
  const missing = [];
  if (!watts.length || /(?:^|[^\d.])(?:-\s*\d+(?:\.\d+)?|0+(?:\.0+)?)\s*(?:[mk]?w(?![a-z])|瓦)/.test(text)) {
    missing.push('有效功率值与单位 W');
  }
  if (!rms && !peak) missing.push('功率类型（RMS 或峰值）');
  if (!/(?:^|[^\d.-])(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*)\s*(?:ω|欧|ohms?)/.test(text)) missing.push('负载阻抗（Ω）');
  if (missing.length) invalid(where + '请在同一行补充' + missing.join('、') + '，并核对测试条件。');
}

function displayValue({ value, unit, condition }) {
  const s = compact(value), u = compact(unit);
  const includesUnit = s.endsWith(u) || (u === 'w' && /\dw(?![a-z])/.test(s));
  return value + (includesUnit ? '' : ' ' + unit) + (condition ? '（' + condition + '）' : '');
}

export function getSpecGroups(plan, tableRows = []) {
  const groups = new Map();
  const manual = normalizeSpecs(plan.specs);
  const table = plan.includeTable === false ? [] : normalizeSpecs(tableRows);
  // Standalone fact checks and the model editor still need the source labels.
  const kit = plan.category==='kit' && (Array.isArray(plan.main) || Array.isArray(plan.detail));
  const names = kit ? kitNames({...plan,specs:manual},table) : null;
  const headings = new Map();
  function collect(row, index, imported) {
    const { group, name, value, model } = row;
    if (!value || blank.test(value) || (!name && imported)) return;
    const where = (imported ? '绑定规格表' : '手填技术参数') + '第 ' + (index + 1) + ' 行，';
    if (!name) invalid(where + '请填写参数名。');
    const fields = keys.map(key => row[key]);
    if (fields.some(f => confidential.test(compact(f)) || privateData.test(normalize(f))) ||
        /价|电话|地址|微信|经销|批发|email|contact|address/.test(compact(group + name))) {
      invalid(where + '可能含有价格、内部资料或联系方式。请核对并移除，或取消绑定规格表。');
    }
    if (fields.some(f => /^(?:['"]?\s*(?:=|@(?!\s*\d))|(?:_xlfn\.)?(?:dispimg|image|hyperlink)\s*\()/i.test(normalize(f)))) {
      invalid(where + '请填写核实过的数据，不能使用公式。');
    }
    if (requiresMemberModel(plan.category, group) &&
        (!model || blank.test(model))) invalid(where + '套装中的设备请填写具体型号，或在原表分组中注明型号。');
    const rendered = displayValue(row);
    checkPower(row, where, normalize(name + ' ' + rendered));
    const title = [group || '核心规格参数', model].filter(Boolean).join(' · ');
    if (!groups.has(title)) {
      groups.set(title, new Map());
      if (kit) {
        const device = names.get(model);
        const section = kitCopy(group,names);
        const label = device && (device===section || device.replace(/ \d+$/,'')===section) ? '' : section;
        headings.set(title,[device,label].filter(Boolean).join(' · ') || '核心规格参数');
      }
    }
    const rows = groups.get(title);
    const id = JSON.stringify([normalize(name), normalize(row.condition)]);
    const prior = rows.get(id);
    if (prior && prior.value !== rendered) {
      invalid(where + '「' + name + '」与同组已有值冲突。请核对型号、数值和测试条件。');
    }
    rows.set(id, { label: name, value: rendered });
  }
  manual.forEach((row, i) => collect(row, i, false));
  table.forEach((row, i) => collect(row, i, true));
  // Hide model-only rows after validating them, including conflicting values.
  return Array.from(groups, ([title, rows]) => ({
    title:headings.get(title) || title,
    rows:[...rows.values()].filter(row=>!kit || !/^(?:(?:产品|设备|商品)?型号|机型|sku|model(?:no\.?|number)?)$/i.test(compact(row.label))),
  })).filter(group=>group.rows.length);
}
