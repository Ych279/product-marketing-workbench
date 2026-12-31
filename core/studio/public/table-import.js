const MiB = 1024 ** 2;

// The file picker and drop target hand us File objects. Slice them in order
// and keep at most one chunk in flight, without converting them to data URLs.
export async function importLargeTable({root,files,api,post,replace}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'ts-dialog ts-transfer';
  dialog.setAttribute('aria-label','读取本机大表');
  dialog.innerHTML = '<h3>正在本机读取表格</h3><p></p><progress aria-label="导入进度"></progress>' +
    '<div class="ts-line"><span class="ts-note"></span><button class="btn btn--outline btn--sm">取消导入</button></div>' +
    '<small>原表保持不变。工作台会暂存本次副本，更换表格或退出工作台时清理。</small>';
  const cancel = dialog.querySelector('button'), progress = dialog.querySelector('progress');
  const title = dialog.querySelector('p'), size = dialog.querySelector('span');
  const total = files.reduce((n,f)=>n+f.size,0);
  let ticket, sent = 0;
  function update() {
    progress.value = sent / total;
    size.textContent = Math.floor(sent/total*100)+'%　'+(sent/MiB).toFixed(1)+' / '+(total/MiB).toFixed(1)+' MiB';
  }
  const controller = new AbortController();
  cancel.onclick = () => { cancel.disabled=true; controller.abort(); };
  dialog.oncancel = event => { event.preventDefault(); if (!cancel.disabled) cancel.click(); };
  root.append(dialog);
  // showModal already blocks the underlying page. Keeping the parent inert
  // would also block the cancel button and the sheet selector in some clients.
  const wasInert = root.inert;
  root.inert = false;
  dialog.showModal();
  update();
  try {
    const receipt = await post('begin',{files:files.map(f=>({name:f.name,size:f.size}))});
    ticket = receipt.ticket;
    const step = receipt.chunkBytes;
    if (!ticket || step!==4*MiB) throw new Error('导入版本不匹配，请重启工作台。');
    for (const [index,file] of files.entries()) {
      title.textContent = (index+1)+' / '+files.length+'　'+file.name;
      for (let offset=0; offset<file.size; offset+=step) {
        const body = file.slice(offset,offset+step);
        const query = new URLSearchParams({ticket,index,offset});
        const ack = await api('/api/table/chunk?'+query,{method:'POST',body,signal:controller.signal,
          headers:{'Content-Type':'application/octet-stream'}});
        const last = offset+body.size === file.size;
        if (ack.index !== index+Number(last) || ack.offset !== (last?0:offset+body.size)) {
          throw new Error('分块读取未完成，请重新选择表格。');
        }
        sent += body.size;
        update();
      }
    }
    let sheet;
    for (;;) {
      cancel.disabled = true;
      cancel.hidden = true;
      title.textContent = '正在核对工作表和图片位置…';
      progress.removeAttribute('value');
      const result = await post('finish',{ticket,replace,sheet});
      if (!result.chooseSheet) return result;
      // A cover page, oversized summary or empty first tab should not force
      // the user to transfer a large workbook a second time.
      const choice = result.chooseSheet;
      dialog.querySelector('h3').textContent = '改选工作表';
      title.textContent = choice.name+' · '+choice.message;
      progress.hidden = true;
      size.textContent = '请在 5 分钟内选择其他工作表，无需重新导入。';
      const select = document.createElement('select');
      select.className = 'input';
      select.setAttribute('aria-label','可见工作表');
      for (const name of choice.sheets) select.add(new Option(name,name));
      select.selectedIndex = choice.sheets.findIndex(name=>name!==(sheet || choice.sheets[0]));
      const retry = document.createElement('button');
      retry.className = 'btn btn--primary';
      retry.textContent = '读取所选工作表';
      cancel.hidden = cancel.disabled = false;
      title.after(select,retry);
      select.focus();
      sheet = await new Promise((resolve,reject)=>{
        retry.onclick = () => resolve(select.value);
        cancel.onclick = () => { controller.abort(); reject(new Error()); };
      });
      select.remove();
      retry.remove();
    }
  } catch (err) {
    if (ticket) await post('cancel',{ticket}).catch(()=>{});
    if (controller.signal.aborted) throw new Error('已取消本次导入，原有选表保持不变。');
    if (err instanceof TypeError) throw new Error('文件读取中断，请检查文件是否变化或工作台连接是否正常，再重新导入。');
    throw err;
  } finally {
    root.inert = wasInert;
    dialog.close();
    dialog.remove();
  }
}
