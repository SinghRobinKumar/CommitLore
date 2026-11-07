import * as path from 'node:path';
import { allocateFairShares, trimPatch } from './diff';
import type { ChangedFile } from './types';

export interface SnapshotText {
  text: string;
  truncated: boolean;
}

const SOURCE = /\.(?:[cm]?[jt]sx?)$/i;
const SENSITIVE = /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.npmrc|\.pypirc|credentials?(?:\.[^/]*)?|secrets?(?:\.[^/]*)?)(?:\/|$)|\.(?:pem|key|p12|pfx)$/i;
const MAX_LOOKUPS = 80;
const MAX_SNIPPETS = 12;

export function localImportCandidates(file: string, source: string): string[] {
  const result = new Set<string>();
  const imports = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['"](\.[^'"\r\n]+)['"]/g;
  for (const match of source.matchAll(imports)) {
    const specifier = match[1];
    if (!specifier) continue;
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
    if (target.startsWith('../') || target === '..' || path.posix.isAbsolute(target)) continue;
    const stem = target.replace(/\.(?:m?js|cjs)$/, '');
    if (SOURCE.test(target)) result.add(target);
    for (const extension of ['.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.js']) result.add(stem + extension);
    if (result.size >= 40) break;
  }
  return [...result].filter(candidate => !SENSITIVE.test(candidate));
}

function packageSummary(text: string): string | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const source = value as Record<string, unknown>;
    const selected: Record<string, unknown> = {};
    for (const key of ['name', 'description', 'type', 'engines', 'scripts', 'dependencies', 'devDependencies']) {
      const entry = source[key];
      if (typeof entry === 'string') selected[key] = entry.slice(0, 1000);
      else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        selected[key] = Object.fromEntries(Object.entries(entry).filter(([, item]) => typeof item === 'string').slice(0, 40));
      }
    }
    return Object.keys(selected).length ? JSON.stringify(selected, null, 2) : undefined;
  } catch { return undefined; }
}

/** Only bounded, tracked snapshot reads supplied by the Git collector are allowed. */
export async function collectSupportingContext(options: {
  files: readonly ChangedFile[];
  tracked: ReadonlySet<string>;
  readSnapshot: (file: string) => Promise<SnapshotText | undefined>;
  budget: number;
  staged: boolean;
  checkCancelled: () => void;
}): Promise<string> {
  if (options.budget <= 0) return '';
  const changed = new Set(options.files.map(file => file.path));
  const seen = new Set<string>();
  const snippets: { header: string; body: string }[] = [];
  let lookups = 0;
  const source = options.staged ? 'staged index snapshot' : 'tracked working tree snapshot';
  async function read(file: string): Promise<SnapshotText | undefined> {
    options.checkCancelled();
    if (lookups >= MAX_LOOKUPS || SENSITIVE.test(file) || !options.tracked.has(file)) return undefined;
    lookups++;
    const result = await options.readSnapshot(file);
    options.checkCancelled();
    if (!result || result.text.includes('\0')) return undefined;
    return result;
  }
  async function add(file: string, role: string): Promise<void> {
    if (seen.has(file) || snippets.length >= MAX_SNIPPETS) return;
    seen.add(file);
    const snapshot = await read(file);
    if (!snapshot) return;
    const content = file.endsWith('package.json') ? packageSummary(snapshot.text) : snapshot.text;
    if (!content?.trim()) return;
    snippets.push({
      header: `${role}: ${JSON.stringify(file)} (${source}; ${changed.has(file) ? 'also changed; only its diff proves changes' : 'supporting file, not a change'})`,
      body: content.slice(0, 4000),
    });
  }

  // Prefer nearby package boundaries so monorepos get the relevant vocabulary.
  const packagePaths = new Set<string>();
  for (const file of options.files.slice(0, 8)) {
    let directory = path.posix.dirname(file.path);
    for (let level = 0; level < 4; level++) {
      packagePaths.add(path.posix.join(directory, 'package.json'));
      if (directory === '.') break;
      directory = path.posix.dirname(directory);
    }
  }
  packagePaths.add('package.json');
  for (const file of packagePaths) {
    if (snippets.length >= 3) break;
    await add(file, 'Project/package summary');
  }
  for (const file of ['README.md', 'readme.md', 'README.rst', 'README']) {
    const count = snippets.length;
    await add(file, 'Project overview');
    if (snippets.length > count) break;
  }

  for (const file of options.files.filter(file => SOURCE.test(file.path) && !file.status.startsWith('D')).slice(0, 8)) {
    const snapshot = await read(file.path);
    if (!snapshot) continue;
    let imported = 0;
    for (const candidate of localImportCandidates(file.path, snapshot.text)) {
      if (changed.has(candidate)) continue;
      const count = snippets.length;
      await add(candidate, `Direct dependency of ${JSON.stringify(file.path)}`);
      if (snippets.length > count && ++imported >= 2) break;
    }
    if (!/\.(?:test|spec)\./.test(file.path)) {
      const extension = path.posix.extname(file.path);
      const stem = file.path.slice(0, -extension.length);
      const base = path.posix.basename(stem);
      for (const candidate of [`${stem}.test${extension}`, `${stem}.spec${extension}`,
        path.posix.join(path.posix.dirname(file.path), '__tests__', `${base}.test${extension}`),
        `test/${base}.test${extension}`, `tests/${base}.test${extension}`]) {
        if (!changed.has(candidate)) await add(candidate, `Related test for ${JSON.stringify(file.path)}`);
      }
    }
    if (snippets.length >= MAX_SNIPPETS || lookups >= MAX_LOOKUPS) break;
  }
  if (!snippets.length) return '';
  const intro = 'Orientation only: supporting files explain existing architecture and contracts. They do not prove what this commit changes or that tests were run. Every excerpt may be incomplete.\n\n';
  const overhead = intro.length + snippets.reduce((sum, snippet) => sum + snippet.header.length + 2, 0) + (snippets.length - 1) * 2;
  if (overhead >= options.budget) return '';
  const shares = allocateFairShares(snippets.map(snippet => snippet.body.length), options.budget - overhead);
  return intro + snippets.map((snippet, index) => `${snippet.header}\n\n${trimPatch(snippet.body, shares[index] ?? 0)}`).join('\n\n');
}
