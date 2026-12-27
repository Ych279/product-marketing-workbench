import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { requireOutputRoot, saveWorkbenchConfig } from '../core/config.mjs';
import { createDailyApi } from '../workflows/daily-content/service.mjs';
import { withLibrary, commitPlan, hash } from '../workflows/kb-manager/store.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

const parent = fs.realpathSync(os.tmpdir());
const rootDir = fs.mkdtempSync(path.join(parent, 'wb-publish-test-'));
const project = path.resolve(import.meta.dirname, '..');
const outputRoot = requireOutputRoot({ rootDir, outRootOverride: path.join(rootDir, '交付') });
const kbDir = path.join(rootDir, '资料库');
const env = {};
let clock = Date.now(), calls = 0;
let response = 'ok';
const fetchImpl = async (url, options) => {
  assert.equal(url, 'https://openapi.zhihu.com/openapi/publish');
  assert.equal(options.redirect, 'error');
  assert.doesNotMatch(options.body, /文件名|sourceIds|digest|keyword|内部资料|example\.invalid|:[\\/]/);
  calls++;
  if (response === 'lost') throw Error('untrusted upstream');
  if (response === 'denied') return new Response('', { status: 403 });
  if (response === 'switch') saveWorkbenchConfig(rootDir, { paths: { outputRoot: kbDir } });
  return Response.json({ status: 0, data: { type: 'article', content_token: '123456', url: 'https://zhuanlan.zhihu.com/p/123456' } });
};
const open = () => createDailyApi(rootDir, { env, now: () => clock, fetchImpl });
const api = open();
const post = (action, body) => api.handle('POST', action, body);
const list = async () => (await open().handle('GET', 'state')).jobs;
const base = { platform: 'zhihu', title: '挑选之前看哪里', body: '先看桌面可用的位置，再核对产品尺寸和接口位置。', aiDisclosure: false };
const byApi = { channel: 'zhihu-api', article: base };
const approve = async data => {
  const { token } = await post('preview', data);
  return (await post('approve', { token, confirmed: true })).job;
};
const prepare = async job => {
  const { token } = await post('detail', { id: job.id });
  return { id: job.id, token, confirmed: true };
};

