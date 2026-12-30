import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

// Only the updater opts into a proxy. Never change process.env, npm or the global
// dispatcher, and never include proxy addresses or low-level exceptions in results.
export function updateConnection({ proxy = 'direct', port } = {}) {
  if (proxy === 'direct' || proxy === 'env' || proxy === 'system') return { proxy };
  if (proxy === 'local' && Number.isInteger(port) && port > 0 && port <= 65535) {
    return { proxy, port };
  }
  throw new Error('请选择直连、Windows 本机代理、环境变量或本机 HTTP 代理端口（1–65535）。');
}

// Read only the static proxy for HTTPS destinations. Do not evaluate PAC scripts,
// follow remote addresses, or pass any proxy credentials to the update request.
export function windowsProxyPort(value) {
  const parts = value.split(';').map(s => s.trim()).filter(Boolean);
  const https = parts.filter(part => /^https=/i.test(part));
  const target = https.length === 1 ? https[0].slice(6) : parts.length === 1 ? parts[0] : '';
  const port = Number(/^(?:http:\/\/)?(?:127\.0\.0\.1|localhost):(\d{1,5})\/?$/i.exec(target)?.[1]);
  if (!port || port > 65535) throw new Error('Windows 未提供可用的本机 HTTP 代理。请检查代理设置或手动输入本机端口。');
  return port;
}

async function windowsProxy() {
  if (process.platform !== 'win32') throw new Error('自动读取本机代理端口仅适用于 Windows。');
  const reg = path.join(process.env.SystemRoot, 'System32', 'reg.exe');
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
  async function query(name) {
    try {
      const { stdout } = await promisify(execFile)(reg, ['query', key, '/v', name],
        { windowsHide: true, timeout: 3000, maxBuffer: 16384 });
      return stdout;
    } catch { return ''; }
  }
  if (!/\bProxyEnable\s+REG_DWORD\s+0x1\s*$/i.test(await query('ProxyEnable'))) {
    throw new Error('未检测到 Windows 手动代理。请开启代理或选择其他连接方式。');
  }
  const address = /\bProxyServer[ \t]+REG_SZ[ \t]+([^\r\n]+)\s*$/i.exec(await query('ProxyServer'))?.[1];
  return 'http://127.0.0.1:' + windowsProxyPort(address || '');
}

async function proxyUrl(connection) {
  if (connection.proxy === 'system') return windowsProxy();
  if (connection.proxy === 'local') return 'http://127.0.0.1:' + connection.port;
  const env = process.env;
  const value = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy;
  if (!value) throw new Error('未找到 HTTPS_PROXY 或 HTTP_PROXY，请设置环境变量后重启工作台，或选择本机代理。');
  let url;
  try { url = new URL(value); } catch {}
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.hash || url.search) {
    throw new Error('环境变量中的代理地址无效，仅支持 HTTP 或 HTTPS 代理。');
  }
  // Credentials on a remote plaintext proxy would cross the network unencrypted.
  if ((url.username || url.password) && url.protocol === 'http:' &&
      !['127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('远程代理含登录信息，请使用 HTTPS 代理。');
  }
  return url.origin;
}

export async function withUpdateConnection({ fetchImpl = fetch, connection } = {}, request) {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('当前环境关闭了 TLS 证书校验，已停止在线更新。请恢复证书校验后重启工作台。');
  }
  const choice = updateConnection(connection);
  const uri = choice.proxy === 'direct' ? '' : await proxyUrl(choice);
  const automaticProxy = process.env.NODE_USE_ENV_PROXY || process.execArgv.includes('--use-env-proxy') ||
    process.env.NODE_OPTIONS?.includes('--use-env-proxy');
  if (!uri && !automaticProxy) return request(fetchImpl);
  let agent;
  try {
    const { ProxyAgent, Agent } = await import('undici');
    const tls = { rejectUnauthorized: true };
    agent = uri ? new ProxyAgent({ uri, requestTls: tls, proxyTls: tls }) : new Agent({ connect: tls });
  } catch {
    throw new Error('无法初始化更新连接，请检查代理设置及工作台依赖。');
  }
  try {
    return await request((url, init) => fetchImpl(url, { ...init, dispatcher: agent }));
  } finally {
    await agent.destroy().catch(() => {});
  }
}

export function networkError(error, signal, viaProxy) {
  // Node fetch may wrap network errors in a TypeError and an AggregateError.
  const queue = [error];
  const codes = new Set();
  for (let i = 0; i < queue.length && i < 32; i++) {
    const err = queue[i];
    if (!err) continue;
    if (viaProxy && err.code === 'UND_ERR_ABORTED' && /^Proxy response \(407\)/.test(err.message)) {
      return new Error('代理要求身份验证，请检查代理设置。');
    }
    codes.add(err.code);
    if (err.name === 'TimeoutError') codes.add('ETIMEDOUT');
    if (err.cause) queue.push(err.cause);
    if (Array.isArray(err.errors)) queue.push(...err.errors.slice(0, 16));
  }
  const has = (...names) => names.some(name => codes.has(name));
  const hint = viaProxy ? '请检查代理是否已启动、端口和网络设置。' : '请检查网络或在更新工具中选择代理。';
  if (signal.aborted || has('ETIMEDOUT', 'ESOCKETTIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT')) {
    return Object.assign(new Error('连接 GitHub 超时。' + hint),{timedOut:true,retryable:true});
  }
  if (has('ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL')) {
    return Object.assign(new Error('DNS 域名解析失败，请检查网络、DNS 设置或代理地址。'),{retryable:has('EAI_AGAIN')});
  }
  if (has('CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID')) {
    return new Error('TLS 证书超出有效期。请校准系统日期和时间，仍失败时请检查代理证书。');
  }
  if (has('ERR_TLS_CERT_ALTNAME_INVALID', 'HOSTNAME_MISMATCH')) {
    return new Error('TLS 证书与访问域名不匹配，已停止更新。请检查网络和代理设置。');
  }
  if (has('SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT')) {
    return new Error('TLS 连接遇到未受信任的自签名证书。请核对代理或联系网络管理员。');
  }
  if (has('UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_GET_ISSUER_CERT', 'CERT_UNTRUSTED')) {
    return new Error('无法验证 TLS 证书链。请联系网络管理员核对根证书和代理设置。');
  }
  if (has('ERR_SSL_WRONG_VERSION_NUMBER', 'ERR_SSL_UNSUPPORTED_PROTOCOL', 'ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION')) {
    return new Error('TLS 协议握手失败。请检查网络和代理协议，使用本机代理时请选择 HTTP 或混合端口。');
  }
  if ([...codes].some(code => /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code))) {
    return new Error('TLS 证书校验或握手失败。请核对系统时间、证书和代理设置，或在更新工具中下载完整安装包。');
  }
  if (has('ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENETDOWN', 'EACCES')) {
    return new Error('连接被拒绝或网络不可达。' + hint);
  }
  if (has('ECONNRESET', 'ECONNABORTED', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH',
    'ERR_STREAM_PREMATURE_CLOSE', 'UND_ERR_ABORTED')) {
    return Object.assign(new Error('连接重置或下载中断。' + hint),{retryable:true});
  }
  return new Error('无法连接 GitHub 或下载中断。' + hint);
}
