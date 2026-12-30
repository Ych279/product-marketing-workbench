import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { assertPersonalPath, programRoot } from './desktop-workspace.mjs';

export const CONFIG_FILENAME = 'workbench.config.json';
export const EXAMPLE_CONFIG_FILENAME = 'workbench.config.example.json';

export function getConfigPath(rootDir) {
  return path.join(rootDir, CONFIG_FILENAME);
}

export function resolveConfiguredPath(rootDir, value) {
  return programRoot(rootDir) === rootDir ? path.resolve(value) : path.resolve(rootDir, value);
}

// Old workspaces may store relative paths. An MCP client can start Node with
// its own working directory, which must never change a saved destination.
export function configuredOutputRoot(rootDir, config) {
  const value = config.paths?.outputRoot;
  return typeof value === 'string' && value.trim() ? path.resolve(rootDir, value.trim()) : '';
}

// A check against stale copied instructions, not an authorization credential.
export function outputId(rootDir, outputRoot) {
  if (!outputRoot) return '';
  const locations = JSON.stringify([path.resolve(rootDir), path.resolve(outputRoot)]);
  return createHash('sha256').update(process.platform === 'win32' ? locations.toLowerCase() : locations).digest('hex').slice(0, 24);
}

export function loadWorkbenchConfig(rootDir) {
  const cfgPath = getConfigPath(rootDir);
  const examplePath = path.join(rootDir, EXAMPLE_CONFIG_FILENAME);

  let base = {
    activePack: 'audio-hifi',
    paths: { productsDir: '', outputRoot: '', kbDir: '' },
    ai: {
      text: { provider: 'openai-compatible', baseUrl: '', apiKey: '', model: '' },
      vision: { provider: 'gemini', baseUrl: '', apiKey: '', model: '' },
      image: { provider: 'openai-compatible', baseUrl: '', apiKey: '', model: '' },
    },
  };

  if (fs.existsSync(examplePath)) {
    try {
      base = deepMerge(base, JSON.parse(fs.readFileSync(examplePath, 'utf8')));
    } catch {
      // Ignore malformed example
    }
  }

  let exists = false;
  if (fs.existsSync(cfgPath)) {
    exists = true;
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    base = deepMerge(base, raw);
  }

  return { config: base, configPath: cfgPath, exists };
}

export function saveWorkbenchConfig(rootDir, patch) {
  for (const name of ['productsDir', 'outputRoot', 'kbDir']) {
    const target = patch?.paths?.[name];
    if (typeof target === 'string') assertPersonalPath(rootDir, target.trim());
  }
  const { config, configPath } = loadWorkbenchConfig(rootDir);
  const next = deepMerge(config, patch);
  // A newly shared brief replaces the full prior list, including obsolete keys.
  if (Object.hasOwn(patch, 'ecommerceBrief')) next.ecommerceBrief = patch.ecommerceBrief;
  const temp = path.join(rootDir, '.workbench-config-' + randomUUID() + '.tmp');
  try {
    fs.writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, configPath);
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  return { config: next, configPath };
}

/**
 * Strict output root resolution:
 * Priority 1: explicit CLI override (`outRootOverride`)
 * Priority 2: saved `workbench.config.json -> paths.outputRoot`
 * Priority 3: NONE — throws a clear blocking error ("未选择路径则不工作").
 */
export function requireOutputRoot({ rootDir, outRootOverride }) {
  const { config, configPath } = loadWorkbenchConfig(rootDir);
  const selected = outRootOverride ?? configuredOutputRoot(rootDir, config);
  const raw = typeof selected === 'string' ? selected.trim() : '';

  if (!raw) {
    const err = new Error(
      [
        '未选择输出路径，工作台已按规则停止运行（未选择路径则不工作）。',
        '请任选以下方式指定您的输出目录后再试：',
        '  1) 双击运行「工作台.bat」在弹窗中鼠标点选输出文件夹；',
        '  2) 运行命令弹出选目录窗口并保存: node core/select-folder.mjs --save-output',
        '  3) 本次命令行显式传入目录: --out-root "D:\\你的输出目录"',
        `  （当前配置文件位置: ${configPath}）`,
      ].join('\n')
    );
    err.code = 'OUTPUT_PATH_REQUIRED';
    throw err;
  }

  const resolved = resolveConfiguredPath(rootDir, raw);
  assertPersonalPath(rootDir, resolved);
  return resolved;
}

/**
 * Resolve optional user-selected products base directory.
 * Falls back to `<rootDir>/products` when not customized (for reading demo/local SKUs).
 */
export function resolveProductsRoot(rootDir, productsDirOverride) {
  const { config } = loadWorkbenchConfig(rootDir);
  const raw = (productsDirOverride || config.paths?.productsDir || '').trim();
  const products = raw ? resolveConfiguredPath(rootDir, raw) : path.join(rootDir, 'products');
  assertPersonalPath(rootDir, products);
  return products;
}

export function formatPattern(pattern, vars) {
  return String(pattern || '{sku}')
    .replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => {
      const val = vars[key];
      return val === undefined || val === null ? '' : String(val);
    })
    .replace(/[<>:"|?*]/g, '-')
    .replace(/\/+/g, '/')
    .replace(/^\/|\/$/g, '');
}

export function getTodayString() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function deepMerge(target, source) {
  if (!source || typeof source !== 'object') return target;
  const out = Array.isArray(target) ? [...target] : { ...target };
  for (const [k, v] of Object.entries(source)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object') {
      out[k] = deepMerge(out[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}
