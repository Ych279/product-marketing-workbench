const appState = {
  serverState: null,
  activeRenderWorkflow: 'pdp-generator', // 'pdp-generator' (详情彩页) | 'ecommerce-detail' (电商详情页)
  editorWorkflowId: 'pdp-generator',
  cloneWorkflowId: 'pdp-generator',
  selectedSku: 'studio-demo',
  externalSkuDir: '',
  zoom: 'fit',
  exporting: false,
  renderState: {},
};

const pickerState = {
  requestId: 0,
  currentDir: '',
  parentDir: '',
  highlightedDir: '',
  title: '选择文件夹',
  resolve: null,
};

const $ = (id) => document.getElementById(id);

function escapeText(value) {
  const div = document.createElement('div');
  div.textContent = String(value ?? '');
  return div.innerHTML.replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function showToast(msg, type = 'info') {
  const el = $('toast');
  el.textContent = msg;
  el.className = `toast ${type === 'err' ? 'toast--err' : type === 'ok' ? 'toast--ok' : ''}`;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.hidden = true;
  }, 3600);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `请求失败 (${res.status})`);
    err.code = data.code;
    throw err;
  }
  return data;
}

function getWfDef(wfId) {
  return wfId === 'ecommerce-detail'
    ? appState.serverState?.ecomWorkflow
    : appState.serverState?.pdpWorkflow;
}

function getWfTemplates(wfId) {
  return (wfId === 'ecommerce-detail'
    ? appState.serverState?.ecomTemplates
    : appState.serverState?.templates) || [];
}

function setRenderDefaults(id, templateId, presetName = '') {
  const wf = getWfDef(id);
  const preset = wf.presets?.[presetName];
  const templates = getWfTemplates(id);
  const preferred = templateId || preset?.template || wf.defaultTemplate;
  const template = templates.find(t => t.id === preferred) || templates.find(t => t.isDefault) || templates[0];
  const defaults = template?.defaults || {};
  appState.renderState[id] = {
    template: template?.id || '',
    preset: preset ? presetName : '',
    theme: preset?.theme || '',
    width: String(preset?.width || defaults.width || 750),
    format: preset?.format || defaults.format || 'both',
    maxSliceHeight: String(preset?.maxSliceHeight || defaults.maxSliceHeight || 1500),
    lastExport: appState.renderState[id]?.lastExport || null,
  };
}

function currentRenderCfg() {
  return appState.renderState[appState.activeRenderWorkflow];
}

/* ==================== Built-in Instant Visual Folder Picker ==================== */

function getPickerTargetPath() {
  return pickerState.highlightedDir || $('fpPathInput').value.trim();
}

function updatePickerSelectionDisplay() {
  const target = getPickerTargetPath();
  $('fpSelectedPath').textContent = target || '（请先进入或点选一个文件夹）';
  $('fpConfirmBtn').disabled = !target;
}

async function navigateFolderPicker(dir) {
  const request = ++pickerState.requestId;
  $('fpConfirmBtn').disabled = true;
  try {
    const data = await api(`/api/fs/list?dir=${encodeURIComponent(dir || '')}`);
    if (request !== pickerState.requestId) return false;
    pickerState.currentDir = data.currentDir || '';
    pickerState.parentDir = data.parentDir || '';
    pickerState.highlightedDir = '';

    $('fpPathInput').value = pickerState.currentDir;
    $('fpUpBtn').disabled = data.isDriveList;
    $('fpMkdirBtn').disabled = data.isDriveList;

    const quickEl = $('fpQuickList');
    quickEl.innerHTML = '';

    const driveHead = document.createElement('div');
    driveHead.className = 'fp-quick-head';
    driveHead.textContent = '此电脑 / 盘符';
    quickEl.appendChild(driveHead);

    const allDrivesBtn = document.createElement('button');
    allDrivesBtn.type = 'button';
    allDrivesBtn.className = 'fp-quick-btn';
    allDrivesBtn.textContent = '💻 全部盘符';
    allDrivesBtn.addEventListener('click', () => navigateFolderPicker(''));
    quickEl.appendChild(allDrivesBtn);

    for (const d of data.drives || []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fp-quick-btn';
      b.textContent = `💽 本地磁盘 (${d.replace('\\', '')})`;
      b.addEventListener('click', () => navigateFolderPicker(d));
      quickEl.appendChild(b);
    }

    if ((data.quick || []).length > 0) {
      const qHead = document.createElement('div');
      qHead.className = 'fp-quick-head';
      qHead.textContent = '快捷位置';
      quickEl.appendChild(qHead);

      for (const q of data.quick) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'fp-quick-btn';
        b.textContent = `📌 ${q.label}`;
        b.title = q.path;
        b.addEventListener('click', () => navigateFolderPicker(q.path));
        quickEl.appendChild(b);
      }
    }

    const listEl = $('fpEntryList');
    listEl.innerHTML = '';

    if ((data.entries || []).length === 0) {
      listEl.innerHTML = '<div class="empty-state" style="padding:36px 16px;"><div class="empty-state__desc">该目录下暂无子文件夹；您可以直接点右下角「确认选择此文件夹」，或点击上方「+ 新建文件夹」。</div></div>';
    } else {
      for (const item of data.entries) {
        const row = document.createElement('div');
        row.className = 'fp-entry';
        row.innerHTML = `
          <div class="fp-entry__left">
            <span>${item.isDrive ? '💽' : '📁'}</span>
            <span class="fp-entry__name">${escapeText(item.name)}</span>
            ${item.hasSpec ? '<span class="fp-spec-tag">含 spec.yaml</span>' : ''}
          </div>
          <button type="button" class="fp-entry__enter">进入</button>
        `;
        row.addEventListener('click', () => {
          listEl.querySelectorAll('.fp-entry').forEach((n) => n.classList.remove('is-selected'));
          row.classList.add('is-selected');
          pickerState.highlightedDir = item.path;
          updatePickerSelectionDisplay();
        });
        row.addEventListener('dblclick', () => navigateFolderPicker(item.path));
        row.querySelector('.fp-entry__enter').addEventListener('click', (e) => {
          e.stopPropagation();
          navigateFolderPicker(item.path);
        });
        listEl.appendChild(row);
      }
    }

    updatePickerSelectionDisplay();
    return true;
  } catch (err) {
    if (request !== pickerState.requestId) return false;
    updatePickerSelectionDisplay();
    showToast(`打开目录失败: ${err.message}`, 'err');
    return false;
  }
}

