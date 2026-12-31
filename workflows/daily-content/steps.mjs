import fs from 'node:fs';
import path from 'node:path';
import { requireOutputRoot, getTodayString } from '../../core/config.mjs';
import { reserveOutputDir } from '../../core/output.mjs';
import { loadWorkflowDefinition } from '../../core/registry.mjs';
import { no } from '../kb-manager/store.mjs';
import { reviewArticle, generateArticle } from './editorial.mjs';
import { renderCard } from './cards.mjs';

const links = {
  xiaohongshu: 'https://creator.xiaohongshu.com/',
  sohu: 'https://mp.sohu.com/',
  zhihu: 'https://zhuanlan.zhihu.com/write',
};

export function publicationSettings(rootDir, platform) {
  const wf = loadWorkflowDefinition(rootDir, 'daily-content');
  if (!wf.enabled || wf.status !== 'active') no('发文工作流未启用。若保留了旧版配置，请对照新版 daily-content/workflow.yaml 更新。');
  const platforms = Object.entries(links).flatMap(([id, editorUrl]) => {
    const config = wf.platforms?.[id];
    if (!config || config.enabled === false) return [];
    return [{ id, editorUrl, label: config.label, style: config.style, wordRange: config.wordRange }];
  });
  if (platform !== undefined && !platforms.some(p => p.id === platform)) no('该平台已停用或不存在。');
  return { wf, platforms };
}

export function requireReview(review) {
  if (review.audit.issues.length) no(review.audit.issues.join(' '));
  return review;
}

// The public package never contains private references, local file names,
// platform secrets, source excerpts, account aliases or the moderation notes.
export function deliver({ rootDir, root, wf, article, card, photos=[] }) {
  const output = requireOutputRoot({ rootDir, outRootOverride: root });
  const pattern = wf.output?.subDirPattern || '每日发文/{date}/{platform}';
  const dir = pattern.replaceAll('{date}', getTodayString()).replaceAll('{platform}', article.platform);
  if (article.platform === 'xiaohongshu' && !card) no('小红书封面未生成，请重新预览。');
  const outDir = reserveOutputDir(output, dir);
  const files = [];
  function write(name, bytes) {
    const file = path.join(outDir, name);
    fs.writeFileSync(file, bytes, { flag: 'wx' });
    files.push(file);
  }
  const { title, body, extra, platform } = article;
  const content = [body, extra].filter(Boolean).join('\n\n');
  const prefix = article.demo ? '仅演示-' : '';
  if (platform === 'sohu') {
    // Keep pasted text literal when importing the generated Markdown.
    const md = line => line.replace(/([\\\x60*_[\]{}()#+.!|>~-])/g, '\\$1')
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;');
    write(prefix + '文章.md', '# ' + md(title) + '\n\n' + content.split(/\r?\n/).map(md).join('  \n') + '\n');
  } else {
    write(prefix + '标题.txt', title);
    write(prefix + '正文.txt', content);
  }
  if (card) write(prefix + '01-封面.png', card);
  if (photos.length) {
    const titles=[];
    photos.forEach((photo,i)=>{
      const name=String(i+(card?2:1)).padStart(2,'0')+'-配图.jpg';
      write(name,photo.bytes);
      if (article.local.photos[i].caption) titles.push(name+'  '+article.local.photos[i].caption);
    });
    if (titles.length) write('图片标题.txt',titles.join('\n'));
  }
  return { outDir, files };
}

// CLI requests are deliberately local-only. A file, an agent, or a saved
// draft cannot approve a post on the user's behalf.
export function prepareContext({ rootDir, options, state }) {
  state.root = requireOutputRoot({ rootDir, outRootOverride: options.outRoot });
}
export const STEP_HANDLERS = {
  async 'load-draft'({ rootDir, options, state }) {
    if (options.demo) {
      const platform = options.platform || 'xiaohongshu';
      state.article = (await generateArticle({ rootDir, article: { platform, demo: true }, useAI: false })).article;
    } else {
      if (typeof options.file !== 'string' || path.extname(options.file).toLowerCase() !== '.json') no('请提供 --file 稿件.json 或 --demo。');
      const stat = fs.lstatSync(options.file);
      if (!stat.isFile() || stat.size > 256 * 1024) no('请选择 256 KiB 以内的 JSON 稿件。');
      state.article = JSON.parse(fs.readFileSync(options.file, 'utf8').replace(/^\uFEFF/, ''));
    }
    publicationSettings(rootDir, state.article?.platform);
  },
  'check-draft'({ rootDir, state, options }) {
    const review = reviewArticle({ rootDir, article: state.article });
    state.audit = review.audit;
    if (!options.quiet) review.audit.warnings.forEach(w => console.log(w));
    requireReview(review);
  },
  async 'export-package'({ rootDir, state, workflow, options }) {
    const review = requireReview(reviewArticle({ rootDir, article: state.article }));
    const { article, sourceHash } = review;
    const card = article.platform === 'xiaohongshu' ? await renderCard(review) : null;
    if (requireReview(reviewArticle({ rootDir, article })).sourceHash !== sourceHash) no('来源已变化，请重新审核。');
    Object.assign(state, deliver({ rootDir, root: state.root, wf: workflow, article, card, photos: review.photos }));
    if (!options.quiet) console.log('仅导出到本机，尚未发布。', state.outDir);
  },
};
