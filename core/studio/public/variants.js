import { normalizeVariants, parseVariantPaste, variantMarkup, variantCss } from './variants.mjs';

export function editVariants({root,data,scope,save}) {
  const $ = selector => root.querySelector(selector);
  const existing = data.spec.variants;
  const draft = existing ? normalizeVariants(existing) : {version:1, scope, columns:[''], rows:[
    [String(data.spec.meta?.model || ''),''],['',''],
  ]};
  let busy = false, dirty = false;
  root.innerHTML = `<style>${variantCss}</style>
    <header><div><h2>同款多规格</h2><small></small></div><button type="button" data-do="close" class="link-btn">关闭</button></header>
    <div class="vt-body"><div class="vt-fields">
      <label>展示范围 <select id="variantScope" class="input">
        <option value="both">详情彩页和电商详情</option><option value="shop">仅电商详情</option>
        <option value="flyer">仅详情彩页</option><option value="off">停用，保留表格</option>
      </select></label>
      <p>一行一种可选规格，共用当前产品图。请确认外观相同，首屏只写共性，原参数表仍会保留。多台设备一起销售请用「多产品搭配」。</p>
      <details><summary>从 Excel 粘贴多行</summary>
        <p>复制表头和数据。首列为「型号」或「规格」，只粘贴可公开的列。</p>
        <textarea class="input" rows="4" maxlength="24000" aria-label="Excel 规格表" placeholder="型号　低音单元　箱体尺寸"></textarea>
        <button type="button" class="btn btn--sm" data-do="paste">填入下方表格</button>
      </details>
      <div class="vt-scroll"></div>
      <div class="vt-actions"><button type="button" class="btn btn--sm" data-do="row">＋ 添加规格</button>
        <button type="button" class="btn btn--sm" data-do="column">＋ 添加对比项</button></div>
      <p>支持 2–24 种规格、1–6 个对比项。功率值请在同一格注明 RMS 或峰值及负载阻抗。缺项留空。</p></div>
      <aside aria-label="规格表预览"></aside></div>
    <footer><div role="status"></div><button type="button" data-do="save" class="btn btn--primary">${data.isDemo?'演示产品只读':'保存规格表'}</button></footer>`;
  $('header small').textContent = data.spec.meta?.title || data.spec.meta?.model || '';
  $('#variantScope').value = draft.scope;
  const notice = $('footer div');
  const confirmDiscard = () => !dirty || data.isDemo || window.confirm('放弃尚未保存的规格修改？');
  function close() { if (!busy && confirmDiscard()) root.close(); }
  root.oncancel = e => { e.preventDefault(); close(); };
  root.onclose = () => { root.replaceChildren(); root.oninput = root.onclick = root.oncancel = null; dirty = false; };
  function update() {
    const pending = $('textarea').value.trim();
    try {
      const table = normalizeVariants(draft);
      $('aside').innerHTML = variantMarkup(table);
      notice.textContent = pending ? '粘贴的内容还未填入表格。' : table.scope==='off' ? '停用后，原产品图片、参数和此表仍保留。' :
        (table.rows.some(row=>row.includes('')) ? '有空白值，成品中显示为「—」。' : '保存后请核对产品图和首屏文案。');
      $('[data-do=save]').disabled = data.isDemo || !!pending;
    } catch (error) {
      notice.textContent = error.message;
      $('aside').textContent = '填好表头和两行规格后，在这里查看成品效果。';
      $('[data-do=save]').disabled = true;
    }
  }
  function draw() {
    const grid = document.createElement('table');
    const control = (cell, label, op, i, disabled) => {
      const b = document.createElement('button');
      b.type='button'; b.textContent='×'; b.ariaLabel=label; b.title=label;
      b.disabled=disabled; b.dataset.do=op; b.dataset.index=i; cell.append(b);
    };
    const field = (cell,r,c,v,hint,limit) => {
      const input = document.createElement('input');
      input.value=v; input.placeholder=hint; input.ariaLabel=hint; input.maxLength=limit;
      input.dataset.row=r; input.dataset.col=c; cell.append(input);
    };
    const header = grid.createTHead().insertRow();
    header.insertCell().textContent='型号 / 规格';
    draft.columns.forEach((v,i) => {
      const cell=header.insertCell();
      field(cell,-1,i,v,'对比项 '+(i+1),24);
      control(cell,'移除对比项 '+(i+1),'dropColumn',i,draft.columns.length===1);
    });
    const body = grid.createTBody();
    draft.rows.forEach((row,r) => {
      const line=body.insertRow();
      row.forEach((v,c)=>field(line.insertCell(),r,c,v,c?'第 '+(r+1)+' 行 · 值 '+c:'型号或规格 '+(r+1),c?96:40));
      control(line.insertCell(),'移除规格 '+(r+1),'dropRow',r,draft.rows.length===2);
    });
    $('.vt-scroll').replaceChildren(grid);
    $('[data-do=column]').disabled=draft.columns.length>=6;
    $('[data-do=row]').disabled=draft.rows.length>=24;
    update();
  }
  root.oninput = ({target:t}) => {
    dirty=true;
    if (t.id==='variantScope') draft.scope=t.value;
    if (t.dataset.row!==undefined) {
      const {row,col}=t.dataset;
      (row==='-1'?draft.columns:draft.rows[row])[col]=t.value;
    }
    update();
  };
  root.onclick = async e => {
    const b=e.target.closest('[data-do]');
    if (!b || b.disabled || busy) return;
    const i=Number(b.dataset.index);
    switch(b.dataset.do) {
      case 'close': return close();
      case 'save':
        busy=true; root.inert=true;
        try { await save(normalizeVariants(draft)); dirty=false; root.close(); }
        catch(error){notice.textContent=error.message;}
        finally {busy=false;root.inert=false;}
        return;
      case 'paste':
        try {
          const table=parseVariantPaste($('textarea').value,draft.scope);
          if ((existing || draft.rows.some(r=>r.slice(1).some(Boolean))) && !window.confirm('用粘贴的内容替换下方规格表？保存后才会写入产品。')) return;
          Object.assign(draft,table); $('textarea').value=''; $('details').open=false;
        } catch(error){notice.textContent=error.message;return;}
        break;
      case 'row': draft.rows.push(Array(draft.columns.length+1).fill('')); break;
      case 'column': draft.columns.push(''); draft.rows.forEach(r=>r.push('')); break;
      case 'dropRow': draft.rows.splice(i,1); break;
      case 'dropColumn': draft.columns.splice(i,1);draft.rows.forEach(r=>r.splice(i+1,1));break;
    }
    dirty=true;draw();
    if (b.dataset.do==='row') $('tbody tr:last-child input').focus();
    if (b.dataset.do==='column') $('thead td:last-child input').focus();
  };
  draw();
  root.showModal();
  return {isDirty:()=>root.open && !data.isDemo && (busy || dirty)};
}
