import { initOrganizer } from './organizer.js';
const kindName = { image: '图片', word: 'Word', pdf: 'PDF', table: '表格', text: '文本' };
const $ = id => document.getElementById(id);
const val = id => $(id).value.trim();
const split = raw => [...new Set(raw.split(/[,，、\n]/).map(s => s.trim()).filter(Boolean))];
const each = (selector, fn) => document.querySelectorAll('#view-kb ' + selector).forEach(fn);

export function initKnowledgeBase({ api, showToast, openFolderPicker, switchMainView, escapeText: h, getConfig, openDaily }) {
  const view = $('view-kb');
  const post = (action, body) => api('/api/kb/' + action, { method: 'POST', body: JSON.stringify(body) });
  const get = (action, params) => api('/api/kb/' + action + '?' + new URLSearchParams(params));
  const refs = new Map();
  let tab = 'plan', state, plan, detail, offset = 0, filters = {};
  let busy = false, dirtyDraft = false, dirtyDoc = false, dirtyPlan = false;
  let auditGeneration = 0, auditTimer;
  const savedHint = $('kbSaveInfo').textContent;
  let batch, nextSection, linkedSource, syncing;
  const back = document.createElement('button');
  back.className = 'link-btn';
  back.id = 'kbBackToOrganizer';
  back.textContent = '← 回到整理中心';
  back.hidden = true;
  back.onclick = () => run(async () => {
    await navigate('organize');
    organizer.returnToSource(linkedSource?.entry);
  });
  $('kbDocName').before(back);
  const organizer = initOrganizer({root:$('kbOrganizer'),api,showToast,escapeText:h,run,
    async openDocument(id, focus, entry) {
      if (!canChangeDocument()) return;
      dirtyDoc = false;
      clearResults();
      $('kbSearchForm').reset();
      linkedSource = { id, focus, entry };
      await navigate('search', linkedSource);
      (view.querySelector('.kb-focus') || $('kbDocName')).scrollIntoView({block:'center'});
    },
    async openWriting(items) {
      const additions = items.filter(ref => !refs.has(ref.id));
      if (refs.size + additions.length > 12) {
        throw new Error(`试写中已有 ${refs.size} 条引文，再增加 ${additions.length} 条将超过 12 条。请减少勾选或先移除旧引文。`);
      }
      for (const ref of additions) refs.set(ref.id, ref);
      if (additions.length) {
        if (val('kbTitle') || val('kbBody')) dirtyDraft = true;
        expirePrompt();
      }
      await navigate('write');
      showToast(additions.length ? `已带入 ${additions.length} 条参数。请核对引文和编号。` : '所选参数已在试写中。', 'ok');
    },
  });

  function notice(text = '', tone = 'error') {
    const el = $('kbFeedback');
    el.textContent = text;
    el.dataset.tone = tone;
    el.hidden = !text;
  }

  async function run(task, message = '', propagate = false) {
    if (busy) return;
    busy = true;
    view.inert = true;
    view.setAttribute('aria-busy', 'true');
    notice(message, 'busy');
    try {
      await task();
      notice();
    } catch (err) {
      notice(err.message);
      if (propagate) throw err;
      showToast(err.message, 'err');
    } finally {
      view.inert = false;
      view.removeAttribute('aria-busy');
      busy = false;
      if (nextSection && view.classList.contains('is-active')) openSection(nextSection);
      else nextSection = '';
    }
  }

  function canLeave(action) {
    if (busy) {
      showToast('请等待知识库处理完成。', 'err');
      return false;
    }
    if (!dirtyDraft && !dirtyDoc && !dirtyPlan && !refs.size && !organizer.hasEdits()) return true;
    return window.confirm(action + '后，未保存的修改和已选引文会丢失。确认继续吗？');
  }

  function resetConsent() {
    for (const id of ['kbPlanText', 'kbPlanVision', 'kbWriteAI']) $(id).checked = false;
    $('kbReuse').checked = false;
    $('kbReuseRow').hidden = true;
    $('kbWrite').textContent = '生成本地提纲';
  }

  function expirePrompt() {
    if ($('kbPromptBox').hidden) return;
    $('kbPrompt').value = '';
    $('kbPromptBox').open = false;
    $('kbPromptBox').hidden = true;
    $('kbPromptStale').hidden = false;
  }

  function problems(lines, danger = false) {
    if (!lines?.length) return '';
    return `<ul class="kb-problems ${danger ? 'kb-error' : ''}">${lines.map(text => `<li>${h(text)}</li>`).join('')}</ul>`;
  }

  function options(categories) {
    return categories.map(c => `<option value="${h(c.name)}">${h(c.name)}</option>`).join('');
  }

  async function loadState(requireSameLibrary = false) {
    const next = await api('/api/kb/state');
    if (requireSameLibrary && state?.kbDir && next.kbDir !== state.kbDir) {
      throw new Error('知识库目录已变化，请保存手头的修改并重新打开知识库。');
    }
    if (state && state.goal !== next.goal) expirePrompt();
    const switched = !!state?.kbDir && next.kbDir !== state.kbDir;
    if (switched) {
      linkedSource = null;
      organizer.reset();
      discardPlan();
      clearDraft();
      $('kbSourceDir').value = '';
      $('kbQuery').value = '';
      $('kbPublicOnly').checked = false;
      $('kbKind').value = '';
      dirtyDoc = false;
      clearResults();
    }
    if (!state || switched || !state.kbDir) {
      resetBatch();
      $('kbScanDirs').value = (next.scanDirs || []).join('\n');
      $('kbBatch').open = !next.total;
      if (!dirtyPlan) $('kbGoal').value = next.goal || '';
      if (!dirtyDraft) {
        $('kbVoice').value = next.voice || '';
        $('kbKeywords').value = next.keywords.join('，');
      }
    }
    if (!batch && !state?.total && next.total) $('kbBatch').open = false;
    state = next;
    resetConsent();
    $('kbSummary').textContent = `${state.total} 份资料 · ${state.publicCount} 份可公开引用`;
    $('kbBrowse').hidden = !state.total;
    $('kbGate').hidden = !!(state.kbDir && state.outputRoot);
    $('kbGateText').textContent = '规划前请先选择' +
      [!state.kbDir && '知识库目录', !state.outputRoot && '默认输出目录'].filter(Boolean).join('和') + '。';
    $('kbPickOutput').hidden = !!state.outputRoot;
    $('kbPlan').disabled = $('kbStructure').disabled = !state.kbDir || !state.outputRoot;
    $('kbScan').disabled = !state.ready;
    const hasPlan = state.categories.length > 0;
    $('kbSavedPlan').hidden = !hasPlan;
    $('kbExample').hidden = hasPlan;
    $('kbSavedCategories').innerHTML = state.categories.map(c =>
      '<p><strong>' + h(c.name) + '</strong><small>' + h(c.description) + '</small></p>').join('');
    $('kbQuestions').innerHTML = state.questions.length ? '<h4>准备资料时可以想一想</h4>' +
      state.questions.map(q => '<p>' + h(q) + '</p>').join('') : '';
    const category = switched ? '' : val('kbCategory');
    $('kbCategoryList').innerHTML = options(state.categories);
    $('kbCategory').innerHTML = '<option value="">全部分类</option>' + options(state.categories);
    if (state.categories.some(c => c.name === category)) $('kbCategory').value = category;
    $('kbReplan').disabled = $('kbPlanText').disabled = $('kbWriteAI').disabled = !state.aiText;
    $('kbPlanVision').disabled = !state.aiVision;
    each('[data-kb-model]', el => {
      const type = el.dataset.kbModel;
      const config = getConfig()?.ai?.[type];
      const enabled = type === 'text' ? state.aiText : state.aiVision;
      let host = '';
      try { host = new URL(config?.baseUrl).hostname; } catch {}
      el.textContent = enabled ? [config?.model || '本机配置的模型', host].filter(Boolean).join(' · ') : '对应模型（尚未配置）';
    });
    updatePlanCount();
    updateRefs();
  }

  async function sync() {
    if (busy) return;
    syncing = run(async () => {
      await loadState();
      if (nextSection) return;
      if (tab === 'organize' && !organizer.pendingDraft()) await organizer.refresh(state);
      if (tab === 'search' && !dirtyDoc) await search(offset, detail?.document.id, linkedSource);
    });
    try { await syncing; } finally { syncing = null; }
  }

  // Navigation from the main workbench may arrive while sync() is loading
  // the active library. Keep the latest destination and never start a scan.
  function openSection(section) {
    if (!['plan','organize','products','conflicts','documents','search','write'].includes(section)) return;
    if (busy) { nextSection = section; return; }
    nextSection = '';
    return run(async () => {
      if (!state) await loadState();
      if (['products','conflicts','documents'].includes(section)) {
        await navigate('organize', section);
        $('kbOrganizer').scrollIntoView({ block: 'start' });
      } else {
        if (section === 'organize') $('kbBatch').open = true;
        await navigate(section);
      }
    });
  }

  async function navigate(name, target) {
    resetConsent();
    tab = name;
    each('[data-kb-tab]', el => el.setAttribute('aria-pressed', el.dataset.kbTab === name));
    each('[data-kb-pane]', el => { el.hidden = el.dataset.kbPane !== name; });
    view.querySelector('.page-scroll').scrollTop = 0;
    if (name === 'organize') {
      if (target || !organizer.pendingDraft()) await organizer.refresh(state, target);
      renderBatch();
    }
    if (name === 'search' && !dirtyDoc) await search(offset, detail?.document.id, target);
    if (name === 'write') updateRefs();
    if (name === 'organize') expirePrompt();
  }

  each('[data-kb-tab], [data-kb-go]', el => el.onclick = () => run(() => navigate(el.dataset.kbTab || el.dataset.kbGo)));
  each('[data-kb-settings]', el => el.onclick = () => {
    switchMainView('settings');
    $('aiTextProvider').scrollIntoView({ block: 'center' });
  });
  $('kbPickOutput').onclick = () => $('btnPickOutput').click();

  function resetBatch() {
    batch = null;
    $('kbProgress').hidden = true;
    $('kbBatchLabel').textContent = '扫描一个或多个资料目录';
    $('kbScanNotes').replaceChildren();
  }
  const dirList = () => [...new Set(val('kbScanDirs').split(/\r?\n/).map(s=>s.trim()).filter(Boolean))];
  function addDir(dir) {
    if (!dir) return;
    resetBatch();
    $('kbScanDirs').value = [...new Set([...dirList(),dir])].join('\n');
  }
  $('kbScanDemo').onclick = () => addDir('products/studio-demo');
  $('kbAddDir').onclick = async () => addDir(await openFolderPicker({title:'添加要扫描的资料目录',initialDir:dirList().at(-1)||''}));
  for (const id of ['kbScanDirs','kbDeep','kbBatchSize']) $(id).addEventListener('input',resetBatch);
  function renderBatch() {
    if (!batch) return;
    const labels = {total:'已扫描',unchanged:'未变化',added:'新增',changed:'改动',duplicates:'重复',missing:'未找到',failed:'异常'};
    $('kbProgress').hidden = false;
    $('kbScanStats').innerHTML = Object.entries(labels).map(([k,label]) =>
      '<span>' + label + '<strong>' + h(batch[k]) + '</strong></span>').join('');
    $('kbScanNotes').innerHTML = [['原件未找到',batch.missingFiles],['解析异常',batch.failures],['其他提示',batch.warnings]]
      .filter(([,items])=>items.length).map(([label,items])=>'<details><summary>'+label+'（最多展示 100 条）</summary>'+
        items.map(item=>'<p>'+h(item)+'</p>').join('')+'</details>').join('');
    const waiting = plan?.scanId === batch.scanId;
    const status = (waiting ? '第 ' + batch.page + ' 批待确认 · ' : '') +
      (batch.remaining ? '还有 ' + batch.remaining + ' 份待预览' : '没有更多待预览资料');
    $('kbBatchLabel').textContent = status;
    $('kbRemaining').textContent = status + '。未勾选的文件可在下次扫描中重新处理。';
    $('kbNextBatch').hidden = !waiting && !batch.remaining;
    $('kbBatchAll').hidden = waiting || !batch.remaining;
    $('kbNextBatch').textContent = waiting ? '回到待确认的资料' : '预览第 ' + (batch.page + 1) + ' 批';
  }
  $('kbScan').onclick = () => run(async()=>{
    if (plan?.scanId && !window.confirm('重新扫描将放弃未确认的这批资料，继续吗？')) return;
    const data = await post('scan',{dirs:dirList(),batchSize:Number(val('kbBatchSize')),verifyContent:$('kbDeep').checked,
      libraryDir:state.kbDir,goal:val('kbGoal')});
    if (plan?.scanId) discardPlan();
    batch = data;
    renderBatch();
  },'正在本机比对目录与已有索引，请保持工作台打开…');
  $('kbBatchAll').onclick = () => run(async()=>{
    if (!batch?.remaining || plan?.scanId === batch.scanId) return;
    if (plan || dirtyDoc) throw new Error('请先保存或取消未确认的规划、资料修改。');
    if (!window.confirm('把剩余 ' + batch.remaining + ' 份候选资料连续分批入库？\n\n仅在本机整理，采用本地分类。新文件和已改动文件均设为内部可见，已改动文件会替换旧索引，相关参数需重新核对。不会改动原件或调用模型。')) return;
    const dialog = document.createElement('dialog');
    dialog.id = 'kbBatchBusy';
    dialog.innerHTML = '<h3>正在分批整理</h3><progress></progress><p></p><button class="btn btn--outline">本批完成后暂停</button>';
    document.body.append(dialog);
    const total = batch.remaining, bar = dialog.querySelector('progress'), stop = dialog.querySelector('button');
    let paused = false, imported = 0, updated = 0;
    function status() {
      bar.max = total;
      bar.value = total - batch.remaining;
      dialog.querySelector('p').textContent = '已入库 ' + imported + ' 份，更新 ' + updated + ' 份，剩余 ' + batch.remaining + ' 份';
    }
    stop.onclick = () => { paused = true; stop.disabled = true; stop.textContent = '等待当前批次完成…'; };
    dialog.oncancel = event => { event.preventDefault(); stop.click(); };
    status();
    dialog.showModal();
    try {
      while (!paused && batch.remaining) {
        const {preview,...stats} = await post('next',{scanId:batch.scanId,libraryDir:state.kbDir,goal:state.goal});
        if (preview) {
          const documents = preview.documents.map(({id,category,tags})=>({id,category,tags,isPublic:false}));
          const saved = await post('commit',{token:preview.token,documents});
          imported += saved.imported;
          updated += saved.updated;
        }
        batch = stats;
        renderBatch();
        status();
      }
    } catch (error) {
      resetBatch();
      throw new Error(error.message + ' 已完成的批次会保留。请重新扫描后继续。');
    } finally {
      dialog.close();
      dialog.remove();
      clearResults();
      await loadState();
      await organizer.refresh(state);
    }
    showToast((batch.remaining ? '已暂停。' : '整理完成。') + '新增 ' + imported + ' 份，更新 ' + updated + ' 份。', 'ok');
  },'正在分批整理…');
  $('kbNextBatch').onclick = () => run(async()=>{
    if (!batch) return;
    if (plan?.scanId !== batch.scanId) {
      if (plan && !window.confirm('将替换建库规划页未保存的方案，继续吗？')) return;
      const {preview,...stats} = await post('next',{scanId:batch.scanId,libraryDir:state.kbDir,goal:val('kbGoal')});
      batch = stats;
      renderBatch();
      if (!preview) return;
      $('kbSourceDir').value = '';
      reviewPlan({...preview,scanId:batch.scanId},'');
    }
    await navigate('plan');
    $('kbReview').scrollIntoView({block:'nearest'});
  },'正在本地提取这一批资料并准备分类建议…');

  // Planning is a preview. The only payload accepted for commit is the user's reviewed subset.
  function discardPlan(committed = false) {
    if (plan && !committed) post('discard', { token: plan.token }).catch(() => {});
    clearRefinement();
    plan = null;
    dirtyPlan = false;
    $('kbIntro').hidden = false;
    $('kbReview').hidden = true;
    for (const id of ['kbDocuments', 'kbCategories', 'kbNotes']) $(id).replaceChildren();
  }

  function useSource(dir) {
    if (!dir || (plan && !window.confirm('更换资料会清除本次规划，继续吗？'))) return false;
    resetConsent();
    discardPlan();
    $('kbSourceDir').value = dir;
    dirtyPlan = true;
    return true;
  }
  $('kbDemo').onclick = () => {
    if (useSource('products/studio-demo')) $('kbGoal').value = '用 DEMO-001 的设计资料回答桌面配色问题，区分型号、配色和适用场景。';
  };
  $('kbDiscard').onclick = () => {
    if (window.confirm('取消这次规划？已保存的资料和原始文件都会保留。')) {
      discardPlan();
      resetConsent();
    }
  };
  $('kbPickSource').onclick = async () => {
    useSource(await openFolderPicker({ title: '选择原始资料目录（会扫描子目录）', initialDir: val('kbSourceDir') }));
  };
  $('kbSourceDir').oninput = () => {
    resetConsent();
    dirtyPlan = true;
    updatePlanCount();
  };
  $('kbGoal').oninput = () => { dirtyPlan = true; resetConsent(); };
  $('kbPlanText').onchange = event => {
    $('kbReuseRow').hidden = !event.target.checked || !state.categories.length;
    $('kbReuse').disabled = false;
    $('kbReuse').checked = false;
  };

  function categories() {
    return Array.from($('kbCategories').children, row => ({
      name: row.querySelector('[data-category-name]').value.trim(),
      description: row.querySelector('[data-description]').value.trim(),
    }));
  }

  function addCategory({ name = '', description = '' } = {}) {
    const row = document.createElement('div');
    row.className = 'kb-category';
    row.innerHTML = `<input class="input" data-category-name aria-label="分类名称" maxlength="40" placeholder="分类名" value="${h(name)}" />
      <input class="input" data-description aria-label="分类说明" maxlength="500" placeholder="归入哪些资料" value="${h(description)}" />
      <button class="link-btn" aria-label="移除此分类">移除</button>`;
    const field = row.querySelector('[data-category-name]');
    let current = name;
    field.oninput = () => {
      const next = field.value.trim();
      each('[data-doc-category]', input => { if (input.value === current) input.value = next; });
      current = next;
      $('kbCategoryList').innerHTML = options(categories());
    };
    row.querySelector('button').onclick = () => {
      expirePlanPrompt();
      if (current) each('[data-doc-category]', input => { if (input.value === current) input.value = '未分类'; });
      row.remove();
      $('kbCategoryList').innerHTML = options(categories());
    };
    $('kbCategories').append(row);
    if (!name) field.focus();
  }
  $('kbAddCategory').onclick = () => addCategory();

  function countBox(id, count, total) {
    $(id).checked = !!total && count === total;
    $(id).indeterminate = count > 0 && count < total;
    $(id).disabled = !total;
  }

  function updatePlanCount() {
    if (!plan) return;
    if (plan.structureOnly) {
      $('kbSelectedCount').textContent = '仅保存分类、目标和问题';
      $('kbCommit').disabled = !state.outputRoot || !state.kbDir;
      return;
    }
    let total = 0, selected = 0, isPublic = 0;
    each('[data-include]', el => {
      const row = el.closest('.kb-document');
      const include = el.checked && !el.disabled;
      if (!el.disabled) total++;
      row.querySelectorAll('[data-public], [data-doc-category], [data-tags]').forEach(input => { input.disabled = !include; });
      if (include) {
        selected++;
        if (row.querySelector('[data-public]').checked) isPublic++;
      }
    });
    countBox('kbAllSelected', selected, total);
    countBox('kbAllPublic', isPublic, selected);
    const changed = val('kbSourceDir') !== plan.dir;
    $('kbSelectedCount').textContent = changed ? '目录有变化，请重新扫描' : `已选 ${selected} / ${total} 份 · ${isPublic} 份可公开`;
    $('kbCommit').disabled = changed || !selected || !state.outputRoot || !state.kbDir;
  }

  $('kbAllSelected').onchange = event => {
    each('[data-include]:enabled', el => { el.checked = event.target.checked; });
    updatePlanCount();
  };
  $('kbAllPublic').onchange = event => {
    each('#kbDocuments [data-public]:enabled', el => { el.checked = event.target.checked; });
    updatePlanCount();
  };
  $('kbDocuments').onchange = updatePlanCount;

  function reviewPlan(data, dir) {
    plan = { ...data, dir };
    dirtyPlan = true;
    $('kbIntro').hidden = true;
    $('kbReview').hidden = false;
    $('kbReviewTitle').textContent = data.structureOnly ? '核对分类与资料需求' :
      data.scanId ? '第 ' + batch.page + ' 批 · 确认入库内容' : '确认入库内容';
    $('kbCommit').textContent = data.structureOnly ? '保存分类规划' : '确认入库';
    $('kbStructureNote').hidden = !data.structureOnly;
    for (const id of ['kbChecks', 'kbFileNote', 'kbDocuments']) $(id).hidden = data.structureOnly;
    $('kbPlanMode').textContent = ({ ai: '内置文字模型规划', external: '外部网页 AI 规划' })[data.mode] || '本地规则规划';
    clearRefinement();
    $('kbNotes').innerHTML = problems(data.warnings) + (data.questions.length ?
      `<details><summary>入库前可以想一想（${data.questions.length} 个问题）</summary>${data.questions.map(q => `<p>${h(q)}</p>`).join('')}</details>` : '');
    $('kbCategories').replaceChildren();
    data.categories.forEach(addCategory);
    $('kbCategoryList').innerHTML = options([...data.categories, ...state.categories]);
    $('kbDocuments').innerHTML = data.documents.map((doc, i) => `
      <article class="kb-document">
        <div class="kb-row">
          <label><input data-include="${i}" type="checkbox" ${doc.duplicate ? 'disabled' : 'checked'} />${h(doc.name)}</label>
          ${doc.duplicate ? '<span class="kb-tag">重复，跳过</span>' : '<label><input type="checkbox" data-public />可公开引用</label>'}
        </div>
        <details>
          <summary>${h(kindName[doc.kind])} · ${h(doc.partsCount)} 段 · 预览</summary>
          <p>${h(doc.preview || '没有文本摘录')}</p>
        </details>
        ${problems(doc.warnings)}
        ${doc.duplicate ? '' : `<div class="kb-pair">
          <input class="input" data-doc-category aria-label="资料分类" list="kbCategoryList" maxlength="40" value="${h(doc.category)}" />
          <input class="input" data-tags aria-label="资料标签" placeholder="添加标签，用逗号分隔" value="${h(doc.tags.join('，'))}" />
        </div>`}
      </article>`).join('') || '<p>没有可入库的资料，请检查目录或文件类型。</p>';
    updatePlanCount();
    $('kbReview').scrollIntoView({ block: 'nearest' });
  }

  $('kbStructure').onclick = () => startPlan(true);
  $('kbPlan').onclick = () => startPlan(false);
  function startPlan(structureOnly) {
    const sourceDir = val('kbSourceDir');
    if (!structureOnly && !sourceDir) return showToast('请先选择原始资料目录。', 'err');
    if (structureOnly && !val('kbGoal')) return showToast('请先写下你的建库目标。', 'err');
    if (plan && !window.confirm('将替换当前未保存的方案，继续吗？')) return;
    const body = { structureOnly, sourceDir: structureOnly ? '' : sourceDir, goal: val('kbGoal'),
      useAI: $('kbPlanText').checked, useVision: !structureOnly && $('kbPlanVision').checked,
      categoryNames: $('kbReuse').checked ? state.categories.map(c => c.name) : [] };
    resetConsent();
    run(async () => reviewPlan(await post('plan', body), sourceDir), structureOnly ?
      '正在根据目标规划分类…' : '正在读取资料、整理分类，请保持工作台打开…');
  }

  function clearRefinement() {
    $('kbRefine').open = false;
    $('kbFeedbackText').value = '';
    expirePlanPrompt();
  }
  function expirePlanPrompt() {
    $('kbExternal').hidden = true;
    $('kbPlanPrompt').value = '';
    $('kbPlanAnswer').value = '';
  }
  for (const id of ['kbDocuments','kbCategories','kbGoal','kbFeedbackText','kbSourceDir','kbAllSelected']) {
    $(id).addEventListener('input', expirePlanPrompt);
  }
  function revise(action) {
    if (!plan || (!plan.structureOnly && plan.dir !== val('kbSourceDir'))) return showToast('请重新扫描资料。', 'err');
    const selectedIds = [], publicIds = new Set();
    const unchanged = new Map();
    each('[data-include]:enabled:not(:checked)', input => {
      const row = input.closest('.kb-document');
      unchanged.set(plan.documents[Number(input.dataset.include)].id, {
        category: row.querySelector('[data-doc-category]').value,
        tags: row.querySelector('[data-tags]').value,
      });
    });
    each('[data-include]:checked', input => {
      const id = plan.documents[Number(input.dataset.include)].id;
      selectedIds.push(id);
      if (input.closest('.kb-document').querySelector('[data-public]').checked) publicIds.add(id);
    });
    if (!plan.structureOnly && !selectedIds.length) return showToast('请先选择需要调整分类的资料。', 'err');
    const files = selectedIds.length ? '选中的 ' + selectedIds.length + ' 份文件名和摘录、' : '';
    if (action === 'model' && !window.confirm('将' + files + '建库目标、分类名和补充意见发送给已配置的文字模型，替换当前分类和标签？')) return;
    const request = { token: plan.token, selectedIds, action, goal: val('kbGoal'), feedback: val('kbFeedbackText'),
      categoryNames: categories().map(c => c.name).filter(Boolean), useAI: action === 'model',
      response: action === 'import' ? val('kbPlanAnswer') : undefined };
    run(async () => {
      const result = await post('replan', request);
      if (action === 'prompt') {
        $('kbExternal').hidden = false;
        $('kbPlanPrompt').value = result.prompt;
        return;
      }
      const kept = new Set(Array.from(unchanged.values(), item => item.category.trim()));
      for (const c of categories()) {
        if (kept.has(c.name) && !result.categories.some(next => next.name === c.name)) result.categories.push(c);
      }
      reviewPlan({...result,scanId:plan.scanId}, plan.dir);
      each('[data-include]:enabled', input => {
        const id = result.documents[Number(input.dataset.include)].id;
        const row = input.closest('.kb-document');
        const saved = unchanged.get(id);
        if (saved) {
          row.querySelector('[data-doc-category]').value = saved.category;
          row.querySelector('[data-tags]').value = saved.tags;
        }
        input.checked = selectedIds.includes(id);
        row.querySelector('[data-public]').checked = publicIds.has(id);
      });
      updatePlanCount();
      showToast('已调整分类，公开范围仍由你确认。', 'ok');
    }, '正在准备分类方案…');
  }
  $('kbReplan').onclick = () => revise('model');
  $('kbGetPrompt').onclick = () => revise('prompt');
  $('kbImportPlan').onclick = () => revise('import');
  $('kbCopyPlan').onclick = () => copy(val('kbPlanPrompt'));

  function tagValues(raw, name) {
    const tags = split(raw);
    if (tags.length > 12 || tags.some(s => s.length > 32)) throw new Error(name + '最多 12 个标签，每个不超过 32 字。');
    return tags;
  }

  $('kbCommit').onclick = () => run(async () => {
    if (plan?.structureOnly) {
      const result = await post('commit', { token: plan.token, goal: val('kbGoal'), categories: categories() });
      discardPlan(true);
      await loadState();
      showToast('已保存 ' + result.saved + ' 个分类。准备好资料后即可扫描。', 'ok');
      return;
    }
    if (!plan || plan.dir !== val('kbSourceDir')) throw new Error('原始资料目录已变，请重新扫描。');
    if (dirtyDoc && !window.confirm('入库后会重新加载检索结果，放弃未保存的资料修改吗？')) return;
    const documents = [];
    each('[data-include]:checked', input => {
      const doc = plan.documents[Number(input.dataset.include)];
      const row = input.closest('.kb-document');
      documents.push({
        id: doc.id, category: row.querySelector('[data-doc-category]').value.trim(),
        tags: tagValues(row.querySelector('[data-tags]').value, doc.name),
        isPublic: row.querySelector('[data-public]').checked,
      });
    });
    const result = await post('commit', { token: plan.token, goal: val('kbGoal'), categories: categories(), documents });
    const incremental = !!plan.scanId;
    discardPlan(true);
    dirtyDoc = false;
    clearResults();
    $('kbSearchForm').reset();
    await loadState();
    await navigate(incremental ? 'organize' : 'search');
    showToast(`入库 ${result.imported} 份，更新 ${result.updated} 份，跳过 ${result.skipped} 份。`, 'ok');
  }, '正在写入本机索引…');

  // The search selection lives across filters and pages. Authority is rechecked on the server.
  function pager(id, total, from, fn) {
    const el = $(id);
    el.replaceChildren();
    if (total <= 40) return;
    const button = (label, next) => {
      const b = document.createElement('button');
      b.className = 'btn btn--outline btn--xs';
      b.textContent = label;
      b.disabled = next < 0 || next >= total;
      b.onclick = () => run(() => fn(next));
      return b;
    };
    el.append(button('上一页', from - 40), `${from + 1}–${Math.min(from + 40, total)} / ${total}`, button('下一页', from + 40));
  }

  function clearResults() {
    detail = null;
    offset = 0;
    $('kbDetail').hidden = true;
    $('kbSourceEmpty').hidden = false;
    $('kbTotal').textContent = '检索结果';
    for (const id of ['kbResults', 'kbPage', 'kbParts', 'kbPartPage']) $(id).replaceChildren();
    $('kbImage').removeAttribute('src');
  }

  function canChangeDocument() {
    return !dirtyDoc || window.confirm('资料分类、标签或公开范围尚未保存，放弃修改并继续吗？');
  }

  async function search(from = 0, preferred = '', linked = null) {
    if (!canChangeDocument()) return;
    const query = { q: val('kbQuery'), kind: val('kbKind'), category: val('kbCategory'), publicOnly: $('kbPublicOnly').checked ? '1' : '0' };
    if (linked) Object.assign(query, { document: linked.id, q: '', kind: '', category: '', publicOnly: '0' });
    const data = state?.kbDir ? await get('search', { ...query, offset: from }) : { total: 0, items: [] };
    clearResults();
    dirtyDoc = false;
    linkedSource = linked;
    back.hidden = !linked;
    filters = query;
    if (from && !data.items.length && data.total) return search(0);
    offset = from;
    $('kbTotal').textContent = linked ? '档案关联原件' : `找到 ${data.total} 份资料`;
    const box = $('kbResults');
    box.innerHTML = data.items.map(d => `
      <button class="kb-result" data-kb-doc="${h(d.id)}">
        <strong>${h(d.name)}</strong>
        <span class="kb-tag" data-public="${!!d.isPublic}" data-stale="${!!d.stale}">${d.stale ? '需重扫' : d.isPublic ? '可公开' : '内部'}</span>
        <small>${h(kindName[d.kind])} · ${h(d.category)} · ${h(d.partsCount)} 段 ${h(d.tags.join(' · '))}</small>
        <span class="kb-snippet">${h(d.preview)}</span>
      </button>`).join('');
    if (!data.items.length) {
      box.textContent = state?.total ? '没有匹配的资料，试试缩短搜索词或放宽筛选条件。' : '还没有资料。请在「建库规划」中先扫描，再确认入库。';
      return;
    }
    box.scrollTop = 0;
    pager('kbPage', data.total, offset, n => search(n));
    await showDocument(data.items.find(d => d.id === preferred)?.id || data.items[0].id, 0, query.q, linked?.focus);
  }

  async function showDocument(id, from = 0, q = filters.q, focus = '') {
    if (!canChangeDocument()) return;
    const data = await get('document', { id, offset: from, q, focus });
    if (q && !data.total) return showDocument(id, 0, '');
    const doc = data.document;
    dirtyDoc = false;
    detail = data;
    each('[data-kb-doc]', el => el.setAttribute('aria-pressed', el.dataset.kbDoc === id));
    $('kbSourceEmpty').hidden = true;
    $('kbDetail').hidden = false;
    $('kbDocName').textContent = doc.name;
    $('kbPath').textContent = doc.sourcePath;
    $('kbImage').hidden = doc.kind !== 'image' || !!doc.stale;
    if (!$('kbImage').hidden) {
      $('kbImage').alt = doc.name;
      $('kbImage').src = '/api/kb/image?' + new URLSearchParams({ id });
    } else $('kbImage').removeAttribute('src');
    const notes = [...doc.warnings];
    if (doc.stale) notes.unshift('原文件有变化或已移走，请重新扫描后再引用。');
    else if (!doc.isPublic) notes.unshift('仅供内部查阅。如有公开授权，勾选可公开引用并保存后即可选取引文。');
    $('kbDocNotes').innerHTML = problems(notes);
    $('kbEditCategory').value = doc.category;
    $('kbEditTags').value = doc.tags.join('，');
    $('kbEditPublic').checked = doc.isPublic;
    const box = $('kbParts');
    const matching = q && data.total < doc.partsCount;
    box.innerHTML = (matching ? '<button class="link-btn" id="kbShowAll">显示全部原文</button>' : '') +
      data.parts.map(p => `<div class="kb-part${p.id === focus ? ' kb-focus' : ''}">
        <label><input type="checkbox" data-kb-part="${h(p.id)}" ${refs.has(p.id) ? 'checked' : ''}
          ${doc.stale || !doc.isPublic || p.blocked ? 'disabled' : ''} />${h(p.location)}</label>
        ${p.blocked ? '<small>' + h(p.blocked) + '</small>' : ''}
        <p>${h(p.text)}</p></div>`).join('');
    if (!data.parts.length) box.textContent = '该资料没有可引用的文本。';
    if (matching) $('kbShowAll').onclick = () => run(() => showDocument(id, 0, ''));
    box.scrollTop = 0;
    pager('kbPartPage', data.total, data.offset, n => showDocument(id, n, q));
  }

  $('kbSearchForm').onsubmit = e => { e.preventDefault(); run(() => search()); };
  for (const id of ['kbKind', 'kbCategory', 'kbPublicOnly']) $(id).onchange = () => run(() => search());
  $('kbResults').onclick = e => {
    const item = e.target.closest('[data-kb-doc]');
    if (item) run(() => showDocument(item.dataset.kbDoc));
  };
  for (const id of ['kbEditPublic', 'kbEditCategory', 'kbEditTags']) $(id).oninput = () => {
    dirtyDoc = true;
    if (id === 'kbEditPublic') each('[data-kb-part]', box => {
      box.disabled = !detail.document.isPublic || !$(id).checked || !!detail.document.stale ||
        !!detail.parts.find(part => part.id === box.dataset.kbPart)?.blocked;
    });
  };

  async function changeDocument(remove) {
    const { id, name } = detail.document;
    const affectsRefs = remove || !$('kbEditPublic').checked;
    const linked = [...refs.values()].filter(ref => ref.docId === id);
    if (remove && !window.confirm(`移除「${name}」的索引？原文件会保留。`)) return;
    if (linked.length && affectsRefs && !window.confirm('这份资料的引文将从试写中移除，正文中的引用编号需要重新核对。继续吗？')) return;
    if (remove) await post('remove', { id });
    else await post('edit', {
      id, category: val('kbEditCategory'), tags: tagValues(val('kbEditTags'), name), isPublic: $('kbEditPublic').checked,
    });
    if (affectsRefs) removeRefs(linked);
    dirtyDoc = false;
    await loadState();
    await search(offset, remove ? '' : id, remove ? null : linkedSource);
    showToast(remove ? '已移除索引，原文件未改动。' : '资料信息已保存。', 'ok');
  }
  $('kbEdit').onclick = () => run(() => changeDocument(false));
  $('kbRemove').onclick = () => run(() => changeDocument(true));

  function removeRefs(items) {
    if (!items.length) return;
    const before = [...refs.keys()];
    for (const item of items) refs.delete(item.id);
    const after = [...refs.keys()];
    // Renumber by stable source ID in one pass, never by simple string replacement.
    for (const id of ['kbTitle', 'kbBody']) {
      const field = $(id);
      field.value = field.value.replace(/[［\[]([^\]］\r\n]*)[\]］]/gu, (original, raw) => {
        const token = raw.normalize('NFKC').trim();
        if (!/^[1-9]\d*$/.test(token)) return original;
        const index = after.indexOf(before[Number(token) - 1]);
        return index < 0 ? '[待补出处]' : '[' + (index + 1) + ']';
      });
    }
    if (val('kbBody') || val('kbTitle')) {
      dirtyDraft = true;
      $('kbSaveInfo').textContent = '已调整引文编号。请核对标题和正文中的出处。';
    }
    expirePrompt();
    resetConsent();
    updateRefs();
  }

  function changeRef(part, checked) {
    if (checked && refs.size >= 12) {
      showToast('一次最多引用 12 段，请先移除不需要的片段。', 'err');
      return false;
    }
    if (!checked) {
      if ((val('kbBody') || val('kbTitle')) && !window.confirm('移除后会重排引文编号，失去依据的位置将标为 [待补出处]。继续吗？')) return false;
      removeRefs([part]);
      return true;
    }
    refs.set(part.id, { ...part, docId: part.docId ?? detail.document.id, name: part.name ?? detail.document.name });
    if (val('kbBody')) dirtyDraft = true;
    expirePrompt();
    resetConsent();
    updateRefs();
    return true;
  }

  $('kbParts').onchange = ({ target }) => {
    const part = detail.parts.find(p => p.id === target.dataset.kbPart);
    if (part && !changeRef(part, target.checked)) target.checked = !target.checked;
  };
  $('kbEvidence').onclick = ({ target }) => {
    const ref = refs.get(target.dataset.removeRef);
    if (ref) changeRef(ref, false);
  };

  function updateRefs() {
    $('kbRefCount').textContent = refs.size;
    $('kbEvidenceTitle').textContent = `已选引文 ${refs.size} / 12`;
    $('kbToWrite').textContent = `带入试写（${refs.size}）`;
    $('kbToWrite').disabled = !refs.size;
    $('kbEvidence').innerHTML = [...refs.values()].map((ref, i) => `
      <div class="kb-ref"><div class="kb-row">
        <details><summary>[${i + 1}] ${h(ref.name)} · ${h(ref.location)}</summary>
          <p>${h(ref.text)}</p></details>
        <button class="link-btn" data-remove-ref="${h(ref.id)}">移除</button>
      </div></div>`).join('') || '<p class="kb-note">从可公开的资料中勾选 1 至 12 段，写作时按 [1]、[2] 标明出处。</p>';
    each('[data-kb-part]', el => { el.checked = refs.has(el.dataset.kbPart); });
    $('kbWrite').disabled = refs.size === 0 || !state?.ready;
    scheduleAudit();
  }

  // Explicit consent applies only to the next write operation. Auditing stays local.
  function writingRequest() {
    return {
      sourceIds: [...refs.keys()], direction: val('kbDirection'), opinion: val('kbOpinion'),
      voice: val('kbVoice'), keywords: split(val('kbKeywords')), useAI: false,
    };
  }

  function draftRequest() {
    return { ...writingRequest(), title: val('kbTitle'), body: val('kbBody') };
  }

  $('kbOpenDaily').onclick = () => {
    if (!refs.size) return showToast('请先选择可公开的引文或已采信参数。', 'err');
    resetConsent();
    openDaily({ ...draftRequest(), aiGenerated: $('kbMode').textContent === 'AI 初稿',
      refs: [...refs.values()].map(({ id, name, location, text }) => ({ id, name, location, text })) });
  };

  function displayAudit(audit) {
    $('kbCount').textContent = `正文 ${val('kbBody').length} 字 · 限制词 ${audit.count} / 2 次`;
    $('kbAudit').innerHTML = problems(audit.issues, true) + problems(audit.warnings) ||
      '<p class="kb-ok">未发现规则问题。请再核对事实、原文编号和个人观点。</p>';
    $('kbCopy').disabled = !!audit.issues.length;
    $('kbSave').disabled = !!audit.issues.length || !state?.outputRoot;
  }

  function scheduleAudit() {
    clearTimeout(auditTimer);
    const generation = ++auditGeneration;
    const data = draftRequest();
    $('kbCount').textContent = `正文 ${data.body.length} 字`;
    $('kbCopy').disabled = $('kbSave').disabled = true;
    const errors = [];
    if ((data.title + '\n' + data.body).normalize('NFKC').includes('[待补出处]')) {
      errors.push('部分引文已移除。请逐处核对 [待补出处]，改用有效编号或删除失去依据的表述，再复制或保存。');
    }
    if (data.body.length > 20000) errors.push('正文超过 20,000 字，请删减或拆成多篇。');
    if (data.title.length > 200) errors.push('标题超过 200 字，请缩短。');
    if (data.keywords.length > 12 || data.keywords.some(s => s.length > 50)) errors.push('限制词最多 12 个，每个不超过 50 字。');
    if (errors.length) {
      $('kbAudit').innerHTML = problems(errors, true);
      return;
    }
    if (!data.sourceIds.length || (!data.title && !data.body)) {
      $('kbAudit').textContent = (data.body || data.title) ? '请先选择可公开的引文。完成复核后才能复制或保存文稿。' :
        '选好引文并填写正文后，自动检查引用编号、限制词和常见套话。';
      return;
    }
    $('kbAudit').textContent = '正在本机复核…';
    auditTimer = setTimeout(async () => {
      try {
        const audit = await post('audit', data);
        if (generation === auditGeneration) displayAudit(audit);
      } catch (err) {
        if (generation === auditGeneration) {
          expirePrompt();
          $('kbAudit').innerHTML = problems([err.message], true);
        }
      }
    }, 350);
  }

  function clearDraft() {
    refs.clear();
    dirtyDraft = false;
    $('kbMode').textContent = '';
    $('kbWriteNotes').replaceChildren();
    $('kbPromptBox').hidden = true;
    $('kbPromptStale').hidden = true;
    for (const id of ['kbBody', 'kbTitle', 'kbDirection', 'kbOpinion', 'kbPrompt']) $(id).value = '';
    $('kbVoice').value = state?.voice || '';
    $('kbKeywords').value = (state?.keywords || []).join('，');
    $('kbSaveInfo').textContent = savedHint;
    resetConsent();
    updateRefs();
  }
  $('kbClear').onclick = () => {
    if (window.confirm('清空本次试写和引文选择？已保存的稿件与写作偏好会保留。')) clearDraft();
  };
  $('kbWriteAI').onchange = e => {
    $('kbWrite').textContent = e.target.checked ? '依据引文生成初稿' : '生成本地提纲';
  };
  for (const id of ['kbBody', 'kbTitle', 'kbDirection', 'kbOpinion', 'kbVoice', 'kbKeywords']) {
    $(id).oninput = () => {
      dirtyDraft = true;
      if (id !== 'kbTitle' && id !== 'kbBody') expirePrompt();
      $('kbSaveInfo').textContent = savedHint;
      resetConsent();
      scheduleAudit();
    };
  }

  $('kbWrite').onclick = () => {
    if ((val('kbTitle') || val('kbBody')) && !window.confirm('生成后将替换当前标题和正文，继续吗？')) return;
    const data = { ...writingRequest(), useAI: $('kbWriteAI').checked };
    resetConsent();
    run(async () => {
      const result = await post('write', data);
      $('kbTitle').value = result.title;
      $('kbBody').value = result.body;
      $('kbMode').textContent = result.mode === 'ai' ? 'AI 初稿' : '本地提纲';
      $('kbPromptBox').hidden = !result.prompt;
      $('kbPromptStale').hidden = true;
      $('kbPromptBox').open = false;
      $('kbPrompt').value = result.prompt || '';
      const reviewed = new Set([...result.audit.issues, ...result.audit.warnings]);
      $('kbWriteNotes').innerHTML = problems(result.warnings.filter(s => !reviewed.has(s)));
      $('kbSaveInfo').textContent = savedHint;
      dirtyDraft = true;
      scheduleAudit();
      $('kbTitle').scrollIntoView({ block: 'nearest' });
    }, data.useAI ? '正在依据你选中的原文试写…' : '正在本地整理提纲…');
  };

  $('kbSave').onclick = () => run(async () => {
    const data = draftRequest();
    const saved = await post('save', data);
    dirtyDraft = false;
    state.voice = data.voice;
    state.keywords = data.keywords;
    $('kbSaveInfo').textContent = '已保存到 ' + saved.path;
    showToast('文稿、出处与写作偏好已保存。', 'ok');
  }, '正在保存文稿…');

  async function copy(text) {
    if (!text) return showToast('暂无可复制的内容。');
    try {
      await navigator.clipboard.writeText(text);
      showToast('已复制到剪贴板。', 'ok');
    } catch {
      showToast('浏览器未允许复制，请选中文字后按 Ctrl+C。', 'err');
    }
  }
  $('kbCopyPath').onclick = () => copy(detail.document.sourcePath);
  $('kbCopy').onclick = () => copy([val('kbTitle'), val('kbBody')].filter(Boolean).join('\n\n'));
  $('kbCopyPrompt').onclick = () => copy(val('kbPrompt'));

  window.addEventListener('beforeunload', event => {
    if (busy || dirtyPlan || dirtyDraft || dirtyDoc || organizer.hasEdits()) {
      event.preventDefault();
      event.returnValue = true;
    }
  });

  function assistantContext() {
    const names = { plan: '建库规划', organize: '整理中心', search: '检索原文', write: '资料试写' };
    const title = '知识库 · ' + names[tab];
    const suggestions = [];
    if (busy || !state?.kbDir) return { title, summary: busy ? '正在处理知识库' : '请先选择知识库目录', suggestions };
    const summary = [state.total + ' 份资料', state.publicCount + ' 份可公开引用'];
    if (refs.size) summary.push('已选 ' + refs.size + ' 段引文');
    if (dirtyDoc || dirtyDraft || dirtyPlan || organizer.hasEdits()) summary.push('有待处理的修改');
    // Offer only a successful search phrase. Do not save excerpts, document
    // identifiers, filters, publication rights or an in-progress query.
    const value = val('kbQuery');
    if (tab === 'search' && !linkedSource && detail && value && value === filters.q &&
        !/价|成本|毛利|利润|采购|供应商|客户|电话|联系人|地址|内部|密码|密钥|price|supplier|customer|secret|token|password|cost|[\\/@]/i.test(value)) {
      suggestions.push({ kind: 'search', label: '常用检索 · ' + value.slice(0, 24), value });
    }
    return { title, summary: summary.join(' · '), suggestions };
  }

  async function assistantAction(name, arg) {
    // The main navigation starts sync() before dispatching the requested action.
    // Wait only for that read. Never queue an action behind a user edit or scan.
    if (syncing) await syncing;
    if (busy) throw new Error('知识库正在处理资料，请稍后重试。');
    if (!view.classList.contains('is-active')) throw new Error('请先打开知识库。');
    if (!['search', 'products', 'conflicts'].includes(name)) throw new Error('不支持该知识库操作。');
    const term = typeof arg === 'string' ? arg.trim().replace(/\s+/g, ' ') : '';
    if (name === 'search') {
      if (!term || term.length > 128 || term.split(' ').length > 8) throw new Error('请输入 1 至 8 个检索词，合计最多 128 字。');
      if (dirtyDoc) throw new Error('当前资料的分类、标签或公开范围尚未保存，请先处理修改。');
    } else {
      const pending = organizer.pendingDraft();
      if (pending) throw new Error(pending);
    }
    resetConsent();
    let result;
    await run(async () => {
      await loadState(true);
      if (!state.kbDir) throw new Error('请先选择知识库目录。');
      if (!view.classList.contains('is-active')) throw new Error('页面已切换，请回到知识库后重试。');
      if (name === 'search') {
        $('kbQuery').value = term;
        offset = 0;
        await navigate('search');
        const limited = val('kbKind') || val('kbCategory') || $('kbPublicOnly').checked;
        result = $('kbTotal').textContent + (limited ? '，已保留当前筛选条件。' : '。');
      } else {
        await navigate('organize', name);
        $('kbOrganizer').scrollIntoView({ block: 'start' });
        result = name === 'conflicts' ? '已打开冲突核对，尚未采信任何新参数。' : '已打开产品档案。';
      }
    }, '正在本机查找…', true);
    return result;
  }

  function applyAssistantPreference(item) {
    if (item?.scope !== 'kb' || item.kind !== 'search' || item.enabled === false) throw new Error('请选择可用的知识库检索记忆。');
    return assistantAction('search', item.value);
  }

  return { sync, canLeave, resetConsent, openSection, assistantContext, applyAssistantPreference, assistantAction };
}