function openFolderPicker({ title = '选择文件夹', initialDir = '' } = {}) {
  return new Promise((resolve) => {
    pickerState.title = title;
    pickerState.resolve = resolve;
    pickerState.currentDir = pickerState.parentDir = pickerState.highlightedDir = '';
    $('fpPathInput').value = '';
    $('fpEntryList').replaceChildren();
    $('fpQuickList').replaceChildren();
    updatePickerSelectionDisplay();
    $('fpTitle').textContent = title;
    $('folderPickerModal').hidden = false;
    navigateFolderPicker(initialDir || appState.serverState?.rootDir || '');
  });
}

function closeFolderPicker(selectedPath = null) {
  pickerState.requestId++;
  $('folderPickerModal').hidden = true;
  if (pickerState.resolve) {
    const fn = pickerState.resolve;
    pickerState.resolve = null;
    fn(selectedPath);
  }
}

/* ==================== Workbench State & Rendering ==================== */

function getEffectiveOutRoot() {
  const temp = $('tempOutRoot').value.trim();
  if (temp) return temp;
  return (appState.serverState?.config?.paths?.outputRoot || '').trim();
}

function updateRunButton() {
  const isEcom = appState.activeRenderWorkflow === 'ecommerce-detail';
  $('btnRunPdp').disabled = appState.exporting || !getEffectiveOutRoot() || !getProductSource();
  $('btnRunPdp').textContent = appState.exporting ? '正在生成图片…' :
    isEcom ? '🚀 生成电商详情页切片' : '🚀 生成高清彩页图片';
}

function getProductSource() {
  return appState.externalSkuDir || appState.selectedSku;
}

function updatePathBanner() {
  const savedOut = (appState.serverState?.config?.paths?.outputRoot || '').trim();
  const effectiveOut = getEffectiveOutRoot();
  const badge = $('pathBadge');
  const display = $('pathDisplay');

  if (effectiveOut) {
    badge.textContent = $('tempOutRoot').value ? '临时输出目录' : '默认输出目录';
    badge.className = 'path-badge path-badge--ok';
    display.textContent = effectiveOut;
    $('btnOpenOutput').disabled = false;
    $('btnClearOutput').disabled = !savedOut;
  } else {
    badge.textContent = '未选择输出路径';
    badge.className = 'path-badge path-badge--warn';
    display.textContent = '可先预览和质检，导出前请选择目录';
    $('btnOpenOutput').disabled = true;
    $('btnClearOutput').disabled = true;
  }

  $('pdpGateNotice').hidden = Boolean(effectiveOut);
  display.title = effectiveOut;
  updateRunButton();

  const kbDir = (appState.serverState?.config?.paths?.kbDir || '').trim();
  $('kbDirDisplay').textContent = kbDir
    ? `当前知识库目录：${kbDir}`
    : '当前知识库目录：尚未选择（建议放在独立盘符目录，便于多台电脑通过网盘/Syncthing 同步）';
  $('btnOpenKbDir').disabled = !kbDir;
  $('btnClearKbDir').disabled = !kbDir;
}

function renderDoctor(doc) {
  $('docNode').textContent = `Node: ${doc.nodeVersion} ✔`;
  $('docBrowser').textContent = doc.browserOk ? '本机浏览器可用 ✔' : '未找到 Chrome / Edge';
  $('docSafety').textContent = doc.gitignoreSafe ? '私密文件忽略规则 ✔' : '⚠️ 请检查 .gitignore';
}

