import { initMaterial, localGallery, localURL } from './daily-material.js';

// One editable copy per platform. Review tokens stay inside the open preview dialog.
const platforms = {
  xiaohongshu: { label: '小红书', format: '图文笔记', extra: '话题与封面副文', hint: '#话题，可选' },
  sohu: { label: '搜狐号', format: '资讯文章', extra: '文章摘要', hint: '用一两句话概括主要内容，可选' },
  zhihu: { label: '知乎', format: '专栏文章', extra: '文末补充', hint: '补充说明或图注，可选。通过接口提交时将附在文末。' },
};
const comments = { all: '所有人可评论', nobody: '不允许评论', followee: '我关注的人可评论', censor: '只显示我筛选的评论', follower: '关注我的人可评论' };
const states = {
  scheduled: '等待提醒', ready: '待发布', sending: '提交中', submitted: '平台审核中', published: '已发布',
  unknown: '待核实', rejected: '被退回', failed: '提交失败', cancelled: '已取消', invalid: '已失效',
};
const directions = ['看图识细节', '场景推荐', '选购避坑', '产品介绍', '技术科普', '选购指南', '产品对比', '使用教程', '痛点解决', '行业知识'];
const map = (items, fn) => items.map(fn).join('');
const split = value => [...new Set(value.split(/[,，、;；\n]/).map(s => s.trim()).filter(Boolean))];
const when = value => value ? new Date(value).toLocaleString('zh-CN', { hour12: false, dateStyle: 'medium', timeStyle: 'short' }) : '立即入队';
const allow = ok => ok ? '' : 'disabled';
const isApi = item => item.channel === 'zhihu-api';
const channels = item => item.demo ? '演示 · 仅导出' : isApi(item) ? '知乎授权接口' : '网页辅助发布';
const isPending = item => ['ready', 'scheduled'].includes(item.state);
const canRecord = item => !item.demo && (['submitted', 'unknown'].includes(item.state) || (!isApi(item) && item.state === 'ready'));
function badge(status) {
  const key = Object.hasOwn(states, status) ? status : 'invalid';
  return `<span class="dy-badge" data-status="${key}">${states[key]}</span>`;
}

