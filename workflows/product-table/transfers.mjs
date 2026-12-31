import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { no } from '../kb-manager/store.mjs';
import { fileStamp } from './table-pictures.mjs';

const MiB = 1024 ** 2;
export const maxTableBytes = 1024 * MiB;
const chunkBytes = 4 * MiB;
const workbook = name => /\.(xlsx|xlsm)$/i.test(name);

// Only the server chooses paths. Incomplete imports expire independently of
// open tables. A finished copy stays available for re-reading sheets and images.
export function tableTransfers() {
  const pending = new Map(), owned = new Set();
  function dispose(job) {
    pending.delete(job.ticket);
    clearTimeout(job.timer);
    if (job.fd != null) {
      try { fs.closeSync(job.fd); } catch {}
      job.fd = null;
    }
    // Never enumerate or recursively remove a folder, including on shutdown.
    try {
      if (fs.realpathSync.native(job.dir) !== job.dir) return;
      for (const file of job.files) {
        if (path.dirname(file.localPath) === job.dir) fs.rmSync(file.localPath,{force:true});
      }
      fs.rmdirSync(job.dir);
      owned.delete(job);
    } catch { /* a locked file is retried when the server closes */ }
    if (!owned.size) process.off('exit', clear);
  }
  function clear() {
    for (const job of owned) dispose(job);
  }
  function touch(job) {
    clearTimeout(job.timer);
    job.timer = setTimeout(() => dispose(job), 5 * 60_000).unref();
  }
  function begin(list) {
    if (!Array.isArray(list) || !list.length || list.length > 8) no('请选择 1 至 8 个表格。');
    let total = 0, small = 0;
    const files = list.map(item => {
      const name = item?.name, size = item?.size;
      if (typeof name !== 'string' || name.length > 255 || /[\\\/:\0-\x1f]/.test(name) ||
          !/\.(xlsx|xlsm|xls|csv|tsv)$/i.test(name) || !Number.isSafeInteger(size) || size <= 0) no('文件名、大小或表格格式无效。');
      total += size;
      if (!workbook(name)) small += size;
      return {name, size};
    });
    if (total > maxTableBytes || small > 24 * MiB) no('每批最多 1 GiB，旧版 XLS、CSV 和 TSV 合计限 24 MiB。');
    if (pending.size >= 2 || owned.size >= 5) no('已有大表正在导入，请稍后重试。',409);
    const tmp = fs.realpathSync.native(os.tmpdir());
    const disk = fs.statfsSync(tmp);
    if (disk.bavail * disk.bsize < total + 64 * MiB) no('系统临时目录空间不足，请先腾出本次表格大小及 64 MiB 余量。');
    const dir = fs.mkdtempSync(path.join(tmp, 'pmw-table-'));
    const ticket = randomUUID();
    files.forEach((file,i) => { file.localPath = path.join(dir,i + '.part'); });
    const job = {ticket,dir,files,index:0,offset:0};
    if (!owned.size) process.once('exit', clear);
    owned.add(job);
    pending.set(ticket,job);
    touch(job);
    return {ticket,chunkBytes};
  }
  function get(ticket) {
    const job = pending.get(ticket);
    if (!job) no('本次导入已结束或过期，请重新选择表格。',409);
    return job;
  }
  async function chunk({ticket,index,offset},req) {
    const job = get(ticket);
    const file = job.files[job.index];
    if (job.busy || !file || index !== String(job.index) || offset !== String(job.offset)) no('分块顺序有误，请重新选择表格。',409);
    const length = Math.min(chunkBytes,file.size - job.offset);
    if (Number(req.headers['content-length']) !== length) no('表格分块长度不符，请重新导入。');
    job.busy = true;
    try {
      const data = Buffer.allocUnsafe(length);
      let pos = 0;
      for await (const bytes of req) {
        if (pos + bytes.length > length) no('分块超出预定范围。');
        pos += bytes.copy(data,pos);
      }
      if (pos !== length || !pending.has(ticket)) no('读取中断，请重新选择表格。',409);
      if (!job.offset) {
        job.fd = fs.openSync(file.localPath,'wx',0o600);
        job.hash = createHash('sha256');
      }
      fs.writeFileSync(job.fd,data);
      job.hash.update(data);
      job.offset += length;
      if (job.offset === file.size) {
        fs.closeSync(job.fd);
        job.fd = null;
        file.digest = job.hash.digest('hex');
        file.stamp = fileStamp(file.localPath);
        job.index++;
        job.offset = 0;
      }
      touch(job);
      return {index:job.index,offset:job.offset};
    } catch (err) {
      dispose(job);
      if (err.status) throw err;
      no('本机读取中断，请检查磁盘空间及文件是否发生变化。');
    } finally { job.busy = false; }
  }
  function take(ticket,sheet) {
    const job = get(ticket);
    if (job.busy || job.index !== job.files.length) no('表格尚未读取完整。',409);
    if (job.choice) {
      if (!job.choice.available.includes(sheet)) no('请选择该表格中的可见工作表。');
      job.files[job.choice.index].sheet = sheet;
    }
    pending.delete(ticket);
    clearTimeout(job.timer);
    try {
      const files = job.files.map(file => workbook(file.name)
        ? {...file} : {name:file.name,bytes:fs.readFileSync(file.localPath)});
      return {kind:'file',files,release:()=>dispose(job),
        retry(file,available) {
          job.choice={index:files.indexOf(file),available};
          pending.set(ticket,job);
          touch(job);
        }};
    } catch {
      dispose(job);
      no('本机暂存表格已失效，请重新导入。');
    }
  }
  return {begin,chunk,take,clear,cancel(ticket) { if (pending.has(ticket)) dispose(get(ticket)); }};
}
