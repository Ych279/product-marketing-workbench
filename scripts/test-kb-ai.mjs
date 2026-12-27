import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAiConfigured, requestModel } from '../core/ai.mjs';
import { planLibrary, describeImage, writeDraft, buildWritingPrompt, auditDraft } from '../workflows/kb-manager/assistant.mjs';

const ai = {
  text: { provider: 'openai-compatible', model: 'text-test', apiKey: 'test-token-text', baseUrl: 'https://gateway.invalid/v1/' },
  vision: { provider: 'gemini', model: 'models/vision-test', apiKey: 'test-token-vision', baseUrl: '' },
};
const documents = [
  { id: '1', name: '参数表.csv', parts: [{ location: '行 2', text: 'A10 支持两组输入。' }] },
  { id: '2', name: '用户手册.pdf', parts: [{ location: '第 4 页', text: '接线前关闭电源。' }] },
];
const sources = documents.map(({ id, name, parts }) => ({
  id: 'private-uuid-' + id, name, ...parts[0], category: '内部分类', tags: ['内部备注'], sourcePath: 'private-dir/' + name,
}));
const options = {
  goal: '帮助首次安装的人', direction: '如何搭配接口', voice: '简短地说清楚',
  opinion: '我最关心能否方便地切换输入。', keywords: ['A10', 'Ａ１０', 'A1'], sources,
};
const plan = {
  categories: [{ name: '资料', description: '产品使用方式' }],
  assignments: documents.map(d => ({ id: d.id, category: '资料', tags: ['产品'] })),
  questions: ['谁会用到这些资料？'],
};
const openAI = content => Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
const gemini = text => Response.json({ candidates: [
  { finishReason: 'STOP', content: { parts: [{ text: 'internal', thought: true }, { text }] } },
] });
const image = { bytes: Buffer.from('image fixture'), mimeType: 'image/jpeg', location: '第 2 页' };

test('本地建议和提纲无需网络，保留全部来源，并且不会谎称调用模型', async () => {
  const fetchImpl = () => assert.fail('unexpected network request');
  const result = await planLibrary({ documents, ai: null, fetchImpl });
  assert.equal(result.mode, 'local');
  assert.deepEqual(result.assignments.map(a => a.category), ['产品规格', '使用指南']);
  assert.ok(result.questions.length);
  const draft = await writeDraft({ ...options, ai: null, fetchImpl });
  assert.equal(draft.mode, 'local');
  assert.match(draft.body, /\[1\][\s\S]*\[2\]/);
  assert.ok(draft.body.includes(options.opinion));
  assert.match(draft.warnings[0], /提纲/);
  assert.deepEqual(auditDraft({ ...options, ...draft }).issues, []);
  await assert.rejects(describeImage({ ai: null, ...image, fetchImpl }), /视觉/);
});

test('整理只发送预览，保留编号，拒绝模型漏分、重复分配、未知分类以及不受信任字段', async () => {
  const calls = [];
  const input = documents.map(d => ({ ...d, name: 'secret-dir\\' + d.name,
    sourcePath: 'private', parts: [...d.parts, { text: '第二行' }, { text: '不要发送' }] }));
  const result = await planLibrary({ ai, documents: input, fetchImpl: async (url, request) => {
    calls.push({ url, ...request });
    return openAI(JSON.stringify({ ...plan, rawPath: 'private' }));
  } });
  assert.deepEqual(result, { ...plan, mode: 'ai' });
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.url, 'https://gateway.invalid/v1/chat/completions');
  assert.equal(call.method, 'POST');
  assert.equal(call.redirect, 'error');
  assert.ok(call.signal instanceof AbortSignal);
  assert.equal(call.headers.Authorization, 'Bearer ' + ai.text.apiKey);
  assert.match(call.body, /第二行/);
  assert.doesNotMatch(call.body, /private|secret-dir|不要发送|test-token/);
  for (const assignments of [[plan.assignments[0]], [plan.assignments[0], plan.assignments[0]],
    [plan.assignments[0], { id: 2, category: '新增' }]]) {
    const fetchImpl = async () => openAI(JSON.stringify({ ...plan, assignments }));
    await assert.rejects(planLibrary({ ai, documents, fetchImpl }), /分类|编号/);
  }
});

