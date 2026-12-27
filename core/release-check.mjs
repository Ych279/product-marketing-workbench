import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const requiredRules = [
  'workbench.config.json', '.env', '.env.*', 'data/', 'inbox/', 'kb/', 'drafts/', 'workspace-out/',
  '.workbench-updates/', '*.db', 'published-log.csv', '/products/*', 'products/*/output*/', '/products/studio-demo/*',
  '/products/studio-demo/images/*', '/products/studio-demo/tables/*', '*.xlsx', '*.xlsm',
];

export const demoFiles = [
  'spec.yaml', 'tables/specs.csv', 'tables/series-models.csv',
  'images/pair.svg', 'images/amber.svg', 'images/slate.svg',
].map(name => 'products/studio-demo/' + name);

export function missingIgnoreRules(root) {
  const file = path.join(root, '.gitignore');
  const lines = new Set(fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : []);
  return requiredRules.filter(rule => !lines.has(rule));
}

export function privateFile(file) {
  return (/^products\//i.test(file) && !demoFiles.includes(file)) ||
    /(^|\/)(workbench\.config\.json|\.env(\..*)?|\.npmrc|published-log\.csv)$/i.test(file) ||
    /(^|\/)(selection-manifest\.json|\.pmw-workspace\.json|\.workbench-config-.*\.tmp)$/i.test(file) ||
    /(^|\/)(workspace-out|\.workbench-updates|data|inbox|kb|drafts|知识库草稿|产品选表|每日发文|发布台账|node_modules)\//i.test(file) ||
    /\.db-(?:journal|wal|shm)$/i.test(file) ||
    /\.(?:pdf|jpg|jpeg|png|webp|heic|avif|bmp|gif|docx?|xls[xmb]?|zip|db|sqlite\d*|pem|key|pfx)$/i.test(file);
}

// Read the actual index, including already tracked files that later became ignored.
// Never print matching lines, which could contain credentials.
export function checkGitIndex(root) {
  if (!fs.existsSync(path.join(root, '.git'))) return null;
  function gitPaths(args, allowEmpty = false) {
    const r = spawnSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' });
    if (r.error || (r.status !== 0 && !(allowEmpty && r.status === 1))) {
      throw new Error('无法检查 Git 索引，请检查 Git 安装及仓库权限');
    }
    return r.stdout.split('\0').filter(Boolean);
  }
  const files = gitPaths(['ls-files', '--cached', '-z']);
  const blocked = files.filter(privateFile);
  const ignored = gitPaths(['ls-files', '--cached', '--ignored', '--exclude-per-directory=.gitignore', '-z']);
  const pattern = 'sk-[a-zA-Z0-9_-]{20,}|AIza[a-zA-Z0-9_-]{25,}|gh[pousr]_[a-zA-Z0-9]{30,}|' +
    'github_pat_[a-zA-Z0-9_]{30,}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----';
  const matches = gitPaths(['grep', '--cached', '-I', '-l', '-z', '-E', '-e', pattern, '--'], true);
  return { count: files.length, blocked: [...new Set([...blocked, ...ignored, ...matches])] };
}
