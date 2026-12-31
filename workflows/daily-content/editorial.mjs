import fs from 'node:fs';
import path from 'node:path';
import { imageSize } from 'image-size';
import { isAiConfigured } from '../../core/ai.mjs';
import { loadWorkbenchConfig } from '../../core/config.mjs';
import { loadWorkflowDefinition } from '../../core/registry.mjs';
import { auditDraft, writeDraft } from '../kb-manager/assistant.mjs';
import { hasIndex } from '../kb-manager/product-index.mjs';
import { field, list, no, hash, withLibrary, sourcesFor, getDoc, verifiedBytes } from '../kb-manager/store.mjs';
import { checkPowerRatings } from '../pdp-generator/power-check.mjs';
import { loadRulesPack } from '../pdp-generator/steps.mjs';
import { localPictures, normalizeLocal } from './local-material.mjs';

const platforms = ['xiaohongshu', 'sohu', 'zhihu'];
const comments = ['all', 'nobody', 'followee', 'censor', 'follower'];
const sampleSource = {
  name: '虚构示例 DEMO-001', location: '桌面音箱配色方案',
  text: 'DEMO-001 为虚构的桌面音箱。琥珀款有暖橙色圆形振膜，石墨款是深灰色面板配银灰色振膜，也可以两款混搭。示意图无法说明音质或实际尺寸。',
};
const examples = {
  xiaohongshu: {
    title: '桌面音箱，选哪种颜色？',
    body: '先看桌面，再看音箱。\n\n浅木色的桌子上，琥珀款中间那一圈暖橙色很显眼。如果想把视线留给屏幕，可以看看深灰面板、银灰振膜的石墨款。[1]\n\n还有个选法，左右各放一种颜色。拿不准的话，先把两张色样靠在显示器两边，看哪边更顺眼。\n\n图中是虚构的配色示例，只看颜色，不凭图判断声音。[1]',
    extra: '琥珀、石墨，还是左右混搭？',
  },
  sohu: {
    title: '桌面音箱的三种配色思路',
    body: '选桌面音箱，面板颜色和振膜颜色值得分开看。以虚构的 DEMO-001 设计为例，同一个外形，正面圆形区域的颜色一换，视觉重点也跟着变。[1]\n\n琥珀款的暖橙色适合呼应浅木色桌面。石墨款用深灰面板衬银灰振膜，配黑色显示器时，桌面的颜色会更集中。左右混搭则可以让两侧各有一个辨识点。[1]\n\n示意图只展示设计配色。要确认摆得下、接得上，还需查阅实际产品的尺寸和接口资料。',
    extra: '从面板、振膜和桌面底色入手，比较三种搭配。',
  },
  zhihu: {
    title: '只看桌面音箱的配色图，能判断什么？',
    body: '可以判断视觉重点在哪里。至于音质和占地，一张没有尺寸标注的示意图回答不了。[1]\n\n把背景遮住，先看最亮的地方。以虚构的 DEMO-001 为例，琥珀款最容易注意到的是暖橙色圆形振膜，石墨款则在深灰面板上放了银灰色振膜。[1]\n\n再把背景放回来。如果桌面已经有不少彩色小物，增加暖色是否合适，就看你希望音箱融入背景，还是成为桌面的焦点。两边也可以各放一种，先用色样试摆再决定。\n\n这套比较只能帮你选颜色。要谈声音，还需要实际的测试条件和听音记录。',
    extra: '先把颜色问题和性能问题分开。',
  },
};

// Only this exact bundled illustration is public by construction. A local
// replacement, including a private product image, must use the library instead.
const demoDigest = 'e92da1b7a39f4ef605d75ad5e3ba0b1f210ed61c32796d9943f53d60af6d5860';
function demoImage() {
  const file = path.resolve(import.meta.dirname, '../../products/studio-demo/images/pair.svg');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 512 * 1024) no('找不到原版演示配图。');
  const bytes = Buffer.from(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'));
  if (hash(bytes) !== demoDigest) no('本机演示图已有改动，请恢复原版，或通过知识库选择获准配图。');
  return { bytes, mimeType: 'image/svg+xml' };
}

