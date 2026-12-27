// Only the packaged Windows host starts this entry point. The launch capability
// travels over its private pipe, never via URL, command line or persisted cookie.
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { prepareDesktopWorkspace } from './desktop-workspace.mjs';
import { startStudioServer } from './studio/server.mjs';

async function run() {
  const appRoot = path.resolve(import.meta.dirname, '..');
  const rootDir = prepareDesktopWorkspace({ appRoot, workspace: process.env.PMW_DESKTOP_WORKSPACE });
  process.chdir(rootDir);
  const desktopSession = randomBytes(32).toString('hex');
  const { server, port } = await startStudioServer({ rootDir, port: 0,
    autoCheck: !process.argv.includes('--no-update-check'), desktopSession,
    onDesktopRestart: () => console.log('RESTART') });
  const pipe = createInterface({ input: process.stdin, terminal: false });
  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    server.close(() => process.exit(0));
    server.closeIdleConnections();
  };
  pipe.on('line', line => {
    if (line !== 'CLOSE' || closing) return;
    if (!server.canClose()) return console.log('BUSY');
    console.log('CLOSING');
    stop();
  });
  pipe.once('close', stop);
  console.log('READY ' + port + ' ' + desktopSession);
}
run().catch(error => {
  const message = error.code || error instanceof SyntaxError
    ? '无法打开工作空间。请核对读写权限、目录和配置文件。' : error.message;
  console.log('ERROR ' + Buffer.from(message).toString('base64'));
  process.exitCode = 1;
});
