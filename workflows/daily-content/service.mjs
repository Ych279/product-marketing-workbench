import { randomUUID } from 'node:crypto';
import { isAiConfigured } from '../../core/ai.mjs';
import { loadWorkbenchConfig, requireOutputRoot } from '../../core/config.mjs';
import { hash, no, field } from '../kb-manager/store.mjs';
import { reviewArticle, generateArticle, prepareDraft } from './editorial.mjs';
import { renderCard } from './cards.mjs';
import { checkSpace, draftSpace, localPictures, persistPictures, readLocal, retainPictures } from './local-material.mjs';
import { createLocalCopy } from './local-copy.mjs';
import { zhihuPreview, zhihuAccount, submitZhihu } from './zhihu.mjs';
import { publicationSettings, deliver, requireReview } from './steps.mjs';
import { withLedger, listJobs, getJob, publicJob, conflicts, insert, save, writeReceipt, listDrafts, editDraft } from './ledger.mjs';

const lifetime = 10 * 60_000;
const actionable = new Set(['scheduled', 'ready']);
const proof = (job, article, card) => hash(JSON.stringify([article, job.sourceHash, job.channel, job.scheduledAt,
  job.accountId, job.accountLabel, card && hash(card), job.channel === 'zhihu-api' ? zhihuPreview(article) : null]));

function validateUrl(value, platform) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || value.length > 1500) no('请填写发布后的 HTTPS 作品链接。');
  let url;
  try { url = new URL(value); } catch { no('作品链接格式无效。'); }
  const patterns = {
    zhihu: /^zhuanlan\.zhihu\.com\/p\/\d+\/?$/,
    xiaohongshu: /^(?:(?:www\.)?xiaohongshu\.com\/(?:explore|discovery\/item)\/[a-z0-9_-]+|xhslink\.com\/(?:[a-z]\/)?[a-z0-9_-]+)\/?$/i,
    sohu: /^(?:www\.|m\.)?sohu\.com\/a\/[0-9_]+\/?$/,
  };
  if (url.username || url.password || url.port || !patterns[platform].test(url.host + url.pathname)) {
    no('请填写本篇作品在对应平台的正式链接，不能填写创作中心或其他网站。');
  }
  // Strip tracking parameters and share tokens before saving a link.
  return url.origin + url.pathname;
}

function schedule(value, now) {
  if (value === '' || value == null) return '';
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || Date.parse(value) <= now) no('请选择将来的时间，或清空时间直接进入待发布。');
  return new Date(value).toISOString();
}

