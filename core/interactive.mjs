import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { execFileSync, spawn } from 'node:child_process';
import { loadWorkbenchConfig, resolveProductsRoot, saveWorkbenchConfig } from './config.mjs';
import { pickFolderDialog } from './select-folder.mjs';
import { listWorkflows, listWorkflowTemplates } from './registry.mjs';
import { runWorkflow } from './runner.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');

function openPathWindows(targetPath) {
  if (process.platform === 'win32') {
    spawn('explorer.exe', [targetPath], { detached: true, stdio: 'ignore' }).unref();
  }
}

function openEditorWindows(filePath) {
  if (process.platform === 'win32') {
    spawn('notepad.exe', [filePath], { detached: true, stdio: 'ignore' }).unref();
  }
}

function listAvailableProducts() {
  const prodRoot = resolveProductsRoot(rootDir);
  if (!fs.existsSync(prodRoot)) return [];
  return fs
    .readdirSync(prodRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(prodRoot, d.name, 'spec.yaml')))
    .map((d) => d.name);
}

async function runPdpFlow(rl) {
  const { config } = loadWorkbenchConfig(rootDir);
  let outRoot = (config.paths?.outputRoot || '').trim();

  console.log('\n--- 产品详情彩页生成 (pdp-generator) ---');
  if (!outRoot) {
    console.log('⚠️ 尚未选择输出路径（规则：未选择路径则不工作）。即将弹出窗口请您先选择输出目录...');
    const picked = pickFolderDialog({ title: '请选择成品彩页的输出目录（必选）' });
    if (!picked) {
      console.log('❌ 未选择输出路径，已中止执行。');
      return;
    }
    outRoot = picked;
    const saveAns = (await rl.question(`已选定目录 "${outRoot}"，是否保存为本机默认输出目录？(Y/n): `)).trim().toLowerCase();
    if (saveAns !== 'n') {
      saveWorkbenchConfig(rootDir, { paths: { outputRoot: outRoot } });
      console.log('✔ 已保存至本机 workbench.config.json（不会上传 GitHub）。');
    }
  } else {
    console.log(`当前默认输出目录: ${outRoot}`);
    const ch = (await rl.question('直接回车沿用该目录，输入 c 临时弹窗换目录，输入 q 返回: ')).trim().toLowerCase();
    if (ch === 'q') return;
    if (ch === 'c') {
      const picked = pickFolderDialog({ title: '请选择本次输出目录', initialDir: outRoot });
      if (!picked) {
        console.log('❌ 已取消选择目录，本次任务已中止。');
        return;
      }
      outRoot = picked;
    }
  }

  // Pick product source
  const products = listAvailableProducts();
  console.log('\n请选择要生成彩页的产品资料：');
  products.forEach((p, i) => console.log(`  [${i + 1}] ${p}`));
  console.log('  [0] 弹窗选择电脑上的其他产品资料文件夹');
  const prodAns = (await rl.question(`请输入编号（默认 1）: `)).trim();

  let sku;
  let dir;
  if (prodAns === '0') {
    const pickedDir = pickFolderDialog({ title: '请选择包含 spec.yaml 的产品资料文件夹' });
    if (!pickedDir) {
      console.log('❌ 未选择产品文件夹，已中止。');
      return;
    }
    dir = pickedDir;
  } else {
    const idx = Math.max(1, Number(prodAns) || 1) - 1;
    sku = products[idx] || prodAns || products[0];
  }

  // Pick selectable template
  const templates = listWorkflowTemplates(rootDir, 'pdp-generator');
  console.log('\n请选择详情彩页模板（所有模板均可在 workflows/pdp-generator/templates/ 中自由修改）：');
  templates.forEach((t, i) => {
    const def = t.isDefault ? ' [默认]' : '';
    console.log(`  [${i + 1}] ${t.name} (${t.id})${def}`);
    if (t.tagline) console.log(`      ${t.tagline}`);
  });
  const tplAns = (await rl.question('请输入模板编号（直接回车用默认模板）: ')).trim();
  const chosenTpl = tplAns ? templates[(Number(tplAns) || 1) - 1] : templates.find((t) => t.isDefault) || templates[0];

  // Optional width override
  console.log('\n画布宽度选择：');
  console.log('  [1] 750px 移动端标准高清 (2x = 1500px 宽，默认)');
  console.log('  [2] 990px 京东 PC 宽屏 (2x = 1980px 宽)');
  const wAns = (await rl.question('请选择宽度编号（直接回车默认 750px）: ')).trim();
  const width = wAns === '2' ? 990 : undefined;

  try {
    const ctx = await runWorkflow({
      rootDir,
      workflowId: 'pdp-generator',
      options: {
        sku,
        dir,
        template: chosenTpl?.id,
        width,
        outRoot,
      },
    });
    if (ctx.state?.outDir) {
      console.log('正在打开输出文件夹...');
      openPathWindows(ctx.state.outDir);
    }
  } catch (err) {
    console.error(`\n❌ 运行失败: ${err.message}`);
  }
}