test('两种视觉协议内嵌图像，Gemini 密钥仅在请求头中，忽略思考过程', async () => {
  const calls = [];
  const result = await describeImage({ ...image, ai, fetchImpl: async (url, request) => {
    calls.push({ url, ...request });
    return gemini('可见两个旋钮');
  } });
  assert.equal(result, '可见两个旋钮');
  const [call] = calls;
  assert.equal(call.url, 'https://generativelanguage.googleapis.com/v1beta/models/vision-test:generateContent');
  assert.equal(call.headers['x-goog-api-key'], ai.vision.apiKey);
  assert.doesNotMatch(call.body, /test-token/);
  const data = image.bytes.toString('base64');
  assert.deepEqual(JSON.parse(call.body).contents[0].parts[1].inlineData, { data, mimeType: image.mimeType });
  const caption = await describeImage({ ...image, ai: ai.text, fetchImpl: async (url, request) => {
    calls.push({ url, ...request });
    return openAI([{ type: 'text', text: '正面图' }]);
  } });
  assert.equal(caption, '正面图');
  assert.equal(JSON.parse(calls[1].body).messages[1].content[1].image_url.url, 'data:image/jpeg;base64,' + data);
});

test('写作保留作者要求和编号，去掉路径、内部编号及标签，支持两种文本协议', async () => {
  const prompt = buildWritingPrompt(options);
  assert.doesNotMatch(prompt, /内部分类|内部备注|private-dir|private-uuid|test-token/);
  for (const text of [options.opinion, options.voice, options.direction, options.goal, '第 4 页', '[1]', '[2]']) {
    assert.ok(prompt.includes(text));
  }
  const draft = { title: '接线前要做什么', body: 'A10 有两组输入。[1] 接线前先关闭电源。[2]' };
  for (const [config, reply] of [[ai.text, openAI], [ai.vision, gemini]]) {
    let sent;
    const fetchImpl = async (_, request) => { sent = JSON.parse(request.body); return reply(JSON.stringify(draft)); };
    const result = await writeDraft({ ...options, ai: { text: config }, fetchImpl });
    assert.deepEqual(result, { ...draft, mode: 'ai', warnings: [] });
    assert.equal(sent.messages?.[1].content ?? sent.contents?.[0].parts[0].text, prompt);
  }
  const fetchImpl = async () => openAI('不符合 JSON 的回复');
  await assert.rejects(writeDraft({ ...options, ai, fetchImpl }), /JSON/);
  const tooLong = async () => openAI(JSON.stringify({ title: '标题', body: '字'.repeat(20_001) }));
  await assert.rejects(writeDraft({ ...options, ai, fetchImpl: tooLong }), /正文/);
});

test('审稿按最长别名匹配，规范化全角和大小写，跳过引用编号，超限、空稿或非法引用阻断', () => {
  const keywords = ['A10', 'A1', '10', '1', 'a10', 'Ａ１０', 'A.+'];
  const audit = body => auditDraft({ title: 'Ａ１０', body, keywords, sources });
  assert.equal(audit('a10[1][2]［１］').count, 2);
  assert.equal(audit('Ａ　１ ０[1] a 1[2]').count, 3);
  assert.equal(audit('Ａ.＋ ［１］').count, 2);
  assert.deepEqual(audit('a10[1]').issues, []);
  assert.match(audit('a10 和 A1 [1]').issues.join(''), /最多 2 次/);
  for (const body of ['[1][3]', '［０］', '[1,2]', '[1][-1]', '[1-2]', '无编号', '']) {
    assert.ok(audit(body).issues.length, body);
  }
});

