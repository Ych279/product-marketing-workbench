const $ = id => document.getElementById(id);
const maxBytes = 32 * 1024 * 1024;
const releases = 'https://github.com/Ych279/product-marketing-workbench/releases';

function readZip(file) {
  if (!file.size || file.size > maxBytes) throw new Error('请选择不超过 32 MiB 的 Windows ZIP。');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('无法读取文件，请重新选择 ZIP。'));
    reader.readAsDataURL(file);
  });
}

function feedback(id, text, tone = '') {
  const el = $(id);
  el.textContent = text;
  el.dataset.tone = tone;
  el.hidden = !text;
}

export function initUpdateTools({ api, showToast, requestUpdate, canUpdate, desktop = false }) {
  $('updatePanel').insertAdjacentHTML('beforeend',
    '<button id="btnUpdateTools" type="button" aria-haspopup="dialog">' + (desktop ? '网络诊断与修复' : '网络诊断与本地更新') + '</button>');
  const dialog = document.createElement('dialog');
  dialog.id = 'updateTools';
  dialog.className = 'modal-card';
  dialog.setAttribute('aria-labelledby', 'updateToolsTitle');
  dialog.innerHTML = `
    <header>
      <h2 id="updateToolsTitle">更新工具</h2>
      <button id="btnCloseUpdateTools" class="btn btn--ghost btn--sm" type="button">关闭</button>
    </header>
    <section>
      <h3>网络诊断</h3>
      <p>测试 GitHub 版本接口${desktop ? '' : '和下载地址'}。连接设置仅用于工作台更新。</p>
      <div class="ut-row">
        <select id="updateProxy" class="input" aria-label="更新连接方式">
          <option value="direct">直接连接</option>
          <option value="system">自动读取 Windows 本机代理端口</option>
          <option value="env">环境变量 HTTPS_PROXY / HTTP_PROXY</option>
          <option value="local">本机 HTTP 代理 · 127.0.0.1</option>
        </select>
        <input class="input" id="updatePort" type="number" placeholder="端口" aria-label="本机代理端口" min="1" max="65535" hidden>
        <button id="btnDiagnoseUpdate" class="btn btn--outline" type="button">应用并诊断</button>
      </div>
      <p id="updateProxyHint" hidden></p>
      <label class="ut-confirm"><input id="rememberUpdateConnection" type="checkbox">诊断成功后，在本机记住此工作空间的更新连接</label>
      <p id="updateDiagnosis" role="status" hidden></p>
    </section>
    <section>
      <h3>离线升级与修复</h3>
      <p><a id="downloadDesktopSetup" href="${releases}/latest/download/PMW-Setup-x64.exe" target="_blank" rel="noopener noreferrer">下载 Windows x64 完整安装包 ↗</a></p>
      <p>可在联网电脑下载后复制到本机。保存工作，关闭工作台和 MCP 服务，再运行安装程序并选用原工作空间。请保留原资料目录。</p>
    </section>
    <section>
      <h3>本地 ZIP 更新</h3>
      <p id="updateGitHint" hidden>Git 克隆版请关闭工作台后双击「一键更新工作台.bat」。</p>
      <div id="updateLocal" hidden>
        <p>可在另一台电脑从 <a href="${releases}" target="_blank" rel="noopener noreferrer">官方发布页</a> 下载原名以 -windows.zip 结尾的包，同时复制该文件的 SHA-256。依赖有变化时 npm 仍可能需要联网。</p>
        <input id="updateZip" type="file" accept=".zip" aria-label="预览本地 Windows ZIP">
        <div id="updatePreview" hidden>
          <p id="updateZipInfo"></p>
          <p>在 <a id="updateReleaseLink" target="_blank" rel="noopener noreferrer">对应版本发布页</a> 或 <a id="updateDigestLink" target="_blank" rel="noopener noreferrer">官方接口</a> 找到上述文件的 digest。请独立核对，勿使用下载包内附的校验值。</p>
          <label class="field">官方 SHA-256
            <input class="input" id="updateDigest" placeholder="粘贴 64 位摘要，可包含 sha256: 前缀" autocomplete="off" spellcheck="false" maxlength="80">
          </label>
          <label class="ut-confirm"><input type="checkbox" id="confirmUpdateSource">我已核对官方来源、版本和校验值，授权安装此文件</label>
          <button id="btnInstallLocal" type="button" class="btn btn--primary" disabled>校验并安装</button>
        </div>
        <p id="updateLocalResult" role="status" hidden></p>
      </div>
    </section>`;
  if (desktop) dialog.querySelector('section:last-child').hidden = true;
  document.body.append(dialog);
  const post = (action, body) => api('/api/update/' + action, { method: 'POST', body: JSON.stringify(body) });
  const port = $('updatePort');
  const proxy = $('updateProxy');
  const remember = $('rememberUpdateConnection');
  const zip = $('updateZip');
  const digest = $('updateDigest');
  const confirm = $('confirmUpdateSource');
  const install = $('btnInstallLocal');
  const diagnose = $('btnDiagnoseUpdate');
  let preview;
  let busy = false;
  function ready() {
    install.disabled = busy || !preview || !confirm.checked || !/^(sha256:)?[a-f0-9]{64}$/i.test(digest.value.trim());
  }
  function pending(value) {
    busy = value;
    for (const el of [proxy, port, remember, zip, diagnose, digest, confirm]) el.disabled = busy;
    ready();
  }
  $('btnCloseUpdateTools').onclick = () => dialog.close();
  $('btnUpdateTools').onclick = async () => {
    try {
      const { mode, connection, rememberConnection } = await api('/api/update/status');
      $('updateLocal').hidden = mode !== 'zip';
      $('updateGitHint').hidden = mode !== 'git';
      proxy.value = connection.proxy;
      remember.checked = rememberConnection;
      port.value = connection.port || '';
      proxy.onchange();
      if (!dialog.open) dialog.showModal();
    } catch (err) { showToast(err.message, 'err'); }
  };
  proxy.onchange = () => {
    port.hidden = proxy.value !== 'local';
    feedback('updateProxyHint', ({
      system: '每次更新读取 Windows 手动代理中的本机 HTTP 端口，不执行自动配置脚本。',
      local: '请输入代理软件的 HTTP 或混合端口。',
      env: '仅使用环境变量中的代理地址，不发送登录信息。',
    })[proxy.value] || '');
    feedback('updateDiagnosis', '');
  };
  port.oninput = () => feedback('updateDiagnosis', '');
  diagnose.onclick = async () => {
    pending(true);
    feedback('updateDiagnosis', desktop ? '正在测试版本接口…' : '正在测试版本接口和下载地址…');
    try {
      const result = await post('diagnose', { proxy: proxy.value, port: port.valueAsNumber, remember: remember.checked });
      const error = result.state === 'error';
      feedback('updateDiagnosis', error ? result.message :
        (desktop ? 'GitHub 版本接口已连通。' : 'GitHub 版本接口和下载地址已连通。') + result.message, error ? 'error' : 'ok');
      await requestUpdate();
    } catch (err) { feedback('updateDiagnosis', err.message, 'error'); }
    finally { pending(false); }
  };
  zip.onclick = () => { zip.value = ''; };
  zip.onchange = async () => {
    const file = zip.files[0];
    if (!file) return;
    pending(true);
    preview = null;
    $('updatePreview').hidden = true;
    digest.value = '';
    confirm.checked = false;
    feedback('updateLocalResult', '正在本机检查 ZIP 文件和版本…');
    try {
      preview = await post('preview', { name: file.name, fileBase64: await readZip(file) });
      const { name, currentVersion, version, size, fileCount, digestHint, releaseUrl, digestUrl } = preview;
      $('updateZipInfo').textContent = `${name}\nv${currentVersion} → v${version} · ${(size / 1048576).toFixed(2)} MiB · ${fileCount} 个文件\n本地摘要 ${digestHint} · 预览有效期 10 分钟`;
      $('updateReleaseLink').href = releaseUrl;
      $('updateDigestLink').href = digestUrl;
      $('updatePreview').hidden = false;
      feedback('updateLocalResult', '');
    } catch (err) { feedback('updateLocalResult', err.message, 'error'); }
    finally { pending(false); }
    if (preview && dialog.open) digest.focus();
  };
  digest.oninput = () => { confirm.checked = false; ready(); };
  confirm.onchange = ready;
  install.onclick = async () => {
    if (install.disabled) return;
    if (!canUpdate()) return dialog.close();
    if (!window.confirm('安装本地 ZIP 更新到 v' + preview.version +
      '？\n\n请先保存其他窗口的修改，并关闭其他工作台及 MCP 进程。安装前会备份程序，完成后请重启工作台。')) return;
    pending(true);
    try {
      await post('install-local', { token: preview.token, sha256: digest.value, confirmed: confirm.checked });
      dialog.close();
    } catch (err) {
      if (err.httpStatus) {
        feedback('updateLocalResult', err.message, 'error');
        confirm.checked = false;
        pending(false);
        return;
      }
      dialog.close();
      showToast('安装响应中断，正在核对进度，请勿重复安装。', 'err');
    }
    preview = null;
    zip.value = '';
    $('updatePreview').hidden = true;
    feedback('updateLocalResult', '');
    pending(false);
    await requestUpdate();
  };
}
