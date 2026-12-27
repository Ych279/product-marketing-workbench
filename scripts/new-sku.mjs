import fs from 'node:fs';
import path from 'node:path';
import { resolveProductsRoot } from '../core/config.mjs';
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

const rootDir = path.resolve(import.meta.dirname, '..');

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
const srcDir =
  template?.starterDir ||
  path.join(rootDir, 'products', 'studio-demo');

if (!fs.existsSync(path.join(srcDir, 'spec.yaml'))) {
  console.error(`未找到模板源文件: ${srcDir}`);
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

fs.mkdirSync(path.join(dstDir, 'images'), { recursive: true });
fs.mkdirSync(path.join(dstDir, 'tables'), { recursive: true });

// Only carry the public demo's own placeholders into an empty product.
const sourceImages = path.join(srcDir, 'images');
const created = [];
const dstSpec = path.join(dstDir, 'spec.yaml');
if (!fs.existsSync(dstSpec)) {
  let specText = fs.readFileSync(path.join(srcDir, 'spec.yaml'), 'utf8');
  const tplTheme = template?.defaults?.theme || 'dark-gold';
  if (/^template:/m.test(specText)) {
    specText = specText.replace(/^template:.*$/m, `template: ${template.id}`);
  } else if (/^theme:/m.test(specText)) {
    specText = specText.replace(/^theme:.*$/m, `template: ${template.id}\ntheme: ${tplTheme}`);
  } else {
    specText = `template: ${template.id}\ntheme: ${tplTheme}\n${specText}`;
  }
  fs.writeFileSync(dstSpec, specText, 'utf8');
  created.push('spec.yaml');
  if (fs.existsSync(sourceImages)) {
    for (const img of fs.readdirSync(sourceImages, { withFileTypes: true })) {
      if (!img.isFile() || !/\.(svg|png|jpg|jpeg|webp)$/i.test(img.name)) continue;
      const target = path.join(dstDir, 'images', img.name);
      if (!fs.existsSync(target)) {
        fs.copyFileSync(path.join(sourceImages, img.name), target, fs.constants.COPYFILE_EXCL);
        created.push('images/' + img.name);
      }
    }
  }
}

const srcTables = path.join(srcDir, 'tables');
if (fs.existsSync(srcTables)) {
  for (const file of fs.readdirSync(srcTables)) {
    const target = path.join(dstDir, 'tables', file);
    if (!fs.existsSync(target)) {
      fs.copyFileSync(path.join(srcTables, file), target);
      created.push(`tables/${file}`);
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
console.log(`  2. 用经核对的真实资料替换 ${dstSpec} 及 tables/*.csv 内的虚构示例`);
console.log(`  3. 先通过「工作台.bat」选择输出目录，再运行彩页工作流生成高清图片`);
