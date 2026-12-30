// Executed by Playwright in the selected official editor. No clicks, keystrokes,
// HTML insertion or submit events. Return only a checklist, never page contents.
export function assistEditor({ url, platform, fields, slot, expectedTitle, formats, checkOnly }) {
  const all = (root, selector) => Array.from(root.querySelectorAll(selector));
  const norm = value => String(value ?? '').trim().replace(/[\s*＊:：]/g, '').toLowerCase();
  const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible' &&
    !el.closest('[hidden],[inert],[aria-hidden="true"]');
  const sensitive = /密码|验证码|手机号|账号|支付|登录|身份证|收款|银行卡|证书|证件|资质|password|passcode|captcha|token|auth|credential|secret|otp|phone|mobile|username|login|credit-card/i;
  const current = () => location.href === url && !all(document,
    'input[type=password],input[autocomplete=one-time-code],iframe[src*="captcha"],[role=dialog][aria-modal=true]').some(shown);
  if (checkOnly) return current();
  if (!current()) return slot ? null : { problem: '请先在平台完成登录或验证，关闭弹窗并检查商品编辑页。' };
  const names = (el, fallback = true) => {
    const labelText = node => {
      if (!node?.contains(el)) return node?.innerText;
      return Array.from(node.childNodes).filter(child => !child.contains(el)).map(child => child.textContent).join('');
    };
    const labels = [
      ...Array.from(el.labels || [], labelText), el.getAttribute('aria-label'),
      ...(el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map(id => document.getElementById(id)?.innerText),
    ];
    const group = el.closest('.ant-form-item,.el-form-item,.form-item,.form-group,[role=group],fieldset');
    if (group && all(group, 'input:not([type=hidden]),textarea,select').length === 1) {
      labels.push(labelText(group.querySelector('legend,label,.ant-form-item-label,.el-form-item__label,.form-label')));
    }
    const sibling = el.previousElementSibling;
    if (sibling?.matches('label:not([for]),.form-label') && !sibling.querySelector('input,textarea,select')) labels.push(sibling.innerText);
    const primary = labels.map(norm).filter(Boolean);
    if (primary.length || !fallback) return primary;
    return [el.placeholder?.replace(/^请(?:输入|填写|选择)/, '').split(/[，,。]/)[0], el.name, el.id].map(norm).filter(Boolean);
  };
  const safe = el => el.isConnected && !el.matches(':disabled,[readonly],[aria-disabled=true],[aria-readonly=true]') &&
    !el.closest('[inert],[role=search],[aria-disabled=true]') &&
    !sensitive.test([el.autocomplete, el.name, el.id, el.placeholder, ...names(el)].join(' '));
  const controls = all(document, 'input,textarea,select').filter(el =>
    (el.tagName !== 'INPUT' || ['text', 'number'].includes(el.type)) && shown(el) && safe(el));
  const aliases = {
    title: ['商品标题', '商品名称', '商品全称', 'goods_name', 'goodsname', 'warename', 'ware_name', 'productname', 'producttitle', 'goodstitle'],
    subtitle: ['副标题', '商品副标题', '商品卖点', '广告词', '广告语', '商品短标题', '短标题', 'subtitle', 'adword'],
    description: ['商品描述', '商品介绍', '商品详情描述', '商品详情', '图文描述', 'goods_desc', 'goodsdesc', 'waredesc'],
    brand: ['品牌', '品牌名称', '商品品牌', 'brand', 'brandname'],
    category: ['商品类目', '所属类目', '商品分类', '商品类别', 'categoryname'],
    model: ['型号', '产品型号', '商品型号', '规格型号', 'model'],
    freight: ['运费模板', '物流模板', '运费模版', '配送模板'],
    afterSale: ['售后服务', '售后说明', '售后保障', '售后政策', 'aftersale'],
  };
  const matches = (el, list) => names(el).some(n => list.includes(n));
  const titles = controls.filter(el => el.tagName !== 'SELECT' && matches(el, aliases.title));
  if (titles.length !== 1) return slot ? null : { problem: '没有识别出唯一的商品标题栏。请检查店铺和发布页，必要时手动填写。' };
  if (titles[0].value && titles[0].value !== (expectedTitle ?? fields.title)) {
    return slot ? null : { problem: '后台已有其他商品标题。为避免混填，请核对草稿和目标商品，或新建空白发布页。' };
  }
  if (slot) {
    if (!expectedTitle || titles[0].value !== expectedTitle) return null;
    const labels = {
      main: ['主图', '商品主图', '主图上传', '商品图片', '轮播图', '商品轮播图', 'mainimage', 'mainimages', 'main_images'],
      detail: ['详情图', '商品详情', '图文详情', '商品详情图', '商品详情图片', '详情图片', '详情图上传', 'detailimages', 'detail_images'],
    };
    const targets = [];
    for (const el of all(document, 'input[type=file]').filter(safe)) {
      let section = el.closest('fieldset,section,.ant-form-item,.el-form-item,.form-item,.form-group,[role=group]');
      if (section && all(section, 'input[type=file]').length > 1) section = null;
      const scope = section || el.parentElement;
      if (!scope || !shown(scope) || scope === document.body && !shown(el)) continue;
      const words = [...names(el), norm(section?.querySelector('legend,h2,h3,h4,.form-label,.ant-form-item-label')?.innerText)];
      if (words.some(w => labels[slot].includes(w)) && !words.some(w =>
        labels[slot === 'main' ? 'detail' : 'main'].includes(w) || /视频|白底|凭证|logo|水印/.test(w))) targets.push({ el, scope });
    }
    if (targets.length !== 1) return null;
    const { el, scope } = targets[0];
    const accept = el.accept.toLowerCase().split(',').map(s => s.trim());
    if (el.files?.length || !el.multiple && formats.length !== 1 || el.hasAttribute('webkitdirectory') ||
        el.accept && formats.some(ext => !accept.includes(ext) && !accept.includes('image/*') &&
          !accept.includes(ext === '.png' ? 'image/png' : 'image/jpeg')) ||
        scope.querySelector('img[src],video,.ant-upload-list-item,.el-upload-list__item,[style*="background-image"]')) return null;
    return el;
  }

  const written = new Set(), filled = [], skipped = [];
  function assign(label, value, candidates) {
    if (value == null || String(value).trim() === '') return;
    const el = candidates[0];
    if (candidates.length !== 1 || !safe(el) || !shown(el) || written.has(el) || !current()) return skipped.push(label);
    let raw = String(value);
    if (el.tagName === 'SELECT') {
      const options = Array.from(el.options).filter(o => !o.disabled && !o.closest('optgroup[disabled]') &&
        o.value && o.text.trim() === raw.trim());
      if (el.multiple || options.length !== 1) return skipped.push(label);
      raw = options[0].value;
    }
    if (el.value === raw) return; // Already set, do not dispatch duplicate change events.
    if (el.value !== '' || el.maxLength >= 0 && el.maxLength < raw.length ||
        el.tagName === 'INPUT' && /[\r\n]/.test(raw) || el.type === 'number' && !/^\d+(?:\.\d+)?$/.test(raw)) {
      return skipped.push(label);
    }
    const prototype = el.tagName === 'SELECT' ? HTMLSelectElement.prototype :
      el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    written.add(el);
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, raw);
    if (!el.validity.valid) {
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, '');
      return skipped.push(label);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    (el.isConnected && el.value === raw ? filled : skipped).push(label);
  }
  for (const [key, words] of Object.entries(aliases)) {
    const targets = controls.filter(el => matches(el, words) && (!['category', 'freight'].includes(key) || el.tagName === 'SELECT'));
    assign(words[0], fields[key], targets);
    if (key === 'title' && titles[0].value !== fields.title) {
      return { problem:'无法完整填写商品标题。请检查标题长度和页面限制，手动核对后再补填。' };
    }
  }

  const skuAliases = {
    name: ['规格名称', '规格', '规格值', '商品规格', '销售属性', 'sku名称'],
    code: ['商家编码', '商家sku编码', '商家货号', '商品货号', '货号', '外部编码', 'outer_id', 'outerid'],
    price: platform === 'pdd' ? ['单买价', '单独购买价', '单独购买价格', '单购价', '单独购买'] :
      ['京东价', '销售价', '售价', '商品售价', '商品价格', 'jdprice'],
    groupPrice: ['拼单价', '拼团价', '团购价', '拼单价格', '多人团价格', '多人团价', '拼团价格'],
    stock: ['库存', '库存量', '商品库存', '库存数量', '可售库存', '数量库存', 'stock', 'quantity'],
  };
  const reserved = new Set(Object.values({ ...aliases, ...skuAliases }).flat());
  for (const { name, value } of fields.attributes || []) {
    const key = norm(name);
    const targets = !key || reserved.has(key) || sensitive.test(key) || /价格|成本|库存|金额|折扣|账户|联系方式|收货|地址/.test(key)
      ? [] : controls.filter(el => !el.closest('table') && names(el, false).includes(key));
    assign('属性 · ' + name, value, targets);
  }

  // Never assume the merchant's variant order matches the order in the draft.
  const rows = [], skus = fields.skus || [];
  for (const table of all(document, 'table').filter(shown)) {
    const header = table.tHead?.rows[0] || table.rows[0];
    if (!header || table.tHead?.rows.length > 1) continue;
    const cols = Array.from(header.cells, h => norm(h.innerText).replace(/[（(](?:元|件|个)[）)]$/, ''));
    if (!cols.some(v => skuAliases.price.includes(v) || skuAliases.stock.includes(v))) continue;
    for (const tr of Array.from(table.rows).filter(tr => tr !== header && shown(tr))) {
      const cells = Array.from(tr.cells);
      if (cells.length !== cols.length || [...header.cells, ...cells].some(c => c.colSpan !== 1 || c.rowSpan !== 1)) continue;
      const values = words => cells.flatMap((c, i) => words.includes(cols[i])
        ? [c.innerText.trim(), ...all(c, 'input[type=text],input:not([type])').filter(shown).map(el => el.value)].filter(Boolean)
        : []);
      rows.push({
        names: values(skuAliases.name), codes: values(skuAliases.code),
        targets: words => controls.filter(el => words.includes(cols[cells.findIndex(c => c.contains(el))])),
      });
    }
  }
  const fits = (row, sku) => (!row.names.length || row.names.includes(sku.name)) &&
    (!row.codes.length || row.codes.includes(sku.code)) && (row.names.length || row.codes.length || (skus.length === 1 && rows.length === 1));
  skus.forEach((sku, index) => {
    const candidates = rows.filter(row => fits(row, sku));
    const row = candidates.length === 1 && skus.filter(s => fits(candidates[0], s)).length === 1 ? candidates[0] : null;
    for (const [key, words] of Object.entries(skuAliases)) {
      if (platform !== 'pdd' && key === 'groupPrice') continue;
      if (key === 'name' && row?.names.includes(sku.name) || key === 'code' && row?.codes.includes(sku.code)) continue;
      const targets = row ? row.targets(words) : !rows.length && skus.length === 1 ?
        controls.filter(el => !el.closest('table') && matches(el, words)) : [];
      assign('规格 ' + (index + 1) + ' · ' + words[0], sku[key], targets);
    }
  });
  return { filled, skipped };
}
