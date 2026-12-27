import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { loadWorkflowDefinition } from '../../core/registry.mjs';
import { field, no, paths, stale, withLibrary } from './store.mjs';
import { supportedExtensions } from './extract.mjs';
import { enabledSteps, ignoredEntry, kind, previewLocalBatch, sourceFolder } from './steps.mjs';

const MAX_FILE = 64 * 1024 * 1024;
const MAX_FILES = 100_000;
const key = name => process.platform === 'win32' ? name.toLowerCase() : name;
const inside = (base, file) => file === base || file.startsWith(base + path.sep);
const sample = (list, value) => { if (list.length < 100) list.push(value); };

function rootsFor(rootDir, dirs) {
  if (!Array.isArray(dirs) || !dirs.length || dirs.length > 20) no('请指定 1 至 20 个本机资料目录。');
  const roots = dirs.map(dir => sourceFolder(rootDir, dir)).sort((a, b) => a.length - b.length);
  // 先保留父目录，用户同时选择子目录时也只会扫描一次。
  return roots.filter((root, i) => !roots.slice(0, i).some(dir => inside(key(dir), key(root))));
}

function fileTypes(workflow) {
  if (!workflow.enabled || workflow.status !== 'active') no('知识库工作流未启用。');
  const enabled = enabledSteps(workflow);
  const steps = { pdf: 'parse-pdf', image: 'catalog-images' };
  return new Set(supportedExtensions.filter(ext => workflow.ingest?.supportedExtensions?.includes(ext) &&
    enabled.includes(steps[kind(ext)] || 'parse-office')));
}

function indexSnapshot(rootDir, roots) {
  const indexed = new Map();
  const digests = new Map();
  withLibrary(rootDir, false, db => {
    if (!db) return;
    // 不加载正文、图片或标签，跨目录仅按已有摘要查重。
    for (const row of db.prepare('SELECT sourcePath, size, modified, digest FROM docs').iterate()) {
      const filename = key(row.sourcePath);
      if (roots.some(base => inside(base, filename))) indexed.set(filename, row);
      digests.set(row.digest, row);
    }
  });
  return { indexed, digests };
}

async function fileDigest(file, size, check) {
  const hash = createHash('sha256');
  let read = 0;
  for await (const data of fs.createReadStream(file, { highWaterMark: 512 * 1024 })) {
    check();
    read += data.length;
    if (read > size) return null;
    hash.update(data);
  }
  if (read !== size) return null;
  return hash.digest('hex');
}

function failed(info, reason) {
  info.failed++;
  sample(info.failures, reason);
}

async function collect(rootDir, queue, deep, check) {
  const { info, workflow, files, kbDir } = queue;
  const types = fileTypes(workflow);
  const exclude = key(path.join(kbDir, 'index'));
  const { indexed, digests } = indexSnapshot(rootDir, info.dirs.map(key));
  const queued = new Set();
  let entries = 0;

  async function consider(file, name, ext) {
    const previous = indexed.get(key(file));
    indexed.delete(key(file));
    const stat = await fs.promises.lstat(file);
    if (!stat.isFile() || stat.nlink > 1) return;
    info.total++;
    if (info.total > MAX_FILES) no('本次超过 10 万份资料，请按子目录分组。');
    if (!stat.size || stat.size > MAX_FILE) return failed(info, file + ' 为空或超过 64 MiB。');
    const sameStamp = previous && stat.size === previous.size && stat.mtimeMs === previous.modified;
    if (sameStamp && !deep) {
      info.unchanged++;
      return;
    }
    if (path.relative(file, await fs.promises.realpath(file))) return failed(info, file + ' 路径含链接。');
    const digest = await fileDigest(file, stat.size, check);
    if (!digest) return failed(info, file + ' 读取期间文件大小变化，请重新扫描。');
    if (sameStamp && digest === previous.digest) {
      info.unchanged++;
      return;
    }
    const known = digests.get(digest);
    if (queued.has(digest) || (known && key(known.sourcePath) !== key(file) && !stale(known))) {
      info.duplicates++;
      sample(info.warnings, file + ' 与其他资料内容相同，已跳过。');
      return;
    }
    if (known && previous && known !== previous) {
      return failed(info, file + ' 与已变更的其他索引记录冲突，请先核对原件。');
    }
    queued.add(digest);
    if (previous) info.changed++;
    else info.added++;
    files.push({ name, sourcePath: file, kind: kind(ext), size: stat.size, modified: stat.mtimeMs, digest });
  }

  async function walk(dir, depth) {
    if (depth > 32) return failed(info, dir + ' 子目录过深，请单独选择该目录。');
    if (inside(exclude, key(dir))) return;
    try {
      if (path.relative(dir, await fs.promises.realpath(dir))) return failed(info, dir + ' 路径含链接。');
      const handle = await fs.promises.opendir(dir);
      for await (const entry of handle) {
        check();
        if (++entries > 250_000) no('本次扫描条目过多，请按子目录分组。');
        if (ignoredEntry(entry.name) || entry.isSymbolicLink()) continue;
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(file, depth + 1);
          continue;
        }
        const ext = path.extname(entry.name).toLowerCase();
        if (!entry.isFile() || !types.has(ext)) continue;
        try {
          await consider(file, entry.name, ext);
        } catch (err) {
          if (!err.code) throw err;
          failed(info, file + ' 无法读取，请检查权限或文件是否仍存在。');
        }
      }
    } catch (err) {
      if (!err.code) throw err;
      failed(info, dir + ' 无法访问，请检查目录和权限。');
    }
  }
  for (const dir of info.dirs) await walk(dir, 0);
  // 未选范围、过滤掉的文件、访问受限目录均不按删除处理，不自动移除旧记录。
  for (const row of indexed.values()) {
    check();
    if (!types.has(path.extname(row.sourcePath).toLowerCase())) continue;
    try {
      await fs.promises.lstat(row.sourcePath);
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') continue;
      info.missing++;
      sample(info.missingFiles, row.sourcePath);
    }
  }
}

