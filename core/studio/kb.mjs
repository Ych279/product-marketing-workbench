import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getTodayString } from '../config.mjs';
import { reserveOutputDir } from '../output.mjs';
import { isAiConfigured } from '../ai.mjs';
import { runWorkflow } from '../runner.mjs';
import { createOrganizer } from './organizer.mjs';
import { createIncremental } from '../../workflows/kb-manager/incremental.mjs';
import {
  paths, no, field, list, withLibrary, overview, search, detail, changeDocument, getDoc,
  commitPlan, verifiedBytes, sourcesFor, remember, setting, saveStructure,
} from '../../workflows/kb-manager/store.mjs';
import { writeDraft, buildWritingPrompt, auditDraft, buildPlanningPrompt, planLibrary } from '../../workflows/kb-manager/assistant.mjs';

function review(plan, token) {
  return {
    token, mode: plan.mode, structureOnly: !!plan.structureOnly, categories: plan.categories, questions: plan.questions, warnings: plan.warnings,
    documents: plan.documents.map(({ id, name, category, tags, isPublic, duplicate, kind, parts, warnings }) => ({
      id, name, category, tags, isPublic, duplicate, kind, warnings,
      partsCount: parts.length, preview: parts.slice(0, 2).map(s => s.text).join(' ').slice(0, 500),
    })),
  };
}

function checkLibrary(env, plan) {
  if (env.kbDir !== plan.kbDir || env.outputRoot !== plan.outputRoot) no('本机目录已切换，请在当前知识库重新规划。', 409);
}

function writingData(db, body, verify) {
  const sources = sourcesFor(db, body.sourceIds, verify);
  return { goal: setting(db, 'goal', ''), sources, keywords: list(body.keywords ?? [], 12, 50, '关键词'),
    voice: field(body.voice, 2000, '写作风格'), direction: field(body.direction, 500, '文章方向'),
    opinion: field(body.opinion, 2000, '个人观点') };
}

function reviewText(data, body) {
  const title = field(body.title, 200, '标题');
  const text = field(body.body, 20000, '正文');
  return { title, text, audit: auditDraft({ ...data, title, body: text }) };
}

function saveDraft(db, env, body) {
  const data = writingData(db, body, true);
  const { title, text, audit } = reviewText(data, body);
  if (audit.issues.length) no(audit.issues.join(' '));
  const dir = reserveOutputDir(env.outputRoot, '知识库草稿/' + getTodayString());
  const file = path.join(dir, '文章草稿.md');
  const refs = data.sources.map((s, i) => '[' + (i + 1) + '] ' + s.name + ' · ' + s.location);
  const sourceNote = audit.warnings.length ? '\n\n## 待核对\n\n' + audit.warnings.map(t => '- ' + t).join('\n') : '';
  remember(db, 'voice', data.voice);
  remember(db, 'keywords', data.keywords);
  fs.writeFileSync(file, '# ' + title + '\n\n' + text + '\n\n## 写作依据（供核对）\n\n' +
    refs.join('\n\n') + sourceNote + '\n', { flag: 'wx' });
  return { path: file };
}

