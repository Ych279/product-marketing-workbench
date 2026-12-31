// A repair is a separate, local candidate. Nothing is approved on load,
// on inspection, or by saving an MCP brief. Confirm only the viewed bytes.
const baseName = value => String(value || '').split(/[\\/]/).at(-1);
function localImage(value) {
  if (typeof value==='string' && /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(value)) return value;
  if (typeof value==='string' && value) {
    const url=new URL(value,location.href);
    if (url.origin===location.origin && /^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
  }
  throw new Error('无法读取本机图片。请重新生成修复副本。');
}

export function initKitRepair({api,getMcpOutputId,showToast}) {
  const button=document.createElement('button');
  button.id='kitReviewRepairs';
  button.type='button';
  button.className='btn btn--outline';
  button.textContent='审核 AI 修复副本';
  button.setAttribute('aria-haspopup','dialog');
  button.setAttribute('aria-controls','kitRepairDialog');
  document.getElementById('kitBrief').append(button);

  const dialog=document.createElement('dialog');
  dialog.id='kitRepairDialog';
  dialog.setAttribute('aria-labelledby','krTitle');
  dialog.innerHTML=`
    <header><h2 id="krTitle">审核 AI 修复副本</h2>
      <button type="button" class="btn btn--outline" id="krClose">关闭</button></header>
    <div class="kr-picker">
      <label for="krTask">修复任务</label>
      <select id="krTask" class="input"></select>
      <button type="button" class="btn btn--outline" id="krRefresh">刷新</button>
    </div>
    <p id="krStatus" role="status"></p>
    <div id="krReview" hidden>
      <div class="kr-toolbar">
        <label for="krAsset">对比图片</label>
        <select id="krAsset" class="input"></select>
        <div class="kr-pager">
          <button type="button" class="btn btn--outline" id="krPrevious">上一张</button>
          <button type="button" class="btn btn--outline" id="krNext">下一张</button>
          <select id="krZoom" class="input" aria-label="同步缩放">
            <option value="1">适应窗口</option><option value="2">放大 2 倍</option><option value="4">放大 4 倍</option>
          </select>
        </div>
      </div>
      <div class="kr-pair">
        <figure><figcaption>原产品图</figcaption><div class="kr-image" tabindex="0" aria-label="原图查看区"></div></figure>
        <figure><figcaption>AI 修复副本</figcaption><div class="kr-image" tabindex="0" aria-label="修复图查看区"></div></figure>
      </div>
      <p>逐张核对铭牌、接口、数量、颜色和外形。放大后可滚动查看两张图的同一位置。</p>
      <footer>
        <label><input id="krConsent" type="checkbox" disabled>我已逐张核对，允许本次任务使用这些副本。原图不变。</label>
        <button id="krApprove" type="button" class="btn btn--primary" disabled>确认使用修复副本</button>
      </footer>
    </div>`;
  document.body.append(dialog);
  const $=id=>dialog.querySelector('#'+id);
  const task=$('krTask'), asset=$('krAsset'), consent=$('krConsent'), approve=$('krApprove');
  const panes=[...dialog.querySelectorAll('.kr-image')];
  let request=0, outputId, tasks=[], review, saving=false, flyer=false;
  const post=(action,params={})=>api('/api/pdp/photo-repairs',{
    method:'POST',body:JSON.stringify({outputId,action,...(flyer?{workflowId:'pdp-generator'}:{}),...params}),
  });
  function message(text,error=false) {
    $('krStatus').textContent=text;
    $('krStatus').classList.toggle('kr-error',error);
  }

  function reset() {
    request++;
    review=null;
    $('krReview').hidden=true;
    consent.checked=false;
    consent.disabled=approve.disabled=true;
    asset.replaceChildren();
    panes.forEach(p=>p.replaceChildren());
    return request;
  }
  const active=id=>dialog.open && id===request;
  async function list() {
    const id=reset();
    task.disabled=true;
    task.replaceChildren(new Option('选择修复任务',''));
    tasks=[];
    message('正在读取本机任务…');
    try {
      const {repairs}=await post('list');
      if (!active(id)) return;
      tasks=repairs;
      for (const entry of tasks) {
        const date=new Date(entry.createdAt).toLocaleString('zh-CN',{hour12:false});
        const first=entry.jobs[0];
        task.add(new Option(date+' · '+baseName(first.original || first.asset)+' · '+entry.jobs.length+' 张 · '+entry.id.slice(0,8),entry.id));
      }
      task.disabled=!tasks.length;
      message(tasks.length?'选择任务，在本机对比原图与修复副本。':'暂无修复任务。外部 AI 提交候选副本后，请刷新查看。');
    } catch (err) {
      if (active(id)) message(err.message,true);
    }
  }
  task.onchange=async()=>{
    const id=reset(), entry=tasks.find(t=>t.id===task.value);
    if (!entry) return message('请选择要审核的修复任务。');
    message('正在核对原图与候选副本…');
    try {
      const {jobs,approved}=await post('preview',{id:entry.id});
      if (!active(id)) return;
      const labels=new Map(entry.jobs.map(j=>[j.asset,baseName(j.original || j.filename || j.asset)]));
      if (!jobs.length || jobs.length!==entry.jobs.length || new Set(jobs.map(j=>j.asset)).size!==jobs.length ||
          jobs.some(j=>!labels.has(j.asset) || !j.sourceDigest || !j.digest)) {
        throw new Error('任务图片已变化，请刷新后重新核对。');
      }
      review={jobs,id:entry.id,approved,seen:new Set()};
      jobs.forEach((job,i)=>asset.add(new Option((i+1)+' / '+jobs.length+' · '+labels.get(job.asset),String(i))));
      $('krReview').hidden=false;
      compare();
    } catch (err) {
      if (active(id)) message(err.message,true);
    }
  };
  function zoom() {
    for (const pane of panes) {
      pane.style.setProperty('--kr-size',Number($('krZoom').value)*100+'%');
      pane.scrollLeft=(pane.scrollWidth-pane.clientWidth)/2;
      pane.scrollTop=(pane.scrollHeight-pane.clientHeight)/2;
    }
  }
  panes.forEach((pane,i)=>pane.onscroll=()=>{
    const other=panes[1-i];
    if (Math.abs(other.scrollTop-pane.scrollTop)>1) other.scrollTop=pane.scrollTop;
    if (Math.abs(other.scrollLeft-pane.scrollLeft)>1) other.scrollLeft=pane.scrollLeft;
  });
  async function compare() {
    const id=++request, {jobs,seen,approved}=review;
    const i=asset.selectedIndex, job=jobs[i];
    consent.checked=false;
    consent.disabled=approve.disabled=true;
    $('krPrevious').disabled=i===0;
    $('krNext').disabled=i===jobs.length-1;
    $('krZoom').value='1';
    panes.forEach(p=>p.replaceChildren());
    message('正在载入两张图片…');
    try {
      const images=[job.originalUrl,job.repairedUrl].map((url,index)=>{
        const img=new Image();
        img.alt=index?'AI 修复副本':'原产品图';
        img.src=localImage(url);
        return img;
      });
      await Promise.all(images.map(img=>img.decode()));
      if (!active(id)) return;
      panes.forEach((pane,k)=>pane.replaceChildren(images[k]));
      zoom();
      // Opening a task or decoding a hidden pair is not a review. Wait for
      // the selected pair to be presented before enabling acknowledgement.
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      if (!active(id)) return;
      if (!seen.has(job.asset)) asset.options[i].text+=' · 已查看';
      seen.add(job.asset);
      consent.disabled=approved || seen.size!==jobs.length;
      message(approved?'本任务的修复副本已确认。':'已查看 '+seen.size+' / '+jobs.length+' 张。'+
        (consent.disabled?'请查看其余图片。':'全部核对无误后再确认。'));
    } catch {
      if (active(id)) message('图片无法载入，请检查修复副本并刷新任务。',true);
    }
  }
  function step(delta) {
    asset.selectedIndex+=delta;
    compare();
  }
  $('krPrevious').onclick=()=>step(-1);
  $('krNext').onclick=()=>step(1);
  $('krZoom').onchange=zoom;
  asset.onchange=compare;
  consent.onchange=()=>{ approve.disabled=consent.disabled || !consent.checked; };
  approve.onclick=async()=>{
    if (!dialog.open || saving || !review || review.approved || review.seen.size!==review.jobs.length ||
        consent.disabled || !consent.checked) return;
    const {id,jobs}=review;
    const digests=jobs.map(({asset,digest,sourceDigest})=>({asset,digest,sourceDigest}));
    const version=request;
    saving=true;
    dialog.inert=true;
    message('正在核对本次确认的图片…');
    try {
      const result=await post('approve',{id,digests});
      if (!active(version)) return;
      if (!result.approved) throw new Error('未确认使用副本，请刷新后重试。');
      review.approved=true;
      consent.checked=false;
      consent.disabled=approve.disabled=true;
      message('已确认使用修复副本。请回到外部 AI 继续设计。');
    } catch (err) {
      if (active(version)) {
        reset();
        task.value='';
        message(err.message+' 请刷新任务并重新核对。',true);
      }
    } finally {
      saving=false;
      dialog.inert=false;
    }
  };
  async function openReview(trigger,isFlyer) {
    if (dialog.open || saving) return;
    trigger.disabled=true;
    try {
      outputId=await getMcpOutputId();
      if (!outputId) return;
      flyer=isFlyer;
      $('krTitle').textContent=flyer?'审核彩页 AI 修复副本':'审核 AI 修复副本';
      dialog.showModal();
      await list();
    } catch (err) {
      showToast(err.message,'err');
    } finally {
      trigger.disabled=false;
    }
  }
  button.onclick=()=>openReview(button,false);
  const flyerButton=document.getElementById('flyerReviewRepairs');
  if (flyerButton) flyerButton.onclick=()=>openReview(flyerButton,true);
  $('krRefresh').onclick=list;
  $('krClose').onclick=()=>dialog.close();
  dialog.oncancel=e=>{ if (saving) e.preventDefault(); };
  dialog.onclose=()=>{
    reset();
    tasks=[];
    task.replaceChildren();
    outputId=undefined;
  };
}
