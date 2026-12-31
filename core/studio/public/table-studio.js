import { importLargeTable } from './table-import.js';
import { reuseNote } from './ai-reuse.js';
import { heightControls, initRowHeights, rowTools, resizeHandle } from './table-row-height.js';
import { editControls, initTableEditor } from './table-editor.js';

const formats = { xlsx: 'Excel', csv: 'CSV', pdf: 'PDF', png: 'PNG' };
const permissions = { public: '公开', internal: '内部', secret: '敏感', unknown: '待确认' };
const sourceTypes = { file: '本机文件', demo: '虚构演示', text: '粘贴数据', knowledge: '知识库', catalog: '产品资料中心' };
const perPage = 80;
const collator = new Intl.Collator('zh-CN', { numeric: true });
const list = (items, fn) => items.map(fn).join('');
const unique = items => [...new Set(items)];

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, base64: reader.result.split(',')[1] });
    reader.onerror = () => reject(new Error('读取文件失败，请检查文件权限后重试。'));
    reader.readAsDataURL(file);
  });
}

export function initTableStudio({ root, api, showToast, escapeText: h, openFolderPicker, getConfig, switchMainView, seeCatalog, pickDefaultOutput }) {
  const $ = id => root.querySelector('#' + id);
  const all = selector => [...root.querySelectorAll(selector)];
  const post = (action, body) => api('/api/table/' + action, { method: 'POST', body: JSON.stringify(body) });
  const active = () => sourceDir || getConfig()?.paths?.outputRoot || '';
  const label = id => colMap.get(id)?.name || id;
  const val = id => $(id).value.trim();
  const note = text => `<p class="ts-note">${h(text)}</p>`;
  const flag = text => `<span class="ts-flag">${h(text)}</span>`;
  const warn = messages => messages?.length ? `<ul class="ts-alert">${list(messages, text => `<li>${h(text)}</li>`)}</ul>` : '';
  const enabled = ok => ok ? '' : 'disabled';
  const checked = ok => ok ? 'checked' : '';
  let table, rowMap, colMap, levels, titleColumn, access, schema;
  let selection, columns, groups, matching, branches, visibleColumns, preview, lookup;
  let busy = false, dirty = false, fillMerged = true, treePage = 0, previewPage = 0;
  let history = [], collapsed, colView, sourceDir = '', lastTitle = '';
  const undo = [], redo = [];
  let outsideRows, outsideColumns;
  root.innerHTML = `
    <header class="ts-line ts-header">
      <div><h2>智能选表中心</h2><p id="tableCaption">选择产品和参数，生成适合不同读者的表格。</p></div>
      <div class="ts-actions">
        <button class="btn btn--primary btn--sm" id="tableSaveCenter" hidden>存入资料中心</button>
        <button class="btn btn--outline btn--sm" id="tableCenter">产品资料中心</button>
        <button class="btn btn--outline btn--sm" id="tableReplace" hidden>更换数据</button>
        <button class="btn btn--outline btn--sm" id="tableHistory">导出历史</button>
      </div>
    </header>
    <div class="ts-alert" id="tableStatus" role="status" hidden></div>
    <section class="card ts-import" id="tableSources">
      <div class="ts-drop" id="tableDrop">
        <svg viewBox="0 0 78 62" width="78" height="62" aria-hidden="true" fill="none">
          <rect x="19" y="7" width="50" height="43" rx="7" fill="#c7dafe" transform="rotate(9 44 29)"/>
          <rect x="9" y="11" width="54" height="43" rx="6" fill="white" stroke="#5785e5" stroke-width="2"/>
          <path d="M10 23h52M10 33h52M10 43h52M29 23v30m17-30v30" stroke="#96b2ed" stroke-width="1.5"/>
          <rect x="10" y="12" width="52" height="11" rx="4" fill="#3261c7"/>
          <circle cx="62" cy="46" r="13" fill="#15876e"/><path d="m56 46 4 4 8-9" stroke="white" stroke-width="2.5" stroke-linecap="round"/>
        </svg>
        <h3>把表格拖到这里</h3>
        <p>报价表自动按系列、产品、字段分级<br />支持 XLSX、XLSM 大表，按需读取图片<br />每批最多 8 个文件，合计 1 GiB<br />其中 XLS、CSV 和 TSV 合计不超过 24 MiB</p>
        <input id="tableFile" type="file" accept=".xlsx,.xlsm,.xls,.csv,.tsv" multiple hidden />
        <button class="btn btn--primary" id="tableBrowse">选择本机表格</button>
      </div>
      <div class="ts-intro">
        <button id="tablePaste"><strong>粘贴表格</strong><span>从 Excel、WPS 或其他表格复制，保留表头。</span></button>
        <button id="tableKnowledge"><strong>从知识库选取</strong><span>只读取人工确认且可公开的产品参数。</span></button>
        <button id="tableDemo"><strong>试用演示数据</strong><span>用虚构产品体验分类、勾选和对比。</span></button>
      </div>
      <p class="ts-note">文件仅在本机解析。AI 功能按次授权，原始表格不会被改写。</p>
    </section>

    <div id="tableDesk" hidden>
      <div class="ts-line ts-tools">
        <div class="ts-actions">
          <button class="btn btn--outline btn--sm" id="tableSheets">工作表与表头</button>
          <button class="btn btn--outline btn--sm" id="tableLevels">按列分级</button>
          <button class="btn btn--outline btn--sm" id="tableAI">AI 分级与选表</button>
          <button class="btn btn--outline btn--sm" id="tablePresets">用途预设</button>
          <div class="ts-actions ts-changes">
            <button class="link-btn" id="tableUndo" title="撤销上一次编辑、勾选或排序" disabled>撤销</button>
            <button class="link-btn" id="tableRedo" title="重做上一次编辑、勾选或排序" disabled>重做</button>
          </div>
        </div>
        <div class="ts-actions">
          <button id="tableWarnings" class="link-btn" hidden></button>
          <button class="link-btn" id="tableAccess">列权限</button>
          <select class="input" id="tableAudience" aria-label="表格用途">
            <option value="internal">内部使用</option>
            <option value="external">对外提供</option>
          </select>
        </div>
      </div>
      <nav class="ts-jump" aria-label="定位选表步骤">
        <button class="link-btn" data-ts-jump="tsProducts">选产品</button>
        <button class="link-btn" data-ts-jump="tsColumnsPanel">选参数</button>
        <button class="link-btn" data-ts-jump="tsPreviewPanel">预览与导出</button>
      </nav>
      <div class="ts-layout">
        <section class="card ts-panel" id="tsProducts" aria-label="选择产品">
          <div class="ts-line"><h3>选择产品</h3><button class="link-btn" id="tableBatch">按清单勾选</button></div>
          <input class="input" type="search" id="tableSearch" aria-label="搜索产品" placeholder="搜索产品、分类或已选参数" />
          <div class="ts-line">
            <select class="input" id="tableScope" aria-label="批量勾选范围">
              <option value="matches">搜索结果</option><option value="all">全部产品</option>
            </select>
            <div class="ts-actions">
              <button class="link-btn" id="tableSelectAll" data-ts-bulk="all">全选</button>
              <button class="link-btn" data-ts-bulk="invert">反选</button>
              <button class="link-btn" data-ts-bulk="none">清空</button>
            </div>
          </div>
          <div class="ts-line" id="tableMatches" aria-live="polite"></div>
          <div class="ts-scroll" id="tableTree"></div>
          <div id="tableTreePage"></div>
        </section>

        <section class="card ts-panel" id="tsColumnsPanel" aria-label="选择参数">
          <div class="ts-line"><h3>选择参数</h3><span id="tableColCount"></span></div>
          <div class="ts-switch">
            <button data-ts-cols="group" aria-pressed="true">分组勾选</button>
            <button data-ts-cols="order" aria-pressed="false">导出顺序</button>
          </div>
          <div class="ts-line">
            <input class="input" type="search" id="tableColSearch" aria-label="搜索参数" placeholder="搜索参数" />
            <button class="link-btn" id="tableAllColumns">全选</button>
            <button class="link-btn" id="tableClearColumns">清空</button>
          </div>
          <div class="ts-scroll" id="tableColumns"></div>
          <p class="ts-note" id="tableAccessNote"></p>
        </section>

        <section class="card ts-panel ts-preview" id="tsPreviewPanel" aria-label="实时成表预览">
          <div class="ts-line"><h3>成表预览</h3>
            <div class="ts-switch">
              <button id="tableNormal" data-ts-view="table" aria-pressed="true">常规表</button>
              <button id="tableCompare" data-ts-view="compare" aria-pressed="false">产品对比</button>
            </div>
          </div>
          <div class="ts-actions ts-filters">
            <label><input type="checkbox" id="tableShowLevels" />带分类</label>
            <label><input type="checkbox" id="tableSort" />按分类排序</label>
            <label><input type="checkbox" id="tableDifferences" />只看差异</label>
            <label><input type="checkbox" id="tableHideEmpty" />隐藏空列</label>
          </div>
          <div class="ts-line ts-scope" id="tableScopeSummary" aria-live="polite">
            <div><span id="tableRowCount"></span><span id="tableReviewHint"></span></div>
            <button class="link-btn" id="tableReview">核对已选</button>
          </div>
          <div class="ts-line ts-preview-tools"><span class="ts-note" id="tableDimensions" aria-live="polite"></span>
            ${heightControls()}
            <button class="link-btn" id="tableExpand" disabled>放大预览</button></div>
          <div class="ts-scroll ts-grid" id="tablePreview"></div>
          <div id="tablePreviewPage"></div>
          <div class="ts-line ts-bottom">
            <button class="btn btn--outline btn--sm" id="tableCopy" disabled>复制表格</button>
            ${editControls()}
            <button class="btn btn--primary" id="tableExport" disabled>导出表格</button>
          </div>
          <p class="ts-note" id="tableGate"></p>
        </section>
      </div>
    </div>
    <dialog class="ts-dialog" id="tableDialog" aria-labelledby="tsDialogTitle">
      <div class="ts-line ts-titlebar"><h3 id="tsDialogTitle"></h3>
        <button class="icon-close" data-ts-close aria-label="关闭">×</button></div>
      <div class="ts-alert" id="tsDialogStatus" role="status" hidden></div>
      <div class="ts-modal-body" id="tsDialogBody"></div>
    </dialog>`;

  const heights = initRowHeights(root);
  const edits = initTableEditor(root, {
    getRow: id => rowMap.get(id), getColumn: id => colMap.get(id),
    getTitle: row => preview.displayed.includes(titleColumn) ? edits.value(row, titleColumn).trim().slice(0, 48) : '',
    commit(patch) {
      recordChange({cells:edits.apply(patch)});
      renderPreview(true);
    },
  });
  const modal = $('tableDialog');
  const modalBody = $('tsDialogBody');
  for (const button of all('[data-ts-jump]')) {
    button.onclick = () => $(button.dataset.tsJump).scrollIntoView({ block: 'start' });
  }
  function status(message = '', tone = 'err') {
    const box = modal.open ? $('tsDialogStatus') : $('tableStatus');
    box.textContent = message;
    box.dataset.tone = tone;
    box.hidden = !message;
  }

  function open(title, html, wide = false) {
    $('tableStatus').hidden = true;
    $('tsDialogTitle').textContent = title;
    modalBody.innerHTML = html;
    modal.classList.toggle('ts-wide', wide);
    modalBody.scrollTop = 0;
    $('tsDialogStatus').hidden = true;
    if (!modal.open) modal.showModal();
  }

  function close() {
    const expanded = !!$('tsWideGrid');
    if (modal.open) modal.close();
    modalBody.replaceChildren();
    if (expanded) paintGrid();
  }
  modal.oncancel = event => {
    event.preventDefault();
    if (!busy) close();
  };

  async function run(task, message = '正在处理…') {
    if (busy) return;
    busy = true;
    root.inert = modal.inert = true;
    root.setAttribute('aria-busy', 'true');
    status(message, 'busy');
    try {
      await task();
      for (const box of [$('tsDialogStatus'), $('tableStatus')]) if (box.dataset.tone === 'busy') box.hidden = true;
    } catch (err) {
      status(err.message);
      if (!modal.open) showToast(err.message, 'err');
    } finally {
      root.inert = modal.inert = false;
      root.removeAttribute('aria-busy');
      busy = false;
    }
  }

  function canLeave(action = '离开') {
    if (busy) {
      showToast('请等待选表操作完成。', 'err');
      return false;
    }
    return !(dirty || edits.pending) || window.confirm(action + '会丢失当前未导出的选表结果，继续吗？');
  }
  window.addEventListener('beforeunload', event => {
    if (busy || dirty || edits.pending) {
      event.preventDefault();
      event.returnValue = true;
    }
  });

  async function load(body, action = 'load') {
    if (!canLeave('重新载入数据')) return;
    await run(async () => {
      const input = typeof body === 'function' ? await body() : body;
      const replace = table?.token;
      const data = input.largeFiles
        ? await importLargeTable({root,files:input.largeFiles,api,post,replace})
        : await post(action,action === 'load' || action === 'catalog-open' ? {...input,replace} : input);
      if (data.chooseSheet) {
        const { name, message, sheets, index } = data.chooseSheet;
        open('改选工作表', note(name + ' · ' + message) +
          '<select class="input" aria-label="可见工作表" id="tsRetrySheet">' +
          list(sheets, s => '<option>' + h(s) + '</option>') + '</select>' +
          '<div class="ts-end"><button class="btn btn--primary" id="tsRetry">读取所选工作表</button></div>');
        $('tsRetrySheet').selectedIndex = sheets.findIndex(s => s !== (input.files[index].sheet || sheets[0]));
        $('tsRetry').onclick = () => {
          input.files[index].sheet = $('tsRetrySheet').value;
          load(input);
        };
        return;
      }
      close();
      table = data;
      heights.reset();
      edits.reset();
      history = table.history;
      rowMap = new Map(data.rows.map(row => [row.id, row]));
      colMap = new Map(data.columns.map(col => [col.id, col]));
      fillMerged = input.fillMerged !== false;
      access = Object.fromEntries(data.columns.map(col => [col.id, col.access]));
      levels = [...data.levels];
      titleColumn = data.titleColumn;
      schema = data.schema || null;
      lastTitle = '';
      if (action !== 'reparse') sourceDir = '';
      selection = new Set();
      columns = data.columns.filter(c => !c.sensitive && !['internal', 'secret'].includes(c.access)).map(c => c.id);
      dirty = false;
      treePage = 0;
      colView = 'group';
      $('tableSources').hidden = true;
      $('tableReplace').hidden = false;
      $('tableReplace').textContent = '更换数据';
      $('tableDesk').hidden = false;
      $('tableSheets').hidden = ['knowledge','catalog'].includes(data.kind);
      $('tableSaveCenter').hidden = !['file','text','demo'].includes(data.kind);
      $('tableWarnings').hidden = !data.warnings.length;
      $('tableWarnings').textContent = `${data.warnings.length} 条提示`;
      $('tableAudience').value = 'internal';
      $('tableSearch').value = $('tableColSearch').value = '';
      $('tableScope').value = 'matches';
      for (const input of all('.ts-filters input')) input.checked = false;
      $('tableCompare').setAttribute('aria-pressed', 'false');
      $('tableNormal').setAttribute('aria-pressed', 'true');
      updateAll();
      root.scrollTop = 0;
    }, '正在本机解析表格…');
  }

  function importFiles(files) {
    if (!files.length) return;
    const total = files.reduce((n, f) => n + f.size, 0);
    if (files.length > 8 || total > 1024 ** 3) {
      return showToast('请选择不超过 8 个文件，合计不超过 1 GiB。', 'err');
    }
    if (files.some(f => !/\.(xlsx?|xlsm|csv|tsv)$/i.test(f.name))) return showToast('仅支持 XLSX、XLSM、XLS、CSV 和 TSV。', 'err');
    if (files.reduce((n,f)=>n+(/\.(xlsx|xlsm)$/i.test(f.name)?0:f.size),0)>24*1024**2) {
      return showToast('旧版 XLS、CSV 和 TSV 合计最多 24 MiB。大表请另存为 XLSX。','err');
    }
    if (total > 24*1024**2) return load({largeFiles:files});
    load(async () => ({ files: await Promise.all(files.map(readFile)), allowChoice: true }));
  }

  $('tableCenter').onclick = () => seeCatalog(table?.catalogId);
  $('tableSaveCenter').onclick = async () => {
    if (busy || !table || $('tableSaveCenter').hidden) return;
    if (!getConfig()?.outputId && !await pickDefaultOutput()) return;
    const outputId = getConfig()?.outputId;
    if (!outputId) return;
    open('存入产品资料中心', '<label>资料表名称<input class="input" id="tsCenterName" maxlength="60"></label>' +
      note('将当前工作表的全部 ' + table.rows.length + ' 行、同行原图和当前分级保存在本机。只勾选部分行不会缩小保存范围。') +
      (edits.size ? note('成表预览中的 ' + edits.size + ' 格手动修改仅随本次成表导出，不写入资料中心。') : '') +
      note('资料按默认输出目录分开。内部及敏感列仅供选表，公开权限需另行确认。原表更新后请重新导入。') +
      '<div class="ts-end"><button type="button" class="btn btn--primary" id="tsCenterConfirm">确认存入</button></div>');
    $('tsCenterName').value = table.name.slice(0,60);
    $('tsCenterConfirm').onclick = () => {
      const name = val('tsCenterName');
      if (!name) return status('请填写资料表名称。');
      run(async () => {
        const body = { outputId, name, token: table.token, levels, titleColumn, access, schemaId: schema?.schemaId, confirmed: true };
        const cancel = new AbortController();
        const progress = document.createElement('dialog');
        progress.className = 'ts-dialog ts-transfer';
        progress.innerHTML = '<h3>正在保存资料和原图</h3><progress aria-label="保存产品资料"></progress><button type="button" class="btn btn--outline">取消保存</button>';
        progress.querySelector('button').onclick = () => cancel.abort();
        progress.oncancel = event => { event.preventDefault(); cancel.abort(); };
        document.body.append(progress);
        progress.showModal();
        let result;
        try {
          result = await api('/api/table/catalog-save', {method:'POST', body:JSON.stringify(body), signal:cancel.signal});
        } catch (err) {
          if (cancel.signal.aborted) throw new Error('已取消保存，请在资料中心核对最新列表。');
          throw err;
        } finally { progress.remove(); }
        close();
        table.catalogId = result.catalog.id;
        showToast('已存入资料中心，保留当前选表。','ok');
        seeCatalog(result.catalog.id);
      }, '正在保存产品资料…');
    };
  };
  function openCatalog(ref) {
    if (busy || modal.open) return showToast('请先完成当前选表操作。','err');
    switchMainView('table');
    if (!ref) {
      $('tableSources').hidden = false;
      $('tableReplace').textContent = '收起导入';
      root.scrollTop = 0;
      $('tableBrowse').focus();
      return;
    }
    return load(ref, 'catalog-open');
  }
  $('tableBrowse').onclick = () => $('tableFile').click();
  $('tableFile').onchange = event => {
    importFiles([...event.target.files]);
    event.target.value = '';
  };
  const drop = $('tableDrop');
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('is-over'); };
  drop.ondragleave = () => drop.classList.remove('is-over');
  drop.ondrop = e => {
    e.preventDefault();
    drop.classList.remove('is-over');
    importFiles([...e.dataTransfer.files]);
  };
  $('tableDemo').onclick = () => load({ demo: true });
  $('tableKnowledge').onclick = () => load({ knowledge: true });
  function openKnowledge() {
    if (busy || modal.open) return false;
    switchMainView('table');
    $('tableSources').hidden = false;
    $('tableReplace').textContent = '收起导入';
    root.scrollTop = 0;
    $('tableKnowledge').focus({ preventScroll: true });
    return true;
  }
  $('tableReplace').onclick = () => {
    $('tableSources').hidden = !$('tableSources').hidden;
    $('tableReplace').textContent = $('tableSources').hidden ? '更换数据' : '收起导入';
  };
  $('tablePaste').onclick = () => {
    open('粘贴表格', `<p>从表格中复制带标题行的区域，按 Ctrl+V 粘贴到下方。</p>
      <textarea class="input" rows="10" id="tableText" aria-label="粘贴制表符分隔的内容" placeholder="每列用制表符分隔，每行一条产品记录"></textarea>
      <div class="ts-end"><button class="btn btn--primary" id="tablePasteLoad">读取表格</button></div>`);
    $('tableText').focus();
    $('tablePasteLoad').onclick = () => load({ text: $('tableText').value });
  };

  $('tableSheets').onclick = () => {
    const modes = [['auto','自动识别'], ['series','按工作表分系列'], ['plain','普通表格（保留原始行）']];
    const mode = table.seriesMode ? `<div class="ts-line">
      <label>读取方式 <select class="input" id="tsSheetMode">${list(modes, ([id, name]) =>
        `<option value="${id}" ${id === table.seriesMode ? 'selected' : ''}>${name}</option>`)}</select></label>
      <button class="link-btn" id="tsDetectSeries">重新识别整本表</button></div>
      ${note('按系列读取时，工作表名是系列，展开产品可查看同行的每项数据。与产品页一起勾选的目录会自动跳过，选“普通表格”可核对原始行。')}` : '';
    open('工作表与表头', mode + `<div class="ts-line"><h4>选择一张工作表，或勾选多张合并</h4>
        <label><input type="checkbox" id="tsSheetsAll" ${checked(table.sheetNames.length === table.sheets.length)} />全选</label></div>
      <div class="ts-scroll ts-list">${list(table.sheets, (sheet, i) => `<label class="ts-item">
        <input type="checkbox" data-ts-sheet="${i}" ${checked(table.sheetNames.includes(sheet))} />${h(sheet)}
        <small>${table.directorySheets?.includes(sheet) ? '目录页' :
          Object.hasOwn(table.headerRows, sheet) ? '表头在第 ' + h(table.headerRows[sheet]) + ' 行' : ''}</small></label>`)}</div>
      <div class="ts-line"><label>表头行号 <input class="input" type="number" min="1" placeholder="自动探测" id="tsHeaderRow" /></label>
        <label><input type="checkbox" id="tsMerged" ${checked(fillMerged)} />分级时展开合并单元格</label></div>
      ${note('行号留空可逐表识别，填入数字会统一指定起始行。重新读取后需重新选择产品和参数。')}
      <div class="ts-end"><button class="btn btn--primary" id="tsReparse">重新读取</button></div>`);
    $('tsSheetsAll').onchange = e => all('[data-ts-sheet]').forEach(el => { el.checked = e.target.checked; });
    if (table.seriesMode) $('tsDetectSeries').onclick = () =>
      load({ token:table.token, seriesMode:'auto', sheets:[], fillMerged:$('tsMerged').checked }, 'reparse');
    for (const input of all('[data-ts-sheet]')) input.onchange = () =>
      tri($('tsSheetsAll'), all('[data-ts-sheet]:checked').length, table.sheets.length);
    $('tsReparse').onclick = () => {
      const sheets = all('[data-ts-sheet]:checked').map(el => table.sheets[Number(el.dataset.tsSheet)]);
      if (!sheets.length) return status('至少选择一张工作表。');
      if (!$('tsHeaderRow').reportValidity()) return;
      load({ token: table.token, sheets, seriesMode:$('tsSheetMode')?.value,
        headerRow: Number(val('tsHeaderRow')) || undefined, fillMerged: $('tsMerged').checked }, 'reparse');
    };
  };
  $('tableWarnings').onclick = () => open('导入提示', warn(table.warnings));
  function options(id) {
    return list(table.columns, c => `<option value="${h(c.id)}" ${id === c.id ? 'selected' : ''}>${h(c.name)}</option>`);
  }
  function move(array, index, to) {
    if (to >= 0 && to < array.length) array.splice(to, 0, array.splice(index, 1)[0]);
  }
  function bySheet() {
    return table.seriesTree && !schema && levels.length === 1 && levels[0] === 'sourceSheet';
  }
  function resetTree() {
    collapsed = new Set();
    treePage = 0;
    searchable();
    if (bySheet() && !val('tableSearch') && table.sheetNames.length > 1) {
      const first = lookup[0].path[0];
      // Leave room for the other series on books with many products per page.
      const showFirst = lookup.slice(0, 9).some(item => item.path[0] !== first);
      for (const name of table.sheetNames) {
        if (!showFirst || name !== first) collapsed.add(JSON.stringify([name]));
      }
    }
    renderTree();
  }
  $('tableLevels').onclick = () => {
    const draft = [...levels];
    open('按列分级', `<label class="field">最里层用哪一列显示产品名称？
        <select class="input" id="tsTitleColumn">${options(titleColumn)}</select></label>
      <div class="ts-line"><h4>分类顺序</h4><button class="link-btn" id="tsAddLevel">＋ 新增一级</button></div>
      <div id="tsLevelList"></div>
      ${note('从上到下逐级分组。移除全部层级可直接按产品名称勾选。' + (schema ? '应用后会退出当前 AI 分级。' : ''))}
      <div class="ts-end"><button class="btn btn--primary" id="tsApplyLevels">应用分级</button></div>`);
    function render() {
      $('tsLevelList').innerHTML = list(draft, (id, i) => `<div class="ts-level">
        <span>第 ${i + 1} 级</span>
        <select class="input" aria-label="第 ${i + 1} 级" data-ts-level="${i}">${options(id)}</select>
        <button class="btn btn--ghost btn--xs" aria-label="层级上移" data-ts-shift="-1" ${enabled(i)}>↑</button>
        <button class="btn btn--ghost btn--xs" aria-label="层级下移" data-ts-shift="1" ${enabled(i + 1 < draft.length)}>↓</button>
        <button class="link-btn" data-ts-shift="0">移除</button></div>`) || note('当前未分级。');
      $('tsAddLevel').disabled = draft.length >= Math.min(table.columns.length, 6);
    }
    $('tsLevelList').onchange = ({ target }) => { draft[Number(target.dataset.tsLevel)] = target.value; };
    $('tsLevelList').onclick = ({ target }) => {
      if (!target.matches('[data-ts-shift]')) return;
      const index = Number(target.parentNode.querySelector('select').dataset.tsLevel);
      const shift = Number(target.dataset.tsShift);
      if (shift) move(draft, index, index + shift);
      else draft.splice(index, 1);
      render();
    };
    $('tsAddLevel').onclick = () => {
      draft.push(table.columns.find(c => !draft.includes(c.id)).id);
      render();
    };
    $('tsApplyLevels').onclick = () => {
      if (unique(draft).length !== draft.length) return status('请为每一级选择不同的列。');
      levels = draft;
      titleColumn = $('tsTitleColumn').value;
      schema = null;
      dirty = true;
      close();
      updateAll();
    };
    render();
  };

  const comparing = () => $('tableCompare').getAttribute('aria-pressed') === 'true';
  const external = () => $('tableAudience').value === 'external';
  const allowed = id => colMap.has(id) && (!external() || access[id] === 'public');
  const groupSources = () => schema?.sources || levels;
  const canGroup = () => !!(schema || levels.length) && groupSources().every(allowed);
  const titleOf = row => row.cells[titleColumn]?.trim() || '第 ' + row.rowNumber + ' 行';
  const hasImage = (row, id) => row.images?.includes(id);
  const pathOf = row => {
    if (schema) return schema.rowPaths[row.id]?.length ? schema.rowPaths[row.id] : ['未分类'];
    if (bySheet()) return [row.sheet];
    return levels.map(id => (row.groupCells?.[id] ?? row.cells[id])?.trim() || '未分类');
  };
  function searchable() {
    const identity = table.columns.filter(c => c.id !== titleColumn && !c.sensitive &&
      (c.group === '基础信息' || /^(sku|item|model|product|name|product name|品名|编号|编码)$/i.test(c.name)));
    const names = new Map();
    lookup = table.rows.map(row => {
      const path = pathOf(row);
      const title = row.cells[titleColumn]?.trim();
      names.set(title, (names.get(title) || 0) + 1);
      const titleKey = table.seriesTree && title ? title.replace(/\s*\r?\n\s*/g, '') : '';
      return { row, path, key: [...path, titleOf(row), titleKey, ...identity.map(c => row.cells[c.id])].join(' ').toLowerCase() };
    });
    for (const { row } of lookup) {
      const title = row.cells[titleColumn]?.trim();
      row.issues = !title ? ['标题为空'] : names.get(title) > 1 ? ['标题重复，请核对来源'] : [];
    }
  }
  function tri(box, n, total) {
    box.indeterminate = !!n && n < total;
    box.checked = !!total && n === total;
    box.disabled = !total;
  }
  function pager(id, total, page, action) {
    $(id).innerHTML = total <= perPage ? '' : `<div class="ts-line ts-page">
      <button class="link-btn" ${enabled(page > 0)} data-ts-page="${page - 1}">上一页</button>
      <small>${page + 1} / ${Math.ceil(total / perPage)}</small>
      <button class="link-btn" ${enabled((page + 1) * perPage < total)} data-ts-page="${page + 1}">下一页</button>
    </div>`;
    $(id).onclick = ({ target }) => { if (target.hasAttribute('data-ts-page')) action(Number(target.dataset.tsPage)); };
  }
  // Selection history keeps IDs, edit history keeps inverse patches. Replacing
  // data, changing permissions or applying another schema clears both stacks.
  function selectionState() { return { rows: [...selection], cols: [...columns] }; }
  function updateChanges() {
    $('tableUndo').disabled = !undo.length;
    $('tableRedo').disabled = !redo.length;
    if ($('tsWideUndo')) {
      $('tsWideUndo').disabled = !undo.at(-1)?.cells;
      $('tsWideRedo').disabled = !redo.at(-1)?.cells;
    }
  }
  function remember(previous) {
    if (previous.rows.length === selection.size && previous.rows.every(id => selection.has(id)) &&
        previous.cols.length === columns.length && previous.cols.every((id, i) => id === columns[i])) return;
    recordChange(previous);
  }
  function recordChange(previous) {
    undo.push(previous);
    if (undo.length > 20) undo.shift();
    redo.length = 0;
    dirty = true;
    updateChanges();
  }
  function replay(from, to) {
    if (!from.length) return;
    const prior = from.pop();
    if (prior.cells) {
      to.push({cells:edits.apply(prior.cells)});
      dirty = true;
      updateChanges();
      renderPreview(true);
      return;
    }
    to.push(selectionState());
    selection = new Set(prior.rows);
    columns = prior.cols.filter(allowed);
    dirty = true;
    updateChanges();
    renderTree();
    renderColumns();
    renderPreview();
  }
  $('tableUndo').onclick = () => replay(undo, redo);
  $('tableRedo').onclick = () => replay(redo, undo);
  function mutateRows(ids, action) {
    const previous = selectionState();
    for (const id of ids) {
      if (action === 'none' || (action === 'invert' && selection.has(id))) selection.delete(id);
      else selection.add(id);
    }
    remember(previous);
    renderTree();
    renderPreview();
  }

  $('tableBatch').onclick = () => {
    open('按清单勾选产品', `<label class="field">用于匹配的列
      <select class="input" id="tsLookupColumn">${options(titleColumn)}</select></label>
      <label class="field">粘贴型号或编号，每行一个
        <textarea class="input" rows="5" id="tsLookupText" placeholder="从询价清单复制一列，最多 1000 项"></textarea></label>
      ${note('在整张表中匹配，忽略首尾空格和英文大小写。只追加唯一匹配的产品，保留已有勾选和表格顺序。')}
      <div id="tsLookupResult" aria-live="polite"></div>
      <div class="ts-end"><button class="btn btn--outline btn--sm" data-ts-close>取消</button>
        <button class="btn btn--primary btn--sm" id="tsLookupApply" disabled>加入已选</button></div>`);
    let index, additions = [];
    const key = value => value.trim().toLowerCase();
    function match() {
      const result = $('tsLookupResult');
      const apply = $('tsLookupApply');
      apply.disabled = true;
      apply.textContent = '加入已选';
      additions = [];
      const raw = val('tsLookupText');
      if (raw.length > 64000) {
        result.innerHTML = warn(['清单超过 64000 字符，请分批粘贴。']);
        return;
      }
      const items = raw.split(/[\t\r\n]+/).map(s => s.trim()).filter(Boolean);
      if (!items.length) return result.replaceChildren();
      if (items.length > 1000) {
        result.innerHTML = warn(['清单超过 1000 项，请分批粘贴。']);
        return;
      }
      const seen = new Set(), missing = [], ambiguous = [], matched = [];
      let already = 0;
      for (const item of items) {
        const id = key(item);
        if (seen.has(id)) continue;
        seen.add(id);
        const row = index.get(id);
        if (row === undefined) missing.push(item);
        else if (!row) ambiguous.push(item);
        else if (selection.has(row.id)) already++;
        else {
          additions.push(row.id);
          matched.push(`<div class="ts-item"><span>${h(item === titleOf(row) ? item : item + ' → ' + titleOf(row))}</span>
            <small>${h(row.sheet)} · 第 ${row.rowNumber} 行</small></div>`);
        }
      }
      const warnings = [];
      if (ambiguous.length) warnings.push('匹配多行，需手动勾选（' + ambiguous.length + '）' + ambiguous.join('、'));
      if (missing.length) warnings.push('未找到（' + missing.length + '）' + missing.join('、'));
      result.innerHTML = note(`清单 ${items.length} 项 · 已选 ${already} · 清单重复 ${items.length - seen.size} · 新增 ${additions.length}`) +
        warn(warnings) + (matched.length ? '<div class="ts-list">' + matched.join('') + '</div>' : '');
      apply.textContent = `加入 ${additions.length} 款产品`;
      apply.disabled = !additions.length;
    }
    function refresh() {
      index = new Map();
      const id = val('tsLookupColumn');
      for (const row of table.rows) {
        const name = key(row.cells[id] || '');
        if (name) index.set(name, index.has(name) ? null : row);
      }
      match();
    }
    $('tsLookupColumn').onchange = refresh;
    $('tsLookupText').oninput = match;
    $('tsLookupApply').onclick = () => {
      if (!additions.length) return;
      close();
      mutateRows(additions, 'all');
      showToast('已新增 ' + additions.length + ' 款产品。', 'ok');
    };
    refresh();
    $('tsLookupText').focus();
  };

  // In a workbook the union of headers can contain fields that belong to other sheets.
  function sourceColumns(row) {
    if (!table.seriesTree) return table.columns;
    const ids = table.sheetColumns?.[row.sheet];
    return Array.isArray(ids) ? ids.map(id => colMap.get(id)).filter(Boolean)
      : table.columns.filter(c => c.id !== 'sourceSheet');
  }
  function productTitle(row) {
    if (!table.seriesTree || titleColumn !== table.titleColumn) return titleOf(row);
    const fields = sourceColumns(row);
    function part(pattern) {
      const col = fields.find(c => !c.sensitive && row.cells[c.id]?.trim() &&
        pattern.test(columnKey(c.name).replace(/\s+/g, '').replace(/(?:\(\d+\)|:|\*)$/, '')));
      return col ? row.cells[col.id].trim() : '';
    }
    const model = part(/^(?:(?:产品|商品|设备|规格及?)?型号|型号规格|sku|model)$/).replace(/\s*\r?\n\s*/g, '');
    const name = part(/^(?:(?:产品|商品|设备)?名称|品名|产品名|商品名|productname|name)$/).replace(/\s+/g, ' ');
    return unique([model, name].filter(Boolean)).join(' · ') || titleOf(row);
  }
  function rowFields(row) {
    return `<small>${h(row.sheet)} · 第 ${h(row.rowNumber)} 行 · 本机查看</small>
      <dl>${list(sourceColumns(row), c => `<div data-ts-field="${h(c.id)}">
        <dt>${h(c.name)}<small data-ts-permission="${h(access[c.id])}">${permissions[access[c.id]]}</small></dt>
        <dd>${allowed(c.id) ? cell(row, c.id) || '—' : '未公开，已隐藏'}</dd></div>`)}</dl>
      <small>导出字段在「选择参数」中统一勾选。</small>`;
  }
  const expandedRows = new Set();
  let expandedToken, foldsBeforeSearch;

  // Compute group membership across the whole search result. Limit DOM nodes to one page.
  function renderTree() {
    if (expandedToken !== table.token) {
      expandedRows.clear();
      foldsBeforeSearch = undefined;
      expandedToken = table.token;
    }
    if (!bySheet()) foldsBeforeSearch = undefined;
    const query = val('tableSearch').toLowerCase();
    let rows = lookup;
    if (query) {
      const resolve = memoryColumns();
      const extra = columns.filter(id => resolve(label(id)).id === id);
      rows = lookup.filter(item => item.key.includes(query) ||
        extra.some(id => String(item.row.cells[id] ?? '').toLowerCase().includes(query)));
    }
    matching = rows.map(item => item.row.id);
    const rootNode = { children: new Map(), leaves: [] };
    branches = [];
    let selectedInView = 0;
    for (const { row, path } of rows) {
      const selected = selection.has(row.id);
      if (selected) selectedInView++;
      let node = rootNode;
      for (const [i, name] of path.entries()) {
        if (!node.children.has(name)) {
          const child = {
            name, key: JSON.stringify(path.slice(0, i + 1)), children: new Map(), leaves: [],
            ids: [], count: 0, index: branches.length,
          };
          branches.push(child);
          node.children.set(name, child);
        }
        node = node.children.get(name);
        node.ids.push(row.id);
        if (selected) node.count++;
      }
      node.leaves.push(row);
    }
    // A collapsed branch occupies one slot. It must not consume pages of invisible products.
    function countVisible(node) {
      let size = node.leaves.length;
      for (const child of node.children.values()) {
        child.span = collapsed.has(child.key) ? 1 : countVisible(child);
        size += child.span;
      }
      return size;
    }
    const visible = countVisible(rootNode);
    treePage = Math.min(treePage, Math.max(0, Math.ceil(visible / perPage) - 1));
    const start = treePage * perPage;
    const end = start + perPage;
    let pos = 0;
    function walk(node, depth = 0) {
      let html = '';
      for (const child of node.children.values()) {
        const next = pos + child.span;
        if (next > start && pos < end) {
          const folded = collapsed.has(child.key);
          html += `<div class="ts-group" data-depth="${Math.min(3, depth)}">
            <button data-ts-fold="${child.index}" aria-expanded="${!folded}" aria-label="展开或收起 ${h(child.name)}">${folded ? '▸' : '▾'}</button>
            <label title="${h(child.name)} · 本组跨页勾选">
              <input type="checkbox" data-ts-branch="${child.index}" /><span>${h(child.name)}</span></label>
            <small>${child.count}/${child.ids.length}</small></div>`;
          if (!folded) html += walk(child, depth + 1);
        }
        pos = next;
      }
      for (const row of node.leaves) {
        if (pos >= start && pos < end) {
          const title = productTitle(row);
          const id = h(row.id);
          const expanded = expandedRows.has(row.id);
          html += `<div class="ts-leaf" data-depth="${Math.min(3, depth)}">
            ${table.seriesTree ? `<button data-ts-expand="${id}" aria-expanded="${expanded}" aria-controls="tsFields-${id}"
              aria-label="展开或收起 ${h(title)} 的数据">${expanded ? '▾' : '▸'}</button>` : ''}
            <label title="${h(title)} · ${h(row.sheet)} 第 ${h(row.rowNumber)} 行">
              <input type="checkbox" data-ts-row="${id}" ${checked(selection.has(row.id))} /><span>${h(title)}</span></label>
            <button class="link-btn" data-ts-detail="${id}" aria-label="查看 ${h(title)} 的详情">${row.issues?.length ? '核对' : '详情'}</button></div>`;
          if (table.seriesTree) html += `<div id="tsFields-${id}" data-ts-fields="${id}"
            ${expanded ? '' : 'hidden'}>${expanded ? rowFields(row) : ''}</div>`;
        }
        pos++;
      }
      return html;
    }
    const box = $('tableTree');
    const top = box.scrollTop;
    box.innerHTML = walk(rootNode) || note('没有匹配的产品，请换个搜索词。');
    box.scrollTop = top;
    for (const input of all('[data-ts-branch]')) {
      const branch = branches[Number(input.dataset.tsBranch)];
      tri(input, branch.count, branch.ids.length);
    }
    const hidden = selection.size - selectedInView;
    outsideRows = new Set();
    if (hidden) {
      const matches = new Set(matching);
      for (const id of selection) if (!matches.has(id)) outsideRows.add(id);
    }
    renderScope();
    $('tableMatches').innerHTML = `<small>匹配 ${matching.length} 行${hidden ? ' · 隐藏已选 ' + hidden : ''}</small>` +
      (hidden ? '<button class="link-btn" id="tsKeep">仅保留匹配</button>' :
        branches.length ? `<button class="link-btn" id="tsFoldAll">${collapsed.size ? '展开全部' : '收起全部'}</button>` : '');
    if (hidden) $('tsKeep').onclick = () => mutateRows(outsideRows, 'none');
    if ($('tsFoldAll')) $('tsFoldAll').onclick = () => {
      collapsed = collapsed.size ? new Set() : new Set([...rootNode.children.values()].map(node => node.key));
      treePage = box.scrollTop = 0;
      renderTree();
    };
    pager('tableTreePage', visible, treePage, page => {
      treePage = page;
      box.scrollTop = 0;
      renderTree();
    });
  }

  $('tableSearch').oninput = () => {
    treePage = 0;
    $('tableTree').scrollTop = 0;
    // Show matches in closed series, then restore the directory on clearing the search.
    if (bySheet() && val('tableSearch')) {
      foldsBeforeSearch ??= collapsed;
      collapsed = new Set();
    } else {
      collapsed = foldsBeforeSearch ?? new Set();
      foldsBeforeSearch = undefined;
    }
    renderTree();
  };
  for (const btn of all('[data-ts-bulk]')) btn.onclick = () =>
    mutateRows(val('tableScope') === 'all' ? rowMap.keys() : matching, btn.dataset.tsBulk);
  $('tableTree').onchange = ({ target }) => {
    const ids = target.dataset.tsRow ? [target.dataset.tsRow] : branches[target.dataset.tsBranch].ids;
    mutateRows(ids, target.checked ? 'all' : 'none');
  };
  $('tableTree').onclick = ({ target }) => {
    if (target.hasAttribute('data-ts-expand')) {
      // Opening a row should not regroup a large workbook or fetch other products' images.
      const id = target.dataset.tsExpand;
      const panel = $(target.getAttribute('aria-controls'));
      const expand = !expandedRows.has(id);
      if (expand) expandedRows.add(id);
      else expandedRows.delete(id);
      target.setAttribute('aria-expanded', expand);
      target.textContent = expand ? '▾' : '▸';
      panel.innerHTML = expand ? rowFields(rowMap.get(id)) : '';
      panel.hidden = !expand;
      return;
    }
    if (target.hasAttribute('data-ts-detail')) detail(rowMap.get(target.dataset.tsDetail));
    if (!target.hasAttribute('data-ts-fold')) return;
    const { key } = branches[target.dataset.tsFold];
    if (collapsed.has(key)) collapsed.delete(key);
    else collapsed.add(key);
    renderTree();
  };

  const lines = text => `<span class="ts-lines">${h(text)}</span>`;
  function cell(row, id, compact = false) {
    const image = hasImage(row, id) ? `<img loading="lazy" alt="${h(label(id))}" src="/api/table/image?${h(new URLSearchParams({ token: table.token, rowId: row.id, columnId: id }))}" />` : '';
    const value = compact ? edits.value(row, id) : row.cells[id];
    if (!compact) return image + h(value);
    if (!image) return lines(value);
    return value ? `<div class="ts-mixed">${image}${lines(value)}</div>` : image;
  }
  function detail(row) {
    open(productTitle(row), `${note('原始资料 · ' + row.sheet + ' 第 ' + row.rowNumber + ' 行，仅在本机查看。')}
      ${warn(row.issues)}
      <dl class="ts-fields">${list(sourceColumns(row), c => `<dt>${h(c.name)}<small>${permissions[access[c.id]]}</small></dt>
        <dd>${cell(row, c.id) || '—'}</dd>`)}</dl>`);
  }

  function renderScope() {
    if (!outsideRows || !outsideColumns) return;
    const notices = [];
    if (outsideRows.size || outsideColumns.size) notices.push(`搜索外 ${outsideRows.size} 款、${outsideColumns.size} 列`);
    let issues = 0;
    for (const id of selection) if (rowMap.get(id).issues.length) issues++;
    if (issues) notices.push(issues + ' 款名称待核对');
    $('tableRowCount').textContent = `已选 ${selection.size} 款 · ${columns.length} 列`;
    $('tableReviewHint').textContent = notices.join(' · ');
    $('tableReview').disabled = !selection.size && !columns.length;
  }

  // Work on a temporary copy so closing the review never removes products.
  $('tableReview').onclick = () => {
    const selectedRows = preview.rows.map(({ row }) => row.id);
    const params = [...columns], shown = new Set(preview.displayed);
    const omitted = { products: new Set(), fields: new Set() };
    const outside = { products: outsideRows, fields: outsideColumns };
    const review = { products: selectedRows.filter(id => rowMap.get(id).issues.length),
      fields: params.filter(id => access[id] !== 'public') };
    let tab = outsideRows.size || (!outsideColumns.size && selectedRows.length) ? 'products' : 'fields';
    open('核对已选', `<div class="ts-switch">
        <button data-ts-review="products">产品（${selectedRows.length}）</button>
        <button data-ts-review="fields">参数（${params.length}）</button>
      </div>
      <div class="ts-line ts-review-tools">
        <input class="input" type="search" id="tsReviewSearch" placeholder="在已选中搜索" aria-label="在已选中搜索" />
        <select id="tsReviewScope" class="input" aria-label="核对范围"></select>
      </div>
      <div class="ts-list" id="tsReviewList"></div><div id="tsReviewPager"></div>
      ${note('搜索不会取消勾选。去掉不需要的勾选，点「应用调整」移除，可在主界面撤销。')}
      <div class="ts-line">
        <button class="link-btn" id="tsReviewRemove">移除搜索外</button>
        <div class="ts-actions"><button class="btn btn--outline btn--sm" data-ts-close>关闭</button>
          <button class="btn btn--primary btn--sm" id="tsReviewApply" disabled>应用调整</button></div>
      </div>`);
    function counts() {
      const count = omitted.products.size + omitted.fields.size;
      $('tsReviewApply').disabled = !count;
      $('tsReviewApply').textContent = count ? `应用调整（移除 ${count} 项）` : '应用调整';
    }
    function draw(page = 0) {
      const products = tab === 'products', scope = val('tsReviewScope'), query = val('tsReviewSearch').toLowerCase();
      const candidates = scope === 'attention' ? review[tab] : products ? selectedRows : params;
      const rows = candidates.filter(id => {
        if (scope === 'outside' && !outside[tab].has(id)) return false;
        if (!query) return true;
        const row = products && rowMap.get(id);
        return (products ? [titleOf(row), row.sheet, row.rowNumber].join(' ') : label(id)).toLowerCase().includes(query);
      });
      const box = $('tsReviewList');
      box.innerHTML = list(rows.slice(page * perPage, (page + 1) * perPage), id => {
        const row = products && rowMap.get(id);
        const description = products ? [row.sheet, '第 ' + row.rowNumber + ' 行', ...row.issues]
          : [permissions[access[id]], !shown.has(id) ? '预览条件已排除' : ''];
        const fixed = !products && comparing() && id === titleColumn;
        if (fixed) description.push('对比标题');
        return `<label class="ts-item">
          <input type="checkbox" data-ts-review-id="${h(id)}" ${checked(!omitted[tab].has(id))} ${enabled(!fixed)} />
          <span>${h(products ? titleOf(row) : label(id))}<small>${h(description.filter(Boolean).join(' · '))}</small></span>
          ${outside[tab].has(id) ? flag('搜索外') : ''}
        </label>`;
      }) || note('此范围没有匹配的已选项。');
      box.scrollTop = 0;
      const removable = rows.filter(id => outside[tab].has(id) && (products || !comparing() || id !== titleColumn));
      $('tsReviewRemove').hidden = !removable.length;
      $('tsReviewRemove').textContent = `取消勾选搜索外 ${removable.length} ${products ? '款' : '列'}`;
      $('tsReviewRemove').onclick = () => {
        for (const id of removable) omitted[tab].add(id);
        draw(page);
      };
      pager('tsReviewPager', rows.length, page, draw);
      counts();
    }
    function switchTab(next) {
      tab = next;
      for (const button of all('[data-ts-review]')) button.setAttribute('aria-pressed', button.dataset.tsReview === tab);
      $('tsReviewSearch').value = '';
      $('tsReviewScope').innerHTML = `<option value="all">全部已选</option>
        <option value="outside">搜索外（${outside[tab].size}）</option>
        <option value="attention">${tab === 'products' ? '重名或空名' : '未公开'}（${review[tab].length}）</option>`;
      if (outside[tab].size) $('tsReviewScope').value = 'outside';
      draw();
    }
    for (const button of all('[data-ts-review]')) button.onclick = () => switchTab(button.dataset.tsReview);
    $('tsReviewScope').onchange = $('tsReviewSearch').oninput = () => draw();
    $('tsReviewList').onchange = ({ target }) => {
      const id = target.dataset.tsReviewId;
      if (target.checked) omitted[tab].delete(id);
      else omitted[tab].add(id);
      counts();
    };
    $('tsReviewApply').onclick = () => {
      const previous = selectionState();
      for (const id of omitted.products) selection.delete(id);
      columns = columns.filter(id => !omitted.fields.has(id));
      remember(previous);
      close();
      renderTree();
      renderColumns();
      renderPreview();
    };
    switchTab(tab);
  };

  function columnGroups() {
    const grouped = new Map();
    const seen = new Set();
    function add(name, id) {
      if (!colMap.has(id) || seen.has(id)) return;
      if (!grouped.has(name)) grouped.set(name, []);
      grouped.get(name).push(id);
      seen.add(id);
    }
    for (const group of schema?.columnGroups || []) for (const id of group.columns) add(group.name, id);
    for (const col of table.columns) add(col.group || '其他参数', col.id);
    return grouped;
  }
  function changeColumns(ids, on) {
    const remove = new Set(ids);
    const previous = selectionState();
    columns = on ? unique([...columns, ...ids.filter(allowed)]) : columns.filter(id => !remove.has(id));
    remember(previous);
    renderColumns();
    renderPreview();
  }

  function renderColumns() {
    if (val('tableSearch')) renderTree();
    const order = colView === 'order';
    outsideColumns = new Set();
    for (const el of all('[data-ts-cols]')) el.setAttribute('aria-pressed', el.dataset.tsCols === colView);
    $('tableColSearch').parentNode.hidden = order;
    $('tableColCount').textContent = `已选 ${columns.length} / ${colMap.size}`;
    $('tableAccessNote').textContent = !external() ? '内部表可含未公开信息，分享前请切换用途。'
      : !table.columns.some(c => allowed(c.id)) ? '暂无公开列，请先在“列权限”中核对。'
      : !canGroup() && groupSources().length ? '分级依据含未公开列，对外不可带分类或汇总。'
      : '对外只允许使用已标为公开的列。';
    const body = $('tableColumns');
    const top = body.scrollTop;
    if (order) {
      body.innerHTML = list(columns, (id, i) => `<div class="ts-move">
        <small>${i + 1}</small><span title="${h(label(id))}">${h(label(id))}</span>
        <button aria-label="${h(label(id))} 上移" data-ts-move="-1" value="${i}" ${enabled(i)}>↑</button>
        <button aria-label="${h(label(id))} 下移" data-ts-move="1" value="${i}" ${enabled(i + 1 < columns.length)}>↓</button>
      </div>`) || note('先勾选参数，再调整导出顺序。');
      body.scrollTop = top;
      renderScope();
      return;
    }
    groups = [];
    visibleColumns = [];
    const query = val('tableColSearch').toLowerCase();
    let html = '';
    for (const [name, ids] of columnGroups()) {
      const matches = ids.filter(id => (name + ' ' + label(id)).toLowerCase().includes(query));
      if (!matches.length) continue;
      const valid = matches.filter(allowed);
      visibleColumns.push(...valid);
      const i = groups.push(valid) - 1;
      html += `<div class="ts-group"><label title="${h(name)}">
        <input type="checkbox" data-ts-group="${i}" /><span>${h(name)}</span></label></div>`;
      html += list(matches, id => `<div class="ts-column">
        <label title="${h(label(id))} · ${permissions[access[id]]}">
          <input type="checkbox" data-ts-column="${h(id)}" ${checked(columns.includes(id))} ${enabled(allowed(id))} />
          <span>${h(label(id))}</span></label>
        <small data-ts-access="${h(access[id])}">${permissions[access[id]]}</small></div>`);
    }
    body.innerHTML = html || note('没有匹配的参数。');
    body.scrollTop = top;
    for (const input of all('[data-ts-group]')) {
      const ids = groups[input.dataset.tsGroup];
      tri(input, ids.filter(id => columns.includes(id)).length, ids.length);
    }
    $('tableAllColumns').textContent = query ? '选匹配' : '全选';
    $('tableClearColumns').textContent = query ? '清匹配' : '清空';
    if (query) {
      const visible = new Set(visibleColumns);
      for (const id of columns) if (!visible.has(id)) outsideColumns.add(id);
    }
    renderScope();
  }
  for (const btn of all('[data-ts-cols]')) btn.onclick = () => { colView = btn.dataset.tsCols; renderColumns(); };
  $('tableColSearch').oninput = renderColumns;
  $('tableAllColumns').onclick = () => changeColumns(visibleColumns, true);
  $('tableClearColumns').onclick = () => changeColumns(visibleColumns, false);
  $('tableColumns').onchange = ({ target }) => {
    const ids = target.dataset.tsColumn ? [target.dataset.tsColumn] : groups[target.dataset.tsGroup];
    changeColumns(ids, target.checked);
  };
  $('tableColumns').onclick = ({ target }) => {
    if (!target.hasAttribute('data-ts-move')) return;
    const index = Number(target.value);
    const previous = selectionState();
    move(columns, index, index + Number(target.dataset.tsMove));
    remember(previous);
    renderColumns();
    renderPreview();
  };

  $('tableAccess').onclick = () => {
    open('设置列权限', `<p>对外表格和 AI 都只能使用公开列。请先核对整列数据是否适合公开。标记为敏感的原始列禁止公开。</p>
      <div class="ts-line"><h4>参数列</h4><label><input type="checkbox" id="tsAccessSelected" />只看已选列</label></div>
      <div class="ts-list">${list(table.columns, (c, i) => {
        const locked = c.sensitive || c.access === 'secret';
        return `<label class="ts-item">${h(c.name)}
          <select class="input" data-ts-permission="${i}" ${enabled(!locked)}>
            ${list(Object.entries(permissions), ([key, name]) =>
              `<option value="${key}" ${access[c.id] === key ? 'selected' : ''}>${name}</option>`)}
          </select>
        </label>`;
      })}</div>
      <div class="ts-end"><button class="btn btn--primary" id="tsSaveAccess">应用权限</button></div>`);
    $('tsAccessSelected').disabled = !columns.length;
    $('tsAccessSelected').onchange = event => {
      for (const input of all('[data-ts-permission]')) {
        const id = table.columns[Number(input.dataset.tsPermission)].id;
        input.closest('label').hidden = event.target.checked && !columns.includes(id);
      }
    };
    $('tsSaveAccess').onclick = () => {
      const next = {};
      const promoted = [];
      for (const input of all('[data-ts-permission]')) {
        const c = table.columns[Number(input.dataset.tsPermission)];
        next[c.id] = input.value;
        if (input.value === 'public' && access[c.id] !== 'public') promoted.push(c.name);
      }
      if (promoted.length && !window.confirm('确认以下列允许公开引用？\n' + promoted.join('、'))) return;
      access = next;
      dirty = true;
      close();
      updateAll();
    };
  };

  function setComparison(on) {
    $('tableNormal').setAttribute('aria-pressed', !on);
    $('tableCompare').setAttribute('aria-pressed', on);
    if (on && allowed(titleColumn) && !columns.includes(titleColumn)) columns.unshift(titleColumn);
  }

  function updateAll() {
    undo.length = redo.length = 0;
    outsideRows = outsideColumns = null;
    updateChanges();
    const grouping = schema ? 'AI 分级' : levels.map(label).join(' › ') || '未分级';
    $('tableCaption').textContent = `${sourceTypes[table.kind]} · ${table.name} · ${table.rows.length} 行 × ${table.columns.length} 列 · ${grouping}`;
    if (bySheet()) {
      const skipped = table.directorySheets?.filter(s => !table.sheetNames.includes(s)).length;
      $('tableCaption').textContent = `${sourceTypes[table.kind]} · ${table.name} · ${table.sheetNames.length} 个系列 · ${table.rows.length} 款产品 · 系列 › 产品 › 字段` +
        (skipped ? ' · 已跳过 ' + skipped + ' 张目录页' : '');
    }
    $('tableSearch').placeholder = bySheet() ? '搜索系列、型号、产品名称或已选参数' : '搜索产品、分类或已选参数';
    if (table.indexed) $('tableCaption').textContent += ' · 图片按需读取';
    $('tableCaption').title = $('tableCaption').textContent;
    columns = unique(columns.filter(allowed));
    if (!canGroup()) $('tableShowLevels').checked = $('tableSort').checked = false;
    if (comparing() && !allowed(titleColumn)) setComparison(false);
    renderColumns();
    resetTree();
    renderPreview();
  }

  $('tableAudience').onchange = () => {
    dirty = true;
    updateAll();
  };
  for (const el of all('.ts-filters input')) el.onchange = () => { dirty = true; renderPreview(); };
  for (const btn of all('[data-ts-view]')) btn.onclick = () => {
    if (btn.dataset.tsView === 'compare' && !allowed(titleColumn)) return showToast('对比标题列未获公开授权，请调整权限或选择其他标题列。', 'err');
    const previous = selectionState();
    setComparison(btn.dataset.tsView === 'compare');
    remember(previous);
    dirty = true;
    renderColumns();
    renderPreview();
  };

  function compose() {
    const rows = lookup.filter(item => selection.has(item.row.id));
    if ($('tableSort').checked) rows.sort((a, b) => collator.compare(a.path.join('\n'), b.path.join('\n')));
    const compare = comparing();
    const differences = compare && $('tableDifferences').checked && rows.length > 1;
    const displayed = columns.filter(id => {
      if (compare && id === titleColumn) return true;
      const present = row => hasImage(row, id) || edits.value(row, id).trim();
      if ($('tableHideEmpty').checked && !rows.some(({ row }) => present(row))) return false;
      return !differences || rows.some(({ row }) => hasImage(row, id) || edits.value(row, id) !== edits.value(rows[0].row, id));
    });
    if (compare && displayed.includes(titleColumn)) {
      displayed.splice(displayed.indexOf(titleColumn), 1);
      displayed.unshift(titleColumn);
    }
    const depth = schema ? rows.reduce((n, item) => Math.max(n, item.path.length), 0) : levels.length;
    const headings = $('tableShowLevels').checked && canGroup()
      ? Array.from({ length: depth }, (_, i) => '一二三四五六'[i] + '级分类') : [];
    const issues = [];
    if (!rows.length) issues.push('从产品树勾选产品，已选行会在这里预览。');
    else if (compare && !displayed.includes(titleColumn)) issues.push('请勾选标题列「' + label(titleColumn) + '」。');
    else if (compare && rows.length > 12) issues.push('对比表最多选择 12 款产品。');
    else if (!displayed.length || (compare && displayed.length === 1 && !headings.length)) issues.push('没有可展示的参数，请调整勾选或筛选条件。');
    const width = compare ? rows.length + 1 : headings.length + displayed.length;
    const height = compare ? headings.length + displayed.length - 1 : rows.length;
    return { compare, rows, displayed, headings, height, width, issues };
  }

  function renderPreview(keepPosition = false) {
    if (!keepPosition) previewPage = 0;
    const count = selection.size;
    $('tableSort').disabled = $('tableShowLevels').disabled = !canGroup();
    $('tableDifferences').disabled = !comparing() || count < 2;
    if ($('tableDifferences').disabled) $('tableDifferences').checked = false;
    preview = compose();
    const { issues, height, width } = preview;
    previewPage = Math.min(previewPage, Math.max(0, Math.ceil(height / perPage) - 1));
    $('tableDimensions').textContent = issues.length ? '请核对产品和参数' : `成表 ${height} 行 × ${width} 列`;
    $('tableExpand').disabled = $('tableCopy').disabled = $('tableExport').disabled = !!issues.length;
    $('tableGate').textContent = !active() ? '导出文件前请先选择输出目录。' :
      sourceDir ? '本次输出到 ' + sourceDir : '';
    $('tableGate').hidden = !$('tableGate').textContent;
    if (!keepPosition) $('tablePreview').scrollTop = 0;
    paintGrid();
  }

  function paintGrid() {
    const wide = !!$('tsWideGrid');
    const grid = wide ? $('tsWideGrid') : $('tablePreview');
    const { issues, rows, displayed, headings, compare, height } = preview;
    const start = previewPage * perPage;
    const page = wide ? 'tsWidePage' : 'tablePreviewPage';
    edits.sync(issues.length ? 0 : edits.selected(selection, displayed).length, !issues.length);
    for (const controls of all('.ts-height')) controls.hidden = !!issues.length;
    if (issues.length) {
      grid.innerHTML = `<div class="ts-empty">${h(issues[0])}</div>`;
      $(page).replaceChildren();
      return;
    }
    const remove = row => `<button data-ts-remove="${h(row.id)}" aria-label="移除 ${h(titleOf(row))}" title="从成表移除">×</button>`;
    const editAttrs = (row, id) => {
      if (id === 'sourceSheet' || colMap.get(id).virtual) return ' title="来源信息只读"';
      const changed = edits.changed(row, id);
      return ` data-ts-edit-row="${h(row.id)}" data-ts-edit-col="${h(id)}" tabindex="0"` +
        (changed ? ' class="ts-edited" title="已修改，点击编辑或恢复原值"' : ' title="点击修改或补填文字"');
    };
    const entry = (item, i) => {
      if (i < headings.length) return '<td title="分类由原始资料生成">' + lines(item.path[i]) + '</td>';
      const id = displayed[i - headings.length];
      return `<td${editAttrs(item.row, id)}>${cell(item.row, id, true)}</td>`;
    };
    const rowHead = content => `<th scope="row"><div class="ts-row-tools">${rowTools()}${content}</div>${resizeHandle()}</th>`;
    let head, body = '';
    if (compare) {
      head = `<th>${h(label(titleColumn))}</th>` + list(rows, ({ row }) => `<th${editAttrs(row, titleColumn)}><div class="ts-row-tools">${cell(row, titleColumn, true)}${remove(row)}</div></th>`);
      const fields = [...headings, ...displayed.slice(1).map(label)];
      for (let i = start; i < Math.min(start + perPage, height); i++) {
        const at = i < headings.length ? i : i + 1;
        const key = i < headings.length ? 'level-' + i : 'field-' + displayed[at - headings.length];
        body += `<tr data-ts-preview-row="${h(key)}">${rowHead(lines(fields[i]))}${list(rows, item => entry(item, at))}</tr>`;
      }
    } else {
      head = '<th aria-label="行操作" title="点箭头展开，拖动下沿调整行高">操作</th>' + list([...headings, ...displayed.map(label)], name => `<th>${h(name)}</th>`);
      body = list(rows.slice(start, start + perPage), item =>
        `<tr data-ts-preview-row="item-${h(item.row.id)}">${rowHead(remove(item.row))}${list([...headings, ...displayed], (_, i) => entry(item, i))}</tr>`);
    }
    grid.innerHTML = `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
    heights.paint(grid);
    pager(page, height, previewPage, i => { previewPage = i; grid.scrollTop = 0; paintGrid(); });
  }
  $('tableExpand').onclick = () => {
    open('成表预览', '<div class="ts-line ts-preview-tools">' + heightControls() +
      note('拖动首列下沿调节单行，双击还原。行高仅影响预览。') +
      '</div><div class="ts-grid ts-scroll" id="tsWideGrid"></div><div id="tsWidePage"></div>' +
      '<div class="ts-line">' + editControls() + '<div class="ts-actions"><button class="link-btn" id="tsWideUndo">撤销编辑</button>' +
      '<button class="link-btn" id="tsWideRedo">重做编辑</button></div></div>', true);
    $('tsWideUndo').onclick = $('tableUndo').onclick;
    $('tsWideRedo').onclick = $('tableRedo').onclick;
    updateChanges();
    paintGrid();
  };


  root.addEventListener('click', ({ target }) => {
    if (target.closest('[data-ts-close]')) close();
    if (target.dataset.tsRemove) mutateRows([target.dataset.tsRemove], 'none');
  });

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      if (modal.open) status('已复制。', 'ok');
      else showToast('已复制到剪贴板。', 'ok');
    } catch {
      if (!modal.open) open('复制表格', '<textarea id="tsCopyText" aria-label="表格内容" class="input" rows="10" readonly></textarea>');
      const area = $('tsCopyText') || $('tsPrompt');
      area.value = text;
      area.select();
      status('浏览器未允许写入剪贴板，请按 Ctrl+C 复制已选内容。');
    }
  }

  $('tableAI').onclick = () => {
    const available = table.columns.filter(c => !c.sensitive && access[c.id] === 'public');
    const model = getConfig()?.ai?.text?.model || '已配置的文字模型';
    open('AI 分级与选表', `
      <div class="ts-line"><span class="ts-note">已有分类、系列等字段时，可直接在本机分组，不消耗 token。</span>
        <button class="link-btn" id="tsLocalLevels">按列分级</button></div>
      <label class="field">想怎样分类，或需要哪张表？
        <textarea class="input" id="tsInstruction" rows="2" maxlength="1000" placeholder="例如，按产品系列和颜色分类，挑出两款不同颜色的产品，只保留型号、颜色和尺寸。"></textarea></label>
      <div class="ts-line"><h4>允许 AI 读取的公开列</h4><button class="link-btn" id="tsToAccess">检查列权限</button></div>
      <div class="ts-options ts-list">${list(available, c => `<label>
        <input type="checkbox" data-ts-send="${h(c.id)}" />${h(c.name)}</label>`) || note('暂无公开列。请核对列权限后再使用 AI。')}</div>
      <div class="ts-actions"><select class="input" id="tsAIScope" aria-label="AI 读取范围">
        <option value="all">全部产品</option><option value="matches">搜索结果</option><option value="selected">已选产品</option>
      </select><label>从第 <input class="input" id="tsAIStart" type="number" min="1" value="1" /> 行开始</label>
        <label>每批 <input class="input" id="tsAISize" type="number" min="1" max="300" value="100" /> 行</label>
        <span id="tsAIExtent" class="ts-note"></span></div>
      ${schema ? `<div class="ts-actions"><label><input type="checkbox" id="tsAIAppend" checked />追加到当前 AI 方案</label>
        <label><input type="checkbox" id="tsAISkip" />只处理范围内未分类的行</label></div>` : ''}
      <div class="ts-line"><span id="tsAIMeter" class="ts-note" role="status"></span>
        <button class="link-btn" id="tsAIFit" hidden></button></div>
      ${note('每批最多 300 行。仅包含勾选列的文字、行列标识、来源摘要和你的要求。提示词在本机计算，实际 token 用量取决于模型。')}
      <div class="ts-line">
        <div class="ts-actions">
          <button class="btn btn--outline btn--sm" id="tsMakePrompt">生成外部 AI 提示词</button>
          <button class="btn btn--primary btn--sm" id="tsReuseAI" hidden>复用本机方案</button>
          <button class="btn btn--primary btn--sm" id="tsRunAI" ${enabled(table.aiText)}>发给内置文字模型</button>
        </div>
        ${table.aiText ? note('发送前将确认本次授权') : '<button class="link-btn" id="tsToSettings">配置内置文字模型</button>'}
      </div>
      <p class="ts-note" id="tsReuseNote" hidden></p>
      <div id="tsAIManual" hidden>
        <label class="field">手动把提示词复制给外部 AI
          <textarea class="input" id="tsPrompt" rows="4" readonly></textarea></label>
        <button class="link-btn" id="tsCopyPrompt">复制提示词</button>
        <label class="field">将 AI 返回的 JSON 粘贴到这里
          <textarea class="input" id="tsResponse" rows="4"></textarea></label>
        <button class="btn btn--outline btn--sm" id="tsImportAI">核对返回结果</button>
      </div>
      <div id="tsProposal" hidden></div>`, true);
    $('tsLocalLevels').onclick = () => { close(); $('tableLevels').click(); };
    $('tsToAccess').onclick = () => { close(); $('tableAccess').click(); };
    $('tsAIScope').value = selection.size ? 'selected' : val('tableSearch') ? 'matches' : 'all';
    if ($('tsToSettings')) $('tsToSettings').onclick = () => { close(); switchMainView('settings'); };
    const inResults = val('tableSearch') ? new Set(matching) : null;
    const choices = { matches: matching, selected: [...selection], all: [...rowMap.keys()] };
    const classified = path => path?.length && !(path.length === 1 && path[0] === '未分类');
    function batch() {
      const source = val('tsAIScope');
      const ids = $('tsAISkip')?.checked ? choices[source].filter(id => !classified(schema.rowPaths[id])) : choices[source];
      const start = Number(val('tsAIStart')) - 1;
      $('tsAIStart').max = Math.max(ids.length, 1);
      const size = Number(val('tsAISize'));
      const rowIds = Number.isInteger(start) && start >= 0 && Number.isInteger(size) && size > 0 && size <= 300
        ? ids.slice(start, start + size) : [];
      const cols = all('[data-ts-send]:checked').map(el => el.dataset.tsSend);
      const hidden = inResults && source !== 'matches' ? rowIds.filter(id => !inResults.has(id)).length : 0;
      $('tsAIExtent').textContent = `本批 ${rowIds.length} / ${ids.length} 行 · ${cols.length} 列` +
        (hidden ? ` · 含 ${hidden} 行搜索外数据` : '');
      return { rowIds, columns: cols };
    }
    const proposal = $('tsProposal');
    const meter = $('tsAIMeter'), fit = $('tsAIFit');
    let revision = 0, timer;
    function estimate() {
      const current = ++revision;
      clearTimeout(timer);
      const options = batch();
      fit.hidden = true;
      $('tsReuseAI').hidden = $('tsReuseNote').hidden = true;
      $('tsRunAI').disabled = $('tsMakePrompt').disabled = true;
      if (!options.rowIds.length || !options.columns.length) {
        meter.textContent = options.rowIds.length ? '只勾选分级需要的公开列。' : '本批没有可用行，请调整范围或起始行。';
        return;
      }
      meter.textContent = '正在本机核算提示词大小…';
      const stale = () => current !== revision || !meter.isConnected;
      timer = setTimeout(async () => {
        if (stale()) return;
        try {
          const size = await post('ai', { token: table.token, action: 'estimate', instruction: val('tsInstruction'), access, ...options });
          if (stale()) return;
          meter.textContent = size.tooLarge ? '提示词超过 ' + size.maxPrompt / 1024 + ' KiB，请减少列数或每批行数。' :
            '本批提示词约 ' + (size.bytes / 1024).toFixed(1) + ' KiB' +
              (size.bytes > size.budget ? '，可减少列数或缩小批次。' : '');
          if (size.suggestedRows && size.suggestedRows < options.rowIds.length) {
            fit.textContent = '缩至 ' + size.suggestedRows + ' 行';
            fit.hidden = false;
            fit.onclick = () => {
              $('tsAISize').value = size.suggestedRows;
              $('tsAISize').dispatchEvent(new Event('input'));
            };
          }
          $('tsRunAI').disabled = !table.aiText || size.tooLarge;
          $('tsReuseAI').hidden = !size.reuse?.available || size.tooLarge;
          $('tsReuseNote').textContent = reuseNote(size.reuse);
          $('tsReuseNote').hidden = !size.reuse?.enabled;
          $('tsRunAI').textContent = size.reuse?.available ? '重新发给文字模型' : '发给内置文字模型';
          $('tsRunAI').className = 'btn btn--sm '+(size.reuse?.available ? 'btn--outline' : 'btn--primary');
          $('tsMakePrompt').disabled = size.tooLarge;
        } catch (err) {
          if (!stale()) meter.textContent = err.message;
        }
      }, 180);
    }
    function invalidate(event) {
      if (proposal.contains(event.target)) return;
      proposal.replaceChildren();
      proposal.hidden = true;
      status();
      if (event.target.id === 'tsResponse') return;
      if (event.target.id === 'tsAIAppend') {
        $('tsAISkip').disabled = !event.target.checked;
        if (!event.target.checked && $('tsAISkip').checked) {
          $('tsAISkip').checked = false;
          $('tsAIStart').value = '1';
        }
      }
      if (['tsAIScope', 'tsAISkip'].includes(event.target.id)) $('tsAIStart').value = '1';
      $('tsAIManual').hidden = true;
      $('tsPrompt').value = $('tsResponse').value = '';
      estimate();
    }
    for (const el of all('#tsDialogBody input, #tsDialogBody select, #tsDialogBody textarea')) el.oninput = invalidate;
    estimate();
    function suggest(action) {
      const options = batch();
      if (!$('tsAIStart').reportValidity() || !$('tsAISize').reportValidity()) return;
      if (!options.rowIds.length || !options.columns.length) return status('请选择可发送的列和行。');
      const instruction = val('tsInstruction');
      if (action === 'model' && !window.confirm(
        '本次将向「' + model + '」发送你的要求、行列标识、来源摘要及以下列的文本。\n' + $('tsAIExtent').textContent + '\n' +
        options.columns.map(label).join('、') + '\n' + meter.textContent + '\n请确认内容可外发。')) return;
      if (action === 'import' && !val('tsResponse')) return status('请先粘贴返回的 JSON。');
      proposal.replaceChildren();
      proposal.hidden = true;
      run(async () => {
        const data = await post('ai', {
          token: table.token, action, instruction, access, ...options,
          schemaId: $('tsAIAppend')?.checked ? schema.schemaId : undefined,
          useAI: action === 'model' || undefined,
          confirmed: action === 'reuse' || undefined,
          response: action === 'import' ? val('tsResponse') : undefined,
        });
        if (action === 'prompt') {
          $('tsAIManual').hidden = false;
          $('tsPrompt').value = data.prompt;
          $('tsResponse').value = '';
          $('tsPrompt').scrollIntoView({ block: 'nearest' });
          return;
        }
        showProposal(data, options.rowIds);
        if (action==='model') estimate();
      }, action === 'model' ? '正在等待文字模型返回结果…' : '正在本机处理…');
    }
    $('tsMakePrompt').onclick = () => suggest('prompt');
    $('tsRunAI').onclick = () => suggest('model');
    $('tsReuseAI').onclick = () => suggest('reuse');
    $('tsImportAI').onclick = () => suggest('import');
    $('tsCopyPrompt').onclick = () => copyText($('tsPrompt').value);

    function showProposal(data, rowIds) {
      const paths = rowIds.filter(id => classified(data.rowPaths[id])).map(id => [id, data.rowPaths[id]]);
      const count = Object.values(data.rowPaths).filter(classified).length;
      const suggestedRows = data.suggestedRows.filter(id => rowMap.has(id));
      const suggestedCols = data.suggestedColumns.filter(allowed);
      proposal.hidden = false;
      proposal.innerHTML = `<h4>核对 AI 方案</h4>
        ${data.reused ? note('已复用本机方案，本次没有调用模型。') : ''}
        ${warn(data.warnings)}
        <div class="ts-list">
          ${list(paths.slice(0, 30), ([id, path]) => `<div class="ts-item"><strong>${h(titleOf(rowMap.get(id)))}</strong>${h(path.join(' › '))}</div>`)}
          ${list(data.columnGroups, g => `<div class="ts-item"><strong>${h(g.name)}</strong>${h(g.columns.map(label).join('、'))}</div>`)}
        </div>
        ${note('本批已分类 ' + paths.length + ' / ' + rowIds.length + ' 行，方案合计 ' + count + ' / ' + rowMap.size + ' 行。' + (paths.length > 30 ? '仅预览本批前 30 条分类。' : ''))}
        ${suggestedRows.length ? `<label><input type="checkbox" id="tsUseRows" />替换已选产品（${suggestedRows.length} 款）</label>
          ${note(suggestedRows.slice(0, 12).map(id => titleOf(rowMap.get(id))).join('、') + (suggestedRows.length > 12 ? '…' : ''))}` : ''}
        ${suggestedCols.length ? `<label><input type="checkbox" id="tsUseCols" />替换已选参数（${suggestedCols.length} 列）</label>
          ${note(suggestedCols.map(label).join('、'))}` : ''}
        <div class="ts-end"><button id="tsApplyAI" class="btn btn--primary">应用分级和勾选的建议</button></div>`;
      $('tsApplyAI').onclick = () => {
        schema = data;
        levels = [];
        if ($('tsUseRows')?.checked) selection = new Set(suggestedRows);
        if ($('tsUseCols')?.checked) columns = suggestedCols;
        dirty = true;
        close();
        updateAll();
      };
      proposal.scrollIntoView({ block: 'nearest' });
    }
  };


  function settings() {
    return {
      token: table.token, columns, access, levels, titleColumn, schemaId: schema?.schemaId,
      audience: val('tableAudience'), compare: comparing(), showLevels: $('tableShowLevels').checked,
      differences: $('tableDifferences').checked, hideEmpty: $('tableHideEmpty').checked,
    };
  }

  // The common folder picker is outside this native dialog. Temporarily lower the dialog
  // so the picker is accessible, keeping unfinished inputs and the default path intact.
  function destination() {
    return `<div class="ts-line"><h4>输出根目录</h4><div class="ts-actions">
      <button class="link-btn" id="tsBrowseOut">临时选择目录</button>
      <button class="link-btn" id="tsResetOut">使用默认目录</button></div></div>
      <p class="ts-note" id="tsPath"></p>`;
  }
  function bindDestination(validate) {
    const refresh = () => {
      $('tsPath').textContent = active() || '请先选择输出目录，或在工作台顶部设置默认目录。';
      $('tsResetOut').hidden = !sourceDir;
      validate();
    };
    $('tsBrowseOut').onclick = async () => {
      modal.close();
      try {
        const folder = await openFolderPicker({ title: '为本次选表选择输出目录', initialDir: active() });
        if (folder) sourceDir = folder;
      } finally {
        modal.showModal();
        refresh();
        renderPreview();
      }
    };
    $('tsResetOut').onclick = () => {
      sourceDir = '';
      refresh();
      renderPreview();
    };
    refresh();
  }

  $('tablePresets').onclick = () => {
    open('用途预设', `<h4>常用方案</h4>
      <div class="ts-actions">
        <button class="btn btn--outline btn--sm" data-ts-quick="public">仅公开参数</button>
        <button class="btn btn--outline btn--sm" data-ts-quick="compare">内部产品对比</button>
        <button class="btn btn--outline btn--sm" data-ts-quick="internal">内部全参数</button>
      </div>
      <h4>已保存的方案</h4>
      <div id="tsPresetList" class="ts-list"></div>
      <label class="field">保存当前方案
        <input class="input" id="tsPresetName" maxlength="40" placeholder="例如，客户选型表" /></label>
      ${note('本机记住分级规则、参数顺序、用途及预览选项。AI 分类可按唯一型号匹配。不会保存原表或具体勾选的产品。')}
      ${destination()}
      <div class="ts-end"><button class="btn btn--primary" id="tsPresetSave">保存方案</button></div>`);
    for (const btn of all('[data-ts-quick]')) btn.onclick = () => {
      const kind = btn.dataset.tsQuick;
      const publicOnly = kind === 'public';
      if (publicOnly && !table.columns.some(c => access[c.id] === 'public')) return status('还没有公开列，请先在“列权限”中核对。');
      $('tableAudience').value = publicOnly ? 'external' : 'internal';
      columns = table.columns.filter(c => allowed(c.id) && (kind !== 'compare' || access[c.id] !== 'secret')).map(c => c.id);
      setComparison(kind === 'compare');
      $('tableHideEmpty').checked = true;
      $('tableShowLevels').checked = false;
      $('tableDifferences').checked = false;
      dirty = true;
      close();
      updateAll();
    };
    function renderPresets() {
      $('tsPresetList').innerHTML = list(table.presets, (preset, i) => `<div class="ts-item"><strong>${h(preset.name)}</strong>
        <div class="ts-actions">
          <button class="link-btn" data-ts-apply="${i}">应用</button>
          <button class="link-btn" data-ts-delete="${i}">删除</button>
        </div></div>`) || note('暂未保存自定义方案。');
    }
    function validate() {
      $('tsPresetSave').disabled = !active() || !val('tsPresetName') || !columns.length;
    }
    $('tsPresetName').oninput = validate;
    $('tsPresetSave').onclick = () => {
      const name = val('tsPresetName');
      if (table.presets.some(p => p.name === name) && !window.confirm('已有同名方案，继续保存？')) return;
      run(async () => {
        const result = await post('preset', { ...settings(), action: 'save', name, outRoot: active() });
        table.presets = result.presets;
        renderPresets();
        $('tsPresetName').value = '';
        validate();
        status('已保存方案。', 'ok');
      });
    };
    $('tsPresetList').onclick = ({ target }) => {
      const remove = target.hasAttribute('data-ts-delete');
      const item = table.presets[remove ? target.dataset.tsDelete : target.dataset.tsApply];
      if (!item) return;
      if (remove && !window.confirm('从本机删除方案“' + item.name + '”？')) return;
      run(async () => {
        const data = await post('preset', { token: table.token, action: remove ? 'remove' : 'apply', id: item.id, outRoot: active() });
        if (remove) {
          table.presets = data.presets;
          renderPresets();
          return;
        }
        const next = { ...access };
        const promoted = [];
        for (const col of table.columns) {
          const value = data.access?.[col.id];
          if (col.sensitive || col.access === 'secret' || !Object.hasOwn(permissions, value)) continue;
          if (value === 'public' && access[col.id] !== 'public') promoted.push(col.name);
          next[col.id] = value;
        }
        if (promoted.length && !window.confirm('应用此方案将把以下列设为公开，请核对后再确认。\n' + promoted.join('、'))) return;
        access = next;
        $('tableAudience').value = data.audience;
        titleColumn = data.titleColumn;
        levels = data.levels;
        schema = data.schemaId ? data : null;
        columns = data.columns;
        setComparison(data.compare);
        $('tableShowLevels').checked = data.showLevels;
        $('tableHideEmpty').checked = data.hideEmpty;
        $('tableDifferences').checked = data.differences;
        dirty = true;
        close();
        updateAll();
        if (data.warnings.length) open('应用方案时请留意', warn(data.warnings));
        else if (!columns.length) status('此方案当前没有可用列，请核对列权限和表头。');
        else showToast('已应用方案，产品勾选保持不变。', 'ok');
      });
    };
    bindDestination(validate);
    if (!columns.length) status('保存前请先勾选参数列。');
    renderPresets();
  };

  function outputOptions() {
    return {
      ...settings(), title: preview.compare ? '产品对比' : '产品选表',
      columns: preview.displayed, rowIds: preview.rows.map(item => item.row.id),
      edits: edits.selected(selection, preview.displayed),
      sort: $('tableSort').checked, summary: false, manifest: false, formats: ['xlsx'],
    };
  }

  function safetyNotes(summary = false) {
    const messages = [];
    const count = edits.selected(selection, preview.displayed).length;
    if (count) messages.push(`本表含 ${count} 格手动修改，按文字导出。请核对内容和公开范围。`);
    if (edits.size > count) messages.push(`当前未显示的 ${edits.size - count} 格修改不随本表输出。`);
    if (outsideRows.size) messages.push('表中含产品搜索外的 ' + outsideRows.size + ' 款产品。');
    const hidden = preview.displayed.filter(id => outsideColumns.has(id));
    if (hidden.length) messages.push('表中含参数搜索外的列「' + hidden.map(label).join('、') + '」。');
    const ambiguous = preview.rows.filter(({ row }) => row.issues.length).length;
    if (ambiguous) messages.push(ambiguous + ' 款产品名称重复或空白，请核对来源。');
    const fields = unique([...preview.displayed, ...((summary || preview.headings.length) ? groupSources() : [])]);
    const privateFields = fields.filter(id => access[id] !== 'public');
    if (privateFields.length) messages.push('仅供内部使用，含未公开参数“' + privateFields.map(label).join('、') + '”。');
    return messages;
  }
  $('tableCopy').onclick = () => {
    const notes = safetyNotes();
    if (notes.length && !window.confirm(notes.join('\n') + '\n可取消后点「核对已选」检查。继续复制？')) return;
    run(async () => {
      const result = await post('copy', outputOptions());
      await copyText(result.text);
    }, '正在复制文字表格…');
  };

  const fileNames = item => item.files.map(name => name.split(/[\\/]/).pop()).join('、');
  function openDirectory(path) {
    run(() => api('/api/open-folder', { method: 'POST', body: JSON.stringify({ path }) }), '正在打开文件夹…');
  }
  $('tableHistory').onclick = () => {
    open('本机导出历史', `<div class="ts-stack">${list(history, (item, i) => `<section class="ts-record">
      <div class="ts-line"><h4>${h(item.title)}</h4><button class="link-btn" data-ts-history="${i}">打开文件夹</button></div>
      ${note(new Date(item.at).toLocaleString('zh-CN') + ' · ' + fileNames(item))}
      <p>${h(item.outDir)}</p></section>`) || note('暂无记录。成功导出后，可在这里重新打开成品文件夹。')}</div>`);
    for (const el of all('[data-ts-history]')) el.onclick = () => openDirectory(history[el.dataset.tsHistory].outDir);
  };

  $('tableExport').onclick = () => {
    const opts = outputOptions();
    const { width, height, compare } = preview;
    const wide = width > (compare ? 13 : 12);
    const blocked = { pdf: wide || height > 1000, png: wide || height > 100 };
    const imageColumns = new Set(opts.columns);
    let count = 0, bytes = 0;
    for (const {row} of preview.rows) for (const id of row.images) {
      if (imageColumns.has(id)) { count++; bytes += row.imageSizes?.[id] || 0; }
    }
    const over = count > 200 || bytes > 64*1024**2;
    open('导出表格', `<div class="ts-line"><h4>${opts.rowIds.length} 款产品 · ${height} 行 × ${width} 列</h4>
        ${flag(external() ? '对外提供' : '内部使用')}</div>
      <div id="tsExportNotes"></div>
      <label id="tsAcknowledgeRow" hidden><input type="checkbox" id="tsAcknowledge" />已核对上述范围和用途</label>
      <label class="field">表名<input class="input" id="tsExportTitle" maxlength="60" value="${h(lastTitle || opts.title)}" /></label>
      <h4>导出格式</h4>
      <div class="ts-options">${list(Object.entries(formats), ([key, label]) => `<label>
        <input type="checkbox" data-ts-format="${key}" ${enabled(!blocked[key])} ${checked(key === 'xlsx')} />${label}</label>`)}</div>
      ${note('CSV 仅保留文字。PDF 最多 1000 行，PNG 最多 100 行，均支持 12 列数据或 12 款产品对比。')}
      ${count ? `<label><input type="checkbox" id="tsIncludeImages" checked />带上所选原图（${count} 张，${(bytes/1024**2).toFixed(1)} MiB）</label>
        <p id="tsImageLimit" class="ts-alert" hidden>单次最多 200 张、合计 64 MiB。可分批选择，或取消勾选「带上所选原图」仅导出文字。</p>` : ''}
      <label><input type="checkbox" id="tsSummary" />Excel 附带分类汇总</label>
      ${!canGroup() ? note('汇总需要先设置可用的分级，对外提供时每一级均需公开。') : ''}
      <label><input type="checkbox" id="tsManifest" />同时保存选表清单（JSON，含行列编号）</label>
      ${destination()}
      <div class="ts-end"><button class="btn btn--primary" id="tableExportGo">确认导出</button></div>`);
    function chosen() {
      return all('[data-ts-format]:checked').map(el => el.dataset.tsFormat);
    }
    function validate() {
      const selected = chosen();
      const pictures = count && selected.some(key=>key!=='csv');
      const oversized = pictures && over && $('tsIncludeImages').checked;
      if (count) {
        $('tsIncludeImages').disabled = !pictures;
        $('tsImageLimit').hidden = !oversized;
      }
      $('tsSummary').disabled = !selected.includes('xlsx') || !canGroup();
      if ($('tsSummary').disabled) $('tsSummary').checked = false;
      const notes = safetyNotes($('tsSummary').checked);
      $('tsExportNotes').innerHTML = warn(notes);
      $('tsAcknowledgeRow').hidden = !notes.length;
      $('tableExportGo').disabled = oversized || !selected.length || !val('tsExportTitle') || !active() ||
        (notes.length > 0 && !$('tsAcknowledge').checked);
    }
    bindDestination(validate);
    for (const el of all('#tsDialogBody input')) el.oninput = () => {
      if (el === $('tsSummary') || el.dataset.tsFormat === 'xlsx') $('tsAcknowledge').checked = false;
      validate();
    };
    $('tableExportGo').onclick = () => run(async () => {
      const title = val('tsExportTitle');
      const result = await post('export', {
        ...opts, title, formats: chosen(), summary: $('tsSummary').checked,
        includeImages: !count || (!$('tsIncludeImages').disabled && $('tsIncludeImages').checked),
        manifest: $('tsManifest').checked, outRoot: active(),
      });
      dirty = opts.edits.length !== edits.size;
      history = result.history;
      lastTitle = title;
      open('导出完成', `<h4>${h(fileNames(result))}</h4>${note(result.outDir)}${warn(result.warnings)}
        <div class="ts-end"><button class="btn btn--outline btn--sm" data-ts-close>继续选表</button>
          <button class="btn btn--primary" id="tsOpenOutput">打开文件夹</button></div>`);
      $('tsOpenOutput').onclick = () => openDirectory(result.outDir);
    }, '正在生成表格，请稍候…');
  };

  async function sync() {
    if (busy) return;
    const current = table;
    try {
      const state = await api('/api/table/state');
      if (busy || current !== table) return;
      history = state.history;
      if (table) {
        table.presets = state.presets;
        table.aiText = state.aiText;
        renderPreview();
      }
    } catch (error) {
      status(error.message);
    }
  }

  // A saved layout is a list of unique field names. Never persist row data,
  // table tokens, column IDs or permissions, which belong to a single import.
  const columnKey = text => text.normalize('NFKC').trim().toLowerCase()
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '').replace(/\s+/g, ' ');
  const separators = /[,，、;；\r\n]/;
  function memoryColumns() {
    const index = new Map();
    for (const c of table.columns) {
      const key = columnKey(c.name);
      index.set(key, index.has(key) ? null : c);
    }
    // The table reader disambiguates repeated physical headers as 字段（2）.
    // Neither occurrence can be identified reliably in a different workbook.
    for (const key of index.keys()) {
      const stem = key.replace(/\(\d+\)$/, '').trim();
      if (stem !== key && index.has(stem)) {
        index.set(key, null);
        index.set(stem, null);
      }
    }
    return name => {
      const key = columnKey(name);
      if (!index.has(key)) return { issue: '缺失' };
      const c = index.get(key);
      if (!c || !key || /^第\s*\d+\s*列$/.test(key)) return { issue: '表头不唯一或不明确' };
      const privateName = /价|成本|利润|毛利|客户|供应商|采购|邮箱|电话|折扣|密码|密钥|price|cost|supplier|customer|client|margin|password|token|secret/i;
      if (c.sensitive || c.id === 'sourceSheet' || ['internal','secret'].includes(access[c.id]) ||
          privateName.test(key.replace(/[\s_-]/g, '')) || !allowed(c.id)) return { issue: '受限或未获公开授权' };
      return { id: c.id };
    };
  }

  function assistantContext() {
    const title = '智能选表';
    if (!table || busy || modal.open) return { title, suggestions: [],
      summary: busy ? '选表操作进行中' : modal.open ? '请先完成选表弹窗中的操作' : '请先载入表格或选择知识库参数' };
    const resolve = memoryColumns();
    const names = columns.map(label).filter(name => !separators.test(name) && name.length <= 80 && resolve(name).id);
    const value = names.join('，');
    const summary = [external() ? '对外提供' : '内部使用', '已选 ' + selection.size + ' 款、' + columns.length + ' 列'];
    const suggestions = [];
    if (names.length > 40 || value.length > 600) summary.push('请减少待记忆的字段');
    else if (value) suggestions.push({ kind: 'columns', label: '常用字段（' + names.length + ' 列）', value });
    if (names.length < columns.length) summary.push('跳过 ' + (columns.length - names.length) + ' 个不适合记忆的字段');
    return { title, summary: summary.join(' · '), suggestions };
  }

  function checkAssistant(needTable = true) {
    if (busy || modal.open) throw new Error('请先完成当前选表操作。');
    if (needTable && !table) throw new Error('请先载入表格或从知识库选择公开参数。');
  }

  function applyAssistantPreference(item) {
    checkAssistant();
    if (item?.scope !== 'table' || item.kind !== 'columns' || item.enabled === false ||
        typeof item.value !== 'string' || item.value.length > 600) throw new Error('请选择可用的选表字段记忆。');
    const names = item.value.split(separators).map(name => name.trim()).filter(Boolean);
    if (!names.length || names.length > 40 || names.some(name => name.length > 80)) throw new Error('请核对记忆中的字段，最多 40 项。');
    const resolve = memoryColumns(), next = [], skipped = [];
    for (const name of names) {
      const { id, issue } = resolve(name);
      if (issue || next.includes(id)) skipped.push(name + '（' + (issue || '重复') + '）');
      else next.push(id);
    }
    const warnings = skipped.length ? '已跳过 ' + skipped.join('、') + '。' : '';
    if (!next.length) throw new Error('没有可应用的字段。' + warnings);
    if (comparing() && !next.includes(titleColumn)) throw new Error('对比表需要标题列，请先切换为普通表或调整记忆。' + warnings);
    if (next.length === columns.length && next.every((id, i) => columns[i] === id)) return '当前已是这组字段。' + warnings;
    if (!window.confirm(['将当前字段和顺序替换为 ' + next.map(label).join('、') + '。', warnings,
      '保留产品勾选和本表的列权限。对外提供仍需逐列确认。可撤销本次调整。'].filter(Boolean).join('\n'))) {
      return '已取消，原来的选表结果未变。';
    }
    const previous = selectionState();
    columns = next;
    remember(previous);
    renderColumns();
    renderPreview();
    return '已应用 ' + next.length + ' 个字段，产品和列权限未变。' + warnings;
  }

  function assistantAction(name, arg) {
    checkAssistant(name !== 'knowledge');
    if (name === 'knowledge') {
      openKnowledge();
      return '请在导入区点击知识库按钮，仅载入已采信、可公开且来源有效的参数。';
    }
    if (name === 'review') {
      if ($('tableReview').disabled) throw new Error('请先勾选要核对的产品或字段。');
      $('tableReview').click();
      return '已打开核对窗口，可查看搜索范围外的选中项。';
    }
    if (name === 'list') {
      $('tableBatch').click();
      return '请粘贴型号清单，核对匹配结果后自行确认。';
    }
    if (name === 'filter') {
      if (typeof arg !== 'string' || !arg.trim() || arg.length > 128) throw new Error('请输入产品或分类关键词，最多 128 字。');
      $('tableSearch').value = arg.trim();
      $('tableSearch').oninput();
      $('tableSearch').scrollIntoView({ block: 'nearest' });
      return '找到 ' + matching.length + ' 款，已有勾选未变。';
    }
    throw new Error('不支持该选表操作。');
  }

  function catalogRemoved(id, remove=false) {
    if (table?.catalogId !== id) return false;
    const active = table.kind === 'catalog';
    if (!remove) return active;
    if (!active) { delete table.catalogId; return; }
    table = rowMap = colMap = schema = selection = groups = matching = branches = preview = lookup = null;
    edits.reset();
    heights.reset();
    dirty = false;
    undo.length = redo.length = 0;
    $('tableSources').hidden = false;
    $('tableReplace').hidden = $('tableDesk').hidden = $('tableSaveCenter').hidden = true;
    $('tableCaption').textContent = '资料表已移除，请重新选择产品来源。';
  }
  return { sync, canLeave, openKnowledge, openCatalog, catalogRemoved, assistantContext, applyAssistantPreference, assistantAction };
}
