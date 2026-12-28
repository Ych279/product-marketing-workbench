import { initAssistant } from './assistant.js';
import { initSheetFill } from './sheet-fill.js';
import { initBatch } from './batch.js';
import { initQuickFind } from './quick-find.js';
import { initKnowledgeBase } from './kb.js';
import { initDaily } from './daily.js';
import { initTableStudio } from './table-studio.js';
import { initUpdateTools } from './update-tools.js';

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
  productData: null,
  tableOverrides: {},
  newSkuOpenEditor: false,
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

let pendingWrites = 0;
async function api(url, opts = {}) {
  const writing = opts.method === 'POST' && !url.startsWith('/api/update/');
  if (writing) pendingWrites++;
  try {
    return await requestJson(url, opts);
  } finally {
    if (writing) pendingWrites--;
  }
}

async function requestJson(url, opts) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `请求失败 (${res.status})`);
    err.httpStatus = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

/* Studio checks GitHub in the background. Only a confirmed click starts an install. */
let updateStatus = {};
let updatePoll;
const draftSettings = new Set();

function renderUpdate(status) {
  updateStatus = status;
  const { state, currentVersion, latestVersion, mode, message } = status;
  const git = mode === 'git';
  const desktop = mode === 'desktop' || Boolean(appState.serverState?.desktop);
  if ((desktop || git || mode === 'zip') && !$('btnUpdateTools')) {
    initUpdateTools({ api, showToast, requestUpdate, canUpdate, desktop });
  }
  const ready = state === 'available' && latestVersion;
  const installing = state === 'updating';
  const done = state === 'updated';
  const progress = $('updateProgress');
  $('updatePanel').dataset.state = state;
  if (currentVersion) $('updateVersion').textContent = `v${currentVersion} · ${desktop ? '桌面版' : git ? 'Git' : 'ZIP'}`;
  $('btnCheckUpdate').disabled = state === 'checking' || installing || done;
  $('btnCheckUpdate').textContent = state === 'checking' ? '检查中…' : '检查更新';
  $('btnInstallUpdate').hidden = !ready || (mode !== 'desktop' && mode !== 'zip');
  $('btnOpenDesktop').hidden = desktop || !currentVersion || installing || done || state === 'checking';
  if (ready) $('btnInstallUpdate').textContent = `更新到 v${latestVersion}`;
  let note = '';
  if (state === 'current') note = message || '已是最新版本。';
  if (state === 'error') note = message || '暂时无法检查更新，请稍后重试。';
  if (ready && git) note = `发现 v${latestVersion}。请关闭工作台，双击「一键更新工作台.bat」。`;
  const release = $('desktopRelease');
  release.hidden = true;
  release.removeAttribute('href');
  if (ready && desktop) {
    const official = 'https://github.com/Ych279/product-marketing-workbench/releases/tag/v' + latestVersion;
    if (/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(latestVersion) && status.releaseUrl === official) {
      release.href = official;
      release.textContent = `查看 v${latestVersion} 桌面版 ↗`;
      release.hidden = false;
      note = '安装完成后自动重启，继续使用当前工作空间。';
    } else note = '无法核实桌面版下载地址，请重新检查更新。';
  }
  $('updateMessage').textContent = note;
  $('updateMessage').hidden = !note;
  if (installing || done) {
    $('updateTitle').textContent = done ? (desktop ? '桌面版已就绪' : `已更新到 v${latestVersion || currentVersion}`) : '正在更新工作台';
    $('updateDetail').textContent = done
      ? (desktop ? '正在重新打开当前工作空间，请稍候。' : '请关闭原来的工作台启动窗口，然后双击「工作台.bat」使用新版。')
      : `${message || '正在准备更新。'} 请保持工作台和启动窗口打开。`;
    $('updateMeter').hidden = done;
    if (status.switched) {
      $('updateTitle').textContent = '桌面版已打开';
      $('updateDetail').textContent = message;
    }
    $('btnRetryStatus').hidden = true;
    if (!progress.open) progress.showModal();
  } else if (progress.open) {
    progress.close();
    if (state === 'error') showToast(note, 'err');
  }
}

async function requestUpdate(action = 'status') {
  clearTimeout(updatePoll);
  const version = updateStatus.latestVersion;
  const switching = action === 'open-desktop';
  if (action === 'install' || switching) renderUpdate({ ...updateStatus, state: 'updating', message: '' });
  $('btnCheckUpdate').disabled = true;
  $('btnRetryStatus').disabled = true;
  $('btnInstallUpdate').disabled = true;
  try {
    const options = action === 'status' ? {} : {
      method: 'POST', body: JSON.stringify(switching ? { version:updateStatus.currentVersion,confirmed:true } : action === 'install' ? { version } : {}),
    };
    const status = await api('/api/update/' + action, options);
    renderUpdate(status);
    if (status.mode === 'desktop' && status.state === 'updated' && status.restartReady) {
      await api('/api/update/restart',{ method:'POST',body:JSON.stringify({version:status.latestVersion}) });
      updatePoll = setTimeout(() => requestUpdate(),67000);
    }
    if (status.state === 'checking' || status.state === 'updating') {
      updatePoll = setTimeout(() => requestUpdate(), 1000);
    }
  } catch (err) {
    // A lost response does not mean the installer stopped. Never re-send the install.
    if ($('updateProgress').open && !((action === 'install' || switching) && err.httpStatus)) {
      $('updateTitle').textContent = '暂时无法确认更新进度';
      $('updateDetail').textContent = '请保持启动窗口打开，稍后重新查询。';
      $('updateMeter').hidden = true;
      $('btnRetryStatus').hidden = false;
    } else {
      renderUpdate({ ...updateStatus, state: 'error', message: err.message });
    }
  } finally {
    $('btnRetryStatus').disabled = false;
    $('btnInstallUpdate').disabled = false;
  }
}

function hasTemporaryRenderSettings() {
  return $('tempOutRoot').value.trim() || Object.entries(appState.renderState).some(([id, cfg]) => {
    const preferred = preferredRender(id);
    return ['template', 'preset', 'theme', 'width', 'format', 'maxSliceHeight'].some(key => cfg[key] !== preferred[key]);
  });
}

function hasTemplateDraft() {
  return ['cloneNewId', 'cloneNewName', 'cloneNewTagline'].some(id => $(id).value.trim());
}

function canLeaveModules(action) {
  return table.canLeave(action) && daily.canLeave(action) && kb.canLeave(action);
}

// WebView2 disposes the page on exit, so the host checks this before closing.
function canCloseDesktop() {
  if (updateStatus.state === 'updating' || $('updateProgress').open && updateStatus.state !== 'updated') {
    showToast('请等工作台更新结束后再关闭。', 'err');
    return false;
  }
  if (pendingWrites || appState.exporting || productSaving) {
    showToast('工作台正在处理资料，请等当前操作完成后再关闭。', 'err');
    return false;
  }
  // Installation already checked all drafts before opening the modal.
  if (updateStatus.mode === 'desktop' && updateStatus.state === 'updated') return true;
  if (!canLeaveModules('关闭工作台')) return false;
  const unsaved = [...draftSettings];
  if (assistant.isDirty()) unsaved.push('业务记忆草稿');
  if (editedFields.size) unsaved.push('素材与文案');
  if (hasTemplateDraft()) unsaved.push('新模板');
  if (!$('newSkuModal').hidden && $('newSkuName').value.trim()) unsaved.push('新型号');
  if (hasTemporaryRenderSettings()) unsaved.push('临时导出设置');
  return !unsaved.length || window.confirm(`关闭工作台将丢失未保存的${unsaved.join('、')}。仍要关闭吗？`);
}

function canUpdate() {
  if (pendingWrites || productSaving) return showToast('请等待保存完成后再更新。', 'err');
  if (!$('newSkuModal').hidden && $('newSkuName').value.trim()) return showToast('请先完成新型号的创建。','err');
  if (appState.exporting) return showToast('请等待导出完成后再更新。', 'err');
  if (!canLeaveModules('更新工作台')) return;
  if (assistant.isDirty()) return showToast('请先保存或取消正在编辑的业务记忆。', 'err');
  if (hasTemporaryRenderSettings() &&
      !window.confirm('当前模板、导出参数或临时目录尚未设为默认。重启后将使用已保存的设置。点“取消”可先在导出参数中保存本机默认。仍要继续更新吗？')) return;
  if (editedFields.size && editorSource === productQueryString()) {
    return showToast('请先保存「素材与文案」中的修改。', 'err');
  }
  if (draftSettings.size) return showToast(`请先保存修改的${[...draftSettings].join('、')}。`, 'err');
  if (hasTemplateDraft()) {
    return showToast('请先完成新模板的创建，或清空新模板草稿。', 'err');
  }
  return true;
}