function cleanArticle(input, unfinished = false) {
  const platform = input?.platform;
  if (!platforms.includes(platform)) no('请选择有效的发文平台。');
  const xhs = platform === 'xiaohongshu';
  const sourceIds = list(input.sourceIds ?? [], 12, 96, '引文编号');
  if (sourceIds.length !== (input.sourceIds ?? []).length) no('引文编号重复或缺失，请重新选择。');
  const imageId = field(input.imageId, 80, '图片编号');
  const demo = input.demo === true;
  if (imageId && !xhs) no('仅小红书卡片支持配图。');
  if (demo && (sourceIds.length || imageId || input.local)) no('演示稿不能混用其他资料或图片。');
  const article = {
    platform, demo, sourceIds, imageId, direction: field(input.direction, 300, '创作方向'),
    title: field(input.title, unfinished ? 1000 : xhs ? 40 : 200, '标题'),
    body: field(input.body, unfinished ? 80_000 : 20_000, '正文'),
    extra: field(input.extra, unfinished ? 4000 : xhs ? 100 : 1000, '话题或摘要'),
    keywords: list(input.keywords ?? [], 12, 50, '限制词及别名'), aiDisclosure: input.aiDisclosure === true,
  };
  if (input.local != null) article.local = normalizeLocal(input.local,sourceIds.length);
  if (!unfinished && platform === 'zhihu') {
    const { comment = 'all', topics = '', toc = false } = input.zhihu || {};
    if (!comments.includes(comment) || toc !== false) no('请核对知乎评论权限并关闭自动目录。');
    article.zhihu = { comment, topics: field(topics, 1500, '知乎话题'), toc: false };
  }
  return article;
}

// Preserve work in progress even while editing an overlong title or text.
// Loading a draft never grants an approval or bypasses publication limits.
export function prepareDraft(rootDir, input) {
  const article = cleanArticle(input, true);
  const { sources, sourceHash, photos } = evidence(rootDir, article);
  return { article, sources, sourceHash, photos };
}

function approvedImage(db, id) {
  const doc = getDoc(db, id);
  if (!doc.isPublic || doc.kind !== 'image') no('请选择知识库中可公开的配图。', 403);
  if (hasIndex(db)) {
    if (db.prepare('SELECT ignored FROM org_sources WHERE docId=?').get(id)?.ignored) no('配图已暂停采信。', 403);
    const unverified = db.prepare("SELECT 1 FROM org_entries e LEFT JOIN org_choices c ON c.field=e.field AND c.model=e.model " +
      "WHERE e.docId=? AND e.field!='' AND (e.warning!='' OR (e.model!='' AND (c.optionId IS NULL OR e.id!=c.optionId))) LIMIT 1");
    if (unverified.get(id)) no('配图含未采信的产品参数，请先核对。', 403);
  }
  if (doc.size > 8 * 1024 ** 2) no('单张配图不能超过 8 MiB。');
  const bytes = verifiedBytes(doc);
  let size;
  try { size = imageSize(bytes); } catch { no('无法读取配图，请检查文件。'); }
  if (!['jpg', 'png'].includes(size.type) || !size.width || !size.height || size.width * size.height > 32_000_000) {
    no('请选择不超过 3200 万像素的 JPEG 或 PNG 配图。');
  }
  return { bytes, mimeType: size.type === 'jpg' ? 'image/jpeg' : 'image/png' };
}

function evidence(rootDir, article) {
  const { sourceIds, imageId, demo, platform } = article;
  let sources = [], image, library = '', digests = [];
  if (demo) {
    sources = [{ ...sampleSource }];
    if (platform === 'xiaohongshu') image = demoImage();
  } else if (sourceIds.length || imageId) {
    withLibrary(rootDir, false, (db, env) => {
      if (!db) no('请先选择包含所用资料的知识库。', 409);
      library = env.kbDir;
      if (sourceIds.length) {
        const refs = sourcesFor(db, sourceIds, true);
        sources = refs.map(({ name, location, text }) => ({ name, location, text }));
        digests = refs.map(s => getDoc(db, s.docId).digest);
      }
      if (imageId) image = approvedImage(db, imageId);
    });
  }
  const photos=localPictures(rootDir,article.local);
  if (article.local) {
    for (const item of article.local.excerpts) sources.push({name:'本地摘录',...item});
    if (platform==='xiaohongshu' && !image) image=photos[0];
    digests.push(hash(JSON.stringify(article.local)));
  }
  const sourceHash = hash(JSON.stringify([library, demo, sourceIds, digests, sources, imageId, image && hash(image.bytes)]));
  return { sources, sourceHash, image, photos };
}

const compact = str => str.normalize('NFKC').toLowerCase().replace(/[\p{White_Space}\p{Default_Ignorable_Code_Point}]/gu, '');
function keywordTotal({ title, body, extra, platform, keywords, local }) {
  const terms = [...new Set(keywords.map(compact))].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!terms.length) return 0;
  const pattern = new RegExp(terms.map(t => t.replace(/[.*+?^$()|[\]\\]/g, '\\$&')).join('|'), 'gu');
  const hits = str => (compact(str).replace(/\[\d+\]/g, '').match(pattern) || []).length;
  // The cover repeats both strings exactly once, including hashtags.
  return hits(body) + (platform === 'xiaohongshu' ? 2 : 1) * (hits(title) + hits(extra)) +
    (local?.photos.reduce((n,p)=>n+hits(p.caption),0) || 0);
}

