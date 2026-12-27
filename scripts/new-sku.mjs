import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { resolveProductsRoot } from '../core/config.mjs';
import { assertPersonalPath, desktopChildRoot } from '../core/desktop-workspace.mjs';
import { loadWorkflowTemplate, listWorkflowTemplates } from '../core/registry.mjs';

const argv = process.argv.slice(2);
let dirArg;
let skuArg;
let templateArg;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--dir' && argv[i + 1]) dirArg = argv[++i];
  else if (argv[i] === '--template' && argv[i + 1]) templateArg = argv[++i];
  else if (!argv[i].startsWith('--') && !skuArg) skuArg = argv[i];
}

const rootDir = desktopChildRoot(path.resolve(import.meta.dirname, '..'));

if (!dirArg && !skuArg) {
  const tpls = listWorkflowTemplates(rootDir, 'pdp-generator');
  console.error('用法:');
  console.error('  在产品目录新建:      node scripts/new-sku.mjs <型号名> [--template <模板ID>]');
  console.error('  在电脑任意目录初始化: node scripts/new-sku.mjs --dir "D:\\产品资料\\功放X900" [--template <模板ID>]');
  console.error('\n可选彩页模板:');
  tpls.forEach((t) => console.error(`  - ${t.id.padEnd(16)} ${t.name}${t.isDefault ? ' (默认)' : ''}`));
  process.exit(1);
}

const template = loadWorkflowTemplate(rootDir, 'pdp-generator', templateArg);
const srcDir = template?.starterDir;
if (srcDir && !fs.existsSync(path.join(srcDir, 'spec.yaml'))) {
  console.error('自定义模板缺少 starter/spec.yaml');
  process.exit(1);
}

const isExternalPath =
  Boolean(dirArg) ||
  skuArg === '.' ||
  skuArg === '..' ||
  path.isAbsolute(skuArg) ||
  skuArg.includes('/') ||
  skuArg.includes('\\');

const dstDir = dirArg
  ? path.resolve(dirArg)
  : isExternalPath
    ? path.resolve(skuArg)
    : path.join(resolveProductsRoot(rootDir), skuArg);

assertPersonalPath(rootDir, dstDir);
fs.mkdirSync(path.join(dstDir, 'images'), { recursive: true });
fs.mkdirSync(path.join(dstDir, 'tables'), { recursive: true });

// New products never inherit the public demo. Only an explicit template starter can supply assets.
const created = [];
const dstSpec = path.join(dstDir, 'spec.yaml');
if (!fs.existsSync(dstSpec)) {
  const spec = srcDir ? yaml.load(fs.readFileSync(path.join(srcDir, 'spec.yaml'), 'utf8')) : {
    meta: { model: path.basename(dstDir) },
    sections: [{ id: 'cover', type: 'hero', image_fit: 'contain' }],
  };
  spec.template = template.id;
  spec.theme = template.defaults?.theme || 'dark-gold';
  fs.writeFileSync(dstSpec, yaml.dump(spec, { lineWidth: 120 }), { encoding: 'utf8', flag: 'wx' });
  created.push('spec.yaml');

  if (srcDir) {
    for (const folder of ['images', 'tables']) {
      const from = path.join(srcDir, folder);
      if (!fs.existsSync(from)) continue;
      for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const target = path.join(dstDir, folder, entry.name);
        if (fs.existsSync(target)) continue;
        fs.copyFileSync(path.join(from, entry.name), target, fs.constants.COPYFILE_EXCL);
        created.push(folder + '/' + entry.name);
      }
    }
  }
}

console.log(`✅ 已初始化产品彩页目录: ${dstDir}`);
console.log(`   初始模板: ${template.name} (${template.id}) | 默认主题: ${template.defaults?.theme || 'dark-gold'}`);
if (created.length > 0) {
  console.log(`   新增模板文件: ${created.join(', ')}`);
} else {
  console.log('   已有配置文件均已保留（未覆盖您的现有文件）。');
}
console.log('接下来只需 3 步：');
console.log(`  1. 将真实产品图放入 ${path.join(dstDir, 'images')}（或直接放在目录根部）`);
console.log(`  2. 在「素材与文案」里填写标题、上传产品图并绑定 Excel 或 CSV，也可直接编辑 ${dstSpec}`);
console.log(`  3. 先通过「工作台.bat」选择输出目录，再运行彩页工作流生成高清图片`);