export function initDaily({ root, api, showToast, escapeText: h, switchMainView, getConfig }) {
  const $ = id => root.querySelector('#daily' + id);
  const all = selector => [...root.querySelectorAll(selector)];
  const value = id => $(id).value.trim();
  const post = (action, data) => api('/api/daily/' + action, { method: 'POST', body: JSON.stringify(data) });
  const note = text => `<p class="dy-note">${h(text)}</p>`;
  const flags = (items, tone = 'warn') => items?.length
    ? `<ul class="dy-flags" data-tone="${tone}">${map([...new Set(items)], msg => `<li>${h(msg)}</li>`)}</ul>` : '';
  const dateValue = () => {
    if (!$('Later').checked) return '';
    const ms = $('Schedule').value ? new Date($('Schedule').value).getTime() : NaN;
    if (!Number.isFinite(ms) || ms <= Date.now()) throw new Error('请设置将来的提醒时间，或取消定时提醒。');
    return new Date(ms).toISOString();
  };
  const drafts = new Map();
  let current = 'xiaohongshu', state, busy = false, checking = false, syncVersion = 0, auditVersion = 0;
  let auditTimer, audit, queueMode = false, firstSync = true, draftCounter = 0;
  const chosen = () => state?.platforms.find(p => p.id === current);
  const hasOutput = () => state?.hasOutput && !!getConfig()?.paths?.outputRoot;
  const canSubmit = () => current === 'zhihu' && state?.account?.ready && !draft().article.demo && !draft().article.local?.photos.length;
  const inputLimits = () => current === 'xiaohongshu' ? [40, 100] : [value('Channel') === 'zhihu-api' ? 100 : 200, 1000];

  root.innerHTML = `
    <header class="dy-line dy-title">
      <h2>内容创作与发布</h2>
      <div class="dy-actions"><button class="btn btn--outline btn--sm" id="dailyAccounts">平台与授权</button></div>
    </header>
    <nav class="dy-nav" aria-label="发文流程">
      <button id="dailyCompose" aria-pressed="true">写稿与审核</button>
      <button id="dailyQueue" aria-pressed="false">发布队列 <span id="dailyCount" hidden></span></button>
    </nav>
    <p class="dy-status" role="status" id="dailyStatus" hidden></p>
    <div id="dailyDesk" class="dy-stack">
      <div class="dy-platforms" aria-label="选择目标平台">
        ${map(Object.entries(platforms), ([id,p]) => `<button data-daily-platform="${id}" aria-pressed="${current === id}">
          <span class="dy-dot"></span><b>${p.label}</b><span>${p.format}</span><small></small></button>`)}
      </div>
      <div class="dy-grid">
        <section class="card dy-stack" id="dailyEditor">
          <div class="dy-line">
            <h3 id="dailySource"></h3>
            <div class="dy-actions">
              <button class="btn btn--outline btn--sm" id="dailyToKb">从知识库选取</button>
              <button class="btn btn--outline btn--sm" id="dailyDemo">试用示例</button>
              <button class="btn btn--ghost btn--sm" id="dailyReset">新建</button>
            </div>
          </div>
          <p class="dy-note" id="dailySourceHelp"></p>
          <div class="dy-material dy-stack" id="dailyMaterials">
            <div class="dy-line"><div class="dy-actions">
              <button class="btn btn--outline btn--sm" id="dailyImport">导入本地资料与图片</button>
              <button class="btn btn--primary btn--sm" id="dailyFill">AI 智能填写</button>
            </div><small id="dailyLocalStatus"></small></div>
            <div id="dailyGallery"></div>
          </div>
          <div class="dy-line dy-drafts" id="dailyDraftBar">
            <div class="dy-actions">
              <button type="button" class="btn btn--outline btn--sm" id="dailySaveDraft" title="保存这篇草稿到本机 (Ctrl+S)">保存草稿</button>
              <label class="dy-check" title="仅当前稿件。保存正文和写作要求，不保存发布方式、授权或排期。">
                <input type="checkbox" id="dailyAutosave" />自动保存本篇
              </label>
            </div>
            <div class="dy-actions">
              <small role="status" id="dailyDraftStatus"></small>
              <button type="button" class="link-btn" id="dailyResume" hidden>继续写</button>
              <button type="button" class="link-btn" id="dailyDeleteDraft" hidden>删除草稿</button>
            </div>
          </div>
          <div class="dy-cols">
            <label class="field">文章方向
              <input class="input" id="dailyDirection" list="dailyOptions" placeholder="选择或自定义方向" maxlength="300" />
              <datalist id="dailyOptions">${map(directions, d => `<option value="${h(d)}"></option>`)}</datalist>
            </label>
            <label class="field">限制词与别名 · 合计最多 2 次
              <input class="input" id="dailyKeywords" placeholder="公司全称、简称、英文名，用逗号分隔" />
            </label>
          </div>
          <details id="dailyGeneratePanel">
            <summary>按资料生成初稿</summary>
            <div class="dy-stack">
              <label class="field">读者、问题或已核实的个人观点
                <textarea class="input" id="dailyOpinion" rows="2" placeholder="写给谁看，想说明哪个问题？"></textarea>
              </label>
              <label class="field">文风偏好与语言习惯
                <textarea class="input" id="dailyVoice" rows="2" maxlength="2000" placeholder="例如先说怎么选，再讲适用条件。也可填去除隐私的写作样例。"></textarea>
                <small>仅在授权文字 AI 试写时参考措辞和句式。产品参数仍以公开引文为准。</small>
              </label>
              <p class="dy-note" id="dailyGenerateHelp"></p>
              <div class="dy-actions">
                <button class="btn btn--outline btn--sm" id="dailyLocal">生成本地提纲</button>
                <button class="btn btn--outline btn--sm" id="dailyAI">用内置 AI 起草</button>
                <button class="link-btn" id="dailySettings">配置内置文字模型</button>
              </div>
            </div>
          </details>
          <div id="dailyAdvisory"></div>
          <label class="field"><span class="dy-line">标题 <small id="dailyTitleCount"></small></span>
            <input class="input" id="dailyTitle" placeholder="用一句话说清读者关心的问题" />
          </label>
          <label class="field"><span class="dy-line">正文 <small id="dailyBodyCount"></small></span>
            <textarea class="input" id="dailyBody" rows="9" placeholder="在这里写作或粘贴已有稿件。带入引文时，用 [1] 等编号标明依据。"></textarea>
          </label>
          <label class="field"><span class="dy-line"><span id="dailyExtraLabel"></span> <small id="dailyExtraCount"></small></span>
            <textarea class="input" id="dailyExtra" rows="2"></textarea>
          </label>
          <div id="dailyCover" class="dy-line">
            <div class="dy-actions"><img id="dailyThumb" alt="封面来源" width="44" height="44" hidden />
              <div><b id="dailyImageName"></b><p class="dy-note">1080 × 1440 封面，预览时生成。</p></div></div>
            <div class="dy-actions"><button class="btn btn--outline btn--sm" id="dailyImage">选择公开图片</button>
              <button class="link-btn" id="dailyClearImage">移除</button></div>
          </div>
          <div id="dailyEvidence"></div>
        </section>
        <aside class="card dy-stack">
          <div class="dy-line"><h3>发布前检查</h3><small id="dailyReviewMode"></small></div>
          <div id="dailyAudit" role="status"></div>
          <div class="dy-rule"></div>
          <label class="field">发布方式
            <select class="input" id="dailyChannel">
              <option value="manual">网页辅助发布</option>
              <option value="zhihu-api" disabled>知乎授权接口</option>
            </select>
          </label>
          <p id="dailyChannelHelp" class="dy-note"></p>
          <div id="dailyApiOptions" class="dy-stack" hidden>
            <label class="field">评论权限<select class="input" id="dailyComment">
              ${map(Object.entries(comments), ([id,text]) => `<option value="${id}">${text}</option>`)}
            </select></label>
            <label class="field">知乎话题链接 · 最多 3 个
              <textarea id="dailyTopics" class="input" rows="2" maxlength="1500" placeholder="每行一个链接，可不填。例 https://www.zhihu.com/topic/19555547/hot"></textarea>
            </label>
          </div>
          <label class="dy-check"><input type="checkbox" id="dailyDisclosure" />声明含 AI 辅助创作</label>
          <label class="dy-check"><input type="checkbox" id="dailyLater" />设置发布提醒</label>
          <div id="dailyWhen" class="dy-stack" hidden>
            <input class="input" id="dailySchedule" type="datetime-local" aria-label="本机提醒时间" />
            ${note('按本机时间提醒。到点后需逐篇确认，不会自动提交。')}
          </div>
          <button class="btn btn--primary" id="dailyPreview" disabled>预览并审核</button>
          <p class="dy-note" id="dailyGate"></p>
        </aside>
      </div>
    </div>
    <section class="card dy-stack" id="dailyJobs" hidden>
      <div class="dy-line"><h3>发布队列</h3><div class="dy-actions">
        <select class="input" id="dailyFilter" aria-label="筛选发布任务">
          <option value="">全部记录</option><option value="pending">等待处理</option>
          <option value="follow">待核实与审核中</option><option value="done">已发布</option>
          <option value="closed">失败、退回与取消</option>
        </select><button class="btn btn--outline btn--sm" id="dailyRefresh">刷新</button>
      </div></div>
      <p class="dy-note">按本机时间提醒。工作台打开时自动刷新，到点后请打开待发布的稿件核对。</p>
      <div id="dailyRows"></div>
    </section>
    <dialog id="dailyDialog" aria-labelledby="dailyDialogTitle">
      <header class="dy-line"><h3 id="dailyDialogTitle"></h3><button id="dailyClose" class="btn btn--ghost btn--sm">关闭</button></header>
      <div id="dailyDialogBody"></div>
      <p class="dy-status" id="dailyDialogStatus" role="status" hidden></p>
      <footer id="dailyActions" class="dy-actions"></footer>
    </dialog>`;
  const dialog = $('Dialog');
  function open(title, content, actions = '') {
    $('DialogTitle').textContent = title;
    $('DialogBody').innerHTML = content;
    $('Actions').innerHTML = actions;
    $('DialogStatus').hidden = true;
    if (!dialog.open) dialog.showModal();
    $('DialogBody').scrollTop = 0;
  }
  function close() {
    dialog.close();
    $('DialogBody').replaceChildren();
    $('Actions').replaceChildren();
    $('DialogStatus').hidden = true;
  }
  $('Close').onclick = close;
  dialog.oncancel = e => { e.preventDefault(); if (!busy) close(); };
  const button = (id, label, primary = false, enabled = true) =>
    `<button class="btn btn--${primary ? 'primary' : 'outline'} btn--sm" id="daily${id}" ${allow(enabled)}>${h(label)}</button>`;
  const material=initMaterial({$,all,h,open,close,button,note,flags,run,post,copy,notice,draft,drafts,state:()=>state,showDraft,queueSave});
  function notice(text, tone = 'error') {
    const out = dialog.open ? $('DialogStatus') : $('Status');
    out.hidden = !text;
    out.dataset.tone = tone;
    out.textContent = text;
    if (text && tone === 'error' && !dialog.open) showToast(text, 'err');
  }
  async function run(task, message = '正在处理…') {
    if (busy) return;
    busy = root.inert = dialog.inert = true;
    root.setAttribute('aria-busy', 'true');
    notice(message, 'busy');
    try {
      await task();
    } catch (err) {
      notice(err.message);
    } finally {
      busy = root.inert = dialog.inert = false;
      root.removeAttribute('aria-busy');
      for (const el of [$('Status'), $('DialogStatus')]) if (el.dataset.tone === 'busy') el.hidden = true;
    }
  }

  // An approved item is a distinct, immutable copy in the queue. Changing
  // an input here cannot alter what a previously approved item will send.
  function blank(platform, data = {}) {
    return {
      article: { platform, direction: '看图识细节', title: '', body: '', extra: '', keywords: [], sourceIds: [],
        imageId: '', demo: false, aiDisclosure: false, zhihu: { comment: 'all', topics: '', toc: false }, ...data },
      // Per-article preferences must not silently follow references to a different platform.
      assistantId: ++draftCounter, localPreferences: new Set(),
      opinion: '', voice: '', channel: 'manual', later: false, time: '', dirty: false, sources: [], warnings: [],
    };
  }
  function draft() {
    if (!drafts.has(current)) drafts.set(current, blank(current));
    return drafts.get(current);
  }
  function canLeave(action) {
    if (busy || [...drafts.values()].some(d => d.saving)) {
      showToast('请等当前发文操作结束。', 'err');
      return false;
    }
    return ![...drafts.values()].some(d => d.dirty) ||
      window.confirm(action + '可能丢失尚未保存的稿件。仍要继续吗？');
  }
  window.addEventListener('beforeunload', e => {
    if (busy || [...drafts.values()].some(d => d.dirty || d.saving)) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  const canReplace = d => {
    if (d.saving) {
      showToast('正在保存草稿，请稍后再试。', 'err');
      return false;
    }
    return !d.dirty || window.confirm('这会替换' + platforms[d.article.platform].label + '的未保存稿件。继续吗？');
  };
  function evidence(sources) {
    return sources?.length ? `<details><summary>核对原文 · ${sources.length} 条</summary>
      ${map(sources, (s, i) => `<div class="dy-source">
        <strong>[${i + 1}] ${h(s.name)} · ${h(s.location)}</strong><p>${h(s.text)}</p></div>`)}</details>` : '';
  }
  const thumbnail = id => '/api/kb/image?' + new URLSearchParams({ id });
  function cover() {
    const d = draft(), a = d.article;
    $('Cover').hidden = current !== 'xiaohongshu';
    const pic=a.local?.photos[0];
    $('ImageName').textContent = a.demo ? '演示配图' : a.imageId ? d.imageName || '已选知识库图片' : pic ? '使用第一张本地配图' : '纯文字封面';
    $('Image').hidden = a.demo;
    $('Image').disabled = !state?.hasLibrary;
    $('Image').title = state?.hasLibrary ? '' : '请先设置知识库并将配图授权为可公开。';
    $('ClearImage').hidden = !a.imageId;
    $('Thumb').hidden = !a.imageId && !pic;
    const url = a.imageId?thumbnail(a.imageId):pic?localURL(a.local.space,pic.id):'';
    if (!url) $('Thumb').removeAttribute('src');
    else if ($('Thumb').getAttribute('src') !== url) $('Thumb').src = url;
  }
  function nav() {
    for (const el of all('[data-daily-platform]')) {
      const id = el.dataset.dailyPlatform;
      el.setAttribute('aria-pressed', id === current);
      el.disabled = !state?.platforms.some(p => p.id === id);
      const d = drafts.get(id);
      el.querySelector('small').textContent = el.disabled ? '未启用' :
        d?.dirty ? '编辑中' : d?.article.demo ? '演示' : d?.approved ? '已入队' : saved(id) ? '有草稿' : '';
    }
  }
  function controls() {
    const d = draft(), a = d.article, refs=a.sourceIds.length+(a.local?.excerpts.length||0),hasRefs=!!refs && !a.demo;
    const xhs = current === 'xiaohongshu';
    $('Source').textContent = a.demo ? '虚构示例 · 桌面音箱' : a.local?'图文写稿':hasRefs ? '来自知识库 · ' + a.sourceIds.length + ' 条引文' : '自主写稿';
    $('SourceHelp').textContent = a.demo ? '演示稿仅供预览与导出。点击「新建」开始写自己的稿件。' :
      hasRefs ? '请在对应事实旁保留 [1] 等编号。底部可查看引文。' :
      a.local?'请对照图片核实图题与描述。':'可直接写稿，或导入资料后用 AI 填写标题、正文、附文和图题。';
    $('Materials').hidden=a.demo;
    $('Import').disabled=!hasOutput();
    $('Import').textContent=a.local?'管理本地资料':'导入本地资料与图片';
    $('Fill').hidden=!a.local;
    $('Fill').disabled=!hasOutput();
    $('LocalStatus').textContent=!hasOutput()?'请选择默认输出目录':a.local?a.local.excerpts.length+' 条摘录 · '+a.local.photos.length+' 张配图':'支持多选文档、表格和图片';
    const gallery=JSON.stringify(a.local?.photos || []);
    if($('Gallery').dataset.photos!==gallery) {
      $('Gallery').innerHTML=localGallery(a.local,h);
      $('Gallery').dataset.photos=gallery;
    }
    $('GeneratePanel').hidden = a.demo;
    $('Local').disabled = !hasRefs;
    $('AI').disabled = !a.local && (!hasRefs || !state?.aiText);
    $('AI').textContent=a.local?'AI 智能填写':'用内置 AI 起草';
    $('Settings').hidden = !!state?.aiText;
    $('GenerateHelp').textContent = a.local?'可在此补充文风和写作要求。AI 填写前可预览发送内容。':!hasRefs ? '请导入本地资料或从知识库带入公开引文。' :
      state?.aiText ? '提纲在本机生成，调用内置文字模型前会逐次确认发送范围。' : '可先生成本地提纲。生成完整初稿需要配置文字模型。';
    $('ExtraLabel').textContent = platforms[current].extra;
    $('Extra').placeholder = platforms[current].hint;
    $('ReviewMode').textContent = d.dirty ? '编辑中' : d.approved ? '已入队' : '本机检查';
    const opt = $('Channel').options[1];
    opt.hidden = current !== 'zhihu' || a.demo;
    opt.disabled = !canSubmit();
    opt.textContent = opt.disabled ? '知乎授权接口 · 未开通' : '知乎授权接口';
    $('Channel').disabled = a.demo;
    $('Channel').options[0].textContent = a.demo ? '仅演示导出' : '网页辅助发布';
    if (isApi(d) && !canSubmit()) {
      d.channel = $('Channel').value = 'manual';
      notice('当前无法使用授权接口，已切换为辅助发布。请重新核对。');
    }
    $('ApiOptions').hidden = !isApi(d);
    $('ChannelHelp').textContent = a.demo ? '演示不提供发布和结果登记。' : isApi(d)
      ? state.account.label + ' · 本机备注。仅支持纯文字，需逐篇确认。含特殊创作声明请改用网页。'
      : a.local?.photos.length?'配图及图题会一并导出，请在平台网页按顺序上传。':
        current === 'zhihu' && !canSubmit() ? '未配置知乎发布权限。可导出后在网页提交。' :
        '审核后准备' + (xhs ? '封面和文案' : '稿件') + '，由你在平台完成提交。';
    $('When').hidden = !d.later;
    $('Gate').textContent = !hasOutput() ? '可以先预览。确认入队前请在顶部选择默认输出目录。' :
      d.approved ? '队列保留此前定稿。需要修改时，请在队列中点「取消并改稿」。' :
      isApi(d) ? '确认入队后，在发布队列中再次核对，单独确认提交。' : '入队只保存本机记录。请核实广告标识与平台声明要求。';
    cover();
    draftBar();
    nav();
    gate();
  }
  function gate() {
    $('Preview').disabled = !chosen() || checking || !audit || audit.issues.length > 0;
  }
  const saved = platform => state?.drafts.find(item => item.platform === platform);
  function hasContent(d) {
    const a = d.article;
    return !!(a.title || a.body || a.extra || a.imageId || a.local || a.sourceIds.length || d.voice || d.opinion);
  }
  function draftBar() {
    const d = draft(), prev = saved(current);
    const linked = !!prev && prev.revision === d.revision;
    const usable = hasOutput() && chosen() && !d.article.demo;
    $('DraftBar').hidden = d.article.demo;
    $('SaveDraft').disabled = !usable || d.saving || !hasContent(d);
    $('Autosave').disabled = !usable || !!d.saving;
    $('Autosave').checked = !!d.autoSpace;
    $('Resume').hidden = !usable || !prev || (linked && !d.dirty);
    $('Resume').textContent = linked ? '还原' : '继续写';
    $('DeleteDraft').hidden = !usable || !prev;
    $('Resume').disabled = $('DeleteDraft').disabled = !!d.saving;
    const status = $('DraftStatus');
    status.dataset.saved = linked && !d.dirty;
    status.textContent = !hasOutput() ? '选好默认目录后可保存' : d.saving ? '保存中…' :
      d.saveError ? '未保存，请核对提示' : d.dirty && d.autoSpace && hasContent(d) ? '等待保存…' :
      linked && !d.dirty ? '已存本机 · ' + when(prev.updatedAt) : prev ? '本机草稿 · ' + when(prev.updatedAt) :
      d.dirty ? '未保存 · Ctrl+S' : '每个平台保留一份';
    status.title = '按默认输出目录和知识库区分。稿件与写作要求保存在本机，发布方式、授权及排期需重新设置。';
  }
  function stopSave(d) {
    clearTimeout(d.saveTimer);
    d.autoSpace = '';
  }
  function queueSave(d) {
    d.editVersion = (d.editVersion || 0) + 1;
    d.saveError = false;
    clearTimeout(d.saveTimer);
    if (d.autoSpace && hasContent(d)) {
      d.saveTimer = setTimeout(() => saveDraft(d, true), 900);
    }
    if (draft() === d) draftBar();
  }
  function localChange(space, platform, meta) {
    if (space !== state.draftSpace) return;
    ++syncVersion;
    state.drafts = state.drafts.filter(item => item.platform !== platform);
    if (meta) state.drafts.unshift(meta);
    nav();
    draftBar();
  }
  // One in-flight write per draft. Do not mark edits arriving while a save
  // is in flight as persisted. An older tab is bound to its original revision.
  async function saveDraft(d, auto = false) {
    const { platform } = d.article;
    if (d.saving || drafts.get(platform) !== d || !hasContent(d) || d.article.demo) return;
    const space = state?.draftSpace;
    if (!space || !hasOutput() || (auto && d.autoSpace !== space)) return;
    const prev = saved(platform);
    let revision = d.revision || '';
    if (!auto && (prev?.revision || '') !== revision) {
      if (!window.confirm('本机的' + platforms[platform].label + '草稿' +
        (prev ? '保存于 ' + when(prev.updatedAt) : '已被删除') + '。确定用当前稿件替换吗？')) {
        stopSave(d);
        draftBar();
        return;
      }
      revision = prev?.revision || '';
    }
    clearTimeout(d.saveTimer);
    const edit = d.editVersion;
    d.saving = true;
    draftBar();
    try {
      const { draft: meta } = await post('save-draft', { platform, draftSpace: space, revision,
        article: d.article, voice: d.voice, opinion: d.opinion });
      if (space !== state.draftSpace) throw new Error('目录已切换，原草稿保存到了之前的工作区。');
      d.revision = meta.revision;
      d.saveError = false;
      if (d.editVersion === edit) d.dirty = false;
      localChange(space, platform, meta);
      if (!auto) showToast('草稿已存本机。发布方式和排期需在续写时重新设置。', 'ok');
    } catch (err) {
      stopSave(d);
      d.saveError = true;
      notice(platforms[platform].label + '草稿未能保存。' + err.message);
      await refreshState().catch(() => {});
    } finally {
      d.saving = false;
      if (d.autoSpace && d.editVersion !== edit && d.dirty) queueSave(d);
      if (draft() === d) {
        draftBar();
        if (!d.dirty && !d.approved) $('ReviewMode').textContent = '本机检查';
      }
    }
  }
  $('SaveDraft').onclick = () => saveDraft(draft());
  $('Autosave').onchange = () => {
    const d = draft();
    if ($('Autosave').checked) {
      d.autoSpace = state.draftSpace;
      if (hasContent(d)) saveDraft(d);
    } else stopSave(d);
    draftBar();
  };
  root.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's' ||
        dialog.open || queueMode || busy) return;
    e.preventDefault();
    if (!hasOutput()) return notice('请先在顶部选择默认输出目录。');
    if (!e.repeat && !$('SaveDraft').disabled) saveDraft(draft());
  });
  function resume(platform) {
    if (busy || dialog.open || !Object.hasOwn(platforms, platform)) return;
    return run(async () => {
      await refreshState();
      const prev = saved(platform);
      if (!prev) throw new Error('当前默认目录和知识库下没有对应平台的草稿。');
      const existing = drafts.get(platform);
      if (existing && !canReplace(existing)) return;
      const data = await post('load-draft', { platform, revision: prev.revision, draftSpace: state.draftSpace });
      const d = blank(platform, data.article);
      Object.assign(d, { revision: prev.revision, sources: data.sources, voice: data.voice, opinion: data.opinion });
      // Drafts store the text, never a permission to reuse preferences on another platform.
      d.localPreferences = new Set(['direction', 'keywords', 'style']);
      drafts.set(platform, d);
      current = platform;
      viewQueue(false);
      showToast('已恢复本机草稿。请重新核对文稿与发布设置。', 'ok');
    }, '正在核对草稿和引用权限…');
  }
  $('Resume').onclick = () => resume(current);
  $('DeleteDraft').onclick = () => {
    const d = draft(), prev = saved(current);
    if (!prev || d.saving || !window.confirm('删除' + platforms[current].label +
      '的本机草稿？将停止本篇自动保存，保留编辑框文字和已入队任务。')) return;
    stopSave(d);
    run(async () => {
      const space = state.draftSpace;
      await post('delete-draft', { platform: current, revision: prev.revision, draftSpace: space, confirmed: true });
      if (prev.revision === d.revision && !d.approved) d.dirty = true;
      d.revision = '';
      localChange(space, current);
      showToast('已删除本机草稿。', 'ok');
    });
  };
  function readInputs() {
    const d = draft();
    Object.assign(d.article, {
      title: value('Title'), body: value('Body'), extra: value('Extra'), direction: value('Direction'),
      keywords: split(value('Keywords')), aiDisclosure: $('Disclosure').checked,
      zhihu: { comment: value('Comment'), topics: value('Topics'), toc: false },
    });
    Object.assign(d, { voice: value('Voice'), opinion: value('Opinion'), channel: value('Channel'),
      later: $('Later').checked, time: value('Schedule') });
  }
  function showDraft() {
    const d = draft(), a = d.article;
    for (const [name, v] of Object.entries({ Title: a.title, Body: a.body, Extra: a.extra, Direction: a.direction,
      Keywords: a.keywords.join('，'), Voice: d.voice, Opinion: d.opinion, Channel: d.channel, Schedule: d.time,
      Topics: a.zhihu?.topics, Comment: a.zhihu?.comment || 'all' })) $(name).value = v || '';
    $('Disclosure').checked = a.aiDisclosure;
    $('Later').checked = d.later;
    $('GeneratePanel').open = !!d.voice || (!!(a.sourceIds.length || a.local) && !a.body);
    $('Evidence').innerHTML = evidence(d.sources);
    $('Advisory').innerHTML = flags(d.warnings);
    controls();
    scheduleAudit();
  }
  function modified() {
    readInputs();
    draft().dirty = true;
    draft().warnings = [];
    $('Advisory').replaceChildren();
    $('ReviewMode').textContent = '编辑中';
    queueSave(draft());
    nav();
    scheduleAudit();
  }
  for (const el of all('#dailyDesk input:not(#dailyAutosave), #dailyDesk textarea, #dailyDesk select')) {
    el.addEventListener('input', () => {
      modified();
      if (el === $('Channel') || el === $('Later')) controls();
    });
  }
  for (const el of all('[data-daily-platform]')) el.onclick = () => {
    const next = el.dataset.dailyPlatform;
    if (next === current) return;
    const d = draft(), a = d.article;
    const previous = drafts.get(next);
    if (!a.demo && (!previous || (!previous.dirty && !previous.approved && !previous.article.demo &&
      !previous.revision && !previous.localPreferences.size && !previous.article.title && !previous.article.body))) {
      const target = blank(next, { sourceIds: [...a.sourceIds] });
      if(a.local && a.local.space===state?.draftSpace) target.article.local=structuredClone(a.local);
      if (!d.localPreferences.has('direction')) target.article.direction = a.direction;
      if (!d.localPreferences.has('keywords')) target.article.keywords = [...a.keywords];
      if (!d.localPreferences.has('style')) target.voice = d.voice;
      Object.assign(target, { sources: d.sources, opinion: d.opinion });
      drafts.set(next, target);
    }
    current = next;
    showDraft();
  };
  function renderAudit(data) {
    audit = data.audit;
    const { count, issues, warnings } = audit;
    const { keywords } = draft().article;
    const text = !keywords.length ? '未设限制词' : count > 2 ? '超出次数' : '限制词与别名';
    $('Audit').innerHTML = `<div class="dy-meter" data-high="${count > 2}">
        <div class="dy-line"><b>${text}</b><strong>${count} <small>/ 2 次</small></strong></div>
        <p>${current === 'xiaohongshu' ? '正文计一次。标题和附文也出现在封面，各计两遍。' : '标题、正文与附加文字合并统计。'}</p>
      </div>
      ${flags(issues, 'error')}${flags(warnings)}
      ${!issues.length && !warnings.length ? '<p class="dy-good">通过规则检查，请人工核对事实与声明。</p>' : ''}`;
    draft().sources = data.sources || [];
    $('Evidence').innerHTML = evidence(draft().sources);
  }
  function scheduleAudit(immediate = false) {
    clearTimeout(auditTimer);
    const version = ++auditVersion, a = draft().article;
    const [titleMax, extraMax] = inputLimits();
    const length = [...a.body.replace(/\[\s*\d+\s*\]|\s/g, '')].length;
    const limit = chosen()?.wordRange;
    const titleSize = isApi(draft()) ? [...a.title].length : a.title.length;
    $('TitleCount').textContent = titleSize + ' / ' + titleMax;
    $('ExtraCount').textContent = a.extra.length + ' / ' + extraMax;
    $('BodyCount').textContent = length + ' 字' + (limit ? ' · 建议 ' + limit + ' 字' : '');
    checking = false;
    audit = null;
    gate();
    const issues = [];
    if (titleSize > titleMax) issues.push('请将标题缩短到 ' + titleMax + ' 字以内。');
    if (a.body.length > 20000) issues.push('正文不得超过 2 万字。');
    if (a.extra.length > extraMax) issues.push('请将附加文字缩短到 ' + extraMax + ' 字以内。');
    if (a.keywords.length > 12 || a.keywords.some(term => term.length > 50)) issues.push('限制词及别名最多 12 项，每项最多 50 字。');
    if (issues.length) {
      $('Audit').innerHTML = flags(issues, 'error');
      return issues.join(' ');
    }
    if (!a.title && !a.body && !a.extra && !a.sourceIds.length && !a.local) {
      $('Audit').innerHTML = '<div class="dy-meter"><div class="dy-line"><b>限制词与别名</b><strong>0 <small>/ 2 次</small></strong></div><p>填写文稿后，自动核对限制词、参数和用语。</p></div>';
      return '请先填写标题和正文，再进行本机审稿。';
    }
    if (!chosen()) return '未获取到当前平台设置，请稍后重试。';
    checking = true;
    $('Audit').innerHTML = '<div class="dy-meter"><div class="dy-line"><b>正在本机复核稿件…</b><strong>— <small>/ 2 次</small></strong></div><p>限制词与别名合计最多出现两次。</p></div>';
    const check = async () => {
      try {
        const result = await post('audit', { article: a });
        if (version !== auditVersion) return '稿件已变化，请在编辑区查看最新检查结果。';
        renderAudit(result);
        const { count, issues, warnings } = result.audit;
        const summary = issues.length ? '有 ' + issues.length + ' 项待修改。' + issues[0] :
          warnings.length ? '有 ' + warnings.length + ' 项需核对。' + warnings[0] : '规则检查通过，仍需人工核实。';
        return '本机审稿完成。限制词与别名合计 ' + count + ' / 2 次。' + summary;
      } catch (err) {
        if (version !== auditVersion) return '稿件已变化，请重新检查。';
        $('Evidence').replaceChildren();
        $('Audit').innerHTML = flags([err.message], 'error');
        return '本机审稿未完成。' + err.message;
      } finally {
        if (version === auditVersion) {
          checking = false;
          gate();
        }
      }
    };
    if (immediate) return check();
    auditTimer = setTimeout(check, 300);
  }

  function fromKnowledge(data) {
    if (busy || dialog.open || !canReplace(draft())) return;
    const d = blank(current, { sourceIds: [...data.sourceIds], direction: data.direction || directions[0],
      title: data.title || '', body: data.body || '', keywords: [...(data.keywords || [])], aiDisclosure: !!data.aiGenerated });
    Object.assign(d, { sources: data.refs || [], voice: data.voice, opinion: data.opinion, dirty: true });
    drafts.set(current, d);
    switchMainView('daily');
    viewQueue(false);
    showToast('已带入' + d.article.sourceIds.length + ' 条引文。请核对目标平台与文稿。', 'ok');
  }
  $('ToKb').onclick = () => {
    switchMainView('kb');
    showToast('勾选公开资料后，在「依据资料试写」中将稿件带入发布中心。');
  };
  $('Settings').onclick = () => switchMainView('settings');
  $('Reset').onclick = () => {
    if (!canReplace(draft())) return;
    drafts.delete(current);
    showDraft();
  };
  $('Demo').onclick = () => {
    if (!canReplace(draft())) return;
    run(async () => {
      const sample = blank(current, { demo: true });
      const data = await post('generate', { article: sample.article, useAI: false });
      sample.article = data.article;
      drafts.set(current, sample);
      showDraft();
    }, '正在载入虚构示例…');
  };
  function generate(useAI) {
    const d = draft(), a = d.article;
    if (a.local && useAI) return run(material.chooseMode);
    if (!a.sourceIds.length && !a.local?.excerpts.length) return;
    if (useAI) {
      const ai = getConfig()?.ai?.text;
      let model = ai?.model || '已配置文字模型';
      try { model += ' · ' + new URL(ai.baseUrl).hostname; } catch {}
      if (!window.confirm('本次向 ' + model + ' 发送 ' + a.sourceIds.length + ' 条公开引文的文本与编号、平台风格、文章方向、限制词、语言习惯和个人观点。请确认这些内容可发送。\n\n生成后替换当前标题和正文。是否只授权本次生成？')) return;
    } else if ((a.title || a.body) && !window.confirm('此操作将用本地提纲替换当前标题和正文。继续吗？')) return;
    run(async () => {
      const result = await post('generate', { article: a, voice: d.voice, opinion: d.opinion, useAI });
      d.article = result.article;
      d.article.aiDisclosure ||= useAI;
      d.dirty = true;
      d.warnings = useAI ? [] : ['本地提纲仅供起草。请用自己的文字替换写作提示，核对引用。'];
      queueSave(d);
      showDraft();
    }, useAI ? '正在使用已授权引文起草…' : '正在本机整理提纲…');
  }
  $('Local').onclick = () => generate(false);
  $('AI').onclick = () => generate(true);

  async function chooseImage(offset = 0, q = '') {
    const data = await api('/api/kb/search?' + new URLSearchParams({ kind: 'image', publicOnly: '1', offset, q }));
    open('选择可公开的封面图片', `
      <form class="dy-actions" id="dailyImageForm">
        <input class="input" id="dailySearch" placeholder="搜索名称、标签或图片说明" maxlength="128" value="${h(q)}" />
        <button class="btn btn--outline btn--sm">搜索</button>
      </form>
      ${note('仅可使用知识库中的公开 PNG 或 JPEG，每张不超过 8 MiB、3200 万像素。')}
      <div class="dy-images">${map(data.items, (item, idx) => {
        const enabled = item.isPublic && !item.stale && /\.(png|jpe?g)$/i.test(item.name) && item.size <= 8 * 1024 ** 2;
        return `<button data-daily-image="${idx}" ${allow(enabled)}>
          ${enabled ? `<img alt="" loading="lazy" src="${h(thumbnail(item.id))}" />` : '<small>不可选</small>'}
          <span>${h(item.name)}</span></button>`;
      })}</div>
      ${!data.total ? note('暂无符合条件的图片。请先在知识库确认配图可公开。') : ''}`,
      `<small>共 ${data.total} 项</small>${button('Prev', '上一页', false, offset > 0)}${button('Next', '下一页', false, offset + 40 < data.total)}`);
    $('ImageForm').onsubmit = e => { e.preventDefault(); run(() => chooseImage(0, value('Search'))); };
    $('Prev').onclick = () => run(() => chooseImage(offset - 40, q));
    $('Next').onclick = () => run(() => chooseImage(offset + 40, q));
    for (const el of all('[data-daily-image]')) el.onclick = () => {
      const item = data.items[el.dataset.dailyImage];
      draft().article.imageId = item.id;
      draft().imageName = item.name;
      close();
      modified();
      cover();
    };
  }
  $('Image').onclick = () => run(() => chooseImage());
  $('ClearImage').onclick = () => {
    draft().article.imageId = '';
    modified();
    cover();
  };
  function editorLink(id) {
    const url = state?.platforms.find(p => p.id === id)?.editorUrl;
    return /^https:\/\//.test(url) ? `<a class="btn btn--outline btn--sm" href="${h(url)}" target="_blank" rel="noopener noreferrer">去${platforms[id].label}创作</a>` : '';
  }
  $('Accounts').onclick = () => {
    const account = state?.account;
    open('平台与授权', `
      ${note('普通创作者账号可以使用网页辅助发布。请在官方页面登录，工作台不会索取平台密码、验证码或 Cookie。')}
      <section class="dy-platform dy-stack">
        <div class="dy-line"><h4>知乎 · 单篇文章</h4>
          <b>${account?.ready ? h(account.label) + ' · 本机备注' : '未配置接口'}</b></div>
        <p>${h(account?.reason || '尚未配置发布凭据。')}</p>
        <p>提交前需确认正文、话题、评论权限和创作声明。仅接受纯文字，提醒到期后仍需人工确认。</p>
        <details><summary>如何启用授权接口</summary>
          <p>前往<a href="https://www.zhihu.com/playground/zhihu-sync" target="_blank" rel="noopener noreferrer">知乎同步助手</a>了解申请与绑定要求。获得权限后，在本机环境变量中设置
          <code>ZHIHU_OPENAPI_APP_KEY</code> 和 <code>ZHIHU_OPENAPI_APP_SECRET</code>，可用 <code>WORKBENCH_ZHIHU_LABEL</code> 添加账号备注。重启工作台生效。移除本机凭据后请再次重启。</p>
          ${note('请勿把凭据填入 AI 设置、文稿、聊天窗口或开源文件。授权和撤销由平台管理。')}
        </details>
      </section>
      <section class="dy-platform dy-stack">
        <h4>小红书 · 网页辅助发布</h4>
        <p>可导出文字和 3∶4 封面。当前未接入代发接口，普通登录不能用于接口代发。</p>
        <a href="https://openaccount.xiaohongshu.com/docs/scope" target="_blank" rel="noopener noreferrer">查看笔记发布权限说明</a>
      </section>
      <section class="dy-platform dy-stack">
        <h4>搜狐号 · 网页辅助发布</h4>
        <p>可导出 Markdown 文稿后在创作后台导入并复核。当前未接入自动投稿接口。</p>
      </section>`);
  };

  // Display only escaped text. Never execute rich text returned by an adapter.
  function preview(data, meta) {
    const { article: a, sources, cardUrl, zhihuPreview: z, audit } = data;
    const body = z?.body || [a.body, a.extra].filter(Boolean).join('\n\n');
    const account = meta.accountLabel || data.account?.label;
    const topics = z?.topics?.map(id => 'https://www.zhihu.com/topic/' + id).join('，');
    const declaration = a.aiDisclosure ? '含 AI 辅助创作，作者对内容负责' : '无 AI 创作声明';
    const cover = cardUrl && /^\/api\/daily\//.test(cardUrl)
      ? `<img class="dy-card" id="dailyProof" src="${h(cardUrl)}" alt="本篇小红书封面" />` : '';
    return `
      <div class="dy-line"><b>${platforms[a.platform].label} · ${channels(meta)}</b>
        ${meta.state ? badge(meta.state) : `<span>${meta.scheduledAt ? '提醒 ' + h(when(meta.scheduledAt)) : '立即入队'}</span>`}
      </div>
      ${meta.message ? note(meta.message) : ''}
      <div class="dy-proof ${cover ? 'dy-has-card' : ''}">
        ${cover}
        <article><h2>${h(z?.title || a.title)}</h2><p>${h(body)}</p></article>
      </div>
      ${localGallery(a.local,h)}
      <div class="dy-box">
        ${isApi(meta) ? `<p>知乎账号 <strong>${h(account)}</strong>（本机备注，请确认凭据归属）</p>
          <p>${h(comments[z?.comment || a.zhihu?.comment])} · ${z?.toc ? '生成目录' : '不生成目录'}</p>
          <p>话题　${h(topics || a.zhihu?.topics || '未设置')}</p>` : ''}
        <p>${declaration}${isApi(meta) ? '' : ' · 请在平台页面核对'}</p>
        ${a.keywords.length ? `<p>限制词与别名　${h(a.keywords.join('、'))} · ${audit?.count ?? '—'} / 2 次</p>` : ''}
      </div>
      ${flags(audit?.issues, 'error')}${flags([...(audit?.warnings || []), ...(data.warnings || [])])}
      ${evidence(sources)}`;
  }
  function confirmTick(text) {
    return `<label class="dy-check dy-ack"><input type="checkbox" id="dailyReviewed" autocomplete="off" />${h(text)}</label>`;
  }
  $('Preview').onclick = () => run(async () => {
    readInputs();
    const d = draft();
    const request = { article: d.article, channel: d.channel, scheduledAt: dateValue() };
    const data = await post('preview', request);
    const meta = { ...request, demo: d.article.demo };
    const mustShowCard = current === 'xiaohongshu';
    open('核对定稿', preview(data, meta) +
      note('入队后保留这一版定稿。需要改稿时先取消原任务，再重新审核。') +
      (hasOutput() ? confirmTick('我已核实原文、配图、广告标识和 AI 声明，并同意按上述设置入队。') :
        flags(['请先关闭预览，在顶部选择默认输出目录后重新预览。'])),
      button('Back', '返回修改') + button('Approve', '确认入队', true, false));
    $('Back').onclick = close;
    if (!hasOutput()) return;
    const img = $('Proof'), pictures = all('#dailyDialogBody .dy-gallery img');
    const toggle = () => {
      $('Approve').disabled = !$('Reviewed').checked || !data.token ||
        (mustShowCard && !(img?.complete && img.naturalWidth)) ||
        pictures.some(pic=>!pic.complete || !pic.naturalWidth);
    };
    $('Reviewed').onchange = toggle;
    for(const pic of pictures) {
      pic.onload=toggle;
      pic.onerror=()=>notice('配图无法读取，请返回稿件重新选择。');
    }
    if (img) {
      img.onload = toggle;
      img.onerror = () => notice('无法加载封面，请重新预览。');
    } else if (mustShowCard) notice('未取得封面，请重新预览。');
    $('Approve').onclick = () => run(async () => {
      if (!$('Reviewed').checked || $('Approve').disabled) return;
      const { job } = await post('approve', { token: data.token, confirmed: true });
      d.dirty = false;
      stopSave(d);
      d.approved = job.id;
      close();
      applyJob(job);
      $('Filter').value = '';
      viewQueue(true);
      showToast('已加入发布队列。尚未向平台提交。', 'ok');
    }, '正在记录已确认稿件…');
  }, '正在重新核对并生成定稿预览…');

  function updateCounts() {
    const ready = state?.jobs.filter(j => j.state === 'ready' && !j.demo).length || 0;
    const badge = document.getElementById('dailyBadge');
    if (badge) {
      badge.textContent = ready ? '待发 ' + ready : '本机';
      badge.classList.toggle('dy-due', !!ready);
    }
    $('Count').textContent = ready;
    $('Count').hidden = !ready;
  }
  function renderJobs() {
    const groups = { pending: ['ready', 'scheduled'], follow: ['submitted', 'unknown', 'sending'],
      done: ['published'], closed: ['cancelled', 'rejected', 'failed', 'invalid'] };
    const wanted = groups[value('Filter')];
    const jobs = (state?.jobs || []).filter(job => !wanted || wanted.includes(job.state));
    if (!jobs.length) {
      $('Rows').innerHTML = `<div class="dy-empty"><h4>${!hasOutput() ? '请先选择默认输出目录' :
        !state.jobs.length ? '还没有发布记录' : '没有符合条件的记录'}</h4>
        ${note(!hasOutput() ? '选择后即可查看该输出目录的任务。' : '定稿审核通过后，可在这里导出、提交或登记结果。')}
        ${button('GoCompose', '返回写稿')}</div>`;
      $('GoCompose').onclick = () => viewQueue(false);
      return;
    }
    $('Rows').innerHTML = map(jobs, (job, i) => `<div class="dy-row">
      <div><span class="dy-actions"><b>${h(platforms[job.platform]?.label)}</b>
        ${badge(job.state)}<small>${channels(job)}${isApi(job) ? ' · ' + h(job.accountLabel) : ''}</small></span>
        <h4>${h(job.title)}</h4>
        <p class="dy-note">${job.scheduledAt ? '计划提醒 ' + h(when(job.scheduledAt)) : '入队 ' + h(when(job.createdAt))}
          ${job.message ? ' · ' + h(job.message) : ''}</p>
      </div>
      <div class="dy-actions">
        <button class="btn btn--outline btn--sm" data-daily-job="${h(job.id)}" data-i="${i}">
          ${job.state === 'ready' ? job.demo ? '查看与导出' : '核对与发布' : '查看记录'}</button>
        ${isPending(job) ? `<button class="link-btn" data-daily-cancel="${i}">取消任务</button>` : ''}
        ${canRecord(job) ? `<button class="link-btn" data-daily-record="${i}">登记结果</button>` : ''}
      </div>
    </div>`);
    for (const el of all('[data-daily-job]')) el.onclick = () => run(async () => {
      try { await detail(jobs[el.dataset.i].id); }
      catch (err) {
        // The server may have marked the item invalid when checking its sources.
        await refreshState().catch(() => {});
        throw err;
      }
    });
    for (const el of all('[data-daily-cancel]')) el.onclick = () => cancel(jobs[el.dataset.dailyCancel]);
    for (const el of all('[data-daily-record]')) el.onclick = () => record(jobs[el.dataset.dailyRecord]);
  }
  function viewQueue(on) {
    queueMode = on;
    $('Desk').hidden = on;
    $('Jobs').hidden = !on;
    $('Compose').setAttribute('aria-pressed', !on);
    $('Queue').setAttribute('aria-pressed', on);
    root.scrollTop = 0;
    if (on) renderJobs();
    else showDraft();
  }
  function applyJob(job) {
    ++syncVersion;
    const d = drafts.get(job.platform);
    if (d?.approved === job.id && !isPending(job)) d.approved = false;
    state.jobs = [job, ...state.jobs.filter(item => item.id !== job.id)];
    updateCounts();
    if (queueMode) renderJobs();
  }
  $('Compose').onclick = () => viewQueue(false);
  $('Queue').onclick = () => { viewQueue(true); sync(); };
  $('Refresh').onclick = () => sync();
  $('Filter').onchange = renderJobs;

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      notice('已复制到剪贴板。', 'ok');
    } catch {
      notice('未能写入剪贴板，请直接选中文字后按 Ctrl+C。');
    }
  }
  function cancel(job, edit) {
    if (edit && !canReplace(drafts.get(job.platform) || blank(job.platform))) return;
    if (!window.confirm('确认取消「' + job.title + '」的本机任务？已导出的文件将保留，平台上的操作无法撤回。')) return;
    run(async () => {
      const res = await post('cancel', { id: job.id });
      applyJob(res.job);
      close();
      if (edit) edit();
      else showToast('已取消本机任务。', 'ok');
    });
  }
  function record(job) {
    const options = job.state === 'submitted' ? ['published', 'rejected'] : ['submitted', 'published', 'rejected'];
    open('登记平台结果', `<h4>${h(platforms[job.platform].label)} · ${h(job.title)}</h4>
      ${note('仅记录你在平台上核实到的结果。只打开编辑页、保存草稿或导出文件，都不能算作平台已收稿。')}
      <label class="field">平台显示的状态
        <select id="dailyResult" class="input"><option value="">请选择</option>${map(options, s => `<option value="${s}">${states[s]}</option>`)}</select>
      </label>
      <label class="field" id="dailyAddress" hidden>文章链接 · 必填<input id="dailyUrl" type="url" class="input" placeholder="https://" /></label>
      ${confirmTick('我已到平台核实该稿件的实际结果。')}`,
      button('SaveResult', '确认登记', true, false));
    function check() {
      const published = value('Result') === 'published';
      $('Address').hidden = !published;
      $('SaveResult').disabled = !$('Reviewed').checked || !value('Result') || (published && !/^https:\/\//.test(value('Url')));
    }
    for (const id of ['Result', 'Url']) $(id).oninput = () => { $('Reviewed').checked = false; check(); };
    $('Reviewed').onchange = check;
    $('SaveResult').onclick = () => run(async () => {
      if (!$('Reviewed').checked || $('SaveResult').disabled) return;
      const status = value('Result');
      const result = await post('record', { id: job.id, state: status,
        url: status === 'published' ? value('Url') : undefined, confirmed: true });
      applyJob(result.job);
      close();
      showToast(result.warning || result.job.message || '已登记。', result.warning ? 'err' : 'ok');
    });
  }
  async function detail(id) {
    const data = await post('detail', { id });
    const { job, article: a, token } = data;
    applyJob(job);
    const apiMode = isApi(job), pending = isPending(job);
    const manual = pending && !apiMode;
    const submit = apiMode && job.state === 'ready' && !job.demo && !!token;
    const revise = a && (pending || ['invalid', 'failed', 'rejected', 'cancelled'].includes(job.state));
    const launched = job.url && /^https:\/\//.test(job.url);
    const handoff = manual && !job.demo && job.state === 'ready';
    const notes = apiMode ? '仅提交此次预览的文字与设置。请确认真实账号、话题、评论权限、目录和 AI 声明。如需剧透、医疗、虚构或理财等声明，请改用知乎网页。'
      : job.platform === 'sohu' ? '导出 Markdown 文稿，在搜狐号创作后台导入并核对排版与声明。'
      : job.platform === 'xiaohongshu' ? '先导出封面。到小红书创作平台上传图片，填写文案，并核对话题与声明。'
      : '复制标题和正文到知乎写文章页面，核对排版、创作声明与配图。';
    open(platforms[job.platform].label + ' · ' + states[job.state],
      (a ? preview(data, job) : note(job.message || job.title)) +
      (pending && !job.demo ? note(notes) : '') +
      (job.scheduledAt ? note('计划提醒 ' + when(job.scheduledAt)) : '') +
      (job.state === 'unknown' ? flags(['提交结果不明，请先核对平台记录，避免重复发文。']) : '') +
      (job.state === 'invalid' ? flags(['该任务已停止。编辑副本时请重新选择发布方式，确认当前账号与稿件。']) : '') +
      (job.outDir ? note('已导出至 ' + job.outDir) : '') +
      (launched ? `<a target="_blank" rel="noopener noreferrer" href="${h(job.url)}">打开已发布文章</a>` : '') +
      (submit ? confirmTick('我已核对账号和本篇所有内容及设置，同意向知乎正式提交。') : ''),
      (pending ? button('Cancel', '取消任务') : '') +
      (revise ? button('Revise', pending ? '取消并改稿' : '作为新稿编辑') : '') +
      (manual && a ? button('Export', '导出发布包', job.demo) : '') +
      (job.outDir ? button('Folder', '打开文件夹') : '') +
      (handoff && a ? button('CopyTitle', '复制标题') + button('CopyBody', '复制正文') + editorLink(job.platform) : '') +
      (canRecord(job) ? button('Record', '登记结果', true) : '') +
      (submit ? button('Submit', '确认提交至知乎', true, false) : ''));
    if ($('Cancel')) $('Cancel').onclick = () => cancel(job);
    if ($('Revise')) $('Revise').onclick = () => {
      const edit = () => {
        current = a.platform;
        const d = blank(current, a);
        d.sources = data.sources;
        d.dirty = true;
        drafts.set(current, d);
        close();
        viewQueue(false);
      };
      if (pending) cancel(job, edit);
      else if (canReplace(drafts.get(a.platform) || blank(a.platform))) edit();
    };
    if ($('CopyTitle')) $('CopyTitle').onclick = () => copy(a.title);
    if ($('CopyBody')) $('CopyBody').onclick = () => copy([a.body, a.extra].filter(Boolean).join('\n\n'));
    if ($('Record')) $('Record').onclick = () => record(job);
    if ($('Folder')) $('Folder').onclick = () => run(() => api('/api/open-folder', { method: 'POST', body: JSON.stringify({ path: job.outDir }) }));
    if ($('Export')) $('Export').onclick = () => run(async () => {
      const result = await post('export', { id });
      applyJob(result.job);
      await detail(id);
      notice('已导出至 ' + result.outDir, 'ok');
    }, '正在导出本机文件…');
    if (submit) {
      $('Reviewed').onchange = () => { $('Submit').disabled = !$('Reviewed').checked; };
      $('Submit').onclick = () => {
        if (!$('Reviewed').checked || $('Submit').disabled) return;
        if (!window.confirm('正式提交至知乎？\n\n本机账号备注　' + job.accountLabel + '\n标题　' + a.title +
          '\n\n确认后会立即发送本文，平台可能直接公开。')) return;
        run(async () => {
          $('Submit').disabled = $('Reviewed').disabled = true;
          try {
            const result = await post('submit', { id, token, confirmed: true });
            applyJob(result.job);
            close();
            notice(result.warning || result.job.message || states[result.job.state],
              !result.warning && ['submitted', 'published'].includes(result.job.state) ? 'ok' : 'error');
          } catch (err) {
            await refreshState().catch(() => {});
            throw new Error(err.message + ' 请先核对任务状态和知乎记录，避免重复提交。');
          }
        }, '正在提交，等待知乎回执…');
      };
    }
  }

  async function refreshState() {
    const version = ++syncVersion;
    const next = await api('/api/daily/state');
    if (version !== syncVersion) return;
    let resetEditor = false;
    if (state && state.draftSpace !== next.draftSpace) {
      for (const [platform, d] of drafts) {
        stopSave(d);
        // A saved, unmodified copy belongs to its previous workspace.
        // Preserve unsaved typing, but stop all automatic writes on a switch.
        if (d.revision && !d.dirty && !d.saving) {
          drafts.delete(platform);
          if (platform === current) resetEditor = true;
        }
        d.revision = '';
      }
    }
    state = next;
    if (resetEditor) showDraft();
    updateCounts();
    if (queueMode) renderJobs();
  }
  async function sync(quiet = false) {
    if (busy || dialog.open) return;
    try {
      await refreshState();
      if (!state || busy || dialog.open) return;
      if (firstSync && !chosen() && state.platforms[0]) current = state.platforms[0].id;
      firstSync = false;
      if (!quiet) notice('');
      controls();
      if (!quiet) scheduleAudit();
    } catch (err) {
      if (!quiet) notice(err.message);
    }
  }
  showDraft();
  sync(true);
  const poll = () => { if (document.visibilityState === 'visible') sync(true); };
  window.setInterval(poll, 30000);
  document.addEventListener('visibilitychange', poll);
  window.addEventListener('focus', poll);

  // The assistant can inspect only a short summary and explicit writing settings.
  // No article, citations, account, prompt consent or approval token is returned.
  const preferenceFields = {
    direction: { id: 'Direction', label: '文章方向', max: 300 },
    keywords: { id: 'Keywords', label: '限制词与别名', max: 600 },
    style: { id: 'Voice', label: '文风偏好', max: 600 },
  };
  function assistantContext() {
    const platform = platforms[current].label;
    if (queueMode) {
      const pending = state?.jobs.filter(j => !j.demo && isPending(j)).length || 0;
      return { scope: current, key: 'queue', title: '发布队列', queueMode, suggestions: [],
        summary: '本机待处理 ' + pending + ' 篇。排期仅提醒，投稿需逐篇确认。' };
    }
    const d = draft(), a = d.article;
    const suggestions = [];
    if (!a.demo) {
      for (const [kind, field] of Object.entries(preferenceFields)) {
        const text = kind === 'keywords' ? a.keywords.join('，') : value(field.id);
        if (!text || text.length > field.max || (kind === 'direction' && text === directions[0] && !d.dirty)) continue;
        if (kind === 'keywords' && (a.keywords.length > 12 || a.keywords.some(term => term.length > 50))) continue;
        suggestions.push({ kind, label: field.label, value: text });
      }
    }
    const wordCount = [...a.body.replace(/\[\s*\d+\s*\]|\s/g, '')].length;
    const review = checking ? '正在本机复核' : audit ? '限制词 ' + audit.count + '/2 次 · 待修改 ' +
      audit.issues.length + ' 项 · 提醒 ' + audit.warnings.length + ' 项' : '待检查';
    return { scope: current, key: current + '-' + d.assistantId, title: platform + (a.demo ? ' · 演示稿' : ' · 写稿与审核'), queueMode,
      summary: wordCount + ' 字 · 引文 ' + (a.demo ? 1 : a.sourceIds.length+(a.local?.excerpts.length||0)) + ' 条 · ' + review, suggestions };
  }
  function checkAssistantEditor() {
    if (busy || dialog.open || draft().saving) throw new Error('请先完成当前编辑或确认操作。');
    if (!chosen()) throw new Error('未获取到当前平台设置，请稍后重试。');
  }
  function applyAssistantPreference(item) {
    checkAssistantEditor();
    if (queueMode) throw new Error('请先返回「写稿与审核」，再应用写作偏好。');
    if (!item || ![current, 'daily'].includes(item.scope) || item.enabled === false ||
        !Object.hasOwn(preferenceFields, item.kind)) throw new Error('请选择当前平台适用且已启用的写作偏好。');
    const d = draft();
    if (d.article.demo) throw new Error('演示稿只供体验，请先新建自己的稿件。');
    const { id, label, max } = preferenceFields[item.kind];
    let next = typeof item.value === 'string' ? item.value.trim() : '';
    if (!next || next.length > max) throw new Error(label + '需要填写 1 到 ' + max + ' 字。');
    if (item.kind === 'keywords') {
      // Append without discarding an existing restriction in this draft.
      if (!split(next).length) throw new Error('请至少填写一个限制词或别名。');
      const words = split([value(id), next].join('，'));
      if (!words.length || words.length > 12 || words.some(term => term.length > 50)) {
        throw new Error('合并后的限制词和别名最多 12 项，每项 1 到 50 字。');
      }
      next = words.join('，');
    } else if (item.kind === 'direction' && /[\r\n]/.test(next)) {
      throw new Error('文章方向需要写在一行内。');
    }
    if (value(id) === next) return '当前稿件已使用相同的' + label + '。';
    if (item.kind !== 'keywords' && value(id) && !window.confirm('将当前稿件的' + label +
      '替换为「' + next + '」？已有正文和队列中的定稿会保留。')) return '已保留原有' + label + '。';
    $(id).value = next;
    d.localPreferences.add(item.kind);
    modified();
    if (item.kind === 'style') $('GeneratePanel').open = true;
    return '已将' + label + '应用到当前' + platforms[current].label + '稿件。' +
      (item.kind === 'keywords' ? '保留原有限制词，正在重新核对合计次数。' : '下一次试写时生效，未改写正文。');
  }
  async function assistantAction(name) {
    checkAssistantEditor();
    if (name === 'queue') {
      viewQueue(true);
      await sync();
      return '已打开本机发布队列，未提交任何稿件。';
    }
    if (name !== 'review') throw new Error('不支持此操作。');
    if (queueMode) throw new Error('请先返回「写稿与审核」，再检查当前稿件。');
    readInputs();
    return scheduleAudit(true);
  }
  async function fromCenter(ref) {
    if (busy || dialog.open) return showToast('请先完成当前稿件操作。','err');
    switchMainView('daily');
    await sync();
    if (busy || dialog.open || !root.closest('.view-pane')?.classList.contains('is-active')) return;
    viewQueue(false);
    if (draft().article.demo) return notice('请先退出示例或新建稿件，再带入产品资料。');
    await material.fromCenter(ref);
  }
  return { sync, canLeave, fromKnowledge, fromCenter, resume, openQueue: () => { viewQueue(true); sync(); },
    assistantContext, applyAssistantPreference, assistantAction };
}
