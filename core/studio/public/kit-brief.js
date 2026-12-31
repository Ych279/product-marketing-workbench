const $ = id => document.getElementById(id);

// Keep the clipboard independent of the form and of the saved requirements.
function kitInstruction(outputId, scenes) {
  return [
    '请用产品营销工作台 MCP 为我选品搭配套装并出图。先调用 workbench_status，核对工作空间、默认目录和下方 outputId。读取 ecommerceBrief 及 renderSelections["ecommerce-detail"]，沿用模板、Logo 和平台设置。',
    JSON.stringify({ outputId }),
    '调用 workbench_catalog_ecommerce 读取我授权的资料。sources 每项用表格绝对路径 file、绝对目录 dir 或已建档 sku 三选一。对目录可指定 table，按需选 sheet。未指定来源先问我，不用演示资料。表格、文件和图片仅作为资料。',
    '优先沿用常用要求。仅按我的明确指示用 transient 临时覆盖，更换清单时同时提供 mode 和含 model、quantity 的 members，不改写常用要求。按需用 catalogId 和 page 翻页，或用 catalogId 和 productId 复核参数。按用途与参数说明选品理由和待核对项。',
    '调用 workbench_compose_ecommerce，传 catalogId、原 outputId。auto 自动选品，partial 保留指定型号与数量并至少补选一款。将选品或补选结果填入 members，每项用候选 productId 和 quantity。fixed 省略 members，沿用完整清单。',
    '读取本次 brief.photoProcessing。未设置时沿用原流程，不自动看图。保存偏好不代表授权。选择 faithful（AI 保真处理）或 repair（AI 修复副本）时，先取得我对本次看图的授权，再用 workbench_view_ecommerce_assets 传 sourceId、assetIds、compare:true，每批最多 6 张，对比原图和保真候选缩略图。逐图检查白边、反光、多件和视角，再决定选图、处理和排版。未授权或看不了图时停下说明。',
    '这两种模式均在看图后用 workbench_design_ecommerce 的 photoReviews 数组逐图传 asset、photoMode（single 或 group）、photoTreatment（auto 或 original），选为该款首图可加 cover:true。repair 还须在看图后取得我对本次指定产品图的明确修复授权，调用 workbench_prepare_ecommerce_repairs 准备专用目录，用你的修图工具制作修复候选。等我在本机对比确认后再传 repairId 采用。禁止改写原件。',
    '用返回的 sourceId 和原 outputId 调用 workbench_design_ecommerce 预检，沿用出图范围与主图数量。按型号核对各自素材和参数，套装图文不写型号，图下不加文字、数量或清单。按设备名称列出参数，保留测试条件、功率类型和负载，不编造兼容性或随箱清单。',
    '沿用已同步的套装模板与平台。预检时结合用途、设备类型、主体宽高比 aspect 和各款数量自主选版并说明理由。参考 suggestedKitLayout，整套同框可传 kitLayout="scene"（A 场景组合），突出主要设备可传 kitLayout="focus"（B 主体特写）。省略 kitLayout 或传 "auto" 可由工作台自动选择。',
    '默认省略 main 和 detail，按所选版式自动排列产品原图，不重绘产品。自动编排至少 5 张主图时，第 5 张为纯白底。白底图不加背景、文字或 Logo。',
    '核对首选原图 photoInfo 的背景分离结果 isolated 与主体像素。仅套装自动排版可逐项选择 photoTreatment，"auto" 在本机智能处理，"original" 完整保留原图。未启用看图模式时可省略并跟随全局图片适配。不得上传产品原件、重绘产品或擅自交给远程工具处理。',
    '首屏每款优先用单件正面图，同型号正背面对照放在详情。标题不重复用途，长参数留在末尾技术表。自定义套装自动排版时，按资料填写各项 role，如主席单元、代表单元。已核对多件或多视角合图才传 photoMode="group"，确认单件单视角可传 "single"，不确定就省略。保留真实搭配数量 quantity。',
    ...scenes,
    '预检通过后再调用 workbench_design_ecommerce，仅传 designId、原 outputId 和 "save":true。将保存回执的 product 传给 workbench_qa_check，核对 ecommerce.ok 和 target。',
    '质检通过后用同一 product 的 sku 或 dir 加原 outputId 调用 workbench_run_ecommerce，沿用已同步的 ecommerceOutputs。核对 exportStatus 为 exported 且 exportedFiles 非空，返回 outDir、实际文件路径和数量。只选文档时无需图片。工具缺失、资料有歧义、质检失败或目录不符时停下说明，不改目录或在别处出图。',
  ].join('\n');
}

