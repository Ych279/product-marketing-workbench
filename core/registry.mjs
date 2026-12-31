import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';

function registeredDir(parent, dir) {
  const full = path.resolve(parent, dir);
  const relative = path.relative(fs.realpathSync(parent), fs.realpathSync(full));
  if (!relative || relative === '..' || path.isAbsolute(relative) || relative.startsWith('..' + path.sep)) {
    throw new Error('工作流或模板路径超出注册目录');
  }
  return full;
}

export function loadRegistry(rootDir) {
  const regPath = path.join(rootDir, 'workflows', 'registry.json');
  if (!fs.existsSync(regPath)) {
    throw new Error(`找不到工作流注册表: ${regPath}`);
  }
  const registry = JSON.parse(fs.readFileSync(regPath, 'utf8'));
  // Older ZIP installs keep their customized registry intact during upgrades.
  if (registry.workflows && !registry.workflows.some(w => w.id === 'product-table') &&
      fs.existsSync(path.join(rootDir, 'workflows/product-table/workflow.yaml'))) {
    registry.workflows.push({ id: 'product-table', dir: 'workflows/product-table', enabled: true });
  }
  return registry;
}

function readDefinition(file, id) {
  const def = yaml.load(fs.readFileSync(file, 'utf8'));
  // Desktop upgrades retain the user's own YAML. Inherit just the new preset.
  if (id === 'ecommerce-detail' && def?.presets && !Object.hasOwn(def.presets, 'pdd-mobile')) {
    const builtin = path.resolve(import.meta.dirname, '../workflows/ecommerce-detail/workflow.yaml');
    if (path.resolve(file) !== builtin && fs.existsSync(builtin)) {
      const preset = yaml.load(fs.readFileSync(builtin, 'utf8')).presets?.['pdd-mobile'];
      if (preset) def.presets['pdd-mobile'] = preset;
    }
  }
  return def;
}

export function loadWorkflowDefinition(rootDir, workflowId) {
  const reg = loadRegistry(rootDir);
  const entry = (reg.workflows || []).find((w) => w.id === workflowId);
  if (!entry) {
    throw new Error(`未在 workflows/registry.json 中找到工作流 "${workflowId}"`);
  }
  const wfDir = registeredDir(path.join(rootDir, 'workflows'), path.resolve(rootDir, entry.dir));
  const configFile = path.join(wfDir, 'workflow.yaml');
  if (!fs.existsSync(configFile)) {
    throw new Error(`找不到工作流配置文件: ${configFile}`);
  }
  const def = readDefinition(configFile, entry.id);
  return {
    ...def,
    id: def.id || entry.id,
    enabled: entry.enabled !== false && def.enabled !== false,
    dir: wfDir,
    configFile,
  };
}

export function listWorkflows(rootDir) {
  const reg = loadRegistry(rootDir);
  return (reg.workflows || []).map((entry) => {
    const wfDir = registeredDir(path.join(rootDir, 'workflows'), path.resolve(rootDir, entry.dir));
    const configFile = path.join(wfDir, 'workflow.yaml');
    if (!fs.existsSync(configFile)) {
      return {
        id: entry.id,
        name: entry.id,
        status: 'missing',
        enabled: false,
        description: '缺少 workflow.yaml',
        dir: wfDir,
        configFile,
      };
    }
    const def = readDefinition(configFile, entry.id);
    return {
      id: def.id || entry.id,
      name: def.name || entry.id,
      status: def.status || 'planned',
      enabled: entry.enabled !== false && def.enabled !== false,
      description: def.description || '',
      dir: wfDir,
      configFile,
      steps: def.steps || [],
      presets: def.presets || {},
    };
  });
}

