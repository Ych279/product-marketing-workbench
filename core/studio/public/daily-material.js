import { reuseNote } from './ai-reuse.js';

// Local selections are only copied into the editor when the author accepts.
// There is no queue action, merchant credential or platform submission here.
const map=(list,fn)=>list.map(fn).join('');
const supported='txt,md,csv,tsv,xlsx,xlsm,docx,pdf,png,jpg,jpeg,webp'.split(',');
const asBase64=file=>new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(reader.result.split(',')[1]);
  reader.onerror=reader.onabort=()=>reject(new Error('读取文件失败，请重新选择。'));
  reader.readAsDataURL(file);
});
export const localURL=(space,id)=>'/api/daily/local-image?'+new URLSearchParams({space,id});
// Knowledge-base references come first; deleting a local excerpt must never
// silently attribute its number to the next excerpt in an existing caption.
export function remapLocal(article,texts,picked) {
  const first=article.sourceIds.length+1;
  const rewrite=text=>text.replace(/[\[［]\s*([0-9０-９]+)\s*[\]］]/gu,(match,n)=>{
    const i=Number(n.normalize('NFKC'))-first;
    if(i<0 || i>=article.local.excerpts.length) return match;
    const index=texts.findIndex(item=>item.original===i);
    return index<0?'[待补出处]':'['+(first+index)+']';
  });
  for(const key of ['title','body','extra']) article[key]=rewrite(article[key]);
  for(const photo of picked.photos) photo.caption=rewrite(photo.caption);
}
export function localGallery(local,h) {
  if(!local?.photos.length) return '';
  return `<div class="dy-gallery">${map(local.photos,({id,caption},i)=>`<figure>
    <img src="${h(localURL(local.space,id))}" alt="配图 ${i+1}"/><figcaption>${i+1} · ${h(caption||'未填图题')}</figcaption>
  </figure>`)}</div>`;
}
export function initMaterial({$,all,h,open,close,button,note,flags,run,post,copy,notice,draft,drafts,state,showDraft,queueSave}) {
  const check=(d,space)=>{
    if(draft()!==d || d.saving || d.article.demo || space!==state()?.draftSpace) throw new Error('稿件或目录发生变化，请返回编辑区后重新打开。');
  };
  function update(d) {
    d.dirty=true;
    d.approved=false;
    d.warnings=[];
    queueSave(d);
    showDraft();
  }
  function importFiles(center) {
    const d=draft(), a=d.article, space=state()?.draftSpace;
    if (!space) return notice('请先在顶部选择默认输出目录。');
    if (a.local && a.local.space!==space) return notice('这篇稿件属于其他目录。请切回原目录，或新建后操作。');
    if (d.saving) return notice('正在保存当前稿件，请稍后重试。');
    let excerpts=(a.local?.excerpts||[]).map((item,i)=>({...item,original:i,selected:true}));
    let photos=(a.local?.photos||[]).map(item=>({...item,selected:true,location:'已选配图'}));
    const files=new Map();
    const max=12-a.sourceIds.length;
    open('导入本地资料与图片',`
      <label class="dy-drop" id="dailyDrop">
        <b>拖入文件，或点击多选</b>
        <span>文档、表格与图片可一起选，每个文件最多 10 MiB</span>
        <small>TXT、MD、DOCX、PDF、Excel、CSV、TSV、PNG、JPG、WebP</small>
        <input id="dailyFiles" type="file" multiple accept="${supported.map(v=>'.'+v).join(',')}" />
      </label>
      <div id="dailyReadWarnings"></div>
      <div id="dailySheets" class="dy-stack"></div>
      <div class="dy-line"><b id="dailySelected"></b><button class="link-btn" id="dailyPaste">添加文字摘录</button></div>
      <div id="dailySelections" class="dy-stack"></div>
      ${note('只在本机读取。文档保留选中摘录，配图保存为去除元数据的 JPEG 副本，透明处用白色填充，长边至多 3200 像素，原件不变。请核对型号和配图。')}`,
      `<div class="dy-material-ack">
        <label class="dy-check"><input id="dailyRights" type="checkbox" autocomplete="off"/>我已核对所选摘录和配图，有权将它们用于公开稿件。</label>
        <small id="dailyReadHint" role="status"></small>
      </div>`+button('DiscardFiles','取消')+button('AddFiles','仅带入稿件',false,false)+button('AddAndAI','带入并预览 AI 填写',true,false));
    const refresh=()=>{
      const texts=excerpts.filter(r=>r.selected), pics=photos.filter(r=>r.selected);
      const any=!!(texts.length+pics.length);
      const valid=texts.length<=max && pics.length<=9 && texts.every(t=>t.text.trim()) && (!any || $('Rights').checked);
      $('Selected').textContent='已选摘录 '+texts.length+' / '+max+'　配图 '+pics.length+' / 9';
      $('Rights').disabled=!any;
      $('ReadHint').textContent=!any?(a.local?'当前未勾选，确认移除后请复核引用编号。':'先选择文件或添加文字，再勾选要使用的内容。'):
        !valid && (texts.length>max || pics.length>9)?'请减少摘录或图片数量。':
        texts.some(t=>!t.text.trim())?'请补充或取消空白摘录。':
        $('Rights').checked?'AI 填写前另行确认。':'请先勾选授权。';
      $('AddFiles').textContent=!any && a.local?'移除本地资料':'仅带入稿件';
      $('AddFiles').disabled=!valid || !any && !a.local;
      $('AddAndAI').disabled=!valid || !any;
    };
    function render() {
      $('Rights').checked=false;
      $('Selections').innerHTML=`${excerpts.length?`<div class="dy-line"><input class="input" type="search" id="dailyFilterText" placeholder="按型号、内容筛选摘录"/>
        <small>只勾选要使用的行，可直接编辑</small></div>
        <div class="dy-excerpts">${map(excerpts,(item,i)=>`<div class="dy-clip" data-excerpt="${i}">
          <label class="dy-check"><input type="checkbox" ${item.selected?'checked':''}/><b>${h(item.location)}</b>${item.sensitive?'<small>含可能敏感字段，请删减</small>':''}</label>
          <textarea class="input" maxlength="4000" rows="2" aria-label="摘录 ${i+1}">${h(item.text)}</textarea>
        </div>`)}</div>`:''}
        ${photos.length?`<div class="dy-line"><b>配图和图题</b><small>第一张作为首图，小红书优先使用已选知识库封面</small></div>
          <div class="dy-gallery dy-pick">${map(photos,(item,i)=>`<figure data-photo="${i}">
          <label><img src="${h(localURL(space,item.id))}" alt="本地配图 ${i+1}"/>
            <span class="dy-check"><input type="checkbox" ${item.selected?'checked':''}/>${h(item.location)}</span></label>
          <input class="input" aria-label="图片标题 ${i+1}" placeholder="图片标题，可由 AI 填写" value="${h(item.caption)}" maxlength="100"/>
          <button class="link-btn" ${i?'':'disabled'}>${i?'移到首位':'当前首位'}</button>
          </figure>`)}</div>`:''}`;
      if ($('FilterText')) $('FilterText').oninput=()=>{
        const q=$('FilterText').value.trim().toLowerCase();
        for(const block of all('[data-excerpt]')) {
          const item=excerpts[block.dataset.excerpt];
          block.hidden=!(item.location+' '+item.text).toLowerCase().includes(q);
        }
      };
      for(const block of all('[data-excerpt],[data-photo]')) {
        const isPhoto=block.hasAttribute('data-photo');
        const item=isPhoto?photos[block.dataset.photo]:excerpts[block.dataset.excerpt];
        const tick=block.querySelector('input[type=checkbox]');
        const reset=()=>{ $('Rights').checked=false; refresh(); };
        tick.onchange=()=>{item.selected=tick.checked;reset();};
        block.querySelector('.input').oninput=e=>{
          if(isPhoto) item.caption=e.target.value;
          else item.text=e.target.value;
          tick.checked=item.selected=true;
          reset();
        };
        if(isPhoto) block.querySelector('button').onclick=()=>{
          item.selected=true;
          photos.splice(photos.indexOf(item),1);
          photos.unshift(item);
          render();
        };
      }
      refresh();
    }
    async function read(file, sheet, number) {
      const extension=file.name.split('.').pop().toLowerCase();
      if(!supported.includes(extension) || !file.size || file.size>10*1024**2) throw new Error('仅支持上述格式，单个文件 1 字节至 10 MiB。');
      const keep=[...drafts.values()].flatMap(entry=>entry.article.local?.space===space?entry.article.local.photos:[]);
      const data=await post('local-read',{space,extension,base64:await asBase64(file),sheet,
        keep:[...new Set([...keep,...photos].map(p=>p.id))]});
      return addSelection(data, '文件 '+number+' · ', file, sheet, number);
    }
    function addSelection(data,prefix,file,sheet,number) {
      const errors=[...data.warnings];
      if (excerpts.length+data.excerpts.length>600 || photos.length+data.photos.length>36) throw new Error('本次导入过多，请分批选择文件。');
      for (const item of data.excerpts) excerpts.push({...item,location:(prefix+item.location).slice(0,100),
        selected:!item.sensitive && data.excerpts.length===1 && excerpts.filter(r=>r.selected).length<max});
      for (const photo of data.photos) {
        if(photos.some(p=>p.id===photo.id)) {errors.push('已跳过重复图片。');continue;}
        photos.push({...photo,caption:'',selected:!data.sheets.length && photos.filter(p=>p.selected).length<9,
          location:prefix+photo.location});
      }
      if (!sheet && data.sheets.length>1) {
        const row=document.createElement('div');
        row.className='dy-line';
        row.innerHTML=`<label>文件 ${number} · 添加工作表 <select class="input">${map(data.sheets,name=>
          `<option ${name===data.active?'disabled':''}>${h(name)}</option>`)}</select></label><button class="btn btn--outline btn--sm">读取此表</button>`;
        const select=row.querySelector('select');
        row.querySelector('button').onclick=()=>run(async()=>{
          if(!select.value) return;
          const option=select.selectedOptions[0];
          const warnings=await read(file,select.value,number);
          option.disabled=true;
          select.selectedIndex=[...select.options].findIndex(o=>!o.disabled);
          if (select.selectedIndex<0) row.remove();
          $('ReadWarnings').innerHTML=flags(warnings);
          render();
        });
        $('Sheets').append(row);
      }
      return errors;
    }
    const append=list=>run(async()=>{
      const errors=[];
      if(files.size+list.length>18) throw new Error('每次最多读入 18 个文件。');
      for(const file of list) {
        const number=files.size+1;
        try {
          const warnings=await read(file,'',number);
          files.set(number,file.name);
          errors.push(...warnings.map(msg=>'文件 '+number+' · '+msg));
        } catch(err) {errors.push(file.name+' · '+err.message);}
      }
      $('ReadWarnings').innerHTML=note([...files].map(([n,name])=>'文件 '+n+' · '+name).join('　'))+flags(errors.slice(0,10));
      render();
    },'正在本机读取所选文件…');
    $('Files').onchange=e=>{ const list=[...e.target.files];e.target.value='';if(list.length) append(list); };
    $('Drop').ondragover=e=>e.preventDefault();
    $('Drop').ondrop=e=>{e.preventDefault();append([...e.dataTransfer.files]);};
    $('Paste').onclick=()=>{
      if(excerpts.length>=600) return notice('请减少本次导入的摘录数量。');
      excerpts.unshift({text:'',location:'手动摘录',selected:true});
      render();
      $('Selections').querySelector('textarea').focus();
    };
    $('Rights').onchange=refresh;
    $('DiscardFiles').onclick=close;
    async function apply(ai) {
      check(d,space);
      const texts=excerpts.filter(row=>row.selected);
      const pics=photos.filter(row=>row.selected);
      const picked={space,excerpts:texts.map(({location,text})=>({location,text:text.trim()})),
        photos:pics.map(({id,caption})=>({id,caption:caption.trim()}))};
      const local=picked.excerpts.length+picked.photos.length?picked:undefined;
      if(local && !$('Rights').checked) throw new Error('请确认公开使用范围。');
      await post('local-bind',{article:{...a,local},confirmed:true});
      check(d,space);
      if(a.local) remapLocal(a,texts,picked);
      if(local) a.local=local; else delete a.local;
      if(pics.length) d.channel='manual';
      update(d);
      close();
      if(ai) return chooseMode();
    }
    $('AddFiles').onclick=()=>run(()=>apply(false));
    $('AddAndAI').onclick=()=>run(()=>apply(true));
    render();
    if (center) return run(async()=>{
      const keep=[...drafts.values()].flatMap(entry=>entry.article.local?.space===space?entry.article.local.photos:[]);
      const data=await post('local-read',{space,center,keep:[...new Set(keep.map(p=>p.id))]});
      check(d,space);
      $('ReadWarnings').innerHTML=flags(addSelection(data,'资料中心 · '));
      render();
    },'正在核对所选产品资料…');
  }
  function chooseMode() {
    const d=draft(),a=d.article,local=a.local;
    if(!local) return;
    check(d,local.space);
    const text=state().aiText,vision=state().aiVision && local.photos.length;
    const hasText=local.excerpts.length || a.sourceIds.length || local.photos.some(p=>p.caption);
    const mode=vision?'vision':text && hasText?'text':'manual';
    open('选择 AI 填写方式',`
      ${note((vision?'已为配图选中视觉模型，发送前可核对缩略图。':'')+'已有内容默认保留，生成建议后可逐项选用。')}
      ${map([['text','内置文字模型','仅用已选摘录、图题与写作要求，不看图。',text && hasText],
        ['vision','内置视觉模型','另附所选本地图片的编号缩略图，可根据实际画面选择首图并配图题。',vision],
        ['manual','复制提示词给其他 AI','复制已核对的文字，粘回 JSON 答复。工作台不会代发。',hasText]],
        ([id,label,desc,enabled])=>`<label class="dy-check dy-box"><input type="radio" name="dailyMode" value="${id}" ${id===mode&&enabled?'checked':''} ${enabled?'':'disabled'}/>
        <span><b>${label}</b><br/>${desc}${enabled?'':' · '+(id==='vision'&&!local.photos.length?'需先添加本地图片':id!=='vision'&&!hasText?'请补充摘录或图题':'暂未配置')}</span></label>`)}
      ${!text&&!vision?note('也可在「内置 AI」中配置文字或视觉模型。'):''}`,
      button('ModeBack','返回稿件')+button('SeePrompt','预览发送内容',true,!!(hasText||vision)));
    $('ModeBack').onclick=close;
    $('SeePrompt').onclick=()=>run(async()=>{
      const choice=all('input[name=dailyMode]:checked')[0]?.value;
      if(!choice) throw new Error('请先选择填写方式。');
      check(d,local.space);
      const plan=await post('local-preview',{article:a,mode:choice,voice:d.voice,opinion:d.opinion});
      preview(d,plan);
    },'正在本机整理将要发送的内容…');
  }
  function preview(d,plan) {
    const manual=!plan.model;
    open(manual?'核对可复制的提示词':plan.reuse?.available?'复用建议或重新生成':'确认本次 AI 请求',`
      ${note(manual?'工作台不会连接模型。请只把核准内容交给可信的 AI，保持对话框打开，五分钟内粘回答复。':
        (plan.reuse?.available?'仅在确认重新生成时发送下方内容至 ':'本次仅发送下方内容至 ')+plan.model.host+' · '+plan.model.model+'。不含原文件、文件名、目录或平台凭据。')}
      ${plan.previewImage?`<img class="dy-sheet" alt="本次发送的配图缩略图" src="${h(plan.previewImage)}"/>`:''}
      <textarea id="dailyRequest" class="input" rows="9" aria-label="发送预览" readonly>${h(plan.prompt)}</textarea>
      ${manual?'<textarea class="input" id="dailyAnswer" rows="5" placeholder="粘贴 AI 返回的 JSON" maxlength="30000"></textarea>':''}
      ${plan.reuse?.enabled?note(reuseNote(plan.reuse)):''}
      <label class="dy-check"><input id="dailySendOnce" type="checkbox" autocomplete="off"/>${manual?'我已核对可复制的资料范围。':'仅授权这一次发送，已核对资料与图片的公开权限。'}</label>`,
      button('ChooseAgain','上一步')+(manual?button('CopyPrompt','复制提示词',false,false):'')+
      (plan.reuse?.available?button('Reuse','复用本机建议',true):'')+
      button('FillOnce',manual?'检查答复':plan.reuse?.available?'确认发送并重新生成':'确认并生成建议',!plan.reuse?.available,false));
    $('ChooseAgain').onclick=chooseMode;
    $('SendOnce').onchange=()=>{
      $('FillOnce').disabled=!$('SendOnce').checked;
      if(manual) $('CopyPrompt').disabled=!$('SendOnce').checked;
    };
    if(manual) $('CopyPrompt').onclick=()=>copy(plan.prompt);
    const fill=reuse=>run(async()=>{
      if(!reuse && !$('SendOnce').checked) return;
      check(d,d.article.local.space);
      if(!manual) $('FillOnce').disabled=$('SendOnce').disabled=true;
      const data=await post('local-fill',{token:plan.token,confirmed:true,reuse,answer:manual?$('Answer').value:undefined});
      check(d,d.article.local.space);
      suggestions(d,data);
    },'正在准备建议，原文保持不变…');
    $('FillOnce').onclick=()=>fill(false);
    if(plan.reuse?.available) $('Reuse').onclick=()=>fill(true);
  }
  function suggestions(d,data) {
    const a=d.article;
    const fields=[['title','标题'],['body','正文'],['extra','附文']];
    const pics=a.local.photos;
    const choice=(key,label,before,after)=>after?`<label class="dy-box dy-choice">
      <span class="dy-check"><input type="checkbox" data-fill="${key}" ${before?'':'checked'}/><b>${h(label)}</b>${before?'<small>已有内容，勾选后替换</small>':''}</span>
      ${before?`<small>当前　${h(before.slice(0,130))}${before.length>130?'…':''}</small>`:''}
      <span class="dy-answer">${h(after)}</span></label>`:'';
    open('选择要填入的内容',`${data.reused?note('已复用本机建议，本次没有调用模型。'):''}${flags(data.audit.issues,'error')}${flags(data.audit.warnings)}
      ${map(fields,([key,name])=>choice(key,name,a[key],data[key]))}
      ${map(pics,(photo,i)=>choice('pic'+i,'图片 '+(i+1)+' 标题',photo.caption,data.captions[i]))}
      ${pics.length>1?localGallery(a.local,h):''}
      ${data.cover>1?`<label class="dy-check"><input type="checkbox" id="dailyPickCover"/>将 AI 推荐的第 ${data.cover} 张移至首位</label>`:''}
      ${note('只修改勾选项。填入后会标记 AI 辅助创作，并按合并结果重新检查。')}`,
      button('KeepDraft','保留原稿')+button('Take','填入所选内容',true));
    $('KeepDraft').onclick=close;
    $('Take').onclick=()=>run(()=>{
      check(d,a.local.space);
      const keys=new Set(all('[data-fill]:checked').map(el=>el.dataset.fill));
      if(!keys.size && !$('PickCover')?.checked) throw new Error('请先勾选需要填入的内容。');
      for(const [key] of fields) if(keys.has(key)) a[key]=data[key];
      pics.forEach((p,i)=>{if(keys.has('pic'+i))p.caption=data.captions[i];});
      if($('PickCover')?.checked) pics.unshift(pics.splice(data.cover-1,1)[0]);
      a.aiDisclosure=true;
      close();
      update(d);
      notice('已填入所选建议。请检查图题、引文与声明，再预览定稿。','ok');
    });
  }
  $('Import').onclick=()=>importFiles();
  $('Fill').onclick=()=>run(chooseMode);
  return { chooseMode, fromCenter:importFiles };
}