export function reviewArticle({ rootDir, article: input }) {
  const article = cleanArticle(input);
  const { sources, sourceHash, image, photos } = evidence(rootDir, article);
  const { title, body, extra, platform, demo } = article;
  const count = keywordTotal(article);
  const wordCount = [...body.replace(/\[\s*\d+\s*\]|\s/g, '')].length;
  const issues = [], warnings = [];
  const captions=article.local?.photos.map(p=>p.caption).join('\n') || '';
  const text = [title, body, extra, captions].join('\n').normalize('NFKC');
  // Check citations in the body before appending the caption. A caption
  // reference must never substitute for an uncited source-based article.
  const result = auditDraft({ title, body: [body,extra,captions].join('\n'), sources });
  if (!title || !body) issues.push('请填写标题和正文。');
  if (sources.length && !/\[\s*[1-9]\d*\s*\]/.test(body.normalize('NFKC'))) issues.push('正文缺少可追溯的引用编号，如 [1]。');
  for (const issue of result.issues) {
    if (!sources.length && /请先选择可公开的资料|正文缺少可追溯/.test(issue)) continue;
    issues.push(issue);
  }
  for (const message of result.warnings) {
    if (sources.length && message.includes('引用原文中未找到')) issues.push(message);
    else if (!/命中行业敏感词|请核实并标注/.test(message)) warnings.push(message);
  }
  if (count > 2) issues.push('限制词及别名共出现 ' + count + ' 次，每篇最多 2 次。' +
    (platform === 'xiaohongshu' ? '封面重复的标题和附文也会计数。' : ''));
  const rules = loadRulesPack(rootDir);
  const risky = rules.riskyAdWords.filter(term => term && compact(text).includes(compact(term)));
  if (risky.length) issues.push('命中行业敏感词，请修改「' + risky.join('、') + '」。');
  const power = checkPowerRatings({ meta: { 稿件: text.replace(/(\d)\s*瓦/g, '$1W') } }, rootDir);
  issues.push(...power.warnings.slice(0, 5));
  if (/核对摘录「|写清读者的使用场景|从原文提取一个能回答问题的事实|补充本人实际观察到的现象|结合已填写的作者观点|待补出处/.test(text)) {
    issues.push('稿件仍含提纲或待补内容，请补写并核对后再审核。');
  }
  if (!sources.length) warnings.push((article.local?'图片稿':'手写稿')+'未关联引文，请逐项核实产品资料、数据和体验描述。');
  if (image && !demo || photos.length) warnings.push('请核对配图授权、图片内的文字和标识。程序仅统计排版文字和图题。');
  if (article.local?.excerpts.length) warnings.push('本地摘录为导入时的副本，请对照最新原件复核事实和公开授权。');
  if (demo) warnings.push('虚构演示稿仅供本机体验。');
  return { article, audit: { issues: [...new Set(issues)], warnings: [...new Set(warnings)], count, wordCount },
    sourceHash, sources, image, photos };
}

export async function generateArticle({ rootDir, article: input, useAI, fetchImpl, voice, opinion }) {
  const article = cleanArticle(input);
  if (article.demo) {
    if (useAI === true) no('演示稿不调用外部模型。');
    return { article: { ...article, ...examples[article.platform] }, mode: 'local', warnings: ['本机演示使用虚构资料。'] };
  }
  if (article.local && useAI) no('本地资料须预览发送内容并逐次确认后才能使用 AI。',403);
  if (!article.sourceIds.length && !article.local?.excerpts.length) no('请导入本地摘录或从知识库勾选公开引文。');
  const { sources, sourceHash } = evidence(rootDir, article);
  const wf = loadWorkflowDefinition(rootDir, 'daily-content');
  const target = wf.platforms?.[article.platform];
  if (!wf.enabled || !target || target.enabled === false) no('当前发文平台未启用。');
  const style = [target.label, target.wordRange, target.style].filter(Boolean).join('，').slice(0, 130);
  const direction = [article.direction || '从读者的一个具体问题切入', style, article.platform === 'xiaohongshu' ?
    '标题不超过 20 字，封面会重复标题，避免在标题写限制词。' : '标题简短具体。'].filter(Boolean).join('\n');
  const ai = useAI === true ? loadWorkbenchConfig(rootDir).config.ai : null;
  if (useAI === true && !isAiConfigured(ai?.text)) no('请先配置工作台文字模型。');
  // File labels are not needed for generation. No real paths, names,
  // platform account settings, prior text or image bytes go to the model.
  const draft = await writeDraft({
    sources: sources.map(({ text }, i) => ({ text:ai ? text : text.slice(0,1800), name: '资料' + (i + 1), location: '' })),
    ai, fetchImpl, direction, keywords: article.keywords, voice, opinion,
  });
  if (ai && evidence(rootDir, article).sourceHash !== sourceHash) no('生成期间来源已变化，请重新选择资料。', 409);
  const title = !ai && article.platform === 'xiaohongshu' && draft.title.length > 40 ? '从一个具体问题说起' : draft.title;
  return { article: cleanArticle({ ...article, title, body: draft.body }), mode: draft.mode, warnings: draft.warnings };
}