try {
  for (const file of ['workflows/registry.json', 'workflows/daily-content/workflow.yaml', 'package.json', 'core/studio/server.mjs']) {
    fs.cpSync(path.join(project, file), path.join(rootDir, file));
  }
  const { token } = await post('preview', { article: base, channel: 'manual' });
  await assert.rejects(post('approve', { token, confirmed: true }), { code: 'OUTPUT_PATH_REQUIRED' });
  await assert.rejects(post('save-draft', { article: base }), { code: 'OUTPUT_PATH_REQUIRED' });
  assert.equal(fs.existsSync(path.join(rootDir, 'data')), false);
  await assert.rejects(post('preview', byApi), /申请/);
  assert.equal(spawnSync(process.execPath, ['core/runner.mjs', 'run', 'daily-content', '--demo', '--out-root', ''],
    { cwd: project, encoding: 'utf8' }).status, 2);
  saveWorkbenchConfig(rootDir, { paths: { outputRoot, kbDir } });
  const state = () => open().handle('GET', 'state');
  const { draftSpace } = await state();
  const slot = { platform: 'zhihu', draftSpace, revision: '' };
  const unfinished = { ...base, title: '', body: '尚未写完的文字'.repeat(3000), aiDisclosure: true, token: 'private-value',
    zhihu: { topics: 'private-value', comment: 'nobody' } };
  const changes = { ...slot, article: unfinished, channel: 'zhihu-api', voice: '短句', opinion: '从条件入手',
    scheduledAt: '2099-12-01', confirmed: true, token: 'private-value' };
  const { draft: saved } = await post('save-draft', changes);
  assert.deepEqual((await state()).jobs, []);
  assert.doesNotMatch(JSON.stringify(await state()), /尚未写完|private-value|从条件入手/);
  const request = { ...slot, revision: saved.revision };
  const draft = await open().handle('POST', 'load-draft', request);
  assert.equal(draft.article.body, unfinished.body);
  await assert.rejects(post('preview', { channel: 'manual', article: draft.article }), /20000/);
  assert.equal(draft.article.aiDisclosure, true);
  assert.equal(draft.voice, '短句');
  assert.doesNotMatch(JSON.stringify(draft), /private-value|scheduledAt|confirmed|token|nobody|zhihu-api/);
  assert.ok(!fs.readFileSync(path.join(rootDir, 'data/daily-publish.db')).includes('private-value'));
  await assert.rejects(post('approve', { token: saved.revision, confirmed: true }), /预览/);
  await assert.rejects(post('save-draft', changes), /变化/);
  await assert.rejects(post('delete-draft', request), /确认/);
  const newer = await post('save-draft', { ...changes, ...request, article: base });
  await assert.rejects(post('delete-draft', { ...request, confirmed: true }), /变化/);
  for (const platform of ['xiaohongshu','sohu']) {
    await post('save-draft', { ...slot, platform, article: { ...base, platform } });
  }
  assert.equal((await state()).drafts.length, 3);
  for (const paths of [{ kbDir: outputRoot }, { outputRoot: kbDir }]) {
    saveWorkbenchConfig(rootDir, { paths });
    assert.deepEqual((await state()).drafts, []);
    await assert.rejects(post('load-draft', request), /切换/);
    await assert.rejects(post('save-draft', changes), /切换/);
    saveWorkbenchConfig(rootDir, { paths: { outputRoot, kbDir } });
  }
  await post('delete-draft', { ...slot, ...newer.draft, confirmed: true });
  assert.equal((await state()).drafts.length, 2);
  await assert.rejects(post('save-draft', { ...changes, revision: newer.draft.revision }), /变化/);
  await assert.rejects(post('approve', { token, confirmed: true }), /目录/);
  const later = new Date(clock + 3600_000).toISOString();
  const plan = await approve({ article: base, channel: 'manual', scheduledAt: later });
  assert.equal(plan.state, 'scheduled');
  const { id } = plan;
  const manual = { id, state: 'published', url: 'https://zhuanlan.zhihu.com/p/2108?private=1', confirmed: true };
  await assert.rejects(post('record', manual), /登记/);
  await assert.rejects(post('submit', await prepare(plan)), /预览/);
  clock += 3601_000;
  assert.equal((await list())[0].state, 'ready');
  assert.equal(calls, 0);
  await assert.rejects(post('preview', { channel: 'manual', article: { ...base, title: '改了标题' } }), /相同正文/);
  const delivery = await post('export', { id });
  assert.equal(delivery.job.state, 'ready');
  assert.equal(fs.readFileSync(delivery.files[1], 'utf8'), base.body);
  assert.equal((await post('export', { id })).outDir, delivery.outDir + '-2');
  const csv = path.join(outputRoot, '发布台账/published-log.csv');
  assert.ok(!fs.existsSync(csv));
  await assert.rejects(post('record', { ...manual, url: 'https://zhuanlan.zhihu.com.example.invalid/p/2108' }), /正式链接/);
  await assert.rejects(post('record', { ...manual, confirmed: false }), /核实/);
  assert.equal((await post('record', { ...manual, state: 'submitted' })).job.state, 'submitted');
  assert.equal((await post('record', manual)).job.state, 'published');
  assert.doesNotMatch(fs.readFileSync(csv, 'utf8'), /private/);
  await assert.rejects(post('record', manual), /登记/);
  await assert.rejects(post('cancel', { id }), /不可取消/);

  const demo = (await post('generate', { article: { platform: 'xiaohongshu', demo: true } })).article;
  const demoReady = await post('preview', { article: demo, channel: 'manual' });
  const query = Object.fromEntries(new URL(demoReady.cardUrl, 'http://localhost').searchParams);
  const { image } = await api.handle('GET', 'card', query);
  assert.equal(image.readUInt32BE(16), 1080);
  assert.equal(image.readUInt32BE(20), 1440);
  const demoJob = (await post('approve', { token: demoReady.token, confirmed: true })).job;
  const demoOutput = await open().handle('POST', 'export', { id: demoJob.id });
  assert.deepEqual(fs.readFileSync(demoOutput.files.at(-1)), image);
  await assert.rejects(post('record', { ...manual, id: demoJob.id }), /登记/);
  await post('cancel', { id: demoJob.id });
  await assert.rejects(post('export', { id: demoJob.id }), /待发布/);

  Object.assign(env, { ZHIHU_OPENAPI_APP_KEY: randomUUID(), ZHIHU_OPENAPI_APP_SECRET: randomUUID() });
  const article = body => ({ ...byApi, article: { ...base, body: base.body + body } });
  await assert.rejects(post('preview', { ...byApi, article: { ...base, demo: true } }), /演示|正式|引用/);
  await assert.rejects(post('preview', { ...byApi, article: { ...base, platform: 'sohu' } }), /知乎/);
  await assert.rejects(post('preview', article('')), /相同正文/);
  const one = await post('preview', article('草稿一'));
  await assert.rejects(post('approve', { token: one.token, confirmed: false }), /明确/);
  clock += 601000;
  await assert.rejects(post('approve', { token: one.token, confirmed: true }), /预览/);
  const pending = await approve({ ...article('到点后依然需要单篇确认。'), scheduledAt: new Date(clock + 1000).toISOString() });
  const stale = await prepare(pending);
  clock += 2000;
  await assert.rejects(post('submit', stale), /重新预览/);
  const send = await prepare(pending);
  env.ZHIHU_OPENAPI_APP_SECRET = randomUUID();
  await assert.rejects(post('submit', send), /账号/);
  assert.equal((await list()).find(j => j.id === pending.id).state, 'invalid');
  assert.equal(calls, 0);

  const doc = path.join(rootDir, '私有文件名.txt');
  const bytes = Buffer.from('看图时要留意面板颜色。');
  fs.writeFileSync(doc, bytes);
  const source = withLibrary(rootDir, true, db => {
    commitPlan(db, { documents: [{ id: 'src', kind: 'text', name: '私有文件名.txt', sourcePath: doc,
      size: bytes.length, digest: hash(bytes), modified: fs.statSync(doc).mtimeMs, warnings: [],
      parts: [{ location: '第 1 行', text: bytes.toString() }] }], categories: [] },
    { documents: [{ id: 'src', isPublic: true }] });
    return db.prepare('SELECT id FROM parts').get().id;
  });
  const refs = { ...byApi, article: { ...base, sourceIds: [source], body: '选颜色前，可以先比较面板。[1]' } };
  const bound = await post('save-draft', { ...slot, ...refs });
  const boundRequest = { ...slot, ...bound.draft };
  assert.equal((await post('load-draft', boundRequest)).sources[0].text, bytes.toString());
  const pub = await approve(refs);
  const withRefs = await prepare(pub);
  withLibrary(rootDir, true, db => db.exec('UPDATE docs SET isPublic=0'));
  await assert.rejects(post('load-draft', boundRequest), /内部|公开/);
  await assert.rejects(post('save-draft', { ...boundRequest, ...refs }), /内部|公开/);
  await post('delete-draft', { ...boundRequest, confirmed: true });
  await assert.rejects(post('submit', withRefs), /内部|公开/);
  assert.equal(calls, 0);
  withLibrary(rootDir, true, db => db.exec('UPDATE docs SET isPublic=1'));

  const queued = await approve(refs);
  const first = await prepare(queued), second = await prepare(queued);
  const outcomes = await Promise.allSettled([post('submit', first), post('submit', second)]);
  assert.equal(outcomes.filter(o => o.status === 'fulfilled' && o.value.job.state === 'published').length, 1);
  assert.equal(calls, 1);
  await assert.rejects(post('submit', first), /预览/);
  const visible = JSON.stringify(await api.handle('GET', 'state')) + fs.readFileSync(csv, 'utf8');
  for (const secret of Object.values(env)) assert.ok(!visible.includes(secret));
  assert.doesNotMatch(visible, /私有文件名|面板颜色|accountId/);

  response = 'lost';
  const lost = await approve(article('本次回执丢失。'));
  const uncertain = await post('submit', await prepare(lost));
  assert.equal(uncertain.job.state, 'unknown');
  assert.doesNotMatch(JSON.stringify(uncertain), /untrusted upstream/);
  await assert.rejects(post('preview', article('本次回执丢失。')), /相同正文/);
  await assert.rejects(post('submit', await prepare(lost)), /预览/);
  assert.equal((await post('record', { id: lost.id, confirmed: true, state: 'rejected' })).job.state, 'rejected');
  assert.equal(calls, 2);
  response = 'denied';
  const failed = await approve(article('本次回执丢失。'));
  assert.equal((await post('submit', await prepare(failed))).job.state, 'failed');
  env.ZHIHU_OPENAPI_APP_SECRET = randomUUID();
  const prior = await post('detail', { id: failed.id });
  assert.equal(prior.article.body, base.body + '本次回执丢失。');
  await assert.rejects(post('submit', { id: failed.id, token: prior.token, confirmed: true }), /预览/);
  const revised = await approve({ channel: 'zhihu-api', article: prior.article });
  assert.notEqual(revised.id, failed.id);
  assert.equal(calls, 3);
  await post('cancel', { id: revised.id });
  response = 'switch';
  const moved = await approve(article('模拟提交时切换路径。'));
  assert.equal((await post('submit', await prepare(moved))).job.state, 'published');
  assert.deepEqual(await list(), []);
  saveWorkbenchConfig(rootDir, { paths: { outputRoot } });
  assert.equal((await list()).find(j => j.id === moved.id).state, 'published');

  const { server, url } = await startStudioServer({ rootDir, port: 0, autoCheck: false, fetchImpl: async () => {
    throw Error('No network allowed');
  } });
  try {
    const route = url + '/api/daily/';
    const headers = { 'Content-Type': 'application/json', Origin: url };
    const send = (action, data) => fetch(route + action, { method: 'POST', headers, body: JSON.stringify(data) });
    assert.equal((await fetch(route + 'state')).status, 200);
    assert.equal((await fetch(route + 'submit', { method: 'POST', headers: { ...headers, Origin: 'https://example.invalid' }, body: '{}' })).status, 403);
    assert.equal((await send('submit', { id, confirmed: true })).status, 409);
    assert.equal((await send('preview', { channel: 'manual', article: { ...base, title: '样例样例样例', keywords: ['样例'] } })).status, 400);
  } finally { await new Promise(done => server.close(done)); }
  console.log('发文队列通过本机草稿隔离、并发编辑、重启排期、凭据变更、撤权、并发确认、回执丢失与手动台账测试。所有投稿均使用模拟接口。');
} finally {
  assert.equal(path.dirname(fs.realpathSync(rootDir)), parent);
  fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 3 });
}
