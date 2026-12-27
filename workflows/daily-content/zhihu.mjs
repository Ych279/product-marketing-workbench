import { createHmac, randomUUID } from 'node:crypto';

// Wire format: https://github.com/zhihu/ZhihuSync/tree/main/zhihu-publish/reference
// The workbench owns review, single-use confirmation and the local delivery ledger.
const endpoint = 'https://openapi.zhihu.com/openapi/publish';
const permissions = new Set(['all', 'nobody', 'followee', 'censor', 'follower']);
const maxReceipt = 128 * 1024;

function credentials(env) {
  const key = env.ZHIHU_OPENAPI_APP_KEY;
  const secret = env.ZHIHU_OPENAPI_APP_SECRET;
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_.-]{1,128}$/.test(key) ||
      typeof secret !== 'string' || !/^[!-~]{1,1024}$/.test(secret)) return null;
  // Bind a confirmed job to this exact credential pair, even if the alias is reused.
  const id = createHmac('sha256', secret).update('workbench:zhihu:account:' + key).digest('hex');
  return { key, secret, id };
}

export function zhihuAccount(env = process.env) {
  const account = credentials(env);
  if (!account) return { ready: false, label: '知乎未配置', id: '',
    reason: '请先申请知乎同步助手权限，配置两项发布凭据后重新启动。普通网页登录不提供代发权限。' };
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') return { ready: false, label: '知乎连接不可用', id: '',
    reason: '请恢复 TLS 证书校验后重新启动。' };
  const alias = typeof env.WORKBENCH_ZHIHU_LABEL === 'string' ? env.WORKBENCH_ZHIHU_LABEL.trim() : '';
  const label = alias && /^[\p{L}\p{N} ._·-]{1,40}$/u.test(alias) &&
    !alias.includes(account.secret) && !alias.includes(account.key) ? alias : '知乎账号 ' + account.id.slice(0, 8);
  return { ready: true, label, id: account.id, reason: '本机已配置凭据，账号备注与实际发布权限尚未经知乎验证。' };
}