export function createDailyApi(rootDir, { fetchImpl, env = process.env, now = Date.now } = {}) {
  const previews = new Map();
  const localCopy = createLocalCopy({rootDir,fetchImpl,now,
    platformFor:id=>publicationSettings(rootDir,id).platforms.find(p=>p.id===id)});
  const currentRoot = () => requireOutputRoot({ rootDir });
  const account = () => zhihuAccount(env);
  const publicAccount = () => {
    const { id, ...metadata } = account();
    return { ...metadata, id: id.slice(0, 8) };
  };
  function review(article) {
    publicationSettings(rootDir, article?.platform);
    return reviewArticle({ rootDir, article });
  }
  function validated(job, article, card) {
    const checked = requireReview(review(article));
    if (checked.sourceHash !== job.sourceHash || proof(job, checked.article, card) !== job.seal) {
      no('配图、定稿或依据已变更，原任务已停止，请重新审核。', 409);
    }
    // An old, closed task can be copied into a new draft after rotating credentials.
    // The original proof never authorizes sending it under the new account.
    if (job.channel === 'zhihu-api' && (!job.state || actionable.has(job.state)) &&
        (job.accountId !== account().id || !account().ready || job.accountLabel !== account().label)) {
      no('发布账号或凭据已变化，请重新预览和确认。', 409);
    }
    return checked;
  }

  function clearExpired() {
    for (const [token, data] of previews) if (data.expires <= now()) previews.delete(token);
  }
  function remember(data) {
    clearExpired();
    const token = randomUUID();
    previews.set(token, { ...data, expires: now() + lifetime });
    while (previews.size > 12) previews.delete(previews.keys().next().value);
    return token;
  }
  function consume({ token, confirmed }, purpose, id) {
    if (confirmed !== true) no('请核对本篇稿件并明确确认。', 403);
    const item = previews.get(token);
    if (!item || item.purpose !== purpose || item.id !== id) no('请先重新预览本篇定稿。', 409);
    previews.delete(token);
    if (item.expires <= now() || item.root !== currentRoot()) no('预览已过期或目录已切换，请重新核对。', 409);
    return item;
  }
  function present({ article, audit, sources }, job, token, card, warnings = []) {
    return { article, audit, sources, warnings, token, account: publicAccount(),
      cardUrl: card ? '/api/daily/card?token=' + token : '',
      zhihuPreview: job.channel === 'zhihu-api' ? zhihuPreview(article) : undefined };
  }
  function state() {
    const { config } = loadWorkbenchConfig(rootDir);
    const hasOutput = !!config.paths?.outputRoot?.trim();
    const { platforms } = publicationSettings(rootDir);
    const local = hasOutput ? withLedger(rootDir, false, (db, root) => {
      const space = draftSpace(root, config);
      return { jobs: listJobs(db, root, now()), draftSpace: space,
        drafts: listDrafts(db, space).filter(row => platforms.some(p => p.id === row.platform)) };
    }) : { jobs: [], draftSpace: '', drafts: [] };
    return { platforms, account: publicAccount(), ...local, aiText: isAiConfigured(config.ai?.text),
      aiVision:isAiConfigured(config.ai?.vision),hasOutput, hasLibrary: !!config.paths?.kbDir?.trim() };
  }
  function draftAction(action, body) {
    const root = currentRoot();
    const space = draftSpace(root, loadWorkbenchConfig(rootDir).config);
    if (body.draftSpace !== space) no('默认输出目录或知识库已切换，请先核对当前目录。', 409);
    const { platform, revision } = body;
    if (typeof platform !== 'string') no('请选择草稿平台。');
    publicationSettings(rootDir, platform);
    const change = (content,photos) => withLedger(rootDir, action !== 'load-draft',db => {
      if(content) persistPictures(db,content.article,photos);
      return editDraft(db, space, platform, revision, action, content, now());
    }, root);
    if (action === 'delete-draft') {
      if (body.confirmed !== true) no('请确认删除本机草稿。', 403);
      return change();
    }
    // Incomplete edits and unresolved review issues can be saved, but sources
    // must be public and unchanged. Never deserialize a publishing permission.
    const data = action === 'load-draft' ? change() : body;
    if (data.article?.platform !== platform || data.article.demo) no('仅可保存或继续当前平台的非演示稿件。');
    const { article, sources, sourceHash, photos } = prepareDraft(rootDir, data.article);
    if (action === 'load-draft' && sourceHash !== data.sourceHash) no('草稿依据或配图有变化，请先核对知识库。', 409);
    const voice = field(data.voice, 2000, '语言习惯'), opinion = field(data.opinion, 2000, '个人观点');
    if (!article.title && !article.body && !article.extra && !article.imageId && !article.sourceIds.length &&
      !article.local && !voice && !opinion) no('请先填写稿件或选择资料。');
    if (action === 'load-draft') {
      retainPictures(rootDir,article.local,photos);
      return { article, voice, opinion, sources };
    }
    return change({ article, voice, opinion, sourceHash },photos);
  }
  async function preview(body) {
    const { config } = loadWorkbenchConfig(rootDir);
    const root = config.paths?.outputRoot?.trim() ? currentRoot() : '';
    const checked = requireReview(review(body.article));
    const { article, sourceHash } = checked;
    const { channel } = body;
    const scheduledAt = schedule(body.scheduledAt, now());
    if (!['manual', 'zhihu-api'].includes(channel)) no('请选择发布方式。');
    const auth = account();
    if (channel === 'zhihu-api') {
      if (article.demo || article.platform !== 'zhihu') no('接口投稿限已授权的知乎正式文章。', 403);
      if (article.local?.photos.length) no('知乎授权接口仅支持纯文字。含本地图片请使用网页辅助发布。');
      if (!auth.ready) no(auth.reason, 403);
      if (typeof body.article.aiDisclosure !== 'boolean') no('请确认 AI 创作声明。');
      zhihuPreview(article);
    }
    const job = { channel, sourceHash, scheduledAt,
      accountId: channel === 'zhihu-api' ? auth.id : '',
      accountLabel: channel === 'zhihu-api' ? auth.label : '网页自行确认' };
    const warnings = [];
    if (root) withLedger(rootDir, false, (db, folder) => {
      if (conflicts(db, article)) no('该平台已有相同正文的任务或发布记录，请查看发布队列。', 409);
      if (listJobs(db, folder, now()).some(j => j.platform === article.platform && j.title === article.title && !j.demo)) {
        warnings.push('该平台已有同名稿件，请核对是否重复。');
      }
    }, root);
    const card = article.platform === 'xiaohongshu' ? await renderCard(checked) : null;
    job.seal = proof(job, article, card);
    if (card) validated(job, article, card);
    const token = remember({ purpose: 'approve', job, root, article, card });
    return present(checked, job, token, card, warnings);
  }
  function approve(body) {
    currentRoot();
    const { job, root, article, card } = consume(body, 'approve');
    const checked=validated(job, article, card);
    const time = now();
    const date = new Date(time).toISOString();
    const scheduled = Date.parse(job.scheduledAt) > time;
    Object.assign(job, { id: randomUUID(), title: article.title, platform: article.platform, demo: article.demo,
      direction: article.direction, createdAt: date, updatedAt: date, state: scheduled ? 'scheduled' : 'ready',
      message: scheduled ? '到点提醒，仍需逐篇确认。' : '已审核，尚未发布。' });
    withLedger(rootDir, true, (db, folder) => {
      persistPictures(db,article,checked.photos);
      insert(db, folder, job, article, card);
    }, root);
    return { job: publicJob(job, time) };
  }

  function invalidate(root, job, err) {
    if (!actionable.has(job.state)) return;
    withLedger(rootDir, true, (db, folder) => {
      const fresh = getJob(db, folder, job.id, now()).job;
      if (actionable.has(fresh.state)) save(db, fresh, { state: 'invalid', message: '定稿或授权已失效，请重新审核。' }, now());
    }, root);
    no(err.message, 409);
  }
  function inspect(id) {
    const root = currentRoot();
    const data = withLedger(rootDir, false, (db, folder) => getJob(db, folder, id, now()), root);
    // A temporarily different library does not revoke a local draft.
    if(data.article.local) checkSpace(rootDir,data.article.local.space);
    let checked;
    try { checked = validated(data.job, data.article, data.card); }
    catch (err) {
      invalidate(root, data.job, err);
      // Past receipts are still visible in the queue, but withdrawn sources are not.
      throw err;
    }
    return { ...data, root, checked };
  }
  function detail(id) {
    const { job, root, checked, article, card } = inspect(id);
    const purpose = job.channel === 'zhihu-api' && job.state === 'ready' ? 'submit' : 'inspect';
    const token = remember({ purpose, id, root, article, job, card });
    return { ...present(checked, job, token, card), job: publicJob(job, now()) };
  }

  function log(result) {
    if (result.job.state !== 'published') return result;
    try {
      const { wf } = publicationSettings(rootDir);
      writeReceipt(rootDir, result.root, wf.output?.publishLogPath, result.job);
    } catch {
      result.job.message += ' 结果已存本机队列，但 CSV 台账写入失败，请勿重复投稿。';
    }
    return result;
  }

  function record(body) {
    if (body.confirmed !== true) no('请先核实平台实际结果。', 403);
    const { id, state } = body;
    const result = withLedger(rootDir, true, (db, root) => {
      const { job } = getJob(db, root, id, now());
      const allowed = (job.channel === 'manual' && job.state === 'ready') || ['submitted', 'unknown'].includes(job.state);
      if (job.demo || !allowed || !['submitted', 'rejected', 'published'].includes(state) || state === job.state) {
        no('当前任务不能登记此发布结果。', 409);
      }
      if (job.channel === 'manual' && job.state === 'ready') {
        const row = getJob(db, root, id, now());
        validated(job, row.article, row.card);
      }
      const url = state === 'published' ? validateUrl(body.url, job.platform) : '';
      const label = { published: '已发布', rejected: '已退回', submitted: '平台审核中' }[state];
      return { root, job: save(db, job, { state, url, message: '手动登记 · ' + label, receipt: '本人核实' }, now()) };
    });
    return { job: log(result).job };
  }

  async function submit(body) {
    const { root, job: previewed } = consume(body, 'submit', body.id);
    // Claim transaction is committed before a single outbound request. Even
    // a second Studio process or two valid previews cannot both dispatch.
    const claimed = withLedger(rootDir, true, (db, folder) => {
      const entry = getJob(db, folder, body.id, now());
      const { job, article, card } = entry;
      if(article.local) checkSpace(rootDir,article.local.space);
      if (job.channel !== 'zhihu-api' || job.demo || job.state !== 'ready' || job.seal !== previewed.seal) {
        no('这篇稿件不在待发布状态，请刷新队列。', 409);
      }
      try { validated(job, article, card); }
      catch (err) {
        save(db, job, { state: 'invalid', message: '审核已失效，未提交。' }, now());
        return { error: err.message };
      }
      save(db, job, { state: 'sending', message: '正在提交，请勿重复操作。' }, now());
      return entry;
    }, root);
    if (claimed.error) no(claimed.error, 409);
    const receipt = await submitZhihu({ article: claimed.article, accountId: claimed.job.accountId,
      confirmed: true, env, fetchImpl });
    const result = withLedger(rootDir, true, (db, folder) => {
      const { job } = getJob(db, folder, body.id, now());
      if (!['sending', 'unknown'].includes(job.state)) no('发布记录已变更，请手动核实。', 409);
      return { root, job: save(db, job, { ...receipt, receipt: '知乎接口' }, now()) };
    }, root, true);
    return { job: log(result).job };
  }

  async function handle(method, action, body = {}) {
    clearExpired();
    if (method === 'GET' && action === 'state') return state();
    if (method === 'GET' && action === 'local-image') {
      const [photo]=localPictures(rootDir,{space:body.space,photos:[{id:body.id}]});
      return {image:photo.bytes,mime:photo.mimeType};
    }
    if (method === 'GET' && action === 'card') {
      const item = previews.get(body.token);
      if (!item?.card) no('封面预览已失效，请重新打开。', 404);
      validated(item.job, item.article, item.card);
      return { image: item.card, mime: 'image/png' };
    }
    if (method !== 'POST' || !body || typeof body !== 'object' || Array.isArray(body)) no('发文请求无效。');
    if (action==='local-read') return readLocal(rootDir,body);
    if (action==='local-bind') {
      currentRoot();
      if(body.confirmed!==true) no('请确认所选资料的公开使用范围。',403);
      const {article,photos}=prepareDraft(rootDir,body.article);
      retainPictures(rootDir,article.local,photos);
      return {ok:true};
    }
    if (action==='local-preview'||action==='local-fill') return localCopy(action,body);
    if (['save-draft', 'load-draft', 'delete-draft'].includes(action)) return draftAction(action, body);
    if (action === 'generate') {
      publicationSettings(rootDir, body.article?.platform);
      return generateArticle({ rootDir, article: body.article, useAI: body.useAI === true, voice: body.voice, opinion: body.opinion, fetchImpl });
    }
    if (action === 'audit') {
      const { audit, sources } = review(body.article);
      return { audit, sources };
    }
    if (action === 'preview') return preview(body);
    if (action === 'approve') return approve(body);
    if (action === 'detail') return detail(body.id);
    if (action === 'submit') return submit(body);
    if (action === 'record') return record(body);
    if (action === 'cancel') return withLedger(rootDir, true, (db, root) => {
      const { job } = getJob(db, root, body.id, now());
      if (!actionable.has(job.state)) no('当前状态不可取消。', 409);
      return { job: save(db, job, { state: 'cancelled', message: '已取消，未提交。' }, now()) };
    });
    if (action === 'export') {
      const { job, root, article, card, checked } = inspect(body.id);
      if (!actionable.has(job.state)) no('只能为待发布或已排期的任务导出素材。', 409);
      const { wf } = publicationSettings(rootDir, job.platform);
      return withLedger(rootDir, true, (db, folder) => {
        const fresh = getJob(db, folder, job.id, now()).job;
        if (!actionable.has(fresh.state)) no('已取消或已有结果，不能继续导出。', 409);
        const output = deliver({ rootDir, root, wf, article, card, photos:checked.photos });
        return { ...output, job: save(db, fresh, { outDir: output.outDir }, now()) };
      }, root);
    }
    no('发文操作不存在。', 404);
  }
  return { handle };
}