// Only the in-memory scan may supply filenames and extracted text for import.
// The browser sends back ids, categories, tags and explicit visibility choices.
export function createKnowledgeApi(rootDir, fetchImpl) {
  const organizer = createOrganizer(rootDir,fetchImpl);
  const queue = createIncremental(rootDir);
  let pending;
  let busy = false;
  let expiry;
  const clear = () => { pending = undefined; clearTimeout(expiry); };
  function cache(plan) {
    clear();
    pending = { token: randomUUID(), plan };
    expiry = setTimeout(clear, 30 * 60_000);
    expiry.unref();
    return review(plan, pending.token);
  }

  async function makePlan(body) {
    if (busy) no('正在整理另一批资料，请稍候。', 409);
    busy = true;
    try {
      const categoryNames = list(body.categoryNames ?? [], 150, 40, '已有分类');
      if (body.structureOnly === true) {
        const { config, kbDir, outputRoot } = paths(rootDir, {}, true);
        const goal = field(body.goal, 500, '建库目标');
        if (!goal) no('请先写下建库目标，例如常需要帮哪类用户解决什么问题。');
        const proposal = await planLibrary({ goal, documents: [], categoryNames, fetchImpl,
          ai: body.useAI === true ? config.ai : null });
        checkLibrary(paths(rootDir), { kbDir, outputRoot });
        return cache({ ...proposal, structureOnly: true, kbDir, outputRoot, documents: [], goal, warnings: [] });
      }
      const { state } = await runWorkflow({ rootDir, workflowId: 'kb-manager', options: {
        dir: body.sourceDir, goal: body.goal, useAI: body.useAI === true, categoryNames,
        useVision: body.useVision === true, quiet: true, fetchImpl,
      } });
      if (!state.plan) no('知识库没有生成规划，请核对工作流配置。');
      checkLibrary(paths(rootDir), state.plan);
      return cache(state.plan);
    } finally { busy = false; }
  }

  async function revise(body) {
    const before = pending.plan;
    const { config } = paths(rootDir, {}, true);
    const chosen = list(body.selectedIds, 100, 80, '选择的资料');
    const documents = before.documents.filter(d => !d.duplicate && chosen.includes(d.id));
    if ((!documents.length && !before.structureOnly) || documents.length !== chosen.length) no('请选择本次预览中的新资料。');
    for (const doc of documents) verifiedBytes(doc);
    const options = { documents, goal: field(body.goal, 500, '建库目标'), feedback: body.feedback,
      categoryNames: body.categoryNames ?? [] };
    if (body.action === 'prompt') return { prompt: buildPlanningPrompt(options) };
    if (body.action !== 'import' && !(body.action === 'model' && body.useAI === true)) no('请确认本次规划方式。');
    busy = true;
    try {
      const result = await planLibrary({ ...options, fetchImpl,
        ai: body.action === 'model' ? config.ai : null,
        pasted: body.action === 'import' ? body.response ?? '' : undefined });
      if (pending?.plan !== before) no('预览已到期，请重新扫描。', 409);
      checkLibrary(paths(rootDir), before);
      const revised = before.documents.map(doc => {
        const match = result.assignments.find(item => item.id === doc.id);
        return match ? { ...doc, category: match.category, tags: match.tags } : doc;
      });
      return cache({ ...before, documents: revised, goal: options.goal, mode: result.mode,
        categories: result.categories, questions: result.questions });
    } finally { busy = false; }
  }

  async function handle(method, action, body) {
    if (action.startsWith('organize/')) return organizer.handle(method,action.slice('organize/'.length),body);
    if (method === 'GET') {
      if (action === 'state') return withLibrary(rootDir, false, (db, { config, kbDir, outputRoot }) => ({
        kbDir, outputRoot, ready: !!(kbDir && outputRoot), aiText: isAiConfigured(config.ai?.text),
        aiVision: isAiConfigured(config.ai?.vision), scanDirs: setting(db,'scanDirs',[]), ...overview(db),
      }));
      if (action === 'search') return withLibrary(rootDir, false, db => search(db, body));
      if (action === 'document') return withLibrary(rootDir, false, db => detail(db, body));
      if (action === 'image') return withLibrary(rootDir, false, db => {
        const doc = getDoc(db, body.id);
        const type = { '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png', '.webp': 'webp', '.gif': 'gif',
          '.bmp': 'bmp' }[path.extname(doc.name).toLowerCase()];
        if (!type || doc.kind !== 'image') no('只能预览已入库图片。');
        return { image: verifiedBytes(doc), mime: 'image/' + type };
      });
    }
    if (method !== 'POST') no('未找到知识库操作。', 404);
    if (!body || typeof body !== 'object' || Array.isArray(body)) no('请使用 JSON 对象。');
    if (action === 'plan') return makePlan(body);
    if (action === 'scan' || action === 'next') {
      if (busy) no('正在处理其他资料，请稍后。',409);
      busy = true;
      try {
        const env = paths(rootDir,{},true);
        if (body.libraryDir !== undefined && body.libraryDir !== env.kbDir) no('目录已变，请刷新后重试。',409);
        if (action === 'scan') return await queue.scan(body);
        const {plan,...progress} = await queue.next(body);
        if (plan) {
          checkLibrary(paths(rootDir),plan);
          progress.preview = cache({...plan,scanDirs:progress.dirs});
        }
        return progress;
      } finally { busy = false; }
    }
    if (action === 'discard') {
      if (pending && body.token === pending.token) clear();
      return { ok: true };
    }
    if (action === 'commit' || action === 'replan') {
      if (!pending || busy || body.token !== pending.token) no('预览已过期或正在更新，请重新规划。', 409);
      checkLibrary(paths(rootDir, {}, true), pending.plan);
      if (action === 'replan') return revise(body);
      const save = pending.plan.structureOnly ? saveStructure : commitPlan;
      const result = withLibrary(rootDir, true, db => {
        const result = save(db, pending.plan, body);
        if (pending.plan.scanDirs) remember(db,'scanDirs',pending.plan.scanDirs);
        return result;
      });
      clear();
      return result;
    }
    if (action === 'edit' || action === 'remove') {
      return withLibrary(rootDir, true, db => changeDocument(db, action, body));
    }
    if (action === 'write') {
      const env = paths(rootDir, {}, true);
      const data = withLibrary(rootDir, false, db => writingData(db, body, true));
      const ai = body.useAI === true ? env.config.ai : null;
      const draft = await writeDraft({ ...data, ai, fetchImpl });
      if (ai) {
        checkLibrary(paths(rootDir), env);
        withLibrary(rootDir, false, db => sourcesFor(db, body.sourceIds));
      }
      return { ...draft, prompt: buildWritingPrompt(data), sources: data.sources,
        audit: auditDraft({ ...data, title: draft.title, body: draft.body }) };
    }
    if (action === 'audit') return withLibrary(rootDir, false, db => reviewText(writingData(db, body, false), body).audit);
    if (action === 'save') return withLibrary(rootDir, true, (db, env) => saveDraft(db, env, body));
    no('未找到知识库操作。', 404);
  }
  return { handle, clear() { clear(); organizer.clear(); queue.clear(); } };
}
