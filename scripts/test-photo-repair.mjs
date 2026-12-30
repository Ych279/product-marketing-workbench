// Synthetic photos and a fresh local workspace. No models, network or real
// product files participate in this test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { revision } from '../core/studio/review.mjs';
import { openRepair, approveRepair, listRepairs, readRepair } from '../core/mcp/photo-repair.mjs';

function picture(colour='#172a3b',width=400,height=300,format='png') {
  const canvas=createCanvas(width,height), g=canvas.getContext('2d');
  g.fillStyle=colour;
  g.fillRect(10,10,width-20,height-20);
  g.fillStyle='#fff';
  g.fillRect(30,30,35,14);
  return canvas.toBuffer('image/'+format,95);
}
const digests=({jobs})=>jobs.map(({asset,digest,sourceDigest})=>({asset,digest,sourceDigest}));
const parent=fs.realpathSync(os.tmpdir());
const root=fs.mkdtempSync(path.join(parent,'pmw-repair-'));
try {
  const original=picture(), hash=revision(original);
  const damaged=Buffer.from(original);
  damaged[damaged.length-1]^=1;
  const entries=[{asset:'I1',bytes:new Uint8Array(original)},{asset:'I20',bytes:picture('#202020',300,300,'jpeg')}];
  assert.deepEqual(listRepairs(root),[]);
  for (const bad of [[],[...entries,entries[0]],Array.from({length:7},(_,i)=>({asset:'I'+(i+1),bytes:original})),
    [{asset:'../I1',bytes:original}],[{asset:'I1',bytes:'https://example.invalid/image.png'}],
    [{asset:'I1',bytes:Buffer.alloc(16*1024*1024+1)}],[{asset:'I1',bytes:damaged}],
    [...entries,{asset:'I3',bytes:original.subarray(0,80)}]]) {
    await assert.rejects(openRepair(root,bad),/图片|原图|PNG/);
  }
  assert.deepEqual(fs.readdirSync(root),[]);
  const binding=revision('kit/output');
  const task=await openRepair(root,entries,binding);
  const {id,dir,jobs}=task;
  const output=path.join(dir,jobs[0].filename),other=path.join(dir,jobs[1].filename);
  const input=path.join(dir,jobs[0].original);
  assert.equal(path.relative(root,dir),path.join('data','ecommerce-repair-inbox',id));
  assert.deepEqual(fs.readFileSync(input),original);
  assert.equal(revision(entries[0].bytes),hash);
  assert.deepEqual(jobs.map(j=>j.asset),['I1','I20']);
  assert.deepEqual(listRepairs(root).map(({id,jobs})=>({id,jobs})),[{id,jobs}]);
  for (const bad of ['../'+id,'https://example.invalid',dir,'..',null,[id]]) {
    await assert.rejects(readRepair(root,bad),{code:'REPAIR_ID'});
  }
  await assert.rejects(readRepair('//remote/share',id),{code:'REPAIR_DIRECTORY'});
  await assert.rejects(readRepair(root,id),{code:'REPAIR_FILE_REQUIRED'});
  const claim=path.join(dir,'approval.json');
  fs.writeFileSync(claim,JSON.stringify({id,approved:true}));
  const opaque=picture('#999',320,320,'jpeg');
  fs.writeFileSync(other,opaque);
  fs.writeFileSync(output,Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
  await assert.rejects(readRepair(root,id),{code:'REPAIR_INVALID'});
  fs.writeFileSync(output,original.subarray(0,original.length-10));
  await assert.rejects(readRepair(root,id),{code:'REPAIR_INVALID'});
  fs.writeFileSync(output,picture('#090909',421,300));
  await assert.rejects(readRepair(root,id),{code:'REPAIR_ASPECT'});
  fs.writeFileSync(output,picture('#111',8300,100));
  await assert.rejects(readRepair(root,id),{code:'REPAIR_INVALID'});
  fs.writeFileSync(output,Buffer.alloc(16*1024*1024+1));
  await assert.rejects(readRepair(root,id),{code:'REPAIR_FILE_REQUIRED'});
  fs.unlinkSync(output);
  fs.linkSync(input,output);
  await assert.rejects(readRepair(root,id),{code:'REPAIR_FILE_REQUIRED'});
  fs.unlinkSync(output);
  const repaired=picture('#202937',420,300);
  const extra=Buffer.from('not part of the decoded image');
  fs.writeFileSync(output,Buffer.concat([repaired,extra]));
  const preview=await readRepair(root,id);
  assert.equal(preview.approved,false);
  assert.deepEqual(preview.jobs.map(j=>j.ext),['png','jpg']);
  assert.equal(preview.jobs[0].bytes.includes(extra),false);
  assert.equal(preview.jobs[0].sourceDigest,hash);
  assert.deepEqual(preview.jobs[0].originalBytes,original);
  for (const job of preview.jobs) {
    assert.equal(revision(job.bytes),job.digest);
    const image=await loadImage(job.bytes);
    assert.deepEqual([image.width,image.height],[job.width,job.height]);
  }
  const expected=digests(preview);
  for (const bad of [null,[],expected.slice(0,1),expected.toReversed(),[expected[0],{...expected[1],sourceDigest:'x'}]]) {
    await assert.rejects(approveRepair(root,id,bad),{code:'REPAIR_STALE'});
  }
  assert.deepEqual(await approveRepair(root,id,expected),{id,approved:true});
  assert.equal((await readRepair(root,id)).approved,true);
  assert.equal((await readRepair(root,id,binding)).approved,true);
  await assert.rejects(readRepair(root,id,revision('different kit/output')),{code:'REPAIR_SOURCE_CHANGED'});
  const independent=await openRepair(root,entries);
  for (const job of jobs) fs.copyFileSync(path.join(dir,job.filename),path.join(independent.dir,job.filename));
  assert.equal((await readRepair(root,independent.id)).approved,false);
  fs.writeFileSync(output,repaired); // same decoded pixels, changed incoming bytes
  assert.equal((await readRepair(root,id)).approved,false);
  fs.writeFileSync(output,picture('#222',380,300));
  await assert.rejects(approveRepair(root,id,expected),{code:'REPAIR_STALE'});
  const updated=await readRepair(root,id);
  assert.equal(updated.approved,false);
  await approveRepair(root,id,digests(updated));
  assert.equal((await readRepair(root,id)).approved,true);
  fs.writeFileSync(other,picture('#345',200,200,'webp'));
  assert.equal((await readRepair(root,id)).approved,false);
  const beforeReplacement=await readRepair(root,id);
  await approveRepair(root,id,digests(beforeReplacement));
  fs.writeFileSync(input,picture('#456'));
  await assert.rejects(readRepair(root,id),{code:'REPAIR_SOURCE_CHANGED'});
  await assert.rejects(approveRepair(root,id,digests(beforeReplacement)),{code:'REPAIR_SOURCE_CHANGED'});
  assert.equal(revision(entries[0].bytes),hash);
  // A linked parent must never redirect writes or reads outside a job.
  const another=path.join(root,'linked');
  fs.mkdirSync(another);
  const alias=path.join(another,'data');
  fs.symlinkSync(path.join(root,'data'),alias,process.platform==='win32'?'junction':'dir');
  try {
    await assert.rejects(openRepair(another,entries));
    await assert.rejects(readRepair(another,id));
    assert.throws(()=>listRepairs(another));
  } finally { fs.unlinkSync(alias); }
  console.log('✓ 修复副本隔离、原件保护、链接与尺寸检查、图片转码、逐批确认和变更失效通过。');
} finally {
  if (path.dirname(root)===parent && path.basename(root).startsWith('pmw-repair-') &&
      fs.realpathSync(root)===root) fs.rmSync(root,{recursive:true,force:true});
}