async function managePathsFlow(rl) {
  const { config } = loadWorkbenchConfig(rootDir);
  console.log('\n--- 本机路径配置（存于 workbench.config.json，已忽略不进 Git）---');
  console.log(`  当前输出目录 (outputRoot) : ${config.paths?.outputRoot || '【未选择】'}`);
  console.log(`  当前资料目录 (productsDir): ${config.paths?.productsDir || '【默认: 工作台 products/】'}`);
  console.log('\n  [1] 弹窗选择 / 修改默认输出目录');
  console.log('  [2] 清空已保存的输出目录（改为每次必须重新选）');
  console.log('  [3] 弹窗选择自定义产品资料根目录');
  console.log('  [0] 返回主菜单');

  const ans = (await rl.question('\n请选择操作: ')).trim();
  if (ans === '1') {
    const picked = pickFolderDialog({
      title: '请选择成品输出根目录',
      initialDir: config.paths?.outputRoot || '',
    });
    if (picked) {
      saveWorkbenchConfig(rootDir, { paths: { outputRoot: picked } });
      console.log(`✅ 已更新默认输出目录为: ${picked}`);
    } else {
      console.log('已取消选择。');
    }
  } else if (ans === '2') {
    saveWorkbenchConfig(rootDir, { paths: { outputRoot: '' } });
    console.log('✅ 已清空默认输出目录。');
  } else if (ans === '3') {
    const picked = pickFolderDialog({
      title: '请选择您的产品资料总目录',
      initialDir: config.paths?.productsDir || '',
    });
    if (picked) {
      saveWorkbenchConfig(rootDir, { paths: { productsDir: picked } });
      console.log(`✅ 已更新产品资料目录为: ${picked}`);
    } else {
      console.log('已取消选择。');
    }
  }
}

async function manageWorkflowsFlow(rl) {
  const workflows = listWorkflows(rootDir);
  const templates = listWorkflowTemplates(rootDir, 'pdp-generator');

  console.log('\n--- 查看与修改工作流 / 模板 / 行业规则 ---');
  console.log('已注册工作流:');
  workflows.forEach((w, i) => {
    const tag = w.status === 'active' ? '✅ 已就绪' : '🚧 占位可扩展';
    console.log(`  ${i + 1}. ${w.name} (${w.id}) [${tag}] -> ${path.relative(rootDir, w.configFile)}`);
  });
  console.log('\n详情彩页可选模板:');
  templates.forEach((t, i) => {
    console.log(`  ${i + 1}. ${t.name} (${t.id}) -> ${path.relative(rootDir, t.dir)}`);
  });

  console.log('\n快速用记事本打开修改：');
  console.log('  [1] 编辑详情彩页工作流步骤与预设 (workflows/pdp-generator/workflow.yaml)');
  console.log('  [2] 编辑广告法敏感词与校验规则 (packs/audio-hifi/rules.yaml)');
  console.log('  [3] 编辑工作流总注册表 (workflows/registry.json)');
  console.log('  [4] 打开彩页模板目录（可修改或复制新增自定义模板）');
  console.log('  [5] 编辑每日发文占位工作流配置 (workflows/daily-content/workflow.yaml)');
  console.log('  [0] 返回主菜单');

  const ans = (await rl.question('\n请选择: ')).trim();
  if (ans === '1') openEditorWindows(path.join(rootDir, 'workflows', 'pdp-generator', 'workflow.yaml'));
  else if (ans === '2') openEditorWindows(path.join(rootDir, 'packs', 'audio-hifi', 'rules.yaml'));
  else if (ans === '3') openEditorWindows(path.join(rootDir, 'workflows', 'registry.json'));
  else if (ans === '4') openPathWindows(path.join(rootDir, 'workflows', 'pdp-generator', 'templates'));
  else if (ans === '5') openEditorWindows(path.join(rootDir, 'workflows', 'daily-content', 'workflow.yaml'));
}

