const $ = id => document.getElementById(id);
const endpoint = '/api/pdp/logos';
const positions = { left: '左上', center: '居中', right: '右上' };
const sizes = { small: '小', medium: '中', large: '大' };

export function describeFlyerExtras(value) {
  const labels = { usage: '适用场景', notes: '表底附注', footer: '页脚声明' };
  const selected = (value || 'none').split(',').map(k => labels[k]).filter(Boolean);
  return selected.length ? '显示' + selected.join('、') : '不显示附加内容';
}

export function logoParams(cfg) {
  return cfg.logo ? { logo: cfg.logo, logoPosition: cfg.logoPosition || 'left', logoSize: cfg.logoSize || 'medium' } : {};
}

export function initBrand({ api, readFileAsBase64, showToast, getConfig, allConfigs, getTemplate,
  getOutput, pickOutput, getMcpOutputId, isExporting, onChange, onLogoError, getRequest }) {
  let logos = [], busy = false, loadError = '', requestId = 0;
  const card = $('logoCard');
  const list = $('logoList');
  const selected = () => logos.find(item => item.id === getConfig().logo);
  const missing = () => Boolean(getConfig()?.logo && !selected());

  function switchPanel(brand) {
    $('brandPane').hidden = !brand;
    $('outputPane').hidden = brand;
    $(brand ? 'skuDock' : 'productSlot').append($('productRow'));
  }
  $('showBrand').onclick = $('designSummary').onclick = () => switchPanel(true);
  $('editOutput').onclick = () => switchPanel(false);

  function describe() {
    const cfg = getConfig();
    if (!cfg.logo) return '不使用 Logo';
    const item = selected();
    return item ? 'Logo · ' + item.name + '（' + positions[cfg.logoPosition] + ' / ' + sizes[cfg.logoSize] + '）' :
      'Logo 已不可用，请重新选择';
  }

  function sync() {
    const cfg = getConfig();
    if (!cfg) return;
    const empty = !logos.length && !cfg.logo;
    $('designText').hidden = true;
    $('designSummary').textContent = [getTemplate()?.name, describe()].join(' · ') + ' ↗';
    $('logoScope').hidden = !empty;
    $('logoDrop').hidden = !empty;
    $('addLogo').hidden = empty;
    list.hidden = empty;
    for (const btn of list.children) btn.setAttribute('aria-pressed', String(btn.dataset.id === cfg.logo));
    $('logoOptions').hidden = !selected();
    $('logoPosition').value = cfg.logoPosition;
    $('logoSize').value = cfg.logoSize;
    const problem = loadError || (missing() && '默认或所选 Logo 已不可用，请重新选择再出图。');
    $('logoHint').textContent = problem || (cfg.logo ? '仅替换首屏品牌文字，产品资料保持不变。' :
      empty ? '未选 Logo 时保留产品的品牌文字。' : '两条工作流共用本机图库，分别选择 Logo。');
    $('logoHint').classList.toggle('is-error', Boolean(problem));
    $('reloadLogos').hidden = !problem;
  }

  function setLogo(cfg, id) {
    cfg.logo = id;
    if (!id) {
      cfg.logoPosition = 'left';
      cfg.logoSize = 'medium';
    }
  }

  function populate(entries) {
    logos = entries;
    loadError = '';
    list.replaceChildren();
    for (const { id, name } of [{ id: '', name: '不使用' }, ...logos]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'logo-tile';
      button.dataset.id = id;
      button.title = id ? name + ' · ' + id : '保留产品原有的品牌文字';
      const frame = document.createElement('div');
      frame.className = 'logo-image';
      if (id) {
        const img = new Image();
        img.alt = '';
        img.loading = 'lazy';
        img.src = endpoint + '?id=' + encodeURIComponent(id);
        img.onerror = () => {
          if (!button.isConnected) return;
          button.disabled = true;
          logos = logos.filter(item => item.id !== id);
          loadError = '部分 Logo 无法读取，请重新载入。';
          sync();
          onLogoError();
        };
        frame.append(img);
      }
      const label = document.createElement('span');
      label.textContent = name;
      button.append(frame, label);
      button.onclick = () => {
        if (!getConfig() || busy || isExporting() || getConfig().logo === id) return;
        setLogo(getConfig(), id);
        onChange();
      };
      list.append(button);
    }
    sync();
  }

  async function load() {
    const request = ++requestId;
    try {
      const result = await api(endpoint);
      if (request === requestId) populate(result.logos);
    } catch (e) {
      if (request !== requestId) return;
      populate([]);
      loadError = e.message;
      sync();
    }
  }

  // Uploading adds a workspace asset. Only the initiating workflow should select it.
  async function manage(file) {
    const cfg = getConfig();
    if (!cfg || busy || isExporting()) return;
    if (file && (!/\.(png|jpe?g|webp)$/i.test(file.name) || !file.size || file.size > 5 * 1024 * 1024)) {
      return showToast('请选择 5 MB 以内的 PNG、JPG 或 WebP 图片。', 'err');
    }
    const item = selected();
    if (!file && (!item || !window.confirm('从本机共享库删除「' + item.name + '」？两条工作流都将移除这张 Logo，已导出的图片不受影响。'))) return;
    busy = true;
    card.inert = true;
    card.setAttribute('aria-busy', 'true');
    try {
      if (!getOutput()) await pickOutput('选择本次输出目录，Logo 保存在本机工作空间');
      if (!getOutput()) return;
      const body = file ? { action: 'upload', name: file.name, dataBase64: await readFileAsBase64(file) } :
        { action: 'delete', logo: item.id };
      const result = await api(endpoint, { method: 'POST', body: JSON.stringify({ ...body, outRoot: getOutput() }) });
      ++requestId;
      if (file) setLogo(cfg, result.id);
      else for (const current of allConfigs()) if (current.logo === item.id) setLogo(current, '');
      populate(result.logos);
      onChange(cfg);
      if (file && cfg === getConfig()) {
        const button = list.querySelector('[aria-pressed=true]');
        button?.focus({ preventScroll: true });
        button?.scrollIntoView({ block: 'nearest' });
      }
      showToast(!file ? '已从本机 Logo 库删除。' : result.duplicate ? '该 Logo 已在本机库中。' : 'Logo 已保存到本机库。', 'ok');
    } catch (e) {
      showToast(e.message, 'err');
      if (e.httpStatus === 409) await load();
    } finally {
      card.inert = false;
      card.setAttribute('aria-busy', 'false');
      busy = false;
    }
  }

  $('logoDrop').onclick = $('addLogo').onclick = () => $('logoFile').click();
  $('logoFile').onchange = event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) manage(file);
  };
  card.ondragover = e => { e.preventDefault(); card.classList.add('is-dragging'); };
  card.ondragleave = e => { if (!card.contains(e.relatedTarget)) card.classList.remove('is-dragging'); };
  card.ondrop = e => {
    e.preventDefault();
    card.classList.remove('is-dragging');
    if (e.dataTransfer.files.length !== 1) return showToast('请一次上传一张 Logo。', 'err');
    manage(e.dataTransfer.files[0]);
  };
  $('deleteLogo').onclick = () => manage();
  $('reloadLogos').onclick = async () => { await load(); onChange(null); };
  for (const key of ['logoPosition', 'logoSize']) {
    $(key).onchange = () => {
      if (busy || isExporting()) return sync();
      getConfig()[key] = $(key).value;
      onChange();
    };
  }

  async function copy(text, message) {
    $('designText').hidden = true;
    try {
      await navigator.clipboard.writeText(text);
      showToast(message, 'ok');
    } catch {
      $('designText').hidden = false;
      $('designText').value = text;
      $('designText').select();
      $('designText').scrollIntoView({ block: 'nearest' });
      showToast('请按 Ctrl+C 复制所选内容。');
    }
  }

  $('copyAiDesign').onclick = async () => {
    const request = getRequest();
    if (!request) return;
    const outputId = await getMcpOutputId();
    if (!outputId) return;
    const { workflowId, template, preset, theme, logo, logoPosition, logoSize, imageFit, width, format, maxSliceHeight } = request;
    const ecom = workflowId === 'ecommerce-detail';
    const tool = ecom ? 'workbench_run_ecommerce' : 'workbench_run_pdp';
    const args = { outputId, template, preset: ecom ? preset : undefined, theme, logo: logo || '', logoPosition, logoSize, imageFit,
      flyerExtras: request.flyerExtras, width, format, maxSliceHeight };
    const text = [
      '请使用产品营销工作台 MCP 为我指定的产品生成' + (ecom ? '电商详情页' : '高清彩页') + '。先用空参数 {} 调用 workbench_status，核对 outputRoot 已设置且 outputId 与下方一致。',
      '逐款确认产品来源，工作台内的型号用 sku，外部产品用我指定的含 spec.yaml 的绝对目录 dir，二选一。缺少资料请先问我，不要用演示产品代替。',
      ...(ecom ? [] : ['详情彩页' + describeFlyerExtras(request.flyerExtras) + '。适用场景、表底附注和页脚声明按 flyerExtras 选择，由工作台排版。保留原始参数和测量条件，勿编造或移入其他模块。']),
      '只传该来源给 workbench_qa_check。质检通过后，将同一来源加入下列参数，实际调用 ' + tool + ' 出图。',
      JSON.stringify(args),
      '成品只交由工作台输出。不传 outRoot，不修改默认目录，不在 AI 工作区另行渲染。缺少产品、工具、目录或标识不一致时请停下说明。',
      '读取模板或质检不算出图。请核对 exportStatus 为 exported，逐款返回 outDir、完整长图路径和图片数量。',
    ].join('\n');
    await copy(text, '指令已复制，尚未出图。请连同产品型号或资料目录发给已连接 MCP 的外部 AI。');
  };

  $('copyDesign').onclick = async () => {
    const request = getRequest();
    if (!request) return;
    const { workflowId, template, preset, theme, logo, logoPosition, logoSize, width, format, maxSliceHeight } = request;
    const args = { template, preset, theme, logo, 'logo-position': logoPosition, 'logo-size': logoSize, 'image-fit': request.imageFit,
      'flyer-extras': request.flyerExtras, width, format, 'max-slice-height': maxSliceHeight };
    const parts = ['node core/runner.mjs run', workflowId];
    for (const [name, value] of Object.entries(args)) {
      if (!value) continue;
      const safe = name === 'flyer-extras' ? /^(?:none|(?:usage|notes|footer)(?:,(?:notes|footer)){0,2})$/ : /^[a-zA-Z0-9_][\w.-]*$/;
      if (!safe.test(value)) return showToast('当前模板或预设的编号无法安全复制到命令行。', 'err');
      parts.push('--' + name, value);
    }
    await copy(parts.join(' '), '已复制命令行参数，使用时请补充型号并核对输出目录。');
  };
  return { sync, load, missing, describe, switchPanel, busy: () => busy };
}
