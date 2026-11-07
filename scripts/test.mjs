import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

await mkdir('work', { recursive: true });
await build({
  entryPoints: ['test/suite.ts'], outfile: 'work/suite.cjs', bundle: true,
  platform: 'node', format: 'cjs', target: 'node20',
  plugins: [{ name: 'mock-vscode', setup(builder) {
    builder.onResolve({ filter: /^vscode$/ }, () => ({ path: 'vscode', namespace: 'mock' }));
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'module.exports = globalThis.__commitLoreVscode;', loader: 'js' }));
  } }],
});
const result = spawnSync(process.execPath, ['--test', 'work/suite.cjs'], { stdio: 'inherit', windowsHide: true });
process.exitCode = result.status ?? 1;
