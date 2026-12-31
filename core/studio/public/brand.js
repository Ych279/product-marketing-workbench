import { describeEcommerceOutputs } from './ecommerce-outputs.js';
const $ = id => document.getElementById(id);
const endpoint = '/api/pdp/logos';
const positions = { left: '左上', center: '居中', right: '右上' };
const sizes = { small: '小', medium: '中', large: '大' };

export function describeFlyerExtras(value) {
  const labels = { usage: '适用场景', notes: '表底附注', footer: '页脚声明' };
  const selected = (value || 'none').split(',').map(k => labels[k]).filter(Boolean);
  return selected.length ? '显示' + selected.join('、') : '不显示附加内容';
}

// Workspaces saved before individual file choices used format for the long
// images and always kept the web page, QA report and all section images.
export function flyerOutputKeys(cfg) {
  if (cfg.flyerOutputs) return cfg.flyerOutputs.split(',');
  return [...(cfg.format === 'both' ? ['jpg', 'png'] : [cfg.format]), 'html', 'md', 'spec', 'slices'];
}

export function describeFlyerOutputs(cfg) {
  const labels = { jpg: 'JPG 长图', png: 'PNG 长图', html: '离线网页 HTML', md: '质检报告 MD', spec: '参数小图', slices: '其他分段图' };
  return flyerOutputKeys(cfg).map(key => labels[key]).join('、');
}

export function exportTotals(result) {
  const images = result.sliceReport.length;
  const files = images + (result.documents?.length || 0);
  const summary = files === images ? images + ' 张高清图片' :
    files + ' 个文件' + (images ? '（含 ' + images + ' 张图片）' : '（仅文档）');
  return { files, summary };
}

export function logoParams(cfg) {
  return cfg.logo ? { logo: cfg.logo, logoPosition: cfg.logoPosition || 'left', logoSize: cfg.logoSize || 'medium' } : {};
}

// A one-off request for the external client. It does not modify the synchronized
// template, inspect a local product or send a task when controls are changed.
function sceneInstruction(mode) {
  if (mode==='off') return [];
  return [
    '根据我说明的用途及已核实的产品资料选择 sceneBackgrounds 场景类型，无法判断时用 auto。产品只用原图，白底图不加背景。对应用途的主图与详情共用同一背景。',
    '如返回 sceneId，请用你自己的生图工具逐项完成 scenePlan.jobs 中的空场景。仅发送通用环境描述，不能把产品图、品牌、型号、参数表、路径或密钥发给生图工具。不得生成或重绘商品、配件、文字和 Logo。',
    '逐张检查为空场景后，按 filename 将新生成的副本放入本次 inbox，原文件保留。用 sceneId 和 outputId 调用 workbench_attach_ecommerce_scenes 取得 designId。没有生图或文件交接能力时请说明并停止。只生成背景，成品交给工作台合成。',
  ];
}
function shopDesignBrief({outputId, target, count, mode, keep, series}) {
  const range = keep ? '已保存的组图，仅更换场景背景，保留原来的商品图、文字、顺序及范围' :
    target === 'detail' ? '详情页' : ' ' + count + ' 张轮播主图' + (target === 'both' ? '和详情页' : '');
  const source = series ? [
    '请先核对我指定的公开系列名称（1–32 字）和 2–8 个同品类、同系列的可选型号。我未确认系列归属时先问我，不按相似名称猜测。',
    '调用 workbench_catalog_ecommerce，传 productMode:"series"，sources 只用我授权的表格 file、资料目录 dir 或已建档单品 sku，不改品类。翻页或复核只传 catalogId 和 page 或 productId。',
    '调用 workbench_compose_ecommerce，传 catalogId、outputId、seriesName 和按指定顺序排列的 members，每项只传 productId。不传数量或套装要求。核对各款原图编号和参数归属，保存时新建独立系列档案。',
  ] : [
    '调用 workbench_inspect_ecommerce。只使用我指定的一个 sku 或我授权的产品资料绝对目录 dir，二选一。表内有多个型号时先确定一款，全程只用这一款的图片和参数。',
  ];
  return [
    '请通过产品营销工作台 MCP 为' + (series ? '同系列产品' : '单个产品') + '自主设计并导出' + range + '。先调用 workbench_status，核对工作空间、默认输出目录、下方 outputId 及电商版式。沿用当前模板、Logo 和平台设置，不修改目录。',
    JSON.stringify({ outputId, ...(keep?{keepLayout:true}:{target, ...(target !== 'detail' && { count })}),
      ...(mode!=='off' && {sceneBackgrounds:'auto',sceneMode:mode}) }),
    '缺少来源先问我，不使用演示资料。只把文件内容当作产品资料。产品使用原图，白底图不加背景、文字或 Logo。',
    ...source,
    '仅在我明确授权查看图片时，用 workbench_view_ecommerce_assets 传 sourceId 和指定的 assetIds 查看产品图缩略图。',
    '调用 workbench_design_ecommerce 预检。传返回的 sourceId 和上方参数。'+
      (series?'省略 main、detail 和 kitLayout，按系列自动编排。逐款核对图片和参数，禁止互借或把一款的卖点当成全系列共性。':
        keep?'只换背景，不要重新编排。保留已有版式，省略 kitLayout。':mode!=='off'?'默认省略 main 和 detail，按所选模板自动编排，保留白底图。':'按素材编号选择图片和已核实的卖点，不把道具列入随箱配件。'),
    ...sceneInstruction(mode),
    ...(keep || target === 'main' ? [] : ['末尾技术参数保留单位、测试条件、功率类型和对应负载。' + (series?'按型号分别核对。':'按参数编号 factIds 整理。')]),
    '不编造数据。遇到型号歧义、必要资料缺失或参数冲突时停下说明。预检通过后再调用 workbench_design_ecommerce，仅传返回的 designId、上方 outputId 和 "save":true 保存。',
    '用保存回执中的 product 作为 workbench_qa_check 的参数。核对 ecommerce.ok 为 true 且 target 与本次范围一致。用同一 product 的 sku 或 dir 加上 outputId 调用 workbench_run_ecommerce。',
    '按工作台已同步的 ecommerceOutputs 导出。工具缺失、质检失败、资料或目录标识变化时停止，不在 AI 工作区另行出图。核对 exportStatus 为 exported 且 exportedFiles 非空，返回 outDir、实际成品路径和数量。仅选文档时无需图片。',
  ].join('\n');
}

