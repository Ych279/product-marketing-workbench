import { getSpecGroups, requiresMemberModel } from './shop-specifications.mjs';
import { variantMarkup } from './variants.mjs';

// These are field suggestions only. No product value enters a plan until typed.
const categories = { kit: '组合套装', speaker: '音箱', amp: '功放', mic: '话筒', display: '显示屏', other: '其他品类' };
const basic = [['品牌'], ['产品型号'], ['产品名称'], ['版本 / 配置']];
const physical = [['外形尺寸', 'mm', '宽 × 高 × 深'], ['净重', 'kg'], ['供电要求', '', '电压、频率或直流输入']];
const power = [['额定功率（RMS）', 'W'], ['峰值功率', 'W']];
const audio = [
  ['低音单元', '', '尺寸 × 数量'], ['高音单元', '', '尺寸 × 数量'], ['频率响应', 'Hz', '上下限与偏差'],
  ['标称阻抗', 'Ω'], ['灵敏度', 'dB', '注明测量基准与距离'], ['最大声压级', 'dB'], ['覆盖角度', '°', '水平 × 垂直'],
];
const amp = [...power, ['通道数'], ['总谐波失真', '%'], ['信噪比', 'dB'], ['输入接口'], ['输出接口']];
const display = [['屏幕尺寸', '英寸'], ['分辨率', 'px', '水平 × 垂直'], ['亮度', 'cd/m²'], ['触控方式'], ['旋转范围', '°'], ['信号接口']];
const mic = [['拾音指向'], ['工作频段', 'MHz'], ['通道数'], ['频率响应', 'Hz'], ['输出接口'], ['电池规格'], ['续航时间', 'h']];
const suggestions = {
  kit: { 音箱: audio, 话筒: mic, 功放: amp, 显示屏: display, 直播与连接: [['直播方式'], ['监听方式'], ['联网方式']] },
  mic: { 话筒与接收机: mic },
  amp: { 功放输出: amp },
  speaker: { 声学系统: audio, 功率与连接: [...power, ['输入接口'], ['安装方式']] },
  display: { 显示与触控: display, 结构与安装: [['安装方式'], ['支架规格']] },
  other: { 核心规格参数: [['功能'], ['接口'], ['材质']] },
};
const escapeHtml = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const title = ({group, model}) => [group || '核心规格参数', model].filter(Boolean).join(' · ');
const same = (a, b) => (a.group || '') === (b.group || '') && (a.model || '') === (b.model || '');

function validate(plan) {
  if (plan.includeTable !== false && plan.tableError) throw new Error(plan.tableError + '，请修正来源或取消绑定规格表。');
  const groups = getSpecGroups(plan, plan.tableRows);
  if (plan.variants && plan.category==='kit') throw new Error('同款多规格不能用于组合套装。');
  if (!groups.length && !plan.variants) throw new Error('请填写至少一项有效技术参数，或绑定当前产品的规格表。');
  return groups;
}

function tableHtml(groups,plan) {
  if (!groups.length && plan.variants) return variantMarkup(plan.variants);
  return '<section class="shop-tech-paper"><div class="shop-tech-head"><span>SPECIFICATIONS</span><h3>产品技术参数</h3></div>'
    + '<table aria-label="产品技术参数"><colgroup><col style="width:39%"><col></colgroup>'
    + groups.map(g => '<tbody><tr><th colspan="2" scope="rowgroup">' + escapeHtml(g.title) + '</th></tr>'
      + g.rows.map(r => '<tr><th scope="row">' + escapeHtml(r.label) + '</th><td>' + escapeHtml(r.value) + '</td></tr>').join('')
      + '</tbody>').join('') + '</table></section>';
}

function hasRows(plan) {
  try { return validate(plan).length>0; } catch { return false; }
}

function preview(plan) {
  try { return tableHtml(validate(plan),plan); }
  catch (e) { return '<div class="shop-tech-empty"><strong>产品技术参数</strong><span>' + escapeHtml(e.message) + '</span></div>'; }
}

