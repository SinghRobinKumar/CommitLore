import { execFile, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { omissionReason, parseNameStatus, prepareDiff } from './diff';
import { collectSupportingContext } from './context';
import type { ChangedFile, CommitContext, DiffPart } from './types';

const MAX_BUFFER = 32 * 1024 * 1024;
const GIT_TIMEOUT = 30_000;
const MAX_PATCH_FILES = 300;
const GLOBAL_ARGS = ['--no-optional-locks', '--literal-pathspecs', '-c', 'core.quotePath=false'];

export function abortError(): Error {
  const error = new Error('Generation cancelled.');
  error.name = 'AbortError';
  return error;
}

export function checkAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortError();
}

export class GitFailure extends Error {
  constructor(readonly exitCode: string | number | undefined, message: string) {
    super(message);
    this.name = 'GitFailure';
  }
}

export function runGit(gitPath: string, root: string, args: readonly string[], signal: AbortSignal): Promise<string> {
  checkAborted(signal);
  return new Promise((resolve, reject) => {
    execFile(gitPath, [...GLOBAL_ARGS, ...args], {
      cwd: root, encoding: 'utf8', timeout: GIT_TIMEOUT, maxBuffer: MAX_BUFFER,
      windowsHide: true, signal,
    }, (error, stdout) => {
      if (signal.aborted) return reject(abortError());
      if (error) {
        const message = error.killed ? 'Git timed out while reading changes. Try staging fewer files.'
          : error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'Git metadata exceeded 32 MB. Try staging fewer files.'
            : 'Could not read Git changes. Check the repository and VS Code Git output.';
        reject(new GitFailure(error.code ?? undefined, message));
      } else resolve(stdout);
    });
  });
}

/** Read a bounded prefix and stop Git once that file's maximum useful output is captured. */
function readPatch(gitPath: string, root: string, args: string[], limit: number, signal: AbortSignal): Promise<{ text: string; truncated: boolean }> {
  checkAborted(signal);
  return new Promise((resolve, reject) => {
    const child = spawn(gitPath, [...GLOBAL_ARGS, ...args], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const decoder = new StringDecoder('utf8');
    let text = '';
    let truncated = false;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, GIT_TIMEOUT);
    const abort = (): void => { child.kill(); };
    signal.addEventListener('abort', abort, { once: true });
    // Drain stderr without retaining source text or arbitrary Git diagnostics.
    child.stderr.resume();
    child.stdout.on('data', (chunk: Buffer) => {
      if (truncated) return;
      text += decoder.write(chunk);
      if (text.length > limit) {
        text = text.slice(0, limit);
        truncated = true;
        child.kill();
      }
    });
    const cleanup = (): void => { clearTimeout(timer); signal.removeEventListener('abort', abort); };
    child.once('error', () => { cleanup(); reject(new Error('Could not start Git. Check your Git installation.')); });
    child.once('close', code => {
      cleanup();
      if (signal.aborted) return reject(abortError());
      if (timedOut) return reject(new Error('Git timed out while reading a file diff. Try staging fewer files.'));
      if (code !== 0 && !truncated) return reject(new Error('Could not read a file diff. Check the VS Code Git output.'));
      if (!truncated) text += decoder.end();
      resolve({ text, truncated });
    });
    if (signal.aborted) abort();
  });
}

function diffArgs(staged: boolean): string[] {
  return ['diff', '--no-ext-diff', '--no-textconv', '--no-color', ...(staged ? ['--cached'] : [])];
}

function binaryPaths(raw: string): Set<string> {
  const paths = new Set<string>();
  for (const entry of raw.split('\0')) {
    if (entry.startsWith('-\t-\t')) paths.add(entry.slice(4));
  }
  return paths;
}

async function readParts(gitPath: string, root: string, files: ChangedFile[], binary: Set<string>, staged: boolean, budget: number, contextLines: number, signal: AbortSignal): Promise<DiffPart[]> {
  const parts: DiffPart[] = new Array(files.length);
  const captureLimit = Math.min(4_000_000, Math.max(budget * 4, 256000), Math.max(64000, Math.floor(16_000_000 / Math.max(1, Math.min(MAX_PATCH_FILES, files.length)))));
  let nextIndex = 0;
  let patchCount = 0;
  async function worker(): Promise<void> {
    while (nextIndex < files.length) {
      checkAborted(signal);
      const index = nextIndex++;
      const file = files[index];
      if (!file) continue;
      const skipped = omissionReason(file.path) ?? (file.oldPath ? omissionReason(file.oldPath) : undefined)
        ?? (binary.has(file.path) || (file.oldPath && binary.has(file.oldPath)) ? 'binary file' : undefined);
      if (skipped || patchCount >= MAX_PATCH_FILES) {
        parts[index] = { path: file.path, text: '', omittedReason: skipped ?? `more than ${MAX_PATCH_FILES} textual files; stage a smaller set for more detail` };
        continue;
      }
      patchCount++;
      const patch = await readPatch(gitPath, root,
        [...diffArgs(staged), '--find-renames', `--unified=${contextLines}`, '--', ...(file.oldPath ? [file.oldPath] : []), file.path], captureLimit, signal);
      const binaryPatch = /^(?:Binary files .* differ|GIT binary patch)$/m.test(patch.text);
      parts[index] = { path: file.path, ...patch, ...(binaryPatch ? { text: '', omittedReason: 'binary file' } : {}) };
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, files.length) }, () => worker()));
  return parts;
}

