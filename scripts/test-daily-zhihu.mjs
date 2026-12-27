import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { submitZhihu, zhihuAccount, zhihuPreview } from '../workflows/daily-content/zhihu.mjs';

// Synthetic values only. No access to a user's configuration, account or network.
function fixture() {
  const env = {
    ZHIHU_OPENAPI_APP_KEY: randomUUID(),
    ZHIHU_OPENAPI_APP_SECRET: randomBytes(32).toString('hex'),
    WORKBENCH_ZHIHU_LABEL: '自测账号',
  };
  const article = { title: '如何查看产品参数', body: '请先对照 A < B 与 B > C。\n\n再看材料 & 尺寸。', extra: '仅作示例。', aiDisclosure: false };
  const accountId = zhihuAccount(env).id;
  return { article, accountId, env, confirmed: true };
}
const receipt = { status: 0, msg: 'success', data: {
  type: 'article', content_token: '9007199254740993123', url: 'https://zhuanlan.zhihu.com/p/9007199254740993123',
} };

test('本机账号仅暴露备注与指纹，切换账号或轮换凭据会使之前的确认失效', async () => {
  const args = fixture(), { env } = args;
  const account = zhihuAccount(env);
  assert.equal(account.ready, true);
  assert.equal(account.label, '自测账号');
  assert.match(account.reason, /未.*验证/);
  for (const secret of [env.ZHIHU_OPENAPI_APP_KEY, env.ZHIHU_OPENAPI_APP_SECRET]) {
    assert.ok(!JSON.stringify(account).includes(secret));
    assert.ok(!zhihuAccount({ ...env, WORKBENCH_ZHIHU_LABEL: secret }).label.includes(secret));
  }
  assert.equal(zhihuAccount({ ...env, WORKBENCH_ZHIHU_LABEL: '' }).id, account.id);
  assert.notEqual(zhihuAccount(fixture().env).id, account.id);
  assert.equal(zhihuAccount({}).ready, false);
  let calls = 0;
  const fetchImpl = async () => { calls++; return Response.json(receipt); };
  for (const overrides of [
    { env: {} }, { env: { ...env, NODE_TLS_REJECT_UNAUTHORIZED: '0' } },
    { env: { ...env, ZHIHU_OPENAPI_APP_KEY: randomUUID() } },
    { env: { ...env, ZHIHU_OPENAPI_APP_SECRET: randomUUID() } },
    { confirmed: false }, { confirmed: 'true' }, { accountId: '' },
    { article: { ...args.article, demo: true } }, { article: { ...args.article, platform: 'sohu' } },
    { article: { ...args.article, imageId: 'fixture' } },
    { article: { ...args.article, aiDisclosure: undefined } }, { article: { ...args.article, body: '' } },
  ]) {
    const result = await submitZhihu({ ...args, ...overrides, fetchImpl });
    assert.equal(result.state, 'failed');
  }
  assert.equal(calls, 0);
});

test('知乎预览只处理纯文本，拒绝有歧义的正文、图片、声明、话题或权限', () => {
  const { article } = fixture();
  const preview = zhihuPreview(article);
  assert.equal(preview.title, article.title);
  assert.equal(preview.body, article.body + '\n\n' + article.extra);
  assert.equal(preview.html, '<p>请先对照 A &lt; B 与 B &gt; C。</p><p><br></p><p>再看材料 &amp; 尺寸。</p><p><br></p><p>仅作示例。</p>');
  assert.equal(zhihuPreview({ ...article, title: '字'.repeat(100), body: '字'.repeat(9), extra: '' }).body.length, 9);
  for (const patch of [
    { title: '带\n换行' }, { title: '字'.repeat(101) }, { body: '短', extra: '' },
    { body: '字'.repeat(100000) }, { images: ['image1'] }, { attachments: [{}] },
    { body: '这是一张本地图片 ![示意](private.png)' }, { extra: '<img src="https://example.invalid">' },
    { extra: '<script>alert(1)</script>' }, { extra: 'file:///资料/本机内容' },
    { zhihu: { comment: 'bad' } }, { zhihu: { toc: 'false' } }, { zhihu: { statement: 'ai_creation' } },
    { zhihu: { topics: 'https://www.zhihu.com.example.invalid/topic/19555547/hot' } },
    { zhihu: { topics: ['1', '2', '3', '4'].map(n => 'https://www.zhihu.com/topic/' + n).join(' ') } },
  ]) assert.throws(() => zhihuPreview({ ...article, ...patch }));
});

