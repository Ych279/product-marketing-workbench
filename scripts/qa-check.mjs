import path from 'node:path';
import { resolveProductsRoot } from '../core/config.mjs';
import { resolveSkuDir } from '../workflows/pdp-generator/paths.mjs';
import { runFullQa, formatQaMarkdown } from '../workflows/pdp-generator/steps.mjs';

export function runQaCheck(skuDir, { rootDir = path.resolve(import.meta.dirname, '..'), rulesFile } = {}) {
  return runFullQa(skuDir, rootDir, rulesFile);
}

export { formatQaMarkdown };

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const argv = process.argv.slice(2);
  let skuArg;
  let dirArg;
  let rulesFile;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dir' && argv[i + 1]) dirArg = argv[++i];
    else if (argv[i] === '--rules' && argv[i + 1]) rulesFile = argv[++i];
    else if (!argv[i].startsWith('--') && !skuArg) skuArg = argv[i];
  }
  const rootDir = path.resolve(import.meta.dirname, '..');
  const skuDir = resolveSkuDir({
    skuArg,
    dirArg,
    rootDir,
    productsRoot: resolveProductsRoot(rootDir),
  });
  const skuName = path.basename(skuDir);
  const qa = runFullQa(skuDir, rootDir, rulesFile);
  console.log(formatQaMarkdown(skuName, qa));
  if (qa.errors.length > 0) process.exit(1);
}