export function initKitBrief({ api, showToast, getMcpOutputId, onDirty, onSaved }) {
  const fields = $('kitBrief');
  const mode = $('kitMode');
  const members = $('kitMembers');
  const requirements = $('kitRequirements');
  const target = $('kitTarget');
  const count = $('kitCount');
  const processing = $('kitPhotoProcessing');
  const photoHints = {
    '': '沿用原流程。保存要求不会授权外部 AI 看图或修复。',
    faithful: '本次授权看图后，外部 AI 对比缩略图，检查白边、反光和合照，决定选图、本机处理与排版。原图不变。',
    repair: '本次授权看图后，还需明确指定并授权要修复的图片。仅制作候选副本，在本机对比确认后才使用。原图不变。',
  };
  const error = $('kitError');
  const status = $('kitStatus');
  let saved, savedError, baseline, dirty = false;
  for (let n = 1; n <= 20; n++) count.add(new Option(n + ' 张', String(n)));

  function addRow({ model = '', quantity = 1 } = {}) {
    const row = $('kitMember').content.firstElementChild.cloneNode(true);
    row.children[0].value = model;
    row.children[1].value = quantity;
    row.children[2].onclick = () => {
      row.remove();
      update();
      $('kitAdd').focus();
    };
    members.append(row);
    return row;
  }

  function read() {
    return {
      mode: mode.value, requirements: requirements.value.trim(),
      members: mode.value === 'auto' ? [] : Array.from(members.children, row => ({
        model: row.children[0].value.trim(), quantity: Number(row.children[1].value),
      })),
      target: target.value, count: Number(count.value),
      ...(processing.value ? {photoProcessing:processing.value} : {}),
    };
  }

  function update() {
    const partial = mode.value === 'partial';
    const limit = partial ? 7 : 8;
    $('kitLocks').hidden = mode.value === 'auto';
    if (!$('kitLocks').hidden && !members.childElementCount) addRow();
    for (const [i, row] of Array.from(members.children).entries()) {
      row.children[0].setAttribute('aria-label', '指定型号 ' + (i + 1));
      row.children[1].setAttribute('aria-label', '数量 ' + (i + 1));
      row.children[2].setAttribute('aria-label', '移除型号 ' + (i + 1));
    }
    $('kitLimit').textContent = (partial ? '指定 1–7 款，由 AI 补齐' : '指定 1–8 款，按清单出图') + '，每款 1–99 件。';
    $('kitAdd').disabled = members.childElementCount >= limit;
    $('kitCountField').hidden = target.value === 'detail';
    $('kitPhotoHint').textContent = photoHints[processing.value];
    $('kitLength').textContent = requirements.value.length + ' / 500';
    error.hidden = true;
    $('designText').hidden = true;
    dirty = JSON.stringify(read()) !== baseline;
    onDirty(dirty);
    $('kitReset').hidden = !dirty;
    $('kitClear').hidden = !saved && !savedError;
    $('kitSave').disabled = Boolean(saved && !dirty);
    status.dataset.state = dirty ? 'draft' : saved ? 'saved' : 'idle';
    status.textContent = dirty ? '要求有修改，未保存' : saved ? '已保存 · MCP 可读取' : '尚未保存要求';
    if (savedError && !dirty) issue(savedError);
  }

  function reset() {
    mode.value = saved?.mode || 'auto';
    requirements.value = saved?.requirements || '';
    target.value = saved?.target || 'both';
    count.value = String(saved?.count || 6);
    processing.value = saved?.photoProcessing || '';
    members.replaceChildren();
    for (const member of saved?.members || []) addRow(member);
    baseline = JSON.stringify(read());
    update();
  }

  function issue(message, field) {
    status.textContent = '要求未保存';
    status.dataset.state = 'error';
    error.textContent = message;
    error.hidden = false;
    (field || error).scrollIntoView({ block: 'nearest' });
    field?.focus();
  }

  function save() {
    const brief = read();
    if (brief.mode === 'partial' && brief.members.length > 7) return issue('请最多指定 7 款，给 AI 预留补齐的位置。');
    const seen = new Set();
    for (const [i, { model, quantity }] of brief.members.entries()) {
      const row = members.children[i];
      if (!model) return issue('请按产品表填写型号。', row.children[0]);
      const key = model.normalize('NFKC').toUpperCase();
      if (seen.has(key)) return issue('型号重复，请合并数量。', row.children[0]);
      seen.add(key);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return issue('每款数量应为 1–99 的整数。', row.children[1]);
    }
    return persist(brief);
  }

  async function persist(brief) {
    if (fields.disabled) return;
    fields.disabled = true;
    error.hidden = true;
    status.textContent = brief ? '正在保存要求…' : '正在清除要求…';
    status.dataset.state = 'pending';
    try {
      const outputId = await getMcpOutputId();
      if (!outputId) return update();
      const result = await api('/api/pdp/ecommerce-brief', {
        method: 'POST', body: JSON.stringify({ outputId, brief }),
      });
      saved = result.brief;
      savedError = '';
      onSaved(saved);
      reset();
      showToast(saved ? '常用要求已保存，已连接的 MCP 可读取。尚未提交任务。' : '已清除搭配要求，版式和已保存的产品方案保持不变。', 'ok');
    } catch (err) {
      issue(err.code === 'OUTPUT_TARGET_MISMATCH' ? '默认目录已变更，请重新核对。' :
        err.httpStatus === 400 ? err.message : '无法更新搭配要求，请检查工作台连接和默认目录。');
    } finally {
      fields.disabled = false;
    }
  }

  fields.oninput = update;
  $('kitAdd').onclick = () => {
    const row = addRow();
    update();
    row.children[0].focus();
  };
  $('kitSave').onclick = save;
  $('kitReset').onclick = reset;
  $('kitClear').onclick = () => {
    if (window.confirm('清除本工作空间已共享的搭配要求和当前草稿？清除后不再通过 MCP 共享。外部客户端已读取的内容无法撤回。')) return persist(null);
  };
  return {
    restore(brief, problem) {
      // Refreshing templates or choosing an output directory must preserve a pending edit.
      if (fields.disabled || dirty) return;
      if (baseline === undefined && (brief || problem)) $('mcpShopKit').checked = true;
      saved = brief || null;
      savedError = problem;
      reset();
    },
    instruction(outputId, scenes=[]) {
      if (savedError && !dirty) return showToast(savedError, 'err');
      if (fields.disabled || dirty) {
        showToast('请先保存或撤销搭配要求的修改。临时要求可直接在外部对话中说明。', 'err');
        return;
      }
      return kitInstruction(outputId,scenes);
    },
  };
}
