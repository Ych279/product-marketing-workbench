import fs from 'node:fs';
import path from 'node:path';

// A path below an explicitly selected output root, including on Windows.
export function outputParts(relative) {
  if (typeof relative !== 'string' || !relative.trim() || path.win32.isAbsolute(relative)) {
    throw new Error('输出子目录必须是相对于所选根目录的非空路径');
  }
  const parts = relative.split(/[\\/]/);
  if (parts.some((part) => !part || /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part))) {
    throw new Error('输出子目录含有无效名称或上级路径，请检查输出规则');
  }
  return parts;
}

// Create one level at a time. Never reuse or delete a previous delivery.
export function reserveOutputDir(outputRoot, relative) {
  const parts = outputParts(relative);
  const name = parts.pop();
  fs.mkdirSync(outputRoot, { recursive: true });
  const root = fs.realpathSync(outputRoot);
  let parent = root;
  for (const part of parts) {
    const child = path.join(parent, part);
    try {
      fs.mkdirSync(child);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const stat = fs.lstatSync(child);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error('输出路径包含链接或非文件夹，已停止写入');
    }
    parent = fs.realpathSync(child);
    const rel = path.relative(root, parent);
    if (!rel || path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep)) {
      throw new Error('输出路径超出所选根目录');
    }
  }
  for (let version = 1; version <= 10000; version++) {
    const target = path.join(parent, version === 1 ? name : name + '-' + version);
    try {
      fs.mkdirSync(target);
      return target;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('同名导出版本过多，请修改输出子目录');
}