function progress({ info, files }) {
  const remaining = files.length - info.processed;
  return { ...info, remaining, done: !remaining, dirs: [...info.dirs], warnings: [...info.warnings],
    missingFiles: [...info.missingFiles], failures: [...info.failures] };
}

// 每个 Studio 实例只保留一份元数据队列。重启后重新比较已确认的索引即可续扫。
export function createIncremental(rootDir) {
  let active, busy = false, generation = 0;
  function clear() {
    generation++;
    active = undefined;
  }
  async function exclusive(fn) {
    if (busy) no('正在扫描或准备下一批，请稍候。', 409);
    busy = true;
    const current = generation;
    try {
      return await fn(() => {
        if (generation !== current) no('本次扫描已取消。', 409);
      });
    } finally { busy = false; }
  }
  function validate(queue) {
    const { kbDir, outputRoot } = paths(rootDir, {}, true);
    if (queue.kbDir !== kbDir || queue.outputRoot !== outputRoot ||
        JSON.stringify(loadWorkflowDefinition(rootDir, 'kb-manager')) !== JSON.stringify(queue.workflow)) {
      no('本机目录或工作流已变更，请重新扫描。', 409);
    }
  }
  function scan({ dirs, goal, batchSize, verifyContent = false } = {}) {
    return exclusive(async check => {
      const { kbDir, outputRoot } = paths(rootDir, {}, true);
      const workflow = loadWorkflowDefinition(rootDir, 'kb-manager');
      const limit = Math.min(100, Math.max(1, Math.floor(Number(workflow.ingest?.batchLimit) || 100)));
      if (batchSize != null && (!Number.isInteger(batchSize) || batchSize < 1)) no('请指定有效的分批数量。');
      const info = {
        scanId: randomUUID(), dirs: rootsFor(rootDir, dirs), batchSize: Math.min(batchSize ?? limit, limit),
        total: 0, unchanged: 0, added: 0, changed: 0, missing: 0, duplicates: 0, failed: 0,
        processed: 0, page: 0, warnings: [], missingFiles: [], failures: [],
      };
      const queue = { kbDir, outputRoot, workflow, info, goal: field(goal, 500, '建库目标'), files: [] };
      await collect(rootDir, queue, verifyContent === true, check);
      check();
      validate(queue);
      active = queue;
      return progress(queue);
    });
  }
  function next({ scanId, goal } = {}) {
    return exclusive(async check => {
      const queue = active;
      if (!queue || queue.info.scanId !== scanId) no('扫描队列已失效，请重新扫描。', 409);
      validate(queue);
      const { info, files } = queue;
      if (goal !== undefined) queue.goal = field(goal, 500, '建库目标');
      let plan = null;
      while (info.processed < files.length && !plan) {
        const offset = info.processed;
        const batch = await previewLocalBatch({ ...queue, rootDir, check, files: files.slice(offset, offset + info.batchSize) });
        check();
        validate(queue);
        for (const reason of batch.failures) failed(info, reason);
        info.duplicates += batch.duplicates;
        info.processed += batch.consumed;
        files.fill(null, offset, info.processed);
        plan = batch.plan;
      }
      if (plan) info.page++;
      return { ...progress(queue), plan };
    });
  }
  return { scan, next, clear };
}
