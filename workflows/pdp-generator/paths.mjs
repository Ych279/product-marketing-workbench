import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function isExternalUrl(value) {
  return /^(https?:|data:|file:)/i.test(String(value || '').trim());
}

export function isDemoSkuDir(rootDir, skuDir) {
  const demo = path.resolve(rootDir, 'products', 'studio-demo');
  const canonical = dir => fs.existsSync(dir) ? fs.realpathSync(dir) : path.resolve(dir);
  return path.relative(canonical(demo), canonical(skuDir)) === '';
}

/**
 * Resolve product SKU directory:
 * - Explicit `--dir <path>` always wins.
 * - Positional path (`.`, `./foo`, `D:\my-amp`, or a local dir containing `spec.yaml`) resolves directly.
 * - Bare SKU name checks `productsRoot/<name>`, then `<rootDir>/products/<name>`.
 */
export function resolveSkuDir({ skuArg, dirArg, rootDir, productsRoot }) {
  const baseProducts = productsRoot || path.join(rootDir, 'products');

  if (dirArg) {
    return path.resolve(dirArg);
  }

  if (skuArg) {
    const looksLikePath =
      skuArg === '.' ||
      skuArg === '..' ||
      path.isAbsolute(skuArg) ||
      skuArg.includes('/') ||
      skuArg.includes('\\');

    if (looksLikePath) {
      return path.resolve(skuArg);
    }

    const asCwdSubdir = path.resolve(skuArg);
    if (fs.existsSync(path.join(asCwdSubdir, 'spec.yaml'))) {
      return asCwdSubdir;
    }

    const inCustomProducts = path.join(baseProducts, skuArg);
    if (fs.existsSync(inCustomProducts)) {
      return inCustomProducts;
    }

    const inDefaultProducts = path.join(rootDir, 'products', skuArg);
    if (fs.existsSync(inDefaultProducts)) {
      return inDefaultProducts;
    }

    return inCustomProducts;
  }

  if (fs.existsSync(path.join(process.cwd(), 'spec.yaml'))) {
    return process.cwd();
  }

  return path.join(baseProducts, 'studio-demo');
}

export function productFile(skuDir, ...parts) {
  const full = path.resolve(skuDir, ...parts);
  const relative = path.relative(path.resolve(skuDir), full);
  if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
    throw new Error('素材和表格必须位于已选择的产品目录内');
  }
  if (fs.existsSync(full)) {
    const real = path.relative(fs.realpathSync(skuDir), fs.realpathSync(full));
    if (!real || path.isAbsolute(real) || real === '..' || real.startsWith('..' + path.sep)) {
      throw new Error('素材链接超出产品目录');
    }
  }
  return full;
}

export function resolveAssetFile(skuDir, filename) {
  if (!filename || isExternalUrl(filename)) throw new Error('请将图片保存到产品目录后填写本地文件名');
  if (!/\.(?:jpe?g|png|webp|gif|svg|avif|bmp)$/i.test(String(filename).trim())) {
    throw new Error('仅支持本地图片文件');
  }

  const normalized = String(filename).trim().replace(/\\/g, '/');
  const stripped = normalized.replace(/^\.?\/?images\//i, '');

  const inImages = productFile(skuDir, 'images', stripped);
  if (fs.existsSync(inImages)) {
    return { external: false, exists: true, fullPath: inImages };
  }

  const direct = productFile(skuDir, normalized);
  if (fs.existsSync(direct)) {
    return { external: false, exists: true, fullPath: direct };
  }

  return { external: false, exists: false, fullPath: inImages };
}

export function resolveTableFile(skuDir, tableRef) {
  if (!/\.(?:csv|xlsx|xlsm)$/i.test(String(tableRef || '').trim())) {
    throw new Error('表格数据源必须为 CSV 或 Excel (.xlsx / .xlsm) 文件');
  }
  const normalized = String(tableRef || '').trim().replace(/\\/g, '/');
  const direct = productFile(skuDir, normalized);
  if (fs.existsSync(direct)) return direct;

  const inTables = productFile(skuDir, 'tables', path.basename(normalized));
  if (fs.existsSync(inTables)) return inTables;

  return direct;
}

/**
 * Build a safe URL from `fromDir` (preview.html's output folder) to `targetFile`.
 * - Same drive: relative path with per-segment encodeURIComponent (handles Chinese, spaces, `#`).
 * - Cross-drive (e.g., E:\products -> D:\outputs on Windows): valid `file:///` URL.
 */
export function toRelativeMediaUrl(fromDir, targetFile) {
  const absFrom = path.resolve(fromDir);
  const absTarget = path.resolve(targetFile);
  const rootA = path.parse(absFrom).root.toLowerCase();
  const rootB = path.parse(absTarget).root.toLowerCase();

  if (rootA !== rootB) {
    return pathToFileURL(absTarget).href;
  }

  const rel = path.relative(absFrom, absTarget).replace(/\\/g, '/');
  return rel
    .split('/')
    .map((seg) => (seg === '.' || seg === '..' ? seg : encodeURIComponent(seg)))
    .join('/');
}