export function listWorkflowTemplates(rootDir, workflowId = 'pdp-generator') {
  const wf = loadWorkflowDefinition(rootDir, workflowId);
  const tplRoot = path.join(wf.dir, 'templates');
  const regPath = path.join(tplRoot, 'registry.json');
  if (!fs.existsSync(regPath)) return [];

  const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
  // Preserve each workspace's order, edited files and disabled entries on upgrade.
  const additions = workflowId==='pdp-generator' ? [[2,'stage-teal']] : workflowId==='ecommerce-detail'
    ? [[2,'ecom-stage-orange'],[3,'ecom-kit-studio'],[3,'ecom-kit-light'],[3,'ecom-kit-focus']] : [];
  for (const [since,id] of additions) {
    if ((reg.version ?? 1) < since && reg.templates?.length &&
        !reg.templates.some(t => t.id === id || t.dir === id) &&
        fs.existsSync(path.join(tplRoot,id,'template.yaml')) &&
        fs.existsSync(path.join(tplRoot,id,'override.css'))) reg.templates.push({ id });
  }
  return (reg.templates || [])
    .filter((t) => t.enabled !== false)
    .map((entry) => {
      const tplDir = registeredDir(tplRoot, entry.dir || entry.id);
      const yamlPath = path.join(tplDir, 'template.yaml');
      const cssPath = path.join(tplDir, 'override.css');
      const starterDir = path.join(tplDir, 'starter');
      const meta = fs.existsSync(yamlPath) ? yaml.load(fs.readFileSync(yamlPath, 'utf8')) : {};
      return {
        id: meta.id || entry.id,
        name: meta.name || entry.id,
        tagline: meta.tagline || '',
        description: meta.description || '',
        layout: meta.layout || '',
        isDefault: reg.defaultTemplate === (meta.id || entry.id),
        defaults: meta.defaults || {},
        sectionOrder: meta.sectionOrder || [],
        hiddenSections: meta.hiddenSections || [],
        dir: tplDir,
        yamlPath,
        cssPath: fs.existsSync(cssPath) ? cssPath : null,
        starterDir: fs.existsSync(starterDir) ? starterDir : null,
      };
    });
}

export function loadWorkflowTemplate(rootDir, workflowId, templateId) {
  const all = listWorkflowTemplates(rootDir, workflowId);
  if (all.length === 0) return null;
  if (!templateId) {
    return all.find((t) => t.isDefault) || all[0];
  }
  const found = all.find((t) => t.id === templateId);
  if (!found) {
    const valid = all.map((t) => t.id).join(', ');
    throw new Error(`未找到彩页模板 "${templateId}"，可选模板: ${valid}`);
  }
  return found;
}

// CLI inspection helper:
//   node core/registry.mjs list
//   node core/registry.mjs templates [pdp-generator]
//   node core/registry.mjs products
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const cmd = process.argv[2] || 'list';
  if (cmd === 'list') {
    const items = listWorkflows(rootDir);
    console.log('\n已注册工作流（可在 workflows/registry.json 与各 workflow.yaml 中自由修改）：\n');
    items.forEach((w, idx) => {
      const badge = w.status === 'active' ? '[已就绪]' : '[规划占位]';
      console.log(`  ${idx + 1}. ${w.id.padEnd(16)} ${badge} ${w.name}`);
      if (w.description) console.log(`     ${w.description}`);
      console.log(`     配置文件: ${w.configFile}`);
    });
    console.log('');
  } else if (cmd === 'templates') {
    const wfId = process.argv[3] || 'pdp-generator';
    const items = listWorkflowTemplates(rootDir, wfId);
    console.log(`\n工作流 [${wfId}] 可选模板（可在 workflows/${wfId}/templates/ 下修改或新增）：\n`);
    items.forEach((t, idx) => {
      const mark = t.isDefault ? ' (默认)' : '';
      console.log(`  [${idx + 1}] ${t.id.padEnd(16)} ${t.name}${mark}`);
      if (t.tagline) console.log(`      定位: ${t.tagline}`);
      console.log(`      默认参数: 主题=${t.defaults.theme || '-'}, 宽度=${t.defaults.width || 750}px, 格式=${t.defaults.format || 'both'}`);
    });
    console.log('');
  }
}
