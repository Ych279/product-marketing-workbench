import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import { compareVersions, downloadRelease, getLatestRelease, probeDownload } from '../core/update-source.mjs';
import { updateConnection, windowsProxyPort } from '../core/update-network.mjs';

const repo = 'Ych279/product-marketing-workbench';
const api = 'https://api.github.com/repos/' + repo + '/releases/latest';
const base = 'https://github.com/' + repo + '/releases';
const name = 'product-marketing-workbench-2.3.0-windows.zip';
const url = base + '/download/v2.3.0/' + name;
const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/example';
const zip = Buffer.from('PK mock payload');
const sha256 = createHash('sha256').update(zip).digest('hex');
const release = { version: '2.3.0', releaseUrl: base + '/tag/v2.3.0', url, size: zip.length, sha256 };
const asset = { name, browser_download_url: url, size: zip.length, digest: 'sha256:' + sha256, state: 'uploaded' };
const data = { tag_name: 'v2.3.0', draft: false, prerelease: false, assets: [asset] };
const check = patch => getLatestRelease({ fetchImpl: async () => Response.json({ ...data, ...patch }) });
const download = fetchImpl => downloadRelease(release, { fetchImpl });
const redirect = location => new Response(null, { status: 302, headers: { location } });

test('版本按数字比较，拒绝非正式版和不完整版本', () => {
  assert.equal(compareVersions('2.10.1', '2.9.9'), 1);
  assert.equal(compareVersions('2.1.0', '2.1.0'), 0);
  assert.equal(compareVersions('2.1.9', '2.2.0'), -1);
  assert.equal(compareVersions('3.0.0', '2.10.1'), 1);
  for (const value of ['v2.3.0', '2.03.0', '2.3', '2.3.0-rc', '2.3.0+dev', null, 2]) {
    assert.throws(() => compareVersions(value, '2.3.0'), /版本号/);
  }
});

test('匿名请求固定仓库，仅下载匹配版本的 Windows ZIP 并验证大小与摘要', async () => {
  const requests = [];
  const fetchImpl = async (address, options) => {
    requests.push([address, options]);
    if (address === api) return Response.json({ ...data, assets: [{ name: 'helper.zip' }, asset] });
    if (address === url) return redirect(cdn);
    if (address === cdn) return new Response(zip);
    throw new Error('意外请求');
  };
  const latest = await getLatestRelease({ fetchImpl });
  assert.deepEqual(latest, release);
  assert.deepEqual(await downloadRelease(latest, { fetchImpl }), zip);
  assert.deepEqual(requests.map(([address]) => address), [api, url, cdn]);
  for (const [, { headers, redirect, signal, credentials, body }] of requests) {
    assert.equal(redirect, 'manual');
    assert.equal(credentials, 'omit');
    assert.equal(body, undefined);
    assert.deepEqual(Object.keys(headers).sort(), ['Accept', 'User-Agent']);
    assert.ok(signal instanceof AbortSignal);
  }
  assert.equal(requests[1][1].signal, requests[2][1].signal);
});

test('拒绝预发布、草稿、非正式标签、错误仓库、歧义文件及不完整的元数据', async () => {
  for (const patch of [{ draft: true }, { prerelease: true }, { tag_name: '2.3.0' },
    { tag_name: 'v2.3.0-rc' }, { assets: [] }, { assets: [asset, asset] }]) {
    await assert.rejects(check(patch), /正式版/);
  }
  for (const patch of [{ name: 'another.zip' }, { state: 'starter' }, { size: 0 }, { size: 32 * 1024 ** 2 + 1 },
    { size: 1.1 }, { digest: null }, { digest: 'md5:' + sha256 }, { digest: 'sha256:bad' },
    { browser_download_url: url.replace('Ych279', 'other') }, { browser_download_url: url + '?extra' }]) {
    await assert.rejects(check({ assets: [{ ...asset, ...patch }] }), /更新包|SHA-256/);
  }
  await assert.rejects(getLatestRelease({ fetchImpl: async () => new Response('bad json') }), /正式版/);
});