function renderSkuSelect() {
  const sel = $('skuSelect');
  const products = appState.serverState.products || [];
  const prev = appState.selectedSku;
  sel.innerHTML = '';

  if (products.length === 0) {
    appState.selectedSku = '';
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '（暂无内置型号，请新建或选外部目录）';
    sel.appendChild(opt);
  } else {
    for (const p of products) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.id} — ${p.title}`;
      sel.appendChild(opt);
    }
  }

  if (prev && products.some((p) => p.id === prev)) {
    sel.value = prev;
  } else if (products.length > 0) {
    appState.selectedSku = products[0].id;
    sel.value = appState.selectedSku;
  }
  updateActiveSkuHint();
}

function updateActiveSkuHint() {
  updateRunButton();
  $('btnRunQa').disabled = !getProductSource();
  const select = $('skuSelect');
  select.querySelector('[data-external]')?.remove();
  if (appState.externalSkuDir) {
    const option = new Option('外部 · ' + appState.externalSkuDir.split(/[\\/]/).pop(), '', false, true);
    option.dataset.external = 'true';
    option.disabled = true;
    select.add(option, 0);
    select.selectedIndex = 0;
  } else select.value = appState.selectedSku;
  $('demoHint').hidden = Boolean(appState.externalSkuDir) || appState.selectedSku !== 'studio-demo';
  if (appState.externalSkuDir) {
    $('activeSkuHint').textContent = `当前来源（外部目录）: ${appState.externalSkuDir}`;
  } else {
    const p = (appState.serverState?.products || []).find((x) => x.id === appState.selectedSku);
    $('activeSkuHint').textContent = p ? `当前来源: ${p.dir}` : '当前来源: 未选择';
  }
}

function syncControlsFromActiveRenderState({ reuseThumbnails = false } = {}) {
  const isEcom = appState.activeRenderWorkflow === 'ecommerce-detail';
  const cfg = currentRenderCfg();

  $('tplCardHeading').textContent = isEcom ? '2. 选择电商详情页模板' : '2. 选择彩页版式模板';
  $('paramsCardHeading').textContent = isEcom ? '3. 电商平台预设与导出参数' : '3. 导出参数';
  updateRunButton();

  $('themeSelect').value = cfg.theme;
  if (![...$('widthSelect').options].some(opt => opt.value === cfg.width)) {
    $('widthSelect').add(new Option(cfg.width + 'px', cfg.width));
  }
  $('widthSelect').value = cfg.width;
  $('formatSelect').value = cfg.format;
  $('maxSliceInput').value = cfg.maxSliceHeight;

  if (!reuseThumbnails) renderTemplates();
  else for (const button of $('templateGrid').children) {
    const selected = button.dataset.template === cfg.template;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  renderPresets();
  renderExportAreaFromState();
}

const thumbObserver = new ResizeObserver((entries) => {
  for (const { target, contentRect } of entries) {
    const frame = target.querySelector('iframe');
    if (frame && contentRect.width) {
      const ratio = contentRect.width / Number(frame.width);
      frame.style.transform = 'scale(' + ratio + ')';
      frame.height = String(Math.ceil(contentRect.height / ratio));
    }
  }
});

function previewParams(templateId) {
  const params = new URLSearchParams({ workflow: appState.activeRenderWorkflow, template: templateId });
  if (appState.externalSkuDir) params.set('dir', appState.externalSkuDir);
  else if (appState.selectedSku) params.set('sku', appState.selectedSku);
  return params;
}

function renderTemplates() {
  const wfId = appState.activeRenderWorkflow;
  const templates = getWfTemplates(wfId);
  const cfg = currentRenderCfg();
  const grid = $('templateGrid');
  thumbObserver.disconnect();
  grid.replaceChildren();

  if (!templates.some((t) => t.id === cfg.template)) {
    cfg.template = (templates.find((t) => t.isDefault) || templates[0])?.id || '';
  }

  for (const t of templates) {
    const card = document.createElement('button');
    card.type = 'button';
    card.dataset.template = t.id;
    card.className = `tpl-card${t.id === cfg.template ? ' is-selected' : ''}`;
    card.title = t.tagline || t.description || t.id;
    card.setAttribute('aria-pressed', String(t.id === cfg.template));
    card.innerHTML = `<div class="tpl-thumb" inert></div>
      <span class="tpl-card__name">${escapeText(t.name)}</span>`;
    if (appState.selectedSku || appState.externalSkuDir) {
      const frame = document.createElement('iframe');
      const preview = previewParams(t.id);
      frame.width = String(t.defaults?.width || 750);
      frame.tabIndex = -1;
      frame.setAttribute('sandbox', 'allow-same-origin');
      frame.setAttribute('aria-hidden', 'true');
      frame.src = '/api/pdp/preview?' + preview;
      const thumb = card.querySelector('.tpl-thumb');
      thumb.appendChild(frame);
      thumbObserver.observe(thumb);
    }
    card.addEventListener('click', () => {
      setRenderDefaults(wfId, t.id);
      syncControlsFromActiveRenderState({ reuseThumbnails: true });
      refreshPreview();
    });
    grid.appendChild(card);
  }

  // New SKU modal always lists pdp-generator templates
  const newSkuSel = $('newSkuTemplate');
  newSkuSel.innerHTML = '';
  for (const t of getWfTemplates('pdp-generator')) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = `${t.name} (${t.id})`;
    newSkuSel.appendChild(opt);
  }
}

function renderPresets() {
  const wfId = appState.activeRenderWorkflow;
  const wfDef = getWfDef(wfId);
  const presets = wfDef?.presets || {};
  const keys = Object.keys(presets);
  const wrap = $('presetChips');
  wrap.innerHTML = '';

  // Key UX rule: 详情彩页 (pdp-generator) has NO e-commerce platform preset pills!
  if (keys.length === 0) {
    wrap.hidden = true;
    return;
  }

  wrap.hidden = false;
  const cfg = currentRenderCfg();

  for (const [key, val] of Object.entries(presets)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip${cfg.preset === key ? ' is-active' : ''}`;
    btn.textContent = val.label ? val.label.split('(')[0].trim() : key;
    btn.title = val.label || key;
    btn.addEventListener('click', () => {
      setRenderDefaults(wfId, null, key);
      syncControlsFromActiveRenderState({ reuseThumbnails: true });
      refreshPreview();
    });
    wrap.appendChild(btn);
  }
}