test('知乎请求与已预览内容一致，签名、空头、声明和话题均按公开协议发送', async () => {
  const args = fixture(), { env, article } = args;
  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push({ url, ...init });
    return Response.json(receipt);
  };
  const result = await submitZhihu({ ...args, fetchImpl });
  assert.equal(result.state, 'published');
  assert.equal(result.remoteId, receipt.data.content_token);
  assert.equal(result.url, receipt.data.url);
  assert.equal(sent.length, 1);
  const first = sent[0], h = first.headers;
  assert.equal(first.url, 'https://openapi.zhihu.com/openapi/publish');
  assert.equal(first.method, 'POST');
  assert.equal(first.redirect, 'error');
  assert.equal(first.credentials, 'omit');
  assert.equal(first.cache, 'no-store');
  assert.ok(first.signal instanceof AbortSignal);
  assert.equal(h['Content-Type'], 'application/json');
  assert.equal(h['X-App-Key'], env.ZHIHU_OPENAPI_APP_KEY);
  assert.equal(h['X-Extra-Info'], '');
  assert.match(h['X-Timestamp'], /^\d+$/);
  assert.ok(Math.abs(Number(h['X-Timestamp']) - Math.floor(Date.now() / 1000)) < 60);
  const signature = ['app_key:' + h['X-App-Key'], 'ts:' + h['X-Timestamp'], 'logid:' + h['X-Log-Id'], 'extra_info:'].join('|');
  assert.equal(h['X-Sign'], createHmac('sha256', env.ZHIHU_OPENAPI_APP_SECRET).update(signature).digest('base64'));
  assert.ok(!JSON.stringify(first).includes(env.ZHIHU_OPENAPI_APP_SECRET));
  assert.deepEqual(JSON.parse(first.body), {
    type: 'article', confirmed: true, confirm_note: 'confirmed by user after local preview', content: {
      title: article.title, html: zhihuPreview(article).html, comment_permission: 'all', table_of_contents_enabled: false,
    },
  });
  const zhihu = { comment: 'censor', toc: true, topics: 'https://www.zhihu.com/topic/19555547/hot\nhttps://www.zhihu.com/topic/19555547 https://www.zhihu.com/topic/19555549' };
  const second = { ...article, aiDisclosure: true, zhihu, privateNote: '本机私有字段' };
  await submitZhihu({ ...args, article: second, fetchImpl });
  assert.notEqual(sent[1].headers['X-Log-Id'], h['X-Log-Id']);
  const content = JSON.parse(sent[1].body).content;
  assert.equal(content.creation_statement, 'ai_creation');
  assert.equal(content.table_of_contents_enabled, true);
  assert.equal(content.comment_permission, 'censor');
  assert.deepEqual(content.topics, ['19555547', '19555549'].map(topic_token => ({ topic_id: '', topic_token, topic_name: '' })));
  assert.ok(!sent[1].body.includes('私有字段'));
});

test('未知结果不会重试或伪报已发，异常和上游消息不会回显', async () => {
  const args = fixture();
  const leak = args.env.ZHIHU_OPENAPI_APP_SECRET;
  for (const [state, respond] of [
    ['unknown', () => { throw new Error(leak); }],
    ['unknown', () => { throw new DOMException(leak, 'TimeoutError'); }],
    ['unknown', () => new Response(leak)],
    ['unknown', () => Response.json({ ...receipt, status: '0' })],
    ['unknown', () => Response.json({ ...receipt, msg: leak.repeat(3000) })],
    ['unknown', () => Response.json({ status: 0 })],
    ['unknown', () => Response.json({ ...receipt, data: { ...receipt.data, type: 'pin' } })],
    ['unknown', () => Response.json({ ...receipt, data: { ...receipt.data, url: 'https://zhuanlan.zhihu.com/p/42' } })],
    ['unknown', () => Response.json({ ...receipt, data: { ...receipt.data, url: 'https://example.invalid/' + leak } })],
    ['unknown', () => Response.json({ status: 1 }, { status: 500 })],
    ['unknown', () => Response.json(receipt, { status: 400 })],
    ['rejected', () => Response.json({ status: 1, msg: leak })],
    ['failed', () => Response.json({ status: 1, msg: leak }, { status: 401 })],
    ['failed', () => Response.json({ status: 1, msg: leak }, { status: 403 })],
    ['failed', () => Response.json({ status: 1, msg: leak }, { status: 429 })],
  ]) {
    let calls = 0;
    const result = await submitZhihu({ ...args, fetchImpl: async () => { calls++; return respond(); } });
    assert.equal(calls, 1);
    assert.equal(result.state, state);
    assert.ok(!JSON.stringify(result).includes(leak));
    assert.equal(result.url, undefined);
    assert.equal(result.remoteId, undefined);
  }
});