export async function collectContext(options: {
  gitPath: string;
  root: string;
  budget: number;
  includeRecent: boolean;
  signal: AbortSignal;
  onWorkingTree: () => void;
  contextLines?: number;
  includeProjectContext?: boolean;
  maxContextChars?: number;
}): Promise<CommitContext> {
  const { gitPath, root, budget, includeRecent, signal } = options;
  let staged = true;
  let files = parseNameStatus(await runGit(gitPath, root, [...diffArgs(true), '--name-status', '-z', '--find-renames'], signal));
  if (files.length === 0) {
    staged = false;
    options.onWorkingTree();
    files = parseNameStatus(await runGit(gitPath, root, [...diffArgs(false), '--name-status', '-z', '--find-renames'], signal));
  }
  if (!files.length) throw new Error('No tracked changes to describe. Stage new files in Source Control, then try again.');
  if (files.some(file => file.status.startsWith('U'))) throw new Error('Resolve merge conflicts before generating a commit message.');
  const [stat, numstat, branch, recentCommits] = await Promise.all([
    runGit(gitPath, root, [...diffArgs(staged), '--stat=120,80'], signal),
    runGit(gitPath, root, [...diffArgs(staged), '--no-renames', '--numstat', '-z'], signal),
    runGit(gitPath, root, ['symbolic-ref', '--quiet', '--short', 'HEAD'], signal).catch(async error => {
      if (!(error instanceof GitFailure) || error.exitCode !== 1) throw error;
      return `(detached HEAD ${String(await runGit(gitPath, root, ['rev-parse', '--short', 'HEAD'], signal)).trim()})`;
    }),
    includeRecent ? runGit(gitPath, root, ['log', '-10', '--pretty=%s'], signal).catch(async error => {
      checkAborted(signal);
      // Only an unborn HEAD can legitimately have no history.
      try { await runGit(gitPath, root, ['rev-parse', '--verify', 'HEAD'], signal); }
      catch (headError) {
        if (headError instanceof GitFailure && headError.exitCode === 128) return '';
        throw headError;
      }
      throw error;
    }) : Promise.resolve(''),
  ]);
  const contextLines = Math.floor(Math.max(0, Math.min(30, options.contextLines ?? 8)));
  const parts = await readParts(gitPath, root, files, binaryPaths(numstat), staged, budget, contextLines, signal);
  const prepared = prepareDiff(parts, budget);
  const supportingContext = options.includeProjectContext
    ? await readSupportingSnapshot(gitPath, root, files, staged, options.maxContextChars ?? 16000, signal) : '';
  checkAborted(signal);
  return { staged, files, stat: stat.trim(), branch: branch.trim(), recentCommits: recentCommits.trim(), ...prepared, supportingContext };
}

async function readSupportingSnapshot(gitPath: string, root: string, files: ChangedFile[], staged: boolean, budget: number, signal: AbortSignal): Promise<string> {
  if (budget <= 0) return '';
  const entries = await runGit(gitPath, root, ['ls-files', '--stage', '-z'], signal);
  const tracked = new Map<string, string>();
  for (const entry of entries.split('\0')) {
    const match = /^(100644|100755) ([a-f0-9]+) 0\t([\s\S]+)$/.exec(entry);
    if (match?.[2] && match[3]) tracked.set(match[3], match[2]);
  }
  const realRoot = staged ? root : await fs.realpath(root);
  return collectSupportingContext({ files, tracked: new Set(tracked.keys()), staged, budget,
    checkCancelled: () => checkAborted(signal),
    readSnapshot: async file => {
      const object = tracked.get(file);
      if (!object) return undefined;
      if (staged) return readPatch(gitPath, root, ['cat-file', 'blob', object], 48000, signal);
      const absolute = path.resolve(root, file);
      let handle: fs.FileHandle | undefined;
      try {
        const resolved = await fs.realpath(absolute);
        const relative = path.relative(realRoot, resolved);
        if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined;
        if (!(await fs.lstat(absolute)).isFile()) return undefined;
        handle = await fs.open(resolved, 'r');
        const buffer = Buffer.alloc(48001);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        checkAborted(signal);
        return { text: buffer.subarray(0, Math.min(48000, bytesRead)).toString('utf8'), truncated: bytesRead > 48000 };
      } catch (error) {
        checkAborted(signal);
        if (error && typeof error === 'object' && 'code' in error && ['ENOENT', 'EACCES', 'EISDIR'].includes(String(error.code))) return undefined;
        throw error;
      } finally { await handle?.close(); }
    },
  });
}
