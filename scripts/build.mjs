import path from 'node:path';
import { parseCliArgs, runWorkflow } from '../core/runner.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');
const { positional, flags } = parseCliArgs(process.argv.slice(2));

const options = {
  sku: flags.sku || positional[0],
  dir: flags.dir,
  template: flags.template,
  preset: flags.preset,
  theme: flags.theme,
  width: flags.width ? Number(flags.width) : undefined,
  scale: flags.scale ? Number(flags.scale) : undefined,
  format: flags.format,
  quality: flags.quality ? Number(flags.quality) : undefined,
  maxSliceHeight: flags['max-slice-height'] ? Number(flags['max-slice-height']) : undefined,
  outRoot: flags['out-root'],
  outSubDir: flags['out-dir'],
  force: Boolean(flags.force),
};

runWorkflow({ rootDir, workflowId: 'pdp-generator', options }).catch((err) => {
  console.error(`\n❌ ${err.message}\n`);
  process.exit(err.code === 'OUTPUT_PATH_REQUIRED' ? 2 : 1);
});