function confirmUpdate() {
  if (updateStatus.state !== 'available' || !['desktop','zip'].includes(updateStatus.mode) || !canUpdate()) return;
  if (window.confirm(
    `下载并安装 v${updateStatus.latestVersion}？\n\n保留原程序备份、本机配置、模板、输出目录和知识库。请先保存修改，关闭其他工作台及 MCP 进程。` +
    (updateStatus.mode === 'desktop' ? '校验完成后将自动重启，更新桌面快捷方式并沿用当前工作空间。' : '更新后通过「工作台.bat」启动桌面版。')
  )) requestUpdate('install');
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

function renderDefaults(id, templateId, presetName = '') {
  const wf = getWfDef(id);
  const preset = wf.presets?.[presetName];
  const templates = getWfTemplates(id);
  const preferred = templateId || preset?.template || wf.defaultTemplate;
  const template = templates.find(t => t.id === preferred) || templates.find(t => t.isDefault) || templates[0];
  const defaults = template?.defaults || {};
  return {
    template: template?.id || '',
    preset: preset ? presetName : '',
    theme: preset?.theme || '',
    width: String(preset?.width || defaults.width || 750),
    format: preset?.format || defaults.format || 'both',
    maxSliceHeight: String(preset?.maxSliceHeight || defaults.maxSliceHeight || 1500),
    lastExport: appState.renderState[id]?.lastExport || null,
  };
}

function setRenderDefaults(id, templateId, presetName) {
  appState.renderState[id] = renderDefaults(id, templateId, presetName);
}

function preferredRender(id) {
  const saved = appState.serverState.config.renderDefaults?.[id];
  const wf = getWfDef(id);
  const valid = saved && getWfTemplates(id).some(t => t.id === saved.template);
  const preset = valid ? saved.preset : wf.defaultPreset;
  const template = valid ? saved.template : wf.defaultTemplate;
  const preferred = renderDefaults(id, template, wf.presets?.[preset]?.template === template ? preset : '');
  if (valid && saved.options) {
    const { width, maxSliceHeight, format, theme } = saved.options;
    if (Number.isInteger(width) && Number.isInteger(maxSliceHeight) && ['both', 'png', 'jpg'].includes(format) &&
        ['', 'dark-gold', 'studio-silver', 'warm-tube'].includes(theme)) {
      Object.assign(preferred, { width: String(width), maxSliceHeight: String(maxSliceHeight), format, theme });
    }
  }
  return preferred;
}

function applyPreferences(id) {
  appState.renderState[id] = preferredRender(id);
}

function renderRequest() {
  const cfg = currentRenderCfg();
  if (!$('maxSliceInput').reportValidity() || !$('maxSliceInput').value || !cfg.template) {
    showToast('请检查模板和分段高度。', 'err');
    return null;
  }
  return { workflowId: appState.activeRenderWorkflow, template: cfg.template,
    preset: cfg.preset || undefined, theme: cfg.theme || undefined, width: Number(cfg.width),
    format: cfg.format, maxSliceHeight: Number($('maxSliceInput').value), outRoot: getEffectiveOutRoot() };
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
    isEcom ? '生成电商详情页' : '生成高清彩页';
  $('openBatch').disabled = appState.exporting;
  const cfg = currentRenderCfg();
  if (cfg) $('outputSummary').textContent = Number(cfg.width) * 2 + ' px · ' +
    (cfg.format === 'both' ? 'PNG + JPG' : cfg.format.toUpperCase()) + ' · 分段 ' + (cfg.maxSliceHeight || '未填');
}

function getProductSource() {
  return appState.externalSkuDir || appState.selectedSku;
}

function updatePathBanner() {
  const savedOut = (appState.serverState?.config?.paths?.outputRoot || '').trim();
  const kbActive = Boolean(document.querySelector('#view-kb.is-active, #view-table.is-active, #view-daily.is-active'));
  const effectiveOut = kbActive ? savedOut : getEffectiveOutRoot();
  const badge = $('pathBadge');
  const display = $('pathDisplay');
  $('btnSaveRenderDefaults').textContent = $('tempOutRoot').value
    ? '保存模板、导出参数及临时目录为默认' : '保存模板和导出参数为默认';

  if (effectiveOut) {
    badge.textContent = !kbActive && $('tempOutRoot').value ? '临时输出目录' : '默认输出目录';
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
  $('kbDirDisplay').textContent = kbDir || '选择一个目录保存本地索引。原始资料可以放在其他文件夹。';
  $('btnPickKbDir').textContent = kbDir ? '切换知识库目录' : '选择知识库目录';
  $('btnOpenKbDir').disabled = !kbDir;
  $('btnClearKbDir').disabled = !kbDir;
}

function renderDoctor(doc) {
  $('docNode').textContent = `Node: ${doc.nodeVersion} ✔`;
  $('docBrowser').textContent = doc.browserOk ? '本机浏览器可用 ✔' : '未找到 Chrome / Edge';
  $('docSafety').textContent = doc.gitignoreSafe ? '私密文件忽略规则 ✔' : '⚠️ 请检查 .gitignore';
  const desktop = appState.serverState.desktop;
  if (desktop) {
    $('doctorCard').hidden = true;
    $('desktopWorkspace').hidden = $('workspaceSettings').hidden = false;
    document.querySelector('.brand-sub').textContent = 'Windows 桌面版';
    $('workspacePath').textContent = $('workspaceFullPath').textContent = desktop.workspace;
    $('workspacePath').title = $('openWorkspace').title = desktop.workspace;
    $('desktopHealth').textContent = `桌面版 v${desktop.appVersion} · 内置 Node.js ${doc.nodeVersion} · ` +
      (doc.browserOk ? '本机出图环境可用' : '导出图片或 PDF 需要本机 Chrome 或 Edge');
    $('updateVersion').textContent = `v${desktop.appVersion} · 桌面版`;
    $('btnInstallUpdate').hidden = updateStatus.state !== 'available';
  }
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
  $('activeSkuHint').title = appState.externalSkuDir || appState.serverState?.products?.find(p => p.id === appState.selectedSku)?.dir || '';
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
  const saved = appState.serverState.config.renderDefaults?.[appState.activeRenderWorkflow];
  const wf = getWfDef(appState.activeRenderWorkflow);
  const preferred = saved?.template || wf.defaultTemplate;
  const name = getWfTemplates(appState.activeRenderWorkflow).find(t => t.id === preferred)?.name;
  $('savedRenderHint').textContent = name ? '默认模板 · ' + name : '已保存的模板不可用，请重新选择';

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
  newSkuSel.value = appState.renderState['pdp-generator'].template;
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

function refreshPreview({ switchToPreview = true } = {}) {
  const cfg = currentRenderCfg();
  const frame = $('previewFrame');
  if (!appState.selectedSku && !appState.externalSkuDir) {
    frame.removeAttribute('src');
    return;
  }
  if (switchToPreview) switchSubtab('preview');
  const params = previewParams(cfg.template);
  if (cfg.preset) params.set('preset', cfg.preset);
  if (cfg.theme) params.set('theme', cfg.theme);
  if (cfg.width) params.set('width', cfg.width);
  frame.onload = applyPreviewZoom;
  frame.src = '/api/pdp/preview?' + params;
  if (switchToPreview) $('subpane-preview').scrollTo(0, 0);
}

/* ==================== Visual Material Upload & Copy Editor ==================== */

function productPayloadBase() {
  return {
    sku: appState.externalSkuDir ? undefined : appState.selectedSku,
    dir: appState.externalSkuDir || undefined,
  };
}

function productQueryString() {
  const params = new URLSearchParams();
  if (appState.externalSkuDir) params.set('dir', appState.externalSkuDir);
  else if (appState.selectedSku) params.set('sku', appState.selectedSku);
  return params.toString();
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`读取文件失败: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function splitTableRefUi(sec) {
  const raw = String(sec?.file || sec?.table || sec?.csv || '').trim().replace(/\\/g, '/');
  const m = /^(.*?\.(?:xlsx|xlsm))#(.+)$/i.exec(raw);
  if (m) return { file: m[1].trim(), sheet: sec?.sheet || m[2].trim() };
  return { file: raw, sheet: String(sec?.sheet || '').trim() };
}

function syncSheetDatalist(fileRelPath, datalistId) {
  const listEl = $(datalistId);
  listEl.replaceChildren();
  const tables = appState.productData?.tables || [];
  const norm = String(fileRelPath || '').replace(/\\/g, '/');
  const found = tables.find((t) => t.relPath === norm || t.name === norm);
  for (const s of found?.sheets || []) {
    const opt = document.createElement('option');
    opt.value = s;
    listEl.appendChild(opt);
  }
}

function populateTableFileSelect(selectEl, currentFile) {
  const tables = appState.productData?.tables || [];
  const normCurrent = String(currentFile || '').replace(/\\/g, '/');
  selectEl.replaceChildren();
  selectEl.add(new Option('（不绑定外部表格文件）', ''));
  let matched = false;
  for (const t of tables) {
    const sheetInfo = t.sheets?.length > 1 ? ` · ${t.sheets.length}个工作表` : '';
    const opt = new Option(`${t.relPath} (${t.rowCount}行${sheetInfo})`, t.relPath);
    if (normCurrent && (t.relPath === normCurrent || t.name === normCurrent)) {
      opt.selected = true;
      matched = true;
    }
    selectEl.add(opt);
  }
  if (normCurrent && !matched) {
    const opt = new Option(`${normCurrent}（未找到）`, normCurrent, true, true);
    selectEl.add(opt);
  }
}

function renderEditorImages() {
  const data = appState.productData;
  const grid = $('editorImageGrid');
  grid.replaceChildren();
  if (!data) {
    $('editorImageCount').textContent = '0';
    return;
  }
  const images = data.images || [];
  $('editorImageCount').textContent = String(images.length);
  const heroSec = (data.spec?.sections || []).find((s) => s && s.type === 'hero');
  const heroImg = String(heroSec?.image || '').replace(/^\.?\/?images\//i, '');

  if (images.length === 0) {
    grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;padding:24px 12px;"><div class="empty-state__desc">暂无产品图片，点击右上角「+ 上传产品图片」即可直接导入 .jpg / .png / .webp。</div></div>';
    return;
  }

  for (const img of images) {
    const isHero = Boolean(heroImg) && (heroImg === img.name || heroImg === img.relPath);
    const card = document.createElement('div');
    card.className = `media-card${isHero ? ' is-hero' : ''}`;
    card.innerHTML = `
      <div class="media-card__thumb" title="点击查看大图">
        <img src="${escapeText(img.url)}&_v=${Date.now()}" alt="${escapeText(img.name)}" />
        ${isHero ? '<span class="media-card__badge">首屏主图</span>' : ''}
      </div>
      <div class="media-card__body">
        <div class="media-card__name" title="${escapeText(img.relPath)}">${escapeText(img.name)}</div>
        <div class="media-card__meta">${escapeText(img.relPath)} · ${escapeText(img.sizeKb)} KB</div>
        <div class="media-card__actions">
          <button type="button" class="btn btn--outline" data-act="copy">复制名</button>
          <button type="button" class="btn btn--outline" data-act="hero"${data.isDemo ? ' disabled' : ''}>${isHero ? '当前主图' : '设为主图'}</button>
          <button type="button" class="btn btn--danger-ghost" data-act="del"${data.isDemo ? ' disabled' : ''}>删</button>
        </div>
      </div>
    `;
    card.querySelector('.media-card__thumb').addEventListener('click', () => {
      $('lightboxTitle').textContent = `${img.relPath} (${img.sizeKb} KB)`;
      $('lightboxImg').src = `${img.url}&_v=${Date.now()}`;
      $('lightboxModal').hidden = false;
    });
    card.querySelector('[data-act="copy"]').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(img.name);
        showToast(`已复制文件名 "${img.name}"，可直接粘贴到表格「产品图」列`, 'ok');
      } catch {
        showToast(`图片文件名：${img.name}`);
      }
    });
    card.querySelector('[data-act="hero"]').addEventListener('click', async () => {
      try {
        if (!await saveProduct({ form: { hero: { image: img.name } } })) return;
        showToast(`已将 "${img.name}" 设为首屏主图`, 'ok');
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
    card.querySelector('[data-act="del"]').addEventListener('click', async () => {
      if (!window.confirm(`确定删除图片 "${img.relPath}" 吗？`)) return;
      try {
        await api('/api/pdp/delete-image', {
          method: 'POST',
          body: JSON.stringify({ ...productPayloadBase(), relPath: img.relPath }),
        });
        invalidateQuality();
        await loadProductEditorData();
        renderTemplates();
        refreshPreview({ switchToPreview: false });
        showToast(`已删除图片 ${img.name}`, 'ok');
      } catch (err) {
        showToast(err.message, 'err');
      }
    });
    grid.appendChild(card);
  }
}

function renderEditorTables() {
  const data = appState.productData;
  const wrap = $('editorTableList');
  wrap.replaceChildren();
  if (!data) {
    $('editorTableCount').textContent = '0';
    return;
  }
  const tables = data.tables || [];
  $('editorTableCount').textContent = String(tables.length);

  const sections = data.spec?.sections || [];
  const imgBind = splitTableRefUi(sections.find((s) => s && s.type === 'image_table'));
  const specBind = splitTableRefUi(sections.find((s) => s && s.type === 'spec_sheet'));
  const imageNames = new Set((data.images || []).flatMap((i) => [i.name, i.relPath]));

  if (tables.length === 0) {
    wrap.innerHTML = '<div class="empty-state" style="padding:24px 12px;"><div class="empty-state__desc">暂无表格数据，点击右上角「+ 上传 Excel (.xlsx) / CSV」即可直接导入参数表或型号对比表。</div></div>';
    return;
  }

  for (const baseTable of tables) {
    const t = appState.tableOverrides[baseTable.relPath] || baseTable;
    const isXlsx = t.ext === '.xlsx' || t.ext === '.xlsm';
    const matches = bind => (bind.file === t.relPath || bind.file === t.name) &&
      (!isXlsx || (bind.sheet || t.sheets[0]) === t.sheetName);
    const isImgBound = matches(imgBind);
    const isSpecBound = matches(specBind);

    const card = document.createElement('div');
    card.className = 'table-card';

    let sheetPillsHtml = '';
    if (isXlsx && t.sheets?.length > 1) {
      sheetPillsHtml = `
        <div class="sheet-pills">
          <span class="sheet-pills__label">工作表 (Sheet)：</span>
          ${t.sheets
            .map(
              (s) =>
                `<button type="button" class="chip${s === t.sheetName ? ' is-active' : ''}" data-sheet="${escapeText(s)}">${escapeText(s)}</button>`
            )
            .join('')}
        </div>
      `;
    }

    let matchHtml = '';
    if (!t.ok) {
      matchHtml = `<div class="table-match-line table-match-line--warn">⚠️ 读取失败：${escapeText(t.error)}</div>`;
    } else if (t.imageSummary) {
      const ms = t.imageSummary;
      if (ms.missing.length === 0 && ms.emptyCount === 0) {
        matchHtml = `<div class="table-match-line table-match-line--ok">✔ 检测到「产品图」列：${ms.matched} / ${ms.total} 行图片全部匹配成功</div>`;
      } else {
        const details = [];
        if (ms.missing.length) details.push(`缺失文件: ${ms.missing.join('、')}`);
        if (ms.emptyCount) details.push(`${ms.emptyCount} 行未填写文件名`);
        matchHtml = `<div class="table-match-line table-match-line--warn">「产品图」列按文件名匹配 ${ms.matched}/${ms.total}${isXlsx ? ' · 图片嵌在 Excel 里时，请点「智能填入」提取。' : '（'+escapeText(details.join('；'))+'）'}</div>`;
      }
    }

    let previewTableHtml = '';
    if (t.ok && t.headers.length > 0) {
      const rowsHtml = (t.previewRows || [])
        .map((row) => {
          const tds = t.headers
            .map((h) => {
              const val = row[h] ?? '';
              let cls = '';
              if (h === t.imageCol && val) {
                const clean = String(val).trim().replace(/^\.?\/?images\//i, '');
                cls = imageNames.has(clean) || imageNames.has(String(val).trim()) ? ' class="is-ok-img"' : ' class="is-missing-img"';
              }
              return `<td${cls} title="${escapeText(val)}">${escapeText(val)}</td>`;
            })
            .join('');
          return `<tr>${tds}</tr>`;
        })
        .join('');
      previewTableHtml = `
        <div class="mini-table-wrap">
          <table class="mini-table">
            <thead><tr>${t.headers.map((h) => `<th>${escapeText(h)}</th>`).join('')}</tr></thead>
            <tbody>${rowsHtml || `<tr><td colspan="${t.headers.length}">（暂无数据行）</td></tr>`}</tbody>
          </table>
        </div>
        ${t.rowCount > t.previewRows.length ? `<div class="muted-hint" style="margin-top:6px;">预览前 ${t.previewRows.length} 行，共 ${t.rowCount} 行数据</div>` : ''}
      `;
    }

    card.innerHTML = `
      <div class="table-card__head">
        <div class="table-card__title">
          <span class="table-ext-tag ${isXlsx ? 'table-ext-tag--xlsx' : 'table-ext-tag--csv'}">${escapeText(t.ext.replace('.', ''))}</span>
          <span>${escapeText(t.relPath)}</span>
          <span class="muted-hint" style="margin-top:0;">${t.rowCount} 行 · ${escapeText(t.sizeKb)} KB</span>
          ${isImgBound ? '<span class="table-bind-tag">图文对比表</span>' : ''}
          ${isSpecBound ? '<span class="table-bind-tag">完整规格表</span>' : ''}
        </div>
        <div class="card-head-btns">
          <button type="button" class="btn btn--xs btn--outline" data-bind="image_table"${data.isDemo || !t.ok ? ' disabled' : ''}>设为图文对比表</button>
          <button type="button" class="btn btn--xs btn--outline" data-bind="spec_sheet" title="${escapeText(t.specColumns?.error || '')}"${data.isDemo || !t.ok || t.specColumns?.error ? ' disabled' : ''}>设为完整规格表</button>
          <button type="button" class="btn btn--xs btn--danger-ghost" data-bind="del"${data.isDemo ? ' disabled' : ''}>删</button>
        </div>
      </div>
      ${sheetPillsHtml}
      ${matchHtml}
      ${t.specColumns?.label ? '<div class="muted-hint">规格表列 · ' + escapeText(t.specColumns.label) + ' → ' + escapeText(t.specColumns.value) + '</div>' :
        t.specColumns?.error && !t.imageCol ? '<div class="muted-hint">' + escapeText(t.specColumns.error) + '</div>' : ''}
      ${previewTableHtml}
    `;

    if (isXlsx) {
      const button = document.createElement('button');
      button.type='button';
      button.className='btn btn--xs btn--primary';
      button.textContent='智能填入';
      button.onclick=()=>sheetFill.open({file:baseTable.relPath,sheet:t.sheetName});
      card.querySelector('.card-head-btns').prepend(button);
    }
    card.querySelectorAll('[data-sheet]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sheet = btn.dataset.sheet;
        try {
          const summary = await api(
            `/api/pdp/table-preview?${productQueryString()}&file=${encodeURIComponent(baseTable.relPath)}&sheet=${encodeURIComponent(sheet)}`
          );
          if (appState.productData !== data) return;
          appState.tableOverrides[baseTable.relPath] = summary;
          renderEditorTables();
        } catch (err) {
          showToast(err.message, 'err');
        }
      });
    });

    card.querySelector('[data-bind="image_table"]').addEventListener('click', async () => {
      try {
        if (!await saveProduct({ form: { imageTable: { file: baseTable.relPath, sheet: isXlsx ? t.sheetName : '' } } })) return;
        showToast(`已将 "${baseTable.relPath}"${isXlsx && t.sheetName ? ` [${t.sheetName}]` : ''} 绑定为图文对比表`, 'ok');
      } catch (err) {
        showToast(err.message, 'err');
      }
    });

    card.querySelector('[data-bind="spec_sheet"]').addEventListener('click', async () => {
      try {
        if (!await saveProduct({ form: { specSheet: { file: baseTable.relPath, sheet: isXlsx ? t.sheetName : '' } } })) return;
        showToast(`已将 "${baseTable.relPath}"${isXlsx && t.sheetName ? ` [${t.sheetName}]` : ''} 绑定为完整规格表`, 'ok');
      } catch (err) {
        showToast(err.message, 'err');
      }
    });

    card.querySelector('[data-bind="del"]').addEventListener('click', async () => {
      if (!window.confirm(`确定删除表格 "${baseTable.relPath}" 吗？`)) return;
      try {
        await api('/api/pdp/delete-table', {
          method: 'POST',
          body: JSON.stringify({ ...productPayloadBase(), relPath: baseTable.relPath }),
        });
        delete appState.tableOverrides[baseTable.relPath];
        invalidateQuality();
        await loadProductEditorData();
        showToast(`已删除表格 ${baseTable.name}`, 'ok');
      } catch (err) {
        showToast(err.message, 'err');
      }
    });

    wrap.appendChild(card);
  }
}

function populateSpecForm() {
  const data = appState.productData;
  if (!data) return;
  const spec = data.spec || {};
  const meta = spec.meta || {};
  const sections = Array.isArray(spec.sections) ? spec.sections : [];
  const hero = sections.find((s) => s && s.type === 'hero') || {};
  const imgTable = sections.find((s) => s && s.type === 'image_table') || {};
  const specSheet = sections.find((s) => s && s.type === 'spec_sheet') || {};
  const notes = sections.find((s) => s && s.type === 'notes_and_box') || {};

  $('edMetaBrand').value = meta.brand || '';
  $('edMetaModel').value = meta.model || '';
  $('edMetaTitle').value = meta.title || '';
  $('edMetaFooter').value = meta.footer || '';

  $('edHeroTag').value = hero.tag || '';
  $('edHeroModel').value = hero.model || '';
  $('edHeroTitle').value = hero.title || '';
  $('edHeroDesc').value = hero.description || '';

  // Hero image dropdown
  const heroSel = $('edHeroImage');
  const currentHeroImg = String(hero.image || '').trim();
  const cleanHeroImg = currentHeroImg.replace(/^\.?\/?images\//i, '');
  heroSel.replaceChildren();
  heroSel.add(new Option('（不设主图）', ''));
  let heroMatched = false;
  for (const img of data.images || []) {
    const opt = new Option(`${img.name} (${img.sizeKb} KB)`, img.name);
    if (cleanHeroImg && (img.name === cleanHeroImg || img.relPath === currentHeroImg)) {
      opt.selected = true;
      heroMatched = true;
    }
    heroSel.add(opt);
  }
  if (currentHeroImg && !heroMatched) {
    heroSel.add(new Option(`${currentHeroImg}（当前未找到）`, currentHeroImg, true, true));
  }

  // Hero badges (up to 4)
  const badges = Array.isArray(hero.badges) ? hero.badges : [];
  for (let i = 0; i < 4; i++) {
    const valEl = document.querySelector(`[data-badge-val="${i}"]`);
    const lblEl = document.querySelector(`[data-badge-lbl="${i}"]`);
    if (valEl) valEl.value = badges[i]?.value || '';
    if (lblEl) lblEl.value = badges[i]?.label || '';
  }

  // Image table binding
  const imgBind = splitTableRefUi(imgTable);
  $('edImgTableTitle').value = imgTable.title || '';
  $('edImgTableMode').value = imgTable.mode === 'cards-table' ? 'cards-table' : 'rows';
  populateTableFileSelect($('edImgTableFile'), imgBind.file);
  $('edImgTableSheet').value = imgBind.sheet;
  syncSheetDatalist($('edImgTableFile').value, 'edImgTableSheetList');
  $('edImgTableCols').value = Array.isArray(imgTable.columns) ? imgTable.columns.join(', ') : '';

  // Spec sheet binding
  const specBind = splitTableRefUi(specSheet);
  $('edSpecSheetTitle').value = specSheet.title || '';
  $('edSpecSheetFootnote').value = specSheet.footnote || '';
  populateTableFileSelect($('edSpecSheetFile'), specBind.file);
  $('edSpecSheetSheet').value = specBind.sheet;
  syncSheetDatalist($('edSpecSheetFile').value, 'edSpecSheetSheetList');

  // Notices & Packing list
  $('edNotices').value = Array.isArray(notes.notices) ? notes.notices.join('\n') : '';
  $('edPacking').value = Array.isArray(notes.packing_list)
    ? notes.packing_list.map((p) => `${p.name || p.item || ''} | ${p.qty || '× 1'}`).join('\n')
    : '';

  $('edRawYaml').value = data.rawYaml || '';
}

// Media refreshes must not replace text that has not yet been saved.
const editedFields = new Set();
function markDraft() {
  const dirty = editedFields.size > 0 && editorSource === productQueryString();
  $('previewDraft').hidden = $('unsavedProduct').hidden = !dirty;
  $('reloadProduct').hidden = !dirty;
}
function invalidateQuality() {
  $('qaBadge').textContent = '待检';
  $('qaContainer').textContent = '请对当前已保存的产品资料重新质检。';
}
function canReplaceProduct() {
  if (productSaving) { showToast('正在保存产品，请稍候。'); return false; }
  if (!editedFields.size || editorSource !== productQueryString()) return true;
  return window.confirm('当前产品有未保存的修改。确定放弃这些修改？取消后可继续编辑。');
}
function resetProductDraft() {
  editedFields.clear();
  markDraft();
  invalidateQuality();
}
function switchProduct(id, dir = '') {
  if (!canReplaceProduct()) { updateActiveSkuHint(); return false; }
  resetProductDraft();
  appState.selectedSku = id;
  appState.externalSkuDir = dir;
  const product = !dir && appState.serverState.products.find(p => p.id === id);
  if (product?.template && !appState.serverState.config.renderDefaults?.['pdp-generator'] &&
      getWfTemplates('pdp-generator').some(t => t.id === product.template)) {
    setRenderDefaults('pdp-generator', product.template);
  }
  updateActiveSkuHint();
  syncControlsFromActiveRenderState();
  const editorActive = $('subpane-editor').classList.contains('is-active');
  if (editorActive) loadProductEditorData({ resetOverrides: true });
  refreshPreview({ switchToPreview: !editorActive });
  return true;
}
let productSaving = false;
async function saveProduct(change, full = false) {
  const old = appState.productData;
  if (!old || old.isDemo || productSaving || editorSource !== productQueryString()) throw Error('请等待产品资料就绪后操作。');
  const rawDirty = editedFields.has($('edRawYaml'));
  if (!full && editedFields.size) throw Error('请先保存文案，再单独更换主图或绑定表格。');
  if (full && (change.form ? rawDirty : editedFields.size > Number(rawDirty))) {
    const other = change.form ? 'YAML 原文' : '表单';
    if (!window.confirm(other + '有未保存的修改。继续将丢弃这些修改，是否继续？')) return false;
  }
  productSaving = true;
  $('subpane-editor').inert = true;
  try {
    await api('/api/pdp/save-spec', { method: 'POST', body: JSON.stringify({
      ...productPayloadBase(), ...change, revision: old.revision,
    }) });
    resetProductDraft();
    await loadProductEditorData({ saved: true });
    renderTemplates();
    refreshPreview({ switchToPreview: full });
    return true;
  } finally {
    productSaving = false;
    $('subpane-editor').inert = false;
  }
}

let editorRequest = 0;
let editorSource = '';
async function loadProductEditorData({ resetOverrides = false, saved = false } = {}) {
  const request = ++editorRequest;
  const source = productQueryString();
  const actions = ['btnUploadImages', 'btnUploadTable', 'btnSaveSpecForm', 'btnSaveSpecFormBottom', 'btnSaveRawYaml'];
  if (saved || source !== editorSource) resetProductDraft();
  if (resetOverrides || saved) invalidateQuality();
  if (source !== editorSource) {
    editorSource = source;
    appState.tableOverrides = {};
    appState.productData = null;
    for (const id of actions) $(id).disabled = true;
    renderEditorImages();
    renderEditorTables();
  }
  if (!getProductSource()) {
    appState.productData = null;
    renderEditorImages();
    renderEditorTables();
    return;
  }
  if (resetOverrides) appState.tableOverrides = {};
  try {
    const data = await api(`/api/pdp/product-data?${source}`);
    if (request !== editorRequest || source !== productQueryString()) return;
    if (editedFields.size && appState.productData?.revision !== data.revision) {
      showToast('磁盘上的文案已变更。当前修改已保留，请复制后重新载入。', 'err');
      return;
    }
    appState.productData = data;
    $('editorDemoBanner').hidden = !data.isDemo;
    for (const id of actions) {
      $(id).disabled = Boolean(data.isDemo);
    }
    renderEditorImages();
    renderEditorTables();
    const draft = [...editedFields].map(field => [field, field.value]);
    populateSpecForm();
    for (const [field, value] of draft) field.value = value;
  } catch (err) {
    if (request !== editorRequest || source !== productQueryString()) return;
    showToast(`加载产品素材失败: ${err.message}`, 'err');
  }
}

async function uploadEditorFile(kind, file, source) {
  if (file.size > 10 * 1024 * 1024) throw new Error('单个文件不能超过 10 MB');
  const dataBase64 = await readFileAsBase64(file);
  if (source !== productQueryString()) throw new Error('产品已切换，上传已取消');
  const body = { ...productPayloadBase(), filename: file.name, dataBase64 };
  const send = overwrite => api('/api/pdp/upload-' + kind, {
    method: 'POST', body: JSON.stringify({ ...body, overwrite }),
  });
  try {
    return await send(false);
  } catch (err) {
    if (err.code !== 'ASSET_EXISTS') throw err;
    if (source !== productQueryString() || !window.confirm(`已有同名文件「${file.name}」，确认覆盖原文件吗？`)) {
      throw new Error('已保留原文件');
    }
    return send(true);
  }
}

async function saveSpecFromForm() {
  if (!appState.productData || appState.productData.isDemo) {
    showToast('演示目录为只读，请先点击「+ 新建我的产品目录」', 'err');
    return;
  }
  const badges = [];
  for (let i = 0; i < 4; i++) {
    const value = document.querySelector(`[data-badge-val="${i}"]`)?.value.trim() || '';
    const label = document.querySelector(`[data-badge-lbl="${i}"]`)?.value.trim() || '';
    if (value || label) badges.push({ value, label });
  }
  const rawCols = $('edImgTableCols').value.trim();
  const columns = rawCols
    ? rawCols.split(/[,，]/).map((s) => s.trim()).filter(Boolean)
    : [];
  const notices = $('edNotices')
    .value.split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const packing_list = $('edPacking')
    .value.split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, qty] = line.split(/[|｜]/).map((s) => s.trim());
      return { name, qty: qty || '× 1' };
    })
    .filter((p) => p.name);

  const form = {
    meta: {
      brand: $('edMetaBrand').value,
      model: $('edMetaModel').value,
      title: $('edMetaTitle').value,
      footer: $('edMetaFooter').value,
    },
    hero: {
      tag: $('edHeroTag').value,
      model: $('edHeroModel').value,
      title: $('edHeroTitle').value,
      description: $('edHeroDesc').value,
      image: $('edHeroImage').value,
      badges,
    },
    imageTable: {
      title: $('edImgTableTitle').value,
      mode: $('edImgTableMode').value,
      file: $('edImgTableFile').value,
      sheet: $('edImgTableSheet').value,
      columns,
    },
    specSheet: {
      title: $('edSpecSheetTitle').value,
      footnote: $('edSpecSheetFootnote').value,
      file: $('edSpecSheetFile').value,
      sheet: $('edSpecSheetSheet').value,
    },
    notes: {
      notices,
      packing_list,
    },
  };

  try {
    if (!await saveProduct({ form }, true)) return;
    showToast('已保存文案与表格配置，预览已实时刷新', 'ok');
  } catch (err) {
    showToast(`保存失败: ${err.message}`, 'err');
  }
}

function renderQaReport(qa) {
  const container = $('qaContainer');
  const parts = [];
  if (editedFields.size) parts.push('<p class="qa-box qa-box--warn">仅检查了已保存的资料，当前文案还未保存。</p>');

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
  $('exportCount').title = '最近导出 ' + entries.length + ' 次';
  history.replaceChildren();
  for (const entry of entries) {
    history.add(new Option(new Date(entry.time).toLocaleString('zh-CN') + ' · ' + entry.skuLabel +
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
  $('exportSummaryTitle').textContent = `${result.skuLabel} · ${result.sliceReport.length} 张高清图片（模板: ${result.template.name} · 主题: ${result.theme}）`;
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

let stepRevision;
function renderStepEditorPanel() {
  if (draftSettings.has('工作流步骤')) return;
  stepRevision = getWfDef(appState.editorWorkflowId).revision;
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
  const previous = sel.value;
  sel.innerHTML = '';
  for (const t of templates) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = `${t.name} (${t.id})`;
    sel.appendChild(opt);
  }
  if (templates.some(t => t.id === previous)) sel.value = previous;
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
  if (!draftSettings.has('工作流或模板文件')) loadSelectedConfigFile();
  if (!draftSettings.has('知识库配置')) loadKbYamlFile();
  if (draftSettings.has('AI 接口配置')) return;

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

const fileStates = new Map();
function confirmReload(label) {
  return !draftSettings.has(label) || window.confirm(label + '有未保存的修改。确定放弃并重新载入？');
}
async function readSettings(label, editor, save, filePath, select) {
  if (!filePath) return;
  const field = $(editor);
  const previous = fileStates.get(editor);
  if (!confirmReload(label)) {
    if (select && previous) select.value = previous.path;
    return;
  }
  const request = Symbol();
  field.pendingRead = request;
  field.readOnly = true;
  $(save).disabled = true;
  try {
    const data = await api('/api/config-file?path=' + encodeURIComponent(filePath));
    if (request !== field.pendingRead) return;
    fileStates.set(editor, { path: filePath, revision: data.revision });
    field.value = data.content;
    draftSettings.delete(label);
  } catch (err) {
    if (request !== field.pendingRead) return;
    if (select && previous) select.value = previous.path;
    showToast('读取失败，已保留上次内容。' + err.message, 'err');
  } finally {
    if (request === field.pendingRead) field.readOnly = $(save).disabled = !fileStates.has(editor);
  }
}
function loadSelectedConfigFile() {
  const sel = $('fileEditorSelect');
  return readSettings('工作流或模板文件', 'fileEditorTextarea', 'btnSaveFile', sel.value, sel);
}
function loadKbYamlFile() {
  return readSettings('知识库配置', 'kbYamlTextarea', 'btnSaveKbYaml', 'workflows/kb-manager/workflow.yaml');
}
async function saveSettings(label, editor) {
  const target = fileStates.get(editor);
  const field = $(editor);
  if (!target || field.readOnly) return;
  const content = field.value;
  try {
    const res = await api('/api/config-file', {
      method: 'POST', body: JSON.stringify({ ...target, content }),
    });
    target.revision = res.revision;
    if (target === fileStates.get(editor) && field.value === content) draftSettings.delete(label);
    invalidateQuality();
    await loadState(false);
    showToast('已保存 ' + target.path, 'ok');
  } catch (err) { showToast('保存失败。' + err.message, 'err'); }
}

let pendingView;
function switchMainView(viewId) {
  if (!appState.serverState) { pendingView = viewId; return; }
  kb.resetConsent();
  document.querySelectorAll('.nav-item').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.view === viewId);
    if (b.dataset.view === viewId) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });

  if (viewId === 'pdp' || viewId === 'ecom') {
    if ((appState.activeRenderWorkflow === 'ecommerce-detail') !== (viewId === 'ecom')) invalidateQuality();
    appState.activeRenderWorkflow = viewId === 'ecom' ? 'ecommerce-detail' : 'pdp-generator';
    document.querySelectorAll('.view-pane').forEach((p) => {
      p.classList.toggle('is-active', p.id === 'view-pdp');
    });
    updatePathBanner();
    syncControlsFromActiveRenderState();
    refreshPreview();
    return;
  }

  document.querySelectorAll('.view-pane').forEach((p) => {
    p.classList.toggle('is-active', p.id === `view-${viewId}`);
  });
  updatePathBanner();
  if (viewId === 'kb') kb.sync();
  if (viewId === 'table') table.sync();
  if (viewId === 'daily') daily.sync();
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
  if (name === 'editor') return loadProductEditorData();
}

async function loadState(preservePreview = false) {
  appState.serverState = await api('/api/state');
  for (const id of ['pdp-generator', 'ecommerce-detail']) {
    if (!appState.renderState[id]) applyPreferences(id);
  }
  updatePathBanner();
  if ($('view-kb').classList.contains('is-active')) kb.sync();
  if ($('view-table').classList.contains('is-active')) table.sync();
  if ($('view-daily').classList.contains('is-active')) daily.sync();
  renderDoctor(appState.serverState.doctor);
  renderSkuSelect();
  syncControlsFromActiveRenderState();
  renderWorkflowEditor();
  if (!preservePreview) refreshPreview({ switchToPreview: !editedFields.size });
  if (pendingView) { switchMainView(pendingView); pendingView = ''; }
  assistant.refresh();
}

async function pickTempOutput() {
  const chosen = await openFolderPicker({
    title: '选择本次临时输出目录',
    initialDir: $('tempOutRoot').value.trim() || appState.serverState?.config?.paths?.outputRoot || '',
  });
  if (!chosen) return;
  $('tempOutRoot').value = chosen;
  updatePathBanner();
}
async function runSavedProductQa() {
  const source = productQueryString();
  const workflowId = appState.activeRenderWorkflow;
  if (editedFields.size && !window.confirm('将只检查已经保存的资料。仍要继续吗？')) return '已取消质检。';
  const qa = await api('/api/pdp/qa', {
    method: 'POST', body: JSON.stringify({ ...productPayloadBase(), workflowId }),
  });
  if (source !== productQueryString() || workflowId !== appState.activeRenderWorkflow) return '产品已切换，请重新质检。';
  renderQaReport(qa);
  switchSubtab('qa');
  showToast(qa.ok ? '质检通过，零阻断错误' : `发现 ${qa.errors.length} 项阻断错误`, qa.ok ? 'ok' : 'err');
  return ['已保存的资料有 ' + qa.errors.length + ' 项阻断错误、' + qa.warnings.length + ' 项提醒。', ...[...qa.errors, ...qa.warnings].slice(0,3)].join('\n');
}

function bindEvents() {
  $('openWorkspace').onclick = $('openWorkspaceSettings').onclick = async () => {
    const path = appState.serverState?.desktop?.workspace;
    if (!path) return;
    try { await api('/api/open-folder', { method: 'POST', body: JSON.stringify({ path }) }); }
    catch (err) { showToast(err.message, 'err'); }
  };
  $('btnCheckUpdate').addEventListener('click', () => requestUpdate('check'));
  $('btnInstallUpdate').addEventListener('click', confirmUpdate);
  $('btnOpenDesktop').addEventListener('click', () => {
    if (canUpdate() && window.confirm('将使用当前更新连接下载或打开 Windows 桌面版，沿用本目录资料并更新快捷方式。请先保存修改并关闭其他工作台和 MCP 进程。继续吗？')) requestUpdate('open-desktop');
  });
  $('btnRetryStatus').addEventListener('click', () => requestUpdate());
  $('updateProgress').addEventListener('cancel', event => event.preventDefault());
  document.addEventListener('input', ({ target }) => {
    if (target.matches('#subDirPatternInput, #defaultTplSelect, [data-step-id]')) draftSettings.add('工作流步骤');
    if (target.id === 'fileEditorTextarea') draftSettings.add('工作流或模板文件');
    if (target.id === 'kbYamlTextarea') draftSettings.add('知识库配置');
    if (target.matches('#view-settings [id^="ai"]')) draftSettings.add('AI 接口配置');
  });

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
  $('btnEnterTable').addEventListener('click', () => switchMainView('table'));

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
    const p = document.querySelector('#view-kb.is-active, #view-table.is-active, #view-daily.is-active')
      ? appState.serverState?.config?.paths?.outputRoot : getEffectiveOutRoot();
    if (!p) return;
    try {
      await api('/api/open-folder', { method: 'POST', body: JSON.stringify({ path: p }) });
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('btnClearOutput').addEventListener('click', async () => {
    if (!window.confirm('取消本机默认输出目录？原有文件会保留。重新选择原目录后可查看该目录的草稿和队列。')) return;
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
      title: '选择保存知识库索引的目录，可使用空文件夹',
      initialDir: appState.serverState?.config?.paths?.kbDir || '',
    });
    if (!chosen || chosen === appState.serverState?.config?.paths?.kbDir) return;
    if (appState.serverState?.config?.paths?.kbDir && !kb.canLeave('切换知识库')) return;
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
    if (!kb.canLeave('取消关联')) return;
    try {
      await api('/api/paths/set', { method: 'POST', body: JSON.stringify({ kbDir: '' }) });
      await loadState(true);
      showToast('已取消关联，原文件和索引都已保留');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Product & render controls
  $('subpane-editor').addEventListener('input', e => {
    if (!appState.productData || appState.productData.isDemo || e.target.type === 'file') return;
    if (e.target.matches('input,textarea,select')) {
      editedFields.add(e.target);
      markDraft();
      invalidateQuality();
    }
  });
  $('backToDraft').onclick = () => switchSubtab('editor');
  $('reloadProduct').onclick = () => {
    if (!canReplaceProduct()) return;
    resetProductDraft();
    loadProductEditorData({ resetOverrides: true });
    refreshPreview({ switchToPreview: false });
  };
  window.addEventListener('beforeunload', e => {
    if (editedFields.size || draftSettings.size || productSaving || appState.exporting || assistant.isDirty()) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  $('btnOpenEditor').addEventListener('click', () => {
    switchSubtab('editor');
  });
  $('openSheetFill').onclick = $('editorSheetFill').onclick = () => sheetFill.open();

  $('btnEditorNewSku').addEventListener('click', () => {
    appState.newSkuOpenEditor = true;
    $('confirmNewSku').textContent = '创建并编辑素材';
    $('newSkuName').value = '';
    $('newSkuModal').hidden = false;
  });

  $('btnUploadImages').addEventListener('click', () => {
    $('imageUploadInput').value = '';
    $('imageUploadInput').click();
  });

  $('imageUploadInput').addEventListener('change', async (e) => {
    const source = productQueryString();
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    let okCount = 0;
    const errs = [];
    for (const file of files) {
      try {
        await uploadEditorFile('image', file, source);
        okCount++;
      } catch (err) {
        errs.push(`${file.name}: ${err.message}`);
      }
    }
    if (source !== productQueryString()) return;
    invalidateQuality();
    await loadProductEditorData();
    renderTemplates();
    refreshPreview({ switchToPreview: false });
    if (errs.length) {
      showToast(`上传完成 ${okCount} 张，失败 ${errs.length} 张（${errs[0]}）`, 'err');
    } else {
      showToast(`已成功上传 ${okCount} 张产品图片到 images/`, 'ok');
    }
  });

  $('btnUploadTable').addEventListener('click', () => {
    $('tableUploadInput').value = '';
    $('tableUploadInput').click();
  });

  $('tableUploadInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const source = productQueryString();
      const res = await uploadEditorFile('table', file, source);
      if (source !== productQueryString()) return;
      await loadProductEditorData({ resetOverrides: true });
      renderTemplates();
      refreshPreview({ switchToPreview: false });
      const info = res.table;
      showToast(
        `已上传并解析 "${info.name}"（${info.rowCount} 行${info.sheets?.length > 1 ? ` · ${info.sheets.length} 个工作表` : ''}），可点击卡片按钮绑定为对比表或规格表`,
        'ok'
      );
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('edImgTableFile').addEventListener('change', (e) => {
    syncSheetDatalist(e.target.value, 'edImgTableSheetList');
    $('edImgTableSheet').value = '';
  });

  $('edSpecSheetFile').addEventListener('change', (e) => {
    syncSheetDatalist(e.target.value, 'edSpecSheetSheetList');
    $('edSpecSheetSheet').value = '';
  });

  $('btnSaveSpecForm').addEventListener('click', saveSpecFromForm);
  $('btnSaveSpecFormBottom').addEventListener('click', saveSpecFromForm);

  $('btnSaveRawYaml').addEventListener('click', async () => {
    try {
      if (!await saveProduct({ rawYaml: $('edRawYaml').value }, true)) return;
      showToast('已校验并保存 spec.yaml，预览已实时刷新', 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('skuSelect').addEventListener('change', e => switchProduct(e.target.value));

  $('btnPickExternalSku').addEventListener('click', async () => {
    const chosen = await openFolderPicker({
      title: '请选择包含 spec.yaml 的外部产品资料文件夹',
      initialDir: appState.externalSkuDir || appState.serverState?.productsRoot || '',
    });
    if (!chosen || chosen === appState.externalSkuDir) return;
    try {
      await api('/api/pdp/product-data?dir=' + encodeURIComponent(chosen));
    } catch (e) { return showToast(e.message, 'err'); }
    if (!switchProduct(appState.selectedSku, chosen)) return;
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
    updateRunButton();
  });

  $('maxSliceInput').addEventListener('input', (e) => {
    currentRenderCfg().maxSliceHeight = e.target.value;
    updateRunButton();
  });
  $('pickOnce').onclick = pickTempOutput;
  $('editOutput').onclick = () => {
    $('paramsCardHeading').closest('.card').scrollIntoView({ block: 'start' });
    $('themeSelect').focus({ preventScroll: true });
  };

  $('restoreDefaults').onclick = () => {
    applyPreferences(appState.activeRenderWorkflow);
    syncControlsFromActiveRenderState();
    refreshPreview();
    showToast('已恢复该工作流的模板和导出参数。');
  };

  $('btnSaveRenderDefaults').addEventListener('click', async () => {
    const request = renderRequest();
    if (!request) return;
    const { template, preset, theme, width, format, maxSliceHeight } = request;
    const outputRoot = $('tempOutRoot').value.trim();
    if (outputRoot && !window.confirm('将临时目录保存为所有工作流的默认输出目录？\n' + outputRoot)) return;
    try {
      await api('/api/render-defaults', { method: 'POST', body: JSON.stringify({
        workflowId: request.workflowId, template, preset, outputRoot,
        options: { theme: theme || '', width, format, maxSliceHeight },
      }) });
      $('tempOutRoot').value = '';
      await loadState(true);
      showToast('已保存本机默认模板和导出参数' + (outputRoot ? '和输出目录' : '') + '，重启和原地升级后继续使用。', 'ok');
    } catch (err) { showToast(err.message, 'err'); }
  });

  $('btnPickTempOut').addEventListener('click', pickTempOutput);

  $('btnClearTempOut').addEventListener('click', () => {
    $('tempOutRoot').value = '';
    updatePathBanner();
  });

  $('btnRunQa').addEventListener('click', () => runSavedProductQa().catch(err => showToast(err.message, 'err')));

  // Run active render workflow (pdp-generator or ecommerce-detail)
  $('btnRunPdp').addEventListener('click', async () => {
    const outRoot = getEffectiveOutRoot();
    if (!outRoot) {
      showToast('未选择输出路径，工作台已阻止运行！请先选择输出目录。', 'err');
      $('pdpGateNotice').hidden = false;
      return;
    }

    const request = renderRequest();
    if (!request || productSaving || appState.exporting) return;
    const payload = { ...request, ...productPayloadBase() };
    const product = getProductSource();
    if (editedFields.size && editorSource === productQueryString() &&
        !window.confirm('素材与文案有未保存的修改。仍按上次保存的内容导出吗？')) return;
    appState.exporting = true;
    updateRunButton();

    try {
      const check = await api('/api/pdp/qa', {
        method: 'POST', body: JSON.stringify(payload),
      });
      const sameRequest = () => getProductSource() === product &&
        JSON.stringify(renderRequest()) === JSON.stringify(request);
      if (!sameRequest()) return showToast('产品或参数已切换，请重新生成。', 'err');
      renderQaReport(check);
      if (!check.ok) {
        switchSubtab('qa');
        return showToast('存在阻断错误，未生成图片。请按质检提示修正。', 'err');
      }
      if (check.sampleNotice && !window.confirm(check.sampleNotice + '\n仍要导出到「' + outRoot + '」吗？')) return;
      const warnings = check.warnings.filter(message => message !== check.sampleNotice);
      if (warnings.length && !window.confirm('发现 ' + warnings.length + ' 项风险提醒，请核对后再继续。\n' +
        warnings.join('\n') + '\n继续生成？取消可查看完整质检报告。')) {
        switchSubtab('qa');
        return;
      }
      const result = await api('/api/pdp/run', {
        method: 'POST', body: JSON.stringify({ ...payload, review: check.review }),
      });
      rememberExport(result);
      if (sameRequest() && $('view-pdp').classList.contains('is-active') && !editedFields.size) {
        renderQaReport(result.qa);
        switchSubtab('exports');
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
    if (appState.editorWorkflowId !== appState.activeRenderWorkflow) {
      if (!confirmReload('工作流步骤')) return;
      draftSettings.delete('工作流步骤');
    }
    appState.editorWorkflowId = appState.activeRenderWorkflow;
    appState.cloneWorkflowId = appState.activeRenderWorkflow;
    $('cloneWfSelect').value = appState.cloneWorkflowId;
    renderStepEditorPanel();
    renderCloneBaseTemplates();
    switchMainView('workflows');
  });

  // Workflow Center actions
  $('stepWfSelect').addEventListener('change', (e) => {
    if (!confirmReload('工作流步骤')) { e.target.value = appState.editorWorkflowId; return; }
    draftSettings.delete('工作流步骤');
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
          revision: stepRevision, steps,
          subDirPattern: $('subDirPatternInput').value.trim(),
          defaultTemplate: $('defaultTplSelect').value,
        }),
      });
      draftSettings.delete('工作流步骤');
      invalidateQuality();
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
  $('btnSaveFile').onclick = () => saveSettings('工作流或模板文件', 'fileEditorTextarea');
  $('btnReloadKbYaml').onclick = loadKbYamlFile;
  $('btnSaveKbYaml').onclick = () => saveSettings('知识库配置', 'kbYamlTextarea');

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
      draftSettings.delete('AI 接口配置');
      await loadState(true);
      showToast('已保存本机 AI 双协议配置（不上传 GitHub）', 'ok');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // New SKU modal
  $('btnNewSku').addEventListener('click', () => {
    appState.newSkuOpenEditor = false;
    $('confirmNewSku').textContent = '创建并打开文件夹';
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
    if (!canReplaceProduct()) return;
    const openEditorAfter = appState.newSkuOpenEditor;
    try {
      const res = await api('/api/pdp/new-sku', {
        method: 'POST',
        body: JSON.stringify({ name, template: $('newSkuTemplate').value }),
      });
      closeNewSku();
      resetProductDraft();
      setRenderDefaults('pdp-generator', $('newSkuTemplate').value);
      $('qaBadge').textContent = '待检';
      $('qaContainer').textContent = '产品已切换，请重新质检。';
      appState.selectedSku = name;
      appState.externalSkuDir = '';
      await loadState(openEditorAfter);
      if (openEditorAfter) {
        switchSubtab('editor');
        refreshPreview({ switchToPreview: false });
        showToast(`已创建产品目录 ${name}，现在可以直接上传图片和 Excel 表格了`, 'ok');
      } else {
        await api('/api/open-folder', { method: 'POST', body: JSON.stringify({ path: res.dir }) });
        showToast(`已创建型号目录 ${name}`, 'ok');
      }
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

const daily = initDaily({
  root: $('dailyRoot'), api, showToast, escapeText, switchMainView,
  getConfig: () => appState.serverState?.config,
});
const kb = initKnowledgeBase({
  openDaily: data => daily.fromKnowledge(data),
  api, showToast, openFolderPicker, switchMainView, escapeText,
  getConfig: () => appState.serverState?.config,
});
const table = initTableStudio({
  root: $('tableRoot'), api, showToast, escapeText, openFolderPicker, switchMainView,
  getConfig: () => appState.serverState?.config,
});
function rememberExport(result) {
  const history = appState.serverState.recentExports;
  history.unshift(result);
  history.splice(30);
  const cfg = appState.renderState[result.workflowId];
  cfg.lastExport = result;
  if (appState.activeRenderWorkflow === result.workflowId) renderExportAreaFromState();
}

function batchContext() {
  if (appState.exporting || productSaving || !appState.serverState) return;
  if (editedFields.size) {
    switchSubtab('editor');
    showToast('请先保存素材与文案，再进行批量质检。', 'err');
    return;
  }
  const request = renderRequest();
  if (!request) return;
  const products = appState.serverState.products.filter(p => p.id !== 'studio-demo');
  const external = appState.externalSkuDir;
  if (external && !products.some(p => p.dir === external)) {
    products.unshift({ external: true, id: '外部产品', title: external.split(/[\\/]/).pop(), dir: external });
  }
  const current = external || products.find(p => p.id === appState.selectedSku)?.dir;
  const title = getWfTemplates(request.workflowId).find(t => t.id === request.template)?.name;
  const description = [request.workflowId === 'ecommerce-detail' ? '电商详情页' : '详情彩页', title,
    $('themeSelect').selectedOptions[0]?.textContent, request.width * 2 + ' px', $('formatSelect').selectedOptions[0]?.textContent,
    '分段 ' + request.maxSliceHeight + ' px'].join(' · ');
  return { request, description, products, current };
}
const batch = initBatch({ api, context: batchContext, setWorking: busy => {
  appState.exporting = busy;
  updateRunButton();
}, onResult: rememberExport, chooseOutput: pickTempOutput, notify: showToast,
  chooseProducts: () => openFolderPicker({ title: '选择产品文件夹或上级目录，仅列出本层和下一层含 spec.yaml 的型号',
    initialDir: appState.externalSkuDir || appState.serverState.productsRoot }),
});
$('openBatch').onclick = batch.open;

function enterRender() {
  if (!$('view-pdp').classList.contains('is-active')) {
    switchMainView(appState.activeRenderWorkflow === 'ecommerce-detail' ? 'ecom' : 'pdp');
  }
}
function openKbSection(name) {
  switchMainView('kb');
  kb.openSection(name);
}
const quick = initQuickFind({
  api, notify: showToast, getState: () => appState.serverState,
  tasks: [
    ['助手', '打开 AI 工作助手', '问答 引文 智能 云端', () => assistant.open('tasks')],
    ['助手', '管理业务记忆', '偏好 规则 写作习惯', () => assistant.open('memory')],
    ['资料', '整理文件与增量扫描', '知识库导入多目录', () => openKbSection('organize'), true],
    ['核对', '核对冲突参数', '待确认资料纠错', () => openKbSection('conflicts'), true],
    ['选表', '按清单选产品、做对比表', 'Excel CSV 筛选', () => switchMainView('table'), true],
    ['作图', '新建型号并上传素材', 'Excel 图片文案', () => { enterRender(); $('btnEditorNewSku').click(); }, true],
    ['作图', '批量质检与出图', '多款批处理', () => { enterRender(); batch.open(); }, true],
    ['发文', '查发布队列与排期', '发布台账', () => { switchMainView('daily'); daily.openQueue(); }, true],
    ['资料', '产品档案', '型号 已采信 知识库', () => openKbSection('products')],
    ['资料', '检索原文与引文', '知识库搜索', () => openKbSection('search')],
    ['资料', '知识库分类规划', '建库', () => openKbSection('plan')],
    ['选表', '从知识库选取参数', '已公开资料', () => table.openKnowledge()],
    ['作图', '制作详情彩页', '客户画册', () => switchMainView('pdp')],
    ['作图', '制作电商详情页', '京东淘宝抖音', () => switchMainView('ecom')],
    ['作图', '编辑当前产品素材与文案', '主图表格修改', () => { enterRender(); switchSubtab('editor'); }],
    ['发文', '创作与发布中心', '小红书知乎搜狐号写稿', () => switchMainView('daily')],
    ['设置', '输出目录', '修改保存路径', () => $('btnPickOutput').click()],
    ['设置', '工作流与模板编辑', '自定义', () => switchMainView('workflows')],
    ['设置', 'MCP 与 AI 接入', '模型密钥接口', () => switchMainView('settings')],
  ],
  gotoProduct: id => {
    enterRender();
    if (appState.selectedSku !== id || appState.externalSkuDir) switchProduct(id);
  },
  gotoExport: entry => {
    switchMainView(entry.workflowId === 'ecommerce-detail' ? 'ecom' : 'pdp');
    currentRenderCfg().lastExport = entry;
    renderExportAreaFromState();
    switchSubtab('exports');
  },
  gotoDraft: platform => { switchMainView('daily'); daily.resume(platform); },
});
$('findProduct').onclick = () => quick.open('products');

function assistantContext() {
  const view = document.querySelector('.nav-item.is-active')?.dataset.view || 'pdp';
  const state = appState.serverState;
  if (!state) return null;
  let details;
  if (view === 'table') details = table.assistantContext();
  if (view === 'kb') details = kb.assistantContext();
  if (view === 'daily') details = daily.assistantContext();
  if (view === 'pdp' || view === 'ecom') {
    const cfg = currentRenderCfg();
    const template = getWfTemplates(appState.activeRenderWorkflow).find(t => t.id === cfg.template);
    const sku = appState.externalSkuDir?.split(/[\\/]/).pop() || appState.selectedSku || '未选择产品';
    details = {
      title: (view === 'pdp' ? '详情彩页' : '电商详情页') + ' · ' + sku,
      summary: [template?.name, (Number(cfg.width) * 2) + ' px', editedFields.size ? '文案未保存' : '质检' + $('qaBadge').textContent].filter(Boolean).join(' · '),
      suggestions: template ? [{ kind: 'template', label: template.name, value: template.id }] : [],
      key: productQueryString() + '|' + cfg.template,
    };
  }
  if (view === 'workflows') details = { title: '工作流与模板编辑', summary: draftSettings.size || hasTemplateDraft() ? '有未保存的修改' : '编辑版式、步骤与行业规则' };
  if (view === 'settings') details = { title: 'MCP 与 AI 接入', summary: '复用已保存的文字模型。密钥不进入助手对话。' };
  return { view, scope: view, suggestions: [], ...details, library: state.config.paths?.kbDir || '',
    templates: id => getWfTemplates(id === 'pdp' ? 'pdp-generator' : 'ecommerce-detail') };
}

async function runAssistantAction(id, arg = '') {
  // Only local, explicit UI actions. Model replies never enter this dispatcher.
  const [view, action] = id.split('.');
  if (!['pdp','ecom','kb','daily','table','workflows','settings'].includes(view)) throw new Error('当前操作不可用。');
  if (appState.exporting || productSaving) throw new Error('请先等待当前操作完成。');
  const original = assistantContext().view;
  if (view !== original) switchMainView(view);
  if (!action) return '已切换到' + assistantContext().title + '。';
  if (view === 'table') return table.assistantAction(action, arg);
  if (view === 'kb') return kb.assistantAction(action, arg);
  if (view === 'daily') return daily.assistantAction(action);
  if (view === 'settings' && action === 'model') {
    $('aiTextModel').scrollIntoView({ block: 'center' });
    $('aiTextModel').focus({ preventScroll: true });
    return '填写并保存文字模型信息后，再次打开助手。';
  }
  if (view === 'pdp' || view === 'ecom') {
    if (action === 'qa') return runSavedProductQa();
    if (action === 'editor') { switchSubtab('editor'); return '已打开素材与文案。'; }
    if (action === 'batch') { batch.open(); return '请勾选产品。批量出图仍需逐项质检。'; }
    if (action === 'products') { quick.open('products'); return '请选择产品。'; }
  }
  throw new Error('请先打开对应模块。');
}

function applyAssistantPreference(item) {
  const current = assistantContext();
  if (item.scope !== current.scope && !(current.view === 'daily' && item.scope === 'daily')) {
    throw new Error('页面已切换，请在对应页面应用这条偏好。');
  }
  if (current.view === 'table') return table.applyAssistantPreference(item);
  if (current.view === 'kb') return kb.applyAssistantPreference(item);
  if (current.view === 'daily') return daily.applyAssistantPreference(item);
  if (item.kind === 'template' && ['pdp','ecom'].includes(current.view)) {
    const id = appState.activeRenderWorkflow;
    const template = getWfTemplates(id).find(t => t.id === item.value);
    if (!template) throw new Error('找不到对应模板，请重新选择并更新记忆。');
    if (currentRenderCfg().template === template.id) return '已经在使用这个模板。';
    if (appState.exporting || productSaving) throw new Error('请等待当前任务结束。');
    if (!window.confirm('本次预览切换到「' + template.name + '」并使用该模板的导出参数？原有默认设置会保留。')) return '已保留原模板。';
    setRenderDefaults(id, template.id);
    syncControlsFromActiveRenderState({ reuseThumbnails: true });
    refreshPreview();
    return '本次已切换到「' + template.name + '」。';
  }
  throw new Error('请在对应页面使用这条偏好。');
}

// Excel supplies a draft. Go through the existing editor's save, validation
// and preview paths, including its concurrent revision and unsaved-work checks.
function fillSheetDraft(form, ai, replace) {
  const {meta,hero,specSheet,notices} = form;
  const copy = {...hero,...ai};
  const filled = [];
  function set(el,value,force = false) {
    if (!el || !force && (!value || !replace && el.value.trim()) || el.value===value) return;
    if (el.tagName==='SELECT' && ![...el.options].some(o=>o.value===value)) {
      throw Error('已导入的文件未出现在列表，请刷新产品后核对。');
    }
    el.value = value;
    editedFields.add(el);
    filled.push(el);
  }
  for (const [key,value] of Object.entries({MetaBrand:meta.brand,MetaModel:meta.model,MetaTitle:meta.title,
    HeroTag:copy.tag,HeroModel:hero.model,HeroTitle:copy.title,HeroDesc:copy.description,
    HeroImage:hero.image,Notices:notices.join('\n')})) set($('ed'+key),value);
  for (const [i,badge] of hero.badges.entries()) {
    const label = document.querySelector(`[data-badge-lbl="${i}"]`);
    const value = document.querySelector(`[data-badge-val="${i}"]`);
    if (!replace && (label.value || value.value)) continue;
    set(label,badge.label);
    set(value,badge.value);
  }
  if (specSheet && (replace || !$('edSpecSheetFile').value)) {
    set($('edSpecSheetFile'),specSheet.file);
    set($('edSpecSheetSheet'),'',true);
    syncSheetDatalist(specSheet.file,'edSpecSheetSheetList');
  }
  markDraft();
  invalidateQuality();
  return filled.length;
}

const sheetFill = initSheetFill({
  api,readFileAsBase64,escapeText,showToast,
  async context() {
    if (productSaving || appState.exporting) throw Error('请先等待当前操作完成。');
    if (getProductSource() && (!appState.productData || editorSource!==productQueryString())) await loadProductEditorData();
    if (editedFields.has($('edRawYaml'))) throw Error('请先保存或放弃 YAML 编辑，再智能填入。');
    const data = appState.productData;
    return {target:productPayloadBase(),source:productQueryString(),workflowId:appState.activeRenderWorkflow,
      name:appState.externalSkuDir.split(/[\\/]/).pop() || appState.selectedSku,
      model:data?.spec?.meta?.model == null ? '' : String(data.spec.meta.model),
      editable:Boolean(data && !data.isDemo),expectedDir:data?.skuDir,revision:data?.revision,
      aiReady:Boolean(appState.serverState?.config?.ai?.text?.keyConfigured)};
  },
  async apply(body,ctx,ai,replace,dialog) {
    if ((body.newName || body.images.length || body.specs) && !getEffectiveOutRoot()) {
      dialog.close();
      try { await pickTempOutput(); } finally { dialog.showModal(); }
      if (!getEffectiveOutRoot()) return;
    }
    if (productSaving || appState.exporting || ctx.source!==productQueryString() ||
        ctx.workflowId!==appState.activeRenderWorkflow || ctx.revision!==appState.productData?.revision) {
      throw Error('当前产品或页面已切换，请重新核对后导入。');
    }
    if (body.newName && !canReplaceProduct()) return;
    if (!body.newName && replace && editedFields.size && !window.confirm('填入将替换对应的手动修改。确认继续？')) return;
    const target = body.newName ? {template:appState.renderState['pdp-generator'].template} :
      {...ctx.target,expectedDir:ctx.expectedDir,revision:ctx.revision};
    productSaving=true;
    try {
      const result=await api('/api/pdp/sheet/apply',{method:'POST',body:JSON.stringify({...body,...target,outRoot:getEffectiveOutRoot()})});
      if (result.created) {
        resetProductDraft();
        appState.selectedSku=result.created;
        appState.externalSkuDir='';
        await loadState(true);
      }
      await switchSubtab('editor');
      if (appState.productData?.skuDir!==result.dir || appState.productData.isDemo ||
          !result.created && appState.productData.revision!==ctx.revision) {
        throw Error('素材已导入，产品内容已变更。请重新加载产品再填入文案。');
      }
      const count=fillSheetDraft(result.form,ai,replace);
      return count ? `已填入 ${count} 项，请核对后点「保存并刷新预览」。` :
        '已核对素材，已有字段保持原样。要更新文案可勾选替换。';
    } finally { productSaving=false; }
  },
});

const assistant = initAssistant({
  api, context: assistantContext, run: runAssistantAction, apply: applyAssistantPreference,
  escapeText, showToast, resize: () => requestAnimationFrame(applyPreviewZoom),
});

bindEvents();
window.workbenchCanClose = canCloseDesktop;
requestUpdate();
loadState().then(() => { window.workbenchReady = true; }).catch((err) => showToast(`初始化失败: ${err.message}`, 'err'));