test('同步提示功率口径、资料未支持的数字、行业词、第一人称实测和套话', () => {
  const { warnings, issues } = auditDraft({ ...options, title: '综上所述', body: '我实测这是顶级设备，输出功率 100W。[1]' });
  assert.deepEqual(issues, []);
  for (const word of ['阻抗', 'RMS', '敏感词', '第一人称', '套话', '数字']) assert.ok(warnings.join().includes(word));
  assert.match(warnings.join(), /「综上所述」.*复述/);
  const text = '输出功率 100W（8Ω，RMS）';
  const checked = auditDraft({ title: '额定功率', body: text + '[1]', keywords: [], sources: [{ text }] });
  assert.deepEqual(checked.warnings, []);
});

test('逐条比对引用中的尺寸与功率，避免把他处标注或较长数字误当成依据', () => {
  const sources = [{ text: '尺寸 120 × 40 × 36 mm' }, { text: '1100 W 8Ω RMS' }];
  const audit = body => auditDraft({ title: '参数', body, sources }).warnings.join();
  assert.equal(audit('120×40×36mm [1]。 1100W 8Ω RMS [2]'), '');
  assert.match(audit('120×41×36mm [1]'), /41mm.*未经证实/);
  assert.match(audit('100W 8Ω RMS [2]'), /100w.*未经证实/);
  assert.match(audit('120×40×36mm [2]。 1100 W 8Ω RMS [1]'), /未经证实/);
});

test('无效配置、超限、未获准公开的片段和错误 MIME 在联网前拦截', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error('unexpected network'); };
  assert.ok(isAiConfigured(ai.text) && isAiConfigured(ai.vision));
  assert.ok(isAiConfigured({ ...ai.text, baseUrl: 'http://127.0.0.1:1234/v1' }));
  for (const patch of [{ baseUrl: 'http://remote.invalid/v1' }, { baseUrl: 'https://example.invalid/?key=secret' },
    { model: '' }, { provider: 'other' }, { apiKey: '' }, { baseUrl: 'https://user:pass@example.invalid/' }]) {
    const config = { ...ai.text, ...patch };
    assert.equal(isAiConfigured(config), false);
    await assert.rejects(writeDraft({ ...options, ai: config, fetchImpl }));
  }
  for (const invalid of [[], Array(13).fill(sources[0]), [{ ...sources[0], isPublic: false }],
    [{ ...sources[0], isPublic: 0 }], [{ text: '长'.repeat(1801) }]]) {
    await assert.rejects(writeDraft({ ...options, ai, fetchImpl, sources: invalid }), /资料|公开/);
  }
  await assert.rejects(planLibrary({ ai, documents: Array(101).fill(documents[0]), fetchImpl }), /100/);
  await assert.rejects(describeImage({ ...image, ai, bytes: Buffer.alloc(8 * 1024 ** 2 + 1), fetchImpl }), /8 MiB/);
  await assert.rejects(describeImage({ ...image, ai, mimeType: 'image/svg+xml', fetchImpl }), /PNG/);
  assert.equal(calls, 0);
});

test('拒绝过大、截断、超时及错误响应，错误信息不回显密钥和上游内容', async () => {
  const secret = ai.text.apiKey;
  const invoke = fetchImpl => requestModel({ config: ai.text, instructions: '检查输入', prompt: '原文', fetchImpl });
  for (const fn of [
    () => new Response(secret, { status: 401 }), () => { throw new Error(secret); },
    () => new Response(secret), () => openAI(secret), () => new Response(Buffer.alloc(1024 ** 2 + 1)),
    () => Response.json({ choices: [{ message: { content: secret }, finish_reason: 'length' }] }),
  ]) {
    await assert.rejects(invoke(fn), err => err.message.includes('模型') && !err.message.includes(secret));
  }
  await assert.rejects(invoke(() => { throw new DOMException(secret, 'TimeoutError'); }), /超时/);
});
