import { runTests } from '@vscode/test-electron';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const project = process.cwd();
const root = path.resolve('work/host-repo');
await fs.mkdir(root, { recursive: true });
const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' });
git('init', '-q', '-b', 'main');
await fs.writeFile(path.join(root, 'example.ts'), 'export const hostSmoke = true;\n');
git('add', '.');
await build({ entryPoints: ['test/host.ts'], outfile: 'work/host.cjs', bundle: true, external: ['vscode'], platform: 'node', format: 'cjs', target: 'node20' });
const executable = process.env.VSCODE_EXECUTABLE_PATH || path.join(process.env.LOCALAPPDATA, 'Programs/Microsoft VS Code/Code.exe');
await runTests({
  vscodeExecutablePath: executable,
  extensionDevelopmentPath: project,
  extensionTestsPath: path.resolve('work/host.cjs'),
  launchArgs: [root, '--new-window', '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--disable-extensions', '--disable-updates', '--disable-gpu',
    '--user-data-dir', path.resolve('work/host-profile'), '--extensions-dir', path.resolve('work/host-extensions')],
});