test('阻止重定向越界、重定向循环和调用方更改下载地址', async () => {
  await assert.rejects(getLatestRelease({ fetchImpl: async () => redirect(cdn) }), /HTTP 302/);
  for (const location of ['https://example.org/', 'http://release-assets.githubusercontent.com/',
    'https://release-assets.githubusercontent.com.example.org/', 'https://example.net@objects.githubusercontent.com/',
    'https://objects.githubusercontent.com:8443/', '/relative']) {
    await assert.rejects(download(async () => redirect(location)), /非官方/);
  }
  await assert.rejects(download(async () => redirect(cdn)), /跳转过多/);
  let called = false;
  await assert.rejects(downloadRelease({ ...release, url: cdn }, { fetchImpl: () => { called = true; } }), /来源/);
  assert.equal(called, false);
});

test('对响应头与实际数据流分别限长，拒绝截断或校验失败的文件', async () => {
  await assert.rejects(getLatestRelease({ fetchImpl: async () => new Response(Buffer.alloc(1024 ** 2 + 1)) }), /超出/);
  await assert.rejects(download(async () => new Response(zip, { headers: { 'content-length': zip.length + 1 } })), /超出/);
  await assert.rejects(download(async () => new Response(Buffer.concat([zip, zip]))), /超出/);
  await assert.rejects(download(async () => new Response(zip.subarray(1))), /不完整/);
  await assert.rejects(download(async () => new Response(Buffer.alloc(zip.length))), /SHA-256/);
});

test('超时、限流与连接失败提供中文提示，不泄漏底层错误详情', async () => {
  await assert.rejects(download(async () => new Response(null, { status: 429 })), /限制访问/);
  await assert.rejects(download(async () => { throw new DOMException('private', 'TimeoutError'); }), /超时/);
  await assert.rejects(download(async () => { throw new Error('private'); }),
    err => err.message.includes('检查网络') && !err.message.includes('private'));
});

test('区分 DNS、拒绝连接、超时、证书与流中断，嵌套异常不泄露凭据', async () => {
  for (const [code, expected] of [
    ['ENOTFOUND', /DNS/], ['EAI_AGAIN', /DNS/], ['ECONNREFUSED', /拒绝/], ['ENETUNREACH', /不可达/],
    ['UND_ERR_CONNECT_TIMEOUT', /超时/], ['UND_ERR_BODY_TIMEOUT', /超时/], ['ETIMEDOUT', /超时/],
    ['SELF_SIGNED_CERT_IN_CHAIN', /自签名证书/], ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', /证书链/],
    ['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', /证书链/], ['CERT_HAS_EXPIRED', /有效期/],
    ['CERT_NOT_YET_VALID', /有效期/], ['ERR_SSL_WRONG_VERSION_NUMBER', /混合端口/],
    ['ERR_TLS_CERT_ALTNAME_INVALID', /域名不匹配/], ['ECONNRESET', /中断/], ['UND_ERR_SOCKET', /中断/],
  ]) {
    const cause = Object.assign(new Error('private'), { code });
    const error = new TypeError('private', { cause: new AggregateError([cause], 'private') });
    await assert.rejects(download(async () => { throw error; }),
      err => expected.test(err.message) && !err.message.includes('private'));
  }
  await assert.rejects(download(async () => new Response(new ReadableStream({
    pull(controller) { controller.error(Object.assign(new Error('private'), { code: 'EPIPE' })); },
  }))), /下载中断/);
});

test('Windows 代理仅读取 HTTPS 目标的本机 HTTP 端口，排除 PAC、远程地址和身份信息', () => {
  assert.deepEqual(updateConnection({ proxy: 'system', port: 6666, extra: 'private' }), { proxy: 'system' });
  assert.equal(windowsProxyPort('127.0.0.1:9090'), 9090);
  assert.equal(windowsProxyPort('http=127.0.0.1:5555;HTTPS=localhost:1081;'), 1081);
  assert.equal(windowsProxyPort('https=http://127.0.0.1:7890/'), 7890);
  for (const value of ['', 'https://127.0.0.1:7890', 'http=127.0.0.1:7890',
    'https=remote:8080;http=localhost:7891', 'localhost.private:7890', 'https=127.0.0.1:7890/proxy.pac',
    'http://private@localhost:7890', '127.0.0.1:0', 'localhost:65536', 'https=localhost:8080;https=localhost:5050']) {
    assert.throws(() => windowsProxyPort(value), e => e.message.includes('代理') && !e.message.includes('private'));
  }
});