function applyPreviewZoom() {
  const frame = $('previewFrame');
  const shell = $('previewShell');
  const available = shell.parentElement.clientWidth;
  if (!available || !currentRenderCfg()) return;
  const width = Number(currentRenderCfg().width) || 750;
  const height = Math.ceil(frame.contentDocument?.querySelector('.pdp-canvas')?.getBoundingClientRect().height || 900);
  const zoom = appState.zoom === 'fit' ? Math.min(1, available / width) : Number(appState.zoom);
  frame.style.width = width + 'px';
  frame.style.height = height + 'px';
  frame.style.transform = 'scale(' + zoom + ')';
  shell.style.width = Math.round(width * zoom) + 'px';
  shell.style.height = Math.ceil(height * zoom) + 'px';
}

function refreshPreview() {
  const cfg = currentRenderCfg();
  const frame = $('previewFrame');
  if (!appState.selectedSku && !appState.externalSkuDir) {
    frame.removeAttribute('src');
    return;
  }
  switchSubtab('preview');
  const params = previewParams(cfg.template);
  if (cfg.preset) params.set('preset', cfg.preset);
  if (cfg.theme) params.set('theme', cfg.theme);
  if (cfg.width) params.set('width', cfg.width);
  frame.onload = applyPreviewZoom;
  frame.src = '/api/pdp/preview?' + params;
  $('subpane-preview').scrollTo(0, 0);
}

function renderQaReport(qa) {
  const container = $('qaContainer');
  const parts = [];

  if (qa.errors?.length) {
    parts.push(`<div class="qa-box qa-box--err"><h4>❌ 阻断错误 (${qa.errors.length})</h4><ul>${qa.errors.map((e) => `<li>${escapeText(e)}</li>`).join('')}</ul></div>`);
  }
  if (qa.warnings?.length) {
    parts.push(`<div class="qa-box qa-box--warn"><h4>⚠️ 风险提醒 (${qa.warnings.length})</h4><ul>${qa.warnings.map((w) => `<li>${escapeText(w)}</li>`).join('')}</ul></div>`);
  }
  if (qa.passed?.length) {
    parts.push(`<div class="qa-box qa-box--ok"><h4>✅ 已通过校验 (${qa.passed.length})</h4><ul>${qa.passed.map((p) => `<li>${escapeText(p)}</li>`).join('')}</ul></div>`);
  }
  container.innerHTML = parts.join('');

  const badge = $('qaBadge');
  if (qa.errors?.length) badge.textContent = `${qa.errors.length} 错`;
  else if (qa.warnings?.length) badge.textContent = `${qa.warnings.length} 提醒`;
  else badge.textContent = '通过';
}

function renderExportAreaFromState() {
  const cfg = currentRenderCfg();
  const entries = (appState.serverState.recentExports || []).filter(item => item.workflowId === appState.activeRenderWorkflow);
  cfg.lastExport = entries.find(item => item.outDir === cfg.lastExport?.outDir) || entries[0] || null;
  const result = cfg.lastExport;
  const history = $('exportHistory');
  history.replaceChildren();
  for (const entry of entries) {
    history.add(new Option(new Date(entry.time).toLocaleTimeString('zh-CN') + ' · ' + entry.skuLabel +
      ' · ' + entry.template.name, entry.outDir, false, entry === result));
  }
  if (!result) {
    $('exportsEmpty').hidden = false;
    $('exportsContent').hidden = true;
    $('exportCount').textContent = '0';
    return;
  }

  $('exportsEmpty').hidden = true;
  $('exportsContent').hidden = false;
  $('exportCount').textContent = String(result.sliceReport.length);
  $('exportSummaryTitle').textContent = `已导出 ${result.sliceReport.length} 张高清图片（模板: ${result.template.name} · 主题: ${result.theme}）`;
  $('exportSummaryPath').textContent = result.outDir;

  const gallery = $('sliceGallery');
  gallery.innerHTML = '';

  for (const item of result.sliceReport) {
    const imgSrc = `/api/output-file?base=${encodeURIComponent(result.outDir)}&rel=${encodeURIComponent(item.file)}&_t=${Date.now()}`;
    const card = document.createElement('div');
    card.className = 'slice-card';
    card.innerHTML = `
      <div class="slice-card__thumb">
        <img src="${imgSrc}" alt="${escapeText(item.file)}" loading="lazy" />
      </div>
      <div class="slice-card__meta">
        <div class="slice-card__name">${escapeText(item.file)}</div>
        <div class="slice-card__info">${item.width} × ${item.height}px · ${item.sizeKb} KB</div>
      </div>
    `;
    card.addEventListener('click', () => {
      $('lightboxTitle').textContent = `${item.file} (${item.width} × ${item.height}px)`;
      $('lightboxImg').src = imgSrc;
      $('lightboxModal').hidden = false;
    });
    gallery.appendChild(card);
  }
}

function renderStepEditorPanel() {
  const wfId = appState.editorWorkflowId;
  const wf = getWfDef(wfId);
  const templates = getWfTemplates(wfId);

  $('stepWfSelect').value = wfId;
  $('subDirPatternInput').value = wf?.output?.subDirPattern || '';

  const defSel = $('defaultTplSelect');
  defSel.innerHTML = '';
  for (const t of templates) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = `${t.name} (${t.id})`;
    defSel.appendChild(opt);
  }
  if (wf?.defaultTemplate) defSel.value = wf.defaultTemplate;

  const stepWrap = $('stepToggleList');
  stepWrap.innerHTML = '';
  for (const s of wf?.steps || []) {
    const row = document.createElement('div');
    row.className = 'step-row';
    row.innerHTML = `
      <div class="step-row__info">
        <span class="step-row__name">${escapeText(s.name)}</span>
        <span class="step-row__id">${escapeText(s.id)}</span>
      </div>
      <label class="toggle">
        <input type="checkbox" data-step-id="${escapeText(s.id)}" ${s.enabled !== false ? 'checked' : ''} />
        <span class="toggle-slider"></span>
      </label>
    `;
    stepWrap.appendChild(row);
  }
}