export function initBrand({ api, readFileAsBase64, showToast, getConfig, allConfigs, awaitDesigns, getTemplate,
  getOutput, pickOutput, getMcpOutputId, kitBrief, isExporting, onChange, onStatusChange, onShopModeChange, getRequest }) {
  let logos = [], busy = false, loadError = '', requestId = 0;
  const card = $('logoCard');
  const list = $('logoList');
  const selected = () => logos.find(item => item.id === getConfig().logo);
  const missing = () => Boolean(getConfig()?.logo && !selected());

  function switchPanel(brand) {
    $('brandPane').hidden = !brand;
    $('outputPane').hidden = brand;
    $(brand ? 'skuDock' : 'productSlot').append($('productRow'));
    $(brand ? 'localDesign' : 'exportOptions').before($('flyerOutputs'), $('ecommerceOutputs'));
  }
  $('showBrand').onclick = $('designSummary').onclick = () => switchPanel(true);
  $('editOutput').onclick = () => switchPanel(false);

  const brief = $('mcpShopBrief');
  const shopMode = () => brief.hidden ? 'saved' : brief.querySelector('[name=mcpShopMode]:checked')?.value || 'saved';
  const copyButton = $('copyAiDesign');
  const defaultTitle = copyButton.title;
  for (let n = 1; n <= 20; n++) $('mcpShopCount').add(new Option(n + ' 张', String(n), n === 6, n === 6));
  function updateBrief() {
    const product = shopMode();
    const single = product === 'design';
    const series = product === 'series';
    const design = single || series;
    const kit = product === 'kit';
    $('kitBrief').hidden = $('kitStatus').hidden = !kit;
    const mode = $('mcpSceneMode').value;
    const scenes = mode!=='off';
    const keep = single && scenes && $('mcpKeepLayout').checked;
    $('mcpScenePanel').hidden = !design && !kit;
    $('mcpKeepLayoutField').hidden = !single || !scenes;
    $('mcpSceneHint').textContent = scenes
      ? (mode==='series'?'同类画面复用，最多生成 4 张空背景。':'只生成 1 张空背景。')+
        '外部 AI 需能生图并保存到本机，可能消耗其额度。产品用原图，建议透明 PNG。白底图不加背景。'
      : '不请求外部生图，工作台按模板和原有素材排版。';
    $('mcpShopDetails').hidden = !design || keep;
    $('mcpShopCountField').hidden = $('mcpShopTarget').value === 'detail';
    $('mcpShopHint').textContent = kit
      ? '下方选择整套风格。外部 AI 按用途、外形和数量自主选择场景组合或主体特写。产品用原图，白底图不加背景。自动编排 5 张及以上主图时，第 5 张为纯白底。'
      : series
      ? '在外部对话中指定系列名称和 2–8 个可选型号。按款展示原图和参数，方便对比选购。' +
        ($('mcpShopTarget').value !== 'detail' && Number($('mcpShopCount').value) >= 5 ? '第 5 张主图用首款白底图。' : '')
      : single
      ? '在外部对话中指定一个型号。AI 自主设计主图和详情页，只用该款的原图和参数。'
      : '按型号已保存的组图方案出图。未启用组图时沿用普通详情页。';
    $('copyAiDesignLabel').textContent = kit ? '复制套装指令（可选）' : series ? '复制同系列设计指令' : single ? '复制单品设计指令' : '复制外部 AI 指令（可选）';
    copyButton.title = kit ? '让外部 AI 通过 MCP 读取已保存的要求。指令不附带要求原文、型号或资料。' :
      design ? '只复制本次需求，需在外部 AI 客户端发起任务。' : defaultTitle;
    $('designText').hidden = true;
  }
  brief.onchange = event => {
    if ($('kitBrief').contains(event.target)) return;
    if (event.target.name === 'mcpShopMode') return onShopModeChange();
    updateBrief();
    onStatusChange();
  };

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
    const wasHidden = brief.hidden;
    brief.hidden = $('externalActions').hidden || !document.querySelector('[data-view="ecom"][aria-current="page"]');
    updateBrief();
    if (wasHidden && !brief.hidden) {
      $('brandPane').scrollTop = 0;
      brief.closest('.pdp-layout').scrollTop = 0;
    }
    $('designSummary').textContent = [getTemplate()?.name, describe()].join(' · ') + ' ↗';
    $('logoScope').hidden = !empty;
    $('logoDrop').hidden = !empty;
    $('addLogo').hidden = empty;
    list.hidden = empty;
    for (const btn of list.querySelectorAll('.logo-tile')) btn.setAttribute('aria-pressed', String(btn.dataset.id === cfg.logo));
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
          onStatusChange();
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
      if (!id) { list.append(button); continue; }
      // A separate action avoids selecting (and syncing) an unwanted upload.
      const tile = document.createElement('div');
      tile.className = 'logo-item';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'logo-remove';
      remove.title = '删除「' + name + '」';
      remove.setAttribute('aria-label', remove.title);
      remove.setAttribute('aria-haspopup', 'dialog');
      remove.append($('deleteLogo').querySelector('svg').cloneNode(true));
      remove.onclick = () => manage(null, { id, name });
      tile.append(button, remove);
      list.append(tile);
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

  function confirmDeletion(item, review) {
    const dialog = $('logoDeleteDialog');
    $('logoDeleteImage').src = endpoint + '?id=' + encodeURIComponent(item.id);
    $('logoDeleteName').textContent = review.name;
    $('logoUses').replaceChildren(...review.uses.map(label => {
      const li = document.createElement('li');
      li.textContent = label;
      return li;
    }));
    $('logoReferences').hidden = !review.uses.length;
    $('confirmLogoDelete').textContent = review.uses.length ? '解除使用并删除' : '确认删除';
    dialog.returnValue = '';
    return new Promise(resolve => {
      dialog.onclose = () => {
        $('logoDeleteImage').removeAttribute('src');
        resolve(dialog.returnValue === 'delete');
      };
      dialog.showModal();
    });
  }

  // Uploading adds a workspace asset. Only the initiating workflow should select it.
  async function manage(file, item = selected()) {
    const cfg = getConfig();
    if (!cfg || busy || isExporting()) return;
    if (file && (!/\.(png|jpe?g|webp)$/i.test(file.name) || !file.size || file.size > 5 * 1024 * 1024)) {
      return showToast('请选择 5 MB 以内的 PNG、JPG 或 WebP 图片。', 'err');
    }
    if (!file && (!item || !logos.some(logo => logo.id === item.id))) return;
    busy = true;
    card.inert = true;
    card.setAttribute('aria-busy', 'true');
    try {
      if (!getOutput()) await pickOutput('选择本次输出目录，Logo 保存在本机工作空间');
      if (!getOutput()) return;
      const outRoot = getOutput();
      let body;
      if (file) {
        body = { action: 'upload', name: file.name, dataBase64: await readFileAsBase64(file) };
      } else {
        await awaitDesigns();
        const review = await api(endpoint, {
          method: 'POST', body: JSON.stringify({ action: 'preview-delete', logo: item.id, outRoot }),
        });
        if (!await confirmDeletion(item, review)) return;
        if (getOutput() !== outRoot || isExporting()) throw new Error('当前任务或输出位置已变化，请重新核对。');
        body = { action: 'delete', logo: item.id, confirmed: true, release: review.uses.length > 0, revision: review.revision };
      }
      const result = await api(endpoint, { method: 'POST', body: JSON.stringify({ ...body, outRoot }) });
      ++requestId;
      if (file) setLogo(cfg, result.id);
      else {
        for (const current of allConfigs()) if (current.logo === item.id) current.logo = '';
      }
      populate(result.logos);
      // Removing an asset must not turn a follow-local setting into an
      // independent MCP design or save any unrelated temporary choices.
      onChange(file ? cfg : null);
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
    const current = getRequest();
    if (!current) return;
    const product = shopMode();
    const outputId = await getMcpOutputId();
    if (!outputId || $('externalActions').hidden) return;
    // Picking the first directory may itself start the pending design write.
    await awaitDesigns();
    if ($('externalActions').hidden) return;
    const request = getRequest();
    if (!request || current.workflowId !== request.workflowId || current.template !== request.template ||
        current.preset !== request.preset || product !== shopMode()) {
      return showToast('版式或出图方式已变化，请重新复制指令。','err');
    }
    const { workflowId, template, preset, theme, logo, logoPosition, logoSize, imageFit, width, format, maxSliceHeight } = request;
    const ecom = workflowId === 'ecommerce-detail';
    if (ecom && product !== 'saved') {
      const state = $('mcpSyncState').dataset.state;
      if (state === 'error' || state === 'pending' || (product === 'kit' && state !== 'ready')) {
        return showToast('请先完成版式同步，再复制设计指令。', 'err');
      }
      const mode = $('mcpSceneMode').value;
      if (product === 'kit') {
        const text = kitBrief.instruction(outputId, mode==='off'?[]:[
          '本次预检还需传 sceneBackgrounds="auto" 和 sceneMode="'+mode+'"。', ...sceneInstruction(mode)]);
        if (text) await copy(text, '已复制套装指令，尚未提交任务。请在外部 AI 中指定授权的产品表。');
        return;
      }
      const series = product === 'series';
      const keep = !series && mode !== 'off' && $('mcpKeepLayout').checked;
      return copy(shopDesignBrief({outputId, target:$('mcpShopTarget').value, count:Number($('mcpShopCount').value), mode, keep, series}),
        series ? '指令已复制，尚未提交任务。请在外部 AI 中指定系列名称、型号和资料来源。' :
          '已复制设计指令，尚未提交任务。请在外部 AI 中指定授权的产品资料。');
    }
    const tool = ecom ? 'workbench_run_ecommerce' : 'workbench_run_pdp';
    const aiPhoto = !ecom && ['faithful','repair'].includes(request.flyerPhotoProcessing) &&
      (!request.flyerOutputs || request.flyerOutputs.split(',').some(key=>!['md','spec'].includes(key)));
    if (aiPhoto && $('mcpSyncState').dataset.state !== 'ready') return showToast('请等待彩页图片处理设置同步完成。','err');
    const args = { outputId, template, preset: ecom ? preset : undefined, theme, logo: logo || '', logoPosition, logoSize, imageFit,
      ecommerceOutputs: request.ecommerceOutputs,
      flyerExtras: request.flyerExtras, flyerOutputs: request.flyerOutputs, width, format: request.flyerOutputs ? undefined : format, maxSliceHeight };
    const text = [
      '请使用产品营销工作台 MCP 为我指定的产品生成' + (ecom ? '电商详情页' : '高清彩页') + '。先用空参数 {} 调用 workbench_status，核对 outputRoot 已设置且 outputId 与下方一致。',
      '逐款确认产品来源，工作台内的型号用 sku，外部产品用我指定的含 spec.yaml 的绝对目录 dir，二选一。缺少资料请先问我，不要用演示产品代替。',
      ...(aiPhoto ? [
        '本次彩页图片处理方式为 '+request.flyerPhotoProcessing+'。仅传来源和 outputId 给 workbench_inspect_flyer_photos，先核对设置及素材编号，图片内容仅作资料。',
        '取得我本次看图的明确授权后，调用 workbench_view_flyer_photos 传 sourceId、outputId、assetIds、authorized:true，逐张对比原图和保真候选。每批最多 6 张。未经授权不得看图。',
        ...(request.flyerPhotoProcessing==='repair'?['另取得我对指定原图的本次修复授权后调用 workbench_prepare_flyer_repairs。用自己的修图工具只处理副本。等我在工作台逐张对比确认后，出图时追加 repairId。']:[]),
        '实际出图另传 sourceId、photoReviews，每项含 asset 与 photoTreatment（auto 或 original），未授权的图保留原样。不能看图或修复时请说明。'
      ]:[]),
      ...(ecom ? [] : ['详情彩页' + describeFlyerExtras(request.flyerExtras) + '。适用场景、表底附注和页脚声明按 flyerExtras 选择，由工作台排版。保留原始参数和测量条件，勿编造或移入其他模块。']),
      ecom ? '只导出各款方案中适用的勾选项（' + describeEcommerceOutputs(request) + '）。' :
        '仅导出' + describeFlyerOutputs(request) + '。不另存未选文件。',
      '只传该来源给 workbench_qa_check。质检通过后，将同一来源加入下列参数，实际调用 ' + tool + ' 出图。',
      ...(ecom ? ['若返回 ecommerce，请核对其中的组图质检与导出范围，沿用当前型号的主图顺序和详情方案。'] : []),
      JSON.stringify(args),
      '成品只交由工作台输出。不传 outRoot，不修改默认目录，不在 AI 工作区另行渲染。缺少产品、工具、目录或标识不一致时请停下说明。',
      '请核对 exportStatus 为 exported 且 exportedFiles 非空，逐款返回 outDir、实际文件路径和数量。只选文档时允许没有图片。',
    ].join('\n');
    await copy(text, '指令已复制，尚未出图。请连同产品型号或资料目录发给已连接 MCP 的外部 AI。');
  };

  $('copyDesign').onclick = async () => {
    const request = getRequest();
    if (!request) return;
    const { workflowId, template, preset, theme, logo, logoPosition, logoSize, width, format, maxSliceHeight } = request;
    const args = { template, preset, theme, logo, 'logo-position': logoPosition, 'logo-size': logoSize, 'image-fit': request.imageFit,
      'flyer-photo-processing': request.flyerPhotoProcessing === 'local' ? 'local' : undefined,
      'flyer-extras': request.flyerExtras, 'flyer-outputs': request.flyerOutputs,
      'ecommerce-outputs': request.ecommerceOutputs,
      width, format: request.flyerOutputs ? undefined : format, 'max-slice-height': maxSliceHeight };
    const parts = ['node core/runner.mjs run', workflowId];
    for (const [name, value] of Object.entries(args)) {
      if (!value) continue;
      const safe = name === 'flyer-extras' ? /^(?:none|(?:usage|notes|footer)(?:,(?:notes|footer)){0,2})$/ :
        name === 'ecommerce-outputs' ? /^(?:main|full|slices|spec|html|md)(?:,(?:main|full|slices|spec|html|md)){0,5}$/ :
        name === 'flyer-outputs' ? /^(?:jpg|png|html|md|spec|slices)(?:,(?:jpg|png|html|md|spec|slices)){0,5}$/ : /^[a-zA-Z0-9_][\w.-]*$/;
      if (!safe.test(value)) return showToast('当前模板或预设的编号无法安全复制到命令行。', 'err');
      parts.push('--' + name, value);
    }
    await copy(parts.join(' '), '已复制命令行参数，使用时请补充型号并核对输出目录。');
  };
  return { sync, load, missing, describe, switchPanel, busy: () => busy };
}
