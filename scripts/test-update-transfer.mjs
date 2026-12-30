import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fetchDesktop, getLatestRelease, probeDownload } from '../core/update-source.mjs';

const version='3.8.0';
const name='product-marketing-workbench-'+version+'-desktop-win-x64.zip';
const url='https://github.com/Ych279/product-marketing-workbench/releases/download/v'+version+'/'+name;
const cdn='https://release-assets.githubusercontent.com/package?sig=private';
const MiB=1024**2;
const bytes=Buffer.alloc(14*MiB+123);
for(let i=0;i<bytes.length;i+=1023) bytes[i]=i%251;
const digest=data=>'sha256:'+createHash('sha256').update(data).digest('hex');
const asset={name,state:'uploaded',size:bytes.length,digest:digest(bytes),browser_download_url:url};
const meta=(extra={})=>Response.json({tag_name:'v'+version,draft:false,prerelease:false,assets:[{...asset,...extra}]});
const redirect=()=>new Response(null,{status:302,headers:{location:cdn}});
const piece=(start,end,body=bytes.subarray(start,end+1),range=`bytes ${start}-${end}/${bytes.length}`)=>
  new Response(body,{status:206,headers:{'content-range':range}});
function mock(download,extra) {
  return async (address,init)=>{
    assert.equal(init.credentials,'omit');
    assert.equal(init.redirect,'manual');
    if(address.startsWith('https://api.github.com/')) return meta(extra);
    if(address===url) return redirect();
    assert.equal(address,cdn);
    const range=init.headers.Range;
    const pair=range?/^bytes=(\d+)-(\d+)$/.exec(range).slice(1).map(Number):[];
    return download(...pair);
  };
}
test('实际诊断探测桌面包的下载地址，仍禁止外站',async()=>{
  let hit=0;
  const options={desktop:true,diagnose:true,fetchImpl:mock((start,end)=>{
    hit++;
    assert.deepEqual([start,end],[0,0]);
    return piece(0,0);
  })};
  const latest=await getLatestRelease(options);
  assert.equal(latest.url,url);
  await probeDownload(latest,options);
  assert.equal(hit,1);
  await assert.rejects(probeDownload({...latest,url:cdn},options),/来源/);
});
test('并行最多三段，乱序完成，断线只重取当前分段缺失部分，报告字节进度',async()=>{
  let active=0,peak=0;
  const starts=[],progress=[];
  const fetchImpl=mock(async(start,end)=>{
    starts.push(start);
    peak=Math.max(peak,++active);
    await delay(start===MiB?20:3);
    active--;
    if(start===MiB) return piece(start,end,bytes.subarray(start,start+5678));
    return piece(start,end);
  });
  const result=await fetchDesktop(version,{fetchImpl,progress:(message,p)=>progress.push([message,p])});
  assert.ok(result.equals(bytes));
  assert.equal(peak,3);
  assert.deepEqual(starts.sort((a,b)=>a-b),[0,MiB,MiB+5678,5*MiB,9*MiB,13*MiB]);
  assert.equal(progress.at(-1)[1],100);
  assert.ok(progress.some(([message])=>message.includes('重试')));
  assert.doesNotMatch(JSON.stringify(progress),/private|https:/);
});
test('短暂失败后可在同一更新器内续传，成功释放缓存，摘要改变不能复用',async()=>{
  const resume={};
  async function interrupted(){
    let retries=0;
    await assert.rejects(fetchDesktop(version,{resume,fetchImpl:mock((start,end)=>{
      if(start===MiB) {retries++;return new Response('',{status:503});}
      return piece(start,end);
    })}),/继续下载/);
    assert.equal(retries,3);
  }
  const requests=[];
  const source=(start,end)=>{requests.push(start);return piece(start,end);};
  await interrupted();
  assert.ok((await fetchDesktop(version,{resume,fetchImpl:mock(source)})).equals(bytes));
  assert.deepEqual(requests,[MiB]);
  requests.length=0;
  assert.ok((await fetchDesktop(version,{resume,fetchImpl:mock(source)})).equals(bytes));
  assert.equal(requests[0],0);
  requests.length=0;
  await interrupted();
  await assert.rejects(fetchDesktop(version,{resume,fetchImpl:mock(source,{digest:digest(Buffer.from('new'))})}),/SHA-256/);
  assert.equal(requests[0],0);
});
test('忽略 Range 时只消费一份完整响应，明确不支持分段时用普通下载',async()=>{
  for(const type of [200,416]){
    let n=0;
    const fetchImpl=mock(start=>{
      n++;
      if(type===416 && start!==undefined) return new Response(null,{status:416});
      return new Response(bytes);
    });
    assert.ok((await fetchDesktop(version,{fetchImpl})).equals(bytes));
    assert.equal(n,type===200?1:2);
  }
});
test('拒绝错位、越界、校验不匹配和不可信的来源，校验失败清空缓存',async()=>{
  const resume={};
  for(const [handler,pattern] of [
    [(a,b)=>piece(a,b,bytes.subarray(a,b+1),'bytes 1-100/'+bytes.length),/范围/],
    [(a,b)=>piece(a,b,bytes.subarray(a,b+2)),/超出/],
    [(a,b)=>piece(a,b,Buffer.alloc(b-a+1)),/SHA-256/],
    [()=>new Response(null,{status:302,headers:{location:'https://example.invalid/fake'}}),/非官方/],
  ]) {
    let first;
    await assert.rejects(fetchDesktop(version,{resume,fetchImpl:mock((a,b)=>{first??=a;return handler(a,b);})}),pattern);
    assert.equal(first,0);
  }
});
