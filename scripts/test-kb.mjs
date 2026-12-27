import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

// 只在隔离副本中启动真实服务。绝不复制开发机配置、真实产品目录或已有知识库。
const project = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(path.join(project, 'node_modules'));
const rootDir = fs.mkdtempSync(path.join(parent, '.workbench-kb-test-'));
const sourceDir = path.join(rootDir, '资料 #1');
const kbDir = path.join(rootDir, '本地资料库');
const outputRoot = path.join(rootDir, '测试输出');
const selected = '资料甲.md';
const original = path.join(sourceDir, selected);
const paragraph = '监听音箱应置于平整的桌面。青铜转盘位于支架上。';
const planBody = { sourceDir, goal: '整理合成资料供编写说明', useAI: false, useVision: false };
let server, url;
let outbound = 0;

async function request(route, body, errorPattern) {
  const res = await fetch(url + '/api/' + route, {
    redirect: 'error', signal: AbortSignal.timeout(15_000),
    method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: url, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (errorPattern) {
    assert.ok(res.status >= 400 && res.status < 500, route + ' 应拒绝请求，实际 HTTP ' + res.status + ' ' + data.error);
    assert.match(data.error, errorPattern);
  } else assert.ok(res.ok, route + ' 返回 HTTP ' + res.status + ' ' + data.error);
  return data;
}
const post = (route, body, denied) => request('kb/' + route, body, denied);
const get = (route, query = {}) => request('kb/' + route + '?' + new URLSearchParams(query));
const plan = () => post('plan', planBody);
const choice = preview => {
  const item = preview.documents.find(d => d.name === selected);
  assert.ok(item, '预览缺少测试资料');
  return { token: preview.token, goal: planBody.goal, categories: preview.categories, documents: [
    { id: item.id, category: '安装要点', tags: ['模拟标签'], isPublic: false },
  ] };
};
function savedDraft(file) {
  const rel = path.relative(outputRoot, file);
  assert.ok(rel && !rel.startsWith('..') && !path.isAbsolute(rel), '稿件必须位于所选输出目录内');
  return fs.readFileSync(file, 'utf8');
}

async function checkBrowser() {
  const browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', dialog => dialog.accept());
    await page.route('**/*', route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
    await page.route(url + '/app.js', async route => {
      // Access the module callbacks only inside this isolated browser fixture.
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()) + '\nglobalThis.testKb = kb;' });
    });
    page.setDefaultTimeout(8000);
    const ui = s => page.locator(s);
    await page.goto(url);
    await ui('[data-view="kb"]').click();
    await ui('#kbGoal').fill('回答桌面音箱配色问题');
    await ui('#kbStructure').click();
    await ui('#kbReviewTitle:text("核对分类")').waitFor();
    assert.ok(!(await ui('#kbChecks').isVisible()));
    await ui('#kbRefine summary').click();
    await ui('#kbGetPrompt').click();
    await ui('#kbPlanPrompt').waitFor();
    const blank = JSON.parse((await ui('#kbPlanPrompt').inputValue()).split('\n').at(-1));
    assert.deepEqual(blank.documents, []);
    await ui('#kbPlanAnswer').fill(JSON.stringify({
      categories: [{ name: '桌面搭配', description: '收集不同桌面的原始照片' }],
      assignments: [], questions: ['有浅木色桌面的照片吗？'],
    }));
    await ui('#kbImportPlan').click();
    await ui('#kbPlanMode:text("网页 AI 规划")').waitFor();
    await ui('#kbCommit').click();
    await ui('#kbSavedCategories').getByText('桌面搭配').waitFor();
    assert.match(await ui('#kbQuestions').textContent(), /浅木色桌面/);
    assert.equal((await get('state')).total, 0);
    await ui('#kbDemo').click();
    await ui('#kbPlan').click();
    await ui('#kbReview').waitFor();
    assert.equal(await ui('[data-include]').count(), 3);
    await ui('[data-doc-category]').last().fill('留待核对');
    await ui('[data-tags]').last().fill('留在本机');
    await ui('[data-include]').last().uncheck();
    await ui('#kbAllPublic').check();
    await ui('#kbRefine summary').click();
    assert.ok(await ui('#kbReplan').isDisabled());
    await ui('#kbFeedbackText').fill('按桌面配色归类');
    await ui('#kbGetPrompt').click();
    await ui('#kbPlanPrompt').waitFor();
    const prompt = await ui('#kbPlanPrompt').inputValue();
    const { documents } = JSON.parse(prompt.split('\n').at(-1));
    assert.equal(documents.length, 2);
    assert.ok(prompt.includes('按桌面配色归类') && !prompt.includes('留在本机'));
    await ui('#kbPlanAnswer').fill(JSON.stringify({
      categories: [{ name: '配色', description: '选择机身颜色' }],
      assignments: documents.map(d => ({ id: d.id, category: '配色', tags: ['演示'] })),
      questions: ['需要区分型号吗？'],
    }));
    await ui('#kbImportPlan').click();
    await ui('#kbPlanMode:text("网页 AI 规划")').waitFor();
    assert.equal(await ui('[data-include]:checked').count(), 2);
    assert.equal(await ui('[data-public]:checked').count(), 2);
    assert.ok(!(await ui('[data-include]').last().isChecked()));
    assert.equal(await ui('[data-doc-category]').last().inputValue(), '留待核对');
    assert.equal(await ui('[data-tags]').last().inputValue(), '留在本机');
    assert.equal(await ui('[data-doc-category]').first().inputValue(), '配色');
    await ui('#kbCommit').click();
    await ui('[data-kb-part]').first().check();
    await ui('#kbToWrite').click();
    await ui('#kbDirection').fill('浅木桌上怎么搭配？');
    await ui('#kbOpinion').fill('我会先看桌面的颜色');
    await ui('#kbVoice').fill('写短句，说清楚取舍。');
    await ui('#kbKeywords').fill('虚构公司，假想品牌');
    await ui('#kbWrite').click();
    await ui('#kbMode:text("本地提纲")').waitFor();
    await ui('#kbSave:enabled').waitFor();
    await page.setViewportSize({ width: 1024, height: 768 });
    await ui('#kbBody').fill('虚构公司，假想品牌，虚构公司。[1]');
    await ui('#kbAudit').getByText(/共出现 3 次/).waitFor();
    assert.ok(await ui('#kbSave').isDisabled() && await ui('#kbCopy').isDisabled());
    await ui('#kbBody').fill('桌面配色可以先看机身颜色。[1]');
    await ui('#kbSave').click();
    await ui('#kbSaveInfo:text("已保存到")').waitFor();
    await ui('#view-kb:not([aria-busy])').waitFor();
    const action = (name, term) => page.evaluate(([name, term]) => testKb.assistantAction(name, term), [name, term]);
    const apply = value => page.evaluate(value => testKb.applyAssistantPreference({ scope: 'kb', kind: 'search', value }), value);
    await assert.rejects(apply('a b c d e f g h i'), /8 个检索词/);
    await action('conflicts');
    assert.equal(await ui('[data-org-filter="conflict"]').getAttribute('aria-pressed'), 'true');
    await action('products');
    assert.equal(await ui('[data-org-filter="all"]').getAttribute('aria-pressed'), 'true');
    await ui('#orgRules').click();
    await ui('#orgMatch').fill('待核对的型号');
    await page.evaluate(() => testKb.sync());
    await assert.rejects(action('conflicts'), /纠错规则尚未保存/);
    assert.equal(await ui('#orgMatch').inputValue(), '待核对的型号');
    await ui('#orgMatch').fill('');
    await page.evaluate(() => {
      for (const id of ['kbPlanText', 'kbPlanVision', 'kbWriteAI', 'kbReuse']) document.getElementById(id).checked = true;
      document.getElementById('kbPublicOnly').checked = true;
    });
    assert.match(await apply('DEMO-001'), /找到 [1-9].*已保留当前筛选条件/);
    assert.equal(await ui('#kbQuery').inputValue(), 'DEMO-001');
    assert.ok(await ui('#kbPublicOnly').isChecked());
    assert.equal(await ui('#kbPlanText:checked,#kbPlanVision:checked,#kbWriteAI:checked,#kbReuse:checked').count(), 0);
    assert.deepEqual(await page.evaluate(() => testKb.assistantContext().suggestions.map(item => item.value)), ['DEMO-001']);
    await ui('#kbQuery').fill('尚未执行的搜索');
    assert.deepEqual(await page.evaluate(() => testKb.assistantContext().suggestions), []);
    await action('search', 'DEMO-001');
    assert.equal(await ui('#kbEvidence .kb-ref').count(), 1);
    await ui('#kbEditTags').fill('未保存的标记');
    await assert.rejects(apply('石墨'), /尚未保存/);
    assert.equal(await ui('#kbEditTags').inputValue(), '未保存的标记');
    assert.equal(await ui('#kbQuery').inputValue(), 'DEMO-001');
    assert.deepEqual(errors, []);
    console.log('✓ 本机浏览器通过建库、助手检索记忆、权限重置、未保存保护、网页 AI 方案回填、带出处试写及限制词检查');
  } finally { await browser.close(); }
}