function topicTokens(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('请粘贴知乎话题链接。');
  const ids = new Set();
  for (const link of value.split(/[\s,，、;；]+/).filter(Boolean)) {
    const match = /^https:\/\/www\.zhihu\.com\/topic\/([1-9]\d{0,23})(?:\/[a-z-]+)?\/?(?:[?#][^\s]*)?$/.exec(link);
    if (!match) throw new Error('请检查知乎话题链接，例如 https://www.zhihu.com/topic/19555547/hot');
    ids.add(match[1]);
  }
  if (ids.size > 3) throw new Error('知乎文章最多关联三个不同话题。');
  return [...ids];
}

function paragraph(text) {
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  return '<p>' + (escaped || '<br>') + '</p>';
}

export function zhihuPreview(article) {
  const { title, body, extra = '', aiDisclosure, zhihu = {} } = article || {};
  if (typeof title !== 'string' || !title.trim() || /[\r\n\u2028\u2029]/.test(title) || [...title].length > 100) {
    throw new Error('知乎文章标题须为 1 至 100 字，不能换行。');
  }
  if (typeof body !== 'string' || !body.trim() || typeof extra !== 'string') throw new Error('请填写知乎文章正文。');
  const text = body + (extra ? '\n\n' + extra : '');
  const size = [...text.trim()].length;
  if (size < 9 || size > 100000 || [...text].length > 100000) {
    throw new Error('知乎文章正文与附加文字合计须为 9 至 100000 字。');
  }
  const media = ['image', 'images', 'imageId', 'imageUrl', 'cover', 'coverUrl', 'media', 'attachments', 'video', 'videos', 'cards'];
  const hasMedia = media.some(k => Array.isArray(article[k]) ? article[k].length : !!article[k]);
  const raw = title + '\n' + text;
  if (hasMedia || /!\[[^\]]*\]\s*[(\[]|<\/?[a-z][^>]*>|(?:javascript|vbscript|file):|data:(?:image|video)\/|[\x00-\x08\x0b\x0c\x0e-\x1f]/i.test(raw)) {
    throw new Error('知乎接口当前只提交纯文字，请去掉图片、附件、HTML 或本地链接，或改用网页发布。');
  }
  if (!zhihu || typeof zhihu !== 'object' || Array.isArray(zhihu)) throw new Error('请检查知乎发布设置。');
  const { comment = 'all', topics = '', toc = false } = zhihu;
  if (!permissions.has(comment) || typeof toc !== 'boolean') throw new Error('请核对知乎评论权限和目录开关。');
  if (typeof aiDisclosure !== 'boolean' ||
      (zhihu.statement !== undefined && zhihu.statement !== (aiDisclosure ? 'ai_creation' : ''))) {
    throw new Error('请确认 AI 辅助创作声明。其他类型声明请在知乎网页选择。');
  }
  return { title, body: text, html: text.split(/\r\n?|\n/).map(paragraph).join(''), comment,
    topics: topicTokens(topics), toc, aiDisclosure };
}

function requestBody(preview) {
  const { title, html, comment, topics, toc, aiDisclosure } = preview;
  const content = { title, html, comment_permission: comment, table_of_contents_enabled: toc };
  if (aiDisclosure) content.creation_statement = 'ai_creation';
  if (topics.length) content.topics = topics.map(topic_token => ({ topic_id: '', topic_token, topic_name: '' }));
  return JSON.stringify({ type: 'article', confirmed: true, confirm_note: 'confirmed by user after local preview', content });
}

const failed = message => ({ state: 'failed', message });
const unknown = () => ({ state: 'unknown', message: '未能核实知乎发布结果。请先到创作中心核对，避免重复投稿。' });

async function receipt(response) {
  // Never surface the raw upstream message: it may contain request data or secrets.
  if (response.status === 401 || response.status === 403 || response.status === 429) {
    await response.body?.cancel().catch(() => {});
    return failed(response.status === 429 ? '知乎已限制发送频率，请稍后核对。' : '知乎未授权本次操作，请核对权限和发布凭据。');
  }
  if (!response.body || Number(response.headers.get('content-length')) > maxReceipt) {
    await response.body?.cancel().catch(() => {});
    return unknown();
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxReceipt) return unknown();
    chunks.push(chunk);
  }
  const { status, data } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!Number.isSafeInteger(status) || response.status >= 500 || response.status === 408) return unknown();
  if (status !== 0) return { state: 'rejected', message: '知乎未接受本次投稿，请核对内容、账号权限及平台限制。' };
  if (!response.ok || data?.type !== 'article') return unknown();
  const token = data.content_token;
  const remoteId = Number.isSafeInteger(token) ? String(token) : token;
  if (typeof remoteId !== 'string' || !/^[1-9]\d{0,23}$/.test(remoteId)) return unknown();
  const url = 'https://zhuanlan.zhihu.com/p/' + remoteId;
  if (data.url !== url && data.url !== url + '/') return unknown();
  return { state: 'published', message: '知乎已返回文章编号和链接。', remoteId, url };
}

// Only called after the queue consumes a one-time confirmation for this preview.
// No retries here: once a POST starts, a lost response cannot prove non-delivery.
export async function submitZhihu({ article, accountId, confirmed, env = process.env, fetchImpl = fetch }) {
  if (confirmed !== true) return failed('请先预览本篇知乎文章并明确确认发布。');
  if (article?.demo || (article?.platform !== undefined && article.platform !== 'zhihu')) {
    return failed('仅可提交非演示的知乎文稿。');
  }
  const account = zhihuAccount(env);
  if (!account.ready) return failed(account.reason);
  if (account.id !== accountId) return failed('知乎账号或发布凭据已变化，请重新预览并确认。');
  let body;
  try { body = requestBody(zhihuPreview(article)); }
  catch (error) { return failed(error.message); }

  const { key, secret } = credentials(env);
  const ts = String(Math.floor(Date.now() / 1000)), logId = randomUUID();
  const canonical = 'app_key:' + key + '|ts:' + ts + '|logid:' + logId + '|extra_info:';
  const headers = {
    'Content-Type': 'application/json', 'X-App-Key': key, 'X-Timestamp': ts, 'X-Log-Id': logId,
    'X-Extra-Info': '', 'X-Sign': createHmac('sha256', secret).update(canonical).digest('base64'),
  };
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST', headers, body, signal: AbortSignal.timeout(30000),
      redirect: 'error', credentials: 'omit', cache: 'no-store',
    });
    return await receipt(response);
  } catch { return unknown(); }
}