test('下载链路诊断只请求一个字节，遇到越界跳转立即停止', async () => {
  let cancelled = false;
  await probeDownload(release, { fetchImpl: async (address, opts) => {
    assert.equal(opts.headers.Range, 'bytes=0-0');
    if (address === url) return redirect(cdn);
    assert.equal(address, cdn);
    return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status: 206 });
  } });
  assert.ok(cancelled);
  await assert.rejects(probeDownload(release, { fetchImpl: async () => redirect('https://example.org/') }), /非官方/);
});

test('代理仅作用于更新连接，凭据不进入普通请求头、更新状态或异常', async t => {
  const old = process.env.HTTPS_PROXY;
  t.after(() => {
    if (old === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = old;
  });
  process.env.HTTPS_PROXY = 'https://user:private@127.0.0.1:7891';
  const agents = [];
  const fetchImpl = async (address, options) => {
    agents.push(options.dispatcher);
    assert.doesNotMatch(JSON.stringify(options.headers), /private|user:|authorization/i);
    if (address === api) return Response.json(data);
    return address === url ? redirect(cdn) : new Response(zip);
  };
  for (const config of [{ proxy: 'env' }, { proxy: 'local', port: 7890 }]) {
    const connection = updateConnection(config);
    assert.deepEqual(connection, config);
    const result = await getLatestRelease({ fetchImpl, connection });
    assert.deepEqual(await downloadRelease(result, { fetchImpl, connection }), zip);
  }
  assert.equal(agents.length, 6);
  assert.ok(agents.every(agent => agent?.constructor.name === 'ProxyAgent' && agent.destroyed));
  assert.equal(agents[1], agents[2]);
  await getLatestRelease({ fetchImpl });
  assert.notEqual(agents.at(-1)?.constructor.name, 'ProxyAgent');
  for (const port of [0, 65536, -1, 1.5, '8080', 'remote:80']) {
    assert.throws(() => updateConnection({ proxy: 'local', port }), /端口/);
  }
  assert.throws(() => updateConnection({ proxy: 'https://example.org/' }), /端口/);
  for (const value of ['http://user:private@example.org', 'file:///private', 'private']) {
    process.env.HTTPS_PROXY = value;
    await assert.rejects(getLatestRelease({ fetchImpl, connection: { proxy: 'env' } }),
      err => err.message.includes('代理') && !err.message.includes('private'));
  }
});

test('本机代理实收 CONNECT，认证失败给出提示，禁止关闭 TLS 证书校验', async t => {
  const proxy = http.createServer();
  t.after(() => proxy.close());
  let requests = 0;
  proxy.on('connect', (req, socket) => {
    requests++;
    assert.equal(req.headers['proxy-authorization'], undefined);
    socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n');
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const port = proxy.address().port;
  const options = {
    connection: { proxy: 'local', port },
    fetchImpl: (_address, opts) => fetch('https://127.0.0.1:' + port, opts),
  };
  await assert.rejects(getLatestRelease(options), /代理要求身份验证/);
  const old = process.env.HTTPS_PROXY;
  try {
    process.env.HTTPS_PROXY = 'http://private:password@127.0.0.1:' + port;
    await assert.rejects(getLatestRelease({ ...options, connection: { proxy: 'env' } }), /代理要求身份验证/);
  } finally {
    if (old === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = old;
  }
  const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  try {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    await assert.rejects(getLatestRelease(options), /证书校验/);
  } finally {
    if (previous === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous;
  }
  assert.equal(requests, 2);
});