try {
  for (const item of ['core', 'workflows', 'packs', 'package.json', '.gitignore', 'workbench.config.example.json', ...demoFiles]) {
    fs.cpSync(path.join(project, item), path.join(rootDir, item), { recursive: true });
  }
  fs.mkdirSync(sourceDir);
  fs.writeFileSync(original, '使用说明\n\n' + paragraph);
  for (const name of ['资料乙.txt', '相同内容.txt']) fs.writeFileSync(path.join(sourceDir, name), '未选佐证，只保留在资料目录。');
  fs.writeFileSync(path.join(sourceDir, '.hidden.md'), '不应扫描的隐藏文件');
  ({ server, url } = await startStudioServer({
    rootDir, port: 0, autoCheck: false, fetchImpl: async () => { outbound++; throw new Error('测试禁止外发'); },
  }));
  assert.equal(server.address().address, '127.0.0.1');
  assert.equal((await get('state')).ready, false);
  await post('plan', planBody, /输出目录|输出路径/);
  await request('paths/set', { outputRoot });
  await post('plan', planBody, /知识库目录/);
  await request('paths/set', { kbDir });
  const setAI = (text, error) => request('ai-config', { ai: { text } }, error);
  await setAI({ provider: 'openai-compatible', model: 'local-test', baseUrl: 'https://test.invalid/v1', apiKey: 'example-only' });
  await setAI({ baseUrl: 'https://other.invalid/v1', apiKey: '' }, /重新填写/);
  await setAI({ provider: 'gemini' }, /重新填写/);
  assert.ok((await setAI({ model: 'local-test-2' })).ai.text.keyConfigured, '同一接口切换模型应保留密钥');
  assert.equal((await setAI({ clearKey: true })).ai.text.keyConfigured, false);
  await post('plan', { ...planBody, useAI: true }, /文字模型/);
  await post('plan', { ...planBody, useVision: true }, /视觉模型/);
  assert.equal((await get('search')).total, 0);
  const first = await plan();
  assert.equal(first.mode, 'local');
  assert.ok(first.token);
  assert.equal(first.documents.length, 2, '相同内容应合并，隐藏文件应跳过');
  assert.ok(first.documents.every(d => !d.isPublic && !d.duplicate));
  assert.match(first.warnings.join(), /合并|相同/);
  const initial = choice(first);
  await post('commit', { ...initial, token: 'missing' }, /预览|规划|失效/);
  assert.ok(!fs.existsSync(kbDir) && !fs.existsSync(outputRoot), '预览不得创建资料库或输出文件');
  const skeleton = await post('plan', { structureOnly: true, goal: '归纳试听问题', sourceDir, useVision: true });
  assert.ok(skeleton.structureOnly && skeleton.categories.length && !skeleton.documents.length);
  assert.ok(!fs.existsSync(kbDir) && !fs.existsSync(outputRoot));
  const current = choice(await plan());
  const alternate = path.join(rootDir, '另一知识库');
  await request('paths/set', { kbDir: alternate });
  await post('commit', current, /切换|重新规划|过期/);
  assert.ok(!fs.existsSync(alternate), '旧预览不得写入其他知识库');
  await request('paths/set', { kbDir });

  const local = await plan();
  const selectedIds = [choice(local).documents[0].id];
  const revision = { token: local.token, selectedIds, goal: planBody.goal, categoryNames: ['手册'], feedback: '按场景分类' };
  const { prompt } = await post('replan', { ...revision, action: 'prompt' });
  assert.ok(prompt.includes('按场景分类') && prompt.includes('青铜转盘') && !prompt.includes('未选佐证'));
  await post('replan', { ...revision, action: 'model' }, /确认/);
  await post('replan', { ...revision, action: 'import', response: '{}' }, /模型|方案/);
  const revised = await post('replan', { ...revision, action: 'import', response: JSON.stringify({
    categories: [{ name: '手册', description: '按场景区分' }], questions: ['资料是否需要区分室内外？'],
    assignments: [{ id: selectedIds[0], category: '手册', tags: ['新手'], isPublic: true }],
  }) });
  const changed = revised.documents.find(d => d.id === selectedIds[0]);
  assert.ok(changed.category === '手册' && !changed.isPublic && revised.mode === 'external');
  await post('commit', choice(local), /预览/);
  const confirmed = choice(revised);
  assert.deepEqual(await post('commit', confirmed), { imported: 1, skipped: 0, updated: 0 });
  await post('commit', confirmed, /预览|规划|失效/);
  assert.ok(fs.existsSync(path.join(kbDir, 'index', 'workbench.db')));
  assert.equal((await get('state')).total, 1);
  assert.equal((await get('search', { q: '未选佐证' })).total, 0);
  assert.equal((await get('search', { publicOnly: '1' })).total, 0);
  const { items: [doc], total } = await get('search', { q: '音箱' });
  assert.equal(total, 1, '两字中文应能查到正文');
  assert.equal(doc.name, selected);
  assert.equal(doc.isPublic, false);
  assert.equal(doc.partsCount, 2);
  assert.deepEqual(doc.tags, ['模拟标签']);
  const fts = await get('search', { q: '青铜转盘', category: '安装要点', kind: 'text' });
  assert.equal(fts.items[0]?.id, doc.id, 'FTS5 三字及以上检索应匹配正文');
  assert.match(fts.items[0].preview, /青铜转盘/);
  const detail = await get('document', { id: doc.id, q: '青铜转盘' });
  assert.equal(detail.total, 1);
  const [part] = detail.parts;
  assert.equal(part.location, '第 2 段');
  assert.equal(part.text, paragraph);

  const writing = {
    sourceIds: [part.id], direction: '桌面摆放位置', opinion: '先确定支架位置', voice: '简短直接',
    keywords: ['AMP', '放大器'], useAI: false,
  };
  const draft = { ...writing, title: 'AMP 摆放建议', body: '音箱放在平整桌面，另给放大器留出空间。[1]' };
  await post('write', writing, /内部|公开/);
  await post('save', draft, /内部|公开/);
  await post('edit', { id: doc.id, category: doc.category, tags: doc.tags, isPublic: true });
  assert.equal((await get('search', { publicOnly: '1' })).total, 1);
  const outline = await post('write', writing);
  assert.equal(outline.mode, 'local');
  assert.match(outline.body, /\[1\]/);
  assert.equal(outline.sources[0].text, paragraph);
  assert.ok(outline.prompt.includes(paragraph) && !outline.prompt.includes('未选佐证'));
  assert.equal(outline.audit.issues.length, 0);

  const excessive = { ...draft, body: draft.body + ' Ａｍ ｐ' };
  const audit = await post('audit', excessive);
  assert.equal(audit.count, 3, '标题、正文、别名、空格和全角英文应合计');
  assert.match(audit.issues.join(), /关键词/);
  await post('save', excessive, /关键词/);
  const wrong = { ...draft, body: '建议使用平整桌面。[2]' };
  assert.match((await post('audit', wrong)).issues.join(), /引用编号/);
  await post('save', wrong, /引用编号/);
  await post('save', { ...draft, body: '保留的引文[1]，移除的引文[待补出处]。' }, /移除/);
  assert.ok(!fs.existsSync(outputRoot), '未通过审核时不得保存草稿');
  assert.equal((await post('audit', draft)).count, 2);
  const saved = await post('save', draft);
  const content = savedDraft(saved.path);
  assert.ok(content.includes(draft.body) && content.includes(selected));
  const second = await post('save', { ...draft, body: '青铜转盘位于支架上。[1]' });
  assert.notEqual(second.path, saved.path);
  assert.match(savedDraft(second.path), /青铜转盘/);
  assert.equal(savedDraft(saved.path), content, '同标题保存不能覆盖旧稿');
  const memory = await get('state');
  assert.equal(memory.voice, writing.voice);
  assert.deepEqual(memory.keywords, writing.keywords);

  const repeat = await plan();
  assert.equal(repeat.documents.find(d => d.name === selected)?.duplicate, true);
  assert.equal((await post('commit', choice(repeat))).skipped, 1);
  assert.equal((await get('state')).publicCount, 1, '重复入库不得重置原有公开设置');
  fs.writeFileSync(original, '文件已经改动。');
  assert.equal((await get('search')).items[0].stale, true);
  await post('write', writing, /原文件|重新扫描/);
  await post('save', draft, /原文件|重新扫描/);
  const outdated = await plan();
  const replacement = '新资料中使用湖蓝游标。';
  fs.writeFileSync(original, replacement);
  const outdatedRequest = { ...revision, token: outdated.token, selectedIds: [choice(outdated).documents[0].id] };
  await post('replan', { ...outdatedRequest, action: 'prompt' }, /重新扫描/);
  await post('replan', { ...outdatedRequest, action: 'model', useAI: true }, /重新扫描/);
  const changedBatch = choice(outdated);
  changedBatch.documents.unshift({ id: outdated.documents.find(d => d.name !== selected).id, isPublic: false });
  await post('commit', changedBatch, /原文件|重新扫描/);
  assert.equal((await get('state')).total, 1, '同一批内后续文件失效时应回滚整批写入');
  assert.equal((await get('document', { id: doc.id })).parts[1].text, paragraph, '失效预览不得破坏已有索引');
  const fresh = await plan();
  assert.equal((await post('commit', choice(fresh))).updated, 1);
  assert.equal((await get('search', { q: '青铜转盘' })).total, 0);
  const updated = (await get('search', { q: '湖蓝游标' })).items[0];
  assert.notEqual(updated.id, doc.id);
  await post('edit', { id: doc.id, isPublic: true }, /不存在|移除/);
  assert.equal(updated.isPublic, false, '新版资料应重新确认公开范围');
  assert.notEqual(updated.id, doc.id);
  await post('edit', { id: doc.id, category: '过期资料', isPublic: true }, /不存在|移除/);
  await post('write', writing, /引文|重新选择/);
  const duplicate = await plan();
  await post('remove', { id: updated.id });
  await post('commit', choice(duplicate), /预览|重新规划|重复|重新扫描/);
  assert.equal((await get('state')).total, 0);
  assert.equal((await get('search', { q: '湖蓝游标' })).total, 0);
  assert.equal(fs.readFileSync(original, 'utf8'), replacement, '移除索引不能删除原件');
  assert.equal(savedDraft(saved.path), content);
  const canceled = await plan();
  await post('discard', { token: canceled.token });
  await post('commit', choice(canceled), /预览/);
  await checkBrowser();
  assert.equal(outbound, 0);
  console.log('✓ 本机知识库 HTTP 回归通过，覆盖路径、预览、入库、检索、公开授权、试写、存稿和索引更新');
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  assert.equal(path.dirname(fs.realpathSync(rootDir)), parent);
  fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 3 });
}
