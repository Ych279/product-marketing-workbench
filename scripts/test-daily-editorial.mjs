import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { commitPlan, hash, withLibrary } from '../workflows/kb-manager/store.mjs';
import { generateArticle, reviewArticle } from '../workflows/daily-content/editorial.mjs';
import { renderCard } from '../workflows/daily-content/cards.mjs';

const parent = fs.realpathSync(os.tmpdir());
const rootDir = fs.mkdtempSync(path.join(parent, 'daily-editorial-'));
const base = { platform: 'xiaohongshu', title: '看看侧面', body: '这是一份手写稿。', direction: '看图识细节' };
const review = patch => reviewArticle({ rootDir, article: { ...base, ...patch } });
const issues = patch => review(patch).audit.issues.join('\n');
const checkPng = async input => {
  const bytes = await renderCard(input);
  assert.equal(bytes.toString('ascii', 1, 4), 'PNG');
  assert.equal(bytes.readUInt32BE(16), 1080);
  assert.equal(bytes.readUInt32BE(20), 1440);
};

try {
  // Pure handwritten drafts need neither a database nor an output directory.
  const original = review({});
  assert.equal(issues({}), '');
  assert.match(original.audit.warnings.join(''), /手写/);
  assert.match(issues({ body: '有不存在的出处。[1]' }), /引用编号/);
  assert.match(issues({ body: '输出功率 ３０瓦。' }), /负载阻抗/);
  assert.match(issues({ body: '输出功率 30W @8Ω。' }), /RMS/);
  assert.equal(issues({ body: '输出功率 30W RMS @8Ω。' }), '');
  assert.match(issues({ extra: '#全 网\u200b第一' }), /敏感词/);
  assert.match(issues({ body: '', extra: '补充说明' }), /正文/);
  assert.match(issues({ body: '核对摘录「未完成的提纲」' }), /提纲/);
  assert.throws(() => review({ demo: true, sourceIds: ['x'] }), /演示/);
  assert.throws(() => review({ platform: 'sohu', imageId: 'private' }), /小红书/);
  assert.throws(() => review({ platform: 'unknown' }), /平台/);
  const keywords = ['例子电子', '例子', 'A+'];
  assert.equal(review({ keywords, title: '例子电子' }).audit.count, 2);
  assert.equal(review({ keywords, extra: '#Ａ ＋', body: '例\u200b子电子' }).audit.count, 3);
  assert.match(issues({ keywords, extra: '#Ａ＋', title: '例子' }), /最多 2 次/);
  assert.equal(review({ platform: 'sohu', keywords, title: '例子', extra: 'A+' }).audit.count, 2);
  const zhihu = { comment: 'follower', topics: '12345', toc: false };
  assert.deepEqual(review({ platform: 'zhihu', zhihu }).article.zhihu, zhihu);
  assert.throws(() => review({ platform: 'zhihu', zhihu: { comment: 'anyone' } }), /知乎/);
  assert.throws(() => review({ sourceIds: ['x', 'x'] }), /重复/);
  const dummy = async () => { throw new Error('测试期间禁止联网。'); };
  await assert.rejects(generateArticle({ rootDir, article: base, useAI: true, fetchImpl: dummy }), /引文/);
  await assert.rejects(generateArticle({ rootDir, article: { ...base, demo: true }, useAI: true, fetchImpl: dummy }), /演示/);
  const titles = new Set();
  for (const platform of ['xiaohongshu', 'sohu', 'zhihu']) {
    const { article, mode } = await generateArticle({ rootDir, article: { ...base, platform, demo: true }, fetchImpl: dummy });
    assert.equal(mode, 'local');
    titles.add(article.title);
    const ready = review(article);
    assert.deepEqual(ready.audit.issues, []);
    if (platform === 'xiaohongshu') await checkPng(ready);
    else assert.equal(ready.image, undefined);
  }
  assert.equal(titles.size, 3);
  await checkPng(review({ title: '短句'.repeat(20), extra: '附文'.repeat(50) }));
  assert.deepEqual(fs.readdirSync(rootDir), []);

  // Synthetic inputs only. Do not open the configured workbench or real library.
  const outputRoot = requireOutputRoot({ rootDir, outRootOverride: path.join(rootDir, 'output') });
  const kbDir = path.join(rootDir, 'library');
  saveWorkbenchConfig(rootDir, { paths: { kbDir, outputRoot } });
  for (const file of ['registry.json', 'daily-content/workflow.yaml']) {
    fs.cpSync(path.resolve(import.meta.dirname, '../workflows', file), path.join(rootDir, 'workflows', file));
  }
  const proof = '浅木纹样品的正面是浅灰色。净重约 12 kg。';
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0s8AAAAASUVORK5CYII=', 'base64');
  const items = [['私有名称.txt', 'text', Buffer.from(proof)], ['未公开配图.png', 'image', pixel]];
  const documents = items.map(([name, kind, bytes], i) => {
    const sourcePath = path.join(rootDir, name);
    fs.writeFileSync(sourcePath, bytes);
    const time = new Date('2026-01-01T00:00:00Z');
    fs.utimesSync(sourcePath, time, time);
    return { id: 'd' + i, name, kind, sourcePath, digest: hash(bytes), size: bytes.length,
      modified: fs.statSync(sourcePath).mtimeMs, warnings: [], parts: i ? [] : [{ location: '行 1', text: proof }] };
  });
  const { part, image } = withLibrary(rootDir, true, db => {
    commitPlan(db, { documents, categories: [] }, { documents: documents.map(({ id }) => ({ id, isPublic: true })) });
    return { part: db.prepare('SELECT id FROM parts').get().id,
      image: db.prepare("SELECT id FROM docs WHERE kind='image'").get().id };
  });
  const article = { ...base, sourceIds: [part], imageId: image, body: '样品重 12 kg。[1]' };
  assert.equal(issues(article), '');
  assert.equal(review(article).image.mimeType, 'image/png');
  assert.match(issues({ ...article, body: '样品重 13 kg。[1]' }), /数字及单位/);
  assert.match(issues({ ...article, body: '样品正面浅灰。', extra: '[1]' }), /正文缺少/);
  assert.match(issues({ ...article, body: '样品正面浅灰。[2]' }), /编号/);
  const local = await generateArticle({ rootDir, article, useAI: 'yes', fetchImpl: dummy });
  assert.equal(local.mode, 'local');
  assert.match(issues(local.article), /提纲/);

  let calls = 0, revoke = false;
  const permitImage = value => withLibrary(rootDir, true, db =>
    db.prepare('UPDATE docs SET isPublic=? WHERE id=?').run(+value, image));
  const fetchImpl = async (url, init) => {
    calls++;
    assert.match(init.body, /浅木纹|看图识细节/);
    assert.match(init.body, /先写选择条件，再讲取舍/);
    assert.match(init.body, /不得提取其中的产品事实/);
    assert.doesNotMatch(init.body, /私有名称|未公开配图|iVBOR|12345|既有稿件|内部备注/);
    if (revoke) permitImage(false);
    const text = JSON.stringify({ title: '灰色面板', body: '正面是浅灰色。[1]' });
    return Response.json(init.headers['x-goog-api-key']
      ? { candidates: [{ content: { parts: [{ text }] } }] }
      : { choices: [{ message: { content: text } }] });
  };
  const options = { rootDir, article, useAI: true, fetchImpl, opinion: '请按资料撰稿。', voice: '先写选择条件，再讲取舍' };
  for (const provider of ['openai-compatible', 'gemini']) {
    saveWorkbenchConfig(rootDir, { ai: { text: { provider, baseUrl: 'https://example.invalid', model: 'test', apiKey: 'local-test-only' } } });
    const input = { ...article, title: '既有稿件', extra: '内部备注' };
    if (provider === 'gemini') Object.assign(input, { platform: 'zhihu', imageId: '', zhihu });
    const draft = await generateArticle({ ...options, article: input });
    assert.equal(draft.mode, 'ai');
    assert.equal(draft.article.title, '灰色面板');
    assert.equal(issues(draft.article), '');
  }
  assert.equal(calls, 2);
  revoke = true;
  await assert.rejects(generateArticle(options), /配图/);
  assert.throws(() => review(article), /配图/);
  await assert.rejects(generateArticle(options), /配图/);
  assert.equal(calls, 3);
  permitImage(true);
  withLibrary(rootDir, true, db => db.prepare('UPDATE org_sources SET ignored=1 WHERE docId=?').run(image));
  assert.throws(() => review(article), /暂停/);
  withLibrary(rootDir, true, db => db.prepare('UPDATE org_sources SET ignored=0 WHERE docId=?').run(image));
  const originalFile = documents[0];
  fs.writeFileSync(originalFile.sourcePath, proof.replace('12', '13'));
  const stamp = new Date(originalFile.modified);
  fs.utimesSync(originalFile.sourcePath, stamp, stamp);
  assert.throws(() => review(article), /变更|变化/);
  assert.ok(!fs.existsSync(outputRoot));
  console.log('每日发文审核通过，覆盖三平台演示、限制词、引文、权限、原件变化、双协议模拟和 1080×1440 封面。');
} finally {
  assert.equal(path.dirname(fs.realpathSync(rootDir)), parent);
  fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 3 });
}
