const maxReply = 1024 * 1024;
const maxImage = 8 * 1024 * 1024;
const localHosts = new Set(['127.0.0.1', '[::1]', 'localhost']);
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

function connection(config = {}) {
  const { provider, baseUrl, apiKey, model } = config || {};
  const gemini = provider === 'gemini';
  if (!gemini && provider !== 'openai-compatible') throw new Error('请在「内置 AI（API Key）」选择模型协议。');
  if (typeof apiKey !== 'string' || !/^[!-~]{1,1024}$/.test(apiKey.trim()) ||
      typeof model !== 'string' || !model.trim() || model.length > 256 || /[\r\n]/.test(model)) {
    throw new Error('请先在「内置 AI（API Key）」填写模型名称和 API Key。');
  }
  const raw = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  let url;
  try {
    url = new URL(raw || (gemini ? 'https://generativelanguage.googleapis.com/v1beta' : ''));
  } catch { throw new Error('请检查模型的接口地址。'); }
  if (url.username || url.password || /[?#\r\n]/.test(raw) ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && localHosts.has(url.hostname)))) {
    throw new Error('接口地址需使用 HTTPS 或本机回环 HTTP，不要包含凭据、查询参数或片段。');
  }
  const base = url.pathname.replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json' };
  if (gemini) {
    const name = model.trim().replace(/^models\//, '');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) throw new Error('请检查 Gemini 模型名称。');
    url.pathname = (base || '/v1beta') + '/models/' + name + ':generateContent';
    headers['x-goog-api-key'] = apiKey.trim();
  } else {
    url.pathname = base.endsWith('/chat/completions') ? base : base + '/chat/completions';
    headers.Authorization = 'Bearer ' + apiKey.trim();
  }
  return { gemini, url: url.href, headers, model: model.trim() };
}

export function isAiConfigured(config) {
  try { connection(config); return true; } catch { return false; }
}

function payload({ gemini, model }, instructions, prompt, bytes, mimeType) {
  if (!prompt || typeof prompt !== 'string' || typeof instructions !== 'string' ||
      Buffer.byteLength(prompt) + Buffer.byteLength(instructions) > 384 * 1024) {
    throw new Error('请求内容为空或过长，请减少本次选择的资料。');
  }
  let data;
  if (bytes != null) {
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > maxImage) {
      throw new Error('视觉资料为空或超过 8 MiB。');
    }
    if (!imageTypes.has(mimeType) && !(gemini && mimeType === 'application/pdf')) {
      throw new Error('视觉模型支持 PNG、JPEG、WebP，Gemini 原生另支持 PDF。');
    }
    data = Buffer.from(bytes).toString('base64');
  }
  if (gemini) {
    const parts = [{ text: prompt }];
    if (data) parts.push({ inlineData: { mimeType, data } });
    return { systemInstruction: { parts: [{ text: instructions }] }, contents: [{ role: 'user', parts }] };
  }
  const content = data ? [
    { type: 'text', text: prompt },
    { type: 'image_url', image_url: { url: 'data:' + mimeType + ';base64,' + data } },
  ] : prompt;
  return { model, messages: [{ role: 'system', content: instructions }, { role: 'user', content }] };
}

async function readReply(response,limit=maxReply) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Only called with a local, allow-listed environment description after
// separate approval. Do not follow URLs returned by an image service.
export async function requestPlate(config,prompt,fetchImpl=fetch) {
  const {gemini,url,headers,model}=connection(config);
  const api=gemini?url:url.replace(/(?:\/images\/generations)?\/chat\/completions$/,'/images/generations');
  const payload=gemini?{contents:[{role:'user',parts:[{text:prompt}]}],
    generationConfig:{responseModalities:['TEXT','IMAGE'],imageConfig:{aspectRatio:'1:1'}}}:
    {model,prompt,n:1,size:'1024x1024',...(/^gpt-image/i.test(model)?{}:{response_format:'b64_json'})};
  const signal=AbortSignal.timeout(180000);
  let reply;
  try {
    const response=await fetchImpl(api,{method:'POST',headers,body:JSON.stringify(payload),
      signal,redirect:'error',credentials:'omit',cache:'no-store'});
    reply=await readReply(response,23*1024*1024);
  } catch { throw new Error(signal.aborted?'空场景生成超时，请核对服务端任务记录。':'空场景生成失败，请检查生图模型配置和连接。'); }
  const b64=gemini?reply?.candidates?.[0]?.content?.parts?.find(p=>!p.thought && p.inlineData?.data)?.inlineData.data:
    reply?.data?.[0]?.b64_json;
  if (typeof b64!=='string' || !/^[a-z0-9+/]+={0,2}$/i.test(b64) || b64.length>22369624)
    throw new Error('生图服务未返回有效的内嵌图片，请检查模型、额度和协议。工作台不会下载返回的网址。');
  return Buffer.from(b64,'base64');
}

// Called only by an explicit AI action. Never log content, forward redirects,
// or pass an upstream error body (which may repeat keys and inputs) to Studio.
export async function requestModel({ config, instructions, prompt, bytes, mimeType, fetchImpl = fetch }) {
  const endpoint = connection(config);
  const body = JSON.stringify(payload(endpoint, instructions, prompt, bytes, mimeType));
  const signal = AbortSignal.timeout(90_000);
  let response, reply;
  try {
    response = await fetchImpl(endpoint.url, {
      method: 'POST', headers: endpoint.headers, body, signal,
      redirect: 'error', credentials: 'omit', cache: 'no-store',
    });
    reply = await readReply(response);
  } catch (err) {
    if (signal.aborted || err?.name === 'TimeoutError') throw new Error('模型请求超时，请减少资料量后重试。');
    throw new Error('模型连接失败或响应格式无效，请检查接口设置和网络。');
  }
  if (!response.ok) throw new Error('模型请求失败（HTTP ' + response.status + '），请检查配置和服务额度。');
  if (!reply) throw new Error('模型返回为空或超过 1 MiB，请减少本次处理的资料。');
  const result = endpoint.gemini ? reply.candidates?.[0] : reply.choices?.[0];
  const finish = endpoint.gemini ? result?.finishReason : result?.finish_reason;
  if (finish && !['STOP', 'stop'].includes(finish)) throw new Error('模型未能完整返回结果，请调整资料后重试。');
  const content = endpoint.gemini ? result?.content?.parts : result?.message?.content;
  const text = Array.isArray(content)
    ? content.filter(part => !part?.thought && typeof part?.text === 'string').map(part => part.text).join('')
    : content;
  const key = config.apiKey.trim();
  if (typeof text !== 'string' || !text.trim() || (key.length >= 8 && text.includes(key))) {
    throw new Error('模型未返回可用内容，请检查模型与协议是否匹配。');
  }
  return text.trim();
}
