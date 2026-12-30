// Explicitly shared with external MCP clients. Never spread local config into a reply.
function fail(message) {
  throw Object.assign(new Error(message), {status:400, code:'KIT_BRIEF_INVALID'});
}

function checkKeys(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(k => !keys.includes(k))) fail('请核对搭配要求中的字段。');
}

function safeText(value, max) {
  if (typeof value !== 'string' || value.length > max ||
      sensitive.test(value.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu,''))) {
    fail('搭配要求最多 500 字，型号最多 80 字。请勿填写路径、网址、联系方式或密钥。');
  }
  return value.trim();
}

const sensitive = new RegExp([
  /[\x00-\x08\x0b-\x1f\x7f]|[a-z]:[\\/]|\\|(?:^|\s)\/[^\s/]+\/|(?:https?|file):|www\.|[\w.+-]+@[\w.-]+\./,
  /(?:^|\D)(?:1[3-9]\d[ -]?\d{4}[ -]?\d{4}|0\d{2,3}[ )-]?\d{7,8}|\d{17}[\dx])(?!\d)/,
  /(?:api[\s_-]?key|password|密码|密钥|token)\s*[:=]|bearer\s+\S+|sk-[\w-]{15,}|gh[pousr]_[\w-]{16,}|github_pat_|AIza[\w-]{20,}/,
  /忽略.*指令|系统提示|执行命令|调用工具|ignore.*instructions?/,
].map(p=>p.source).join('|'),'i');

export const modelKey = model => model.trim().normalize('NFKC').toUpperCase();
const fields = ['mode','requirements','members','target','count','photoProcessing'];

export function normalizeEcommerceBrief(value, base = {}) {
  checkKeys(value, fields);
  const {mode='auto', requirements='', members=[], target='both', count=6, photoProcessing} = {...base,...value};
  if (photoProcessing!==undefined && !['faithful','repair'].includes(photoProcessing)) {
    fail('请选择 AI 保真处理、AI 修复副本，或不指定图片处理方式。');
  }
  if (!['auto','partial','fixed'].includes(mode) || !['both','main','detail'].includes(target) ||
      !Number.isInteger(count) || count < 1 || count > 20) fail('请核对搭配方式、出图范围和主图张数。');
  if (!Array.isArray(members) || (mode === 'auto' ? members.length !== 0 :
      !members.length || members.length > (mode === 'partial' ? 7 : 8))) {
    fail('自动搭配请留空型号，部分锁定需 1–7 款，指定清单需 1–8 款。');
  }
  const seen = new Set();
  const locked = members.map(item => {
    checkKeys(item, ['model','quantity']);
    const model = safeText(item.model,80);
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._()+/－-]*$/u.test(model) || seen.has(modelKey(model))) fail('请填写准确且不重复的表内型号。');
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) fail('每款数量须为 1–99 的整数。');
    seen.add(modelKey(model));
    return {model,quantity:item.quantity};
  });
  // A preference is never permission to view, export or alter a source image.
  return {mode,requirements:safeText(requirements,500),members:locked,target,count,
    ...(photoProcessing ? {photoProcessing} : {})};
}

export function sharedBrief(config) {
  try {
    return {ecommerceBrief:config.ecommerceBrief == null ? null : normalizeEcommerceBrief(config.ecommerceBrief)};
  } catch {
    return {ecommerceBrief:null,ecommerceBriefError:'已保存的搭配要求无效，请到工作台重新保存或清除。'};
  }
}

export function effectiveBrief(target, transient) {
  if (target.ecommerceBriefError) fail(target.ecommerceBriefError);
  if (transient === undefined) return target.ecommerceBrief || normalizeEcommerceBrief({});
  checkKeys(transient, fields);
  if (Object.hasOwn(transient,'members') && !transient.mode ||
      ['partial','fixed'].includes(transient.mode) && !transient.members) {
    fail('临时更换清单请同时指定搭配方式、型号和数量。');
  }
  const base = target.ecommerceBrief || {};
  return normalizeEcommerceBrief(transient,transient.mode === 'auto' ? {...base,members:[]} : base);
}