async function createSkuFlow(rl) {
  console.log('\n--- 初始化新产品型号目录 ---');
  const templates = listWorkflowTemplates(rootDir, 'pdp-generator');
  templates.forEach((t, i) => console.log(`  [${i + 1}] ${t.name} (${t.id})`));
  const tplAns = (await rl.question('请选择初始模板编号（默认 1）: ')).trim();
  const tpl = templates[(Number(tplAns) || 1) - 1] || templates[0];

  const name = (await rl.question('请输入新型号目录名（或输入 @ 弹窗选择外部目录）: ')).trim();
  if (!name) return;

  const args = [path.join(rootDir, 'scripts', 'new-sku.mjs'), '--template', tpl.id];
  if (name === '@') {
    const picked = pickFolderDialog({ title: '请选择要初始化的新产品目录' });
    if (!picked) return;
    args.push('--dir', picked);
  } else {
    args.push(name);
  }
  execFileSync(process.execPath, args, { cwd: rootDir, stdio: 'inherit' });
}

async function main() {
  const directMode = process.argv[2];
  const rl = readline.createInterface({ input, output });

  try {
    if (directMode === 'pdp') {
      await runPdpFlow(rl);
      return;
    }

    while (true) {
      const { config } = loadWorkbenchConfig(rootDir);
      const outRoot = (config.paths?.outputRoot || '').trim();
      console.log('\n========================================================');
      console.log('  个人产品营销工作台 (Product Marketing Workbench)');
      console.log('========================================================');
      console.log(`  当前输出路径: ${outRoot || '【未选择 — 运行工作流前需先选路径】'}`);
      console.log('--------------------------------------------------------');
      console.log('  [1] 运行工作流：产品详情彩页生成（支持选模板 / 选路径）');
      console.log('  [2] 选择 / 修改本机输出路径与产品资料目录');
      console.log('  [3] 查看 / 修改工作流步骤、模板与行业规则');
      console.log('  [4] 初始化新产品型号目录（带初始模板）');
      console.log('  [5] 环境自检与 GitHub 开源防泄密检查');
      console.log('  [0] 退出');
      console.log('--------------------------------------------------------');

      const choice = (await rl.question('请输入功能编号: ')).trim();
      if (choice === '0' || choice.toLowerCase() === 'q') break;
      else if (choice === '1') await runPdpFlow(rl);
      else if (choice === '2') await managePathsFlow(rl);
      else if (choice === '3') await manageWorkflowsFlow(rl);
      else if (choice === '4') await createSkuFlow(rl);
      else if (choice === '5') {
        try {
          execFileSync(process.execPath, [path.join(rootDir, 'core', 'doctor.mjs')], {
            cwd: rootDir,
            stdio: 'inherit',
          });
        } catch {
          // doctor already prints findings
        }
      }
    }
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('❌ 工作台运行异常:', err.message);
  process.exit(1);
});