function renderCloneBaseTemplates() {
  const wfId = appState.cloneWorkflowId;
  const templates = getWfTemplates(wfId);
  const sel = $('cloneBaseSelect');
  sel.innerHTML = '';
  for (const t of templates) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = `${t.name} (${t.id})`;
    sel.appendChild(opt);
  }
}

function renderWorkflowEditor() {
  renderStepEditorPanel();
  renderCloneBaseTemplates();

  const sel = $('fileEditorSelect');
  const prevPath = sel.value;
  sel.innerHTML = '';
  for (const f of appState.serverState.editableFiles || []) {
    const opt = document.createElement('option');
    opt.value = f.path;
    opt.textContent = `[${f.group}] ${f.label}`;
    sel.appendChild(opt);
  }
  if (prevPath && [...sel.options].some((o) => o.value === prevPath)) {
    sel.value = prevPath;
  }
  loadSelectedConfigFile();
  loadKbYamlFile();

  const dailyWf = (appState.serverState.workflows || []).find((w) => w.id === 'daily-content');
  $('dailyStepsPreview').innerHTML = (dailyWf?.steps || [])
    .map((s, i) => `<div class="planned-step"><strong>${i + 1}. ${escapeText(s.name)}</strong><br><span class="muted-hint">${escapeText(s.id)}</span></div>`)
    .join('');

  const ai = appState.serverState.config?.ai || {};
  $('aiTextProvider').value = ai.text?.provider || 'openai-compatible';
  $('aiTextBaseUrl').value = ai.text?.baseUrl || '';
  $('aiTextModel').value = ai.text?.model || '';
  for (const [name, config] of [['Text', ai.text], ['Vision', ai.vision]]) {
    $('ai' + name + 'Key').value = '';
    $('ai' + name + 'Key').placeholder = config?.keyConfigured ? '已设置，留空保留' : '未设置';
    $('ai' + name + 'Clear').checked = false;
  }

  $('aiVisionProvider').value = ai.vision?.provider || 'gemini';
  $('aiVisionBaseUrl').value = ai.vision?.baseUrl || '';
  $('aiVisionModel').value = ai.vision?.model || '';

  if (appState.serverState.mcpConfig) {
    $('mcpConfigTextarea').value = JSON.stringify(appState.serverState.mcpConfig, null, 2);
  }
}

async function loadSelectedConfigFile() {
  const filePath = $('fileEditorSelect').value;
  if (!filePath) return;
  try {
    const data = await api(`/api/config-file?path=${encodeURIComponent(filePath)}`);
    $('fileEditorTextarea').value = data.content;
  } catch (err) {
    showToast(`读取失败: ${err.message}`, 'err');
  }
}

async function loadKbYamlFile() {
  try {
    const data = await api('/api/config-file?path=workflows%2Fkb-manager%2Fworkflow.yaml');
    $('kbYamlTextarea').value = data.content;
  } catch {
    // Ignore if missing
  }
}

function switchMainView(viewId) {
  document.querySelectorAll('.nav-item').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.view === viewId);
  });

  if (viewId === 'pdp' || viewId === 'ecom') {
    appState.activeRenderWorkflow = viewId === 'ecom' ? 'ecommerce-detail' : 'pdp-generator';
    document.querySelectorAll('.view-pane').forEach((p) => {
      p.classList.toggle('is-active', p.id === 'view-pdp');
    });
    syncControlsFromActiveRenderState();
    refreshPreview();
    return;
  }

  document.querySelectorAll('.view-pane').forEach((p) => {
    p.classList.toggle('is-active', p.id === `view-${viewId}`);
  });
}

function switchSubtab(name) {
  document.querySelectorAll('.subtab').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.subtab === name);
  });
  document.querySelectorAll('.subpane').forEach((p) => {
    p.classList.toggle('is-active', p.id === `subpane-${name}`);
  });
  $('zoomControls').hidden = name !== 'preview';
  if (name === 'preview') requestAnimationFrame(applyPreviewZoom);
}

async function loadState(preservePreview = false) {
  appState.serverState = await api('/api/state');
  for (const id of ['pdp-generator', 'ecommerce-detail']) {
    if (!appState.renderState[id]) setRenderDefaults(id, null, getWfDef(id).defaultPreset);
  }
  updatePathBanner();
  renderDoctor(appState.serverState.doctor);
  renderSkuSelect();
  syncControlsFromActiveRenderState();
  renderWorkflowEditor();
  if (!preservePreview) refreshPreview();
}

