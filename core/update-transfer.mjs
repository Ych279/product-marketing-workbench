// A desktop update can take longer than five minutes on a healthy connection.
// Use an inactivity watchdog per response. Never trust progress as integrity:
// the caller verifies the complete file against the pinned GitHub digest.
import { setTimeout as delay } from 'node:timers/promises';
import { networkError } from './update-network.mjs';

const MiB=1024*1024;
const pending=new WeakMap();
const retryable=message=>Object.assign(new Error(message),{retryable:true});
const fallback=()=>Object.assign(new Error('当前连接不支持分段下载。'),{single:true});

function fresh(size,ranged) {
  const parts=[];
  for(let start=0;start<size;) {
    const end=ranged?Math.min(start+(start?4:1)*MiB,size):size;
    parts.push({start,pos:start,end});
    start=end;
  }
  return {bytes:Buffer.alloc(size),parts};
}

// Deliberately scoped to one running updater. Keep at most one bounded buffer,
// for 15 minutes after a transient failure, without caching signed URLs on disk.
export async function transferPackage({url,size,sha256},open,{resume,progress,connection}) {
  const saved=resume && pending.get(resume);
  if(saved) {
    clearTimeout(saved.timer);
    pending.delete(resume);
  }
  const key=url+'|'+size+'|'+sha256;
  const ranged=size>=8*MiB;
  let state=saved?.key===key?saved.state:fresh(size,ranged);
  let last=0;
  function report(note='',force=false) {
    if(!progress || !force && Date.now()-last<250) return;
    last=Date.now();
    const done=state.parts.reduce((n,p)=>n+p.pos-p.start,0);
    const percent=Math.min(99,Math.floor(100*done/size));
    progress(`${note||'正在下载更新包'} · ${percent}%（${(done/MiB).toFixed(1)} / ${(size/MiB).toFixed(1)} MiB）`,percent);
  }
  async function run(split) {
    const stop=new AbortController();
    let endpoint=url;
    const work=state.parts.filter(p=>p.pos<p.end);
    async function receive(p) {
      const watchdog=new AbortController();
      const signal=AbortSignal.any([watchdog.signal,stop.signal]);
      const timer=setTimeout(()=>watchdog.abort(),45000);
      timer.unref();
      const viaProxy=connection && connection.proxy!=='direct';
      const start=p.pos;
      const range=split?'bytes='+start+'-'+(p.end-1):undefined;
      const request=endpoint;
      try {
        const {response,finalUrl}=await open(request,signal,range);
        const {body,status,headers}=response;
        async function reject(error) {
          await body?.cancel().catch(()=>{});
          throw error;
        }
        if(split && [400,405,416,501].includes(status)) return await reject(fallback());
        if(request!==url && [401,403,404,618].includes(status)) {
          endpoint=url;
          return await reject(retryable('下载链接已过期，请重新检查更新。'));
        }
        if(status===200 && split) {
          // Some proxies strip Range. Consume a full first response once.
          if(start!==0) return await reject(fallback());
          state.parts=[p];
          p.end=size;
          split=false;
        } else if(status===206 && split) {
          if(headers.get('content-range')!=='bytes '+start+'-'+(p.end-1)+'/'+size ||
              !['identity',null].includes(headers.get('content-encoding')?.toLowerCase()??null)) {
            return await reject(new Error('下载分段与请求的范围不一致，已取消更新。'));
          }
          endpoint=finalUrl;
        } else if(status!==200) return await reject(new Error('更新包响应异常，已取消更新。'));
        if(!body) throw retryable('下载的更新包不完整，请重试。');
        const length=Number(headers.get('content-length'));
        const tooLarge=new Error('GitHub 返回的数据超出大小限制，已取消更新。');
        if(length>p.end-start) return await reject(tooLarge);
        if(split && headers.has('content-length') && length!==p.end-start) {
          return await reject(retryable('下载的分段不完整，请重试。'));
        }
        try {
          for await (const chunk of body) {
            if(signal.aborted) throw signal.reason;
            if(p.pos+chunk.length>p.end) throw tooLarge;
            if(!chunk.length) continue;
            state.bytes.set(chunk,p.pos);
            p.pos+=chunk.length;
            timer.refresh();
            report();
          }
        } catch(error) {
          if(error===tooLarge) throw error;
          throw networkError(error,signal,viaProxy);
        }
        if(signal.aborted || p.pos!==p.end) throw retryable('下载的更新包不完整，请重试。');
      } finally { clearTimeout(timer); }
    }
    async function part(p) {
      for(let attempt=0;;attempt++) {
        try { await receive(p);return; }
        catch(error) {
          if(!split || p.pos===p.end) p.pos=p.start;
          if(stop.signal.aborted || !error.retryable || attempt>=2) throw error;
          endpoint=url;
          report('连接中断，正在重试（'+(attempt+1)+'/2）',true);
          await delay(450*(2**attempt),null,{signal:stop.signal});
        }
      }
    }
    // Validate range support before creating concurrent requests.
    if(work.length) await part(work.shift());
    if(!split) return;
    async function worker() {
      while(work.length && !stop.signal.aborted) await part(work.shift());
    }
    const lanes=Array.from({length:Math.min(work.length,3)},worker);
    try { await Promise.all(lanes); }
    catch(error) {
      stop.abort();
      const results=await Promise.allSettled(lanes);
      // Never downgrade an integrity failure into an ordinary retry.
      const fatal=results.find(r=>r.status==='rejected' && !r.reason.retryable && !r.reason.single && r.reason.name!=='AbortError');
      throw fatal?.reason||error;
    }
  }
  report(saved?.key===key?'正在继续下载':'',true);
  try {
    try { await run(ranged); }
    catch(error) {
      if(!ranged || !error.single) throw error;
      state=fresh(size,false);
      report('当前连接已切换为普通下载',true);
      await run(false);
    }
  } catch(error) {
    if(error.retryable && resume && state.parts.length>1 && state.parts.some(p=>p.pos>p.start)) {
      const timer=setTimeout(()=>pending.delete(resume),15*60000);
      timer.unref();
      pending.set(resume,{key,state,timer});
      error.message+=' 请保持工作台打开，15 分钟内重新检查并确认同一更新可继续下载。';
    }
    throw error;
  }
  progress?.('下载完成，正在核对 SHA-256…',100);
  return state.bytes;
}