function mount({ editor, preview: canvas, plan, onChange }) {
  plan.specs ??= [];
  const root = document.createElement('section');
  root.className = 'shop-tech-form';
  editor.replaceChildren(root);
  const find = s => root.querySelector(s);
  let current = { group: plan.specs[0]?.group ?? '基本信息', model: plan.specs[0]?.model || '' };
  let choices = [], fields = [];

  function refresh() {
    const notice = find('[data-notice]');
    try {
      const groups = validate(plan);
      canvas.innerHTML = tableHtml(groups,plan);
      notice.textContent = '';
      find('[data-count]').textContent = groups.reduce((n, g) => n + g.rows.length, 0) + ' 项';
    } catch (e) {
      find('[data-count]').textContent = '待核对';
      notice.textContent = e.message;
      canvas.innerHTML = preview(plan);
    }
  }
  function changed() {
    refresh();
    onChange();
  }

  function valueInput(row, k, label, limit, hint = '') {
    return '<input data-col="' + k + '" maxlength="' + limit + '" aria-label="' + label + '" placeholder="'
      + escapeHtml(hint || label) + '" value="' + escapeHtml(row[k]) + '">';
  }
  function fieldHtml({ row, suggested, hint }, i) {
    const unit = valueInput(row, 'unit', '单位', 24);
    const powerField = /功率/.test(row.name);
    const condition = valueInput(row, 'condition', '测试条件', 220, powerField ? '负载 Ω、测试频率及条件' : '可选 · 频率、基准、距离等');
    return '<div class="shop-tech-field" data-row="' + i + '">'
      + '<div class="shop-tech-name">' + (suggested ? '<strong>' + escapeHtml(row.name) + '</strong>' : valueInput(row, 'name', '参数名', 80))
      + '<button type="button" data-remove="' + i + '"' + (!plan.specs.includes(row) ? ' hidden' : '') + '>'
      + (suggested ? '清空' : '移除') + '</button></div>'
      + '<div class="shop-tech-pair">' + valueInput(row, 'value', '参数值', 500, hint || '留空不展示') + unit + '</div>'
      + (powerField ? condition : '<details' + (row.condition ? ' open' : '') + '><summary>测试条件</summary>' + condition + '</details>') + '</div>';
  }
  function render() {
    const templates = {
      基本信息: basic, ...suggestions[plan.category], 机身与供电: physical,
      随箱清单: [['随箱物品', '', '已核对的名称、型号与数量']],
    };
    choices = [];
    const add = item => {
      if (!choices.some(c => same(item, c))) choices.push({group: item.group || '', model: item.model || ''});
    };
    for (const group of Object.keys(templates)) {
      const rows = plan.specs.filter(r => r.group === group);
      if (!rows.length) add({group});
      else rows.forEach(add);
    }
    plan.specs.forEach(add);
    add(current);
    const rows = plan.specs.filter(r => same(r, current));
    fields = [];
    const defaults = Object.hasOwn(templates, current.group) ? templates[current.group] : [];
    for (const [name, unit = '', hint] of defaults) {
      const row = rows.find(r => r.name === name) || {...current, name, unit, value: '', condition: ''};
      fields.push({row, suggested: true, hint});
    }
    for (const row of rows) if (!fields.some(f => f.row === row)) fields.push({row});
    const required = requiresMemberModel(plan.category, current.group);
    const count = plan.tableRows?.length || 0;
    root.innerHTML = '<div class="shop-tech-heading"><strong>参数核对</strong><span aria-live="polite" data-count></span></div>'
      + '<label>产品类别<select data-category>' + Object.entries(categories).map(([key, name]) =>
        '<option value="' + key + '"' + (key === plan.category ? ' selected' : '') + '>' + name + '</option>').join('') + '</select></label>'
      + '<label class="shop-tech-binding"><input type="checkbox" data-table' + (plan.includeTable !== false ? ' checked' : '')
      + '>绑定当前规格表（' + count + ' 行）</label>'
      + '<div class="shop-tech-note">' + (count ? '表格内容与手填参数合并展示。取消绑定不修改原表。' : '可在「素材与文案」绑定 Excel / CSV 规格表。') + '</div>'
      + '<div role="status" data-notice></div>'
      + '<label>参数分组<select data-section>' + choices.map((c, i) =>
        '<option value="' + i + '"' + (same(c, current) ? ' selected' : '') + '>' + escapeHtml(title(c)) + '</option>').join('') + '</select></label>'
      + '<details class="shop-tech-new"><summary>＋ 新建分组或同类设备</summary>'
      + '<input maxlength="64" aria-label="新分组" placeholder="分组名称" data-group>'
      + '<input maxlength="80" aria-label="新设备型号" placeholder="设备型号（套装成员请填写）" data-model>'
      + '<button type="button" data-create>添加分组</button></details>'
      + (required || current.model ? '<label>本组设备型号<input data-member maxlength="80" value="'
        + escapeHtml(current.model) + '" placeholder="按型号分组展示"></label>' : '')
      + fields.map(fieldHtml).join('')
      + '<button type="button" data-add>＋ 自定义参数</button>';
    refresh();
  }

  root.addEventListener('input', e => {
    const input = e.target;
    if (input.hasAttribute('data-member')) {
      const newModel = input.value.trim();
      if (newModel === current.model) return;
      for (const {row} of fields) if (!plan.specs.includes(row) || same(row, current)) row.model = newModel;
      current.model = newModel;
      find('[data-section]').selectedOptions[0].textContent = title(current);
      if (fields.length && !fields.some(f => plan.specs.includes(f.row))) plan.specs.push(fields[0].row);
      changed();
    }
    if (!input.dataset.col) return;
    const container = input.closest('[data-row]');
    const {row} = fields[Number(container.dataset.row)];
    row[input.dataset.col] = input.value;
    if (!plan.specs.includes(row)) plan.specs.push(row);
    container.querySelector('[data-remove]').hidden = false;
    changed();
  });
  root.addEventListener('change', e => {
    const el = e.target;
    if (el.hasAttribute('data-category')) {
      if (el.value !== 'kit' && [...plan.main, ...plan.detail].some(c => c.kitLayout)) {
        el.value = plan.category;
        find('[data-notice]').textContent = '请先将主图和详情中的套装版式切回「原编排」，再更改产品类别。';
        return;
      }
      if (plan.specs.some(row => row.value) && !window.confirm('切换类别会更换字段建议，保留手填参数。请确认这些数据属于当前商品。继续吗？')) {
        el.value = plan.category;
        return;
      }
      plan.category = el.value;
      current = {group:'基本信息',model:''};
      render();
      onChange();
    } else if (el.hasAttribute('data-table')) {
      plan.includeTable = el.checked;
      changed();
    } else if (el.hasAttribute('data-section')) {
      current = {...choices[Number(el.value)]};
      render();
    }
  });

  root.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button || !root.contains(button)) return;
    if (button.hasAttribute('data-create')) {
      const group = find('[data-group]').value.trim();
      const model = find('[data-model]').value.trim();
      if (!group) return find('[data-group]').focus();
      current = {group, model};
      const exists = choices.some(c => same(c, current));
      if (!exists) plan.specs.push({...current, name: '', value: '', unit: '', condition: ''});
      render();
      if (!exists) onChange();
    } else if (button.hasAttribute('data-add')) {
      plan.specs.push({...current, name: '', value: '', unit: '', condition: ''});
      render();
      onChange();
      root.querySelector('[data-row="' + (fields.length - 1) + '"] [data-col="name"]')?.focus();
    } else if (button.hasAttribute('data-remove')) {
      const row = fields[Number(button.dataset.remove)].row;
      const index = plan.specs.indexOf(row);
      if (index < 0) return;
      plan.specs.splice(index, 1);
      render();
      onChange();
    }
  });
  render();
}

window.ShopSpecs = Object.freeze({ mount, preview, validate, hasRows });
