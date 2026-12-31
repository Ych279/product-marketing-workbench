import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { imageSize } from 'image-size';
import { loadWorkbenchConfig, requireOutputRoot, saveWorkbenchConfig } from './config.mjs';

// A logo belongs to the workspace, never a SKU or the installed templates.
// Only normalized PNGs are stored. A render references their content, not a path.
export const logoLimit = 5 * 1024 * 1024;
const filePattern = /^([a-f0-9]{24})_([^<>:"/\\|?*\x00-\x1f]{1,60})\.png$/u;
const fingerprint = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 24);
const invalid = (message, status = 400) => Object.assign(new Error(message), { status });

function directory(rootDir, create = false) {
  let dir = rootDir;
  for (const name of ['data', 'brand-logos']) {
    dir = path.join(dir, name);
    if (create && !fs.lstatSync(dir, { throwIfNoEntry: false })) fs.mkdirSync(dir);
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw invalid('Logo 库目录异常，不支持链接。');
  }
  return dir;
}

export function listLogos(rootDir) {
  const dir = directory(rootDir);
  if (!dir) return [];
  const logos = [];
  for (const file of fs.readdirSync(dir)) {
    const match = filePattern.exec(file);
    if (!match) continue;
    const stat = fs.lstatSync(path.join(dir, file), { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.nlink !== 1 || !stat.size || stat.size > logoLimit) continue;
    logos.push({ id: match[1], name: match[2] });
  }
  return logos.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

function checkedLogo(rootDir, id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) throw invalid('公司 Logo 编号无效。');
  const item = listLogos(rootDir).find(entry => entry.id === id);
  if (!item) throw invalid('公司 Logo 已不可用，请重新选择。', 409);
  const file = path.join(directory(rootDir), id + '_' + item.name + '.png');
  const bytes = fs.readFileSync(file);
  if (fingerprint(bytes) !== id || imageSize(bytes).type !== 'png') {
    throw invalid('公司 Logo 内容已变化，请重新上传并核对。', 409);
  }
  return { file, bytes, name: item.name };
}

export function readLogo(rootDir, id) {
  return checkedLogo(rootDir, id).bytes;
}

export function resolveLogo(rootDir, { logo, logoPosition = 'left', logoSize = 'medium' }) {
  if (logo === undefined || logo === '') return null;
  if (!['left', 'center', 'right'].includes(logoPosition) || !['small', 'medium', 'large'].includes(logoSize)) {
    throw invalid('请检查公司 Logo 的位置和大小。');
  }
  const bytes = readLogo(rootDir, logo);
  return { id: logo, position: logoPosition, size: logoSize, src: 'data:image/png;base64,' + bytes.toString('base64') };
}

export async function addLogo(rootDir, { name, outRoot }, bytes) {
  requireOutputRoot({ rootDir, outRootOverride: outRoot });
  if (typeof name !== 'string' || !name.trim() || name.length > 255 || /[<>:"/\\|?*\x00-\x1f]/.test(name)) {
    throw invalid('请使用有效的 Logo 文件名。');
  }
  if (!bytes?.length || bytes.length > logoLimit) throw invalid('Logo 文件须在 5 MB 以内。');
  const ext = path.extname(name).toLowerCase();
  let info;
  try { info = imageSize(bytes); } catch { /* Reject below. */ }
  if (!info || !['png', 'jpg', 'webp'].includes(info.type) || ext.replace('.jpeg', '.jpg') !== '.' + info.type) {
    throw invalid('请使用扩展名与图片格式一致的 PNG、JPG 或 WebP。');
  }
  if (!info.width || !info.height || Math.max(info.width, info.height) > 8192 || info.width * info.height > 16000000) {
    throw invalid('Logo 单边不能超过 8192 像素，总像素不能超过 1600 万。');
  }
  // Decode locally and strip metadata. Keep transparency and enough pixels for 4x output.
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  let image;
  try { image = await loadImage(bytes); } catch { throw invalid('无法解码 Logo，请更换图片。'); }
  const scale = Math.min(1, 1200 / image.width, 600 / image.height);
  const canvas = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  const normalized = canvas.toBuffer('image/png');
  const id = fingerprint(normalized);
  const label = Array.from(path.parse(name).name.trim()).slice(0, 60).join('') || 'Logo';
  requireOutputRoot({ rootDir, outRootOverride: outRoot });
  if (listLogos(rootDir).some(item => item.id === id)) {
    readLogo(rootDir, id);
    return { id, duplicate: true };
  }
  const file = path.join(directory(rootDir, true), id + '_' + label + '.png');
  fs.writeFileSync(file, normalized, { flag: 'wx', mode: 0o600 });
  return { id, duplicate: false };
}

function logoUses(config, logo) {
  const uses = [];
  for (const [id, label] of [['pdp-generator', '详情彩页'], ['ecommerce-detail', '电商详情页']]) {
    for (const [key, mode] of [['renderDefaults', '本机默认'], ['mcpDesigns', '外部 AI（MCP）']]) {
      if (config[key]?.[id]?.logo === logo) uses.push({ key, id, label: label + ' · ' + mode });
    }
  }
  return uses;
}

function removalState(rootDir, { logo, outRoot }) {
  const target = requireOutputRoot({ rootDir, outRootOverride: outRoot });
  const { file, name } = checkedLogo(rootDir, logo);
  const uses = logoUses(loadWorkbenchConfig(rootDir).config, logo);
  const stat = fs.lstatSync(file, { bigint: true });
  const version = fingerprint(JSON.stringify([target, logo, name, String(stat.ino), String(stat.ctimeNs)]));
  const revision = fingerprint(JSON.stringify([version, uses]));
  return { file, name, uses, version, revision };
}

export function previewLogoDeletion(rootDir, options) {
  const { name, uses, revision } = removalState(rootDir, options);
  return { name, revision, uses: uses.map(use => use.label) };
}

// Release exactly the reviewed references first. Preserve the rest of each
// design, including the distinction between an MCP choice and inheritance.
export function deleteLogo(rootDir, options) {
  const { logo, confirmed, revision, release } = options;
  const state = removalState(rootDir, options);
  if (confirmed !== true || revision !== state.revision || (state.uses.length && release !== true)) {
    throw invalid('请重新核对这张 Logo 的使用位置，确认后再删除。', 409);
  }
  function changeReferences(uses, value) {
    const patch = {};
    for (const { key, id } of uses) (patch[key] ??= {})[id] = { logo: value };
    if (uses.length) saveWorkbenchConfig(rootDir, patch);
  }
  changeReferences(state.uses, '');
  try {
    const current = removalState(rootDir, options);
    if (current.uses.length || current.version !== state.version) {
      throw invalid('Logo 或使用位置已变化，请刷新后重新核对。', 409);
    }
    fs.unlinkSync(current.file);
  } catch (error) {
    try {
      if (state.uses.length && fs.existsSync(state.file)) {
        checkedLogo(rootDir, logo);
        const { config } = loadWorkbenchConfig(rootDir);
        changeReferences(state.uses.filter(({ key, id }) => config[key]?.[id]?.logo === ''), logo);
      }
    } catch {
      throw invalid('未能完成删除或恢复设置，请刷新并核对两条工作流的 Logo。', 409);
    }
    throw error;
  }
}