function bindEvents() {
  // Folder Picker Modal bindings
  $('fpClose').addEventListener('click', () => closeFolderPicker(null));
  $('fpCancelBtn').addEventListener('click', () => closeFolderPicker(null));
  $('folderPickerModal').addEventListener('click', (e) => {
    if (e.target === $('folderPickerModal')) closeFolderPicker(null);
  });
  $('fpUpBtn').addEventListener('click', () => navigateFolderPicker(pickerState.parentDir));
  $('fpGoBtn').addEventListener('click', () => navigateFolderPicker($('fpPathInput').value.trim()));
  $('fpPathInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') navigateFolderPicker($('fpPathInput').value.trim());
  });
  $('fpPathInput').addEventListener('input', () => {
    pickerState.requestId++;
    pickerState.highlightedDir = '';
    updatePickerSelectionDisplay();
  });
  $('fpMkdirBtn').addEventListener('click', async () => {
    if (!pickerState.currentDir) return;
    const name = window.prompt('请输入要新建的文件夹名称：');
    if (!name || !name.trim()) return;
    try {
      const res = await api('/api/fs/mkdir', {
        method: 'POST',
        body: JSON.stringify({ parent: pickerState.currentDir, name: name.trim() }),
      });
      await navigateFolderPicker(res.path);
      showToast(`已新建文件夹: ${res.path}`, 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });
  $('fpConfirmBtn').addEventListener('click', async () => {
    const target = getPickerTargetPath();
    if (!target) return;
    if (target !== pickerState.currentDir && !await navigateFolderPicker(target)) return;
    closeFolderPicker(pickerState.currentDir);
  });
  $('fpNativeBtn').addEventListener('click', async () => {
    const btn = $('fpNativeBtn');
    btn.disabled = true;
    btn.textContent = '等待系统弹窗...';
    try {
      const res = await api('/api/paths/pick-folder', {
        method: 'POST',
        body: JSON.stringify({ title: pickerState.title, initialDir: pickerState.currentDir }),
      });
      if (!res.cancelled && res.path) {
        closeFolderPicker(res.path);
      }
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '系统弹窗';
    }
  });

  // Main sidebar navigation
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchMainView(btn.dataset.view));
  });

  // Quick jump cards inside Workflow Center
  $('btnEnterPdp').addEventListener('click', () => switchMainView('pdp'));
  $('btnEnterEcom').addEventListener('click', () => switchMainView('ecom'));
  $('btnEnterDaily').addEventListener('click', () => switchMainView('daily'));

  // Right stage subtabs
  document.querySelectorAll('.subtab').forEach((btn) => {
    btn.addEventListener('click', () => switchSubtab(btn.dataset.subtab));
  });

  new ResizeObserver(applyPreviewZoom).observe($('subpane-preview'));
  $('exportHistory').addEventListener('change', (e) => {
    currentRenderCfg().lastExport = appState.serverState.recentExports.find(item => item.outDir === e.target.value);
    renderExportAreaFromState();
  });

  // Zoom controls
  document.querySelectorAll('[data-zoom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.zoom = btn.dataset.zoom;
      document.querySelectorAll('[data-zoom]').forEach((b) => {
        b.classList.toggle('is-active', b === btn);
        b.classList.toggle('btn--outline', b === btn);
        b.classList.toggle('btn--ghost', b !== btn);
      });
      applyPreviewZoom();
    });
  });
  $('btnRefreshPreview').addEventListener('click', refreshPreview);

  // Topbar output path controls
  $('btnPickOutput').addEventListener('click', async () => {
    const chosen = await openFolderPicker({
      title: '请选择成品彩页与文章的默认输出目录',
      initialDir: appState.serverState?.config?.paths?.outputRoot || '',
    });
    if (!chosen) return;
    try {
      await api('/api/paths/set', { method: 'POST', body: JSON.stringify({ outputRoot: chosen }) });
      await loadState(true);
      showToast(`已设置默认输出目录: ${chosen}`, 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('btnOpenOutput').addEventListener('click', async () => {
    const p = getEffectiveOutRoot();
    if (!p) return;
    try {
      await api('/api/open-folder', { method: 'POST', body: JSON.stringify({ path: p }) });
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('btnClearOutput').addEventListener('click', async () => {
    try {
      await api('/api/paths/set', { method: 'POST', body: JSON.stringify({ outputRoot: '' }) });
      await loadState(true);
      showToast('已清空默认输出目录（运行工作流前需重新选路径）');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Independent KB directory picker
  $('btnPickKbDir').addEventListener('click', async () => {
    const chosen = await openFolderPicker({
      title: '请选择知识库本地数据目录（用于存放 PDF、图片与 SQLite 索引）',
      initialDir: appState.serverState?.config?.paths?.kbDir || '',
    });
    if (!chosen) return;
    try {
      await api('/api/paths/set', { method: 'POST', body: JSON.stringify({ kbDir: chosen }) });
      await loadState(true);
      showToast(`已设置知识库数据目录: ${chosen}`, 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('btnOpenKbDir').addEventListener('click', async () => {
    const p = appState.serverState?.config?.paths?.kbDir;
    if (!p) return;
    try {
      await api('/api/open-folder', { method: 'POST', body: JSON.stringify({ path: p }) });
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('btnClearKbDir').addEventListener('click', async () => {
    try {
      await api('/api/paths/set', { method: 'POST', body: JSON.stringify({ kbDir: '' }) });
      await loadState(true);
      showToast('已清空知识库目录配置');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Product & render controls
  $('skuSelect').addEventListener('change', (e) => {
    appState.selectedSku = e.target.value;
    const product = appState.serverState.products.find(p => p.id === appState.selectedSku);
    if (product?.template) {
      setRenderDefaults('pdp-generator', product.template);
      syncControlsFromActiveRenderState();
    }
    appState.externalSkuDir = '';
    updateActiveSkuHint();
    renderTemplates();
    $('qaBadge').textContent = '待检';
    $('qaContainer').textContent = '产品已切换，请重新质检。';
    refreshPreview();
  });

  $('btnPickExternalSku').addEventListener('click', async () => {
    const chosen = await openFolderPicker({
      title: '请选择包含 spec.yaml 的外部产品资料文件夹',
      initialDir: appState.externalSkuDir || appState.serverState?.productsRoot || '',
    });
    if (!chosen) return;
    appState.externalSkuDir = chosen;
    updateActiveSkuHint();
    renderTemplates();
    $('qaBadge').textContent = '待检';
    $('qaContainer').textContent = '产品已切换，请重新质检。';
    refreshPreview();
    showToast(`已切换至外部产品目录: ${chosen}`, 'ok');
  });

  $('themeSelect').addEventListener('change', (e) => {
    const cfg = currentRenderCfg();
    cfg.theme = e.target.value;
    cfg.preset = '';
    renderPresets();
    refreshPreview();
  });

  $('widthSelect').addEventListener('change', (e) => {
    const cfg = currentRenderCfg();
    cfg.width = e.target.value;
    cfg.preset = '';
    renderPresets();
    refreshPreview();
  });

  $('formatSelect').addEventListener('change', (e) => {
    currentRenderCfg().format = e.target.value;
  });

  $('maxSliceInput').addEventListener('change', (e) => {
    currentRenderCfg().maxSliceHeight = e.target.value;
  });

  $('btnPickTempOut').addEventListener('click', async () => {
    const chosen = await openFolderPicker({
      title: '选择本次临时输出目录',
      initialDir: $('tempOutRoot').value.trim() || appState.serverState?.config?.paths?.outputRoot || '',
    });
    if (!chosen) return;
    $('tempOutRoot').value = chosen;
    updatePathBanner();
  });

  $('btnClearTempOut').addEventListener('click', () => {
    $('tempOutRoot').value = '';
    updatePathBanner();
  });

  // QA button
  $('btnRunQa').addEventListener('click', async () => {
    try {
      const qa = await api('/api/pdp/qa', {
        method: 'POST',
        body: JSON.stringify({
          sku: appState.externalSkuDir ? undefined : appState.selectedSku,
          dir: appState.externalSkuDir || undefined,
        }),
      });
      renderQaReport(qa);
      switchSubtab('qa');
      showToast(qa.ok ? '质检通过，零阻断错误' : `发现 ${qa.errors.length} 项阻断错误`, qa.ok ? 'ok' : 'err');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Run active render workflow (pdp-generator or ecommerce-detail)
  $('btnRunPdp').addEventListener('click', async () => {
    const outRoot = getEffectiveOutRoot();
    if (!outRoot) {
      showToast('未选择输出路径，工作台已阻止运行！请先选择输出目录。', 'err');
      $('pdpGateNotice').hidden = false;
      return;
    }

    const wfId = appState.activeRenderWorkflow;
    const cfg = currentRenderCfg();
    const product = getProductSource();
    appState.exporting = true;
    updateRunButton();

    try {
      const result = await api('/api/pdp/run', {
        method: 'POST',
        body: JSON.stringify({
          workflowId: wfId,
          sku: appState.externalSkuDir ? undefined : appState.selectedSku,
          dir: appState.externalSkuDir || undefined,
          template: cfg.template,
          preset: cfg.preset || undefined,
          theme: cfg.theme || undefined,
          width: Number(cfg.width) || 750,
          format: cfg.format || 'both',
          maxSliceHeight: Number(cfg.maxSliceHeight) || 1500,
          outRoot: $('tempOutRoot').value.trim() || undefined,
        }),
      });
      const history = appState.serverState.recentExports;
      history.unshift(result);
      history.splice(30);
      cfg.lastExport = result;
      if (appState.activeRenderWorkflow === wfId) {
        renderExportAreaFromState();
        if (getProductSource() === product) {
          renderQaReport(result.qa);
          switchSubtab('exports');
        }
      }
      showToast(`生成完成！共导出 ${result.sliceReport.length} 张高清图片`, 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      appState.exporting = false;
      updateRunButton();
    }
  });

  $('btnOpenLastOut').addEventListener('click', async () => {
    const outDir = currentRenderCfg().lastExport?.outDir;
    if (!outDir) return;
    try {
      await api('/api/open-folder', { method: 'POST', body: JSON.stringify({ path: outDir }) });
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Jump to parent Workflow Center with matching workflow preselected
  $('btnJumpTemplates').addEventListener('click', () => {
    appState.editorWorkflowId = appState.activeRenderWorkflow;
    appState.cloneWorkflowId = appState.activeRenderWorkflow;
    $('cloneWfSelect').value = appState.cloneWorkflowId;
    renderStepEditorPanel();
    renderCloneBaseTemplates();
    switchMainView('workflows');
  });

  $('btnEditDailyYaml').addEventListener('click', () => {
    switchMainView('workflows');
    $('fileEditorSelect').value = 'workflows/daily-content/workflow.yaml';
    loadSelectedConfigFile();
  });

  // Workflow Center actions
  $('stepWfSelect').addEventListener('change', (e) => {
    appState.editorWorkflowId = e.target.value;
    renderStepEditorPanel();
  });

  $('cloneWfSelect').addEventListener('change', (e) => {
    appState.cloneWorkflowId = e.target.value;
    renderCloneBaseTemplates();
  });

  $('btnSaveSteps').addEventListener('click', async () => {
    const steps = Array.from(document.querySelectorAll('[data-step-id]')).map((el) => ({
      id: el.dataset.stepId,
      enabled: el.checked,
    }));
    try {
      await api('/api/workflows/pdp-steps', {
        method: 'POST',
        body: JSON.stringify({
          workflowId: appState.editorWorkflowId,
          steps,
          subDirPattern: $('subDirPatternInput').value.trim(),
          defaultTemplate: $('defaultTplSelect').value,
        }),
      });
      await loadState(true);
      showToast('已保存工作流步骤与输出规则，下次运行立即生效', 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('btnCloneTemplate').addEventListener('click', async () => {
    try {
      const wfId = appState.cloneWorkflowId;
      const res = await api('/api/templates/clone', {
        method: 'POST',
        body: JSON.stringify({
          workflowId: wfId,
          baseId: $('cloneBaseSelect').value,
          newId: $('cloneNewId').value.trim(),
          name: $('cloneNewName').value.trim(),
          tagline: $('cloneNewTagline').value.trim(),
        }),
      });
      $('cloneNewId').value = '';
      $('cloneNewName').value = '';
      $('cloneNewTagline').value = '';
      appState.renderState[wfId] = { ...appState.renderState[wfId], template: res.id, theme: '', preset: '' };
      await loadState(false);
      showToast(`已在 [${wfId}] 中创建并注册新模板 "${res.name}" (${res.id})`, 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('fileEditorSelect').addEventListener('change', loadSelectedConfigFile);
  $('btnReloadFile').addEventListener('click', loadSelectedConfigFile);
  $('btnSaveFile').addEventListener('click', async () => {
    const filePath = $('fileEditorSelect').value;
    try {
      await api('/api/config-file', {
        method: 'POST',
        body: JSON.stringify({ path: filePath, content: $('fileEditorTextarea').value }),
      });
      await loadState(false);
      showToast(`已保存 ${filePath}，实时预览已同步更新`, 'ok');
    } catch (err) {
      showToast(`保存失败（语法错误或路径受限）: ${err.message}`, 'err');
    }
  });

  // Independent KB YAML editor actions
  $('btnReloadKbYaml').addEventListener('click', loadKbYamlFile);
  $('btnSaveKbYaml').addEventListener('click', async () => {
    try {
      await api('/api/config-file', {
        method: 'POST',
        body: JSON.stringify({
          path: 'workflows/kb-manager/workflow.yaml',
          content: $('kbYamlTextarea').value,
        }),
      });
      showToast('已保存知识库配置文件 (kb-manager/workflow.yaml)', 'ok');
    } catch (err) {
      showToast(`保存失败: ${err.message}`, 'err');
    }
  });

  // Copy MCP config JSON
  $('btnCopyMcp').addEventListener('click', async () => {
    const text = $('mcpConfigTextarea').value;
    try {
      await navigator.clipboard.writeText(text);
      showToast('已复制 MCP 配置 JSON，可直接粘贴到 WorkBuddy / Antigravity / Cursor / Cherry Studio', 'ok');
    } catch {
      $('mcpConfigTextarea').select();
      document.execCommand('copy');
      showToast('已复制 MCP 配置 JSON', 'ok');
    }
  });

  // Save AI dual-protocol config
  $('btnSaveAiConfig').addEventListener('click', async () => {
    try {
      await api('/api/ai-config', {
        method: 'POST',
        body: JSON.stringify({
          ai: {
            text: {
              provider: $('aiTextProvider').value,
              baseUrl: $('aiTextBaseUrl').value.trim(),
              model: $('aiTextModel').value.trim(),
              apiKey: $('aiTextKey').value.trim(),
              clearKey: $('aiTextClear').checked,
            },
            vision: {
              provider: $('aiVisionProvider').value,
              baseUrl: $('aiVisionBaseUrl').value.trim(),
              model: $('aiVisionModel').value.trim(),
              apiKey: $('aiVisionKey').value.trim(),
              clearKey: $('aiVisionClear').checked,
            },
          },
        }),
      });
      await loadState(true);
      showToast('已保存本机 AI 双协议配置（不上传 GitHub）', 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // New SKU modal
  $('btnNewSku').addEventListener('click', () => {
    $('newSkuName').value = '';
    $('newSkuModal').hidden = false;
  });
  const closeNewSku = () => { $('newSkuModal').hidden = true; };
  $('closeNewSkuModal').addEventListener('click', closeNewSku);
  $('cancelNewSku').addEventListener('click', closeNewSku);
  $('confirmNewSku').addEventListener('click', async () => {
    const name = $('newSkuName').value.trim();
    if (!name) {
      showToast('请输入新型号目录名', 'err');
      return;
    }
    try {
      const res = await api('/api/pdp/new-sku', {
        method: 'POST',
        body: JSON.stringify({ name, template: $('newSkuTemplate').value }),
      });
      closeNewSku();
      setRenderDefaults('pdp-generator', $('newSkuTemplate').value);
      $('qaBadge').textContent = '待检';
      $('qaContainer').textContent = '产品已切换，请重新质检。';
      appState.selectedSku = name;
      appState.externalSkuDir = '';
      await loadState(false);
      await api('/api/open-folder', { method: 'POST', body: JSON.stringify({ path: res.dir }) });
      showToast(`已创建型号目录 ${name}`, 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Lightbox modal
  $('closeLightbox').addEventListener('click', () => { $('lightboxModal').hidden = true; });
  $('lightboxModal').addEventListener('click', (e) => {
    if (e.target === $('lightboxModal')) $('lightboxModal').hidden = true;
  });
}

bindEvents();
loadState().catch((err) => showToast(`初始化失败: ${err.message}`, 'err'));
